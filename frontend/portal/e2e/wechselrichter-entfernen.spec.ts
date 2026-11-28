import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Live-Fall „Zuhause" (28.11.2026, vp-wr-loeschen-2): die frisch eingerichtete Anlage - Box verbunden, aber noch
 * nichts gemeldet. Der im Portal angelegte Hybrid-Wechselrichter ist das Ersatzgerät `dev:<box>` OHNE eigene Seite,
 * Zustand „Wartet auf die ersten Daten". PR #2050 legte „Gerät entfernen …" ins Zeilenmenü UND in den Kurzblick -
 * das Zeilenmenü wurde für genau diese Zeile aber nicht gebaut (es hing an der eigenen Seite), und im Kurzblick lag
 * der Knopf im zugeklappten „Mehr zu Speicher": der Captain fand kein Entfernen. Diese Spec ist die Reproduktion
 * als Regressionstest: das „…"-Menü steht DIREKT an der Zeile, die Rückfrage nennt die Folgen ehrlich, danach ist
 * die Zeile weg - am Telefon (390, WebKit) wie am Rechner (1440, Chromium), als Kunde wie als Plattform-Admin im
 * Mandantensprung (`&rechteFall=sprung-…`).
 *
 * Bilder nur auf Wunsch (`WR_BILDER=<Ordner>`), nie ins Repository.
 */
const BILDER = process.env.WR_BILDER;
const BUEHNE = '/e2e/geraetesuche.html?flaeche=aufbau&neu=0&frisch=1';

async function bild(page: import('@playwright/test').Page, name: string) {
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  // `animations: 'disabled'` springt Ein-/Ausblendungen ans Ende: sonst zeigt das Bild den Dialog halb
  // durchsichtig mitten im Einblenden.
  await page.screenshot({ path: join(BILDER, `${name}.png`), fullPage: true, animations: 'disabled' });
}

for (const { breite, hoehe, wer, url } of [
  { breite: 390, hoehe: 844, wer: 'kunde', url: BUEHNE },
  { breite: 1440, hoehe: 900, wer: 'kunde', url: BUEHNE },
  { breite: 1440, hoehe: 900, wer: 'plattform-admin', url: `${BUEHNE}&rechteFall=sprung-lena-sieht-alle-standorte` },
] as const) {
  test(`Wechselrichter ohne Seite: „Gerät entfernen" direkt an der Zeile, danach weg (${breite}, ${wer})`, async ({ page }, info) => {
    const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
    test.skip(!passend, 'je Breite nur die passende Maschine');
    await page.setViewportSize({ width: breite, height: hoehe });
    await page.goto(url);

    // Exakt der gemeldete Zustand: Ersatzgerät ohne Seite, wartet auf die ersten Daten, vier Teil-Zeilen.
    const tabelle = page.getByRole('table', { name: 'Aufbau: Anlagen, Boxen und Geräte' });
    await expect(tabelle).toBeVisible();
    const zeile = tabelle.locator('[data-aufbau-geraet^="dev:"]');
    await expect(zeile).toContainText('Wechselrichter');
    await expect(zeile).toContainText('Wartet auf die ersten Daten');
    await expect(zeile.locator('a.vp-auf-t-titel')).toHaveCount(0);
    await bild(page, `aufbau-${breite}-${wer}`);

    // Der Weg des Captains: Aufklappen zeigt die vier Teile - und das Entfernen steht trotzdem an der Zeile.
    await zeile.getByRole('button', { name: /aufklappen/ }).click();
    for (const teil of ['Haus', 'Netzanschluss', 'Speicher', 'Solarmodule am Wechselrichter']) {
      await expect(tabelle.locator('.vp-auf-t-zeile.is-teil').filter({ hasText: teil })).toBeVisible();
    }
    await zeile.getByRole('button', { name: 'Weitere Aktionen für Wechselrichter' }).click();
    const eintrag = page.getByRole('menuitem', { name: /Gerät entfernen/ });
    await expect(eintrag).toBeVisible();
    await bild(page, `menue-${breite}-${wer}`);
    await eintrag.click();

    // Die ehrliche Rückfrage: was bleibt, was geht (Teile, Grundausstattung, Box), Namen tippen.
    const frage = page.getByRole('dialog', { name: 'Batterie am Standort abmelden?' });
    await expect(frage).toBeVisible();
    const folgen = frage.getByTestId('gz-folgen');
    await expect(folgen).toContainText('Aufgezeichnete Messwerte bleiben');
    await expect(folgen).toContainText('Die Teile Speicher und Solarmodule verschwinden aus dem Aufbau - Netzanschluss und Hausverbrauch bleiben Teil Ihrer Anlage.');
    await expect(folgen).toContainText('Ihre VoltPilot-Box erhält den Stand ohne dieses Gerät und liest es nicht mehr.');
    const bestaetigen = frage.getByRole('button', { name: /Batterie endgültig abmelden/ });
    await expect(bestaetigen).toBeDisabled();
    await frage.getByRole('textbox').fill('Wechselrichter');
    await expect(bestaetigen).toBeEnabled();
    await bild(page, `rueckfrage-${breite}-${wer}`);
    await bestaetigen.click();

    // Danach: DELETE /sites/{id}/battery lief, die Wechselrichter-Zeile ist weg, die Box bleibt.
    await expect(frage).toBeHidden();
    await expect(tabelle.locator('[data-aufbau-geraet]')).toHaveCount(0);
    await expect(tabelle).not.toContainText('Wechselrichter');
    await expect(tabelle.locator('.vp-auf-t-zeile.is-box')).toContainText('Seewiesen');
    const gesendet = await page.evaluate(() => (window as unknown as { __gesendet: Record<string, unknown> }).__gesendet);
    expect(gesendet.unregisterBattery).toBe('7c0e4c1a-5d1b-4a8e-9a43-2f5e1b6c9d01');
    await bild(page, `danach-${breite}-${wer}`);
  });
}
