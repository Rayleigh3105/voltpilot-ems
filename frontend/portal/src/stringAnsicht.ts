/**
 * Strings und Anomalien im Portal: die Sätze zu den Antworten von `/api/v1/sites/{id}/strings` und
 * `/api/v1/strings/befunde`. Die Regel selbst rechnet der Server (docs/contracts/v2/string-befund.md).
 */
import type { Paket } from './modulKatalog';

export interface StringEingang {
  nr: number;
  kw: number | null;
  auffaellig: boolean;
}

/** `prozent` = was der Eingang gemessen an seinem üblichen Anteil geliefert hat; `null` ohne genug Sonne. */
export interface StringVerlaufTag {
  tag: string;
  prozent: number | null;
}

export interface StringBefund {
  eingang: number;
  art: 'schwach' | 'tot';
  seit: string;
  defizitProzent: number;
  verlauf: StringVerlaufTag[];
}

export interface StringGeraet {
  entityId: string;
  geraetId: string;
  name: string;
  wort: string;
  stand: 'eingaenge' | 'nur_summe' | 'wartet';
  gemessenAm: string | null;
  summeKw: number | null;
  eingaenge: StringEingang[];
  lernt: boolean;
  befunde: StringBefund[];
}

export interface StringHinweis {
  siteId: string;
  boxRef: string;
  geraetId: string;
  geraetName: string;
  wort: string;
  eingang: number;
  art: 'schwach' | 'tot';
  seit: string;
  defizitProzent: number;
}

/** Nur die Industrie kann das Modul buchen; `null` = die Paketschranke ist aus, dann entscheidet der Server. */
export const stringsImPaket = (p: Paket | null): boolean =>
  !p || (p.basis === 'basis-industrie' && p.gebucht.includes('strings-anomalien'));

const liefertNichts = (b: { art: string; defizitProzent: number }) => b.art === 'tot' || b.defizitProzent >= 98;

export function befundSatz(wort: string, b: { eingang: number; art: string; defizitProzent: number }): string {
  return liefertNichts(b)
    ? `${wort} ${b.eingang} liefert nichts`
    : `${wort} ${b.eingang} liefert ${Math.round(b.defizitProzent)}\u00a0% weniger als die anderen`;
}

const seitText = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin',
});

export function befundGruende(b: StringBefund): string {
  const gruende = liefertNichts(b)
    ? 'eine defekte Sicherung, ein gelöster Stecker oder ein ausgeschalteter Trenner'
    : 'Schatten, Schmutz oder eine defekte Sicherung';
  return `Seit ${seitText.format(new Date(b.seit))}. Häufige Gründe: ${gruende}.`;
}

export const mehrzahl = (wort: string): string => (wort === 'String' ? 'Strings' : 'Eingänge');

const zahl = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const kwText = (kw: number | null): string => (kw == null ? '—' : `${zahl.format(kw)} kW`);

export function summeSatz(g: StringGeraet, jetzt: number): string | null {
  if (g.summeKw == null || !g.gemessenAm) return null;
  const min = Math.max(0, Math.round((jetzt - Date.parse(g.gemessenAm)) / 60_000));
  const vor = min < 1 ? 'gerade eben' : min === 1 ? 'vor 1 Minute' : `vor ${min} Minuten`;
  return `Zusammen ${kwText(g.summeKw)}, gemessen ${vor}`;
}

export const NUR_SUMME_SATZ =
  'Dieses Gerät meldet nur die Summe aller Eingänge, deshalb kann VoltPilot sie nicht einzeln vergleichen.';
export const wartetSatz = (wort: string): string =>
  `Noch keine Werte je ${wort}. Sie erscheinen, sobald die Box sie liest.`;
export const lerntSatz = (wort: string): string =>
  `VoltPilot lernt noch, was jeder ${wort} üblicherweise liefert. Ein Ausfall wird trotzdem gleich gemeldet.`;
