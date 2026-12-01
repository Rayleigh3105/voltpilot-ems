import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Anlage v1 §6.8 (vp-anlage-konzept-n1, Scheibe S7): der Schalter „Technik" im Seitenkopf -
 * VoltPilot-Betrieb und Unterstützer ab Umfang „Einrichten" sehen ihn (aus bei erstem Besuch,
 * `anlage.technische_sicht`); eine Kundin sieht ihn nie. Bilder nur auf Wunsch
 * (TECHNIK_SCHALTER_BILDER=<Ordner>), nie ins Repository.
 */
const BILDER = process.env.TECHNIK_SCHALTER_BILDER;

async function schiesse(page: Page, breite: number, name: string) {
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  await page.screenshot({ path: join(BILDER, `${name}-${breite}.png`), fullPage: true });
}

async function avatarmenueOeffnen(page: Page) {
  await page.getByRole('button', { name: /Konto-Menü/ }).click();
}

/**
 * `ansicht=anlage` landet auf dem Cockpit (kein `sub`) - der Baum wohnt auf der Seite hinter dem
 * Reiter „Anlage" (`sub: 'modell'`, Scheibe S3: eine Seite, fünf Angaben samt Aufbau-Baum). Die
 * Reiterleiste reagiert auf Klick (eigener Zustand), nicht auf `location.hash`; am Telefon steht
 * sie in der navigation „Bereiche der Anlage …" (390 px), am Rechner ohne diese Hülle (1440 px) -
 * je Breite existiert genau ein Knopf „Anlage" im DOM, der bare Name genügt für beide.
 */
async function aufbauOeffnen(page: Page) {
  await page.getByRole('button', { name: 'Anlage', exact: true }).click();
  await expect(page.locator('.vp-auf-t-zeile').first()).toBeVisible();
}

for (const breite of [390, 1440] as const) {
  test(`Kundin (Jonas Wendlinger) sieht den Technik-Schalter nie (${breite}px)`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto(`/e2e/startansicht.html?ansicht=anlage&technik=aus`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await aufbauOeffnen(page);
    await expect(page.locator('.vp-technik-block')).toHaveCount(0);
    await expect(page.locator('.vp-auf-t-anbindung')).toHaveCount(0);
    await avatarmenueOeffnen(page);
    await expect(page.getByText('Technik', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await schiesse(page, breite, 'kundin-kein-schalter');
  });

  test(`Installateur (Thomas Brunner, Unterstützer ab Einrichten) sieht den Schalter - aus und an (${breite}px)`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto(`/e2e/startansicht.html?ansicht=anlage&rechteFall=a5-voss-sieht-werk-ahrenberg&technik=aus`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await aufbauOeffnen(page);
    await expect(page.locator('.vp-technik-block')).toHaveCount(0);
    await avatarmenueOeffnen(page);
    const schalter = page.getByRole('menuitemcheckbox', { name: 'Technik' });
    await expect(schalter).toBeVisible();
    await expect(schalter).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await schiesse(page, breite, 'installateur-schalter-aus');

    await avatarmenueOeffnen(page);
    await schalter.click();
    await expect(schalter).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('.vp-technik-block')).toBeVisible();
    await schiesse(page, breite, 'installateur-schalter-an');
  });

  test(`VoltPilot-Betrieb (Plattform-Administration) sieht den Schalter - aus und an (${breite}px)`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto(`/e2e/startansicht.html?ansicht=anlage&admin=1&technik=aus`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await aufbauOeffnen(page);
    await expect(page.locator('.vp-technik-block')).toHaveCount(0);
    await avatarmenueOeffnen(page);
    const schalter = page.getByRole('menuitemcheckbox', { name: 'Technik' });
    await expect(schalter).toBeVisible();
    await expect(schalter).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await schiesse(page, breite, 'admin-schalter-aus');

    await avatarmenueOeffnen(page);
    await schalter.click();
    await expect(schalter).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('.vp-technik-block')).toBeVisible();
    await schiesse(page, breite, 'admin-schalter-an');
  });
}
