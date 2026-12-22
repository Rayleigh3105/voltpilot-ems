#!/usr/bin/env bash
# Tageswechsel der Verbraucher-Zähler auf jeder Box-Art: Laufzeit
# (runtime_seconds_today) und Startbudget je Tag zählt der Zyklen-Guard im Tag
# der Anlage, Europe/Berlin, nicht in der Zone der Geräteuhr
# (edge-app/core/internal/guards/plantday.go). Die Cloud beginnt
# stufe_energie_kwh_heute neu, wenn diese Laufzeit fällt; zählte die Box in
# UTC, stünde in der ersten Stunde nach Mitternacht (im Sommer zwei) die
# Energie des Vortags auf der Karte.
#
# Je Box-Art läuft der Test des Zyklen-Guards als Programm der echten Bauart in
# der Umgebung der Box, fremde Bauarten unter qemu-user:
#   light      mipsle, GOMIPS=softfloat (Mango) in OpenWrt 25.12.5 (die Fassung
#              des Mango-Abbilds, hier das x86-64-Rootfs, gestartet mit procd)
#   industrie  ARMv7, GOARM=7 (WAGO PFC200) in busybox:1.34.1-glibc (das Bild
#              von edge-industrie/test/install-probe.sh, in der Bauart dieses
#              Rechners)
#   docker     die Bauart dieses Rechners in alpine:3.20 (Basis von
#              edge-app/core/Dockerfile)
#
# Je Box-Art:
#   1. Die Geräteuhr ist dort UTC: kein TZ im Dienst, /etc/localtime fehlt
#      oder ist UTC, keine Zonendatenbank (auf OpenWrt nach dem Start von
#      procd, an einem Dienst von procd abgelesen).
#   2. Der Zyklen-Guard ohne Zone zählt trotzdem den Berliner Tag: Startbudget
#      und Laufzeit fallen um Mitternacht Berlin und nicht um Mitternacht UTC,
#      in Winter- und Sommerzeit; die Zone kommt aus der eingebetteten
#      Datenbank des Programms.
#   3. Das echte Box-Programm (vp-edge-light, vp-edge-industrie, vp-edge-core)
#      startet dort: es lädt die Zone beim Programmstart ohne Zonendatenbank
#      des Geräts.
#
# Was die Probe NICHT belegt: die Uhr einer echten Box über Mitternacht (die
# Probe stellt keine Uhr) und die Zoneneinstellung der WAGO-Firmware; der
# Zyklen-Guard liest sie nicht mehr, sie ändert am Ergebnis nichts.
#
# Braucht Go >= 1.24 und Docker (debian:bookworm-slim liefert qemu-user-static).
# Laufzeit etwa drei Minuten, meist der Bau.
#
#   edge-light/test/tageswechsel-probe.sh [light|industrie|docker]   (ohne Angabe: alle)
# shellcheck source=edge-light/scripts/lib.sh
source "$(dirname "$0")/../scripts/lib.sh"

have_local_go || { echo "FEHLER: Go >= 1.24 fehlt (die Probe baut die Programme auf diesem Rechner)" >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "FEHLER: Docker fehlt" >&2; exit 1; }

ARTEN="${1:-light industrie docker}"
OPENWRT_BILD="${VP_TW_OPENWRT_BILD:-openwrt/rootfs:x86-64-25.12.5}"
BUSYBOX_BILD="${VP_TW_BUSYBOX_BILD:-busybox:1.34.1-glibc}"
ALPINE_BILD="${VP_TW_ALPINE_BILD:-alpine:3.20}"
# Die Bilder laufen in der Bauart dieses Rechners; fremde Bauarten nur unter
# qemu-user (ein Tag wie busybox:1.34.1-glibc kann lokal auf linux/arm/v7 stehen).
PLATTFORM="linux/$(go env GOHOSTARCH)"
TESTS='^(TestCycleGuardWithoutAZoneCountsTheBerlinDayOnAUTCDeviceClock|TestMaxStartsPerDayHoldsFurtherStartsUntilTheLocalDayRollsOver|TestRuntimeTodayAccruesCommandedOnTimeAndResetsOnRollover)$'

WORK="$(mktemp -d "${TMPDIR:-/tmp}/vp-tageswechsel-probe.XXXXXX")"
C="vptw-$$"
cleanup() {
  docker rm -f "$C" >/dev/null 2>&1 || true
  if [ "${KEEP_WORK:-}" = 1 ]; then echo "    Arbeitsordner: $WORK"; else rm -rf "$WORK"; fi
}
trap cleanup EXIT

OK=0
FEHLER=0
ok() { OK=$((OK + 1)); echo "  ok      $*"; }
falsch() { FEHLER=$((FEHLER + 1)); echo "  FEHLER  $*"; }
im() { docker exec "$C" "$@"; }

qemu_holen() {
  [ -x "$WORK/qemu-mipsel-static" ] && return
  echo "--- qemu-user-static holen"
  docker run --rm --platform "$PLATTFORM" -v "$WORK":/w debian:bookworm-slim sh -euc '
    apt-get update -qq >/dev/null
    apt-get install -y -qq qemu-user-static >/dev/null 2>&1
    cp /usr/bin/qemu-mipsel-static /usr/bin/qemu-arm-static /w/
    chown '"$(id -u):$(id -g)"' /w/qemu-mipsel-static /w/qemu-arm-static'
}

# geraeteuhr_utc <wie ein Dienst startet> - Schritt 1 im laufenden Container.
geraeteuhr_utc() {
  local dienst_env="$1"
  if printf '%s\n' "$dienst_env" | grep -q '^TZ='; then
    falsch "1 Dienst hat TZ: $(printf '%s\n' "$dienst_env" | grep '^TZ=')"
  else
    ok "1 kein TZ im Dienst"
  fi
  # Ohne TZ lesen Go und die C-Bibliothek /etc/localtime, ohne die Datei gilt UTC.
  local versatz
  versatz="$(im env -i date +%z 2>&1)" || true
  if [ "$versatz" = "+0000" ]; then
    if im sh -c '[ -e /etc/localtime ]'; then
      ok "1 Geräteuhr UTC (/etc/localtime ist UTC)"
    else
      ok "1 Geräteuhr UTC (kein /etc/localtime)"
    fi
  else
    falsch "1 Geräteuhr nicht UTC: date +%z = $versatz"
  fi
  if im sh -c '[ -e /usr/share/zoneinfo/Europe/Berlin ]'; then
    falsch "1 die Umgebung hat eine Zonendatenbank - Schritt 2 belegte die eingebettete nicht"
  else
    ok "1 keine Zonendatenbank"
  fi
}

# tageswechsel <test-programm> <box-programm> [qemu] - Schritte 2 und 3.
tageswechsel() {
  local test="$1" programm="$2" qemu="${3:-}"
  local lauf=()
  [ -n "$qemu" ] && lauf=("/w/$qemu")
  local aus
  if aus="$(im env -i "${lauf[@]}" "/w/$test" -test.run "$TESTS" -test.v -test.count=1 2>&1)"; then
    for fall in 'winter_time_(CET)' 'summer_time_(CEST)'; do
      if printf '%s\n' "$aus" | grep -qF -- "--- PASS: TestCycleGuardWithoutAZoneCountsTheBerlinDayOnAUTCDeviceClock/$fall"; then
        ok "2 Tageswechsel um Mitternacht Berlin, nicht UTC ($fall)"
      else
        falsch "2 Fall $fall lief nicht"
      fi
    done
    for t in TestMaxStartsPerDayHoldsFurtherStartsUntilTheLocalDayRollsOver TestRuntimeTodayAccruesCommandedOnTimeAndResetsOnRollover; do
      if printf '%s\n' "$aus" | grep -qF -- "--- PASS: $t"; then ok "2 $t"; else falsch "2 $t lief nicht"; fi
    done
  else
    falsch "2 der Test des Zyklen-Guards scheitert:"
    printf '%s\n' "$aus" | tail -20 | sed 's/^/          /'
  fi
  if aus="$(im env -i "${lauf[@]}" "/w/$programm" version 2>&1)"; then
    ok "3 $(basename "$programm") startet: $(printf '%s' "$aus" | head -1)"
  else
    falsch "3 $(basename "$programm") startet nicht:"
    printf '%s\n' "$aus" | tail -5 | sed 's/^/          /'
  fi
}

for art in $ARTEN; do
  case "$art" in
    light)
      echo "=== Edge Light (mipsle) in $OPENWRT_BILD"
      qemu_holen
      go_run GOOS=linux GOARCH=mipsle GOMIPS=softfloat CGO_ENABLED=0 -- \
        test -c -o "$WORK/guards-mipsle.test" ./internal/guards/
      VP_LIGHT_DIST="$WORK/light" "$LIGHT_DIR/scripts/build.sh" mipsle >/dev/null
      docker run -d --name "$C" --platform "$PLATTFORM" --network none -v "$WORK":/w:ro "$OPENWRT_BILD" /sbin/init >/dev/null
      # /etc/init.d/system legt die Zone der Box an (/tmp/TZ, /tmp/localtime nur
      # mit Zonendatenbank); erst danach gilt, was ein Dienst sieht.
      for _ in $(seq 1 30); do im sh -c '[ -e /tmp/TZ ] && pidof rpcd' >/dev/null 2>&1 && break; sleep 1; done
      # shellcheck disable=SC2016 # pidof wertet im Container aus
      geraeteuhr_utc "$(im sh -c 'tr "\0" "\n" </proc/$(pidof rpcd)/environ')"
      tageswechsel guards-mipsle.test light/vp-edge-light-linux-mipsle qemu-mipsel-static
      ;;
    industrie)
      echo "=== Edge Industrie (ARMv7) in $BUSYBOX_BILD"
      qemu_holen
      go_run GOOS=linux GOARCH=arm GOARM=7 CGO_ENABLED=0 -- \
        test -c -o "$WORK/guards-arm.test" ./internal/guards/
      VP_INDUSTRIE_DIST="$WORK/industrie" "$REPO_ROOT/edge-industrie/scripts/build.sh" >/dev/null
      docker run -d --name "$C" --platform "$PLATTFORM" --network none -v "$WORK":/w:ro "$BUSYBOX_BILD" sleep 600 >/dev/null
      # Das Dienst-Skript gibt nur PATH dazu; die Umgebung des Bilds steht für
      # die des Init.
      geraeteuhr_utc "$(im env)"
      tageswechsel guards-arm.test industrie/vp-edge-industrie-linux-arm qemu-arm-static
      ;;
    docker)
      echo "=== Docker-Box ($(go env GOARCH)) in $ALPINE_BILD"
      go_run GOOS=linux CGO_ENABLED=0 -- test -c -o "$WORK/guards-docker.test" ./internal/guards/
      go_run GOOS=linux CGO_ENABLED=0 -- build -o "$WORK/vp-edge-core" ./cmd/vp-edge-core
      docker run -d --name "$C" --platform "$PLATTFORM" --network none -v "$WORK":/w:ro "$ALPINE_BILD" sleep 600 >/dev/null
      # Die Umgebung des Bilds; Dockerfile und Compose geben kein TZ dazu.
      geraeteuhr_utc "$(im env)"
      tageswechsel guards-docker.test vp-edge-core
      ;;
    *)
      echo "FEHLER: unbekannte Box-Art $art (light|industrie|docker)" >&2
      exit 2
      ;;
  esac
  docker rm -f "$C" >/dev/null
done

echo "--- $OK ok, $FEHLER Fehler"
[ "$FEHLER" -eq 0 ]
