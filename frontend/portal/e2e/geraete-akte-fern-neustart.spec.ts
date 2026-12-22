import { expect, test, type Page } from '@playwright/test';

/**
 * Fern-Neustart in der Geräteakte (mqtt-fern-neustart §5): Reiter „Fernwartung" einer erfundenen Box - drei feste
 * Stufen unter der Fernwartung, die Box-Stufe wegen des Abstands gesperrt mit Uhrzeit, der Bestätigungsdialog nennt
 * Box und Stufe und zählt die Folgen auf, nach dem Auslösen steht der Auftrag „Gesendet" oben und alle Stufen warten.
 * Am Telefon (375) und am Rechner (1440), ohne Überlauf und ohne Konsolenfehler.
 */
const BREITEN = [375, 1440] as const;

function wache(page: Page): string[] {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => m.type() === 'error' && fehler.push(m.text()));
  return fehler;
}

async function keinUeberlauf(page: Page) {
  const ueber = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueber).toBeLessThanOrEqual(1);
}

for (const breite of BREITEN) {
  test.describe(`Fern-Neustart bei ${breite} px`, () => {
    test('drei feste Stufen, Bestätigung mit Box und Stufe, danach „Gesendet"', async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop-chromium');
      const fehler = wache(page);
      await page.setViewportSize({ width: breite, height: 900 });
      // Bilder ohne Öffnungsanimation des Dialogs.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/e2e/geraete-akte.html?reiter=fernwartung');
      await page.getByTestId('akte-fern-neustart-aufklapp').locator('summary').click();

      const karte = page.getByTestId('akte-fern-neustart');
      await expect(karte).toBeVisible();
      await expect(karte).toContainText('kein freier Befehl');
      await expect(page.getByTestId('fern-neustart-programm')).toBeEnabled();
      await expect(page.getByTestId('fern-neustart-tunnel')).toBeEnabled();
      await expect(page.getByTestId('fern-neustart-box')).toBeDisabled();
      await expect(karte).toContainText(/Wieder ab \d\d:\d\d Uhr\./);
      await expect(page.getByTestId('fern-neustart-verlauf')).toContainText('Ausgeführt');
      await expect(page.getByTestId('fern-neustart-verlauf')).toContainText('Die Box probt gerade eine neue Fassung.');
      await expect(karte.getByRole('textbox')).toHaveCount(0);
      await karte.scrollIntoViewIfNeeded();
      await keinUeberlauf(page);
      await page.screenshot({ path: info.outputPath(`fern-neustart-karte-${breite}.png`), fullPage: false });

      await page.getByTestId('fern-neustart-programm').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('Edge-Programm neu starten?');
      await expect(dialog).toContainText('Box Pilsting Halle 3 (edge-a1)');
      await expect(dialog).toContainText('Messen und Steuern ruhen etwa eine halbe Minute.');
      await keinUeberlauf(page);
      await page.screenshot({ path: info.outputPath(`fern-neustart-dialog-${breite}.png`), fullPage: false });

      await dialog.getByRole('button', { name: 'Programm neu starten' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByTestId('fern-neustart-verlauf').locator('li').first()).toContainText('Gesendet');
      await expect(page.getByTestId('fern-neustart-grund')).toContainText('Ein Neustart dieser Box läuft noch.');
      for (const s of ['programm', 'tunnel', 'box']) await expect(page.getByTestId(`fern-neustart-${s}`)).toBeDisabled();
      await keinUeberlauf(page);
      await page.screenshot({ path: info.outputPath(`fern-neustart-gesendet-${breite}.png`), fullPage: false });
      expect(fehler).toEqual([]);
    });
  });
}

test('eine wartende Box ohne Gerätezeile zeigt keinen Fern-Neustart', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium');
  await page.goto('/e2e/geraete-akte.html?szenario=wartet&reiter=fernwartung&fernlauf=knopf');
  await expect(page.getByTestId('akte-reiter')).toBeVisible();
  await expect(page.getByTestId('akte-fern-neustart')).toHaveCount(0);
});
