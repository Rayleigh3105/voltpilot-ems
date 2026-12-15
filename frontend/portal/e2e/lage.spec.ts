import { expect, test, type Page } from '@playwright/test';

/**
 * Die Lage der Anlage im echten Portal (Konzept „Live zuerst, der Rest kommt nach“, `docs/agents/root/lage-der-anlage.md`):
 * die sechs Lagen aus §4.1 am Rechner und am Telefon, dazu der Morgen, der den Auftrag ausgelöst hat - Engelhardt am
 * 12.12.2026 um 09:33. Damals stand auf EINEM Bildschirm „Live“ neben Werten von 06:24 Uhr, „Alles in Ordnung“ und
 * „Anlagensteuerung meldet sich nicht“.
 */
test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });

type Fall = 'aktuell' | 'holt_auf' | 'werte_fehlen' | 'box_nicht_verbunden' | 'stoerung_voltpilot' | 'keine_verbindung';
const GROESSEN = [
  { name: 'Rechner', breite: 1440, hoehe: 1000 },
  { name: 'Telefon', breite: 375, hoehe: 812 },
] as const;

async function oeffnen(page: Page, buehne: 'haus' | 'erzeuger', fall: Fall, unterseite = '') {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  const haus = buehne === 'haus';
  await page.clock.setFixedTime(new Date(haus ? '2026-11-07T11:30:20Z' : '2026-12-12T08:33:20Z'));
  await page.goto(haus
    ? `/e2e/lage-haus.html?lage=mittag&fall=${fall}#/anlage/muehlbach${unterseite}`
    : `/e2e/lage-erzeuger.html?erzeuger=engelhardt&fall=${fall}#/anlage/help-site${unterseite}`);
  if (!unterseite) await page.locator('.vp-eb-satz').first().waitFor();
  if (fall === 'keine_verbindung') {
    await page.evaluate(() => { (window as unknown as { __aus: boolean }).__aus = true; });
    // Zwei Takte ohne Antwort; die Rückkehr auf die Seite fragt sofort.
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForTimeout(200);
    }
  }
  return fehler;
}

/** Alles Sichtbare der Seite samt Kopfzeile, Leerzeichen geglättet. */
const text = (page: Page) =>
  page.evaluate(() => document.body.innerText.replace(/[  ]/g, ' '));
const ueberlauf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const SATZ: Record<Exclude<Fall, 'aktuell'>, string> = {
  holt_auf: 'Ihre Anlage liefert Werte nach – bis 09:15 Uhr sind sie da.',
  werte_fehlen: 'Ihre Box ist verbunden, bekommt aber seit 09:15 Uhr keine Werte vom Wechselrichter.',
  box_nicht_verbunden: 'Ihre Box ist seit 09:16 Uhr nicht verbunden.',
  stoerung_voltpilot: 'Bei VoltPilot ist gerade eine Störung. Ihre Anlage läuft weiter.',
  keine_verbindung: 'Keine Verbindung zu VoltPilot. Sie sehen den Stand von 12:30 Uhr.',
};
const ABZEICHEN: Record<Fall, RegExp> = {
  aktuell: /^Alles in Ordnung/,
  holt_auf: /^Liefert Werte nach/,
  werte_fehlen: /^Werte fehlen/,
  box_nicht_verbunden: /^Box nicht verbunden/,
  stoerung_voltpilot: /^Störung bei VoltPilot/,
  keine_verbindung: /^Keine Verbindung/,
};

for (const g of GROESSEN) {
  test.describe(g.name, () => {
    test.use({ viewport: { width: g.breite, height: g.hoehe } });

    for (const fall of Object.keys(ABZEICHEN) as Fall[]) {
      test(`${fall}: ein Satz, ein Abzeichen, und „Live“ nur neben echten Live-Werten`, async ({ page }) => {
        const fehler = await oeffnen(page, 'haus', fall);
        const streifen = page.getByTestId('lage-streifen');
        if (fall === 'aktuell') await expect(streifen).toHaveCount(0);
        else await expect(streifen.getByRole('status')).toHaveText(SATZ[fall]);
        await expect(page.locator('.vp-healthbadge')).toHaveAttribute('aria-label', ABZEICHEN[fall]);

        const live = fall === 'aktuell' || fall === 'holt_auf';
        await expect(page.locator('.vp-eb-marke')).toHaveText(live ? 'Live' : fall === 'keine_verbindung' ? 'Stand 12:30 Uhr' : 'Stand 09:15 Uhr');

        const t = await text(page);
        if (fall !== 'aktuell') expect(t).not.toMatch(/Alles in Ordnung|meldet sich nicht|melden sich nicht/);
        // Keine zweite Fassung derselben Aussage als Satz im Kopf.
        await expect(page.locator('.vp-anlage-sentence')).toHaveCount(0);
        const heute = page.locator('[data-kachel="heute"]').first();
        await expect(heute).toContainText(live && fall === 'aktuell' || fall === 'keine_verbindung' ? 'Heute bis 12:30' : 'Heute bis 09:15');
        await expect(heute.locator('.vp-k-folgt')).toHaveCount(fall === 'holt_auf' || fall === 'stoerung_voltpilot' ? 1 : 0);
        await expect(page.locator('.vp-tl-folgt')).toHaveCount(fall === 'holt_auf' || fall === 'stoerung_voltpilot' ? 1 : 0);
        await expect(page.locator('.vp-k-geldzeile')).toContainText(fall === 'holt_auf' || fall === 'stoerung_voltpilot' ? 'heute bis 09:15' : 'heute bisher');
        expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
        expect(fehler).toEqual([]);
      });
    }

    test('Engelhardt, 12.12.2026, 09:33: genau ein Satz, „Live“ nur für die Leistung aus dem Herzschlag', async ({ page }) => {
      const fehler = await oeffnen(page, 'erzeuger', 'holt_auf');
      await expect(page.getByTestId('lage-streifen').getByRole('status')).toHaveText('Ihre Anlage liefert Werte nach – bis 06:24 Uhr sind sie da.');
      await expect(page.getByRole('status').filter({ hasText: /Werte|Stand|verbunden/ })).toHaveCount(1);
      await expect(page.locator('.vp-eb-marke')).toHaveText('Live');
      await expect(page.locator('.vp-eb-satz')).toHaveText(/^Die Anlage erzeugt 59,7.kW\.$/);

      const t = await text(page);
      expect(t).not.toMatch(/meldet sich nicht|Alles in Ordnung|Keine aktuellen|veraltet|Gerät still/);
      expect(t.match(/liefert Werte nach/gi)).toHaveLength(3);
      // Was nicht von jetzt ist, nennt seine Uhrzeit.
      expect(t).toContain('Vorgaben: Stand 00:27 Uhr');
      expect(t).toContain('Soll 60,0 kW · Stand 00:27 Uhr');
      await expect(page.locator('.vp-steuer')).not.toContainText(/Daten \d/);
      expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
      expect(fehler).toEqual([]);
    });

    test('ohne Werte im Herzschlag behauptet niemand „Live“', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-11-07T11:30:20Z'));
      await page.goto('/e2e/lage-haus.html?lage=mittag&fall=holt_auf&herzschlag=0#/anlage/muehlbach');
      await expect(page.locator('.vp-eb-marke')).toHaveText('Stand 09:15 Uhr');
      await expect(page.locator('.vp-eb-satz')).toHaveText('Letzter Stand von 09:15 Uhr.');
      await expect(page.getByTestId('lage-streifen')).not.toContainText(/live/i);
    });

    test('der Verlauf: der Rest wird nachgeliefert, keine Lücke, kein „Gerät still“', async ({ page }) => {
      const fehler = await oeffnen(page, 'haus', 'holt_auf', '/messwerte?z=day');
      const kopf = page.locator('.vp-vr-status');
      await expect(kopf).toContainText(g.name === 'Rechner' ? 'der Rest wird nachgeliefert, noch etwa 8 Minuten' : 'der Rest folgt, noch etwa 8 Min.');
      await expect(kopf).toContainText('Stand 09:15 Uhr');
      await expect(kopf).not.toContainText(/Lücke|durchgehend/);
      // Der Vergleich mit gestern kommt mit einer eigenen Antwort: darauf warten, nicht einmal lesen.
      await expect.poll(() => text(page)).toContain('etwa wie gestern bis 9 Uhr');
      expect(await text(page)).not.toMatch(/Gerät still|keine Messwerte/);
      await page.getByRole('button', { name: 'Tabelle', exact: true }).first().click();
      await expect(page.getByText('wird nachgeliefert').first()).toBeVisible();
      expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
      expect(fehler).toEqual([]);
    });

    test('die Erklärung hinter dem Streifen', async ({ page }) => {
      await oeffnen(page, 'haus', 'holt_auf');
      const link = page.getByRole('button', { name: /Was ist passiert\?/ });
      // Die Tippfläche ist größer als die Zeile (`::after`): 12 px über und unter der Schrift trifft man noch den Link.
      const kasten = (await link.boundingBox())!;
      for (const y of [kasten.y - 12, kasten.y + kasten.height + 12]) {
        expect(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.closest('.vp-lage-mehr') != null, [kasten.x + 20, y])).toBe(true);
      }
      await link.click();
      const blatt = page.getByRole('dialog', { name: 'Was ist passiert?' });
      await expect(blatt).toContainText('Ihre Box hat weiter gemessen und die Werte aufgehoben.');
      await blatt.getByRole('button', { name: 'Verstanden' }).click();
      await expect(blatt).toHaveCount(0);
    });
  });
}

test('kommt die Verbindung wieder, verschwindet der Hinweis von selbst', async ({ page }) => {
  await oeffnen(page, 'haus', 'keine_verbindung');
  await expect(page.getByTestId('lage-streifen')).toContainText('Keine Verbindung');
  await page.evaluate(() => { (window as unknown as { __aus: boolean }).__aus = false; });
  await page.getByRole('button', { name: /Jetzt neu versuchen/ }).click();
  await expect(page.getByTestId('lage-streifen')).toHaveCount(0);
  await expect(page.locator('.vp-eb-marke')).toHaveText('Live');
});
