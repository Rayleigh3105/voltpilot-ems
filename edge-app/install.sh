#!/usr/bin/env bash
#
# VoltPilot Edge-App - standalone guided installer for a NEW edge device.
#
# A first install needs this script and a signed release directory (--release);
# update.sh belongs next to it for later updates. It WRITES its own
# docker-compose.yml (real mode: images pulled by digest, NO
# build contexts, NO simulator) plus the .env into the current directory, then
# runs the manual DEPLOY.md flow as a guided, idempotent install: prerequisite
# checks, registry login, .env creation, pull + up, Reference-ID display +
# portal-claim guidance, and honest connection verification. No repo clone
# required.
#
# The generated compose mirrors the repo's real-mode services (image names,
# env wiring, volumes, ports) so a pulled stack behaves identically to a
# repo-based `docker compose up -d`. If the repo compose's real-mode
# image refs / env / volumes change, update generate_compose() below to match.
#
# Safe to re-run: it reconfigures / pulls the pinned images / brings the stack
# back up with `up -d`. It NEVER destroys the device's data volumes
# (vp-edge-data / vp-nodered-data) or its established identity, and it never
# silently clobbers a hand-edited docker-compose.yml.
#
# Usage: ./install.sh [--help]   (writes compose + .env into the current dir)
#
set -euo pipefail

# --------------------------------------------------------------------------
# Constants + defaults (mirrored from .env.example; production endpoints per
# the captain's decision).
# --------------------------------------------------------------------------
readonly REGISTRY="git.tecmaxx.de"
readonly PORTAL_URL="https://portal.voltpilot.de"

# core, nodered und updater laufen nur per Digest-Verweis (VP_EDGE_*_IMAGE) aus
# einem signierten Release (verify_release) - nie per Tag.
#
# Compose default of an unpinned box. `.invalid` never resolves (RFC 2606), so a
# missing pin fails the pull instead of fetching whatever a registry tag holds;
# a repo checkout still builds and tags these names locally.
readonly UNPINNED_PREFIX="voltpilot.invalid/edge-app"
# The baked trust anchor, identical to core/internal/otaverify/rootkeys.json
# (test/install-selfcheck.sh compares both). Assigned unconditionally so that the
# environment cannot replace it.
OTA_ROOT_KEYS='{"root-2026-a":"2tVnqoOYrpcfVvaHl2MpVOP86xi+YqVVH+WvCiNC+K4="}'
# Marker on the first line of a compose file WE generated, so a re-run can tell
# our file apart from a hand-edited one and never clobbers a foreign file.
readonly COMPOSE_MARKER="# @voltpilot-edge-install: generated docker-compose.yml (do not hand-edit; re-run install.sh --reconfigure)"

readonly DEF_VP_PORTAL_BASE_URL="https://portal.voltpilot.de"
readonly DEF_VP_MQTT_HOST="mqtt.voltpilot.de"
readonly DEF_VP_MQTT_PORT="8883"
readonly DEF_VP_REF=""
readonly DEF_VP_MAX_CHARGE_KW="50"
readonly DEF_VP_MAX_DISCHARGE_KW="50"
readonly DEF_VP_SOC_MIN_PCT="5"
readonly DEF_VP_SOC_MAX_PCT="95"
readonly DEF_VP_BUFFER_HOURS="48"
readonly DEF_VP_WEB_PORT="8484"
readonly DEF_VP_NODERED_PORT="1881"
readonly DEF_VP_BUS_PORT="1884"
readonly DEF_VP_NODERED_USER="voltpilot"
readonly INSECURE_NODERED_PASSWORD="voltpilot"

# The dev-only escape hatches. The installer NEVER sets these; it only warns
# if a kept .env carries them.
readonly DEV_HATCHES="VP_DEV_TENANT_ID VP_DEV_SITE_ID VP_DEV_DEVICE_ID VP_DEV_CLOUD_URL"

# Runtime flags.
NON_INTERACTIVE=0
RELEASE_DIR=""
RELEASE_NAME=""; RELEASE_SEQ=""; RELEASE_CORE=""; RELEASE_NODERED=""; RELEASE_UPDATER=""
FORCE_RECONFIGURE=0
FORCE_COMPOSE=0
SKIP_PULL=0
DRY_RUN=0
PRINT_COMPOSE=0
REFRESH_TRUST=0
TRUST_RESULT="unbekannt"

# --------------------------------------------------------------------------
# Output helpers (color only on a TTY).
# --------------------------------------------------------------------------
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_DIM=$'\033[2m'
  C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'
  C_BLUE=$'\033[34m'; C_CYAN=$'\033[36m'
else
  C_RESET=''; C_BOLD=''; C_DIM=''; C_RED=''; C_GREEN=''; C_YELLOW=''; C_BLUE=''; C_CYAN=''
fi

step()  { printf '\n%s==> %s%s\n' "${C_BOLD}${C_BLUE}" "$*" "${C_RESET}"; }
info()  { printf '    %s\n' "$*"; }
ok()    { printf '    %s✓%s %s\n' "${C_GREEN}" "${C_RESET}" "$*"; }
warn()  { printf '    %s! %s%s\n' "${C_YELLOW}" "$*" "${C_RESET}"; }
err()   { printf '    %s✗ %s%s\n' "${C_RED}" "$*" "${C_RESET}" >&2; }
die()   { err "$*"; printf '\n%sInstallation abgebrochen.%s\n' "${C_RED}" "${C_RESET}" >&2; exit 1; }

usage() {
  cat <<EOF
${C_BOLD}VoltPilot Edge-App - eigenständiger Installer${C_RESET}

Braucht auf dem Gerät nur sich selbst und ein signiertes Release (--release);
update.sh gehört für spätere Updates daneben. Das Skript SCHREIBT seine eigene
docker-compose.yml und die .env in das aktuelle Verzeichnis und richtet ein
NEUES Edge-Gerät gegen die VoltPilot-Live-Cloud ein - prüft die
Voraussetzungen, meldet an der Image-Registry an, erstellt die .env,
zieht die Images, startet ${C_BOLD}core + nodered${C_RESET} (echter Wechselrichter, KEIN Simulator),
zeigt die Referenz-ID an und verifiziert die Anbindung. Kein Repo-Klon nötig.

Die erzeugte docker-compose.yml nutzt ausschließlich vorgefertigte
Registry-Images (${C_BOLD}pull_policy: always${C_RESET}, kein lokaler Build, kein Simulator).

Mehrfaches Ausführen ist sicher: es konfiguriert neu / zieht die festgehaltenen Images
/ startet erneut mit 'up -d' und löscht dabei NIE die Datenvolumes
(vp-edge-data / vp-nodered-data) oder die Geräteidentität. Eine bestehende,
selbst erzeugte docker-compose.yml wird aktualisiert; eine ${C_BOLD}handbearbeitete${C_RESET}
docker-compose.yml wird nie ohne Rückfrage überschrieben.

${C_BOLD}Aufruf:${C_RESET}
  ./install.sh [Optionen]      (schreibt compose + .env ins aktuelle Verzeichnis)

${C_BOLD}Optionen:${C_RESET}
  -h, --help           Diese Hilfe anzeigen und beenden.
      --non-interactive
                       Keine Rückfragen; Werte aus der Umgebung / bestehenden
                       .env / Standardwerten übernehmen. Erfordert ein
                       gesetztes, nicht-Standard VP_NODERED_PASSWORD.
      --reconfigure    Die .env UND die docker-compose.yml neu erstellen, auch
                       wenn sie schon existieren.
      --force-compose  Nur die docker-compose.yml neu erzeugen (auch eine
                       handbearbeitete wird überschrieben), .env bleibt.
      --print-compose  Die erzeugte docker-compose.yml nach stdout schreiben und
                       beenden (schreibt nichts, prüft nichts). Nützlich zum
                       Prüfen / Ableiten der Datei.
      --refresh-trust  NUR das Vertrauens-Set (OTA-Signaturkette) aus dem Portal
                       holen und im Datenverzeichnis des Cores ablegen, sonst
                       nichts anfassen. Für BESTEHENDE Boxen, die vor dieser
                       Automatik eingerichtet wurden - der Ersatz für den
                       bisherigen Handpfad. Eine LAUFENDE Box holt sich nie von
                       selbst eines; dies ist eine ausdrückliche Handlung des
                       Betreibers an genau dieser Box.
      --release <dir>  Verzeichnis mit release.json und release.json.sig eines
                       Docker-Releases (Anhänge der Release-Seite). Bei der
                       Erstinstallation Pflicht. Die Signaturkette wird vor
                       jedem Schreiben geprüft; das Vertrauens-Set kommt aus dem
                       Portal, sonst aus demselben Verzeichnis.
      --skip-pull      'docker compose pull' überspringen (nur 'up -d').
      --dry-run        Nur prüfen: Voraussetzungen + 'docker compose config'
                       gegen die erzeugte Compose-Datei (temporär). Kein Login,
                       kein Pull, kein Start, keine Änderung an compose/.env.

${C_BOLD}Umgebungsvariablen${C_RESET} (für --non-interactive; überschreiben die Standardwerte):
  VP_PORTAL_BASE_URL VP_MQTT_HOST VP_MQTT_PORT VP_REF
  VP_MAX_CHARGE_KW VP_MAX_DISCHARGE_KW VP_SOC_MIN_PCT VP_SOC_MAX_PCT
  VP_BUFFER_HOURS VP_WEB_PORT VP_LAN_HOST VP_NODERED_PORT VP_BUS_PORT
  VP_NODERED_USER VP_NODERED_PASSWORD

${C_BOLD}Image-Version${C_RESET}:
  Images kommen ausschließlich per Digest aus einem signierten Release
  (--release). Ohne geprüftes Release schreibt der Installer nichts; ein
  erneuter Lauf behält die vorhandenen Digest-Pins der .env. Bestehende Boxen
  stellt ./update.sh um und hält sie aktuell.

Die Entwicklungs-Schalter VP_DEV_* werden vom Installer NIE gesetzt.
EOF
}

# --------------------------------------------------------------------------
# Argument parsing.
# --------------------------------------------------------------------------
parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      -h|--help) usage; exit 0 ;;
      --non-interactive) NON_INTERACTIVE=1 ;;
      --reconfigure) FORCE_RECONFIGURE=1; FORCE_COMPOSE=1 ;;
      --force-compose) FORCE_COMPOSE=1 ;;
      --print-compose) PRINT_COMPOSE=1 ;;
      --refresh-trust) REFRESH_TRUST=1 ;;
      --release)
        case "${2-}" in ""|-*) err "Option --release benötigt ein Verzeichnis."; exit 2 ;; esac
        RELEASE_DIR="$2"; shift ;;
      --skip-pull) SKIP_PULL=1 ;;
      --dry-run) DRY_RUN=1 ;;
      *) err "Unbekannte Option: $1"; echo; usage; exit 2 ;;
    esac
    shift
  done
}

# --------------------------------------------------------------------------
# docker compose wrapper (v2 plugin form only). Pins the generated compose
# file + project directory (= the target dir) so it works regardless of CWD
# and always loads the target dir's .env.
# --------------------------------------------------------------------------
dc() { docker compose --project-directory "$TARGET_DIR" -f "$COMPOSE_FILE" "$@"; }

# --------------------------------------------------------------------------
# Prompt with a default; honors --non-interactive (uses env/default silently).
# Sets the named variable.
# --------------------------------------------------------------------------
prompt_default() {
  local varname="$1" label="$2" default="$3" reply
  if [ "$NON_INTERACTIVE" -eq 1 ]; then
    # In non-interactive mode a same-named env var (if exported) wins over the
    # default; otherwise the default is used.
    printf -v "$varname" '%s' "${!varname:-$default}"
    return
  fi
  if [ -n "$default" ]; then
    read -rp "    ${label} [${C_DIM}${default}${C_RESET}]: " reply || reply=""
    printf -v "$varname" '%s' "${reply:-$default}"
  else
    read -rp "    ${label} [${C_DIM}leer${C_RESET}]: " reply || reply=""
    printf -v "$varname" '%s' "${reply}"
  fi
}

# Read a secret without echoing it. Sets the named variable.
prompt_secret() {
  local varname="$1" label="$2" reply
  read -rsp "    ${label}: " reply || reply=""
  echo
  printf -v "$varname" '%s' "${reply}"
}

# --------------------------------------------------------------------------
# Detect the host's customer-LAN IPv4 address. The default-route source wins;
# VPN/container interfaces are deliberately skipped so a WireGuard service IP
# cannot become the customer-facing portal link. Degrades to a placeholder for
# human instructions; detect_lan_endpoint turns that placeholder into "unset".
# --------------------------------------------------------------------------
detect_lan_ip() {
  local ip="" route="" iface=""
  if command -v ip >/dev/null 2>&1; then
    route="$(ip -4 route get 1.1.1.1 2>/dev/null | head -n1 || true)"
    iface="$(printf '%s\n' "$route" | sed -n 's/.* dev \([^ ]*\).*/\1/p')"
    case "$iface" in
      wg*|tun*|tap*|tailscale*|zt*|docker*|br-*|veth*) : ;;
      *) ip="$(printf '%s\n' "$route" | sed -n 's/.* src \([0-9.]*\).*/\1/p')" ;;
    esac
    if [ -z "$ip" ]; then
      ip="$(ip -o -4 addr show scope global 2>/dev/null \
        | awk '$2 !~ /^(docker|br-|veth|wg|tun|tap|tailscale|zt)/ { split($4,a,"/"); print a[1]; exit }' \
        || true)"
    fi
  fi
  if [ -z "$ip" ] && command -v ipconfig >/dev/null 2>&1; then
    # macOS fallback (dev machine).
    ip="$(ipconfig getifaddr en0 2>/dev/null || true)"
    [ -n "$ip" ] || ip="$(ipconfig getifaddr en1 2>/dev/null || true)"
  fi
  if [ -z "$ip" ] && command -v hostname >/dev/null 2>&1; then
    ip="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.' \
      | grep -vE '^127\.' | head -n1 || true)"
  fi
  printf '%s' "${ip:-<geraet-ip>}"
}

detect_lan_endpoint() {
  local port="${1:-$DEF_VP_WEB_PORT}" ip
  ip="$(detect_lan_ip)"
  case "$ip" in
    ""|"<geraet-ip>") return 0 ;;
    *) printf '%s:%s' "$ip" "$port" ;;
  esac
}

# --------------------------------------------------------------------------
# Extract a flat JSON string/bare value by key (portable; no jq required).
# --------------------------------------------------------------------------
json_field() {
  local json="$1" key="$2"
  printf '%s' "$json" \
    | sed -n "s/.*\"${key}\"[[:space:]]*:[[:space:]]*\"\{0,1\}\([^\",}]*\)\"\{0,1\}.*/\1/p" \
    | head -n1
}

# =========================================================================
# STEP 1 - Prerequisites.
# =========================================================================
check_prerequisites() {
  step "1/8  Voraussetzungen prüfen"
  local os; os="$(uname -s 2>/dev/null || echo unknown)"

  if ! command -v docker >/dev/null 2>&1; then
    err "Docker ist nicht installiert."
    case "$os" in
      Linux)
        info "Installieren (Debian/Ubuntu):"
        info "  ${C_CYAN}curl -fsSL https://get.docker.com | sh${C_RESET}"
        info "  (danach ggf. den Benutzer zur 'docker'-Gruppe hinzufügen und neu anmelden)" ;;
      Darwin) info "Installieren: Docker Desktop von https://www.docker.com/products/docker-desktop/" ;;
      *)      info "Docker installieren: https://docs.docker.com/engine/install/" ;;
    esac
    die "Docker fehlt."
  fi
  ok "docker gefunden ($(docker --version 2>/dev/null | head -n1))"

  if ! docker compose version >/dev/null 2>&1; then
    err "Das Docker-Compose-Plugin (v2) fehlt."
    info "'docker compose' (mit Leerzeichen) muss verfügbar sein - das alte"
    info "'docker-compose' (v1) wird nicht unterstützt."
    case "$os" in
      Linux) info "Installieren (Debian/Ubuntu): ${C_CYAN}sudo apt-get install docker-compose-plugin${C_RESET}" ;;
      *)     info "Siehe https://docs.docker.com/compose/install/" ;;
    esac
    die "docker compose (v2) fehlt."
  fi
  ok "docker compose gefunden ($(dc version --short 2>/dev/null || echo v2))"

  if ! docker info >/dev/null 2>&1; then
    err "Der Docker-Daemon läuft nicht oder ist für diesen Benutzer nicht erreichbar."
    case "$os" in
      Linux)
        info "Starten: ${C_CYAN}sudo systemctl start docker${C_RESET}"
        info "Ohne sudo nutzen: ${C_CYAN}sudo usermod -aG docker \"\$USER\"${C_RESET} (danach neu anmelden)" ;;
      Darwin) info "Docker Desktop starten und warten, bis es 'running' zeigt." ;;
    esac
    die "Docker-Daemon nicht erreichbar."
  fi
  ok "Docker-Daemon läuft"
}

# =========================================================================
# STEP 2 - Registry login.
# =========================================================================
registry_config_has_auth() {
  # Best-effort detection: the registry host appears in ~/.docker/config.json
  # (either an inline auth entry or a credential-helper mapping).
  local cfg="${DOCKER_CONFIG:-$HOME/.docker}/config.json"
  [ -f "$cfg" ] && grep -q "$REGISTRY" "$cfg" 2>/dev/null
}

check_registry_login() {
  step "2/8  An der Image-Registry (${REGISTRY}) anmelden"
  if [ "$DRY_RUN" -eq 1 ]; then
    if registry_config_has_auth; then
      ok "Ein Anmelde-Eintrag für ${REGISTRY} ist vorhanden (Dry-Run: nicht verifiziert)."
    else
      warn "Kein Anmelde-Eintrag für ${REGISTRY} gefunden (Dry-Run: kein Login durchgeführt)."
    fi
    return
  fi

  if registry_config_has_auth; then
    ok "Anmeldung an ${REGISTRY} vorhanden (wird beim Pull final verifiziert)."
    return
  fi

  warn "Noch nicht an ${REGISTRY} angemeldet."
  if [ "$NON_INTERACTIVE" -eq 1 ]; then
    die "Nicht angemeldet und --non-interactive gesetzt. Vorab ausführen: docker login ${REGISTRY}"
  fi
  info "Melde dich jetzt mit den von VoltPilot bereitgestellten Zugangsdaten an."
  info "(Das Passwort wird von 'docker login' abgefragt und nie angezeigt.)"
  local attempts=0
  while ! docker login "$REGISTRY"; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 3 ]; then
      die "Anmeldung an ${REGISTRY} fehlgeschlagen (3 Versuche)."
    fi
    warn "Anmeldung fehlgeschlagen - bitte erneut versuchen."
  done
  ok "An ${REGISTRY} angemeldet."
}

# =========================================================================
# Signiertes Release: die EINZIGE Quelle für Image-Referenzen.
# =========================================================================
#
# Vor dem ersten Start gibt es keinen Core, der prüfen könnte - deshalb prüft
# das Skript dieselbe Kette selbst (core/internal/otaverify): gebackene Wurzel
# -> Trust-Set -> release.json. test/install-selfcheck.sh hält beide Prüfer
# gegen denselben Signierer (vp-ota).

# verify_release <dir> <trust-set-dir>
# Ausgabe: fünf Zeilen (release, release_seq, core, nodered, updater).
verify_release() {
  local dir="$1" trust="$2"
  command -v python3 >/dev/null 2>&1 || { err "python3 fehlt - die Signatur kann nicht geprüft werden."; return 1; }
  command -v openssl >/dev/null 2>&1 || { err "openssl fehlt - die Signatur kann nicht geprüft werden."; return 1; }
  python3 -I - "$dir" "$trust" "$OTA_ROOT_KEYS" <<'PY_VERIFY'
import base64, datetime, json, os, re, subprocess, sys, tempfile

def fail(msg):
    sys.stderr.write("    Release abgelehnt: %s\n" % msg)
    sys.exit(1)

def read(path):
    try:
        with open(path, "rb") as f:
            return f.read()
    except OSError:
        fail("%s fehlt oder ist nicht lesbar." % path)

def expired(value):
    at = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
    return datetime.datetime.now(datetime.timezone.utc) > at

def signed(directory, name, domain, context, keys, work):
    doc = read(os.path.join(directory, name))
    sig = json.loads(read(os.path.join(directory, name + ".sig")))
    if sig.get("alg") != "ed25519" or sig.get("domain") != domain:
        fail("%s.sig ist keine ed25519-Signatur für '%s'." % (name, domain))
    public = keys.get(sig.get("key_id"))
    if public is None:
        fail("Schlüssel '%s' steht nicht im Vertrauens-Set." % sig.get("key_id"))
    # SubjectPublicKeyInfo-Vorspann eines rohen Ed25519-Schlüssels (RFC 8410).
    der = bytes.fromhex("302a300506032b6570032100") + base64.b64decode(public)
    paths = {}
    for label, data in (("key", der), ("msg", context + doc),
                        ("sig", base64.b64decode(sig.get("signature", "")))):
        paths[label] = os.path.join(work, label)
        with open(paths[label], "wb") as f:
            f.write(data)
    run = subprocess.run(
        ["openssl", "pkeyutl", "-verify", "-pubin", "-inkey", paths["key"], "-keyform", "DER",
         "-rawin", "-in", paths["msg"], "-sigfile", paths["sig"]],
        capture_output=True)
    if run.returncode != 0:
        fail("Signatur von %s ist ungültig (oder openssl ist älter als 3.0)." % name)
    return json.loads(doc), sig["key_id"]

def main(release_dir, trust_dir, roots):
    with tempfile.TemporaryDirectory() as work:
        trust, _ = signed(trust_dir, "trust-set.json", "trust-set",
                          b"voltpilot-ota-trust-set-v1\n", json.loads(roots), work)
        keys = {k["key_id"]: k["public_key"] for k in trust["keys"]
                if k.get("alg") == "ed25519" and not (k.get("not_after") and expired(k["not_after"]))}
        manifest, key_id = signed(release_dir, "release.json", "release",
                                  b"voltpilot-ota-release-v1\n", keys, work)
    if str(manifest.get("schema_version", "")).split(".")[0] != "1":
        fail("unbekannte Manifest-Version.")
    if manifest.get("signing_key_id") != key_id:
        fail("Manifest und Signatur nennen verschiedene Schlüssel.")
    if "compose" not in manifest.get("compat", {}).get("backends", []):
        fail("das ist kein Release für die Docker-Box.")
    if manifest.get("valid_until") and expired(manifest["valid_until"]):
        # Nur ein Hinweis, wie im Vertrag und im Prüfer der Box.
        sys.stderr.write("    Hinweis: valid_until des Releases ist seit %s überschritten.\n"
                         % manifest["valid_until"])
    release = manifest.get("release", "")
    if not re.fullmatch(r"edge-\d{4}\.\d{2}\.\d+", release):
        fail("unerwarteter Release-Name.")
    refs = []
    for name in ("core", "nodered", "updater"):
        found = [a for a in manifest.get("artifacts", []) if a.get("name") == name]
        # Releases von vor der Aufnahme des Aktualisierers nennen keinen;
        # was dann gilt, entscheidet der Aufrufer.
        if name == "updater" and not found:
            refs.append("")
            continue
        if len(found) != 1 or found[0].get("type") != "oci-image" or not re.fullmatch(
                r"[A-Za-z0-9][A-Za-z0-9._:/-]*@sha256:[0-9a-f]{64}", found[0].get("ref", "")):
            fail("%s nennt kein Image '%s' mit Digest." % (release, name))
        refs.append(found[0]["ref"])
    print("\n".join([release, str(int(manifest["release_seq"]))] + refs))

try:
    main(*sys.argv[1:])
except (ValueError, KeyError, TypeError, AttributeError) as e:
    fail("unlesbare Datei (%s)." % e)
PY_VERIFY
}

# load_release <dir> <trust-set-dir>: prüft und setzt RELEASE_NAME, RELEASE_SEQ,
# RELEASE_CORE, RELEASE_NODERED, RELEASE_UPDATER. Bei Ablehnung bleibt alles leer.
load_release() {
  local out
  RELEASE_NAME=""; RELEASE_SEQ=""; RELEASE_CORE=""; RELEASE_NODERED=""; RELEASE_UPDATER=""
  out="$(verify_release "$1" "$2")" || return 1
  { read -r RELEASE_NAME; read -r RELEASE_SEQ; read -r RELEASE_CORE
    read -r RELEASE_NODERED; read -r RELEASE_UPDATER || true; } <<<"$out"
}

# release_trust_set <ziel> <release-dir>: das Vertrauens-Set für die Prüfung
# bereitlegen. Beim Einrichten bevorzugt aus dem Portal (es trägt einen
# Widerruf), sonst aus dem Release-Verzeichnis. update.sh ersetzt diese Funktion:
# eine laufende Box holt sich nie ein Vertrauens-Set über das Netz.
release_trust_set() {
  local to="$1" dir="$2"
  if command -v curl >/dev/null 2>&1 \
     && VP_PORTAL_BASE_URL="${VP_PORTAL_BASE_URL:-$(env_get VP_PORTAL_BASE_URL "$ENV_FILE")}" fetch_trust_set "$to"; then
    return 0
  fi
  warn "Vertrauens-Set nicht aus dem Portal lesbar - es gilt das aus ${dir}."
  cp "${dir}/${TRUST_SET_FILE}" "${dir}/${TRUST_SIG_FILE}" "$to/" 2>/dev/null || true
}

# check_release_dir <dir>: das Vertrauens-Set gilt nur mit gültiger
# Wurzel-Signatur, woher es auch kommt.
check_release_dir() {
  local dir="$1" tmp rc=0
  [ -d "$dir" ] || die "Kein Release-Verzeichnis: ${dir}"
  tmp="$(mktemp -d)"
  release_trust_set "$tmp" "$dir" && load_release "$dir" "$tmp" || rc=1
  rm -rf "$tmp"
  [ "$rc" -eq 0 ] || die "Das Release ist nicht geprüft - es wurde nichts verändert."
  ok "Release ${RELEASE_NAME} (Stand ${RELEASE_SEQ}) geprüft: Signatur und Vertrauens-Set gültig."
}

is_digest_ref() {
  local re='^[A-Za-z0-9][A-Za-z0-9._:/-]*@sha256:[0-9a-f]{64}$'
  [[ "$1" =~ $re ]]
}

# current_pin <KEY>: der Digest-Pin aus der .env, sonst leer (ein Tag ist keiner).
current_pin() {
  local value; value="$(env_get "$1" "$ENV_FILE")"
  if is_digest_ref "$value"; then printf '%s' "$value"; fi
}

# Replace exactly ONE VP_EDGE_* image key in the .env, byte-preserving every
# other line (secrets included - they are never read, matched or echoed).
# An empty value REMOVES the key. Atomic (tmp + mv), mode 600.
env_set_pin() {
  local key="$1" value="${2-}" tmp
  case "$key" in
    VP_EDGE_CORE_IMAGE|VP_EDGE_NODERED_IMAGE|VP_EDGE_UPDATER_IMAGE)
      [ -z "$value" ] || is_digest_ref "$value" \
        || die "interner Fehler: ${key} nimmt nur einen Digest-Verweis." ;;
    # Früherer Tag-Hebel: nur noch entfernbar.
    VP_EDGE_IMAGE_TAG) [ -z "$value" ] || die "interner Fehler: Tags werden nicht mehr geschrieben." ;;
    *) die "interner Fehler: env_set_pin akzeptiert nur VP_EDGE_*-Image-Schlüssel (bekam '${key}')." ;;
  esac
  tmp="$(mktemp "${TARGET_DIR}/.env.XXXXXX")"
  chmod 600 "$tmp"
  if [ -f "$ENV_FILE" ]; then
    # awk (not grep -v) so an .env that consists only of this key is not
    # mistaken for an error, and so the exit status is always 0.
    if ! awk -v pat="^[[:space:]]*${key}=" '$0 ~ pat { next } { print }' "$ENV_FILE" > "$tmp"; then
      rm -f "$tmp"
      die "Die .env konnte nicht gelesen werden - es wurde nichts verändert."
    fi
  else
    printf '%s\n' "# VoltPilot Edge-App - nur Image-Pins." > "$tmp"
  fi
  if [ -n "$value" ]; then
    printf '%s=%s\n' "$key" "$value" >> "$tmp"
  fi
  mv "$tmp" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
}

# pin_images <core> <nodered> <updater>: Pins in die .env und in die Umgebung
# dieses Laufs (eine Shell-Variable würde die .env sonst überstimmen).
pin_images() {
  env_set_pin VP_EDGE_CORE_IMAGE "$1"
  env_set_pin VP_EDGE_NODERED_IMAGE "$2"
  env_set_pin VP_EDGE_UPDATER_IMAGE "$3"
  env_set_pin VP_EDGE_IMAGE_TAG ""
  export VP_EDGE_CORE_IMAGE="$1" VP_EDGE_NODERED_IMAGE="$2" VP_EDGE_UPDATER_IMAGE="$3"
}

# assert_pins_used <compose-wrapper>: eine handbearbeitete Compose-Datei kann die
# .env-Pins übergehen - dann darf nichts gezogen oder gestartet werden.
assert_pins_used() {
  local images ref
  images="$("$1" config --images 2>/dev/null || true)"
  for ref in "$VP_EDGE_CORE_IMAGE" "$VP_EDGE_NODERED_IMAGE" "$VP_EDGE_UPDATER_IMAGE"; do
    # Kein Rohr: unter pipefail bräche ein früher Treffer von grep -q es ab.
    grep -qxF "$ref" <<<"$images" && continue
    err "Die docker-compose.yml verwendet den Digest-Pin nicht: ${ref}"
    info "Vorlage übernehmen: dasselbe Skript mit --force-compose erneut ausführen."
    die "Es wurde nichts gezogen und nichts gestartet."
  done
}

# Vor jedem Schreiben: woher kommen die drei Images dieses Laufs?
resolve_install_pins() {
  step "2b/8 Geprüftes Release bestimmen"
  if [ -n "$RELEASE_DIR" ]; then
    check_release_dir "$RELEASE_DIR"
    [ -n "$RELEASE_UPDATER" ] \
      || die "${RELEASE_NAME} nennt keinen Aktualisierer - bitte ein neueres Release nehmen. Es wurde nichts verändert."
    return
  fi
  RELEASE_CORE="$(current_pin VP_EDGE_CORE_IMAGE)"
  RELEASE_NODERED="$(current_pin VP_EDGE_NODERED_IMAGE)"
  RELEASE_UPDATER="$(current_pin VP_EDGE_UPDATER_IMAGE)"
  if [ -n "$RELEASE_CORE" ] && [ -n "$RELEASE_NODERED" ] && [ -n "$RELEASE_UPDATER" ]; then
    ok "Die Digest-Pins der .env bleiben (neue Fassung: --release oder ./update.sh)."
    return
  fi
  RELEASE_CORE=""; RELEASE_NODERED=""; RELEASE_UPDATER=""
  if [ "$DRY_RUN" -eq 1 ]; then
    warn "Dry-Run ohne --release: ein echter Lauf würde hier abbrechen."
    return
  fi
  err "Ohne geprüftes Release wird nichts installiert."
  info "Von der Release-Seite release.json und release.json.sig der gewünschten"
  info "Fassung in ein Verzeichnis laden, dann: ${C_CYAN}./install.sh --release <verzeichnis>${C_RESET}"
  info "Eine schon laufende Box stellt ${C_CYAN}./update.sh${C_RESET} um."
  die "Kein Release angegeben - es wurde nichts verändert."
}

apply_install_pins() {
  [ "$DRY_RUN" -eq 0 ] || return 0
  pin_images "$RELEASE_CORE" "$RELEASE_NODERED" "$RELEASE_UPDATER"
  ok "Images per Digest in der .env festgehalten."
}

# =========================================================================
# STEP 3 - Generate docker-compose.yml (images only, REAL mode).
# =========================================================================

# Emit the standalone compose YAML to stdout. Mirrors the real-mode services
# of edge-app/docker-compose.yml EXACTLY (image names, env var names +
# defaults, volume names, port mappings) MINUS the build: contexts and the
# sim profile - a device only ever pulls prebuilt images. Keep in lockstep
# with edge-app/docker-compose.yml.
generate_compose() {
  cat <<EOF
${COMPOSE_MARKER}
#
# VoltPilot Edge-App - eigenständige docker-compose.yml, erzeugt von install.sh.
# Echter Betrieb: NUR vorgefertigte Registry-Images (kein lokaler Build), NUR
# core + nodered (kein Simulator). Behandelt sich wie ein Repo-basiertes
# 'docker compose up -d' im echten Modus.
#
# Neu erzeugen (z. B. nach einem Installer-Update):
#   ./install.sh --force-compose      (nur diese Datei)
#   ./install.sh --reconfigure        (diese Datei + .env)
#
# Die Datenvolumes (vp-edge-data / vp-nodered-data) bleiben dabei unberührt.
#
# Image-Version: jedes Image ist per Digest festgenagelt (repo@sha256:...). Die
# drei Schlüssel VP_EDGE_CORE_IMAGE / VP_EDGE_NODERED_IMAGE /
# VP_EDGE_UPDATER_IMAGE in der .env schreiben nur install.sh und update.sh aus
# einem signierten Release (und der Aktualisierer für core + nodered). Ohne sie
# startet nichts.

name: voltpilot-edge

services:
  core:
    image: \${VP_EDGE_CORE_IMAGE:-${UNPINNED_PREFIX}-core:local}
    pull_policy: always
    restart: unless-stopped
    environment:
      VP_PORTAL_BASE_URL: \${VP_PORTAL_BASE_URL:-https://portal.voltpilot.de}
      VP_MQTT_HOST: \${VP_MQTT_HOST:-mqtt.voltpilot.de}
      VP_MQTT_PORT: \${VP_MQTT_PORT:-8883}
      VP_REF: \${VP_REF:-}
      # Customer-facing endpoint of THIS Docker host. The installer/updater
      # detects it from the host's non-VPN route; an explicit value wins.
      VP_LAN_HOST: \${VP_LAN_HOST:-}
      VP_MAX_CHARGE_KW: \${VP_MAX_CHARGE_KW:-50}
      VP_MAX_DISCHARGE_KW: \${VP_MAX_DISCHARGE_KW:-50}
      VP_SOC_MIN_PCT: \${VP_SOC_MIN_PCT:-5}
      VP_SOC_MAX_PCT: \${VP_SOC_MAX_PCT:-95}
      VP_BUFFER_HOURS: \${VP_BUFFER_HOURS:-48}
      VP_UNCLAIM_CONFIRM_MINUTES: \${VP_UNCLAIM_CONFIRM_MINUTES:-20}
      VP_UNCLAIM_CONFIRM_POLLS: \${VP_UNCLAIM_CONFIRM_POLLS:-4}
      # Globaler Not-Aus der Wechselrichter-Steuerung. Standard 'true' =
      # exakt der einkompilierte Default; der eigentliche Gerätegate ist die
      # Freigabe pro Modell (First-Light / Zertifizierungs-Allowlist).
      VP_CONTROL_ENABLED: \${VP_CONTROL_ENABLED:-true}
      # Wechselrichter-Automatik (Selbstregel-Modus): in einem Deckungs-Slot gibt
      # die Box den Sollwert an die Eigenverbrauchs-Schleife des Wechselrichters
      # ab, statt alle 10 s einen Wert zu schreiben. Standard 'true' = exakt der
      # einkompilierte Default - das eigentliche Tor ist die Pruefstand-Freigabe
      # je Modell+Firmware in Layer 1 (heute LEER, der Modus greift also auf
      # keinem ausgelieferten Geraet). Auf 'false' setzen, um EINE Anlage ohne
      # Image-Aenderung auf die bewiesene 10-Sekunden-Nachfuehrung zurueckzunehmen.
      VP_NATIVE_SELF_REGULATION_ENABLED: \${VP_NATIVE_SELF_REGULATION_ENABLED:-true}
      # Verbrauchssteuerung §19 Inkrement 5: Verbraucher-Steuerung, Standard
      # 'false' (getrennt vom Wechselrichter-Not-Aus). Siehe Runbook
      # docs/verbrauchssteuerung-betrieb.md.
      VP_CONSUMER_CONTROL_ENABLED: \${VP_CONSUMER_CONTROL_ENABLED:-false}
      # OCPP-Ladepunkte (Lastmanagement). Vorgabe AN (seit 24.08.2026): eine
      # Ladesaeule anzubinden soll keinen .env-Schritt am Geraet kosten. Es
      # bleibt ein OPT-OUT ('false' schaltet den Server ab). Der Zugangs-Zaun
      # ist die Freigabeliste der Charge-Point-Kennungen - eine frische Box hat
      # eine LEERE Liste; die LEBENDE Zuteilung braucht zusaetzlich
      # VP_CONTROL_ENABLED und VP_CONSUMER_CONTROL_ENABLED.
      VP_OCPP_ENABLED: \${VP_OCPP_ENABLED:-true}
      # LAN-Port, auf dem die Ladesaeulen die Box anwaehlen (muss mit dem
      # Port-Mapping unten uebereinstimmen).
      VP_OCPP_PORT: \${VP_OCPP_PORT:-8887}
      # Host-Port des Modbus-Datenspiegels (NUR fuer die Anzeige der Adresse
      # in der Weboberflaeche; das Port-Mapping unten muss denselben Wert
      # nutzen). Der Spiegel selbst ist standardmaessig AUS (mirror.json).
      VP_MIRROR_PORT: \${VP_MIRROR_PORT:-502}
      # Dev-only escape hatches (skip enrollment / plain-MQTT cloud). Leave
      # EMPTY on customer devices - the installer never sets them.
      VP_DEV_TENANT_ID: \${VP_DEV_TENANT_ID:-}
      VP_DEV_SITE_ID: \${VP_DEV_SITE_ID:-}
      VP_DEV_DEVICE_ID: \${VP_DEV_DEVICE_ID:-}
      VP_DEV_CLOUD_URL: \${VP_DEV_CLOUD_URL:-}
    volumes:
      - vp-edge-data:/data
    ports:
      # Local device web app (LAN): http://<geraet>:8484
      - "\${VP_WEB_PORT:-8484}:8484"
      # Embedded local MQTT bus, host-loopback only (debugging; Layer 1
      # reaches it via the compose network as core:1883).
      - "127.0.0.1:\${VP_BUS_PORT:-1884}:1883"
      # Modbus-Datenspiegel (LAN, nur Lesen): Gebaeudeautomation liest hier
      # statt am Ein-Client-Solarman-Logger. Container-Port fest 1502; ohne
      # aktivierten Spiegel lauscht nichts (Verbindung wird abgewiesen).
      - "\${VP_MIRROR_PORT:-502}:1502"
      # OCPP: die Ladesaeulen waehlen die Box hier an
      # (ws://<box>:8887/ocpp/<Kennung>). LAN-only wie :8484 - nie oeffentlich
      # erreichbar machen. Der Server laeuft per Vorgabe; wer sich verbinden
      # darf, entscheidet die Freigabeliste.
      - "\${VP_OCPP_PORT:-8887}:8887"

  nodered:
    image: \${VP_EDGE_NODERED_IMAGE:-${UNPINNED_PREFIX}-nodered:local}
    pull_policy: always
    restart: unless-stopped
    depends_on:
      - core
    environment:
      VP_NODERED_USER: \${VP_NODERED_USER:-voltpilot}
      # Kein Standard-Passwort (fail closed): unset/'voltpilot' verweigert
      # settings.js den Editor-Start. Wert in der .env setzen (install.sh).
      VP_NODERED_PASSWORD: \${VP_NODERED_PASSWORD:-}
    volumes:
      # Named volume so per-customer flow wiring survives container
      # recreation; seeded from the image (template flows) on first run.
      - vp-nodered-data:/data
    ports:
      # Node-RED editor (LAN, behind adminAuth): the VoltPilot service
      # access for per-customer flow wiring. NOT for customers.
      - "\${VP_NODERED_PORT:-1881}:1880"

  # --- Der Apply-Sidecar (OTA "Autonom") ---------------------------------
  # Ein GEWOEHNLICHER Dienst wie core und nodered: seit der Vereinfachung vom
  # 26.08.2026 gibt es weder ein Compose-Profil noch einen Schalter je Geraet.
  # Weist das Portal ein Release zu, verifiziert diese Box es selbst gegen ihre
  # eingebackene Wurzel und wendet es an - ohne dass jemand auf das Geraet muss.
  # Er besitzt den Docker-Socket und hat deshalb BEWUSST kein Netz und keinen
  # Host-Port. Betreiber-Anleitung: docs/ota-autonomie.md
  updater:
    image: \${VP_EDGE_UPDATER_IMAGE:-${UNPINNED_PREFIX}-updater:local}
    pull_policy: always
    restart: unless-stopped
    network_mode: none
    environment:
      # Preserve the detected endpoint across later autonomous compose runs.
      VP_LAN_HOST: \${VP_LAN_HOST:-}
      VP_OTA_WATCHDOG_SECONDS: \${VP_OTA_WATCHDOG_SECONDS:-600}
      VP_OTA_DISK_GUARD_MB: \${VP_OTA_DISK_GUARD_MB:-2048}
      VP_OTA_PRUNE: \${VP_OTA_PRUNE:-true}
      VP_OTA_PRUNE_KEEP: \${VP_OTA_PRUNE_KEEP:-1}
      VP_OTA_COMPOSE_FILES: \${VP_OTA_COMPOSE_FILES:-docker-compose.yml}
    volumes:
      - vp-edge-data:/data
      - /var/run/docker.sock:/var/run/docker.sock
      - .:/deploy

volumes:
  vp-edge-data:
  vp-nodered-data:
EOF
}

# True if the file exists and carries OUR generated marker on its first line.
compose_is_ours() {
  local file="$1"
  [ -f "$file" ] && IFS= read -r first < "$file" 2>/dev/null && [ "$first" = "$COMPOSE_MARKER" ]
}

# Write the compose atomically (never touches data volumes).
write_compose_file() {
  local tmp; tmp="$(mktemp "${TARGET_DIR}/.docker-compose.yml.XXXXXX")"
  generate_compose > "$tmp"
  chmod 644 "$tmp"
  mv "$tmp" "$COMPOSE_FILE"
}

generate_compose_step() {
  step "3/8  docker-compose.yml erzeugen (nur Images, echter Modus)"

  if [ "$DRY_RUN" -eq 1 ]; then
    warn "Dry-Run: docker-compose.yml wird NICHT geschrieben (Konfiguration wird temporär geprüft)."
    return
  fi

  if [ ! -f "$COMPOSE_FILE" ]; then
    write_compose_file
    ok "docker-compose.yml erzeugt (core + nodered, Registry-Images, kein Simulator)."
    return
  fi

  # A file already exists.
  if compose_is_ours "$COMPOSE_FILE"; then
    # It is one we generated - safe to refresh so image refs/wiring stay in
    # lockstep. Data volumes are never touched by rewriting this file.
    write_compose_file
    ok "Bestehende (vom Installer erzeugte) docker-compose.yml aktualisiert."
    return
  fi

  # Foreign / hand-edited file: never clobber silently.
  if [ "$FORCE_COMPOSE" -eq 1 ]; then
    write_compose_file
    warn "Vorhandene, NICHT vom Installer erzeugte docker-compose.yml überschrieben (--force-compose/--reconfigure)."
    return
  fi

  if [ "$NON_INTERACTIVE" -eq 1 ]; then
    ok "Bestehende docker-compose.yml wird beibehalten (--non-interactive; --force-compose zum Überschreiben)."
    return
  fi

  warn "Es existiert bereits eine docker-compose.yml, die NICHT vom Installer stammt (evtl. handbearbeitet)."
  local choice=""
  read -rp "    Beibehalten [B] oder mit der Installer-Version überschreiben [Ü]? [${C_DIM}B${C_RESET}]: " choice || choice=""
  case "${choice:-B}" in
    [ÜüUu]*)
      write_compose_file
      warn "docker-compose.yml mit der Installer-Version überschrieben." ;;
    *)
      ok "Bestehende docker-compose.yml wird beibehalten." ;;
  esac
}

# =========================================================================
# STEP 4 - Configure .env.
# =========================================================================

# Read a KEY=value from an existing .env (uncommented lines only).
env_get() {
  local key="$1" file="$2"
  [ -f "$file" ] || return 0
  sed -n "s/^${key}=\(.*\)$/\1/p" "$file" | tail -n1
}

warn_dev_hatches() {
  local file="$1" h val found=0
  for h in $DEV_HATCHES; do
    val="$(env_get "$h" "$file")"
    if [ -n "$val" ]; then
      if [ "$found" -eq 0 ]; then
        warn "In der bestehenden .env sind Entwicklungs-Schalter GESETZT - auf einem echten Gerät gefährlich:"
        found=1
      fi
      warn "    ${h}=${val}  <- entfernen/leeren!"
    fi
  done
  [ "$found" -eq 1 ] && warn "Diese VP_DEV_* überspringen das Enrollment / nutzen Klartext-MQTT. Bitte aus der .env entfernen."
  return 0
}

configure_env() {
  step "4/8  Konfiguration (.env)"
  local envfile="$ENV_FILE"

  if [ -f "$envfile" ] && [ "$FORCE_RECONFIGURE" -eq 0 ]; then
    if [ "$NON_INTERACTIVE" -eq 1 ]; then
      ok "Bestehende .env wird beibehalten (--non-interactive, kein --reconfigure)."
      warn_dev_hatches "$envfile"
      return
    fi
    info "Eine .env existiert bereits."
    local choice=""
    read -rp "    Beibehalten [B] oder neu konfigurieren [N]? [${C_DIM}B${C_RESET}]: " choice || choice=""
    case "${choice:-B}" in
      [Nn]*) : ;; # fall through to reconfigure
      *) ok "Bestehende .env wird beibehalten."; warn_dev_hatches "$envfile"; return ;;
    esac
    info "Bestehende Werte werden als Vorgabe genutzt."
  fi

  if [ "$DRY_RUN" -eq 1 ]; then
    warn "Dry-Run: .env wird NICHT geschrieben/geändert."
    return
  fi

  # Snapshot any values already in the environment BEFORE we assign the target
  # variables (else the assignment clobbers the incoming env). Precedence:
  #   non-interactive: environment > existing .env > default
  #   interactive:     prompt default = existing .env > environment > default
  local IN_PORTAL="${VP_PORTAL_BASE_URL:-}" IN_MHOST="${VP_MQTT_HOST:-}" IN_MPORT="${VP_MQTT_PORT:-}"
  local IN_REF="${VP_REF:-}" IN_MAXC="${VP_MAX_CHARGE_KW:-}" IN_MAXD="${VP_MAX_DISCHARGE_KW:-}"
  local IN_SMIN="${VP_SOC_MIN_PCT:-}" IN_SMAX="${VP_SOC_MAX_PCT:-}" IN_BUF="${VP_BUFFER_HOURS:-}"
  local IN_WEB="${VP_WEB_PORT:-}" IN_LAN="${VP_LAN_HOST:-}" IN_NRP="${VP_NODERED_PORT:-}" IN_BUS="${VP_BUS_PORT:-}"
  local IN_NRU="${VP_NODERED_USER:-}"

  # seed VAR ENV_SNAPSHOT DEFAULT - resolves the effective value per mode.
  seed() {
    local var="$1" envval="$2" default="$3" fileval
    fileval="$(env_get "$var" "$envfile")"
    if [ "$NON_INTERACTIVE" -eq 1 ]; then
      printf -v "$var" '%s' "${envval:-${fileval:-$default}}"
    else
      printf -v "$var" '%s' "${fileval:-${envval:-$default}}"
    fi
  }
  seed VP_PORTAL_BASE_URL  "$IN_PORTAL" "$DEF_VP_PORTAL_BASE_URL"
  seed VP_MQTT_HOST        "$IN_MHOST"  "$DEF_VP_MQTT_HOST"
  seed VP_MQTT_PORT        "$IN_MPORT"  "$DEF_VP_MQTT_PORT"
  seed VP_REF             "$IN_REF"    "$DEF_VP_REF"
  seed VP_MAX_CHARGE_KW    "$IN_MAXC"   "$DEF_VP_MAX_CHARGE_KW"
  seed VP_MAX_DISCHARGE_KW "$IN_MAXD"   "$DEF_VP_MAX_DISCHARGE_KW"
  seed VP_SOC_MIN_PCT      "$IN_SMIN"   "$DEF_VP_SOC_MIN_PCT"
  seed VP_SOC_MAX_PCT      "$IN_SMAX"   "$DEF_VP_SOC_MAX_PCT"
  seed VP_BUFFER_HOURS     "$IN_BUF"    "$DEF_VP_BUFFER_HOURS"
  seed VP_WEB_PORT         "$IN_WEB"    "$DEF_VP_WEB_PORT"
  seed VP_LAN_HOST         "$IN_LAN"    "$(detect_lan_endpoint "$VP_WEB_PORT")"
  seed VP_NODERED_PORT     "$IN_NRP"    "$DEF_VP_NODERED_PORT"
  seed VP_BUS_PORT         "$IN_BUS"    "$DEF_VP_BUS_PORT"
  seed VP_NODERED_USER     "$IN_NRU"    "$DEF_VP_NODERED_USER"
  local existing_pw; existing_pw="$(env_get VP_NODERED_PASSWORD "$envfile")"

  if [ "$NON_INTERACTIVE" -eq 0 ]; then
    info "${C_BOLD}Cloud-Endpunkte${C_RESET} (Standard = VoltPilot-Produktion; mit Enter übernehmen):"
    prompt_default VP_PORTAL_BASE_URL "Portal-URL"        "$VP_PORTAL_BASE_URL"
    prompt_default VP_MQTT_HOST       "MQTT-Host"         "$VP_MQTT_HOST"
    prompt_default VP_MQTT_PORT       "MQTT-Port"         "$VP_MQTT_PORT"
    echo
    info "${C_BOLD}Geräte-Referenz${C_RESET} (leer = das Gerät erzeugt eine dauerhafte edge-xxxxxx):"
    prompt_default VP_REF             "VP_REF"            "$VP_REF"
    echo
    info "${C_BOLD}Batterie-Grenzen${C_RESET} für die lokalen Guards (an die echte Anlage anpassen):"
    prompt_default VP_MAX_CHARGE_KW    "Max. Ladeleistung (kW)"    "$VP_MAX_CHARGE_KW"
    prompt_default VP_MAX_DISCHARGE_KW "Max. Entladeleistung (kW)" "$VP_MAX_DISCHARGE_KW"
    prompt_default VP_SOC_MIN_PCT      "SoC Minimum (%)"           "$VP_SOC_MIN_PCT"
    prompt_default VP_SOC_MAX_PCT      "SoC Maximum (%)"           "$VP_SOC_MAX_PCT"
    echo
    info "${C_BOLD}Puffer & lokale Ports${C_RESET}:"
    prompt_default VP_BUFFER_HOURS   "Telemetrie-Puffer (Stunden)"      "$VP_BUFFER_HOURS"
    prompt_default VP_WEB_PORT       "Webansicht-Port"                  "$VP_WEB_PORT"
    prompt_default VP_LAN_HOST       "Adresse im Kundennetz (mit Port)"  "$VP_LAN_HOST"
    prompt_default VP_NODERED_PORT   "Node-RED-Editor-Port"             "$VP_NODERED_PORT"
    prompt_default VP_BUS_PORT       "Lokaler MQTT-Bus-Port (Loopback)" "$VP_BUS_PORT"
    echo
    info "${C_BOLD}Node-RED-Editor-Zugang${C_RESET} (VoltPilot-Service-Zugang):"
    prompt_default VP_NODERED_USER   "Benutzer"                         "$VP_NODERED_USER"
  fi

  # --- Node-RED password: MUST be set to a non-default value. --------------
  echo
  local pw=""
  if [ "$NON_INTERACTIVE" -eq 1 ]; then
    pw="${VP_NODERED_PASSWORD:-$existing_pw}"
    if [ -z "$pw" ] || [ "$pw" = "$INSECURE_NODERED_PASSWORD" ]; then
      die "VP_NODERED_PASSWORD muss gesetzt und darf nicht der Standard '${INSECURE_NODERED_PASSWORD}' sein (--non-interactive)."
    fi
  else
    if [ -n "$existing_pw" ] && [ "$existing_pw" != "$INSECURE_NODERED_PASSWORD" ]; then
      info "Ein Node-RED-Passwort ist bereits gesetzt."
      local keep=""
      read -rp "    Beibehalten? [${C_DIM}J${C_RESET}/n]: " keep || keep=""
      case "${keep:-J}" in [Nn]*) : ;; *) pw="$existing_pw" ;; esac
    fi
    while [ -z "$pw" ]; do
      info "${C_BOLD}Node-RED-Passwort${C_RESET} setzen (Pflicht - der Standard '${INSECURE_NODERED_PASSWORD}' ist nicht erlaubt)."
      local pw1="" pw2=""
      prompt_secret pw1 "Neues Passwort"
      if [ -z "$pw1" ]; then warn "Leer ist nicht erlaubt."; continue; fi
      if [ "$pw1" = "$INSECURE_NODERED_PASSWORD" ]; then warn "Der Standard '${INSECURE_NODERED_PASSWORD}' ist nicht erlaubt."; continue; fi
      prompt_secret pw2 "Passwort wiederholen"
      if [ "$pw1" != "$pw2" ]; then warn "Die Passwörter stimmen nicht überein."; continue; fi
      pw="$pw1"
    done
  fi
  VP_NODERED_PASSWORD="$pw"

  # --- Write the .env atomically (never echo the password). ----------------
  local tmp; tmp="$(mktemp "${TARGET_DIR}/.env.XXXXXX")"
  # Restrict permissions before writing the secret.
  chmod 600 "$tmp"
  {
    echo "# VoltPilot Edge-App - erzeugt von install.sh. Nicht ins Git einchecken."
    echo "# Neu konfigurieren: ./install.sh --reconfigure"
    echo
    echo "# Cloud-Endpunkte (Live-Cloud)."
    echo "VP_PORTAL_BASE_URL=${VP_PORTAL_BASE_URL}"
    echo "VP_MQTT_HOST=${VP_MQTT_HOST}"
    echo "VP_MQTT_PORT=${VP_MQTT_PORT}"
    echo
    echo "# Geräte-Referenz (leer = automatisch erzeugt und in der Webansicht angezeigt)."
    echo "VP_REF=${VP_REF}"
    echo
    echo "# Batterie-Grenzen für die lokalen Guards."
    echo "VP_MAX_CHARGE_KW=${VP_MAX_CHARGE_KW}"
    echo "VP_MAX_DISCHARGE_KW=${VP_MAX_DISCHARGE_KW}"
    echo "VP_SOC_MIN_PCT=${VP_SOC_MIN_PCT}"
    echo "VP_SOC_MAX_PCT=${VP_SOC_MAX_PCT}"
    echo
    echo "# Telemetrie-Puffer + lokale Ports."
    echo "VP_BUFFER_HOURS=${VP_BUFFER_HOURS}"
    echo "VP_WEB_PORT=${VP_WEB_PORT}"
    echo "VP_LAN_HOST=${VP_LAN_HOST}"
    echo "VP_NODERED_PORT=${VP_NODERED_PORT}"
    echo "VP_BUS_PORT=${VP_BUS_PORT}"
    echo
    echo "# Node-RED-Editor-Zugang (Service-Zugang; pro Installation gesetzt)."
    echo "VP_NODERED_USER=${VP_NODERED_USER}"
    echo "VP_NODERED_PASSWORD=${VP_NODERED_PASSWORD}"
    echo
    echo "# VP_DEV_* bleiben bewusst UNGESETZT (nur Entwicklung/E2E, nie auf echten Geräten)."
  } > "$tmp"
  mv "$tmp" "$envfile"
  chmod 600 "$envfile"
  ok "${envfile#"$TARGET_DIR"/} geschrieben (Passwort nicht protokolliert, Rechte 600)."

  # Remember the web port for the verification step in this process.
  ACTIVE_WEB_PORT="$VP_WEB_PORT"
}

# =========================================================================
# STEP 5 - Validate the compose config.
# =========================================================================
compose_validate() {
  step "5/8  Compose-Konfiguration prüfen"
  local errlog; errlog="$(mktemp)"

  # In dry-run no file was written, so validate the GENERATED content via a
  # throwaway compose file (all env vars carry :-defaults, so no .env needed).
  # This self-checks the generator even in an empty directory.
  if [ "$DRY_RUN" -eq 1 ]; then
    local tmpc; tmpc="$(mktemp "${TMPDIR:-/tmp}/vp-compose.XXXXXX.yml")"
    generate_compose > "$tmpc"
    if docker compose -f "$tmpc" config >/dev/null 2>"$errlog"; then
      ok "'docker compose config' gegen die erzeugte Compose-Datei ist valide (Dry-Run)."
      rm -f "$errlog" "$tmpc"
    else
      err "'docker compose config' (erzeugte Datei) ist fehlerhaft:"
      sed 's/^/      /' "$errlog" >&2 || true
      rm -f "$errlog" "$tmpc"
      die "Erzeugte Compose-Konfiguration ungültig."
    fi
    return
  fi

  if dc config >/dev/null 2>"$errlog"; then
    ok "'docker compose config' ist valide."
    rm -f "$errlog"
  else
    err "'docker compose config' ist fehlerhaft:"
    sed 's/^/      /' "$errlog" >&2 || true
    rm -f "$errlog"
    die "Compose-Konfiguration ungültig."
  fi
}

pull_and_up() {
  step "6/8  Images ziehen und starten (core + nodered + Aktualisierer)"
  if [ "$DRY_RUN" -eq 1 ]; then
    warn "Dry-Run: 'docker compose pull' und 'up -d' werden übersprungen."
    return
  fi

  # Der Aktualisierer ist seit der Vereinfachung vom 26.08.2026 ein
  # GEWOEHNLICHER Dienst: kein Compose-Profil, kein Schalter je Geraet. Weist
  # das Portal ein Release zu, verifiziert diese Box es selbst gegen ihre
  # eingebackene Wurzel und wendet es an - niemand muss dafuer auf das Geraet.
  # Siehe docs/ota-autonomie.md.
  if [ "$SKIP_PULL" -eq 1 ]; then
    warn "--skip-pull: 'docker compose pull' übersprungen."
  else
    info "Ziehe die aktuellen Registry-Images ..."
    if ! dc pull; then
      err "Das Ziehen der Images ist fehlgeschlagen."
      info "Häufige Ursachen: nicht an ${REGISTRY} angemeldet, keine Netzverbindung,"
      info "oder kein Image für diese Architektur. Prüfe: docker login ${REGISTRY}"
      die "Image-Pull fehlgeschlagen."
    fi
    ok "Images gezogen."
  fi

  info "Starte die Container (up -d, Volumes bleiben erhalten) ..."
  if ! dc up -d; then
    err "'docker compose up -d' ist fehlgeschlagen."
    info "Logs ansehen: (cd '${TARGET_DIR}' && docker compose logs)"
    die "Start fehlgeschlagen."
  fi
  ok "core + nodered + Aktualisierer gestartet - kuenftige Releases kommen aus dem Portal."
}

# =========================================================================
# STEP 7 - Vertrauens-Set (Trust-Set) aus dem Portal holen und ablegen.
# =========================================================================
#
# WOFÜR: ohne das root-signierte Trust-Set unter /data/ota lehnt das Gerät
# JEDE Release-Zuweisung fail-closed ab ("Das Vertrauens-Set oder seine
# Signatur fehlt.") - genau daran ist der erste Live-Rollout gescheitert.
# Bisher musste es jemand von Hand auf jede Box kopieren.
#
# DIE VERTRAUENSGRENZE (dieselben Sätze wie in docs/ota-signing.md §6 und im
# EdgeTrustSetController):
#
#   * Die Installation ist ein SANKTIONIERTER TOFU-Moment. Diese Box vertraut
#     ihrem Installationskanal per Definition - sie hat sich soeben ihre
#     IMAGES darüber geholt. Das aktuelle root-signierte Trust-Set über
#     denselben Kanal zu holen fügt KEIN neues Vertrauen hinzu: die Box prüft
#     die ROOT-Signatur weiterhin selbst gegen ihre EINGEBACKENE Wurzel, der
#     Kanal transportiert nur öffentliches Material.
#   * Der SPÄTERE Austausch bleibt out-of-band. Eine LAUFENDE Box holt sich
#     NIE ein Trust-Set über das Netz (das wäre der Widerrufs-Anker über genau
#     den Kanal, den er widerruft). Der Core kennt diese Route nicht; auch
#     '--refresh-trust' ist kein Automatismus, sondern eine ausdrückliche
#     Handlung eines Betreibers an DIESER Box - der Ersatz für den bisherigen
#     scp-Zweizeiler, nicht für den Rotations-Entscheid.
#
# Fehlt das Set im Portal (ältere Cloud), wird LAUT gewarnt und der Handpfad
# gedruckt - die Installation gilt weiterhin als erfolgreich: eine Box ohne
# Trust-Set arbeitet vollständig, sie kann nur (noch) kein Release anwenden.

readonly TRUST_SET_FILE="trust-set.json"
readonly TRUST_SIG_FILE="trust-set.json.sig"
readonly EDGE_OTA_DIR="/data/ota"

# Der Handpfad, den wir drucken, wenn das Automatische nicht geht.
print_trust_manual_path() {
  info "Von Hand (auf dieser Box, die zwei Dateien aus edge-app/ota/ des Repos):"
  info "  ${C_CYAN}docker compose cp ${TRUST_SET_FILE} core:${EDGE_OTA_DIR}/${TRUST_SET_FILE}${C_RESET}"
  info "  ${C_CYAN}docker compose cp ${TRUST_SIG_FILE} core:${EDGE_OTA_DIR}/${TRUST_SIG_FILE}${C_RESET}"
  info "Hintergrund: docs/ota-signing.md §6."
}

# Holt beide Dateien in ein temporäres Verzeichnis. 0 = beide da, 1 = nicht
# verfügbar (dann ist $2 der Grund).
fetch_trust_set() {
  local dir="$1" base="${VP_PORTAL_BASE_URL:-$DEF_VP_PORTAL_BASE_URL}"
  base="${base%/}"
  local url="${base}/api/v1/edge/trust-set"
  # Die Routen heissen wie die ZIELDATEIEN und liefern die ROHEN Bytes -
  # deshalb wird hier nichts geparst, dekodiert oder umformatiert: die
  # Wurzel-Signatur geht über genau diese Bytes.
  curl -fsS --max-time 20 -o "${dir}/${TRUST_SET_FILE}" "${url}/${TRUST_SET_FILE}" 2>/dev/null \
    || return 1
  curl -fsS --max-time 20 -o "${dir}/${TRUST_SIG_FILE}" "${url}/${TRUST_SIG_FILE}" 2>/dev/null \
    || return 1
  # Beide oder keines: ein Set ohne seine Signatur ist wertlos (das Gerät
  # lehnt fail-closed ab), also darf auch nur eine halbe Ablage nie passieren.
  [ -s "${dir}/${TRUST_SET_FILE}" ] && [ -s "${dir}/${TRUST_SIG_FILE}" ]
}

# Legt beide Dateien im Datenverzeichnis des Cores ab. 0 = abgelegt.
#
# ⚠ Kopiert werden DATEIEN, nie das VERZEICHNIS. `docker cp` eines
# Verzeichnisses setzt den Besitzer des ZIELVERZEICHNISSES auf die uid des
# Hosts (gemessen: root:root bzw. 501:root) - /data/ota gehörte danach nicht
# mehr dem unprivilegierten Core-Benutzer, und der könnte weder 'target.json'
# (die Zuweisung) noch 'current.json' (den bezeugten Stand) schreiben. Beim
# Kopieren einzelner Dateien in ein BESTEHENDES Verzeichnis bleibt dessen
# Besitz unberührt; nachgemessen und festgenagelt in test/install-selfcheck.sh.
place_trust_set() {
  local dir="$1"
  # Das Verzeichnis anlegen lassen - als der Benutzer des Images, damit es ihm
  # gehört. Ein neuerer Core legt es beim Start ohnehin selbst an; für einen
  # älteren ist das hier der Nachzieher. Fehlschlag ist nicht fatal: dann muss
  # es schon existieren, sonst scheitert das cp gleich sichtbar.
  dc exec -T core mkdir -p "$EDGE_OTA_DIR" >/dev/null 2>&1 || true
  dc cp "${dir}/${TRUST_SET_FILE}" "core:${EDGE_OTA_DIR}/${TRUST_SET_FILE}" >/dev/null 2>&1 \
    || return 1
  dc cp "${dir}/${TRUST_SIG_FILE}" "core:${EDGE_OTA_DIR}/${TRUST_SIG_FILE}" >/dev/null 2>&1 \
    || return 1
  return 0
}

# =========================================================================
# Registry-Zugang fuer den Aktualisierer - AUTOMATISCH aus dem Host-Login.
# =========================================================================
#
# Der Aktualisierer laeuft in einem eigenen Container und sieht die
# `~/.docker/config.json` des HOSTS nicht; `docker pull` schickt die
# Zugangsdaten vom CLIENT, nicht vom Daemon. Bis zur Vereinfachung vom
# 26.08.2026 war das der letzte Handgriff je Box: ein benanntes Token von Hand
# nach /data/ota/registry-auth.json kopieren.
#
# Er faellt weg, weil der Installer die Zugangsdaten schon in der Hand hat: er
# hat DIESE Box gerade an genau dieser Registry angemeldet. Wir lesen also den
# `auths`-Eintrag aus der Host-Konfiguration und legen ihn dem Sidecar hin -
# kein neues Geheimnis, kein Klick, und bei jedem Update heilt es sich selbst.
#
# EHRLICHE GRENZE: benutzt der Host einen Credential-Helper (`credsStore`),
# steht in `config.json` kein Klartext-Eintrag. Dann warnen wir laut und nennen
# den einen Befehl - ein geratener Zugang waere schlimmer als keiner.
readonly EDGE_REGISTRY_AUTH_FILE="registry-auth.json"

# Gibt "benutzer<TAB>token" auf stdout aus, oder nichts.
host_registry_credentials() {
  local cfg="${DOCKER_CONFIG:-$HOME/.docker}/config.json"
  [ -f "$cfg" ] || return 1
  python3 - "$cfg" "$REGISTRY" <<'PY_CRED' 2>/dev/null || return 1
import base64, json, sys
cfg, registry = sys.argv[1], sys.argv[2]
try:
    with open(cfg, encoding="utf-8") as fh:
        data = json.load(fh)
except Exception:
    sys.exit(1)
auths = data.get("auths") or {}
entry = None
for key, value in auths.items():
    host = key.split("://")[-1].rstrip("/")
    if host == registry or host.endswith("/" + registry):
        entry = value
        break
if not isinstance(entry, dict):
    sys.exit(1)
raw = entry.get("auth")
if raw:
    try:
        user, _, token = base64.b64decode(raw).decode("utf-8").partition(":")
    except Exception:
        sys.exit(1)
else:
    user, token = entry.get("username", ""), entry.get("password", "")
if not user or not token:
    sys.exit(1)
sys.stdout.write(user + "\t" + token)
PY_CRED
}

install_registry_auth() {
  [ "$DRY_RUN" -eq 1 ] && return 0
  command -v python3 >/dev/null 2>&1 || { registry_auth_manual_hint; return 0; }

  local creds user token
  if ! creds="$(host_registry_credentials)" || [ -z "$creds" ]; then
    registry_auth_manual_hint
    return 0
  fi
  user="${creds%%$'\t'*}"
  token="${creds#*$'\t'}"

  local tmp; tmp="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" RETURN
  printf '{"registry":"%s","username":"%s","token":"%s"}\n' \
    "$REGISTRY" "$user" "$token" > "${tmp}/${EDGE_REGISTRY_AUTH_FILE}"
  chmod 600 "${tmp}/${EDGE_REGISTRY_AUTH_FILE}"

  # EINZELNE DATEI in ein BESTEHENDES Verzeichnis - nie das Verzeichnis selbst
  # (docker cp setzt sonst dessen Besitzer auf die uid des Hosts, und der
  # unprivilegierte Core koennte danach weder target.json noch current.json
  # schreiben; siehe place_trust_set).
  dc exec -T core mkdir -p "$EDGE_OTA_DIR" >/dev/null 2>&1 || true
  if dc cp "${tmp}/${EDGE_REGISTRY_AUTH_FILE}" \
      "core:${EDGE_OTA_DIR}/${EDGE_REGISTRY_AUTH_FILE}" >/dev/null 2>&1; then
    ok "Registry-Zugang für den Aktualisierer hinterlegt (aus der Anmeldung dieser Box)."
  else
    warn "Der Registry-Zugang konnte nicht abgelegt werden."
    registry_auth_manual_hint
  fi
  return 0
}

registry_auth_manual_hint() {
  warn "Der Registry-Zugang für den Aktualisierer konnte nicht automatisch abgeleitet werden."
  info "Meist nutzt der Host einen Credential-Helper. Einmalig auf DIESER Box:"
  info "  ${C_CYAN}docker compose exec -T core sh -c 'cat > ${EDGE_OTA_DIR}/${EDGE_REGISTRY_AUTH_FILE}' <<'JSON'"
  info "  {\"registry\":\"${REGISTRY}\",\"username\":\"<bot>\",\"token\":\"<token>\"}"
  info "  JSON${C_RESET}"
  info "Bis dahin kann der Aktualisierer die Images nicht ziehen; alles Übrige läuft."
}

install_trust_set() {
  step "7/8  Vertrauens-Set (OTA-Signaturkette) bereitstellen"
  TRUST_RESULT="uebersprungen"

  if [ "$DRY_RUN" -eq 1 ]; then
    warn "Dry-Run: das Vertrauens-Set wird weder geholt noch abgelegt."
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    warn "curl ist nicht installiert - das Vertrauens-Set kann nicht geholt werden."
    print_trust_manual_path
    return 0
  fi

  local tmp; tmp="$(mktemp -d)"
  # shellcheck disable=SC2064  # $tmp soll JETZT ausgewertet werden.
  trap "rm -rf '$tmp'" RETURN

  if ! fetch_trust_set "$tmp"; then
    # Eine ältere Cloud kennt die Route nicht, oder es wurde noch keines
    # hochgeladen. Beides ist KEIN Installationsfehler.
    warn "Das Portal liefert (noch) kein Vertrauens-Set - die Box bleibt ohne."
    info "Folge: eine Release-Zuweisung wird abgelehnt ('Das Vertrauens-Set oder"
    info "seine Signatur fehlt.'). Alles andere funktioniert normal."
    info "Behebt der Betreiber im Portal (einmalig für die ganze Flotte):"
    info "  ${C_CYAN}PUT ${VP_PORTAL_BASE_URL:-$DEF_VP_PORTAL_BASE_URL}/api/v1/admin/edge-trust-set${C_RESET}"
    info "Danach hier: ${C_CYAN}./install.sh --refresh-trust${C_RESET}"
    print_trust_manual_path
    TRUST_RESULT="nicht verfügbar"
    return 0
  fi

  if ! place_trust_set "$tmp"; then
    warn "Das Vertrauens-Set konnte nicht in den Container kopiert werden."
    info "Läuft der Core? ${C_CYAN}(cd '${TARGET_DIR}' && docker compose ps)${C_RESET}"
    print_trust_manual_path
    TRUST_RESULT="FEHLER beim Ablegen"
    return 0
  fi

  ok "Vertrauens-Set abgelegt (${EDGE_OTA_DIR}/${TRUST_SET_FILE} + .sig)."
  info "Das Gerät prüft die Signatur der kalten Wurzel selbst - spätestens nach 30 s."
  TRUST_RESULT="abgelegt"
  return 0
}

# --refresh-trust: NUR das Vertrauens-Set erneuern, sonst nichts anfassen.
#
# Ausdrücklich eine Handlung des BETREIBERS an DIESER Box (der Ersatz für den
# scp-Zweizeiler), kein Automatismus und kein Flotten-Fan-out: die laufende Box
# holt sich weiterhin selbst nie ein Trust-Set. Die Verteil-Entscheidung für
# eine ROTATION bleibt davon unberührt (docs/ota-signing.md §6/§7.1).
refresh_trust_only() {
  printf '%s%sVoltPilot Edge-App - Vertrauens-Set erneuern%s\n' "${C_BOLD}" "${C_CYAN}" "${C_RESET}"
  printf '%sArbeitsverzeichnis: %s%s\n' "${C_DIM}" "$TARGET_DIR" "${C_RESET}"
  if [ ! -f "$COMPOSE_FILE" ]; then
    die "Hier liegt keine docker-compose.yml - im Deploy-Verzeichnis der Box ausführen."
  fi
  install_trust_set
  echo
  case "$TRUST_RESULT" in
    abgelegt) ok "Fertig. Prüfen: ${C_CYAN}curl -s http://127.0.0.1:${ACTIVE_WEB_PORT}/health${C_RESET}" ;;
    *)        warn "Vertrauens-Set: ${TRUST_RESULT}." ;;
  esac
}

# =========================================================================
# STEP 8 - Reference-ID + claim guidance + verification.
# =========================================================================
health_json() {
  curl -fsS --max-time 3 "http://127.0.0.1:${ACTIVE_WEB_PORT}/health" 2>/dev/null || true
}

wait_for_core() {
  local waited=0 timeout=90 json=""
  # Progress to stderr so it stays out of the captured JSON on stdout.
  info "Warte auf den Core (Webansicht :${ACTIVE_WEB_PORT}) ..." >&2
  while [ "$waited" -lt "$timeout" ]; do
    json="$(health_json)"
    if [ -n "$json" ]; then
      printf '%s' "$json"
      return 0
    fi
    sleep 3
    waited=$((waited + 3))
  done
  return 1
}

show_reference_and_verify() {
  step "8/8  Referenz-ID, Portal-Beanspruchung und Verifizierung"

  if [ "$DRY_RUN" -eq 1 ]; then
    warn "Dry-Run: keine laufenden Container - Referenz/Verifizierung übersprungen."
    return
  fi

  if ! command -v curl >/dev/null 2>&1; then
    warn "curl ist nicht installiert - die Referenz kann nicht automatisch ausgelesen werden."
    info "Öffne die Webansicht im Browser: http://$(detect_lan_ip):${ACTIVE_WEB_PORT}"
    return
  fi

  local json ref pairing cloud
  if ! json="$(wait_for_core)"; then
    err "Der Core hat sich innerhalb von 90 s nicht gemeldet."
    info "Status ansehen: (cd '${TARGET_DIR}' && docker compose ps)"
    info "Logs ansehen:   (cd '${TARGET_DIR}' && docker compose logs -f core)"
    VERIFY_RESULT="FAIL"
    return
  fi

  ref="$(json_field "$json" ref)"
  pairing="$(json_field "$json" pairing_state)"
  cloud="$(json_field "$json" cloud_connected)"
  local lan_ip web_url; lan_ip="$(detect_lan_ip)"; web_url="http://${lan_ip}:${ACTIVE_WEB_PORT}"

  # --- Reference-ID banner (prominent). ------------------------------------
  echo
  printf '%s  ┌───────────────────────────────────────────────┐%s\n' "${C_BOLD}${C_CYAN}" "${C_RESET}"
  printf '%s  │  Referenz-ID dieses Geräts:                    │%s\n' "${C_BOLD}${C_CYAN}" "${C_RESET}"
  printf '%s  │                                                │%s\n' "${C_BOLD}${C_CYAN}" "${C_RESET}"
  printf '%s  │    %s%-42s%s%s│%s\n' "${C_BOLD}${C_CYAN}" "${C_GREEN}" "${ref:-<wird erzeugt>}" "${C_RESET}" "${C_BOLD}${C_CYAN}" "${C_RESET}"
  printf '%s  └───────────────────────────────────────────────┘%s\n' "${C_BOLD}${C_CYAN}" "${C_RESET}"
  echo
  info "Lokale Webansicht:  ${C_BOLD}${web_url}${C_RESET}"
  echo
  info "${C_BOLD}Nächster Schritt - Gerät im Portal beanspruchen:${C_RESET}"
  info "  1. Portal öffnen: ${C_BOLD}${PORTAL_URL}${C_RESET} und anmelden."
  info "  2. Geräte → ＋ Gerät hinzufügen."
  info "  3. Standort wählen und als Referenz exakt ${C_BOLD}${ref:-die oben angezeigte ID}${C_RESET} eintragen."
  info "  4. Beanspruchen. Das Gerät bekommt dann automatisch sein Zertifikat und verbindet sich."

  # --- Verification. -------------------------------------------------------
  echo
  info "${C_BOLD}Verifizierung:${C_RESET}"
  local containers_ok=1
  # Kein Rohr: unter pipefail bräche ein früher Treffer von grep -q es ab.
  local running
  running="$(dc ps --status running --services 2>/dev/null || true)"
  if grep -qx core <<<"$running" && grep -qx nodered <<<"$running"; then
    ok "Beide Container laufen (core + nodered)."
  else
    err "Nicht beide Container laufen."
    dc ps || true
    containers_ok=0
  fi

  ok "Webansicht erreichbar (/health)."

  # Enrollment / cloud reachability.
  case "$pairing" in
    warte_auf_beanspruchung|zertifikat_erhalten|verbunden|cloud_getrennt|cloud_fehler)
      ok "Enrollment hat das Portal erreicht (Pairing-Zustand: ${pairing})." ;;
    portal_nicht_erreichbar)
      err "Das Gerät erreicht das Portal NICHT (${pairing})."
      info "Prüfen: Internetverbindung, VP_PORTAL_BASE_URL=${VP_PORTAL_BASE_URL:-?}, Firewall zu ${PORTAL_URL}:443."
      containers_ok=0 ;;
    referenz_unbekannt)
      err "Die Referenz ist der Registry unbekannt (${pairing})."
      info "Eine VP-Aufkleber-ID muss in der Geräte-Registry hinterlegt sein. Sonst VP_REF leer lassen." ;;
    schluessel_konflikt)
      err "Schlüsselkonflikt (${pairing}) - die Referenz wurde bereits mit einem anderen Schlüssel ausgestellt."
      info "Aktion: im Portal widerrufen + neu beanspruchen (siehe DEPLOY.md)." ;;
    geraet_fehler)
      err "Lokaler Gerätefehler (${pairing}) - z. B. /data nicht schreibbar."
      info "Logs prüfen: (cd '${TARGET_DIR}' && docker compose logs core)"
      containers_ok=0 ;;
    start|"")
      warn "Enrollment noch nicht gestartet (Pairing-Zustand: ${pairing:-unbekannt}). Kurz warten und /health erneut prüfen." ;;
    *)
      warn "Unerwarteter Pairing-Zustand: ${pairing}." ;;
  esac

  # Optional: wait a short while for the cloud link (completes after the
  # operator claims in the portal). We never falsely claim success.
  if [ "$cloud" = "true" ]; then
    ok "Cloud-Verbindung steht bereits (cloud_connected=true)."
  elif [ "$NON_INTERACTIVE" -eq 0 ]; then
    echo
    info "Die Cloud-Verbindung entsteht, sobald du die Referenz im Portal beanspruchst."
    local ans=""
    read -rp "    Jetzt bis zu 5 Min auf die Cloud-Verbindung warten? [${C_DIM}j${C_RESET}/N]: " ans || ans=""
    case "${ans:-N}" in
      [Jj]*)
        info "Warte auf cloud_connected=true (Strg-C bricht ab, das Gerät verbindet sich dennoch weiter) ..."
        local waited=0 timeout=300 j c
        while [ "$waited" -lt "$timeout" ]; do
          j="$(health_json)"; c="$(json_field "$j" cloud_connected)"
          if [ "$c" = "true" ]; then cloud="true"; break; fi
          sleep 10; waited=$((waited + 10))
          printf '    %s... %ss (Pairing: %s)%s\n' "${C_DIM}" "$waited" "$(json_field "$j" pairing_state)" "${C_RESET}"
        done ;;
      *) : ;;
    esac
    if [ "$cloud" = "true" ]; then
      ok "Cloud-Verbindung steht (cloud_connected=true)."
    else
      warn "Noch keine Cloud-Verbindung. Das ist normal, solange die Referenz nicht beansprucht ist."
      info "Nach dem Beanspruchen prüfen: curl -s http://127.0.0.1:${ACTIVE_WEB_PORT}/health"
    fi
  else
    warn "Noch keine Cloud-Verbindung (cloud_connected=false) - erwartet, solange nicht beansprucht."
  fi

  # Final verdict.
  if [ "$containers_ok" -eq 1 ]; then
    if [ "$cloud" = "true" ]; then
      VERIFY_RESULT="PASS (verbunden)"
    else
      VERIFY_RESULT="PASS (bereit; Cloud-Verbindung nach dem Beanspruchen)"
    fi
  else
    VERIFY_RESULT="FAIL"
  fi

  FINAL_REF="$ref"
  FINAL_WEB_URL="$web_url"
  FINAL_PAIRING="$pairing"
}

# =========================================================================
# Final summary.
# =========================================================================
print_summary() {
  echo
  printf '%s────────────────────────────────────────────────────────%s\n' "${C_BOLD}" "${C_RESET}"
  printf '%s VoltPilot Edge-App - Zusammenfassung%s\n' "${C_BOLD}" "${C_RESET}"
  printf '%s────────────────────────────────────────────────────────%s\n' "${C_BOLD}" "${C_RESET}"
  if [ "$DRY_RUN" -eq 1 ]; then
    info "Dry-Run abgeschlossen: Voraussetzungen + Compose-Konfiguration geprüft."
    info "Kein Login, kein Pull, kein Start, keine .env-Änderung."
    return
  fi
  info "Referenz-ID:       ${C_GREEN}${FINAL_REF:-<siehe Webansicht>}${C_RESET}"
  info "Webansicht:        ${FINAL_WEB_URL:-http://<geraet-ip>:${ACTIVE_WEB_PORT}}"
  info "Im Portal beanspruchen: ${PORTAL_URL}"
  info "Pairing-Zustand:   ${FINAL_PAIRING:-unbekannt}"
  case "$TRUST_RESULT" in
    abgelegt) printf '    Vertrauens-Set:    %s%s%s\n' "${C_GREEN}" "$TRUST_RESULT" "${C_RESET}" ;;
    *)        printf '    Vertrauens-Set:    %s%s%s\n' "${C_YELLOW}" "${TRUST_RESULT:-unbekannt}" "${C_RESET}" ;;
  esac
  case "$VERIFY_RESULT" in
    PASS*) printf '    Verifizierung:     %s%s%s\n' "${C_GREEN}" "$VERIFY_RESULT" "${C_RESET}" ;;
    FAIL*) printf '    Verifizierung:     %s%s%s\n' "${C_RED}"   "$VERIFY_RESULT" "${C_RESET}" ;;
    *)     printf '    Verifizierung:     %s\n' "${VERIFY_RESULT:-unbekannt}" ;;
  esac
  echo
  info "Nützliche Befehle (in ${TARGET_DIR}):"
  info "  Status:  docker compose ps"
  info "  Logs:    docker compose logs -f core"
  info "  Update:  ./update.sh    (Compose aktuell halten + neue Images, Volumes bleiben)"
}

# =========================================================================
# main
# =========================================================================
main() {
  parse_args "$@"

  # --print-compose: emit the generated compose and exit. Writes nothing,
  # needs no docker - the docker-free self-check + an ops "derive the file"
  # escape hatch.
  if [ "$PRINT_COMPOSE" -eq 1 ]; then
    generate_compose
    exit 0
  fi

  # Standalone: operate in the CURRENT working directory (where the operator
  # ran the script). We WRITE docker-compose.yml + .env here and never require
  # a repo checkout. Resolve to a physical path so it is CWD-robust.
  TARGET_DIR="$(pwd -P)"
  readonly TARGET_DIR
  COMPOSE_FILE="${TARGET_DIR}/docker-compose.yml"
  readonly COMPOSE_FILE
  ENV_FILE="${TARGET_DIR}/.env"
  readonly ENV_FILE

  # Defaults for the verification step (overwritten once .env is known).
  ACTIVE_WEB_PORT="$(env_get VP_WEB_PORT "$ENV_FILE")"; ACTIVE_WEB_PORT="${ACTIVE_WEB_PORT:-$DEF_VP_WEB_PORT}"
  VERIFY_RESULT="unbekannt"; FINAL_REF=""; FINAL_WEB_URL=""; FINAL_PAIRING=""

  # --refresh-trust: NUR das Vertrauens-Set erneuern. Kein Login, kein Pull,
  # kein up -d, keine .env-Änderung - eine bestehende Box wird dabei nicht
  # angefasst.
  if [ "$REFRESH_TRUST" -eq 1 ]; then
    refresh_trust_only
    exit 0
  fi

  printf '%s%sVoltPilot Edge-App - geführte Installation (eigenständig)%s\n' "${C_BOLD}" "${C_CYAN}" "${C_RESET}"
  printf '%sArbeitsverzeichnis: %s%s\n' "${C_DIM}" "$TARGET_DIR" "${C_RESET}"
  [ "$DRY_RUN" -eq 1 ] && printf '%sModus: DRY-RUN (nur prüfen)%s\n' "${C_YELLOW}" "${C_RESET}"

  check_prerequisites
  check_registry_login
  resolve_install_pins
  generate_compose_step
  configure_env
  apply_install_pins
  compose_validate
  if [ "$DRY_RUN" -eq 0 ]; then assert_pins_used dc; fi
  pull_and_up
  install_trust_set
  install_registry_auth
  show_reference_and_verify
  print_summary
}

# Source guard: update.sh sources this file to reuse generate_compose() and
# the shared helpers (ONE source of truth for the compose template - see the
# lockstep note above generate_compose). Sourcing defines everything but runs
# nothing; direct execution behaves exactly as before.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
