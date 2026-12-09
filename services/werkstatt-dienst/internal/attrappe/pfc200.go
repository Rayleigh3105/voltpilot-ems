package attrappe

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"embed"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/fassungen"
	"git.tecmaxx.de/mamotec/voltpilot-ems/services/werkstatt-dienst/internal/passwort"
)

// Die Werkzeuge der WAGO-Firmware als Attrappe (/etc/config-tools): Skripte,
// die sich verhalten, wie Hilfetexte und Skripte eines 750-8212 mit Firmware
// 03.10.08(22) es zeigen (nur gelesen) - das Gerät, an dem sie entstanden; die
// gemeldete Firmware-Zeile selbst ist davon unabhängig (siehe NeuerPFC200,
// SetzeFirmware). Sie halten ihren Zustand in Dateien im Sandkasten der Attrappe.
//
//go:embed pfc200/config-tools/*
var pfcWerkzeuge embed.FS

// PFCWerkzeuge gibt die Attrappen-Werkzeuge als Name → Inhalt.
func PFCWerkzeuge() map[string][]byte {
	out := map[string][]byte{}
	es, _ := pfcWerkzeuge.ReadDir("pfc200/config-tools")
	for _, e := range es {
		b, _ := pfcWerkzeuge.ReadFile("pfc200/config-tools/" + e.Name())
		out[e.Name()] = b
	}
	return out
}

// PFC200 spielt einen WAGO PFC200 750-8212 am Werkstatt-Anschluss nach: ab
// Werk, nach dem Handgriff „feste Adresse“ unter 192.168.1.17. Jeden Befehl
// des Dienstes führt ein echtes sh aus, in einem Sandkasten: Pfade unter
// /etc, /root, /home, /proc und /tmp/vp- liegen dort, die Werkzeuge der
// Firmware und ein paar Programme (date, curl, ip, pidof, reboot, …) sind
// Attrappen. So prüfen die Tests die Befehle so, wie eine Shell sie liest.
//
// Was die Attrappe vom Gerät nachspielt, weil es einen Lauf zu Fall bringen kann:
//
//   - Die Uhr steht ab Werk Jahre zurück; mit ihr scheitert jede TLS-Verbindung.
//   - Ändert config_ssh etwas, startet der SSH-Dienst neu, und JEDE Sitzung
//     endet; ein Befehl, der an der Sitzung hängt, endet mit ihr.
//   - Die feste Adresse 192.168.1.17 gilt nur bis zum Neustart. Danach
//     antwortet das Gerät nur noch unter einer Adresse, die ihm jemand
//     dauerhaft gegeben hat, an der Buchse mit dem Kabel.
//   - Mit eingeschalteter Firewall nimmt das Gerät nur an, was an der Buchse
//     mit dem Kabel offen ist; bestehende Verbindungen bleiben.
//   - Der SSH-Dienst nimmt nur RSA und ECDSA; nach dem Trennen der Buchsen
//     hat die Brücke von X2 eine andere MAC.
//   - FTP läuft ab Werk nicht; die Firewall lässt Port 21 nur durch, solange
//     er läuft.
//
// Hinter der Brücken-Attrappe: Bruecke.AntwortenFunc = p.Antworten,
// Bruecke.ZielFunc = p.Ziel.
type PFC200 struct {
	Ref, Version, WgPub string
	Backend             string // Update-Linie in /health
	BestaetigterStand   int64
	OhneVertrauensSet   bool
	Neustartdauer       time.Duration
	// FirmwareBestaetigen: So lange wartet ein Firmware-Update im Zustand
	// „unconfirmed“ auf fwupdate finish, dann kehrt das Gerät selbst zur alten
	// Firmware zurück (am Gerät 10 Minuten).
	FirmwareBestaetigen time.Duration
	// Anmelden antwortet auf werkstatt-anmelden: Code von der Standardeingabe,
	// Tunnel- und Host-Schlüssel aus den Argumenten.
	Anmelden func(code, wireguard, host string) (aus string, rc int)

	t      testing.TB
	imFeld bool // nach der Werkbank: /health folgt dem Dienst-Skript (pfc200_feld.go)
	// neustarts zählt die Neustarts des Geräts (reboot), seit es die Attrappe gibt.
	neustarts int
	w, z      string // Sandkasten und Zustand der Werkzeuge
	mu        sync.Mutex
	offline   bool
	host      ssh.Signer
	sshLn     net.Listener
	webLn     net.Listener
	ftpLn     net.Listener // pure-ftpd: grüßt mit 220 und legt auf
	// conns: je SSH-Verbindung die Prozessgruppen ihrer laufenden Befehle.
	conns   map[*ssh.ServerConn][]int
	befehle []string
	// fwImGang: Die Attrappe spielt gerade ein Firmware-Update oder seine Rückkehr nach.
	fwImGang bool
	ende     chan struct{}
}

// MACs des Geräts: unter der festen Adresse (Brücke br0) und im Anlagennetz (br1).
const (
	PFCMacWerk = "00:30:de:43:b8:7b"
	PFCMacX2   = "00:30:de:43:b8:7c"
)

// pfcProgramme sind die Programme des Geräts, die die Attrappe ersetzt.
var pfcProgramme = map[string]string{
	"date": `#!/bin/sh
# Die Uhr des Geraets: die des Rechners plus Versatz.
v=$(cat "$VP_PFC_WURZEL/var/lib/pfc-attrappe/uhr/versatz" 2>/dev/null || echo 0)
if [ "$*" = "-u +%s" ]; then echo $(( $(/bin/date -u +%s) + v )); else exec /bin/date "$@"; fi
`,
	"pidof": `#!/bin/sh
case "$1" in
  dockerd) [ -e "$VP_PFC_WURZEL/var/lib/pfc-attrappe/docker/laeuft" ] ;;
  codesys3) [ -e "$VP_PFC_WURZEL/var/lib/pfc-attrappe/codesys/laeuft" ] ;;
  *) exit 1 ;;
esac
`,
	"docker": `#!/bin/sh
# docker ps -a --format '{{.Names}}<TAB>{{.Image}}<TAB>{{.Status}}': die
# Container der Attrappe, wie vor dem Ausschalten gelistet (Schritt docker).
Z="$VP_PFC_WURZEL/var/lib/pfc-attrappe"
case "$*" in
  "ps -a --format"*)
    [ -e "$Z/docker/laeuft" ] || { echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2; exit 1; }
    cat "$Z/docker/container" 2>/dev/null || true
    ;;
  *) exit 2 ;;
esac
`,
	"dropbear": `#!/bin/sh
echo "Dropbear v2022.82" >&2
`,
	"chown": `#!/bin/sh
exit 0
`,
	// sha256sum der Firmware (BusyBox); am Mac gibt es nur shasum.
	"sha256sum": `#!/bin/sh
if [ -x /usr/bin/sha256sum ]; then exec /usr/bin/sha256sum "$@"; fi
if [ -x /bin/sha256sum ]; then exec /bin/sha256sum "$@"; fi
exec /usr/bin/shasum -a 256 "$@"
`,
	"reboot": `#!/bin/sh
touch "$VP_PFC_WURZEL/var/lib/pfc-attrappe/neustart"
`,
	"netstat": `#!/bin/sh
echo "tcp        0      0 0.0.0.0:22              0.0.0.0:*               LISTEN"
[ -e "$VP_PFC_WURZEL/var/lib/pfc-attrappe/edge.laeuft" ] && echo "tcp        0      0 :::8484                 :::*                    LISTEN"
[ -e "$VP_PFC_WURZEL/var/lib/pfc-attrappe/codesys/laeuft" ] && echo "tcp        0      0 192.168.1.17:503        0.0.0.0:*               LISTEN"
exit 0
`,
	"ip": `#!/bin/sh
# ip -4 route show default
Z="$VP_PFC_WURZEL/var/lib/pfc-attrappe"
[ "$(cat "$Z/gw/1.state" 2>/dev/null)" = enabled ] && echo "default via $(cat "$Z/gw/1.value") dev br"
exit 0
`,
	"curl": `#!/bin/sh
# Der Weg ins Internet: nur mit Standardweg ueber die Bruecke, einem
# DNS-Server und einer Uhr, mit der das Zertifikat gilt.
Z="$VP_PFC_WURZEL/var/lib/pfc-attrappe"
[ "$(cat "$Z/internet" 2>/dev/null)" = nein ] && { echo "curl: (7) Failed to connect" >&2; exit 7; }
[ "$(cat "$Z/gw/1.state" 2>/dev/null)" = enabled ] || { echo "curl: (7) Couldn't connect to server" >&2; exit 7; }
grep -q . "$Z/dns" 2>/dev/null || { echo "curl: (6) Could not resolve host" >&2; exit 6; }
v=$(cat "$Z/uhr/versatz" 2>/dev/null || echo 0)
if [ "$v" -lt -3600 ] || [ "$v" -gt 3600 ]; then echo "curl: (60) SSL certificate problem: certificate is not yet valid" >&2; exit 60; fi
exit 0
`,
	"wget": `#!/bin/sh
# wget -q -O - http://127.0.0.1:8484/health
Z="$VP_PFC_WURZEL/var/lib/pfc-attrappe"
case "$*" in *127.0.0.1:8484/health*) [ -e "$Z/edge.laeuft" ] && cat "$Z/health.json" ;; *) exit 1 ;; esac
`,
	"su": `#!/bin/sh
# su -s /bin/sh <benutzer> -c <befehl>
[ "$1" = -s ] && [ "$4" = -c ] || exit 2
exec sh -c "$5"
`,
	// Das Firmware-OpenVPN (FW27-Paketliste: openvpn 2.5.7, ohne iproute2).
	"openvpn": `#!/bin/sh
case "${1:-}" in
  --version) echo "OpenVPN 2.5.7 arm-wago-linux-gnueabi [SSL (OpenSSL)] [LZO] [EPOLL] built on Jan 01 2026" ;;
  *) exit 1 ;;
esac
`,
	// usermod -p <hash> <benutzer>: config_linux_user lehnt user=root ab
	// (siehe dort) und verlangt bei admin/user im hash= die restlichen
	// Shadow-Felder statt des bloßen Hashs (siehe dort); die Werkstatt setzt
	// darum alle drei Passwörter über das Standardwerkzeug von shadow-utils.
	// usermod -aG <gruppe> <benutzer>: der Schritt codesys_benutzer nimmt
	// admin in die PAM-Gruppe der CODESYS-Laufzeit auf (schritte_codesys_benutzer.go).
	"usermod": `#!/bin/sh
. "$VP_PFC_WURZEL/etc/config-tools/attrappe.sh"
case "$1" in
  -p)
    h="$2"
    u="$3"
    case "$u" in root | admin | user) ;; *) exit 6 ;; esac
    printf '%s' "$h" | grep -Eq '^\$6\$[./0-9A-Za-z]{1,16}\$[./0-9A-Za-z]{86}$' || exit 1
    setze "benutzer/$u.hash" "$h"
    merke "user=$u hash=gesetzt"
    ;;
  -aG)
    g="$2"
    u="$3"
    bisher="$(lies "benutzer/$u.gruppen" "")"
    case " $bisher " in
      *" $g "*) ;;
      *) bisher="$(printf '%s %s' "$bisher" "$g" | sed 's/^ *//')" ;;
    esac
    setze "benutzer/$u.gruppen" "$bisher"
    merke "user=$u gruppe=$g hinzugefuegt"
    ;;
  *) exit 3 ;;
esac
`,
	// groupadd <name>: die PAM-Gruppe der CODESYS-Laufzeit anlegen. Die
	// Attrappe meldet immer Erfolg (eine schon vorhandene Gruppe anzulegen,
	// gibt am echten Gerät Ausgang 9; der Schritt verlangt das nicht und
	// verträgt beides).
	"groupadd": `#!/bin/sh
. "$VP_PFC_WURZEL/etc/config-tools/attrappe.sh"
g="$1"
[ -n "$g" ] || exit 2
setze "gruppen/$g" "1"
merke "gruppe=$g angelegt"
`,
	// groups [<benutzer>]: die Gruppen, die usermod -aG gesetzt hat, wie am
	// echten Gerät ("benutzer : gruppe1 gruppe2").
	"groups": `#!/bin/sh
. "$VP_PFC_WURZEL/etc/config-tools/attrappe.sh"
u="${1:-admin}"
g="$(lies "benutzer/$u.gruppen" "")"
printf '%s : %s\n' "$u" "$g"
`,
	// vp-attrappe: was die Attrappen-Skripte install.sh und wartung.sh auf
	// dem Geraet tun (die echten laufen in den Proben im Container).
	"vp-attrappe": `#!/bin/sh
W="$VP_PFC_WURZEL"
Z="$W/var/lib/pfc-attrappe"
dienst() { # dienst <name> <marke>
  mkdir -p "$W/etc/init.d" "$W/etc/rc.d"
  printf '#!/bin/sh\ncase "$1" in\n  start|restart) touch "%s" ;;\n  stop) rm -f "%s" ;;\n  status) [ -e "%s" ] ;;\nesac\n' "$Z/$2" "$Z/$2" "$Z/$2" >"$W/etc/init.d/$1"
  chmod 0755 "$W/etc/init.d/$1"
  ln -sf "../init.d/$1" "$W/etc/rc.d/S99_$1"
}
case "$1" in
  install)
    cat >"$Z/programm"
    mkdir -p "$W/home/voltpilot/daten" "$W/tmp/vp-edge-industrie"
    cat "$Z/ref" >"$W/home/voltpilot/daten/ref"
    printf '#!/bin/sh\n# werkstatt-anmelden: Anfrage ablegen, auf die Antwort der Attrappe warten\n[ "$1" = werkstatt-anmelden ] || exit 2\nZ="%s"\ncat >"$Z/anmelden.code"\necho "$*" >"$Z/anmelden.args"\ni=0\nwhile [ ! -e "$Z/anmelden.rc" ] && [ "$i" -lt 2400 ]; do sleep 0.05; i=$((i + 1)); done\ncat "$Z/anmelden.aus" 2>/dev/null\nrc=$(cat "$Z/anmelden.rc" 2>/dev/null || echo 9)\nrm -f "$Z/anmelden.rc" "$Z/anmelden.aus"\n[ "$rc" = 0 ] || echo "abgewiesen" >&2\nexit "$rc"\n' "$Z" >"$W/tmp/vp-edge-industrie/vp-edge-industrie"
    chmod 0755 "$W/tmp/vp-edge-industrie/vp-edge-industrie"
    dienst vp-edge-industrie edge.laeuft
    # Was das echte install.sh schreibt, als Dateien im Sandkasten: Loader,
    # Einstellungen, bestaetigte Fassung und Stand. Der Dienst startet, was im
    # Flash liegt (VERSION), nicht was zuletzt lief; eine Fassung, die in
    # "$Z/startet-nicht" steht, kommt nicht hoch.
    mkdir -p "$W/home/voltpilot/libexec" "$W/home/voltpilot/fassung" "$W/home/voltpilot/daten/ota"
    [ -s "$W/home/voltpilot/libexec/boot.sh" ] || printf '#!/bin/sh\n# Loader (Attrappe)\n' >"$W/home/voltpilot/libexec/boot.sh"
    [ -s "$W/home/voltpilot/konfig" ] || printf 'enabled = 1\narch = arm\n' >"$W/home/voltpilot/konfig"
    cp "$Z/programm" "$W/home/voltpilot/fassung/vp-edge-industrie-linux-arm.gz"
    if [ -n "${2:-}" ]; then
      echo "$2" >"$W/home/voltpilot/fassung/VERSION"
      printf '{"release":"%s","release_seq":%s,"state_schema":1}\n' "$2" "${3:-0}" >"$W/home/voltpilot/daten/ota/current.json"
    fi
    {
      echo '#!/bin/sh'
      echo "Z=\"$Z\""
      echo "F=\"$W/home/voltpilot/fassung/VERSION\""
      echo "C=\"$W/home/voltpilot/daten/ota/current.json\""
      cat <<'DIENST'
case "$1" in
  start|restart)
    rm -f "$Z/edge.laeuft"
    if [ -s "$F" ]; then
      grep -qx "$(cat "$F")" "$Z/startet-nicht" 2>/dev/null && exit 0
      cp "$F" "$Z/version.laeuft"
      sed -n 's/.*"release_seq":\([0-9]*\).*/\1/p' "$C" >"$Z/stand.laeuft" 2>/dev/null
    fi
    touch "$Z/edge.laeuft" ;;
  stop) rm -f "$Z/edge.laeuft" ;;
  status) [ -e "$Z/edge.laeuft" ] ;;
esac
DIENST
    } >"$W/etc/init.d/vp-edge-industrie"
    chmod 0755 "$W/etc/init.d/vp-edge-industrie"
    rm -f "$Z/edge.laeuft"
    ;;
  sichern)
    # Wie edge-industrie/fernlauf.sh: genau, was install.sh schreibt, als tar.gz.
    cd "$W" || exit 3
    [ -f home/voltpilot/libexec/boot.sh ] || { echo 'FEHLER: auf dem Geraet liegt kein Edge Industrie' >&2; exit 3; }
    da="home/voltpilot/libexec/boot.sh etc/init.d/vp-edge-industrie home/voltpilot/konfig home/voltpilot/daten/ota home/voltpilot/fassung etc/rc.d/S99_vp-edge-industrie"
    [ -e "$Z/sicherung-mit-identitaet" ] && da="$da home/voltpilot/daten/ref"
    # COPYFILE_DISABLE: Das tar von macOS legte sonst "._"-Eintraege dazu, die
    # es auf dem Geraet nicht gibt.
    COPYFILE_DISABLE=1 tar -cf - $da | gzip -c
    ;;
  neustart)
    echo neustart >>"$Z/fernlauf.log"
    "$W/etc/init.d/vp-edge-industrie" restart
    ;;
  zurueck)
    echo zurueck >>"$Z/fernlauf.log"
    cat >"$Z/zurueck.tar.gz"
    [ -e "$Z/zurueck-scheitert" ] && { echo 'FEHLER: die Sicherung laesst sich nicht auspacken' >&2; exit 4; }
    cd "$W" || exit 3
    "$W/etc/init.d/vp-edge-industrie" stop
    rm -rf home/voltpilot/fassung home/voltpilot/daten/ota
    gzip -dc "$Z/zurueck.tar.gz" | COPYFILE_DISABLE=1 tar -xf - || exit 4
    "$W/etc/init.d/vp-edge-industrie" start
    ;;
  vermarkter)
    # Direktvermarktung Stufe 5: der root-Helfer vp-vermarkter aus dem
    # Skriptstand, mit Start-Link; sein status-Verb wie das echte (eine frische
    # Box: Waechter laeuft, kein Zugang, kein Tunnel, keine Umleitung).
    mkdir -p "$W/etc/init.d" "$W/etc/rc.d"
    printf '#!/bin/sh\nZ="%s"\ncase "$1" in\n  start) touch "$Z/vermarkter.laeuft" ;;\n  stop) rm -f "$Z/vermarkter.laeuft" ;;\n  status)\n    if [ -e "$Z/vermarkter.laeuft" ]; then echo dienst=laeuft; else echo dienst=steht; fi\n    echo zugang=fehlt\n    echo openvpn=steht\n    echo tunnel=unten\n    echo umleitung=fehlt\n    [ -e "$Z/vermarkter.laeuft" ] || exit 3\n    ;;\n  *) echo "nur start|stop|restart|status" >&2; exit 2 ;;\nesac\n' "$Z" >"$W/etc/init.d/vp-vermarkter"
    chmod 0755 "$W/etc/init.d/vp-vermarkter"
    ln -sf "../init.d/vp-vermarkter" "$W/etc/rc.d/S99_vp-vermarkter"
    touch "$Z/vermarkter.laeuft"
    ;;
  key)
    cat >"$Z/wartung-programm"
    mkdir -p "$W/home/voltpilot/wartung"
    printf '#!/bin/sh\nW="%s"\nZ="$W/var/lib/pfc-attrappe"\ncase "$1" in\n  schluessel) echo "oeffentlicher Schluessel des Geraets:"; cat "$Z/wgpub" ;;\n  ereignisse) cat "$Z/ereignisse" 2>/dev/null ;;\n  status)\n    if [ -e "$Z/tunnel.laeuft" ]; then echo laeuft=ja; else echo laeuft=nein; echo grund=steht; fi\n    echo "adresse=$(cat "$Z/tunnel.adresse" 2>/dev/null)"\n    echo "handshake_vor=$(cat "$Z/tunnel.handshake" 2>/dev/null || echo 4)"\n    echo ssh_2222=nur_im_tunnel\n    echo "geraet=netz: 443 -> 127.0.0.1:443, 11740 -> 127.0.0.1:11740"\n    echo "antwort_vor=$(cat "$Z/tunnel.antwort" 2>/dev/null || echo 2)"\n    echo "dauerhaft=$(grep -c . "$W/root/.ssh/authorized_keys" 2>/dev/null)"\n    echo dauerhaft_mit_optionen=0\n    echo host_schluessel=ssh-rsa\n    ;;\nesac\n' "$W" >"$W/home/voltpilot/wartung/vp-wartung"
    chmod 0755 "$W/home/voltpilot/wartung/vp-wartung"
    "$W/home/voltpilot/wartung/vp-wartung" schluessel
    echo "Box-Referenz: $(cat "$W/home/voltpilot/daten/ref")"
    ;;
  tunnel)
    echo "$2" >"$Z/tunnel.adresse"
    dienst vp-wartung tunnel.laeuft
    touch "$Z/tunnel.laeuft"
    echo "eingerichtet: Tunnel $2, SSH 2222, Web-App 8484 (netz), Web-Oberflaeche 443 und CODESYS 11740 (netz) nur im Tunnel, Start beim Hochfahren /etc/rc.d/S99_vp-wartung"
    echo "  Wartungsserver:     antwortet - die Schluesselausgabe ist an"
    ;;
  *) exit 2 ;;
esac
`,
}

const pfcInstallSh = `#!/bin/sh
set -eu
ziel="$1"
bin="$(dirname "$0")/dist/vp-edge-industrie-linux-${VP_INDUSTRIE_ARCH:-arm}"
[ -f "$bin" ] || { echo "FEHLER: das Programm fehlt" >&2; exit 1; }
[ -s "${VP_TRUST_SET_DIR:?}/trust-set.json" ] && [ -s "$VP_TRUST_SET_DIR/trust-set.json.sig" ] || { echo "FEHLER: Vertrauens-Set unvollstaendig" >&2; exit 1; }
echo "--- Vertrauens-Set in den Flash"
if [ -n "${VP_INDUSTRIE_MANIFEST:-}" ]; then
  grep -q '"release_seq"' "$VP_INDUSTRIE_MANIFEST" || { echo "FEHLER: Manifest unlesbar" >&2; exit 1; }
  echo "--- Stand vermerkt"
fi
rel=""
seq=""
if [ -n "${VP_INDUSTRIE_MANIFEST:-}" ]; then
  rel="$(sed -n 's/.*"release": *"\([^"]*\)".*/\1/p' "$VP_INDUSTRIE_MANIFEST" | head -n 1)"
  seq="$(sed -n 's/.*"release_seq": *\([0-9][0-9]*\).*/\1/p' "$VP_INDUSTRIE_MANIFEST" | head -n 1)"
fi
ssh -i /dev/null "$ziel" "vp-attrappe install $rel $seq" < "$bin"
echo "    0.1 MB gepackt, Pruefsumme auf dem Geraet bestaetigt"
# Direktvermarktung (Stufe 4/5): der Helfer vp-vermarkter aus dem Skriptstand,
# nur wenn dieser Stand ihn traegt (wie das echte install.sh).
if [ -f "$(dirname "$0")/files/etc/init.d/vp-vermarkter" ]; then
  ssh -i /dev/null "$ziel" 'vp-attrappe vermarkter'
fi
`

// pfcFernlaufSh steht für edge-industrie/fernlauf.sh (das echte läuft in
// edge-industrie/test/fernlauf-probe.sh im Container).
const pfcFernlaufSh = `#!/bin/sh
set -eu
ziel="$1"
was="$2"
case "$was" in
  sichern)
    rm -f "$3"
    ssh -i /dev/null "$ziel" 'vp-attrappe sichern' >"$3.teil" || { rm -f "$3.teil"; echo "FEHLER: nichts gesichert" >&2; exit 1; }
    mv -f "$3.teil" "$3"
    echo "gesichert: ohne Identitaet, Referenz und Tunnel"
    ;;
  neustart)
    ssh -i /dev/null "$ziel" 'vp-attrappe neustart'
    echo "neu gestartet: nur der Dienst vp-edge-industrie"
    ;;
  zurueck)
    ssh -i /dev/null "$ziel" 'vp-attrappe zurueck' <"$3"
    echo "zurueck: Sicherung eingespielt, nur der Dienst vp-edge-industrie neu gestartet"
    ;;
  *) echo "FEHLER: unbekannter Befehl" >&2; exit 1 ;;
esac
`

const pfcWartungSh = `#!/bin/sh
set -eu
ziel="$1"
was="$2"
bin="$(dirname "$0")/dist/vp-wartung-linux-${VP_INDUSTRIE_ARCH:-arm}"
[ -f "$bin" ] || { echo "FEHLER: das Programm fehlt" >&2; exit 1; }
case "$was" in
  key) ssh "$ziel" 'vp-attrappe key' < "$bin" ;;
  *)
    [ -n "${VP_SERVICE_PUBKEY:-}" ] || { echo "FEHLER: VP_SERVICE_PUBKEY fehlt" >&2; exit 1; }
    ssh "$ziel" "vp-attrappe tunnel $was"
    ;;
esac
`

// codesysInitSkript spielt /etc/init.d/runtime nach (Schritt grundprogramm,
// belegt: WAGO/pfc-firmware-sdk-G2 FW24-V04.02.13): "start" setzt die Marke,
// die pidof und netstat sehen, "stop" nimmt sie weg; kein "restart".
const codesysInitSkript = `#!/bin/sh
Z="$VP_PFC_WURZEL/var/lib/pfc-attrappe/codesys"
mkdir -p "$Z"
case "$1" in
  start)
    [ -e "$Z/startet-nicht" ] && { echo "FEHLER: Laufzeit startet nicht" >&2; exit 1; }
    touch "$Z/laeuft"
    ;;
  stop) rm -f "$Z/laeuft" ;;
esac
`

// SkripteTarGzPFC200 baut einen Skriptstand wie der Release-Anhang
// edge-industrie-skripte.tar.gz, mit Attrappen-Skripten.
func SkripteTarGzPFC200(t testing.TB) []byte {
	t.Helper()
	return skripteTarGzPFC200(t, true, true)
}

// GrundprogrammTarGzPFC200 baut ein kleines, aber echtes tar.gz wie der
// Release-Anhang edge-industrie-grundprogramm.tar.gz: eine Boot-Applikation
// der Attrappe (keine echte CODESYS-Datei), zum Prüfen von Auspacken und Marke.
func GrundprogrammTarGzPFC200(t testing.TB) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	inhalt := []byte("Application.app (Attrappe)")
	if err := tw.WriteHeader(&tar.Header{Name: "Application.app", Mode: 0o644, Size: int64(len(inhalt)), Typeflag: tar.TypeReg}); err != nil {
		t.Fatal(err)
	}
	if _, err := tw.Write(inhalt); err != nil {
		t.Fatal(err)
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// SkripteTarGzPFC200OhneFernlauf ist ein Skriptstand wie vor fernlauf.sh: Eine
// solche Fassung richtet die Werkbank ein, ein Fernlauf spielt sie nicht auf.
func SkripteTarGzPFC200OhneFernlauf(t testing.TB) []byte {
	t.Helper()
	return skripteTarGzPFC200(t, false, true)
}

// SkripteTarGzPFC200OhneVermarkter ist ein Skriptstand vor Stufe 5 der
// Direktvermarktung: ohne files/etc/init.d/vp-vermarkter. Die Pruefung
// direktvermarktung_bereit wird damit uebersprungen statt zu scheitern.
func SkripteTarGzPFC200OhneVermarkter(t testing.TB) []byte {
	t.Helper()
	return skripteTarGzPFC200(t, true, false)
}

func skripteTarGzPFC200(t testing.TB, mitFernlauf, mitVermarkter bool) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	dateien := []struct{ name, inhalt string }{
		{"edge-industrie/install.sh", pfcInstallSh}, {"edge-industrie/wartung.sh", pfcWartungSh},
		{"edge-industrie/files/etc/init.d/vp-wartung", "#!/bin/sh\n"},
	}
	if mitFernlauf {
		dateien = append(dateien, struct{ name, inhalt string }{"edge-industrie/fernlauf.sh", pfcFernlaufSh})
	}
	if mitVermarkter {
		dateien = append(dateien, struct{ name, inhalt string }{"edge-industrie/files/etc/init.d/vp-vermarkter", "#!/bin/sh\n"})
	}
	for _, d := range dateien {
		if err := tw.WriteHeader(&tar.Header{Name: d.name, Mode: 0o755, Size: int64(len(d.inhalt)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		_, _ = tw.Write([]byte(d.inhalt))
	}
	_ = tw.Close()
	_ = gz.Close()
	return buf.Bytes()
}

// ManifestPFC200 ist ein Manifest wie [Manifest], für linux/arm und die
// genannte Update-Linie, mit Skriptstand und Tunnel-Programm (leere
// Prüfsumme: das Feld fehlt, wie bei einer Fassung vor diesen Feldern).
func ManifestPFC200(fassung string, seq int64, programmSha, backend, skripteSha, wartungSha string) []byte {
	return ManifestPFC200MitGrundprogramm(fassung, seq, programmSha, backend, skripteSha, wartungSha, "")
}

// ManifestPFC200MitGrundprogramm ist ManifestPFC200, zusätzlich mit der
// Bootapplikation des Basisprojekts (grundprogrammSha leer: wie ohne,
// ManifestPFC200 selbst).
func ManifestPFC200MitGrundprogramm(fassung string, seq int64, programmSha, backend, skripteSha, wartungSha, grundprogrammSha string) []byte {
	m, _ := Manifest(fassung, seq, programmSha)
	s := strings.Replace(string(m), `"linux/mipsle"`, `"linux/arm"`, 1)
	s = strings.Replace(s, `"light"`, `"`+backend+`"`, 1)
	zusatz := ""
	if skripteSha != "" {
		zusatz += `,
  "skripte": {"name": "` + fassungen.IndustrieSkripteDatei + `", "sha256": "` + skripteSha + `", "size": 1}`
	}
	if wartungSha != "" {
		zusatz += `,
  "wartung": {"name": "` + fassungen.WartungProgramm + `", "sha256": "` + wartungSha + `", "size": 1}`
	}
	if grundprogrammSha != "" {
		zusatz += `,
  "grundprogramm": {"name": "` + fassungen.GrundprogrammDatei + `", "sha256": "` + grundprogrammSha + `", "size": 1}`
	}
	s = strings.Replace(s, `"signing_key_id": "rel-2026-a"`, `"signing_key_id": "rel-2026-a"`+zusatz, 1)
	return []byte(s)
}

// NeuerPFC200 startet die Attrappe ab Werk unter der festen Adresse, mit dem
// Kabel in X2 und dem Betriebsartenschalter auf RUN.
func NeuerPFC200(t testing.TB) *PFC200 {
	t.Helper()
	w, err := os.MkdirTemp("/tmp", "vpp-") // kurz, und ohne Leerzeichen im Pfad
	if err != nil {
		t.Fatal(err)
	}
	p := &PFC200{Ref: "edge-k7m2xq3", Version: "edge-industrie-2026.11.1", WgPub: "c2Vydm9wdWJ2b3JiaWxkZXJ3aXJlZ3VhcmRrZXk0NDE=",
		Backend: "industrie", BestaetigterStand: 77, Neustartdauer: 150 * time.Millisecond, FirmwareBestaetigen: 10 * time.Minute,
		t: t, w: w, z: filepath.Join(w, "var/lib/pfc-attrappe"), conns: map[*ssh.ServerConn][]int{}, ende: make(chan struct{})}
	for name, inhalt := range PFCWerkzeuge() {
		p.schreibe(filepath.Join(w, "etc/config-tools", name), string(inhalt), 0o755)
	}
	for name, inhalt := range pfcProgramme {
		p.schreibe(filepath.Join(w, "bin", name), inhalt, 0o755)
	}
	// Ab Werk meldet die Attrappe die Firmware, die die Freigabe der Tests
	// nennt (FirmwareSoll, FW30: die Linie mit der CODESYS-V3.5-Laufzeit,
	// Entscheid D1 der Pi-Ablösung): Ein Lauf spielt dann keine Firmware auf.
	// Die Werkzeug-Antworten selbst (/etc/config-tools) sind nach einem
	// 750-8212 mit Firmware 03.10.08(22) nachgebaut und bleiben das - nur die
	// gemeldete Firmware-Zeile ist diese; SetzeFirmware stellt sie für einen
	// Test auf eine andere, etwa die des Testgeräts, 03.10.08(22).
	p.schreibe(filepath.Join(w, "etc/REVISIONS"), "FIRMWARE="+FirmwareSoll+"\n", 0o644)
	// Die Auswahl der SPS-Laufzeit, wie 04.xx ab Werk: CODESYS 3 (FW22 ab Werk: 2).
	p.schreibe(filepath.Join(w, "etc/specific/rtsversion"), "1\n", 0o644)
	// /etc/init.d/runtime: der belegte Dienst der CODESYS-V3.5-Laufzeit
	// (codesys3), über pidof/netstat sichtbar (Schritt grundprogramm).
	p.schreibe(filepath.Join(w, "etc/init.d/runtime"), codesysInitSkript, 0o755)
	p.schreibe(filepath.Join(w, "proc/sys/net/ipv4/ip_forward"), "0\n", 0o644)
	// Ab Werk liegt kein Schlüssel auf dem Gerät; ein Test legt einen fremden dazu.
	p.schreibe(filepath.Join(w, "root/.ssh/authorized_keys"), "", 0o600)
	_ = os.MkdirAll(filepath.Join(w, "tmp"), 0o755)
	for u, pw := range map[string]string{"root": "wago", "admin": "wago", "user": "user"} {
		h, err := passwort.Sha512Crypt(pw, "werksalz")
		if err != nil {
			t.Fatal(err)
		}
		p.Setze("benutzer/"+u+".hash", h)
		p.Setze("benutzer/"+u+".werk", h)
	}
	p.Setze("netz/fest", "1")
	p.Setze("netz/kabel", "X2")
	p.Setze("schalter", "run")
	p.Setze("uhr/versatz", strconv.Itoa(-4*365*86400)) // die Uhr steht im Jahr 2022
	p.host = rsaSchluessel(t)
	if p.sshLn, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
		t.Fatal(err)
	}
	if p.webLn, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
		t.Fatal(err)
	}
	if p.ftpLn, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		close(p.ende)
		_ = p.sshLn.Close()
		_ = p.webLn.Close()
		_ = p.ftpLn.Close()
		p.trenne()
		_ = os.RemoveAll(w)
	})
	go p.annehmen()
	go func() {
		_ = http.Serve(p.webLn, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("VoltPilot")) }))
	}()
	go func() {
		for {
			c, err := p.ftpLn.Accept()
			if err != nil {
				return
			}
			_, _ = c.Write([]byte("220 pure-ftpd (Attrappe)\r\n"))
			_ = c.Close()
		}
	}()
	go p.waechter()
	return p
}

func (p *PFC200) schreibe(pfad, inhalt string, modus os.FileMode) {
	if err := os.MkdirAll(filepath.Dir(pfad), 0o755); err != nil {
		p.t.Fatal(err)
	}
	if err := os.WriteFile(pfad, []byte(inhalt), modus); err != nil {
		p.t.Fatal(err)
	}
}

// Setze schreibt eine Angabe in den Zustand der Werkzeuge (etwa "schalter",
// "netz/kabel", "docker/aktiv").
func (p *PFC200) Setze(name, wert string) { p.schreibe(filepath.Join(p.z, name), wert+"\n", 0o644) }

// SetzeFirmware überschreibt die Firmware-Zeile (/etc/REVISIONS), die der
// Schritt erkennen liest: für einen Test der älteren Firmware-Linie (ohne
// CODESYS V3.5, Schritt grundprogramm), etwa "03.10.08(22)".
func (p *PFC200) SetzeFirmware(fw string) {
	p.schreibe(filepath.Join(p.w, "etc/REVISIONS"), "FIRMWARE="+fw+"\n", 0o644)
}

// Entferne nimmt eine Angabe aus dem Zustand.
func (p *PFC200) Entferne(name string) { _ = os.Remove(filepath.Join(p.z, name)) }

// Lies liest eine Angabe aus dem Zustand; "" wenn sie fehlt.
func (p *PFC200) Lies(name string) string {
	b, _ := os.ReadFile(filepath.Join(p.z, name))
	return strings.TrimSpace(string(b))
}

// Datei gibt eine Datei des Geräts zurück (Pfad wie auf dem Gerät).
func (p *PFC200) Datei(pfad string) string {
	b, _ := os.ReadFile(filepath.Join(p.w, pfad))
	return string(b)
}

// SchreibeDatei legt eine Datei auf das Gerät (Pfad wie auf dem Gerät).
func (p *PFC200) SchreibeDatei(pfad, inhalt string) {
	p.schreibe(filepath.Join(p.w, pfad), inhalt, 0o644)
}

// Aufrufe gibt die ändernden Aufrufe der Werkzeuge zurück, in ihrer Reihenfolge.
func (p *PFC200) Aufrufe() []string {
	return strings.Split(strings.TrimSpace(p.Lies("aufrufe")), "\n")
}

// Befehle gibt die Befehle zurück, die das Gerät über SSH bekommen hat.
func (p *PFC200) Befehle() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]string(nil), p.befehle...)
}

// Protokolliere schreibt eine Zeile in die Ereignisliste des Tunnel-Programms.
func (p *PFC200) Protokolliere(z string) {
	f, err := os.OpenFile(filepath.Join(p.z, "ereignisse"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err == nil {
		_, _ = f.WriteString(z + "\n")
		_ = f.Close()
	}
}

func (p *PFC200) Abziehen()   { p.mu.Lock(); p.offline = true; p.mu.Unlock(); p.trenne() }
func (p *PFC200) Einstecken() { p.mu.Lock(); p.offline = false; p.mu.Unlock() }

// Host ist der Fingerabdruck des Host-Schlüssels.
func (p *PFC200) Host() string { return ssh.FingerprintSHA256(p.host.PublicKey()) }

// NimmtAn sagt, ob das Gerät das Passwort für den Benutzer annähme (ohne die
// Einstellung „Anmeldung mit Passwort“).
func (p *PFC200) NimmtAn(benutzer, pw string) bool {
	h := p.Lies("benutzer/" + benutzer + ".hash")
	t := strings.Split(h, "$")
	if len(t) != 4 {
		return false
	}
	ist, err := passwort.Sha512Crypt(pw, t[2])
	return err == nil && ist == h
}

// bruecke ist die Brücke, in der die Buchse mit dem Kabel steckt.
// NimmtAnMitPasswortAnmeldung sagt, ob der SSH-Dienst die Anmeldung mit
// diesem Passwort annimmt: Die Anmeldung mit Passwort ist an, und es passt.
func (p *PFC200) NimmtAnMitPasswortAnmeldung(benutzer, pw string) bool {
	return p.Lies("ssh/password-request-state") != "disabled" && p.NimmtAn(benutzer, pw)
}

func (p *PFC200) bruecke() string {
	kabel := p.Lies("netz/kabel")
	b := p.Lies("netz/bruecken")
	if b == "" {
		return "br0"
	}
	var m map[string][]string
	if json.Unmarshal([]byte(b), &m) != nil {
		return ""
	}
	for name, ports := range m {
		for _, x := range ports {
			if x == kabel {
				return name
			}
		}
	}
	return ""
}

// adresse ist die Adresse, unter der das Gerät am Kabel antwortet ("" keine).
func (p *PFC200) adresse() (string, string) {
	b := p.bruecke()
	mac := PFCMacWerk
	if b == "br1" {
		mac = PFCMacX2
	}
	if b == "br0" && p.Lies("netz/fest") != "" {
		return "192.168.1.17", mac
	}
	if f := strings.Fields(p.Lies("netz/ip." + b)); len(f) == 3 && f[0] == "static" {
		return f[1], mac
	}
	return "", mac
}

// Antworten wie vp-werkbank-status sie meldet.
func (p *PFC200) Antworten() []map[string]any {
	p.mu.Lock()
	off := p.offline
	p.mu.Unlock()
	a, mac := p.adresse()
	if off || a == "" {
		return []map[string]any{}
	}
	return []map[string]any{{"adresse": a, "macs": []string{mac}}}
}

// offen sagt, ob die Firewall eine neue Verbindung zum Port annimmt.
func (p *PFC200) offen(port int) bool {
	if p.Lies("fw/an") != "enabled" {
		return true
	}
	b := p.bruecke()
	if port == 22 {
		s := p.Lies("fw/dienst/ssh/" + b)
		return s == "on" || s == "" // ab Werk an
	}
	if port == 21 {
		// Wie /etc/config-tools/events/ssl/firewall: Die Regel des Dienstes ftp
		// gilt nur, solange FTP eingeschaltet ist.
		s := p.Lies("fw/dienst/ftp/" + b)
		return (s == "on" || s == "") && p.FTPAn()
	}
	for _, z := range strings.Split(p.Lies("fw/filter"), "\n") {
		if f := strings.Fields(z); len(f) == 10 && f[0] == "on" && f[1] == b && f[8] == strconv.Itoa(port) && f[9] == "accept" {
			return true
		}
	}
	return false
}

// FTPAn sagt, ob FTP (unverschlüsselt erlaubt) läuft, wie config_ssl ftp-status.
func (p *PFC200) FTPAn() bool {
	tls := p.Lies("ftp/tls")
	return exists(filepath.Join(p.z, "ftp", "link")) && tls != "2" && tls != ""
}

// Ziel ordnet eine Werkstatt-Adresse dem Lauscher zu, solange das Gerät dort steht.
func (p *PFC200) Ziel(ziel string) (string, bool) {
	p.mu.Lock()
	off := p.offline
	p.mu.Unlock()
	a, _ := p.adresse()
	if off || a == "" {
		return "", false
	}
	switch ziel {
	case a + ":22":
		if p.Lies("ssh/gestoppt") != "" {
			return "127.0.0.1:1", true // kein SSH-Dienst: Connection refused
		}
		if !p.offen(22) {
			return "", false
		}
		return p.sshLn.Addr().String(), true
	case a + ":8484":
		if !exists(filepath.Join(p.z, "edge.laeuft")) {
			return "127.0.0.1:1", true
		}
		if !p.offen(8484) {
			return "", false
		}
		return p.webLn.Addr().String(), true
	case a + ":21":
		if !exists(filepath.Join(p.z, "ftp", "link")) {
			return "127.0.0.1:1", true // pure-ftpd läuft nicht: Connection refused
		}
		if !p.offen(21) {
			return "", false
		}
		return p.ftpLn.Addr().String(), true
	}
	return "", false // etwa Modbus 502: von außen zu
}

func exists(pfad string) bool { _, err := os.Stat(pfad); return err == nil }

func (p *PFC200) annehmen() {
	for {
		c, err := p.sshLn.Accept()
		if err != nil {
			return
		}
		cfg := &ssh.ServerConfig{
			PasswordCallback: func(cm ssh.ConnMetadata, pw []byte) (*ssh.Permissions, error) {
				if p.NimmtAnMitPasswortAnmeldung(cm.User(), string(pw)) {
					return nil, nil
				}
				return nil, fmt.Errorf("abgewiesen")
			},
			PublicKeyCallback: func(cm ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
				// Wie der Dropbear des Geräts: nur RSA und ECDSA.
				if cm.User() != "root" || key.Type() == ssh.KeyAlgoED25519 {
					return nil, fmt.Errorf("abgewiesen")
				}
				for _, z := range strings.Split(p.Datei("/root/.ssh/authorized_keys"), "\n") {
					if k, _, _, _, err := ssh.ParseAuthorizedKey([]byte(z)); err == nil && bytes.Equal(k.Marshal(), key.Marshal()) {
						return nil, nil
					}
				}
				return nil, fmt.Errorf("abgewiesen")
			},
		}
		cfg.AddHostKey(p.host)
		go p.verbindung(c, cfg)
	}
}

func (p *PFC200) verbindung(c net.Conn, cfg *ssh.ServerConfig) {
	sc, chans, reqs, err := ssh.NewServerConn(c, cfg)
	if err != nil {
		_ = c.Close()
		return
	}
	p.mu.Lock()
	p.conns[sc] = nil
	p.mu.Unlock()
	defer func() {
		// Die Sitzung endet: Was an ihr hängt, bekommt SIGHUP. Was sich mit
		// nohup gelöst hat, läuft weiter.
		p.mu.Lock()
		gruppen := p.conns[sc]
		delete(p.conns, sc)
		p.mu.Unlock()
		for _, pgid := range gruppen {
			_ = syscall.Kill(-pgid, syscall.SIGHUP)
		}
		_ = sc.Close()
	}()
	go ssh.DiscardRequests(reqs)
	for nc := range chans {
		if nc.ChannelType() != "session" {
			_ = nc.Reject(ssh.UnknownChannelType, "nein")
			continue
		}
		ch, rs, err := nc.Accept()
		if err != nil {
			continue
		}
		go func() {
			defer ch.Close()
			for r := range rs {
				if r.Type != "exec" {
					_ = r.Reply(false, nil)
					continue
				}
				var a struct{ Befehl string }
				_ = ssh.Unmarshal(r.Payload, &a)
				_ = r.Reply(true, nil)
				code := p.exec(sc, ch, a.Befehl)
				_, _ = ch.SendRequest("exit-status", false, ssh.Marshal(struct{ C uint32 }{uint32(code)}))
				return
			}
		}()
	}
}

// pfcPfadMuster: absolute Pfade des Geräts, die in den Sandkasten gehören.
var pfcPfadMuster = regexp.MustCompile(`(^|[\s"'=(<>;|&])/(etc|root|home|proc|tmp/vp-|tmp/fwupdate)`)

// exec führt einen Befehl mit einem echten sh im Sandkasten aus.
func (p *PFC200) exec(sc *ssh.ServerConn, ch ssh.Channel, befehl string) int {
	p.mu.Lock()
	p.befehle = append(p.befehle, befehl)
	p.mu.Unlock()
	cmd := p.befehl(befehl)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = ch, ch, ch.Stderr()
	cmd.WaitDelay = 2 * time.Second
	// Start und Eintrag unter der Sperre: Endet die Verbindung in diesem
	// Augenblick, ist der Befehl entweder noch nicht gestartet (dann startet
	// er nicht mehr) oder seine Prozessgruppe steht schon in der Liste.
	p.mu.Lock()
	if _, ok := p.conns[sc]; !ok {
		p.mu.Unlock()
		return 255
	}
	if err := cmd.Start(); err != nil {
		p.mu.Unlock()
		return 127
	}
	pgid := cmd.Process.Pid
	p.conns[sc] = append(p.conns[sc], pgid)
	p.mu.Unlock()
	err := cmd.Wait()
	// Der Befehl ist zu Ende: Seine Gruppe gehört nicht mehr zur Verbindung
	// (was sich mit nohup gelöst hat, soll ihr Ende ohnehin überleben).
	p.mu.Lock()
	if liste, ok := p.conns[sc]; ok {
		for i, g := range liste {
			if g == pgid {
				p.conns[sc] = append(liste[:i:i], liste[i+1:]...)
				break
			}
		}
	}
	p.mu.Unlock()
	if ee, ok := err.(*exec.ExitError); ok {
		if ee.ExitCode() < 0 {
			return 255
		}
		return ee.ExitCode()
	}
	if err != nil && cmd.ProcessState == nil {
		return 255
	}
	// Auch wenn das Warten auf die Ausgabe an WaitDelay endete: Es gilt der
	// Ausgang des Befehls.
	if cmd.ProcessState != nil && cmd.ProcessState.ExitCode() > 0 {
		return cmd.ProcessState.ExitCode()
	}
	return 0
}

// befehl bereitet einen Befehl für den Sandkasten vor: ein echtes sh, die
// Pfade des Geräts auf den Sandkasten gelegt, der Stand der Attrappe als Dateien.
func (p *PFC200) befehl(befehl string) *exec.Cmd {
	p.gleicheAb()
	p.schreibe(filepath.Join(p.z, "ref"), p.Ref+"\n", 0o644)
	p.schreibe(filepath.Join(p.z, "wgpub"), p.WgPub+"\n", 0o644)
	p.schreibe(filepath.Join(p.z, "health.json"), p.health(), 0o644)
	cmd := exec.Command("/bin/sh", "-c", pfcPfadMuster.ReplaceAllString(befehl, "${1}"+p.w+"/${2}"))
	cmd.Env = []string{"PATH=" + p.w + "/bin:/usr/bin:/bin:/usr/sbin:/sbin", "VP_PFC_WURZEL=" + p.w, "HOME=" + p.w + "/root"}
	return cmd
}

// gleicheAb: Am Gerät im Feld (NeuerPFC200ImFeld) meldet /health, was das
// Dienst-Skript im Sandkasten zuletzt gestartet hat (version.laeuft,
// stand.laeuft). An der Werkbank bestimmen die Felder Version und
// BestaetigterStand, was das Gerät meldet; dort bleibt es dabei.
func (p *PFC200) gleicheAb() {
	if !p.imFeld {
		return
	}
	v := p.Lies("version.laeuft")
	n, err := strconv.ParseInt(p.Lies("stand.laeuft"), 10, 64)
	p.mu.Lock()
	defer p.mu.Unlock()
	if v != "" {
		p.Version = v
	}
	if err == nil && n > 0 {
		p.BestaetigterStand = n
	}
}

func (p *PFC200) health() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	trust := `"trust":{"trust_set_key_ids":["rel-2026-a"],"trust_set_signed_by":"root-2026-a"}`
	if p.OhneVertrauensSet {
		trust = `"trust":{"trust_set_error":"kein Vertrauens-Set"}`
	}
	seq := "null"
	if p.BestaetigterStand > 0 {
		seq = strconv.FormatInt(p.BestaetigterStand, 10)
	}
	return `{"status":"ok","ref":"` + p.Ref + `","version":"` + p.Version + `","ota_update":{"backend":"` + p.Backend + `","current_seq":` + seq + `,` + trust + `}}` + "\n"
}

// trenne beendet alle SSH-Verbindungen.
func (p *PFC200) trenne() {
	p.mu.Lock()
	var alle []*ssh.ServerConn
	for c := range p.conns {
		alle = append(alle, c)
	}
	p.mu.Unlock()
	for _, c := range alle {
		_ = c.Close()
	}
}

// waechter spielt nach, was auf dem Gerät von selbst geschieht: der Neustart
// des SSH-Dienstes, der Neustart des Geräts, die Antwort auf werkstatt-anmelden.
func (p *PFC200) waechter() {
	sshWeg := false
	for {
		select {
		case <-p.ende:
			return
		case <-time.After(10 * time.Millisecond):
		}
		// config_ssh hat den SSH-Dienst gestoppt: Jede Sitzung endet.
		if gestoppt := exists(filepath.Join(p.z, "ssh/gestoppt")); gestoppt && !sshWeg {
			sshWeg = true
			p.trenne()
		} else if !gestoppt {
			sshWeg = false
		}
		if exists(filepath.Join(p.z, "anmelden.args")) && !exists(filepath.Join(p.z, "anmelden.rc")) {
			args := p.Lies("anmelden.args")
			code := p.Lies("anmelden.code")
			_ = os.Remove(filepath.Join(p.z, "anmelden.args"))
			_ = os.Remove(filepath.Join(p.z, "anmelden.code"))
			aus, rc := "", 9
			if p.Anmelden != nil {
				aus, rc = p.Anmelden(code, argumentOhne(args, "--wireguard"), argumentOhne(args, "--host-schluessel"))
			}
			p.schreibe(filepath.Join(p.z, "anmelden.aus"), aus, 0o644)
			p.schreibe(filepath.Join(p.z, "anmelden.rc"), strconv.Itoa(rc)+"\n", 0o644)
		}
		p.firmwareUpdate()
		if exists(filepath.Join(p.z, "neustart")) {
			_ = os.Remove(filepath.Join(p.z, "neustart"))
			p.mu.Lock()
			p.neustarts++
			p.mu.Unlock()
			p.Abziehen()
			neustart, _ := p.zeiten()
			go func() {
				time.Sleep(neustart)
				// /tmp liegt im Arbeitsspeicher, die feste Adresse gilt nur bis hier.
				_ = os.RemoveAll(filepath.Join(p.w, "tmp"))
				_ = os.MkdirAll(filepath.Join(p.w, "tmp"), 0o755)
				_ = os.Remove(filepath.Join(p.z, "netz/fest"))
				_ = os.Remove(filepath.Join(p.z, "ssh/gestoppt"))
				// Was in /etc/rc.d steht, startet mit dem Gerät.
				for dienst, marke := range map[string]string{"vp-edge-industrie": "edge.laeuft", "vp-wartung": "tunnel.laeuft"} {
					_ = os.Remove(filepath.Join(p.z, marke))
					if _, err := os.Lstat(filepath.Join(p.w, "etc/rc.d/S99_"+dienst)); err == nil {
						p.Setze(marke, "1")
					}
				}
				p.Einstecken()
			}()
		}
	}
}

// argumentOhne liest "--name wert" aus einer Zeile mit Leerzeichen als Trenner.
func argumentOhne(zeile, name string) string {
	f := strings.Fields(zeile)
	for i, x := range f {
		if x == name && i+1 < len(f) {
			return f[i+1]
		}
	}
	return ""
}
