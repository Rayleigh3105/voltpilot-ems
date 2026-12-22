import { expect, test, type Page } from '@playwright/test';

/**
 * Mobil-Durchgang Software (`vp-adminview-mobile-rework`): die Seite war
 * schon vor diesem Auftrag kompakt; dieser Lauf belegt bei 390/1440 px, dass kein
 * Überlauf entsteht, der Raum-Reiter „Software" voll sichtbar ist, die Gruppen
 * unter der Liste zu starten und die Linien-Karten nach dem Öffnen beide da sind.
 */
const PHONE = 390;
const DESKTOP = 1440;

async function keinUeberlauf(page: Page) {
  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(1);
}

for (const breite of [PHONE, DESKTOP]) {
  test(`Software bei ${breite} px: Raum-Reiter sichtbar, beide Linien, Verlauf bleibt zu, kein Überlauf`, async ({ page }) => {
    const fehler: string[] = [];
    page.on('pageerror', (e) => fehler.push(e.message));
    await page.setViewportSize({ width: breite, height: breite === PHONE ? 844 : 900 });
    await page.goto('/e2e/edge-updates.html');
    await expect(page.getByRole('tab', { name: 'Software' })).toHaveAttribute('aria-selected', 'true');
    const reiter = page.getByRole('tab', { name: 'Software' }).boundingBox();
    const leiste = page.locator('.vp-geraete-tabs').boundingBox();
    const [r, l] = await Promise.all([reiter, leiste]);
    expect(r!.x).toBeGreaterThanOrEqual(l!.x - 1);
    expect(r!.x + r!.width).toBeLessThanOrEqual(l!.x + l!.width + 1);

    // Die Linien-Karten und der Verlauf stehen in eingeklappten Gruppen unter der Liste; die Linien werden hier geöffnet.
    const gruppen = page.getByTestId('sw-gruppen');
    await expect(gruppen.locator('button[aria-expanded="true"]')).toHaveCount(0);
    await gruppen.locator('[data-gruppe="linien"] button').first().click();
    // Die Docker-Box bekommt keine Karte mehr (Captain 23.11.2026); Edge Industrie steht hier für
    // die zweite Linie neben Edge Light.
    await expect(page.getByRole('heading', { name: 'Edge Industrie' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Edge Light' })).toBeVisible();
    await expect(gruppen.locator('[data-gruppe="verlauf"] button').first()).toHaveAttribute('aria-expanded', 'false');

    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });
}
