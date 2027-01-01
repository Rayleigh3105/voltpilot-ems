#!/usr/bin/env bash
# Self-check for the standalone updater edge-app/update.sh.
#
# update.sh is the safe one-command update path for a running edge device.
# It SOURCES install.sh for the compose template (ONE source of truth) and
# carries its own hostnet-override template. This check proves:
#
#   1. `update.sh --print-compose` is byte-identical to
#      `install.sh --print-compose` (the sourcing actually shares the ONE
#      generate_compose - no duplicated template);
#   2. `update.sh --print-hostnet` (minus its marker first line) is
#      byte-identical to the repo docker-compose.hostnet.yml (lockstep guard,
#      like install-selfcheck's compose equivalence);
#   3. structural safety: the script never invokes `compose down`, never
#      removes volumes, never sets a VP_DEV_* hatch, writes the .env ONLY
#      through the single VP_EDGE_*-image-key writer (env_set_pin, reached
#      only with digest references), and does use
#      `up -d --remove-orphans`;
#   4. behavioral (docker-free, via --dry-run which degrades gracefully
#      without docker): no deployment -> clear failure; a current generated
#      compose -> "already up to date", file untouched; a STALE generated
#      compose -> "would update", file untouched in dry-run; a foreign
#      (hand-edited) compose -> kept, untouched; the .env is never modified
#      on the default path; a repo-clone deployment is detected as such; a
#      missing install.sh fails with actionable guidance;
#   4b. the image pin (R3): --help documents it, bad values are refused, a
#      dry-run pin writes nothing, and env_set_pin replaces exactly its own
#      key while every other .env line (secrets included) survives byte for
#      byte at mode 600;
#   5. if docker compose (v2) is available: the merged base + hostnet
#      templates pass `docker compose config`;
#   6. shellcheck is clean (if installed) - update.sh AND install.sh (which
#      update.sh sources).
set -euo pipefail

cd "$(dirname "$0")/.."          # -> edge-app/
UPDATE="./update.sh"
INSTALL="./install.sh"

pass() { printf '  PASS  %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*" >&2; exit 1; }
note() { printf '  ....  %s\n' "$*"; }

echo "== update.sh self-check =="

[ -f "$UPDATE" ] || fail "update.sh not found in $(pwd)"
[ -f "$INSTALL" ] || fail "install.sh not found in $(pwd)"

# --- 1. ONE compose template: update.sh emits install.sh's compose. -------
if ! diff <(bash "$INSTALL" --print-compose) <(bash "$UPDATE" --print-compose) >/dev/null; then
  fail "update.sh --print-compose differs from install.sh --print-compose (template must be shared, not duplicated)"
fi
pass "update.sh --print-compose == install.sh --print-compose (one source of truth)"

# --- 2. Hostnet template lockstep with the repo override file. ------------
HN="$(bash "$UPDATE" --print-hostnet)"
first_line="$(printf '%s\n' "$HN" | head -n1)"
case "$first_line" in
  "# @voltpilot-edge-install:"*) : ;;
  *) fail "--print-hostnet does not start with the generated marker" ;;
esac
if ! diff <(printf '%s\n' "$HN" | tail -n +2) docker-compose.hostnet.yml >/dev/null; then
  printf '%s\n' "--- diff (repo <  | generated >) ---" >&2
  diff docker-compose.hostnet.yml <(printf '%s\n' "$HN" | tail -n +2) >&2 || true
  fail "generated hostnet template drifted from the repo docker-compose.hostnet.yml"
fi
pass "hostnet template (minus marker) == repo docker-compose.hostnet.yml"

# --- 3. Structural safety greps on the script text. -----------------------
# Never an actual `compose down` / volume removal invocation (the strings
# only appear inside quoted "NIEMALS 'down -v'" guidance, never as commands).
if grep -qE '(dcu|docker compose|compose) +down' "$UPDATE"; then
  fail "update.sh must never invoke 'compose down'"
fi
if grep -qE 'docker +volume +(rm|prune)' "$UPDATE"; then
  fail "update.sh must never remove volumes"
fi
if grep -qE '(^|[^A-Za-z_])VP_DEV_[A-Z_]+=' "$UPDATE"; then
  fail "update.sh must never set a VP_DEV_* dev hatch"
fi
# shellcheck disable=SC2016  # the $ is a literal in the grep pattern, deliberately
if grep -qE '>+ *"?\$(ENV_FILE|envfile)' "$UPDATE"; then
  fail "update.sh must never redirect into the .env"
fi
grep -q -- '--remove-orphans' "$UPDATE" || fail "update.sh must use 'up -d --remove-orphans'"
grep -q 'ff-only' "$UPDATE" || fail "update.sh must use 'git pull --ff-only' for repo clones"
pass "structural safety: no compose down / volume rm / VP_DEV_; no .env redirect; --remove-orphans + ff-only present"

# --- 4. Behavioral checks (docker-free: --dry-run degrades without docker).
tmp_root="$(mktemp -d)"
cleanup() { rm -rf "$tmp_root"; }
trap cleanup EXIT

sha() { shasum "$1" | cut -d' ' -f1; }

# 4a. Empty directory -> clear failure (update.sh never bootstraps).
d="$tmp_root/empty"; mkdir -p "$d"; cp "$INSTALL" "$UPDATE" "$d/"
if (cd "$d" && bash update.sh --dry-run --non-interactive >/dev/null 2>&1); then
  fail "update.sh must fail in a directory without a deployment"
fi
pass "no deployment -> refuses (install.sh is the bootstrap path)"

# 4b. Current generated compose -> already up to date, file + .env untouched.
d="$tmp_root/current"; mkdir -p "$d"; cp "$INSTALL" "$UPDATE" "$d/"
bash "$INSTALL" --print-compose > "$d/docker-compose.yml"
printf 'VP_WEB_PORT=8484\nVP_NODERED_PASSWORD=geheim-nicht-ausgeben\n' > "$d/.env"
c1="$(sha "$d/docker-compose.yml")"; e1="$(sha "$d/.env")"
out="$(cd "$d" && bash update.sh --dry-run --non-interactive 2>&1)" || fail "dry-run on a current generated compose must succeed"
printf '%s\n' "$out" | grep -q "bereits auf dem aktuellen Stand" || fail "current generated compose not reported as up to date"
printf '%s\n' "$out" | grep -q "geheim-nicht-ausgeben" && fail "update.sh echoed a secret from the .env"
[ "$c1" = "$(sha "$d/docker-compose.yml")" ] || fail "dry-run modified docker-compose.yml"
[ "$e1" = "$(sha "$d/.env")" ] || fail "dry-run modified the .env"
pass "current generated compose -> up to date; compose + .env untouched; no secret echoed"

# 4c. STALE generated compose -> would update, but dry-run writes nothing.
d="$tmp_root/stale"; mkdir -p "$d"; cp "$INSTALL" "$UPDATE" "$d/"
bash "$INSTALL" --print-compose | sed 's/VP_BUFFER_HOURS:-48/VP_BUFFER_HOURS:-24/' > "$d/docker-compose.yml"
c1="$(sha "$d/docker-compose.yml")"
out="$(cd "$d" && bash update.sh --dry-run --non-interactive 2>&1)" || fail "dry-run on a stale generated compose must succeed"
printf '%s\n' "$out" | grep -q "WÜRDE auf die aktuelle Vorlage gebracht" || fail "stale generated compose not reported as would-update"
[ "$c1" = "$(sha "$d/docker-compose.yml")" ] || fail "dry-run modified a stale docker-compose.yml"
pass "stale generated compose -> would-update reported; dry-run writes nothing"

# 4d. Foreign (hand-edited) compose -> kept in --non-interactive, untouched.
d="$tmp_root/foreign"; mkdir -p "$d"; cp "$INSTALL" "$UPDATE" "$d/"
printf 'services:\n  core:\n    image: something/custom:1\n' > "$d/docker-compose.yml"
c1="$(sha "$d/docker-compose.yml")"
out="$(cd "$d" && bash update.sh --dry-run --non-interactive 2>&1)" || fail "dry-run on a foreign compose must succeed"
printf '%s\n' "$out" | grep -q "wird beibehalten" || fail "foreign compose not reported as kept"
[ "$c1" = "$(sha "$d/docker-compose.yml")" ] || fail "a foreign docker-compose.yml was modified"
pass "foreign compose -> kept (never clobbered without --force-compose)"

# 4e. Repo-clone deployment -> detected, git pull offered (not run in dry-run).
if command -v git >/dev/null 2>&1; then
  d="$tmp_root/repo"; mkdir -p "$d"
  cp docker-compose.yml docker-compose.hostnet.yml "$INSTALL" "$UPDATE" "$d/"
  (cd "$d" && git init -q \
    && git add docker-compose.yml docker-compose.hostnet.yml \
    && git -c user.email=t@t -c user.name=t commit -qm seed)
  c1="$(sha "$d/docker-compose.yml")"
  out="$(cd "$d" && bash update.sh --dry-run --non-interactive 2>&1)" || fail "dry-run on a repo clone must succeed"
  printf '%s\n' "$out" | grep -q "Repo-Klon-Deployment erkannt" || fail "repo-clone deployment not detected"
  printf '%s\n' "$out" | grep -q "git pull --ff-only" || fail "repo model must mention 'git pull --ff-only'"
  [ "$c1" = "$(sha "$d/docker-compose.yml")" ] || fail "repo compose was modified"
  pass "repo-clone deployment -> detected; refresh via git pull --ff-only"
else
  note "git unavailable - skipping repo-model detection check"
fi

# 4f. Missing install.sh -> actionable failure (shared-template dependency).
d="$tmp_root/noinstall"; mkdir -p "$d"; cp "$UPDATE" "$d/"
if out="$(cd "$d" && bash update.sh --dry-run 2>&1)"; then
  fail "update.sh must fail when install.sh is missing"
fi
printf '%s\n' "$out" | grep -q "install.sh" || fail "missing-install.sh error must name install.sh"
pass "missing install.sh -> clear, actionable failure"

# --- 4g. Manual rollback: documented, digest only, surgical. --------------
HELP="$(bash "$UPDATE" --help)"
for opt in --release --core-image --nodered-image; do
  printf '%s\n' "$HELP" | grep -q -- "$opt" || fail "--help must document ${opt}"
done
pass "--help documents --release / --core-image / --nodered-image"

# Bad values are refused BEFORE anything is touched (exit 2, no side effects).
d="$tmp_root/pinargs"; mkdir -p "$d"; cp "$INSTALL" "$UPDATE" "$d/"
bash "$INSTALL" --print-compose > "$d/docker-compose.yml"
printf 'VP_NODERED_PASSWORD=geheim\n' > "$d/.env"; chmod 600 "$d/.env"
e1="$(sha "$d/.env")"
refused_arg() {
  local rc=0
  (cd "$d" && bash update.sh "$@" >/dev/null 2>&1) || rc=$?
  [ "$rc" -eq 2 ] || fail "update.sh $* must be refused as a bad argument (exit $rc)"
}
refused_arg --tag v1
refused_arg --latest
# shellcheck disable=SC2016
refused_arg --core-image 'foo$(id)'
refused_arg --core-image 'reg.example/core:latest'
refused_arg --nodered-image 'reg.example/nodered:v1'
refused_arg --core-image
[ "$e1" = "$(sha "$d/.env")" ] || fail "a refused argument modified the .env"
pass "tags and invalid references are refused, .env untouched"

# env_set_pin is surgical: only its own key changes, everything else survives
# byte for byte (secrets included), mode stays 600.
d="$tmp_root/pinwrite"; mkdir -p "$d"; cp "$INSTALL" "$UPDATE" "$d/"
bash "$INSTALL" --print-compose > "$d/docker-compose.yml"
printf '# kopf\nVP_WEB_PORT=8484\nVP_NODERED_PASSWORD=streng-geheim\nVP_EDGE_IMAGE_TAG=latest\n' > "$d/.env"; chmod 600 "$d/.env"
one="reg.example/core@sha256:$(printf '1%.0s' $(seq 64))"
two="reg.example/core@sha256:$(printf '2%.0s' $(seq 64))"
(cd "$d" && bash -c ". ./update.sh
  env_set_pin VP_EDGE_CORE_IMAGE '$one'
  env_set_pin VP_EDGE_CORE_IMAGE '$two'
  env_set_pin VP_EDGE_IMAGE_TAG ''") || fail "env_set_pin failed"
[ "$(cat "$d/.env")" = "$(printf '# kopf\nVP_WEB_PORT=8484\nVP_NODERED_PASSWORD=streng-geheim\nVP_EDGE_CORE_IMAGE=%s' "$two")" ] \
  || fail "env_set_pin must replace only its own key and keep every other line"
# shellcheck disable=SC2012  # fixed, known filename - ls is fine and portable here
case "$(ls -l "$d/.env" | cut -c1-10)" in -rw-------) : ;; *) fail ".env lost its 600 permissions" ;; esac
e1="$(sha "$d/.env")"
for bad in "VP_EDGE_CORE_IMAGE reg.example/core:latest" "VP_EDGE_IMAGE_TAG latest" "VP_NODERED_PASSWORD x"; do
  (cd "$d" && bash -c ". ./update.sh; env_set_pin $bad" >/dev/null 2>&1) && fail "env_set_pin accepted: $bad"
done
[ "$e1" = "$(sha "$d/.env")" ] || fail "a refused env_set_pin modified the .env"
pass "env_set_pin: digest references only, its own key only, mode 600"

# --- 4b. The assignment comes from the DEVICE and is the default. ----------
#
# The digests that end up in a pin come from the box's own VERIFIED assignment,
# and a non-ok verdict applies NOTHING. Offline against a canned
# /api/ota/target body - no docker, no core, no network.
d="$tmp_root/fromtarget"; mkdir -p "$d"; cp "$INSTALL" "$UPDATE" "$d/"
ok_json='{"has_target":true,"verdict":"ok","release":"edge-2026.08.0","release_seq":12,"running":false,"images":{"core":"reg.example/edge-app-core@sha256:aaaa","nodered":"reg.example/edge-app-nodered@sha256:bbbb"}}'
got="$(cd "$d" && bash -c ". ./update.sh; target_image_ref '$ok_json' core")"
[ "$got" = "reg.example/edge-app-core@sha256:aaaa" ] \
  || fail "target_image_ref picked the wrong core digest: $got"
got="$(cd "$d" && bash -c ". ./update.sh; target_image_ref '$ok_json' nodered")"
[ "$got" = "reg.example/edge-app-nodered@sha256:bbbb" ] \
  || fail "target_image_ref picked the wrong nodered digest: $got"
# A key that is not in the images object must yield nothing (never a neighbour).
got="$(cd "$d" && bash -c ". ./update.sh; target_image_ref '$ok_json' sidecar")"
[ -z "$got" ] || fail "target_image_ref invented a ref for an absent artifact: $got"

# A REJECTED assignment must abort before anything is pinned; a stubbed curl
# stands in for the device.
mkdir -p "$d/bin"
cat > "$d/bin/curl" <<'STUB'
#!/bin/sh
echo '{"has_target":true,"verdict":"rejected","reason":"Kette gebrochen","release":"edge-2026.08.0"}'
STUB
chmod +x "$d/bin/curl"
out="$(cd "$d" && PATH="$d/bin:$PATH" bash -c '. ./update.sh
  ACTIVE_WEB_PORT=8484
  resolve_release
  echo "PIN=${PIN_CORE_IMAGE:-none}"' 2>&1 || true)"
printf '%s\n' "$out" | grep -q 'nicht anwendbar' \
  || fail "a rejected assignment must be refused loudly: $out"
printf '%s\n' "$out" | grep -q 'PIN=' \
  && fail "a rejected assignment must abort BEFORE anything is pinned"
pass "assignment: digests come from the device's verified target; a non-ok verdict applies nothing"

# --- 4c. A MISSING trust-set: name the fix, download NOTHING. -------------
#
# The most common reason a rejected assignment on an EXISTING box: the
# root-signed trust-set was never placed under /data/ota (the first live
# rollout died on exactly this). Two properties, and the second is the
# security-relevant one:
#
#   * update.sh RECOGNISES the reason and prints the concrete fix - both the
#     automated form (`install.sh --refresh-trust`) and the manual two-liner,
#     because install.sh need not be present next to a hand-deployed box.
#   * update.sh NEVER downloads a trust-set. A RUNNING box must not fetch the
#     revocation anchor over the network - that would let it travel the very
#     channel it revokes. Install time is the sanctioned TOFU moment, not
#     update time.
cat > "$d/bin/curl" <<'STUB'
#!/bin/sh
echo '{"has_target":true,"verdict":"rejected","reason":"Das Vertrauens-Set oder seine Signatur fehlt.","release":"edge-2026.08.0"}'
STUB
chmod +x "$d/bin/curl"
out="$(cd "$d" && PATH="$d/bin:$PATH" bash -c '. ./update.sh
  ACTIVE_WEB_PORT=8484
  resolve_release
  echo "PIN=${PIN_CORE_IMAGE:-none}"' 2>&1 || true)"
printf '%s\n' "$out" | grep -q -- '--refresh-trust' \
  || fail "a missing trust-set must name the automated fix: $out"
printf '%s\n' "$out" | grep -q 'docker compose cp trust-set.json core:/data/ota/trust-set.json' \
  || fail "a missing trust-set must also name the manual path: $out"
printf '%s\n' "$out" | grep -q 'PIN=' \
  && fail "a missing trust-set must abort BEFORE anything is pinned"
pass "missing trust-set: fix named (automated + manual), nothing downloaded, nothing pinned"

# --- 4d. A whole update, against stand-ins: assigned release or nothing. --
# Intent: update.sh takes the assigned release by itself and writes only digest
# references; a box without verified release stays exactly as it was.
if docker compose version >/dev/null 2>&1; then
  # shellcheck source=test/lib/box-stubs.sh
  . test/lib/box-stubs.sh
  old_box() { # old_box <dir>: installer compose and .env as they were on :latest
    mkdir -p "$1"; cp "$INSTALL" "$UPDATE" "$1/"
    { printf '%s\n' '# @voltpilot-edge-install: generated docker-compose.yml' 'name: voltpilot-edge' 'services:'
      for svc in core nodered updater; do
        printf '  %s:\n    image: ${VP_EDGE_%s_IMAGE:-reg.example/edge-app-%s:${VP_EDGE_IMAGE_TAG:-latest}}\n' \
          "$svc" "${svc^^}" "$svc"
      done; } > "$1/docker-compose.yml"
    printf 'VP_NODERED_PASSWORD=geheim\nVP_LAN_HOST=192.168.0.2:8484\nVP_EDGE_IMAGE_TAG=latest\n' > "$1/.env"
  }
  run_update() { # run_update <dir> <args...>
    local dir="$1"; shift
    (cd "$dir" && env PATH="$tmp_root/bin:$PATH" DOCKER_CONFIG="$tmp_root/docker-config" \
       bash update.sh --non-interactive "$@") > "$dir.log" 2>&1
  }
  box_stubs "$tmp_root"
  target() { # target <images-json>
    printf '{"has_target":true,"verdict":"ok","release":"edge-2026.12.1","release_seq":7,"images":%s}\n' "$1" \
      > "$tmp_root/target.json"
  }
  untouched() { # untouched <why>
    : > "$tmp_root/docker.log"
    run_update "$d" && fail "$1: update.sh must stop"
    [ "$before" = "$(sha "$d/docker-compose.yml") $(sha "$d/.env")" ] || fail "$1: compose or .env changed"
    grep -qE '(^| )(pull|up)( |$)' "$tmp_root/docker.log" && fail "$1: something was pulled or started"
    return 0
  }

  d="$tmp_root/unassigned"; old_box "$d"
  before="$(sha "$d/docker-compose.yml") $(sha "$d/.env")"
  rm -f "$tmp_root/target.json"
  untouched "no assignment"
  target "{\"core\":\"$BOX_DIGEST_CORE\",\"nodered\":\"$BOX_DIGEST_NODERED\"}"
  untouched "assignment without updater digest on an unpinned box"
  pass "a :latest box without verified assignment stays exactly as it was"

  d="$tmp_root/assigned"; old_box "$d"
  target "{\"core\":\"$BOX_DIGEST_CORE\",\"nodered\":\"$BOX_DIGEST_NODERED\",\"updater\":\"$BOX_DIGEST_UPDATER\"}"
  run_update "$d" || { cat "$d.log" >&2; fail "update to the assigned release failed"; }
  got="$(cd "$d" && docker compose config --images | sort)"
  want="$(printf '%s\n' "$BOX_DIGEST_CORE" "$BOX_DIGEST_NODERED" "$BOX_DIGEST_UPDATER" | sort)"
  [ "$got" = "$want" ] || fail "update did not pin the assigned digests: $got"
  grep -q '^VP_EDGE_IMAGE_TAG=' "$d/.env" && fail "the old tag lever is still in the .env"
  grep -qx 'VP_NODERED_PASSWORD=geheim' "$d/.env" || fail "update dropped the secret"
  pass "plain ./update.sh takes the assigned release: three digest pins, no tag"

  # Afterwards: no assignment keeps the pins, and an older release without an
  # updater digest keeps the updater pin.
  rm -f "$tmp_root/target.json"
  run_update "$d" || { cat "$d.log" >&2; fail "a pinned box without assignment must still update"; }
  [ "$(cd "$d" && docker compose config --images | sort)" = "$want" ] || fail "pins lost without assignment"
  newer="${BOX_DIGEST_CORE%@*}@sha256:$(printf '4%.0s' $(seq 64))"
  target "{\"core\":\"$newer\",\"nodered\":\"$BOX_DIGEST_NODERED\"}"
  run_update "$d" || { cat "$d.log" >&2; fail "older release on a pinned box failed"; }
  grep -qx "VP_EDGE_CORE_IMAGE=$newer" "$d/.env" || fail "a release without updater digest was not applied to core"
  grep -qx "VP_EDGE_UPDATER_IMAGE=$BOX_DIGEST_UPDATER" "$d/.env" || fail "updater pin lost"
  pass "pinned box: keeps its pins without assignment and the updater pin for older releases"

  # A hand-edited compose that ignores the pins starts nothing.
  d="$tmp_root/handmade"; old_box "$d"
  printf 'services:\n  core:\n    image: reg.example/custom:1\n' > "$d/docker-compose.yml"
  target "{\"core\":\"$BOX_DIGEST_CORE\",\"nodered\":\"$BOX_DIGEST_NODERED\",\"updater\":\"$BOX_DIGEST_UPDATER\"}"
  : > "$tmp_root/docker.log"
  run_update "$d" && fail "a compose that ignores the pins must stop the update"
  grep -qE '(^| )(pull|up)( |$)' "$tmp_root/docker.log" && fail "hand-edited compose was started"
  pass "a compose that ignores the digest pins -> nothing pulled or started"

  # A signed release directory works without any assignment.
  if command -v go >/dev/null 2>&1 && command -v openssl >/dev/null 2>&1; then
    rm -f "$tmp_root/target.json"
    box_release "$tmp_root/release" || fail "could not sign the test release"
    d="$tmp_root/byrelease"; old_box "$d"; box_scripts "$d" "$tmp_root/release"
    # Intent: a running box verifies --release against the trust-set it already
    # holds, never one from the network or from beside the release.
    box_release "$tmp_root/other" || fail "could not sign the second test release"
    mkdir -p "$tmp_root/box-ota"
    # Same root, but the box's set does not list the release key (a revoked
    # key): only the set beside the release would still accept it.
    cp "$tmp_root/other/trust-set.json" "$tmp_root/box-ota/"
    (cd core && go run ./cmd/vp-ota sign --key "$tmp_root/release/root-test.key" --domain trust-set \
       --in "$tmp_root/box-ota/trust-set.json" >/dev/null) || fail "could not sign the box's trust set"
    before="$(sha "$d/docker-compose.yml") $(sha "$d/.env")"
    mkdir -p "$tmp_root/tmpd"
    TMPDIR="$tmp_root/tmpd" run_update "$d" --release "$tmp_root/release" && fail "--release trusted a set other than the box's own"
    [ "$before" = "$(sha "$d/docker-compose.yml") $(sha "$d/.env")" ] || fail "refused --release wrote something"
    box_scripts "$d" "$tmp_root/release"
    cp "$tmp_root/release/trust-set.json" "$tmp_root/release/trust-set.json.sig" "$tmp_root/box-ota/"
    : > "$tmp_root/curl.log"
    TMPDIR="$tmp_root/tmpd" run_update "$d" --release "$tmp_root/release" || { cat "$d.log" >&2; fail "--release failed"; }
    [ -z "$(ls -A "$tmp_root/tmpd")" ] || fail "--release left temporary files behind: $(ls -A "$tmp_root/tmpd")"
    [ "$(cd "$d" && docker compose config --images | sort)" = "$want" ] || fail "--release did not pin the signed digests"
    grep -q 'trust-set' "$tmp_root/curl.log" && fail "update.sh requested a trust-set over the network"
    pass "--release: verified against the box's own trust-set, none requested; three digest pins"

    # An older release names no updater: the box keeps its own pin; a box
    # without one is refused. valid_until in the past is advisory.
    box_releases_old() {
      BOX_VALID_UNTIL=2020-01-01T00:00:00Z box_release "$1" "core=$newer" "nodered=$BOX_DIGEST_NODERED" \
        || fail "could not sign the older release"
      box_scripts "$d" "$1"
      cp "$1/trust-set.json" "$1/trust-set.json.sig" "$tmp_root/box-ota/"
    }
    box_releases_old "$tmp_root/oldrelease"
    run_update "$d" --release "$tmp_root/oldrelease" || { cat "$d.log" >&2; fail "rollback to an older release failed"; }
    grep -qx "VP_EDGE_CORE_IMAGE=$newer" "$d/.env" || fail "older release not applied to core"
    grep -qx "VP_EDGE_UPDATER_IMAGE=$BOX_DIGEST_UPDATER" "$d/.env" || fail "older release lost the updater pin"
    grep -q 'valid_until' "$d.log" || fail "a passed valid_until must be mentioned"
    d="$tmp_root/oldonunpinned"; old_box "$d"; box_releases_old "$tmp_root/oldrelease2"
    before="$(sha "$d/docker-compose.yml") $(sha "$d/.env")"
    run_update "$d" --release "$tmp_root/oldrelease2" && fail "no updater anywhere: --release must stop"
    [ "$before" = "$(sha "$d/docker-compose.yml") $(sha "$d/.env")" ] || fail "refused older release wrote something"
    pass "--release of an older release: keeps the updater pin, refuses without one; past valid_until only noted"

    # Intent: a plain update never undoes the updater's rollback or runs into a
    # swap it is doing; --release stays the deliberate override.
    d="$tmp_root/rolledback"; old_box "$d"; box_scripts "$d" "$tmp_root/release"
    cp "$tmp_root/release/trust-set.json" "$tmp_root/release/trust-set.json.sig" "$tmp_root/box-ota/"
    target "{\"core\":\"$BOX_DIGEST_CORE\",\"nodered\":\"$BOX_DIGEST_NODERED\",\"updater\":\"$BOX_DIGEST_UPDATER\"}"
    before="$(sha "$d/docker-compose.yml") $(sha "$d/.env")"
    state() { printf '{\n  "state": "%s",\n  "release": "edge-2026.12.1"\n}\n' "$1" > "$tmp_root/box-ota/updater-state.json"; }
    for st in rolled_back downloading applying self_test; do
      state "$st"
      untouched "updater state $st"
    done
    grep -q 'wendet gerade' "$d.log" || fail "the refusal must say that the updater is applying"
    state rolled_back
    run_update "$d" --release "$tmp_root/release" || { cat "$d.log" >&2; fail "--release must override a rollback"; }
    # A stopped updater leaves its last state behind and must not block.
    : > "$tmp_root/updater-stopped"
    state applying
    run_update "$d" || { cat "$d.log" >&2; fail "a stopped updater must not block the update"; }
    rm -f "$tmp_root/updater-stopped"
    state succeeded
    run_update "$d" || { cat "$d.log" >&2; fail "a finished updater must not block the update"; }
    rm -f "$tmp_root/box-ota/updater-state.json"
    pass "rolled back or in progress: plain update changes nothing; a stopped updater and --release pass"
  else
    note "go / openssl unavailable - skipping the --release proof"
  fi
else
  note "docker compose (v2) unavailable - skipping the whole-update proof"
fi

# --- 5. docker compose validity of the merged templates (docker-gated). ---
if docker compose version >/dev/null 2>&1; then
  d="$tmp_root/merge"; mkdir -p "$d"
  bash "$UPDATE" --print-compose > "$d/docker-compose.yml"
  bash "$UPDATE" --print-hostnet > "$d/docker-compose.hostnet.yml"
  if env -i PATH="$PATH" HOME="${HOME:-/tmp}" docker compose --project-directory "$d" \
       -f "$d/docker-compose.yml" -f "$d/docker-compose.hostnet.yml" config >/dev/null 2>&1; then
    pass "docker compose config accepts base + hostnet override merged"
  else
    fail "'docker compose config' rejected the merged base + hostnet templates"
  fi
else
  note "docker compose (v2) unavailable - skipping merged-config validity check"
fi

# --- 6. shellcheck (if present) - update.sh AND the sourced install.sh. ---
if command -v shellcheck >/dev/null 2>&1; then
  if shellcheck "$UPDATE" "$INSTALL"; then pass "shellcheck clean (update.sh + install.sh)"; else fail "shellcheck reported issues"; fi
else
  note "shellcheck unavailable - skipping lint"
fi

echo "== self-check OK =="
