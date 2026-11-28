import { expect, test, type Page } from '@playwright/test';

/**
 * vp-anlage-konzept-n1 E6 (Scheibe S6): „Anlage löschen" meldet eine zugeordnete Box selbst ab -
 * kein Umweg mehr über „Entfernen Sie die Box zuerst im Aufbau". Bühne ist `anlage-technik.html`
 * (die echte Seite im Inhaltsrahmen der Schale, `?box=1` fügt eine zugeordnete Box hinzu); die
 * Cloud ist per `page.route` verdrahtet.
 */

const SITE_ID = '00000000-0000-0000-0000-00000000a001';
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function verdrahte(page: Page, deleteStatus: 200 | 409 = 200) {
  const geloescht: string[] = [];
  // Playwright prüft ZULETZT registrierte Routen ZUERST - der Auffänger muss also vor den
  // spezifischen Routen stehen, sonst gewinnt er immer (dasselbe Muster wie anlage-technik-solaranlage.spec.ts).
  await page.route('**/api/v1/**', (r) => r.fulfill(json({})));
  await page.route('**/api/v1/funktionen', (r) => r.fulfill(json({ standorte: [] })));
  await page.route(`**/api/v1/sites/${SITE_ID}/anlagensteuerungen`, (r) => r.fulfill(json({ steuerungen: [] })));
  await page.route(`**/api/v1/sites/${SITE_ID}/register-einheiten`, (r) => r.fulfill(json([])));
  await page.route(`**/api/v1/sites/${SITE_ID}/assets`, (r) => r.fulfill(json([])));
  await page.route(`**/api/v1/sites/${SITE_ID}/einspeiseverguetung`, (r) =>
    r.fulfill(json({ zustand: 'ohne_angabe', wirksamCtKwh: null, angegebenCtKwh: null, inbetriebnahmeAbSolarspitzengesetz: null, hergeleitetCtKwh: null, hergeleitetGenaehert: false, inbetriebnahme: null, leistungKwp: null, eegEndeAm: null, ohneVerguetungBeiNegativpreis: false, anzulegenderWertCtKwh: null })),
  );
  // Die Folgenliste nennt die Box (deviceCount) - derselbe Abruf, den der Server für den echten
  // Dialog liefert (SiteDeletionPreviewDto).
  await page.route(`**/api/v1/sites/${SITE_ID}/deletion-preview`, (r) =>
    r.fulfill(json({
      deviceCount: 1, telemetryCount: 0, telemetryFrom: null, telemetryTo: null,
      forecastCount: 0, scheduleCount: 0, weatherCount: 0,
    })),
  );
  await page.route(`**/api/v1/sites/${SITE_ID}`, (r) => {
    if (r.request().method() !== 'DELETE') return r.fallback();
    geloescht.push(r.request().url());
    if (deleteStatus === 409) {
      return r.fulfill(json({
        message: 'Der Standort hat noch 1 Gerät(e), die Daten liefern. Bitte entfernen Sie diese Geräte zuerst.',
      }, 409));
    }
    return r.fulfill({ status: 204 });
  });
  return geloescht;
}

test.describe('Anlage löschen meldet eine zugeordnete Box selbst ab (E6)', () => {
  test('nennt die Box in der Folgenliste, Name tippen schaltet frei, dann DELETE', async ({ page }) => {
    const geloescht = await verdrahte(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/e2e/anlage-technik.html?anlage=${SITE_ID}&box=1`);

    await page.getByRole('button', { name: /^Anlage löschen/ }).click();
    const blatt = page.getByRole('dialog');
    await expect(blatt).toBeVisible();
    // Das DangerZone-Muster: erst der leise Knopf, dann die Folgenliste.
    await blatt.getByRole('button', { name: 'Anlage löschen' }).click();

    await expect(blatt.getByText('Alle Werte, Preise und Geräte der Anlage „Hof Sonnenfeld" werden gelöscht.')).toBeVisible();
    await expect(blatt.getByText('Die VoltPilot-Box wird abgemeldet und ist wieder frei.')).toBeVisible();
    await expect(blatt.getByText('Ihr Konto bleibt.')).toBeVisible();

    const bestaetigen = blatt.getByRole('button', { name: 'Endgültig löschen' });
    await expect(bestaetigen).toBeDisabled();
    // Nur hier wird getippt, weil nichts zurückkommt (Bildschirm e18).
    await blatt.getByLabel(/Zur Bestätigung/).fill('Hof Sonnenfeld');
    await expect(bestaetigen).toBeEnabled();
    await bestaetigen.click();

    await expect.poll(() => geloescht.length).toBe(1);
  });

  test('eine noch lesende Datenquelle bleibt 409, ohne die Box als Grund zu nennen', async ({ page }) => {
    await verdrahte(page, 409);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/e2e/anlage-technik.html?anlage=${SITE_ID}&box=1`);

    await page.getByRole('button', { name: /^Anlage löschen/ }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByRole('button', { name: 'Anlage löschen' }).click();
    await blatt.getByLabel(/Zur Bestätigung/).fill('Hof Sonnenfeld');
    await blatt.getByRole('button', { name: 'Endgültig löschen' }).click();

    await expect(blatt.getByText(/Bitte entfernen Sie diese Geräte zuerst/)).toBeVisible();
    await expect(blatt.getByText(/Entfernen Sie die Box zuerst/)).toHaveCount(0);
  });
});
