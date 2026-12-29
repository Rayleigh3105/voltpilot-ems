#!/bin/sh
# Probe eines ganzen Laufs ab frischem OpenWrt (V1a, P5) in Containern:
# ECHTES OpenWrt 25.12.7 (procd, netifd, Dropbear, busybox passwd) als Box,
# ECHTE Werkbank-Brücke (einrichten.sh, nftables, OpenSSH), ECHTER
# Wartungsserver (vp-tunnel-dienst mit Schlüsselausgabe, API-Attrappe), ECHTE
# Skripte des Release-Stands (install.sh, service-tunnel.sh aus diesem Repo) und
# das ECHTE Programm des Werkstatt-Dienstes. Ohne Mango, ohne Pi, ohne Portal.
# Alle Schlüssel sind Wegwerf-Schlüssel.
#
# Zwei Docker-Netze:
#   inet  198.51.100.0/24  "Internet und Netz der Werkbank" (mit NAT nach draußen)
#         dienst .241, bruecke .50 (wlan0), server .10
#   werk  192.168.1.0/24   der Werkstatt-Anschluss. Nicht "--internal": Docker
#                          verwirft dort jedes Paket mit Ziel außerhalb des
#                          Subnetzes, auch auf Ebene 2 - die Box käme nie durch
#                          die Brücke ins Internet. Die Box nimmt ihren Weg
#                          ohnehin über die Brücke (192.168.1.2), nie über Docker.
#         bruecke .2 (eth0), box .1 (frisches OpenWrt; später 10.213.0.1)
#
# Nicht geprüft (nur an der echten Mango, Prüfsteine PS-1 bis PS-4): die
# GL-Werksfirmware und "sysupgrade -n" (der Lauf beginnt hier ab frischem
# OpenWrt), die Bauart mipsle (die Box hier ist x86-64, Programm amd64).
#
# Die Box bekommt über die Brücke Internet (apk, wget), spricht aber nie mit
# dem echten Portal: portal_url zeigt in jeder Betriebsart auf die
# Portal-Attrappe, portal.voltpilot.de steht in ihrer hosts-Datei auf 127.0.0.1,
# und löst sie den Namen anders auf, bricht die Probe vor der Box-Software ab.
#
# Aufruf: services/werkstatt-dienst/test/box-probe.sh
#   VP_PROBE_BEHALTEN=1  Container, Netze, Bilder und Dateien nicht wegräumen
#   VP_PROBE_API=1       der Weg mit API (V1): Freigabe, Einmal-Code, Einlösen durch
#                        die Box (werkstatt-anmelden), Probe des Dienstes über den
#                        Tunnel als Techniker-Zugang und Abnahme, gegen eine
#                        Portal-Attrappe (test/portal-attrappe) am Wartungsserver
#   VP_PROBE_FERNLAUF=1  dazu (mit API) der Fernlauf durch den Wartungstunnel
#                        (Konzept vp-update-vor-zuordnung S1): danach hat die Box
#                        wieder Internet wie beim Installateur, und der Dienst
#                        spielt ihr über den Tunnel erst eine Fassung auf, die
#                        falsch startet (Rücknahme), dann die neuere - beide echt
#                        signiert mit der Wegwerf-Kette dieser Probe.
set -eu

FERNLAUF=${VP_PROBE_FERNLAUF:-0}
API=${VP_PROBE_API:-0}
[ "$FERNLAUF" = 0 ] || API=1
HIER=$(cd "$(dirname "$0")" && pwd)
DIENST=$(cd "$HIER/.." && pwd)
REPO=$(cd "$DIENST/../.." && pwd)
P=vpwb-$$
BILD_DEB=vpwb-probe:trixie
BILD_BOX=vpwb-probe:openwrt-25.12.7
BILD_DIENST=vpwb-probe:dienst
FASSUNG=edge-light-2026.11.1
TUNNEL=10.10.16.5
BOX_ID=c0ffee00-0000-4000-8000-000000000001
ATTRAPPE_URL=http://198.51.100.10:8090

for c in docker go ssh-keygen jq python3; do command -v "$c" >/dev/null 2>&1 || { echo "FEHLER: $c fehlt" >&2; exit 2; }; done
docker info >/dev/null 2>&1 || { echo "FEHLER: Docker antwortet nicht" >&2; exit 2; }
ARCH=$(docker version --format '{{.Server.Arch}}')
TMP=$(mktemp -d)
chmod 755 "$TMP"
. "$HIER/volumen.sh"
fehler=0
ok() { echo "ok: $*"; }
nein() { echo "FEHLER: $*"; fehler=1; }
x() { c=$1; shift; docker exec "$P-$c" "$@"; }
aufraeumen() {
  if [ "${VP_PROBE_BEHALTEN:-}" = 1 ]; then
    echo "behalten: $P-* ($TMP)"
    return
  fi
  docker rm -f "$P-dienst" "$P-bruecke" "$P-box" "$P-server" "$P-bau" >/dev/null 2>&1 || true
  docker network rm "$P-a-inet" "$P-b-werk" >/dev/null 2>&1 || true
  docker volume rm "$P-daten" "$P-geheim" "$P-oeffentlich" "$P-freigabe" >/dev/null 2>&1 || true
  docker image rm "$BILD_DIENST" "$BILD_DEB" "$BILD_BOX" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap aufraeumen EXIT INT TERM

# ── Bauen ────────────────────────────────────────────────────────────────────
echo "== Programme bauen"
mkdir -p "$TMP/bin" "$TMP/geheim" "$TMP/oeffentlich" "$TMP/fassungen" "$TMP/freigabe"

# Wegwerf-Vertrauenskette dieser Probe (otaverify-Zeremonie, docs/ota-signing.md),
# nie die echte Produktionswurzel: Seit N3 prueft der Werkstatt-Dienst die
# Manifest-Signatur selbst kryptographisch gegen seine eingebackene Wurzel
# (fassungen.PruefeSignatur), bevor er etwas auf die Box spielt. Also baut
# diese Probe eine EIGENE Wurzel und baeckt sie - wie edge-app/test/ota-soak -
# in eine Kopie der Quellen statt die echte internal/fassungen/rootkeys.json
# anzufassen.
mkdir -p "$TMP/schluessel"
(cd "$REPO/edge-app/core" && go run ./cmd/vp-ota keygen --id root-probe --role root --out "$TMP/schluessel") >/dev/null
(cd "$REPO/edge-app/core" && go run ./cmd/vp-ota keygen --id rel-2026-a --role release --out "$TMP/schluessel") >/dev/null
WURZEL_PUB=$(jq -r .public_key "$TMP/schluessel/root-probe.pub")
DIENST_SRC="$TMP/dienst-src"
mkdir -p "$DIENST_SRC"
cp -R "$DIENST/go.mod" "$DIENST/go.sum" "$DIENST/cmd" "$DIENST/internal" "$DIENST/bruecke" "$DIENST_SRC/"
cat >"$DIENST_SRC/internal/fassungen/rootkeys.json" <<EOF
{
  "schema_version": "1.0",
  "keys": [
    { "key_id": "root-probe", "alg": "ed25519", "public_key": "$WURZEL_PUB" }
  ]
}
EOF

(cd "$DIENST_SRC" && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" go build -trimpath -ldflags "-X main.fassung=probe" -o "$TMP/bin/vp-werkstatt-dienst" ./cmd/vp-werkstatt-dienst)
(cd "$DIENST" && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" go build -o "$TMP/bin/portal-attrappe" ./test/portal-attrappe)
(cd "$REPO/services/tunnel-dienst" && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" go build -trimpath -o "$TMP/bin/vp-tunnel-dienst" ./cmd/vp-tunnel-dienst && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" go build -o "$TMP/bin/attrappe" ./test/attrappe)
# Edge Light für die x86-64-Box, mit der Fassung der Freigabe (wie ein Release, P4).
# Dieselbe Wegwerf-Wurzel wie oben, denn die Box prüft die Signaturkette seit
# jeher selbst (otaverify) - beide Seiten müssen derselben Wurzel trauen.
CORE_SRC="$TMP/core-src"
mkdir -p "$CORE_SRC"
cp -R "$REPO/edge-app/core/go.mod" "$REPO/edge-app/core/go.sum" "$REPO/edge-app/core/cmd" "$REPO/edge-app/core/internal" "$CORE_SRC/"
cat >"$CORE_SRC/internal/otaverify/rootkeys.json" <<EOF
{
  "schema_version": "1.0",
  "keys": [
    { "key_id": "root-probe", "alg": "ed25519", "public_key": "$WURZEL_PUB" }
  ]
}
EOF
(cd "$CORE_SRC" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath \
  -ldflags "-s -w -X git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/agent.Version=$FASSUNG" \
  -o "$TMP/vp-edge-light-linux-amd64" ./cmd/vp-edge-light)
# Skriptstand genau wie der Release-Anhang edge-light-openwrt.tar.gz (P4)
python3 "$REPO/edge-light/scripts/skripte-paket.py" "$TMP/edge-light-openwrt.tar.gz" >/dev/null
# Paket-Anhang (Direktvermarktung Stufe 5, PS-D10): ECHTE x86_64-Pakete aus dem
# OpenWrt-Feed, einmal per Docker geholt (nie die Box), dann gepinnt und
# deterministisch gepackt wie der Release-Lauf (pakete-paket.py mit eigener
# Pin-Datei fuer diese Architektur). install.sh installiert spaeter auf der Box
# offline daraus (apk add --no-network), nach Pruefsumme aus dem Manifest.
PAKQ="$TMP/pakete-quelle"
mkdir -p "$PAKQ"
docker rm -f "$P-pakete" >/dev/null 2>&1 || true
docker create --name "$P-pakete" openwrt/rootfs:x86-64-25.12.7 sh -c \
  'mkdir -p /var/lock /aus && apk update >/dev/null 2>&1 && cd /aus && apk fetch --recursive openvpn-mbedtls kmod-tun >/dev/null && apk --print-arch > /aus/ARCH' >/dev/null
docker start -a "$P-pakete" >/dev/null 2>&1
docker cp "$P-pakete:/aus/." "$PAKQ" >/dev/null
docker rm "$P-pakete" >/dev/null
PAK_ARCH=$(cat "$PAKQ/ARCH")
rm -f "$PAKQ/ARCH"
python3 - "$PAKQ" "$PAK_ARCH" >"$TMP/pakete-pins.json" <<'PYEOF'
import hashlib, json, os, sys
q, arch = sys.argv[1], sys.argv[2]
pins = []
for n in sorted(os.listdir(q)):
    if not n.endswith(".apk"):
        continue
    with open(os.path.join(q, n), "rb") as f:
        daten = f.read()
    pins.append({"datei": n, "sha256": hashlib.sha256(daten).hexdigest(),
                 "groesse": len(daten), "quelle": "https://probe.invalid/" + n})
print(json.dumps({"openwrt": "25.12.7", "arch": arch, "pakete": pins}))
PYEOF
VP_PAKETE_QUELLE_DIR="$PAKQ" python3 "$REPO/edge-light/scripts/pakete-paket.py" \
  "$TMP/edge-light-pakete.tar.gz" "$TMP/pakete-pins.json" >/dev/null
PAK_SHA=$(shasum -a 256 "$TMP/edge-light-pakete.tar.gz" | cut -d' ' -f1)
PROG_SHA=$(shasum -a 256 "$TMP/vp-edge-light-linux-amd64" | cut -d' ' -f1)
SKR_SHA=$(shasum -a 256 "$TMP/edge-light-openwrt.tar.gz" | cut -d' ' -f1)
# In die Ablage nach Prüfsumme: der Dienst lädt dann nichts aus dem Netz.
# Das signierte Manifest der Fassung (K5, Update-bereit) wie der Release-Lauf,
# im Zwischenspeicher des Dienstes - echt signiert mit der Wegwerf-Wurzel
# oben, denn der Dienst prueft seine Signatur seit N3 selbst.
gzip -9 -n -c "$TMP/vp-edge-light-linux-amd64" >"$TMP/vp-edge-light-linux-amd64.gz"
mkdir -p "$TMP/fassungen/manifest"
(cd "$REPO/edge-app/core" && go run ./cmd/vp-ota manifest --release "$FASSUNG" --seq 77 --commit 3bf8c038a1b2 \
  --binary "vp-edge-light:linux/amd64=$TMP/vp-edge-light-linux-amd64" \
  --pakete "$TMP/edge-light-pakete.tar.gz" --state-schema 1 --key-id rel-2026-a \
  --out "$TMP/fassungen/manifest/$FASSUNG.json") >/dev/null
(cd "$REPO/edge-app/core" && go run ./cmd/vp-ota trust-set --key "$TMP/schluessel/rel-2026-a.pub" \
  --out "$TMP/fassungen/trust-set.json") >/dev/null
(cd "$REPO/edge-app/core" && go run ./cmd/vp-ota sign --key "$TMP/schluessel/root-probe.key" \
  --domain trust-set --in "$TMP/fassungen/trust-set.json") >/dev/null
(cd "$REPO/edge-app/core" && go run ./cmd/vp-ota sign --key "$TMP/schluessel/rel-2026-a.key" \
  --domain release --in "$TMP/fassungen/manifest/$FASSUNG.json") >/dev/null
if [ "$FERNLAUF" = 1 ]; then
  # Für den Fernlauf: FASSUNG_FALSCH startet als eine andere Fassung (Rücknahme),
  # FASSUNG_NEU richtig; beide mit Skriptstand, signiert wie die Fassung oben.
  FASSUNG_NEU=edge-light-2026.11.2
  FASSUNG_FALSCH=edge-light-2026.11.3
  # fernlauf_fassung <fassung> <seq> <eingestempelt> <datei>
  fernlauf_fassung() {
    (cd "$CORE_SRC" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath \
      -ldflags "-s -w -X git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/agent.Version=$3" -o "$4" ./cmd/vp-edge-light)
    gzip -9 -n -c "$4" >"$4.gz"
    (cd "$REPO/edge-app/core" && go run ./cmd/vp-ota manifest --release "$1" --seq "$2" --commit 3bf8c038a1b2 \
      --binary "vp-edge-light:linux/amd64=$4" --skripte "$TMP/edge-light-openwrt.tar.gz" \
      --pakete "$TMP/edge-light-pakete.tar.gz" --state-schema 1 --key-id rel-2026-a \
      --out "$TMP/fassungen/manifest/$1.json") >/dev/null
    (cd "$REPO/edge-app/core" && go run ./cmd/vp-ota sign --key "$TMP/schluessel/rel-2026-a.key" \
      --domain release --in "$TMP/fassungen/manifest/$1.json") >/dev/null
    rm -f "$4.gz"
  }
  fernlauf_fassung "$FASSUNG_NEU" 78 "$FASSUNG_NEU" "$TMP/neu"
  fernlauf_fassung "$FASSUNG_FALSCH" 79 edge-light-2026.11.9 "$TMP/falsch"
  NEU_SHA=$(shasum -a 256 "$TMP/neu" | cut -d' ' -f1)
  FALSCH_SHA=$(shasum -a 256 "$TMP/falsch" | cut -d' ' -f1)
  mv "$TMP/neu" "$TMP/fassungen/$NEU_SHA"
  mv "$TMP/falsch" "$TMP/fassungen/$FALSCH_SHA"
fi
rm -f "$TMP/vp-edge-light-linux-amd64.gz"
mv "$TMP/vp-edge-light-linux-amd64" "$TMP/fassungen/$PROG_SHA"
mv "$TMP/edge-light-openwrt.tar.gz" "$TMP/fassungen/$SKR_SHA"
mv "$TMP/edge-light-pakete.tar.gz" "$TMP/fassungen/$PAK_SHA"

echo "== Wegwerf-Schlüssel"
for k in werkbank-status werkbank-weiterleitung werkbank-pflege werkbank-einrichten; do
  ssh-keygen -q -t ed25519 -N '' -C "probe-$k" -f "$TMP/geheim/$k"
done
ssh-keygen -q -t rsa -b 3072 -N '' -C voltpilot-notfall -f "$TMP/notfall"
cp "$TMP/notfall.pub" "$TMP/oeffentlich/voltpilot-notfall.pub"
mv "$TMP/geheim/werkbank-einrichten.pub" "$TMP/einrichten.pub"
rm -f "$TMP"/geheim/*.pub
if [ "$API" = 1 ]; then
  # Der Techniker-Zugang des Dienstes, wie im Runbook erzeugt
  (cd "$DIENST" && go run ./cmd/vp-werkstatt-dienst techniker-schluessel "$TMP/techniker") >"$TMP/techniker.txt"
  TECH_WG_PUB=$(sed -n 's/^  WireGuard (öffentlich): //p' "$TMP/techniker.txt")
  TECH_SSH_PUB=$(sed -n 's/^  SSH (öffentlich): *//p' "$TMP/techniker.txt")
  cp "$TMP/techniker/techniker-wireguard" "$TMP/techniker/techniker-ssh" "$TMP/geheim/"
  echo probe-dienst-geheim >"$TMP/geheim/keycloak-client-secret"
fi
chmod 0644 "$TMP"/geheim/*
# age-Schlüssel mit einem kleinen Programm aus den Abhängigkeiten des Dienstes
# (ohne age-Werkzeug auf dem Rechner, ohne Netz)
mkdir -p "$TMP/age"
sed 's#^module .*#module agewerkzeug#' "$DIENST/go.mod" >"$TMP/age/go.mod"
cp "$DIENST/go.sum" "$TMP/age/go.sum"
cat >"$TMP/age/main.go" <<'EOF'
package main

import (
	"fmt"
	"io"
	"os"
	"strings"

	"filippo.io/age"
	"filippo.io/age/armor"
)

func main() {
	if os.Args[1] == "neu" {
		id, _ := age.GenerateX25519Identity()
		fmt.Println(id.Recipient().String())
		fmt.Fprintln(os.Stderr, id.String())
		return
	}
	b, _ := os.ReadFile(os.Args[2])
	id, err := age.ParseX25519Identity(strings.TrimSpace(string(b)))
	if err != nil {
		os.Exit(1)
	}
	r, err := age.Decrypt(armor.NewReader(os.Stdin), id)
	if err != nil {
		os.Exit(1)
	}
	_, _ = io.Copy(os.Stdout, r)
}
EOF
(cd "$TMP/age" && go build -o "$TMP/agewerkzeug" .)
AGE_PUB=$("$TMP/agewerkzeug" neu 2>"$TMP/age.key")
cat >"$TMP/freigabe/freigabe.json" <<EOF
{"schema":"vp-werkstatt-freigabe.v1","kennung":"probe-1","box_art":"mango","erteilt_von":"Probe",
 "erteilt_am":"$(date -u -v-1H +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '-1 hour' +%Y-%m-%dT%H:%M:%SZ)",
 "gueltig_bis":"$(date -u -v+1d +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '+1 day' +%Y-%m-%dT%H:%M:%SZ)","obergrenze":3,
 "openwrt":{"fassung":"25.12.7","datei":"openwrt-25.12.7-x86-64-generic-squashfs-sysupgrade.bin","sha256":"$(printf '%064d' 0)","quelle":"https://downloads.openwrt.org/releases/25.12.7/targets/x86/64/"},
 "edge_light":{"fassung":"$FASSUNG","quelle":"https://probe.invalid/edge/","programm_sha256":"$PROG_SHA","skripte_sha256":"$SKR_SHA"}}
EOF

echo "== Bilder"
docker build -q -t "$BILD_DEB" - >/dev/null <<'EOF'
FROM debian:trixie-slim
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      openssh-server openssh-client nftables iproute2 iputils-arping iputils-ping \
      sudo socat procps wireguard-tools util-linux \
 && rm -rf /var/lib/apt/lists/*
EOF
if ! docker image inspect "$BILD_BOX" >/dev/null 2>&1; then
  docker run --name "$P-bau" openwrt/rootfs:x86-64-25.12.7 sh -c 'mkdir -p /var/lock /var/run && apk update >/dev/null 2>&1; apk add wireguard-tools >/dev/null' >/dev/null
  docker commit "$P-bau" "$BILD_BOX" >/dev/null
  docker rm "$P-bau" >/dev/null
fi
# Das Laufzeit-Bild wie im Dockerfile (Alpine, GNU gzip, Benutzer 10001), mit
# dem eben gebauten Programm statt einer zweiten Go-Stufe.
cp "$DIENST/Dockerfile" "$TMP/Dockerfile.echt"
cat >"$TMP/bin/Dockerfile" <<'EOF'
FROM alpine:3
RUN apk add --no-cache ca-certificates gzip && adduser -D -H -u 10001 -s /sbin/nologin werkstatt
COPY vp-werkstatt-dienst /usr/local/bin/vp-werkstatt-dienst
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/vp-werkstatt-dienst"]
CMD ["dienst"]
EOF
grep -q 'apk add --no-cache ca-certificates gzip' "$TMP/Dockerfile.echt" && ok "Laufzeit wie im Dockerfile (Alpine, GNU gzip)" || nein "Dockerfile hat eine andere Laufzeit als die Probe"
docker build -q -t "$BILD_DIENST" "$TMP/bin" >/dev/null

# ── Netze und Container ──────────────────────────────────────────────────────
echo "== Aufbau"
docker network create --subnet 198.51.100.0/24 --gateway 198.51.100.1 "$P-a-inet" >/dev/null
docker network create --subnet 192.168.1.0/24 --gateway 192.168.1.254 "$P-b-werk" >/dev/null

# Wartungsserver: wg-wartung, API-Attrappe mit dem Soll-Stand, Tunnel-Dienst
# Dateien per docker cp bzw. Volume, nie per Bind-Mount: auf dem Runner gibt es
# $TMP für den Docker-Daemon nicht (volumen.sh).
docker create --name "$P-server" --hostname server --network "$P-a-inet" --ip 198.51.100.10 --cap-add NET_ADMIN \
  --sysctl net.ipv4.ip_forward=1 "$BILD_DEB" sleep infinity >/dev/null
docker cp "$TMP/bin/." "$P-server:/opt/vptd"
docker start "$P-server" >/dev/null
x server sh -c 'umask 077; wg genkey > /k; wg pubkey < /k > /p
  ip link add wg-wartung type wireguard && wg set wg-wartung private-key /k listen-port 51820 &&
  ip addr add 10.10.16.1/20 dev wg-wartung && ip addr add 10.10.32.1/24 dev wg-wartung && ip link set wg-wartung up
  mkdir -p /srv /tmp/z && : > /srv/log && echo probe-geheim > /tmp/z/secret && chown -R 65534:65534 /tmp/z && chmod 600 /tmp/z/secret'
SERVER_PUB=$(x server cat /p)
soll() { # soll <box-schlüssel oder leer>
  peers=""
  [ -z "$1" ] || peers="{\"art\":\"box\",\"id\":\"$BOX_ID\",\"kennung\":\"$2\",\"publicKey\":\"$1\",\"adresse\":\"$TUNNEL\"}"
  printf '{"version":1,"erzeugtAm":"%s","boxNetz":"10.10.16.0/20","technikerNetz":"10.10.32.0/24","peers":[%s],"fenster":[]}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$peers" | docker exec -i "$P-server" sh -c 'cat > /srv/soll.neu && mv /srv/soll.neu /srv/soll.json'
}
# Das root-signierte Vertrauens-Set liefert die Portal-Attrappe aus - nie das
# echte Portal, und hier die Wegwerf-Kette von oben (root-probe), nie die
# echte Produktionswurzel.
docker exec "$P-server" mkdir -p /srv/trust-set
docker cp "$TMP/fassungen/trust-set.json" "$P-server:/srv/trust-set/trust-set.json"
docker cp "$TMP/fassungen/trust-set.json.sig" "$P-server:/srv/trust-set/trust-set.json.sig"
if [ "$API" = 0 ]; then
  docker exec -d "$P-server" sh -c "exec /opt/vptd/portal-attrappe -ohne-api >>/srv/portal-attrappe.log 2>&1"
fi
if [ "$API" = 1 ]; then
  # Mit API schreibt die Portal-Attrappe den Soll-Stand: Techniker-Zugang des
  # Dienstes, nach der Einlösung die Box und das Probe-Fenster.
  docker cp "$TMP/freigabe/freigabe.json" "$P-server:/srv/freigabe.json"
  docker exec -d "$P-server" sh -c "exec /opt/vptd/portal-attrappe -server-pub '$SERVER_PUB' -techniker-pub '$TECH_WG_PUB' \
    -techniker-ssh '$TECH_SSH_PUB' -box-adresse $TUNNEL >>/srv/portal-attrappe.log 2>&1"
  sleep 1
else
  soll ""
fi
docker exec -d "$P-server" sh -c 'exec /opt/vptd/attrappe -soll /srv/soll.json -rueckmeldung /srv/rueckmeldung.json'
sleep 1
docker exec -d -e VP_TUNNEL_API_URL=http://127.0.0.1:8080 -e VP_TUNNEL_TOKEN_URL=http://127.0.0.1:8080/token \
  -e VP_TUNNEL_CLIENT_SECRET_FILE=/tmp/z/secret -e VP_TUNNEL_ZUSTAND=/tmp/z -e VP_TUNNEL_INTERVALL=5s \
  -e VP_TUNNEL_SCHLUESSEL_PORT=8022 "$P-server" sh -c 'exec setpriv --reuid=65534 --regid=65534 --clear-groups \
  --inh-caps=+net_admin --ambient-caps=+net_admin /opt/vptd/vp-tunnel-dienst lauf >>/srv/log 2>&1'
warte() { # warte <sekunden> <befehl…>
  w_ende=$(($(date +%s) + $1)); shift
  until "$@" >/dev/null 2>&1; do [ "$(date +%s)" -lt "$w_ende" ] || return 1; sleep 1; done
}
warte 30 x server sh -c "ss -ltnH | grep -q '10.10.32.1:8022 '" && ok "Wartungsserver: Tunnel-Dienst mit Schlüsselausgabe läuft" ||
  { nein "Tunnel-Dienst startet nicht"; x server tail -5 /srv/log; }

# Brücke: frisch wie vom Imager (Benutzer vpwerkstatt mit dem Werkstatt-Schlüssel, sudo ohne Passwort)
docker run -d --name "$P-bruecke" --hostname vp-werkbank --privileged --network "$P-a-inet" --ip 198.51.100.50 "$BILD_DEB" sleep infinity >/dev/null
docker network connect --ip 192.168.1.2 "$P-b-werk" "$P-bruecke"
MAC_INET=$(docker inspect "$P-bruecke" --format "{{(index .NetworkSettings.Networks \"$P-a-inet\").MacAddress}}")
x bruecke sh -c "set -e
  n=\$(grep -il '$MAC_INET' /sys/class/net/eth*/address | cut -d/ -f5); w=\$(ls /sys/class/net | grep '^eth' | grep -v \"^\$n\$\")
  ip link set \$n down; ip link set \$n name wlan0; ip link set wlan0 up
  ip link set \$w down; ip link set \$w name eth0; ip link set eth0 up
  ip route replace default via 198.51.100.1 dev wlan0
  echo \"127.0.1.1 vp-werkbank\" >> /etc/hosts
  useradd -m -s /bin/bash vpwerkstatt
  install -d -m 0700 -o vpwerkstatt /home/vpwerkstatt/.ssh
  echo 'vpwerkstatt ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/010_vpwerkstatt-nopasswd; chmod 0440 /etc/sudoers.d/010_vpwerkstatt-nopasswd
  ssh-keygen -A >/dev/null; mkdir -p /run/sshd; /usr/sbin/sshd"
docker cp "$TMP/einrichten.pub" "$P-bruecke:/home/vpwerkstatt/.ssh/authorized_keys"
x bruecke sh -c 'chown vpwerkstatt /home/vpwerkstatt/.ssh/authorized_keys; chmod 600 /home/vpwerkstatt/.ssh/authorized_keys'

# Box: frisches OpenWrt unter 192.168.1.1, LAN direkt an der einen Netzwerkkarte
# Die hosts-Datei, nicht dnsmasq: /etc/resolv.conf im Container zeigt auf
# Dockers Namensdienst, ein Eintrag im dnsmasq der Box wirkt auf sie selbst nie.
box_starten() {
  docker run -d --name "$P-box" --hostname OpenWrt --network "$P-b-werk" --ip 192.168.1.1 \
    --add-host portal.voltpilot.de:127.0.0.1 \
    --cap-add NET_ADMIN --cap-add NET_RAW --cap-add SYS_ADMIN --security-opt apparmor=unconfined \
    --tmpfs /tmp:exec,mode=1777 "$BILD_BOX" /sbin/init >/dev/null
}
box_starten
# Bereit, sobald netifd das LAN kennt. Jeder Aufruf mit eigener kurzer Frist:
# ohne -t hängt ein ubus call bis zu 30 s, solange ubusd/netifd noch anlaufen,
# und zwei solche Aufrufe verbrauchen die ganze Frist. Der Kaltstart dauerte
# auf dem geteilten Runner länger als 60 s (Lauf 467), lokal wenige Sekunden;
# die Frist hier ist die Bereitschaft des Rigs, keine Aussage über die Box.
box_start=$(date +%s)
if warte 180 x box ubus -t 5 call network.interface.lan status; then
  echo "   OpenWrt bereit nach $(($(date +%s) - box_start)) s"
else
  nein "OpenWrt startet nicht (180 s)"
fi
MAC_BOX=$(docker inspect "$P-box" --format "{{(index .NetworkSettings.Networks \"$P-b-werk\").MacAddress}}")
x box sh -c "d=\$(grep -il '$MAC_BOX' /sys/class/net/eth*/address | cut -d/ -f5)
  uci -q delete network.wan6; uci -q delete network.wan; uci -q delete network.@device[0]
  uci set network.lan.device=\$d; uci -q delete network.lan.ipaddr; uci -q delete network.lan.netmask
  uci add_list network.lan.ipaddr=192.168.1.1/24; uci -q delete network.lan.ip6assign; uci commit network
  /etc/init.d/network restart >/dev/null 2>&1; sleep 3
  true"
# Vor der Box-Software. ping, weil es wie wget und das Programm die hosts-Datei
# liest (nslookup nicht); noch ohne Standardweg verlässt dabei nichts die Box.
PORTAL_IP=$(x box ping -c1 -W1 portal.voltpilot.de 2>&1 | sed -n 's/^PING [^ ]* (\([^)]*\)).*/\1/p')
if [ "$PORTAL_IP" != 127.0.0.1 ]; then
  echo "FEHLER: die Box löst portal.voltpilot.de auf '$PORTAL_IP' auf statt auf 127.0.0.1 - Abbruch, bevor ihre Software startet"
  exit 1
fi
ok "die Box löst portal.voltpilot.de auf 127.0.0.1 auf"
box_mango() { x box sh -c 'mkdir -p /tmp/sysinfo && echo glinet,gl-mt300n-v2 > /tmp/sysinfo/board_name'; }
box_mango
# Die Box spricht mit der Portal-Attrappe statt mit dem Portal (install.sh legt die Datei nur an, wenn sie fehlt).
sed "s#option portal_url .*#option portal_url '$ATTRAPPE_URL'#" "$REPO/edge-light/openwrt/files/etc/config/vp-edge-light" >"$TMP/vp-edge-light.uci"
docker cp "$TMP/vp-edge-light.uci" "$P-box:/etc/config/vp-edge-light"
x box sh -c '. /etc/openwrt_release; [ "$DISTRIB_RELEASE" = 25.12.7 ] && [ -z "$(sed -n "s/^root:\([^:]*\):.*/\1/p" /etc/shadow)" ]' &&
  ok "Box: frisches OpenWrt 25.12.7, root ohne Passwort" || nein "Box nicht im Ausgangszustand"

# Werkstatt-Dienst wie im Pod (Benutzer 10001, nur lesbar, ohne Capabilities)
# GERAET_PORTAL_URL ausdrücklich: seine Vorgabe ist das echte Portal.
API_ENV="-e VP_WERKSTATT_PORTAL_URL=$ATTRAPPE_URL -e VP_WERKSTATT_GERAET_PORTAL_URL=$ATTRAPPE_URL"
[ "$API" = 0 ] || API_ENV="$API_ENV -e VP_WERKSTATT_API_URL=$ATTRAPPE_URL -e VP_WERKSTATT_TOKEN_URL=$ATTRAPPE_URL/token -e VP_WERKSTATT_TECHNIKER_ADRESSE=10.10.32.50"
mkdir -p "$TMP/daten"
mv "$TMP/fassungen" "$TMP/daten/fassungen"
volumen_aus "$P-daten" "$TMP/daten" "$BILD_DIENST"
docker run --rm -u 0 -v "$P-daten:/d" --entrypoint chown "$BILD_DIENST" -R 10001:10001 /d
volumen_aus "$P-geheim" "$TMP/geheim" "$BILD_DIENST"
volumen_aus "$P-oeffentlich" "$TMP/oeffentlich" "$BILD_DIENST"
volumen_aus "$P-freigabe" "$TMP/freigabe" "$BILD_DIENST"
# shellcheck disable=SC2086 # API_ENV trägt bewusst mehrere Worte
docker run -d --name "$P-dienst" --network "$P-a-inet" --ip 198.51.100.241 \
  --read-only --tmpfs /tmp:rw,exec,size=64m,uid=10001 --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges \
  -v "$P-daten:/var/lib/vp-werkstatt-dienst" -v "$P-geheim:/etc/vp-werkstatt/geheim:ro" \
  -v "$P-oeffentlich:/etc/vp-werkstatt/oeffentlich:ro" -v "$P-freigabe:/etc/vp-werkstatt/freigabe:ro" \
  -e VP_WERKBANK_ADRESSE=198.51.100.50 -e VP_WERKBANK_SSH_QUELLEN=198.51.100.241 \
  -e VP_WERKSTATT_NOTFALL_PUB=/etc/vp-werkstatt/oeffentlich/voltpilot-notfall.pub \
  -e VP_WERKSTATT_PASSWORT_EMPFAENGER="$AGE_PUB" -e VP_WARTUNG_PUBKEY="$SERVER_PUB" -e VP_WARTUNG_ENDPUNKT=198.51.100.10 \
  -e VP_WERKSTATT_EDGE_BAUART=amd64 -e VP_WERKSTATT_TAKT=3s -e VOLTPILOT_LOGGING_FORMAT=json \
  $API_ENV "$BILD_DIENST" >/dev/null

# ── Lauf ─────────────────────────────────────────────────────────────────────
echo "== Lauf (ein Neustart der Box ist hier das Ende und der Neustart ihres Containers)"
zustand() { x dienst wget -qO- http://127.0.0.1:8101/zustand.json 2>/dev/null || echo '{}'; }
ende=$(($(date +%s) + 1500))
eingetragen=nein
geprobt=nein
letzter=""
while :; do
  # Ein reboot beendet den OpenWrt-Container: wie Strom weg und wieder da.
  if [ "$(docker inspect -f '{{.State.Running}}' "$P-box" 2>/dev/null)" = false ]; then
    docker start "$P-box" >/dev/null
    warte 180 x box ubus -t 5 call network.interface.lan status || true
    box_mango
  fi
  z=$(zustand)
  st=$(printf '%s' "$z" | jq -r '.lauf.zustand // "-"')
  schritt=$(printf '%s' "$z" | jq -r '.lauf.schritt // "-"')
  [ "$st/$schritt" = "$letzter" ] || { echo "   Lauf: $st $schritt"; letzter="$st/$schritt"; }
  case "$st" in
    fertig | angehalten) break ;;
  esac
  auf=$(printf '%s' "$z" | jq -r '.lauf.wartet_auf // ""')
  if [ "$API" = 1 ] && [ "$st" = wartet ]; then
    nein "mit API wartet der Lauf auf einen Handgriff ($auf)"
    break
  fi
  if [ "$st" = wartet ] && [ "$auf" = probe ] && [ "$geprobt" = nein ]; then
    # Die Probe im Fenster macht in V1a der Betreiber im Portal (hier nicht
    # nachgestellt, siehe wartung-anmeldung-probe.sh). Belegt wird: Der Tunnel
    # steht in diesem Moment noch, über das Werkstatt-Internet der Brücke.
    x box sh -c 'wg show wg_wartung latest-handshakes | awk "{print \$2}" | grep -qv "^0$"' &&
      ok "während der Probe steht der Tunnel (Handshake), der Weg über die Brücke ist noch da" || nein "Tunnel während der Probe unten"
    x dienst vp-werkstatt-dienst eingabe probe erledigt >/dev/null && ok "Probe bestätigt (kubectl exec … eingabe probe erledigt)" || nein "Probe-Eingabe abgelehnt"
    geprobt=ja
  fi
  if [ "$st" = wartet ] && [ "$auf" = tunnel_adresse ] && [ "$eingetragen" = nein ]; then
    k=$(printf '%s' "$z" | jq -r '.lauf.kennung')
    pub=$(x dienst wget -qO- "http://127.0.0.1:8101/laeufe/$k.json" | jq -r '[.[] | select(.schritt=="tunnel_schluessel" and .art=="schritt_belegt") | .beleg[] | select(.name=="tunnel_schluessel") | .wert][0]')
    ref=$(x dienst wget -qO- "http://127.0.0.1:8101/laeufe/$k.json" | jq -r '[.[] | select(.schritt=="programm" and .art=="schritt_belegt") | .beleg[] | select(.name=="referenz") | .wert][0]' | cut -d' ' -f1)
    # wie im Portal: Tunnel-Schlüssel hinterlegen, Adresse zuteilen
    soll "$pub" "$ref"
    warte 30 x server sh -c "wg show wg-wartung peers | grep -qF '$pub'" && ok "Wartungsserver kennt den Tunnel-Schlüssel der Box" || nein "Server ohne Peer"
    x dienst vp-werkstatt-dienst eingabe tunnel_adresse "$TUNNEL" >/dev/null && ok "Tunnel-Adresse eingetragen (kubectl exec … eingabe)" || nein "Eingabe abgelehnt"
    eingetragen=ja
  fi
  [ "$(date +%s)" -lt "$ende" ] || { nein "Lauf nach 25 Minuten nicht zu Ende"; break; }
  sleep 3
done

# ── Prüfen ───────────────────────────────────────────────────────────────────
z=$(zustand)
k=$(printf '%s' "$z" | jq -r '.lauf.kennung')
P_JSON=$(x dienst wget -qO- "http://127.0.0.1:8101/laeufe/$k.json" 2>/dev/null || echo '[]')
printf '%s\n' "$P_JSON" >"$TMP/protokoll.json"
beleg() { jq -r --arg s "$1" --arg n "$2" '[.[] | select(.schritt==$s and .art=="schritt_belegt") | .beleg[] | select(.name==$n) | .wert][0] // ""' "$TMP/protokoll.json"; }
st=$(printf '%s' "$z" | jq -r '.lauf.zustand')
if [ "$st" = fertig ]; then
  ok "Lauf fertig: $(printf '%s' "$z" | jq -r '.lauf.erledigt | join(" ")')"
else
  nein "Lauf $st im Schritt $(printf '%s' "$z" | jq -r '.lauf.schritt'): $(printf '%s' "$z" | jq -r '.lauf.grund')"
fi
case "$(beleg internet standardweg)" in *"via 192.168.1.2"*) ok "Werkstatt-Internet über die Brücke (PS-12 in der Probe)" ;; *) nein "internet: $(beleg internet standardweg)" ;; esac
case "$(beleg programm install)" in *"Pruefsumme auf dem Geraet bestaetigt"*) ok "install.sh aus dem Skriptstand: Prüfsumme auf der Box bestätigt" ;; *) nein "install: $(beleg programm install)" ;; esac
case "$(beleg programm update_bereit)" in ja) ok "update-bereit: Vertrauens-Set geprüft, Stand 77 aus dem Manifest" ;; *) nein "update_bereit: $(beleg programm update_bereit)" ;; esac
# kein_funkmodul ist hier richtig: dieses x86-64-Abbild hat kein Funkmodul (PS-14, nur an der echten Mango DE gemessen)
case "$(beleg einrichtung_wlan land)" in DE | kein_funkmodul) ok "Werkstatt (S1): Land $(beleg einrichtung_wlan land) (kein Funkmodul in dieser Probe, PS-14)" ;; *) nein "einrichtung_wlan land: $(beleg einrichtung_wlan land)" ;; esac
case "$(beleg einrichtung_wlan relayd)" in da) ok "Werkstatt (S1): Paket relayd auf der Box" ;; *) nein "einrichtung_wlan relayd: $(beleg einrichtung_wlan relayd)" ;; esac
# Direktvermarktung Stufe 5 (PS-D10 in der Werkstatt): echte Pakete, offline
# installiert aus dem Anhang, dessen Pruefsumme im signierten Manifest steht.
case "$(beleg direktvermarktung ergebnis)" in "bereit (ohne Profil, Tunnel aus)") ok "Direktvermarktung-bereit (Stufe 5): $(beleg direktvermarktung paket), Verwalter ohne Profil, Tunnel aus" ;; *) nein "direktvermarktung: $(beleg direktvermarktung ergebnis)" ;; esac
x box sh -c 'command -v openvpn >/dev/null' && ok "openvpn auf der Box - nur aus dem geprueften Anhang (apk add --no-network)" || nein "openvpn fehlt auf der Box"
case "$(beleg programm install)" in *"Pakete installiert (Pruefsumme auf dem Geraet bestaetigt, apk ohne Netz)"*) ok "install.sh: Paket-Anhang auf der Box gegen das Manifest bestaetigt" ;; *) nein "install (pakete): $(beleg programm install)" ;; esac
case "$(beleg fassungen manifest)" in *"Stand 77"*) ok "Manifest der Fassung aus dem Zwischenspeicher: $(beleg fassungen manifest)" ;; *) nein "manifest: $(beleg fassungen manifest)" ;; esac
x box sh -c '[ -s /etc/vp-edge-light/ota/trust-set.json ] && [ ! -L /etc/vp-edge-light/ota ] && grep -q "\"release_seq\":77" /etc/vp-edge-light/ota/current.json' &&
  ok "auf der Box: Vertrauens-Set und Stand im Flash" || nein "Vertrauens-Set/Stand auf der Box"
REF=$(beleg programm referenz | cut -d' ' -f1)
case "$REF" in edge-???????) ok "Referenz $REF mit gültigem Prüfzeichen" ;; *) nein "Referenz: $(beleg programm referenz)" ;; esac
case "$(beleg tunnel handshake)" in *"latest handshake"*) ok "Tunnel: $(beleg tunnel handshake)" ;; *) nein "Tunnel ohne Handshake" ;; esac
case "$(beleg tunnel abholer)" in *"Abholer laeuft,"*"letzte gueltige Antwort"*) ok "Abholer läuft mit gültiger Antwort des Wartungsservers" ;; *) nein "Abholer: $(beleg tunnel abholer)" ;; esac
case "$(beleg neustart host_schluessel)" in *"$(beleg erkennen host_schluessel | cut -d' ' -f2)"*) ok "Host-Schlüssel nach dem Neustart derselbe" ;; *) nein "Host-Schlüssel nach dem Neustart" ;; esac
x server grep -q "zertifikatsanfrage $REF vp-edge-core $FASSUNG" /srv/portal.log && ok "die Box meldet sich bei der Portal-Attrappe an, nicht beim Portal" || nein "keine Anmeldung der Box bei der Portal-Attrappe"

if [ "$API" = 1 ]; then
  echo "== Weg mit API"
  [ "$(beleg einloesen tunnel_adresse)" = "$TUNNEL" ] && ok "eingelöst durch die Box: Adresse $TUNNEL aus der Antwort" || nein "einloesen: $(beleg einloesen tunnel_adresse)"
  x server grep -q "eingeloest $REF fassung=$FASSUNG" /srv/portal.log && ok "die Portal-Attrappe hat die Signatur der Box geprüft und eingelöst" || nein "keine Einlösung im Portal"
  case "$(beleg probe neuer_versuch)" in "Connection timed out"*) ok "Probe über den Tunnel: nach dem Schließen $(beleg probe neuer_versuch | cut -c1-20)" ;; *) nein "neuer Versuch: $(beleg probe neuer_versuch)" ;; esac
  [ -n "$(beleg probe host_schluessel_tunnel)" ] && [ "$(beleg probe host_schluessel_tunnel)" = "$(beleg probe host_schluessel_lan)" ] &&
    ok "Host-Schlüssel durch den Tunnel = im LAN" || nein "Host-Schlüssel: $(beleg probe host_schluessel_tunnel) / $(beleg probe host_schluessel_lan)"
  FP_T=$(printf '%s\n' "$TECH_SSH_PUB" | ssh-keygen -lf - | awk '{print $2}')
  case "$(beleg probe box_log_anmeldung)" in *"$FP_T"*) ok "Box-Log nennt die Anmeldung des Techniker-Zugangs ($FP_T)" ;; *) nein "Box-Log: $(beleg probe box_log_anmeldung)" ;; esac
  [ -n "$(beleg probe box_log_ende)" ] && ok "Box-Log nennt das Ende: $(beleg probe box_log_ende | cut -c1-60)" || nein "Box-Log ohne Ende"
  x server grep -q "fenster geschlossen" /srv/portal.log && ok "Probe-Fenster der Einlösung vom Dienst geschlossen" || nein "Fenster nicht geschlossen"
  docker cp "$P-server:/srv/abnahme.json" "$TMP/abnahme.json" 2>/dev/null || echo '{}' >"$TMP/abnahme.json"
  [ "$(jq '.belege | length' "$TMP/abnahme.json")" = 12 ] && jq -e '.passwortAge | startswith("-----BEGIN AGE ENCRYPTED FILE-----")' "$TMP/abnahme.json" >/dev/null &&
    jq -e --arg fp "$FP_T" '.belege.anmeldeprobe | contains($fp)' "$TMP/abnahme.json" >/dev/null &&
    ok "Abnahme an die API: zwölf Belege, Passwort nur mit age, Anmeldeprobe des Dienstes" || nein "Abnahme: $(cat "$TMP/abnahme.json")"
  if docker logs "$P-dienst" 2>&1 | grep -qE 'wk-[a-z2-7]{26}' || grep -qE 'wk-[a-z2-7]{26}' "$TMP/protokoll.json"; then nein "Einmal-Code im Log oder Protokoll des Dienstes"; else ok "Einmal-Code in keinem Log und keinem Beleg"; fi
fi

# Passwort: nur verschlüsselt im Beleg, entschlüsselt meldet es an, nirgends im Klartext
beleg passwort passwort_age >"$TMP/pw.age"
if "$TMP/agewerkzeug" lies "$TMP/age.key" <"$TMP/pw.age" >"$TMP/pw" 2>/dev/null && [ -s "$TMP/pw" ]; then
  ok "Passwort im Beleg: nur mit dem age-Schlüssel lesbar"
  PW=$(tr -d '\n' <"$TMP/pw")
  docker cp "$TMP/pw" "$P-bruecke:/tmp/pw" >/dev/null
  x bruecke sh -c 'printf "#!/bin/sh\ncat /tmp/pw\n" > /tmp/ask; chmod 700 /tmp/ask'
  if x bruecke env SSH_ASKPASS=/tmp/ask SSH_ASKPASS_REQUIRE=force DISPLAY=x setsid ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    -o PubkeyAuthentication=no -o PreferredAuthentications=password -o NumberOfPasswordPrompts=1 -o ConnectTimeout=5 root@10.213.0.1 true </dev/null 2>/dev/null; then
    ok "mit dem entschlüsselten Passwort meldet sich root an der Box an"
  else
    nein "entschlüsseltes Passwort meldet nicht an"
  fi
  x bruecke rm -f /tmp/pw /tmp/ask
  if docker logs "$P-dienst" 2>&1 | grep -qF "$PW" || grep -qF "$PW" "$TMP/protokoll.json"; then nein "Passwort im Klartext in Log oder Protokoll"; else ok "Passwort in keinem Log und keinem Beleg"; fi
else
  nein "passwort_age nicht entschlüsselbar"
fi

# Die Box am Ende
N=$(x box sh -c 'grep -c . /etc/dropbear/authorized_keys' 2>/dev/null || echo 0)
FP_BOX=$(x box cat /etc/dropbear/authorized_keys | ssh-keygen -lf - | awk '{print $2}')
FP_N=$(ssh-keygen -lf "$TMP/notfall.pub" | awk '{print $2}')
[ "$N" = 1 ] && [ "$FP_BOX" = "$FP_N" ] && ok "auf der Box genau ein dauerhafter Schlüssel: der Notfall-Schlüssel" || nein "dauerhafte Schlüssel: $N ($FP_BOX)"
[ "$(x box uci -q get network.lan.ipaddr)" = 10.213.0.1/24 ] && ok "LAN auf 10.213.0.1/24 (Entscheid 6a)" || nein "LAN: $(x box uci -q get network.lan.ipaddr)"
x box sh -c '! uci -q get network.lan.gateway' && ok "Werkstatt-Internet aus der Netz-Einstellung entfernt" || nein "Weg über die Brücke steht noch"
[ "$(x box cat /etc/vp-edge-light/ref 2>/dev/null)" = "$REF" ] && ok "Referenz auf der Box = Beleg" || nein "Referenz auf der Box"
# Am Ende hat die Box keinen Standardweg mehr: Der Tunnel (frischer Handshake
# belegt in der Neustart-Probe) kommt beim Kunden über WAN wieder hoch; ohne Weg
# hält OpenWrt wg_wartung unten.
[ -z "$(x box ip -4 route show default)" ] && [ "$(x box uci -q get network.wg_wartung.proto)" = wireguard ] &&
  ok "Box am Ende ohne Standardweg, Tunnel eingerichtet (kommt beim Kunden über WAN)" || nein "Box am Ende: Standardweg oder Tunnel"
case "$(beleg neustart handshake)" in *"latest handshake"*) ok "Neustart-Probe: $(beleg neustart handshake)" ;; *) nein "Neustart-Probe ohne Handshake" ;; esac
x bruecke /usr/local/sbin/vp-werkbank-pruefen >/dev/null && ok "Brücke: vp-werkbank-pruefen besteht" || nein "Brücke: pruefen"
docker logs "$P-dienst" 2>&1 | grep -v '^{' | grep -q . && nein "Zeile ohne JSON im Log des Dienstes" || ok "jede Log-Zeile des Dienstes ist JSON"

if [ "$FERNLAUF" = 1 ]; then
  echo "== Fernlauf durch den Wartungstunnel (vp-update-vor-zuordnung S1)"
  # Beim Installateur hat die Box wieder einen Weg ins Netz (hier über die
  # Brücke); sie wartet auf ihr Kundenkonto, hängt im Tunnel und fragt nach
  # Schlüsseln.
  x box sh -c 'uci set network.lan.gateway=10.213.0.2; uci commit network; /etc/init.d/network reload' >/dev/null 2>&1
  handshake_frisch() { x box sh -c 't=$(wg show wg_wartung latest-handshakes | awk "{print \$2}"); [ -n "$t" ] && [ "$t" != 0 ] && [ $(( $(date +%s) - t )) -lt 60 ]'; }
  warte 180 handshake_frisch && ok "Box im Tunnel (frischer Handshake), wartet auf ihr Kundenkonto" || nein "Box kommt nicht in den Tunnel"
  HOST_BOX=$(beleg probe host_schluessel_tunnel)
  ID_VORHER=$(x box sh -c 'find /etc/vp-edge-light/identity -type f | sort | xargs sha256sum' 2>/dev/null)
  [ -n "$ID_VORHER" ] && ok "Box hat ihre Identität (Geräteschlüssel, nie in der Sicherung)" || nein "keine Identität auf der Box"
  # belegt <schritt>: der Dienst hat den Schritt des letzten Fernlaufs als belegt gemeldet
  belegt() { jq -e --arg s "$1" 'select(.schritt == $s and .zustand == "belegt")' "$TMP/fl-schritte.json" >/dev/null 2>&1 && \
    [ -n "$(jq -c --arg s "$1" 'select(.schritt == $s and .zustand == "belegt")' "$TMP/fl-schritte.json")" ]; }
  # fernlauf <fassung> <seq> <programm-sha> <erwartetes-ergebnis>: wie der Knopf in der Akte
  fernlauf() {
    printf '{"edgeRef":"%s","fassungVorher":"%s","hostSchluessel":"%s","ziel":{"fassung":"%s","quelle":"https://probe.invalid/edge/%s/","programm_sha256":"%s","skripte_sha256":"%s","release_seq":%s}}\n' \
      "$REF" "$FASSUNG" "$HOST_BOX" "$1" "$1" "$3" "$SKR_SHA" "$2" >"$TMP/fernlauf.json"
    docker cp "$TMP/fernlauf.json" "$P-server:/srv/fernlauf-auftrag.json"
    FL_ID=$(x server /opt/vptd/portal-attrappe -anlegen /srv/fernlauf-auftrag.json)
    fl_ende=$(($(date +%s) + 900))
    until x server test -s "/srv/fernlauf-$FL_ID.json"; do
      [ "$(date +%s)" -lt "$fl_ende" ] || { nein "Fernlauf $1 nach 15 Minuten ohne Ergebnis"; return; }
      sleep 3
    done
    docker cp "$P-server:/srv/fernlauf-$FL_ID.json" "$TMP/fl-ergebnis.json"
    docker cp "$P-server:/srv/fernlauf-$FL_ID.schritte" "$TMP/fl-schritte.json"
    erg=$(jq -r .ergebnis "$TMP/fl-ergebnis.json")
    echo "   Fernlauf auf $1: $erg ($(jq -r '[.schritt, .grund // ""] | join(": ")' "$TMP/fl-ergebnis.json" | cut -c1-160))"
    [ "$erg" = "$4" ] && ok "Fernlauf auf $1 endet $4" || nein "Fernlauf auf $1: $(cat "$TMP/fl-ergebnis.json")"
    belegt fenster_zu && x server grep -q "fernlauf fenster geschlossen" /srv/portal.log &&
      ok "Fenster des Auftrags vom Dienst geschlossen" || nein "Fenster nicht geschlossen"
  }

  fernlauf "$FASSUNG_FALSCH" 79 "$FALSCH_SHA" zurueck
  jq -e '.schritt == "neustart" and (.grund | contains("edge-light-2026.11.9"))' "$TMP/fl-ergebnis.json" >/dev/null &&
    ok "die falsch startende Fassung fällt im Schritt neustart auf" || nein "Rücknahme aus falschem Grund"
  belegt zurueck && ok "Rücknahme belegt: $(jq -r 'select(.schritt == "zurueck" and .zustand == "belegt") | .zeile' "$TMP/fl-schritte.json")" || nein "Rücknahme nicht belegt"
  [ "$(x box wget -qO- http://127.0.0.1:8484/health | jq -r .version)" = "$FASSUNG" ] && ok "nach der Rücknahme läuft wieder $FASSUNG" || nein "nach der Rücknahme läuft nicht $FASSUNG"
  x box grep -q '"release_seq":77' /etc/vp-edge-light/ota/current.json && ok "Stand 77 wieder im Flash" || nein "current.json nach der Rücknahme"

  fernlauf "$FASSUNG_NEU" 78 "$NEU_SHA" fertig
  H=$(x box wget -qO- http://127.0.0.1:8484/health)
  [ "$(printf '%s' "$H" | jq -r .version)" = "$FASSUNG_NEU" ] && [ "$(printf '%s' "$H" | jq -r .ota_update.current_seq)" = 78 ] &&
    ok "/health: $FASSUNG_NEU, bestätigter Stand 78 (update-bereit)" || nein "/health nach dem Fernlauf: $H"
  fehlt=""
  for s in anmelden bestand fassungen sichern aufspielen neustart meldet_sich tunnel; do
    belegt "$s" || fehlt="$fehlt $s"
  done
  [ -z "$fehlt" ] && ok "alle Schritte belegt: anmelden bis tunnel" || nein "Schritte nicht belegt:$fehlt"
  jq -e '.belege.fassungen | contains("gegen die eingebackene Wurzel geprüft")' "$TMP/fl-ergebnis.json" >/dev/null &&
    ok "Signatur gegen die eingebackene Wurzel geprüft: $(jq -r .belege.fassungen "$TMP/fl-ergebnis.json" | cut -c1-90)" || nein "Signatur nicht belegt"
  x server grep -q "zertifikatsanfrage $REF vp-edge-core $FASSUNG_NEU" /srv/portal.log && ok "die Plattform hört die Box mit $FASSUNG_NEU" || nein "keine Zertifikatsanfrage mit $FASSUNG_NEU"
  P_FL=$(x dienst sh -c 'cat /var/lib/vp-werkstatt-dienst/fernlaeufe/*.jsonl' 2>/dev/null)
  case "$P_FL" in *"Sitzung im Tunnel blieb über install.sh hinweg stehen"*) ok "die Sitzung im Tunnel übersteht install.sh (Firewall neu geladen)" ;;
    *"nach install.sh neu angemeldet"*) ok "nach install.sh (Firewall neu geladen) neu angemeldet, Lauf ging weiter" ;;
    *) nein "Beleg zur Sitzung über install.sh fehlt" ;; esac
  warte 60 handshake_frisch && ok "Tunnel steht nach dem Fernlauf" || nein "Tunnel nach dem Fernlauf"
  [ "$(x box sh -c 'find /etc/vp-edge-light/identity -type f | sort | xargs sha256sum' 2>/dev/null)" = "$ID_VORHER" ] &&
    ok "Identität der Box unverändert" || nein "Identität der Box verändert"
  x box sh -c 'command -v relayd >/dev/null' && ok "relayd auf der Box" || nein "relayd fehlt"
  if printf '%s' "$P_FL" | grep -qE 'PRIVATE KEY|BEGIN EC|device\.key' || docker logs "$P-dienst" 2>&1 | grep -qE 'PRIVATE KEY|BEGIN EC'; then
    nein "Schlüsselmaterial in Protokoll oder Log des Fernlaufs"
  else
    ok "kein Schlüssel in Protokoll und Log des Fernlaufs"
  fi
fi

echo
if [ "$fehler" = 0 ]; then echo "Probe eines Laufs ab OpenWrt: alles bestanden"; else
  echo "Probe eines Laufs ab OpenWrt: FEHLER"
  docker logs "$P-dienst" 2>&1 | tail -n 30
fi
exit "$fehler"
