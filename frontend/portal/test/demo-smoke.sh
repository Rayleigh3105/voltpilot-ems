#!/usr/bin/env bash
# Prüfung der öffentlichen Demo (`demo/pruefung/seiten.spec.ts`): baut sie und geht jede Seite am Computer und am
# Handy ab. Rot, wenn eine Portalseite etwas fragt, worauf die Demo keine Antwort hat, nach außen ruft oder einen
# Fehler zeigt. Startet auf dem Runner kein Chromium, endet der Schritt wie der Layout-Wächter mit einer Warnung.
#
# Aufruf: test/demo-smoke.sh   (aus `frontend/portal/`; `LAYOUT_SMOKE_NO_INSTALL=1` überspringt das Browser-Holen)
set -euo pipefail

cd "$(dirname "$0")/.."

if [ "${LAYOUT_SMOKE_NO_INSTALL:-}" != "1" ]; then
  npx playwright install chromium >/tmp/vp-demo-install.log 2>&1 || {
    echo "WARN: playwright install ist gescheitert - es zählt, was schon da ist."
    tail -5 /tmp/vp-demo-install.log | sed 's/^/       /'
  }
fi

if ! node -e 'require("@playwright/test").chromium.launch().then((b) => b.close()).catch(() => process.exit(1))'; then
  echo "WARN: Chromium startet auf diesem Runner nicht - Demo-Prüfung übersprungen."
  exit 0
fi

npx playwright test -c playwright.demo.config.ts
