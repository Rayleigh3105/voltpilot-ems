/**
 * Netzspannung je Phase (Vertrag `docs/contracts/netzspannung-v1.md`): was Zeile und Blatt sagen. Grenzen und Frist
 * sind an `netzspannung-vectors.json` gebunden; die Stufe je Wert bildet der Server.
 */
import { fmtRelative } from './format';

export const GRENZEN_V = [207, 218, 242, 253] as const;
export const FRISCH_S = 900;

export type Spannungsstufe = 'sehr_niedrig' | 'niedrig' | 'normal' | 'hoch' | 'sehr_hoch';
export type Spannungsquelle = 'netzzaehler' | 'hybrid' | 'solar';

export interface Netzspannung {
  /** `null`, solange keine Werte vorliegen: dann gibt es keine Zeile. */
  quelle: Spannungsquelle | null;
  phasen: { phase: 'L1' | 'L2' | 'L3'; volt: number | null; zeit: string | null; stufe: Spannungsstufe | null }[];
  tag: { zeit: string; volt: number }[];
}

export const STUFEN_WORT: Record<Spannungsstufe, string> = {
  sehr_niedrig: 'sehr niedrig',
  niedrig: 'niedrig',
  normal: 'normal',
  hoch: 'hoch',
  sehr_hoch: 'sehr hoch',
};

const QUELLEN_WORT: Record<Spannungsquelle, string> = {
  netzzaehler: 'am Hausanschluss',
  hybrid: 'an der Netzseite des Wechselrichters',
  solar: 'am Solar-Wechselrichter',
};

/** Je schlimmer, desto höher; zu hoch geht bei Gleichstand vor, weil dann Wechselrichter abschalten. */
const RANG: Record<Spannungsstufe, number> = { normal: 0, niedrig: 1, hoch: 2, sehr_niedrig: 3, sehr_hoch: 4 };

export interface Phasenbild {
  phase: 'L1' | 'L2' | 'L3';
  /** Ganze Volt, wie angezeigt; `null` = fehlt (nie 0). */
  volt: number | null;
  stufe: Spannungsstufe | null;
}

export interface Spannungsbild {
  phasen: Phasenbild[];
  /** Älter als die Frist: keine Ampel, nur das Alter. */
  veraltet: boolean;
  /** Farbe der Lampe; `null` ohne Ampel (veraltet). */
  lampe: Spannungsstufe | 'fehlt' | null;
  kurz: string;
  /** „238 · 247 · 240 V“ */
  werte: string;
  quelle: string;
  alter: string;
}

function aufzaehlung(namen: string[]): string {
  return namen.length < 2 ? namen.join('') : `${namen.slice(0, -1).join(', ')} und ${namen[namen.length - 1]}`;
}

export function spannungsbild(stand: Netzspannung, jetzt: Date = new Date()): Spannungsbild | null {
  if (!stand.quelle) return null;
  const zeiten = stand.phasen.flatMap((p) => (p.zeit ? [Date.parse(p.zeit)] : []));
  if (!zeiten.length) return null;
  const neuester = Math.max(...zeiten);
  const veraltet = jetzt.getTime() - neuester > FRISCH_S * 1000;
  const phasen: Phasenbild[] = stand.phasen.map((p) => {
    // Eine Phase, die eine Frist hinter den anderen zurückliegt, liefert nicht mehr mit.
    const da = p.volt != null && p.stufe != null && p.zeit != null && neuester - Date.parse(p.zeit) <= FRISCH_S * 1000;
    return { phase: p.phase, volt: da ? Math.round(p.volt!) : null, stufe: da && !veraltet ? p.stufe : null };
  });
  const alter = fmtRelative(new Date(neuester).toISOString(), jetzt);
  const fehlend = phasen.filter((p) => p.volt == null).map((p) => p.phase);
  const schlimmste = phasen.reduce<Spannungsstufe>((s, p) => (p.stufe && RANG[p.stufe] > RANG[s] ? p.stufe : s), 'normal');
  let lampe: Spannungsbild['lampe'] = null;
  let kurz = `Stand ${alter}`;
  if (!veraltet) {
    if (schlimmste !== 'normal') {
      const namen = phasen.filter((p) => p.stufe === schlimmste).map((p) => p.phase);
      lampe = schlimmste;
      kurz = `${aufzaehlung(namen)} ${namen.length > 1 ? 'sind' : 'ist'} ${STUFEN_WORT[schlimmste]}`;
    } else if (fehlend.length) {
      lampe = 'fehlt';
      kurz = `${aufzaehlung(fehlend)} ${fehlend.length > 1 ? 'fehlen' : 'fehlt'}`;
    } else {
      lampe = 'normal';
      kurz = 'Alle Phasen normal';
    }
  }
  return {
    phasen,
    veraltet,
    lampe,
    kurz,
    werte: `${phasen.map((p) => p.volt ?? 'fehlt').join(' · ')} V`,
    quelle: QUELLEN_WORT[stand.quelle],
    alter,
  };
}

/** Die Skala der Balken: 200 bis 260 V; Werte außerhalb stehen am Rand. */
export const SKALA_V = { von: 200, bis: 260 } as const;

export function aufSkala(volt: number): number {
  return Math.min(100, Math.max(0, ((volt - SKALA_V.von) / (SKALA_V.bis - SKALA_V.von)) * 100));
}

const BERLIN = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hour12: false });

function stundeDesTages(iso: string): number {
  const [h, m] = BERLIN.format(new Date(iso)).split(':').map(Number);
  return h + m / 60;
}

export interface Tageskurve {
  /** Spannungsachse. */
  von: number;
  bis: number;
  /** Zusammenhängende Stücke in Prozent der Fläche; eine Lücke wird nicht überbrückt. */
  stuecke: [number, number][][];
  ende: [number, number];
}

export function tageskurve(tag: Netzspannung['tag']): Tageskurve | null {
  if (!tag.length) return null;
  const werte = tag.map((p) => p.volt);
  const von = Math.floor(Math.min(225, ...werte.map((v) => v - 3)));
  const bis = Math.ceil(Math.max(258, ...werte.map((v) => v + 3)));
  const stuecke: [number, number][][] = [];
  let davor = -Infinity;
  for (const p of tag) {
    const zeit = Date.parse(p.zeit);
    const punkt: [number, number] = [(stundeDesTages(p.zeit) / 24) * 100, ((bis - p.volt) / (bis - von)) * 100];
    if (zeit - davor > 30 * 60_000) stuecke.push([]);
    stuecke[stuecke.length - 1].push(punkt);
    davor = zeit;
  }
  const letztes = stuecke[stuecke.length - 1];
  return { von, bis, stuecke, ende: letztes[letztes.length - 1] };
}
