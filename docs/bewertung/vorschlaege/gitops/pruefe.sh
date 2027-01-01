#!/usr/bin/env bash
#
# pruefe.sh - beweist die gitops-Vorschlaege VoltPilotSicherungZuAlt (AP-20 IP-19, NR8) und
# VoltPilotUeberwachungHinterher (Meldungen verlaesslich) im Anwendungsrepo, bevor sie als
# Zweig nach gitops gehen.
#
# Dieselben zwei Schritte wie gitops hack/alert-tests/run.sh:
#   1. promtool check rules  - gueltiges PromQL?
#   2. promtool test rules   - feuert die Regel bei den richtigen Zeitreihen
#                              und schweigt bei den falschen?
# `.spec` wird aus DERSELBEN PrometheusRule-Datei geschnitten, die nach
# gitops geht - ein Test gegen eine Kopie waere keiner.
#
# Werkzeuge: promtool (`brew install prometheus`), python3 mit PyYAML.
# Fehlt eines, ist der Vorschlag NICHT bewiesen (Exit 2), nicht gruen.
#
# Usage: docs/bewertung/vorschlaege/gitops/pruefe.sh

set -euo pipefail

HIER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Regel-Datei|Test-Datei|Name der geschnittenen Regeln
PAARE=(
  "infra/monitoring/datenebene/prometheusrule-sicherung.yaml|sicherung_test.yaml|sicherung_rules.yaml"
  "infra/monitoring/api/prometheusrule-ueberwachung.yaml|ueberwachung_test.yaml|ueberwachung_rules.yaml"
  "infra/monitoring/api/prometheusrule-abschnitte.yaml|abschnitte_test.yaml|abschnitte_rules.yaml"
)

command -v promtool >/dev/null 2>&1 || { echo "fehlt: promtool (brew install prometheus) - Vorschlag nicht bewiesen" >&2; exit 2; }
python3 -c 'import yaml' 2>/dev/null || { echo "fehlt: python3 mit PyYAML - Vorschlag nicht bewiesen" >&2; exit 2; }

ARBEIT="$(mktemp -d)"
trap 'rm -rf "$ARBEIT"' EXIT

for paar in "${PAARE[@]}"; do
  IFS='|' read -r regel_rel test_name regeln_name <<<"$paar"
  REGEL="$HIER/$regel_rel"
  TEST="$HIER/hack/alert-tests/$test_name"

  python3 - "$REGEL" "$ARBEIT/$regeln_name" <<'PY'
import sys, yaml
src, dst = sys.argv[1], sys.argv[2]
with open(src) as fh:
    doc = yaml.safe_load(fh)
if doc.get("kind") != "PrometheusRule":
    sys.exit(f"{src}: kind ist {doc.get('kind')!r}, erwartet PrometheusRule")
with open(dst, "w") as fh:
    yaml.safe_dump({"groups": doc["spec"]["groups"]}, fh,
                   allow_unicode=True, sort_keys=False, width=10_000)
PY
  cp "$TEST" "$ARBEIT/"

  echo "=== $(basename "$REGEL") ==="
  echo "1) promtool check rules"
  promtool check rules "$ARBEIT/$regeln_name"
  echo
  echo "2) promtool test rules    ($(basename "$TEST"))"
  ( cd "$ARBEIT" && promtool test rules "$(basename "$TEST")" )
  echo
done
echo "Vorschlaege bewiesen ($(promtool --version 2>&1 | head -1))"
