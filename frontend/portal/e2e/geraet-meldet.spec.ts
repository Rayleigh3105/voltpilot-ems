import { expect, test } from '@playwright/test';

/**
 * Teil „geraet-stoerungen“ des Konzepts PV-Monitoring: die Karte „Das Gerät meldet“ steht im Geräterahmen,
 * zeigt Klartext mit Zeitraum und Herstellertext und läuft am Telefon nicht über.
 */
for (const breite of [390, 1440]) {
  test(`die Karte zeigt Klartext, Zeitraum und Herstellertext bei ${breite} px`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 600 ? 844 : 900 });
    await page.goto('/e2e/geraet-meldet.html?szenario=verlauf');
    const karte = page.getByTestId('geraet-meldet');
    await expect(karte).toBeVisible();
    await expect(karte.getByText('Keine Störung gemeldet')).toBeVisible();
    await expect(karte.getByRole('heading', { name: 'Netzspannung zu hoch' })).toBeVisible();
    await expect(karte.getByText('Sa 13.06. · 13:02 bis 13:09 Uhr')).toBeVisible();
    await expect(karte.getByText('Meldung des Herstellers: Grid Overvoltage')).toBeVisible();
    const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ueberlauf).toBeLessThanOrEqual(1);
  });
}

for (const breite of [390, 1440]) {
  test(`vor dem Update der Box sagt die Karte, dass die Box die Meldungen nachliest, bei ${breite} px`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 600 ? 844 : 900 });
    await page.goto('/e2e/geraet-meldet.html?szenario=wartet');
    const karte = page.getByTestId('geraet-meldet');
    await expect(karte.getByText('Noch keine Meldungen')).toBeVisible();
    await expect(karte.getByText('Die Box liest die Meldungen des Wechselrichters mit ihrem nächsten Update.')).toBeVisible();
    await expect(karte.getByText('Keine Störung gemeldet')).toHaveCount(0);
    const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ueberlauf).toBeLessThanOrEqual(1);
  });
}

/** Teil „bhkw-stoerungen“: die Motorseite zeigt den Text der Motorsteuerung samt Rat und „Zuletzt gemeldet“. */
for (const breite of [390, 1440]) {
  test(`die Motorkarte zeigt Text, Rat und Zuletzt gemeldet bei ${breite} px`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 600 ? 844 : 900 });
    await page.goto('/e2e/geraet-meldet.html?szenario=motor');
    const karte = page.getByTestId('geraet-meldet');
    await expect(karte.getByText('Das Gerät meldet eine Störung')).toBeVisible();
    await expect(karte.getByRole('heading', { name: 'Motor startet nicht' })).toBeVisible();
    await expect(karte.getByText('VoltPilot greift nicht in den Motor ein.')).toBeVisible();
    await expect(karte.getByText('Meldung des Herstellers: Start fail')).toBeVisible();
    await expect(karte.getByRole('heading', { name: 'Zuletzt gemeldet' })).toBeVisible();
    await expect(karte.getByRole('heading', { name: 'Gelbe Warnlampe des Motorsteuergeräts' })).toBeVisible();
    const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ueberlauf).toBeLessThanOrEqual(1);
  });
}

