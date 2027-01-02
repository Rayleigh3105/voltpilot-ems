#!/usr/bin/env bash
# Wallbox ohne OCPP (catalog/wallboxes), Ende zu Ende je Box-Art mit den echten
# Programmen gegen dieselbe simulierte KEBA P30 c (vp-geraete-sim -keba).
#
# Je Box-Art (Edge Light, Edge Industrie):
#   1  Auslieferungs-Bau, Steuerung eingeschaltet, Ladebefehl und Verbindungstest
#      mit Schreibversuch: die Box liest, schreibt aber nie (Modell gesperrt).
#   2  Testbau mit der Marke wallboxsim: der Verbindungstest schreibt den
#      geltenden Ausfallstrom unveraendert zurueck.
#   3  Testbau: der sichere Strom des Lastmanagements steht vor dem ersten
#      Steuern gespeichert in der Wallbox, je 5 s hoechstens ein Schreiben.
#   4  Das Box-Programm wird hart beendet: nach 60 s gilt der Ausfallstrom.
#
# Die "Cloud" ist der eigene lokale Bus der Box (VP_DEV_CLOUD_URL). Dauer je
# Box-Art etwa vier Minuten. Braucht Go laut go.mod und python3 mit paho-mqtt.
# Beleg am Simulator, keine Hardware-Abnahme.
#
#   edge-light/test/wallbox-probe.sh [light|industrie]   (ohne Angabe: beide)
# shellcheck source=edge-light/scripts/lib.sh
source "$(dirname "$0")/../scripts/lib.sh"

have_local_go || { echo "FEHLER: Go $GO_FASSUNG fehlt (die Probe startet die Programme auf diesem Rechner)" >&2; exit 1; }
python3 -c 'import paho.mqtt.client' 2>/dev/null || { echo "FEHLER: python3 mit paho-mqtt fehlt" >&2; exit 1; }

ARTEN="${1:-light industrie}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/vp-wallbox-probe.XXXXXX")"
PIDS=()
cleanup() {
  for p in ${PIDS[@]+"${PIDS[@]}"}; do kill "$p" 2>/dev/null || true; done
  wait 2>/dev/null || true
  if [ "${KEEP_WORK:-}" = 1 ]; then echo "    Arbeitsordner: $WORK"; else rm -rf "$WORK"; fi
}
trap cleanup EXIT
fail() {
  echo "FEHLER: $1"
  echo "--- Box-Protokoll (Ende)"; tail -40 "$WORK/box.log" || true
  echo "--- Wallbox (Ende)"; tail -30 "$WORK/keba.log" || true
  exit 1
}
pass() { echo "    ok: $1"; }
waitfor() { # <sekunden> <beschreibung> <befehl...>
  local n="$1" what="$2"; shift 2
  for _ in $(seq 1 "$n"); do "$@" && return 0; sleep 1; done
  fail "Zeitueberschreitung: $what"
}
port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])'; }

echo "--- baue Box-Programme (Auslieferung und Testbau), Wallbox-Simulator und Bus-Werkzeug"
for c in vp-edge-light vp-edge-industrie; do
  go_run CGO_ENABLED=0 -- build -o "$WORK/$c" "./cmd/$c"
  go_run CGO_ENABLED=0 -- build -tags wallboxsim -o "$WORK/$c-sim" "./cmd/$c"
done
for c in vp-geraete-sim vp-mqtt-pub; do go_run CGO_ENABLED=0 -- build -o "$WORK/$c" "./cmd/$c"; done

TENANT=00000000-0000-0000-0000-000000000001
SITE=00000000-0000-0000-0000-000000000002
DEVICE=00000000-0000-0000-0000-000000000003
T_BASE="ems/${TENANT}/${SITE}/${DEVICE}"
BOX_ID=11111111-2222-4333-8444-555555555555
PROFIL="$REPO_ROOT/catalog/wallboxes/keba-p30-c/lesen.json"

# hilfe.py: Registry, Ladebefehl, Verbindungstest; und der Blick in die Mitschrift.
cat >"$WORK/hilfe.py" <<'PY'
import datetime, json, re, sys, time
def jetzt(): return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def verbindung(port, profil, **mehr):
    return dict({"ip": "127.0.0.1", "port": int(port), "unit_id": 255, "vergleich": "ja",
                 "vorlage": "certified:keba:kecontact-p30-c-series", "profil": json.load(open(profil))}, **mehr)
art, a = sys.argv[1], sys.argv[2:]
if art == "registry":
    t, s, d, box, port, profil = a
    print(json.dumps({"schema_version": "1.0", "tenant_id": t, "site_id": s, "device_id": d, "revision": "probe",
        "published_at": jetzt(), "component_authority": "portal", "entities": [
            {"entity_id": box, "entity_type": "wallbox", "label": "Wallbox Garage", "owner_claimed": True,
             "capabilities": {"measure": [{"channel": "power_kw", "unit": "kW"}],
                              "actuate": [{"command": "setpoint_kw", "min": 0, "max": 11}, {"command": "on_off"}]},
             "guards": {"limits": {"max_consumption_kw": 11}, "failsafe": {"behavior": "release"}},
             "driver": {"communication": "modbus_profil", "brand": "KEBA", "model": "P30 c",
                        "connection": verbindung(port, profil)}}]}))
elif art == "wunsch":
    print(json.dumps({"schema_version": "1.0", "entity_id": a[0], "request_id": "probe-%d" % time.time(),
        "source": {"kind": "flow", "flow_id": "probe", "flow_version": 1, "node_id": "n1"}, "priority": "flow", "ttl_s": 600,
        "issued_at": jetzt(), "command": {"type": "setpoint_kw", "value": 11}}))
elif art == "test":
    t, s, d, port, profil = a
    print(json.dumps({"schema_version": "1.0", "type": "probe_request", "tenant_id": t, "site_id": s, "device_id": d,
        "request_id": "%032x" % time.time_ns(), "requested_at": jetzt(), "ops": [
            {"op": "test_connection", "id": "t1", "transport": "modbus_tcp", "host": "127.0.0.1", "role": "wallbox",
             "brand": "KEBA", "model": "P30 c", "connection": verbindung(port, profil, control_test=True)}]}))
PY
# mitschrift <ausdruck> - z = Liste (Sekunde, "liest"|"schreibt", Register, Wert), s = nur die Schreibzugriffe,
# strom = letzter gemeldeter Ladestrom in mA
mitschrift() {
  python3 - "$WORK/keba.log" "$1" <<'PY'
import re, sys, datetime
z, strom = [], 0
for line in open(sys.argv[1]):
    m = re.match(r"\S+ (\d+):(\d+):([\d.]+) vp-geraete-sim: KEBA (liest|schreibt) (\d+) (\d+)", line)
    if m:
        z.append((int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]), m[4], int(m[5]), int(m[6])))
    m = re.search(r"KEBA Ladestrom (\d+) mA", line)
    if m:
        strom = int(m[1])
s = [x for x in z if x[1] == "schreibt"]
sys.exit(0 if eval(sys.argv[2]) else 1)
PY
}
zeige_schreiben() { grep ' KEBA schreibt ' "$WORK/keba.log" | awk '{print "       "$2" "$5" "$6" "$7}' || true; }

starte() { # <programm>
  BUS_PORT="$(port)"; WEB_PORT="$(port)"; MIRROR_PORT="$(port)"; KEBA_PORT="$(port)"
  BUS="tcp://127.0.0.1:${BUS_PORT}"; BOX="http://127.0.0.1:${WEB_PORT}"
  rm -rf "$WORK/data" "$WORK/antwort.json"; mkdir -p "$WORK/data"
  "$WORK/vp-geraete-sim" -keba "127.0.0.1:${KEBA_PORT}" >"$WORK/keba.log" 2>&1 &
  SIM_PID=$!; PIDS+=($!)
  env VP_DATA_DIR="$WORK/data" VP_HTTP_ADDR="127.0.0.1:${WEB_PORT}" \
    VP_LOCAL_MQTT_ADDR="127.0.0.1:${BUS_PORT}" VP_MIRROR_PORT="${MIRROR_PORT}" \
    VP_PORTAL_BASE_URL=http://127.0.0.1:9 VP_OCPP_ENABLED=true VP_OCPP_PORT="$(port)" \
    VP_CONTROL_ENABLED=true VP_CONSUMER_CONTROL_ENABLED=true \
    VP_DEV_TENANT_ID="$TENANT" VP_DEV_SITE_ID="$SITE" VP_DEV_DEVICE_ID="$DEVICE" \
    VP_DEV_CLOUD_URL="$BUS" "$WORK/$1" >"$WORK/box.log" 2>&1 &
  BOX_PID=$!; PIDS+=($!)
  waitfor 40 "$1 antwortet" curl -sf "$BOX/health" -o /dev/null
  python3 - "$BUS_PORT" "$T_BASE" "$WORK/antwort.json" "$BOX_ID" "$WORK/werte.json" >"$WORK/hoerer.log" 2>&1 <<'PY' &
import json, sys
import paho.mqtt.client as mqtt
port, base, antwort, box, werte = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]
alle = {}
def nachricht(c, u, m):
    if m.topic.endswith("probe-result"):
        open(antwort, "w").write(m.payload.decode())
    else:
        alle.update(json.loads(m.payload).get("channels", {}))
        json.dump(alle, open(werte, "w"))
c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="wallbox-probe")
c.on_message = nachricht
c.on_connect = lambda c, *a: c.subscribe([(base + "/v2/probe-result", 1), ("edge/entities/" + box + "/telemetry", 1)])
c.connect("127.0.0.1", port)
c.loop_forever()
PY
  HOERER_PID=$!; PIDS+=($!)
  curl -sf -X POST "$BOX/api/ocpp/settings" -H 'Content-Type: application/json' \
    -d '{"grid_limit_kw":30,"max_house_load_kw":10}' -o /dev/null || fail "Anschlussgrenze nicht gespeichert"
  python3 "$WORK/hilfe.py" registry "$TENANT" "$SITE" "$DEVICE" "$BOX_ID" "$KEBA_PORT" "$PROFIL" >"$WORK/registry.json"
  pub -topic "$T_BASE/v2/entities" -retain -file "$WORK/registry.json"
}
stoppe() {
  kill "$BOX_PID" "$HOERER_PID" "$SIM_PID" 2>/dev/null || true
  wait "$BOX_PID" "$HOERER_PID" "$SIM_PID" 2>/dev/null || true
  rm -f "$WORK/werte.json"
}
pub() { "$WORK/vp-mqtt-pub" -broker "$BUS" "$@" >/dev/null || fail "Veroeffentlichen fehlgeschlagen: $*"; }
wunsch() { python3 "$WORK/hilfe.py" wunsch "$BOX_ID" >"$WORK/wunsch.json"; pub -topic "edge/entities/$BOX_ID/desired" -file "$WORK/wunsch.json"; }
verbindungstest() {
  rm -f "$WORK/antwort.json"
  python3 "$WORK/hilfe.py" test "$TENANT" "$SITE" "$DEVICE" "$KEBA_PORT" "$PROFIL" >"$WORK/test.json"
  pub -topic "$T_BASE/v2/probe" -file "$WORK/test.json"
  waitfor 40 "Antwort auf den Verbindungstest" test -s "$WORK/antwort.json"
}
antwort() { python3 -c 'import json,sys; r=json.load(open(sys.argv[1]))["results"][0]; sys.exit(0 if eval(sys.argv[2]) else 1)' "$WORK/antwort.json" "$1"; }

lauf() { # <art>
  local programm="vp-edge-$1"
  echo "=== $programm"
  echo "--- 1: Auslieferungs-Bau, gesperrtes Modell"
  starte "$programm"
  waitfor 40 "die Box liest die Wallbox" mitschrift "any(x[2] == 1036 for x in z)"
  waitfor 30 "Messwerte der Komponente" python3 -c '
import json,sys
w = json.load(open(sys.argv[1]))
sys.exit(0 if w.get("charge_state") == 3 and w.get("plug_state") == 2 and w.get("power_kw") == 22.08 and w.get("charge_current_l3_a") == 32 and w.get("energy_kwh") == 123.456 else 1)' "$WORK/werte.json"
  pass "gelesen: $(cat "$WORK/werte.json")"
  wunsch
  sleep 15
  verbindungstest
  antwort "r['ok'] and r['reading']['load_kw'] == 22.08 and 'switched' not in r" || fail "Verbindungstest: $(cat "$WORK/antwort.json")"
  mitschrift "len(z) > 20 and not s" || { zeige_schreiben; fail "die gesperrte Wallbox wurde beschrieben"; }
  mitschrift "all(b[0] - a[0] >= 0.49 for a, b in zip(z, z[1:]))" || fail "Anfragen dichter als 0,5 s"
  pass "kein einziger Schreibzugriff bei eingeschalteter Steuerung, Ladebefehl und Verbindungstest mit Schreibversuch; Anfragen mindestens 0,5 s auseinander"
  stoppe

  echo "--- 2: Testbau, Pruefen mit wertgleichem Schreibversuch"
  starte "$programm-sim"
  waitfor 40 "die Box liest die Wallbox" mitschrift "any(x[2] == 1036 for x in z)"
  verbindungstest
  antwort "r['ok'] and r['switched'] == {'written': 0, 'readback': 0, 'readback_matches': True}" || fail "Pruefung: $(cat "$WORK/antwort.json")"
  mitschrift "[x[2:] for x in s] == [(5016, 0)] and strom == 32000" || { zeige_schreiben; fail "die Pruefung hat mehr als den geltenden Wert geschrieben"; }
  pass "genau ein Schreiben (5016 = 0, der gelesene Wert), die Wallbox laedt weiter mit 32 A"

  echo "--- 3: Testbau, Steuern"
  wunsch
  waitfor 90 "die Box steuert" mitschrift "any(x[2] == 5014 for x in s)"
  mitschrift "[x[2:] for x in s][1:6] == [(5016, 28000), (5018, 60), (5020, 1), (5004, 15000), (5014, 1)]" || { zeige_schreiben; fail "falsche Reihenfolge oder Werte"; }
  mitschrift "all(b[0] - a[0] >= 4.9 for a, b in zip(s[1:], s[2:]))" || { zeige_schreiben; fail "weniger als 5 s zwischen zwei Schreibzugriffen"; }
  waitfor 10 "die Wallbox laedt mit 15 A" mitschrift "strom == 15000"
  pass "Ausfallstrom 28 A, 60 s, gespeichert, erst dann 15 A und Freigabe; je Schreiben mindestens 5 s:"
  zeige_schreiben

  echo "--- 4: das Box-Programm wird hart beendet"
  kill -9 "$BOX_PID"; wait "$BOX_PID" 2>/dev/null || true
  waitfor 90 "die Wallbox faellt auf den Ausfallstrom" mitschrift "strom == 28000"
  pass "ohne Box laedt die Wallbox nach 60 s mit dem Ausfallstrom von 28 A"
  stoppe
}

for art in $ARTEN; do
  case "$art" in
    light|industrie) lauf "$art" ;;
    *) fail "unbekannte Box-Art: $art" ;;
  esac
done
echo "--- alles gruen"
