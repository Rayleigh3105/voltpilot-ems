#!/usr/bin/env bash
# Selbsttest fuer tools/ci/mit-zeitgrenze.sh.
#
#   tools/ci/test-mit-zeitgrenze.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

PASS=0
FAIL=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ok() {
	PASS=$((PASS + 1))
	printf '  ok   %s\n' "$1"
}
bad() {
	FAIL=$((FAIL + 1))
	printf '  FAIL %s\n     erwartet: %s\n     bekommen: %s\n' "$1" "$2" "$3"
}
eq() {
	if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "$2" "$3"; fi
}

echo "== normaler Befehl: Exitcode und Log unveraendert, kein Abbruchvermerk =="
rc=0
"$HERE/mit-zeitgrenze.sh" 1 "$TMP/normal.log" bash -c 'echo hallo; exit 3' >/dev/null || rc=$?
eq "Exitcode 3 wird durchgereicht" "3" "$rc"
eq "Ausgabe steht im Log" "hallo" "$(cat "$TMP/normal.log")"

rc=0
"$HERE/mit-zeitgrenze.sh" 1 "$TMP/gruen.log" bash -c 'echo fertig' >/dev/null || rc=$?
eq "Exitcode 0 bleibt 0" "0" "$rc"

echo
echo "== Zeitgrenze: der Befehl UND sein Kindprozess enden, der Vermerk steht im Log =="
# Der aeussere bash wartet auf ein Kind (sleep): `timeout` muss die ganze
# Prozessgruppe beenden, sonst hielte das Kind die tee-Pipe offen und der
# Schritt hinge weiter (genau der Fall Maven-JVM unter api-teil.sh).
start=$(date +%s)
rc=0
"$HERE/mit-zeitgrenze.sh" 0.05 "$TMP/abbruch.log" bash -c 'sleep 120; echo nie' >/dev/null || rc=$?
dauer=$(( $(date +%s) - start ))
eq "Exitcode 124 (Abbruch durch die Grenze)" "124" "$rc"
if [ "$dauer" -lt 60 ]; then
	ok "kehrt sofort zurueck ($dauer s), das Kind haelt die Pipe nicht offen"
else
	bad "kehrt sofort zurueck" "deutlich unter 60 s" "$dauer s"
fi
case "$(cat "$TMP/abbruch.log")" in
*"durch die Schritt-Zeitgrenze beendet (exit 124)"*) ok "der Abbruchvermerk steht im Log" ;;
*) bad "der Abbruchvermerk steht im Log" "Vermerk vorhanden" "$(cat "$TMP/abbruch.log")" ;;
esac
case "$(cat "$TMP/abbruch.log")" in
*nie*) bad "der Befehl lief nicht weiter" "kein 'nie' im Log" "$(cat "$TMP/abbruch.log")" ;;
*) ok "der Befehl lief nicht weiter" ;;
esac

echo
echo "== zu wenige Argumente bricht laut ab =="
rc=0
"$HERE/mit-zeitgrenze.sh" 1 "$TMP/x.log" >/dev/null 2>&1 || rc=$?
eq "ohne Befehl: exit 2" "2" "$rc"

echo
echo "$PASS ok, $FAIL FAIL"
[ "$FAIL" -eq 0 ]
