import { expect, test, type Page } from '@playwright/test';

/**
 * Die Links aus den Mails an einen externen Empfänger einer Überwachung (Alerting Scheibe 6, Entscheid 11B):
 * `ExterneEmpfaengerService` baut sie als `VOLTPILOT_VERSAND_BESTAETIGUNG_BASIS_URL +
 * "/#/ueberwachungen/externe-empfaenger/bestaetigen?token=…"` bzw. `…/abbestellen?token=…`. Ein externer Empfänger
 * hat kein Portal-Konto; eine Route hinter der Anmeldung ließe ihn nie bestätigen oder abbestellen.
 *
 * Läuft gegen die ECHTE Schale (`/`, main.tsx) ohne erreichbares Keycloak: die Seiten hängen nicht an der Anmeldung.
 */

function querlauf(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function oeffne(page: Page, breite: number, pfad: string) {
  const fehler: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') fehler.push(msg.text());
  });
  page.on('pageerror', (e) => fehler.push(String(e)));
  await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
  await page.goto(pfad);
  return fehler;
}

for (const breite of [390, 1440] as const) {
  test(`bestätigt erst auf den Knopf und zeigt das Ergebnis ohne Querlauf bei ${breite}px`, async ({ page }) => {
    const angefragt: string[] = [];
    await page.route('**/api/v1/meldungen/externe-empfaenger/bestaetigen*', (route) => {
      angefragt.push(new URL(route.request().url()).searchParams.get('token') ?? '');
      return route.fulfill({ status: 200, body: '' });
    });

    const fehler = await oeffne(page, breite, '/#/ueberwachungen/externe-empfaenger/bestaetigen?token=Vr3xQ9kTz2mLp8sW');
    await expect(page.getByRole('heading', { name: 'Meldungen per E-Mail erhalten?' })).toBeVisible();
    expect(angefragt).toEqual([]);
    expect(await querlauf(page)).toBe(0);

    await page.getByRole('button', { name: 'Ja, Meldungen erhalten' }).click();
    await expect(page.getByRole('heading', { name: 'Bestätigt' })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('In jeder Mail steht ein Link zum Abbestellen.');

    expect(angefragt).toEqual(['Vr3xQ9kTz2mLp8sW']);
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });

  test(`bestellt erst auf den Knopf ab und zeigt das Ergebnis ohne Querlauf bei ${breite}px`, async ({ page }) => {
    const angefragt: string[] = [];
    await page.route('**/api/v1/meldungen/externe-empfaenger/abbestellen*', (route) => {
      angefragt.push(new URL(route.request().url()).searchParams.get('token') ?? '');
      return route.fulfill({ status: 200, body: '' });
    });

    const fehler = await oeffne(page, breite, '/#/ueberwachungen/externe-empfaenger/abbestellen?token=Hn4pW8qZc2xLm7sD');
    await expect(page.getByRole('heading', { name: 'Meldungen abbestellen?' })).toBeVisible();
    expect(angefragt).toEqual([]);

    await page.getByRole('button', { name: 'Abbestellen' }).click();
    await expect(page.getByRole('heading', { name: 'Abbestellt' })).toBeVisible();

    expect(angefragt).toEqual(['Hn4pW8qZc2xLm7sD']);
    expect(await querlauf(page)).toBe(0);
    expect(fehler).toEqual([]);
  });
}

test('ein verbrauchter Bestätigungslink sagt ehrlich, was zu tun ist', async ({ page }) => {
  await page.route('**/api/v1/meldungen/externe-empfaenger/bestaetigen*', (route) =>
    route.fulfill({ status: 410, body: '' }),
  );
  const fehler = await oeffne(page, 390, '/#/ueberwachungen/externe-empfaenger/bestaetigen?token=laengst-verbraucht');
  await page.getByRole('button', { name: 'Ja, Meldungen erhalten' }).click();

  await expect(page.getByRole('heading', { name: 'Link nicht mehr gültig' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('bitten Sie die Person, die Ihre Adresse eingetragen hat');
  expect(await querlauf(page)).toBe(0);
  // Der Browser protokolliert die gewollte 410 selbst als „Failed to load resource“; echte Seitenfehler blieben sichtbar.
  expect(fehler.filter((f) => !f.includes('Failed to load resource'))).toEqual([]);
});

// Derselbe Link im schon offenen Portal (in die Adresszeile desselben Tabs eingefügt) wechselt nur den Hash.
test('der Link wirkt auch im schon offenen Portal (derselbe Tab, nur der Hash wechselt)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/uebersicht');
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(() => {
    window.location.hash = '#/ueberwachungen/externe-empfaenger/abbestellen?token=im-offenen-portal';
  });
  // Nach dem Neuladen liefert der Dev-Server jede Quelldatei neu - mehr Zeit als die 5 s eines Hash-Wechsels.
  await expect(page.getByRole('heading', { name: 'Meldungen abbestellen?' })).toBeVisible({ timeout: 30_000 });
});
