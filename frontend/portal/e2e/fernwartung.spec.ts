import { createHash, generateKeyPairSync } from 'node:crypto';
import { expect, test, type Locator } from '@playwright/test';

// WebKit braucht im Container unter parallelen Projekten 1-3 s je Klick; die drei Abläufe
// hier sind klickreich und lagen damit am 30-s-Vorgabewert (einzeln laufen sie in ~14 s).
test.describe.configure({ timeout: 60_000 });

test('Fernwartung: Lage, Sperrgründe und Fenster öffnen auf jeder Bildschirmgröße', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html');

  await expect(page.getByRole('tab', { name: 'Fernwartung' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('fw-dienst')).toContainText('Tunnel-Dienst holt ab');
  await expect(page.getByTestId('fw-rueckmeldung')).toContainText('Tunnel-Dienst meldet seinen Zustand');

  // Die Liste: Boxen beim Kunden in der Tabelle, die gesperrte eingeklappt darunter, jede Zeile führt in die Akte.
  const boxen = page.getByTestId('fw-boxen');
  await expect(boxen.locator('tr[data-box]')).not.toHaveCount(0);
  await expect(boxen).not.toContainText('edge-q2w3e4r');
  await expect(page.getByTestId('fw-rest')).toContainText('Gesperrt');
  await expect(boxen.getByRole('button', { name: 'Fenster öffnen' })).toHaveCount(0);

  // Sperrgründe und „Fenster öffnen" stehen auf der Karte der Box (Reiter Fernwartung der Akte).
  await page.goto('/e2e/fernwartung.html?ansicht=box&box=edge-q2w3e4r');
  const gesperrtKarte = page.getByTestId('fw-karte');
  await expect(gesperrtKarte.getByRole('button', { name: 'Fenster öffnen' })).toBeDisabled();
  await expect(gesperrtKarte).toContainText('gesperrt - erst entsperren');
  // Jeder aktive Zugang hat an dieser Box schon ein Fenster: gesperrt mit Grund.
  await page.goto('/e2e/fernwartung.html?ansicht=box&box=edge-zay5sdd');
  await expect(page.getByTestId('fw-karte').getByRole('button', { name: 'Fenster öffnen' })).toBeDisabled();
  await expect(page.getByTestId('fw-karte')).toContainText('schon ein Fenster');

  await page.goto('/e2e/fernwartung.html?ansicht=box&box=edge-k7m2xq3');
  const karte = page.getByTestId('fw-karte');
  await karte.getByRole('button', { name: 'Fenster öffnen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // Zwei freie Zugänge: nichts ist vorgewählt.
  await expect(dialog.getByRole('combobox', { name: /Techniker-Zugang/ })).toContainText('Zugang wählen');
  await dialog.getByRole('combobox', { name: /Techniker-Zugang/ }).click();
  await expect(page.getByRole('option', { name: /Werkstatt-Tablet/ })).toHaveAttribute('aria-disabled', 'true');
  // Zwei Zugänge heißen gleich; der gesperrte bleibt mit Grund sichtbar, wählbar ist der aktive.
  await expect(page.getByRole('option', { name: /Alex \(Laptop\)/ })).toHaveCount(2);
  await page.getByRole('option', { name: /Alex \(Laptop\)/ }).filter({ hasNotText: 'Zugang gesperrt' }).click();
  await dialog.getByLabel('Grund *').fill('go-e prüfen');
  await dialog.getByRole('button', { name: 'Fenster öffnen' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(karte.getByText(/^bis .* · Alex \(Laptop\)$/)).toBeVisible();

  // Das Protokoll der Seite folgt (die Fixture teilt den Stand nur innerhalb einer Seite).
  await page.goto('/e2e/fernwartung.html');
  await expect(page.getByTestId('fw-protokoll')).toContainText('Fenster geöffnet');

  // Letzter Handshake je Zugang: gemeldet mit genauer Zeit im Hover, noch nie, und unbekannt beim gesperrten.
  const zugaenge = page.getByTestId('fw-techniker');
  await expect(zugaenge.getByText('Letzter Handshake').first()).toBeAttached();
  // Am Desktop steht die Liste im Breitenrahmen: Spaltenköpfe sichtbar (ohne Rahmen bliebe sie in der Telefonform ohne Köpfe).
  if ((page.viewportSize()?.width ?? 0) >= 1200) {
    await expect(zugaenge.getByRole('columnheader', { name: 'Letzter Handshake' })).toBeVisible();
  }
  const alexAktiv = zugaenge.locator('tr[data-zugang]').filter({ hasText: '10.10.32.3' });
  await expect(alexAktiv).toHaveAttribute('data-fall', 'gemeldet');
  await expect(alexAktiv).toBeVisible();
  await expect(alexAktiv).toContainText(/vor \d+ s/);
  await expect(alexAktiv.locator('[title^="Letzter Handshake: "]')).toHaveAttribute('title', /^Letzter Handshake: \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2}\./);
  await expect(zugaenge.locator('tr').filter({ hasText: 'Kim (Tablet)' })).toHaveAttribute('data-fall', 'noch_nie');
  await expect(zugaenge.locator('tr').filter({ hasText: 'Kim (Tablet)' })).toContainText('Schlüssel prüfen');
  await expect(zugaenge.locator('tr').filter({ hasText: 'Werkstatt-Tablet' })).toHaveAttribute('data-fall', 'unbekannt');

  // Kein horizontaler Überlauf der Seite (Tabellen scrollen lokal).
  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath('fernwartung.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('Fernwartung: Gruppen aus dem Werkstatt-Register, letztes Fenster und ein Zugang öffnet sein Fenster', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html');
  const rest = page.getByTestId('fw-rest');
  // Der abgebrochene Lauf steht nur in seiner Gruppe, nicht unter „Ohne Kunde“.
  await rest.getByRole('button', { name: /^Abgebrochene Läufe/ }).click();
  await expect(rest).toContainText('ersetzt durch edge-k7m2xq3');
  await rest.getByRole('button', { name: /^Ohne Kunde/ }).click();
  await expect(rest.getByLabel('Geräteakte öffnen für edge-awkky2d')).toHaveCount(1);
  await rest.getByRole('button', { name: /^Beim Kunden, ohne Tunnel/ }).click();
  await expect(rest.getByLabel('Geräteakte öffnen für edge-45gz7da')).toBeVisible();
  // Das letzte Fenster steht neben der Box, die ein Fenster hatte, aber keins offen hat.
  const hof = page.getByTestId('fw-boxen').locator('tr').filter({ hasText: 'edge-vv6yx5m' });
  await expect(hof).toContainText('zuletzt geöffnet');
  // Ein Zugang öffnet sein Fenster mit Handshake und Handlungen.
  await page.getByTestId('fw-techniker').locator('tr').filter({ hasText: 'Kim (Tablet)' }).click();
  const zugang = page.getByTestId('fw-zugang');
  await expect(zugang.getByRole('button', { name: 'Sperren' })).toBeVisible();
  await expect(page.getByTestId('fw-zugang-handshake')).toContainText('noch nie');
  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

// Tunnel-Gesundheit ehrlich melden (Seegmüller edge-cyhchfr, 07.12.2026): Handshake und Keepalive
// laufen, die Box fragt aber seit 20 h nicht mehr nach Schlüsseln, und sie selbst meldet keine
// Antwort des Wartungsservers. Das ist eine Warnung mit seit und Grund - nie „verbunden" in Grün.
test('Fernwartung: ein gestörter Wartungszugang ist eine Warnung mit seit und Grund', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html?fall=gestoert');

  const lage = page.getByTestId('fw-wartung-gestoert');
  await expect(lage).toContainText('Wartungszugang einer Box gestört');
  await expect(lage).toContainText(/edge-zay5sdd seit /);
  const boxen = page.getByTestId('fw-boxen');
  // Die gestörte Box steht oben, ihre Zeile warnt statt „Box verbunden".
  const zeilen = boxen.locator('tr[data-box]');
  await expect(zeilen.first()).toHaveAttribute('data-fall', 'gestoert');
  await expect(zeilen.first()).toContainText('Wartungszugang gestört');
  await expect(page.getByTestId('fw-rest')).toContainText('Ohne Kunde');
  await page.screenshot({ path: test.info().outputPath('wartung-gestoert-seite.png'), fullPage: true });
  await page.getByTestId('fw-lagen').screenshot({ path: test.info().outputPath('wartung-gestoert-lage.png') });
  await boxen.locator('tr').filter({ hasText: 'edge-zay5sdd' }).first()
    .screenshot({ path: test.info().outputPath('wartung-gestoert-zeile.png') });

  await page.goto('/e2e/fernwartung.html?fall=gestoert&ansicht=box');
  const karte = page.getByTestId('fw-karte');
  await expect(karte).toContainText('Tunnel 10.10.16.2 gestört');
  await expect(page.getByTestId('fw-karte-verbindung')).toContainText('Wartungszugang gestört seit');
  await expect(page.getByTestId('fw-karte-verbindung')).toContainText('Grund laut Box: „keine Antwort von 10.10.32.1:8022');
  await expect(karte).not.toContainText('Box verbunden');
  await karte.screenshot({ path: test.info().outputPath('wartung-gestoert-karte.png') });
  expect(errors).toEqual([]);
});

test('Fernwartung: ein gesperrter Zugang lässt sich nach einer Rückfrage endgültig löschen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html');

  const zugaenge = page.getByTestId('fw-techniker');
  const alt = zugaenge.locator('tr').filter({ hasText: '10.10.32.2' });
  const neu = zugaenge.locator('tr').filter({ hasText: '10.10.32.3' });
  // Derselbe Name zweimal: der alte gesperrt, der neue aktiv.
  await expect(zugaenge.locator('tr').filter({ hasText: 'Alex (Laptop)' })).toHaveCount(2);
  await expect(alt).toContainText('gesperrt');
  await expect(neu).toContainText('aktiv');
  // Eine Zeile öffnet den Zugang mit seinen Handlungen; der aktive bietet kein „Löschen" an.
  await neu.click();
  await expect(page.getByTestId('fw-zugang').getByRole('button', { name: 'Sperren' })).toBeVisible();
  await expect(page.getByTestId('fw-zugang').getByRole('button', { name: 'Löschen' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('fw-zugang')).toHaveCount(0);

  // Die Rückfrage sagt in einem Satz, was passiert - und passt ganz auf den Schirm.
  const ausloeser = async () => { await alt.click(); await page.getByTestId('fw-zugang').getByRole('button', { name: 'Löschen' }).click(); };
  await ausloeser();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const titel = dialog.getByRole('heading', { name: 'Zugang löschen?' });
  await expect(titel).toBeVisible();
  const satz = dialog.getByText(/verschwindet endgültig aus allen Listen und lässt sich nicht wiederherstellen\./);
  await expect(satz).toContainText('„Alex (Laptop)“ (10.10.32.2, dTkajHaC…V3kk=)');
  await expect(dialog.getByTestId('confirm-consequences')).toContainText('bleiben vergeben');
  const bestaetigen = dialog.getByRole('button', { name: 'Endgültig löschen' });
  await expect(bestaetigen).toBeInViewport({ ratio: 1 });
  await expect(satz).toBeInViewport({ ratio: 1 });
  for (const teil of [titel, satz, bestaetigen, dialog.getByRole('button', { name: 'Abbrechen' })]) {
    // Nichts abgeschnitten: kein Text ragt über seinen Kasten hinaus.
    expect(await teil.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.screenshot({ path: test.info().outputPath('loeschen-rueckfrage.png') });

  // Escape bricht ab: nichts gelöscht, die Zeile bleibt.
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(alt).toBeVisible();

  await ausloeser();
  await page.getByRole('dialog').getByRole('button', { name: 'Endgültig löschen' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(alt).toHaveCount(0);
  await expect(zugaenge.locator('tr').filter({ hasText: 'Alex (Laptop)' })).toHaveCount(1);
  await expect(neu).toBeVisible();

  // Das Protokoll trägt den Eintrag und nennt den Zugang weiter beim Namen.
  const eintrag = page.getByTestId('fw-protokoll').locator('tr').filter({ hasText: 'Techniker-Zugang gelöscht' });
  await expect(eintrag).toContainText('Alex (Laptop)');
  await expect(eintrag).toContainText('10.10.32.2');
  await expect(eintrag).toContainText('bleiben vergeben');

  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath('fernwartung-nach-loeschen.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('Fernwartung: ein gelöschter Zugang fehlt in der Auswahl, ein aktiver ist erst nach dem Sperren löschbar', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html');

  const zugaenge = page.getByTestId('fw-techniker');
  const alt = zugaenge.locator('tr').filter({ hasText: '10.10.32.2' });
  const neu = zugaenge.locator('tr').filter({ hasText: '10.10.32.3' });
  await alt.click();
  await page.getByTestId('fw-zugang').getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Endgültig löschen' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(alt).toHaveCount(0);

  // Ein aktiver Zugang: erst sperren, dann erscheint „Löschen".
  await neu.click();
  await page.getByTestId('fw-zugang').getByRole('button', { name: 'Sperren' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sperren' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await neu.click();
  await expect(page.getByTestId('fw-zugang').getByRole('button', { name: 'Löschen' })).toBeVisible();
  await expect(page.getByTestId('fw-zugang').getByRole('button', { name: 'Entsperren' })).toBeVisible();
  expect(errors).toEqual([]);
});

// ── SSH-Schlüssel des Technikers (Fenster-Schlüssel, Schritt 1) ───────────────────────────────

/** Ein frischer öffentlicher RSA-Schlüssel als .pub-Zeile; der private Teil wird nie gespeichert. */
function rsaZeile(bits: number): { zeile: string; fingerabdruck: string } {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: bits });
  const jwk = publicKey.export({ format: 'jwk' }) as { n: string; e: string };
  const feld = (b: Buffer) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(b.length);
    return Buffer.concat([l, b]);
  };
  const zahl = (b: Buffer) => (b[0] >= 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
  const blob = Buffer.concat([
    feld(Buffer.from('ssh-rsa')),
    feld(zahl(Buffer.from(jwk.e, 'base64url'))),
    feld(zahl(Buffer.from(jwk.n, 'base64url'))),
  ]);
  return {
    zeile: `ssh-rsa ${blob.toString('base64')}`,
    fingerabdruck: `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`,
  };
}

/** Nichts abgeschnitten: kein Text ragt über seinen Kasten hinaus, und der Kasten liegt im Bild. */
async function nichtAbgeschnitten(teile: Locator) {
  const anzahl = await teile.count();
  expect(anzahl).toBeGreaterThan(0);
  for (let i = 0; i < anzahl; i += 1) {
    const teil = teile.nth(i);
    await teil.scrollIntoViewIfNeeded();
    expect(await teil.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const lage = await teil.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { links: r.left, rechts: r.right - document.documentElement.clientWidth };
    });
    expect(lage.links).toBeGreaterThanOrEqual(0);
    expect(lage.rechts).toBeLessThanOrEqual(0);
  }
}

test('Fernwartung: ein offenes Fenster zeigt die fertigen Befehle, ohne SSH-Schlüssel heißt es „nur Netzweg"', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html');

  // Die Zugangsliste: Fingerabdruck oder ehrlich „keiner".
  const zugaenge = page.getByTestId('fw-techniker');
  const alex = zugaenge.locator('tr').filter({ hasText: '10.10.32.3' });
  const kim = zugaenge.locator('tr').filter({ hasText: '10.10.32.5' });
  await expect(alex).toContainText('SHA256:TDOx3bpPNtPLIdd+juZoGcDMz3ZRCklaP5G6aBrp9Zc');
  await expect(alex).toContainText('RSA 3072');
  await expect(kim).toContainText('keiner');
  await expect(kim).toContainText('Fenster öffnen nur den Netzweg');
  await expect(page.getByTestId('fw-ssh-stand')).toContainText('An jeder anderen Box gelingt die Anmeldung nur mit einem Schlüssel, der schon auf der Box liegt');

  // Die Spalte kürzt den Fingerabdruck am Telefon; ganz steht er im Fenster des Zugangs.
  await alex.click();
  await nichtAbgeschnitten(page.getByTestId('fw-zugang').locator('.vp-fw-fingerabdruck'));
  await page.keyboard.press('Escape');
  await nichtAbgeschnitten(page.getByTestId('fw-ssh-stand'));

  // Die Box mit zwei offenen Fenstern: die Befehle stehen auf ihrer Karte, einmal, je Fenster ein Satz.
  await page.goto('/e2e/fernwartung.html?ansicht=box&box=edge-zay5sdd');
  const boxen = page.getByTestId('fw-karte');
  await expect(boxen.getByTestId('fw-anmeldung')).toHaveCount(1);
  const mit = boxen.locator('[data-testid="fw-anmeldung"][data-box="edge-zay5sdd"]');
  await expect(mit.getByText('ssh -i ~/.ssh/id_rsa_voltpilot -p 2222 root@10.10.16.2', { exact: true })).toBeVisible();
  await expect(
    mit.getByText('ssh -i ~/.ssh/id_rsa_voltpilot -p 2222 -L 8484:127.0.0.1:8484 root@10.10.16.2', { exact: true }),
  ).toBeVisible();
  await expect(mit).toContainText('danach im Browser: http://127.0.0.1:8484');
  await expect(mit.getByText('http://10.10.16.2:8484', { exact: true })).toBeVisible();
  await expect(mit.getByTestId('fw-anmeldung-vorhanden')).toContainText(
    '„Alex (Laptop)“: Die Box ist verbunden und hat den SSH-Schlüssel SHA256:TDOx3bpPNtPLIdd+juZoGcDMz3ZRCklaP5G6aBrp9Zc',
  );
  await expect(mit.getByTestId('fw-anmeldung-fehlt')).toContainText('„Kim (Tablet)“: nur Netzweg. Der Zugang hat keinen SSH-Schlüssel');

  // Nichts abgeschnitten: Befehle, Sätze und Fingerabdruck brechen um, statt überzustehen.
  await nichtAbgeschnitten(mit.locator('.vp-fw-befehl > code'));
  await nichtAbgeschnitten(mit.locator('.vp-fw-anmeldung-fenster > li'));
  // Kopieren meldet sich zurück und lässt die Seite ganz.
  const kopieren = mit.getByRole('button', { name: 'SSH-Befehl kopieren' });
  await kopieren.click();
  await expect(kopieren).toHaveText(/Kopiert|Markiert/);

  // Beim Öffnen sagt der Dialog, dass ein Fenster ohne SSH-Schlüssel nur den Netzweg öffnet.
  await page.goto('/e2e/fernwartung.html?ansicht=box&box=edge-k7m2xq3');
  const frei = page.getByTestId('fw-karte');
  await frei.getByRole('button', { name: 'Fenster öffnen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: /Techniker-Zugang/ }).click();
  await expect(page.getByRole('option', { name: /Kim \(Tablet\)/ })).toContainText('ohne SSH-Schlüssel');
  await page.getByRole('option', { name: /Kim \(Tablet\)/ }).click();
  await expect(dialog.getByTestId('fw-fenster-box')).toHaveText('Box edge-k7m2xq3 (10.10.16.3)');
  await nichtAbgeschnitten(dialog.getByRole('heading', { name: 'Fernwartung öffnen' }));
  const warnung = dialog.getByTestId('fw-fenster-nur-netzweg');
  await expect(warnung).toContainText('Dieses Fenster öffnet nur den Netzweg. Der Zugang „Kim (Tablet)“ hat keinen SSH-Schlüssel');
  await nichtAbgeschnitten(warnung);
  await page.screenshot({ path: test.info().outputPath('fenster-nur-netzweg.png') });
  await dialog.getByLabel('Grund *').fill('Zähler prüfen');
  await dialog.getByRole('button', { name: 'Fenster öffnen' }).click();
  await expect(dialog).not.toBeVisible();
  const neu = frei.locator('[data-testid="fw-anmeldung"][data-box="edge-k7m2xq3"]');
  await expect(neu.getByTestId('fw-anmeldung-fehlt')).toContainText('„Kim (Tablet)“: nur Netzweg');
  await expect(neu.getByText('ssh -i ~/.ssh/id_rsa_voltpilot -p 2222 root@10.10.16.3', { exact: true })).toBeVisible();

  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath('fernwartung-ssh.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('Fernwartung: der SSH-Schlüssel wird am Zugang hinterlegt, geprüft, ersetzt und entfernt', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html');
  const neu = rsaZeile(2048);

  const zugaenge = page.getByTestId('fw-techniker');
  const kim = zugaenge.locator('tr').filter({ hasText: '10.10.32.5' });
  const ausloeser = { click: async () => { await kim.click(); await page.getByTestId('fw-zugang').getByRole('button', { name: 'SSH-Schlüssel' }).click(); } };
  await ausloeser.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'SSH-Schlüssel', exact: true })).toBeVisible();
  await expect(dialog).toContainText('Zugang „Kim (Tablet)“ (10.10.32.5)');
  await expect(dialog.getByTestId('fw-ssh-aktuell')).toContainText('Kein SSH-Schlüssel hinterlegt');

  // Die Befehle zum Erzeugen für Windows und Linux, ganz lesbar.
  const erzeugen = dialog.getByTestId('fw-ssh-erzeugen');
  await expect(erzeugen).toContainText('Windows (PowerShell)');
  await expect(erzeugen).toContainText('Linux und macOS');
  await expect(erzeugen.getByText('ssh-keygen -t rsa -b 3072 -f $env:USERPROFILE\\.ssh\\id_rsa_voltpilot', { exact: true })).toBeVisible();
  await expect(erzeugen.getByText('ssh-keygen -t rsa -b 3072 -f ~/.ssh/id_rsa_voltpilot', { exact: true })).toBeVisible();
  await expect(erzeugen.getByText('cat ~/.ssh/id_rsa_voltpilot.pub', { exact: true })).toBeVisible();
  await nichtAbgeschnitten(erzeugen.locator('.vp-fw-befehl > code'));
  await nichtAbgeschnitten(dialog.getByRole('heading', { name: 'SSH-Schlüssel', exact: true }));

  // Leer: Fehler am Feld, Fokus im Feld.
  const feld = dialog.getByLabel(/Öffentlicher SSH-Schlüssel/);
  const speichern = dialog.getByRole('button', { name: 'Schlüssel hinterlegen' });
  await speichern.click();
  await expect(dialog.getByText('Der SSH-Schlüssel fehlt.')).toBeVisible();
  await expect(feld).toBeFocused();

  // Ed25519: abgelehnt mit dem passenden Befehl.
  await feld.fill('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPLyX1xk1mOWzuZuZ7p1cYy6mH7nqYbC3o5sJt0m3cQm kim@tablet');
  await speichern.click();
  const ablehnung = dialog.getByText(/Das ist ein Ed25519-Schlüssel\. Die Boxen nehmen nur RSA an\..*ssh-keygen -t rsa -b 3072/);
  await expect(ablehnung).toBeVisible();
  await nichtAbgeschnitten(ablehnung);
  await page.screenshot({ path: test.info().outputPath('ssh-dialog-ablehnung.png') });

  // Ein RSA-Schlüssel mit Kommentar: angenommen, der Fingerabdruck ist der echte.
  await feld.fill(`${neu.zeile} kim@tablet`);
  await speichern.click();
  const ergebnis = dialog.getByTestId('fw-ssh-fingerabdruck');
  await expect(ergebnis).toContainText(`${neu.fingerabdruck} (RSA 2048)`);
  await expect(ergebnis.getByText('ssh-keygen -lf ~/.ssh/id_rsa_voltpilot.pub', { exact: true })).toBeVisible();
  await nichtAbgeschnitten(ergebnis.locator('.vp-fw-befehl > code'));
  await nichtAbgeschnitten(ergebnis.locator('strong'));
  await page.screenshot({ path: test.info().outputPath('ssh-dialog-hinterlegt.png') });
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await expect(dialog).not.toBeVisible();

  // Liste und Protokoll folgen.
  await expect(kim).toContainText(neu.fingerabdruck);
  await expect(kim).toContainText('RSA 2048');
  const gesetzt = page.getByTestId('fw-protokoll').locator('tr').filter({ hasText: 'SSH-Schlüssel gesetzt' });
  await expect(gesetzt).toContainText('Kim (Tablet)');
  await expect(gesetzt).toContainText(`${neu.fingerabdruck} · RSA 2048`);

  // Entfernen fragt nach und führt zurück zum reinen Netzweg.
  await ausloeser.click();
  await expect(dialog.getByTestId('fw-ssh-aktuell')).toContainText(neu.fingerabdruck);
  await dialog.getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(dialog.getByTestId('fw-ssh-entfernen')).toContainText('nur noch den Netzweg');
  await nichtAbgeschnitten(dialog.getByTestId('fw-ssh-entfernen'));
  await dialog.getByRole('button', { name: 'Schlüssel entfernen' }).click();
  await expect(dialog.getByText(/SSH-Schlüssel entfernt/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await expect(kim).toContainText('keiner');
  await expect(page.getByTestId('fw-protokoll').locator('tr').filter({ hasText: 'SSH-Schlüssel entfernt' })).toContainText(
    'der Zugang öffnet nur noch den Netzweg',
  );

  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ueberlauf).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('Fernwartung: ein neuer Zugang bekommt seinen SSH-Schlüssel gleich beim Anlegen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html');
  const neu = rsaZeile(3072);

  await page.getByRole('button', { name: 'Zugang anlegen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('fw-ssh-erzeugen')).toContainText('Windows (PowerShell)');
  await dialog.getByLabel('Name *').fill('Robin (Notebook)');
  await dialog.getByLabel(/Öffentlicher WireGuard-Schlüssel/).fill('J6rNG4CFG4rBxl+z8To/r1PyuoEkEGjeXHqlbzGGwZ8=');
  // Ein zu kurzer Schlüssel hält das Anlegen auf und nennt Länge und Befehl.
  await dialog.getByLabel(/Öffentlicher SSH-Schlüssel/).fill(rsaZeile(1024).zeile);
  await dialog.getByRole('button', { name: 'Zugang anlegen' }).click();
  await expect(dialog.getByText(/nur 1024 Bit, verlangt sind mindestens 2048.*ssh-keygen -t rsa -b 3072/)).toBeVisible();
  await expect(dialog.getByLabel(/Öffentlicher SSH-Schlüssel/)).toBeFocused();

  await dialog.getByLabel(/Öffentlicher SSH-Schlüssel/).fill(`${neu.zeile} robin@notebook`);
  await page.screenshot({ path: test.info().outputPath('zugang-anlegen.png'), fullPage: true });
  await dialog.getByRole('button', { name: 'Zugang anlegen' }).click();
  await expect(dialog.getByTestId('fw-techniker-konfig')).toContainText('„Robin (Notebook)“');
  await expect(dialog.getByTestId('fw-ssh-fingerabdruck')).toContainText(`${neu.fingerabdruck} (RSA 3072)`);
  await nichtAbgeschnitten(dialog.getByTestId('fw-ssh-fingerabdruck').locator('strong'));
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await expect(dialog).not.toBeVisible();

  const robin = page.getByTestId('fw-techniker').locator('tr').filter({ hasText: 'Robin (Notebook)' });
  await expect(robin).toContainText(neu.fingerabdruck);
  await expect(page.getByTestId('fw-protokoll').locator('tr').filter({ hasText: 'Techniker-Zugang angelegt' })).toContainText(
    `SSH ${neu.fingerabdruck}`,
  );
  expect(errors).toEqual([]);
});

// ── Rückmeldung des Tunnel-Dienstes (Fenster-Schlüssel, Schritt 4) ──────────
// Die Fixture bildet nach, was der Dienst meldet (`?fall=`). An der Box mit zwei offenen
// Fenstern steht je Fenster, warum die Anmeldung gelingt oder nicht.
const FINGERABDRUCK = 'SHA256:TDOx3bpPNtPLIdd+juZoGcDMz3ZRCklaP5G6aBrp9Zc';
const RUECKMELDUNG_FAELLE: Array<{
  fall: string;
  lage: string;
  verbindung: [string, string];
  fenster: [string, string];
  satz: RegExp;
}> = [
  {
    fall: 'bereit',
    lage: 'Tunnel-Dienst meldet seinen Zustand',
    verbindung: ['verbunden', 'Box verbunden'],
    fenster: ['bereit', 'Alles bereit'],
    satz: /Die Box ist verbunden und hat den SSH-Schlüssel SHA256:\S+ um \d\d:\d\d abgeholt\. Die Anmeldung ist möglich\. Stand: vor \d+ s\./,
  },
  {
    fall: 'nicht-abgeholt',
    lage: 'Tunnel-Dienst meldet seinen Zustand',
    verbindung: ['verbunden', 'Box verbunden'],
    fenster: ['nicht_abgeholt', 'Schlüssel noch nicht abgeholt'],
    satz: /hat den SSH-Schlüssel SHA256:\S+ aber noch nicht abgeholt\. Sie fragt nach Schlüsseln, zuletzt um \d\d:\d\d/,
  },
  {
    fall: 'fragt-nicht',
    lage: 'Tunnel-Dienst meldet seinen Zustand',
    verbindung: ['verbunden', 'Box verbunden'],
    fenster: ['nicht_abgeholt', 'Schlüssel noch nicht abgeholt'],
    satz: /nicht nach Schlüsseln gefragt\. Vermutlich ist ihr Tunnel noch nicht mit dem aktuellen Skript \(service-tunnel\.sh\) eingerichtet/,
  },
  {
    fall: 'ausgabe-aus',
    lage: 'Die Schlüsselausgabe ist dort aus',
    verbindung: ['verbunden', 'Box verbunden'],
    fenster: ['nicht_abgeholt', 'Schlüssel noch nicht abgeholt'],
    satz: /Am Wartungsserver ist die Schlüsselausgabe aus: Keine Box bekommt einen Fenster-Schlüssel\./,
  },
  {
    fall: 'nicht-verbunden',
    lage: 'Tunnel-Dienst meldet seinen Zustand',
    verbindung: ['nicht_verbunden', 'Box nicht verbunden'],
    fenster: ['nicht_verbunden', 'Box nicht verbunden'],
    satz: /Die Box ist nicht mit dem Wartungsserver verbunden\. Das Fenster ist offen, aber niemand erreicht die Box/,
  },
  {
    fall: 'keine-meldung',
    lage: 'Tunnel-Dienst meldet keinen Zustand',
    verbindung: ['unbekannt', 'Verbindung unbekannt'],
    fenster: ['unbekannt', 'Stand unbekannt'],
    satz: /ist nicht bekannt: Der Tunnel-Dienst hat dem Portal noch nie seinen Zustand gemeldet\./,
  },
  {
    fall: 'veraltet',
    lage: 'Meldung des Tunnel-Dienstes veraltet',
    verbindung: ['unbekannt', 'Verbindung unbekannt'],
    fenster: ['unbekannt', 'Stand unbekannt'],
    satz: /ist nicht bekannt: Die letzte Meldung des Tunnel-Dienstes ist 25 min alt\./,
  },
];

for (const f of RUECKMELDUNG_FAELLE) {
  test(`Fernwartung: Rückmeldung „${f.fall}" steht an Box und Fenster, in voller Länge`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/e2e/fernwartung.html?fall=${f.fall}`);

    await expect(page.getByTestId('fw-rueckmeldung')).toContainText(f.lage);
    const boxen = page.getByTestId('fw-boxen');
    const zeile = boxen.locator('tr[data-box="edge-zay5sdd"]');
    await expect(zeile).toHaveAttribute('data-fall', f.verbindung[0]);
    await expect(zeile).toContainText(f.verbindung[1]);
    // Die gesperrte Box führt der Wartungsserver nicht: sie steht in der Gruppe „Gesperrt", nie als „nicht verbunden".
    await expect(boxen).not.toContainText('edge-q2w3e4r');
    if (f.verbindung[0] === 'unbekannt') {
      // Unbekannt ist kein „nicht verbunden".
      await expect(boxen.getByText('Box nicht verbunden')).toHaveCount(0);
    }
    await nichtAbgeschnitten(page.getByTestId('fw-rueckmeldung'));
    await nichtAbgeschnitten(page.getByTestId('fw-rueckmeldung').locator('span').last());
    const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ueberlauf).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`rueckmeldung-${f.fall}.png`), fullPage: true });

    // Dieselbe Auskunft auf der Karte der Box-Seite.
    await page.goto(`/e2e/fernwartung.html?ansicht=box&fall=${f.fall}`);
    const karte = page.getByTestId('fw-karte');
    const block = karte.locator('[data-testid="fw-anmeldung"][data-box="edge-zay5sdd"]');
    const alex = block.locator('li').filter({ hasText: 'Alex (Laptop)' });
    const kim = block.locator('li').filter({ hasText: 'Kim (Tablet)' });
    await expect(kim).toHaveAttribute('data-fall', 'kein_schluessel');
    await expect(kim).toContainText('Kein SSH-Schlüssel am Zugang');
    await expect(alex).toContainText(f.satz);
    if (f.verbindung[0] === 'unbekannt') {
      await expect(karte.getByText('Schlüssel noch nicht abgeholt')).toHaveCount(0);
      await expect(alex).toContainText(`Anmeldung mit dem SSH-Schlüssel ${FINGERABDRUCK}, sobald die Box ihn abgeholt hat`);
    }
    await nichtAbgeschnitten(block.locator('li'));
    await nichtAbgeschnitten(block.locator('.vp-fw-fall-abzeichen'));
    await expect(karte.getByTestId('fw-karte-verbindung')).toContainText(f.verbindung[1]);
    const aufKarte = karte.locator('li').filter({ hasText: '„Alex (Laptop)“' });
    await expect(aufKarte).toHaveAttribute('data-fall', f.fenster[0]);
    await expect(aufKarte).toContainText(f.satz);
    await nichtAbgeschnitten(karte.getByTestId('fw-karte-verbindung'));
    await nichtAbgeschnitten(karte.getByTestId('fw-karte-verbindung').locator('span').last());
    await nichtAbgeschnitten(karte.locator('.vp-fw-fall-satz'));
    const ueberlaufKarte = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ueberlaufKarte).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`rueckmeldung-${f.fall}-box.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}

test('Fernwartung: nach dem Öffnen ist der Stand erst unbekannt und folgt dann von selbst der Meldung', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/e2e/fernwartung.html');

  await page.goto('/e2e/fernwartung.html?ansicht=box&box=edge-k7m2xq3');
  const frei = page.getByTestId('fw-karte');
  // Die zweite Box war schon verbunden, als der Dienst startete: mindestens seit dann.
  await expect(frei.getByTestId('fw-karte-verbindung')).toContainText('Verbunden mindestens seit');
  await expect(frei.getByTestId('fw-karte-verbindung')).toContainText('(Start des Tunnel-Dienstes)');
  await frei.getByRole('button', { name: 'Fenster öffnen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('steht danach an der Zeile des Fensters, sobald der Tunnel-Dienst es meldet');
  await dialog.getByRole('combobox', { name: /Techniker-Zugang/ }).click();
  await page.getByRole('option', { name: /Alex \(Laptop\)/ }).filter({ hasNotText: 'Zugang gesperrt' }).click();
  await dialog.getByLabel('Grund *').fill('Rückmeldung ansehen');
  await dialog.getByRole('button', { name: 'Fenster öffnen' }).click();
  await expect(dialog).not.toBeVisible();

  // Das Fenster ist jünger als die letzte Meldung: unbekannt, nicht „nicht abgeholt".
  const zeile = frei.locator('[data-testid="fw-anmeldung"][data-box="edge-k7m2xq3"] li');
  await expect(zeile).toHaveAttribute('data-fall', 'unbekannt');
  await expect(zeile).toContainText('Die letzte Meldung des Tunnel-Dienstes nennt dieses Fenster nicht');
  await nichtAbgeschnitten(zeile.locator('.vp-fw-fall-satz'));
  // Ohne Klick: Die Seite holt den Stand von selbst neu, und die nächste Meldung nennt das Fenster.
  await expect(zeile).toHaveAttribute('data-fall', 'bereit', { timeout: 75_000 });
  await expect(zeile).toContainText('Alles bereit');
  expect(errors).toEqual([]);
});

// Mobil-Durchgang vp-adminview-mobile-rework: 390 px ist die Haupt-Breite, 768 px die
// Stichprobe (genau die Lücke, in der eine Tabellen-Spalte am Container vorbei breiter werden
// kann als sie darf - gefunden bei 834 px, Fix in Fernwartung.css), 1440 px die Regressionsprobe.
for (const breite of [390, 768, 1440]) {
  test(`Fernwartung bei ${breite} px: nichts ragt über den Rand, „Protokoll" beginnt zu`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: breite, height: breite < 720 ? 1400 : 1100 });
    await page.goto('/e2e/fernwartung.html');

    const boxen = page.getByTestId('fw-boxen');
    await expect(boxen.locator('tr[data-box]')).not.toHaveCount(0);

    const protokoll = page.getByTestId('fw-protokoll-aufklapp');
    await expect(protokoll).not.toHaveAttribute('open', '');
    await expect(protokoll).toContainText(/\d+ Einträge/);
    await protokoll.locator('summary').click();
    await expect(page.getByTestId('fw-protokoll')).toContainText('Fenster geöffnet');

    const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ueberlauf).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

// Prüfung VOE-276 (schliessen-ueber-zeile, techniker-keiner-gekuerzt): am Telefon bleibt „Schließen" in seiner Zeile,
// „keiner" und die Schlüsselgröße „RSA 3072" in der Techniker-Zeile stehen ganz da.
for (const breite of [360, 390]) {
  test(`Fernwartung bei ${breite} px: „Schließen" liegt in seiner Zeile, „keiner" ist nicht gekürzt`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: 1400 });
    await page.goto('/e2e/fernwartung.html');
    const zeile = page.getByTestId('fw-boxen').locator('tr[data-box]').filter({ has: page.getByRole('button', { name: /schließen/i }) }).first();
    await expect(zeile).toBeVisible();
    const m = await zeile.evaluate((tr) => {
      const knopf = tr.querySelector('.vp-gl-aktion')!.getBoundingClientRect();
      const reihe = tr.getBoundingClientRect();
      return { ueber: knopf.bottom - (reihe.bottom - parseFloat(getComputedStyle(tr).paddingBottom)) };
    });
    expect(m.ueber).toBeLessThanOrEqual(0.5);
    const keiner = page.getByTestId('fw-techniker').locator('b', { hasText: /^keiner$/ }).first();
    await expect(keiner).toBeVisible();
    expect(await keiner.evaluate((b) => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(0);
    const rsa = page.getByTestId('fw-techniker').locator('em', { hasText: /^RSA 3072$/ }).first();
    await expect(rsa).toBeVisible();
    expect(await rsa.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  });
}
