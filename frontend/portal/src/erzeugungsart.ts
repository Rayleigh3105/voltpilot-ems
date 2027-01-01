/**
 * **Wie die Erzeugung einer Anlage heißt** und welches Zeichen sie trägt: Sonne, Wind, Motor oder neutral „Erzeugung“. Rein,
 * ohne React und ohne Abruf.
 *
 * EINE Regel für Cockpit und Steuerung: das Cockpit fragt mit der Anlagenart der Anlagensteuerung (`erzeuger.ts`,
 * Registerbild), die Steuerung mit der Ausstattung der ganzen Anlage (`surface.ausstattung`). Die Ausstattung enthält
 * dasselbe Registerbild (Vertrag `anlage-ausstattung-v1.md` §4) und dazu Solar außerhalb der Anlagensteuerung.
 */
import { eigenerStrom, type AusstattungStand } from './ausstattungFlaechen';
import type { Quelle } from './leitungsplan';

export type Anlagenart = 'pv' | 'bhkw' | 'gemischt';

/** Das Zeichen der Erzeugung: die Flamme nur, wo allein Motoren erzeugen, sonst die Sonne. */
export function erzeugungsSymbol(art: Anlagenart | null): 'flame' | 'sun' {
  return art === 'bhkw' ? 'flame' : 'sun';
}

/** Die Wörter der Erzeugung auf Steuerung › Geräte (Jetzt-Karte, Tagesbild, Zeitband). */
export interface ErzeugungWorte {
  symbol: 'flame' | 'sun' | 'wind' | 'zap';
  /** „Sonne 8,0 kW“, Zeile und Legende des Tagesbilds. */
  wort: string;
  /** Der Satzanfang, wenn gerade nichts erzeugt wird. */
  keine: string;
  /** Im Satz der Ansicht „nur messen“: „die PV liefert“ 7,9 kW (am Satzanfang groß). */
  liefert: string;
  wohin: string;
  verteilung: string;
  /** Der Titel der Zeile im Zeitband. */
  band: string;
  /**
   * Wer den Strom vor Ort braucht, in der Leiste der Jetzt-Karte: „Haus“ von immer, bei Biogas „Hof“ und bei
   * gemischter Erzeugung „Verbrauch“ — dasselbe Wort wie der untere Knoten des Cockpits (`erzeugerKnoten`).
   */
  verbrauch: string;
}

/** Nur Solar - und jede Anlage, deren Ausstattung unbekannt ist: die Wörter von immer. */
export const SONNE_WORTE: ErzeugungWorte = {
  symbol: 'sun',
  wort: 'Sonne',
  keine: 'Keine Sonne.',
  liefert: 'die PV liefert',
  wohin: 'Wohin geht der Sonnenstrom?',
  verteilung: 'Verteilung des Sonnenstroms',
  band: 'Sonne (PV-Leistung, gemessen bis jetzt, danach Prognose)',
  verbrauch: 'Haus',
};

const ERZEUGT = {
  keine: 'Keine Erzeugung.',
  wohin: 'Wohin geht der erzeugte Strom?',
  verteilung: 'Verteilung des erzeugten Stroms',
} as const;

/** Wind allein: kein Solar und keine andere Erzeugung. Unbekannt und ohne Erzeugung: wie vorher Sonne. */
export function erzeugungsQuelle(a: AusstattungStand): Quelle {
  if (eigenerStrom(a) !== 'erzeugung') return 'sonne';
  const arten = a?.arten ?? [];
  const nurWind = a?.faehigkeiten?.sonne !== true && arten.includes('wind') &&
    !arten.includes('bhkw') && !arten.includes('wasserkraft');
  return nurWind ? 'wind' : 'erzeugung';
}

/**
 * Die Wörter aus der Ausstattung. Ohne eigene Erzeugung bleibt es bei den Wörtern von immer (`eigenerStrom` ist dann
 * `keiner`). Wasserkraft hat kein eigenes Wort und ohne Solar nie eine Sonne als Zeichen.
 */
export function erzeugungWorte(a: AusstattungStand): ErzeugungWorte {
  if (eigenerStrom(a) !== 'erzeugung') return SONNE_WORTE;
  if (erzeugungsQuelle(a) === 'wind') {
    return {
      symbol: 'wind',
      wort: 'Wind',
      keine: 'Kein Windstrom.',
      liefert: 'die Windräder liefern',
      wohin: 'Wohin geht der Windstrom?',
      verteilung: 'Verteilung des Windstroms',
      band: 'Wind (gemessen bis jetzt, danach laut Plan)',
      verbrauch: 'Verbrauch',
    };
  }
  const solar = a?.faehigkeiten?.sonne === true;
  const nurMotor = !solar && !(a?.arten ?? []).some((x) => x === 'wind' || x === 'wasserkraft');
  if (nurMotor) return { ...ERZEUGT, symbol: erzeugungsSymbol('bhkw'), wort: 'Motor', liefert: 'der Motor liefert', band: 'Motor (gemessene Leistung)', verbrauch: 'Hof' };
  return {
    ...ERZEUGT,
    symbol: solar ? erzeugungsSymbol('gemischt') : 'zap',
    wort: 'Erzeugung',
    liefert: 'die Erzeugung liefert',
    band: 'Erzeugung (gemessen bis jetzt, danach laut Plan)',
    verbrauch: 'Verbrauch',
  };
}
