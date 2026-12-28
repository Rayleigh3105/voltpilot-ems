import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { erkunden } from './klick-probe-lauf';
import { fallUhr, klickFaelle, startAdresse } from './klick-probe-faelle';

/**
 * VOE-156, Teil klick-probe: je Basis und je fertiges Modul meldet sich der Test an, öffnet jede erreichbare Seite und
 * drückt jeden Knopf bis vor die letzte Bestätigung - am Handy (375 px) und am Desktop (1280 px). Er schlägt fehl bei einer
 * leeren Seite, einem dauerhaft grauen Knopf ohne Grund, „kommt noch“, einer Fehlermeldung, einem Verweis auf eine Seite
 * außerhalb des Pakets und seitlichem Überlauf. Die Fälle kommen aus dem Modulkatalog (`klick-probe-faelle.ts`).
 * Mit `KLICK_AUS=<Ordner>` legt jeder Fall seine Befunde als JSON ab.
 */
test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });
test.setTimeout(900_000);

for (const fall of klickFaelle()) {
  test(fall.name, async ({ page }) => {
    await page.clock.setFixedTime(new Date(fallUhr(fall)));
    await page.setViewportSize({ width: fall.breite, height: fall.breite === 375 ? 812 : 900 });
    const lauf = await erkunden(page, startAdresse(fall), fall.breite);
    if (process.env.KLICK_AUS) {
      mkdirSync(process.env.KLICK_AUS, { recursive: true });
      writeFileSync(join(process.env.KLICK_AUS, `${fall.name.replace(/[^\wäöüÄÖÜß+-]+/g, '_')}.json`), JSON.stringify(lauf, null, 1));
    }
    expect(lauf.seiten.length, 'der Test hat keine Seite gefunden').toBeGreaterThan(3);
    expect(lauf.befunde.map((b) => `${b.art} | ${b.seite} | ${b.text}`)).toEqual([]);
  });
}
