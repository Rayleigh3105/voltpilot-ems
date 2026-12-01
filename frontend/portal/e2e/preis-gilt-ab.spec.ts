import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import type { StandorteAmStichtag } from '../src/api';

/**
 * „Gilt ab …“ beim Stromtarif (vp-tarif-ab-tag, Zeile seit vp-anlage-s4, Bericht
 * vp-anlage-konzept-n1 §6.6): die echte Einstellungsseite gegen eine gemockte
 * Cloud. Der ERSTE Wert (`?fall=ohne`) fragt nichts - keine Zeile. Ab dem
 * ZWEITEN Wert (`?fall=mit-tarif`) steht eine Zeile „Gilt ab heute · ändern“;
 * ein Tipp öffnet drei Antworten - Ab heute, Ab einem Tag (auch in der
 * Zukunft, über den Kalender), Schon immer (Berichtigung von Anfang an) - und
 * der Satz darunter sagt jeweils, was mit den Erlösen geschieht.
 *
 * Mit `PREIS_GILT_AB_BILDER=<Ordner>` legt der Lauf je Breite Bilder ab.
 */
const BILDER = process.env.PREIS_GILT_AB_BILDER;
const BREITEN = [375, 1440] as const;
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

const OHNE_STANDORT: StandorteAmStichtag = {
  stichtag: '2026-10-20',
  standorte: [],
  nichtGezeigt: [],
  nochNichtZugeordnet: { anlagenZahl: 1, anlagen: [{ id: 's-1', name: 'Hof Sonnenfeld' }] },
};

function berlinTag(d: Date): string {
  return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
}

async function verdrahte(page: Page) {
  const gesendet: { pfad: string; body: Record<string, unknown> }[] = [];
  await page.route((url) => url.hostname !== '127.0.0.1', (r) => r.abort());
  await page.route('**/api/v1/**', (r) => r.fulfill(json({}, 404)));
  await page.route('**/api/v1/sites/*/assets', (r) => r.fulfill(json([])));
  await page.route('**/api/v1/standorte', (r) => r.fulfill(json(OHNE_STANDORT)));
  // Review 2 zu PR #2067, Punkt 6: ohne diese Antwort ging der echte `api.ts`-Aufruf ins Leere und
  // die Zeile "Einspeisung" zeigte "nicht geladen" im Hintergrund der Strompreis-Bilder.
  await page.route('**/api/v1/sites/*/einspeiseverguetung', (r) => r.fulfill(json({
    zustand: 'ohne_angabe', wirksamCtKwh: null, angegebenCtKwh: null,
    inbetriebnahmeAbSolarspitzengesetz: null, hergeleitetCtKwh: null, hergeleitetGenaehert: false,
    inbetriebnahme: null, leistungKwp: null, eegEndeAm: null, ohneVerguetungBeiNegativpreis: false,
    anzulegenderWertCtKwh: null, einheiten: [],
  })));
  await page.route('**/api/v1/sites/s-1', async (r: Route) => {
    if (r.request().method() !== 'PUT') return r.fallback();
    const body = r.request().postDataJSON() as Record<string, unknown>;
    gesendet.push({ pfad: 'site', body });
    return r.fulfill(json({ id: 's-1', ...body }));
  });
  return gesendet;
}

async function ohneUeberlauf(page: Page, breite: number, name: string) {
  await expect(page.locator('.vp-modal').last()).toHaveCSS('opacity', '1');
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'));
  const m = await page.evaluate((b) => {
    const draussen = [...document.querySelectorAll('.vp-main *, .vp-modal *')]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.right > b + 0.5 || r.left < -0.5))
      .map(({ el }) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className)}`);
    const koerper = [...document.querySelectorAll('.vp-modal .dbody')] as HTMLElement[];
    return {
      seite: document.documentElement.scrollWidth - window.innerWidth,
      dialog: koerper.length ? Math.max(...koerper.map((k) => k.scrollWidth - k.clientWidth)) : 0,
      draussen,
    };
  }, breite);
  expect(m.seite, `${name} ${breite}: Seite`).toBe(0);
  expect(m.dialog, `${name} ${breite}: Blatt`).toBe(0);
  expect(m.draussen, `${name} ${breite}: Elemente`).toEqual([]);
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  await page.screenshot({ path: join(BILDER, `${name}-${breite}.png`) });
  const feld = page.getByTestId('preis-gilt-ab');
  await feld.scrollIntoViewIfNeeded();
  await page.locator('.vp-modal .dbody').last().screenshot({ path: join(BILDER, `${name}-${breite}-blatt.png`) });
}

test.describe('Stromtarif: Gilt ab', () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'eine Bühne, zwei Breiten');
  });

  test('der erste Wert fragt nichts - keine Zeile', async ({ page }) => {
    await verdrahte(page);
    await page.goto('/e2e/meine-anlage.html?fall=ohne');
    await expect(page.locator('#technik-anlage')).toBeVisible();
    await page.locator('#technik-anlage').getByRole('button', { name: /Strompreis/ }).first().click();
    const blatt = page.getByRole('dialog', { name: 'Strompreis' });
    await expect(blatt.getByRole('button', { name: 'Fester Preis' })).toBeVisible();
    await expect(blatt.getByRole('button', { name: 'Dynamisch' })).toBeVisible();
    await expect(blatt.getByTestId('preis-gilt-ab')).toHaveCount(0);
  });

  for (const breite of BREITEN) {
    test(`ab dem zweiten Wert: heute, ein künftiger Tag, dann schon immer - ${breite} px`, async ({ page }) => {
      const gesendet = await verdrahte(page);
      await page.setViewportSize({ width: breite, height: breite < 720 ? 812 : 900 });
      await page.goto('/e2e/meine-anlage.html?fall=mit-tarif');
      await expect(page.locator('#technik-anlage')).toBeVisible();

      await page.locator('#technik-anlage').getByRole('button', { name: /Strompreis/ }).first().click();
      const blatt = page.getByRole('dialog', { name: 'Strompreis' });
      const feld = blatt.getByTestId('preis-gilt-ab');
      await expect(feld).toContainText('Gilt ab heute');
      await expect(feld).toContainText('Ab heute. Die Erlöse der Tage davor bleiben, wie sie waren.');
      await expect(blatt).toContainText('Bisher 30,0 ct/kWh.');

      await blatt.getByLabel('Was zahlen Sie je kWh?').fill('32,5');
      await ohneUeberlauf(page, breite, 'tarif-ab-heute');

      // Ein Tipp auf „ändern“ öffnet die drei Antworten.
      await feld.getByRole('button', { name: 'ändern' }).click();
      await expect(feld.getByRole('radio', { name: 'Ab heute' })).toBeChecked();

      // Ab einem Tag - über den Kalender, auch in der Zukunft (vp-anlage-s4).
      const jetzt = new Date();
      const kuenftig = berlinTag(new Date(jetzt.getTime() + 5 * 86_400_000));
      await feld.getByRole('radio', { name: /Ab einem Tag/ }).click();
      await feld.getByRole('combobox', { name: /Ab welchem Tag/ }).click();
      const kalender = page.getByRole('grid', { name: /Ab welchem Tag/ });
      await expect(kalender).toBeVisible();
      const heute = berlinTag(jetzt);
      if (kuenftig.slice(0, 7) !== heute.slice(0, 7) && !(await kalender.locator(`[data-iso="${kuenftig}"]`).count())) {
        await page.getByRole('button', { name: 'Nächster Monat' }).click();
      }
      await kalender.locator(`[data-iso="${kuenftig}"]`).first().click();
      const [j, mo, t] = kuenftig.split('-');
      await expect(feld).toContainText(`Ab dem ${t}.${mo}.${j}. Bis dahin gilt der bisherige Wert.`);
      await ohneUeberlauf(page, breite, 'tarif-ab-tag');

      // „Schon immer“ berichtigt von Anfang an.
      await feld.getByRole('radio', { name: /Schon immer/ }).click();
      await expect(feld).toContainText('Alle bisherigen Erlöse werden mit dem neuen Wert neu berechnet.');
      await ohneUeberlauf(page, breite, 'tarif-schon-immer');
      await feld.getByRole('radio', { name: 'Ab heute' }).click();

      await blatt.getByRole('button', { name: 'Speichern' }).click();
      await expect(blatt).toBeHidden();
      expect(gesendet).toEqual([
        {
          pfad: 'site',
          body: expect.objectContaining({ tarifArt: 'fest', tarifParamCtKwh: 32.5, tarifGueltigAb: heute }),
        },
      ]);
    });
  }
});
