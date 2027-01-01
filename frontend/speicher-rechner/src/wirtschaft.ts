import type { Netzentgelt, Speicherangebot } from "./typen";

export const BENUTZUNGSSTUNDEN_GRENZE = 2500;

/** Ab 2.500 Benutzungsstunden (Bezug / höchste Leistung) gilt der zweite Preisast. */
export function netzentgeltAst(netz: Netzentgelt, bezugKwh: number, spitzeKw: number) {
  const stunden = spitzeKw > 0 ? bezugKwh / spitzeKw : 0;
  const oben = stunden >= BENUTZUNGSSTUNDEN_GRENZE;
  return { stunden, oben, lp: oben ? netz.lp2 : netz.lp1, ap: oben ? netz.ap2 : netz.ap1 };
}

/** Summe der abgezinsten Jahre: Barwert von 1 € je Jahr. */
export function barwertfaktor(zins: number, jahre: number): number {
  return zins > 0 ? (1 - Math.pow(1 + zins, -jahre)) / zins : jahre;
}

export function anschaffungEur(speicher: Speicherangebot, kwh: number): number {
  if (!kwh) return 0;
  const p = speicher.preisstuetzen;
  let i = 1;
  while (i < p.length - 1 && kwh > p[i][0]) i++;
  const [x0, y0] = p[i - 1], [x1, y1] = p[i];
  return speicher.preisfaktor * (y0 + ((y1 - y0) * (kwh - x0)) / (x1 - x0));
}
