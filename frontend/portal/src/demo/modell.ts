/**
 * Die eine Quelle aller Zahlen der Demo: jede Seite liest ihre Werte aus demselben Tagesgang, damit Cockpit,
 * Fahrplan, Verlauf und Erlöse zueinander passen. Alles ist erfunden und hängt nur an Anlage, Datum und Uhrzeit -
 * neu laden zeigt dieselbe Lage, ein neuer Tag ein neues Wetter.
 */
import type { AusstattungArtId } from '../ausstattung';
import type { PlantKind } from '../api';
import { aufschlagCt, type Quartal } from '../netzentgelt';
import type { Steuerart } from '../verbraucherZone';
import { heute, mitternacht, plusTage } from './zeit';

export interface Anlage {
  id: string;
  name: string;
  arten: AusstattungArtId[];
  plantKind: PlantKind;
  pvKwp: number;
  akkuKwh: number;
  akkuKw: number;
  /** Höchste Hauslast ohne Ladepunkte; 0 = an dieser Anlage ist kein Verbrauch gemessen. */
  lastKw: number;
  lastArt: 'haus' | 'gewerbe';
  wallboxKw: number;
  bhkwKw: number;
  windKw: number;
  /** Bezug, den die Lastspitzenkappung hält. */
  zielKw: number | null;
  /** Minuten, seit denen sich die Anlage nicht meldet. */
  stillSeitMin: number | null;
  ort: { strasse: string; plz: string; ort: string; breite: number; laenge: number };
  /** Nur wo eine Welt mehrere Standorte hat; sonst gehört die Anlage zum Standort der Welt. */
  standort?: string;
  /** Der Speicher wird über ein Geräteprofil gelesen: VoltPilot misst ihn, steuert ihn nicht. */
  profil?: boolean;
}

/** VoltPilot führt den Speicher; ohne das gibt es weder Fahrplan noch Befehle noch Speichererlöse. */
export const speicherGesteuert = (a: Anlage) => a.akkuKwh > 0 && !a.profil;

export interface Wert {
  pvKw: number;
  /** BHKW oder Windpark. */
  genKw: number;
  loadKw: number;
  ladenKw: number;
  /** > 0 lädt, < 0 entlädt. */
  battKw: number;
  socPct: number | null;
  /** > 0 Bezug, < 0 Einspeisung. */
  gridKw: number;
  preisEurMwh: number;
  /** Netzentgelt zur Uhrzeit gegenüber der normalen Stufe in ct/kWh mit Umsatzsteuer; 0 ohne Modul 3. */
  netzCt: number;
}

export const VIERTEL = 96;
const H = (i: number) => i / 4;
const runde = (v: number, stellen = 2) => Math.round(v * 10 ** stellen) / 10 ** stellen;

/** Deterministische Zahl in [0, 1) aus einem Text. */
export function los(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const monatVon = (tag: string) => Number(tag.slice(5, 7));
/** -1 im Juni, +1 im Dezember. */
const winter = (tag: string) => Math.cos(((monatVon(tag) - 12) / 12) * 2 * Math.PI);

/** Sonnenstand über den Tag (0..1) - Auf- und Untergang nach Jahreszeit für die Mitte Deutschlands. */
export function sonne(tag: string, stunde: number): number {
  const w = winter(tag);
  const auf = 6.6 + 1.5 * w;
  const unter = 18.6 - 2.3 * w;
  if (stunde <= auf || stunde >= unter) return 0;
  return Math.sin(((stunde - auf) / (unter - auf)) * Math.PI) ** 1.25;
}

export const wetter = (tag: string) => 0.62 + 0.36 * los(`wetter-${tag}`);

export function preis(tag: string, stunde: number): number {
  const versatz = 18 * (los(`preis-${tag}`) - 0.5);
  const morgen = 34 * Math.exp(-((stunde - 7.5) ** 2) / 3);
  const abend = 52 * Math.exp(-((stunde - 18.5) ** 2) / 5);
  const mittag = -30 * Math.exp(-((stunde - 13) ** 2) / 8);
  return runde(72 + versatz + morgen + abend + mittag, 1);
}

function welle(a: Anlage, tag: string, stunde: number, art: string, tempo: number): number {
  const p = 2 * Math.PI * los(`${art}-${a.id}-${tag}`);
  return Math.sin(stunde * tempo + p) * 0.6 + Math.sin(stunde * tempo * 2.7 + p * 1.9) * 0.4;
}

function pvKw(a: Anlage, tag: string, stunde: number): number {
  if (!a.pvKwp) return 0;
  const jahr = 0.62 - 0.2 * winter(tag);
  return a.pvKwp * jahr * sonne(tag, stunde) * wetter(tag) * (1 + 0.07 * welle(a, tag, stunde, 'wolke', 2.1));
}

function last(a: Anlage, tag: string, stunde: number): number {
  if (!a.lastKw) return 0;
  const wochentag = new Date(`${tag}T12:00:00Z`).getUTCDay();
  const form = a.lastArt === 'haus'
    ? 0.16 + 0.34 * Math.exp(-((stunde - 7.3) ** 2) / 1.6) + 0.22 * Math.exp(-((stunde - 12.4) ** 2) / 1.4) + 0.52 * Math.exp(-((stunde - 19) ** 2) / 4)
    : 0.22 + (wochentag === 0 || wochentag === 6 ? 0.08 : 0.62) * (1 / (1 + Math.exp(-(stunde - 6.2) * 2.6))) * (1 / (1 + Math.exp((stunde - 17.4) * 2.2)));
  return a.lastKw * form * (1 + 0.1 * welle(a, tag, stunde, 'last', 3.3));
}

/** Ab dieser Leistung startet eine Wallbox. */
const MIN_LADEN_KW = 4.2;

/** Der Ladepark eines Betriebs lädt sofort, sobald die Fahrzeuge am Kabel sind: über Mittag und am frühen Abend. */
function ladepark(a: Anlage, stunde: number): number {
  if (!a.wallboxKw || a.lastArt === 'haus') return 0;
  if (stunde >= 11.5 && stunde < 13.5) return a.wallboxKw * 0.35;
  if (stunde >= 17.75 && stunde < 20) return a.wallboxKw * 0.6;
  return 0;
}

/** Der Ladestand, den ein Betrieb für die Lastspitze zurückhält. */
export const SPITZEN_RESERVE_PCT = 30;

/** Was ein Besucher am Ladepunkt gewählt hat; neu laden setzt es zurück. */
export const ladeWahl = new Map<string, 'voll' | 'pause'>();

/** Die gewählte Steuerart eines Ladeparks oder einer Wallbox je Anlage, sobald ein Besucher sie umstellt. */
export const ladeArt = new Map<string, Steuerart>();

/** Der Netzanschluss in kW; beim Betrieb über dem Ziel der Lastspitzenkappung. */
export const anschlussKw = (a: Anlage) => (a.lastArt === 'haus' ? 22 : 250);

/** Nachts und über Mittag ist der Börsenpreis niedrig: nur dann lädt etwas aus dem Netz nach. */
const guenstig = (stunde: number) => stunde < 6 || stunde >= 22 || (stunde >= 11 && stunde < 15);

/** Wann der Netzbetreiber die Biogasanlagen begrenzt (Stunden des Tages) und auf welchen Anteil. */
export const NETZ_FENSTER = [{ von: 6.25, bis: 7.5, anteil: 0.3 }, { von: 10.5, bis: 13.5, anteil: 0.6 }] as const;
export const ABRUF_ANTEIL = 0.8;

function gen(a: Anlage, tag: string, stunde: number): number {
  if (a.bhkwKw) {
    // Außerhalb der Fenster des Netzbetreibers läuft der Motor, wie der Direktvermarkter ihn abruft.
    const anteil = NETZ_FENSTER.find((f) => stunde >= f.von && stunde < f.bis)?.anteil ?? ABRUF_ANTEIL;
    return a.bhkwKw * anteil * (1 + 0.012 * welle(a, tag, stunde, 'motor', 5));
  }
  if (a.windKw) {
    const grund = 0.28 + 0.4 * los(`wind-${tag}-${a.id}`);
    return a.windKw * Math.max(0.04, Math.min(0.92, grund + 0.17 * welle(a, tag, stunde, 'boee', 0.55) + 0.05 * welle(a, tag, stunde, 'spitze', 2.9)));
  }
  return 0;
}

const TAGE = new Map<string, Wert[]>();

/** Haus Ulmenrain rechnet sein Netzentgelt nach Uhrzeit ab; die Preise sind erfunden wie ihr Netzbetreiber. */
export const mitModul3 = (a: Anlage) => a.id === 'demo-ulmenrain';
export const DEMO_UST_PCT = 19;

export const netzQuartale = (jahr: number): Quartal[] => [1, 2, 3, 4].map((quartal) => ({
  jahr, quartal, aktiv: true, htCt: 10.4, stCt: 5.2, ntCt: 1.9, htFenster: '17:00-21:00',
  ntFenster: '00:00-06:00|11:00-15:00|23:00-24:00', status: 'endgueltig', stand: `${jahr - 1}-10-15`,
  preisblattUrl: 'https://netz-ellerbrueck.example/preisblatt',
}));

/** Auch für die Tage vor dem laufenden Jahr, damit der Verlauf dieselben Stufen kennt. */
function netzCt(a: Anlage, ms: number): number {
  return mitModul3(a) ? aufschlagCt(netzQuartale(2000), DEMO_UST_PCT, new Date(ms)) : 0;
}

/** Was eine bezogene Kilowattstunde in dieser Viertelstunde kostet. */
export const bezugEur = (w: Wert) => w.preisEurMwh / 1000 + AUFSCHLAG_EUR + w.netzCt / 100;

/** Der ganze Tag einer Anlage in Viertelstunden (auch die Stunden, die noch kommen - das ist die Vorschau). */
export function tagesgang(a: Anlage, tag: string): Wert[] {
  const schluessel = `${a.id}|${tag}|${a.akkuKwh}`;
  const da = TAGE.get(schluessel);
  if (da) return da;
  // Der Speicher beginnt, wo der Vortag endet. Jeder Tag läuft an eine der beiden Speichergrenzen, dort vergisst er
  // seinen Anfang: den Vortag einmal von einem festen Stand aus zu rechnen genügt.
  const { werte } = rechne(a, tag, rechne(a, plusTage(tag, -1), 50).ende);
  TAGE.set(schluessel, werte);
  return werte;
}

function rechne(a: Anlage, tag: string, anfang: number): { werte: Wert[]; ende: number } {
  let soc = anfang;
  const werte = Array.from({ length: VIERTEL }, (_, i): Wert => {
    const stunde = H(i);
    const pv = pvKw(a, tag, stunde);
    const g = gen(a, tag, stunde);
    const l = last(a, tag, stunde);
    const park = ladepark(a, stunde);
    const rest = pv + g - l - park;
    let batt = 0;
    if (a.akkuKwh) {
      const frei = ((95 - soc) / 100) * a.akkuKwh * 4;
      const voll = ((soc - 10) / 100) * a.akkuKwh * 4;
      if (a.zielKw != null && -rest > a.zielKw * 0.9) batt = -Math.min(-rest - a.zielKw * 0.9, a.akkuKw, voll);
      else if (rest > 0) batt = Math.min(rest * 0.8, a.akkuKw, frei);
      // Im Winter reicht die Sonne nicht: weit unter dem Ziel lädt der Betrieb günstig aus dem Netz nach, sonst wäre
      // der Speicher zur Mittagsspitze leer und das Ziel nicht gehalten.
      else if (a.zielKw != null && -rest < a.zielKw * 0.7 && guenstig(stunde)) batt = Math.min(a.zielKw * 0.7 + rest, a.akkuKw, frei);
      else if (a.zielKw == null) batt = -Math.min(-rest, a.akkuKw, voll);
      // Was über der Reserve für die Lastspitze liegt, nutzt der Betrieb in den teuren Abendstunden; sonst stünde der
      // Speicher im Sommer still, weil die Sonne die Last schon unter dem Ziel hält.
      else if (stunde >= 17 && stunde < 22 && soc > SPITZEN_RESERVE_PCT) batt = -Math.min(-rest, a.akkuKw, ((soc - SPITZEN_RESERVE_PCT) / 100) * a.akkuKwh * 4);
      soc = Math.max(10, Math.min(95, soc + (batt * 25 * (batt > 0 ? 0.95 : 1.04)) / a.akkuKwh));
    }
    // Zuhause gilt „Nur Sonne“, der Speicher zuerst: das Auto bekommt, was danach übrig ist, und sonst nichts.
    const uebrig = rest - batt;
    const auto = a.lastArt === 'haus' ? (a.wallboxKw && uebrig >= MIN_LADEN_KW ? Math.min(uebrig, a.wallboxKw) : 0) : park;
    return {
      pvKw: runde(pv), genKw: runde(g), loadKw: runde(l + auto), ladenKw: runde(auto), battKw: runde(batt),
      socPct: a.akkuKwh ? Math.round(soc) : null,
      // Ohne gemessenen Verbrauch ist die Einspeisung genau die Erzeugung.
      gridKw: runde(l + auto + batt - pv - g), preisEurMwh: preis(tag, stunde),
      netzCt: netzCt(a, mitternacht(tag) + i * 900_000),
    };
  });
  return { werte, ende: soc };
}

/** Index der laufenden Viertelstunde des heutigen Tages. */
export const jetztIndex = () => Math.min(VIERTEL - 1, Math.max(0, Math.floor((Date.now() - mitternacht(heute())) / 900_000)));
export const viertelStart = (tag: string, i: number) => new Date(mitternacht(tag) + i * 900_000).toISOString();

/** „Jede Phase schützen“: Haus Ulmenrain hat den Schutz eingeschaltet, damit die Demo das Kürzen zeigen kann. */
export const phasenschutz = new Map<string, { an: boolean; sicherungA: number | null }>([
  ['demo-ulmenrain', { an: true, sicherungA: 35 }],
]);

/** Was das Auto bekommt, solange das Haus L1 fast allein braucht: 7 A je Phase. */
const PHASEN_GEKUERZT_KW = 4.8;

/** Was laden würde, wenn nichts bremst; `null` = wie im Tagesgang. */
function gewollt(a: Anlage, w: Wert): number | null {
  const wahl = ladeWahl.get(a.id);
  return wahl ? (wahl === 'voll' ? a.wallboxKw : 0) : artKw(a, w);
}

/** Bremst der Phasenschutz gerade das Laden? */
export function phaseBremst(a: Anlage): boolean {
  const w = planLage(a);
  return phasenschutz.get(a.id)?.an === true && (gewollt(a, w) ?? w.ladenKw) > PHASEN_GEKUERZT_KW;
}

/** Die laufende Lage; eine stumme Anlage trägt den Stand von vor ihrem Ausfall. */
export function lage(a: Anlage): Wert {
  const w = planLage(a);
  const ladenKw = phaseBremst(a) ? PHASEN_GEKUERZT_KW : gewollt(a, w);
  if (ladenKw == null) return w;
  const mehr = ladenKw - w.ladenKw;
  // Wie die Box kappt der Speicher, was durch das Laden über den gehaltenen Wert ginge.
  const ueber = a.zielKw != null && (w.socPct ?? 0) > 10 ? Math.max(0, w.gridKw + mehr - a.zielKw * 0.9) : 0;
  // Lädt weniger, gibt ein entladender Speicher um ebenso viel weniger ab, sonst speiste er ins Netz.
  const battKw = mehr < 0 && w.battKw < 0 ? Math.min(0, w.battKw - mehr) : Math.max(w.battKw - ueber, -a.akkuKw);
  return { ...w, ladenKw, loadKw: runde(w.loadKw + mehr), battKw: runde(battKw), gridKw: runde(w.gridKw + mehr + battKw - w.battKw) };
}
/** Was die gewählte Steuerart jetzt zieht, nach dem Satz, mit dem das Portal sie beschreibt; `null` = wie im Tagesgang. */
function artKw(a: Anlage, w: Wert): number | null {
  const art = ladeArt.get(a.id);
  switch (art?.quelle) {
    case 'ueberschuss': {
      const uebrig = w.pvKw + w.genKw - (w.loadKw - w.ladenKw) - Math.max(0, w.battKw);
      const boden = art.ueberschussModus === 'mindestleistung' ? art.mindestleistungKw ?? MIN_LADEN_KW : 0;
      const sonne = uebrig >= MIN_LADEN_KW ? uebrig : 0;
      return runde(Math.min(Math.max(sonne, boden), a.wallboxKw));
    }
    case 'guenstig':
      return bezugEur(w) * 100 < (art.preisgrenzeCtKwh ?? PREISGRENZE_CT) ? a.wallboxKw : 0;
    default:
      return null;
  }
}
function planLage(a: Anlage): Wert {
  const ms = Date.now() - (a.stillSeitMin ?? 0) * 60_000;
  const tag = new Date(ms);
  const t = tagesgang(a, tagDe(tag));
  return t[Math.min(VIERTEL - 1, Math.floor((ms - mitternacht(tagDe(tag))) / 900_000))];
}
const tagDe = (d: Date) => (d.getTime() >= mitternacht(heute()) ? heute() : plusTage(heute(), -1));

export interface Summe {
  pvKwh: number;
  genKwh: number;
  loadKwh: number;
  bezugKwh: number;
  einspeisungKwh: number;
  ladenKwh: number;
  entladenKwh: number;
  /** Was die Ladepunkte bezogen haben. */
  wallboxKwh: number;
  /** Verbrauch, den nicht das Netz gedeckt hat - je Viertelstunde, wie sein Wert. */
  selbstKwh: number;
  stromkostenEur: number;
  einspeiseErloesEur: number;
  eigenverbrauchsWertEur: number;
  /** Was derselbe Tag ohne Speicher gekostet hätte (Kosten minus Erlös). */
  ohneSpeicherEur: number;
  /** Mehrkosten (positiv) oder Ersparnis des Netzbezugs durch das Netzentgelt nach Uhrzeit. */
  netzEur: number;
}

/** Der Aufschlag auf den Börsenpreis: eine Zahl für die Angabe zum Tarif und für jede Rechnung. */
export const AUFSCHLAG_CT = 17;
export const AUFSCHLAG_EUR = AUFSCHLAG_CT / 100;
/** Die vorbelegte Preisgrenze für „Günstig“ in ct/kWh Bezugspreis. */
export const PREISGRENZE_CT = 24;
export const VERGUETUNG_EUR = 0.079;

export const LEER: Summe = {
  pvKwh: 0, genKwh: 0, loadKwh: 0, bezugKwh: 0, einspeisungKwh: 0, ladenKwh: 0, entladenKwh: 0, wallboxKwh: 0, selbstKwh: 0,
  stromkostenEur: 0, einspeiseErloesEur: 0, eigenverbrauchsWertEur: 0, ohneSpeicherEur: 0, netzEur: 0,
};

export function addiere(a: Summe, b: Summe): Summe {
  return Object.fromEntries(Object.keys(a).map((k) => [k, a[k as keyof Summe] + b[k as keyof Summe]])) as unknown as Summe;
}

/** Summe eines Tages bis zur Viertelstunde `bis` (ausschließlich). */
export function summe(a: Anlage, tag: string, bis = VIERTEL): Summe {
  const s = { ...LEER };
  for (const w of tagesgang(a, tag).slice(0, bis)) {
    const bezug = Math.max(0, w.gridKw) / 4;
    const einspeisung = Math.max(0, -w.gridKw) / 4;
    const bezugspreis = bezugEur(w);
    const ohne = w.gridKw - w.battKw;
    s.pvKwh += w.pvKw / 4;
    s.genKwh += w.genKw / 4;
    s.loadKwh += w.loadKw / 4;
    s.bezugKwh += bezug;
    s.einspeisungKwh += einspeisung;
    s.ladenKwh += Math.max(0, w.battKw) / 4;
    s.entladenKwh += Math.max(0, -w.battKw) / 4;
    s.wallboxKwh += w.ladenKw / 4;
    s.selbstKwh += Math.max(0, w.loadKw / 4 - bezug);
    s.stromkostenEur += bezug * bezugspreis;
    s.netzEur += (bezug * w.netzCt) / 100;
    s.einspeiseErloesEur += einspeisung * VERGUETUNG_EUR;
    s.eigenverbrauchsWertEur += Math.max(0, w.loadKw / 4 - bezug) * bezugspreis;
    s.ohneSpeicherEur += (Math.max(0, ohne) * bezugspreis - Math.max(0, -ohne) * VERGUETUNG_EUR) / 4;
  }
  return s;
}

/** Heute bis jetzt; bei einer stummen Anlage bis zu ihrem Ausfall. */
export const bisJetzt = (a: Anlage) => Math.max(0, jetztIndex() + 1 - Math.ceil((a.stillSeitMin ?? 0) / 15));

export const tagesSumme = (a: Anlage, tag: string): Summe => (tag > heute() ? { ...LEER } : summe(a, tag, tag === heute() ? bisJetzt(a) : VIERTEL));

/** Die Erzeugung, wie die Box sie meldet: auch die Motoren kommen als `pv_power_kw` (`erzeugerbild/quelle.go`). */
export const erzeugungKw = (a: Anlage, w: Wert) => (a.bhkwKw ? w.genKw : a.pvKwp ? w.pvKw : null);
export const erzeugungKwh = (a: Anlage, s: Summe) => (a.bhkwKw ? s.genKwh : a.pvKwp ? s.pvKwh : null);
/** Ein Solarpark hat keinen Verbraucher und meldet dafür 0; bei Biogas und Wind ist er unbekannt. */
export const verbrauchGemessen = (a: Anlage) => a.lastKw > 0 || a.pvKwp > 0;

/** Die Erlöse kennt das Portal nur für Anlagen mit Solar: Biogas und Wind haben noch keinen Euro-Betrag. */
export const hatGeld = (a: Anlage) => a.pvKwp > 0;
