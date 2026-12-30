#!/usr/bin/env bash
# report-failure.sh <job-titel> <log-datei> [weitere log-dateien ...]
#
# Macht einen roten Lauf ohne Browser lesbar: haengt die ersten Fehlerzeilen
# UND die letzten ~200 Zeilen jeder angegebenen Log-Datei als Kommentar an
# eine feste, idempotent gefundene-oder-angelegte Forgejo-Issue (Titel
# ${REPORT_FAILURE_ISSUE_TITLE:-"CI: automatische Fehlermeldungen"}). Die
# Forgejo-API dieser Version hat keine Log-Route (actions/{jobs,runs}/logs
# antworten 404); dieser Weg braucht darum nur die vorhandenen Secrets
# FORGEJO_USERNAME/FORGEJO_PASSWORD (Basic gegen die REST-API, wie schon fuer
# die Registry) - kein neues Geheimnis.
#
# Die letzten 200 Zeilen allein reichen oft nicht: ein Teardown nach einem
# roten Build (Hikari/Postgres-Verbindungsabbau, Spring-Context-Shutdown)
# haengt oft NACH der eigentlichen Fehlermeldung noch Rauschen an, das die
# echte Ursache aus dem Tail-Fenster drueckt (beobachtet in Lauf 661:
# "password authentication failed" beim Pool-Abbau, nicht die Ursache
# selbst). Darum sucht report_failure_first_error_excerpt zusaetzlich die
# erste Zeile, die wie eine echte Testfehlermeldung aussieht (Maven
# "<<< FAILURE!"/"<<< ERROR!"/"Tests run: N, Failures|Errors: >0", pytest
# "FAILED "/"ERROR "/"=== FAILURES ===") und haengt ab dort einen Ausschnitt
# an - vor dem unveraenderten Tail der letzten 200 Zeilen.
#
# Fuer Maven-Logs kommt ein "Klassenbild" dazu: welche Testklassen begonnen
# und (nicht) beendet wurden, und die langsamsten Klassen mit Dauer. Grund
# (Lauf 715, api-4): wird ein Teil von einer Zeitgrenze beendet, steht die
# Ursache nicht in den letzten Zeilen - lesbar ist sie nur als "welche Klasse
# lief zuletzt an und wurde nie fertig, und wohin ging die Zeit".
#
# Absichtlich klein und ohne Workflow-Bezug, damit der nightly-Lauf denselben
# Weg spaeter ohne Aenderung hier mitbenutzen kann. Fehlende Log-Dateien
# werden stillschweigend ausgelassen (ein fruehgescheiterter Schritt laesst
# spaetere Schritte nie laufen, ihre Log-Datei existiert dann nicht).
set -euo pipefail

# report_failure_first_error_excerpt <log-datei> - gibt bis zu 200 Zeilen ab
# der ersten erkennbaren Testfehlermeldung aus, leer wenn keine gefunden
# wird (dann bleibt nur der Tail uebrig, wie vorher).
report_failure_first_error_excerpt() {
	local log="$1" line
	line="$(grep -n -m1 -E \
		'<<< FAILURE!|<<< ERROR!|Tests run: [0-9]+, Failures: [1-9]|Tests run: [0-9]+, Errors: [1-9]|^\[ERROR\]|^FAILED |^ERROR |^=+ FAILURES =+' \
		"$log" 2>/dev/null | head -n1 | cut -d: -f1 || true)"
	[ -n "$line" ] || return 0
	# `|| true`: auf einem grossen Log (reale Maven-/Pytest-Laeufe, oft weit
	# ueber 200 Zeilen ab der Fehlerstelle) schliesst `head` die Pipe, sobald
	# seine 200 Zeilen stehen, waehrend `tail` noch mehr schreiben will -
	# SIGPIPE, `tail` endet mit 141. Unter `set -o pipefail` (oben gesetzt)
	# wird das zum Exitcode dieser Funktion und riss das ganze Skript vor dem
	# Posten ab (beobachtet: alle Berichte seit #2031 blieben aus, weil jeder
	# echte CI-Log laenger als 200 Zeilen ab der Fehlerstelle ist - der
	# Selbsttest traf das nie, seine Testlogs sind klein genug, dass `tail`
	# fertig schreibt, bevor `head` die Pipe schliesst). `head` hat seine
	# Ausgabe in jedem Fall schon vollstaendig geliefert, wenn das passiert.
	tail -n "+$line" "$log" | head -n 200 || true
}

# report_failure_maven_klassenbild <log-datei> - fasst fuer ein Maven-Log
# zusammen, welche Testklassen begonnen und (nicht) beendet wurden und welche
# am laengsten liefen; leer fuer Logs ohne Surefire-"Running"-Zeilen.
report_failure_maven_klassenbild() {
	python3 - "$1" <<'PYEOF' || true
import re, sys

begonnen = []
beendet = {}
rot = set()
r_run = re.compile(r"\[INFO\] Running (\S+)")
r_done = re.compile(r"Tests run:.*Time elapsed: ([0-9][0-9.,]*) s.*-- in (\S+)")
with open(sys.argv[1], errors="replace") as f:
    for zeile in f:
        m = r_run.search(zeile)
        if m:
            begonnen.append(m.group(1))
            continue
        m = r_done.search(zeile)
        if m:
            beendet[m.group(2)] = float(m.group(1).replace(",", "."))
            if "FAILURE!" in zeile or "ERROR!" in zeile:
                rot.add(m.group(2))
if not begonnen:
    sys.exit(0)
offen = [k for k in begonnen if k not in beendet]
print(f"Begonnen: {len(begonnen)} Klassen, beendet: {len(beendet)}"
      f" (davon rot: {len(rot)}), Dauer der beendeten zusammen: {sum(beendet.values()) / 60:.1f} min")
if offen:
    print()
    print("Begonnen, aber nicht beendet (hier hing oder endete der Teil):")
    for k in offen:
        print("  " + k)
print()
print("Zuletzt begonnen:")
for k in begonnen[-5:]:
    print("  " + k + ("" if k in beendet else "  <- nicht beendet"))
print()
print("Langsamste beendete Klassen:")
for k, s in sorted(beendet.items(), key=lambda kv: -kv[1])[:15]:
    print(f"  {s:8.1f} s  {k}" + ("  <<< rot" if k in rot else ""))
PYEOF
}

if [ "$#" -lt 2 ]; then
	echo "Verwendung: $0 <job-titel> <log-datei> [weitere log-dateien ...]" >&2
	exit 2
fi

job="$1"
shift

base="${GITHUB_SERVER_URL:-https://git.tecmaxx.de}"
base="${base%/}"
repo="${GITHUB_REPOSITORY:-mamotec/voltpilot-ems}"
titel="${REPORT_FAILURE_ISSUE_TITLE:-CI: automatische Fehlermeldungen}"
user="${FORGEJO_USERNAME:-}"
pass="${FORGEJO_PASSWORD:-}"

if [ -z "$user" ] || [ -z "$pass" ]; then
	echo "report-failure.sh: FORGEJO_USERNAME/FORGEJO_PASSWORD fehlen, kein Bericht moeglich" >&2
	exit 1
fi

auth="Basic $(printf '%s:%s' "$user" "$pass" | base64 | tr -d '\n')"

# report_failure_find_issue <api> <auth> <titel> - gibt die Nummer der
# offenen Issue mit genau diesem Titel aus, leer wenn keine existiert.
report_failure_find_issue() {
	local api="$1" auth="$2" titel="$3" res
	res="$(curl -fsS -H "Authorization: $auth" \
		"$api/issues?state=open&type=issues&q=$(report_failure_urlencode "$titel")")"
	printf '%s' "$res" |
		python3 -c '
import json, sys
titel = sys.argv[1]
for issue in json.load(sys.stdin):
    if issue.get("title") == titel:
        print(issue["number"])
        break
' "$titel"
}

# report_failure_urlencode <text> - minimale URL-Kodierung fuer den
# Issue-Suchparameter, ohne Abhaengigkeit von jq/curl --data-urlencode (der
# Aufruf hier ist ein GET).
report_failure_urlencode() {
	python3 -c 'import urllib.parse, sys; print(urllib.parse.quote(sys.argv[1]))' "$1"
}

# report_failure_create_issue <api> <auth> <titel> - legt die Issue an, gibt
# ihre Nummer aus.
report_failure_create_issue() {
	local api="$1" auth="$2" titel="$3" body
	body="Sammelt automatische Berichte roter CI-Laeufe (erste Fehlerzeilen und letzte ~200 Zeilen je gescheitertem Schritt), damit sie ohne Browser-Login ueber die Forgejo-API lesbar sind. Siehe tools/ci/report-failure.sh."
	curl -fsS -X POST -H "Authorization: $auth" -H "Content-Type: application/json" \
		"$api/issues" \
		-d "$(python3 -c 'import json, sys; print(json.dumps({"title": sys.argv[1], "body": sys.argv[2]}))' "$titel" "$body")" |
		python3 -c 'import json, sys; print(json.load(sys.stdin)["number"])'
}

api="$base/api/v1/repos/$repo"
issue="$(report_failure_find_issue "$api" "$auth" "$titel")"
if [ -z "$issue" ]; then
	issue="$(report_failure_create_issue "$api" "$auth" "$titel")"
fi

# GITHUB_SHA ist nach Zeitplan der Commit vom Tag der Eintragung, geprueft wird
# aber der ausgecheckte Stand (docs/deploy.md, Abschnitt "Zeitpläne").
commit="$(git -C "${GITHUB_WORKSPACE:-/nicht/gesetzt}" rev-parse HEAD 2>/dev/null || true)"

{
	printf '### %s rot\n\n' "$job"
	printf -- '- Commit: %s\n' "${commit:-${GITHUB_SHA:-unbekannt}}"
	printf -- '- Lauf: %s #%s\n' "${GITHUB_WORKFLOW:-unbekannt}" "${GITHUB_RUN_NUMBER:-?}"
	printf '\n'
	for log in "$@"; do
		if [ -f "$log" ]; then
			klassenbild="$(report_failure_maven_klassenbild "$log")"
			if [ -n "$klassenbild" ]; then
				printf '<details><summary>%s (Klassenbild: begonnen/beendet, Dauer je Klasse)</summary>\n\n```\n' "$(basename "$log")"
				printf '%s' "$klassenbild"
				printf '\n```\n\n</details>\n\n'
			fi
			excerpt="$(report_failure_first_error_excerpt "$log")"
			if [ -n "$excerpt" ]; then
				printf '<details><summary>%s (erste Fehlerzeilen)</summary>\n\n```\n' "$(basename "$log")"
				printf '%s' "$excerpt"
				printf '\n```\n\n</details>\n\n'
			fi
			printf '<details><summary>%s (letzte 200 Zeilen)</summary>\n\n```\n' "$(basename "$log")"
			tail -n 200 "$log"
			printf '\n```\n\n</details>\n\n'
		fi
	done
} >/tmp/report-failure-body.md

python3 -c '
import json, sys
with open(sys.argv[1], encoding="utf-8") as f:
    body = f.read()
print(json.dumps({"body": body}))
' /tmp/report-failure-body.md >/tmp/report-failure-body.json

curl -fsS -X POST -H "Authorization: $auth" -H "Content-Type: application/json" \
	"$api/issues/$issue/comments" \
	-d @/tmp/report-failure-body.json >/dev/null

echo "report-failure.sh: Bericht an Issue #$issue angehaengt ($api)"
