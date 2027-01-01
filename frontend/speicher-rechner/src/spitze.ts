import { STUNDEN_JE_SLOT, type Reihe } from "./typen";

const DT = STUNDEN_JE_SLOT;

/**
 * Kleinste Bezugsleistung, die ein Speicher mit `kwh` und `leistungKw` über die ganze
 * Reihe gehalten hätte (immer nachladen, darüber entladen). Die Reihe ist die gemessene
 * Vergangenheit des Betriebs: aus ihr wird das Ziel für den Fahrplan abgelesen.
 */
export function spitzenzielKw(
  last: Reihe, solar: Reihe, kwh: number, leistungKw: number, eta: number,
): number {
  const n = last.length;
  const x = new Float32Array(n);
  let hoechste = 0;
  for (let t = 0; t < n; t++) {
    x[t] = last[t] - solar[t];
    if (x[t] > hoechste) hoechste = x[t];
  }
  let unten = Math.max(0, hoechste - leistungKw), oben = hoechste;
  const haelt = (ziel: number) => {
    let s = kwh;
    for (let t = 0; t < n; t++) {
      if (x[t] > ziel) {
        s -= ((x[t] - ziel) * DT) / eta;
        if (s < 0) return false;
      } else s = Math.min(kwh, s + Math.min(leistungKw, ziel - x[t]) * DT * eta);
    }
    return true;
  };
  if (haelt(unten)) return unten;
  for (let i = 0; i < 18; i++) {
    const mitte = (unten + oben) / 2;
    if (haelt(mitte)) oben = mitte;
    else unten = mitte;
  }
  return oben;
}
