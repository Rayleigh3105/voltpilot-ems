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

export const hochlastzeitenApi = {
  netzbetreiber: () => request<Netzbetreiber[]>('/api/v1/netzbetreiber'),
  vorschau: (netzbetreiberId: string, netzebene: string) =>
    request<{ jahr: number; hochlastzeiten: Veroeffentlichung | null }>(
      `/api/v1/netzbetreiber/${encodeURIComponent(netzbetreiberId)}/hochlastzeiten?netzebene=${encodeURIComponent(netzebene)}`),
  wahl: (siteId: string) => request<AnlageWahl>(`${site(siteId)}/netzbetreiber`),
  waehlen: (siteId: string, wahl: { netzbetreiberId: string | null; netzebene: string | null }) =>
    request<AnlageWahl>(`${site(siteId)}/netzbetreiber`, { method: 'PUT', body: JSON.stringify(wahl) }),
  pruefung: (siteId: string) => request<Pruefung>(`${site(siteId)}/hochlastzeiten`),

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
