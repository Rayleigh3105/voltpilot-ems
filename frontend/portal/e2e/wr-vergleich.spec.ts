import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * VOE-280 Teil grossanlage-vergleich: die Karte „Wechselrichter im Vergleich · 14 Tage“ in Verlauf › Energie und die
 * Sortierung „Schlechteste Erwartung zuerst“ in der Unternehmens-Übersicht - echtes Portal auf gestellten Antworten
 * (`e2e/anlagen-check-fixtures.ts`), bei 1440 und 375 px: Inhalt, Antippen, kein Überlauf, Konsole sauber.
 * Mit `WR_BILDER=<Ordner>` legt der Lauf je Fall ein Bild ab.
 */
test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop-chromium', 'Breiten werden hier selbst gesetzt'));

const BILDER = process.env.WR_BILDER;
const BREITEN = [1440, 375] as const;
const NB = /[\u00a0\u202f]/g;
const UHR = '2026-06-15T09:00:00Z';
const VERLAUF = (q: string) => `/e2e/unterverteilung.html?solar=gut&einheiten=wr&${q}#/anlage/help-site/messwerte`;

async function oeffnen(page: Page, breite: number, pfad: string, warte: string) {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
  await page.setViewportSize({ width: breite, height: breite === 1440 ? 900 : 812 });
  await page.clock.setFixedTime(new Date(UHR));
  await page.goto(pfad);
  await page.locator(warte).first().waitFor();
  return fehler;
}

const ueberlauf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function bild(page: Page, name: string, ziel?: string) {
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  const pfad = join(BILDER, `${name}.png`);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  // Die feste Kopfleiste des Portals deckt am Telefon sonst den Rand einer Elementaufnahme: Seite ganz, dann zuschneiden.
  if (ziel) {
    const box = await page.locator(ziel).first().boundingBox();
    if (!box) throw new Error(`${ziel} hat keine Fläche`);
    // Feste und klebende Leisten (Kopf, Tab-Leiste unten) würden in der Ganzseitenaufnahme mitten im Bild stehen.
    await page.evaluate((z) => {
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        if (el.closest(z)) continue;
        const pos = getComputedStyle(el).position;
        if ((pos === 'fixed' || pos === 'sticky') && !el.contains(document.querySelector(z))) el.style.visibility = 'hidden';
      }
    }, ziel);
    const oben = await page.evaluate(() => window.scrollY);
    await page.screenshot({ path: pfad, fullPage: true, clip: { x: box.x, y: box.y + oben, width: box.width, height: box.height } });
  } else await page.screenshot({ path: pfad, fullPage: true });
}

test.describe('Karte „Wechselrichter im Vergleich“', () => {
  for (const breite of BREITEN) {
    test(`zwölf Zeilen, vierzehn Tage, Schraffur, Lücke, Satz mit Link (${breite} px)`, async ({ page }) => {
      const fehler = await oeffnen(page, breite, VERLAUF('wr=viele'), '.vp-wrv');
      const karte = page.locator('.vp-wrv');
      await karte.scrollIntoViewIfNeeded();
      await expect(karte.locator('h2')).toContainText('Wechselrichter im Vergleich · 14 Tage');
      await expect(karte.locator('.vp-wrv-zeile:not(.vp-wrv-achse)')).toHaveCount(12);
      await expect(karte.locator('.vp-wrv-gitter .vp-wrv-zelle')).toHaveCount(12 * 14);
      await expect(karte.locator('.vp-wrv-gitter .a-abgeregelt')).toHaveCount(12);
      await expect(karte.locator('.vp-wrv-gitter .a-luecke')).toHaveCount(1);
      // WR 07: seit dem 9. Tag weniger, am Zeilenende 87 %; WR 03 und WR 07 stehen als auffällig.
      const wr07 = karte.locator('.vp-wrv-zeile', { hasText: 'WR 07' }).first();
      await expect(wr07.locator('.vp-wrv-quote')).toHaveText(/87\s%/);
      await expect(wr07.locator('.s-unter75')).toHaveCount(4);
      await expect(wr07).toHaveClass(/is-auffaellig/);
      const satz = karte.locator('.vp-wrv-satz');
      expect(((await satz.textContent()) ?? '').replace(NB, ' ')).toBe('WR 07 liefert seit 09.06. weniger als die anderen. WR 07 ansehen ›');
      await expect(satz.locator('a')).toHaveAttribute('href', '#/anlage/help-site/modell?komponente=komp-07');
      expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
      await bild(page, `karte-${breite}`, '.vp-wrv');
      expect(fehler).toEqual([]);
    });

    test(`Antippen zeigt kWh gemessen und erwartet, Lücke und Abregelung sagen es (${breite} px)`, async ({ page }) => {
      await oeffnen(page, breite, VERLAUF('wr=viele'), '.vp-wrv');
      const karte = page.locator('.vp-wrv');
      await karte.scrollIntoViewIfNeeded();
      const detail = karte.locator('.vp-wrv-detail');
      await expect(detail).toContainText('Eine Zelle antippen');
      const wr07 = karte.locator('.vp-wrv-zeile', { hasText: 'WR 07' }).first();
      await wr07.locator('.vp-wrv-zelle').nth(13).click();
      const t = ((await detail.textContent()) ?? '').replace(NB, ' ');
      expect(t).toMatch(/^WR 07 · So\. 14\.06\. · gemessen \d+ kWh, erwartet \d+ kWh \(66 %\)$/);
      await expect(wr07.locator('.vp-wrv-zelle').nth(13)).toHaveAttribute('aria-pressed', 'true');
      await karte.locator('.vp-wrv-zeile', { hasText: 'WR 04' }).first().locator('.a-luecke').click();
      await expect(detail).toContainText('keine Messwerte, kein Vergleich');
      await karte.locator('.a-abgeregelt').first().click();
      await expect(detail).toContainText('abgeregelt, nicht bewertet');
      await bild(page, `antippen-${breite}`, '.vp-wrv');
    });
  }

  test('alles in Ordnung: ein ruhiger Satz ohne Link; ein schweigender Wechselrichter geht vor', async ({ page }) => {
    await oeffnen(page, 1440, VERLAUF('wr=ruhig'), '.vp-wrv');
    const satz = page.locator('.vp-wrv-satz');
    await expect(satz).toHaveText('Alle Wechselrichter liefern wie erwartet.');
    await expect(satz.locator('a')).toHaveCount(0);
    await page.goto(VERLAUF('wr=schweigt'));
    await page.locator('.vp-wrv').waitFor();
    expect(((await page.locator('.vp-wrv-satz').textContent()) ?? '').replace(NB, ' ')).toBe('WR 05 meldet seit 11.06. keine Werte. WR 05 ansehen ›');
  });

  test('Vorher-Bild: dieselbe Seite ohne die Karte', async ({ page }) => {
    test.skip(!BILDER, 'nur für die Bilder');
    await oeffnen(page, 1440, VERLAUF('wr=zwei'), '.vp-vr-card');
    await bild(page, 'verlauf-vorher-1440');
  });

  test('unter drei Wechselrichtern und ohne Antwort gibt es keine Karte', async ({ page }) => {
    await oeffnen(page, 1440, VERLAUF('wr=zwei'), '.vp-vr-card');
    await expect(page.locator('.vp-wrv')).toHaveCount(0);
    await page.goto(VERLAUF('x=1'));
    await page.locator('.vp-vr-card').first().waitFor();
    await expect(page.locator('.vp-wrv')).toHaveCount(0);
  });
});

test.describe('Übersicht: Schlechteste Erwartung zuerst', () => {
  const START = (q: string) => `/e2e/startansicht.html?bild=unternehmen&quoten=1${q}#/portfolio`;
  const namen = (page: Page) => page.locator('.vp-ae .vp-ae-name').allTextContents();

  for (const breite of BREITEN) {
    test(`sortiert auf Wunsch, nennt die Quote, Anlagen ohne Urteil am Ende (${breite} px)`, async ({ page }) => {
      const fehler = await oeffnen(page, breite, START(''), '.vp-erwsort');
      const vorher = await namen(page);
      expect(vorher.length).toBeGreaterThanOrEqual(3);
      await expect(page.locator('.vp-ae', { hasText: 'Erwartung' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Schlechteste Erwartung zuerst' }).click();
      await expect(page.locator('.vp-erwsort-hinweis')).toContainText('Anlagen ohne Urteil');
      const quoten = (await page.locator('.vp-ae').allTextContents()).map((t) => t.replace(NB, ' ').match(/Erwartung (\d+ %|—)/)?.[1] ?? null);
      expect(quoten.every((q) => q != null)).toBe(true);
      const zahlen = quoten.filter((q) => q !== '—').map((q) => parseInt(q as string, 10));
      expect(zahlen).toEqual([...zahlen].sort((a, b) => a - b));
      // Ein Standort ohne Urteil steht hinter denen mit Urteil.
      expect(quoten.lastIndexOf('—')).toBeGreaterThan(quoten.findIndex((q) => q !== '—'));
      await page.getByRole('button', { name: 'Wie bisher' }).click();
      expect(await namen(page)).toEqual(vorher);
      expect(await ueberlauf(page)).toBeLessThanOrEqual(0);
      await page.getByRole('button', { name: 'Schlechteste Erwartung zuerst' }).click();
      await page.locator('.vp-ae', { hasText: 'Erwartung' }).first().waitFor();
      await bild(page, `uebersicht-${breite}`, '.vp-main');
      expect(fehler).toEqual([]);
    });
  }
});
