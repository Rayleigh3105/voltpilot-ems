import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Anlage v1 §6.8 (vp-anlage-konzept-n1, Scheibe S7): der Schalter „Technik" im Kopf der
 * Anlage-Seite (Review 1 zu PR #2074: nicht mehr im Konto-Menü, dort fand ihn niemand) -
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

function schalter(page: Page) {
  return page.getByRole('switch', { name: 'Technik' });
}

for (const breite of [390, 1440] as const) {
  test(`Kundin (Jonas Wendlinger) sieht den Technik-Schalter nie (${breite}px)`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto(`/e2e/startansicht.html?ansicht=anlage&technik=aus`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await aufbauOeffnen(page);
    await expect(page.locator('.vp-technik-block')).toHaveCount(0);
    await expect(page.locator('.vp-auf-t-anbindung')).toHaveCount(0);
    await expect(schalter(page)).toHaveCount(0);
    await schiesse(page, breite, 'kundin-kein-schalter');
  });

  // Review 1 zu PR #2074: die ursprüngliche Rolle hier (a5-voss-sieht-werk-ahrenberg) war Lena
  // Voss, VoltPilot-Unterstützung mit Umfang „Ansehen" und abgelaufener Frist (28.10.2026) - nicht
  // der Installateur mit „Einrichten". Thomas Brunner (anlage-v1-s7-brunner-technische-sicht-darf,
  // Unterstützer an ST-1, Umfang „Einrichten", gültig bis 15.12.2026) ist der richtige Fall.
  test(`Installateur (Thomas Brunner, Unterstützer ab Einrichten) sieht den Schalter - aus und an (${breite}px)`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto(`/e2e/startansicht.html?ansicht=anlage&rechteFall=anlage-v1-s7-brunner-technische-sicht-darf&technik=aus`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await aufbauOeffnen(page);
    await expect(page.locator('.vp-technik-block')).toHaveCount(0);
    // Mit Einrichten darf Brunner Geräte einrichten - `geraet.einrichten` ist nicht der Grund,
    // sollte diese Seite ihm etwas verweigern. Andere Rechte dieser Seite (z. B. `anlage.verwalten`,
    // „Gehört zu … · Ändern") bleiben ihm als Unterstützer zu Recht verwehrt - der Satz mit dem
    // Kundenadministrator steht dann höchstens EINMAL, direkt unter der Angaben-Karte (Review 2 zu
    // PR #2074, Nachricht 026 Punkt 1: „Ändern kann das …", keine Zeile trägt mehr einen eigenen Grund).
    await expect(page.getByText(/^Ändern kann das Ihr Kundenadministrator/)).toHaveCount(1);
    await expect(page.locator('[data-aufbau-weg], [data-aufbau-geraet]').getByText('Dafür fehlt Ihnen das Recht.', { exact: true })).toHaveCount(0);
    const einAus = schalter(page);
    await expect(einAus).toBeVisible();
    await expect(einAus).toHaveAttribute('aria-checked', 'false');
    await schiesse(page, breite, 'installateur-schalter-aus');

    await einAus.click();
    await expect(einAus).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.vp-technik-block')).toBeVisible();
    await schiesse(page, breite, 'installateur-schalter-an');
  });

  test(`VoltPilot-Betrieb (Plattform-Administration) sieht den Schalter - aus und an (${breite}px)`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto(`/e2e/startansicht.html?ansicht=anlage&admin=1&technik=aus`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await aufbauOeffnen(page);
    await expect(page.locator('.vp-technik-block')).toHaveCount(0);
    const einAus = schalter(page);
    await expect(einAus).toBeVisible();
    await expect(einAus).toHaveAttribute('aria-checked', 'false');
    await schiesse(page, breite, 'admin-schalter-aus');

    await einAus.click();
    await expect(einAus).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.vp-technik-block')).toBeVisible();
    await schiesse(page, breite, 'admin-schalter-an');
  });

  // Review 1 zu PR #2074, Punkt 7 (§6.8): der Einstieg „Technik & Diagnose" steht jetzt am Kopf,
  // nicht mehr am Fuß. OFFENER PUNKT (im Bericht an Firstmate genannt): dies verschiebt heute nur
  // den EINSTIEG - der Prototyp-Fall l2 zeigt die Diagnose-Tabelle (letzte Antwort, Fehler der Box,
  // Adresse, im Heimnetz gesehen) INLINE am Kopf, ohne eigene Unteransicht; diese vollständige
  // Verschmelzung ist noch nicht gebaut (`view.diagnose` trägt heute andere Felder - Rohkanäle,
  // Wechselrichter-Familie - nicht die Felder des Prototyps). Bühne mit tatsächlichen Geräten
  // (`startansicht.tsx`s Fall „anlage" hat hier keine übernommenen Geräte, nur offene Anschlüsse).
  test(`Geräteseite mit Technik an: der Einstieg steht oben, nicht mehr am Fuß (${breite}px)`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto('/e2e/geraeteseite-s5.html?art=hybrid');
    await expect(page.getByTestId('geraet-rahmen')).toBeVisible();
    const kopf = page.getByTestId('geraet-kopf');
    const einstieg = page.getByTestId('geraet-technik-oeffnen');
    await expect(einstieg).toBeVisible();
    // „Oben" heißt: vor dem Baustein „Details" (Fuß), direkt nach dem Kopf - nie mehr daneben.
    const kopfBox = await kopf.boundingBox();
    const einstiegBox = await einstieg.boundingBox();
    expect(einstiegBox!.y).toBeGreaterThan(kopfBox!.y);
    const details = page.getByTestId('baustein-details');
    if (await details.count() > 0) {
      const detailsBox = await details.boundingBox();
      expect(einstiegBox!.y).toBeLessThan(detailsBox!.y);
    }
    await schiesse(page, breite, 'geraeteseite-technik-einstieg-oben');
  });

  test(`Box-Seite mit Technik an (${breite}px)`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto(`/e2e/startansicht.html?ansicht=box-halle1&admin=1`);
    await expect(page.getByTestId('box-rahmen')).toBeVisible();
    await expect(page.getByTestId('geraet-technik-oeffnen')).toBeVisible();
    await schiesse(page, breite, 'box-seite-technik-an');
  });
}
