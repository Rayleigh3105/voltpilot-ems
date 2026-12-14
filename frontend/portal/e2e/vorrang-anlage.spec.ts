import { expect, test, type Page } from '@playwright/test';

/**
 * Konzept Engelhardt (vp-engelhardt-dv-regelung-konzept, E1 = A, E2 = A): der Direktvermarkter kommt über die
 * VoltPilot-Box (`d_kanal` 3). Steuerung › Geräte und die Geräteseite der Anlagensteuerung tragen den Block
 * „Vorrang an dieser Anlage“, das Cockpit nennt luox beim Namen und spricht von der Grenze. Echte Flächen auf den
 * fiktiven Bühnen (`anlagensteuerung.html?fall=engelhardt`, `help.html?erzeuger=engelhardt`). GEMESSEN: Inhalt, die
 * bindende Zeile, kein Überlauf bei 1440 und 375 px, Konsole sauber.
 */
test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });

const STEUERUNG = (lage: string, flaeche = 'steuerung') =>
  `/e2e/anlagensteuerung.html?fall=engelhardt&lage=${lage}&koppel=1&flaeche=${flaeche}`;
const COCKPIT = (lage: string) => `/e2e/help.html?erzeuger=engelhardt&lage=${lage}#/anlage/help-site`;

async function oeffnen(page: Page, url: string) {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  await page.goto(url);
  return fehler;
}

const ueberlauf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const ohneNbsp = (t: string | null) => (t ?? '').replace(/[  ]/g, ' ');

for (const width of [1440, 375]) {
  test(`Cockpit: ein Wunsch der Box bindet - VoltPilot begrenzt, nie „Keine Vorgabe“ (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fehler = await oeffnen(page, COCKPIT('wunsch'));
    await expect(page.getByText(/^VoltPilot begrenzt die Anlage auf 60,0.kW\. Sie erzeugt 59,8.kW\./)).toBeVisible();
    await expect(page.getByText(/Keine Vorgabe begrenzt/)).toHaveCount(0);
    await oeffnen(page, COCKPIT('frei'));
    await expect(page.getByText(/^Keine Vorgabe begrenzt die Anlage\./)).toBeVisible();
    expect(await ueberlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Steuerung: Vorrang an dieser Anlage, Netzbetreiber bindet, luox überstimmt (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fehler = await oeffnen(page, STEUERUNG('nb'));
    const block = page.getByTestId('erz-vorrang');
    await expect(block.getByRole('heading', { name: 'Vorrang an dieser Anlage' })).toBeVisible();
    const zeilen = block.getByTestId('erz-vorrang-zeile');
    await expect(zeilen).toHaveCount(4);
    await expect(zeilen.nth(1)).toHaveAttribute('data-status', 'bindet');
    await expect(zeilen.nth(2)).toHaveAttribute('data-status', 'ueberstimmt');
    expect(ohneNbsp(await block.getByTestId('erz-vorrang-wirksam').textContent())).toBe('60,0 kW');
    // Der Block steht über den Stellplätzen (Konzept §5.4).
    const vorrang = await block.boundingBox();
    const stellplaetze = await page.getByTestId('koppel-stellplaetze').boundingBox();
    expect(vorrang!.y).toBeLessThan(stellplaetze!.y);
    // Jede Zeile bleibt in ihrem Block.
    for (const z of await zeilen.all()) {
      const r = (await z.boundingBox())!;
      expect(r.x + r.width).toBeLessThanOrEqual(vorrang!.x + vorrang!.width + 1);
    }
    expect(await ueberlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Geräteseite und NOT-AUS: derselbe Block, der NOT-AUS bindet - nie „Not-Aus vor Ort“ (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fehler = await oeffnen(page, STEUERUNG('not-aus', 'geraet'));
    const block = page.getByTestId('erz-vorrang');
    await expect(block.getByTestId('erz-vorrang-zeile').first()).toHaveAttribute('data-status', 'bindet');
    expect(ohneNbsp(await block.getByTestId('erz-vorrang-wirksam').textContent())).toBe('0,0 kW');
    await expect(page.getByText(/vor Ort/)).toHaveCount(0);
    expect(await ueberlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Cockpit: luox begrenzt auf 40 kW - Satz, Chip und Kette nennen luox, kein „Abruf“ (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fehler = await oeffnen(page, COCKPIT('dv'));
    await expect(page.getByTestId('erzeuger-status-dv')).toHaveText(/^luox energy begrenzt auf 40,0.kW$/);
    await expect(page.getByText(/^luox energy begrenzt die Anlage auf 40,0.kW\./)).toBeVisible();
    await expect(page.getByText(/ruft .* ab/)).toHaveCount(0);
    expect(await ueberlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });
}
