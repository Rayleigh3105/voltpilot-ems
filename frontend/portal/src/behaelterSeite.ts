/**
 * Die Wörter der Behälterseite (`…/geraet/{ref}/as-<Entität>~bh-<n>`, VOE-293 Teil behaelter-antriebe): Temperatur
 * gegen den üblichen Bereich, Füllstand und die Antriebe im Behälter. Rein - Werte, Alter und Befunde kommen vom Server
 * (`BiogasLageDienst`, `BiogasBefundDienst`), hier werden sie nur gesagt. Unbekannt ist „—“, nie 0. Antriebe werden nur
 * gelesen; die Seite hat keinen Weg, einen zu schalten.
 */
import type { BiogasBefund } from './biogasBefundApi';
import { beginnText, biogasBefundZeile } from './biogasBefund';
import type { BiogasAntrieb, BiogasBehaelter, BiogasBehaelterHeute, BiogasLage } from './biogasLageApi';
import { altersText, antriebName, BEHAELTER_ART, behaelterName, istBekannt, UNBEKANNT, vollInText } from './biogasLage';
import { fmtNum, NBSP } from './format';
import type { GeraetTon } from './geraetSeite';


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
  /** Der Bereich, an dem der Satz misst und den die Kurve zeigt: eine Quelle für beide. */
  ueblich: { von: number; bis: number } | null;
  /** Füllstand 0 bis 100 für das Behälterbild; `null` = unbekannt. */
  fuellung: number | null;
  /** Ob im Bild ein Rührwerk in diesem Behälter steht. */
  ruehrwerk: boolean;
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

/**
 * Der Satz zur Temperatur. Steht ein Befund „zu warm“ oder „zu kalt“ offen, nennt er den Bereich, an dem der Befund gemessen wird (höchstens 7 Tage der vom Öffnen, danach der gleitende;
 * derselbe wie in der Meldung und in der Regel, samt ihrem Spielraum). Ohne Befund ist ein Wert neben dem Anzeigebereich nur
 * gesagt, nicht gewarnt: die Regel wartet zwei Stunden und lässt 0,5 K Spielraum.
 */
function bereichSatz(b: BiogasBehaelter, offen: BiogasBefund | undefined): { satz: string; ton: GeraetTon; ueblich: { von: number; bis: number } | null } {
  if (!istBekannt(b.temperatur)) return { satz: 'Keine Temperatur gemeldet.', ton: 'off', ueblich: null };
  if (!b.temperatur.aktuell) return { satz: 'Die Temperatur ist nicht aktuell.', ton: 'off', ueblich: null };
  const ueblich = offen?.ueblichVonC != null && offen.ueblichBisC != null ? { von: offen.ueblichVonC, bis: offen.ueblichBisC } : b.ueblich;
  if (!ueblich) return { satz: 'Der übliche Bereich wird noch gelernt.', ton: 'off', ueblich: null };
  const bereich = `${fmtNum(ueblich.von, '', 1)} bis ${fmtNum(ueblich.bis, '°C', 1)}`;
  const wert = b.temperatur.wert;
  if (wert >= ueblich.von && wert <= ueblich.bis) return { satz: `Im üblichen Bereich - in den letzten 7 Tagen ${bereich}.`, ton: 'ok', ueblich };
  const wort = wert > ueblich.bis ? 'Über' : 'Unter';
  return offen
    ? { satz: `${wort} dem üblichen Bereich - in den letzten 7 Tagen ${bereich}.`, ton: 'warn', ueblich }
    : { satz: `${wort} dem üblichen Bereich, noch ohne Befund - in den letzten 7 Tagen ${bereich}.`, ton: 'off', ueblich };
}

/** Der niedrigste Wert der Temperatur seit Mitternacht: „Tiefster Wert heute 41,6 °C um 06:15.“; `null` ohne Werte. */
export function tiefsterWertHeute(h: BiogasBehaelterHeute | null): string | null {
  if (!h || h.temperatur.length === 0) return null;
  const t = h.temperatur.reduce((m, p) => (p.wert < m.wert ? p : m));
  return `Tiefster Wert heute ${fmtNum(t.wert, '°C', 1)} um ${UHR.format(new Date(t.zeit))}.`;
}

/**
 * „steigt um etwa 1 % am Tag“ aus dem Füllstand von heute: erster gegen letzten Wert, hochgerechnet auf 24 Stunden; erst ab
 * sechs Stunden Messreihe und einem halben Prozentpunkt am Tag, sonst `null` (kein Satz statt eines erfundenen).
 */
export function fuellstandTrendText(h: BiogasBehaelterHeute | null): string | null {
  const f = h?.fuellstand ?? [];
  if (f.length < 2) return null;
  const std = (Date.parse(f[f.length - 1].zeit) - Date.parse(f[0].zeit)) / 3600000;
  if (std < 6) return null;
  const proTag = ((f[f.length - 1].wert - f[0].wert) / std) * 24;
  if (Math.abs(proTag) < 0.5) return null;
  return `${proTag > 0 ? 'steigt' : 'sinkt'} um etwa ${fmtNum(Math.abs(Math.round(proTag)), '%', 0)} am Tag`;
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
  const offenT = meine.find((x) => x.art === 'behaelter_zu_warm' || x.art === 'behaelter_zu_kalt');
  const bereich = bereichSatz(b, offenT);

  const zustand: BehaelterSeiteView['kopf']['zustand'] = wichtigster
    ? { wort: wichtigster.marke.text, ton: 'warn', detail: null }
    : lage.stand !== 'aktuell' || !istBekannt(b.temperatur) || !b.temperatur.aktuell
      ? { wort: 'Werte nicht aktuell', ton: 'off', detail: null }
      : { wort: 'in Ordnung', ton: 'ok', detail: b.temperatur.gemessenAm ? altersText(Math.max(0, (jetzt - Date.parse(b.temperatur.gemessenAm)) / 1000)) : null };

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
    ueblich: bereich.ueblich,
    ruehrwerk: antriebe.some((a) => a.art === 1),
    fuellung: istBekannt(b.fuellstand) ? Math.min(100, Math.max(0, b.fuellstand.wert)) : null,
    zeilen,
    antriebe: antriebe.map((a) => antriebImBehaelterZeile(a, jetzt)),
    befunde: meine
      .map((x) => ({ x, z: biogasBefundZeile([x], new Date(jetzt))! }))
      .map(({ x, z }) => ({ key: `${x.art}:${x.einheitNr}`, seit: beginnText(x.seit, new Date(jetzt)), titel: z.marke.text, sub: z.satz.replace(/^Seit .*?\d\d:\d\d Uhr\.\s*/, '') || null })),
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
