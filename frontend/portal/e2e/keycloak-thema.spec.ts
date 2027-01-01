import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * Die Anmeldeseiten des Keycloak-Themas `voltpilot`. Am 01.01.2027 war der Knopf jeder Seite, auf der er ein Link
 * ist, eine blaue Fläche ohne Text: `.vpl-card a` (Links der geerbten Seiten) schlug `.vpl-submit`, Schrift und
 * Fläche waren beide rgb(44, 82, 130). Welche Regel gewinnt, rechnet nur ein Browser richtig aus; jsdom kennt
 * keine Spezifität.
 */
const THEMA = join(process.cwd(), '../../deploy/keycloak/themes/voltpilot/login');

const linkKnoepfe = readdirSync(THEMA)
  .filter((name) => name.endsWith('.ftl'))
  .flatMap((name) => readFileSync(join(THEMA, name), 'utf8').match(/<a\b[^>]*class="vpl-submit"[\s\S]*?<\/a>/g) ?? []);

test('die Beschriftung jedes Link-Knopfs der Anmeldeseiten ist lesbar, auch unter dem Zeiger', async ({ page }) => {
  expect(linkKnoepfe.length).toBeGreaterThanOrEqual(5);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setContent(`<body id="keycloak-bg"><div class="vpl"><div class="vpl-card">${linkKnoepfe.join('')}</div></div></body>`);
  await page.addStyleTag({ content: readFileSync(join(THEMA, 'resources/css/voltpilot.css'), 'utf8') });

  for (const knopf of await page.locator('a.vpl-submit').all()) {
    const beschriftung = knopf.locator('.vpl-submit-label');
    expect(await beschriftung.evaluate(kontrast)).toBeGreaterThanOrEqual(4.5);
    await knopf.hover();
    expect(await beschriftung.evaluate(kontrast)).toBeGreaterThanOrEqual(4.5);
  }
});

/** WCAG-Kontrast der Schrift gegen die Fläche des Knopfs; läuft in der Seite. */
function kontrast(el: Element): number {
  const leuchtdichte = (farbe: string) => {
    const [r, g, b] = farbe.match(/\d+/g)!.slice(0, 3).map((w) => {
      const c = Number(w) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const schrift = leuchtdichte(getComputedStyle(el).color);
  const flaeche = leuchtdichte(getComputedStyle(el.closest('a')!).backgroundColor);
  return (Math.max(schrift, flaeche) + 0.05) / (Math.min(schrift, flaeche) + 0.05);
}
