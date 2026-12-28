import { defineConfig, devices } from '@playwright/test';
import { chromiumOhneNetzwechsel } from './playwright.netzwechsel';

// Ohne das bricht Chromium laufende Anfragen an den Entwicklungsserver ab, sobald auf diesem
// Rechner ein Docker-Container startet oder endet (playwright.netlink-aus.c). Nur die
// Chromium-Projekte: der Abbruch gehört zum Netzstapel von Chromium.
const chromiumStart = chromiumOhneNetzwechsel();

const buehne = process.env.BUEHNE_PHASE ? [] : ['buehne-vorher-nachher.spec.ts'];
// Ein Projekt, das testIgnore setzt, ersetzt das der Konfiguration: die Bühne muss hier mit stehen.
const ohneKlickProbe = [...buehne, 'klick-probe.spec.ts'];

export default defineConfig({
  testDir: './e2e',
  // Die Buehne vorher/nachher ist KEIN Fall des Gesamtlaufs: sie liest ihre
  // Aufnahme aus BUEHNE_ANTWORTEN und wirft beim Laden, wenn tools/buehne-vorher-nachher/run.sh
  // sie nicht gesetzt hat. Ohne diese Zeile bricht `npx playwright test` schon beim
  // Sammeln ab (0 Tests in 0 Dateien) - der komplette Lauf faende dann gar nichts mehr.
  testIgnore: buehne,
  // Der Klicktest hat sein eigenes Projekt (`klick-probe`): er legt die Breite selbst fest und läuft nicht in jedem Browser.
  // Waermt den Entwicklungsserver einmal vor, damit nicht die erste
  // Zusicherung des Laufs die Vite-Uebersetzung bezahlt (siehe Datei).
  globalSetup: './playwright.global-setup.ts',
  fullyParallel: true,
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:4174',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4174',
    url: 'http://127.0.0.1:4174/e2e/edit-flow.html',
    reuseExistingServer: false,
  },
  projects: [
    { name: 'klick-probe', testMatch: 'klick-probe.spec.ts', testIgnore: buehne, use: { ...devices['Desktop Chrome'], launchOptions: chromiumStart } },
    { name: 'desktop-chromium', testIgnore: ohneKlickProbe, use: { ...devices['Desktop Chrome'], launchOptions: chromiumStart } },
    { name: 'tablet-chromium', testIgnore: ohneKlickProbe, use: { ...devices['Desktop Chrome'], viewport: { width: 834, height: 1194 }, hasTouch: true, launchOptions: chromiumStart } },
    { name: 'mobile-chromium', testIgnore: ohneKlickProbe, use: { ...devices['Pixel 5'], launchOptions: chromiumStart } },
    { name: 'mobile-webkit', testIgnore: ohneKlickProbe, use: { ...devices['iPhone 13'] } },
  ],
});
