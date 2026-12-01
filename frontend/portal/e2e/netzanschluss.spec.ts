import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import type { Site } from '../src/api';

/**
 * vp-anlage-konzept-n1 Scheibe S3 (E3 = A, Bericht §6.6): die neue Zeile „Netzanschluss" unter
 * „Angaben" bei 390 und 1440 px, auf der echten `TechnikSection` (`meine-anlage.html?fall=ohne`,
 * „Hof Sonnenfeld") - Einspeisegrenze und Anschlussgrenze als EIN Blatt mit zwei Feldern statt
 * zwei getrennten Wegen. Kein horizontaler Überlauf von Seite oder Blatt, keine Bilder mitten in
 * der Einblend-Animation.
 *
 * Mit `S3_BILDER=<Ordner>` legt der Lauf je Zustand ein Bild ab.
 */
const BILDER = process.env.S3_BILDER;
const BREITEN = [390, 1440] as const;

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

const OHNE_STANDORT = {
  stichtag: '2026-10-20',
  standorte: [],
  nichtGezeigt: [],
  nochNichtZugeordnet: { anlagenZahl: 1, anlagen: [{ id: 's-1', name: 'Hof Sonnenfeld' }] },
};

/** Verdrahtet die Cloud: GET liefert den heutigen Stand, PUT antwortet wie der Server und merkt sich den Body. */
async function verdrahte(page: Page, startGridLimitKw: number | null, startMaxFeedInKw: number | null) {
  const gesendetSite: Record<string, unknown>[] = [];
  const gesendetFrame: Record<string, unknown>[] = [];
  let site: Site | null = null;
  let gridLimitKw = startGridLimitKw;
  await page.route((url) => url.hostname !== '127.0.0.1', (r) => r.abort());
  await page.route('**/api/v1/**', (r) => r.fulfill(json({}, 404)));
  await page.route('**/api/v1/sites/*/assets', (r) => r.fulfill(json([])));
  await page.route('**/api/v1/standorte', (r) => r.fulfill(json(OHNE_STANDORT)));
  // Review 2 zu PR #2067, Punkt 6: ohne diese Antwort ging der echte `api.ts`-Aufruf ins Leere und
  // die Zeile "Einspeisung" zeigte "nicht geladen" im Hintergrund der Netzanschluss-Bilder.
  await page.route('**/api/v1/sites/*/einspeiseverguetung', (r) => r.fulfill(json({
    zustand: 'ohne_angabe', wirksamCtKwh: null, angegebenCtKwh: null,
    inbetriebnahmeAbSolarspitzengesetz: null, hergeleitetCtKwh: null, hergeleitetGenaehert: false,
    inbetriebnahme: null, leistungKwp: null, eegEndeAm: null, ohneVerguetungBeiNegativpreis: false,
    anzulegenderWertCtKwh: null, einheiten: [],
  })));
  await page.route('**/api/v1/sites/*/charging-config', async (r: Route) => {
    return r.fulfill(json({ gridLimitKw, priorityChargePointIds: [] }));
  });
  await page.route('**/api/v1/sites/*/charging-frame', async (r: Route) => {
    const body = r.request().postDataJSON() as { gridLimitKw: number };
    gesendetFrame.push(body);
    gridLimitKw = body.gridLimitKw;
    return r.fulfill(json({ gridLimitKw, priorityChargePointIds: [] }));
  });
  await page.route('**/api/v1/sites/*', async (r: Route) => {
    if (r.request().method() !== 'PUT') return r.fallback();
    const body = r.request().postDataJSON() as Record<string, unknown>;
    gesendetSite.push(body);
    site = { ...(site as Site), ...body, maxFeedInKw: (body.maxFeedInKw as number | null) ?? null };
    return r.fulfill(json(site));
  });
  return { gesendetSite, gesendetFrame, setMaxFeedInKw: (v: number | null) => { startMaxFeedInKw = v; } };
}

async function oeffne(page: Page, breite: number) {
  await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
  await page.goto('/e2e/meine-anlage.html?fall=ohne');
  await expect(page.locator('#technik-anlage')).toBeVisible();
}

async function wartenAufRuhe(page: Page) {
  if (await page.locator('.vp-modal').count()) {
    await expect(page.locator('.vp-modal').last()).toHaveCSS('opacity', '1');
  }
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'));
}

async function ohneUeberlauf(page: Page, breite: number, name: string) {
  await wartenAufRuhe(page);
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
}

for (const breite of BREITEN) {
  test(`Netzanschluss: Bezug und Einspeisung höchstens in EINEM Blatt (${breite})`, async ({ page }, info) => {
    const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
    test.skip(!passend, 'je Breite nur die passende Maschine');
    await verdrahte(page, 22, null);
    await oeffne(page, breite);
    const zeile = page.getByRole('button', { name: /^Netzanschluss/ });
    await expect(zeile).toContainText('Bezug 22,0 kW');
    await expect(zeile).toContainText('Einspeisung ohne Grenze');
    await zeile.click();
    const blatt = page.getByRole('dialog', { name: 'Netzanschluss' });
    await expect(blatt).toBeVisible();
    await ohneUeberlauf(page, breite, 's3-netzanschluss-blatt');

    await blatt.locator('summary', { hasText: 'Details' }).click();
    await expect(blatt.getByText(/Einspeisung höchstens ist optional/)).toBeVisible();
    // Review 1, Punkt 7d: die echten, hergeleiteten Fakten dieser Anlage (`protectionItems`,
    // dieselbe Ableitung wie auf der Steuerung) statt drei allgemeiner Sätze.
    await expect(blatt.getByText(/§ 14a EnWG/)).toBeVisible();
    await ohneUeberlauf(page, breite, 's3-netzanschluss-details');
  });

  test(`Netzanschluss speichert beide Felder über ihre je eigene Route (${breite})`, async ({ page }, info) => {
    const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
    test.skip(!passend, 'je Breite nur die passende Maschine');
    const { gesendetSite, gesendetFrame } = await verdrahte(page, 22, null);
    await oeffne(page, breite);
    await page.getByRole('button', { name: /^Netzanschluss/ }).click();
    const blatt = page.getByRole('dialog', { name: 'Netzanschluss' });
    await blatt.getByLabel('Bezug höchstens (kW)').fill('30');
    await blatt.getByLabel('Einspeisung höchstens (kW)').fill('75');
    await blatt.getByRole('button', { name: /Speichern/ }).click();
    await expect(blatt).toBeHidden();
    expect(gesendetFrame).toEqual([{ gridLimitKw: 30 }]);
    expect(gesendetSite[0]).toMatchObject({ maxFeedInKw: 75 });
    // "Bezug" ist eigener State der Section (`gridLimitKw`, `onNetzanschlussSaved`) und zieht sofort
    // nach; "Einspeisung" kommt über die volle Site zurück, die diese schlanke Bühne (anders als eine
    // echte Anlagenseite) nicht erneut lädt - ihr korrekter Wert ist oben schon über `gesendetSite` belegt.
    const zeile = page.getByRole('button', { name: /^Netzanschluss/ });
    await expect(zeile).toContainText('Bezug 30,0 kW');
  });

  // Review 1, Punkt 7a: wer den Bezug noch nicht kennt, aber schon die Einspeisung, muss trotzdem
  // speichern können - leer lassen bleibt "noch nicht hinterlegt", kein Fehler.
  test(`Netzanschluss: "Bezug höchstens" bleibt leer lassbar - wer nur die Einspeisung kennt, speichert trotzdem (${breite})`, async ({ page }, info) => {
    const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
    test.skip(!passend, 'je Breite nur die passende Maschine');
    const { gesendetFrame, gesendetSite } = await verdrahte(page, null, null);
    await oeffne(page, breite);
    const zeile = page.getByRole('button', { name: /^Netzanschluss/ });
    await expect(zeile).toContainText('Bezug noch nicht hinterlegt');
    await zeile.click();
    const blatt = page.getByRole('dialog', { name: 'Netzanschluss' });
    await expect(blatt.getByLabel('Bezug höchstens (kW)')).toHaveValue('');
    await blatt.getByLabel('Einspeisung höchstens (kW)').fill('75');
    await blatt.getByRole('button', { name: /Speichern/ }).click();
    await expect(blatt).toBeHidden();
    expect(gesendetFrame).toEqual([]);
    expect(gesendetSite[0]).toMatchObject({ maxFeedInKw: 75 });
    await expect(zeile).toContainText('Bezug noch nicht hinterlegt');
  });

  test(`Netzanschluss: ein ungültiger Bezug (kein Freilassen) bleibt ein Fehler (${breite})`, async ({ page }, info) => {
    const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
    test.skip(!passend, 'je Breite nur die passende Maschine');
    const { gesendetFrame, gesendetSite } = await verdrahte(page, 22, null);
    await oeffne(page, breite);
    await page.getByRole('button', { name: /^Netzanschluss/ }).click();
    const blatt = page.getByRole('dialog', { name: 'Netzanschluss' });
    await blatt.getByLabel('Bezug höchstens (kW)').fill('abc');
    await blatt.getByRole('button', { name: /Speichern/ }).click();
    await expect(blatt.getByText(/Bezug höchstens als Zahl in kW/)).toBeVisible();
    await expect(blatt).toBeVisible();
    expect(gesendetFrame).toEqual([]);
    expect(gesendetSite).toEqual([]);
  });
}
