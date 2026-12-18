import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * VOE-156, „Portal zeigt nur, was zum Paket gehört": die ganze Schale mit der Basis Zuhause (Steuerung) und der Basis
 * Industrie (Übersicht), bei 1440 und 375 px, ohne Querlauf und ohne Konsolenfehler.
 * Mit `PAKET_BILDER=<Ordner>` legt der Lauf je Fall ein Bild ab.
 */
const BILDER = process.env.PAKET_BILDER;

test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
test.setTimeout(90_000);

test.beforeEach(async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-09-29T11:10:00Z'));
  if (testInfo.project.name.startsWith('mobile')) await page.setViewportSize({ width: 375, height: 812 });
  else await page.setViewportSize({ width: 1440, height: 1000 });
});

const ueberlauf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function bild(page: Page, name: string, testInfo: { project: { name: string } }) {
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  await page.screenshot({ path: join(BILDER, `${name}-${testInfo.project.name.startsWith('mobile') ? '375' : '1440'}.png`), fullPage: true });
}

async function oeffnen(page: Page, url: string, warte: string) {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  await page.goto(url);
  await page.locator(warte).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return fehler;
}

test('Zuhause, Steuerung: Wallbox, Heizstab, Reihenfolge, Schutzgrenzen, der Speicher als Anzeige', async ({ page }, info) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?paket=zuhause#/anlage/help-site/steuerung', '.stn');
  await expect(page.getByRole('heading', { level: 1, name: 'Steuerung' })).toBeVisible();
  // Kein Reiter Geräte/Laden/Regeln, kein Tagesbild, keine Sonnenleiste.
  await expect(page.getByRole('tablist', { name: 'Reiter der Steuerung' })).toHaveCount(0);
  await expect(page.locator('.stn-tag, #tagesbild')).toHaveCount(0);
  const liste = page.getByRole('region', { name: 'Geräte und Reihenfolge' });
  await expect(liste).toContainText('Wallbox');
  await expect(liste).toContainText('Heizstab');
  const speicher = page.locator('#dev-sp');
  await expect(speicher).toContainText('Der Wechselrichter regelt ihn selbst');
  expect(await speicher.evaluate((el) => el.tagName)).toBe('DIV');
  await expect(page.getByRole('region', { name: 'Was immer gilt' })).toContainText('§ 14a');
  await expect(page.getByRole('region', { name: 'Was immer gilt' })).not.toContainText('Betriebsmodell');
  // Navigation: Cockpit, Verlauf, Steuerung, Anlage.
  const nav = page.locator('nav').filter({ hasText: 'Verlauf' }).first();
  for (const wort of ['Cockpit', 'Verlauf', 'Steuerung', 'Anlage']) await expect(nav).toContainText(wort);
  for (const wort of ['Fahrplan', 'Prognose']) await expect(nav).not.toContainText(wort);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await bild(page, 'zuhause-steuerung', info);
  expect(fehler).toEqual([]);
});

test('Zuhause: der Wallbox-Eintrag öffnet seine Wahl, nicht den Reiter Laden', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?paket=zuhause#/anlage/help-site/steuerung', '.stn');
  await page.locator('.dev', { hasText: 'Wallbox' }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Womit laden?');
  expect(page.url()).toContain('/steuerung');
});

test('Zuhause: Direktlink auf den Fahrplan landet auf der Steuerung mit einem Satz', async ({ page }, info) => {
  await oeffnen(page, '/e2e/steuerung.html?paket=zuhause#/anlage/help-site/fahrplan', '.stn');
  await expect(page.locator('.vp-paket-hinweis')).toContainText('Der Fahrplan gehört nicht zu Ihrem Angebot');
  await expect(page.locator('.vp-paket-hinweis')).not.toContainText(/modul/i);
  expect(page.url()).toContain('/anlage/help-site/steuerung');
  await bild(page, 'zuhause-direktlink', info);
});

test('Industrie, Übersicht: nur Übersicht, Standorte, Energie - kein Messen, Auswerten, Nachweisen', async ({ page }, info) => {
  const fehler = await oeffnen(page, '/e2e/startansicht.html?bild=unternehmen&rechte=1&person=JW&paket=industrie#/portfolio', 'main');
  await page.waitForLoadState('networkidle');
  const seite = page.locator('body');
  for (const wort of ['Standorte', 'Energie']) await expect(seite).toContainText(wort);
  for (const wort of ['Messstellen', 'Bezugsgrößen', 'Berichte', 'Kennzahlen', 'Bewertung', 'Energiemanagement']) {
    await expect(page.getByRole('link', { name: wort, exact: true })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: wort, exact: true })).toHaveCount(0);
  }
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await bild(page, 'industrie-uebersicht', info);
  expect(fehler).toEqual([]);
});

test('Industrie: Direktlink auf die Messstellen landet auf der Übersicht mit einem Satz', async ({ page }, info) => {
  await oeffnen(page, '/e2e/startansicht.html?bild=unternehmen&rechte=1&person=JW&paket=industrie#/portfolio/messstellen', 'main');
  await expect(page.locator('.vp-paket-hinweis')).toContainText('gehört nicht zu Ihrem Angebot');
  expect(page.url()).toMatch(/#\/portfolio$/);
  await bild(page, 'industrie-direktlink', info);
});
