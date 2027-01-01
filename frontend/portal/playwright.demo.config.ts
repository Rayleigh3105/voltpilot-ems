import { defineConfig, devices } from '@playwright/test';

// Die Prüfung der Demo läuft gegen den gebauten Stand, nicht gegen den Entwicklungsserver: so sieht sie, was das
// Image ausliefert. Aufruf: `npm run test:demo`.
export default defineConfig({
  testDir: './demo/pruefung',
  fullyParallel: true,
  reporter: 'line',
  timeout: 240_000,
  use: { baseURL: 'http://127.0.0.1:4175', locale: 'de-DE', timezoneId: 'Europe/Berlin' },
  webServer: {
    command: 'npx vite build -c vite.demo.config.ts && npx vite preview -c vite.demo.config.ts --host 127.0.0.1 --port 4175 --strictPort',
    url: 'http://127.0.0.1:4175',
    reuseExistingServer: false,
    timeout: 240_000,
  },
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'handy', use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 812 }, hasTouch: true } },
  ],
});
