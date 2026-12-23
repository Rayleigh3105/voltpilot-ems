import { expect, test, type Page } from '@playwright/test';
import { PHONE_MAX_PX } from '../src/useIsPhone';

/**
 * Der Rahmen des Anlege-Dialogs am Rechner, auf der Bühne `anlagensteuerung-verbinden.html`: der Fuß hält sich an die
 * runden unteren Ecken. Gemessen wird, was man sieht - ein Bildpunkt knapp innen an jeder unteren Ecke darf nicht die
 * Fläche des Dialogs zeigen. Am Telefon ist der Dialog ein Vollbild ohne Ecken.
 */

/** Farbe eines Bildpunkts der Aufnahme (RGB), über eine Leinwand im Browser gelesen. */
async function bildpunkt(page: Page, x: number, y: number): Promise<number[]> {
  const png = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } });
  return page.evaluate(async (b64) => {
    const bild = new Image();
    bild.src = `data:image/png;base64,${b64}`;
    await bild.decode();
    const leinwand = document.createElement('canvas');
    leinwand.width = 1;
    leinwand.height = 1;
    const ctx = leinwand.getContext('2d')!;
    ctx.drawImage(bild, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, png.toString('base64'));
}

test('Am Rechner folgt der Fuß des Anlege-Dialogs den runden Ecken', async ({ page }) => {
  test.skip(page.viewportSize()!.width <= PHONE_MAX_PX, 'Am Telefon ist der Dialog ein Vollbild ohne Ecken');
  await page.goto('/e2e/anlagensteuerung-verbinden.html');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveClass(/is-vollbild/);
  const rahmen = (await dialog.boundingBox())!;
  const fuss = (await page.getByTestId('anlegen-fuss').boundingBox())!;

  // Mitte des Fußes zwischen den Knöpfen: die Fläche, die an den Ecken NICHT stehen darf.
  const flaeche = await bildpunkt(page, fuss.x + fuss.width / 2, fuss.y + fuss.height / 2);
  // Zwei Punkte von der Kante, drei vom Boden: bei jedem Eckradius über 6 px liegt das außerhalb der Rundung.
  const unten = rahmen.y + rahmen.height - 3;
  expect(await bildpunkt(page, rahmen.x + 2, unten), 'unten links').not.toEqual(flaeche);
  expect(await bildpunkt(page, rahmen.x + rahmen.width - 3, unten), 'unten rechts').not.toEqual(flaeche);
});
