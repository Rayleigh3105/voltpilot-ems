import { expect, test, type Locator } from '@playwright/test';

/** Die SEITEN-absolute Oberkante (unabhängig vom aktuellen Scrollzustand). */
async function topAbs(l: Locator): Promise<number> {
  return l.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
}

/**
 * vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkte 4 + 5; Bericht §6.2/§6.12): der Kopf der
 * einen Anlage-Seite ("Anlage" statt "Aufbau", kein Rückweg, kein Untertitel, "Hinzufügen"
 * rechts) und ihr Raster (Rechner: Baum links, Angaben rechts, "Anlage löschen" direkt darunter,
 * Rest unten; Telefon: alles gestapelt). Bühne: die echte Anlage-Seite über die volle App-Hülle
 * (`startansicht.html?ansicht=korrektur-anlage`, Werk Lindach).
 */
const URL = '/e2e/startansicht.html?bild=korrektur&ansicht=korrektur-anlage';

test('Kopf: "Anlage" statt "Aufbau", kein Rückweg, "Hinzufügen" rechts (1440 px)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'eine Bühne, eine Breite');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(URL);
  await expect(page.getByRole('heading', { name: 'Anlage', exact: true })).toBeVisible();
  // Der frühere Rückweg "‹ Anlage Werk Lindach" (`vp-bereich-back`) - nicht zu verwechseln mit
  // der Anlage-Zeile IM Baum (die trägt denselben Namen und bleibt).
  await expect(page.locator('.vp-bereich-back')).toHaveCount(0);
  await expect(page.getByText('Ihre Geräte, Boxen und Anlagen.')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /^Hinzufügen/ })).toBeVisible();
});

test('Raster: Baum links, Angaben rechts, "Anlage löschen" direkt darunter (1440 px)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'eine Bühne, eine Breite');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(URL);
  // Die beiden Grid-Kästen selbst (nicht ihr Inhalt) - genau die, denen das Raster
  // `grid-column`/`grid-row` zuweist (index.css, `.vp-anlage-modell-raster`).
  const baum = page.locator('.vp-anlage-modell-raster .vp-auf');
  const angabenBox1 = page.locator('.vp-anlage-modell-raster .vp-einst-angaben');
  await expect(baum).toBeVisible();
  await expect(angabenBox1).toBeVisible();
  const baumBox = await baum.boundingBox();
  const angabenBox = await angabenBox1.boundingBox();
  expect(baumBox).not.toBeNull();
  expect(angabenBox).not.toBeNull();
  // Nebeneinander: die Angaben-Spalte beginnt rechts vom Baum, auf derselben Höhe (eine Zeile).
  expect(angabenBox!.x).toBeGreaterThan(baumBox!.x + baumBox!.width - 20);
  expect(Math.abs(angabenBox!.y - baumBox!.y)).toBeLessThan(5);

  // "Anlage löschen" ist ein roter Text-Knopf, keine eigene Gruppe "Weiteres".
  await expect(page.getByRole('heading', { name: 'Weiteres' })).toHaveCount(0);
  const loeschen = page.getByRole('button', { name: 'Anlage löschen' });
  await expect(loeschen).toBeVisible();
  await expect(loeschen).toHaveCSS('text-decoration-line', 'underline');
  const loeschenBox = await loeschen.boundingBox();
  expect(loeschenBox!.x).toBeGreaterThanOrEqual(angabenBox!.x - 4);

  // Der Rest (Strom & Geld, Speicher, Solaranlage) steht unterhalb, über die volle Breite.
  const restBox = await topAbs(page.locator('.vp-anlage-modell-raster .vp-einst-rest'));
  expect(restBox).toBeGreaterThan(Math.max(baumBox!.y + baumBox!.height, angabenBox!.y) - 5);
});

test('Telefon: Kopf, Baum, dann die Angaben darunter - alles gestapelt (390 px)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-webkit', 'eine Bühne, eine Breite');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL);
  await expect(page.getByRole('heading', { name: 'Anlage', exact: true })).toBeVisible();
  const baum = page.locator('.vp-anlage-modell-raster .vp-auf');
  const angaben = page.locator('.vp-anlage-modell-raster .vp-einst-angaben');
  await expect(baum).toBeVisible();
  const baumBottom = (await topAbs(baum)) + (await baum.boundingBox())!.height;
  expect(await topAbs(angaben)).toBeGreaterThan(baumBottom);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
