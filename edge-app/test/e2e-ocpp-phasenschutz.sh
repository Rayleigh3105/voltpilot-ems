#!/usr/bin/env bash
# Der OCPP-Beweis fuer den Phasenschutz am Hausanschluss (VOE-597), auf beiden
# Linien: CORE_CMD=vp-edge-light (Vorgabe) oder CORE_CMD=vp-edge-industrie.
#
# Gefahren wird das echte Programm gegen eine Ladesaeule aus dem Simulator
# (vp-ocpp-sim, echte Websockets) und einen nachgestellten Zaehler am
# Netzanschluss (echtes HTTP bzw. Modbus TCP). Sein Strom je Phase ist der
# Hausstrom plus das, was die simulierte Saeule gerade zieht: ein geschlossener
# Regelkreis. Kein echtes Geraet, keine Kundenbox.
#
# ZAEHLER waehlt den Zaehler: shelly (Vorgabe, Shelly Pro 3EM), huawei (Smart
# Power Sensor, Register 37100 ff.), sunspec (Zaehlermodell 213), fronius (Solar
# API, Antwortform GetMeterRealtimeData) oder kostal (KSEM am PLENTICORE,
# Register 222 ff.). Die Registerlagen sind die der Herstellerunterlagen.
#
#   P1  ohne Schutzbedarf  das Auto (3 x 16 A) laedt mit 11 kW, der Haushalt ist klein
#   P2  Kochfeld auf L1    24 A Haus bei 35 A Sicherung: die Saeule zieht 4,83 kW (7 A)
#   P3  Kochfeld aus       nach der 60-s-Frist laedt das Auto wieder mit 11 kW
#
#   edge-app/test/e2e-ocpp-phasenschutz.sh
#   ZAEHLER=huawei CORE_CMD=vp-edge-industrie edge-app/test/e2e-ocpp-phasenschutz.sh
set -euo pipefail

command -v jq >/dev/null || { echo "FAIL: jq fehlt" >&2; exit 1; }
command -v python3 >/dev/null || { echo "FAIL: python3 fehlt (der Zaehler der Probe)" >&2; exit 1; }

cd "$(dirname "$0")/.."

CORE_CMD="${CORE_CMD:-vp-edge-light}"
ZAEHLER="${ZAEHLER:-shelly}"
case "$ZAEHLER" in shelly|huawei|sunspec|fronius|kostal) ;; *) echo "FAIL: ZAEHLER=$ZAEHLER" >&2; exit 1 ;; esac
WORK="$(mktemp -d)"
CORE_PID=""
SIM_PID=""
METER_PID=""

# PORT_BASIS verschiebt alle Ports, damit mehrere Laeufe nebeneinander passen.
PORT_BASIS="${PORT_BASIS:-28700}"
WEB_PORT=$((PORT_BASIS + 5))
BUS_PORT=$((PORT_BASIS + 6))
OCPP_PORT=$((PORT_BASIS + 7))
METER_PORT=$((PORT_BASIS + 8))
S_STATUS=127.0.0.1:$((PORT_BASIS + 11))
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

echo "=== Phasenschutz-Probe (${CORE_CMD}, Zaehler ${ZAEHLER}) ==="
( cd core && go build -o "$WORK/$CORE_CMD" "./cmd/$CORE_CMD" )
( cd core && go build -o "$WORK/vp-ocpp-sim" ./cmd/vp-ocpp-sim )

# Der Zaehler: Hausstrom je Phase aus house.txt plus der Ladestrom der Saeule.
echo "3 2 4" >"$WORK/house.txt"
cat >"$WORK/meter.py" <<'PY'
import json, socketserver, struct, sys, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
kind, house, sim, port = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
V = 230.4

def amps():
    try:
        car = json.load(urllib.request.urlopen(sim, timeout=2))["total_kw"] * 1000 / 690
    except Exception:
        car = 0
    return [float(a) + car for a in open(house).read().split()]

def shelly():
    em = {"id": 0}
    for phase, current in zip("abc", amps()):
        em[phase + "_current"] = round(current, 3)
        em[phase + "_voltage"] = V
        em[phase + "_act_power"] = round(current * V, 1)
    em["total_act_power"] = round(sum(a * V for a in amps()), 1)
    return {"em:0": em}

# Solar API V1: der Zaehler am Einspeisepunkt (Meter_Location_Current 0).
def fronius(path):
    a = amps()
    head = {"Status": {"Code": 0}}
    if path.startswith("/solar_api/v1/GetPowerFlowRealtimeData"):
        return {"Head": head, "Body": {"Data": {"Site": {"P_Grid": round(sum(a) * V, 2), "P_PV": 0}}}}
    m = {"Enable": 1, "Visible": 1, "Meter_Location_Current": 0, "PowerReal_P_Sum": round(sum(a) * V, 2)}
    for p, current in enumerate(a, 1):
        m["Current_AC_Phase_%d" % p] = round(current, 3)
        m["PowerReal_P_Phase_%d" % p] = round(current * V, 2)
        m["Voltage_AC_Phase_%d" % p] = V
    return {"Head": head, "Body": {"Data": {"0": m}}}

def image():
    a, r = amps(), {}
    watts = [x * V for x in a]
    def words(at, w):
        for i, x in enumerate(w):
            r[at + i] = x & 0xFFFF
    def i32(at, v):
        words(at, struct.unpack(">2H", struct.pack(">i", round(v))))
    def f32(at, v, swapped=False):
        w = struct.unpack(">2H", struct.pack(">f", v))
        words(at, w[::-1] if swapped else w)
    if kind == "huawei":  # + = Einspeisung
        words(37100, [1]); words(37125, [1])
        i32(37113, -sum(watts))
        for p in range(3):
            i32(37101 + 2 * p, V * 10)
            i32(37107 + 2 * p, -a[p] * 100)
            i32(37132 + 2 * p, -watts[p])
    elif kind == "sunspec":  # "SunS", Common (1), Zaehler 213 (float)
        words(40000, [0x5375, 0x6E53, 1, 66] + [0] * 66 + [213, 124] + [0] * 124 + [0xFFFF, 0])
        body = 40072
        f32(body + 26, sum(watts))
        for p in range(3):
            f32(body + 2 + 2 * p, a[p])
            f32(body + 10 + 2 * p, V)
            f32(body + 28 + 2 * p, watts[p])
    else:  # kostal: KSEM (1082), Wortfolge little (CDAB)
        words(1082, [3])
        f32(252, sum(watts), True)
        for p in range(3):
            f32(222 + 10 * p, a[p], True)
            f32(224 + 10 * p, watts[p], True)
            f32(230 + 10 * p, V, True)
    return r

class Modbus(socketserver.BaseRequestHandler):
    def handle(self):
        stream = self.request.makefile("rb")
        while True:
            head = stream.read(7)
            if len(head) < 7:
                return
            pdu = stream.read(struct.unpack(">H", head[4:6])[0] - 1)
            fn = pdu[0]
            start, count = struct.unpack(">2H", pdu[1:5])
            regs = image()
            known = kind != "sunspec" or all(start + i in regs for i in range(count))
            if fn == 3 and known:
                answer = bytes([3, 2 * count]) + b"".join(struct.pack(">H", regs.get(start + i, 0)) for i in range(count))
            else:
                answer = bytes([fn | 0x80, 2])
            self.request.sendall(head[:4] + struct.pack(">H", len(answer) + 1) + head[6:7] + answer)

class Web(BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps(shelly() if kind == "shelly" else fronius(self.path)).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args):
        pass

if kind in ("shelly", "fronius"):
    HTTPServer(("127.0.0.1", port), Web).serve_forever()
else:
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    socketserver.ThreadingTCPServer.daemon_threads = True
    socketserver.ThreadingTCPServer(("127.0.0.1", port), Modbus).serve_forever()
PY
python3 -I "$WORK/meter.py" "$ZAEHLER" "$WORK/house.txt" "http://${S_STATUS}/status" "$METER_PORT" >"$WORK/meter.log" 2>&1 &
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
# netzzaehler <brand> <model> [weitere Felder der Verbindung]
netzzaehler() {
  antwort="$(curl -s -X POST "${BOX}/api/sources" -H 'Content-Type: application/json' \
    -d "{\"role\":\"grid-meter\",\"label\":\"Netzanschluss\",\"brand\":\"$1\",\"model\":\"$2\",\"connection\":{\"ip\":\"127.0.0.1\",\"port\":${METER_PORT}${3:-}}}")"
  jq -e '.source.id' <<<"$antwort" >/dev/null || fail "Netz-Zaehler abgelehnt: $antwort"
}
case "$ZAEHLER" in
  shelly) netzzaehler shelly shelly-pro-3em ;;
  huawei) netzzaehler huawei sun2000-m1 ',"unit_id":1' ;;
  sunspec) netzzaehler generic_modbus sunspec ',"unit_id":1' ;;
  fronius) netzzaehler fronius fronius_solar_api ;;
  kostal)
    # Den KOSTAL-Zaehler liest nur der gewaehlte Wechselrichter, und seine Phasen
    # zaehlen erst mit der Angabe, dass er am Netzpunkt sitzt.
    antwort="$(curl -s -X POST "${BOX}/api/inverter" -H 'Content-Type: application/json' \
      -d "{\"brand\":\"kostal\",\"model\":\"plenticore-bi-10-26\",\"communication\":\"kostal_modbus\",\"connection\":{\"ip\":\"127.0.0.1\",\"port\":${METER_PORT}}}")"
    jq -e '.selection' <<<"$antwort" >/dev/null || fail "Wechselrichter abgelehnt: $antwort"
    curl -sf -X POST "${BOX}/api/balance" -H 'Content-Type: application/json' \
      -d '{"primary_meter_location":"netzpunkt"}' >/dev/null || fail "Zaehlerort abgelehnt" ;;
esac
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
echo "== Probe OK: P1 · P2 · P3 (${CORE_CMD}, Zaehler ${ZAEHLER}) =="
