#!/bin/sh
# Probe fuer edge-light/openwrt/weboberflaeche-aus.sh gegen ein ECHTES OpenWrt
# (Rootfs mit procd, uhttpd und dropbear als Container, ohne Netz) - ohne Mango.
# "ssh" ist ein Ersatz, der die Befehle per docker exec im Container ausfuehrt.
#
#   edge-light/test/weboberflaeche-probe.sh
#   VPW_SKRIPT=<datei> ...   Gegenprobe mit einem anderen Stand
# shellcheck disable=SC2015,SC2016 # ok/falsch-Zeilen; die Pruefausdruecke werten im Container aus
set -eu

HIER="$(cd "$(dirname "$0")" && pwd -P)"
SKRIPT="${VPW_SKRIPT:-$HIER/../openwrt/weboberflaeche-aus.sh}"
BILD="${VPW_BILD:-openwrt/rootfs:x86-64-25.12.7}"
C="vpweb-$$"
ARBEIT="$(mktemp -d)"
OK=0
FEHLER=0

aufraeumen() { docker rm -f "$C" >/dev/null 2>&1 || true; rm -rf "$ARBEIT"; }
trap aufraeumen EXIT INT TERM

ok() { OK=$((OK + 1)); echo "  ok      $*"; }
falsch() { FEHLER=$((FEHLER + 1)); echo "  FEHLER  $*"; }
schritt() { echo; echo "== $*"; }
x() { docker exec "$C" sh -c "$*"; }
pruefe() { # pruefe <beschreibung> <befehl im container...>
  b="$1"; shift
  if x "$*" >/dev/null 2>&1; then ok "$b"; else falsch "$b"; fi
}
AUS='! netstat -ltn | grep -qE ":(80|443) "'
AN='netstat -ltn | grep -qE ":80 " && netstat -ltn | grep -qE ":443 "'
# Fertig ist der Start erst nach rc.local (S95done, nach uhttpd S50): frueher
# waere "nichts lauscht" auch ohne Sperre wahr. /tmp ist nach jedem Start leer.
bereit() {
  i=0
  until x '[ -e /tmp/gestartet ] && pidof rpcd && netstat -ltn | grep -qE ":22 "' >/dev/null 2>&1 || [ "$i" -ge 180 ]; do
    i=$((i + 1)); sleep 1
  done
  [ "$i" -lt 180 ] || { echo "FEHLER: Container startet nicht zu Ende" >&2; exit 1; }
  sleep 2
}
neustart() { docker restart -t 5 "$C" >/dev/null; bereit; }
lauf() { # lauf <datei fuer die Ausgabe>; liefert den Ausgang des Skripts
  "$SKRIPT" root@box >"$ARBEIT/$1" 2>&1
}

mkdir -p "$ARBEIT/bin"
cat >"$ARBEIT/bin/ssh" <<STELLVERTRETER
#!/bin/sh
shift
exec docker exec -i "$C" sh -c "\$1"
STELLVERTRETER
chmod +x "$ARBEIT/bin/ssh"
PATH="$ARBEIT/bin:$PATH"
export PATH

schritt "0. Ab Werk"
docker run -d --name "$C" --network none "$BILD" /bin/sh -c \
  'printf "touch /tmp/gestartet\nexit 0\n" >/etc/rc.local; exec /sbin/init' >/dev/null
bereit
pruefe "uhttpd lauscht ab Werk auf 80 und 443" "$AN"

schritt "1. Abschalten"
lauf eins && ok "Skript laeuft durch" || falsch "Skript laeuft durch"
sed 's/^/    | /' "$ARBEIT/eins"
grep -q 'vorher: .*lauscht auf 80/443: .*:80' "$ARBEIT/eins" && ok "nennt den Stand vorher" || falsch "nennt den Stand vorher"
grep -q 'nachher: uhttpd.main.enabled=0, lauscht auf 80/443: nichts' "$ARBEIT/eins" && ok "belegt den Stand nachher" || falsch "belegt den Stand nachher"
pruefe "nichts lauscht auf 80/443" "$AUS"
pruefe "dropbear, rpcd und netifd laufen weiter" 'netstat -ltn | grep -qE ":22 " && pidof rpcd netifd'
x '/etc/init.d/uhttpd start; sleep 2' >/dev/null 2>&1 || true
pruefe "bleibt aus, auch nach einem spaeteren start" "$AUS"
lauf zwei && ok "zweiter Aufruf laeuft durch" || falsch "zweiter Aufruf laeuft durch"

schritt "2. Neustart, und wie nach einem sysupgrade mit Einstellungen"
neustart
pruefe "nach dem Neustart aus" "$AUS"
x '/etc/init.d/uhttpd enable'
neustart
pruefe "aus, auch wenn der Startverweis wiederkommt" "$AUS"

schritt "3. Der genannte Rueckweg"
RUECK="$(sed -n '/Rueckweg auf der Box:/{n;s/^ *//;p;}' "$ARBEIT/eins")"
x "$RUECK; sleep 2" >/dev/null 2>&1 || true
pruefe "Rueckweg schaltet 80 und 443 wieder ein" "$AN"

schritt "4. Kein Erfolg ohne Beleg"
x 'mv /bin/netstat /bin/netstat.weg; printf "#!/bin/sh\nexit 1\n" >/bin/netstat; chmod +x /bin/netstat'
if lauf blind; then falsch "unlesbare Portliste gilt nicht als abgeschaltet"; else ok "unlesbare Portliste gilt nicht als abgeschaltet"; fi
x 'rm /bin/netstat; mv /bin/netstat.weg /bin/netstat'
x 'uhttpd -p 0.0.0.0:80 -h /tmp' >/dev/null 2>&1
if lauf fremd; then falsch "ein anderer Lauscher auf 80 ist ein Fehler"; else
  grep -q 'lauscht noch' "$ARBEIT/fremd" && ok "ein anderer Lauscher auf 80 ist ein Fehler" || falsch "ein anderer Lauscher auf 80 ist ein Fehler (Grund)"
fi

schritt "Ergebnis"
echo "  $OK ok, $FEHLER Fehler ($(x '. /etc/openwrt_release; echo "OpenWrt $DISTRIB_RELEASE $DISTRIB_REVISION"'))"
[ "$FEHLER" -eq 0 ]
