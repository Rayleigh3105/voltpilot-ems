import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Verlauf › Energiebilanz je Tag: der Achsentitel „↓ wohin“ liegt nicht auf dem ersten Balken (Kundenfall Engelhardt,
 * Erzeugeranlage). Das Diagramm ist ein Canvas; die Regel selbst prüft `energieRaster.test.ts` (`bilanzHatWohin`).
 * Hier: Bühne `verlauf.html` mit `?ohneWohin=1` bzw. mit Verbrauch, bei 1440 und 375 px, ohne Querlauf und ohne
 * Konsolenfehler. Mit `WOHIN_BILDER=<Ordner>` legt der Lauf je Fall das Diagramm als Bild ab.
 */
const BILDER = process.env.WOHIN_BILDER;
const WOCHE = '/e2e/verlauf.html#/anlage/help-site/messwerte?z=woche&at=2026-09-08';

async function oeffne(page: Page, breite: number, query: string, fehler: string[]) {
  page.on('console', (m) => m.type() === 'error' && fehler.push(m.text()));
  page.on('pageerror', (e) => fehler.push(e.message));
  await page.setViewportSize({ width: breite, height: breite < 721 ? 812 : 900 });
  await page.goto(`/e2e/verlauf.html${query}${WOCHE.slice(WOCHE.indexOf('#'))}`);
  const diagramm = page.getByRole('region', { name: 'Energiebilanz je Tag' });
  await expect(diagramm).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await diagramm.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('[aria-label="Energiebilanz je Tag"] canvas, [role="region"][aria-label="Energiebilanz je Tag"] canvas');
        if (!c || !c.width) return false;
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return true;
        return false;
      }),
    )
    .toBe(true);
  await page.waitForLoadState('networkidle');
  await page.mouse.move(0, 0);
  return diagramm;
}

for (const breite of [1440, 375]) {
  for (const [name, query] of [['erzeuger', '?ohneWohin=1'], ['mit-verbrauch', '']] as const) {
    test(`Woche, ${name}, ${breite} px: Diagramm ohne Querlauf und Konsolenfehler`, async ({ page }) => {
      const fehler: string[] = [];
      const diagramm = await oeffne(page, breite, query, fehler);
      const doc = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(doc).toBe(0);
      expect(fehler).toEqual([]);
      if (BILDER) {
        mkdirSync(BILDER, { recursive: true });
        await diagramm.screenshot({ path: join(BILDER, `${name}-${breite}.png`) });
      }
    });
  }
}
