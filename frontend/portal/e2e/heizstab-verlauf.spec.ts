import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Die Karte „Verlauf" auf der Geräteseite eines Heizstabs (Bühne `heizstab-geraet.html`, Konzept VOE-257,
 * Variante B „Phasenspuren"): Kopfzahl, eine Spur je Phase, Ablesung mit Ein- und Aus-Grund bei Zeigen und Tippen,
 * 7 Tage als Heizkalender, Pfeile. Die Bühne liefert die fiktive Woche 16. bis 22. Dezember; die Uhr steht auf dem
 * 22. Dezember, 13:10 Berlin. Geprüft werden Inhalt, Geometrie und Bedienung bei 375 und 1440 px, kein Pixelvergleich.
 *
 * Bilder nur auf Wunsch (`HEIZSTAB_BILDER=<Ordner>`), nie ins Repository.
 */
const BILDER = process.env.HEIZSTAB_BILDER;

test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });

async function oeffne(page: Page, breite: number, abfrage = 'fall=heizt') {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  await page.clock.setFixedTime(new Date('2026-12-22T12:10:00Z'));
  await page.setViewportSize({ width: breite, height: breite < 720 ? 812 : 900 });
  await page.goto(`/e2e/heizstab-geraet.html?${abfrage}`);
  await expect(page.getByTestId('baustein-steuerung')).toBeVisible({ timeout: 20_000 });
  return fehler;
}

async function ohneUeberlauf(page: Page) {
  const m = await page.evaluate(() => {
    const breite = document.documentElement.clientWidth;
    const draussen = [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (r.right > breite + 1 || r.left < -1);
      })
      .map((el) => `${el.tagName}.${el.className}`)
      .slice(0, 5);
    return { dokument: document.documentElement.scrollWidth - breite, draussen };
  });
  expect(m.dokument).toBeLessThanOrEqual(0);
  expect(m.draussen).toEqual([]);
}

async function bild(page: Page, name: string, breite: number, karte = false) {
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  const ziel = join(BILDER, `${name}-${breite}.png`);
  if (karte) await page.getByTestId('baustein-heute').screenshot({ path: ziel, animations: 'disabled' });
  else await page.screenshot({ path: ziel, fullPage: true, animations: 'disabled' });
}

/** Ein Punkt auf der Spur: `anteil` 0..1 der Breite. */
async function aufSpur(page: Page, phase: number, anteil: number) {
  const spur = page.getByTestId(`verlauf-spur-l${phase}`);
  const box = (await spur.boundingBox())!;
  return { spur, position: { x: box.width * anteil, y: box.height / 2 } };
}

for (const breite of [375, 1440] as const) {
  test.describe(`Verlauf-Karte eines Heizstabs (${breite})`, () => {
    test.beforeEach(({}, info) => {
      const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
      test.skip(!passend, 'je Breite nur die passende Maschine');
    });

    test('Tag: Kopfzahl, drei Spuren mit Dauer, Legende und Ereignisse an der Stelle des leeren „Heute"', async ({ page }) => {
      const fehler = await oeffne(page, breite);
      const heute = page.getByTestId('baustein-heute');
      await expect(heute.getByRole('heading', { name: 'Verlauf' })).toBeVisible();
      await expect(heute.getByRole('button', { name: 'Tag', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(heute.getByTestId('verlauf-fenster')).toHaveText('Heute, Di 22. Dez.');
      await expect(heute.getByTestId('verlauf-kopfzahl')).toHaveText('3 h 03 min geheizt');
      await expect(heute.getByTestId('verlauf-satz')).toHaveText(/≈ 11,7\s*kWh angenommen, davon 7,2\s*kWh aus Überschuss/);
      for (const [phase, dauer] of [[1, '3:03 h'], [2, '2:04 h'], [3, '0:45 h']] as const) {
        await expect(heute.getByTestId(`verlauf-spur-l${phase}`).locator('xpath=..')).toContainText(`L${phase}`);
        await expect(heute.getByTestId(`verlauf-spur-l${phase}`).locator('xpath=../*[last()]')).toHaveText(dauer);
      }
      const legende = heute.getByRole('list', { name: 'Legende' });
      await expect(legende).toContainText('Sonnenüberschuss');
      await expect(legende).toContainText('Von Hand');
      await expect(legende).toContainText('Keine Daten');
      await expect(heute.getByTestId('verlauf-ereignisse').getByRole('listitem')).toHaveText([
        /03:12.*29 min ohne Daten · Box offline/,
        /06:15.*Von Hand: alle Phasen an/,
        /07:00.*Zurück zu Smart/,
      ]);
      // Platz: am Rechner links unter „Jetzt", am Telefon nach der Steuerung.
      const h = (await heute.boundingBox())!;
      const st = (await page.getByTestId('baustein-steuerung').boundingBox())!;
      if (breite >= 720) {
        expect(h.x).toBeLessThan(st.x);
        const jetzt = (await page.getByTestId('baustein-status').boundingBox())!;
        expect(h.y).toBeGreaterThanOrEqual(jetzt.y + jetzt.height - 1);
      } else {
        expect(h.y).toBeGreaterThanOrEqual(st.y + st.height - 1);
      }
      await ohneUeberlauf(page);
      await bild(page, 'v-tag', breite);
      await bild(page, 'v-tag-karte', breite, true);
      expect(fehler).toEqual([]);
    });

    test('Ablesung: Zeigen (Rechner) und Tippen (Telefon) nennen Ein: und Aus: Grund; zwischen Läufen „Aus"; in der Lücke „keine Daten"', async ({ page }) => {
      await oeffne(page, breite);
      const ablesung = page.getByTestId('verlauf-ablesung');
      const lesen = async (phase: number, anteil: number) => {
        const { spur, position } = await aufSpur(page, phase, anteil);
        if (breite < 720) await spur.tap({ position });
        else await spur.hover({ position });
      };
      // L2 um 12:00 (Tagesmitte): 11:40-12:20 mit L1 + L2.
      await lesen(2, 12 / 24);
      await expect(ablesung).toContainText('11:40–12:20 · 40 min');
      await expect(ablesung).toContainText(/L1 \+ L2 an · 4,0\s*kW angenommen/);
      await expect(ablesung).toContainText('Ein: Überschuss reichte für 2 Phasen');
      await expect(ablesung).toContainText('Aus: Netzbezug · eine Phase zurück');
      await bild(page, 'v-ablesung', breite);
      // L2 um 12:25: bestätigt aus, mit dem Grund des Laufs davor.
      await lesen(2, (12 * 60 + 25) / 1440);
      await expect(ablesung).toContainText('Aus seit 12:20');
      await expect(ablesung).toContainText('Aus: Netzbezug · eine Phase zurück');
      // Die Lücke um 03:20 gilt für jede Spur und heißt „keine Daten", nie „aus".
      await lesen(3, (3 * 60 + 20) / 1440);
      await expect(ablesung).toContainText('03:12–03:41 · 29 min');
      await expect(ablesung).toContainText('Keine Daten · Box offline');
      await expect(ablesung).not.toContainText(/\baus\b/i);
      // Die Von-Hand-Zeile: Grund Hand, Ende „Zurück zu Smart".
      await lesen(3, (6 * 60 + 40) / 1440);
      await expect(ablesung).toContainText('Ein: Von Hand eingeschaltet');
      await expect(ablesung).toContainText('Aus: Zurück zu Smart');
      // Nach „jetzt" gibt es nichts zu lesen.
      await lesen(1, 20 / 24);
      await expect(ablesung).toHaveCount(0);
      await ohneUeberlauf(page);
    });

    test('Die ganze Spur ist Trefferfläche: ein Tipp einige Pixel neben dem schmalen Lauf trifft ihn', async ({ page }) => {
      await oeffne(page, breite);
      const spur = page.getByTestId('verlauf-spur-l3');
      const w = (await spur.boundingBox())!.width;
      // Der Handlauf 06:15-07:00 beginnt bei 26 % des Tages; 6 px davor liegt auf der Spur, nicht auf dem Lauf.
      const vor = { x: w * (6 * 60 + 15) / 1440 - 6, y: 10 };
      if (breite < 720) await spur.tap({ position: vor });
      else await spur.hover({ position: vor });
      await expect(page.getByTestId('verlauf-ablesung')).toContainText('06:15–07:00 · 45 min');
    });

    test('Pfeiltasten gehen auf der Spur von Lauf zu Lauf und lesen vor', async ({ page }) => {
      test.skip(breite < 720, 'Tastatur nur am Rechner');
      await oeffne(page, breite);
      const spur = page.getByTestId('verlauf-spur-l1');
      await spur.focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId('verlauf-ablesung')).toContainText('03:12–03:41');
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId('verlauf-ablesung')).toContainText('06:15–07:00');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('verlauf-ablesung')).toHaveCount(0);
    });

    test('7 Tage: Heizkalender mit einer Zeile je Tag; ein Tipp auf Montag öffnet den Tag', async ({ page }) => {
      await oeffne(page, breite);
      const heute = page.getByTestId('baustein-heute');
      await heute.getByRole('button', { name: '7 Tage', exact: true }).click();
      await expect(heute.getByTestId('verlauf-fenster')).toHaveText('16.–22. Dez.');
      await expect(heute.getByTestId('verlauf-kopfzahl')).toHaveText('13 h 58 min geheizt');
      const kalender = heute.getByTestId('verlauf-kalender');
      await expect(kalender.getByRole('button')).toHaveCount(7);
      const erwartet: [string, string][] = [
        ['Mi 16.', '1:55 h'], ['Do 17.', '–'], ['Fr 18.', '2:50 h'], ['Sa 19.', '1:55 h'], ['So 20.', '0:30 h'],
        ['Mo 21.', '3:45 h'], ['Di 22.', '3:03 h'],
      ];
      for (const [i, [tag, dauer]] of erwartet.entries()) {
        const zeile = kalender.getByRole('button').nth(i);
        await expect(zeile).toContainText(tag);
        await expect(zeile).toContainText(dauer);
      }
      // Donnerstag: kein Lauf und keine Lücke - die Box war online, es gab nur keine Sonne.
      await expect(heute.getByTestId('verlauf-tag-2026-12-17').locator('.vp-vl-lauf, .vp-vl-luecke')).toHaveCount(0);
      await ohneUeberlauf(page);
      await bild(page, 'v-woche', breite);
      await heute.getByTestId('verlauf-tag-2026-12-21').click();
      await expect(heute.getByTestId('verlauf-fenster')).toHaveText('Mo 21. Dez.');
      await expect(heute.getByTestId('verlauf-kopfzahl')).toHaveText('3 h 45 min geheizt');
      await expect(heute.getByRole('button', { name: 'Tag', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await bild(page, 'v-montag', breite);
    });

    test('Pfeile: zurück auf gestern, vor auf heute; heute hat kein „vor"; die Route bekommt den Berliner Tag', async ({ page }) => {
      await oeffne(page, breite);
      const heute = page.getByTestId('baustein-heute');
      await expect(heute.getByRole('button', { name: 'Einen Tag vor' })).toBeDisabled();
      await heute.getByRole('button', { name: 'Einen Tag zurück' }).click();
      await expect(heute.getByTestId('verlauf-fenster')).toHaveText('Mo 21. Dez.');
      await expect(heute.getByTestId('verlauf-satz')).toContainText('angenommen');
      await heute.getByRole('button', { name: 'Einen Tag vor' }).click();
      await expect(heute.getByTestId('verlauf-fenster')).toHaveText('Heute, Di 22. Dez.');
      const fragen = await page.evaluate(() => (window as unknown as { __gesendet: { verlauf: unknown[] } }).__gesendet.verlauf);
      expect(fragen).toEqual(expect.arrayContaining([
        { tag: null, tage: 1 }, { tag: '2026-12-21', tage: 1 },
      ]));
    });

    test('fällt die Route aus, sagt die Karte es und bietet „Erneut versuchen"; der Rest der Seite bleibt', async ({ page }) => {
      await oeffne(page, breite, 'fall=heizt&verlauf=fehler');
      const heute = page.getByTestId('baustein-heute');
      await expect(heute.getByTestId('verlauf-fehler')).toContainText('Der Verlauf lässt sich gerade nicht laden.');
      await expect(heute.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
      await expect(page.getByTestId('heizstab-karte')).toBeVisible();
      await bild(page, 'v-fehler', breite, true);
    });

    test('Ein nur gemessener Heizstab zeigt keinen Verlauf und nichts über Steuern', async ({ page }) => {
      await oeffne(page, breite, 'fall=gemessen').catch(() => undefined);
      await expect(page.getByTestId('heizstab-verlauf')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Verlauf', exact: true })).toHaveCount(0);
    });
  });
}
