import { SLOTS, STUNDEN_JE_SLOT, type Reihe } from "./typen";

export function energieKwh(kw: Reihe): number {
  let s = 0;
  for (let i = 0; i < kw.length; i++) s += kw[i];
  return s * STUNDEN_JE_SLOT;
}

/** Gewichtete Summe von Reihen, etwa Haushalt, Wärmepumpe und E-Auto. */
export function mische(teile: ReadonlyArray<readonly [Reihe, number]>): Float32Array {
  const o = new Float32Array(SLOTS);
  for (const [reihe, faktor] of teile) {
    if (!faktor) continue;
    for (let i = 0; i < SLOTS; i++) o[i] += reihe[i] * faktor;
  }
  return o;
}

/** Skaliert ein Profil auf einen Jahresverbrauch. */
export function aufJahresverbrauch(profil: Reihe, kwh: number): Float32Array {
  const summe = energieKwh(profil);
  return mische([[profil, summe > 0 ? kwh / summe : 0]]);
}
