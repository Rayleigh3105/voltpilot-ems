#!/usr/bin/env bash
# =============================================================================
# test-broker-zugangsdaten.sh - offline-Pruefung von broker-zugangsdaten.sh.
#
# Arbeitet auf einer Wegwerf-Kopie von .env.prod.example (der Datei, aus der jede
# .env entsteht) und auf Zertifikaten, die tools/pki/voltpilot-ca.sh ausstellt.
# Kein Docker, kein Netz. Die Anmeldung am Dashboard und den Weg ergaenzen ->
# docker compose -> Broker belegt tools/pki/probe-broker-auth.sh am echten EMQX.
#
# Auftrag: "Passwoerter nie in Chat, Commit oder Befehlszeile"; vier neue
# Passwoerter muessen vor dem Rollout in der .env der Datenebene stehen.
#
#   bash tools/deploy/test-broker-zugangsdaten.sh
# =============================================================================
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 1
SKRIPT=tools/deploy/broker-zugangsdaten.sh
NAMEN="MQTT_API_PASSWORD MQTT_INGEST_PASSWORD MQTT_OPTIMIZER_PASSWORD EMQX_RELOAD_PASSWORD"

fail=0
pass() { printf 'PASS  %s\n' "$*"; }
bad()  { printf 'FAIL  %s\n' "$*"; fail=1; }
pruefe() { local text=$1; shift; if "$@"; then pass "$text"; else bad "$text"; fi; }
enthaelt() { grep -Fq -- "$1" <<<"$2"; }
enthaelt_nicht() { ! grep -Fq -- "$1" <<<"$2"; }
rechte() { ls -l "$1" | cut -c1-10; }
zeile() { grep "^$1=" "$P/.env"; }

W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
P="$W/voltpilot"
mkdir -p "$P/infra/mqtt/certs"
cp .env.prod.example "$P/.env"
chmod 600 "$P/.env"
VP_PKI_OUT="$W/pki" VP_ACL_FILE="$W/acl.conf" tools/pki/voltpilot-ca.sh init-ca --domain mqtt.voltpilot.example.com >/dev/null 2>&1
cp "$W/pki/server/server.crt" "$W/pki/server/device-ca.crt" "$P/infra/mqtt/certs/"
# Port 9 (discard) ist nirgends belegt: die Dashboard-Pruefung bleibt hier immer offen.
export BROKER_DASHBOARD_API=http://127.0.0.1:9/api/v5
lauf() { "$SKRIPT" "$1" --verzeichnis "$P" "${@:2}" 2>&1; }

# --------------------------------------------------------------------------
# 1. Die Vorlage, wie sie ausgeliefert wird: alle Werte leer.
# --------------------------------------------------------------------------
vor=$(cat "$P/.env")
aus=$(lauf pruefen); rc=$?
pruefe "pruefen meldet offene Punkte mit Exit 1" [ "$rc" -eq 1 ]
for n in $NAMEN EMQX_DASHBOARD_PASSWORD; do
  pruefe "pruefen nennt $n als fehlend" enthaelt "offen  $n fehlt oder ist leer" "$aus"
done
pruefe "pruefen aendert .env nicht" [ "$(cat "$P/.env")" = "$vor" ]
aus=$(lauf secret); rc=$?
pruefe "secret bricht ohne Passwoerter ab" [ "$rc" -eq 2 ]
pruefe "secret gibt dann kein halbes Manifest aus" enthaelt_nicht "kind: Secret" "$aus"

# --------------------------------------------------------------------------
# 2. Ergaenzen: ein vorhandenes Passwort bleibt, die drei leeren entstehen.
# --------------------------------------------------------------------------
VORHANDEN=3f9c1e7a5b2d48f0a6c4e81b7d935f20
sed "s/^MQTT_API_PASSWORD=.*/MQTT_API_PASSWORD=$VORHANDEN/" "$P/.env" > "$W/env" && cat "$W/env" > "$P/.env"
aus=$(lauf ergaenzen); rc=$?
pruefe "ergaenzen laeuft durch" [ "$rc" -eq 0 ]
pruefe "vorhandenes Passwort unveraendert" [ "$(zeile MQTT_API_PASSWORD)" = "MQTT_API_PASSWORD=$VORHANDEN" ]
for n in MQTT_INGEST_PASSWORD MQTT_OPTIMIZER_PASSWORD EMQX_RELOAD_PASSWORD; do
  z=$(zeile "$n")
  pruefe "$n steht genau einmal da, 48 Hexzeichen" grep -Eqx "$n=[0-9a-f]{48}" <<<"$z"
  pruefe "$n erscheint nicht in der Ausgabe" enthaelt_nicht "${z#*=}" "$aus"
done
pruefe "die drei neuen Passwoerter sind verschieden" \
  [ "$(grep -E '^(MQTT_INGEST|MQTT_OPTIMIZER|EMQX_RELOAD)_PASSWORD=' "$P/.env" | cut -d= -f2 | sort -u | wc -l | tr -d ' ')" = 3 ]
pruefe ".env bleibt nur fuer den Eigentuemer lesbar" [ "$(rechte "$P/.env")" = "-rw-------" ]
ohne() { grep -Ev '^(MQTT_(API|INGEST|OPTIMIZER)|EMQX_RELOAD)_PASSWORD=' "$1"; }
pruefe "jede andere Zeile unveraendert" [ "$(ohne "$P/.env")" = "$(ohne .env.prod.example)" ]
pruefe "keine Zwischendatei bleibt liegen" [ "$(find "$P" -name '.env*' | wc -l | tr -d ' ')" = 1 ]
nach=$(cat "$P/.env")
lauf ergaenzen >/dev/null
pruefe "ein zweiter Lauf aendert nichts" [ "$(cat "$P/.env")" = "$nach" ]

# --------------------------------------------------------------------------
# 3. Pruefen: Form wie in infra/mqtt/emqx-accounts.sh, Werte nie in der Ausgabe.
# --------------------------------------------------------------------------
setze() { grep -v "^$1=" "$P/.env" > "$W/env"; printf '%s=%s\n' "$1" "$2" >> "$W/env"; cat "$W/env" > "$P/.env"; }
setze EMQX_DASHBOARD_PASSWORD 'geheim&mit$Zeichen'
aus=$(lauf pruefen)
pruefe "unerlaubte Zeichen im Dashboard-Passwort fallen auf" enthaelt "offen  EMQX_DASHBOARD_PASSWORD enthaelt Zeichen" "$aus"
pruefe "der Wert selbst steht nicht in der Ausgabe" enthaelt_nicht 'geheim&mit' "$aus"
setze EMQX_DASHBOARD_PASSWORD kurz123
pruefe "ein zu kurzes Passwort faellt auf" enthaelt "offen  EMQX_DASHBOARD_PASSWORD ist kuerzer" "$(lauf pruefen)"
setze EMQX_DASHBOARD_PASSWORD '"Zk8+vQ2/mN7xR4tLw9pY3sHd"'
aus=$(lauf pruefen); rc=$?
pruefe "ein Wert in Anfuehrungszeichen gilt, wie bei docker compose" enthaelt "ok     EMQX_DASHBOARD_PASSWORD ist gesetzt" "$aus"
pruefe "ein nicht erreichbarer Broker bleibt offen" enthaelt "antwortet nicht" "$aus"
pruefe "und haelt den Exit auf 1" [ "$rc" -eq 1 ]

# --------------------------------------------------------------------------
# 4. Zertifikat: CA und Name, wie Prometheus und die api sie pruefen.
# --------------------------------------------------------------------------
pruefe "Zertifikat der eigenen CA gilt" enthaelt "ok     Serverzertifikat ist von device-ca.crt ausgestellt" "$aus"
pruefe "Name aus MQTT_DOMAIN wird gefunden" enthaelt "ok     Serverzertifikat nennt mqtt.voltpilot.example.com" "$aus"
pruefe "ein anderer Name faellt auf" enthaelt "offen  Serverzertifikat nennt emqx nicht" "$(lauf pruefen --servername emqx)"
VP_PKI_OUT="$W/pki2" VP_ACL_FILE="$W/acl2.conf" tools/pki/voltpilot-ca.sh init-ca --domain mqtt.voltpilot.example.com >/dev/null 2>&1
cp "$P/infra/mqtt/certs/device-ca.crt" "$W/richtige-ca.crt"
cp "$W/pki2/server/device-ca.crt" "$P/infra/mqtt/certs/"
pruefe "eine fremde CA faellt auf" enthaelt "offen  Serverzertifikat haelt der Pruefung gegen device-ca.crt nicht stand" "$(lauf pruefen)"
cp "$W/richtige-ca.crt" "$P/infra/mqtt/certs/device-ca.crt"

# --------------------------------------------------------------------------
# 5. Secret: gueltiges Manifest, Werte wie in .env, dazu nur die CA.
# --------------------------------------------------------------------------
"$SKRIPT" secret --verzeichnis "$P" > "$W/secret.yaml"; rc=$?
pruefe "secret laeuft durch" [ "$rc" -eq 0 ]
for n in $NAMEN; do
  pruefe "secret traegt $n aus .env" grep -Fqx "  $n: \"$(zeile "$n" | cut -d= -f2-)\"" "$W/secret.yaml"
done
sed -n '/^  ca\.crt: |$/,$ s/^    //p' "$W/secret.yaml" > "$W/ca-aus-secret.crt"
abdruck() { openssl x509 -in "$1" -noout -fingerprint -sha256 || echo "kein Zertifikat in $1"; }
pruefe "ca.crt im Secret ist die CA des Brokers" [ "$(abdruck "$W/ca-aus-secret.crt")" = "$(abdruck "$W/pki/ca/ca.crt")" ]
pruefe "kein privater Schluessel und kein Dashboard-Passwort im Secret" \
  bash -c '! grep -Eq "PRIVATE KEY|DASHBOARD" "$0"' "$W/secret.yaml"
ueber_stdin=$(bash -s -- secret --verzeichnis "$P" < "$SKRIPT")
pruefe "ueber die Standardeingabe, wie bei ssh, kommt dasselbe Manifest" [ "$ueber_stdin" = "$(cat "$W/secret.yaml")" ]

# script(1) gibt dem Aufruf ein echtes Terminal; die Schreibweise unterscheidet
# sich zwischen BSD und util-linux.
if [ "$(uname)" = Darwin ]; then
  script -q "$W/terminal.log" "$SKRIPT" secret --verzeichnis "$P" >/dev/null </dev/null
else
  script -q -c "$SKRIPT secret --verzeichnis $P" "$W/terminal.log" >/dev/null </dev/null
fi
pruefe "in ein Terminal schreibt secret kein Passwort" \
  bash -c 'grep -q "nicht in ein Terminal" "$0" && ! grep -q "kind: Secret" "$0"' "$W/terminal.log"

echo
if [ "$fail" -eq 0 ]; then echo "broker-zugangsdaten: alle Pruefungen bestanden"; else echo "broker-zugangsdaten: FEHLGESCHLAGEN"; fi
exit "$fail"
