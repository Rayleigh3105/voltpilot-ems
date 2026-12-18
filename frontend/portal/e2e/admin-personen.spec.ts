import { expect, test, type Page } from '@playwright/test';

/**
 * Plattform-Admin Personen (Konzept vp-plattform-admin-box-benutzer-konzept, Teil 2, Spec-Punkt 4):
 * Person hinzufügen (jede Rolle, mit/ohne Standorte, doppelte E-Mail, doppelter Anmeldename),
 * Bearbeiten, Umbenennen, Startpasswort - mit den Wüstholz-Daten, bei 1440 und 390 px.
 */
const DESKTOP = 1440;
const PHONE = 390;

async function keinUeberlauf(page: Page) {
  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(1);
}

/** Konsolenfehler mitzählen und am Ende prüfen - dieselbe Probe wie in `mandanten-akte.spec.ts`. */
function fehlerAufzeichnen(page: Page): string[] {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  return fehler;
}

for (const breite of [DESKTOP, PHONE]) {
  test(`Person hinzufügen: Standortrolle mit Standort, Startpasswort sichtbar · ${breite}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width: breite, height: breite === PHONE ? 844 : 900 });
    await page.goto('/e2e/admin-personen.html');
    await page.waitForSelector('.vp-kundenakte');

    await page.getByRole('button', { name: 'Person hinzufügen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByLabel('Vorname').fill('Sabine');
    await page.getByLabel('Nachname').fill('Wüstholz');
    await page.getByLabel('E-Mail').fill('sabine.wuestholz@example.de');
    // Rolle bleibt auf der Vorgabe „Leser" (Standortrolle); bei genau einem Standort erscheint kein Wähler.
    await expect(page.getByText('Gilt für „Zuhause".')).toBeVisible();
    await page.getByRole('button', { name: 'Person anlegen' }).click();

    await expect(page.getByLabel('Startpasswort')).toBeVisible();
    await page.getByRole('button', { name: 'Fertig' }).click();
    await expect(page.getByText('Sabine Wüstholz')).toBeVisible();
    await expect(page.getByText('Leser')).toBeVisible();

    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });
}

for (const breite of [DESKTOP, PHONE]) {
  test(`Bearbeiten ändert Name und E-Mail; Anmeldename ändern zeigt den Folgen-Satz (P1/P3) · ${breite}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width: breite, height: breite === PHONE ? 844 : 900 });
    await page.goto('/e2e/admin-personen.html');
    await page.waitForSelector('.vp-kundenakte');

    await page.getByRole('button', { name: 'Aktionen für wuestholz' }).click();
    await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: /Benutzer bearbeiten: wuestholz/ });
    await expect(edit.getByText(/gilt ab dem Speichern nicht mehr/)).toHaveCount(0);
    await edit.getByLabel('Anmeldename').fill('kf.wuestholz');
    await expect(edit.getByText('„wuestholz" gilt ab dem Speichern nicht mehr. Wer angemeldet ist, bleibt es.')).toBeVisible();
    await edit.getByLabel('E-Mail').fill('karl-friedrich@example.de');
    await edit.getByRole('button', { name: 'Änderungen speichern' }).click();
    await expect(edit).toHaveCount(0);
    await expect(page.getByText('karl-friedrich@example.de')).toBeVisible();

    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });
}

/**
 * vp-admin-rollen-plattform (Admin-Durchgang Antwort Punkt 3 = B): im selben Bearbeiten-Dialog kann der
 * Plattform-Administrator Rolle und (bei Standort-Rollen) Standorte ändern - mit denselben Regeln wie
 * der Kundenadministrator (mindestens ein Standort). Ohne Berührung des Felds bleibt die Rolle unverändert.
 */
for (const breite of [DESKTOP, PHONE]) {
  test(`Bearbeiten ändert auch Rolle und Standorte · ${breite}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width: breite, height: breite === PHONE ? 844 : 900 });
    await page.goto('/e2e/admin-personen.html');
    await page.waitForSelector('.vp-kundenakte');
    await expect(page.getByText('Kundenadministrator')).toBeVisible();

    await page.getByRole('button', { name: 'Aktionen für wuestholz' }).click();
    await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: /Benutzer bearbeiten: wuestholz/ });

    // Ohne das Rolle-Feld zu berühren: kein Standort-Wähler, kein Hinweis auf das Zugriffsprotokoll.
    await expect(edit.getByRole('combobox', { name: 'Standorte' })).toHaveCount(0);
    await expect(edit.getByText('Die Änderung gilt sofort und steht im Zugriffsprotokoll des Kunden.')).toHaveCount(0);

    // Die Listbox-Optionen rendern als Overlay außerhalb des Dialogs - deshalb page-, nicht edit-skaliert.
    await edit.getByRole('combobox', { name: 'Rolle' }).click();
    await page.getByRole('option', { name: 'Leser' }).click();
    await expect(edit.getByText('Die Änderung gilt sofort und steht im Zugriffsprotokoll des Kunden.')).toBeVisible();
    // Genau eine bestehende Zuweisung (der Regelfall, Rückmeldung zu PR #1882): kein Warnhinweis,
    // keine zusätzliche Bestätigung nötig.
    await expect(edit.getByText(/^Ersetzt \d+ Zuweisungen/)).toHaveCount(0);
    await expect(edit.getByRole('checkbox')).toHaveCount(0);

    // Regel wie beim Kundenadministrator: eine Standort-Rolle braucht mindestens einen Standort.
    const speichern = edit.getByRole('button', { name: 'Änderungen speichern' });
    await expect(speichern).toBeDisabled();
    await expect(edit.getByText('Wähl mindestens einen Standort.')).toBeVisible();

    await edit.getByRole('combobox', { name: 'Standorte' }).click();
    await page.getByRole('option', { name: 'Zuhause', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(edit.getByText('Wähl mindestens einen Standort.')).toHaveCount(0);
    await expect(speichern).toBeEnabled();
    await speichern.click();
    await expect(edit).toHaveCount(0);

    await expect(page.getByText('Kundenadministrator')).toHaveCount(0);
    await expect(page.getByText('Leser')).toBeVisible();

    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });
}

/**
 * Rückmeldung zu PR #1882: trägt eine Person MEHR als eine Zuweisung, nennt der Dialog vor dem
 * Speichern genau, welche davon durch die gewählte Rolle wegfallen, und verlangt dafür eine
 * ausdrückliche Bestätigung - „Speichern" bleibt bis dahin gesperrt.
 */
for (const breite of [DESKTOP, PHONE]) {
  test(`Bearbeiten warnt und verlangt Bestätigung bei mehreren bestehenden Zuweisungen · ${breite}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width: breite, height: breite === PHONE ? 844 : 900 });
    await page.goto('/e2e/admin-personen.html?mehrfach=1');
    await page.waitForSelector('.vp-kundenakte');

    await page.getByRole('button', { name: 'Aktionen für zweifach' }).click();
    await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: /Benutzer bearbeiten: zweifach/ });

    // Ohne das Rolle-Feld zu berühren: kein Warnhinweis, obwohl die Person zwei Zuweisungen trägt.
    await expect(edit.getByText(/^Ersetzt \d+ Zuweisungen/)).toHaveCount(0);

    await edit.getByRole('combobox', { name: 'Rolle' }).click();
    await page.getByRole('option', { name: 'Energiemanager' }).click();
    await expect(edit.getByText('Ersetzt 2 Zuweisungen: Leser · Zuhause, Einsicht.')).toBeVisible();

    const speichern = edit.getByRole('button', { name: 'Änderungen speichern' });
    await expect(speichern).toBeDisabled();
    const bestaetigung = edit.getByRole('checkbox', { name: 'Ich habe gesehen, welche Zuweisungen dadurch wegfallen.' });
    await expect(bestaetigung).not.toBeChecked();

    await bestaetigung.check();
    await expect(speichern).toBeEnabled();
    // Die Auswahl erneut berühren setzt die Bestätigung zurück - kein stilles Weiterwirken einer
    // Bestätigung auf eine andere, inzwischen gewählte Rolle.
    await edit.getByRole('combobox', { name: 'Rolle' }).click();
    await page.getByRole('option', { name: 'Bearbeiter' }).click();
    await edit.getByRole('combobox', { name: 'Standorte' }).click();
    await page.getByRole('option', { name: 'Zuhause', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(bestaetigung).not.toBeChecked();
    await expect(speichern).toBeDisabled();

    await bestaetigung.check();
    await expect(speichern).toBeEnabled();
    await speichern.click();
    await expect(edit).toHaveCount(0);
    await expect(page.getByText('Einsicht')).toHaveCount(0);
    await expect(page.getByText('Bearbeiter')).toBeVisible();

    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });
}

test('Person hinzufügen: unternehmensweite Rolle ohne Standort-Wähler', async ({ page }) => {
  const fehler = fehlerAufzeichnen(page);
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  await page.goto('/e2e/admin-personen.html');
  await page.waitForSelector('.vp-kundenakte');

  await page.getByRole('button', { name: 'Person hinzufügen' }).click();
  await page.getByLabel('E-Mail').fill('energie@example.de');
  await page.getByRole('combobox', { name: 'Rolle' }).click();
  await page.getByRole('option', { name: 'Energiemanager' }).click();
  // Energiemanager gilt unternehmensweit - kein Standort-Satz, kein Wähler.
  await expect(page.getByText(/Gilt für/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Person anlegen' }).click();
  await expect(page.getByLabel('Startpasswort')).toBeVisible();

  await keinUeberlauf(page);
  expect(fehler).toEqual([]);
});

test('Person hinzufügen: doppelter Anmeldename und doppelte E-Mail nennen das richtige Feld (N5)', async ({ page }) => {
  const fehler = fehlerAufzeichnen(page);
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  await page.goto('/e2e/admin-personen.html');
  await page.waitForSelector('.vp-kundenakte');

  await page.getByRole('button', { name: 'Person hinzufügen' }).click();
  // Der vorgeschlagene Anmeldename „wuestholz" existiert schon (Karl-Friedrich); die E-Mail selbst ist frei.
  await page.getByLabel('E-Mail').fill('wuestholz@andere-domain.example');
  await page.getByRole('button', { name: 'Person anlegen' }).click();
  await expect(page.getByText('Dieser Anmeldename ist bereits vergeben.')).toBeVisible();

  // Anmeldename ändern macht ihn frei - jetzt kollidiert nur noch Karls E-Mail.
  await page.getByText('Ändern').click();
  await page.getByLabel('Anmeldename').fill('andere-person');
  await page.getByLabel('E-Mail').fill('k.wuestholz@example.de');
  await page.getByRole('button', { name: 'Person anlegen' }).click();
  await expect(page.getByText('Diese E-Mail-Adresse ist bereits vergeben.')).toBeVisible();

  await keinUeberlauf(page);
  expect(fehler).toEqual([]);
});

test('Neues Startpasswort über das Zeilenmenü (N6)', async ({ page }) => {
  const fehler = fehlerAufzeichnen(page);
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  await page.goto('/e2e/admin-personen.html');
  await page.waitForSelector('.vp-kundenakte');

  await page.getByRole('button', { name: 'Aktionen für wuestholz' }).click();
  await page.getByRole('menuitem', { name: 'Neues Startpasswort' }).click();
  const dlg = page.getByRole('dialog', { name: /Neues Startpasswort: wuestholz/ });
  await dlg.getByRole('button', { name: 'Startpasswort vergeben' }).click();
  await expect(dlg.getByLabel('Startpasswort')).toBeVisible();

  await keinUeberlauf(page);
  expect(fehler).toEqual([]);
});

/**
 * Punkt 4 (Befund vp-kundenakte-fremde-personen): eine Person OHNE Konto (nur UEMS-Eintrag,
 * eine halb gescheiterte Entfernung) hatte vorher GAR keine Handlung und stand für immer in der
 * Akte. Jetzt trägt sie ein Menü mit „Löschen" - mit demselben Bestätigungsdialog, der ehrlich
 * sagt, dass es kein Konto mehr gibt.
 */
for (const breite of [DESKTOP, PHONE]) {
  test(`Person ohne Konto hat „Löschen" und verschwindet nach dem Bestätigen · ${breite}px`, async ({ page }) => {
    const fehler = fehlerAufzeichnen(page);
    await page.setViewportSize({ width: breite, height: breite === PHONE ? 844 : 900 });
    await page.goto('/e2e/admin-personen.html?verwaist=1');
    await page.waitForSelector('.vp-kundenakte');

    await expect(page.getByText('Verwaiste Person')).toBeVisible();
    const aktionen = page.getByRole('button', { name: 'Aktionen für Verwaiste Person' });
    // Mittig statt am unteren Rand: das Menü klappt nach unten auf und läge sonst unter der Leiste am Handy.
    await aktionen.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await aktionen.click();
    // Nur Löschen: Bearbeiten/Startpasswort/Deaktivieren brauchen das Konto, das es nicht mehr gibt.
    await expect(page.getByRole('menuitem')).toHaveCount(1);
    await page.getByRole('menuitem', { name: 'Löschen' }).click();

    const dialog = page.getByRole('dialog', { name: 'Person löschen?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('ein Konto dazu gibt es nicht mehr');
    await dialog.getByRole('button', { name: 'Person löschen' }).click();
    await expect(page.getByText('Verwaiste Person')).toHaveCount(0);

    await keinUeberlauf(page);
    expect(fehler).toEqual([]);
  });
}
