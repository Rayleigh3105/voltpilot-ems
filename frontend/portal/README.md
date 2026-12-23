# Portal

React-Anwendung für Kunden und Plattformverwaltung. [Bedienmodell und Entwicklungsregeln](../../docs/portal.md); [lokaler Gesamtstack](../../docs/development.md).

## Start und Prüfung

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```

Vite startet auf <http://localhost:5173>. API-/Keycloak-Adressen werden über `VITE_*` konfiguriert; Anmeldung und lokale Demozugänge stehen in der Entwicklungsanleitung.

## Aufbau

| Bereich | Quelle |
|---|---|
| Routen und alte Lesezeichen | `src/nav.ts` |
| Anlagenbereiche und verfügbare Ansichten | `src/ebenenNav.ts`, `src/surface.ts` |
| Gemeinsame UI / Tokens | `designsystem/` |
| Kundenhilfe mit Screenshots | [src/help](src/help/README.md) |
| Browserprüfung | `e2e/`, `playwright.config.ts` |

Gezielte Browserfälle: `npm run test:e2e -- help.spec.ts`; weitere Fälle entsprechend auswählen. Browserabhängigkeiten einmalig mit `npx playwright install chromium webkit` installieren.

`npm run test:layout` vermisst Cockpit und Fahrplan in Chromium und WebKit bei 1440 und 375 px (`e2e/layout-waechter.spec.ts`): Symbolgröße im Energiefluss, Überlauf, Leerraum, ungeteilte Wörter in den Kachelzeilen (die Prognose-Kachel am Telefon auch bei 390 px), eine Legende unter dem Fahrplan-Bild, Seitenhöhe. Das Deploy-Gate führt ihn aus; startet auf dem Runner kein Browser, überspringt er mit Warnung.

Bleibt ein e2e-Wirt leer (`#root` ohne Inhalt, im Trace `net::ERR_NETWORK_CHANGED`), hat Chromium Anfragen an den Entwicklungsserver abgebrochen, weil auf dem Rechner ein Docker-Container startete oder endete.
Unter Linux lädt `playwright.config.ts` deshalb jedem Chromium `playwright.netlink-aus.c` vor (beim ersten Lauf mit `cc` übersetzt); fehlt der Übersetzer, warnt der Lauf und läuft ohne.
`npm run test:netzwechsel` stellt die Lage in einem eigenen Netz-Namensraum nach und gehört zu jeder Änderung an Playwright, Chromium oder `playwright.netzwechsel.ts`; mit `E2E_NETZWECHSEL_ZULASSEN=1` muss sie rot werden.

## Messbare Ladezeiten

Wiederholbare Cockpit-/Anlagenwechsel-Messungen: [Performance-Rig](e2e/performance/README.md). `npm run test:bundle` prüft die Grenzen für Einstieg (258 kB gzip) und gemeinsames Chart-Bundle (225 kB gzip).
