#!/usr/bin/env bash
# =============================================================================
# broker-zugangsdaten.sh - Zugangsdaten des MQTT-Brokers vor dem Rollout der
# Datenebene pruefen, ergaenzen und fuer den Cluster ausgeben.
#
#   tools/deploy/broker-zugangsdaten.sh pruefen   --ssh <benutzer@datenebene>
#   tools/deploy/broker-zugangsdaten.sh ergaenzen --ssh <benutzer@datenebene>
#   tools/deploy/broker-zugangsdaten.sh secret    --ssh <benutzer@datenebene> | sops ...
#
#   pruefen    liest nur. Nennt je Wert, ob er da ist und die erlaubte Form hat,
#              ob der Broker das Dashboard-Passwort aus .env wirklich annimmt und
#              ob das Serverzertifikat zu CA und Brokername passt. Exit 1, sobald
#              ein Punkt offen ist.
#   ergaenzen  erzeugt die vier neuen Passwoerter, aber nur die fehlenden oder
#              leeren. Ein vorhandener Wert bleibt, ebenso jede andere Zeile.
#   secret     gibt das Kubernetes-Secret voltpilot-mqtt im Klartext aus, gedacht
#              fuer die Pipe in sops. In ein Terminal schreibt es nichts.
#
# Optionen: --verzeichnis (Projektordner auf der Datenebene, Vorgabe
# /srv/docker/voltpilot), --servername (Name im Serverzertifikat, Vorgabe
# MQTT_DOMAIN aus .env). Ohne --ssh arbeitet das Skript auf diesem Rechner.
#
# Kein Passwort steht in einer Befehlszeile oder in einer Meldung: Werte gehen
# nur durch Builtins der Shell und ueber die Standardeingabe an curl.
#
# Ablauf des Rollouts: docs/broker-anmeldung.md.
# =============================================================================
set -euo pipefail

NEUE="MQTT_API_PASSWORD MQTT_INGEST_PASSWORD MQTT_OPTIMIZER_PASSWORD EMQX_RELOAD_PASSWORD"
VERZEICHNIS=/srv/docker/voltpilot
SERVERNAME=""
SSH_ZIEL=""
DASHBOARD_API="${BROKER_DASHBOARD_API:-http://127.0.0.1:18083/api/v5}"

ende() { printf 'Fehler: %s\n' "$*" >&2; exit 2; }
hilfe() { printf 'Aufruf: %s pruefen|ergaenzen|secret [--ssh <ziel>] [--verzeichnis <pfad>] [--servername <name>]\n' "broker-zugangsdaten.sh" >&2; exit 2; }

[ $# -ge 1 ] || hilfe
MODUS=$1; shift
case "$MODUS" in pruefen|ergaenzen|secret) ;; *) hilfe ;; esac
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || hilfe
  case "$1" in
    --ssh) SSH_ZIEL=$2 ;;
    --verzeichnis) VERZEICHNIS=$2 ;;
    --servername) SERVERNAME=$2 ;;
    *) hilfe ;;
  esac
  shift 2
done

# Vor dem Sprung auf die Datenebene: dort ist die Ausgabe immer eine Pipe, nur
# hier laesst sich erkennen, dass die Passwoerter in einem Fenster landen wuerden.
if [ "$MODUS" = secret ] && [ -t 1 ]; then
  ende "secret schreibt Passwoerter im Klartext und deshalb nicht in ein Terminal. Ausgabe an sops weiterleiten (docs/broker-anmeldung.md)."
fi

if [ -n "$SSH_ZIEL" ]; then
  fern="bash -s -- $MODUS --verzeichnis $(printf '%q' "$VERZEICHNIS")"
  [ -z "$SERVERNAME" ] || fern="$fern --servername $(printf '%q' "$SERVERNAME")"
  # shellcheck disable=SC2029  # der Befehl soll hier zusammengesetzt werden
  exec ssh -T "$SSH_ZIEL" "$fern" < "${BASH_SOURCE[0]}"
fi

ENV_DATEI="$VERZEICHNIS/.env"
ZERTIFIKATE="$VERZEICHNIS/infra/mqtt/certs"
[ -r "$ENV_DATEI" ] || ende "$ENV_DATEI ist nicht lesbar."

# Wert einer Variablen, wie docker compose ihn liest: die letzte Zeile gilt,
# umschliessende Anfuehrungszeichen gehoeren nicht zum Wert.
wert() {
  local zeile gefunden=""
  while IFS= read -r zeile || [ -n "$zeile" ]; do
    case "$zeile" in "$1="*) gefunden=${zeile#*=} ;; esac
  done < "$ENV_DATEI"
  gefunden=${gefunden%$'\r'}
  case "$gefunden" in
    \"*\") gefunden=${gefunden#\"}; gefunden=${gefunden%\"} ;;
    \'*\') gefunden=${gefunden#\'}; gefunden=${gefunden%\'} ;;
  esac
  printf '%s' "$gefunden"
}

# Dieselbe Regel wie check_secret in infra/mqtt/emqx-accounts.sh: daran haengt,
# ob der Dienst emqx-accounts ueberhaupt startet.
formfehler() {
  case "$1" in
    "") printf 'fehlt oder ist leer' ;;
    *[!A-Za-z0-9._~+=/-]*) printf 'enthaelt Zeichen ausserhalb von A-Z a-z 0-9 . _ ~ + = / -' ;;
    *) [ "${#1}" -ge 16 ] || printf 'ist kuerzer als 16 Zeichen' ;;
  esac
}

OFFEN=0
gut()   { printf '  ok     %s\n' "$*"; }
offen() { OFFEN=$((OFFEN + 1)); printf '  offen  %s\n' "$*"; }

pruefe_passwoerter() {
  local name fehler
  for name in EMQX_DASHBOARD_PASSWORD $NEUE; do
    fehler=$(formfehler "$(wert "$name")")
    if [ -z "$fehler" ]; then gut "$name ist gesetzt"; else offen "$name $fehler"; fi
  done
}

# EMQX_DASHBOARD_PASSWORD legt das Konto nur beim allerersten Start an. Wurde das
# Passwort danach im Dashboard geaendert, steht in .env ein Wert, den der Broker
# ablehnt - emqx-accounts legt dann kein einziges Dienstkonto an.
pruefe_dashboard() {
  local benutzer status
  command -v curl >/dev/null || { offen "curl fehlt, Dashboard-Anmeldung nicht geprueft"; return; }
  benutzer=$(wert EMQX_DASHBOARD_USER)
  status=$(printf '{"username":"%s","password":"%s"}' "${benutzer:-admin}" "$(wert EMQX_DASHBOARD_PASSWORD)" \
    | curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X POST "$DASHBOARD_API/login" \
        -H 'content-type: application/json' --data-binary @-) || true
  case "$status" in
    200) gut "Broker nimmt EMQX_DASHBOARD_PASSWORD an" ;;
    000) offen "Broker-Verwaltung unter $DASHBOARD_API antwortet nicht" ;;
    *) offen "Broker lehnt EMQX_DASHBOARD_PASSWORD ab (HTTP $status): Wert in .env und Passwort im Dashboard angleichen" ;;
  esac
}

pruefe_zertifikat() {
  local ca="$ZERTIFIKATE/device-ca.crt" server="$ZERTIFIKATE/server.crt" name=$SERVERNAME
  command -v openssl >/dev/null || { offen "openssl fehlt, Serverzertifikat nicht geprueft"; return; }
  [ -r "$ca" ] && [ -r "$server" ] || { offen "Zertifikate unter $ZERTIFIKATE nicht lesbar"; return; }
  [ -n "$name" ] || name=$(wert MQTT_DOMAIN)
  if openssl verify -purpose sslserver -CAfile "$ca" "$server" >/dev/null 2>&1; then
    gut "Serverzertifikat ist von device-ca.crt ausgestellt und gueltig"
  else
    offen "Serverzertifikat haelt der Pruefung gegen device-ca.crt nicht stand"
  fi
  # Prometheus und die api lesen nur den SAN, nie den CN; -checkhost wuerde auf
  # den CN ausweichen und deshalb zu viel durchlassen.
  if [ -z "$name" ]; then
    offen "Brokername unbekannt: MQTT_DOMAIN in .env setzen oder --servername angeben"
  elif openssl x509 -in "$server" -noout -text | tr ',' '\n' | sed 's/^ *//' | grep -Fxq "DNS:$name"; then
    gut "Serverzertifikat nennt $name"
  else
    offen "Serverzertifikat nennt $name nicht"
  fi
  openssl x509 -in "$server" -noout -checkend $((30 * 86400)) >/dev/null \
    || offen "Serverzertifikat laeuft in weniger als 30 Tagen ab"
}

case "$MODUS" in
  pruefen)
    pruefe_passwoerter
    pruefe_dashboard
    pruefe_zertifikat
    if [ "$OFFEN" -eq 0 ]; then echo "Alles bereit."; else echo "$OFFEN Punkt(e) offen."; exit 1; fi
    ;;

  ergaenzen)
    command -v openssl >/dev/null || ende "openssl fehlt."
    ziel=$(readlink -f "$ENV_DATEI")
    neu="$ziel.neu.$$"
    trap 'rm -f "$neu"' EXIT
    # cp -p uebertraegt Eigentuemer und Rechte, das Schreiben in die vorhandene
    # Kopie behaelt sie: .env darf nie kurz fuer alle lesbar sein.
    cp -p "$ziel" "$neu"
    fehlende=""
    for name in $NEUE; do [ -n "$(wert "$name")" ] || fehlende="$fehlende $name"; done
    if [ -z "$fehlende" ]; then echo "Alle vier Passwoerter sind schon gesetzt, nichts geaendert."; exit 0; fi
    {
      # Leere Zeilen derselben Variablen entfallen, sonst stuende sie doppelt da.
      while IFS= read -r zeile || [ -n "$zeile" ]; do
        case "$fehlende " in *" ${zeile%%=*} "*) [ "$zeile" = "${zeile%%=*}" ] || continue ;; esac
        printf '%s\n' "$zeile"
      done < "$ziel"
      for name in $fehlende; do printf '%s=%s\n' "$name" "$(openssl rand -hex 24)"; done
    } > "$neu"
    mv "$neu" "$ziel"
    for name in $fehlende; do echo "$name erzeugt."; done
    ;;

  secret)
    for name in $NEUE; do
      fehler=$(formfehler "$(wert "$name")")
      [ -z "$fehler" ] || ende "$name $fehler. Zuerst ergaenzen."
    done
    ca=$(openssl x509 -in "$ZERTIFIKATE/device-ca.crt") || ende "$ZERTIFIKATE/device-ca.crt ist kein lesbares Zertifikat."
    printf 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: voltpilot-mqtt\n  namespace: voltpilot-prod\ntype: Opaque\nstringData:\n'
    for name in $NEUE; do printf '  %s: "%s"\n' "$name" "$(wert "$name")"; done
    printf '  ca.crt: |\n'
    while IFS= read -r zeile; do printf '    %s\n' "$zeile"; done <<< "$ca"
    ;;
esac
