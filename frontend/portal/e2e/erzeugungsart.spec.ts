import { expect, test, type Page } from '@playwright/test';

// Ziel „Portal nennt Wind, Biogas und Solarpark richtig“: Wörter und Zeichen je Erzeugungsart, große Zahlen ganz
// lesbar, beim bloßen Ansehen kein Satz über fehlende Rechte.

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-10T10:00:00Z'));
});

const oeffne = async (page: Page, query: string, hash = '#/anlage/help-site') => {
  await page.goto(`/e2e/erzeugungsart.html?${query}${hash}`);
};
const satz = (page: Page) => page.locator('.vp-eb-satz');

test('Windpark: Windsymbol, „Wind“ am Knoten und die Windräder im Satz', async ({ page }) => {
  await oeffne(page, 'welt=windpark');
  await expect(satz(page)).toHaveText(/^Die Windräder speisen 4\.947,0\skW ins Netz\./);
  const knoten = page.locator('.vp-lp-k-pv');
  await expect(knoten).toHaveAccessibleName(/^Wind: /);
  // Die erste Linie des Lucide-Zeichens „wind“.
  await expect(knoten.locator('svg path').first()).toHaveAttribute('d', 'M12.8 19.6A2 2 0 1 0 14 16H2');
});

test('Windpark mit nur einem Zähler am Netz sagt, was er einspeist', async ({ page }) => {
  await oeffne(page, 'welt=windzaehler');
  await expect(satz(page)).toHaveText(/^Die Windräder speisen 4\.947,0\skW ins Netz\./);
});

test('Solarpark ohne Speicher: Einspeisung im Satz, kein Wort vom Speicher', async ({ page }) => {
  await oeffne(page, 'welt=solarpark');
  await expect(satz(page)).toHaveText(/^Die Anlage speist 752,0\skW ins Netz\./);
  await expect(page.locator('.vp-cockpit-hero')).not.toContainText('Der Speicher wartet');
  await expect(page.locator('.vp-eb-zeit')).not.toContainText('Speicher');
});

test('Übersicht mit mehreren Arten: „Erzeugung“ als Summe, je Anlage der richtige Strom', async ({ page }) => {
  await oeffne(page, 'welt=flotte', '#/portfolio');
  for (const text of ['Speist Windstrom ins Netz', 'Speist Strom ins Netz', 'Speist Sonnenstrom ins Netz']) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(page.locator('main').getByText('Erzeugung', { exact: true }).first()).toBeVisible();
});

test('Wer nur liest, sieht im Cockpit keinen Satz über fehlende Rechte', async ({ page }) => {
  await oeffne(page, 'welt=haus&rolle=leser');
  await expect(satz(page)).toBeVisible();
  await expect(page.locator('main')).not.toContainText('fehlt Ihnen das Recht');
  // Wer trotzdem ändern will, erfährt dort den Grund.
  await page.getByRole('button', { name: 'Cockpit anpassen' }).click();
  await expect(page.getByText(/fehlt Ihnen das Recht/).first()).toBeVisible();
});

test('Große Zahlen im Verlauf sind bei jeder Fensterbreite ganz lesbar', async ({ page }) => {
  await oeffne(page, 'welt=windpark', '#/anlage/help-site/messwerte');
  const kacheln = page.locator('.vp-vr-kpi');
  await expect(kacheln.filter({ hasText: /60\.601\skWh/ }).first()).toBeVisible();
  for (const breite of [360, 720, 961, 1100, 1181, 1280, 1440]) {
    await page.setViewportSize({ width: breite, height: 800 });
    const zuEng = await kacheln.evaluateAll((els) => els.flatMap((kachel) =>
      [...kachel.querySelectorAll<HTMLElement>('.vp-vr-kpi-v')]
        .filter((v) => v.scrollWidth > v.clientWidth || v.getBoundingClientRect().right > kachel.getBoundingClientRect().right + 0.5)
        .map((v) => v.textContent)));
    expect(zuEng, `Breite ${breite}`).toEqual([]);
    // Keine Kachel verschwindet unter dem Rand ihrer Liste.
    const verdeckt = await page.locator('.vp-vr-kpis').first().evaluate((liste) => liste.scrollHeight - liste.clientHeight);
    expect(verdeckt, `Breite ${breite}`).toBeLessThanOrEqual(0);
  }
});

// Ziel „Übersicht zeichnet die Einspeisung bei nur einem Netz-Zähler“: eigener Name, eigene Farbe, Haushalt wie bisher.
for (const breite of [375, 1440]) {
  test(`Übersicht ${breite} px: nur mit Netz-Zähler heißt die Kurve „Einspeisung“, der Haushalt bleibt`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: 900 });
    await oeffne(page, 'welt=zaehlerflotte', '#/portfolio');
    const karte = (name: string) => page.locator('.vp-ku-anlage', { hasText: name });
    for (const name of ['Windpark Hohe Heide', 'Biogas Lindenhof', 'Solarpark Talweg']) {
      await expect(karte(name).locator('.vp-ku-einspeisung')).toHaveText(/^Einspeisung [\d.]+\skWh$/);
      await expect(karte(name).locator('.vp-ku-spark .ex-l')).toHaveAttribute('d', /^M/);
      await expect(karte(name)).not.toContainText('Erzeugung');
    }
    // Ziel „Übersicht rechnet Anlagen mit nur einem Netz-Zähler richtig mit“.
    await expect(karte('Solarpark Talweg').locator('dl div').first()).toHaveText(/^Einspeisung752,0\skW$/);
    await expect(page.locator('.vp-ku-kurve .pv-l')).toHaveAttribute('d', /^M/);
    await expect(page.locator('.vp-ku-kurve .ld-l')).toHaveAttribute('d', /^M/);
    await expect(page.locator('.vp-ku-fehlt')).toHaveText(
      /^In der Kurve fehlen Biogas Lindenhof, Solarpark Talweg und Windpark Hohe Heide: /,
    );
    const haus = karte('Haus Birkenweg');
    await expect(haus.locator('.vp-ku-spark .pv-l')).toHaveAttribute('d', /^M/);
    await expect(haus.locator('.vp-ku-einspeisung')).toHaveCount(0);
    const farbe = (name: string, linie: string) =>
      karte(name).locator(linie).evaluate((el) => getComputedStyle(el).stroke);
    expect(await farbe('Windpark Hohe Heide', '.ex-l')).not.toBe(await farbe('Haus Birkenweg', '.pv-l'));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}
