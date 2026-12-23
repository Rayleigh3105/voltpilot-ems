/**
 * Die Knotentypen der Gruppe „strategie“ im Knotenkatalog (`catalog.json`).
 *
 * Eigene kleine Liste (Bündel-Wächter `test/bundle-smoke.sh`): das Cockpit im Einstieg fragt nur, ob ein Flow einen
 * Strategie-Knoten trägt (`surface.ts`, `steuerung.ts`). Über `catalogType` lagen dafür der ganze Katalog (rund
 * 5 kB gz) und das Editor-Modell `model.ts` im ersten Bild. `strategieTypen.test.ts` hält die Liste gleich mit dem
 * Katalog.
 */
export const STRATEGIE_TYPEN: ReadonlySet<string> = new Set([
  'vp.strategy.market',
  'vp.strategy.peakshaving',
  'vp.strategy.atypical-grid',
]);

/** Ist dieser Knotentyp ein Strategie-Knoten (Katalog-Gruppe „strategie“)? */
export function istStrategieTyp(type: string): boolean {
  return STRATEGIE_TYPEN.has(type);
}
