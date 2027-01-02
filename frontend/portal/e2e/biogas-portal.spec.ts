import { expect, test, type Page } from '@playwright/test';

/**
 * Biogas im Portal (VOE-293 Teil biogas-portal) bei 390 und 1440 px: der Abschnitt Biogas der Anlagensteuerung (Karten
 * je Bereich), die Motorwerte der Motorseite, die Kacheln „Gas und Behälter“ und „Motoren“ samt Statuskarte im Cockpit,
 * der Schritt Biogas im Assistenten und die Karte „Jetzt“ ohne leere linke Hälfte. Echtes Portal auf den fiktiven
 * Fixtures (`e2e/anlagensteuerung.html?fall=engelhardt&biogas=1`, `e2e/help.html?erzeuger=buettner&biogas=steht`).
 * GEMESSEN: Ort, Inhalt, „—“ statt 0, kein Querlauf, Konsole sauber.
 */
const BREITEN = [390, 1440] as const;
test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });

async function oeffne(page: Page, breite: number, url: string) {
  await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
  // Die Fixtures rechnen ab der Browserzeit: kurz nach Mitternacht hätte „heute“ sonst noch keinen Verlauf.
  await page.clock.setFixedTime(new Date('2026-09-10T12:00:00+02:00'));
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  await page.goto(url);
  return fehler;
}
const querlauf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const klar = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();

for (const breite of BREITEN) {
  test(`Anlagensteuerung: Abschnitt Biogas mit Befund, Gas und Motor, Behältern, Rührwerken (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=geraet');
    const bio = page.getByTestId('biogas-abschnitt');
    await expect(bio).toBeVisible();
    await expect(bio.locator('.vp-bio-befund')).toContainText('Dringend: Motor 1 steht, obwohl Gas da ist.');
    await expect(bio.locator('.vp-bio-befund a')).toHaveAttribute('href', '#/meldungen');
    const gas = bio.getByRole('region', { name: 'Gas und Motor' });
    expect(klar(await gas.getByRole('list', { name: 'Gas' }).innerText())).toContain('Gasspeicher steigt, voll in etwa 40 Minuten 90 %');
    expect(klar(await gas.innerText())).toContain('Schwefelwasserstoff Motor verträgt 200 ppm 120 ppm');
    const behaelter = klar(await bio.getByRole('region', { name: 'Behälter' }).innerText());
    expect(behaelter).toContain('Fermenter 82 % voll · üblich 41,5 bis 42,2 °C 41,8 °C');
    expect(behaelter, 'ohne Temperatur steht „—“, nie 0').toContain('Gärrestlager 64 % voll · üblicher Bereich wird gelernt —');
    const antriebe = klar(await bio.getByRole('region', { name: 'Rührwerke und Pumpen' }).innerText());
    expect(antriebe).toContain('Rührwerk Fermenter 1 in Fermenter · heute 6,2 h gelaufen läuft');
    expect(antriebe).toContain('Zentralpumpe aus');
    const motor = bio.getByRole('list', { name: 'Motoren' }).locator('li').first();
    await expect(motor, 'Motor 1 steht: dieselbe Aussage wie der Befund, die Zeile ist rot').toHaveClass(/is-danger/);
    expect(klar(await motor.innerText())).toContain('0 kW');
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Anlagensteuerung: Namen und Grenze einer bestehenden Anlage im Abschnitt Biogas eintragen (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=geraet');
    const bio = page.getByTestId('biogas-abschnitt');
    await bio.getByText('Namen und Grenze eintragen').click();
    const grenze = bio.getByLabel('Schwefelwasserstoff höchstens (ppm)');
    await expect(grenze, 'die Grenze der Anlage ist vorbelegt').toHaveValue('200');
    await expect(bio.getByLabel('Behälter 1')).toBeVisible();
    await grenze.fill('150');
    await bio.getByRole('button', { name: 'Biogas speichern' }).click();
    await expect(bio.getByText(/Die Angaben zu Biogas sind gespeichert/)).toBeVisible();
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Anlagensteuerung: der Abschnitt Biogas nennt den Motor wie seine Einheit und fragt keinen zweiten Namen (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=geraet&einheitname=BHKW%20Nord');
    const bio = page.getByTestId('biogas-abschnitt');
    await expect(bio.getByRole('list', { name: 'Motoren' }).locator('li').first()).toContainText('BHKW Nord');
    await bio.getByText('Namen und Grenze eintragen').click();
    await expect(bio.getByRole('list', { name: 'Im Bild gefunden' })).toContainText('Motorwerte für BHKW Nord');
    await expect(bio.getByRole('textbox', { name: /^Motor/ })).toHaveCount(0);
    await expect(bio.getByText('Ein Motor heißt wie seine Einheit.', { exact: false })).toBeVisible();
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Anlagensteuerung: Speichern im Abschnitt Biogas lässt die Seite stehen, die Bestätigung bleibt (${breite} px)`, async ({ page }) => {
    await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=geraet&langsam=1');
    const bio = page.getByTestId('biogas-abschnitt');
    await bio.getByText('Namen und Grenze eintragen').click();
    await bio.getByLabel('Schwefelwasserstoff höchstens (ppm)').fill('150');
    await bio.getByRole('button', { name: 'Biogas speichern' }).click();
    await expect(bio.getByText(/Die Angaben zu Biogas sind gespeichert/)).toBeVisible();
    await page.waitForTimeout(2000);
    await expect(bio.getByText(/Die Angaben zu Biogas sind gespeichert/), 'die Seite lädt sich nicht neu: Bestätigung bleibt').toBeVisible();
    await expect(bio.getByLabel('Schwefelwasserstoff höchstens (ppm)'), 'das Feld zeigt, was gespeichert wurde').toHaveValue('150');
    await expect(bio.locator('details.vp-bio-bearbeiten')).toHaveJSProperty('open', true);
  });

  test(`Anlagensteuerung: ohne das Recht geraet.einrichten zeigt der Abschnitt Biogas die Werte, aber kein Formular (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=geraet&person=MD');
    const bio = page.getByTestId('biogas-abschnitt');
    await expect(bio.locator('.vp-bio-befund')).toContainText('Motor 1 steht');
    await expect(bio.getByText('Namen und Grenze eintragen')).toHaveCount(0);
    expect(fehler).toEqual([]);
  });

  test(`Karte „Jetzt“ ohne Grafik: der Text beginnt am linken Rand der Karte (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=geraet');
    const karte = page.getByTestId('baustein-buehne');
    const gross = karte.locator('.vp-buehne-wert, .vp-buehne-zahl, h2, p').first();
    await expect(gross).toBeVisible();
    const k = await karte.boundingBox();
    const text = await karte.locator('.vp-buehne-text').boundingBox();
    // Die Karte ist 1440 px breit nicht mehr in zwei Spalten geteilt: der Text hat mehr als die halbe Kartenbreite.
    expect(text!.x - k!.x).toBeLessThan(60);
    expect(text!.width).toBeGreaterThan(k!.width * 0.6);
    expect(fehler).toEqual([]);
  });

  test(`Behälterseite: Temperatur gegen den üblichen Bereich, Füllstand und die Antriebe, nur gelesen (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=behaelter&bh=1');
    await expect(page.getByRole('heading', { level: 1, name: 'Fermenter' })).toBeVisible();
    const buehne = page.getByTestId('baustein-buehne');
    const b = klar(await buehne.innerText());
    expect(b).toContain('41,8 °C');
    expect(b).toContain('Im üblichen Bereich - in den letzten 7 Tagen 41,5 bis 42,2 °C.');
    expect(b).toContain('Füllstand 82 %');
    expect(b).toContain('Soll 42,0 °C');
    expect(b).toContain('Rührwerke: 1 läuft, 1 in der Pause');
    await expect(page.getByTestId('behaelter-heute').locator('svg.vp-behaelter-kurve path.kurve')).toHaveCount(1);
    await expect(page.getByTestId('behaelter-fuellstand-heute')).toContainText('Füllstand heute 81 % → 82 %');
    const antriebe = page.getByTestId('behaelter-antriebe');
    const a = klar(await antriebe.innerText());
    expect(a).toContain('Rührwerk Fermenter 1 heute 6 h 10 min · 11,2 A läuft');
    expect(a).toContain('Rührwerk Fermenter 2 Pause');
    expect(a, 'die Pumpe eines anderen Behälters steht nicht hier').not.toContain('Zentralpumpe');
    await expect(antriebe.locator('button, input, select, a'), 'Antriebe werden nur gelesen: kein Schalter, kein Link, kein Feld').toHaveCount(0);
    await expect(page.getByTestId('behaelter-aktivitaet-leer')).toContainText('Kein offener Befund für Fermenter.');
    await expect(page.getByTestId('behaelter-ueber-steuerung')).toBeVisible();
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Behälterseite: zu warm zeigt den Befund im Kopf und in der Aktivität (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&warm=1&flaeche=behaelter&bh=1');
    const buehne = klar(await page.getByTestId('baustein-buehne').innerText());
    expect(buehne).toContain('44,1 °C');
    expect(buehne).toContain('Über dem üblichen Bereich - in den letzten 7 Tagen 41,5 bis 42,2 °C.');
    await expect(page.getByTestId('behaelter-aktivitaet')).toContainText('Fermenter ist zu warm');
    await expect(page.getByTestId('behaelter-aktivitaet').getByRole('link', { name: /Meldung ansehen/ })).toHaveAttribute('href', '#/meldungen');
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Behälterseite: ein Behälter, den das Bild nicht trägt, sagt es (${breite} px)`, async ({ page }) => {
    await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=behaelter&bh=7');
    await expect(page.getByText('Das Biogas-Bild dieser Anlage trägt keinen Behälter 7.')).toBeVisible();
  });

  test(`Anlagensteuerung: die Behälter-Zeilen führen auf die Behälterseite (${breite} px)`, async ({ page }) => {
    await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=geraet');
    const link = page.getByTestId('biogas-abschnitt').getByRole('region', { name: 'Behälter' }).getByRole('link', { name: 'Fermenter' });
    await expect(link).toHaveAttribute('href', /\/geraet\/[^/]+\/as-[^/]+~bh-1$/);
  });

  test(`Motorseite: Karte Motorwerte mit „—“ für fehlende Werte (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/anlagensteuerung.html?fall=engelhardt&biogas=1&flaeche=einheit&te=1');
    const karte = page.getByTestId('baustein-motorwerte');
    await expect(karte).toBeVisible();
    const t = klar(await karte.innerText());
    expect(t).toContain('Kühlwasser 98 °C');
    expect(t).toContain('Öldruck 0,0 bar');
    expect(t).toContain('Betriebsstunden nächste Wartung in 312 h 61.240 h');
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`Cockpit: Kachel „Gas und Behälter“ und die Statuskarte mit dem offenen Befund (${breite} px)`, async ({ page }) => {
    const fehler = await oeffne(page, breite, '/e2e/help.html?erzeuger=buettner&biogas=steht#/anlage/help-site');
    const kachel = page.locator('[data-kachel="gas"]');
    await expect(kachel).toBeVisible();
    const t = klar(await kachel.innerText());
    expect(t).toContain('Im üblichen Bereich');
    expect(t).toContain('Methan Gasanalyse vor 9 min 52 %');
    expect(t).toContain('Schwefelwasserstoff Motor verträgt 200 ppm 120 ppm');
    expect(t).toContain('Fermenter üblich 41,5 bis 42,2 °C 41,8 °C');
    await expect(page.locator('[data-kachel="einheiten"]')).toContainText('Motor 1 steht, obwohl Gas da ist');
    const status = page.locator('#zustand');
    await expect(status).toContainText('Dringend — Motor 1 steht seit');
    await expect(status).not.toContainText('Alles in Ordnung');
    await expect(status.getByRole('link', { name: /Details/ })).toHaveAttribute('href', '#/meldungen');
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });
}

test('Cockpit ohne Biogas-Bild: keine Kachel „Gas und Behälter“ und kein Befund in der Statuskarte', async ({ page }) => {
  const fehler = await oeffne(page, 1440, '/e2e/help.html?erzeuger=buettner#/anlage/help-site');
  await expect(page.locator('[data-kachel="einheiten"]')).toBeVisible();
  await expect(page.locator('[data-kachel="gas"]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Motor 1 steht');
  expect(fehler.filter((f) => !/biogas/.test(f))).toEqual([]);
});

test('Anlagensteuerung ohne Biogas-Bild: kein Abschnitt Biogas', async ({ page }) => {
  await oeffne(page, 1440, '/e2e/anlagensteuerung.html?fall=engelhardt&flaeche=geraet');
  await expect(page.getByTestId('baustein-buehne')).toBeVisible();
  await expect(page.getByTestId('biogas-abschnitt')).toHaveCount(0);
});
