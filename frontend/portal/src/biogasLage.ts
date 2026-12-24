/**
 * Die Wörter und Zeilen der Biogas-Lage im Portal (VOE-293 Teil biogas-portal): Kachel „Gas und Behälter“, der Abschnitt
 * Biogas der Anlagensteuerung und die Motorwerte der Motorseite. Rein - die Werte und ihr Alter kommen vom Server
 * (`BiogasLageDienst`), hier werden sie nur gesagt. Unbekannt ist „—“, nie 0; ein Wert mit alter Probe trägt sein Alter.
 * Der „übliche Bereich“ ist eine Anzeige (mittlere 90 % der letzten sieben Tage), kein Befund.
 */
import { fmtNum, NBSP } from './format';
import type { BiogasBefund } from './biogasBefundApi';
import type { BiogasAntrieb, BiogasBehaelter, BiogasLage, BiogasMotor, BiogasWert } from './biogasLageApi';

export const UNBEKANNT = '—';

export type ZeilenTon = 'ok' | 'warn' | 'danger' | 'ruhig';

export interface BiogasZeile {
  id: string;
  name: string;
  /** Der Wert mit Einheit, „—“ wenn unbekannt. */
  wert: string;
  /** Die Zeile darunter: „üblich 41,5 bis 42,2 °C“, „Gasanalyse vor 9 min“. */
  unter: string | null;
  ton: ZeilenTon;
  /** 0 bis 100, wenn die Zeile einen Balken trägt (Füllstand). */
  fuellung?: number;
}

export const BEHAELTER_ART: Record<number, string> = { 1: 'Fermenter', 2: 'Nachgärer', 3: 'Gärrestlager', 4: 'Faulturm' };
const ANTRIEB_ART: Record<number, string> = { 1: 'Rührwerk', 2: 'Pumpe', 3: 'Gasgebläse', 4: 'Eintrag' };

/** Der eingetragene Name, sonst Art und Nummer („Fermenter“, „Behälter 3“): VoltPilot erfindet keinen Namen. */
export function behaelterName(b: Pick<BiogasBehaelter, 'nr' | 'art' | 'name'>, alle: readonly Pick<BiogasBehaelter, 'art'>[] = []): string {
  if (b.name?.trim()) return b.name;
  const art = b.art != null ? BEHAELTER_ART[b.art] : undefined;
  if (!art) return `Behälter ${b.nr}`;
  return alle.filter((x) => x.art === b.art).length > 1 ? `${art} ${b.nr}` : art;
}
export function antriebName(a: Pick<BiogasAntrieb, 'nr' | 'art' | 'name'>): string {
  if (a.name?.trim()) return a.name;
  const art = a.art != null ? ANTRIEB_ART[a.art] : undefined;
  return art ? `${art} ${a.nr}` : `Antrieb ${a.nr}`;
}
/**
 * Ein Motor heißt wie seine Einheit (`einheitName`): den Namen liefert der Server aus der Bezeichnung der Einheit, die
 * der Motorblock im Bild nennt. Ohne ihn zählt die TE-Nummer wie in der Motorzeile, nur ohne Einheit die Blocknummer.
 */
export function motorName(m: Pick<BiogasMotor, 'nr' | 'einheit' | 'name'>): string {
  return m.name ?? `Motor ${m.einheit ?? m.nr}`;
}

export function istBekannt(w: BiogasWert | null | undefined): w is BiogasWert & { wert: number } {
  return w != null && w.wert != null;
}

/** „vor 9 min“, „vor 2 h“; Sekunden zählen nicht, eine frische Probe heißt „gerade eben“. */
export function altersText(sekunden: number): string {
  const min = Math.floor(sekunden / 60);
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min}${NBSP}min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `vor ${h}${NBSP}h` : `vor ${Math.floor(h / 24)}${NBSP}Tagen`;
}

function alterS(w: BiogasWert, jetzt: number): number | null {
  return w.gemessenAm ? Math.max(0, (jetzt - Date.parse(w.gemessenAm)) / 1000) : null;
}

function wertText(w: BiogasWert | null | undefined, einheit: string, stellen: number): string {
  return istBekannt(w) ? fmtNum(w.wert, einheit, stellen) : UNBEKANNT;
}

/** Ein Wert, dessen Probe zu alt ist, steht ruhig und sagt sein Alter statt aktuell zu tun. */
function veraltetUnter(w: BiogasWert | null | undefined, jetzt: number): string | null {
  if (!istBekannt(w) || w.aktuell) return null;
  const a = alterS(w, jetzt);
  return a == null ? 'nicht aktuell' : `Stand ${altersText(a)}`;
}

export function gasanalyseAlter(lage: BiogasLage, jetzt: number): string | null {
  const g = lage.gas;
  if (!g || !istBekannt(g.methan)) return null;
  const probe = alterS(g.methan, jetzt) ?? 0;
  const analyse = istBekannt(g.analyseAlterS) ? g.analyseAlterS.wert : 0;
  return `Gasanalyse ${altersText(probe + analyse)}`;
}

function bereichText(von: number, bis: number): string {
  return `üblich ${fmtNum(von, '', 1)} bis ${fmtNum(bis, '°C', 1)}`;
}

/** „40 Minuten“, „2,5 Stunden“, „20 Tagen“: dieselbe Angabe auf der Kachel und im Abschnitt Biogas. */
export function vollInText(min: number): string {
  if (min >= 2 * 1440) return `${Math.round(min / 1440)} Tagen`;
  return min < 60 ? `${min} Minuten` : fmtNum(Math.round(min / 30) / 2, 'Stunden', 1);
}

/** Die Temperatur eines Behälters gegen seinen üblichen Bereich: `null` = nicht zu beurteilen (lernt noch). */
export function imUeblichen(b: BiogasBehaelter): boolean | null {
  if (!istBekannt(b.temperatur) || !b.temperatur.aktuell || !b.ueblich) return null;
  return b.temperatur.wert >= b.ueblich.von && b.temperatur.wert <= b.ueblich.bis;
}

/** Schwefelwasserstoff gegen die eingetragene Motorgrenze: `null` = keine Grenze oder kein aktueller Wert. */
export function h2sInGrenze(lage: BiogasLage): boolean | null {
  const h = lage.gas?.schwefelwasserstoff;
  if (!istBekannt(h) || !h.aktuell || lage.h2sGrenzePpm == null) return null;
  return h.wert <= lage.h2sGrenzePpm;
}

export interface GasKachelModell {
  marke: { art: 'ok' | 'warn' | 'ohne'; text: string };
  zeilen: BiogasZeile[];
}

const MAX_BEHAELTER_KACHEL = 4;

/**
 * Ein Behälter ist nur mit offenem Befund gewarnt, wie auf seiner Geräteseite: ein Wert neben dem Anzeigebereich allein ist
 * kein Befund, denn die Regel wartet zwei Stunden und lässt Spielraum.
 */
function behaelterBefund(befunde: readonly BiogasBefund[], nr: number): BiogasBefund | undefined {
  return befunde.find((x) => (x.art === 'behaelter_zu_warm' || x.art === 'behaelter_zu_kalt') && x.einheitNr === nr);
}

/** Der Bereich unter dem Wert: mit offenem Befund der, an dem er gemessen wird: höchstens 7 Tage der vom Öffnen, danach der gleitende (wie `bereichSatz` der Behälterseite), sonst der Anzeigebereich. */
function ueblichText(b: BiogasBehaelter, offen: BiogasBefund | undefined): string {
  if (offen?.ueblichVonC != null && offen.ueblichBisC != null) return bereichText(offen.ueblichVonC, offen.ueblichBisC);
  return b.ueblich ? bereichText(b.ueblich.von, b.ueblich.bis) : 'üblicher Bereich wird gelernt';
}

/** Die Kachel „Gas und Behälter“ des Cockpits; `null`, wenn die Anlage kein Biogas-Bild hat (dann gibt es keine Kachel). */
export function gasKachel(lage: BiogasLage | null, jetzt: number, befunde: readonly BiogasBefund[] = []): GasKachelModell | null {
  if (!lage || !lage.vorhanden || !lage.gas) return null;
  const g = lage.gas;
  const zeilen: BiogasZeile[] = [];
  const methanUnter = gasanalyseAlter(lage, jetzt) ?? (g.methan.wert == null ? 'keine Gasanalyse' : null);
  zeilen.push({ id: 'methan', name: 'Methan', wert: wertText(g.methan, '%', 0), unter: methanUnter, ton: 'ruhig' });
  const h2sGrenze = lage.h2sGrenzePpm;
  const h2sOk = h2sInGrenze(lage);
  zeilen.push({
    id: 'h2s',
    name: 'Schwefelwasserstoff',
    wert: wertText(g.schwefelwasserstoff, 'ppm', 0),
    unter: h2sGrenze != null ? `Motor verträgt ${fmtNum(h2sGrenze, 'ppm', 0)}` : 'Grenze des Motors nicht eingetragen',
    ton: h2sOk === false ? 'warn' : 'ruhig',
  });
  let beurteilt = h2sOk == null ? 0 : 1;
  let ausserhalb = h2sOk === false ? 1 : 0;
  let daneben = 0;
  for (const b of lage.behaelter.slice(0, MAX_BEHAELTER_KACHEL)) {
    const ok = imUeblichen(b);
    const offen = behaelterBefund(befunde, b.nr);
    const gewarnt = offen != null;
    if (ok != null) {
      beurteilt++;
      if (gewarnt) ausserhalb++;
      else if (!ok) daneben++;
    }
    const unter = veraltetUnter(b.temperatur, jetzt) ?? ueblichText(b, offen);
    zeilen.push({ id: `b${b.nr}`, name: behaelterName(b, lage.behaelter), wert: wertText(b.temperatur, '°C', 1), unter, ton: gewarnt ? 'warn' : 'ruhig' });
  }
  if (lage.stand !== 'aktuell') {
    const a = lage.gemessenAm ? Math.max(0, (jetzt - Date.parse(lage.gemessenAm)) / 1000) : null;
    return { marke: { art: 'ohne', text: a == null ? 'Keine aktuellen Werte' : `Stand ${altersText(a)}` }, zeilen };
  }
  if (ausserhalb > 0) return { marke: { art: 'warn', text: 'Nicht im üblichen Bereich' }, zeilen };
  if (daneben > 0) return { marke: { art: 'ohne', text: 'Neben dem üblichen Bereich' }, zeilen };
  if (beurteilt > 0) return { marke: { art: 'ok', text: 'Im üblichen Bereich' }, zeilen };
  return { marke: { art: 'ohne', text: 'Üblicher Bereich wird gelernt' }, zeilen };
}

/** Die Motorwerte einer Motorseite (Karte „Motorwerte“); `null`, wenn das Bild den Motor nicht trägt. */
export function motorWerte(lage: BiogasLage | null, teNr: number | null | undefined, jetzt: number): { motor: BiogasMotor; zeilen: BiogasZeile[] } | null {
  if (!lage || !lage.vorhanden || teNr == null) return null;
  const m = lage.motoren.find((x) => x.einheit === teNr);
  if (!m) return null;
  const zeile = (id: string, name: string, w: BiogasWert, einheit: string, stellen: number, unter?: string | null): BiogasZeile => ({
    id, name, wert: wertText(w, einheit, stellen), unter: veraltetUnter(w, jetzt) ?? unter ?? null, ton: 'ruhig',
  });
  const wartung = istBekannt(m.wartung) ? `nächste Wartung in ${fmtNum(m.wartung.wert, 'h', 0)}` : null;
  const zeilen = [
    zeile('kuehlwasser', 'Kühlwasser', m.kuehlwasser, '°C', 0),
    zeile('abgas', 'Abgas', m.abgas, '°C', 0),
    zeile('oeldruck', 'Öldruck', m.oeldruck, 'bar', 1),
    zeile('betriebsstunden', 'Betriebsstunden', m.betriebsstunden, 'h', 0, wartung),
    zeile('starts', 'Starts', m.starts, '', 0),
  ];
  return { motor: m, zeilen };
}

const ZUSTAND: Record<number, { text: string; ton: ZeilenTon }> = {
  0: { text: 'aus', ton: 'ruhig' },
  1: { text: 'läuft', ton: 'ok' },
  2: { text: 'Pause', ton: 'ruhig' },
  3: { text: 'Störung', ton: 'danger' },
  4: { text: 'Hand', ton: 'warn' },
};

/** Ein Antrieb: Zustand als Wort, Laufzeit heute darunter; ein unbekannter Zustand ist „—“. */
export function antriebZeile(a: BiogasAntrieb, behaelter: readonly BiogasBehaelter[], jetzt: number): BiogasZeile {
  const z = istBekannt(a.zustand) ? ZUSTAND[a.zustand.wert] : undefined;
  const stunden = istBekannt(a.laufzeitHeute) ? `heute ${fmtNum(a.laufzeitHeute.wert / 60, 'h', 1)} gelaufen` : null;
  const in_ = a.behaelter != null ? behaelter.find((b) => b.nr === a.behaelter) : undefined;
  const ort = in_ ? `in ${behaelterName(in_, behaelter)}` : null;
  return {
    id: `a${a.nr}`,
    name: antriebName(a),
    wert: z ? z.text : UNBEKANNT,
    unter: veraltetUnter(a.zustand, jetzt) ?? ([ort, stunden].filter(Boolean).join(' · ') || null),
    ton: z?.ton ?? 'ruhig',
  };
}

/** Ein Behälter mit Füllstand: „82 % voll · üblich 41,5 bis 42,2 °C“. */
export function behaelterZeile(b: BiogasBehaelter, alle: readonly BiogasBehaelter[], jetzt: number, befunde: readonly BiogasBefund[] = []): BiogasZeile {
  const teile: string[] = [];
  if (istBekannt(b.fuellstand)) teile.push(`${fmtNum(b.fuellstand.wert, '%', 0)} voll`);
  const offen = behaelterBefund(befunde, b.nr);
  teile.push(ueblichText(b, offen));
  return {
    id: `b${b.nr}`,
    name: behaelterName(b, alle),
    wert: wertText(b.temperatur, '°C', 1),
    unter: veraltetUnter(b.temperatur, jetzt) ?? teile.join(' · '),
    ton: offen ? 'warn' : 'ruhig',
    fuellung: istBekannt(b.fuellstand) ? Math.min(100, Math.max(0, b.fuellstand.wert)) : undefined,
  };
}

/** Die Grenze, die der Motor verträgt: leer = keine eintragen, sonst eine ganze Zahl von 1 bis 100000 ppm. */
export function h2sGrenzeAus(text: string): { wert: number | null; fehler: string | null } {
  const t = text.trim();
  if (t === '') return { wert: null, fehler: null };
  if (!/^\d+$/.test(t) || Number(t) < 1 || Number(t) > 100000) {
    return { wert: null, fehler: 'Tragen Sie die Grenze als ganze Zahl in ppm ein, zwischen 1 und 100.000.' };
  }
  return { wert: Number(t), fehler: null };
}

/**
 * Die Gaszeilen des Abschnitts Biogas: Gasspeicher (mit „steigt, voll in etwa …“ aus dem Befund), Fackel, Methan,
 * Kohlendioxid, Schwefelwasserstoff gegen die Motorgrenze, Sauerstoff. Ein Wert mit alter Probe sagt sein Alter.
 */
export function gasZeilen(lage: BiogasLage, vollBefund: { vollInMin: number | null } | undefined, jetzt: number): BiogasZeile[] {
  const g = lage.gas;
  if (!g) return [];
  const speicher = g.gasspeicher;
  const grenze = lage.h2sGrenzePpm;
  const h2sOk = h2sInGrenze(lage);
  return [
    {
      id: 'speicher', name: 'Gasspeicher', wert: wertText(speicher, '%', 0),
      unter: veraltetUnter(speicher, jetzt) ?? (vollBefund ? `steigt${vollBefund.vollInMin == null ? '' : `, voll in etwa ${vollInText(vollBefund.vollInMin)}`}` : null),
      ton: vollBefund ? 'warn' : 'ruhig', fuellung: istBekannt(speicher) ? Math.min(100, Math.max(0, speicher.wert)) : undefined,
    },
    {
      id: 'fackel', name: 'Fackel', wert: istBekannt(g.fackel) ? (g.fackel.wert === 1 ? 'brennt' : 'aus') : UNBEKANNT,
      unter: veraltetUnter(g.fackel, jetzt) ?? 'brennt, wenn der Speicher voll ist', ton: istBekannt(g.fackel) && g.fackel.aktuell && g.fackel.wert === 1 ? 'warn' : 'ruhig',
    },
    { id: 'methan', name: 'Methan', wert: wertText(g.methan, '%', 0), unter: veraltetUnter(g.methan, jetzt), ton: 'ruhig' },
    { id: 'co2', name: 'Kohlendioxid', wert: wertText(g.co2, '%', 0), unter: veraltetUnter(g.co2, jetzt), ton: 'ruhig' },
    {
      id: 'h2s', name: 'Schwefelwasserstoff', wert: wertText(g.schwefelwasserstoff, 'ppm', 0),
      unter: veraltetUnter(g.schwefelwasserstoff, jetzt) ?? (grenze != null ? `Motor verträgt ${fmtNum(grenze, 'ppm', 0)}` : 'Grenze des Motors nicht eingetragen'),
      ton: h2sOk === false ? 'warn' : 'ruhig',
    },
    { id: 'o2', name: 'Sauerstoff', wert: wertText(g.sauerstoff, '%', 1), unter: veraltetUnter(g.sauerstoff, jetzt), ton: 'ruhig' },
  ];
}

/**
 * Eine Zeile mit Hinweis je Behälter und Antrieb im Schritt Biogas des Assistenten. Motoren haben hier kein Feld: ein
 * Motor heißt wie seine Einheit, und die benennt der Installateur an einer Stelle (Schritt Einheiten, Seite des Motors).
 */
export interface NamenFeld {
  abschnitt: 'b' | 'a';
  nr: number;
  label: string;
  /** „Fermenter · 2.000 m³“ - woran der Installateur das Gerät erkennt. */
  hinweis: string | null;
  start: string;
}

export function namenFelder(lage: BiogasLage): NamenFeld[] {
  const felder: NamenFeld[] = [];
  for (const b of lage.behaelter) {
    const art = b.art != null ? BEHAELTER_ART[b.art] : null;
    const vol = istBekannt(b.volumen) ? fmtNum(b.volumen.wert, 'm³', 0) : null;
    felder.push({ abschnitt: 'b', nr: b.nr, label: `Behälter ${b.nr}`, hinweis: [art, vol].filter(Boolean).join(' · ') || null, start: b.name ?? '' });
  }
  for (const a of lage.antriebe) {
    const art = a.art != null ? ANTRIEB_ART[a.art] : null;
    const ort = a.behaelter != null ? `in Behälter ${a.behaelter}` : null;
    felder.push({ abschnitt: 'a', nr: a.nr, label: `Antrieb ${a.nr}`, hinweis: [art, ort].filter(Boolean).join(' · ') || null, start: a.name ?? '' });
  }
  return felder;
}

/** Der Körper der Anfrage: alle Felder, ein leeres löscht den Namen am Server. */
export function einrichtenAnfrage(felder: readonly NamenFeld[], eingaben: Readonly<Record<string, string>>, h2s: number | null): { h2sGrenzePpm: number | null; namen: Record<'b' | 'a', Record<string, string>> } {
  const namen: Record<'b' | 'a', Record<string, string>> = { b: {}, a: {} };
  for (const f of felder) namen[f.abschnitt][String(f.nr)] = (eingaben[`${f.abschnitt}${f.nr}`] ?? f.start).trim();
  return { h2sGrenzePpm: h2s, namen };
}

/** „Im Bild gefunden“: was die Steuerung gesendet hat, als Chips. */
export function gefunden(lage: BiogasLage): string[] {
  const out: string[] = [];
  if (lage.gas && (istBekannt(lage.gas.methan) || istBekannt(lage.gas.schwefelwasserstoff))) out.push('Gasanalyse');
  if (lage.gas && (istBekannt(lage.gas.gasspeicher) || istBekannt(lage.gas.speicherdruck))) out.push('Gasspeicher');
  if (lage.gas && istBekannt(lage.gas.fackel)) out.push('Fackel');
  const n = lage.behaelter.length;
  if (n > 0) out.push(n === 1 ? '1 Behälter' : `${n} Behälter`);
  const a = lage.antriebe.length;
  if (a > 0) out.push(a === 1 ? '1 Rührwerk oder Pumpe' : `${a} Rührwerke und Pumpen`);
  for (const m of lage.motoren) out.push(`Motorwerte für ${motorName(m)}`);
  return out;
}
