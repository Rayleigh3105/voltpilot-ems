#!/usr/bin/env bash
# mit-zeitgrenze.sh <minuten> <log-datei> <befehl ...> - fuehrt den Befehl mit
# eigener Zeitgrenze aus; die Ausgabe geht nach stdout UND in <log-datei>.
#
# Warum nicht nur `timeout-minutes` am Job (Lauf 715, api-4): bricht die
# JOB-Zeitgrenze einen Lauf ab, laeuft der Schritt "CI-Fehlerbericht"
# (`if: failure()`) nicht mehr - die Nacht war rot ohne jeden Bericht in der
# CI-Issue. Eine SCHRITT-Grenze unterhalb der Job-Grenze laesst den Schritt
# scheitern statt den Job abzubrechen; der Berichtsschritt laeuft dann wie
# bei jedem anderen roten Schritt (belegt durch jeden bisherigen Bericht,
# z. B. Lauf 713).
#
# Eigener Waechter statt coreutils `timeout`: das Werkzeug fehlt auf macOS
# (lokale Laeufe, Selbsttest), und die Grenze muss die ganze PROZESSGRUPPE
# beenden - eine Maven-JVM unter api-teil.sh ueberlebte sonst ihre Shell und
# hielte die tee-Pipe offen, der Schritt hinge trotz Grenze weiter
# (test-mit-zeitgrenze.sh belegt das mit einem Kindprozess). `set -m` gibt
# dem Hintergrundjob eine eigene Prozessgruppe, der Waechter beendet sie nach
# Ablauf mit TERM und nach 120 s Nachfrist mit KILL.
#
# Bei Abbruch durch die Grenze steht der Grund als letzte Zeile im Log, damit
# der Fehlerbericht ihn zeigt, und der Exitcode ist 124 (wie bei timeout(1));
# jeder andere Exitcode des Befehls wird unveraendert weitergegeben.
set -uo pipefail

if [ "$#" -lt 3 ]; then
	echo "Verwendung: $0 <minuten> <log-datei> <befehl ...>" >&2
	exit 2
fi

minuten="$1"
log="$2"
shift 2
sekunden="$(awk "BEGIN { print int(($minuten) * 60) }")"

flagge="$(mktemp)"
rm -f "$flagge"

set -m
{ "$@" 2>&1 | tee -- "$log"; } &
befehl_pgid=$!

{
	sleep "$sekunden"
	touch "$flagge"
	kill -TERM -- "-$befehl_pgid" 2>/dev/null
	sleep 120
	kill -KILL -- "-$befehl_pgid" 2>/dev/null
} &
waechter_pgid=$!

rc=0
wait "$befehl_pgid" || rc=$?
kill -TERM -- "-$waechter_pgid" 2>/dev/null
wait "$waechter_pgid" 2>/dev/null || true

if [ -e "$flagge" ]; then
	rm -f "$flagge"
	rc=124
	echo "[ci] Schritt nach ${minuten} min durch die Schritt-Zeitgrenze beendet (exit $rc); der Berichtsschritt laeuft noch." | tee -a "$log"
fi
exit "$rc"
