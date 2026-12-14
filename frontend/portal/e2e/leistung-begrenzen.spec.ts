import { expect, test, type Page } from '@playwright/test';

/**
 * „Leistung begrenzen“ (Entscheid vom 14.12.2026) auf der Bühne `anlagensteuerung.html?grenze=<Lage>`: die Karte der
 * Anlagensteuerung, das Blatt und die Seite des Motors in den Lagen aus Anhang C. GEMESSEN bei 375 und 1440 px: die
 * Sätze, die Knöpfe, die Sperre ohne Neuladen, kein Überlauf, Konsole sauber. Mit `VORSCHAU=<Ordner>` entstehen dazu
 * die Bilder.
 */
test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'setzt seine Breiten selbst');
});

const JETZT = new Date('2026-12-14T12:10:00Z'); // 13:10 in Berlin
const ORDNER = process.env.VORSCHAU;
const glatt = (t: string | null) => (t ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

const STEUERUNG = new Date('2026-09-29T11:10:00Z'); // die Uhr der Steuerungs-Bühne

async function oeffnen(page: Page, breite: number, frage: string, seite = `anlagensteuerung.html?${frage}`, uhr = JETZT) {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  await page.setViewportSize({ width: breite, height: breite < 720 ? 812 : 900 });
  await page.clock.install({ time: uhr });
  await page.goto(`/e2e/${seite}`);
  return fehler;
}
const ueberlauf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const wechsle = async (page: Page, lage: string) => {
  await page.evaluate((l) => (window as unknown as { __grenze: (l: string) => void }).__grenze(l), lage);
  await page.clock.runFor(11_000);
};
/** Blätter als Bildschirm, Seiten in voller Länge. */
async function bild(page: Page, name: string) {
  if (ORDNER) await page.screenshot({ path: `${ORDNER}/${name}.png`, fullPage: !name.includes('blatt'), animations: 'disabled' });
}

const cockpit = (page: Page, breite: number, lage: string) =>
  oeffnen(page, breite, '', `help.html?erzeuger=engelhardt&ausstattung=bhkw&grenze=${lage}#/anlage/help-site`, COCKPIT_UHR);
const COCKPIT_UHR = new Date('2026-09-10T10:00:00Z');
/** Lage → was in der Steuerzeile steht. */
const COCKPIT: Record<string, string> = {
  frei: 'Netzbetreiber 100 %', gesendet: 'Von Hand 60,0 kW', folgt: 'Von Hand 60,0 kW', gesperrt: 'Netzbetreiber 30 %',
  wartet: 'Von Hand 60,0 kW', strenger: 'Von Hand 20,0 kW', 'not-aus': 'Netzbetreiber schaltet ab',
  abgestellt: 'Von Hand aus', 'box-weg': 'Von Hand 60,0 kW',
};

/** Lage → [Kennzeichen, Satz, Anfang der Unterzeile, Knöpfe]. */
const LAGEN: Record<string, [string, string, RegExp, string[]]> = {
  frei: ['', 'Der Motor läuft ohne Grenze.', /^Der Netzbetreiber begrenzt gerade nicht\.$/, ['Leistung begrenzen']],
  gesendet: ['von Hand', 'Grenze 60 kW wird gesetzt.', /^Gilt bis 17:10 Uhr\.$/, ['Ändern', 'Grenze aufheben']],
  faehrt: ['von Hand', 'Von Hand auf 60 kW begrenzt.', /^Noch bis 17:10 Uhr, dann wieder ohne Grenze\.$/, ['Ändern', 'Grenze aufheben']],
  folgt: ['von Hand', 'Von Hand auf 60 kW begrenzt.', /^Noch bis 18:00 Uhr, dann wieder ohne Grenze\.$/, ['Ändern', 'Grenze aufheben']],
  'ohne-ende': ['von Hand', 'Von Hand auf 60 kW begrenzt.', /^Gilt, bis Sie sie aufheben\. VoltPilot erinnert Sie jeden Tag\.$/, ['Ändern', 'Grenze aufheben']],
  gesperrt: ['Netzbetreiber', 'Der Netzbetreiber begrenzt auf 30 kW.', /^Seit 12:\d\d Uhr\. Solange er begrenzt, geht seine Grenze vor\.$/, ['Leistung begrenzen']],
  wartet: ['Netzbetreiber', 'Gerade gilt der Netzbetreiber: 30 kW.', /^Ihre 60 kW bleiben bis 16:10 Uhr gesetzt\. Sie gelten wieder, sobald er mehr zulässt\.$/, ['Grenze aufheben']],
  strenger: ['von Hand', 'Von Hand auf 20 kW begrenzt.', /erlaubt gerade höchstens 30 kW, Ihre Grenze ist strenger\.$/, ['Grenze aufheben']],
  'not-aus': ['Not-Aus', 'Not-Aus vom Netzbetreiber. Der Motor steht.', /^Ihre 60 kW bleiben bis 16:10 Uhr gesetzt\./, ['Grenze aufheben']],
  'not-aus-ohne': ['Not-Aus', 'Not-Aus vom Netzbetreiber. Der Motor steht.', /^Er startet wieder, sobald der Netzbetreiber ihn freigibt\.$/, ['Leistung begrenzen']],
  abgestellt: ['von Hand', 'Von Hand abgestellt.', /^Noch bis 16:10 Uhr, dann startet der Motor von selbst wieder\.$/, ['Ändern', 'Motor freigeben']],
  'box-weg': ['zuletzt 13:02', 'Die VoltPilot-Box ist seit 13:02 Uhr nicht erreichbar.', /^Ob Ihre 60 kW noch gelten, sehen wir gerade nicht\./, ['Grenze aufheben']],
  'box-weg-ohne': ['zuletzt 13:02', 'Die VoltPilot-Box ist seit 13:02 Uhr nicht erreichbar.', /./, ['Leistung begrenzen']],
  'schalt-test': ['', 'Der Motor läuft ohne Grenze.', /^Der Netzbetreiber begrenzt gerade nicht\.$/, ['Schalt-Test und Freigabe']],
  mindestlast: ['', 'Der Motor läuft ohne Grenze.', /./, ['Mindestlast eintragen']],
  veraltet: ['', 'Ob der Netzbetreiber gerade begrenzt, ist nicht bekannt.', /./, ['Leistung begrenzen']],
  abgelehnt: ['von Hand', 'Die Steuerung hat die Grenze 60 kW nicht angenommen.', /./, ['Ändern', 'Grenze aufheben']],
};
/** In diesen Lagen steht der Knopf da, lässt sich aber nicht drücken. */
const GRAU = new Set(['gesperrt', 'not-aus-ohne', 'box-weg-ohne', 'veraltet']);

for (const breite of [375, 1440]) {
  for (const [lage, [marke, satz, unter, knoepfe]] of Object.entries(LAGEN)) {
    test(`Karte: ${lage} (${breite} px)`, async ({ page }) => {
      const fehler = await oeffnen(page, breite, `grenze=${lage}`);
      const karte = page.locator('.card.erz');
      await expect(karte.locator('.lgr-satz')).toBeVisible();
      expect(glatt(await karte.locator('.lgr-satz').textContent())).toBe(satz);
      expect(glatt(await karte.locator('.lgr-unter').textContent())).toMatch(unter);
      if (marke) expect(glatt(await karte.locator('.card-h').textContent())).toContain(marke);
      const reihe = karte.locator('.lgr > .lgr-knoepfe button');
      expect((await reihe.allTextContents()).map(glatt)).toEqual(knoepfe);
      if (GRAU.has(lage)) await expect(reihe.first()).toBeDisabled();
      else for (const k of await reihe.all()) await expect(k).toBeEnabled();
      // „folgt“ steht nur, wenn die gemessene Leistung unter der Grenze liegt.
      await expect(karte.getByTestId('grenze-pille').filter({ hasText: 'folgt' }))
        .toHaveCount(['folgt', 'ohne-ende', 'gesperrt', 'wartet', 'strenger', 'abgestellt'].includes(lage) ? 1 : 0);
      expect(await ueberlauf(page)).toBe(0);
      await bild(page, `karte-${lage}-${breite}`);
      expect(fehler).toEqual([]);
    });
  }

  test(`Blatt: Wert, Dauer und „Das passiert“, dann gesetzt (${breite} px)`, async ({ page }) => {
    const fehler = await oeffnen(page, breite, 'grenze=frei');
    await page.getByRole('button', { name: 'Leistung begrenzen' }).click();
    const blatt = page.getByRole('dialog', { name: /Leistung begrenzen/ });
    await expect(blatt).toBeVisible();
    await blatt.getByRole('button', { name: '50 %' }).click();
    await blatt.getByRole('button', { name: 'Mehr' }).click();
    await expect(blatt.getByRole('button', { name: /^Auf 51.kW begrenzen$/ })).toBeVisible();
    await blatt.getByRole('slider', { name: 'Höchste Leistung in Kilowatt' }).fill('60');
    await expect(blatt.getByRole('button', { name: /^Auf 60.kW begrenzen$/ })).toBeVisible();
    expect(glatt(await blatt.textContent())).toContain('Der Motor fährt in etwa einer Minute von 80,5 auf 60 kW herunter.Die Grenze gilt bis 17:10 Uhr, danach läuft er wieder ohne.');
    for (const b of await blatt.getByRole('button').all()) {
      const r = await b.boundingBox();
      expect(r!.height, await b.textContent() ?? '').toBeGreaterThanOrEqual(44);
    }
    expect(await ueberlauf(page)).toBe(0);
    await bild(page, `blatt-60-${breite}`);
    await blatt.getByRole('button', { name: /^Auf 60.kW begrenzen$/ }).click();
    await expect(blatt).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __grenzeRufe: unknown[] }).__grenzeRufe)).toEqual([
      { art: 'setzen', body: { wert_kw: 60, dauer_min: 240 } },
    ]);
    await expect(page.locator('.lgr-satz')).toHaveText(/^Grenze 60.kW wird gesetzt\.$/);
    // Bis der Motor darunter liegt, zeigen die Schritte, wie weit es ist - erst dann „folgt“.
    await wechsle(page, 'faehrt');
    await expect(page.locator('.lgr-schritte')).toContainText('Motor fährt herunter');
    await wechsle(page, 'folgt');
    await expect(page.getByTestId('grenze-pille')).toHaveText('folgt');
    await page.getByRole('button', { name: 'Grenze aufheben' }).click();
    await expect(page.locator('.lgr-satz')).toHaveText('Der Motor läuft ohne Grenze.');
    expect(fehler).toEqual([]);
  });

  test(`Sperre ohne Neuladen: an der Karte und im offenen Blatt (${breite} px)`, async ({ page }) => {
    const fehler = await oeffnen(page, breite, 'grenze=frei');
    await page.getByRole('button', { name: 'Leistung begrenzen' }).click();
    const blatt = page.getByRole('dialog', { name: /Leistung begrenzen/ });
    await expect(blatt).toBeVisible();
    await wechsle(page, 'gesperrt');
    await expect(blatt.getByRole('button', { name: 'Gerade gesperrt' })).toBeDisabled();
    await expect(blatt.getByText('Der Netzbetreiber begrenzt gerade. Setzen geht erst wieder, wenn er freigibt.')).toBeVisible();
    await bild(page, `blatt-gesperrt-${breite}`);
    await blatt.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.getByRole('button', { name: 'Leistung begrenzen' })).toBeDisabled();
    await wechsle(page, 'frei');
    await expect(page.getByRole('button', { name: 'Leistung begrenzen' })).toBeEnabled();
    expect(fehler).toEqual([]);
  });

  test(`Motor abstellen fragt nach (${breite} px)`, async ({ page }) => {
    const fehler = await oeffnen(page, breite, 'grenze=frei');
    await page.getByRole('button', { name: 'Leistung begrenzen' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Aus', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Weiter' }).click();
    const frage = page.getByRole('dialog', { name: /Motor abstellen\?/ });
    await expect(frage.getByText('Der Motor startet von selbst wieder.')).toBeVisible();
    await bild(page, `blatt-abstellen-${breite}`);
    await frage.getByRole('button', { name: 'Motor abstellen' }).click();
    expect(await page.evaluate(() => (window as unknown as { __grenzeRufe: unknown[] }).__grenzeRufe)).toEqual([
      { art: 'setzen', body: { wert_kw: 0, dauer_min: 240 } },
    ]);
    expect(fehler).toEqual([]);
  });

  test(`Technik klappt auf; die Mindestlast lässt sich eintragen (${breite} px)`, async ({ page }) => {
    const fehler = await oeffnen(page, breite, 'grenze=folgt');
    const technik = page.getByRole('button', { name: /Leistungsgrenze freigegeben/ });
    await expect(technik).toHaveAttribute('aria-expanded', 'false');
    await technik.click();
    await expect(page.getByRole('heading', { name: 'Was VoltPilot hier steuern darf' })).toBeVisible();
    await expect(page.getByTestId('betriebsgrenzen')).toContainText('40');
    expect(await ueberlauf(page)).toBe(0);
    await bild(page, `technik-${breite}`);
    await page.goto('/e2e/anlagensteuerung.html?grenze=mindestlast');
    await page.getByRole('button', { name: 'Mindestlast eintragen' }).click();
    await expect(page.getByLabel('Mindestlast in kW')).toBeFocused();
    await page.getByLabel('Mindestlast in kW').fill('40');
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('button', { name: 'Leistung begrenzen' })).toBeEnabled();
    expect(fehler).toEqual([]);
  });

  test(`Schalt-Test und Freigabe öffnet den vorhandenen Dialog (${breite} px)`, async ({ page }) => {
    const fehler = await oeffnen(page, breite, 'grenze=schalt-test');
    await page.getByRole('button', { name: 'Schalt-Test und Freigabe' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(fehler).toEqual([]);
  });

  for (const lage of ['frei', 'folgt', 'wartet', 'abgestellt']) {
    test(`Seite des Motors: ${lage} (${breite} px)`, async ({ page }) => {
      const fehler = await oeffnen(page, breite, `grenze=${lage}&flaeche=einheit&te=1`);
      const teil = page.getByTestId('baustein-steuerung');
      await expect(teil.getByRole('heading', { name: 'Leistung begrenzen' })).toBeVisible();
      const seite = page.getByTestId('geraet-rahmen');
      await expect(seite).toContainText(lage === 'frei' ? 'steuerbar' : 'von Hand begrenzt');
      const text = glatt(await page.getByTestId('geraet-held').textContent());
      if (lage === 'folgt') expect(text).toContain('Begrenzung der Anlage: von Hand im Portal · Grenze 60 kW');
      if (lage === 'wartet') expect(text).toContain('Begrenzung der Anlage: Netzbetreiber 30 kW · Ihre Grenze 60 kW');
      expect(glatt(await page.getByTestId('einheit-aktivitaet').textContent())).toContain('Von Hand · begrenzt auf 50 kWAlex Beispiel · aufgehoben um 10:30');
      expect(await ueberlauf(page)).toBe(0);
      await bild(page, `motor-${lage}-${breite}`);
      expect(fehler).toEqual([]);
    });
  }

  for (const [lage, kette] of Object.entries(COCKPIT)) {
    test(`Cockpit: ${lage} (${breite} px)`, async ({ page }) => {
      const fehler = await cockpit(page, breite, lage);
      const zeile = page.locator('.vp-steuer').first();
      await expect(zeile).toBeVisible();
      await expect.poll(async () => glatt(await page.locator('.vp-steuer-kette').first().textContent())).toContain(kette);
      expect(await ueberlauf(page)).toBe(0);
      await bild(page, `cockpit-${lage}-${breite}`);
      await zeile.click();
      const blatt = page.getByRole('dialog');
      await expect(blatt).toBeVisible();
      const hat = !['frei', 'gesperrt'].includes(lage);
      await expect(blatt.getByRole('button', { name: /^(Grenze aufheben|Motor freigeben)$/ })).toHaveCount(hat ? 1 : 0);
      await page.waitForTimeout(350);
      await bild(page, `cockpit-blatt-${lage}-${breite}`);
      expect(fehler).toEqual([]);
    });
  }

  test(`Cockpit: aus „Warum?“ heraus ändern und aufheben (${breite} px)`, async ({ page }) => {
    const fehler = await cockpit(page, breite, 'folgt');
    await page.locator('.vp-steuer').first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Ändern' }).click();
    // Nie zwei Blätter übereinander: das erste geht zu, der Regler geht auf.
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(page.getByRole('dialog', { name: /Leistung begrenzen/ })).toBeVisible();
    await page.getByRole('button', { name: 'Abbrechen' }).click();
    await page.locator('.vp-steuer').first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Grenze aufheben' }).click();
    await expect.poll(async () => glatt(await page.locator('.vp-steuer-kette').first().textContent())).not.toContain('Von Hand');
    expect(fehler).toEqual([]);
  });

  for (const lage of ['frei', 'folgt', 'gesperrt']) {
    test(`Steuerungsseite in der Vollansicht: ${lage} (${breite} px)`, async ({ page }) => {
      const fehler = await oeffnen(page, breite, '', `steuerung.html?erzeuger=engelhardt&ausstattung=bhkw&sps=1&grenze=${lage}#/anlage/help-site/steuerung`, STEUERUNG);
      const karte = page.locator('.card.erz');
      await expect(karte.locator('.lgr-satz')).toBeVisible();
      expect(glatt(await karte.locator('.lgr-satz').textContent())).toBe(LAGEN[lage][1]);
      expect(await ueberlauf(page)).toBe(0);
      await bild(page, `steuerung-${lage}-${breite}`);
      expect(fehler).toEqual([]);
    });
  }

  test(`Ältere Box oder älteres Backend: kein Knopf, die Karte wie zuvor (${breite} px)`, async ({ page }) => {
    const fehler = await oeffnen(page, breite, 'fall=engelhardt&lage=frei&koppel=1');
    await expect(page.getByRole('heading', { name: 'Was VoltPilot hier steuern darf' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Leistung begrenzen' })).toHaveCount(0);
    expect(fehler).toEqual([]);
  });
}
