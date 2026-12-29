#!/usr/bin/env bash
# Die Pruefungen von Edge Light, ohne Hardware:
#
#   1. die gemeinsamen Vektoren sind aus den aktuellen JS-Modulen erzeugt
#      (Node-RED bleibt die Quelle der Wahrheit),
#   2. die Go-Zwillinge (solarmanv5, deyedecode, goeapi, verbraucherregel,
#      huaweidecode, kacoserial, modbusprofil, einmalschreiben, messwerte, wagobild, froniusapi,
#      kostalplenticore, kacohttp, aiswei, steuerplan) stimmen mit ihnen
#      ueberein; der gemeinsame Modbus-TCP-Client (modbustcp),
#   3. die Go-Schicht 1 (layer1) inklusive des Integrationstests
#      "unveraenderter Kern + Go-Schicht 1", ihr Start in beiden Programmen
#      (kernmain: Edge Light und Edge Industrie) und die Geraetesuche
#      (geraetesuche, gegen simulierte Geraete); der Kern der Steuerlogik
#      (logik) und ihr Mitlauf (logiklauf), das eigene Modbus-Geraet mit
#      Schreibwerten (modbusgeraet),
#   4. die SPS-Bibliothek (sps/codesys) stimmt mit den Vertragsvektoren des
#      Erzeuger-Bilds, des Koppelbilds und des WAGO-Bilds ueberein,
#   5. das Programm laesst sich fuer MIPS bauen (der Mango),
#   6. es laesst sich fuer ARMv7 bauen (Edge Industrie auf dem WAGO PFC200),
#      und der Loader des PFC200 spricht wortgleich das Update-Protokoll des
#      Mango-Loaders (edge-industrie/scripts/loader-abgleich.sh); die
#      Modellangabe der Box (geraet),
#   7. das Release-Programm ist nie der Pruefstand-Build (der Build-Tag
#      `pruefstand` oeffnet die Steuerung ohne Freigabe),
#   8. das Tunnel-Programm von Edge Industrie (edge-industrie/wartung, vp-wartung): seine
#      Tests mit echtem WireGuard ueber die Schleife des Rechners, der Bau fuer
#      ARMv7, und die Pruefregel der Schluesselausgabe auf beiden Box-Seiten
#      gegen dieselben Faelle (pruefregel-abgleich.sh).
#
#   edge-light/scripts/test.sh
# shellcheck source=edge-light/scripts/lib.sh
source "$(dirname "$0")/lib.sh"

NODERED="$REPO_ROOT/edge-app/nodered"

echo "--- 1. gemeinsame Vektoren (JS)"
if command -v node >/dev/null 2>&1; then
  node --test "$NODERED/deye/deye-decode-vectors.test.js" "$NODERED/deye/solarman-v5-vectors.test.js" \
    "$NODERED/goe/goe-api-vectors.test.js" "$NODERED/huawei/huawei-decode-vectors.test.js" \
    "$NODERED/kaco/kaco-serial-vectors.test.js" "$NODERED/sunspec/sunspec-live-vectors.test.js" \
    "$NODERED/measurements/erzeuger-laufzeit-vectors.test.js" "$NODERED/modbus-tcp-vectors.test.js" \
    "$NODERED/register-write-vectors.test.js" "$NODERED/measurements/measurement-driver-vectors.test.js" \
    "$NODERED/measurements/measurement-planner-vectors.test.js" "$NODERED/measurements/measurement-runtime-vectors.test.js" \
    "$NODERED/measurements/wago-vectors.test.js" "$NODERED/fronius/solar-api-vectors.test.js" \
    "$NODERED/kostal/kostal-decode-vectors.test.js" "$NODERED/kaco/kaco-http-vectors.test.js" \
    "$NODERED/kaco/aiswei-decode-vectors.test.js" "$NODERED/kostal/kostal-dxs-vectors.test.js" \
    "$NODERED/kostal/kostal-piko-rtu-vectors.test.js" "$NODERED/steuerplan-vectors.test.js" \
    "$NODERED/steuerplan-abregelung-vectors.test.js"
  # Verbraucherregel (vp-consumer-policy): die Vektoren kommen aus der JS-Referenz.
  node "$NODERED/vp-palette/test/verbraucherregel-vectors.gen.js" --check
  # Messwerte-Bibliothek: Katalog und Budget-Vertrag, die Edge Light einbettet,
  # sind dieselben wie im Paket der Docker-Box.
  if command -v python3 >/dev/null 2>&1; then
    python3 "$REPO_ROOT/catalog/measurement-points/tools/package_edge_runtime.py" --check
  fi
else
  echo "    uebersprungen: node fehlt (die Go-Seite prueft die committeten Vektoren trotzdem)"
fi

echo "--- 2.+3. Go-Zwillinge und Schicht 1 (mit Race-Detector)"
go_run -- vet ./internal/solarmanv5/... ./internal/deyedecode/... ./internal/goeapi/... ./internal/huaweidecode/... ./internal/kacoserial/... ./internal/sunspeclive/... ./internal/erzeugerbild/... ./internal/koppelbild/... ./internal/shellyem/... ./internal/componentapply/... ./internal/modbustcp/... ./internal/modbusprofil/... ./internal/einmalschreiben/... ./internal/messwerte/... ./internal/wagobild/... ./internal/froniusapi/... ./internal/kostalplenticore/... ./internal/kacohttp/... ./internal/aiswei/... ./internal/jsnum/... ./internal/kostaldxs/... ./internal/kostalrtu/... ./internal/verbraucherregel/... ./internal/flowdeploy/... ./internal/layer1/... ./internal/kernmain/... ./internal/edgemain/... ./internal/geraetesuche/... ./internal/otalight/... ./internal/loaderstand/... ./internal/wlanstand/... ./internal/flashdatei/... ./internal/geraet/... ./internal/logik/... ./internal/logiklauf/... ./internal/modbusgeraet/... ./internal/steuerplan/... ./internal/vermarktertunnel/... ./internal/direktvermarkter/... ./cmd/vp-edge-light/ ./cmd/vp-solarman-sim/ ./cmd/vp-geraete-sim/ ./cmd/vp-lese-probe/
go_run CGO_ENABLED=1 -- test -count=1 -race ./internal/solarmanv5/... ./internal/deyedecode/... ./internal/goeapi/... ./internal/huaweidecode/... ./internal/kacoserial/... ./internal/sunspeclive/... ./internal/erzeugerbild/... ./internal/koppelbild/... ./internal/shellyem/... ./internal/componentapply/... ./internal/modbustcp/... ./internal/modbusprofil/... ./internal/einmalschreiben/... ./internal/messwerte/... ./internal/wagobild/... ./internal/froniusapi/... ./internal/kostalplenticore/... ./internal/kacohttp/... ./internal/aiswei/... ./internal/jsnum/... ./internal/kostaldxs/... ./internal/kostalrtu/... ./internal/verbraucherregel/... ./internal/flowdeploy/... ./internal/layer1/... ./internal/kernmain/... ./internal/geraetesuche/... ./internal/otalight/... ./internal/loaderstand/... ./internal/wlanstand/... ./internal/flashdatei/... ./internal/geraet/... ./internal/logik/... ./internal/logiklauf/... ./internal/modbusgeraet/... ./internal/steuerplan/... ./internal/vermarktertunnel/... ./internal/direktvermarkter/...
# Das Update im Programm (Konzept vp-edge-light-update, K3): laden, pruefen,
# Probe - und die Lader-Pflege des bestaetigten Programms (Loader-Selbstupdate).
go_run CGO_ENABLED=1 -- test -count=1 -race -run 'EdgeLight' ./internal/agent/
# Steuerlogik (Stufe 2): der Kern laeuft auf beiden Box-Arten mit, ohne zu schalten.
# Klima, Heizung, Kaelte (K2/K3): das eigene Modbus-Geraet mit Schreibwerten liest
# und schreibt der Core selbst, gegen ein gestelltes Geraet.
go_run CGO_ENABLED=1 -- test -count=1 -race -run 'Steuerlogik|LogikQuelle|LogikBefehle|ModbusGeraet|KlimaLogik|KuehlraumLogik' ./internal/agent/
# Koppelbild (PFC200 Stufe 4): Herzschlag-Block, Fahrplan-Grenze an den Stellplatz,
# Schalt-Test ueber Schicht 1; die Stellplatz-Faehigkeiten am Schiedsrichter.
go_run CGO_ENABLED=1 -- test -count=1 -race -run 'KoppelStatus|FahrplanGrenze|KoppelTest' ./internal/agent/ ./internal/probe/
go_run CGO_ENABLED=1 -- test -count=1 -race -run 'Stellplaetze' ./internal/entities/

echo "--- 4. SPS-Bibliothek (CODESYS) gegen die Vertragsvektoren des Erzeuger-Bilds, des Koppelbilds und des WAGO-Bilds"
if command -v python3 >/dev/null 2>&1; then
  python3 "$REPO_ROOT/sps/codesys/pruefer/pruefe.py"
else
  echo "    uebersprungen: python3 fehlt"
fi
echo "--- 5. MIPS-Build (Mango)"
go_run GOOS=linux GOARCH=mipsle GOMIPS=softfloat CGO_ENABLED=0 -- build -o /dev/null ./cmd/vp-edge-light

echo "--- 6. ARMv7-Build und Loader-Abgleich (Edge Industrie, WAGO PFC200)"
go_run GOOS=linux GOARCH=arm GOARM=7 CGO_ENABLED=0 -- build -o /dev/null ./cmd/vp-edge-industrie
"$REPO_ROOT/edge-industrie/scripts/loader-abgleich.sh"

echo "--- 7. Release-Programm ohne Pruefstand-Tag, Pruefstand-Build baut"
rel_dist="$(mktemp -d)"
trap 'rm -rf "${rel_dist:?}"' EXIT
VP_LIGHT_DIST="$rel_dist" "$LIGHT_DIR/scripts/build.sh" amd64 >/dev/null
build_info="$(go_run -- version -m "$rel_dist/vp-edge-light-linux-amd64")"
case "$build_info" in
  *pruefstand*)
    echo "FEHLER: das Release-Programm traegt den Pruefstand-Tag" >&2
    exit 1
    ;;
  *"build"*"GOOS=linux"*) ;;
  *)
    echo "FEHLER: das Release-Programm nennt keine Build-Angaben" >&2
    exit 1
    ;;
esac
if GOFLAGS=-tags=pruefstand "$LIGHT_DIR/scripts/build.sh" amd64 >/dev/null 2>&1; then
  echo "FEHLER: build.sh baut mit dem Pruefstand-Tag" >&2
  exit 1
fi
if GOFLAGS=-tags=pruefstand VP_INDUSTRIE_DIST="$rel_dist" "$REPO_ROOT/edge-industrie/scripts/build.sh" >/dev/null 2>&1; then
  echo "FEHLER: edge-industrie/scripts/build.sh baut mit dem Pruefstand-Tag" >&2
  exit 1
fi
go_run -- build -tags pruefstand -o /dev/null ./cmd/vp-edge-light
go_run -- build -tags pruefstand -o /dev/null ./cmd/vp-edge-industrie
echo "    Release ohne Tag, build.sh verweigert ihn, Pruefstand-Build baut"

echo "--- 8. Tunnel-Programm von Edge Industrie (vp-wartung) und die Pruefregel der Schluesselausgabe"
VP_GO_DIR="$WARTUNG_DIR" go_run -- vet ./...
VP_GO_DIR="$WARTUNG_DIR" go_run CGO_ENABLED=1 -- test -count=1 -race ./...
VP_GO_DIR="$WARTUNG_DIR" go_run GOOS=linux GOARCH=arm GOARM=7 CGO_ENABLED=0 -- vet ./...
VP_GO_DIR="$WARTUNG_DIR" go_run GOOS=linux GOARCH=arm GOARM=7 CGO_ENABLED=0 -- build -o /dev/null ./cmd/vp-wartung
"$LIGHT_DIR/scripts/pruefregel-abgleich.sh"

echo "--- alles gruen"
