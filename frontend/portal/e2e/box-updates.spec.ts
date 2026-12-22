import { expect, test } from '@playwright/test';
import { gruppenOeffnen } from './swGruppen';

/** Kein Element ragt über die Seite oder seinen Elternblock hinaus. */
async function ueberlauf(page: import('@playwright/test').Page, auswahl: string) {
  return page.evaluate((sel) => {
    const raus: string[] = [];
    const breite = document.documentElement.clientWidth;
    for (const el of document.querySelectorAll(`${sel} *`)) {
      const r = el.getBoundingClientRect();
      const eltern = el.parentElement?.getBoundingClientRect();
      if (r.width === 0) continue;
      // Text, den die Auslassungspunkte kürzen, ragt nur im Kasten über, nicht auf der Seite.
      if (el.parentElement && getComputedStyle(el.parentElement).overflowX === 'hidden') continue;
      if (r.right > breite + 1 || (eltern && r.right > eltern.right + 1)) raus.push(`${el.tagName}.${el.className}`);
    }
    return { seite: document.documentElement.scrollWidth - innerWidth, raus };
  }, auswahl);
}

test('Updates: Lage, Linien und Braucht dich - „Box ansehen" führt in die Geräteakte (Scheibe S2)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/box-updates.html');
  await gruppenOeffnen(page);
  // Scheibe S1 (N5): die Seite trägt seither EINEN Namen - „Software" (Reiter des Raums „Plattform").
  await expect(page.getByRole('tab', { name: 'Software', exact: true })).toHaveAttribute('aria-selected', 'true');
  // Die Docker-Box bekommt keine Linien-Karte mehr (Captain 23.11.2026); ihre Boxen bleiben trotzdem
  // in „Braucht dich" und der Geräte-Liste erreichbar.
  await expect(page.getByTestId('linie-docker')).toHaveCount(0);
  await expect(page.getByTestId('lage')).toContainText('1 Box hält ein Update zurück: Gewerbepark West.');
  const light = page.getByTestId('linie-light');
  await expect(light.getByTestId('linie-neuestes')).toHaveText('edge-light-2026.09.12');
  await expect(light.getByTestId('linie-plattformen')).toContainText('Mango · mipsle ✓');
  const aufgaben = page.getByTestId('braucht-dich').getByTestId('aufgabe');
  await expect(aufgaben).toHaveCount(3);
  await expect(aufgaben.nth(0)).toContainText('Gewerbepark West: hält das Update zurück');
  await expect(aufgaben.nth(1)).toContainText('Hof Lindenallee ist seit 4');
  await expect(aufgaben.nth(2)).toContainText('Kleingarten Ostend: nur von Hand (Stufe 1)');

  // Die Boxenliste entfällt hier (§4.3, S2): „Box ansehen" führt direkt in die Geräteakte dieser Box, nie in ein Fenster.
  await aufgaben.nth(0).getByRole('button', { name: 'Box ansehen' }).click();
  await expect(page.getByTestId('akte-zustand')).toBeVisible();
  // Die Akte nennt den Kunden als Titel, die Anlage steht darunter.
  await expect(page.getByRole('heading', { level: 1, name: 'Muster Solar GmbH' })).toBeVisible();
  await expect(page.locator('.vp-akte-kennung').getByText('Gewerbepark West')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Box-Art: Stufe 1 - „Nachrüsten" führt in die Geräteakte statt in ein Fenster', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/box-updates.html');
  await gruppenOeffnen(page);
  const light = page.getByTestId('linie-light');
  await expect(light).toContainText('1 nur von Hand (Stufe 1)');
  await expect(light.getByRole('button', { name: 'Verteilen …' })).toHaveCount(0);
  await light.getByRole('button', { name: 'Nachrüsten: so geht’s' }).click();
  // Die Akte nennt den Kunden als Titel, die Anlage steht darunter.
  await expect(page.getByRole('heading', { level: 1, name: 'Familie Beispiel' })).toBeVisible();
  await expect(page.locator('.vp-akte-kennung').getByText('Kleingarten Ostend')).toBeVisible();
  await expect(page.getByTestId('akte-reiter').getByRole('tab', { name: 'Software' })).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

test('Update verteilen: Gruppen, „Erst eine Box“ und der Knopf, der sagt, was passiert (G6)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/box-updates.html');
  await gruppenOeffnen(page);
  // Edge Industrie, weil die Docker-Box keine Karte mehr hat (Captain 23.11.2026).
  await page.getByTestId('linie-industrie').getByRole('button', { name: 'Releases (2)' }).click();
  await page.getByRole('dialog', { name: 'Releases · Edge Industrie' }).getByRole('button', { name: /Verteilen/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Update verteilen · Edge Industrie' });
  await expect(dialog.getByRole('radio', { name: /edge-industrie-2026\.09\.10/ })).toBeChecked();
  await expect(dialog.getByTestId('verteil-bereit')).toContainText('Ahrenberg Lager');
  await expect(dialog.getByTestId('verteil-bereit')).toContainText('Ahrenberg Werk 1');
  await expect(dialog.getByTestId('verteil-wartet')).toContainText('Neubau am Feldrain');
  await expect(dialog.getByTestId('verteil-angefragt')).toContainText('Werkstatt am Bach');
  await expect(dialog.getByTestId('verteil-aktuell')).toContainText('Solarpark Sonnenhof');
  await expect(dialog).toContainText('3 Boxen der anderen Linie kommen für dieses Release nicht in Frage.');
  // „Erst eine Box" ist vorgeschlagen - eine bereite (online) Box.
  await expect(dialog.getByRole('radio', { name: /Erst eine Box: Ahrenberg Lager/ })).toBeChecked();
  await expect(dialog.getByTestId('verteil-satz')).toContainText('Fragt jetzt 1 Box an.');
  await dialog.getByRole('button', { name: '1 Box anfragen' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Aktion ist fehlgeschlagen');
  await dialog.getByRole('radio', { name: /Alle 3 auf einmal/ }).click();
  await expect(dialog.getByRole('button', { name: '3 Boxen anfragen' })).toBeEnabled();

  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const over = await page.evaluate(() => {
      const d = document.querySelector('[data-testid="verteil-dialog"]')!;
      return { seite: document.documentElement.scrollWidth - innerWidth, dialog: d.scrollWidth - d.clientWidth };
    });
    expect(over.seite, `Seite bei ${width}px`).toBeLessThanOrEqual(1);
    expect(over.dialog, `Dialog bei ${width}px`).toBeLessThanOrEqual(1);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Release-Seite: Inhalt, was neu ist, wo es läuft, wann verteilt - von dort in die Geräteakte und zum Verteilen (G7)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/box-updates.html');
  await gruppenOeffnen(page);
  // Edge Industrie, weil die Docker-Box keine Karte mehr hat (Captain 23.11.2026).
  await page.getByTestId('linie-industrie').getByTestId('linie-neuestes').click();
  const seite = page.getByRole('dialog', { name: 'edge-industrie-2026.09.10' });
  await expect(seite.getByTestId('release-aenderungen')).toContainText('Änderungen an der Box seit edge-industrie-2026.09.02: 2');
  await expect(seite).toContainText('Core: Neuverbindung nach Funkloch (#1601)');
  await expect(seite.getByTestId('release-inhalt')).toContainText('vp-edge-industrie');
  await expect(seite.getByTestId('release-inhalt')).toContainText('WAGO PFC200');
  await expect(seite.getByTestId('release-laeuft-auf')).toContainText('1 von 4 Edge-Industrie-Boxen: Solarpark Sonnenhof.');
  await expect(seite.getByTestId('release-verteilt')).toContainText('an 3 Boxen angefragt · 0 bestätigt');
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over, `Seite bei ${width}px`).toBeLessThanOrEqual(1);
  }
  // Von der Release-Seite führt eine Box seit S2 direkt in ihre Geräteakte, nie in ein zweites Fenster.
  await seite.getByRole('button', { name: 'Solarpark Sonnenhof' }).click();
  // Die Akte nennt den Kunden als Titel, die Anlage steht darunter.
  await expect(page.getByRole('heading', { level: 1, name: 'Stadtwerke Musterstadt' })).toBeVisible();
  await expect(page.locator('.vp-akte-kennung').getByText('Solarpark Sonnenhof')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // … und zum Verteilen (zurück auf der Software-Seite).
  await page.getByRole('button', { name: 'Plattform', exact: true }).click();
  await page.getByRole('tab', { name: 'Software', exact: true }).click();
  await gruppenOeffnen(page);
  await page.getByTestId('linie-light').getByTestId('linie-neuestes').click();
  const light = page.getByRole('dialog', { name: 'edge-light-2026.09.12' });
  await expect(light.getByTestId('release-inhalt')).toContainText('Mango');
  await expect(light.getByTestId('release-inhalt')).toContainText('geprüft');
  await expect(light.getByTestId('release-inhalt')).toContainText('Loader, Dienst, Tunnel-Skripte');
  await light.getByRole('button', { name: 'Verteilen …' }).click();
  await expect(page.getByRole('dialog', { name: 'Update verteilen · Edge Light' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('Je Software-Linie eine Karte: nebeneinander am Rechner, untereinander am Telefon, Stufe 1 mit Weg (S0/G5)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/e2e/box-updates.html');
  await gruppenOeffnen(page);
  // Die Docker-Box bekommt keine Karte mehr (Captain 23.11.2026); Edge Industrie steht hier für die
  // zweite Linie neben Edge Light.
  const industrie = page.getByTestId('linie-industrie');
  const light = page.getByTestId('linie-light');
  // Je Linie ihre eigene Karte, in Linien-Reihenfolge: Edge Light, dann Edge Industrie.
  await expect(industrie.getByTestId('linie-neuestes')).toHaveText('edge-industrie-2026.09.10');
  await expect(industrie).toContainText('1 neuestes');
  await expect(industrie.getByTestId('linie-leiter')).toContainText('Solarpark Sonnenhof');
  await expect(light.getByTestId('linie-neuestes')).toHaveText('edge-light-2026.09.12');
  await expect(light).toContainText('1 nur von Hand (Stufe 1)');
  await expect(light.getByTestId('linie-leiter')).toContainText('Kleingarten Ostend · Stufe 1');
  // Die einzige Edge-Light-Box ohne Stufe 1 läuft schon auf dem neuesten Release; die andere hat
  // Stufe 1: statt „Verteilen" der Weg zum Nachrüsten - in die Geräteakte.
  await expect(light.getByRole('button', { name: 'Verteilen …' })).toHaveCount(0);

  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const over = await ueberlauf(page, '.vp-gu');
    expect(over.seite, `Seite bei ${width}px`).toBeLessThanOrEqual(1);
    expect(over.raus, `Seite „Updates" bei ${width}px`).toEqual([]);
    // Nebeneinander am Rechner, untereinander am Telefon - Edge Light vor Edge Industrie (Linien-Reihenfolge).
    const [a, b] = await Promise.all([light.boundingBox(), industrie.boundingBox()]);
    if (width === 1440) expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
    else expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1);
  }
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Admin › Geräte: oben nur Boxen aus der Werkstatt, mit Benutzer; darunter eingeklappt
// „Nicht bei Kunden". Eine Zeile führt in die Akte, ohne Überlauf.
// ---------------------------------------------------------------------------

const oeffneListe = async (page: import('@playwright/test').Page) => {
  await page.goto('/e2e/box-updates.html');
  await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
  const liste = page.getByTestId('geraete-liste');
  await expect(liste).toBeVisible();
  return liste;
};

test('Geräte-Liste: Boxen beim Kunden mit Benutzer, Werkstatt-Eintrag Pflicht, Zeile führt in die Akte', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const liste = await oeffneListe(page);
  const zeile = liste.locator('tbody tr').filter({ hasText: 'VP-BOX-1001' });
  await expect(zeile).toContainText('Stadtwerke Musterstadt');
  await expect(zeile).toContainText('Carla Beispiel');
  await expect(zeile).toContainText('+ 2');
  await expect(zeile).toContainText('WLAN schwach');
  await expect(zeile).toContainText('WAGO PFC200');
  // Ohne Werkstatt-Eintrag gehört die Box nicht in die Hauptliste.
  await expect(liste).not.toContainText('edge-bsp0002');
  await expect(liste).not.toContainText('VP-5566-ZQTF');
  await expect(page.getByTestId('geraete-rest')).toContainText('Beim Kunden, ohne Werkstatt-Eintrag');

  // Alle Zeilen der Hauptliste sind gleich hoch (zwei Textzeilen, 64 px).
  const hoehen = await liste.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => Math.round(tr.getBoundingClientRect().height)));
  expect(Math.max(...hoehen) - Math.min(...hoehen), `Zeilenhöhen ${hoehen}`).toBeLessThanOrEqual(1);
  expect(hoehen[0], `Zeilenhöhen ${hoehen}`).toBeLessThanOrEqual(64);

  await liste.getByRole('button', { name: 'Geräteakte öffnen für VP-BOX-1001' }).click();
  // Die Akte nennt den Kunden als Titel, die Anlage steht darunter.
  await expect(page.getByRole('heading', { level: 1, name: 'Stadtwerke Musterstadt' })).toBeVisible();
  await expect(page.locator('.vp-akte-kennung').getByText('Solarpark Sonnenhof')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Geräte-Liste: Zähl-Felder, Suche und alte ?filter=-Links', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const liste = await oeffneListe(page);
  const alle = await liste.locator('tbody tr').count();
  await page.getByRole('button', { name: /offline/ }).click();
  expect(await liste.locator('tbody tr').count()).toBeLessThan(alle);
  await expect(liste).toContainText('Hof Lindenallee');
  await page.getByRole('button', { name: /offline/ }).click();
  await page.getByRole('button', { name: /mit Hinweis/ }).click();
  await expect(liste.locator('tbody tr').filter({ hasText: 'VP-BOX-1001' })).toHaveCount(1);
  await page.getByRole('button', { name: /mit Hinweis/ }).click();

  await page.getByRole('searchbox', { name: 'Geräte durchsuchen' }).fill('carla@example');
  await expect(liste.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Geräte durchsuchen' }).fill('');

  // Alte Adresse ?filter=werkstatt klappt die Gruppe auf, ?filter=offline wählt das Feld.
  // Die Bühne routet nicht über die Adresse; die Liste liest sie beim Einhängen.
  await page.goto('/e2e/box-updates.html');
  await page.evaluate(() => { window.location.hash = '#/plattform/geraete?filter=werkstatt'; });
  await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
  await expect(page.locator('[data-gruppe="werkstatt"] [aria-expanded="true"]')).toBeVisible();

  // Mit dem Werkzeug-Hinweis über der Liste klebt die Kachelreihe nicht am Hinweis (Abstand wie darüber, 16 px).
  await page.goto('/e2e/box-updates.html');
  await page.evaluate(() => { window.location.hash = '#/plattform/geraete?werkzeug=flows'; });
  await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
  const hinweis = page.getByTestId('geraete-liste-werkzeug');
  await expect(hinweis).toBeVisible();
  const luecke = await page.evaluate(() => {
    const a = document.querySelector('[data-testid="geraete-liste-werkzeug"]')!.getBoundingClientRect();
    const k = document.querySelector('.vp-gl')!.getBoundingClientRect();
    return k.top - a.bottom;
  });
  expect(luecke, 'Abstand zwischen Hinweis und Kachelreihe').toBeGreaterThanOrEqual(15);
});

test('Geräte-Liste: „Nicht bei Kunden" - Gruppen, „Alle löschen" nur mit Rückfrage', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await oeffneListe(page);
  const rest = page.getByTestId('geraete-rest');
  await expect(rest).toContainText('In der Werkstatt');
  await expect(rest).toContainText('Unbekannte Anmeldungen');
  await expect(rest.getByText('VP-5566-ZQTF')).toHaveCount(0);
  await rest.getByRole('button', { name: /Vorab registriert/ }).click();
  await expect(rest.getByText('VP-5566-ZQTF')).toBeVisible();
  await rest.getByRole('button', { name: /Unbekannte Anmeldungen/ }).click();
  await expect(rest).toContainText('zuletzt gehört vor');
  // Die Zeit-Spalte endet in jeder Zeile an derselben Stelle, auch in Zeilen ohne Löschmenü.
  const rechts = await rest.locator('[data-gruppe="unbekannt"] li .vp-gl-eintrag').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)));
  expect(new Set(rechts).size, `rechte Kanten der Zeilen: ${rechts}`).toBe(1);
  // Auch der freie Platz am rechten Rand einer Zeile ohne Menü öffnet die Geräteakte.
  const treffer = await rest.locator('[data-gruppe="unbekannt"] li').filter({ hasText: 'edge-zrt555v' }).evaluate((li) => {
    li.scrollIntoView({ block: 'center' });
    const r = li.querySelector('.vp-gl-menue')!.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el?.className ?? '';
  });
  expect(treffer).toContain('vp-gl-oeffnen');
  await rest.getByRole('button', { name: /^Alle \d+ löschen$/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Das lässt sich nicht rückgängig machen');
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Geräte-Liste am Telefon: Kennungen in „Nicht bei Kunden" werden nicht abgeschnitten', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await oeffneListe(page);
  const rest = page.getByTestId('geraete-rest');
  await rest.getByRole('button', { name: /Unbekannte Anmeldungen/ }).click();
  const breiten = await rest.locator('[data-gruppe="unbekannt"] li .vp-gl-text').evaluateAll((els) => els.map((e) => ({ ref: e.textContent, ganz: e.scrollWidth <= e.clientWidth + 1, breit: e.clientWidth })));
  expect(breiten.length).toBeGreaterThan(0);
  for (const b of breiten) expect(b.ganz, `Kennung ${b.ref} abgeschnitten bei ${b.breit} px`).toBe(true);
});

for (const width of [1440, 768, 390, 375]) {
  test(`Geräte-Liste bei ${width}px: ohne Überlauf, jede Zeile der Hauptliste gleich hoch`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize({ width, height: 1000 });
    const liste = await oeffneListe(page);
    const rest = page.getByTestId('geraete-rest');
    await rest.getByRole('button', { name: /Unbekannte Anmeldungen/ }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow, `Seite bei ${width}px`).toBeLessThanOrEqual(1);
    const { raus } = await ueberlauf(page, '.vp-gl');
    expect(raus, `Überlauf bei ${width}px`).toEqual([]);
    const hoehen = await liste.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => Math.round(tr.getBoundingClientRect().height)));
    // Eine Zeile misst je nach Rundung der Schrift ±1 px.
    expect(Math.max(...hoehen) - Math.min(...hoehen), `Zeilenhöhen bei ${width}px: ${hoehen}`).toBeLessThanOrEqual(1);
    // Kein Text einer Zeile liegt über dem Text einer anderen Zelle (auch ein sehr langer Name nicht): gemessen an den
    // Textelementen, nicht an den Zellen (die feste Zeilenhöhe hält die Zellen auseinander, auch wenn der Text überläuft).
    {
      const ueber = await liste.locator('tbody tr').evaluateAll((trs) => trs.flatMap((tr) => {
        const el = [...tr.querySelectorAll('td b, td em, td .vp-gl-mehr')].filter((e) => e.getBoundingClientRect().width > 0);
        const bad: string[] = [];
        // Ein Text, den die Zeile auf weniger als seine Zeilenhöhe quetscht, läuft optisch in den nächsten.
        for (const e of el) {
          const lh = parseFloat(getComputedStyle(e).lineHeight);
          if (e.getBoundingClientRect().height < lh - 1) bad.push(`${(tr.textContent ?? '').slice(0, 24)}: „${e.textContent}" auf ${Math.round(e.getBoundingClientRect().height)} px gequetscht`);
        }
        for (let a = 0; a < el.length; a++) for (let b = a + 1; b < el.length; b++) {
          if (el[a].contains(el[b]) || el[b].contains(el[a])) continue;
          const r = el[a].getBoundingClientRect(); const q = el[b].getBoundingClientRect();
          const w = Math.min(r.right, q.right) - Math.max(r.left, q.left);
          const h = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
          if (w > 1 && h > 1) bad.push(`${(tr.textContent ?? '').slice(0, 24)}: „${el[a].textContent}" über „${el[b].textContent}"`);
        }
        return bad;
      }));
      expect(ueber, `Texte überlappen bei ${width}px`).toEqual([]);
    }
    // Das „+ N" hinter dem ersten Benutzer wird nie abgeschnitten.
    if (width < 880) {
      const mehr = liste.locator('tr', { hasText: 'VP-BOX-1001' }).locator('.vp-gl-mehr');
      await expect(mehr).toHaveText('+ 2');
      expect(await mehr.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    expect(errors).toEqual([]);
  });
}

// Captain 19.11.2026 (vp-wartend-online-aktuell): „komplett vom Strom genommen und das wird seit 8 Minuten
// als online angezeigt" - die Schwelle richtet sich nach dem Takt der Box, in Liste UND Akten-Kopfzeile.
for (const width of [390, 1440]) {
  test(`Geräte-Liste und Akte bei ${width}px: eine NIE zugeordnete Box kippt nach ihrem eigenen (≤ 60 s-) Takt, nicht erst nach 11 Minuten`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await oeffneListe(page);
    const rest = page.getByTestId('geraete-rest');
    await rest.getByRole('button', { name: /In der Werkstatt/ }).click();
    // edge-cyhchfr: nie zugeordnet, 8 Minuten ohne Abfrage - nach ihrem eigenen Takt (≤ 60 s) „Meldet sich nicht".
    const nieZugeordnet = rest.locator('li').filter({ hasText: 'edge-cyhchfr' });
    await expect(nieZugeordnet).toContainText('Meldet sich nicht');
    // edge-px6jphw: schon einmal verbunden, fragt alle 5 min - dieselbe Stille ist hier noch Online.
    await expect(rest.locator('li').filter({ hasText: 'edge-px6jphw' })).toContainText('Online');
    await nieZugeordnet.getByRole('button', { name: /Geräteakte öffnen für edge-cyhchfr/ }).click();
    await expect(page.getByTestId('akte-zustand')).toContainText('Meldet sich nicht, wartet auf Zuordnung');
    expect(errors).toEqual([]);
  });
}

// vp-geraete-herkunft: die Herkunft in der Geräteakte - „Aus der Werkstatt · Datum" bei einer Abnahme, „Aus der
// Werkstatt" für eine Box, die nur im Register steht (Nachtrag), „Selbst angemeldet" sonst; ohne gelesenes
// Register keine Angabe. Dazu die ehrliche Wartezeit statt eines erfundenen Tippfehler-Verdachts.
test('Geräte-Liste und Akte: Herkunft je Box, nie ein erfundener Tippfehler-Verdacht', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const liste = await oeffneListe(page);
  await expect(liste).not.toContainText('Selbst angemeldet');
  const rest = page.getByTestId('geraete-rest');
  await rest.getByRole('button', { name: /Unbekannte Anmeldungen/ }).click();
  const oeffne = async (ref: string) => {
    await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
    const gruppe = rest.getByRole('button', { name: /Unbekannte Anmeldungen/ });
    if ((await gruppe.getAttribute('aria-expanded')) !== 'true') await gruppe.click();
    await rest.locator('li').filter({ hasText: ref }).getByRole('button', { name: /Geräteakte öffnen/ }).click();
    await page.getByRole('tab', { name: 'Einrichtung' }).click();
  };

  // Aus der Werkstatt mit Abnahme: Datum und die Wartezeit in der Akte.
  await expect(rest.locator('li').filter({ hasText: 'edge-wrk88z2k' })).toContainText('zuletzt gehört vor 2 Tagen');
  await oeffne('edge-wrk88z2k');
  await expect(page.getByRole('heading', { name: 'Meldet sich, wartet auf Zuordnung' })).toBeVisible();
  await expect(page.getByText(/Aus der Werkstatt · \d{2}\.\d{2}\.\d{4}/)).toBeVisible();
  await expect(page.getByText('Zuletzt gehört vor 2 Tagen, noch keinem Kunden zugeordnet')).toBeVisible();
  await expect(page.getByText('Tippfehler')).toHaveCount(0);

  // Selbst angemeldet: nicht im Register, keine Abnahme.
  await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
  await oeffne('edge-xyz234q');
  await expect(page.getByText('Selbst angemeldet')).toBeVisible();

  // Kundenbox nur im Register, ohne Abnahme: „Aus der Werkstatt" ohne Datum, nie „Selbst angemeldet".
  await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
  await liste.locator('tbody tr').filter({ hasText: 'edge-m4ng0q1' }).getByRole('button', { name: /Geräteakte öffnen/ }).click();
  await expect(page.getByText('Aus der Werkstatt', { exact: true })).toBeVisible();
  await expect(page.getByText('Selbst angemeldet')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Scheibe S2 §4.4: die Geräteakte - EIN Ort je Box, Kopf, Reiter inline.
// ---------------------------------------------------------------------------

test('Geräteakte: Kopf mit Zustand, fünf Reiter, Fernwartung inline - ohne Überlauf bei 1440 und 390 px', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // Die Inhalts-Zusicherungen unten erwarten die Rechner-Fassung (offene Karten statt
  // Aufklapper) - ohne das setzt `mobile-webkit`s Standard-Ansicht (390 px) sie zu.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/box-updates.html#');
  await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
  await page.getByTestId('geraete-liste').getByRole('button', { name: /Geräteakte öffnen für VP-BOX-1001/ }).click();

  await expect(page.getByTestId('akte-zustand')).toContainText('Verbunden');
  const tabs = page.getByTestId('akte-reiter');
  await expect(tabs).toContainText('Überblick');
  await expect(tabs).toContainText('Software');
  await expect(tabs).toContainText('Fernwartung');
  await expect(tabs).toContainText('Anlage');
  await expect(tabs).toContainText('Einrichtung');
  await expect(tabs).toContainText('Verlauf');

  // Fernwartung: die Fernwartungs-Karte EINER Box inline, kein zweites Fenster.
  await tabs.getByRole('tab', { name: 'Fernwartung' }).click();
  await expect(page.getByTestId('fw-karte')).toBeVisible();
  await expect(page.getByTestId('fw-karte')).toContainText('Tunnel 10.90.4.12');

  await tabs.getByRole('tab', { name: 'Software' }).click();
  await expect(page.getByText('Linie und Stand')).toBeVisible();

  // Anlage (Scheibe S3): Plan, Steuerung & Abregelung, Scharfschalten, Fassung, Werkzeuge - alles inline.
  await tabs.getByRole('tab', { name: 'Anlage' }).click();
  await expect(page.getByText('Steuerung und Abregelung')).toBeVisible();
  await expect(page.getByText('Komponenten-Fassung')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zurücknehmen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Plan erklären (Optimizer)' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Flows' })).toBeVisible();

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow, `Seite bei ${width}px`).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});

test('Geräteakte am Telefon: Überblick einer nicht verbundenen Box bleibt unter dem Wort-Budget', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/e2e/box-updates.html');
  await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
  await page.getByRole('button', { name: /Vorab registriert/ }).click();
  await page.getByRole('button', { name: 'Geräteakte öffnen für VP-5566-ZQTF' }).click();
  await expect(page.getByTestId('akte-zustand')).toContainText('Noch nicht verbunden');
  const woerter = await page.evaluate(() => {
    const kopf = document.querySelector('.vp-admin-head');
    const erster = document.querySelector('.vp-card');
    const text = [kopf, erster].filter(Boolean).map((el) => el!.textContent ?? '').join(' ');
    return text.trim().split(/\s+/).filter(Boolean).length;
  });
  expect(woerter).toBeLessThanOrEqual(60);
});

// ---------------------------------------------------------------------------
// Scheibe S7 (Konzept §5): die fünf Zustände nach Tabelle 5.3, dazu der
// L2-Sonderfall - alle sichtbar in der Geräteakte, ohne Überlauf.
// ---------------------------------------------------------------------------

test('Geräteakte: alle fünf Zustände nach §5.3 plus der L2-Sonderfall, ohne Überlauf bei 1440 und 390 px', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const zumZustand = async (box: string) => {
    await page.getByRole('button', { name: 'Geräte', exact: true }).first().click();
    await page.getByTestId('geraete-liste').locator('tbody tr').filter({ hasText: box }).first().getByRole('button', { name: /Geräteakte öffnen/ }).click();
  };

  // Verbunden (Solarpark Sonnenhof) - und der L2-Sonderfall: Herzschlag in
  // Ordnung, Messwerte seit einer Weile aus, der Kopf bleibt „Verbunden".
  await page.goto('/e2e/box-updates.html');
  await zumZustand('Solarpark Sonnenhof');
  await expect(page.getByTestId('akte-zustand')).toContainText('Verbunden');
  await expect(page.getByTestId('akte-messwert-luecke')).toContainText('Messwerte seit');
  await expect(page.getByTestId('akte-messwert-luecke')).toContainText('Datenannahme');

  // Verzögert (E6) - Werkstatt am Bach: drei ausgebliebene Herzschläge, reine Anzeige.
  await zumZustand('Werkstatt am Bach');
  await expect(page.getByTestId('akte-zustand')).toContainText('Verzögert');
  // Herkunft (vp-geraete-herkunft): im Kopf, mit Abnahme-Datum.
  await expect(page.getByText(/Aus der Werkstatt · \d{2}\.\d{2}\.\d{4}/)).toBeVisible();

  // Meldet sich nicht - Hof Lindenallee.
  await zumZustand('Hof Lindenallee');
  await expect(page.getByTestId('akte-zustand')).toContainText('Meldet sich nicht');

  // Wartet auf erste Meldung - Neubau am Feldrain (nie ein Strich-Platzhalter).
  await zumZustand('Neubau am Feldrain');
  await expect(page.getByTestId('akte-zustand')).toContainText('Wartet auf erste Meldung');

  // Unbekannt - Gewerbepark West (ein älterer Serverstand liefert das Feld gar nicht).
  await zumZustand('Gewerbepark West');
  await expect(page.getByTestId('akte-zustand')).toContainText('Stand unbekannt');

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow, `Seite bei ${width}px`).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});
