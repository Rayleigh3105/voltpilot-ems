#!/usr/bin/env bash
# Messplan mit OCPP-Messgroessen, wenn die Ladesaeule mitten in der Einrichtung
# wegbricht - Ende zu Ende mit den echten Programmen vp-edge-light (Mango) und
# vp-edge-industrie (WAGO PFC200), ohne Hardware, ohne Docker, ohne Cloud.
#
# Die "Cloud" ist der eigene lokale Bus der Box (VP_DEV_CLOUD_URL): der Messplan
# kommt auf v2/measurement-config, die Quittung geht auf
# v2/measurement-config-status, die Messwerte auf v2/measurement-samples -
# dieselben Themen, die das Portal liest. Die Ladesaeule ist vp-ocpp-sim ueber
# echte Websockets.
#
#   M1  Die Box nimmt einen Plan mit einem OCPP-Zaehlerstand an und beginnt,
#       der Saeule die Messgroessen zu setzen.
#   M2  Die Saeule faellt nach dem ersten Schluessel aus, bevor sie den zweiten
#       beantwortet und bevor die Box zuruecklesen kann (Neustart, Stromausfall,
#       WLAN weg). Die Box quittiert diese Revision NICHT - schon gar nicht mit
#       ocpp_configuration_incompatible.
#   M3  Die Saeule kommt wieder: die Box setzt die Schluessel erneut, liest sie
#       zurueck und quittiert die Revision mit dem OCPP-Punkt als angenommen.
#   M4  Ein Fahrzeug laedt: Messwerte des OCPP-Punkts erreichen die Cloud.
#
# Braucht Go laut go.mod, curl, jq und python3 mit paho-mqtt.
#
#   edge-app/test/e2e-ocpp-messplan.sh                       # beide Programme
#   edge-app/test/e2e-ocpp-messplan.sh vp-edge-industrie     # nur eines
set -euo pipefail

for tool in go curl jq python3; do
  command -v "$tool" >/dev/null || { echo "FEHLER: $tool fehlt" >&2; exit 1; }
done
python3 -c 'import paho.mqtt.client' 2>/dev/null || { echo "FEHLER: python3 mit paho-mqtt fehlt (liest die Cloud-Themen)" >&2; exit 1; }

cd "$(dirname "$0")/.."
PROGRAMME=("$@")
[ ${#PROGRAMME[@]} -gt 0 ] || PROGRAMME=(vp-edge-light vp-edge-industrie)

WORK="$(mktemp -d "${TMPDIR:-/tmp}/vp-ocpp-messplan.XXXXXX")"
PIDS=()
SIM_PID=""
cleanup() {
  [ -n "$SIM_PID" ] && kill "$SIM_PID" 2>/dev/null || true
  for p in ${PIDS[@]+"${PIDS[@]}"}; do kill "$p" 2>/dev/null || true; done
  wait 2>/dev/null || true
  if [ "${KEEP_WORK:-}" = 1 ]; then echo "    Arbeitsordner: $WORK"; else rm -rf "$WORK"; fi
}
trap cleanup EXIT

LAUF=""
fail() {
  echo "FEHLER ($LAUF): $1" >&2
  for log in box sim hoerer; do
    [ -f "$WORK/$LAUF/$log.log" ] && { echo "--- $log.log (Ende)" >&2; tail -n 25 "$WORK/$LAUF/$log.log" >&2; }
  done
  [ -f "$WORK/$LAUF/cloud.jsonl" ] && { echo "--- Cloud-Themen" >&2; cat "$WORK/$LAUF/cloud.jsonl" >&2; }
  exit 1
}
pass() { echo "    ok: $1"; }
waitfor() { # <sekunden> <beschreibung> <befehl...>
  local deadline=$(( $(date +%s) + $1 )) what="$2"; shift 2
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 0.3
  done
  fail "Zeitueberschreitung: $what"
}
port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])'; }

echo "--- baue ${PROGRAMME[*]}, vp-ocpp-sim und vp-mqtt-pub (fuer diesen Rechner)"
for c in "${PROGRAMME[@]}" vp-ocpp-sim vp-mqtt-pub; do
  ( cd core && CGO_ENABLED=0 go build -o "$WORK/bin/$c" "./cmd/$c" )
done

TENANT=00000000-0000-0000-0000-000000000001
SITE=00000000-0000-0000-0000-000000000002
DEVICE=00000000-0000-0000-0000-000000000003
T_BASE="ems/${TENANT}/${SITE}/${DEVICE}"
CP=SAEULE-MESSPLAN
PUNKT='ocpp.1_6.metervalues.energy.active.import.register.context[*].format[*].phase[*].location[*].unit[*]'
# Der Plan nennt die Katalogfassung, die das Programm eingebettet hat.
KATALOG="$(gzip -dc core/internal/messwerte/katalog.json.gz | jq -r '.catalog_version')"

probe() { # <programm>
  local prog="$1"
  LAUF="$prog"
  local dir="$WORK/$prog"
  mkdir -p "$dir/data"
  local bus_port web_port mirror_port ocpp_port sim_port
  bus_port="$(port)"; web_port="$(port)"; mirror_port="$(port)"; ocpp_port="$(port)"; sim_port="$(port)"
  local bus="tcp://127.0.0.1:${bus_port}" box="http://127.0.0.1:${web_port}" sim_status="127.0.0.1:${sim_port}"

  echo "=== $prog"
  VP_DATA_DIR="$dir/data" VP_HTTP_ADDR="127.0.0.1:${web_port}" \
  VP_LOCAL_MQTT_ADDR="127.0.0.1:${bus_port}" VP_MIRROR_PORT="${mirror_port}" \
  VP_PORTAL_BASE_URL=http://127.0.0.1:9 \
  VP_OCPP_ENABLED=true VP_OCPP_PORT="${ocpp_port}" \
  VP_CONTROL_ENABLED=false VP_CONSUMER_CONTROL_ENABLED=false \
  VP_DEV_TENANT_ID="$TENANT" VP_DEV_SITE_ID="$SITE" VP_DEV_DEVICE_ID="$DEVICE" \
  VP_DEV_CLOUD_URL="$bus" \
    "$WORK/bin/$prog" >"$dir/box.log" 2>&1 &
  local box_pid=$!
  PIDS+=("$box_pid")
  waitfor 30 "die Box antwortet" curl -sf "$box/health"

  # Mitschrift der Cloud-Seite: jede Nachricht der zwei Themen als eine Zeile.
  python3 - "$bus_port" "$T_BASE" "$dir/cloud.jsonl" >"$dir/hoerer.log" 2>&1 <<'PY' &
import json, sys
import paho.mqtt.client as mqtt
port, base, ziel = int(sys.argv[1]), sys.argv[2], sys.argv[3]
def on_message(_c, _u, msg):
    with open(ziel, "a", encoding="utf-8") as f:
        f.write(json.dumps({"topic": msg.topic, "payload": json.loads(msg.payload)}) + "\n")
def on_connect(cl, *_):
    cl.subscribe([(base + "/v2/measurement-config-status", 1), (base + "/v2/measurement-samples", 1)])
    open(ziel + ".bereit", "w").close()
c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="ocpp-messplan-hoerer")
c.on_connect = on_connect
c.on_message = on_message
c.connect("127.0.0.1", port)
c.loop_forever()
PY
  local hoerer_pid=$!
  PIDS+=("$hoerer_pid")
  waitfor 30 "die Mitschrift hoert zu" test -e "$dir/cloud.jsonl.bereit"

  curl -sf -X POST "$box/api/ocpp/settings" -H 'Content-Type: application/json' \
    -d '{"grid_limit_kw":63,"house_reserve_kw":10,"margin_pct":10,"min_power_kw":4.2,"rotation_minutes":15,"max_house_load_kw":40}' >/dev/null \
    || fail "Standort-Einstellungen abgelehnt"
  curl -sf -X POST "$box/api/ocpp/chargers" -H 'Content-Type: application/json' \
    -d "{\"id\":\"${CP}\",\"label\":\"${CP}\",\"rated_kw\":22,\"connectors\":1}" >/dev/null \
    || fail "Ladepunkt ${CP} konnte nicht eingetragen werden"
  waitfor 30 "der OCPP-Port lauscht" bash -c "curl -sf '$box/api/ocpp' | jq -e '.ocpp.listening == true'"

  verbunden() { # <true|false>
    curl -sf "$box/api/ocpp" | jq -e --arg id "$CP" --argjson v "$1" \
      '.ocpp.chargers[] | select(.id == $id) | .connected == $v'
  }
  start_sim() { # [weitere Schalter]
    "$WORK/bin/vp-ocpp-sim" --csms "ws://127.0.0.1:${ocpp_port}/ocpp" --id "$CP" \
      --connectors 1 --status "$sim_status" "$@" >>"$dir/sim.log" 2>&1 &
    SIM_PID=$!
  }
  # quittung <python-ausdruck ueber s> - wahr, wenn eine Quittung der Revision 1 ihn erfuellt.
  quittung() {
    python3 - "$dir/cloud.jsonl" "$1" <<'PY'
import json, os, sys
s = None
lines = open(sys.argv[1], encoding="utf-8") if os.path.exists(sys.argv[1]) else []
for line in lines:
    m = json.loads(line)
    if m["topic"].endswith("/v2/measurement-config-status") and m["payload"].get("revision") == 1:
        s = m["payload"]
sys.exit(0 if s is not None and eval(sys.argv[2]) else 1)
PY
  }

  start_sim --exit-on-change-configuration StopTxnSampledData
  waitfor 30 "die Saeule ist verbunden" verbunden true

  echo "--- M1: Plan mit OCPP-Zaehlerstand"
  cat >"$dir/plan.json" <<JSON
{"schema_version":"2.0","tenant_id":"$TENANT","site_id":"$SITE","device_id":"$DEVICE",
 "revision":1,"catalog_version":"$KATALOG",
 "selections":[{"point_key":"$PUNKT","cadence_s":60}]}
JSON
  "$WORK/bin/vp-mqtt-pub" -broker "$bus" -topic "$T_BASE/v2/measurement-config" -retain -file "$dir/plan.json" >/dev/null \
    || fail "Plan konnte nicht veroeffentlicht werden"
  pass "Plan Revision 1 auf v2/measurement-config"

  echo "--- M2: die Saeule faellt mitten in der Einrichtung aus"
  waitfor 30 "die Saeule beendet sich beim zweiten Schluessel" bash -c "! kill -0 $SIM_PID"
  grep -q 'asked to change StopTxnSampledData - exiting without an answer' "$dir/sim.log" \
    || fail "die Saeule ist nicht beim zweiten Schluessel ausgefallen"
  SIM_PID=""
  waitfor 30 "die Box sieht die Saeule als getrennt" verbunden false
  # Eine falsche Ablehnung kaeme Millisekunden nach der Trennung; drei Sekunden
  # Stille zeigen, dass keine kommt.
  local bis=$(( $(date +%s) + 3 ))
  while [ "$(date +%s)" -lt "$bis" ]; do
    if quittung True; then
      fail "M2: die Box hat Revision 1 quittiert, obwohl die Saeule nie geantwortet hat: $(tail -n 1 "$dir/cloud.jsonl")"
    fi
    sleep 0.3
  done
  pass "Saeule weg vor dem Zuruecklesen, keine Quittung fuer Revision 1"

  echo "--- M3: die Saeule kommt wieder"
  start_sim
  waitfor 30 "die Saeule ist wieder verbunden" verbunden true
  waitfor 30 "Quittung der Revision 1" quittung True
  quittung "s['accepted'] == ['$PUNKT'] and s['rejected'] == []" \
    || fail "M3: Revision 1 nicht mit dem OCPP-Punkt angenommen: $(grep measurement-config-status "$dir/cloud.jsonl" | tail -n 1)"
  pass "Revision 1 quittiert: OCPP-Punkt angenommen, nichts abgelehnt"

  echo "--- M4: Messwerte des OCPP-Punkts"
  curl -sf -X POST "http://${sim_status}/plug?connector=1&demand=11&min=4" >/dev/null \
    || fail "M4: Fahrzeug steckt nicht an"
  # Ein Messwert nennt den konkreten Schluessel, den die Saeule liefert: jedes [*]
  # der Auswahl steht dort fuer einen Wert, z. B. context[sample-periodic].
  messwert_da() {
    python3 - "$dir/cloud.jsonl" "$PUNKT" <<'PY'
import json, os, re, sys
if not os.path.exists(sys.argv[1]):
    sys.exit(1)
auswahl = re.compile(re.escape(sys.argv[2]).replace(re.escape("[*]"), r"\[[^\]]+\]") + "$")
for line in open(sys.argv[1], encoding="utf-8"):
    m = json.loads(line)
    if m["topic"].endswith("/v2/measurement-samples") and any(
            auswahl.match(s.get("point_key", "")) for s in m["payload"].get("samples", [])):
        sys.exit(0)
sys.exit(1)
PY
  }
  waitfor 90 "ein Messwert des OCPP-Punkts in der Cloud" messwert_da
  pass "Messwerte des OCPP-Punkts auf v2/measurement-samples"

  kill "$SIM_PID" "$hoerer_pid" "$box_pid" 2>/dev/null || true
  wait "$SIM_PID" "$hoerer_pid" "$box_pid" 2>/dev/null || true
  SIM_PID=""
}

for prog in "${PROGRAMME[@]}"; do
  probe "$prog"
done
echo
echo "== Probe OK: M1 · M2 · M3 · M4 (${PROGRAMME[*]}) =="
