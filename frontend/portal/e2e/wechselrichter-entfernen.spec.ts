import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Live-Fall „Zuhause" (28.11.2026, vp-wr-loeschen-2): die frisch eingerichtete Anlage - Box verbunden, aber noch
 * nichts gemeldet. Der im Portal angelegte Hybrid-Wechselrichter ist das Ersatzgerät `dev:<box>` OHNE eigene Seite.
 * PR #2050 legte „Gerät entfernen …" ins Zeilenmenü UND in den Kurzblick - das Zeilenmenü wurde für genau diese
 * Zeile aber nicht gebaut (es hing an der eigenen Seite), und im Kurzblick lag der Knopf im zugeklappten „Mehr zu
 * Speicher": der Captain fand kein Entfernen. Diese Spec ist die Reproduktion als Regressionstest.
 *
 * S1/E7 (Konzept `vp-anlage-konzept-n1` §6.2, §6.10): seitdem ist genau diese Zeile gestrichelt, heißt
 * „Wechselrichter verbinden" und ein Tipp öffnet die Gerätesuche statt des Kurzblicks (keine vier leeren
 * Teil-Zeilen mehr) - das Entfernen bleibt trotzdem erreichbar, unverändert über das „…"-Menü DIREKT an der Zeile:
 * die ganze Handlung trägt EINEN Namen - den des GERÄTS, nicht der Anzeige - („Wechselrichter entfernen …",
 * „‚Wechselrichter' entfernen?", Name tippen, „Endgültig entfernen") -, die Rückfrage ist ein kurzer Satz plus
 * Folgenliste, danach ist die Zeile weg - am Telefon (390, WebKit) wie am Rechner (1440, Chromium), als Kunde wie
 * als Plattform-Admin im Mandantensprung (`&rechteFall=sprung-…`).
 *
 * Bilder nur auf Wunsch (`WR_BILDER=<Ordner>`), nie ins Repository.
 */
const BILDER = process.env.WR_BILDER;
const BUEHNE = '/e2e/geraetesuche.html?flaeche=aufbau&neu=0&frisch=1';

async function bild(page: import('@playwright/test').Page, name: string, voll = true) {
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  // `animations: 'disabled'` springt Ein-/Ausblendungen ans Ende: sonst zeigt das Bild den Dialog halb
  // durchsichtig mitten im Einblenden. Die Rückfrage ist eine viewport-feste Fläche: ihr Bild entsteht
  // OHNE fullPage, sonst klebt die Seite dahinter unter dem Blatt und das Bild liest sich, als endete
  // das Blatt mitten im Bildschirm.
  await page.screenshot({ path: join(BILDER, `${name}.png`), fullPage: voll, animations: 'disabled' });
}

for (const { breite, hoehe, wer, url } of [
  { breite: 390, hoehe: 844, wer: 'kunde', url: BUEHNE },
  { breite: 1440, hoehe: 900, wer: 'kunde', url: BUEHNE },
  { breite: 1440, hoehe: 900, wer: 'plattform-admin', url: `${BUEHNE}&rechteFall=sprung-lena-sieht-alle-standorte` },
] as const) {
  test(`Wechselrichter ohne Seite: „Wechselrichter entfernen" direkt an der Zeile, danach weg (${breite}, ${wer})`, async ({ page }, info) => {
    const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
    test.skip(!passend, 'je Breite nur die passende Maschine');
    await page.setViewportSize({ width: breite, height: hoehe });
    await page.goto(url);

    // Exakt der gemeldete Zustand: Ersatzgerät ohne Seite, gestrichelt, keine vorgegaukelten Teile mehr.
    const tabelle = page.getByRole('table', { name: 'Aufbau: Anlagen, Boxen und Geräte' });
    await expect(tabelle).toBeVisible();
    const zeile = tabelle.locator('[data-aufbau-geraet^="dev:"]');
    await expect(zeile).toContainText('Wechselrichter verbinden');
    await expect(zeile).toContainText('Tippen, um zu suchen');
    await expect(zeile.locator('a.vp-auf-t-titel')).toHaveCount(0);
    await expect(zeile.getByRole('button', { name: /aufklappen/ })).toHaveCount(0);
    await bild(page, `aufbau-${breite}-${wer}`);

    // S1: ein Tipp auf die Zeile selbst startet die Gerätesuche - keinen Kurzblick mehr.
    await zeile.click();
    await expect(page.getByRole('dialog', { name: 'Geräte suchen' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Entfernen bleibt trotzdem erreichbar: unverändert über das „…"-Menü direkt an der Zeile.
    await zeile.getByRole('button', { name: 'Weitere Aktionen für Wechselrichter' }).click();
    const eintrag = page.getByRole('menuitem', { name: 'Wechselrichter entfernen …' });
    await expect(eintrag).toBeVisible();
    await bild(page, `menue-${breite}-${wer}`);
    await eintrag.click();

    // Die ehrliche Rückfrage, benannt nach der Zeile: ein kurzer Satz, dann was bleibt und was geht
    // (Teile, Grundausstattung, Box), Namen tippen.
    const frage = page.getByRole('dialog', { name: '„Wechselrichter“ entfernen?' });
    await expect(frage).toBeVisible();
    await expect(frage.getByText('VoltPilot entfernt „Wechselrichter“ aus Ihrer Anlage - das lässt sich nicht rückgängig machen.')).toBeVisible();
    const folgen = frage.getByTestId('gz-folgen');
    await expect(folgen).toContainText('Aufgezeichnete Messwerte bleiben');
    await expect(folgen).toContainText('Die Teile Speicher und Solarmodule verschwinden aus dem Aufbau - Netzanschluss und Hausverbrauch bleiben Teil Ihrer Anlage.');
    await expect(folgen).toContainText('Ihre VoltPilot-Box erhält den Stand ohne dieses Gerät und liest es nicht mehr.');
    const bestaetigen = frage.getByRole('button', { name: /Endgültig entfernen/ });
    await expect(bestaetigen).toBeDisabled();
    // Am Telefon muss das Namensfeld erreichbar sein und der Fuß fest stehen (Review-Punkt 3):
    // das Feld liegt im scrollenden Rumpf desselben Modals, das jede Rückfrage des Hauses nutzt.
    const namensfeld = frage.getByRole('textbox');
    await namensfeld.fill('Wechselrichter');
    await expect(bestaetigen).toBeEnabled();
    // Fürs Bild das Namensfeld in den Blick: am Telefon scrollt der Rumpf des Blatts, der Fuß steht fest.
    await namensfeld.scrollIntoViewIfNeeded();
    await bild(page, `rueckfrage-${breite}-${wer}`, false);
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
