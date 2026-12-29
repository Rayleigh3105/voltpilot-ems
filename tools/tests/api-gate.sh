#!/usr/bin/env bash
# api-gate.sh - die api-Tests, die die Build-&-Deploy-Pruefung vor einem Release laufen laesst.
# Eine Auswahl nach Namen, nicht nach Liste: alle Architekturtests, die vier Pflichtklassen
# (Projektregel fuer API-PRs) und die Klassen zu Paketen, Kundenakte, Angebot, Umstellung,
# Klicktest, Bestand und Migrationen. Alle uebrigen api-Klassen laufen nachts
# (.forgejo/workflows/nightly-tests.yaml, api-teil.sh), nichts wird aus der Suite entfernt.
# Mit --liste nur die Klassen ausgeben, ohne Maven.
set -euo pipefail
liste=false
if [ "${1:-}" = "--liste" ]; then liste=true; shift; fi
cd "$(dirname "$0")/../../services/api"
klassen=$(find src/test/java -name '*Test.java' \
  | sed -e 's#^src/test/java/##' -e 's#\.java$##' -e 's#/#.#g' \
  | LC_ALL=C sort \
  | grep -E 'ArchitekturTest|KundenbereichBeendetApiTest|RegistryPushJeBoxApiTest|KundeDatenBestandMigrationTest|LoeschzugIndexdeckungTest|Paket|Kunde|Angebot|Umstell|Klicktest|Bestand|Migration')
if [ -z "$klassen" ]; then
  echo "api-gate.sh: keine Klasse gewaehlt - die Auswahl ist leer, das ist ein Fehler" >&2
  exit 1
fi
if $liste; then
  printf '%s\n' "$klassen"
  exit 0
fi
./mvnw -B test -Dtest="$(printf '%s\n' "$klassen" | paste -sd, -)"
