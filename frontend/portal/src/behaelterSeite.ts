/**
 * Die Wörter der Behälterseite (`…/geraet/{ref}/as-<Entität>~bh-<n>`, VOE-293 Teil behaelter-antriebe): Temperatur
 * gegen den üblichen Bereich, Füllstand und die Antriebe im Behälter. Rein - Werte, Alter und Befunde kommen vom Server
 * (`BiogasLageDienst`, `BiogasBefundDienst`), hier werden sie nur gesagt. Unbekannt ist „—“, nie 0. Antriebe werden nur
 * gelesen; die Seite hat keinen Weg, einen zu schalten.
 */
import type { BiogasBefund } from './biogasBefundApi';
import { biogasBefundZeile } from './biogasBefund';
import type { BiogasAntrieb, BiogasBehaelter, BiogasLage } from './biogasLageApi';
import { altersText, antriebName, behaelterName, imUeblichen, istBekannt, UNBEKANNT, vollInText } from './biogasLage';
import { fmtNum, NBSP } from './format';
import type { GeraetTon } from './geraetSeite';

const BEHAELTER_ART: Record<number, string> = { 1: 'Fermenter', 2: 'Nachgärer', 3: 'Gärrestlager', 4: 'Faulturm' };

/** Die Befunde, die zu einem Behälter gehören: seine eigenen und die seiner Antriebe. */
const BEHAELTER_BEFUNDE: ReadonlySet<BiogasBefund['art']> = new Set(['behaelter_zu_warm', 'behaelter_zu_kalt', 'behaelter_fast_voll']);
const ANTRIEB_BEFUNDE: ReadonlySet<BiogasBefund['art']> = new Set(['antrieb_gestoert', 'antrieb_steht_lang']);

export interface BehaelterZeile {
  id: string;
  name: string;
  wert: string;
  unter: string | null;
  ton: 'ok' | 'warn' | 'danger' | 'ruhig';
}

export interface BehaelterSeiteView {
  nr: number;
  kopf: {
    titel: string;
    typ: string;
    zustand: { wort: string; ton: GeraetTon; detail: string | null };
    /** Bezugszeit des jüngsten Werts; leer, wenn keiner da ist. */
    frische: string | null;
  };
  /** Die große Zahl: die Temperatur; `null`, wenn sie unbekannt ist (dann steht kein großes „—“). */
  temperatur: { zahl: string; einheit: string } | null;
  satz: string;
  satzTon: GeraetTon;
  /** Füllstand 0 bis 100 für das Behälterbild; `null` = unbekannt. */
  fuellung: number | null;
  zeilen: string[];
  antriebe: BehaelterZeile[];
  /** Die offenen Befunde dieses Behälters und seiner Antriebe, wichtigster zuerst. */
  befunde: { key: string; seit: string; titel: string; sub: string | null }[];
  details: { label: string; wert: string; detail?: string | null }[];
}

const UHR = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

export function behaelterVon(lage: BiogasLage | null, nr: number): BiogasBehaelter | null {
  return lage?.vorhanden ? lage.behaelter.find((b) => b.nr === nr) ?? null : null;
}

/** Die Antriebe, die im Biogas-Bild diesem Behälter zugeordnet sind. */
export function antriebeImBehaelter(lage: BiogasLage, nr: number): BiogasAntrieb[] {
  return lage.antriebe.filter((a) => a.behaelter === nr);
}

const ZUSTAND_WORT: Record<number, { text: string; ton: BehaelterZeile['ton'] }> = {
  0: { text: 'aus', ton: 'ruhig' },
  1: { text: 'läuft', ton: 'ok' },
  2: { text: 'Pause', ton: 'ruhig' },
  3: { text: 'Störung', ton: 'danger' },
  4: { text: 'Hand', ton: 'warn' },
};

/** „6 h 10 min“ aus Minuten; ab einer Stunde mit beiden Teilen. */
export function laufzeitText(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h < 1 ? `${m}${NBSP}min` : `${h}${NBSP}h ${m}${NBSP}min`;
}

/** Ein Antrieb im Behälter: Zustand als Wort, darunter „heute 6 h 10 min · 11,2 A“; nur gelesen. */
export function antriebImBehaelterZeile(a: BiogasAntrieb, jetzt: number): BehaelterZeile {
  const z = istBekannt(a.zustand) ? ZUSTAND_WORT[a.zustand.wert] : undefined;
  const alt = istBekannt(a.zustand) && !a.zustand.aktuell && a.zustand.gemessenAm
    ? `Stand ${altersText(Math.max(0, (jetzt - Date.parse(a.zustand.gemessenAm)) / 1000))}` : null;
  const teile = [
    istBekannt(a.laufzeitHeute) ? `heute ${laufzeitText(a.laufzeitHeute.wert)}` : null,
    istBekannt(a.strom) ? fmtNum(a.strom.wert, 'A', 1) : null,
  ].filter(Boolean);
  return {
    id: `a${a.nr}`,
    name: antriebName(a),
    wert: z ? z.text : UNBEKANNT,
    unter: alt ?? (teile.join(' · ') || null),
    ton: z?.ton ?? 'ruhig',
  };
}

/** „1 läuft, 1 in der Pause“ - die Zusammenfassung der Antriebe für die Bühne. */
export function antriebeSatz(antriebe: readonly BiogasAntrieb[]): string | null {
  if (antriebe.length === 0) return null;
  const zaehl = (z: number) => antriebe.filter((a) => istBekannt(a.zustand) && a.zustand.wert === z).length;
  const unbekannt = antriebe.filter((a) => !istBekannt(a.zustand)).length;
  const teile = [
    [zaehl(1), 'läuft', 'laufen'], [zaehl(2), 'in der Pause', 'in der Pause'], [zaehl(0), 'aus', 'aus'],
    [zaehl(3), 'in Störung', 'in Störung'], [zaehl(4), 'von Hand', 'von Hand'], [unbekannt, 'unbekannt', 'unbekannt'],
  ].filter(([n]) => (n as number) > 0).map(([n, eins, mehr]) => `${n} ${n === 1 ? eins : mehr}`);
  const nurRuehrwerke = antriebe.every((a) => a.art === 1);
  const wort = nurRuehrwerke ? (antriebe.length === 1 ? 'Rührwerk' : 'Rührwerke') : 'Rührwerke und Pumpen';
  return `${wort}: ${teile.join(', ')}`;
}

function bereichSatz(b: BiogasBehaelter): { satz: string; ton: GeraetTon } {
  if (!istBekannt(b.temperatur)) return { satz: 'Keine Temperatur gemeldet.', ton: 'off' };
  if (!b.temperatur.aktuell) return { satz: 'Die Temperatur ist nicht aktuell.', ton: 'off' };
  if (!b.ueblich) return { satz: 'Der übliche Bereich wird noch gelernt.', ton: 'off' };
  const bereich = `${fmtNum(b.ueblich.von, '', 1)} bis ${fmtNum(b.ueblich.bis, '°C', 1)}`;
  const ok = imUeblichen(b);
  if (ok) return { satz: `Im üblichen Bereich - in den letzten 7 Tagen ${bereich}.`, ton: 'ok' };
  const ueber = b.temperatur.wert > b.ueblich.bis;
  return { satz: `${ueber ? 'Über' : 'Unter'} dem üblichen Bereich - in den letzten 7 Tagen ${bereich}.`, ton: 'warn' };
}

/**
 * Die Seite eines Behälters; `null`, wenn das Bild den Behälter nicht trägt (dann sagt die Seite es, statt etwas zu erfinden).
 * `steuerungName` ist der Name der Anlagensteuerung, über die er gelesen wird.
 */
export function behaelterSeite(lage: BiogasLage | null, befunde: readonly BiogasBefund[], nr: number, steuerungName: string, jetzt: number): BehaelterSeiteView | null {
  const b = behaelterVon(lage, nr);
  if (!lage || !b) return null;
  const name = behaelterName(b, lage.behaelter);
  const art = b.art != null ? BEHAELTER_ART[b.art] : undefined;
  const volumen = istBekannt(b.volumen) ? fmtNum(b.volumen.wert, 'm³', 0) : null;
  const antriebe = antriebeImBehaelter(lage, nr);
  const meine = befunde.filter((x) => x.einheitNr != null
    && ((BEHAELTER_BEFUNDE.has(x.art) && x.einheitNr === nr) || (ANTRIEB_BEFUNDE.has(x.art) && antriebe.some((a) => a.nr === x.einheitNr))));
  const wichtigster = biogasBefundZeile(meine);
  const bereich = bereichSatz(b);

  const zustand: BehaelterSeiteView['kopf']['zustand'] = wichtigster
    ? { wort: wichtigster.marke.text, ton: 'warn', detail: null }
    : lage.stand !== 'aktuell' || !istBekannt(b.temperatur) || !b.temperatur.aktuell
      ? { wort: 'Werte nicht aktuell', ton: 'off', detail: null }
      : { wort: 'in Ordnung', ton: 'ok', detail: null };

  const zeilen: string[] = [];
  if (istBekannt(b.fuellstand)) {
    const voll = meine.find((x) => x.art === 'behaelter_fast_voll')?.vollInMin;
    zeilen.push(`Füllstand ${fmtNum(b.fuellstand.wert, '%', 0)}${voll != null ? ` · voll in etwa ${vollInText(voll)}` : ''}`);
  }
  if (istBekannt(b.sollTemperatur)) zeilen.push(`Soll ${fmtNum(b.sollTemperatur.wert, '°C', 1)}`);
  const antr = antriebeSatz(antriebe);
  if (antr) zeilen.push(antr);

  return {
    nr,
    kopf: {
      titel: name,
      typ: ['Behälter', art, volumen].filter(Boolean).join(' · '),
      zustand,
      frische: istBekannt(b.temperatur) ? b.temperatur.gemessenAm : null,
    },
    temperatur: istBekannt(b.temperatur) ? { zahl: fmtNum(b.temperatur.wert, '', 1), einheit: '°C' } : null,
    satz: bereich.satz,
    satzTon: bereich.ton,
    fuellung: istBekannt(b.fuellstand) ? Math.min(100, Math.max(0, b.fuellstand.wert)) : null,
    zeilen,
    antriebe: antriebe.map((a) => antriebImBehaelterZeile(a, jetzt)),
    befunde: meine
      .map((x) => ({ x, z: biogasBefundZeile([x])! }))
      .map(({ x, z }) => ({ key: `${x.art}:${x.einheitNr}`, seit: UHR.format(new Date(x.seit)), titel: z.marke.text, sub: z.satz.replace(/^Seit \d\d:\d\d Uhr\.\s*/, '') || null })),
    details: [
      { label: 'Art', wert: 'Behälter' },
      { label: 'Typ', wert: art ?? UNBEKANNT },
      { label: 'Volumen', wert: volumen ?? UNBEKANNT },
      { label: 'Gefüllt bis', wert: istBekannt(b.fuellstand) ? fmtNum(b.fuellstand.wert, '%', 0) : UNBEKANNT },
      { label: 'Gelesen über', wert: steuerungName },
      { label: 'Im Bild', wert: `Behälter ${nr} · Biogas-Bild` },
    ],
  };
}
