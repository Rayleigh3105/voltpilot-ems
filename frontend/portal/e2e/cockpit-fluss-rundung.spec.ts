import { test, expect, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

/**
 * Captain-Befund, Anlage „Zuhause“, 28.11.2026 20:13: Sonne 0,0 kW, Speicher 82 % entlädt 0,4 kW, Netz
 * 0,0 kW ausgeglichen, aber Haus 0,5 kW Verbrauch - die Quellen (0,4 kW) summierten sich nicht zum
 * angezeigten Verbrauch (0,5 kW), weil 0,44 kW Speicher und 0,46 kW Haus unabhängig voneinander auf
 * 0,1 kW runden, obwohl die Bilanz stimmt (`flussBilanz.anzeigeWerte`). Captain: „das muss immer
 * synchron sein.“ Diese Bühne zeigt den Fall UND drei weitere Zustände (Laden, Nacht, Einspeisung ohne
 * Speicher), damit die vier Knoten in jedem Zustand nach dem Runden exakt aufgehen.
 */
const NB = ' ';
const knoten = (page: Page, rolle: string) => (rolle === 'batt' ? page.locator('.vp-lp-batt') : page.locator(`.vp-lp-k-${rolle}`));

// Das Blatt federt von unten herein (`--vp-motion-page`); ohne `prefers-reduced-motion` zeigt ein
// Screenshot mitten in der Animation ein scheinbar abgeschnittenes Blatt (Review-Befund PR #2058).
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

async function ohneUeberlauf(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  expect(await page.locator('main').evaluate((el) => [...el.querySelectorAll('*')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1);
  }).length)).toBe(0);
}

for (const width of [390, 1440]) {
  test(`der Screenshot-Fall: Speicher entlädt 0,4 kW, Haus zeigt jetzt ebenfalls 0,4 kW bei ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const fehler: string[] = [];
    page.on('pageerror', (e) => fehler.push(e.message));
    await page.goto('/e2e/cockpit-fluss-rundung.html?fall=entladen');
    await expect(page.locator('.vp-lp')).toBeVisible();
    await expect(knoten(page, 'pv')).toHaveAttribute('aria-label', `Sonne: 0,0${NB}kW, keine Erzeugung`);
    await expect(knoten(page, 'grid')).toHaveAttribute('aria-label', `Netz: 0,0${NB}kW, ausgeglichen`);
    await expect(knoten(page, 'batt')).toHaveAttribute('aria-label', `Speicher: 82${NB}%, entlädt 0,4${NB}kW`);
    await expect(knoten(page, 'load')).toHaveAttribute('aria-label', `Haus: 0,4${NB}kW, Verbrauch`);
    await expect(page.locator('.vp-eb-satz')).toHaveText('Der Speicher deckt den Verbrauch.');
    await ohneUeberlauf(page);
    if (process.env.BILANZ_BILDER) {
      await mkdir(process.env.BILANZ_BILDER, { recursive: true });
      await page.screenshot({ path: `${process.env.BILANZ_BILDER}/rundung-entladen-${width}.png`, fullPage: true });
    }

    // Review-Befund: „Zahlen als Liste“ und das Blatt des Haus-Knotens müssen dieselbe 0,4 kW zeigen
    // wie der Knoten darüber - nicht die rohen 0,5 kW einen Klick weiter.
    await page.locator('.vp-eb-zahlen summary').click();
    const verbrauchZeile = page.locator('.vp-eb-zahlen tbody tr', { has: page.locator('th', { hasText: 'Verbrauch' }) }).first();
    await expect(verbrauchZeile.locator('td').first()).toHaveText(`0,4${NB}kW`);
    const abgebenZeile = page.locator('.vp-eb-zahlen tbody tr', { has: page.locator('th', { hasText: 'Speicher abgeben' }) });
    await expect(abgebenZeile.locator('td').first()).toHaveText(`0,4${NB}kW`);
    if (process.env.BILANZ_BILDER) await page.screenshot({ path: `${process.env.BILANZ_BILDER}/rundung-entladen-liste-${width}.png`, fullPage: true });

    await knoten(page, 'load').click();
    const blatt = page.getByRole('dialog');
    await expect(blatt).toBeVisible();
    await expect(blatt.locator('.vp-eb-kpi:has-text("Verbrauch jetzt") b')).toHaveText(`0,4${NB}kW`);
    if (process.env.BILANZ_BILDER) await page.screenshot({ path: `${process.env.BILANZ_BILDER}/rundung-entladen-blatt-${width}.png` });
    await page.keyboard.press('Escape');
    await expect(blatt).toHaveCount(0);

    expect(fehler).toEqual([]);
  });

  test(`Sonnenüberschuss: Speicher lädt UND Einspeisung geht bei ${width} px auf`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const fehler: string[] = [];
    page.on('pageerror', (e) => fehler.push(e.message));
    await page.goto('/e2e/cockpit-fluss-rundung.html?fall=laden');
    await expect(page.locator('.vp-lp')).toBeVisible();
    await expect(knoten(page, 'pv')).toHaveAttribute('aria-label', `Sonne: 6,0${NB}kW, Erzeugung`);
    await expect(knoten(page, 'grid')).toHaveAttribute('aria-label', `Netz: 2,3${NB}kW, Einspeisung`);
    await expect(knoten(page, 'batt')).toHaveAttribute('aria-label', `Speicher: 60${NB}%, lädt 2,5${NB}kW`);
    await expect(knoten(page, 'load')).toHaveAttribute('aria-label', `Haus: 1,2${NB}kW, Verbrauch`);
    await ohneUeberlauf(page);
    if (process.env.BILANZ_BILDER) await page.screenshot({ path: `${process.env.BILANZ_BILDER}/rundung-laden-${width}.png`, fullPage: true });
    expect(fehler).toEqual([]);
  });

  test(`Nacht: reiner Netzbezug ohne Sonne geht bei ${width} px auf`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const fehler: string[] = [];
    page.on('pageerror', (e) => fehler.push(e.message));
    await page.goto('/e2e/cockpit-fluss-rundung.html?fall=nacht');
    await expect(page.locator('.vp-lp')).toBeVisible();
    await expect(knoten(page, 'grid')).toHaveAttribute('aria-label', `Netz: 0,5${NB}kW, Bezug`);
    await expect(knoten(page, 'load')).toHaveAttribute('aria-label', `Haus: 0,5${NB}kW, Verbrauch`);
    await ohneUeberlauf(page);
    if (process.env.BILANZ_BILDER) await page.screenshot({ path: `${process.env.BILANZ_BILDER}/rundung-nacht-${width}.png`, fullPage: true });
    expect(fehler).toEqual([]);
  });

  test(`Einspeisung ohne Speicher geht bei ${width} px auf`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const fehler: string[] = [];
    page.on('pageerror', (e) => fehler.push(e.message));
    await page.goto('/e2e/cockpit-fluss-rundung.html?fall=einspeisung');
    await expect(page.locator('.vp-lp')).toBeVisible();
    await expect(page.locator('.vp-lp-batt')).toHaveCount(0);
    await expect(knoten(page, 'pv')).toHaveAttribute('aria-label', `Sonne: 3,0${NB}kW, Erzeugung`);
    await expect(knoten(page, 'grid')).toHaveAttribute('aria-label', `Netz: 2,0${NB}kW, Einspeisung`);
    await expect(knoten(page, 'load')).toHaveAttribute('aria-label', `Haus: 1,0${NB}kW, Verbrauch`);
    await ohneUeberlauf(page);
    if (process.env.BILANZ_BILDER) await page.screenshot({ path: `${process.env.BILANZ_BILDER}/rundung-einspeisung-${width}.png`, fullPage: true });
    expect(fehler).toEqual([]);
  });
}
