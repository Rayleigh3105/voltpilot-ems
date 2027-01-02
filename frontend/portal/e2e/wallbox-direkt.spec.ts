import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * VOE-620: eine Wallbox ohne OCPP einrichten und unter Steuerung, Laden sehen - gemessen ohne Wahlknöpfe,
 * nach Freigabe mit Aus, Smart und Schnell. Bilder: `WALLBOX_BILDER=<Ordner>`.
 */
const BILDER = process.env.WALLBOX_BILDER;
const JETZT = '2026-09-29T11:10:00.000Z';

async function foto(page: Page, info: TestInfo, name: string) {
  const breite = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const passend = info.project.name === 'desktop-chromium';
  if (!BILDER || !passend) return;
  mkdirSync(BILDER, { recursive: true });
  await page.screenshot({ path: join(BILDER, `${name}-${breite}.png`), fullPage: true });
}

for (const breite of [390, 1440]) {
  test(`einrichten in drei Schritten (${breite})`, async ({ page }, info) => {
    // So hoch, dass der ganze Dialog ins Bild passt.
    await page.setViewportSize({ width: breite, height: 1600 });
    await page.goto('/e2e/wallbox-direkt.html?fall=einrichten');
    for (const titel of ['Wallbox vorbereiten', 'Adresse prüfen', 'Übernehmen']) {
      await expect(page.getByRole('heading', { name: titel })).toBeVisible();
    }
    await page.getByLabel('IP-Adresse der Wallbox').fill('192.168.178.61');
    await expect(page.getByText('Verbunden', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('7,4 kW')).toBeVisible();
    await expect(page.getByText('1.284 kWh')).toBeVisible();
    await foto(page, info, 'verbinden');
    await page.getByRole('button', { name: 'Ja, stimmt' }).click();
    await expect(page.getByRole('button', { name: 'Wallbox übernehmen' })).toBeEnabled();
  });

  test(`Laden: nur gemessen ohne Wahlknöpfe (${breite})`, async ({ page }, info) => {
    await page.clock.setFixedTime(JETZT);
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto('/e2e/wallbox-direkt.html?fall=misst#/anlage/help-site/laden');
    const karte = page.getByRole('region', { name: 'Wallbox Carport' });
    await expect(karte.getByText('VoltPilot misst diese Wallbox')).toBeVisible();
    await expect(karte.getByText('Ein Auto · angesteckt')).toBeVisible();
    await expect(karte.getByRole('group', { name: 'Lademodus' })).toHaveCount(0);
    await foto(page, info, 'misst');
  });

  test(`Laden: Auto steckt und lädt nicht (${breite})`, async ({ page }) => {
    await page.clock.setFixedTime(JETZT);
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto('/e2e/wallbox-direkt.html?fall=steckt#/anlage/help-site/laden');
    const karte = page.getByRole('region', { name: 'Wallbox Carport' });
    await expect(karte.getByText('VoltPilot misst diese Wallbox')).toBeVisible();
    await expect(karte.getByText('0 kW')).toBeVisible();
  });

  test(`Laden: nach Freigabe die heutige Karte (${breite})`, async ({ page }, info) => {
    await page.clock.setFixedTime(JETZT);
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto('/e2e/wallbox-direkt.html?fall=steuert#/anlage/help-site/laden');
    const modus = page.getByRole('region', { name: 'Wallbox Carport' }).getByRole('group', { name: 'Lademodus' });
    for (const name of ['Aus', 'Smart', 'Schnell']) await expect(modus.getByRole('button', { name: new RegExp(name) })).toBeVisible();
    await foto(page, info, 'steuert');
  });
}
