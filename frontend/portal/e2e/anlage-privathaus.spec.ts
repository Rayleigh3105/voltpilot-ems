import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * Review 2 zu PR #2067, Punkt 7 (Pflichtbild): die ECHTE Anlage-Seite (`AufbauSection` +
 * `TechnikSection`, wie `AnlagenPage.tsx` für `sub==='modell'`) eines Privathauses mit allen vier
 * Gerätearten (Wechselrichter, Speicher, Wallbox, Zähler) und allen fünf Angaben ausgefüllt - ohne
 * Fehlerzustand (`?fall=voll`, Bühne `anlage-privathaus.html`) - sowie dieselbe Seite einer frisch
 * verbundenen Anlage mitten in der Einrichtung (`?fall=einrichtung`, Bericht §6.10 „Noch n
 * Schritte"). Mit `PRIVATHAUS_BILDER=<Ordner>` legt der Lauf je Fall und Breite ein Bild ab.
 */
const BILDER = process.env.PRIVATHAUS_BILDER;
const BREITEN = [390, 1440] as const;

async function ablegen(page: import('@playwright/test').Page, name: string) {
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'));
  await page.screenshot({ path: join(BILDER, `${name}.png`), fullPage: true });
}

for (const breite of BREITEN) {
  test(`Privathaus voll beladen, keine Fehlerzustände - ${breite} px`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'eine Bühne, zwei Breiten');
    await page.setViewportSize({ width: breite, height: breite < 720 ? 1400 : 1300 });
    await page.goto('/e2e/anlage-privathaus.html?fall=voll');
    await expect(page.locator('#technik-anlage')).toBeVisible();
    // Der letzte Einrichtungsschritt ("Steuerung wählen") - derselbe Weg wie an der Steuerung
    // selbst: "Erst nur messen" entscheidet ihn, danach verschwindet die Liste "Noch n Schritte".
    const waehlen = page.getByRole('button', { name: 'Wählen' });
    if (await waehlen.count()) {
      await waehlen.click();
      await page.getByRole('button', { name: 'Erst nur messen' }).click();
    }
    await expect(page.getByText('Noch 1 Schritt')).toHaveCount(0);
    await expect(page.locator('#technik-anlage')).toBeVisible();
    await expect(page.getByText('nicht geladen')).toHaveCount(0);
    await ablegen(page, `s3-privathaus-${breite}`);
  });

  test(`Neue Anlage in der Einrichtung, "Noch n Schritte" - ${breite} px`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'eine Bühne, zwei Breiten');
    await page.setViewportSize({ width: breite, height: breite < 720 ? 1000 : 900 });
    await page.goto('/e2e/anlage-privathaus.html?fall=einrichtung');
    await expect(page.locator('#technik-anlage')).toBeVisible();
    await expect(page.getByText(/Noch \d Schritte?/)).toBeVisible();
    await expect(page.getByText('nicht geladen')).toHaveCount(0);
    await ablegen(page, `s3-einrichtung-${breite}`);
  });
}
