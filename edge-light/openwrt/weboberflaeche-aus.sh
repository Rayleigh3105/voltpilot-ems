#!/bin/sh
# Die OpenWrt-Weboberflaeche (uhttpd/LuCI) einer Box abschalten. Edge Light
# nutzt sie nicht, sie lauscht aber ab Werk auf allen Adressen an 80 und 443:
# jede Luecke darin waere aus dem Netz an der LAN-Buchse erreichbar.
#
#   edge-light/openwrt/weboberflaeche-aus.sh root@<box>
#   edge-light/openwrt/weboberflaeche-aus.sh root@<tunnel-adresse>   (mit -p 2222
#                              in ~/.ssh/config, sonst VP_SSH_PORT=2222)
#
# Ein Aufruf je Box; install.sh ruft es bei jeder Einrichtung. Es zeigt den
# Stand vorher, schaltet ab, belegt den Stand nachher und nennt den Rueckweg.
# Netz, Firewall, Tunnel und rpcd (die WLAN-Skripte brauchen `ubus call
# iwinfo`) bleiben unberuehrt, nichts startet neu.
#
# Umgebung: VP_SSH_KEY=<datei> (ssh -i), VP_SSH_PORT=<port> (ssh -p).
set -eu

TARGET="${1:?Ziel fehlt, z. B. root@192.168.1.1}"
box_ssh() {
  if [ -n "${VP_SSH_PORT:-}" ]; then set -- -p "$VP_SSH_PORT" "$@"; fi
  if [ -n "${VP_SSH_KEY:-}" ]; then set -- -i "$VP_SSH_KEY" "$@"; fi
  ssh "$@"
}

# enabled=0 ist die Sperre, die haelt: stop und disable allein hebt jedes
# spaetere `uhttpd start` wieder auf, und ein Systemupdate mit Einstellungen
# bringt den Startverweis zurueck (/etc/config/uhttpd behaelt es).
# Ohne lesbare Portliste gilt nichts als belegt: 22 oder 2222 (dropbear) muss
# darin stehen, sonst waere "nichts auf 80/443" auch bei kaputtem netstat wahr.
# shellcheck disable=SC2016 # laeuft auf der Box
box_ssh "$TARGET" 'set -eu
lauscher() {
  l="$(netstat -ltn 2>/dev/null)" && echo "$l" | grep -qE ":(22|2222) " || { echo "unbekannt"; return; }
  echo "$l" | awk "\$4 ~ /:(80|443)\$/ {print \$4}" | tr "\n" " "
}
stand() {
  p="$(lauscher)"
  echo "    $1: uhttpd.main.enabled=$(uci -q get uhttpd.main.enabled || echo "nicht gesetzt"), lauscht auf 80/443: ${p:-nichts}"
}
. /etc/openwrt_release 2>/dev/null || true
if [ ! -x /etc/init.d/uhttpd ]; then
  p="$(lauscher)"
  [ -z "$p" ] || { echo "FEHLER: kein uhttpd auf der Box, aber auf 80/443: $p" >&2; exit 1; }
  echo "--- Weboberflaeche: kein uhttpd auf der Box, nichts abzuschalten"
  exit 0
fi
echo "--- Weboberflaeche abschalten (OpenWrt ${DISTRIB_RELEASE:-unbekannt})"
stand vorher
uci set uhttpd.main.enabled=0
uci commit uhttpd
/etc/init.d/uhttpd stop
/etc/init.d/uhttpd disable
sync
i=0
while [ -n "$(lauscher)" ] && [ "$i" -lt 10 ]; do i=$((i + 1)); sleep 1; done
stand nachher
p="$(lauscher)"
[ -z "$p" ] || { echo "FEHLER: auf 80/443 lauscht noch: $p" >&2; exit 1; }
echo "    Weboberflaeche aus. Rueckweg auf der Box:"
echo "    uci -q delete uhttpd.main.enabled; uci commit uhttpd; /etc/init.d/uhttpd enable; /etc/init.d/uhttpd start"'
