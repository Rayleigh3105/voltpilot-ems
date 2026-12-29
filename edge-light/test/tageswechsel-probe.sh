#!/usr/bin/env bash
# Tag und Uhrzeit der Anlage auf jeder Box-Art. Wo die Box einen Tag oder eine
# Uhrzeit braucht, die außerhalb der Box nach der Uhr an der Wand gelesen wird,
# nimmt sie die Uhr der Anlage, Europe/Berlin, nicht die Zone der Geräteuhr
# (edge-app/core/internal/anlagentag):
#   - Laufzeit (runtime_seconds_today) und Startbudget je Tag des Zyklen-Guards.
#     Die Cloud beginnt stufe_energie_kwh_heute neu, wenn diese Laufzeit fällt;
#     zählte die Box in UTC, stünde in der ersten Stunde nach Mitternacht (im
#     Sommer zwei) die Energie des Vortags auf der Karte.
#   - Das Schreibbudget je Tag eines Dauerspeicher-Hebels (guards.NativeMode)
#     und das Tagesbudget der Deye-Zeitfenster-Steuerung (steuerplan,
#     „bis Mitternacht keine weiteren Planwechsel").
#   - Die Minute, mit der die Deye-Steuerung das gerade gültige ToU-Programm
#     bestimmt (now_min): der Wechselrichter startet seine Programme nach seiner
#     eigenen Uhr in Ortszeit.
#
# Je Box-Art laufen die Tests dazu als Programme der echten Bauart in der
# Umgebung der Box, fremde Bauarten unter qemu-user:
#   light      mipsle, GOMIPS=softfloat (Mango) in OpenWrt 25.12.7 (die Fassung
#              des Mango-Abbilds, hier das x86-64-Rootfs, gestartet mit procd)
#   industrie  ARMv7, GOARM=7 (WAGO PFC200) in busybox:1.34.1-glibc (das Bild
#              von edge-industrie/test/install-probe.sh, in der Bauart dieses
#              Rechners)
#   docker     die Bauart dieses Rechners in alpine:3.25 (Basis von
#              edge-app/core/Dockerfile)
#
# Je Box-Art:
#   1. Die Geräteuhr ist dort UTC: kein TZ im Dienst, /etc/localtime fehlt
#      oder ist UTC, keine Zonendatenbank (auf OpenWrt nach dem Start von
#      procd, an einem Dienst von procd abgelesen).
#   2. Ohne Zone der Geräteuhr zählt die Box trotzdem den Berliner Tag und die
#      Berliner Uhrzeit, in Winter- und Sommerzeit; die Zone kommt aus der
#      eingebetteten Datenbank des Programms:
#      - Zyklen-Guard und Schreibbudget fallen um Mitternacht Berlin, nicht um
#        Mitternacht UTC;
#      - der Go-Zwilling der Deye-Steuerung trifft die Vektoren aus Node-RED
#        (Tag des ToU-Budgets, now_min) mit Zeiten in UTC, wie die Box sie gibt;
#      - die Uhr der Anlage an beiden Tagen der Zeitumstellung.
#   3. Das echte Box-Programm (vp-edge-light, vp-edge-industrie, vp-edge-core)
#      startet dort: es lädt die Zone beim Programmstart ohne Zonendatenbank
#      des Geräts.
#
# Was die Probe NICHT belegt: die Uhr einer echten Box über Mitternacht (die
# Probe stellt keine Uhr), die Zoneneinstellung der WAGO-Firmware (die Box
# liest sie nicht, sie ändert am Ergebnis nichts) und die Uhr eines echten
# Wechselrichters. Den Node-RED-Zwilling der Docker-Box belegen
# steuerplan-vectors.gen.js (erzeugt unter TZ=UTC) und deye-tou-budget.test.js.
#
# Braucht Go laut go.mod und Docker (debian:bookworm-slim liefert qemu-user-static).
# Laufzeit etwa vier Minuten, meist der Bau.
#
#   edge-light/test/tageswechsel-probe.sh [light|industrie|docker]   (ohne Angabe: alle)
# shellcheck source=edge-light/scripts/lib.sh
source "$(dirname "$0")/../scripts/lib.sh"

have_local_go || { echo "FEHLER: Go $GO_FASSUNG fehlt (die Probe baut die Programme auf diesem Rechner)" >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "FEHLER: Docker fehlt" >&2; exit 1; }

ARTEN="${1:-light industrie docker}"
OPENWRT_BILD="${VP_TW_OPENWRT_BILD:-openwrt/rootfs:x86-64-25.12.7}"
BUSYBOX_BILD="${VP_TW_BUSYBOX_BILD:-busybox:1.34.1-glibc}"
ALPINE_BILD="${VP_TW_ALPINE_BILD:-alpine:3.25}"
# Die Bilder laufen in der Bauart dieses Rechners; fremde Bauarten nur unter
# qemu-user (ein Tag wie busybox:1.34.1-glibc kann lokal auf linux/arm/v7 stehen).
PLATTFORM="linux/$(go env GOHOSTARCH)"
# Je Paket: die Tests, und je Test, was sein Bestehen belegt.
PAKETE="guards steuerplan anlagentag"
declare -A TESTS=(
  [guards]='^(TestCycleGuardWithoutAZoneCountsTheBerlinDayOnAUTCDeviceClock|TestMaxStartsPerDayHoldsFurtherStartsUntilTheLocalDayRollsOver|TestRuntimeTodayAccruesCommandedOnTimeAndResetsOnRollover|TestWriteBudgetDayIsTheBerlinDayOnAUTCDeviceClock|TestWriteBudget)$'
  [steuerplan]='^(TestVektorenBudget|TestVektorenKette)$'
  [anlagentag]='^TestThePlantClockIsBerlinsWallClockOnAUTCDeviceClock$'
)
ERWARTET=(
  'guards|TestCycleGuardWithoutAZoneCountsTheBerlinDayOnAUTCDeviceClock/winter_time_(CET)|Zyklen-Guard: Tageswechsel um Mitternacht Berlin, nicht UTC (Winterzeit)'
  'guards|TestCycleGuardWithoutAZoneCountsTheBerlinDayOnAUTCDeviceClock/summer_time_(CEST)|Zyklen-Guard: Tageswechsel um Mitternacht Berlin, nicht UTC (Sommerzeit)'
  'guards|TestMaxStartsPerDayHoldsFurtherStartsUntilTheLocalDayRollsOver|Zyklen-Guard: Startbudget bis zum Tageswechsel'
  'guards|TestRuntimeTodayAccruesCommandedOnTimeAndResetsOnRollover|Zyklen-Guard: Laufzeit fällt beim Tageswechsel'
  'guards|TestWriteBudgetDayIsTheBerlinDayOnAUTCDeviceClock/winter_time_(CET)|Schreibbudget: neuer Tag um Mitternacht Berlin, nicht UTC (Winterzeit)'
  'guards|TestWriteBudgetDayIsTheBerlinDayOnAUTCDeviceClock/summer_time_(CEST)|Schreibbudget: neuer Tag um Mitternacht Berlin, nicht UTC (Sommerzeit)'
  'guards|TestWriteBudget|Schreibbudget: 20 Schreibvorgänge über einen Berliner Tag'
  'steuerplan|TestVektorenBudget|Deye-ToU: Tag des Budgets wie Node-RED, Zeiten in UTC'
  'steuerplan|TestVektorenKette|Deye-ToU: Ketten (now_min, Budget) wie Node-RED, Zeiten in UTC'
  'anlagentag|TestThePlantClockIsBerlinsWallClockOnAUTCDeviceClock|Uhr der Anlage um Mitternacht und an beiden Tagen der Zeitumstellung'
)
# Die Steuerplan-Tests lesen die Vektoren aus Node-RED über den Pfad ihrer
# Quelle zur Bauzeit; der Container bekommt sie unter demselben Pfad.
VEKTOREN="$REPO_ROOT/edge-app/nodered"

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

# testprogramme <ziel-präfix> <go-env...> - baut die Testprogramme aller Pakete.
testprogramme() {
  local praefix="$1"
  shift
  local paket
  for paket in $PAKETE; do
    go_run "$@" -- test -c -o "$WORK/$paket-$praefix.test" "./internal/$paket/"
  done
}

# tageswechsel <ziel-präfix> <box-programm> [qemu] - Schritte 2 und 3.
tageswechsel() {
  local praefix="$1" programm="$2" qemu="${3:-}"
  local lauf=()
  [ -n "$qemu" ] && lauf=("/w/$qemu")
  local paket
  declare -A ausgabe=()
  for paket in $PAKETE; do
    ausgabe[$paket]="$(im env -i "${lauf[@]}" "/w/$paket-$praefix.test" -test.run "${TESTS[$paket]}" -test.v -test.count=1 2>&1)" || true
  done
  local zeile name text
  for zeile in "${ERWARTET[@]}"; do
    IFS='|' read -r paket name text <<<"$zeile"
    # Ohne Pipe: mit pipefail wird sonst aus einem Treffer ein "lief nicht",
    # wenn grep -q vor dem Ende der Ausgabe aufhoert zu lesen (SIGPIPE).
    if grep -qF -- "--- PASS: $name " <<<"${ausgabe[$paket]}"; then
      ok "2 $text"
    elif grep -qF -- "--- FAIL: $name " <<<"${ausgabe[$paket]}"; then
      falsch "2 $text: $name scheitert:"
      # Mit -test.v stehen die Meldungen eines Tests zwischen seiner RUN-Zeile
      # und der nächsten RUN- oder Ergebniszeile.
      printf '%s\n' "${ausgabe[$paket]}" |
        awk -v n="$name" '$0 == "=== RUN   " n { f = 1; next } /^ *(=== RUN|--- )/ { f = 0 } f && /\.go:[0-9]+: / { print }' |
        head -2 | cut -c1-200 | sed 's/^ */          /'
    else
      falsch "2 $text: $name lief nicht"
      printf '%s\n' "${ausgabe[$paket]}" | tail -3 | sed 's/^/          /'
    fi
  done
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
      testprogramme mipsle GOOS=linux GOARCH=mipsle GOMIPS=softfloat CGO_ENABLED=0
      VP_LIGHT_DIST="$WORK/light" "$LIGHT_DIR/scripts/build.sh" mipsle >/dev/null
      docker run -d --name "$C" --platform "$PLATTFORM" --network none -v "$WORK":/w:ro -v "$VEKTOREN":"$VEKTOREN":ro "$OPENWRT_BILD" /sbin/init >/dev/null
      # /etc/init.d/system legt die Zone der Box an (/tmp/TZ, /tmp/localtime nur
      # mit Zonendatenbank); erst danach gilt, was ein Dienst sieht.
      for _ in $(seq 1 30); do im sh -c '[ -e /tmp/TZ ] && pidof rpcd' >/dev/null 2>&1 && break; sleep 1; done
      # shellcheck disable=SC2016 # pidof wertet im Container aus
      geraeteuhr_utc "$(im sh -c 'tr "\0" "\n" </proc/$(pidof rpcd)/environ')"
      tageswechsel mipsle light/vp-edge-light-linux-mipsle qemu-mipsel-static
      ;;
    industrie)
      echo "=== Edge Industrie (ARMv7) in $BUSYBOX_BILD"
      qemu_holen
      testprogramme arm GOOS=linux GOARCH=arm GOARM=7 CGO_ENABLED=0
      VP_INDUSTRIE_DIST="$WORK/industrie" "$REPO_ROOT/edge-industrie/scripts/build.sh" >/dev/null
      docker run -d --name "$C" --platform "$PLATTFORM" --network none -v "$WORK":/w:ro -v "$VEKTOREN":"$VEKTOREN":ro "$BUSYBOX_BILD" sleep 600 >/dev/null
      # Das Dienst-Skript gibt nur PATH dazu; die Umgebung des Bilds steht für
      # die des Init.
      geraeteuhr_utc "$(im env)"
      tageswechsel arm industrie/vp-edge-industrie-linux-arm qemu-arm-static
      ;;
    docker)
      echo "=== Docker-Box ($(go env GOARCH)) in $ALPINE_BILD"
      testprogramme docker GOOS=linux CGO_ENABLED=0
      go_run GOOS=linux CGO_ENABLED=0 -- build -o "$WORK/vp-edge-core" ./cmd/vp-edge-core
      docker run -d --name "$C" --platform "$PLATTFORM" --network none -v "$WORK":/w:ro -v "$VEKTOREN":"$VEKTOREN":ro "$ALPINE_BILD" sleep 600 >/dev/null
      # Die Umgebung des Bilds; Dockerfile und Compose geben kein TZ dazu.
      geraeteuhr_utc "$(im env)"
      tageswechsel docker vp-edge-core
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
