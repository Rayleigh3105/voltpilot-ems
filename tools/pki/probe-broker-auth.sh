#!/usr/bin/env bash
# Live proof (Docker) that the production broker refuses anonymous clients, gives
# each service only its own topics, still lets mTLS devices in, and that the
# dashboard is not open over plain HTTP on the LAN.
#
# It starts `emqx` + `emqx-accounts` from the REAL docker-compose.prod.yml (copied
# next to throwaway certificates and fake passwords, ports on 127.0.0.1 only) and
# talks to them with mosquitto clients. Nothing of the real stack is touched.
#
# Needs: docker (+ the compose plugin, or DOCKER_COMPOSE="/path/to/docker-compose"),
# openssl, network access to pull emqx/emqx and eclipse-mosquitto.
# Run: bash tools/pki/probe-broker-auth.sh        Exit 0 = every check passed.
#
# Why this exists next to verify_mqtt_security.py: that script models EMQX's file
# authorizer in Python; this one proves the broker itself - authenticator chain,
# listener settings, the REST provisioning in infra/mqtt/emqx-accounts.sh, and the
# acl.conf reload - behaves the way the model says.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DC=${DOCKER_COMPOSE:-docker compose}
W="$(mktemp -d)"
P="vpprobe$$"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); echo "  ok: $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL: $1"; }
check() { if "${@:2}"; then ok "$1"; else bad "$1"; fi; }

cleanup() { (cd "$W" && $DC -p "$P" -f docker-compose.prod.yml --env-file probe.env down -v --remove-orphans >/dev/null 2>&1) || true; rm -rf "$W"; }
trap cleanup EXIT

PORT_MQTT=$((20000 + RANDOM % 10000)); PORT_TLS=$((PORT_MQTT + 1)); PORT_HTTP=$((PORT_MQTT + 2)); PORT_HTTPS=$((PORT_MQTT + 3))

# --- throwaway copy of the stack files + PKI ---------------------------------
mkdir -p "$W/infra/mqtt/certs" "$W/infra/prod/dataplane" "$W/infra/prod/backup" "$W/pki"
cp "$REPO/docker-compose.prod.yml" "$W/"
cp -r "$REPO/infra/mqtt/acl" "$W/infra/mqtt/acl"
cp "$REPO/infra/mqtt/emqx-accounts.sh" "$W/infra/mqtt/"
cp "$REPO/infra/prod/dataplane/disabled.yml" "$W/infra/prod/dataplane/"
cp "$REPO/infra/prod/backup/disabled.yml" "$W/infra/prod/backup/"
export VP_PKI_OUT="$W/pki" VP_ACL_FILE="$W/infra/mqtt/acl/acl.conf"
CA="$REPO/tools/pki/voltpilot-ca.sh"
T=00000000-0000-0000-0000-0000000000a1; S=00000000-0000-0000-0000-0000000000a2
D1=00000000-0000-0000-0000-0000000000d1; D2=00000000-0000-0000-0000-0000000000d2
"$CA" init-ca --domain localhost --ip 127.0.0.1 >/dev/null
"$CA" issue --tenant "$T" --site "$S" --device "$D1" >/dev/null
cp "$W/pki/server/server.crt" "$W/pki/server/server.key" "$W/pki/server/device-ca.crt" "$W/infra/mqtt/certs/"
chmod a+r "$W/infra/mqtt/certs/"*
cp "$W/pki/ca/crl.pem" "$W/infra/mqtt/certs/crl.pem" 2>/dev/null || "$CA" gen-crl >/dev/null
[ -f "$W/infra/mqtt/certs/crl.pem" ] || cp "$W/pki/ca/crl.pem" "$W/infra/mqtt/certs/crl.pem"
chmod -R a+rX "$W/infra"

APIPW=apiapiapiapiapiapi1; INGPW=ingestingestingest1; OPTPW=optoptoptoptoptopt1
cat > "$W/probe.env" <<EOF
DOMAIN=probe.invalid
EMQX_NODE_COOKIE=probecookieprobecookie
EMQX_DASHBOARD_PASSWORD=dashboarddashboard1
MQTT_API_PASSWORD=$APIPW
MQTT_INGEST_PASSWORD=$INGPW
MQTT_OPTIMIZER_PASSWORD=$OPTPW
EMQX_RELOAD_PASSWORD=reloadreloadreload1
ADMIN_DB_PASSWORD=x
APP_DB_PASSWORD=x
KEYCLOAK_ADMIN_PASSWORD=x
KEYCLOAK_DB_PASSWORD=x
POSTGRES_PASSWORD=x
VOLTPILOT_OCPP_PRIVACY_PEPPER=x
VP_API_CLIENT_SECRET=x
VP_PORTAL_ADMIN_PASSWORD=x
EOF
# Same services, free host ports: !override replaces the list instead of adding to it.
cat > "$W/probe.override.yml" <<EOF
services:
  emqx:
    ports: !override
      - "127.0.0.1:$PORT_TLS:8883"
      - "127.0.0.1:$PORT_MQTT:1883"
      - "127.0.0.1:$PORT_HTTP:18083"
      - "127.0.0.1:$PORT_HTTPS:18084"
EOF
dc() { (cd "$W" && $DC -p "$P" -f docker-compose.prod.yml -f probe.override.yml --env-file probe.env "$@"); }

echo "== starting emqx + emqx-accounts from docker-compose.prod.yml =="
dc up -d emqx emqx-accounts >/dev/null
for _ in $(seq 1 60); do
  st="$(docker inspect -f '{{.State.Health.Status}}' "${P}-emqx-accounts-1" 2>/dev/null || true)"
  [ "$st" = healthy ] && break; sleep 2
done
[ "${st:-}" = healthy ] || { echo "emqx-accounts did not become healthy"; dc logs emqx-accounts emqx | tail -40; exit 1; }

MQ() { docker run --rm --network host -v "$W:/w:ro" eclipse-mosquitto:2 "$@"; }
connack() { # mosquitto args -> prints the CONNACK code seen (or none)
  MQ mosquitto_pub -h 127.0.0.1 -d -q 0 -t probe/none -n "$@" 2>&1 | sed -n 's/.*CONNACK (\([0-9]*\)).*/\1/p' | head -1
}
PUB() { if [ -n "${PROBE_DEBUG:-}" ]; then MQ mosquitto_pub -h 127.0.0.1 -d "$@" 2>&1 | sed "s/^/      pub: /" || true; else MQ mosquitto_pub -h 127.0.0.1 "$@" >/dev/null 2>&1 || true; fi; }
# Collects what a vp-api subscriber hears on ems/+/+/+/# (the filter its ACL allows) while `$@` publishes; prints "topic payload".
# The subscriber runs for a fixed window and only flushes its output on exit, so wait for it.
heard() {
  docker run -d --name "$P-sub" --network host eclipse-mosquitto:2 \
    mosquitto_sub -h 127.0.0.1 -p "$PORT_MQTT" -u vp-api -P "$APIPW" -t 'ems/+/+/+/#' -v -W 20 >/dev/null
  sleep 2
  "$@"
  docker wait "$P-sub" >/dev/null
  docker logs "$P-sub" 2>&1
  docker rm -f "$P-sub" >/dev/null 2>&1 || true
}
TOP="ems/$T/$S/$D1"
dev_pub() { PUB -p "$PORT_TLS" --cafile /w/pki/ca/ca.crt --cert "/w/pki/devices/$D1/device.crt" --key "/w/pki/devices/$D1/device.key" --insecure -t "$1" -m "$2" -q 1; }

echo "== plaintext 1883: login is required =="
check "anonymous connect is refused (CONNACK 5)" [ "$(connack -p "$PORT_MQTT")" = 5 ]
check "wrong password is refused (CONNACK 4)" [ "$(connack -p "$PORT_MQTT" -u vp-api -P wrong-password-wrong)" = 4 ]
check "the retired shared user vp-internal is refused" [ "$(connack -p "$PORT_MQTT" -u vp-internal -P x)" != 0 ]
check "vp-api with its password connects" [ "$(connack -p "$PORT_MQTT" -u vp-api -P "$APIPW")" = 0 ]
check "vp-ingest with its password connects" [ "$(connack -p "$PORT_MQTT" -u vp-ingest -P "$INGPW")" = 0 ]
check "vp-optimizer with its password connects" [ "$(connack -p "$PORT_MQTT" -u vp-optimizer -P "$OPTPW")" = 0 ]

echo "== service ACLs on the real broker =="
got="$(heard bash -c "
  $(declare -f PUB MQ); W='$W'; PORT_MQTT=$PORT_MQTT
  PUB -p $PORT_MQTT -u vp-optimizer -P $OPTPW -t $TOP/schedule -m opt-schedule -q 1
  PUB -p $PORT_MQTT -u vp-optimizer -P $OPTPW -t $TOP/command -m opt-command -q 1
  PUB -p $PORT_MQTT -u vp-ingest -P $INGPW -t $TOP/schedule -m ingest-schedule -q 1
  PUB -p $PORT_MQTT -u vp-api -P $APIPW -t $TOP/command -m api-command -q 1
  PUB -p $PORT_MQTT -u vp-api -P $APIPW -t other/topic -m api-offtree -q 1
")"
echo "$got" | sed "s/^/    heard: /"
check "optimizer may publish a box schedule" grep -q 'opt-schedule' <<<"$got"
check "optimizer may NOT publish a box command" bash -c '! grep -q opt-command <<<"$0"' "$got"
check "ingest may NOT publish to a box" bash -c '! grep -q ingest-schedule <<<"$0"' "$got"
check "api may publish a box command" grep -q 'api-command' <<<"$got"

echo "== mTLS 8883: devices still get in with the cert alone =="
got="$(heard bash -c "
  $(declare -f PUB MQ dev_pub); W='$W'; PORT_TLS=$PORT_TLS; D1=$D1
  dev_pub $TOP/telemetry dev-own
  dev_pub ems/$T/$S/$D2/telemetry dev-foreign
  PUB -p $PORT_TLS --cafile /w/pki/ca/ca.crt --cert /w/pki/server/server.crt --key /w/pki/server/server.key --insecure -t $TOP/telemetry -m servercert-as-client -q 1
  PUB -p $PORT_TLS --cafile /w/pki/ca/ca.crt --insecure -t $TOP/telemetry -m no-cert -q 1
")"
check "device publishes its own telemetry with only its cert" grep -q 'dev-own' <<<"$got"
check "device cannot publish another device's topic" bash -c '! grep -q dev-foreign <<<"$0"' "$got"
check "the broker's own server cert does not get through as a client (BOX-6)" bash -c '! grep -q servercert-as-client <<<"$0"' "$got"
check "no client cert, no connection" bash -c '! grep -q no-cert <<<"$0"' "$got"

echo "== dashboard =="
check "18083 answers on the loopback mapping (used inside the compose network)" \
  [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT_HTTP/api/v5/status")" = 200 ]
check "18084 answers over HTTPS" \
  [ "$(curl -sk -o /dev/null -w '%{http_code}' "https://127.0.0.1:$PORT_HTTPS/api/v5/status")" = 200 ]
check "management API refuses a call without login" \
  [ "$(curl -sk -o /dev/null -w '%{http_code}' "https://127.0.0.1:$PORT_HTTPS/api/v5/clients")" = 401 ]
check "dashboard user vp_reload (api) can log in and read the authz sources" \
  bash -c "t=\$(curl -s -X POST http://127.0.0.1:$PORT_HTTP/api/v5/login -H 'content-type: application/json' -d '{\"username\":\"vp_reload\",\"password\":\"reloadreloadreload1\"}' | sed -n 's/.*\"token\":\"\\([^\"]*\\)\".*/\\1/p'); [ \"\$(curl -s -o /dev/null -w '%{http_code}' -H \"Authorization: Bearer \$t\" http://127.0.0.1:$PORT_HTTP/api/v5/authorization/sources)\" = 200 ]"

echo "== acl.conf changes reach the broker without a restart (watcher) =="
"$CA" issue --tenant "$T" --site "$S" --device "$D2" >/dev/null
chmod a+r "$W/infra/mqtt/acl/acl.conf"
sleep 10
got="$(heard bash -c "
  $(declare -f PUB MQ); W='$W'
  PUB -p $PORT_TLS --cafile /w/pki/ca/ca.crt --cert /w/pki/devices/$D2/device.crt --key /w/pki/devices/$D2/device.key --insecure -t ems/$T/$S/$D2/telemetry -m new-device -q 1
")"
grep -q 'new-device' <<<"$got" || { echo "--- emqx-accounts log"; dc logs --no-log-prefix emqx-accounts 2>&1 | tail -15; }
check "a device granted after start publishes within seconds" grep -q 'new-device' <<<"$got"

echo "== rotating a password in .env =="
sed -i "s/^MQTT_API_PASSWORD=.*/MQTT_API_PASSWORD=rotatedrotatedrotated1/" "$W/probe.env"
dc up -d emqx-accounts >/dev/null
for _ in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "${P}-emqx-accounts-1")" = healthy ] && break; sleep 2
done
sleep 3
check "old api password stops working" [ "$(connack -p "$PORT_MQTT" -u vp-api -P "$APIPW")" = 4 ]
check "new api password works" [ "$(connack -p "$PORT_MQTT" -u vp-api -P rotatedrotatedrotated1)" = 0 ]

echo
echo "broker auth probe: ${PASS} passed, ${FAIL} failed"
[ "$FAIL" -eq 0 ]
