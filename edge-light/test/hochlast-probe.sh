#!/usr/bin/env bash
# Eine ganze Hochlastzeit ohne Cloud mit dem ECHTEN Programm der Box unter
# qemu-user im Container (Edge Light: linux/mipsle wie auf dem Mango), ohne
# Hardware:
#
#   1. Die Box bekommt den Plan mit der Bezugsgrenze (Cloud = ihr eigener Bus).
#   2. Neustart mit toter Cloud-Adresse: ab hier gibt es keinen Fahrplan und
#      keine Verbindung mehr, nur den gespeicherten Plan.
#   3. Eine gestellte Anlage (hochlast-anlage.py) spielt die Zeit davor, das
#      Fenster mit Lastspitzen und die Zeit danach und prueft: Ladung
#      bereithalten, Bezug unter der Grenze, Warnung "knapp", danach
#      Eigenverbrauch.
#
# Nicht belegt: ein echtes Geraet, ein echter Wechselrichter und die volle Dauer
# einer Hochlastzeit (das Fenster dauert hier FENSTER_SEKUNDEN).
# Braucht Docker (mit Netz fuer die Pakete im Container) und Go laut go.mod.
#
#   edge-light/test/hochlast-probe.sh
#   VP_PROBE_BOX=industrie edge-light/test/hochlast-probe.sh  (edge-industrie/test/hochlast-probe.sh)
# shellcheck source=edge-light/scripts/lib.sh
source "$(dirname "$0")/../scripts/lib.sh"

command -v docker >/dev/null 2>&1 || { echo "FEHLER: Docker fehlt" >&2; exit 1; }

case "${VP_PROBE_BOX:-light}" in
  light) programm=vp-edge-light arch=(GOARCH=mipsle GOMIPS=softfloat) qemu=qemu-mipsel ;;
  industrie) programm=vp-edge-industrie arch=(GOARCH=arm GOARM=7) qemu=qemu-arm ;;
  *) echo "FEHLER: VP_PROBE_BOX ist light oder industrie" >&2; exit 2 ;;
esac

WORK="$(mktemp -d "${TMPDIR:-/tmp}/vp-hochlast-probe.XXXXXX")"
trap 'if [ "${KEEP_WORK:-}" = 1 ]; then echo "    Arbeitsordner: $WORK"; else rm -rf "$WORK"; fi' EXIT

case "$(docker info --format '{{.Architecture}}')" in
  x86_64 | amd64) simarch=amd64 ;;
  aarch64 | arm64) simarch=arm64 ;;
  *) echo "FEHLER: unbekannte Docker-Architektur" >&2; exit 1 ;;
esac

# Die Bauziele liegen im Arbeitsordner; der Go-Container ohne lokales Go saehe
# sie dort nicht, darum erst unter dist/ bauen.
DIST="$LIGHT_DIR/dist/hochlast-probe"
mkdir -p "$DIST"
echo "--- baue $programm (${arch[*]}) und das Bus-Werkzeug"
go_run GOOS=linux CGO_ENABLED=0 "${arch[@]}" -- build -o "$(core_rel "$DIST/box")" "./cmd/$programm"
go_run GOOS=linux CGO_ENABLED=0 "GOARCH=$simarch" -- build -o "$(core_rel "$DIST/vp-mqtt-pub")" ./cmd/vp-mqtt-pub
cp "$DIST/box" "$DIST/vp-mqtt-pub" "$LIGHT_DIR/test/hochlast-anlage.py" "$WORK/"
rm -rf "$DIST"

echo "--- starte $programm unter $qemu"
docker run --rm -v "$WORK":/probe:ro -e QEMU="$qemu" -e FENSTER="${FENSTER_SEKUNDEN:-300}" debian:trixie-slim sh -euc '
  apt-get update -qq >/dev/null
  apt-get install -y -qq qemu-user curl python3-paho-mqtt >/dev/null 2>&1
  export VP_DATA_DIR=/tmp/vp VP_HTTP_ADDR=127.0.0.1:8484 VP_LOCAL_MQTT_ADDR=127.0.0.1:1883 \
    VP_PORTAL_BASE_URL=http://127.0.0.1:9 VP_MIRROR_PORT=11502 VP_OCPP_ENABLED=false \
    VP_CONTROL_ENABLED=true VP_SETPOINT_INTERVAL_SECONDS=1 \
    VP_DEV_TENANT_ID=00000000-0000-0000-0000-000000000001 \
    VP_DEV_SITE_ID=00000000-0000-0000-0000-000000000002 \
    VP_DEV_DEVICE_ID=00000000-0000-0000-0000-000000000003
  mkdir -p "$VP_DATA_DIR"
  BOX_PID=
  fail() { echo "FEHLER: $1"; echo "--- Protokoll der Box"; tail -40 /tmp/box.log; exit 1; }
  starte() {
    VP_DEV_CLOUD_URL="$1" "$QEMU" /probe/box >>/tmp/box.log 2>&1 &
    BOX_PID=$!
    for i in $(seq 1 90); do curl -fsS http://127.0.0.1:8484/health >/dev/null 2>&1 && return 0; sleep 1; done
    fail "Box kam nicht hoch"
  }

  starte tcp://127.0.0.1:1883
  jetzt=$(date +%s)
  python3 /probe/hochlast-anlage.py plan /tmp/plan.json $((jetzt + 90)) $((jetzt + 90 + FENSTER))
  topic="ems/$VP_DEV_TENANT_ID/$VP_DEV_SITE_ID/$VP_DEV_DEVICE_ID/schedule"
  for i in $(seq 1 30); do
    /probe/vp-mqtt-pub -broker tcp://127.0.0.1:1883 -topic "$topic" -file /tmp/plan.json -retain >/dev/null
    grep -q "\"windows\"" "$VP_DATA_DIR/plan.json" 2>/dev/null && break
    sleep 1
  done
  grep -q "\"windows\"" "$VP_DATA_DIR/plan.json" || fail "der Plan mit Bezugsgrenze kam nicht an"
  echo "    ok: Plan mit Bezugsgrenze gespeichert"

  kill "$BOX_PID"; wait "$BOX_PID" 2>/dev/null || true
  starte tcp://127.0.0.1:9
  echo "    ok: Box neu gestartet, Cloud nicht erreichbar"
  python3 /probe/hochlast-anlage.py lauf /tmp/plan.json 1883 8484 || fail "die Hochlastzeit wurde nicht gehalten"
  kill -0 "$BOX_PID" 2>/dev/null || fail "die Box ist abgestuerzt"
  if grep -E "panic|fatal error|SIGBUS" /tmp/box.log; then fail "Laufzeitfehler im Protokoll"; fi
  echo "--- Probe bestanden"
'
