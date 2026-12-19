#!/bin/sh
# Keeps the EMQX accounts and the file authorizer in step with .env and acl.conf.
# Runs as the `emqx-accounts` service of docker-compose.prod.yml (curl image),
# next to the broker; nothing else needs to run by hand.
#
#  1. Service accounts for the plaintext listener 1883 (EMQX built-in database):
#     one per service, password from .env. Created or, when they exist, the
#     password is set again - so rotating a password in .env and restarting this
#     service is the whole rotation (a bootstrap file would NOT change an
#     existing user; verified on EMQX 5.8.3).
#  2. The dashboard user the api uses for its authz reload (REST), so the
#     dashboard admin password stays with the operator.
#  3. Authz reload: EMQX's file authorizer reads acl.conf once and never again.
#     The api pushes its own changes; this loop pushes acl.conf whenever its
#     content changes (every EMQX_ACL_WATCH_SECONDS, default 3) and so covers
#     what the api did not write or could not deliver. It is no substitute for
#     the api's reload: the api waits for the broker's answer before it releases
#     or swaps a box, and this loop gives it none.
#
# Passwords are restricted to [A-Za-z0-9._~+=/-] (>= 16 characters, e.g.
# `openssl rand -hex 24`) because they are put into JSON without escaping.
set -eu

API="${EMQX_API:-http://emqx:18083/api/v5}"
ACL="${EMQX_ACL_FILE:-/acl/acl.conf}"
INTERVAL="${EMQX_ACL_WATCH_SECONDS:-3}"
READY="${EMQX_ACCOUNTS_READY_FILE:-/tmp/accounts-ready}"
JSON='content-type: application/json'

log() { printf '%s emqx-accounts: %s\n' "$(date -u +%H:%M:%S)" "$*"; }
fail() { log "ERROR: $*"; exit 1; }

check_secret() { # name value
  case "$2" in
    "") fail "$1 is empty - set it in .env";;
    *[!A-Za-z0-9._~+=/-]*) fail "$1 contains characters outside [A-Za-z0-9._~+=/-]";;
  esac
  [ "${#2}" -ge 16 ] || fail "$1 is shorter than 16 characters"
}

login() { # user password -> prints the dashboard token (empty on failure)
  curl -s -X POST "$API/login" -H "$JSON" -d "{\"username\":\"$1\",\"password\":\"$2\"}" \
    | sed -n 's/.*"token":"\([^"]*\)".*/\1/p'
}

code() { # curl args... -> HTTP status
  curl -s -o /dev/null -w '%{http_code}' "$@"
}

admin_token() {
  t="$(login "$EMQX_DASHBOARD_USER" "$EMQX_DASHBOARD_PASSWORD")"
  [ -n "$t" ] || fail "dashboard login of $EMQX_DASHBOARD_USER failed (EMQX_DASHBOARD_PASSWORD wrong, or the dashboard password was changed in the dashboard)"
  printf '%s' "$t"
}

upsert_mqtt_user() { # token name password
  c="$(code -X POST "$API/authentication/password_based:built_in_database/users" \
       -H "Authorization: Bearer $1" -H "$JSON" -d "{\"user_id\":\"$2\",\"password\":\"$3\"}")"
  case "$c" in
    201) log "created MQTT account $2";;
    409) c="$(code -X PUT "$API/authentication/password_based:built_in_database/users/$2" \
              -H "Authorization: Bearer $1" -H "$JSON" -d "{\"password\":\"$3\"}")"
         [ "$c" = 200 ] || fail "updating MQTT account $2 answered HTTP $c"
         log "MQTT account $2 password set";;
    *) fail "creating MQTT account $2 answered HTTP $c (is the built_in_database authenticator configured?)";;
  esac
}

ensure_reload_user() { # token password
  if [ -n "$(login vp_reload "$2")" ]; then log "dashboard user vp_reload is current"; return; fi
  code -X DELETE "$API/users/vp_reload" -H "Authorization: Bearer $1" >/dev/null
  c="$(code -X POST "$API/users" -H "Authorization: Bearer $1" -H "$JSON" \
       -d "{\"username\":\"vp_reload\",\"password\":\"$2\",\"role\":\"administrator\",\"description\":\"api authz reload\"}")"
  [ "$c" = 200 ] || [ "$c" = 201 ] || fail "creating dashboard user vp_reload answered HTTP $c"
  log "dashboard user vp_reload (re)created"
}

# acl.conf as the body of a JSON string. sed escapes (awk's gsub treats backslashes in the
# replacement specially, and the regex rule in acl.conf has quotes and braces).
rules_json() {
  tr -d '\r' < "$ACL" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g' | awk 'BEGIN{ORS=""} {print $0 "\\n"}'
}

reload_acl() { # token
  printf '{"type":"file","enable":true,"rules":"%s"}' "$(rules_json)" > /tmp/authz-body.json
  c="$(curl -s -o /tmp/authz-answer.json -w '%{http_code}' -X PUT "$API/authorization/sources/file" \
         -H "Authorization: Bearer $1" -H "$JSON" --data-binary @/tmp/authz-body.json)"
  [ "$c" = 204 ] || [ "$c" = 200 ] || { log "authz reload answered HTTP $c: $(head -c 300 /tmp/authz-answer.json)"; return 1; }
  log "authz reloaded from acl.conf"
}

for v in EMQX_DASHBOARD_USER EMQX_DASHBOARD_PASSWORD; do
  eval "val=\${$v:-}"; [ -n "$val" ] || fail "$v is not set"
done
check_secret EMQX_DASHBOARD_PASSWORD "$EMQX_DASHBOARD_PASSWORD"
check_secret MQTT_API_PASSWORD "${MQTT_API_PASSWORD:-}"
check_secret MQTT_INGEST_PASSWORD "${MQTT_INGEST_PASSWORD:-}"
check_secret MQTT_OPTIMIZER_PASSWORD "${MQTT_OPTIMIZER_PASSWORD:-}"
check_secret EMQX_RELOAD_PASSWORD "${EMQX_RELOAD_PASSWORD:-}"
[ -r "$ACL" ] || fail "cannot read $ACL"

TOKEN="$(admin_token)"
upsert_mqtt_user "$TOKEN" vp-api "$MQTT_API_PASSWORD"
upsert_mqtt_user "$TOKEN" vp-ingest "$MQTT_INGEST_PASSWORD"
upsert_mqtt_user "$TOKEN" vp-optimizer "$MQTT_OPTIMIZER_PASSWORD"
ensure_reload_user "$TOKEN" "$EMQX_RELOAD_PASSWORD"

last=""
if reload_acl "$TOKEN"; then last="$(cksum < "$ACL")"; fi
touch "$READY"
log "ready; watching $ACL every ${INTERVAL}s"

while :; do
  sleep "$INTERVAL"
  now="$(cksum < "$ACL" 2>/dev/null || true)"
  [ -n "$now" ] && [ "$now" != "$last" ] || continue
  # A failed reload leaves $last as it was, so the next tick tries again.
  if reload_acl "$(login "$EMQX_DASHBOARD_USER" "$EMQX_DASHBOARD_PASSWORD")"; then last="$now"; fi
done
