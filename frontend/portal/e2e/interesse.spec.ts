import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * VOE-156, Teil interesse: „Interesse melden“ in „Ihr Paket“ (Einstellungen) und als ruhiges Angebot auf den Seiten,
 * bei 1440 und 375 px, ohne Querlauf und ohne Konsolenfehler. Die Kunden-Routen der Bühnen sind zustandsbehaftete
 * Stummel mit den Regeln des Servers (`modul-fixture.ts`). Mit `INTERESSE_BILDER=<Ordner>` legt der Lauf je Fall ein Bild ab.
 */
const BILDER = process.env.INTERESSE_BILDER;

test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
test.setTimeout(90_000);

test.beforeEach(async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2027-01-12T11:10:00Z'));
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
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  await page.goto(url);
  await page.locator(warte).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return fehler;
}

test('Ihr Paket: aktiv, Interesse melden, angefragt - kein Wort Modul, kein Preis', async ({ page }, info) => {
  const fehler = await oeffnen(page, '/e2e/einstellungen.html?ansicht=konto&paket=industrie', '#einst-paket');
  const paket = page.locator('#einst-paket');
  await expect(paket.getByRole('heading', { name: 'Ihr Paket' })).toBeVisible();
  await expect(paket.locator('[data-paket="basis-industrie"]')).toContainText('aktiv');
  await expect(paket.locator('[data-paket="strings-anomalien"]')).toContainText('aktiv');
  for (const id of ['alarme', 'ladepark', 'speicher-fahrplan']) {
    await expect(paket.locator(`[data-paket="${id}"]`).getByRole('button', { name: /Interesse an .* melden/ })).toBeVisible();
  }
  // Nur Fertiges und Buchbares: Energiemanagement braucht Messstellen und steht nicht darin.
  await expect(paket.locator('[data-paket="energiemanagement"]')).toHaveCount(0);
  await bild(page, 'paket-vorher', info);

  await paket.getByRole('button', { name: 'Interesse an Ladepark melden' }).click();
  const ladepark = paket.locator('[data-paket="ladepark"]');
  await expect(ladepark).toContainText('angefragt');
  await expect(ladepark).toContainText('Sie haben am 12.01.2027 Interesse gemeldet');
  await expect(ladepark.getByRole('button')).toHaveCount(0);
  await expect(paket.locator('[data-paket="alarme"]').getByRole('button')).toBeVisible();

  await expect(paket).not.toContainText(/Modul|€|Euro|\d\s*(ct|Cent)\b/);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await bild(page, 'paket', info);
  expect(fehler).toEqual([]);
});

test('Ihr Paket: scheitert das Melden, steht ein Satz da und der Knopf bleibt', async ({ page }) => {
  await oeffnen(page, '/e2e/einstellungen.html?ansicht=konto&paket=industrie&fehlschlag=interesse', '#einst-paket');
  const paket = page.locator('#einst-paket');
  await paket.getByRole('button', { name: 'Interesse an Alarme melden' }).click();
  await expect(paket.getByRole('alert')).toContainText('Das hat nicht geklappt');
  await expect(paket.getByRole('button', { name: 'Interesse an Alarme melden' })).toBeEnabled();
  await expect(paket.locator('[data-paket="alarme"]')).not.toContainText('angefragt');
});

test('Steuerung Zuhause: „Ihr Speicher kann mehr“, melden, danach angefragt', async ({ page }, info) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?paket=zuhause#/anlage/help-site/steuerung', '.stn');
  const angebot = page.locator('.vp-angebot');
  await expect(angebot).toHaveCount(1);
  await expect(angebot).toContainText('Ihr Speicher kann mehr');
  await expect(angebot).not.toContainText(/Modul|€|Euro|\d\s*(ct|Cent)\b/);
  await bild(page, 'angebot-speicher-vorher', info);

  await angebot.getByRole('button', { name: 'Interesse melden' }).click();
  await expect(angebot).toContainText('Sie haben am 12.01.2027 Interesse gemeldet');
  await expect(angebot).toContainText('angefragt');
  await expect(angebot.getByRole('button')).toHaveCount(0);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await bild(page, 'angebot-speicher', info);
  expect(fehler).toEqual([]);
});

test('Steuerung Zuhause: ein Angebot lässt sich ausblenden', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?paket=zuhause#/anlage/help-site/steuerung', '.stn');
  await page.locator('.vp-angebot').getByRole('button', { name: 'Ausblenden' }).click();
  await expect(page.locator('.vp-angebot')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Geräte und Reihenfolge' })).toBeVisible();
});

test('Industrie, Übersicht: ein ruhiges Angebot - Strings ist nicht fertig und bleibt still', async ({ page }, info) => {
  const fehler = await oeffnen(page, '/e2e/startansicht.html?bild=unternehmen&rechte=1&person=JW&paket=industrie#/portfolio', 'main');
  await page.waitForLoadState('networkidle');
  const angebot = page.locator('.vp-angebot');
  await expect(angebot).toHaveCount(1);
  await expect(angebot).toContainText('Zähler und Berichte im Blick');
  await expect(page.locator('body')).not.toContainText('String');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await bild(page, 'angebot-uebersicht', info);
  expect(fehler).toEqual([]);
});

test('Meldungen Industrie: die Alarme werden unter „Einstellen“ angeboten, sonst nirgends auf der Seite', async ({ page }, info) => {
  await oeffnen(page, '/e2e/meldungen-ein-ort.html?kunde=unternehmen&reiter=einstellen&paket=industrie', '[data-testid="meldungen-einstellen"]');
  const angebot = page.locator('.vp-angebot');
  await expect(angebot).toHaveCount(1);
  await expect(angebot).toContainText('Meldungen nach Ihren Grenzwerten');
  await angebot.getByRole('button', { name: 'Interesse melden' }).click();
  await expect(angebot).toContainText('angefragt');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await bild(page, 'angebot-meldungen', info);
});
