/** Was die Demo sich über ein Neuladen hinweg merkt - nur in diesem Tab. Alles andere setzt neu laden zurück. */
import { ZAEHLER_PFAD } from './netz';
import { KACHELN, type KachelId, type Sicht } from './welten';

const ANGESEHEN = 'vp.demo.angesehen';
const OHNE_HINWEISE = 'vp.demo.ohneHinweise';
export const KONTAKT = 'https://voltpilot.de/kontakt';

export interface Wahl { kachel: KachelId | null; sicht: Sicht }

export function wahlAus(suche: string): Wahl {
  const p = new URLSearchParams(suche);
  return { kachel: KACHELN.find((k) => k === p.get('kachel')) ?? null, sicht: p.get('sicht') === 'kunde' ? 'kunde' : 'alle' };
}

export function adresse(kachel: KachelId | null, sicht: Sicht = 'alle'): string {
  if (!kachel) return '/';
  return `/?kachel=${kachel}${sicht === 'kunde' ? '&sicht=kunde' : ''}`;
}

export function angesehen(): KachelId[] {
  const roh = (sessionStorage.getItem(ANGESEHEN) ?? '').split(',');
  return KACHELN.filter((k) => roh.includes(k));
}

export const hinweiseAus = () => sessionStorage.getItem(OHNE_HINWEISE) === 'ja';
export const blendeHinweiseAus = () => sessionStorage.setItem(OHNE_HINWEISE, 'ja');

/** Alles vergessen, was das Portal im Browser ablegt: jeder Aufruf der Demo beginnt gleich. */
export function setzeZurueck(): void {
  localStorage.clear();
  const behalten = [ANGESEHEN, OHNE_HINWEISE].map((k) => [k, sessionStorage.getItem(k)] as const);
  sessionStorage.clear();
  for (const [k, v] of behalten) if (v != null) sessionStorage.setItem(k, v);
}

/** Merkt die geöffnete Kachel und zählt sie einmal je Tab - der Rumpf ist nur das Wort der Kachel. */
export function oeffne(kachel: KachelId): void {
  const da = angesehen();
  if (da.includes(kachel)) return;
  sessionStorage.setItem(ANGESEHEN, [...da, kachel].join(','));
  void fetch(ZAEHLER_PFAD, { method: 'POST', body: kachel, keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain' } })
    .catch(() => {});
}

export function anfrageAdresse(): string {
  const k = angesehen();
  return k.length ? `${KONTAKT}?demo=${k.join(',')}` : KONTAKT;
}
