import { expect, test, type Page } from '@playwright/test';

/**
 * VOE-165 (Sackgassen im Portal): wo das Portal früher „noch nicht freigegeben“ oder „sprechen Sie uns an“ sagte, meldet der
 * Kunde mit einem Klick, was er braucht, und der Satz „Gemeldet am …“ tritt an die Stelle des Knopfes. Bei 1440 und 375 px,
 * ohne Querlauf und ohne Konsolenfehler. Die Anliegen-Route ist ein zustandsbehafteter Stummel mit den Regeln des Servers
 * (`anliegen-fixture.ts`).
 */
test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
test.setTimeout(90_000);

test.beforeEach(async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2027-01-12T11:10:00Z'));
  if (testInfo.project.name.startsWith('mobile')) await page.setViewportSize({ width: 375, height: 812 });
  else await page.setViewportSize({ width: 1440, height: 1000 });
});

const ueberlauf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function oeffnen(page: Page, url: string) {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  await page.goto(url);
  await page.locator('.stn').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return fehler;
}

const GERAETE = '/e2e/steuerung.html#/anlage/help-site/steuerung';

test('Gerät, das nur misst: „Interesse melden“ speichert das Anliegen, danach steht „Gemeldet am“ dort', async ({ page }) => {
  const fehler = await oeffnen(page, GERAETE);
  const geraet = page.locator('#offen-e-lueft');
  await expect(geraet).toContainText('Schalten ist noch nicht freigegeben');
  await geraet.getByRole('button', { name: 'Interesse melden' }).click();
  await expect(geraet.locator('[data-anliegen="schalten-freigabe"]')).toContainText('Gemeldet am 12.01.2027');
  await expect(geraet.getByRole('button', { name: 'Interesse melden' })).toHaveCount(0);
  await expect(geraet).not.toContainText(/Sprechen Sie uns an/);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(fehler).toEqual([]);
});

test('Gerät, das nur misst: scheitert das Melden, steht ein Satz da und der Knopf bleibt', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?fehlschlag=anliegen#/anlage/help-site/steuerung');
  const geraet = page.locator('#offen-e-lueft');
  await geraet.getByRole('button', { name: 'Interesse melden' }).click();
  await expect(geraet.getByRole('alert')).toContainText('Das hat nicht geklappt');
  await expect(geraet.getByRole('button', { name: 'Interesse melden' })).toBeEnabled();
});

test('Die Reiter der Steuerung zeigen kein „kommt noch“', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html#/anlage/help-site/regeln');
  await expect(page.locator('body')).not.toContainText(/kommt noch/i);
});
