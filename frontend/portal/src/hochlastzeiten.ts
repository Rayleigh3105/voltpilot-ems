/**
 * Hochlastzeiten der Netzbetreiber (atypische Netznutzung): Schnittstellen und die Sätze, die Blatt, Dialog und
 * Katalog daraus bilden. Gerechnet wird im Server; hier wird nur gerundet und formuliert. Kunden sehen kW.
 */
import { request } from './api';

export type Jahreszeit = 'winter' | 'fruehling' | 'sommer' | 'herbst';
export interface Fenster { jahreszeit: Jahreszeit; von: string; bis: string }
export interface Veroeffentlichung {
  netzebene: string;
  jahr: number;
  zeiten: Fenster[];
  quelleUrl: string;
  veroeffentlichtAm: string | null;
  geprueftAm: string;
}
export interface Netzbetreiber { id: string; name: string }
export interface AnlageWahl {
  netzbetreiberId: string | null;
  netzbetreiber: string | null;
  netzebene: string | null;
  jahr: number;
  hochlastzeiten: Veroeffentlichung | null;
}
export type Zustand = 'erreicht' | 'knapp_verfehlt' | 'passt_nicht' | 'zu_wenig_messwerte' | 'uhrzeiten_fehlen';
export interface Pruefung {
  zutreffend: boolean;
  zustand: Zustand | null;
  fehlt: 'netzbetreiber' | 'veroeffentlichung' | null;
  netzbetreiber: string | null;
  netzebene: string | null;
  hochlastJahr: number;
  messJahr: number;
  jahresspitzeKw: number | null;
  hochlastspitzeKw: number | null;
  abstandKw: number | null;
  noetigKw: number | null;
  prozent: number | null;
  hoechstensKw: number | null;
  fehlenKw: number | null;
  messwerte: { fehlendeTage: number; fehlendeJahreszeiten: Jahreszeit[] } | null;
  hochlastzeiten: Veroeffentlichung | null;
  /** Nur für die Plattform. */
  voltpilot: { abstandKw: number; leistungspreisEurKw: number; eurImJahr: number } | null;
}
export interface AdminUebersicht {
  netzbetreiber: {
    id: string;
    name: string;
    anlagen: { netzebene: string | null; anlagen: number }[];
    veroeffentlichungen: Veroeffentlichung[];
  }[];
  fehlt: { netzbetreiberId: string; netzbetreiber: string; netzebene: string; jahr: number }[];
  unbekannt: { name: string; netzanschluesse: number }[];
}

const site = (id: string) => `/api/v1/sites/${encodeURIComponent(id)}`;
const admin = '/api/v1/admin';

export interface Zeitraum { beginn: string; ende: string }
/** Das laufende Betriebsmodell. `null` heißt nie gemessen, nicht 0 kW. */
export interface Betrieb {
  grenzeKw: number;
  /** Seit diesem Tag gilt die Grenze; frühere Monate werden nicht an ihr gemessen. */
  grenzeSeit: string;
  jahr: number;
  heute: Zeitraum[];
  naechstes: Zeitraum | null;
  viertelstundeKw: number | null;
  jahresspitzeKw: number | null;
  hoechsterKw: number | null;
  abstandKw: number | null;
  noetigKw: number | null;
  monate: { monat: string; hoechsterKw: number }[];
}
export interface Frist {
  siteId: string;
  anlage: string;
  art: 'anzeige' | 'nachweis';
  faelligAm: string;
  jahr: number;
  werte: {
    netzbetreiber: string;
    netzebene: string;
    messJahr: number;
    jahresspitzeKw: number;
    hochlastspitzeKw: number;
    grenzeKw: number;
    zeiten: Fenster[];
    jahrSpitzeKw: number | null;
    hoechsterKw: number | null;
    abstandKw: number | null;
  };
}

export const hochlastzeitenApi = {
  netzbetreiber: () => request<Netzbetreiber[]>('/api/v1/netzbetreiber'),
  vorschau: (netzbetreiberId: string, netzebene: string) =>
    request<{ jahr: number; hochlastzeiten: Veroeffentlichung | null }>(
      `/api/v1/netzbetreiber/${encodeURIComponent(netzbetreiberId)}/hochlastzeiten?netzebene=${encodeURIComponent(netzebene)}`),
  wahl: (siteId: string) => request<AnlageWahl>(`${site(siteId)}/netzbetreiber`),
  waehlen: (siteId: string, wahl: { netzbetreiberId: string | null; netzebene: string | null }) =>
    request<AnlageWahl>(`${site(siteId)}/netzbetreiber`, { method: 'PUT', body: JSON.stringify(wahl) }),
  pruefung: (siteId: string) => request<Pruefung>(`${site(siteId)}/hochlastzeiten`),
  /** `undefined` (204), solange das Betriebsmodell an dieser Anlage nicht läuft. */
  betrieb: (siteId: string) => request<Betrieb | undefined>(`${site(siteId)}/hochlast-betrieb`),
  fristen: () => request<Frist[]>('/api/v1/hochlast-fristen'),
  freigabe: (siteId: string) => request<{ freigegeben: boolean }>(`${admin}/sites/${encodeURIComponent(siteId)}/hochlast-freigabe`),
  freigeben: (siteId: string, frei: boolean) =>
    request<{ freigegeben: boolean }>(`${admin}/sites/${encodeURIComponent(siteId)}/hochlast-freigabe`,
      { method: frei ? 'PUT' : 'DELETE' }),

  uebersicht: () => request<AdminUebersicht>(`${admin}/hochlastzeiten`),
  anlegen: (name: string) =>
    request<AdminUebersicht>(`${admin}/netzbetreiber`, { method: 'POST', body: JSON.stringify({ name }) }),
  speichern: (netzbetreiberId: string, v: Veroeffentlichung) =>
    request<AdminUebersicht>(`${admin}/netzbetreiber/${encodeURIComponent(netzbetreiberId)}/hochlastzeiten`,
      { method: 'PUT', body: JSON.stringify(v) }),
  loeschen: (netzbetreiberId: string, netzebene: string, jahr: number) =>
    request<AdminUebersicht>(
      `${admin}/netzbetreiber/${encodeURIComponent(netzbetreiberId)}/hochlastzeiten/${encodeURIComponent(netzebene)}/${jahr}`,
      { method: 'DELETE' }),
};

export const JAHRESZEITEN: { wert: Jahreszeit; name: string }[] = [
  { wert: 'winter', name: 'Winter' },
  { wert: 'fruehling', name: 'Frühling' },
  { wert: 'sommer', name: 'Sommer' },
  { wert: 'herbst', name: 'Herbst' },
];
const jahreszeitName = (j: Jahreszeit) => JAHRESZEITEN.find((x) => x.wert === j)!.name;

const und = (teile: string[]) =>
  teile.length < 2 ? teile.join('') : `${teile.slice(0, -1).join(', ')} und ${teile[teile.length - 1]}`;

/** Je Jahreszeit mit Fenstern eine Zeile (Winter, Herbst zuerst wie veröffentlicht), dann die ohne in einer. */
export function zeitZeilen(zeiten: readonly Fenster[]): { jahreszeiten: string; zeit: string | null }[] {
  const reihenfolge: Jahreszeit[] = ['winter', 'herbst', 'fruehling', 'sommer'];
  const mit = reihenfolge.flatMap((j) => {
    const fenster = zeiten.filter((f) => f.jahreszeit === j).sort((a, b) => a.von.localeCompare(b.von));
    return fenster.length
      ? [{ jahreszeiten: jahreszeitName(j), zeit: und(fenster.map((f) => `${f.von} bis ${f.bis}`)) }]
      : [];
  });
  const ohne = JAHRESZEITEN.filter((j) => !zeiten.some((f) => f.jahreszeit === j.wert)).map((j) => j.name);
  return ohne.length ? [...mit, { jahreszeiten: und(ohne), zeit: null }] : mit;
}

/** Die Eingabefelder der Pflege: je Jahreszeit „17:30-20:00, 11:00-13:00“. */
export function fensterText(zeiten: readonly Fenster[]): Record<Jahreszeit, string> {
  const je = (j: Jahreszeit) => zeiten.filter((f) => f.jahreszeit === j).map((f) => `${f.von}-${f.bis}`).join(', ');
  return { winter: je('winter'), fruehling: je('fruehling'), sommer: je('sommer'), herbst: je('herbst') };
}

/** Liest die Felder zurück; `null`, wenn eine Angabe kein Zeitfenster ist. „bis“ und Gedankenstrich gelten wie „-“. */
export function fensterAus(text: Record<Jahreszeit, string>): Fenster[] | null {
  const out: Fenster[] = [];
  for (const { wert } of JAHRESZEITEN) {
    for (const teil of text[wert].split(/[,;]/).map((t) => t.trim()).filter(Boolean)) {
      const m = /^(\d{1,2}):(\d{2})\s*(?:-|\u2013|bis)\s*(\d{1,2}):(\d{2})(?:\s*Uhr)?$/.exec(teil);
      if (!m) return null;
      out.push({ jahreszeit: wert, von: `${m[1].padStart(2, '0')}:${m[2]}`, bis: `${m[3].padStart(2, '0')}:${m[4]}` });
    }
  }
  return out;
}

const zahl = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
export const kw = (wert: number) => `${zahl.format(Math.round(wert))} kW`;
export const datum = (iso: string) => iso.split('-').reverse().join('.');

export const ZUSTAND_MARKE: Record<Zustand, { text: string; ton: 'ok' | 'warn' | 'off' }> = {
  erreicht: { text: 'erreicht', ton: 'ok' },
  knapp_verfehlt: { text: 'knapp verfehlt', ton: 'warn' },
  passt_nicht: { text: 'passt nicht', ton: 'off' },
  zu_wenig_messwerte: { text: 'zu wenig Messwerte', ton: 'off' },
  uhrzeiten_fehlen: { text: 'Uhrzeiten fehlen', ton: 'off' },
};

/** Die große Zeile und der Satz darunter. Aufgerundet fehlt nie weniger, als gebraucht wird. */
export function ergebnis(p: Pruefung): { titel: string; satz: string } {
  const noetig = p.noetigKw != null ? `${kw(p.noetigKw)}` : '';
  switch (p.zustand) {
    case 'erreicht':
      return {
        titel: `Ihr Abstand ist ${kw(p.abstandKw!)}`,
        satz: `Für das günstigere Netzentgelt sind ${noetig} und ${p.prozent} % nötig.`,
      };
    case 'knapp_verfehlt':
    case 'passt_nicht':
      return {
        titel: `Es fehlen ${zahl.format(Math.ceil(p.fehlenKw!))} kW`,
        satz: `Ihr Abstand ist ${kw(p.abstandKw!)}. Für das günstigere Netzentgelt sind 100 kW und ${p.prozent} % nötig.`,
      };
    case 'zu_wenig_messwerte': {
      const fehlend = p.messwerte?.fehlendeJahreszeiten ?? [];
      return {
        titel: 'Noch kein Ergebnis',
        satz: fehlend.length
          ? `Für ${p.messJahr} fehlen Messwerte: ${und(fehlend.map(jahreszeitName))}.`
          : `Für ${p.messJahr} fehlen zu viele Messwerte, vor allem in den Hochlastzeiten.`,
      };
    }
    default:
      return p.fehlt === 'netzbetreiber'
        ? { titel: 'Netzbetreiber wählen', satz: 'Wählen Sie Ihren Netzbetreiber beim Netzanschluss.' }
        : { titel: 'Uhrzeiten fehlen noch', satz: `VoltPilot trägt die Hochlastzeiten ${p.hochlastJahr} Ihres Netzbetreibers ein.` };
  }
}

/** Offene Lücken, auch unter einem Ergebnis. */
export function luecke(p: Pruefung): string | null {
  const tage = p.messwerte?.fehlendeTage ?? 0;
  return tage > 0 ? `${p.messJahr} fehlen an ${tage} ${tage === 1 ? 'Tag' : 'Tagen'} alle Messwerte.` : null;
}

const uhrzeit = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const tag = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
export const uhr = (iso: string) => uhrzeit.format(new Date(iso));
const spanne = (z: Zeitraum) => `${uhr(z.beginn)} bis ${uhr(z.ende)}`;

/** „17:30 bis 20:00“ oder „keine“ (Wochenende, Feiertag, Jahreszeit ohne Fenster). */
export const heuteText = (b: Betrieb) => (b.heute.length ? und(b.heute.map(spanne)) : 'keine');

/**
 * Eingeschaltet, aber ohne Grenze: `null` heißt, der Server nennt keine; `undefined`, dass er nicht antwortet.
 * Nur der erste Fall darf sagen, dass keine gilt.
 */
export const ohneGrenzeSatz = (b: null | undefined) =>
  b === null
    ? 'Hochlastzeiten meiden: Gerade gilt keine Grenze.'
    : 'Hochlastzeiten meiden: Die Grenze lässt sich gerade nicht laden.';

/** Das Fenster, das gerade läuft. */
export const laufendesFenster = (b: Betrieb, now: Date): Zeitraum | null =>
  b.heute.find((z) => Date.parse(z.beginn) <= now.getTime() && now.getTime() < Date.parse(z.ende)) ?? null;

/** „Heute 17:30 bis 20:00“, sonst „Nächste am 04.01. von 17:30 bis 20:00“. */
export function naechsteZeit(b: Betrieb, now: Date): string {
  const n = b.naechstes;
  if (!n) return 'Für die kommenden Monate sind keine Uhrzeiten hinterlegt';
  return tag.format(new Date(n.beginn)) === tag.format(now)
    ? `Heute ${spanne(n)}`
    : `Nächste am ${tag.format(new Date(n.beginn))} von ${spanne(n)}`;
}

/** Der Satz im Speicher-Blatt zum gewählten Modell. */
export const modellSatz = (b: Betrieb, now: Date) =>
  `Hält den Netzbezug in den Hochlastzeiten niedrig. ${naechsteZeit(b, now)}, höchstens ${kw(b.grenzeKw)}.`;

export function modellHinweis(b: Betrieb, now: Date): string {
  const basis = 'Außerhalb der Hochlastzeiten arbeitet der Speicher für Ihren Eigenverbrauch.';
  // `naechstes` ist bis zu seinem Ende auch das laufende Fenster; „Für 17:00“ läge dann in der Vergangenheit.
  const n = b.naechstes;
  return n && Date.parse(n.beginn) > now.getTime() ? `${basis} Für ${uhr(n.beginn)} hält er genug Strom bereit.` : basis;
}
