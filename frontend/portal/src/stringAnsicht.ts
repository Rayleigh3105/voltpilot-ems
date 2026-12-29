/**
 * Strings und Anomalien im Portal: die Sätze zu den Antworten von `/api/v1/sites/{id}/strings` und
 * `/api/v1/strings/befunde`. Die Regel selbst rechnet der Server (docs/contracts/v2/string-befund.md).
 */
import type { Paket } from './modulKatalog';

/** `offen` und `kurzschluss` sind Ausfälle (Warnung), `strom` und `spannung` Hinweise aus mehreren Sonnentagen. */
export type StringArt = 'offen' | 'kurzschluss' | 'strom' | 'spannung';

export interface StringEingang {
  nr: number;
  kw: number | null;
  a: number | null;
  v: number | null;
  auffaellig: boolean;
  art: StringArt | null;
}

/** `prozent` = was der Eingang gemessen an seinem üblichen Anteil geliefert hat; `null` ohne genug Sonne. */
export interface StringVerlaufTag {
  tag: string;
  prozent: number | null;
}

export interface StringBefund {
  eingang: number;
  art: StringArt;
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
  art: StringArt;
  seit: string;
  defizitProzent: number;
}

/** Nur die Industrie kann das Modul buchen; `null` = die Paketschranke ist aus, dann entscheidet der Server. */
export const stringsImPaket = (p: Paket | null): boolean =>
  !p || (p.basis === 'basis-industrie' && p.gebucht.includes('strings-anomalien'));

export const istAusfall = (art: StringArt | null): boolean => art === 'offen' || art === 'kurzschluss';

type BefundKurz = { eingang: number; art: StringArt; defizitProzent: number };

export function befundSatz(wort: string, b: BefundKurz): string {
  const name = `${wort} ${b.eingang}`;
  const prozent = `${Math.round(b.defizitProzent)}\u00a0%`;
  switch (b.art) {
    case 'offen':
      return `${name} hat Spannung, aber keinen Strom`;
    case 'kurzschluss':
      return `${name} hat keine Spannung`;
    case 'strom':
      return `${name} liefert ${prozent} weniger Strom als üblich`;
    case 'spannung':
      return `${name} hat ${prozent} weniger Spannung als üblich`;
  }
}

const uhr = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const tagKurz = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });

/** Heute reicht die Uhrzeit, sonst gehört der Tag dazu. */
export function seitSatz(seit: string, jetzt: number): string {
  const von = new Date(seit);
  const heute = tagKurz.format(von) === tagKurz.format(new Date(jetzt));
  return heute ? `Seit ${uhr.format(von)} Uhr.` : `Seit ${tagKurz.format(von)}, ${uhr.format(von)} Uhr.`;
}

/** Der Text unter dem fett gesetzten {@link befundSatz} eines Ausfalls. */
export function ausfallGrund(b: StringBefund, jetzt: number): string {
  const grund = b.art === 'kurzschluss'
    ? 'Meist ist eine Sicherung defekt oder es liegt ein Kurzschluss vor.'
    : 'Meist ist eine Sicherung oder ein Stecker offen.';
  return `${seitSatz(b.seit, jetzt)} ${grund}`;
}

/** Was der Kunde bei einem Ausfall tun kann - ohne selbst an die Gleichstromseite zu gehen. */
export function ausfallSchritte(wort: string, b: StringBefund): string[] {
  return [
    `Rufen Sie Ihren Fachbetrieb und nennen Sie Wechselrichter und ${wort} ${b.eingang}.`,
    b.art === 'kurzschluss'
      ? 'Geprüft werden Sicherung, Leitung und Stecker.'
      : 'Geprüft werden Sicherung, Trenner und Stecker.',
    'Nicht selbst an die Gleichstromleitungen gehen: Sie stehen bei Licht unter Spannung.',
  ];
}

export function hinweisSatz(wort: string, b: StringBefund): string {
  const name = `${wort} ${b.eingang}`;
  const prozent = `${Math.round(b.defizitProzent)}\u00a0%`;
  // Das Datum endet schon auf einen Punkt.
  const seit = `Seit ${tagKurz.format(new Date(b.seit))}`;
  return b.art === 'strom'
    ? `${name} liefert ${prozent} weniger Strom als üblich, bei normaler Spannung. ${seit} Meist sind es Schatten oder Schmutz - die Module ansehen.`
    : `${name} hat ${prozent} weniger Spannung als im Vergleich mit den anderen üblich. ${seit} Das passt zu einem überbrückten Modul - bei der nächsten Wartung prüfen.`;
}

/** Die Marke im Seitenkopf: nur Ausfälle, ein Hinweis bleibt in der Karte. */
export function ausfallMarke(g: StringGeraet): string | null {
  const aus = g.befunde.filter((b) => istAusfall(b.art));
  if (aus.length === 0) return null;
  if (aus.length > 1) return `${aus.length} ${mehrzahl(g.wort)} ausgefallen`;
  return `${g.wort} ${aus[0].eingang} ohne ${aus[0].art === 'offen' ? 'Strom' : 'Spannung'}`;
}

export const mehrzahl = (wort: string): string => (wort === 'String' ? 'Strings' : 'Eingänge');

const zahl = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ganz = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const mitEinheit = (wert: number | null, format: Intl.NumberFormat, einheit: string) =>
  wert == null ? '—' : `${format.format(wert)}\u00a0${einheit}`;
export const kwText = (kw: number | null): string => mitEinheit(kw, zahl, 'kW');
export const ampereText = (a: number | null): string => mitEinheit(a, zahl, 'A');
export const voltText = (v: number | null): string => mitEinheit(v, ganz, 'V');

export function standSatz(g: StringGeraet): string | null {
  return g.gemessenAm ? `Stand ${uhr.format(new Date(g.gemessenAm))} Uhr · neu jede Minute` : null;
}

export const NUR_SUMME_SATZ =
  'Dieses Gerät meldet nur die Summe aller Eingänge, deshalb kann VoltPilot sie nicht einzeln vergleichen.';
export const wartetSatz = (wort: string): string =>
  `Noch keine Werte je ${wort}. Sie erscheinen, sobald die Box sie liest.`;
export const lerntSatz = (wort: string): string =>
  `VoltPilot lernt noch, was jeder ${wort} üblicherweise liefert. Ein Ausfall wird trotzdem gleich gemeldet.`;
