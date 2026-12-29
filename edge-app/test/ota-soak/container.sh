#!/usr/bin/env bash
# Die Huelle der OTA-Fehlerinjektions-Matrix: gibt ihr einen Wegwerf-Container
# mit EIGENEM Docker-Daemon und wirft ihn danach weg.
#
# Diese Datei wird von run.sh gesourct und ist nicht eigenstaendig lauffaehig.
#
# WARUM EIN EIGENER DAEMON:
#   * Der Updater bekommt /data und /deploy als Mount, und die Matrix liest und
#     schreibt dieselben Dateien. Auf dem Forgejo-Runner faehrt der Job selbst
#     in einem Container am Docker-Socket des Hosts: ein Pfad aus dem Workspace
#     waere dort ein leeres Verzeichnis, und das eigene 127.0.0.1 erreichte die
#     Registry nicht (docs/agents/root/production-deployment-single-vm-vps-depl.md).
#   * Der Updater vergibt feste Namen (vp-edge-lkg-*) und entfernt Abbilder. Im
#     eigenen Daemon trifft das weder eine echte Box noch einen fremden Dienst.
# shellcheck shell=bash

RIG_IMAGE=""
RIG=""

ende() {
  local rc=$?
  # Bricht die CI den Schritt ab, ist die Ausgabe-Pipe schon zu: ein SIGPIPE
  # beendete sonst das Aufraeumen auf halbem Weg.
  trap '' PIPE
  if [ "$KEEP" -eq 1 ] && [ -n "$RIG" ]; then
    warn "--keep: der Stapel des letzten Falls laeuft weiter, hoechstens zwei Stunden."
    note "hinein:     docker exec -it ${RIG:0:12} bash"
    note "wegwerfen:  docker rm -fv ${RIG:0:12}; docker rmi ${RIG_IMAGE}"
  else
    [ -z "$RIG" ] || docker rm -fv "$RIG" >/dev/null 2>&1 || true
    docker rmi "$RIG_IMAGE" >/dev/null 2>&1 || true
  fi
  exit "$rc"
}

im_container_fahren() {
  require_docker
  # Die PID allein genuegt nicht: zwei CI-Jobs am selben Daemon haben je ihren
  # eigenen PID-Namensraum.
  RIG_IMAGE="vp-ota-soak:lauf-$$-${RANDOM}"
  trap ende EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  step "Pruefstand bauen"
  docker build -q -t "$RIG_IMAGE" -f "${SOAK_DIR}/Dockerfile" \
    --build-arg "GO_FASSUNG=$(awk '$1 == "go" { print $2; exit }' "${CORE_DIR}/go.mod")" \
    "$EDGE_DIR" >/dev/null

  # Die Frist haengt am Container, nicht an diesem Skript: beendet die CI den
  # Job hart, laeuft hier kein trap mehr, und der Daemon bliebe fuer immer.
  RIG="$(docker run -d --rm --privileged "$RIG_IMAGE" timeout 7200 dockerd-entrypoint.sh dockerd)"
  local i=0
  until docker exec "$RIG" docker info >/dev/null 2>&1; do
    i=$((i+1))
    if [ "$i" -gt 60 ]; then
      say "Der Docker-Daemon des Pruefstands antwortet nach 60 s nicht:"
      docker logs --tail 40 "$RIG" 2>&1 || true
      exit 2
    fi
    sleep 1
  done

  local tty="" rc=0
  [ -t 1 ] && tty="-t"
  # shellcheck disable=SC2086  # bewusst ungequotet: leer = kein Argument
  docker exec $tty "$RIG" /edge-app/test/ota-soak/run.sh "$@" || rc=$?

  rm -rf "${SOAK_DIR}/last-failure"
  if docker cp "${RIG}:/edge-app/test/ota-soak/last-failure" "${SOAK_DIR}/" >/dev/null 2>&1; then
    warn "Belege der Fehlschlaege liegen unter ${SOAK_DIR}/last-failure"
  fi
  exit "$rc"
}
