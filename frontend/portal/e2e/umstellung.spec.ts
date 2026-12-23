import { expect, test, type Page } from '@playwright/test';

/**
 * Plattform-Verwaltung › Benutzer: Karte „Umstellung auf Pakete“ (VOE-156, Teil umstellung) bei 1440 und 390 px.
 * Wirt: `umstellung.html` (zustandsbehaftete Stummel mit den Regeln des Servers). Ziel: Liste, Entscheiden, Start
 * erst wenn jeder entschieden ist, einmal nachfragen, Zurücknehmen; nirgends ein Überlauf.
 */
const BREITEN = [
  { name: 'Desktop', width: 1440, height: 900 },
  { name: 'Handy', width: 390, height: 844 },
];

async function keinUeberlauf(page: Page) {
  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(1);
}

for (const { name, width, height } of BREITEN) {
  test(`Umstellung: Liste, Entscheiden, Starten und Zurücknehmen · ${name} ${width}px`, async ({ page }, info) => {
    const fehler: string[] = [];
    page.on('pageerror', (e) => fehler.push(e.message));
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/umstellung.html#/plattform/benutzer');

    const karte = page.locator('.vp-umstellung');
    await expect(karte.getByText('3 von 4 Kunden entschieden. Bis zum Start ändert sich für niemanden etwas.')).toBeVisible();
    await expect(karte.getByText('Familie Berger')).toBeVisible();
    await expect(karte.getByText('Laden ohne Plan, Grenze bleibt', { exact: false })).toBeVisible();
    await expect(karte.getByRole('button', { name: 'Umstellung starten' })).toBeDisabled();
    await keinUeberlauf(page);
    await karte.screenshot({ path: `${process.env.UMSTELLUNG_BILDER ?? info.outputDir}/umstellung-1-liste-${name}.png` });

    await karte.getByRole('button', { name: 'Entscheiden: Beispiel Kunststoff GmbH' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Alarme buchen' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Alarme buchen' }).click();
    await expect(dialog.getByRole('button', { name: 'Alarme buchen' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Basis genügt, ohne Buchung' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(karte.getByText('4 von 4 Kunden entschieden.')).toBeVisible();

    await karte.getByRole('button', { name: 'Umstellung starten' }).click();
    const frage = page.getByRole('dialog');
    await expect(frage.getByText('Laden ohne Plan, Grenze bleibt')).toBeVisible();
    // Das Blatt blendet ein; das Bild zeigt erst den fertigen Zustand.
    await page.evaluate(() => Promise.all(document.getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => undefined))));
    await page.screenshot({ path: `${process.env.UMSTELLUNG_BILDER ?? info.outputDir}/umstellung-2-frage-${name}.png` });
    await frage.getByRole('button', { name: 'Umstellung starten' }).click();
    await expect(karte.getByText(/^Läuft seit 23\.12\.2026/)).toBeVisible();
    await keinUeberlauf(page);
    await karte.screenshot({ path: `${process.env.UMSTELLUNG_BILDER ?? info.outputDir}/umstellung-3-laeuft-${name}.png` });

    await karte.getByRole('button', { name: 'Zurücknehmen' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Zurücknehmen' }).click();
    await expect(karte.getByRole('button', { name: 'Umstellung starten' })).toBeEnabled();
    expect(fehler).toEqual([]);
  });
}
