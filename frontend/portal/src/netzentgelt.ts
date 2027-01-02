/**
 * Netzentgelt nach Uhrzeit (§ 14a EnWG, Modul 3) im Portal: die zwei Aufrufe und die eine Regel, welche Stufe in
 * einer Viertelstunde gilt. Gerechnet wird im Server (Planer und `netz_modul3_aufschlag_ct`); hier steht dieselbe
 * Regel nur, um Tagesband, Fahrplan, Steuerung und Preise zu zeichnen. Beide prüfen gegen
 * `docs/contracts/netzentgelt-modul3-vectors.json`.
 */
import { request } from './api';

export interface Quartal {
  jahr: number;
  quartal: number;
  /** false: der Netzbetreiber setzt das Quartal aus, es gilt die normale Stufe. */
  aktiv: boolean;
  /** Netzentgelt netto in ct/kWh: teuer, normal, günstig. */
  htCt: number;
  stCt: number;
  ntCt: number;
  /** „17:00-21:00|22:45-06:00“; ein Ende vor dem Beginn reicht über Mitternacht. */
  htFenster: string;
  ntFenster: string;
  status: 'vorlaeufig' | 'endgueltig';
  stand: string;
  preisblattUrl: string | null;
}

export interface Eigen {
  htCt: number;
  stCt: number;
  ntCt: number;
  htFenster: string;
  ntFenster: string;
  quartale: number[];
}

export interface Netzentgelt {
  gewaehlt: boolean;
  /** Hat oder hatte die Wahl; beim festen Preis folgt „Günstig“ dann den günstigen Zeiten. */
  jeGewaehlt: boolean;
  eigen: Eigen | null;
  netzbetreiberId: string | null;
  netzbetreiber: string | null;
  /** false: Anlage mit Leistungsmessung, Modul 3 gibt es dann nicht. */
  moeglich: boolean;
  quartale: Quartal[];
  ersatzJahr: number | null;
  vorlaeufig: boolean;
  ustPct: number;
  anschlussNetzbetreiber: string | null;
  vorschlagNetzbetreiberId: string | null;
  /** Beim festen Preis folgt „Günstig“ den günstigen Zeiten statt einer Preisgrenze (Regel wie im Planer). */
  guenstigNachNetz: boolean;
  quelle: string;
  geplant: { gueltigAb: string; gewaehlt: boolean }[];
}

export type Vorschau = Pick<Netzentgelt, 'quartale' | 'ersatzJahr' | 'vorlaeufig' | 'quelle'>;

const weg = (siteId: string) => `/api/v1/sites/${encodeURIComponent(siteId)}/netzentgelt-modul3`;

export const netzentgeltApi = {
  lesen: (siteId: string) => request<Netzentgelt>(weg(siteId)),
  vorschau: (netzbetreiberId: string) =>
    request<Vorschau>(`/api/v1/netzbetreiber/${encodeURIComponent(netzbetreiberId)}/netzentgelt-modul3`),
  setzen: (siteId: string, wahl: { gewaehlt: boolean; eigen: Eigen | null; gueltigAb: string }) =>
    request<Netzentgelt>(weg(siteId), { method: 'PUT', body: JSON.stringify(wahl) }),
};

export type Stufe = 'ht' | 'st' | 'nt';

const BERLIN = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23',
});

/** Tag (ISO) und Minute des Tages nach Berliner Uhr. */
export function berlin(at: Date): { tag: string; minute: number } {
  const t = Object.fromEntries(BERLIN.formatToParts(at).map((p) => [p.type, p.value]));
  return { tag: `${t.year}-${t.month}-${t.day}`, minute: Number(t.hour) * 60 + Number(t.minute) };
}

function minuten(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

function fensterTeile(fenster: string): [number, number][] {
  return fenster.split('|').filter(Boolean).map((t) => {
    const [von, bis] = t.split('-').map(minuten);
    return [von, bis];
  });
}

function imFenster(fenster: string, minute: number): boolean {
  return fensterTeile(fenster).some(([von, bis]) =>
    von < bis ? von <= minute && minute < bis : minute >= von || minute < bis);
}

/** Ob die Wahl am Tag gilt: die letzte geplante Änderung bis dahin, sonst die heutige. */
export function gewaehltAm(m: Netzentgelt, tag: string): boolean {
  return m.geplant.reduce((g, p) => (p.gueltigAb <= tag ? p.gewaehlt : g), m.gewaehlt);
}

/** Das Quartal, dessen Stufen am Tag gelten; null ohne Daten oder ausgesetzt. */
export function quartalAm(quartale: Quartal[], tag: string): Quartal | null {
  // Vor dem ersten Datenjahr gibt es keine Stufen; ein fehlendes späteres Jahr übernimmt das alte.
  if (quartale.length === 0 || Number(tag.slice(0, 4)) < quartale[0].jahr) return null;
  const nummer = Math.floor((Number(tag.slice(5, 7)) - 1) / 3) + 1;
  const q = quartale.find((x) => x.quartal === nummer);
  return q?.aktiv ? q : null;
}

export function stufeBei(q: Quartal, minute: number): Stufe {
  return imFenster(q.htFenster, minute) ? 'ht' : imFenster(q.ntFenster, minute) ? 'nt' : 'st';
}

/** Abstand der Stufe zur normalen in ct/kWh mit Umsatzsteuer. */
export function abstandCt(q: Quartal, stufe: Stufe, ustPct: number): number {
  const ct = stufe === 'ht' ? q.htCt - q.stCt : stufe === 'nt' ? q.ntCt - q.stCt : 0;
  return ct * (1 + ustPct / 100);
}

export function aufschlagCt(quartale: Quartal[], ustPct: number, at: Date): number {
  const { tag, minute } = berlin(at);
  const q = quartalAm(quartale, tag);
  return q ? abstandCt(q, stufeBei(q, minute), ustPct) : 0;
}

/** Die Stufe, die die Anlage in dieser Viertelstunde wirklich zahlt; null ohne gewähltes Modul 3 oder ausgesetzt. */
export function anlagenStufe(m: Netzentgelt, at: Date): Stufe | null {
  const { tag, minute } = berlin(at);
  const q = gewaehltAm(m, tag) ? quartalAm(m.quartale, tag) : null;
  return q ? stufeBei(q, minute) : null;
}

export interface Abschnitt { von: number; bis: number; stufe: Stufe }

/** Der Tag eines Quartals als Abschnitte in Minuten. */
export function tagesAbschnitte(q: Quartal): Abschnitt[] {
  const out: Abschnitt[] = [];
  for (let m = 0; m < 1440; m += 15) {
    const stufe = stufeBei(q, m);
    const letzter = out[out.length - 1];
    if (letzter?.stufe === stufe) letzter.bis = m + 15;
    else out.push({ von: m, bis: m + 15, stufe });
  }
  return out;
}

function uhr(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return m === 0 ? String(h) : `${h}:${String(m).padStart(2, '0')}`;
}

function aufzaehlung(teile: string[]): string {
  return teile.length < 2 ? teile.join('') : `${teile.slice(0, -1).join(', ')} und ${teile[teile.length - 1]}`;
}

/** „0–6, 11–15 und 23–24 Uhr“ */
export function zeitenWort(q: Quartal, stufe: Stufe): string {
  const teile = tagesAbschnitte(q).filter((a) => a.stufe === stufe).map((a) => `${uhr(a.von)}–${uhr(a.bis)}`);
  return teile.length ? `${aufzaehlung(teile)} Uhr` : '';
}

export function ct1(v: number): string {
  return Math.abs(v).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** „4,0 ct weniger“ */
export function abstandWort(q: Quartal, stufe: 'ht' | 'nt', ustPct: number): string {
  return `${ct1(abstandCt(q, stufe, ustPct))} ct ${stufe === 'ht' ? 'mehr' : 'weniger'}`;
}

/** Die Zeile unter „Gut zu wissen“; null ohne Wahl an diesem Tag. */
export function fahrplanZeile(m: Netzentgelt, at: Date): string | null {
  const { tag } = berlin(at);
  if (!gewaehltAm(m, tag)) return null;
  const q = quartalAm(m.quartale, tag);
  if (!q) return m.quartale.length ? 'In diesem Quartal gilt ganztags der normale Preis.' : null;
  const teile = (['ht', 'nt'] as const)
    .filter((s) => zeitenWort(q, s))
    .map((s) => `${zeitenWort(q, s)} ${abstandWort(q, s, m.ustPct)}`);
  return teile.length ? `Je kWh zahlen Sie ${teile.join(', ')}. Der Fahrplan rechnet damit.` : null;
}

/**
 * Ob „Günstig“ in dieser Viertelstunde lädt (Zwilling von `in_guenstigster_stufe`): in der günstigsten Stufe des
 * Quartals. Ohne günstige Stufe zählt die normale nur für einen Ladepunkt.
 */
export function laeuftGuenstig(m: Netzentgelt, at: Date, ladepunkt: boolean): boolean {
  const { tag, minute } = berlin(at);
  const q = gewaehltAm(m, tag) ? quartalAm(m.quartale, tag) : null;
  const hatGuenstig = q != null && q.ntFenster !== '' && q.ntCt < q.stCt;
  if (hatGuenstig) return stufeBei(q, minute) === 'nt';
  return ladepunkt && (q == null || stufeBei(q, minute) !== 'ht');
}

/** Beginn der nächsten günstigen Viertelstunde nach `at` (höchstens sieben Tage voraus), sonst null. */
export function naechsteGuenstige(m: Netzentgelt, at: Date, ladepunkt: boolean): Date | null {
  const viertel = 15 * 60_000;
  const start = Math.floor(at.getTime() / viertel) * viertel;
  for (let i = 1; i <= 7 * 96; i++) {
    const t = new Date(start + i * viertel);
    if (laeuftGuenstig(m, t, ladepunkt)) return t;
  }
  return null;
}

export interface GuenstigReihen {
  /** Je Viertelstunde des Rasters: lädt ein Ladepunkt, läuft ein anderes Gerät mit „Günstig“? */
  ladepunkt: boolean[];
  geraet: boolean[];
}

export function guenstigReihen(m: Netzentgelt, startMs: number, n: number): GuenstigReihen {
  const zeit = (i: number) => new Date(startMs + i * 15 * 60_000);
  return {
    ladepunkt: Array.from({ length: n }, (_, i) => laeuftGuenstig(m, zeit(i), true)),
    geraet: Array.from({ length: n }, (_, i) => laeuftGuenstig(m, zeit(i), false)),
  };
}

/** Warum eine „Günstig“-Wallbox gerade wartet und bis wann; null ohne absehbare Zeit. */
export function wartetSatz(m: Netzentgelt, jetzt: Date): string | null {
  const ab = naechsteGuenstige(m, jetzt, true);
  if (!ab) return null;
  return anlagenStufe(m, ab) === 'nt'
    ? `Netz ${abWort(ab, jetzt)} günstig`
    : `Lädt ${abWort(ab, jetzt)} zum normalen Preis`;
}

/** „heute 0–6 und 23–24 Uhr günstig“ für die Blätter der Steuerung. */
export function guenstigHeute(m: Netzentgelt, jetzt: Date): string {
  const { tag } = berlin(jetzt);
  const q = gewaehltAm(m, tag) ? quartalAm(m.quartale, tag) : null;
  const zeiten = q && q.ntCt < q.stCt ? zeitenWort(q, 'nt') : '';
  return zeiten ? `Günstig sind heute ${zeiten}` : 'Heute gibt es keine günstigen Zeiten';
}

/** „ab 23 Uhr“ bzw. „ab morgen 11 Uhr“ */
export function abWort(ab: Date, jetzt: Date): string {
  const a = berlin(ab);
  const j = berlin(jetzt);
  const tage = Math.round((Date.parse(a.tag) - Date.parse(j.tag)) / 86_400_000);
  const tag = tage === 0 ? '' : tage === 1 ? 'morgen ' : `${a.tag.slice(8)}.${a.tag.slice(5, 7)}. `;
  return `ab ${tag}${uhr(a.minute)} Uhr`;
}

/** Was „Günstig“ beim festen Preis ohne günstige Zeiten tut. */
export function ohneGuenstigSatz(ladepunkt: boolean): string {
  return ladepunkt
    ? 'Gibt es keine günstigen Zeiten, lädt er zum normalen Preis.'
    : 'Gibt es keine günstigen Zeiten, wartet das Gerät, bis es wieder welche gibt.';
}
