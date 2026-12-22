#!/usr/bin/env bash
# Der OCPP-Beweis fuer Edge Industrie (VOE-258, Stufe S6) - das Gegenstueck zu
# e2e-ocpp.sh fuer die Box auf dem WAGO PFC200.
#
# Edge Industrie ist dasselbe Programm wie Edge Light: cmd/vp-edge-industrie ruft
# denselben Kern (internal/kernmain) auf. Gefahren wird dieses Programm
# (vp-edge-industrie) gegen EINE Ladesaeule aus dem Simulator (vp-ocpp-sim) ueber
# echte Websockets. Keine echte Ladesaeule, kein Geraet, keine Kundenbox.
#
# Behauptet wird nur, was am Draht und an der Box gemessen wird:
#
#   E1  verbinden        die Saeule waehlt sich ueber ws://.../ocpp/<id> ein,
#                        der OCPP-Port lauscht und die Box fuehrt sie als verbunden
#   E2  einrichten       Sicherheitsprofil und Hoechstgrenze liegen an der Saeule
#   E3  begrenzen        ein Fahrzeug steckt an, die Saeule zieht genau die Grenze
#   E4  ruecklesen       die Box meldet die Grenze zurueck (readback ok, Accepted)
#                        und die Saeule zieht sie weiterhin
#   E5  wieder verbinden die Saeule startet neu, die Box richtet sie wieder ein,
#                        die Grenze gilt sofort wieder (keine Nullgrenze)
#
# Bewusst OHNE Docker, wie e2e-ocpp.sh: das Programm laeuft als Prozess.
#
#   edge-app/test/e2e-ocpp-industrie.sh
set -euo pipefail

command -v jq >/dev/null || { echo "FAIL: jq fehlt (die Probe liest die Antworten der Box mit jq)" >&2; exit 1; }

cd "$(dirname "$0")/.."

WORK="$(mktemp -d)"
CORE_PID=""
SIM_PID=""

# Eigene Ports, damit das Rig neben e2e-ocpp.sh laufen kann.
WEB_PORT=28605
BUS_PORT=28606
OCPP_PORT=28607
S_STATUS=127.0.0.1:28611
BOX="http://127.0.0.1:${WEB_PORT}"
CP=SAEULE-I1
# 277 kW Anschluss, 10 % Sicherheitsabstand, 167 kW Gebaeude -> 82,3 kW Budget.
BUDGET=82.3

cleanup() {
  echo "--- cleanup"
  [ -n "$SIM_PID" ] && kill "$SIM_PID" 2>/dev/null || true
  [ -n "$CORE_PID" ] && kill "$CORE_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  for log in core sim; do
    [ -f "$WORK/$log.log" ] && { echo "--- $log.log (Ende)" >&2; tail -n 25 "$WORK/$log.log" >&2; }
  done
  exit 1
}
pass() { echo "  PASS  $*"; }

# nearly <ist> <soll> <toleranz> - kW-Vergleich ohne bc.
nearly() {
  awk -v a="$1" -v b="$2" -v t="$3" 'BEGIN{d=a-b; if(d<0)d=-d; exit (d<=t)?0:1}'
}

# drawn - was die Saeule insgesamt zieht (aus dem Simulator, nicht aus der Box).
drawn() {
  curl -sf "http://${S_STATUS}/status" | jq -r '.total_kw'
}

# charger - der Eintrag der Ladesaeule in der Antwort der Box (nie aus dem Simulator).
charger() {
  curl -sf "${BOX}/api/ocpp" | jq -c --arg id "$CP" '.ocpp.chargers[] | select(.id == $id)'
}

# box_ok <jq-Ausdruck> - wahr, wenn der Ausdruck auf dem Eintrag der Saeule true liefert.
box_ok() {
  charger | jq -e "$1" >/dev/null
}

# sim_profiles_ok - die Saeule hat die zwei permanenten Profile gespeichert.
sim_commissioned() {
  local body
  body=$(curl -sf "http://${S_STATUS}/status") || return 1
  echo "$body" | jq -e '[.profiles[].Purpose] | (index("TxDefaultProfile") != null) and (index("ChargePointMaxProfile") != null)' >/dev/null
}

waitfor() { # waitfor <sekunden> <beschreibung> <kommando...>
  local secs="$1" what="$2"; shift 2
  local deadline=$(( $(date +%s) + secs ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 0.3
  done
  fail "timeout ($secs s) beim Warten auf: $what"
}

# haelt <warte-s> <halte-s> <beschreibung> <kommando...> - warte auf den Zustand
# UND verlange, dass er ihn haelt. Ein Regelkreis kann den richtigen Wert im
# Vorbeigehen treffen; eine Zusicherung auf den ersten Treffer prueft dann Zufall.
haelt() {
  local secs="$1" hold="$2" what="$3"; shift 3
  local deadline=$(( $(date +%s) + secs )) seen=0
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if "$@" >/dev/null 2>&1; then seen=1; break; fi
    sleep 0.3
  done
  [ "$seen" -eq 1 ] || fail "timeout ($secs s) beim Warten auf: $what"
  deadline=$(( $(date +%s) + hold ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    "$@" >/dev/null 2>&1 || fail "der Zustand haelt nicht ($hold s): $what"
    sleep 0.5
  done
}

start_sim() {
  "$WORK/vp-ocpp-sim" --csms "ws://127.0.0.1:${OCPP_PORT}/ocpp" --id "$CP" \
    --connectors 1 --status "$S_STATUS" >>"$WORK/sim.log" 2>&1 &
  SIM_PID=$!
}

echo "=== OCPP-Probe Edge Industrie ==="
echo "--- bauen"
( cd core && go build -o "$WORK/vp-edge-industrie" ./cmd/vp-edge-industrie )
( cd core && go build -o "$WORK/vp-ocpp-sim" ./cmd/vp-ocpp-sim )

echo "--- Box starten (Programm vp-edge-industrie, Ladepunkte an, Steuerung frei)"
mkdir -p "$WORK/data"
# Die DEV-Identitaet ueberspringt das Enrollment; die Cloud zeigt ins Leere, wie
# im Lastmanagement-Rig: die Probe prueft die Box offline.
VP_DATA_DIR="$WORK/data" \
VP_HTTP_ADDR="127.0.0.1:${WEB_PORT}" \
VP_LOCAL_MQTT_ADDR="127.0.0.1:${BUS_PORT}" \
VP_OCPP_ENABLED=true VP_OCPP_PORT="${OCPP_PORT}" \
VP_CONTROL_ENABLED=true VP_CONSUMER_CONTROL_ENABLED=true \
VP_DEV_TENANT_ID=00000000-0000-0000-0000-000000000001 \
VP_DEV_SITE_ID=00000000-0000-0000-0000-000000000002 \
VP_DEV_DEVICE_ID=00000000-0000-0000-0000-000000000003 \
VP_DEV_CLOUD_URL="tcp://127.0.0.1:1" \
  "$WORK/vp-edge-industrie" >"$WORK/core.log" 2>&1 &
CORE_PID=$!
waitfor 30 "die Box antwortet" curl -sf "${BOX}/health"

curl -sf -X POST "${BOX}/api/ocpp/settings" -H 'Content-Type: application/json' \
  -d '{"grid_limit_kw":277,"house_reserve_kw":167,"margin_pct":10,"min_power_kw":30,"rotation_minutes":15,"max_house_load_kw":180}' >/dev/null \
  || fail "Standort-Einstellungen abgelehnt"
curl -sf -X POST "${BOX}/api/ocpp/chargers" -H 'Content-Type: application/json' \
  -d "{\"id\":\"${CP}\",\"label\":\"${CP}\",\"rated_kw\":240,\"connectors\":1}" >/dev/null \
  || fail "Ladepunkt ${CP} konnte nicht eingetragen werden"

echo "--- E1: verbinden"
waitfor 30 "der OCPP-Port lauscht" bash -c "curl -sf '${BOX}/api/ocpp' | jq -e '.ocpp.listening == true' >/dev/null"
curl -sf "${BOX}/api/ocpp" | jq -e --argjson p "$OCPP_PORT" '.ocpp.ocpp_port == $p' >/dev/null \
  || fail "E1: die Box meldet nicht den Port ${OCPP_PORT}"
start_sim
waitfor 30 "die Saeule ist mit der Box verbunden" box_ok '.connected == true'
pass "E1: ${CP} hat sich ueber ws://.../ocpp/${CP} eingewaehlt, Port ${OCPP_PORT} lauscht, die Box fuehrt sie als verbunden"

echo "--- E2: einrichten"
waitfor 60 "Sicherheitsprofil und Hoechstgrenze liegen an der Saeule" sim_commissioned
box_ok '.ready == true' || fail "E2: die Box meldet ${CP} nicht als bereit"
pass "E2: Sicherheitsprofil und Hoechstgrenze an der Saeule hinterlegt, die Box meldet sie bereit"

echo "--- E3: begrenzen"
curl -sf -X POST "http://${S_STATUS}/plug?connector=1&demand=240&min=5" >/dev/null \
  || fail "E3: Fahrzeug steckt nicht an"
e3_begrenzt() { nearly "$(drawn)" "$BUDGET" 0.5; }
haelt 60 5 "die Saeule zieht ${BUDGET} kW" e3_begrenzt \
  || fail "E3: die Saeule zieht $(drawn) kW, erwartet ${BUDGET} kW"
pass "E3: ein Fahrzeug fordert 240 kW, die Saeule zieht $(drawn) kW (Grenze ${BUDGET} kW)"

echo "--- E4: ruecklesen"
box_ok '.connectors[0].readback == "ok"' \
  || fail "E4: die Box meldet keinen geprueften Readback: $(charger | jq -c '.connectors[0] | {readback, readback_note}')"
box_ok '.connectors[0].command_status == "Accepted"' \
  || fail "E4: die Saeule hat die Grenze nicht angenommen: $(charger | jq -r '.connectors[0].command_status')"
box_ok "(.connectors[0].allocated_kw // 0) as \$k | (\$k - ${BUDGET}) | fabs < 0.5" \
  || fail "E4: die Box gibt ${CP} mit $(charger | jq -r '.connectors[0].allocated_kw') kW frei, erwartet ${BUDGET}"
pass "E4: die Box liest die Grenze zurueck (ok, Accepted) und gibt ${CP} $(charger | jq -r '.connectors[0].allocated_kw') kW frei; die Saeule zieht $(drawn) kW"

echo "--- E5: wieder verbinden"
kill "$SIM_PID"; wait "$SIM_PID" 2>/dev/null || true; SIM_PID=""
waitfor 60 "die Box sieht die Saeule als getrennt" box_ok '.connected == false'
start_sim
waitfor 60 "die Saeule ist wieder verbunden" box_ok '.connected == true'
waitfor 60 "die Saeule ist wieder eingerichtet" sim_commissioned
# Der neue Prozess der Saeule kennt kein Fahrzeug mehr: das Auto steckt wieder
# an, wie nach einem Netzausfall der Säule. Gemessen wird, ob die Grenze SOFORT
# wieder gilt, nicht ob die Box sie irgendwann ueber eine Nullgrenze erreicht.
curl -sf -X POST "http://${S_STATUS}/plug?connector=1&demand=240&min=5" >/dev/null \
  || fail "E5: Fahrzeug steckt nach dem Wiederverbinden nicht an"
e5_begrenzt() { nearly "$(drawn)" "$BUDGET" 0.5; }
haelt 60 5 "die Saeule zieht nach dem Wiederverbinden ${BUDGET} kW" e5_begrenzt \
  || fail "E5: nach dem Wiederverbinden zieht die Saeule $(drawn) kW, erwartet ${BUDGET} kW"
pass "E5: nach dem Neustart der Saeule richtet die Box sie wieder ein, sie zieht ${BUDGET} kW ohne Nullgrenze"

echo
echo "== Probe OK: E1 · E2 · E3 · E4 · E5 (Edge Industrie, vp-edge-industrie) =="
