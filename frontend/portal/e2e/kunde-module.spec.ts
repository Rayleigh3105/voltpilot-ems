import { expect, test, type Page } from '@playwright/test';

/**
 * Plattform-Verwaltung › Benutzer: Kunde anlegen mit Basis und Modulen, Karte „Paket und Module“ der Kundenakte
 * (VOE-156, Teil kunde-anlegen) bei 1440 und 390 px. Wirt: `kunde-module.html` (zustandsbehaftete Stummel mit den
 * Regeln des Servers, fester Betriebstag 12.01.2027).
 */
const BREITEN = [
  { name: 'Desktop', width: 1440, height: 900 },
  { name: 'Handy', width: 390, height: 844 },
];

async function keinUeberlauf(page: Page) {
  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(1);
}

function fehlerAufzeichnen(page: Page): string[] {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  return fehler;
}

for (const { name, width, height } of BREITEN) {
  test(`Neuer Kunde: Basis, Module, Voraussetzungen und Summe · ${name} ${width}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/kunde-module.html#/plattform/benutzer');
    await page.getByRole('button', { name: 'Neuer Kunde' }).click();

    const karte = page.locator('.vp-kunde-neu');
    await expect(karte).toBeVisible();
    await expect(karte.getByRole('checkbox')).toHaveCount(10);
    // Voraussetzungen und Unfertiges sind grau, nicht wählbar und sagen warum.
    await expect(karte.getByRole('checkbox', { name: /^Energiemanagement/ })).toBeDisabled();
    await expect(karte.getByRole('checkbox', { name: /^Lastspitzen/ })).toBeDisabled();
    await expect(karte.getByRole('checkbox', { name: /^Strings und Anomalien/ })).toBeDisabled();
    await expect(karte.getByText('Braucht „Messstellen und Berichte“')).toBeVisible();

    await karte.getByLabel('Name', { exact: true }).fill('Beispiel Kunststoff GmbH');
    await karte.getByRole('checkbox', { name: /^Alarme/ }).check();
    await karte.getByRole('checkbox', { name: /^Messstellen und Berichte/ }).check();
    await expect(karte.getByRole('checkbox', { name: /^Energiemanagement/ })).toBeEnabled();
    await expect(karte.locator('.vp-kunde-neu-paket')).toHaveText('Basis Industrie + 2 Module');

    // Auf dem Handy untereinander (eine Spalte), am Rechner zwei Spalten.
    const karten = karte.locator('.vp-kunde-neu-raster').nth(1).locator('label');
    const a = await karten.nth(0).boundingBox();
    const b = await karten.nth(1).boundingBox();
    if (width < 720) expect(Math.abs(a!.x - b!.x)).toBeLessThan(2);
    else expect(b!.x).toBeGreaterThan(a!.x + 100);

    // Zuhause bietet nur drei Module und nimmt die Industrie-Häkchen mit.
    await karte.getByRole('radio', { name: /Basis Zuhause/ }).check();
    await expect(karte.getByRole('checkbox')).toHaveCount(3);
    await expect(karte.locator('.vp-kunde-neu-paket')).toHaveText('Basis Zuhause');
    await karte.getByRole('radio', { name: /Basis Industrie/ }).check();
    await expect(karte.getByRole('checkbox')).toHaveCount(10);

    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });

  test(`Kunde anlegen öffnet die Akte mit Paket und Module in der Kopfzeile · ${name} ${width}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/kunde-module.html#/plattform/benutzer');
    await page.getByRole('button', { name: 'Neuer Kunde' }).click();
    const karte = page.locator('.vp-kunde-neu');
    await karte.getByLabel('Name', { exact: true }).fill('Beispiel Kunststoff GmbH');
    await karte.getByRole('checkbox', { name: /^Alarme/ }).check();
    await karte.getByRole('checkbox', { name: /^Messstellen und Berichte/ }).check();
    await karte.getByRole('button', { name: 'Kunde anlegen' }).click();

    await expect(page.locator('.vp-kundenakte')).toBeVisible();
    await expect(page.locator('.vp-kundenakte-unter')).toContainText('Basis Industrie · 2 Module · seit');
    await expect(page.locator('.vp-kundenakte-unter')).not.toContainText('Tarif');
    const modulKarte = page.locator('.vp-modul-karte');
    await expect(modulKarte.locator('[data-modul="alarme"]')).toContainText('gebucht von Lena Voss');
    await expect(modulKarte.locator('[data-modul="messstellen-berichte"]')).toBeVisible();
    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });

  test(`Akte: Modul buchen und zu einem Tag kündigen · ${name} ${width}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/kunde-module.html#/plattform/benutzer/t-ahrenberg');
    const modulKarte = page.locator('.vp-modul-karte');
    await expect(modulKarte).toBeVisible();
    await expect(page.locator('.vp-kundenakte-unter')).toContainText('Basis Industrie · 2 Module');
    await expect(modulKarte.locator('[data-modul="alarme"]')).toContainText('endet am 31.01.2027');
    await expect(modulKarte.locator('[data-modul="alarme"]').getByText('gekündigt')).toBeVisible();

    // Buchen: Energiemanagement ist buchbar, weil Messstellen und Berichte gebucht ist.
    await modulKarte.getByRole('button', { name: 'Modul buchen' }).click();
    const buchen = page.getByRole('dialog');
    await buchen.getByRole('radio', { name: /Energiemanagement/ }).check();
    await buchen.getByRole('button', { name: 'Buchen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(modulKarte.locator('[data-modul="energiemanagement"]')).toContainText('seit 12.01.2027, gebucht von Lena Voss');
    await expect(page.locator('.vp-kundenakte-unter')).toContainText('3 Module');

    // Kündigen zu einem Tag: die Vorgabe ist das Monatsende.
    await modulKarte.getByRole('button', { name: 'Energiemanagement kündigen' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Zum 31.01.2027 kündigen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(modulKarte.locator('[data-modul="energiemanagement"]')).toContainText('endet am 31.01.2027');

    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });

  test(`Akte: die Anfrage des Kunden mit Person und Datum, Buchen schließt sie · ${name} ${width}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/kunde-module.html#/plattform/benutzer/t-ahrenberg');
    const modulKarte = page.locator('.vp-modul-karte');
    const anfrage = modulKarte.locator('[data-anfrage="ladepark"]');
    await expect(anfrage).toContainText('Jana Ahrens hat am 12.01.2027 Interesse gemeldet');
    await expect(anfrage.getByText('nicht angekommen')).toHaveCount(0);
    await keinUeberlauf(page);

    await anfrage.getByRole('button', { name: 'Ladepark buchen' }).click();
    await expect(modulKarte.locator('[data-anfrage="ladepark"]')).toHaveCount(0);
    await expect(modulKarte.locator('[data-modul="ladepark"]')).toContainText('seit 12.01.2027, gebucht von Lena Voss');
    await expect(page.locator('.vp-kundenakte-unter')).toContainText('3 Module');
    expect(fehler).toEqual([]);
  });

  test(`Akte: scheitert die Mail, bleibt die Anfrage sichtbar; Ablehnen schließt sie · ${name} ${width}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/kunde-module.html#/plattform/benutzer/t-nord');
    const anfrage = page.locator('.vp-modul-karte [data-anfrage="alarme"]');
    await expect(anfrage).toContainText('Tom Berger hat am 11.01.2027 Interesse gemeldet');
    await expect(anfrage).toContainText('Die Mail an VoltPilot ist nicht angekommen');
    await keinUeberlauf(page);

    await anfrage.getByRole('button', { name: 'Anfrage Alarme ablehnen' }).click();
    await expect(page.locator('.vp-modul-karte [data-anfrage="alarme"]')).toHaveCount(0);
    expect(fehler).toEqual([]);
  });
}
