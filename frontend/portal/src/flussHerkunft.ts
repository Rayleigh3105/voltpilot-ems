/**
 * Die bilanzielle Herkunft je Weg des Energieflusses und die Zahlwörter des Leitungsplans (`leitungsplan.ts`).
 *
 * Eigenes Modul (Bündel-Wächter `test/bundle-smoke.sh`): das Cockpit im Einstieg braucht für Tagesleiste, Bilanz und
 * Kacheln nur die Herkunft und die Zahlwörter. Über `leitungsplan.ts` lagen Spur-Geometrie, Knotentexte und der Satz
 * der Energie-Bühne im ersten Bild, weil Rollup ein Modul nur als Ganzes in ein Stück legt. `leitungsplan.ts` reicht
 * alles unverändert weiter.
 */
import { NBSP } from './format';

/** Unter diesem Betrag gibt es keine Spur (wie überall im Portal). */
export const TOTBAND_KW = 0.05;
export const TOTBAND_KWH = 0.05;

export type Paar =
  | 'pv>load'
  | 'pv>batt'
  | 'pv>grid'
  | 'batt>load'
  | 'batt>grid'
  | 'grid>load'
  | 'grid>batt';

export const PAARE: readonly Paar[] = [
  'pv>load',
  'pv>batt',
  'pv>grid',
  'batt>load',
  'batt>grid',
  'grid>load',
  'grid>batt',
];

/**
 * Ein Moment des Flusses. Leistung in kW (jetzt, eine Viertelstunde) oder
 * Energie in kWh (heute bis jetzt) - die Rechnung ist dieselbe.
 * Vorzeichen wie `LiveSnapshot`: Speicher + = lädt, Netz + = Bezug.
 */
export interface FlussWerte {
  pv: number | null;
  load: number | null;
  /** + lädt, − gibt ab. */
  batt: number | null;
  /** + Bezug, − Einspeisung. */
  grid: number | null;
}

/** Energie getrennt nach Richtung (für „Heute“: Speicher und Netz fließen in beide Richtungen). */
export interface FlussEnergie {
  pv: number | null;
  load: number | null;
  laden: number | null;
  abgeben: number | null;
  bezug: number | null;
  einspeisung: number | null;
}

export type Herkunft = Record<Paar, number>;

function leer(): Herkunft {
  return {
    'pv>load': 0,
    'pv>batt': 0,
    'pv>grid': 0,
    'batt>load': 0,
    'batt>grid': 0,
    'grid>load': 0,
    'grid>batt': 0,
  };
}

/**
 * Herkunft bilanziell, mit Vorrang: Sonne zuerst ins Haus, dann in den
 * Speicher, dann ins Netz; Speicherentladung zuerst ins Haus; Netzbezug zuerst
 * ins Haus, dann in den Speicher. Alle Eingänge sind Beträge ≥ 0.
 */
export function verteile(
  pv: number,
  load: number,
  laden: number,
  abgeben: number,
  bezug: number,
  einspeisung: number,
): Herkunft {
  const P = leer();
  let a = Math.max(pv, 0);
  let L = Math.max(load, 0);
  let C = Math.max(laden, 0);
  let E = Math.max(einspeisung, 0);
  let D = Math.max(abgeben, 0);
  let I = Math.max(bezug, 0);
  let v = Math.min(a, L); P['pv>load'] = v; a -= v; L -= v;
  v = Math.min(a, C); P['pv>batt'] = v; a -= v; C -= v;
  v = Math.min(a, E); P['pv>grid'] = v; a -= v; E -= v;
  v = Math.min(D, L); P['batt>load'] = v; D -= v; L -= v;
  v = Math.min(D, E); P['batt>grid'] = v; D -= v; E -= v;
  v = Math.min(I, L); P['grid>load'] = v; I -= v; L -= v;
  v = Math.min(I, C); P['grid>batt'] = v;
  return P;
}

/**
 * Herkunft eines Moments (kW oder kWh einer Viertelstunde). null = unvollständig:
 * fehlt eine Rolle (auch die Speicherleistung), erfindet der Fluss keine
 * Aufteilung. Eine Anlage OHNE Speicher trägt dort 0, nicht null.
 */
export function herkunftMoment(w: FlussWerte): Herkunft | null {
  const x = w;
  if (x.pv == null || x.load == null || x.grid == null || x.batt == null) return null;
  return verteile(
    x.pv,
    x.load,
    Math.max(x.batt, 0),
    Math.max(-x.batt, 0),
    Math.max(x.grid, 0),
    Math.max(-x.grid, 0),
  );
}

/** Summe der Herkunft über mehrere Viertelstunden (Energie „heute“). */
export function herkunftSumme(teile: (Herkunft | null)[]): Herkunft {
  const s = leer();
  for (const t of teile) {
    if (!t) continue;
    for (const p of PAARE) s[p] += t[p];
  }
  return s;
}

const NF1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const NF0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

/** Betrag mit einer Nachkommastelle wie überall im Portal. Richtung steht nie als Minus. */
export function zahl(x: number): string {
  return NF1.format(Math.abs(x));
}
export function kw(x: number | null): string {
  return x == null ? '—' : `${zahl(x)}${NBSP}kW`;
}
export function kwh(x: number | null): string {
  return x == null ? '—' : `${zahl(x)}${NBSP}kWh`;
}
export function prozent(x: number | null): string {
  return x == null ? '—' : `${NF0.format(x)}${NBSP}%`;
}

/** Preis mit Vorzeichen und einer Nachkommastelle. */
export function ct(x: number): string {
  return `${NF1.format(x)}${NBSP}ct/kWh`;
}
