# shellcheck shell=bash
# Stand-ins and a throwaway-signed Docker release for the installer/updater
# self-checks. Sourced, not executed.
#
# box_stubs <dir>   docker + curl in <dir>/bin: `compose config` goes to the real
#                   compose (so pins really resolve), everything that would pull
#                   or start something is only recorded in <dir>/docker.log.
#                   `compose cp core:/data/ota/<file>` copies from <dir>/box-ota.
#                   The updater counts as running unless <dir>/updater-stopped
#                   exists.
#                   curl records each URL in <dir>/curl.log and answers /health
#                   and, if <dir>/target.json exists, /api/ota/target; every
#                   other URL fails.
# box_release <dir> [artifact...]   release.json + trust-set signed by fresh keys
#                   with the repo's own signer (vp-ota); the root goes to
#                   <dir>/root.json.

box_stubs() {
  local dir="$1" real
  real="$(command -v docker)"
  mkdir -p "$dir/bin" "$dir/docker-config"
  printf '{"auths":{"git.tecmaxx.de":{}}}\n' > "$dir/docker-config/config.json"
  cat > "$dir/bin/docker" <<STUB
#!/bin/sh
printf '%s\n' "\$*" >> "$dir/docker.log"
case " \$* " in
  *" cp core:/data/ota/"*)
    for a; do case "\$a" in core:/data/ota/*) src="$dir/box-ota/\${a##*/}" ;; esac; dst="\$a"; done
    cp "\$src" "\$dst" 2>/dev/null || exit 1 ;;
  *" config "*) unset DOCKER_CONFIG; exec "$real" "\$@" ;;
  *" version "*|" --version "*) echo "Docker version stand-in" ;;
  *" ps --status running --services "*)
    printf 'core\nnodered\n'
    [ -f "$dir/updater-stopped" ] || echo updater ;;
esac
STUB
  cat > "$dir/bin/curl" <<STUB
#!/bin/sh
for url; do :; done
printf '%s\n' "\$url" >> "$dir/curl.log"
case "\$url" in
  */health) echo '{"ref":"edge-selfch","pairing_state":"verbunden","cloud_connected":true}' ;;
  */api/ota/target) [ -f "$dir/target.json" ] && cat "$dir/target.json" || exit 22 ;;
  */api/ota/applied) echo '{}' ;;
  *) exit 22 ;;
esac
STUB
  chmod +x "$dir/bin/docker" "$dir/bin/curl"
}

BOX_DIGEST_CORE="git.tecmaxx.de/mamotec/voltpilot-ems/edge-app-core@sha256:$(printf '1%.0s' $(seq 64))"
BOX_DIGEST_NODERED="git.tecmaxx.de/mamotec/voltpilot-ems/edge-app-nodered@sha256:$(printf '2%.0s' $(seq 64))"
BOX_DIGEST_UPDATER="git.tecmaxx.de/mamotec/voltpilot-ems/edge-app-updater@sha256:$(printf '3%.0s' $(seq 64))"

box_release() {
  local dir core a
  mkdir -p "$1"
  dir="$(cd "$1" && pwd)"
  shift
  [ $# -gt 0 ] || set -- "core=$BOX_DIGEST_CORE" "nodered=$BOX_DIGEST_NODERED" "updater=$BOX_DIGEST_UPDATER"
  core="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../core" && pwd)"
  local args=()
  for a in "$@"; do args+=(--artifact "$a"); done
  (
    cd "$core" || exit 1
    go run ./cmd/vp-ota keygen --id root-test --role root --out "$dir" >/dev/null &&
    go run ./cmd/vp-ota keygen --id rel-test --role release --out "$dir" >/dev/null &&
    go run ./cmd/vp-ota trust-set --key "$dir/rel-test.pub" --out "$dir/trust-set.json" >/dev/null &&
    go run ./cmd/vp-ota sign --key "$dir/root-test.key" --domain trust-set --in "$dir/trust-set.json" >/dev/null &&
    go run ./cmd/vp-ota manifest --release edge-2026.12.1 --seq 7 --commit 0123456789ab \
      --key-id rel-test ${BOX_VALID_UNTIL:+--valid-until "$BOX_VALID_UNTIL"} "${args[@]}" --out "$dir/release.json" >/dev/null &&
    go run ./cmd/vp-ota sign --key "$dir/rel-test.key" --domain release --in "$dir/release.json" >/dev/null
  ) || return 1
  python3 -I -c 'import json,sys
k=json.load(open(sys.argv[1]))
print(json.dumps({k["key_id"]:k["public_key"]}, separators=(",",":")))' "$dir/root-test.pub" > "$dir/root.json"
}

# box_scripts <target-dir> <release-dir>: install.sh/update.sh as shipped, only
# the trust anchor swapped for the throwaway root.
box_scripts() {
  mkdir -p "$1"
  sed "s|^OTA_ROOT_KEYS=.*|OTA_ROOT_KEYS='$(cat "$2/root.json")'|" install.sh > "$1/install.sh"
  cp update.sh "$1/update.sh"
}
