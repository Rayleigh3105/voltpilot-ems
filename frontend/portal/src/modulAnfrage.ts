/**
 * „Interesse melden“ (VOE-156, Teil interesse): was der Kunde zu seinem Paket sieht und wie er Interesse an etwas
 * meldet, das seine Basis nicht enthält. Alles hier ist Kundensprache: das Wort „Modul“ und ein Preis kommen nie vor
 * (`modulAnfrage.test.ts` pinnt das). Ein Angebot zeigt nur etwas, das fertig, für die Basis des Kunden vorgesehen und
 * noch nicht gebucht ist (`buchbareModule` vom Server) - und nur, solange die Module durchgesetzt werden: sonst hat der
 * Kunde ohnehin alles, und ein Angebot wäre falsch.
 */
import { request, type TenantContext } from './api';
import { BASEN, modul as katalogModul, type BasisId } from './modulKatalog';
import { paketAus } from './ebenenNav';

export interface ModulAnfrage {
  id: string;
  modul: string;
  personName: string;
  /** ISO-Zeitpunkt (UTC). */
  angefragtAm: string;
  status: 'angefragt' | 'gebucht' | 'abgelehnt';
  mailStatus: 'ausstehend' | 'gesendet' | 'fehlgeschlagen';
  mailFehler: string | null;
  entschiedenAm: string | null;
  entschiedenVon: string | null;
}

/** Was der Kunde zu seinen Anfragen liest: die offenen und die Angebote, die diese Person ausgeblendet hat. */
export interface KundeSicht {
  angefragt: ModulAnfrage[];
  ausgeblendet: string[];
}

export const modulAnfrageApi = {
  sicht: () => request<KundeSicht>('/api/v1/module/anfragen'),
  interesse: (modul: string) =>
    request<KundeSicht>(`/api/v1/module/${encodeURIComponent(modul)}/interesse`, { method: 'POST' }),
  ausblenden: (modul: string) =>
    request<KundeSicht>(`/api/v1/module/${encodeURIComponent(modul)}/ausblenden`, { method: 'POST' }),
};

/** Der Kalendertag (JJJJ-MM-TT) eines Zeitpunkts nach der Uhr des Betriebs, wie der Server Buchungstage rechnet. */
export function tagBerlin(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d);
}

/** „12.01.2027“ zu einem Zeitpunkt. */
export function datumAnfrage(iso: string): string {
  const [j, m, t] = tagBerlin(iso).split('-');
  return j && m && t ? `${t}.${m}.${j}` : iso;
}

/** Die Zeile je Basis und Modul in Kundensprache, so wie „Ihr Paket“ sie zeigt. */
export const BASIS_KUNDE: Record<BasisId, string> = {
  'basis-zuhause': 'Wechselrichter sehen, Heizstab und Wallbox steuern',
  'basis-industrie': 'Alle Standorte, Wechselrichter und Zähler sehen',
};

export const MODUL_KUNDE: Record<string, string> = {
  'strings-anomalien': 'Findet den String, der zu wenig liefert',
  alarme: 'Eigene Grenzwerte, Empfänger und Ruhezeiten',
  'messstellen-berichte': 'Zähler, Auswertungen und Berichte für Ihr Unternehmen',
  energiemanagement: 'Bewertung, Ziele und Maßnahmen an einem Ort',
  'speicher-fahrplan': 'VoltPilot plant Ihren Speicher nach Sonne und Preis',
  lastspitzen: 'Der Speicher senkt Ihre Bezugsspitze',
  ladepark: 'Ladepunkte verwalten, verteilen und freigeben',
  'erzeuger-vermarktung': 'Erzeuger steuern und Strom direkt vermarkten',
  'weitere-geraete-regeln': 'Pumpen, Lüftung und Zeitpläne nach Ihren Regeln',
  individuell: 'Eigene Steuerlogik, gemeinsam abgestimmt',
};

/** Ein ruhiges Angebot auf einer Seite: eine Überschrift und ein Satz, der sagt, was der Kunde davon hat. */
export interface AngebotText {
  titel: string;
  text: string;
}

export const ANGEBOT_TEXT: Record<string, AngebotText> = {
  'speicher-fahrplan': {
    titel: 'Ihr Speicher kann mehr',
    text: 'VoltPilot plant ihn auf Wunsch nach Sonne und Strompreis.',
  },
  'strings-anomalien': {
    titel: 'Liefert ein String zu wenig?',
    text: 'VoltPilot vergleicht Ihre Strings und meldet, welcher schwächelt.',
  },
  alarme: {
    titel: 'Meldungen nach Ihren Grenzwerten',
    text: 'Eigene Grenzwerte, Empfänger und Ruhezeiten für Ihre Anlagen.',
  },
  'messstellen-berichte': {
    titel: 'Zähler und Berichte im Blick',
    text: 'Messstellen, Auswertungen und Berichte für Ihr Unternehmen.',
  },
  lastspitzen: {
    titel: 'Lastspitzen senken',
    text: 'Ihr Speicher kappt die Bezugsspitze und senkt den Leistungspreis.',
  },
  ladepark: {
    titel: 'Mehr Ladepunkte im Griff',
    text: 'Ladepunkte verwalten, Leistung verteilen und Zugang freigeben.',
  },
  'weitere-geraete-regeln': {
    titel: 'Mehr Geräte steuern',
    text: 'Pumpen, Lüftung und Zeitpläne nach Ihren Regeln.',
  },
  energiemanagement: {
    titel: 'Energiemanagement mit Nachweis',
    text: 'Bewertung, Ziele und Maßnahmen an einem Ort.',
  },
  'erzeuger-vermarktung': {
    titel: 'Erzeuger steuern und vermarkten',
    text: 'Anlagen steuern und den Strom direkt vermarkten.',
  },
};

/**
 * Die Seiten, die ein Angebot tragen dürfen, und welche Leistungen dort passen (die erste mögliche gilt: je Seite
 * höchstens EIN Angebot). Eine Seite steht hier nur, wo das Angebot dem Kunden an dieser Stelle hilft.
 */
export type AngebotSeite = 'steuerung' | 'uebersicht' | 'meldungen';

export const ANGEBOT_SEITEN: Record<AngebotSeite, readonly string[]> = {
  steuerung: ['speicher-fahrplan'],
  uebersicht: ['strings-anomalien', 'messstellen-berichte'],
  meldungen: ['alarme'],
};

/** Was das Portal zum Paket weiß: der Kontext des Kunden plus seine Anfragen. `null` = nichts anbieten. */
export interface ModulSicht {
  ctx: Pick<TenantContext, 'basis' | 'durchsetzung' | 'gebuchteModule' | 'buchbareModule'>;
  angefragt: ModulAnfrage[];
  ausgeblendet: string[];
}

export function offeneAnfrage(sicht: ModulSicht, modul: string): ModulAnfrage | undefined {
  return sicht.angefragt.find((a) => a.modul === modul && a.status === 'angefragt');
}

/** Wird dem Kunden etwas angeboten? Nur mit durchgesetztem Paket und nur, was er zubuchen kann. */
function anbietbar(sicht: ModulSicht, modul: string): boolean {
  return paketAus(sicht.ctx) != null && sicht.ctx.buchbareModule.includes(modul) && katalogModul(modul)?.fertig === true;
}

/**
 * Das Angebot dieser Seite, oder `null`. Ein Ausgeblendetes fehlt; ein schon angefragtes bleibt, bis es gebucht oder
 * abgelehnt ist, und sagt dann „angefragt“ statt des Knopfs.
 */
export function angebotFuer(
  seite: AngebotSeite,
  sicht: ModulSicht | null,
): { modul: string; text: AngebotText; angefragt: ModulAnfrage | null } | null {
  if (!sicht) return null;
  for (const id of ANGEBOT_SEITEN[seite]) {
    const text = ANGEBOT_TEXT[id];
    if (!text || !anbietbar(sicht, id)) continue;
    const angefragt = offeneAnfrage(sicht, id) ?? null;
    if (!angefragt && sicht.ausgeblendet.includes(id)) continue;
    return { modul: id, text, angefragt };
  }
  return null;
}

export type PaketZustand = 'aktiv' | 'interesse' | 'angefragt';

export interface PaketZeile {
  id: string;
  name: string;
  zeile: string;
  zustand: PaketZustand;
  /** Nur bei `angefragt`: „Sie haben am 12.01.2027 Interesse gemeldet.“ */
  angefragtAm: string | null;
}

/**
 * Die Zeilen von „Ihr Paket“: die Basis, jede gebuchte Leistung (aktiv), danach alles, was der Kunde zubuchen kann
 * (Interesse melden oder angefragt). Nicht Fertiges und nicht Buchbares steht nicht darin; ein Ausblenden betrifft
 * nur die Angebote auf den Seiten, nie diese Liste. `null` ohne durchgesetztes Paket.
 */
export function paketZeilen(sicht: ModulSicht | null): PaketZeile[] | null {
  if (!sicht || paketAus(sicht.ctx) == null || !sicht.ctx.basis) return null;
  const basis = sicht.ctx.basis;
  const zeilen: PaketZeile[] = [
    { id: basis, name: BASEN[basis].name, zeile: BASIS_KUNDE[basis], zustand: 'aktiv', angefragtAm: null },
  ];
  for (const id of sicht.ctx.gebuchteModule) {
    const m = katalogModul(id);
    if (m) zeilen.push({ id, name: m.name, zeile: MODUL_KUNDE[id] ?? m.inhalt, zustand: 'aktiv', angefragtAm: null });
  }
  for (const id of sicht.ctx.buchbareModule) {
    const m = katalogModul(id);
    if (!m || !m.fertig) continue;
    const a = offeneAnfrage(sicht, id);
    zeilen.push({
      id,
      name: m.name,
      zeile: MODUL_KUNDE[id] ?? m.inhalt,
      zustand: a ? 'angefragt' : 'interesse',
      angefragtAm: a ? datumAnfrage(a.angefragtAm) : null,
    });
  }
  return zeilen;
}
