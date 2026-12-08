#!/bin/sh
# WLAN-Anschluss der Box: der Kunde waehlt beim Einrichten "Mit Netzwerkkabel"
# oder "Ueber WLAN" (Entscheide vom 13.11.2026, Konzept vp-edge-light-wlan,
# edge-light/docs/mango.md "Ohne Kabel zum Router"). Gehoert zum
# Betriebssystem, NICHT zu vp-edge-light: das Programm aendert selbst nie die
# Konfiguration (edge-light/docs/boot-und-updates.md). Es ruft das Skript auf
# Knopfdruck auf (Einrichtungsseite), erneuert es und einrichtung-wlan.sh aus
# seinen eingebetteten Kopien (WLAN_STAND unten) und ruft danach bei jedem
# Start einmal `pflegen` - so kommt der WLAN-Weg samt cron, Hotplug-Haken und
# Konfiguration ueber das normale Update auf jede Box im WLAN-Weg, auch auf
# eine von Hand eingerichtete. Am Kabelweg tut pflegen nichts.
#
#   wlan-anschluss.sh scan [--json]       Netze im 2,4-GHz-Band, staerkstes zuerst
#   wlan-anschluss.sh messen <ssid>       Signal dieses Netzes am Platz der Box
#   wlan-anschluss.sh verbinden <ssid>    Passwort als eine Zeile auf stdin
#   wlan-anschluss.sh kabel [--ohne-kabel]  zurueck zum Kabelweg
#   wlan-anschluss.sh status              Zustand
#   wlan-anschluss.sh pflegen             im WLAN-Weg nachziehen, was verbinden
#                                         und install.sh einrichten (Zone,
#                                         Regeln, Relay, Hotplug-Haken, Takt
#                                         des Waechters), ohne das WLAN
#                                         anzufassen; am Kabelweg nichts (ruft
#                                         das Programm bei jedem Start)
#   wlan-anschluss.sh nachziehen          lokale Adresse am Relay = WLAN-Adresse,
#                                         dann wege (ruft der Hotplug-Haken bei
#                                         ifup auf)
#   wlan-anschluss.sh wege                Vorrang der Tunnel vor relayd setzen
#                                         und die eigenen Wege der Box zu den
#                                         Geraeten an der LAN-Buchse ergaenzen
#                                         (dazu jede Minute aus dem Takt von
#                                         einrichtung-wlan.sh)
#
# Ausgabe: eine Zeile je Wert, "schluessel=wert" (scan: eine Zeile je Netz,
# mit --json die Liste von iwinfo). Rueckgabe:
#   0 erledigt            4 Netz nicht gefunden    7 kein Kabel an WAN
#   2 Aufruf falsch       5 Passwort passt nicht   8 Voraussetzung fehlt
#   3 Empfang reicht nicht (messen)  6 keine Adresse vom Router  9 anderer Fehler
#                         75 ein anderer Lauf haelt die Sperre
#
# Der WLAN-Weg (Betriebsart B, Entscheid E1=B):
#   - Die Box meldet sich als WLAN-Client beim Kundenrouter an (vp_wlan, DHCP,
#     metric 20: ein Kabel an WAN bleibt der Standardweg).
#   - relayd verbindet lan und vp_wlan zu einer Pseudo-Bruecke (vp_relay): die
#     Geraete an der LAN-Buchse holen ihre Adressen beim Kundenrouter und stehen
#     im Heimnetz. Der DHCP-Dienst der Box auf lan ist dafuer aus; 10.213.0.1
#     bleibt die Adresse der Box an der LAN-Buchse.
#   - Lokale Adresse am Relay (relayd -L) ist die WLAN-Adresse der Box. Nur mit
#     einer lokalen Adresse legt relayd auch fuer den Verkehr der Box SELBST
#     Wege zu den Geraeten an; ohne sie erreicht Edge Light die Wechselrichter
#     nicht (relayd route.c, lokale Tabelle; im Emulator gemessen). 10.213.0.1
#     ginge zu den Geraeten, aber relayd setzt die Adresse auch als Absender zu
#     jedem anderen gelernten Rechner, etwa dem Router (DNS) - der kennt
#     10.213.0.0/24 nicht. Bekommt die Box im WLAN eine neue Adresse, zieht
#     ein Hotplug-Haken sie nach (nachziehen).
#   - Den Weg der Box zu einem Geraet legt relayd nur an, solange ihm die
#     lokale Adresse gehoert: Der Kernel weist einen Weg mit fremdem Absender
#     ab ("Invalid prefsrc address"), relayd liest die Antwort nicht und legt
#     fuer ein Geraet, das es schon kennt, nie neu an. relayd startet aber
#     auch, bevor DHCP die WLAN-Adresse gibt (Netz-Neustart wie beim Booten,
#     ifup vp_wlan; im Emulator gemessen), und lernt die Geraete sofort. Dann
#     fehlt der Weg der Box dauerhaft, waehrend die Weiterleitung fuer das
#     Heimnetz steht - Box 10.10.16.5 am 24.11.2026: "Host is unreachable".
#     wege ergaenzt genau die Wege, die relayd selbst angelegt haette; der
#     Hotplug-Haken ruft es bei jedem ifup, der Takt jede Minute.
#   - Die lokale Tabelle von relayd gilt fuer ALLEN eigenen Verkehr der Box
#     (Regel "iif lo", Prioritaet 2, vor der Haupttabelle), und sobald relayd
#     den Router aus einer DHCP-Antwort kennt, steht darin ein Standardweg zu
#     ihm. Der schlaegt jeden Weg der Haupttabelle, auch den Wartungstunnel
#     (10.10.32.0/24 ueber wg_wartung). wege gibt deshalb jedem Netz, das ein
#     WireGuard-Tunnel der Box fuehrt, Vorrang (siehe "Vorrang der Tunnel").
#   - Das Funkmodul der Mango kann nur einen Kanal; nur 2,4 GHz.
#
# Schutz im Heimnetz (Konzept, Abschnitt 6.3):
#   - eigene Firewall-Zone "heimnetz" fuer vp_wlan, nicht die Zone lan der
#     ueblichen relayd-Anleitung (die oeffnet die Box samt Web-App ohne
#     Anmeldung) und nicht wan (die maskiert; mit NAT stuenden die Geraete nicht
#     mehr mit eigener Adresse im Heimnetz).
#   - Eingang zu wie bei wan; offen nur DHCP-Antworten, Ping und OCPP fuer die
#     Ladesaeule (Port wie firewall.vp_ocpp, Vorgabe 8887). SSH, LuCI, die
#     Web-App 8484 und der lokale Bus 1883 sind aus dem Heimnetz zu.
#   - Weiterleitung lan <-> heimnetz offen (das ist B), ausser zu den Leseports
#     der Box (TCP 502 Huawei-Dongle, 4196 Waveshare): sonst nimmt ein anderes
#     Geraet im Haus der Box den einen Leseplatz weg.
#
# Regeln:
#   - verbinden prueft das WLAN erst allein (Anmeldung, Adresse vom Router) und
#     stellt die LAN-Seite erst danach um. Scheitert etwas, kommt die vorige
#     Konfiguration zurueck: ein falsches Passwort laesst keinen Client zurueck,
#     der endlos sucht (und damit jeden Access Point auf dem Funkmodul
#     abschaltet, wpa_supplicant.uc in OpenWrt 25.12).
#   - Ein ausgeschaltetes Funkmodul (radio0.disabled=1: von Hand oder ab Werk
#     in aelteren OpenWrt) schaltet verbinden nur fuer den Client ein:
#     jedes andere WLAN darauf bekommt disabled=1, sonst startete etwa das
#     offene WLAN "OpenWrt" im lan mit. OpenWrt 25.12 legt das Funkmodul an
#     und dieses WLAN aus (default_radio0.disabled=1); das bleibt so.
#   - kabel verweigert, solange WAN keine Verbindung hat (--ohne-kabel
#     erzwingt es): ueber die Fernwartung soll sich niemand die Box abschiessen.
#   - Geraete an der LAN-Buchse holen ihre neue Adresse beim naechsten
#     DHCP-Lauf; sofort nur nach einem Neustart oder wenn ihr Kabel kurz
#     gezogen wird.
#   - Das Passwort erscheint nie in der Prozessliste und nie im Protokoll; es
#     steht wie jedes WLAN-Passwort von OpenWrt in /etc/config/wireless.
#   - Alle Abschnitte heissen vp_*: ein erneuter Lauf ersetzt sie, statt neue
#     anzulegen, und fremde Eintraege (etwa ein Access Point) bleiben.
#   - pflegen fasst das WLAN selbst (wireless: Name, Passwort, Funkmodul) und
#     den Wartungstunnel nie an und startet weder WLAN noch Netz neu. In
#     network ergaenzt es nur Fehlendes (wirkt beim naechsten Neuladen des
#     Netzes) und meldet abweichende Werte, statt sie zu ueberschreiben. Zone und Regeln
#     (firewall) und den DHCP der Box (dhcp) stellt es auf den Stand von
#     verbinden und laedt Firewall bzw. dnsmasq nur dann neu (fw4 tauscht die
#     Regeln in einem Schritt, bestehende Verbindungen bleiben); cron startet
#     es nur neu, wenn sich die Zeile des Waechters aendert. Es schreibt nur,
#     was abweicht: ein zweiter Lauf schreibt nichts.
set -u

# Stand der WLAN-Skripte (dieses und einrichtung-wlan.sh). Das bestaetigte
# Programm bringt beide eingebettet mit und spielt sie ein, wenn sein Stand
# NEUER ist (edge-app/core/internal/wlanstand); kein Stand = 0. Wer eines der
# beiden Skripte aendert, erhoeht ihn und schreibt wlanstand/stand-verlauf
# fort - der Test des Pakets erzwingt das, sonst erreicht die Aenderung keine
# Box im Feld.
WLAN_STAND=3

BEFEHL="${1:-}"
RADIO="${VP_WLAN_RADIO:-radio0}"
SCHWELLE="${VP_WLAN_SCHWELLE:--70}"         # dBm, gemessen mit der Box (Konzept 4.2)
WARTE="${VP_WLAN_WARTE:-60}"                # Sekunden fuer Anmeldung und Adresse
MESSUNGEN="${VP_WLAN_MESSUNGEN:-3}"         # Scans je Messung, gewertet wird der mittlere
SPERRE="${VP_WLAN_SPERRE:-/var/lock/vp-wlan-anschluss}"
SICHERUNG="${VP_WLAN_SICHERUNG:-/tmp/vp-wlan-anschluss}"
HOTPLUG="${VP_WLAN_HOTPLUG:-/etc/hotplug.d/iface/90-vp-wlan-anschluss}"
HOTPLUG_EINRICHT="${VP_WLAN_HOTPLUG_EINRICHT:-/etc/hotplug.d/iface/91-vp-einrichtung}"
CRONTAB="${VP_WLAN_CRONTAB:-/etc/crontabs/root}"
SELBST="$(readlink -f "$0" 2>/dev/null || echo "$0")"
EINRICHT="$(dirname "$SELBST")/einrichtung-wlan.sh" # der Waechter liegt daneben (install.sh)
LESEPORTS="502 4196"
NETZ_DER_BOX="10.213.0."                    # die Werkstatt stellt lan auf 10.213.0.1/24
ZONE="heimnetz"
TAB="$(printf '\t')"

melde() { logger -t vp-wlan-anschluss "$*"; }
ganzzahl() { case "$1" in "" | *[!0-9-]*) return 1 ;; esac; }
ende() { # ende <rueckgabe> <ergebnis> <meldung>
  echo "ergebnis=$2"
  echo "meldung=$3"
  melde "$2: $3"
  exit "$1"
}

# mit_sperre <befehl ...>: aendern darf immer nur ein Lauf. Rueckgabe 75, wenn
# die Sperre nach 30 s nicht frei ist.
mit_sperre() {
  mkdir -p "${SPERRE%/*}" 2>/dev/null
  (
    n=0
    until flock -n 9; do
      n=$((n + 1))
      [ "$n" -le 30 ] || exit 75
      sleep 1
    done
    "$@"
  ) 9>"$SPERRE"
}

# ---- Scan ------------------------------------------------------------------

scan_json() { ubus call iwinfo scan "{\"device\":\"$RADIO\"}" 2>/dev/null; }

# verschluesselung <json> <index>: was das Netz anbietet, als UCI-Wert (none,
# psk, psk2, psk-mixed, sae, sae-mixed) oder "nicht_unterstuetzt" (Enterprise,
# WEP, OWE). Nur zur Anzeige verlaesslich, solange auf dem Funkmodul kein
# Client laeuft: dann meldet iwinfo jedes Netz mit psk und sae (im Emulator
# gemessen); verbinden stellt deshalb selbst WPA2/WPA3 ein (client_verschluesselung).
verschluesselung() {
  an="$(jsonfilter -s "$1" -e "@.results[$2].encryption.enabled" 2>/dev/null)"
  [ "$an" = "true" ] || { echo none; return; }
  wpa=" $(jsonfilter -s "$1" -e "@.results[$2].encryption.wpa[*]" 2>/dev/null | tr '\n' ' ')"
  auth=" $(jsonfilter -s "$1" -e "@.results[$2].encryption.authentication[*]" 2>/dev/null | tr '\n' ' ')"
  case "$auth" in
    *" 802.1x "* | *" owe "*) echo nicht_unterstuetzt; return ;;
  esac
  psk=nein
  sae=nein
  case "$auth" in *" psk "*) psk=ja ;; esac
  case "$auth" in *" sae "*) sae=ja ;; esac
  case "$psk$sae" in
    jaja) echo sae-mixed ;;
    neinja) echo sae ;;
    janein)
      w1=nein
      w2=nein
      case "$wpa" in *" 1 "*) w1=ja ;; esac
      case "$wpa" in *" 2 "*) w2=ja ;; esac
      case "$w1$w2" in
        jaja) echo psk-mixed ;;
        neinja) echo psk2 ;;
        janein) echo psk ;;
        *) echo nicht_unterstuetzt ;;
      esac
      ;;
    *) echo nicht_unterstuetzt ;; # WEP und Unbekanntes
  esac
}

# netze <json>: eine Zeile je Netz "<signal>TAB<kanal>TAB<verschluesselung>TAB<ssid>",
# staerkstes zuerst, je Name nur das staerkste; versteckte Netze fehlen.
netze() {
  i=0
  while ssid="$(jsonfilter -s "$1" -e "@.results[$i].ssid" 2>/dev/null)" ||
    [ -n "$(jsonfilter -s "$1" -e "@.results[$i].bssid" 2>/dev/null)" ]; do
    if [ -n "$ssid" ]; then
      sig="$(jsonfilter -s "$1" -e "@.results[$i].signal" 2>/dev/null)"
      kan="$(jsonfilter -s "$1" -e "@.results[$i].channel" 2>/dev/null)"
      ganzzahl "$sig" && printf '%s\t%s\t%s\t%s\n' "$sig" "${kan:-?}" "$(verschluesselung "$1" "$i")" "$ssid"
    fi
    i=$((i + 1))
  done | sort -t "$TAB" -k1,1nr | awk -F "$TAB" '!gesehen[$4]++'
}

befehl_scan() {
  json="$(scan_json)"
  [ -n "$json" ] || ende 8 kein_scan "Funkmodul $RADIO liefert keinen Scan (ubus iwinfo)"
  if [ "${1:-}" = "--json" ]; then
    printf '%s\n' "$json"
    return 0
  fi
  netze "$json" | while IFS="$TAB" read -r sig kan enc ssid; do
    printf 'signal=%s kanal=%s verschluesselung=%s ssid=%s\n' "$sig" "$kan" "$enc" "$ssid"
  done
}

# messung <ssid>: "<signal>TAB<kanal>TAB<verschluesselung>" - als Signal der
# mittlere Wert aus MESSUNGEN Scans; leer, wenn kein Scan das Netz sah.
messung() {
  werte=""
  rest=""
  n=0
  while [ "$n" -lt "$MESSUNGEN" ]; do
    [ "$n" -eq 0 ] || sleep 2
    z="$(netze "$(scan_json)" | awk -F "$TAB" -v s="$1" '$4 == s { print $1 "\t" $2 "\t" $3; exit }')"
    if [ -n "$z" ]; then
      werte="$werte${z%%"$TAB"*}
"
      rest="${z#*"$TAB"}"
    fi
    n=$((n + 1))
  done
  [ -n "$rest" ] || return 0
  mitte="$(printf '%s' "$werte" | sort -n | awk '{ w[NR] = $1 } END { print w[int((NR + 1) / 2)] }')"
  printf '%s\t%s\n' "$mitte" "$rest"
}

# client_verschluesselung <angebot>: was der Client der Box einstellt. Fuer
# jedes WPA2- oder WPA3-Netz "sae-mixed": wpa_supplicant nimmt dann WPA3, wo
# der Router es kann, sonst WPA2 - unabhaengig davon, was der Scan meldet.
# Nur reine WPA1-Router brauchen psk-mixed.
client_verschluesselung() {
  case "$1" in
    none | nicht_unterstuetzt) echo "$1" ;;
    psk) echo psk-mixed ;;
    *) echo sae-mixed ;;
  esac
}

urteil() { # urteil <signal>
  if [ "$1" -ge "$SCHWELLE" ]; then echo reicht; else echo reicht_nicht; fi
}

befehl_messen() {
  ssid="${1:-}"
  [ -n "$ssid" ] || { echo "messen <ssid>" >&2; exit 2; }
  m="$(messung "$ssid")"
  [ -n "$m" ] || ende 4 nicht_gefunden "Netz \"$ssid\" ist im 2,4-GHz-Band nicht zu sehen"
  sig="${m%%"$TAB"*}"
  rest="${m#*"$TAB"}"
  u="$(urteil "$sig")"
  echo "ssid=$ssid"
  echo "signal=$sig"
  echo "schwelle=$SCHWELLE"
  echo "urteil=$u"
  echo "kanal=${rest%%"$TAB"*}"
  echo "verschluesselung=${rest#*"$TAB"}"
  [ "$u" = reicht ] || exit 3
}

# ---- Zustand ---------------------------------------------------------------

wlan_schnittstelle() { # Name der Client-Schnittstelle (phy0-sta0), sonst leer
  ubus call network.wireless status 2>/dev/null |
    jsonfilter -e "@.$RADIO.interfaces[@.section='vp_wlan'].ifname" 2>/dev/null
}
adresse_von() { ifstatus "$1" 2>/dev/null | jsonfilter -e '@["ipv4-address"][0].address' 2>/dev/null; }
router_von() { ifstatus "$1" 2>/dev/null | jsonfilter -e '@.route[@.target="0.0.0.0"].nexthop' 2>/dev/null | head -n 1; }
oben() { ifstatus "$1" 2>/dev/null | jsonfilter -e '@.up' 2>/dev/null | grep -qx true; }
ist_an() { case "$1" in 1 | yes | on | true | enabled) return 0 ;; esac; return 1; }
funkmodul_aus() { ist_an "$(uci -q get "wireless.$RADIO.disabled")"; }
# wlans_auf_funkmodul: Abschnitte aller WLANs auf RADIO (default_radio0,
# cfg033579, ...; -X: Namen ohne Klammern, die die Shell als Muster laese)
wlans_auf_funkmodul() {
  uci -q -X show wireless | sed -n "s/^wireless\.\([^.=]*\)\.device='$RADIO'\$/\1/p"
}

# wpa_zustand <schnittstelle>: COMPLETED, SCANNING, ... (wpa_supplicant ueber ubus)
wpa_zustand() {
  phy="$(cat "/sys/class/net/$1/phy80211/name" 2>/dev/null)"
  [ -n "$phy" ] || return 0
  ubus call wpa_supplicant phy_status "{\"phy\":\"$phy\"}" 2>/dev/null | jsonfilter -e '@.state' 2>/dev/null
}
signal_jetzt() { iwinfo "$1" info 2>/dev/null | sed -n 's/.*Signal: \(-[0-9]*\) dBm.*/\1/p' | head -n 1; }
kanal_jetzt() { iwinfo "$1" info 2>/dev/null | sed -n 's/.*Channel: \([0-9]*\).*/\1/p' | head -n 1; }

# passwort_abgelehnt <schnittstelle>: meldete wpa_supplicant seit dem
# Merkzeichen MARKE (dieser Lauf) einen falschen Schluessel? Gelesen wird nur
# das Ende des Protokollspeichers (zwei Leser des ganzen Speichers lassen logd
# neu starten, schluessel-holen.sh).
MARKE=""
passwort_abgelehnt() {
  logread -l 300 2>/dev/null | awk -v m="$MARKE" -v i="$1: " '
    index($0, m) { f = 1; next }
    f && index($0, i) && (index($0, "reason=WRONG_KEY") || index($0, "pre-shared key may be incorrect")) { ja = 1 }
    END { exit ja ? 0 : 1 }'
}

befehl_status() {
  ifn="$(wlan_schnittstelle)"
  if [ -n "$(uci -q get network.vp_relay)" ]; then
    modus=wlan
  elif oben wan; then
    modus=kabel
  else
    modus=keins
  fi
  echo "modus=$modus"
  if funkmodul_aus; then echo "funkmodul=aus"; else echo "funkmodul=an"; fi
  echo "wlan_ssid=$(uci -q get wireless.vp_wlan.ssid)"
  echo "wlan_schnittstelle=$ifn"
  if [ -n "$ifn" ]; then
    echo "wlan_zustand=$(wpa_zustand "$ifn")"
    echo "wlan_signal=$(signal_jetzt "$ifn")"
    echo "wlan_kanal=$(kanal_jetzt "$ifn")"
  else
    echo "wlan_zustand="
    echo "wlan_signal="
    echo "wlan_kanal="
  fi
  echo "wlan_adresse=$(adresse_von vp_wlan)"
  echo "router=$(router_von vp_wlan)"
  echo "schwelle=$SCHWELLE"
  if pidof relayd >/dev/null 2>&1; then echo "relay=an"; else echo "relay=aus"; fi
  echo "relay_adresse=$(uci -q get network.vp_relay.ipaddr)"
  # Rechner, die relayd kennt, denen aber der eigene Weg der Box fehlt (behebt
  # wege; leer: keiner fehlt oder kein Relay mit lokaler Adresse)
  wege_lage
  # shellcheck disable=SC2086 # ANDERE ist eine Liste von Tabellen
  if [ -n "$T0" ]; then
    echo "wege_fehlen=$(fehlende_wege "$LOKAL" "$T0" $ANDERE | cut -d' ' -f1 | tr '\n' ' ' | sed 's/ $//')"
  else
    echo "wege_fehlen="
  fi
  # Netze der Tunnel: ueber welche Schnittstelle der Weg der Box geht (etwa
  # 10.10.32.0/24@wg_wartung; ohne Vorrang stuende im WLAN-Weg dort die
  # WLAN-Schnittstelle) und, im WLAN-Weg, welchen die Regel mit Vorrang fehlt
  tw=""
  tf=""
  for n in $(tunnel_netze); do
    tw="$tw $n@$(ip -4 route get "${n%/*}" 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -n 1)"
    [ "$modus" != wlan ] || vorrang_da "$n" || tf="$tf $n"
  done
  echo "tunnel_wege=${tw# }"
  echo "tunnel_vorrang_fehlt=${tf# }"
  if [ "$(uci -q get dhcp.lan.ignore)" = 1 ]; then echo "lan_dhcp=aus"; else echo "lan_dhcp=an"; fi
  if [ -n "$(uci -q get firewall.vp_heimnetz)" ]; then echo "zone_$ZONE=ja"; else echo "zone_$ZONE=nein"; fi
  if oben wan; then echo "kabel=ja"; else echo "kabel=nein"; fi
  echo "standardweg=$(ip -4 route show default 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -n 1)"
}

# ---- Konfiguration ---------------------------------------------------------

sichern() {
  rm -rf "$SICHERUNG"
  mkdir -p "$SICHERUNG"
  for d in wireless network firewall dhcp; do cp "/etc/config/$d" "$SICHERUNG/$d"; done
}
zurueck() { # die gesicherte Konfiguration wiederherstellen und anwenden
  for d in wireless network firewall dhcp; do
    [ -f "$SICHERUNG/$d" ] && cp "$SICHERUNG/$d" "/etc/config/$d"
  done
  anwenden
}
anwenden() {
  /etc/init.d/network reload >/dev/null 2>&1
  /etc/init.d/dnsmasq restart >/dev/null 2>&1
  /etc/init.d/firewall reload >/dev/null 2>&1
  /etc/init.d/relayd restart >/dev/null 2>&1
}

# Alles, was dieses Skript anlegt; fremde Eintraege bleiben. Hotplug-Haken 91
# und die cron-Zeile des Waechters bleiben ebenfalls: die gehoeren auch am
# Kabelweg zur Box (install.sh).
abbauen() {
  for s in wireless.vp_wlan network.vp_wlan network.vp_relay \
    firewall.vp_heimnetz firewall.vp_heim_dhcp firewall.vp_heim_ping firewall.vp_heim_ocpp \
    firewall.vp_heim_lesen firewall.vp_lan_heim firewall.vp_heim_lan; do
    uci -q delete "$s"
  done
  uci -q delete dhcp.lan.ignore
  rm -f "$HOTPLUG"
}

# ---- Sollzustand des WLAN-Wegs (verbinden legt an, pflegen zieht nach) -----
#
# Die soll-Helfer setzen nur, was abweicht, und merken in GEAENDERT, welche
# Konfiguration sich aendert: so schreibt pflegen nur bei einer Abweichung, und
# verbinden und pflegen ergeben dieselben Abschnitte. Steht eine Konfiguration
# in SCHONEN (pflegen: network), ergaenzen sie dort nur Fehlendes und merken
# einen abweichenden Wert in ABWEICHUNG, statt ihn zu ueberschreiben.
GEAENDERT=""
ABWEICHUNG=""
SCHONEN=""
geaendert() { case " $GEAENDERT " in *" $1 "*) ;; *) GEAENDERT="${GEAENDERT:+$GEAENDERT }$1" ;; esac; }
abweichend() { case " $ABWEICHUNG " in *" $1 "*) ;; *) ABWEICHUNG="${ABWEICHUNG:+$ABWEICHUNG }$1" ;; esac; }
geschont() { # geschont <config.abschnitt[.option]>: vorhanden und zu schonen?
  case " $SCHONEN " in *" ${1%%.*} "*) uci -q get "$1" >/dev/null && abweichend "$1" ;; *) return 1 ;; esac
}
soll() { # soll <config.abschnitt.option> <wert>
  [ "$(uci -q get "$1")" = "$2" ] && uci -q get "$1" >/dev/null && return 0
  geschont "$1" && return 0
  uci set "$1=$2"
  geaendert "${1%%.*}"
}
soll_abschnitt() { # soll_abschnitt <config.abschnitt> <typ>
  [ "$(uci -q get "$1")" = "$2" ] && return 0
  geschont "$1" && return 0
  uci -q delete "$1"
  uci set "$1=$2"
  geaendert "${1%%.*}"
}
soll_liste() { # soll_liste <config.abschnitt.option> <wert ...>
  s_pfad="$1"
  shift
  [ "$(uci -q get "$s_pfad")" = "$*" ] && return 0
  geschont "$s_pfad" && return 0
  uci -q delete "$s_pfad"
  for s_wert in "$@"; do uci add_list "$s_pfad=$s_wert"; done
  geaendert "${s_pfad%%.*}"
}
soll_ohne() { # soll_ohne <config.abschnitt.option>: die Option fehlt
  uci -q get "$1" >/dev/null || return 0
  geschont "$1" && return 0
  uci -q delete "$1"
  geaendert "${1%%.*}"
}
regel_soll() { # regel_soll <name> <von> <nach> <proto> <ports> <ziel> <titel>
  soll_abschnitt "firewall.$1" rule
  soll "firewall.$1.name" "$7"
  soll "firewall.$1.src" "$2"
  if [ -n "$3" ]; then soll "firewall.$1.dest" "$3"; else soll_ohne "firewall.$1.dest"; fi
  soll "firewall.$1.proto" "$4"
  if [ -n "$5" ]; then soll "firewall.$1.dest_port" "$5"; else soll_ohne "firewall.$1.dest_port"; fi
  soll "firewall.$1.target" "$6"
}
# datei_soll <pfad>: stdin ist der Sollinhalt. Geschrieben (.neu, dann mv)
# wird nur bei anderem Inhalt; Rueckgabe 0 = geschrieben, 1 = war schon so,
# 2 = Schreiben scheiterte.
datei_soll() {
  d_tmp="/tmp/vp-wlan-soll.$$"
  cat >"$d_tmp"
  if cmp -s "$d_tmp" "$1"; then
    rm -f "$d_tmp"
    return 1
  fi
  mkdir -p "$(dirname "$1")" && cp "$d_tmp" "$1.neu" && mv -f "$1.neu" "$1"
  d_rc=$?
  rm -f "$d_tmp" "$1.neu"
  [ "$d_rc" -eq 0 ] || return 2
  return 0
}

# client_soll: die Client-Schnittstelle vp_wlan und die Zone heimnetz (Schritt
# 1 von verbinden; die LAN-Seite bleibt dabei, wie sie ist). Das WLAN selbst
# (wireless.vp_wlan: Name, Passwort; das Funkmodul) richtet nur verbinden ein.
client_soll() {
  soll_abschnitt network.vp_wlan interface
  soll network.vp_wlan.proto dhcp
  soll network.vp_wlan.metric 20
  # force_link: Faellt das Kunden-WLAN aus, nimmt netifd die Schnittstelle
  # sonst herunter (link connectivity loss), udhcpc gibt die Adresse frei -
  # und die relayd-Wege zu den Geraeten behalten genau diese Adresse als
  # Absender: die Box erreicht ihre eigenen Geraete nicht mehr (gemessen,
  # Lauf stoerfaelle, PR #1851). Mit force_link bleiben Adresse und Lease
  # stehen: die relayd-Wege tragen durch den Ausfall (Edge Light liest alle
  # paar Sekunden, relayd kennt die Geraete deshalb immer), und die Rueckkehr
  # desselben Routers braucht kein neues DHCP (gemessen, Lauf routerausfall).
  # In den Einrichtungs-Fenstern, wenn der Client aus ist, traegt der Notweg
  # des Waechters (einrichtung-wlan.sh). Der Preis: nach einem Routertausch
  # (gleicher Name, neues Netz) haelt udhcpc die alte Adresse bis zur
  # Verlaengerung - dafuer stoesst der Waechter eine frische an, wenn Router
  # und Internet trotz Anmeldung nicht antworten. Laeuft die Lease waehrend
  # eines langen Ausfalls ab, endet der Schutz (die Geraete verlieren ihre
  # Adressen dann ebenso).
  soll network.vp_wlan.force_link 1
  soll_abschnitt firewall.vp_heimnetz zone
  soll firewall.vp_heimnetz.name "$ZONE"
  soll firewall.vp_heimnetz.input REJECT
  soll firewall.vp_heimnetz.output ACCEPT
  soll firewall.vp_heimnetz.forward REJECT
  soll_liste firewall.vp_heimnetz.network vp_wlan
  regel_soll vp_heim_dhcp "$ZONE" "" udp 68 ACCEPT "VoltPilot WLAN: DHCP-Antworten"
  soll firewall.vp_heim_dhcp.family ipv4
  regel_soll vp_heim_ping "$ZONE" "" icmp "" ACCEPT "VoltPilot WLAN: Ping"
  soll firewall.vp_heim_ping.icmp_type echo-request
  soll firewall.vp_heim_ping.family ipv4
  ocpp="$(uci -q get firewall.vp_ocpp.dest_port)"
  regel_soll vp_heim_ocpp "$ZONE" "" tcp "${ocpp:-8887}" ACCEPT "VoltPilot WLAN: OCPP (Ladesaeule im Heimnetz)"
}

# lan_soll: die LAN-Seite (Schritt 2 von verbinden) - Relay, DHCP der Box aus,
# Weiterleitung ins Heimnetz ohne die Leseports. Die lokale Adresse am Relay
# setzen verbinden und nachziehen.
lan_soll() {
  soll_abschnitt network.vp_relay interface
  soll network.vp_relay.proto relay
  soll_liste network.vp_relay.network lan vp_wlan
  soll dhcp.lan.ignore 1
  soll_abschnitt firewall.vp_lan_heim forwarding
  soll firewall.vp_lan_heim.src lan
  soll firewall.vp_lan_heim.dest "$ZONE"
  soll_abschnitt firewall.vp_heim_lan forwarding
  soll firewall.vp_heim_lan.src "$ZONE"
  soll firewall.vp_heim_lan.dest lan
  regel_soll vp_heim_lesen "$ZONE" lan tcp "$LESEPORTS" REJECT "VoltPilot WLAN: Leseports der Box nicht aus dem Heimnetz"
}

# Schritt 1: nur der WLAN-Client und die Zone; die LAN-Seite bleibt, wie sie ist.
wlan_eintragen() { # wlan_eintragen <ssid> <verschluesselung> <passwort>
  if funkmodul_aus; then
    for s in $(wlans_auf_funkmodul); do
      [ "$s" = vp_wlan ] || uci set "wireless.$s.disabled=1"
    done
    uci set "wireless.$RADIO.disabled=0"
  fi
  uci set "wireless.$RADIO.country=DE"
  uci -q delete wireless.vp_wlan
  uci set wireless.vp_wlan=wifi-iface
  uci set "wireless.vp_wlan.device=$RADIO"
  uci set wireless.vp_wlan.mode=sta
  uci set wireless.vp_wlan.network=vp_wlan
  uci set "wireless.vp_wlan.ssid=$1"
  uci set "wireless.vp_wlan.encryption=$2"
  if [ "$2" = none ]; then uci -q delete wireless.vp_wlan.key; else uci set "wireless.vp_wlan.key=$3"; fi
  # frisch angelegt, damit keine fremde Option eines frueheren Abschnitts bleibt
  for s in network.vp_wlan firewall.vp_heimnetz firewall.vp_heim_dhcp firewall.vp_heim_ping firewall.vp_heim_ocpp; do
    uci -q delete "$s"
  done
  client_soll
  uci commit
}

# Hotplug-Haken: bekommt die Box im WLAN eine neue Adresse, zieht er die
# lokale Adresse am Relay nach und ergaenzt die eigenen Wege der Box (beides
# in nachziehen: auch ein Haken, den ein aelterer Stand angelegt hat, ruft so
# die neue Fassung). verbinden und pflegen legen ihn an, kabel entfernt ihn.
haken_anschluss() {
  cat <<EOT
# vp-wlan-anschluss: von wlan-anschluss.sh verbinden angelegt, kabel entfernt ihn.
# Neue WLAN-Adresse der Box -> lokale Adresse am Relay (relayd -L) nachziehen,
# danach die eigenen Wege der Box zu den Geraeten ergaenzen (wege).
[ "\$INTERFACE" = vp_wlan ] && { [ "\$ACTION" = ifup ] || [ "\$ACTION" = ifupdate ]; } && $SELBST nachziehen
EOT
}
hotplug_eintragen() { haken_anschluss | datei_soll "$HOTPLUG"; [ $? -ne 2 ]; }

# Der Hotplug-Haken des Einrichtungs-WLANs, byte-gleich mit
# edge-light/openwrt/files/etc/hotplug.d/iface/91-vp-einrichtung (den legt
# install.sh auf jede Box; der Test von internal/wlanstand haelt beide gleich).
# pflegen legt ihn im WLAN-Weg an, wenn er fehlt oder abweicht.
haken_einrichtung() {
  cat <<'EOT'
# vp-einrichtung: fest installiert (install.sh). Das Kunden-WLAN hat wieder
# eine Adresse - der Notweg des Einrichtungs-WLANs (letzte WLAN-Adresse auf
# br-lan, einrichtung-wlan.sh) ist dann sofort zu raeumen, nicht erst beim
# naechsten Takt: sonst traegt eine Minute lang dieselbe Adresse auf zwei
# Schnittstellen. Ohne aktiven Notweg tut nachlauf nichts.
[ "$INTERFACE" = vp_wlan ] && { [ "$ACTION" = ifup ] || [ "$ACTION" = ifupdate ]; } &&
  /usr/libexec/vp-edge-light/einrichtung-wlan.sh nachlauf
EOT
}

# Der Takt des Waechters (einrichtung-wlan.sh): eine MARKIERTE Zeile, wie
# install.sh sie anlegt (der Test von internal/wlanstand haelt beide gleich).
# Er ergaenzt jede Minute die Wege der Box (wege), raeumt den Notweg und
# oeffnet bei einem Ausfall das Einrichtungs-WLAN.
TAKT_ZEILE="* * * * * $EINRICHT takt # vp-einrichtung-wlan"
takt_soll() { # 0 = crontab geschrieben, 1 = war schon so, 2 = Fehler
  [ "$(grep -c 'vp-einrichtung-wlan$' "$CRONTAB" 2>/dev/null)" = 1 ] && grep -qxF "$TAKT_ZEILE" "$CRONTAB" && return 1
  t_tmp="/tmp/vp-wlan-crontab.$$"
  { grep -v 'vp-einrichtung-wlan$' "$CRONTAB" 2>/dev/null; echo "$TAKT_ZEILE"; } >"$t_tmp"
  # wie install.sh: in die bestehende Datei (Rechte und Eigentuemer bleiben)
  mkdir -p "$(dirname "$CRONTAB")" && cat "$t_tmp" >"$CRONTAB"
  t_rc=$?
  rm -f "$t_tmp"
  [ "$t_rc" -eq 0 ] || return 2
  return 0
}

befehl_nachziehen() {
  [ -n "$(uci -q get network.vp_relay)" ] || return 0
  adr="$(adresse_von vp_wlan)"
  [ -n "$adr" ] || return 0
  [ "$adr" != "$(uci -q get network.vp_relay.ipaddr)" ] || return 0
  uci set "network.vp_relay.ipaddr=$adr"
  uci commit network
  /etc/init.d/relayd restart >/dev/null 2>&1
  melde "neue WLAN-Adresse $adr: lokale Adresse am Relay nachgezogen"
}

# ---- Vorrang der Tunnel ----------------------------------------------------

# relayd mit lokaler Adresse lenkt ALLEN eigenen Verkehr der Box zuerst in seine
# lokale Tabelle (Regel "iif lo lookup <tabelle>", Prioritaet 2, vor main). Hat
# relayd den Router aus einer DHCP-Antwort gelernt (etwa wenn ein Geraet an der
# LAN-Buchse seine Adresse verlaengert), steht dort ein Standardweg zu ihm
# (gemessen: Lauf einrichtung-weg, Lauf wartung-vorrang: "default via <router>
# dev <wlan> ... table 16800"). Der schlaegt jeden Weg der Haupttabelle, auch
# 10.10.32.0/24 ueber wg_wartung: Der Abholer der Fenster-Schluessel sieht den
# Tunnel als unten und fragt nicht, die Antworten an Techniker und
# Wartungsserver gehen ins WLAN statt in den Tunnel. Handshake und Keepalive
# laufen weiter (die aeusseren Pakete gehen ohnehin ueber das WLAN) - so stand
# es an Box 10.10.16.5 ab dem 07.12.2026, auch nach einem Neustart.
#
# Je Netz, das ein WireGuard-Tunnel der Box fuehrt (allowed_ips eines Peers mit
# route_allowed_ips, wie service-tunnel.sh ihn anlegt), steht deshalb eine Regel
# mit Vorrang vor relayd: "pref 1 to <netz> table main". Sie gilt nur fuer Ziele
# in diesen Netzen; alles andere, auch die Cloud und die aeusseren Pakete des
# Tunnels, nimmt weiter den Weg ueber relayd und das WLAN. Ein Netz /0 bekommt
# keine Regel (sie naehme relayd jeden Weg der Box zu ihren Geraeten). Nur zur
# Laufzeit, nie im Flash: wege setzt sie, und das laeuft bei jedem ifup
# (Hotplug-Haken), jede Minute (Takt des Waechters) und gleich nach dem
# Selbstupdate der Skripte. Am Kabelweg (kein Relay) setzt wege nichts.

# tunnel_netze: die IPv4-Netze der WireGuard-Peers mit route_allowed_ips, eins
# je Zeile (a.b.c.d/n; ohne Laenge /32). Gelesen wird nur, was als Netz passt -
# keine andere Angabe des Tunnels verlaesst diese Funktion.
tunnel_netze() {
  uci -q -X show network 2>/dev/null | awk -v q="'" '
    { i = index($0, "="); k = substr($0, 1, i - 1); v = substr($0, i + 1); n = split(k, t, ".") }
    n == 2 && v ~ /^wireguard_/ { wg[t[2]] = 1; next }
    n == 3 && t[3] == "route_allowed_ips" { gsub(q, "", v); ri[t[2]] = v; next }
    n == 3 && t[3] == "allowed_ips" { ai[t[2]] = v; next }
    END {
      for (s in wg) {
        if (ri[s] != "1" && ri[s] != "yes" && ri[s] != "on" && ri[s] != "true") continue
        m = split(ai[s], w, " ")
        for (j = 1; j <= m; j++) {
          x = w[j]; gsub(q, "", x)
          if (x !~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+(\/[0-9]+)?$/) continue
          if (x !~ /\//) x = x "/32"
          l = substr(x, index(x, "/") + 1) + 0
          if (l < 1 || l > 32) continue
          print x
        }
      }
    }' | sort -u
}
# vorrang_da <netz>: steht die Regel "1: ... to <netz> lookup main"? (/32 zeigt
# ip ohne Laenge)
vorrang_da() {
  ip rule 2>/dev/null | awk -v n="$1" -v k="${1%/32}" '
    $1 == "1:" { t = 0; l = 0
      for (i = 2; i < NF; i++) { if ($i == "to" && ($(i + 1) == n || $(i + 1) == k)) t = 1; if ($i == "lookup" && $(i + 1) == "main") l = 1 }
      if (t && l) f = 1 }
    END { exit f ? 0 : 1 }'
}
# vorrang_setzen: setzt die fehlenden Regeln; nennt die neu gesetzten Netze
vorrang_setzen() {
  for n in $(tunnel_netze); do
    vorrang_da "$n" && continue
    ip rule add pref 1 to "$n" table main 2>/dev/null && echo "$n"
  done
}
# vorrang_weg: nimmt die Regeln wieder heraus (kabel: ohne relayd braucht es
# sie nicht); nennt die entfernten Netze
vorrang_weg() {
  for n in $(tunnel_netze); do
    vorrang_da "$n" || continue
    ip rule del pref 1 to "$n" table main 2>/dev/null && echo "$n"
  done
}

# ---- Eigene Wege der Box zu den Geraeten an der LAN-Buchse -----------------

# relayd legt je gelerntem Rechner Wege in die Tabellen der ANDEREN
# Schnittstellen (dort laufen die weitergeleiteten Pakete) und in seine lokale
# Tabelle ("iif lo", der Verkehr der Box selbst), diesen mit der lokalen
# Adresse als Absender (relayd route.c, rtnl_route_set). Nur dieser Weg kann
# scheitern (siehe oben); wege holt ihn nach - mit derselben Tabelle,
# Schnittstelle, Absender und proto boot, wie relayd ihn anlegt. So loescht
# relayd ihn auch wieder, wenn es den Rechner vergisst. Die Weiterleitung fasst
# wege nicht an.

relayd_adresse() { # die lokale Adresse (-L) des laufenden relayd, sonst leer
  # Kurz nach einem ifup laufen zeitweise mehrere relayd (procd startet ihn je
  # Schnittstellen-Ereignis neu): die erste PID mit -L zaehlt.
  for pid in $(pidof relayd 2>/dev/null); do
    l="$(tr '\0' '\n' <"/proc/$pid/cmdline" 2>/dev/null | awk 'f { print; exit } $0 == "-L" { f = 1 }')"
    [ -z "$l" ] || { echo "$l"; return 0; }
  done
}
# relayd_tabellen: "<schnittstelle> <tabelle>" je Regel von relayd (Prioritaet
# 2, "iif <schnittstelle> lookup <tabelle>"; lo ist die lokale Tabelle)
relayd_tabellen() {
  ip rule 2>/dev/null | sed -n 's/^2:.* iif \([^ ]*\) lookup \([0-9][0-9]*\).*/\1 \2/p'
}
# fehlende_wege <lokale Adresse> <lokale Tabelle> <tabelle ...>: "<ziel>
# <schnittstelle>" je Rechner, den relayd in einer Schnittstellen-Tabelle
# fuehrt, dem in der lokalen Tabelle aber der Weg mit diesem Absender fehlt
fehlende_wege() {
  l="$1"
  t0="$2"
  shift 2
  {
    ip -4 route show table "$t0" 2>/dev/null | sed 's/^/L /'
    for t in "$@"; do ip -4 route show table "$t" 2>/dev/null | sed 's/^/T /'; done
  } | awk -v s="$l" '
    { d = ""; q = ""; via = 0
      for (i = 3; i <= NF; i++) { if ($i == "dev") d = $(i + 1); if ($i == "src") q = $(i + 1); if ($i == "via") via = 1 } }
    $1 == "L" { if (q == s) da[$2 " " d] = 1; next }
    !via && d != "" && $2 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ { kand[$2 " " d] = 1 }
    END { for (k in kand) if (!(k in da)) print k }' | sort
}
# wege_lage: setzt LOKAL, T0 und ANDERE (leer, wenn relayd ohne lokale Adresse
# laeuft oder gar nicht)
wege_lage() {
  LOKAL="$(relayd_adresse)"
  tab="$(relayd_tabellen)"
  T0="$(printf '%s\n' "$tab" | awk '$1 == "lo" { print $2; exit }')"
  ANDERE="$(printf '%s\n' "$tab" | awk -v t="$T0" '$1 != "lo" && $2 != t { print $2 }' | sort -u | tr '\n' ' ')"
  [ -n "$LOKAL" ] && [ -n "$T0" ] || { LOKAL=""; T0=""; ANDERE=""; }
}

befehl_wege() {
  [ -n "$(uci -q get network.vp_relay)" ] || return 0
  # Zuerst der Vorrang der Tunnel: er haengt nicht an relayd und steht so
  # auch, solange relayd (noch) nicht laeuft oder die Adresse fehlt.
  v="$(vorrang_setzen | tr '\n' ' ')"
  [ -z "$v" ] || melde "Vorrang des Tunnels vor relayd gesetzt fuer ${v% } (sonst ginge der Weg der Box dorthin ueber das WLAN)"
  wege_lage
  [ -n "$T0" ] || return 0
  # Gehoert die Adresse der Box gerade nicht, nimmt der Kernel keinen Weg an:
  # dann holt es das naechste ifup (Hotplug) oder der naechste Takt nach.
  ip -4 -o addr show 2>/dev/null | grep -qF " $LOKAL/" || return 0
  # shellcheck disable=SC2086 # ANDERE ist eine Liste von Tabellen
  neu="$(fehlende_wege "$LOKAL" "$T0" $ANDERE | while read -r ziel dev; do
    ip route replace "$ziel" dev "$dev" src "$LOKAL" table "$T0" proto boot scope link 2>/dev/null && echo "$ziel"
  done | tr '\n' ' ')"
  neu="${neu% }"
  echo "ergaenzt=$neu"
  [ -z "$neu" ] || melde "eigener Weg der Box zu $neu ergaenzt (relayd hatte ihn ohne Absender $LOKAL gelernt)"
}

# Schritt 2: LAN-Seite umstellen - Relay mit lokaler Adresse, DHCP der Box aus,
# Weiterleitung ins Heimnetz ohne die Leseports.
relay_eintragen() { # relay_eintragen <WLAN-Adresse der Box = lokale Adresse am Relay>
  for s in network.vp_relay firewall.vp_lan_heim firewall.vp_heim_lan firewall.vp_heim_lesen; do
    uci -q delete "$s"
  done
  lan_soll
  uci set "network.vp_relay.ipaddr=$1"
  uci commit
  hotplug_eintragen
}

# warte_auf_wlan: 0 verbunden mit Adresse, 5 Passwort abgelehnt,
# 6 angemeldet ohne Adresse, 9 nicht angemeldet.
warte_auf_wlan() {
  n=0
  angemeldet=nein
  while [ "$n" -lt "$WARTE" ]; do
    ifn="$(wlan_schnittstelle)"
    if [ -n "$ifn" ]; then
      [ "$(wpa_zustand "$ifn")" != COMPLETED ] || angemeldet=ja
      [ "$angemeldet" = nein ] || [ -z "$(adresse_von vp_wlan)" ] || return 0
      passwort_abgelehnt "$ifn" && return 5
    fi
    sleep 1
    n=$((n + 1))
  done
  [ "$angemeldet" = ja ] && return 6
  return 9
}

befehl_verbinden() {
  ssid="${1:-}"
  [ -n "$ssid" ] || { echo "verbinden <ssid>   (Passwort als eine Zeile auf stdin)" >&2; exit 2; }
  pass=""
  [ -t 0 ] || IFS= read -r pass || true
  # relayd bringt die Werkstatt mit; fehlt es und hat die Box gerade Internet
  # (Einrichtung ueber die Fernwartung, Box noch am Kabel), holt verbinden es.
  command -v relayd >/dev/null 2>&1 || { apk update >/dev/null 2>&1 && apk add relayd >/dev/null 2>&1; } || true
  command -v relayd >/dev/null 2>&1 || ende 8 relayd_fehlt "Paket relayd fehlt und laesst sich ohne Internet nicht holen (apk add relayd)"
  [ -n "$(uci -q get "wireless.$RADIO")" ] || ende 8 kein_funkmodul "kein Funkmodul $RADIO in /etc/config/wireless"
  m="$(messung "$ssid")"
  [ -n "$m" ] || ende 4 nicht_gefunden "Netz \"$ssid\" ist im 2,4-GHz-Band nicht zu sehen"
  enc="$(client_verschluesselung "${m##*"$TAB"}")"
  case "$enc" in
    nicht_unterstuetzt) ende 8 verschluesselung "das Netz nutzt eine Anmeldung, die die Box nicht kann (Enterprise, WEP oder OWE)" ;;
    none) [ -z "$pass" ] || ende 2 passwort_unnoetig "das Netz ist offen; ohne Passwort aufrufen" ;;
    *)
      laenge=${#pass}
      [ "$laenge" -ge 8 ] && [ "$laenge" -le 64 ] || ende 5 passwort_falsch "ein WLAN-Passwort hat 8 bis 63 Zeichen (oder 64 Hex-Zeichen)"
      ;;
  esac
  MARKE="verbinden-$$-$(cut -d. -f1 /proc/uptime)"
  melde "$MARKE: \"$ssid\" ($enc), Signal ${m%%"$TAB"*} dBm"
  sichern
  wlan_eintragen "$ssid" "$enc" "$pass"
  pass=""
  anwenden
  warte_auf_wlan
  r=$?
  if [ "$r" -ne 0 ]; then
    zurueck
    case "$r" in
      5) ende 5 passwort_falsch "\"$ssid\" hat das Passwort abgelehnt; die vorige Einstellung gilt wieder" ;;
      6) ende 6 keine_adresse "bei \"$ssid\" angemeldet, aber keine Adresse vom Router; die vorige Einstellung gilt wieder" ;;
      *) ende 9 nicht_angemeldet "keine Anmeldung bei \"$ssid\" in $WARTE s; die vorige Einstellung gilt wieder" ;;
    esac
  fi
  adr="$(adresse_von vp_wlan)"
  case "$adr" in
    "$NETZ_DER_BOX"*)
      zurueck
      ende 9 netz_kollidiert "das Heimnetz nutzt dasselbe Netz wie die Box (${NETZ_DER_BOX}0/24); die vorige Einstellung gilt wieder"
      ;;
  esac
  relay_eintragen "$adr"
  anwenden
  ifn="$(wlan_schnittstelle)"
  sig="$(signal_jetzt "$ifn")"
  ganzzahl "$sig" || sig="${m%%"$TAB"*}"
  gw="$(router_von vp_wlan)"
  echo "ergebnis=verbunden"
  echo "ssid=$ssid"
  echo "signal=$sig"
  echo "schwelle=$SCHWELLE"
  echo "urteil=$(urteil "$sig")"
  echo "kanal=$(kanal_jetzt "$ifn")"
  echo "wlan_adresse=$adr"
  echo "router=$gw"
  echo "relay_adresse=$(uci -q get network.vp_relay.ipaddr)"
  if [ -n "$gw" ] && ping -c 1 -W 3 "$gw" >/dev/null 2>&1; then echo "router_erreichbar=ja"; else echo "router_erreichbar=nein"; fi
  if ping -c 1 -W 3 1.1.1.1 >/dev/null 2>&1; then echo "internet=ja"; else echo "internet=nein"; fi
  melde "verbunden mit \"$ssid\": $adr, Signal $sig dBm, Relay an"
}

# ---- pflegen ---------------------------------------------------------------
#
# Das Programm ruft pflegen bei jedem Start einmal (internal/wlanstand, nach
# dem Einspielen der Skripte; nie, solange ein neues Programm zur Probe
# laeuft). Nur im WLAN-Weg (verbinden hat wireless.vp_wlan und network.vp_relay
# angelegt) zieht es nach, was verbinden und install.sh einrichten - fuer
# Boxen, die von Hand oder mit einem aelteren Stand eingerichtet wurden -, ohne
# das WLAN anzufassen (siehe Regeln oben). Am Kabelweg aendert es nichts.
#
# Ausgabe:
#   pflegen=wlan | kabelweg | unvollstaendig (Relay ohne WLAN: nichts geaendert)
#   einrichtung_skript=ja | fehlt   fehlt: Takt und Haken 91 bleiben weg (sie
#                       riefen ein fehlendes Skript); das Programm legt den
#                       Waechter aus seiner Kopie an und ruft pflegen erneut
#   geaendert=<firewall dhcp network system haken_anschluss haken_einrichtung
#             takt relayd>                    leer: nichts geschrieben
#   abweichung=<uci-Pfade in network, die anders stehen als bei verbinden;
#              sie bleiben, wie sie sind>
#   ergaenzt=<eigene Wege der Box, wie wege>
befehl_pflegen() {
  if [ -z "$(uci -q get network.vp_relay)" ]; then
    echo "pflegen=kabelweg"
    return 0
  fi
  if [ "$(uci -q get wireless.vp_wlan)" != wifi-iface ]; then
    echo "pflegen=unvollstaendig"
    melde "pflegen: Relay ohne WLAN-Client (wireless.vp_wlan) - nichts geaendert"
    return 0
  fi
  echo "pflegen=wlan"
  GEAENDERT=""
  ABWEICHUNG=""
  SCHONEN="network"
  client_soll
  lan_soll
  SCHONEN=""
  for k in $GEAENDERT; do uci commit "$k"; done
  # network: kein Reload - die Ergaenzung wirkt beim naechsten Neuladen des
  # Netzes (Neustart, Fenster des Waechters, verbinden; in 25.12 laedt auch
  # /sbin/ifup vorher das ganze Netz neu)
  case " $GEAENDERT " in *" firewall "*) /etc/init.d/firewall reload >/dev/null 2>&1 ;; esac
  case " $GEAENDERT " in *" dhcp "*) /etc/init.d/dnsmasq restart >/dev/null 2>&1 ;; esac
  haken_anschluss | datei_soll "$HOTPLUG" && geaendert haken_anschluss
  if [ -f "$EINRICHT" ]; then
    echo "einrichtung_skript=ja"
    haken_einrichtung | datei_soll "$HOTPLUG_EINRICHT" && geaendert haken_einrichtung
    cron_neu=""
    takt_soll && { geaendert takt; cron_neu=ja; }
    # wie install.sh: sonst protokolliert cron jeden Start (60 Zeilen je
    # Stunde); eine schon gesetzte Stufe bleibt
    if [ -z "$(uci -q get 'system.@system[0].cronloglevel')" ]; then
      uci set 'system.@system[0].cronloglevel=9' && uci commit system && { geaendert system; cron_neu=ja; }
    fi
    if [ -n "$cron_neu" ]; then
      /etc/init.d/cron enable >/dev/null 2>&1
      /etc/init.d/cron restart >/dev/null 2>&1
    fi
  else
    echo "einrichtung_skript=fehlt"
  fi
  # relayd beim Booten starten (die Werkstatt und apk add schalten es ein)
  if [ -x /etc/init.d/relayd ] && ! /etc/init.d/relayd enabled; then
    /etc/init.d/relayd enable >/dev/null 2>&1 && geaendert relayd
  fi
  echo "geaendert=$GEAENDERT"
  echo "abweichung=$ABWEICHUNG"
  [ -z "$GEAENDERT" ] || melde "pflegen: nachgezogen: $GEAENDERT (WLAN unveraendert; network wirkt beim naechsten Neuladen des Netzes)"
  [ -z "$ABWEICHUNG" ] || melde "pflegen: anders als bei verbinden, belassen: $ABWEICHUNG"
  befehl_nachziehen
  befehl_wege
}

befehl_kabel() {
  if [ "${1:-}" != "--ohne-kabel" ] && ! oben wan; then
    ende 7 kein_kabel "an WAN kommt keine Verbindung an; erst das Kabel stecken (oder --ohne-kabel)"
  fi
  sichern
  abbauen
  uci commit
  anwenden
  vorrang_weg >/dev/null
  echo "ergebnis=kabel"
  if oben wan; then echo "kabel=ja"; else echo "kabel=nein"; fi
  melde "zurueck auf den Kabelweg: WLAN-Client, Relay und Zone $ZONE entfernt, DHCP der Box an"
}

case "$BEFEHL" in
  scan) befehl_scan "${2:-}" ;;
  messen) befehl_messen "${2:-}" ;;
  status) befehl_status ;;
  pflegen) mit_sperre befehl_pflegen ;;
  verbinden) mit_sperre befehl_verbinden "${2:-}" ;;
  kabel) mit_sperre befehl_kabel "${2:-}" ;;
  # Aus dem Hotplug-Haken: haelt ein anderer Lauf die Sperre, setzt der die
  # Adresse selbst - dann nicht warten. wege laeuft auch dann: es aendert keine
  # Konfiguration, und der Takt des Einrichtungs-WLANs haelt dieselbe Sperre
  # oft genau dann, wenn das WLAN wiederkommt.
  nachziehen)
    (flock -n 9 || exit 0; befehl_nachziehen) 9>"$SPERRE"
    befehl_wege >/dev/null
    ;;
  wege) befehl_wege ;;
  *)
    echo "scan [--json] | messen <ssid> | verbinden <ssid> (Passwort auf stdin) | kabel [--ohne-kabel] | status | pflegen | nachziehen | wege" >&2
    exit 2
    ;;
esac
