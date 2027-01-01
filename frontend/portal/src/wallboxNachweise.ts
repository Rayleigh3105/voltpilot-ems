/**
 * Nachweisliste: an welchem Modell hat jemand am echten Gerät belegt, dass die Wallbox die Ladegrenze der Box
 * einhält. Eintragen nur mit Datum, Firmware und dem Ort des Belegs (siehe `docs/wallbox-marken.md`); ein
 * Simulator oder eine Herstellerunterlage ist kein Nachweis.
 */
export interface LadegrenzenNachweis {
  /** `WallboxModell.id` aus `wallboxMarken.ts`. */
  modellId: string;
  datum: string;
  firmware: string;
  beleg: string;
}

export const LADEGRENZEN_NACHWEISE: readonly LadegrenzenNachweis[] = [];

export function ladegrenzenBelegt(modellId: string): LadegrenzenNachweis | null {
  return LADEGRENZEN_NACHWEISE.find((n) => n.modellId === modellId) ?? null;
}
