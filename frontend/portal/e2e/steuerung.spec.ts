import { expect, test, type Page } from '@playwright/test';

/**
 * **Die Steuerung im Browser** (Konzept `docs/konzepte/steuerung`).
 *
 * Daten: die Beispielanlage `e2e/steuerung.*` - derselbe Tag wie der Prototyp
 * (Dienstag 29.09.2026, 13:10 Uhr). Geprüft wird Geometrie und Bedienung,
 * kein Pixelvergleich: nichts ragt über den Rand, die Reiter stehen, das Blatt
 * öffnet und schließt mit Rückkehr zum Auslöser, der Satzbaukasten führt bis
 * zu den Folgen. Breiten nach Portal-Regel: 1440 am Rechner, 375 am Telefon.
 */

const GERAETE = '/e2e/steuerung.html#/anlage/help-site/steuerung';
const LADEN = '/e2e/steuerung.html#/anlage/help-site/laden';
const LADEN_BEOBACHTET = '/e2e/steuerung.html?speicher=beobachtet#/anlage/help-site/laden';
const REGELN = '/e2e/steuerung.html#/anlage/help-site/regeln';
const REGELN_OHNE = '/e2e/steuerung.html?regeln=ohne#/anlage/help-site/regeln';

test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });

test.beforeEach(async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-09-29T11:10:00Z'));
  const name = testInfo.project.name;
  if (name.startsWith('mobile')) await page.setViewportSize({ width: 375, height: 812 });
  else if (name.startsWith('desktop')) await page.setViewportSize({ width: 1440, height: 1000 });
});

async function oeffnen(page: Page, url: string) {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  await page.goto(url);
  await page.locator('.stn').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return fehler;
}

const ueberlauf = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Ragt ein Element einer Karte über deren Rand? (Liste der Übeltäter) */
const ueberstehend = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const karte of document.querySelectorAll<HTMLElement>('.stn .card, .stn .devs > .dev')) {
      const r = karte.getBoundingClientRect();
      for (const kind of karte.querySelectorAll<HTMLElement>('*')) {
        const k = kind.getBoundingClientRect();
        if (k.width === 0 || getComputedStyle(kind).position === 'absolute') continue;
        if (k.right > r.right + 1.5 || k.left < r.left - 1.5) out.push(`${karte.className} > ${kind.tagName}.${String(kind.getAttribute('class'))}`);
      }
    }
    return out.slice(0, 5);
  });

test('Geräte: Kopf, Reiter, Jetzt, Tagesbild und Liste ohne Überlauf', async ({ page }) => {
  const fehler = await oeffnen(page, GERAETE);
  await expect(page.getByRole('heading', { level: 1, name: 'Steuerung' })).toBeVisible();
  const reiter = page.getByRole('tablist', { name: 'Reiter der Steuerung' });
  await expect(reiter.getByRole('tab')).toHaveText([/Geräte/, /Laden/, /Regeln/]);
  await expect(page.getByRole('region', { name: 'Jetzt' })).toContainText('Sonne 8,0 kW');
  await expect(page.getByRole('region', { name: 'Jetzt' })).toContainText('Wohin geht der Sonnenstrom?');
  await expect(page.getByRole('region', { name: 'Neu in Ihrer Anlage: Spülmaschine' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Tagesbild' })).toBeVisible();
  await expect(page.locator('#devs .dev .rk')).toHaveCount(9);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

/**
 * Die Erzeugung heißt, wie sie ist (Befund Engelhardt, 14.12.2026): eine Biogas-Anlage ohne PV stand hier mit „Sonne
 * 80,2 kW“ und „Wohin geht der Sonnenstrom?“, während das Cockpit derselben Anlage Motor und Flamme zeigte.
 */
const ERZEUGER = (ausstattung: string) =>
  `/e2e/steuerung.html?erzeuger=engelhardt&ausstattung=${ausstattung}#/anlage/help-site/steuerung`;
for (const [fall, ausstattung, wort] of [['Biogas', 'bhkw', 'Motor'], ['Solar und Biogas', 'solar,bhkw', 'Erzeugung']] as const) {
  test(`Geräte: ${fall} heißt „${wort}“, nirgends „Sonne“`, async ({ page }) => {
    const fehler = await oeffnen(page, ERZEUGER(ausstattung));
    const jetzt = page.getByRole('region', { name: 'Jetzt' });
    const tag = page.getByRole('region', { name: 'Tagesbild' });
    await expect(jetzt.locator('.j-say')).toHaveText(`${wort} 80,2 kW.`);
    await expect(jetzt).toContainText('Wohin geht der erzeugte Strom?');
    await expect(jetzt.getByRole('img', { name: 'Verteilung des erzeugten Stroms' })).toBeVisible();
    // Ohne Netzzähler geht der Strom an den Hof ODER ins Netz - wie im Cockpit „ohne Messung“, nie „Haus 80,2 kW“
    // (Befund Engelhardt, 14.12.2026).
    const verbrauch = wort === 'Motor' ? 'Hof' : 'Verbrauch';
    await expect(jetzt.locator('.l-legend').first()).toContainText(`${verbrauch} oder Netz`);
    await expect(jetzt.locator('.l-legend').first()).toContainText('ohne Messung');
    await expect(jetzt.locator('.l-seg.offen')).toHaveCount(1);
    await expect(jetzt.locator('.l-seg.haus')).toHaveCount(0);
    expect(await jetzt.evaluate((el) => el.textContent)).not.toMatch(/Haus/);
    await expect(tag.locator('.tl-leg')).toContainText(wort);
    await expect(tag.locator('.tl-moment')).toContainText(`13:00–13:15 · ${wort} 80,2 kW`);
    // Zeilenkopf des Bands: Name (am Telefon nur das Symbol) und das Flammen-Symbol des Motors.
    const kopf = tag.locator('svg .row-hit').first();
    await expect(kopf.locator('title')).toHaveText(new RegExp(`^${wort}`));
    expect((await kopf.innerHTML()).includes('M8.5 14.5A2.5'), 'Flamme').toBe(wort === 'Motor');
    // Auch ein Moment ohne Erzeugung (10:00) nennt keine Sonne.
    const band = page.getByRole('slider', { name: 'Viertelstunde wählen' });
    await band.focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft');
    await expect(jetzt.locator('.j-say')).toContainText('Keine Erzeugung.');
    for (const r of [jetzt, tag]) expect(await r.evaluate((el) => el.textContent)).not.toMatch(/Sonne|PV/);
    expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
    expect(await ueberstehend(page)).toEqual([]);
    expect(fehler).toEqual([]);
  });
}

/**
 * Regression Engelhardt (12/2026): lief „Steuern & Optimieren“, fehlte die Karte der Anlagensteuerung auf dieser Seite -
 * sie stand nur in der Ansicht „nur messen“. Am Rechner steht sie rechts oben, am Telefon über dem Tagesbild.
 */
const SPS = (mehr: string) => `/e2e/steuerung.html?erzeuger=engelhardt&ausstattung=bhkw${mehr}#/anlage/help-site/steuerung`;
for (const funktion of ['', '&funktion=aktiv']) {
  test(`Geräte: die Anlagensteuerung steht auch in der Vollansicht${funktion}`, async ({ page }) => {
    const fehler = await oeffnen(page, SPS(`&sps=1&lage=frei${funktion}`));
    const karte = page.locator('.stn-main .erz');
    await expect(karte).toHaveCount(1);
    await expect(karte.locator('.j-say')).toHaveText(/^Der Motor läuft ohne Grenze\. Steuern dürfen diese Anlage /);
    await expect(karte.getByRole('heading', { name: 'Was VoltPilot hier steuern darf' })).toBeVisible();
    await expect(page.getByText('Noch steuert VoltPilot keinen Verbraucher.')).toBeVisible();
    await expect(page.getByText(/Noch steuert VoltPilot kein Gerät/)).toHaveCount(0);
    // Ohne Speicher plant VoltPilot nicht: keine Negativpreis-Abregelung.
    await expect(page.getByText('Negativpreis-Abregelung')).toHaveCount(0);
    const [jetzt, sps, tag, devs, immer] = await Promise.all(
      ['#jetzt', '.erz', '[aria-label="Tagesbild"]', '#devs', '.immer'].map(async (s) => (await page.locator(`.stn-main ${s}`).boundingBox())!));
    if (sps.x > jetzt.x + jetzt.width - 1) {
      expect(sps.y).toBeCloseTo(jetzt.y, 0);
      expect(devs.x).toBeCloseTo(sps.x, 0);
      expect(devs.y).toBeGreaterThanOrEqual(sps.y + sps.height);
      expect(tag.x).toBeCloseTo(jetzt.x, 0);
    } else {
      for (const [oben, unten] of [[jetzt, sps], [sps, tag], [tag, devs], [devs, immer]]) {
        expect(unten.y).toBeGreaterThanOrEqual(oben.y + oben.height);
      }
    }
    expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
    expect(await ueberstehend(page)).toEqual([]);
    expect(fehler).toEqual([]);
  });
}

test('Geräte: ohne Anlagensteuerung bleibt die Seite, wie sie war', async ({ page }) => {
  await oeffnen(page, SPS(''));
  await expect(page.getByText('Noch steuert VoltPilot kein Gerät. Was Sie in der Anlage verbinden, erscheint hier von selbst.')).toBeVisible();
  await expect(page.locator('.stn-main .erz, .stn-sps')).toHaveCount(0);
  await oeffnen(page, GERAETE);
  await expect(page.locator('.stn-main > #devs')).toHaveCount(1);
  await expect(page.locator('.stn-sps')).toHaveCount(0);
});

test('Geräte, nur messen: am Gasmotor liefert der Motor, nicht die PV', async ({ page }) => {
  await oeffnen(page, SPS('&sps=1&funktion=kein_objekt'));
  await expect(page.locator('#jetzt .j-say')).toHaveText('Der Motor liefert 80,2 kW.');
  await expect(page.locator('.stn-main .erz')).toHaveCount(1);
});

test('Geräte: das Tagesbild wählt eine Viertelstunde, „Jetzt" kehrt zurück', async ({ page }) => {
  await oeffnen(page, GERAETE);
  const band = page.getByRole('slider', { name: 'Viertelstunde wählen' });
  await band.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('region', { name: 'Jetzt' })).toContainText('Laut Plan · 13:30');
  await page.getByRole('button', { name: 'Jetzt', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Jetzt' })).toContainText('Jetzt · 13:10');
});

test('Geräte: das Blatt eines Geräts öffnet, hält den Fokus und gibt ihn zurück', async ({ page }) => {
  await oeffnen(page, GERAETE);
  const knopf = page.locator('#dev-e-hs');
  await knopf.click();
  const blatt = page.getByRole('dialog', { name: /Heizstab Warmwasser/ });
  await expect(blatt).toBeVisible();
  await expect(blatt).toContainText('Box hat angenommen');
  await blatt.getByRole('button', { name: 'Ein', exact: true }).click();
  await expect(blatt).toContainText('Das passiert:');
  // Das Blatt ragt nicht über den Bildschirm.
  const box = await blatt.boundingBox();
  const vp = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 0.5);
  await page.keyboard.press('Escape');
  await expect(blatt).toBeHidden();
  await expect(knopf).toBeFocused();
});

test('Heizstab am Shelly: das Blatt zeigt die Steuerung der Geräteseite, die Einstellungen in EINER Zeile (D2-A)', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?heizstab=shelly#/anlage/help-site/steuerung');
  await page.locator('#dev-e-hs').click();
  const blatt = page.getByRole('dialog', { name: /Heizstab Warmwasser/ });
  await expect(blatt.getByTestId('heizstab-smart')).toContainText('Smart · Überschuss');
  await expect(blatt.getByRole('switch', { name: 'L1 ausschalten' })).toHaveAttribute('aria-checked', 'true');
  await expect(blatt.getByRole('switch', { name: 'L3 einschalten' })).toHaveAttribute('aria-checked', 'false');
  // Aus · Smart · Ein, „Jetzt“ und „Heute“ sagen es nicht ein zweites Mal; die Einstellungen sind zu.
  await expect(blatt.getByRole('group', { name: 'Aus, Smart oder Ein' })).toHaveCount(0);
  const einst = blatt.getByTestId('heizstab-dialog-einstellungen');
  await expect(einst).not.toHaveAttribute('open', '');
  await expect(blatt.getByRole('link', { name: /Zur Geräteseite/ })).toBeVisible();
  await einst.locator(':scope > summary').click();
  await expect(einst.getByRole('group', { name: 'Womit läuft das Gerät?' })).toBeVisible();
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(fehler).toEqual([]);
});

test('„Ändern“ auf der Geräteseite öffnet das Blatt mit offenen Einstellungen', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?heizstab=shelly#/anlage/help-site/steuerung?einstellungen=e-hs');
  const blatt = page.getByRole('dialog', { name: /Heizstab Warmwasser/ });
  await expect(blatt.getByTestId('heizstab-dialog-einstellungen')).toHaveAttribute('open', '');
  await expect(page).not.toHaveURL(/einstellungen=/);
});

test('Edge Light ohne Verbraucherregeln: am Heizstab alles frei, an der Schaltlast nur „Mit Sonnenstrom“ gesperrt mit Grund', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?box=light#/anlage/help-site/steuerung');
  await page.locator('#dev-e-hs').click();
  const blatt = page.getByRole('dialog', { name: /Heizstab Warmwasser/ });
  const arten = blatt.getByRole('group', { name: 'Womit läuft das Gerät?' });
  await arten.scrollIntoViewIfNeeded();
  // Regler der Box und Fahrplan: nichts davon braucht den Regel-Knoten.
  for (const karte of [/Mit Sonnenstrom/, /Günstige Stunden/, /Feste Zeiten/, /Fertig bis/]) {
    await expect(arten.getByRole('button', { name: karte })).toBeEnabled();
  }
  await page.keyboard.press('Escape');
  await expect(blatt).toBeHidden();

  await page.locator('#dev-e-poolwp').click();
  const last = page.getByRole('dialog', { name: /Pool-Wärmepumpe/ });
  const lastArten = last.getByRole('group', { name: 'Womit läuft das Gerät?' });
  await lastArten.scrollIntoViewIfNeeded();
  const sonne = lastArten.getByRole('button', { name: /Mit Sonnenstrom/ });
  await expect(sonne).toBeDisabled();
  await expect(sonne).toContainText('Ihre VoltPilot-Box führt Regeln nach dem Solar-Überschuss erst nach einem Update aus.');
  for (const karte of [/Günstige Stunden/, /Feste Zeiten/]) {
    await expect(lastArten.getByRole('button', { name: karte })).toBeEnabled();
  }
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(fehler).toEqual([]);
});

test('Geräte: die Reihenfolge lässt sich mit Pfeilen ändern und speichern', async ({ page }) => {
  await oeffnen(page, GERAETE);
  await page.getByRole('button', { name: /Ändern/ }).click();
  await page.getByRole('button', { name: 'Poolpumpe nach oben' }).click();
  await expect(page.getByText(/Poolpumpe Platz 4 statt 5/)).toBeVisible();
  await page.getByRole('button', { name: 'Reihenfolge speichern' }).click();
  await expect(page.getByRole('status')).toContainText('Reihenfolge gespeichert');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
});

test('Laden: Ladepunkte, Womit laden und Ladeziel ohne Überlauf', async ({ page }) => {
  const fehler = await oeffnen(page, LADEN);
  // „Ein Ort fürs Laden" Scheibe 4 (E5 = A): die Karte „Netzanschluss" ist entfallen -
  // die Anschlussgrenze wohnt jetzt in den Einstellungen (e2e/ladegrenze.spec.ts).
  const wb = page.getByRole('region', { name: 'Wallbox Werkstatt' });
  await expect(wb.getByRole('button', { name: /Smart/ })).toHaveAttribute('aria-pressed', 'true');
  // Konzept k1: der gewählte Modus als eine Zeile mit Versprechen, Tagesband und zwei kurzen Sätzen.
  const zeile = wb.getByRole('button', { name: 'Nur Sonne: Nur Überschuss, sonst Pause. Womit laden – ändern' });
  await expect(zeile).toContainText('Nur Überschuss, sonst Pause');
  // Die Vorschau ist bewusst `aria-hidden` (Name des Knopfs nennt Quelle und Aktion schon, Wartung
  // Barrierefreiheit w1 Welle 2) - sichtbar bleibt sie trotzdem, nur nicht über `getByRole`.
  await expect(zeile.locator('svg.vb')).toHaveAttribute('aria-label', /geschätzte Ladeleistung bis 7:00 Uhr/);
  await expect(zeile.locator('svg.vb')).toBeVisible();
  // Das Ziel-Blatt fragt kein zweites „Womit?“ und nennt die Quelle der Karte.
  await page.getByRole('region', { name: 'Ladepunkt Carport' }).locator('.lziel').click();
  const ziel = page.getByRole('dialog', { name: /Ladeziel/ });
  await expect(ziel).toContainText('Kein Auto angesteckt');
  await expect(ziel).toContainText('Geladen wird mit „Günstig“');
  await expect(ziel.getByText('Womit?', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

test('Laden: Womit laden? - Antippen zeigt, „So laden“ sendet, die Karte zeigt gesendet › übernommen › gemessen', async ({ page }, testInfo) => {
  const fehler = await oeffnen(page, LADEN);
  const wb = page.getByRole('region', { name: 'Wallbox Werkstatt' });
  const zeile = wb.getByRole('button', { name: /Womit laden – ändern$/ });
  await zeile.click();
  const blatt = page.getByRole('dialog', { name: /Womit laden/ });
  await expect(blatt.getByRole('radio')).toHaveCount(4);
  if (testInfo.project.name.startsWith('desktop')) {
    // Am Rechner: vier Spalten nebeneinander, jede mit eigener Vorschau.
    await expect(blatt.getByRole('img', { name: /Ladeleistung bis/ })).toHaveCount(4);
  }
  await blatt.getByText('Günstig', { exact: true }).first().click();
  await expect(blatt).toContainText('Preisgrenze');
  await expect(blatt).toContainText('Vorgabe: billigstes Viertel der letzten 7 Tage');
  await blatt.getByRole('button', { name: 'Preisgrenze anheben' }).click();
  await expect(blatt).toContainText(/31\sct/);
  // Antippen hat nichts gesendet.
  await expect(wb).toContainText('Nur Sonne');
  const box = await blatt.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
  await blatt.getByRole('button', { name: /So laden/ }).click();
  await expect(page.getByRole('status')).toContainText('gesendet');
  await expect(page.getByRole('status')).not.toContainText('Gilt ab jetzt');
  await expect(blatt).toBeHidden();
  await expect(zeile).toBeFocused();
  const rm = wb.getByRole('list', { name: 'Rückmeldung' });
  await expect(rm).toContainText('Gesendet: Günstig');
  await expect(rm).toContainText('Box hat übernommen', { timeout: 15_000 });
  await expect(rm).toContainText('Lädt mit 3,2 kW');
  await expect(wb).toContainText('Lädt, solange der Bezugspreis unter 31,0 ct/kWh liegt.');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

test('Laden: erster Besuch - „Lädt immer sofort voll“, nichts wird still gesetzt', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?erstnutzer=1#/anlage/help-site/laden');
  const lp = page.getByRole('region', { name: 'Ladepunkt Carport' });
  await expect(lp).toContainText('Lädt immer sofort voll');
  await expect(lp).toContainText('VoltPilot steuert diesen Ladepunkt noch nicht');
  const schnell = lp.getByRole('button', { name: /Schnell/ });
  await expect(schnell).toHaveAttribute('aria-pressed', 'true');
  await expect(schnell).toContainText('immer');
  // Gedrückt bleibt erkennbar, auch ohne Auto (gesperrt, aber nicht blass).
  expect(await schnell.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  // „Smart“ öffnet das Blatt mit Vorauswahl - und setzt nichts.
  await lp.getByRole('button', { name: 'Smart' }).click();
  const blatt = page.getByRole('dialog', { name: /Womit laden/ });
  await expect(blatt.getByRole('radio', { name: /Sonne \+ Minimum/ })).toBeChecked();
  await expect(blatt).toContainText('Empfohlen');
  await blatt.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(blatt).toBeHidden();
  await expect(lp).toContainText('Lädt immer sofort voll');
  await lp.getByRole('button', { name: 'Womit laden einstellen' }).click();
  await page.getByRole('dialog', { name: /Womit laden/ }).getByRole('button', { name: /So laden/ }).click();
  await expect(lp.getByRole('button', { name: /^Sonne \+ Minimum:/ })).toBeVisible();
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

test('Laden: Sonne + Speicher mit Erklärzeile und Reserve ohne Überlauf', async ({ page }) => {
  const fehler = await oeffnen(page, LADEN);
  const wb = page.getByRole('region', { name: 'Wallbox Werkstatt' });
  await wb.getByRole('button', { name: /Womit laden – ändern$/ }).click();
  const blatt = page.getByRole('dialog', { name: /Womit laden/ });
  await expect(blatt.getByRole('radio')).toHaveCount(4);
  await blatt.getByText('Sonne + Speicher', { exact: true }).first().click();
  await blatt.getByRole('button', { name: /So laden/ }).click();
  await expect(page.getByRole('status')).toContainText('gesendet');
  await expect(wb.getByRole('button', { name: /^Sonne \+ Speicher:/ })).toBeVisible();
  await expect(wb).toContainText('Der Speicher gibt gerade bis 2,4 kW frei und darf bis 15 % entladen');
  const reserve = page.getByRole('region', { name: 'Reserve für Sonne + Speicher' });
  await expect(reserve.getByRole('button', { name: '1 kWh · Vorgabe' })).toHaveAttribute('aria-pressed', 'true');
  await reserve.getByRole('button', { name: '2 kWh' }).click();
  await expect(page.getByRole('status')).toContainText('Die Reserve ist gespeichert');
  await expect(reserve.getByRole('button', { name: '2 kWh' })).toHaveAttribute('aria-pressed', 'true');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

test('Laden: Sonne + Speicher mit einem Speicher, den VoltPilot nur beobachtet', async ({ page }) => {
  const fehler = await oeffnen(page, LADEN_BEOBACHTET);
  const wb = page.getByRole('region', { name: 'Wallbox Werkstatt' });
  await wb.getByRole('button', { name: /Womit laden – ändern$/ }).click();
  const blatt = page.getByRole('dialog', { name: /Womit laden/ });
  await blatt.getByText('Sonne + Speicher', { exact: true }).first().click();
  await blatt.getByRole('button', { name: /So laden/ }).click();
  await expect(page.getByRole('status')).toContainText('gesendet');
  await expect(wb).toContainText('Die Box gibt gerade bis 2,4 kW aus dem Speicher frei, bis er bei 15 % steht');
  await expect(wb).toContainText('VoltPilot steuert den Speicher dabei nicht, sondern beobachtet ihn');
  await expect(wb).not.toContainText('darf bis 15 % entladen');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

test('Laden: „bis Abstecken“ bleibt im Knopf und nennt seinen Deckel (Schnell-Blatt, Audit W-10)', async ({ page }) => {
  await oeffnen(page, LADEN);
  await page.getByRole('region', { name: 'Wallbox Werkstatt' }).getByRole('button', { name: /^Schnell/ }).click();
  const dialog = page.getByRole('dialog');
  const knopf = dialog.getByRole('button', { name: 'bis Abstecken, höchstens 14 Std' });
  await expect(knopf).toBeVisible();
  const ragt = await knopf.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(ragt).toBeLessThanOrEqual(0);
  // ⚠ Mit `untilUnplug` deckelt die Box „bis Abstecken" erst nach 14 Stunden - die Folge sagt es (13:10 + 14 h).
  await knopf.click();
  await expect(dialog).toContainText('Läuft bis zum Abstecken, spätestens morgen 03:10');
  await expect(dialog.getByRole('button', { name: /bis zum Abstecken, spätestens morgen 03:10/ })).toBeVisible();
  await expect(dialog).not.toContainText('Läuft bis zum Abstecken.');
});

// Audit vp-ocpp-haushalt: die Haushalts-Fälle an der Wallbox Werkstatt (`?wallbox=`).
const lpKarte = (page: Page) => page.getByRole('region', { name: 'Wallbox Werkstatt' });
const modusKnoepfe = (page: Page) => lpKarte(page).getByRole('group', { name: 'Lademodus' }).getByRole('button');

test('Laden W-01: Box ab Werk - die Karte sagt, dass VoltPilot nicht regelt, und sperrt die Eingriffe', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?wallbox=werk#/anlage/help-site/laden');
  await expect(lpKarte(page).getByRole('status')).toContainText('VoltPilot regelt diese Wallbox noch nicht – sie lädt mit voller Leistung.');
  for (const knopf of await modusKnoepfe(page).all()) await expect(knopf).toBeDisabled();
  // Keine Ladeankündigung, solange die Box nicht regelt.
  await expect(lpKarte(page)).not.toContainText('Lädt ab');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

test('Cockpit W-01: Box ab Werk - die Kachel „Laden“ sagt es groß', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?wallbox=werk#/anlage/help-site/steuerung');
  await page.goto('/e2e/steuerung.html?wallbox=werk#/anlage/help-site');
  const kachel = page.locator('[data-kachel="laden"]');
  await expect(kachel).toContainText('VoltPilot regelt diese Wallbox noch nicht – sie lädt mit voller Leistung.');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
});

test('Laden W-05: die Säule hält die Grenze nicht - „nimmt keine Ladegrenzen an“, Wahl gesperrt', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?wallbox=abweichend#/anlage/help-site/laden');
  await expect(lpKarte(page).getByRole('status')).toContainText('Diese Wallbox nimmt keine Ladegrenzen an – VoltPilot kann sie nicht steuern.');
  for (const knopf of await modusKnoepfe(page).all()) await expect(knopf).toBeDisabled();
  // „Womit laden“ ist nur noch Anzeige - eine Wahl hätte keine Wirkung.
  await expect(lpKarte(page).getByRole('button', { name: /Womit laden/ })).toHaveCount(0);
});

test('Laden W-12: Wallbox getrennt - nicht „angesteckt · mit Sonne“, Knöpfe gesperrt, letzter Kontakt', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?wallbox=offline#/anlage/help-site/laden');
  const karte = lpKarte(page);
  await expect(karte).toContainText('Nicht verbunden');
  await expect(karte).toContainText('Ob ein Auto steckt, ist unbekannt');
  await expect(karte).not.toContainText('angesteckt seit');
  await expect(karte).not.toContainText('mit Sonne');
  // VOE-261: solange sie nicht verbunden ist, gibt es keine Modusknöpfe - die gespeicherte Wahl wartet.
  await expect(modusKnoepfe(page)).toHaveCount(0);
  await expect(karte).toContainText('Ihre Wahl bleibt gespeichert');
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

test('Cockpit W-12: eine getrennte Wallbox - die Kachel sagt nicht „Kein Auto eingesteckt“', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?wallbox=offline#/anlage/help-site/steuerung');
  await page.goto('/e2e/steuerung.html?wallbox=offline#/anlage/help-site');
  const kachel = page.locator('[data-kachel="laden"]');
  await expect(kachel).toContainText('Wallbox Werkstatt: nicht verbunden');
  await expect(kachel).toContainText('VoltPilot steuert sie nicht');
  await expect(kachel).not.toContainText('Kein Auto eingesteckt');
});

test('Laden W-21: Auto voll - das Vektor-Wort statt „wartet“, keine Ladeankündigung', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?wallbox=voll#/anlage/help-site/laden');
  const karte = lpKarte(page);
  // Der Satz ist eine Vorschau für sehende Nutzer (CSS-Inhalt, `aria-hidden`) - der Knopf-Name
  // nennt Quelle und Aktion schon, siehe `zeile`-Kommentar weiter oben in dieser Datei.
  await expect(karte.locator('.lq-satz')).toHaveAttribute('data-satz', 'Auto pausiert · voll oder Auto-Timer');
  await expect(karte.locator('.lp-kw')).toContainText('Auto pausiert');
  await expect(karte).not.toContainText('Lädt ab');
});

// Befund `voltpilot-lademodus-schnellzugriff` (06.11.2026): „Schnell“ war grau, weil eine Box im Feld bei einer
// Anlage ohne Vorgabe `surplusActive=false` meldet, obwohl sie das Auto auf „Nur Sonne“ bei 0 kW hält.
for (const [fall, wer] of [['smart-ohne-sonne', 'Box im Feld'], ['smart-ohne-sonne-neu', 'Box nach dem Fix']] as const) {
  test(`Laden: „Nur Sonne“ ohne Sonne - „Schnell“ ist frei (${wer})`, async ({ page }) => {
    const fehler = await oeffnen(page, `/e2e/steuerung.html?wallbox=${fall}#/anlage/help-site/laden`);
    const karte = lpKarte(page);
    const schnell = karte.locator('.lmodes button[data-m="schnell"]');
    await expect(schnell).toBeEnabled();
    await expect(schnell).toContainText('für diese Ladung');
    await expect(karte.getByRole('note')).toHaveCount(0);
    await schnell.click();
    const blatt = page.getByRole('dialog', { name: 'Wallbox Werkstatt' });
    await expect(blatt.getByText('Wie lange?')).toBeVisible();
    await expect(blatt.getByRole('button', { name: /^Schnell bis zum Abstecken/ })).toBeVisible();
    expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
    expect(fehler).toEqual([]);
  });
}

// Pilotanlage 07.11.2026: Auto steckt (SuspendedEVSE), aber die Box kennt keinen Ladevorgang (`charging: false`).
// „Schnell“, „Aus“ und „bis Abstecken“ endeten beim Server in „An diesem Stecker läuft gerade kein Ladevorgang.“ -
// statt der Knöpfe steht der Ausweg da. Die Box im Feld schickt kein Wort dafür; das Portal erkennt den Fall selbst.
const OHNE_LADEVORGANG = 'Die Wallbox hat für dieses Auto keinen Ladevorgang begonnen. Stecker kurz ziehen und wieder einstecken.';
for (const [fall, wer] of [['ohne-ladevorgang', 'Box im Feld'], ['ohne-ladevorgang-neu', 'Box nach dem Fix']] as const) {
  test(`Laden: Auto steckt ohne Ladevorgang - kein Knopf ins Leere, der Ausweg steht da (${wer})`, async ({ page }) => {
    const anfragen: string[] = [];
    page.on('request', (r) => { if (/charging-boost/.test(r.url())) anfragen.push(r.url()); });
    const fehler = await oeffnen(page, `/e2e/steuerung.html?wallbox=${fall}#/anlage/help-site/laden`);
    const karte = lpKarte(page);
    const schnell = karte.locator('.lmodes button[data-m="schnell"]');
    await expect(schnell).toBeDisabled();
    await expect(schnell).toContainText('gerade nicht');
    await expect(karte.locator('.lmodes button[data-m="aus"]')).toBeDisabled();
    await expect(karte.getByRole('note').filter({ hasText: OHNE_LADEVORGANG })).toBeVisible();
    await expect(schnell).toHaveAttribute('aria-describedby', /.+/);
    await expect(karte).not.toContainText('Wartet');
    expect(anfragen).toEqual([]);
    expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
    expect(fehler).toEqual([]);
  });
}

test('Laden W-21: wo „Schnell“ nichts ändert, steht der Grund - auf der Karte und im Blatt gleich', async ({ page }) => {
  await oeffnen(page, '/e2e/steuerung.html?wallbox=voll#/anlage/help-site/laden');
  const karte = lpKarte(page);
  const schnell = karte.locator('.lmodes button[data-m="schnell"]');
  const grund = 'Schnell ändert gerade nichts: Das Auto nimmt keinen Strom an (voll oder Auto-Timer).';
  await expect(schnell).toBeDisabled();
  await expect(schnell).toContainText('gerade nicht');
  await expect(karte.getByRole('note')).toHaveText(grund);
  await expect(schnell).toHaveAttribute('aria-describedby', /.+/);
  // Der frühere Umweg: über „Aus“ ins Blatt - dort gilt jetzt dieselbe Regel.
  await karte.locator('.lmodes button[data-m="aus"]').click();
  const blatt = page.getByRole('dialog', { name: 'Wallbox Werkstatt' });
  await expect(blatt.getByRole('group', { name: /Aus, Smart oder Schnell/ }).getByRole('button', { name: /Schnell/ })).toBeDisabled();
  await expect(blatt.getByRole('note').filter({ hasText: grund })).toBeVisible();
  expect(await ueberstehend(page)).toEqual([]);
});

// „Auto steckt · Jetzt schnell laden“ im Cockpit (Kapitän 07.11.2026, F3 b, F4 a, F5 a).
const schnellZeile = (page: Page) => page.getByRole('region', { name: 'Jetzt schnell laden' });

test('Cockpit: „Jetzt schnell laden“ für den Privatkunden, solange ein Auto auf Sonne wartet', async ({ page }) => {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  await page.goto('/e2e/steuerung.html?state=single&wallbox=smart-ohne-sonne#/anlage/help-site');
  const zeile = schnellZeile(page);
  await expect(zeile).toContainText('Wallbox Werkstatt');
  await expect(zeile).toContainText('Auto steckt · wartet auf Sonne');
  // Die Zeile steht oben - vor der Bühne.
  const oben = await zeile.boundingBox();
  const buehne = await page.locator('[data-kachel="laden"]').boundingBox();
  expect(oben && buehne && oben.y < buehne.y).toBe(true);
  await zeile.getByRole('button', { name: 'Jetzt schnell laden' }).click();
  const dialog = page.getByRole('dialog', { name: 'Jetzt schnell laden' });
  await expect(dialog).toContainText('bis Abstecken, höchstens 14 Std');
  await expect(dialog).toContainText('Endet beim Abstecken, spätestens nach 14 Stunden - danach wieder Smart.');
  await expect(dialog.getByRole('button', { name: 'Schnell laden bis zum Abstecken' })).toBeVisible();
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(fehler).toEqual([]);
});

test('Cockpit: Auto steckt ohne Ladevorgang - die Zeile nennt den Ausweg statt „Jetzt schnell laden“', async ({ page }) => {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  await page.goto('/e2e/steuerung.html?state=single&wallbox=ohne-ladevorgang#/anlage/help-site');
  const zeile = schnellZeile(page);
  await expect(zeile).toContainText('Wallbox Werkstatt');
  await expect(zeile).toContainText('Auto steckt · kein Ladevorgang');
  await expect(zeile.getByRole('note')).toHaveText(OHNE_LADEVORGANG);
  await expect(zeile.getByRole('button', { name: 'Jetzt schnell laden' })).toHaveCount(0);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(fehler).toEqual([]);
});

test('Cockpit: keine Zeile, wo „Schnell“ nichts ändert, und keine für Betreiber', async ({ page }) => {
  await page.goto('/e2e/steuerung.html?state=single&wallbox=voll#/anlage/help-site');
  await expect(page.locator('[data-kachel="laden"]')).toBeVisible();
  await expect(schnellZeile(page)).toHaveCount(0);
  // Dieselbe Lage wie oben, aber beim Betreiber (Ladepark): das Cockpit bleibt, wie es war.
  await page.goto('/e2e/steuerung.html?wallbox=smart-ohne-sonne#/anlage/help-site');
  await expect(page.locator('[data-kachel="laden"]')).toBeVisible();
  await expect(schnellZeile(page)).toHaveCount(0);
});

// Laden W-14 (Einspeisung - keine negative Hauslast, „frei“ höchstens der Anschluss): die Karte
// „Netzanschluss" ist seit „Ein Ort fürs Laden" Scheibe 4 (E5 = A) von dieser Seite entfallen; die
// geprüfte Rechnung (`band()`) bleibt unverändert und zeichengleich getestet in
// `src/steuerung/laden.test.ts` › „Netzanschluss bei Einspeisung (Audit W-14)“.

test('Regeln: Satzbaukasten mit Probelauf, Folgen und Aktivieren', async ({ page }) => {
  const fehler = await oeffnen(page, REGELN);
  await expect(page.locator('article.rule')).toHaveCount(2);
  await page.getByRole('button', { name: /Neue Regel/ }).click();
  const blatt = page.getByRole('dialog', { name: 'Neue Regel' });
  await expect(blatt.getByLabel('Regel als Satz')).toContainText('Börsenpreis');
  await blatt.locator('.tok.val').click();
  await expect(blatt.getByRole('slider', { name: 'Börsenpreis' })).toBeVisible();
  await expect(blatt).toContainText('Probelauf ab jetzt bis morgen Abend');
  await blatt.getByRole('button', { name: 'Weiter: Folgen' }).click();
  const folgen = page.getByRole('dialog', { name: 'Folgen prüfen' });
  await expect(folgen).toContainText('Das passiert');
  await folgen.getByRole('button', { name: /Regel aktivieren/ }).click();
  await expect(page.getByRole('status')).toContainText('ist aktiv');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(fehler).toEqual([]);
});

test('Regeln: eine Szene pausiert die gewählten Geräte und endet mit einem Tipp', async ({ page }) => {
  const fehler = await oeffnen(page, REGELN);
  const szenen = page.getByRole('region', { name: 'Szenen' });
  await szenen.getByRole('button', { name: /Urlaub/ }).click();
  const blatt = page.getByRole('dialog', { name: /Szene Urlaub/ });
  await expect(blatt).toContainText('Das passiert');
  await expect(blatt.getByRole('switch', { name: 'Poolpumpe in der Szene' })).toHaveAttribute('aria-checked', 'true');
  await expect(blatt.getByRole('switch', { name: /Heizstab Warmwasser in der Szene/ })).toHaveAttribute('aria-checked', 'false');
  const box = await blatt.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
  await blatt.getByRole('button', { name: /Szene einschalten/ }).click();
  await expect(page.getByText('Szene „Urlaub“ ist an.')).toBeVisible();
  await expect(szenen.getByRole('button', { name: /Urlaub/ })).toHaveAttribute('aria-pressed', 'true');
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  // Auf dem Reiter Geräte steht der Grund am Gerät.
  await page.getByRole('tablist', { name: 'Reiter der Steuerung' }).getByRole('tab', { name: /Geräte/ }).click();
  await expect(page.locator('#dev-e-pool')).toContainText('Szene „Urlaub“: aus');
  await page.getByRole('button', { name: 'Beenden' }).click();
  await expect(page.getByRole('status')).toContainText('Szene beendet');
  await expect(page.getByText('Szene „Urlaub“ ist an.')).toBeHidden();
  expect(fehler).toEqual([]);
});

// ---------------------------------------------------------------------------
// UEMS „Steuern & Optimieren“ auf der Beispielanlage (Captain 04.10.2026, SZ-1 A und SZ-2 A).
// Mit `STEUERUNG_SZ_BILDER=<Ordner>` legt der Lauf die ganze Seite als Bild ab.
// ---------------------------------------------------------------------------

/** Am Rechner die ganze Seite; am Telefon und für Blätter das Fenster (ab `stelle`, wenn genannt). */
async function bild(page: Page, name: string, projekt: string, art: { blatt?: boolean; stelle?: string } = {}) {
  const ordner = process.env.STEUERUNG_SZ_BILDER;
  if (!ordner) return;
  const telefon = projekt.startsWith('mobile');
  await expect(page.locator('.vp-loader')).toHaveCount(0, { timeout: 15_000 });
  if (art.stelle) await page.locator(art.stelle).first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
  // Die laufenden Punkte („lädt“) pulsieren endlos - das Bild hält sie an, statt auf ihr Ende zu warten.
  await page.screenshot({ path: `${ordner}/${name}-${telefon ? 375 : 1440}.png`, fullPage: !telefon && !art.blatt, animations: 'disabled' });
}

test('UEMS SZ-1 A: eine Anlage, die nur misst, zeigt die Messen-Ansicht - nur Gemessenes, Weg zur Steuerart', async ({ page }, testInfo) => {
  const fehler = await oeffnen(page, `/e2e/steuerung.html?funktion=kein_objekt#/anlage/help-site/steuerung`);
  await expect(page.getByTestId('steuern-einstieg')).toContainText('VoltPilot misst hier.');
  const liste = page.getByRole('region', { name: 'Gemessene Geräte' });
  await expect(liste.getByRole('button', { name: /Heizstab/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Jetzt' })).toContainText('gemessen');
  await expect(page.locator('.stn-kopf .auto')).toHaveCount(0);
  for (const nie of ['Wer bekommt Sonnenstrom zuerst?', 'Neu in Ihrer Anlage', 'Gerät fehlt?', 'Automatik', 'Tagesbild']) {
    await expect(page.locator('.stn')).not.toContainText(nie);
  }
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
  await bild(page, 'sz1-messanlage', testInfo.project.name);
  if (testInfo.project.name.startsWith('mobile')) await bild(page, 'sz1-messanlage-liste', testInfo.project.name, { stelle: '#devs' });
  await liste.getByRole('button', { name: /Heizstab/ }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Smart heißt hier');
});

test('UEMS SZ-2 A: angehalten - Band mit „Fortsetzen“, Geräte und Regeln abgedimmt mit Grund', async ({ page }, testInfo) => {
  const fehler = await oeffnen(page, `/e2e/steuerung.html?funktion=angehalten#/anlage/help-site/steuerung`);
  await expect(page.locator('.stn-kopf')).toContainText('Angehalten seit 29.09.');
  const band = page.getByTestId('steuern-ruhe');
  await expect(band).toContainText('Steuerung angehalten seit 29.09.2026 08:00.');
  await expect(band.getByRole('button', { name: 'Fortsetzen' })).toBeVisible();
  await expect(page.locator('#devs .dev.matt').first()).toContainText('angehalten');
  await expect(page.locator('#devs').getByRole('button', { name: /Ändern/ })).toHaveCount(0);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  await bild(page, 'sz2-angehalten', testInfo.project.name);
  if (testInfo.project.name.startsWith('mobile')) await bild(page, 'sz2-angehalten-liste', testInfo.project.name, { stelle: '#devs' });
  await page.goto(`/e2e/steuerung.html?funktion=angehalten#/anlage/help-site/regeln`);
  await expect(page.locator('.rule.matt').first()).toContainText('wirkt nicht');
  await bild(page, 'sz2-angehalten-regeln', testInfo.project.name, { stelle: '.rule' });
  expect(fehler).toEqual([]);
});

test('UEMS SZ-2 A: die Plakette öffnet „Steuerung anhalten“ mit den Dauern und „Bis ich fortsetze“', async ({ page }, testInfo) => {
  const fehler = await oeffnen(page, `/e2e/steuerung.html?funktion=aktiv#/anlage/help-site/steuerung`);
  await bild(page, 'sz2-aktiv', testInfo.project.name);
  await page.locator('.stn-kopf').getByRole('button', { name: 'Automatik an' }).click();
  const blatt = page.getByRole('dialog', { name: /Steuerung anhalten/ });
  await blatt.getByRole('button', { name: /Bis ich fortsetze/ }).click();
  await expect(blatt.getByRole('button', { name: 'Anhalten' })).toBeEnabled();
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await bild(page, 'sz2-blatt', testInfo.project.name, { blatt: true });
  expect(fehler).toEqual([]);
});

test('Regeln: ohne schaltbares Gerät und ohne Regel fällt der Reiter weg, das Lesezeichen landet auf „Geräte“', async ({ page }) => {
  const fehler = await oeffnen(page, REGELN_OHNE);
  await expect(page).toHaveURL(/#\/anlage\/help-site\/steuerung$/);
  const reiter = page.getByRole('tablist', { name: 'Reiter der Steuerung' });
  await expect(reiter.getByRole('tab')).toHaveText([/Geräte/, /Laden/]);
  await expect(page.getByText('Noch gibt es kein Gerät, das eine Regel schalten kann.')).toHaveCount(0);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(fehler).toEqual([]);
});

// VOE-261: Wallbox-Zustände auf Laden und Cockpit. Bilder nur mit WALLBOX_BILDER (Ordner außerhalb des Arbeitsverzeichnisses).
const WALLBOX_BILDER = process.env.WALLBOX_BILDER;
async function wallboxBild(page: Page, name: string, ziel?: ReturnType<Page['locator']>) {
  if (!WALLBOX_BILDER) return;
  const { mkdirSync } = await import('node:fs');
  mkdirSync(WALLBOX_BILDER, { recursive: true });
  const breite = page.viewportSize()!.width;
  const datei = `${WALLBOX_BILDER}/${name}-${breite < 720 ? 'phone' : 'desk'}.png`;
  if (ziel) {
    // Klebende Leisten (Reiter, untere Navigation) dürfen die Karte im Bild nicht überdecken.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        const p = getComputedStyle(el).position;
        if ((p === 'sticky' || p === 'fixed') && el.getBoundingClientRect().height < 120) el.style.visibility = 'hidden';
      }
    });
    await ziel.screenshot({ path: datei });
  }
  else await page.screenshot({ path: datei, fullPage: true });
}

test('VOE-261 Laden: nach dem Box-Tausch - „Nicht verbunden“ mit Ursache, ein Knopf zur Geräteseite, keine Modusknöpfe', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?wallbox=tausch#/anlage/help-site/laden');
  const karte = lpKarte(page);
  await expect(karte).toContainText('Nicht verbunden');
  await expect(karte).toContainText('Unter der Kennung CP-WERKSTATT-2 meldet sich eine Wallbox');
  await expect(karte).toContainText('Ob ein Auto steckt, ist unbekannt');
  await expect(modusKnoepfe(page)).toHaveCount(0);
  await expect(karte.getByRole('button', { name: /Womit laden/ })).toHaveCount(0);
  await expect(karte.getByText('Verbunden und gesteuert')).toHaveCount(0);
  await expect(karte.getByRole('link', { name: 'Wallbox verbinden' })).toBeVisible();
  expect(await ueberstehend(page)).toEqual([]);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await wallboxBild(page, 'laden-tausch', karte);
  expect(fehler).toEqual([]);
});

test('VOE-261 Laden: Anschluss fehlt - verbunden, aber noch nicht gesteuert; die eine Frage ist aus 11 kW vorbelegt', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?wallbox=ampere#/anlage/help-site/laden');
  const karte = lpKarte(page);
  await expect(karte).toContainText('noch nicht gesteuert');
  await expect(karte).toContainText('3 Phasen · 16 A');
  await expect(modusKnoepfe(page)).toHaveCount(0);
  await expect(karte.getByText('Verbunden und gesteuert')).toHaveCount(0);
  expect(await ueberstehend(page)).toEqual([]);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await wallboxBild(page, 'laden-ampere', karte);
  expect(fehler).toEqual([]);
});

test('VOE-261 Laden: „Wartet auf Sonne“ nennt Überschuss und Startschwelle', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?wallbox=sonne-fehlt#/anlage/help-site/laden');
  const karte = lpKarte(page);
  await expect(karte).toContainText('Wartet auf Sonne');
  await expect(karte).toContainText('1,2 kW');
  await expect(karte).toContainText('4,1 kW');
  expect(await ueberstehend(page)).toEqual([]);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await wallboxBild(page, 'laden-sonne', karte);
  expect(fehler).toEqual([]);
});

test('VOE-261 Cockpit: die Laden-Kachel sagt die Lage einmal und der Zustand der Anlage verlinkt die Wallbox', async ({ page }) => {
  const fehler = await oeffnen(page, '/e2e/steuerung.html?wallbox=offline#/anlage/help-site/steuerung');
  await page.goto('/e2e/steuerung.html?wallbox=offline#/anlage/help-site');
  const kachel = page.locator('[data-kachel="laden"]');
  await expect(kachel).toContainText('Wallbox Werkstatt: nicht verbunden');
  await expect(kachel.getByText('VoltPilot steuert sie nicht')).toHaveCount(1);
  expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
  await wallboxBild(page, 'cockpit-kachel', kachel);
  expect(fehler).toEqual([]);
});
