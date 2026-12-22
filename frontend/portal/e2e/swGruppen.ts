import type { Page } from '@playwright/test';

/**
 * Klappt die Gruppen unter der Software-Liste auf (Linien, Ohne Kundenkonto, Automatik, Verlauf); sie starten
 * eingeklappt und hängen ihren Inhalt erst beim Aufklappen ein. Die Gruppe „Ohne Kundenkonto" erscheint erst, wenn ihre
 * Daten da sind: darum wird erst gewartet, bis die Gruppen stehen, und dann bis keine mehr zu ist.
 */
export async function gruppenOeffnen(page: Page): Promise<void> {
  const gruppen = page.getByTestId('sw-gruppen');
  await gruppen.waitFor();
  await page.waitForLoadState('networkidle');
  const zu = gruppen.locator('button[aria-expanded="false"]');
  // Der Zähler fällt mit jedem Klick: immer den ersten zugeklappten Kopf nehmen, nie eine Liste von vorher.
  while ((await zu.count()) > 0) await zu.first().click();
}
