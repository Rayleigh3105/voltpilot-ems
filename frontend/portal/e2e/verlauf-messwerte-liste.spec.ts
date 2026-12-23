import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * **Die Liste in Verlauf › Messwerte liest sich als Liste**: jeder Messwert-Name steht links, direkt neben seinem
 * Haken, wie die Gerätenamen darüber - am Rechner in der Liste links, am Telefon im Blatt „Messwerte wählen“. Am
 * Rechner standen PV-Leistung, Batterieleistung, Ladestand und Leistung mittig zwischen Haken und Einheit.
 * Prüfbühne `verlauf.html` mit den fiktiven Hilfe-Fixtures (Anlage Sonnenhof).
 */
const URL = '/e2e/verlauf.html#/anlage/help-site/einzelwerte?m=help-battery:soc_pct&z=tag&at=2026-09-10';

/** Der Abstand zwischen Haken und Name ist die Lücke der Zeile (`gap: 8px` an `.vp-verlauf-item`). */
const LUECKE = 8;

test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });

async function oeffne(page: Page) {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') fehler.push(m.text());
  });
  await page.clock.setFixedTime(new Date('2026-09-10T10:00:00Z'));
  await page.goto(URL);
  return fehler;
}

/** Wo der sichtbare Text jedes Namens beginnt, gemessen vom rechten Rand seines Hakens. */
async function abstaendeHakenName(liste: Locator) {
  await expect(liste.getByRole('option').first()).toBeVisible();
  return liste.getByRole('option').evaluateAll((zeilen) =>
    zeilen.map((zeile) => {
      const haken = zeile.querySelector('.vp-vi-check')!.getBoundingClientRect();
      // Die Textstelle, nicht der Kasten des Namens: ein breiter Kasten mit mittigem Text sähe sonst richtig aus.
      const text = document.createRange();
      text.selectNodeContents(zeile.querySelector('.vp-vi-label')!);
      return { name: zeile.querySelector('.vp-vi-label')!.textContent, abstand: Math.round(text.getBoundingClientRect().left - haken.right) };
    }),
  );
}

const alleDirektNebenDemHaken = (namen: string[]) => namen.map((name) => ({ name, abstand: LUECKE }));

/** Die Messwerte der Anlage Sonnenhof in den Hilfe-Fixtures, in der Reihenfolge der Liste. */
const NAMEN = ['PV-Leistung', 'Batterieleistung', 'Ladestand', 'Hausverbrauch', 'Leistung'];

test('am Rechner (1440 px): die Namen der Liste stehen links neben ihrem Haken', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fehler = await oeffne(page);
  const liste = page.getByRole('complementary', { name: 'Messwerte' });
  expect(await abstaendeHakenName(liste)).toEqual(alleDirektNebenDemHaken(NAMEN));
  expect(fehler).toEqual([]);
});

test.describe('am Telefon (375 px)', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('im Blatt „Messwerte wählen“ stehen die Namen links neben ihrem Haken', async ({ page }) => {
    const fehler = await oeffne(page);
    await page.getByRole('button', { name: /Ladestand/ }).click();
    const blatt = page.getByRole('dialog', { name: 'Messwerte wählen' });
    expect(await abstaendeHakenName(blatt)).toEqual(alleDirektNebenDemHaken(NAMEN));
    expect(fehler).toEqual([]);
  });
});
