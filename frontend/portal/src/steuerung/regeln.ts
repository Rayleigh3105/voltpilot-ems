/**
 * DER SATZBAUKASTEN — Regeln als Sätze (Prototyp `ui-regeln.js`).
 *
 * Eine Regel ist eine AUSNAHME vom Smart-Auftrag eines Geräts: „Wenn … dann
 * … einschalten". Gespeichert wird sie als gewöhnliche Regel der Box über den
 * geführten Baukasten (`flows/guidedBuilder.ts`) - es gibt kein zweites
 * Format, und was hier entsteht, öffnet auch der freie Editor.
 *
 * Bausteine, die der Baukasten heute ausdrücken kann: Börsenpreis,
 * Sonnen-Überschuss (Einspeisung am Netzanschluss), Ladestand des Speichers,
 * Uhrzeit. Die übrigen des Konzepts (günstigste Stunden, Außentemperatur,
 * anderes Gerät, Auto angesteckt) sind als `nichtGebaut` markiert und stehen in keiner Auswahl - ein
 * Baustein, der nichts bewirken kann, wird nicht angeboten, auch nicht als graue Zeile.
 *
 * Rein und getestet (`regeln.test.ts`).
 */
import { liste } from './liste';
import type { EditorEntity } from '../flows/model';
import type { PriceBoxFeed } from '../api';
import type { FlowSummary } from '../flows/flowsApi';
import { GUIDED_WISH_TTL_S, parseGuidedFlow } from '../flows/guidedBuilder';
import { istGenerierteVerbraucherregel } from '../regeln/zustand';
import type { GuidedCondition, GuidedRule } from '../flows/guidedBuilder';
import type { GeraetBild, Reihen } from './bild';
import { N, TAG, fCt, fKw, fPct, uhr, zahl1 } from './zeit';

export type VarId = 'preis' | 'rang' | 'sonne' | 'soc' | 'temp' | 'zeit' | 'geraet' | 'auto';
export type Op = 'unter' | 'ueber' | 'zwischen';

export interface Bedingung {
  v: VarId;
  op: Op;
  /** Zahl; bei `zeit` [von, bis) in Viertelstunden. */
  w: number | [number, number];
}

export type Tat = 'an' | 'voll';

export interface RegelEntwurf {
  name: string;
  wenn: Bedingung[];
  oder: boolean;
  dann: { g: string; a: Tat };
  /** Vorhandene Regel (Bearbeiten). */
  flowId?: string;
  version?: number;
}

export interface VarDef {
  kat: string;
  label: string;
  icon: string;
  einheit?: string;
  ops: Op[];
  min?: number;
  max?: number;
  schritt?: number;
  def: number | [number, number];
  /** `null` = wählbar; sonst der Grund, warum nicht. */
  gesperrt: string | null;
  /** Der Baustein ist noch nicht gebaut: er erscheint in keiner Auswahl, auch nicht gesperrt. */
  nichtGebaut?: true;
}

export interface Bezug {
  /** Der Netzanschluss-Zähler (für den Überschuss). */
  netzId: string | null;
  /** Der Speicher (für den Ladestand). */
  speicherId: string | null;
  /**
   * Die Preis-Zuleitung der Box (`PriceSeries.boxFeed`, Vertrag
   * mqtt-price-current.md): `aktiv` genau dort, wo die Box den Börsenpreis
   * gespeist bekommt und Regeln ausführen kann. `null` = noch nicht geladen.
   */
  preisFeed: PriceBoxFeed | null;
}

const NICHT_GEBAUT = 'nicht gebaut';

/**
 * Warum der Preis-Baustein gesperrt ist (`null` = wählbar): der Grund der
 * Zuleitung im Klartext. Ohne Antwort (lädt / ältere API) bleibt er gesperrt -
 * ein Baustein, der nichts bewirken kann, wird nicht angeboten.
 */
export function preisGesperrt(feed: PriceBoxFeed | null): string | null {
  if (feed?.aktiv) return null;
  switch (feed?.grund) {
    case 'kein_dynamischer_tarif': return 'kein zeitveränderlicher Tarif';
    case 'keine_zone': return 'keine Preiszone';
    case 'keine_box': return 'keine VoltPilot-Box';
    // Seit Steuerlogik Stufe 6 rechnen Edge Light und Edge Industrie Regeln im Kern; gesperrt ist nur eine Box,
    // die das noch nicht meldet.
    case 'edge_light':
    case 'edge_industrie': return 'Box braucht ein Update';
    default: return 'zurzeit nicht verfügbar';
  }
}

export function vars(b: Bezug): Record<VarId, VarDef> {
  return {
    // Der Preis-Baustein folgt der Zuleitung (mqtt-price-current.md): wählbar
    // genau dort, wo die Box den Börsenpreis gespeist bekommt und Regeln
    // ausführen kann - sonst gesperrt, mit dem Grund im Klartext.
    preis: { kat: 'Preis', label: 'Börsenpreis', icon: 'euro', einheit: 'ct/kWh', ops: ['unter', 'ueber'], min: -5, max: 40, schritt: 0.5, def: 10, gesperrt: preisGesperrt(b.preisFeed) },
    rang: { kat: 'Preis', label: 'Günstigste Stunden', icon: 'trend', einheit: 'Std', ops: ['unter'], min: 1, max: 8, schritt: 1, def: 3, gesperrt: NICHT_GEBAUT, nichtGebaut: true },
    sonne: { kat: 'Sonne', label: 'Sonnen-Überschuss', icon: 'sun', einheit: 'kW', ops: ['ueber', 'unter'], min: 0.5, max: 30, schritt: 0.5, def: 2, gesperrt: b.netzId ? null : 'kein Netzanschluss-Zähler' },
    soc: { kat: 'Speicher', label: 'Ladestand Speicher', icon: 'battery', einheit: '%', ops: ['unter', 'ueber'], min: 5, max: 100, schritt: 5, def: 90, gesperrt: b.speicherId ? null : 'kein Speicher' },
    temp: { kat: 'Wetter', label: 'Außentemperatur', icon: 'thermo', einheit: '°C', ops: ['ueber', 'unter'], min: -10, max: 35, schritt: 1, def: 24, gesperrt: NICHT_GEBAUT, nichtGebaut: true },
    zeit: { kat: 'Zeit', label: 'Uhrzeit', icon: 'clock', ops: ['zwischen'], def: [88, 24], gesperrt: null },
    geraet: { kat: 'Geräte', label: 'Anderes Gerät', icon: 'link', ops: ['ueber'], def: 0, gesperrt: NICHT_GEBAUT, nichtGebaut: true },
    auto: { kat: 'Geräte', label: 'Auto angesteckt', icon: 'car', ops: ['ueber'], def: 0, gesperrt: NICHT_GEBAUT, nichtGebaut: true },
  };
}

export const OP_WORT: Record<Op, string> = { unter: 'unter', ueber: 'über', zwischen: 'zwischen' };

/** Die Wenn-Hälfte eines Bausteins als Satzteil. */
export function bedingungSatz(c: Bedingung): string {
  const w = c.w;
  switch (c.v) {
    case 'preis':
      return `der Börsenpreis ${c.op === 'unter' ? 'unter' : 'über'} ${fCt(w as number)} liegt`;
    case 'sonne':
      return `${c.op === 'ueber' ? 'mehr als' : 'weniger als'} ${fKw(w as number)} Sonnenstrom übrig sind`;
    case 'soc':
      return `der Speicher ${c.op === 'unter' ? 'unter' : 'über'} ${fPct(w as number)} hat`;
    case 'zeit': {
      const [a, b] = w as [number, number];
      return `es zwischen ${uhr(a)} und ${uhr(b)} Uhr ist`;
    }
    default:
      return '…';
  }
}

/** Der Wert eines Bausteins als kurzer Text („10,0 ct/kWh“, „22:00–06:00“). */
export function wertText(c: Bedingung): string {
  if (c.v === 'zeit') {
    const [a, b] = c.w as [number, number];
    return `${uhr(a)}–${uhr(b)}`;
  }
  const w = c.w as number;
  if (c.v === 'preis') return fCt(w);
  if (c.v === 'sonne') return fKw(w);
  if (c.v === 'soc') return fPct(w);
  return zahl1(w);
}

export function tatWort(g: GeraetBild | null, a: Tat): string {
  if (g?.form === 'freigabe') return 'anheben';
  if (a === 'voll') return 'voll einschalten';
  return g?.eintrag.ladepunkt ? 'laden' : 'einschalten';
}

/** Welche Taten ein Gerät kennt (voll nur, wo es Leistung stufenweise kennt). */
export function tatenFuer(g: GeraetBild | null): [Tat, string][] {
  if (!g) return [['an', 'einschalten']];
  const out: [Tat, string][] = [['an', tatWort(g, 'an')]];
  if ((g.form === 'stufig' || g.form === 'stufenlos') && !g.eintrag.ladepunkt && g.nennKw) out.push(['voll', 'voll einschalten']);
  return out;
}

export function regelSatz(r: RegelEntwurf, g: GeraetBild | null): { wenn: string; dann: string } {
  const wenn = `Wenn ${r.wenn.map(bedingungSatz).join(r.oder ? ' oder ' : ' und ')}`;
  const dann = g ? `${g.name} ${tatWort(g, r.dann.a)}` : 'schaltet VoltPilot …';
  return { wenn, dann };
}

// ---------------------------------------------------------------------------
// Umwandlung in den geführten Baukasten und zurück
// ---------------------------------------------------------------------------

export function zuGuided(r: RegelEntwurf, b: Bezug, g: GeraetBild | null): GuidedRule | null {
  const conditions: GuidedCondition[] = [];
  for (const c of r.wenn) {
    const w = c.w;
    if (c.v === 'preis') conditions.push({ kind: 'price', direction: c.op === 'unter' ? 'below' : 'above', threshold: w as number, hysteresis: 0.5 });
    else if (c.v === 'sonne') {
      if (!b.netzId) return null;
      // Überschuss = Einspeisung: der Netzanschluss zählt Einspeisung negativ.
      conditions.push({ kind: 'entity', entityId: b.netzId, channel: 'power_kw', direction: c.op === 'ueber' ? 'below' : 'above', threshold: -(w as number), hysteresis: 0.3 });
    } else if (c.v === 'soc') {
      if (!b.speicherId) return null;
      conditions.push({ kind: 'entity', entityId: b.speicherId, channel: 'soc_pct', direction: c.op === 'unter' ? 'below' : 'above', threshold: w as number, hysteresis: 2 });
    } else if (c.v === 'zeit') {
      const [a, e] = w as [number, number];
      conditions.push({ kind: 'schedule', from: uhr(a), to: uhr(e), days: 'alle' });
    } else return null;
  }
  if (!conditions.length) return null;
  const action = r.dann.a === 'voll' && g?.nennKw
    ? { kind: 'setpoint' as const, entityId: r.dann.g, value: g.nennKw, ttlS: GUIDED_WISH_TTL_S }
    : { kind: 'onoff' as const, entityId: r.dann.g, ttlS: GUIDED_WISH_TTL_S };
  return { conditions, combinator: r.oder ? 'or' : 'and', action };
}

const slotAusHhmm = (t: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  return m ? Math.round((Number(m[1]) * 60 + Number(m[2])) / 15) % TAG : 0;
};

/** Eine gespeicherte Regel zurück in den Baukasten; `null`, wo er sie nicht fassen kann. */
export function ausGuided(regel: GuidedRule, b: Bezug, name: string): RegelEntwurf | null {
  if (regel.action.kind === 'notify') return null;
  const wenn: Bedingung[] = [];
  for (const c of regel.conditions) {
    if (c.kind === 'price') wenn.push({ v: 'preis', op: c.direction === 'below' ? 'unter' : 'ueber', w: c.threshold });
    else if (c.kind === 'schedule') wenn.push({ v: 'zeit', op: 'zwischen', w: [slotAusHhmm(c.from), slotAusHhmm(c.to)] });
    else if (c.kind === 'entity' && c.channel === 'power_kw' && c.entityId === b.netzId) {
      wenn.push({ v: 'sonne', op: c.direction === 'below' ? 'ueber' : 'unter', w: -c.threshold });
    } else if (c.kind === 'entity' && c.channel === 'soc_pct') {
      wenn.push({ v: 'soc', op: c.direction === 'below' ? 'unter' : 'ueber', w: c.threshold });
    } else return null;
  }
  return {
    name,
    wenn,
    oder: regel.combinator === 'or',
    dann: { g: regel.action.entityId, a: regel.action.kind === 'setpoint' ? 'voll' : 'an' },
  };
}

/** Der Satz einer gespeicherten Regel - auch dort, wo der Baukasten sie nicht bearbeiten kann. */
export function regelSatzAusFlow(regel: GuidedRule, namen: Record<string, string>, nurWenn = false): string {
  const teile = regel.conditions.map((c) => {
    if (c.kind === 'price') return `der Börsenpreis ${c.direction === 'below' ? 'unter' : 'über'} ${fCt(c.threshold)} liegt`;
    if (c.kind === 'schedule') return `es zwischen ${c.from} und ${c.to} Uhr ist`;
    if (c.channel === 'soc_pct') return `der Speicher ${c.direction === 'below' ? 'unter' : 'über'} ${fPct(c.threshold)} hat`;
    if (c.channel === 'power_kw' && c.threshold <= 0) {
      return `${c.direction === 'below' ? 'mehr als' : 'weniger als'} ${fKw(-c.threshold)} Sonnenstrom übrig sind`;
    }
    return `${namen[c.entityId] ?? 'ein Messwert'} ${c.direction === 'below' ? 'unter' : 'über'} ${zahl1(c.threshold)} liegt`;
  });
  const wenn = teile.join(regel.combinator === 'or' ? ' oder ' : ' und ');
  if (nurWenn) return wenn;
  // Entscheid 10A (Alerting Scheibe 6): `vp.notify.push` ist und bleibt reine Diagnose ohne
  // Zustellweg - die Karte verspricht hier NIE eine ankommende Nachricht, sondern bietet
  // „In Überwachung umwandeln" an (siehe `notifyUmwandlung`).
  if (regel.action.kind === 'notify') return `Wenn ${wenn}: Benachrichtigung (kommt noch nicht an).`;
  const n = namen[regel.action.entityId] ?? 'Gerät';
  return `Wenn ${wenn}: ${n} ${regel.action.kind === 'setpoint' ? 'voll einschalten' : 'einschalten'}.`;
}

/** Das Ziel einer Umwandlung „In Überwachung umwandeln" (Alerting Scheibe 6, Entscheid 10A). */
export interface NotifyUmwandlung {
  entityId: string;
  channel: string;
}

/**
 * Ob (und worauf) sich eine `vp.notify.push`-Regel in eine echte Überwachung umwandeln lässt: nur
 * möglich, wenn ihre EINZIGE Bedingung einen gemessenen Kanal referenziert (Wertart
 * `geraet.messwert`, §6.3 Nr. 1) - eine Preis- oder Zeit-Bedingung kennt die Überwachung nicht, und
 * mehrere Bedingungen kann ihr Blatt nicht vorbefüllen. `null` heißt: nur der ehrliche Text, kein
 * Umwandeln-Knopf.
 */
export function notifyUmwandlung(regel: GuidedRule): NotifyUmwandlung | null {
  if (regel.action.kind !== 'notify' || regel.conditions.length !== 1) return null;
  const c = regel.conditions[0];
  return c.kind === 'entity' ? { entityId: c.entityId, channel: c.channel } : null;
}

// ---------------------------------------------------------------------------
// Probelauf: wann greift die Regel heute und morgen?
// ---------------------------------------------------------------------------

/** Gilt eine Bedingung in Viertelstunde t? `null` = unbekannt (kein Wert). */
export function gilt(c: Bedingung, rh: Reihen, t: number): boolean | null {
  switch (c.v) {
    case 'preis': {
      // Seit der Preis-Zuleitung (mqtt-price-current.md) rechnet der Probelauf
      // mit DEMSELBEN Börsenpreis, den die Box gespeist bekommt: `rh.preis`
      // sind die day_ahead_prices der Zone (`/prices`), aus genau denen auch
      // der Feed veröffentlicht. Ohne Zuleitung (`rh.preisBox` false) bleibt
      // die Bedingung unbekannt - wie die Box, die ohne Preis nicht schaltet.
      if (!rh.preisBox) return null;
      const p = rh.preis[t];
      if (p == null) return null;
      return c.op === 'unter' ? p < (c.w as number) : p > (c.w as number);
    }
    case 'sonne': {
      const n = rh.netz[t];
      if (n == null) return null;
      const ueber = -n;
      return c.op === 'ueber' ? ueber > (c.w as number) : ueber < (c.w as number);
    }
    case 'soc': {
      const s = rh.soc[t];
      if (s == null) return null;
      return c.op === 'unter' ? s < (c.w as number) : s > (c.w as number);
    }
    case 'zeit': {
      const [a, b] = c.w as [number, number];
      const x = t % TAG;
      return a <= b ? x >= a && x < b : x >= a || x < b;
    }
    default:
      return null;
  }
}

/**
 * Die Viertelstunden, in denen die Regel greift. UNBEKANNT ZÄHLT NICHT: ohne
 * Preis für morgen greift eine Preisregel dort nicht - genau wie die Box, die
 * ohne Preis nicht schaltet.
 */
export function greift(r: RegelEntwurf, rh: Reihen, von = 0, bis = N): boolean[] {
  const out: boolean[] = [];
  for (let t = von; t < bis; t++) {
    const w = r.wenn.map((c) => gilt(c, rh, t));
    out.push(r.oder ? w.some((x) => x === true) : w.length > 0 && w.every((x) => x === true));
  }
  return out;
}

export interface Probelauf {
  bits: boolean[];
  treffer: number;
  /** Viertelstunden, in denen das Gerät durch die Regel zusätzlich läuft. */
  mehr: number;
  kwh: number;
  netzKwh: number;
  eur: number;
  unbekannt: boolean;
  niedrigsterPreis: number | null;
}

export function probelauf(r: RegelEntwurf, rh: Reihen, g: GeraetBild | null, von: number): Probelauf {
  const bits = greift(r, rh, von, N);
  const kw = g?.nennKw ?? null;
  let mehr = 0;
  let kwh = 0;
  let netzKwh = 0;
  let eur = 0;
  bits.forEach((b, i) => {
    if (!b) return;
    const t = von + i;
    const schon = (g?.kw[t] ?? 0) > 0.02;
    if (schon) return;
    mehr++;
    if (kw == null) return;
    const e = kw / 4;
    kwh += e;
    // Was die Regel zusätzlich einschaltet, deckt zuerst der Überschuss;
    // der Rest kommt aus dem Netz.
    const frei = Math.max(0, -(rh.netz[t] ?? 0)) / 4;
    const netz = Math.max(0, e - frei);
    netzKwh += netz;
    const p = rh.preis[t];
    if (p != null) eur += (netz * p) / 100;
  });
  const preisBaustein = r.wenn.some((c) => c.v === 'preis');
  const unbekannt = preisBaustein && (!rh.preisBox || !rh.morgenBekannt);
  let niedrigster: number | null = null;
  for (let t = von; t < N; t++) {
    const p = rh.preis[t];
    if (p != null && (niedrigster == null || p < niedrigster)) niedrigster = p;
  }
  return { bits, treffer: bits.filter(Boolean).length, mehr, kwh, netzKwh, eur, unbekannt, niedrigsterPreis: niedrigster };
}

// ---------------------------------------------------------------------------
// Vorlagen
// ---------------------------------------------------------------------------

export interface Vorlage {
  id: string;
  titel: string;
  satz: string;
  icon: string;
  farbe: 'price' | 'neg' | 'pv' | 'batt' | 'navy';
  wenn: Bedingung[];
  /** Welche Geräte bevorzugt: Typen in dieser Reihenfolge. */
  typen: string[];
}

export const VORLAGEN: Vorlage[] = [
  { id: 'negativ', titel: 'Negativpreise mitnehmen', satz: 'Wenn der Börsenpreis unter 0 ct liegt: Heizstab einschalten', icon: 'down', farbe: 'neg', wenn: [{ v: 'preis', op: 'unter', w: 0 }], typen: ['heating-rod', 'generic-load', 'pump', 'modbus-load'] },
  { id: 'guenstig', titel: 'Günstig heizen', satz: 'Wenn der Börsenpreis unter 10 ct liegt: Heizstab einschalten', icon: 'euro', farbe: 'price', wenn: [{ v: 'preis', op: 'unter', w: 10 }], typen: ['heating-rod', 'heat-pump-sgready', 'generic-load'] },
  { id: 'mittag', titel: 'Mittagssonne nutzen', satz: 'Wenn mehr als 2 kW Sonnenstrom übrig sind: Pumpe einschalten', icon: 'sun', farbe: 'pv', wenn: [{ v: 'sonne', op: 'ueber', w: 2 }], typen: ['pump', 'generic-load', 'modbus-load', 'heating-rod'] },
  { id: 'voll', titel: 'Speicher voll? Weiter', satz: 'Wenn der Speicher über 90 % hat: Heizstab einschalten', icon: 'battery', farbe: 'batt', wenn: [{ v: 'soc', op: 'ueber', w: 90 }], typen: ['heating-rod', 'generic-load', 'pump'] },
  { id: 'nacht', titel: 'Nachts laufen lassen', satz: 'Wenn es zwischen 22:00 und 06:00 Uhr ist: Gerät einschalten', icon: 'moon', farbe: 'navy', wenn: [{ v: 'zeit', op: 'zwischen', w: [88, 24] }], typen: ['pump', 'generic-load', 'modbus-load'] },
];

/** Das Zielgerät einer Vorlage: das erste schaltbare Gerät des bevorzugten Typs. */
export function vorlagenZiel(v: Vorlage, ziele: GeraetBild[]): GeraetBild | null {
  for (const typ of v.typen) {
    const g = ziele.find((x) => x.typ === typ);
    if (g) return g;
  }
  return ziele[0] ?? null;
}

/** Vorlagen, die auf dieser Anlage gehen (Bausteine wählbar, ein Gerät da). */
export function vorlagenFuer(b: Bezug, ziele: GeraetBild[]): Vorlage[] {
  const v = vars(b);
  return VORLAGEN.filter((x) => x.wenn.every((c) => v[c.v].gesperrt == null) && vorlagenZiel(x, ziele) != null);
}

/** Die Geräte, die eine Regel schalten kann (an/aus über die Box). */
export function regelZiele(alle: GeraetBild[], editor: EditorEntity[] | null): GeraetBild[] {
  const schaltbar = new Set(liste(editor).filter((e) => e.actuate.includes('on_off') || e.actuate.includes('setpoint_kw')).map((e) => e.id));
  return alle.filter((g) => !g.eintrag.ladepunkt && (schaltbar.has(g.id) || !editor));
}

/**
 * Zeigt die Steuerung den Reiter „Regeln"? Bedingte Ansichten folgen den
 * verfügbaren Fähigkeiten: ohne ein Gerät, das eine Regel schalten kann
 * (`regelZiele`), ohne Szene und ohne bestehende Regel bliebe dort nur ein
 * gesperrter Knopf - dann fällt der Reiter weg. Eine Regel, die der Kunde
 * angelegt hat, verschwindet nie still: mit ihr bleibt der Reiter (samt
 * Hinweis, dass kein schaltbares Gerät da ist). Solange etwas davon noch
 * nicht geladen ist (`bereit`), bleibt er stehen - unbekannt ist keine Null.
 */
export function regelnReiterSichtbar(x: { bereit: boolean; ziele: number; regeln: number; szenen: boolean }): boolean {
  return !x.bereit || x.ziele > 0 || x.regeln > 0 || x.szenen;
}

export function bezugAus(editor: EditorEntity[] | null, preisFeed: PriceBoxFeed | null = null): Bezug {
  const netz = liste(editor).find((e) => e.entityType === 'grid-meter' && e.measure.includes('power_kw')) ?? null;
  const sp = liste(editor).find((e) => e.measure.includes('soc_pct')) ?? null;
  return { netzId: netz?.id ?? null, speicherId: sp?.id ?? null, preisFeed };
}

export function neuerEntwurf(ziele: GeraetBild[], opts: { geraet?: string; vorlage?: string } = {}, b?: Bezug): RegelEntwurf {
  const v = opts.vorlage ? VORLAGEN.find((x) => x.id === opts.vorlage) : null;
  const g = opts.geraet ? ziele.find((x) => x.id === opts.geraet) ?? null : v ? vorlagenZiel(v, ziele) : ziele[0] ?? null;
  // Ohne Vorlage startet die Regel mit dem Preis-Baustein, wo die Zuleitung
  // ihn trägt (die ursprüngliche Vorgabe des Baukastens) - sonst mit 'zeit',
  // dem einen Baustein, der auf jeder Anlage wählbar ist: der Wähler darf nie
  // auf einer gesperrten Option stehen.
  const preisFrei = b != null && preisGesperrt(b.preisFeed) == null;
  return {
    name: v ? v.titel : g ? (preisFrei ? `${g.name} bei günstigem Preis` : `${g.name} nach Zeitplan`) : 'Neue Regel',
    wenn: v ? v.wenn.map((c) => ({ ...c })) : preisFrei
      ? [{ v: 'preis', op: 'unter', w: 10 }]
      : [{ v: 'zeit', op: 'zwischen', w: [88, 24] }],
    oder: false,
    dann: { g: g?.id ?? '', a: 'an' },
  };
}

// ---------------------------------------------------------------------------
// Die Regeln der Anlage als Karten
// ---------------------------------------------------------------------------

export interface RegelKarte {
  flowId: string;
  name: string;
  satz: { wenn: string; dann: string } | null;
  freiText: string;
  an: boolean;
  entwurf: RegelEntwurf | null;
  version: number;
  /** Nicht `null`, wenn die Karte „In Überwachung umwandeln" anbieten darf (Entscheid 10A). */
  notifyUmwandlung: NotifyUmwandlung | null;
  /**
   * Warum der Preis-Baustein dieser Regel (noch) nicht auf der Box schaltet -
   * `null`, sobald er es tut. `zuleitung_fehlt`: die Anlage bekommt den Preis
   * nicht gespeist (Grund in `text`). `neu_einschalten`: die Zuleitung steht,
   * aber das AKTIVE Artefakt ist vor der Preis-Wächter-Kette kompiliert -
   * einmal aus- und wieder einschalten kompiliert neu, dann fällt der Hinweis.
   */
  preisHinweis: { art: 'zuleitung_fehlt' | 'neu_einschalten'; text: string } | null;
}

/** Der Preis-Hinweis einer Karte (siehe {@link RegelKarte.preisHinweis}). */
function preisHinweisFuer(f: FlowSummary, guided: GuidedRule | null, bezug: Bezug): RegelKarte['preisHinweis'] {
  if (!guided || !guided.conditions.some((c) => c.kind === 'price')) return null;
  // Solange die Zuleitung nicht geladen ist, weiß das Portal nichts - dann sagt die Karte auch nichts.
  if (bezug.preisFeed == null) return null;
  if (!bezug.preisFeed.aktiv) {
    return {
      art: 'zuleitung_fehlt',
      text: `wird auf der Box noch nicht ausgeführt - ${preisGesperrt(bezug.preisFeed)}`,
    };
  }
  if (f.activeVersion != null && f.preisBausteinAktiv === false) {
    return {
      art: 'neu_einschalten',
      text: 'einmal aus- und wieder einschalten, dann schaltet der Preis-Baustein auf der Box',
    };
  }
  return null;
}

export function regelKarten(flows: FlowSummary[] | null, bezug: Bezug, namen: Record<string, string>): RegelKarte[] {
  const out: RegelKarte[] = [];
  for (const f of liste(flows)) {
    if (istGenerierteVerbraucherregel(f.latestDocument)) continue;
    const guided = parseGuidedFlow(f.latestDocument);
    const entwurf = guided ? ausGuided(guided, bezug, f.name) : null;
    let satz: RegelKarte['satz'] = null;
    if (guided) {
      const s = regelSatzAusFlow(guided, namen);
      const i = s.indexOf(': ');
      satz = i > 0 ? { wenn: s.slice(0, i), dann: s.slice(i + 2).replace(/\.$/, '') } : { wenn: s, dann: '' };
    }
    out.push({
      flowId: f.flowId,
      name: f.name,
      satz,
      freiText: 'Im freien Editor gebaut',
      an: f.activeVersion != null,
      entwurf: entwurf ? { ...entwurf, flowId: f.flowId, version: f.latestVersion } : null,
      version: f.latestVersion,
      notifyUmwandlung: guided ? notifyUmwandlung(guided) : null,
      preisHinweis: preisHinweisFuer(f, guided, bezug),
    });
  }
  return out;
}

