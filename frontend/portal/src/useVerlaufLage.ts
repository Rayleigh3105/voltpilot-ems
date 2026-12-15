import { useEffect, useMemo, useRef, useState } from 'react';
import { useLage } from './LageKontext';
import { verlaufRest, verlaufStand, type LageBild, type VerlaufRest } from './lage';

const VIERTEL_MS = 15 * 60_000;

export interface VerlaufLage {
  /** Bis wohin die GEZEIGTEN Werte reichen; `null` = bis jetzt. */
  messBis: Date | null;
  /** Ab hier wird nachgeliefert: die Fläche heißt „wird nachgeliefert“ statt „keine Messwerte“. */
  folgtAb: Date | null;
  /** Der Satz dazu in der Statuszeile. `bisEnde` = Ende des gezeigten Zeitraums. */
  rest: (now: Date, kurz: boolean, bisEnde: string | null | undefined) => VerlaufRest | null;
}

/** Das Ende des letzten Eimers; `minuten` = seine Länge (Kalendereimer: 0 oder ein Tag und mehr, dann unerheblich). */
export function letzterWertBis(eimer: readonly { start: string }[] | null | undefined, minuten: number): Date | null {
  const letzter = eimer?.length ? new Date(eimer[eimer.length - 1].start).getTime() : NaN;
  return Number.isNaN(letzter) || !(minuten > 0) || minuten >= 1440 ? null : new Date(letzter + minuten * 60_000);
}

/**
 * Die Lage der Anlage für eine Verlaufsseite. Deren Antwort holt niemand im Takt, die Lage schon - zwei Dinge dürfen
 * deshalb nicht auseinanderlaufen:
 *
 * - Rückt der Stand vor (je Viertelstunde, zuletzt auf „bis jetzt“), lädt die Seite nach; bis die neue Antwort da ist,
 *   gilt der Stand weiter, mit dem die gezeigte geladen wurde.
 * - Der Verlauf wird erst nach dem Eintreffen gebildet und kann hinter der Lage liegen. Die offene Zeit beginnt
 *   darum spätestens hinter dem letzten gezeigten Wert (`werteBis`), sonst stünde dazwischen „keine Messwerte“.
 */
export function useVerlaufLage(antwort: unknown, werteBis: Date | null, neuLaden: () => void): VerlaufLage {
  const { bild } = useLage();
  const [gilt, setGilt] = useState<LageBild | null>(bild);
  const aktuell = useRef(bild);
  aktuell.current = bild;
  const laden = useRef(neuLaden);
  laden.current = neuLaden;

  const neu = viertel(bild);
  const alt = viertel(gilt);
  const rueckt = alt != null && neu !== alt;
  useEffect(() => {
    if (rueckt) laden.current();
  }, [neu, rueckt]);
  useEffect(() => {
    if (antwort != null) setGilt(aktuell.current);
  }, [antwort]);
  // Solange der Stand derselbe ist (oder bisher nichts los war), zählt die frischeste Lage: ihre Restzeit läuft.
  useEffect(() => {
    if (!rueckt) setGilt(bild);
  }, [bild, rueckt]);

  const lage = rueckt ? gilt : bild;
  const stand = verlaufStand(lage);
  const bisMs = stand ? Math.min(stand.bis.getTime(), werteBis?.getTime() ?? Infinity) : null;
  const folgt = stand?.folgt === true;
  return useMemo(() => {
    const messBis = bisMs == null ? null : new Date(bisMs);
    return {
      messBis,
      folgtAb: folgt ? messBis : null,
      rest: (now, kurz, bisEnde) => verlaufRest(lage, now, kurz, bisEnde),
    };
  }, [bisMs, folgt, lage]);
}

function viertel(bild: LageBild | null): number | null {
  const stand = verlaufStand(bild);
  return stand ? Math.floor(stand.bis.getTime() / VIERTEL_MS) : null;
}
