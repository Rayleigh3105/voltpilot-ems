#!/usr/bin/env bash
# One-shot des Dienstes `redpanda-init` (docker-compose.prod.yml): legt die Topics an und setzt die
# Anmeldung am Broker auf den Stand von REDPANDA_SECURITY_PROTOCOL.
#   PLAINTEXT       ohne Anmeldung (Vorgabe; schaltet eine eingeschaltete Anmeldung wieder ab)
#   SASL_PLAINTEXT  SASL/SCRAM mit einem Konto je Dienst und Rechten je Topic, noch ohne TLS
# Beliebig oft ausführbar; ein geändertes Kennwort wird beim nächsten Lauf gesetzt.
# docs/deploy.md "Anmeldung an Redpanda".
set -euo pipefail

protokoll=${REDPANDA_SECURITY_PROTOCOL:-PLAINTEXT}
broker=${REDPANDA_INIT_BROKERS:-redpanda:29092}
verwaltung=${REDPANDA_INIT_ADMIN_API:-redpanda:9644}
partitionen=${REDPANDA_TELEMETRY_PARTITIONS:-3}
themen=(
  "${REDPANDA_TELEMETRY_TOPIC:-telemetry.raw}"
  "${REDPANDA_TELEMETRY_V2_TOPIC:-telemetry-v2.raw}"
  "${REDPANDA_MEASUREMENTS_TOPIC:-measurements.raw}"
  "${REDPANDA_EVENTS_TOPIC:-events.raw}"
)
ereignisse=${themen[3]}
gruppe=timescale-writer
mechanismus=SCRAM-SHA-256

case "$protokoll" in
  PLAINTEXT | SASL_PLAINTEXT) ;;
  *)
    echo "REDPANDA_SECURITY_PROTOCOL=$protokoll: erlaubt sind PLAINTEXT und SASL_PLAINTEXT" >&2
    exit 1
    ;;
esac

# Die Cluster-Konfiguration und die Konten laufen über die Verwaltungs-API, nicht über Kafka.
verwalte() { rpk "$@" -X admin.hosts="$verwaltung"; }

# Ob der Kafka-Listener gerade eine Anmeldung verlangt: davor lehnt er eine ab, danach verlangt er sie.
angemeldet=$(verwalte cluster config get enable_sasl)
kafka() {
  if [ "$angemeldet" = true ]; then
    rpk "$@" -X brokers="$broker" -X user=voltpilot-admin -X pass="$REDPANDA_ADMIN_PASSWORD" \
      -X sasl.mechanism="$mechanismus"
  else
    rpk "$@" -X brokers="$broker"
  fi
}

konto() { # name kennwort
  if verwalte security user list | grep -qx "$1"; then
    verwalte security user update "$1" --new-password "$2" --mechanism "$mechanismus" >/dev/null
  else
    verwalte security user create "$1" --password "$2" --mechanism "$mechanismus" >/dev/null
  fi
}

recht() { # principal, dann die Ressource und die Vorgänge
  local wer=$1
  shift
  kafka security acl create --allow-principal "User:$wer" "$@" >/dev/null
}

if [ "$protokoll" = SASL_PLAINTEXT ]; then
  for name in REDPANDA_ADMIN_PASSWORD REDPANDA_INGEST_PASSWORD REDPANDA_WRITER_PASSWORD; do
    # Der Zeichenvorrat hält das Kennwort in der JAAS-Zeile der Dienste eindeutig.
    if ! [[ ${!name:-} =~ ^[A-Za-z0-9_-]{16,}$ ]]; then
      echo "$name fehlt oder passt nicht: mindestens 16 Zeichen aus A-Z a-z 0-9 _ - (openssl rand -hex 24)" >&2
      exit 1
    fi
  done
  konto voltpilot-admin "$REDPANDA_ADMIN_PASSWORD"
  konto ingest "$REDPANDA_INGEST_PASSWORD"
  konto writer "$REDPANDA_WRITER_PASSWORD"
  verwalte cluster config set superusers "['voltpilot-admin']" >/dev/null
elif [ "$angemeldet" = true ]; then
  verwalte cluster config set enable_sasl false >/dev/null
  angemeldet=false
  echo "Anmeldung an Redpanda abgeschaltet (REDPANDA_SECURITY_PROTOCOL=PLAINTEXT)"
fi

for thema in "${themen[@]}"; do
  kafka topic create "$thema" --partitions "$partitionen" --replicas 1 || true
done

if [ "$protokoll" = SASL_PLAINTEXT ]; then
  for thema in "${themen[@]}"; do
    recht ingest --topic "$thema" --operation write,describe
    recht writer --topic "$thema" --operation read,describe
    # Die Ablage nicht schreibbarer Datensätze legt der Writer bei Bedarf selbst an.
    recht writer --topic "$thema.dlt" --operation create,write,describe
  done
  # Fehlt das Ereignis-Topic, legt die Datenannahme es beim Start selbst an.
  recht ingest --topic "$ereignisse" --operation create
  recht writer --group "$gruppe" --operation read,describe
  # Erst jetzt, mit Konten und Rechten: kein Dienst sieht eine Anmeldung ohne sein Recht.
  verwalte cluster config set enable_sasl true >/dev/null
  angemeldet=true
  echo "Anmeldung an Redpanda eingeschaltet: Konten ingest und writer, Verwaltung voltpilot-admin"
fi

kafka topic list
