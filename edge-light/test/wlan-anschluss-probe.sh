#!/bin/sh
# Probe fuer edge-light/openwrt/files/usr/libexec/vp-edge-light/wlan-anschluss.sh
# gegen ein ECHTES OpenWrt 25.12.5 mit simuliertem Funk - ohne Mango, ohne
# Docker, ohne Root auf dem Rechner. Das Labor liegt unter test/wlan-labor/:
# OpenWrt x86/generic im Emulator v86 (Node), mac80211_hwsim mit drei
# Funkmodulen in Netz-Namensraeumen (Kundenrouter WPA2, Nachbar WPA3, Box), ein
# Kabelgeraet per veth an der LAN-Buchse der Box. hostapd, wpa_supplicant,
# netifd, fw4, dnsmasq und relayd sind die Programme aus 25.12.5.
#
# Jeder Lauf startet ein frisches OpenWrt und prueft einen Befehl mit festen
# Erwartungen (Zeilen "PRUEF ok|FEHLER" im Protokoll):
#   scan         Netze, Verschluesselung (WPA2, WPA3), --json
#   messen       Signal, Urteil gegen die Schwelle, Rueckgabe je Ausgang
#   verbinden    WLAN-Weg B: Geraete mit Adressen vom Router, Schutz der Box
#                (nur OCPP aus dem Heimnetz), Leseports gesperrt, Box liest
#                das Geraet, Hotplug, Wiederholung, Wechsel in ein WPA3-Netz
#   falsch       falsches Passwort, unbekanntes Netz, zu kurzes Passwort: die
#                vorige Einstellung gilt wieder, die LAN-Seite bleibt
#   kabel        Rueckweg: ohne Kabel verweigert, mit Kabel eigenes Netz und NAT;
#                ein ausgeschaltetes Funkmodul geht nur fuer den Client an
#   stoerfaelle  im WLAN-Weg B: Router aus, Passwort am Router geaendert
#   einrichtung  Einrichtungs-WLAN (einrichtung-wlan.sh, S4): erster Start ohne
#                Cloud oeffnet sofort; eigenes Netz und eigene Zone (ein Handy
#                erreicht nur DHCP, DNS und die Seite der Box), mit Cloud
#                schliesst es nach der Ruhefrist
#   ohne-cloud   der Befund von der Werkbank (19.11.2026): nur LAN, WAN mit
#                Traeger ohne Adresse (so sieht WAN an der Mango immer aus),
#                WAN mit Adresse ohne Internet, Neustart mit offenem WLAN,
#                Cloud kommt und geht, Programm startet oder schweigt
#   werkstatt    S1: eine frisch durch die Werkstatt gegangene Box (Land DE,
#                relayd schon da) zeigt beim Kunden ganz ohne Paketquelle -
#                Einrichtungs-WLAN oeffnet, verbinden gelingt ohne jeden
#                Versuch, relayd nachzuladen (apk selbst ist dafuer weg)
#   fenster      Ausfall im WLAN-Weg B: nach AUSFALL feste Fenster
#                (Einrichtungs-WLAN / Versuch), Notweg laesst die Box die
#                Geraete weiterlesen, Rueckkehr raeumt alles von selbst
#   routerausfall  force_link: die Box liest waehrend eines Routerausfalls
#                weiter und holt nach einem Routertausch (gleicher Name,
#                neues Netz) ueber den Waechter eine frische Adresse
#   einrichtung-weg  Ende-zu-Ende: das echte Go-Programm der Einrichtungsseite
#                (cmd/einrichtung-probe, GOARCH=386) im Emulator - Kennung mit
#                Sperre, Schranke, Netzliste, verbinden bis zum WLAN-Weg B
#                (braucht das Go-Werkzeug auf dem Rechner)
#   eigene-wege  im WLAN-Weg B: die Box erreicht die Geraete an ihrer
#                LAN-Buchse auch, wenn relayd sie vor der WLAN-Adresse lernt
#                (Netz-Neustart wie beim Booten, ifup, ifup unter Sperre, ohne
#                Ereignis bis zum Takt); der ergaenzte Weg geht mit dem Geraet
#   skripte-update  Selbstupdate der Skripte (internal/wlanstand, derselbe Lauf
#                wie im bestaetigten Programm, als cmd/wlan-skripte-probe):
#                eine Box mit dem alten Stand (VP_WLAN_ALTSTAND) im WLAN-Weg B,
#                der eigene Weg zum Geraet fehlt; Abbruch mitten im Schreiben
#                laesst die alte Fassung arbeiten, der naechste Lauf spielt
#                die neue ein (alte als .alt daneben), wege_fehlen leer, WLAN
#                und Konfiguration unveraendert; ein zweiter Lauf schreibt
#                nichts; am Kabelweg aendert der Lauf am Netz nichts
#                (braucht das Go-Werkzeug und git)
#   wartung-vorrang  der Wartungstunnel im WLAN-Weg B (Befund edge-cyhchfr,
#                07.12.2026): relayd hat den Router gelernt, seine lokale
#                Tabelle (iif lo, Prioritaet 2) traegt den Standardweg - der
#                Weg der Box zu 10.10.32.0/24 geht ins WLAN, der Abholer
#                fragt nicht, nichts kommt durch (nachgestellter Tunnel: veth
#                wg_wartung zum Wartungsserver 10.10.32.1). Das Selbstupdate
#                von der Fassung der Box (VP_WLAN_BOXSTAND) setzt den
#                Vorrang: Weg ueber wg_wartung, Ping in beide Richtungen, TCP
#                aus dem Tunnel; WLAN, relayd, Weg zur Cloud und Konfiguration
#                unveraendert; haelt ueber relayd-Neustart, Takt und ifup
#                (braucht das Go-Werkzeug und git)
#   pflegen      eine von Hand eingerichtete Box im WLAN-Weg B mit dem Stand
#                VP_WLAN_PFLEGESTAND: es fehlen Takt, Hotplug-Haken, Regeln,
#                force_link, der Waechter, relayd beim Booten. Das
#                Selbstupdate spielt den neuen Stand ein und ruft pflegen:
#                alles kommt nach (der Waechter aus der Kopie des Programms),
#                WLAN, relayd und der Weg zur Cloud bleiben, ein abweichender
#                Wert in network bleibt stehen; ein zweiter Start schreibt
#                nichts, am Kabelweg aendert pflegen nichts
#                (braucht das Go-Werkzeug und git)
# Dazu, ohne Urteil: messung-relay (die Messung aus dem Konzept, Abschnitt
# 6.4: Zone und lokale Adresse am Relay) und messung-wege (zu eigene-wege:
# Kernel bei fremdem Absender, Zeitleiste relayd/WLAN-Adresse bei Neustart
# und ifup).
#
#   edge-light/test/wlan-anschluss-probe.sh [lauf ...]      (Vorgabe: alle sechzehn)
#   VP_WLAN_LABOR_CACHE=<verz>  Zwischenspeicher fuer Abbilder, Pakete, v86
#                               (Vorgabe ~/.cache/vp-wlan-labor, rund 250 MB)
#   VP_WLAN_LABOR_AUS=<verz>    Protokolle, je Lauf <lauf>.log (Vorgabe: neu unter /tmp)
#   VP_WLAN_LABOR_LAST=<n>      hoechste Last vor jedem Lauf (Vorgabe: Kerne x 1,5);
#                               darueber wartet die Probe bis zu 30 min
#   FRIST_FAKTOR=<n>            alle Fristen strecken; LAUT=1 Konsole mitlesen
#   VP_WLAN_ALTSTAND=<git-ref>  alter Stand der Skripte fuer skripte-update
#                               (Vorgabe edge-light-2026.11.17, vor wege)
#   VP_WLAN_PFLEGESTAND=<git-ref> Stand der Skripte fuer pflegen (Vorgabe
#                               edge-light-2026.12.0, Stand 2, vor pflegen)
#   VP_WLAN_BOXSTAND=<git-ref>  Stand der Skripte fuer wartung-vorrang
#                               (Vorgabe edge-light-2026.11.26, die Fassung
#                               von edge-cyhchfr)
#
# Braucht node >= 22, curl, tar; einmal rund 115 MB aus dem Netz (hole.sh).
# Dauer je Lauf drei bis sechs Minuten auf einem ruhigen Rechner.
set -eu

HIER="$(cd "$(dirname "$0")" && pwd -P)"
LABOR="$HIER/wlan-labor"
SKRIPT="$HIER/../openwrt/files/usr/libexec/vp-edge-light/wlan-anschluss.sh"
EINRICHT="$HIER/../openwrt/files/usr/libexec/vp-edge-light/einrichtung-wlan.sh"
HOTPLUG91="$HIER/../openwrt/files/etc/hotplug.d/iface/91-vp-einrichtung"
KERN="$HIER/../../edge-app/core"
CACHE="${VP_WLAN_LABOR_CACHE:-$HOME/.cache/vp-wlan-labor}"
AUS="${VP_WLAN_LABOR_AUS:-$(mktemp -d "${TMPDIR:-/tmp}/vp-wlan-probe.XXXXXX")}"
ALTSTAND="${VP_WLAN_ALTSTAND:-edge-light-2026.11.17}"
BOXSTAND="${VP_WLAN_BOXSTAND:-edge-light-2026.11.26}"
PFLEGESTAND="${VP_WLAN_PFLEGESTAND:-edge-light-2026.12.0}"
LAEUFE="${*:-scan messen verbinden falsch kabel stoerfaelle einrichtung ohne-cloud werkstatt fenster routerausfall eigene-wege einrichtung-weg skripte-update wartung-vorrang pflegen}"

command -v node >/dev/null 2>&1 || { echo "FEHLER: node fehlt (>= 22)" >&2; exit 2; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "FEHLER: node >= 22 noetig" >&2; exit 2; }
for lauf in $LAEUFE; do
  [ -f "$LABOR/laeufe/$lauf.txt" ] || { echo "FEHLER: kein Lauf $lauf (laeufe/*.txt)" >&2; exit 2; }
done

sh "$LABOR/hole.sh" "$CACHE"
mkdir -p "$AUS"

# Zweite Platte: Paketquellen, Pruefhelfer und das Skript aus diesem Stand.
hdb="$AUS/hdb"
rm -rf "$hdb"
mkdir -p "$hdb/skript" "$hdb/werkzeug"
cp -R "$CACHE/repo" "$hdb/"
cp "$LABOR/werkzeug/"*.sh "$hdb/werkzeug/"
cp "$SKRIPT" "$EINRICHT" "$HOTPLUG91" "$hdb/skript/"
# einrichtung-weg fuehrt das ECHTE Go-Programm der Einrichtungsseite im
# Emulator aus: fuer das 32-Bit-OpenWrt (x86/generic) gebaut, ohne cgo.
case " $LAEUFE " in *" einrichtung-weg "*)
  command -v go >/dev/null 2>&1 || { echo "FEHLER: der Lauf einrichtung-weg braucht das Go-Werkzeug (oder den Lauf weglassen)" >&2; exit 2; }
  echo "== baue einrichtung-probe (GOOS=linux GOARCH=386)"
  (cd "$KERN" && GOOS=linux GOARCH=386 CGO_ENABLED=0 go build -trimpath -o "$hdb/skript/einrichtung-probe" ./cmd/einrichtung-probe)
  ;;
esac
# skripte-update, wartung-vorrang und pflegen: ein alter Stand der Skripte (aus Git) und
# der Lauf des Selbstupdates (cmd/wlan-skripte-probe) fuer das 32-Bit-OpenWrt.
stand_holen() { # stand_holen <git-ref> <verzeichnis unter skript/>
  mkdir -p "$hdb/skript/$2"
  for f in wlan-anschluss.sh einrichtung-wlan.sh; do
    git -C "$HIER" show "$1:edge-light/openwrt/files/usr/libexec/vp-edge-light/$f" >"$hdb/skript/$2/$f" ||
      { echo "FEHLER: $f im Stand $1 nicht lesbar (git fetch --tags?)" >&2; exit 2; }
  done
}
case " $LAEUFE " in *" skripte-update "* | *" wartung-vorrang "* | *" pflegen "*)
  command -v go >/dev/null 2>&1 || { echo "FEHLER: die Laeufe skripte-update, wartung-vorrang und pflegen brauchen das Go-Werkzeug (oder die Laeufe weglassen)" >&2; exit 2; }
  case " $LAEUFE " in *" skripte-update "*) stand_holen "$ALTSTAND" alt ;; esac
  case " $LAEUFE " in *" wartung-vorrang "*) stand_holen "$BOXSTAND" boxstand ;; esac
  case " $LAEUFE " in *" pflegen "*) stand_holen "$PFLEGESTAND" pflegestand ;; esac
  echo "== baue wlan-skripte-probe (GOOS=linux GOARCH=386), alter Stand $ALTSTAND, Stand der Box $BOXSTAND"
  (cd "$KERN" && GOOS=linux GOARCH=386 CGO_ENABLED=0 go build -trimpath -o "$hdb/skript/wlan-skripte-probe" ./cmd/wlan-skripte-probe)
  ;;
esac
(cd "$hdb" && COPYFILE_DISABLE=1 tar --format=ustar --uid 0 --gid 0 --uname root --gname root \
  -cf "$AUS/hdb.tar" repo werkzeug skript 2>/dev/null) ||
  (cd "$hdb" && tar --format=ustar --owner=0 --group=0 -cf "$AUS/hdb.tar" repo werkzeug skript)

kerne="$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 2)"
grenze="${VP_WLAN_LABOR_LAST:-$((kerne * 3 / 2))}"
last() {
  if [ -r /proc/loadavg ]; then cut -d' ' -f1 /proc/loadavg; else sysctl -n vm.loadavg | awk '{print $2}'; fi
}
warte_auf_ruhe() {
  n=0
  while [ "$(last | cut -d. -f1 | cut -d, -f1)" -ge "$grenze" ]; do
    [ "$n" -eq 0 ] && echo "    Last $(last) >= $grenze - warte (der Emulator verliert unter Last die Fristen)"
    n=$((n + 1))
    [ "$n" -le 360 ] || { echo "FEHLER: Last nach 30 min noch ueber $grenze" >&2; exit 1; }
    sleep 5
  done
}

OK=0
FEHLER=0
ABBRUCH=""
for lauf in $LAEUFE; do
  echo
  echo "== $lauf"
  warte_auf_ruhe
  cat "$LABOR/laeufe/basis.txt" "$LABOR/laeufe/aufbau.txt" "$LABOR/laeufe/$lauf.txt" >"$AUS/$lauf.befehle"
  if ! node "$LABOR/boot.mjs" "$CACHE" "$AUS/$lauf.befehle" "$AUS/$lauf.log" "$AUS/hdb.tar" >"$AUS/$lauf.out" 2>&1; then
    ABBRUCH="$ABBRUCH $lauf"
    echo "  ABBRUCH: $(grep ABBRUCH "$AUS/$lauf.out" | head -n 1)"
  fi
  tr -d '\r' <"$AUS/$lauf.log" | grep -E '^(PRUEF (ok|FEHLER)|INFO) ' | sed 's/^PRUEF ok /  ok      /; s/^PRUEF FEHLER /  FEHLER  /; s/^INFO /  info    /' || true
  o="$(tr -d '\r' <"$AUS/$lauf.log" | grep -c '^PRUEF ok ' || true)"
  f="$(tr -d '\r' <"$AUS/$lauf.log" | grep -c '^PRUEF FEHLER ' || true)"
  OK=$((OK + o))
  FEHLER=$((FEHLER + f))
  if [ "$o" -eq 0 ] && case "$lauf" in messung-*) false ;; *) true ;; esac; then
    echo "  FEHLER  keine einzige Pruefung gelaufen"
    FEHLER=$((FEHLER + 1))
  fi
done

echo
echo "== Ergebnis: $OK ok, $FEHLER Fehler${ABBRUCH:+, abgebrochen:$ABBRUCH} - Protokolle in $AUS"
[ "$FEHLER" -eq 0 ] && [ -z "$ABBRUCH" ]
