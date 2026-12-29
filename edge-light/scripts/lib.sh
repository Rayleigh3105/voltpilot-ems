#!/usr/bin/env bash
# Gemeinsame Helfer der Edge-Light-Skripte. Nur per `source` einbinden.
#
# go_run fuehrt ein Go-Kommando im Modul edge-app/core aus - mit lokalem Go,
# wenn es die Fassung aus go.mod liefern kann, sonst im offiziellen
# golang-Container dieser Fassung. Der Container laeuft mit der eigenen uid, damit nie
# root-eigene Dateien im Repo entstehen, und teilt sich einen Cache-Volume.
# VP_GO_DIR nennt ein anderes Modul unter dem Repo (edge-industrie/wartung,
# das Tunnel-Programm von Edge Industrie).

set -euo pipefail

LIGHT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
REPO_ROOT="$(cd "$LIGHT_DIR/.." && pwd -P)"
CORE_DIR="$REPO_ROOT/edge-app/core"
GO_FASSUNG="$(awk '$1 == "go" { print $2; exit }' "$CORE_DIR/go.mod")"
GO_IMAGE="${VP_LIGHT_GO_IMAGE:-golang:$GO_FASSUNG}"
GO_CACHE_VOLUME="${VP_LIGHT_GO_CACHE:-vp-light-gocache}"
WARTUNG_DIR="$REPO_ROOT/edge-industrie/wartung"

# Die Fassung prueft Go selbst: ein aelteres Go laedt die aus go.mod nach und
# scheitert im Modul, wenn es das nicht darf (GOTOOLCHAIN=local, kein Netz).
have_local_go() {
  command -v go >/dev/null 2>&1 && (cd "$CORE_DIR" && go list -m) >/dev/null 2>&1
}

# go_run <env-zuweisungen...> -- <go-argumente...>
go_run() {
  local envs=()
  while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
    envs+=("$1")
    shift
  done
  [ "${1:-}" = "--" ] && shift
  local dir="${VP_GO_DIR:-$CORE_DIR}"
  if have_local_go; then
    (cd "$dir" && env ${envs[@]+"${envs[@]}"} go "$@")
    return
  fi
  command -v docker >/dev/null 2>&1 || {
    echo "FEHLER: weder Go $GO_FASSUNG noch Docker gefunden" >&2
    return 1
  }
  docker volume inspect "$GO_CACHE_VOLUME" >/dev/null 2>&1 || {
    docker volume create "$GO_CACHE_VOLUME" >/dev/null
    docker run --rm -v "$GO_CACHE_VOLUME":/cache "$GO_IMAGE" chmod -R 0777 /cache
  }
  local denv=()
  for e in ${envs[@]+"${envs[@]}"}; do denv+=(-e "$e"); done
  docker run --rm --user "$(id -u):$(id -g)" \
    -v "$REPO_ROOT":/src -v "$GO_CACHE_VOLUME":/cache \
    -w "/src${dir#"$REPO_ROOT"}" \
    -e HOME=/tmp -e GOCACHE=/cache/build -e GOMODCACHE=/cache/mod \
    ${denv[@]+"${denv[@]}"} "$GO_IMAGE" go "$@"
}

# core_path übersetzt einen Pfad unter dem Repo in den im Container gueltigen.
core_rel() {
  local abs
  abs="$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")"
  if have_local_go; then
    echo "$abs"
  else
    echo "/src${abs#"$REPO_ROOT"}"
  fi
}

# light_version - eine eigene Kennung, nie die eines Docker-Releases
# (edge-JJJJ.MM.N): das Portal ordnet eine Version per Praefix einem Release zu
# ("edge-2026.09.6-12-g..." gaelte als edge-2026.09.6).
light_version() {
  local d
  d="$(git -C "$REPO_ROOT" describe --tags --match 'edge-light-*' --always --dirty 2>/dev/null)" || {
    echo edge-light-dev
    return
  }
  case "$d" in
    edge-light-*) echo "$d" ;;
    *) echo "edge-light-g$d" ;;
  esac
}

# industrie_version - dasselbe fuer Edge Industrie (WAGO PFC200): die eigene
# Linie edge-industrie-JJJJ.MM.N, nie ein Edge-Light- oder Docker-Name.
industrie_version() {
  local d
  d="$(git -C "$REPO_ROOT" describe --tags --match 'edge-industrie-*' --always --dirty 2>/dev/null)" || {
    echo edge-industrie-dev
    return
  }
  case "$d" in
    edge-industrie-*) echo "$d" ;;
    *) echo "edge-industrie-g$d" ;;
  esac
}
