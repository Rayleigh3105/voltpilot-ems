#!/usr/bin/env bash
# Heizstab und Wallbox nach Preis, Uhrzeit und Frist - ein Zuhause OHNE Speicher,
# mit den echten Börsenpreisen eines Tages, auf dem echten Kern jeder Box-Art.
#
#   edge-app/test/preis-frist-probe.sh light|industrie|docker [preise.json]
#
# Gefahren wird die Kette von der Preiskurve bis zum Verbraucher:
#
#   Energy-Charts-Preise des Tages -> ECHTER Optimierer (`preis-frist-plan.py`:
#   compile_consumer -> co_optimize ohne Speicher -> build_plan_v2_payload) ->
#   v2-Plan über einen echten MQTT-Downlink in den ECHTEN Kern -> Verbraucher-
#   Simulatoren (`vp-consumer-sim`: Wallbox, Heizstab als Schaltlast).
#
# Kern je Box-Art (derselbe Go-Kern, andere Hülle): `light` = vp-edge-light,
# `industrie` = vp-edge-industrie (hier für diesen Rechner gebaut, nicht
# ARMv7), `docker` = vp-edge-core, das Programm im Docker-Container der Box
# (ohne Container gefahren, wie e2e-guenstig.sh). Die "Wolke" ist der eigene
# lokale Bus der Box. Der Plan wird auf eine Minute je Slot gerafft; die
# Befehle und ihre Reihenfolge sind die des Tagesplans.
#
#   P1  Der Plan setzt Wallbox und Heizstab genau in den Slots, die der
#       Optimierer gewählt hat: beide stehen vor dem Plan still, die
#       Wallbox lädt mit 11 kW, der Heizstab schaltet ein (Rückmeldung stimmt).
#   P2  Kein frischer Plan mehr (die Wolke ist weg): die Frist der Wallbox
#       hält trotzdem - der Kern startet sie selbst (flex_deadline_fallback),
#       unter allen Schutzgrenzen.
#
# Braucht Go laut go.mod, python3 und den Optimierer samt Solver (OPT_PYTHON).
set -euo pipefail

BOX_ART="${1:-}"
case "$BOX_ART" in
  light) CMD=vp-edge-light ;;
  industrie) CMD=vp-edge-industrie ;;
  docker) CMD=vp-edge-core ;;
  *) echo "Aufruf: $0 light|industrie|docker [preise.json]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
REPO="$(cd .. && pwd)"
PREISE="${2:-$REPO/edge-app/test/fixtures/energy-charts-DE-LU-2026-12-16.json}"
OPT_PYTHON="${OPT_PYTHON:-$REPO/services/optimization/.venv/bin/python}"
EVIDENCE="${EVIDENCE:-}"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/vp-preis-frist.XXXXXX")"
PIDS=()
cleanup() {
  for p in ${PIDS[@]+"${PIDS[@]}"}; do kill "$p" 2>/dev/null || true; done
  wait 2>/dev/null || true
  if [ -n "$EVIDENCE" ]; then
    mkdir -p "$EVIDENCE"
    for f in core.log sim-wb.log sim-rod.log erwartung.json replay.json state-p1.json state-p2.json; do
      [ -f "$WORK/$f" ] && cp "$WORK/$f" "$EVIDENCE/${BOX_ART}-$f" || true
    done
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() {
  echo "FEHLER: $1"
  echo "--- Kernprotokoll (Ende)"; tail -30 "$WORK/core.log" || true
  for f in "$WORK"/sim-*.log; do echo "--- $f"; tail -8 "$f" || true; done
  exit 1
}
pass() { echo "    ok: $1"; }
waitfor() { # <sekunden> <beschreibung> <befehl...>
  local n="$1" what="$2"; shift 2
  for _ in $(seq 1 "$n"); do "$@" && return 0; sleep 1; done
  fail "Zeitueberschreitung: $what"
}
port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])'; }

[ -x "$OPT_PYTHON" ] || fail "kein Optimierer-Python unter $OPT_PYTHON (OPT_PYTHON setzen)"
"$OPT_PYTHON" -c 'import highspy, voltpilot_optimization' \
  || fail "dem Optimierer-Python fehlt das Paket oder der Solver"
[ -f "$PREISE" ] || fail "keine Preisdatei: $PREISE"

echo "=== Preis und Frist ohne Speicher - $BOX_ART ($CMD) ==="
echo "--- bauen"
for c in "$CMD" vp-consumer-sim vp-mqtt-pub; do
  (cd core && CGO_ENABLED=0 go build -o "$WORK/$c" "./cmd/$c")
done

TENANT=00000000-0000-0000-0000-000000000001
SITE=00000000-0000-0000-0000-000000000002
DEVICE=00000000-0000-0000-0000-000000000003
T_BASE="ems/${TENANT}/${SITE}/${DEVICE}"
WB=wb-rig
ROD=rod-rig
BUS_PORT="$(port)"; WEB_PORT="$(port)"; MIRROR_PORT="$(port)"
BUS="tcp://127.0.0.1:${BUS_PORT}"
BOX="http://127.0.0.1:${WEB_PORT}"

echo "--- Plan aus den echten Börsenpreisen (Optimierer ohne Speicher)"
"$OPT_PYTHON" test/preis-frist-plan.py --preise "$PREISE" --tenant "$TENANT" --site "$SITE" \
  --device "$DEVICE" --wallbox "$WB" --heizstab "$ROD" --out "$WORK/plan.json" \
  --replay "$WORK/replay.json" --erwartung "$WORK/erwartung.json" --fenster 6 \
  >"$WORK/plan-info.json" || fail "der Optimierer hat keinen Plan gebaut"
cat "$WORK/plan-info.json"
python3 - "$WORK/erwartung.json" <<'PY' || fail "der Tagesplan erfüllt die Zusage nicht"
import json, sys
e = json.load(open(sys.argv[1]))
slots = e["wallbox_slots"]
# Frist: 20 kWh bis 06:00 Uhr - die Slots vor 06:00 liefern sie (11 kW, Viertelstunde).
vor6 = sum(1 for s in slots if s < "06:00") * 11 * 0.25
assert vor6 >= 20, f"Frist verfehlt: {vor6} kWh vor 06:00"
# Preis: jeder geplante Slot liegt unter der Grenze (oder dient der Frist).
bezug = e["bezug_ct"]
zeiten = [f"{(15*i)//60:02d}:{(15*i)%60:02d}" for i in range(96)]
for s in e["heizstab_slots"]:
    i = zeiten.index(s)
    assert bezug[i] < e["grenze_ct"] or "12:00" <= s < "13:00", f"Heizstab teuer: {s} {bezug[i]}"
assert any("12:00" <= s < "13:00" for s in e["heizstab_slots"]), "Uhrzeit-Fenster fehlt"
print(f"    Tagesplan: Wallbox {e['wallbox_kwh']:.0f} kWh, davon {vor6:.0f} kWh vor 06:00; "
      f"Heizstab {len(e['heizstab_slots'])} Viertelstunden")
PY
pass "Tagesplan: Frist (20 kWh bis 06:00), Preisgrenze und Uhrzeit-Fenster eingehalten"

echo "--- starte $CMD (Wolke = eigener lokaler Bus)"
mkdir -p "$WORK/data"
VP_DATA_DIR="$WORK/data" VP_HTTP_ADDR="127.0.0.1:${WEB_PORT}" \
VP_LOCAL_MQTT_ADDR="127.0.0.1:${BUS_PORT}" VP_MIRROR_PORT="${MIRROR_PORT}" \
VP_PORTAL_BASE_URL=http://127.0.0.1:9 VP_OCPP_ENABLED=false \
VP_CONTROL_ENABLED=true VP_CONSUMER_CONTROL_ENABLED=true \
VP_DEV_TENANT_ID="$TENANT" VP_DEV_SITE_ID="$SITE" VP_DEV_DEVICE_ID="$DEVICE" \
VP_DEV_CLOUD_URL="$BUS" \
  "$WORK/$CMD" >"$WORK/core.log" 2>&1 &
PIDS+=($!)
waitfor 40 "der Kern antwortet" curl -sf "$BOX/health" -o /dev/null
pass "$CMD läuft"

"$WORK/vp-consumer-sim" --bus "$BUS" --entity "$WB" --preset wallbox \
  --telemetry-interval 2s >"$WORK/sim-wb.log" 2>&1 &
PIDS+=($!)
"$WORK/vp-consumer-sim" --bus "$BUS" --entity "$ROD" --preset heating-rod \
  --telemetry-interval 2s >"$WORK/sim-rod.log" 2>&1 &
PIDS+=($!)

pub() { "$WORK/vp-mqtt-pub" -broker "$BUS" "$@" >/dev/null || fail "Veroeffentlichen fehlgeschlagen: $*"; }
state() { curl -sf "$BOX/api/state"; }
py() { state | python3 -c "import json,sys; s=json.load(sys.stdin); sys.exit(0 if ($1) else 1)"; }
zaehle() { grep -c "$1" "$2" 2>/dev/null || true; }
berlin_hhmm() { python3 -c "
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
print((datetime.now(ZoneInfo('Europe/Berlin')) + timedelta(seconds=$1)).strftime('%H:%M'))"; }

registry() { # <revision> <flex: 0|1>
  local flex=""
  if [ "$2" = 1 ]; then
    flex=",\"flex_requirements\":[{\"id\":\"wb-frist\",\"timezone\":\"Europe/Berlin\",\"days\":\"daily\",
      \"from\":\"$(berlin_hhmm -7200)\",\"to\":\"$(berlin_hhmm 5400)\",\"energy_kwh\":40,
      \"power_kw\":11,\"command\":\"setpoint_kw\"}]"
  fi
  cat <<JSON
{"schema_version":"1.0","tenant_id":"$TENANT","site_id":"$SITE","device_id":"$DEVICE",
 "revision":"$1","published_at":"$(date -u +%Y-%m-%dT%H:%M:%SZ)",
 "entities":[
  {"entity_id":"$WB","entity_type":"wallbox","label":"Wallbox",
   "capabilities":{"measure":[{"channel":"power_kw","unit":"kW"},{"channel":"vehicle_connected"}],
     "actuate":[{"command":"setpoint_kw","min":0,"max":11},{"command":"on_off"}]},
   "guards":{"limits":{"max_consumption_kw":11},"failsafe":{"behavior":"release"}}$flex},
  {"entity_id":"$ROD","entity_type":"heating-rod","label":"Heizstab",
   "capabilities":{"measure":[{"channel":"power_kw","unit":"kW"}],
     "actuate":[{"command":"on_off"}]},
   "guards":{"limits":{"max_consumption_kw":6,"min_off_seconds":45},
     "failsafe":{"behavior":"off"}}}
 ]}
JSON
}
registry probe-1 0 >"$WORK/registry-1.json"
pub -topic "$T_BASE/v2/entities" -retain -file "$WORK/registry-1.json"
waitfor 40 "Registry angewandt" py "'$ROD' in json.dumps(s) and '$WB' in json.dumps(s)"
pass "Registry (Wallbox, Heizstab) angewandt"

echo "--- P1: der gerafft abgespielte Tagesplan erreicht beide Verbraucher"
[ "$(zaehle 'applied on=true' "$WORK/sim-rod.log")" = 0 ] || fail "der Heizstab lief vor dem Plan"
pub -topic "$T_BASE/v2/plan" -retain -file "$WORK/replay.json"
waitfor 300 "Wallbox laedt mit 11 kW" grep -q 'applied on=true 11.000 kW mismatch=false' "$WORK/sim-wb.log"
pass "Wallbox: 11 kW im geplanten Slot, Rückmeldung stimmt"
waitfor 300 "Heizstab schaltet ein" grep -q 'applied on=true 6.000 kW mismatch=false' "$WORK/sim-rod.log"
pass "Heizstab: EIN im geplanten Slot, Rückmeldung stimmt"
state >"$WORK/state-p1.json" || true

echo "--- P2: kein frischer Plan - die Frist der Wallbox hält trotzdem"
pub -topic "$T_BASE/v2/plan" -retain -payload ''
waitfor 90 "Wallbox faellt ohne Plan zurueck" grep -q 'applied on=false' "$WORK/sim-wb.log"
pass "ohne Plan gibt die Wallbox den Wunsch frei (Ausfallverhalten)"
VOR="$(zaehle 'applied on=true 11.000 kW' "$WORK/sim-wb.log")"
registry probe-2 1 >"$WORK/registry-2.json"
pub -topic "$T_BASE/v2/entities" -retain -file "$WORK/registry-2.json"
for _ in $(seq 1 90); do
  [ "$(zaehle 'applied on=true 11.000 kW' "$WORK/sim-wb.log")" -gt "$VOR" ] && break
  sleep 1
done
[ "$(zaehle 'applied on=true 11.000 kW' "$WORK/sim-wb.log")" -gt "$VOR" ] \
  || fail "die Wallbox startete ohne Plan nicht von selbst (Frist verfehlt)"
pass "Wallbox startet ohne Plan selbst mit 11 kW, damit die Frist hält"
state >"$WORK/state-p2.json" || true
grep -q 'deadline fallback starts the flexible task itself' "$WORK/core.log" \
  || fail "der Kern nennt keinen Frist-Rueckfall (deadline fallback) fuer die Wallbox"
pass "der Kern meldet: deadline fallback starts the flexible task itself (wb-frist)"

echo "--- alles gruen ($BOX_ART)"
