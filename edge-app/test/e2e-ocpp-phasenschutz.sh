#!/usr/bin/env bash
# Der OCPP-Beweis fuer den Phasenschutz am Hausanschluss (VOE-597), auf beiden
# Linien: CORE_CMD=vp-edge-light (Vorgabe) oder CORE_CMD=vp-edge-industrie.
#
# Gefahren wird das echte Programm gegen eine Ladesaeule aus dem Simulator
# (vp-ocpp-sim, echte Websockets) und einen nachgestellten Shelly Pro 3EM am
# Netzanschluss (echtes HTTP, Antwortform Shelly.GetStatus). Sein Strom je Phase
# ist der Hausstrom plus das, was die simulierte Saeule gerade zieht: ein
# geschlossener Regelkreis. Kein echtes Geraet, keine Kundenbox.
#
#   P1  ohne Schutzbedarf  das Auto (3 x 16 A) laedt mit 11 kW, der Haushalt ist klein
#   P2  Kochfeld auf L1    24 A Haus bei 35 A Sicherung: die Saeule zieht 4,83 kW (7 A)
#   P3  Kochfeld aus       nach der 60-s-Frist laedt das Auto wieder mit 11 kW
#
#   edge-app/test/e2e-ocpp-phasenschutz.sh
set -euo pipefail

command -v jq >/dev/null || { echo "FAIL: jq fehlt" >&2; exit 1; }
command -v python3 >/dev/null || { echo "FAIL: python3 fehlt (der Zaehler der Probe)" >&2; exit 1; }

cd "$(dirname "$0")/.."

CORE_CMD="${CORE_CMD:-vp-edge-light}"
WORK="$(mktemp -d)"
CORE_PID=""
SIM_PID=""
METER_PID=""

WEB_PORT=28705
BUS_PORT=28706
OCPP_PORT=28707
METER_PORT=28708
S_STATUS=127.0.0.1:28711
BOX="http://127.0.0.1:${WEB_PORT}"
CP=WALLBOX-1

cleanup() {
  echo "--- cleanup"
  for pid in "$SIM_PID" "$CORE_PID" "$METER_PID"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  for log in core sim meter; do
    [ -f "$WORK/$log.log" ] && { echo "--- $log.log (Ende)" >&2; tail -n 25 "$WORK/$log.log" >&2; }
  done
  exit 1
}
pass() { echo "  PASS  $*"; }

drawn() { curl -sf "http://${S_STATUS}/status" | jq -r '.total_kw'; }
draws() { awk -v a="$(drawn)" -v b="$1" 'BEGIN{d=a-b; if(d<0)d=-d; exit (d<=0.05)?0:1}'; }

# haelt <warte-s> <halte-s> <kW> - warte auf die Leistung UND verlange, dass sie haelt.
haelt() {
  local deadline=$(( $(date +%s) + $1 )) seen=0
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if draws "$3"; then seen=1; break; fi
    sleep 0.5
  done
  [ "$seen" -eq 1 ] || fail "die Saeule zieht $(drawn) kW statt $3 kW (nach $1 s)"
  deadline=$(( $(date +%s) + $2 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    draws "$3" || fail "die Saeule haelt $3 kW nicht ($(drawn) kW)"
    sleep 1
  done
}

waitfor() {
  local deadline=$(( $(date +%s) + $1 )) what="$2"; shift 2
  while [ "$(date +%s)" -lt "$deadline" ]; do
    "$@" >/dev/null 2>&1 && return 0
    sleep 0.3
  done
  fail "timeout beim Warten auf: $what"
}

start_core() {
  VP_DATA_DIR="$WORK/data" \
  VP_HTTP_ADDR="127.0.0.1:${WEB_PORT}" \
  VP_LOCAL_MQTT_ADDR="127.0.0.1:${BUS_PORT}" \
  VP_OCPP_ENABLED=true VP_OCPP_PORT="${OCPP_PORT}" \
  VP_CONTROL_ENABLED=true VP_CONSUMER_CONTROL_ENABLED=true \
  VP_DEV_TENANT_ID=00000000-0000-0000-0000-000000000001 \
  VP_DEV_SITE_ID=00000000-0000-0000-0000-000000000002 \
  VP_DEV_DEVICE_ID=00000000-0000-0000-0000-000000000003 \
  VP_DEV_CLOUD_URL="tcp://127.0.0.1:1" \
    "$WORK/$CORE_CMD" >>"$WORK/core.log" 2>&1 &
  CORE_PID=$!
  waitfor 30 "die Box antwortet" curl -sf "${BOX}/health"
}

echo "=== Phasenschutz-Probe (${CORE_CMD}) ==="
( cd core && go build -o "$WORK/$CORE_CMD" "./cmd/$CORE_CMD" )
( cd core && go build -o "$WORK/vp-ocpp-sim" ./cmd/vp-ocpp-sim )

# Der Zaehler: Hausstrom je Phase aus house.txt plus der Ladestrom der Saeule.
echo "3 2 4" >"$WORK/house.txt"
cat >"$WORK/meter.py" <<'PY'
import json, sys, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
house, sim, port = sys.argv[1], sys.argv[2], int(sys.argv[3])
class Meter(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            car = json.load(urllib.request.urlopen(sim, timeout=2))["total_kw"] * 1000 / 690
        except Exception:
            car = 0
        em, total = {"id": 0}, 0
        for phase, amps in zip("abc", open(house).read().split()):
            current = float(amps) + car
            em[phase + "_current"] = round(current, 3)
            em[phase + "_voltage"] = 230.4
            em[phase + "_act_power"] = round(current * 230.4, 1)
            total += current * 230.4
        em["total_act_power"] = round(total, 1)
        body = json.dumps({"em:0": em}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args):
        pass
HTTPServer(("127.0.0.1", port), Meter).serve_forever()
PY
python3 -I "$WORK/meter.py" "$WORK/house.txt" "http://${S_STATUS}/status" "$METER_PORT" >"$WORK/meter.log" 2>&1 &
METER_PID=$!

mkdir -p "$WORK/data"
start_core
curl -sf -X POST "${BOX}/api/ocpp/settings" -H 'Content-Type: application/json' \
  -d '{"grid_limit_kw":24,"margin_pct":10,"min_power_kw":1,"rotation_minutes":15,"max_house_load_kw":5}' >/dev/null \
  || fail "Standort-Einstellungen abgelehnt"
# Die Hauptsicherung kommt nur aus dem Lade-Konfigurationsdokument der Cloud; die
# Probe laeuft ohne Cloud und legt den gespeicherten Stand selbst an.
kill "$CORE_PID"; wait "$CORE_PID" 2>/dev/null || true
jq '.main_fuse_a = 35' "$WORK/data/lastmgmt.json" >"$WORK/lastmgmt.json"
cp "$WORK/lastmgmt.json" "$WORK/data/lastmgmt.json"
start_core
antwort="$(curl -s -X POST "${BOX}/api/sources" -H 'Content-Type: application/json' \
  -d "{\"role\":\"grid-meter\",\"label\":\"Netzanschluss\",\"brand\":\"shelly\",\"model\":\"shelly-pro-3em\",\"connection\":{\"ip\":\"127.0.0.1\",\"port\":${METER_PORT}}}")"
jq -e '.source.id' <<<"$antwort" >/dev/null || fail "Netz-Zaehler abgelehnt: $antwort"
curl -sf -X POST "${BOX}/api/ocpp/chargers" -H 'Content-Type: application/json' \
  -d "{\"id\":\"${CP}\",\"label\":\"${CP}\",\"rated_kw\":11,\"connectors\":1}" >/dev/null \
  || fail "Ladepunkt ${CP} konnte nicht eingetragen werden"

"$WORK/vp-ocpp-sim" --csms "ws://127.0.0.1:${OCPP_PORT}/ocpp" --id "$CP" \
  --connectors 1 --status "$S_STATUS" >>"$WORK/sim.log" 2>&1 &
SIM_PID=$!
commissioned() {
  curl -sf "http://${S_STATUS}/status" | jq -e '[.profiles[].Purpose] | index("TxDefaultProfile") != null' >/dev/null
}
waitfor 60 "die Saeule ist eingerichtet" commissioned
# Lesungen ohne Auto: dagegen wird der Ladestart gemessen. Verglichen wird erst mit
# einer Lesung, die 15 s vor der ersten Meldung der Saeule liegt.
sleep 20

echo "--- P1: Auto steckt an"
curl -sf -X POST "http://${S_STATUS}/plug?connector=1&demand=11&min=4&phases=3" >/dev/null || fail "Auto steckt nicht an"
haelt 60 10 11
pass "P1: das Auto laedt mit $(drawn) kW"

echo "--- P2: Kochfeld auf L1"
echo "24 2 4" >"$WORK/house.txt"
haelt 45 20 4.83
pass "P2: 24 A Haus auf L1 bei 35 A Sicherung, die Saeule zieht $(drawn) kW (7 A je Phase)"

echo "--- P3: Kochfeld aus"
echo "3 2 4" >"$WORK/house.txt"
haelt 150 10 11
pass "P3: die Saeule zieht wieder $(drawn) kW"

echo
echo "== Probe OK: P1 · P2 · P3 (${CORE_CMD}) =="
