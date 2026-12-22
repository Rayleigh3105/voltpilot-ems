#!/usr/bin/env bash
# Netzwechsel-Probe: stehen die e2e-Wirte, während sich die Adressen des Rechners ändern?
#
# Warum es sie gibt: playwright.netlink-aus.c. Startete oder endete auf dem Rechner ein
# Docker-Container, schloss Chromium laufende Anfragen an den Entwicklungsserver mit
# net::ERR_NETWORK_CHANGED; der e2e-Wirt blieb leer, und ein beliebiger Fall lief rot.
# Die Probe stellt diese Lage nach, ohne den Rechner anzufassen: der ganze Lauf
# (Entwicklungsserver und Browser) steht in einem eigenen Netz-Namensraum (unshare, ohne
# root), in dem eine Dummy-Schnittstelle alle 50 ms eine Adresse bekommt und wieder verliert.
#
# Fahren, wenn sich Playwright, Chromium oder playwright.netzwechsel.ts ändert. Mit
# E2E_NETZWECHSEL_ZULASSEN=1 bleibt die Bibliothek weg; dann muss die Probe rot werden,
# sonst stellt sie die Lage nicht mehr nach.
#
# Aufruf: npm run test:netzwechsel -- [Playwright-Argumente]  (Pfade relativ zu frontend/portal/)
#   ohne Argumente: e2e/fernwartung.spec.ts --project=desktop-chromium --repeat-each=3
set -euo pipefail

selbst="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$selbst")/.."

if [ "${1:-}" = "--im-namensraum" ]; then
  shift
  ip link set lo up
  ip link add vp-wechsel type dummy
  ip link set vp-wechsel up
  (
    while :; do
      ip addr add 10.77.0.1/24 dev vp-wechsel
      sleep 0.05
      ip addr del 10.77.0.1/24 dev vp-wechsel
      sleep 0.05
    done
  ) &
  wechsel=$!
  trap 'kill "$wechsel" 2>/dev/null || true' EXIT
  npx playwright test "$@"
  exit
fi

if ! command -v unshare >/dev/null || ! command -v ip >/dev/null; then
  echo "netzwechsel-probe: braucht unshare und ip (Linux)" >&2
  exit 2
fi
if ! unshare --user --map-root-user --net true 2>/dev/null; then
  echo "netzwechsel-probe: dieser Rechner erlaubt keinen Namensraum ohne root (kernel.unprivileged_userns_clone)" >&2
  exit 2
fi

if [ "$#" -eq 0 ]; then
  set -- e2e/fernwartung.spec.ts --project=desktop-chromium --repeat-each=3
fi
exec unshare --user --map-root-user --net "$selbst" --im-namensraum "$@"
