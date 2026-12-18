import { createContext, useContext } from 'react';
import type { Paket } from './modulKatalog';

/**
 * Das Paket des angemeldeten Kunden (`ebenenNav.paketAus`), einmal in der Schale gesetzt. Seiten und Hooks lesen es hier,
 * statt es durch jede Stufe zu reichen. `null` = nichts einschränken.
 */
const PaketKontext = createContext<Paket | null>(null);

export const PaketAnbieter = PaketKontext.Provider;

export function usePaket(): Paket | null {
  return useContext(PaketKontext);
}
