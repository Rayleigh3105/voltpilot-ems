/**
 * Die Biogasanlage an ihrer Anlagensteuerung: Motoren, Vorgaben von Netzbetreiber und Direktvermarkter. Die Zeiten
 * der Begrenzung sind dieselben, mit denen `modell.ts` die Leistung der Motoren zieht.
 */
import type { ErzeugerJetzt, ErzeugerVorgabe, ErzeugerVorgabeDetail, ErzeugerVorgabenHeute, ErzeugerWert, HistoryEvent, HistoryVorgaben } from '../../api';
import type { BiogasLage } from '../../biogasLageApi';
import { einheitPunkt, ERZEUGER_PUNKT } from '../../erzeuger';
import { get } from '../netz';
import { ABRUF_ANTEIL, NETZ_FENSTER, lage, viertelStart, type Anlage } from '../modell';
import type { Welt } from '../welten';
import { heute, mitternacht, vorMinuten } from '../zeit';
import { boxId, meldung } from './anlagen';

export const NETZBETREIBER = 'Netz Ellerbrück';
export const VERMARKTER = 'Eulenstrom Handel';
const motoren = (a: Anlage) => [Math.round(a.bhkwKw * 0.52), Math.round(a.bhkwKw * 0.48)];

interface Begrenzung { id: string; tag: string; beginn: number; ende: number; prozent: number; laeuft: boolean; kwh: number }

/** Die schon begonnenen Begrenzungen eines Tages. */
function begrenzungen(a: Anlage, tag: string): Begrenzung[] {
  const jetzt = Date.now();
  return NETZ_FENSTER.flatMap((f, i) => {
    const beginn = mitternacht(tag) + f.von * 3_600_000;
    if (beginn > jetzt) return [];
    const ende = mitternacht(tag) + f.bis * 3_600_000;
    const bis = Math.min(ende, jetzt);
    const kwh = Math.round((ABRUF_ANTEIL - f.anteil) * a.bhkwKw * ((bis - beginn) / 3_600_000) * 10) / 10;
    return [{ id: `${a.id}-vg-${tag}-${i}`, tag, beginn, ende: bis, prozent: Math.round(f.anteil * 100), laeuft: ende > jetzt, kwh }];
  });
}

const zahl = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 1 });

export function ereignisse(a: Anlage, tage: string[]): { events: HistoryEvent[]; vorgaben: HistoryVorgaben } {
  const alle = tage.flatMap((tag) => begrenzungen(a, tag));
  const minuten = (b: Begrenzung) => Math.round((b.ende - b.beginn) / 60_000);
  const kwh = Math.round(alle.reduce((n, b) => n + b.kwh, 0) * 10) / 10;
  return {
    events: alle.map((b): HistoryEvent => ({
      type: 'netzbetreiber', start: new Date(b.beginn).toISOString(), end: new Date(b.ende).toISOString(),
      text: `Netzbetreiber begrenzt auf ${b.prozent} %, geschätzt ${zahl(b.kwh)} kWh nicht erzeugt`,
      value: b.kwh, unit: 'kWh', planned: false, minutes: minuten(b), count: 1, days: 1, facts: [],
      vorgabe: {
        id: b.id, urheber: 'netzbetreiber', art: 'p_begrenzung', teNr: null, einheitName: null,
        beginn: new Date(b.beginn).toISOString(), beginnGenau: true, ende: b.laeuft ? null : new Date(b.ende).toISOString(),
        laeuft: b.laeuft, vorgabeProzent: b.prozent, vorgabeW: null, bindung: 'bindend', wertEur: null, unvollstaendig: 0,
        luecken: 0, weitereWechsel: null, gruende: [], kanal: null, direktvermarkter: null,
      },
    })),
    vorgaben: {
      verarbeitetBis: vorMinuten(1),
      zaehlung: alle.length ? [{
        type: 'netzbetreiber', periode: null, teNr: null, einheitName: null, anzahl: alle.length,
        minutes: alle.reduce((n, b) => n + minuten(b), 0), energyKwh: kwh, wertEur: null, ohneSchaetzung: 0, unvollstaendig: 0,
        arten: { p_begrenzung: alle.length }, luecken: 0, weitereWechsel: null,
      }] : [],
    },
  };
}

function jetzt(a: Anlage): ErzeugerJetzt {
  const gesamt = lage(a).genKw;
  const prozent = begrenzungen(a, heute()).find((b) => b.laeuft)?.prozent ?? 100;
  const gelesen = meldung(a);
  const werte: Record<string, ErzeugerWert> = {};
  const setze = (key: string, wert: number | null) => {
    werte[key] = { wert, gelesenAm: gelesen, qualitaet: wert == null ? 'invalid' : 'good' };
  };
  const ab = viertelStart(heute(), 0);
  /** Der Tag einer Vorgabe des Netzbetreibers als Zustandswechsel: die Tagesleiste liest ihn daraus. */
  const wechsel = (frei: number, begrenzt: number) => [
    { ab, wert: frei },
    ...begrenzungen(a, heute()).flatMap((b) => [
      { ab: new Date(b.beginn).toISOString(), wert: begrenzt },
      ...(b.laeuft ? [] : [{ ab: new Date(b.ende).toISOString(), wert: frei }]),
    ]),
  ];
  const P = ERZEUGER_PUNKT;
  setze(P.anlagenart, 2);
  setze(P.teAnzahl, 2);
  // Bit 3 Erzeugung, Bit 4 Gasspeicher gültig; einen Netzpunkt misst diese Anlage nicht.
  setze(P.aGueltig, 0b11000);
  setze(P.pNvpW, null);
  setze(P.pErzeugungW, Math.round(gesamt * 1000));
  setze(P.anlageZustand, prozent < 100 ? 3 : 2);
  setze(P.aBits, 0);
  setze(P.speicherFuellstand, 62);
  setze(P.pInstalliertKw, a.bhkwKw);
  setze(P.nbKanal, 2);
  setze(P.nbBits, prozent < 100 ? 0b111 : 0b011);
  setze(P.nbProzent, prozent);
  const nbWechsel = wechsel(0b011, 0b111);
  // „seit“ rechnet das Portal von der Lesung aus zurück.
  const seitS = (beginn: string) => Math.max(0, Math.round((Date.parse(gelesen) - Date.parse(beginn)) / 1000));
  setze(P.nbSeitS, seitS(nbWechsel[nbWechsel.length - 1].ab));
  setze(P.dvKanal, 1);
  setze(P.dvBits, 0b11011);
  setze(P.dvSollW, Math.round(a.bhkwKw * ABRUF_ANTEIL * 1000));
  setze(P.dvSeitS, seitS(ab));
  setze(P.quelleP, prozent < 100 ? 1 : 2);
  setze(P.sBits, 0b11);
  setze(P.pGrenzeW, Math.round((a.bhkwKw * Math.min(prozent / 100, ABRUF_ANTEIL)) * 1000));
  motoren(a).forEach((nenn, i) => {
    const n = i + 1;
    const ist = (gesamt * nenn) / a.bhkwKw;
    setze(einheitPunkt(n, 'art'), 2);
    setze(einheitPunkt(n, 'nenn_kw'), nenn);
    setze(einheitPunkt(n, 'p_ist_w'), Math.round(ist * 1000));
    setze(einheitPunkt(n, 'p_soll_w'), Math.round(nenn * Math.min(prozent / 100, ABRUF_ANTEIL) * 1000));
    setze(einheitPunkt(n, 'zustand'), prozent < 100 ? 3 : 2);
    setze(einheitPunkt(n, 'bits'), 0b1111);
  });
  return {
    steuerung: { geraetId: boxId(a), name: 'Anlagensteuerung' },
    netzbetreiber: NETZBETREIBER,
    direktvermarkter: VERMARKTER,
    einheiten: motoren(a).map((nennKw, i) => ({ teNr: i + 1, art: 'bhkw', typName: null, nennKw, bezeichnung: `Motor ${i + 1}` })),
    werte,
    wechselHeute: { [P.nbBits]: nbWechsel, [P.dvBits]: [{ ab, wert: 0b11011 }], [P.quelleP]: wechsel(2, 1) },
  };
}

function vorgabe(a: Anlage, b: Begrenzung): ErzeugerVorgabe {
  return {
    id: b.id, geraet_id: boxId(a), te_nr: null, einheit_name: null, urheber: 'netzbetreiber', art: 'p_begrenzung',
    beginn: new Date(b.beginn).toISOString(), beginn_genau: true, ende: b.laeuft ? null : new Date(b.ende).toISOString(),
    ende_genau: !b.laeuft, gesehen_bis: vorMinuten(1), dauer_s: Math.round((b.ende - b.beginn) / 1000),
    vorgabe_prozent: b.prozent, vorgabe_w: Math.round(a.bhkwKw * b.prozent * 10), ist_mittel_w: Math.round(a.bhkwKw * b.prozent * 10),
    verfuegbar_mittel_w: Math.round(a.bhkwKw * ABRUF_ANTEIL * 1000), energie_kwh: b.kwh, methode: 'nennleistung_bereite_motoren',
    wert_eur: null, kanal: 'stufen', bindung: 'bindend', unvollstaendig: false, neustart: false, zaehler_beginn: 41,
    zaehler_ende: b.laeuft ? null : 42, gruende: [],
  };
}

export function registriereErzeuger(w: Welt): void {
  const bhkw = (id: string) => w.anlagen.find((a) => a.id === id && a.bhkwKw > 0);
  // Biogas-Behälter und „Leistung begrenzen“ zeigt die Demo nicht: ohne Daten lässt das Portal beide Blöcke weg.
  get('/sites/:site/biogas', ({ teile }): BiogasLage | undefined => (bhkw(teile.site) ? {
    geraetId: null, vorhanden: false, stand: 'keine_daten', gemessenAm: null, h2sGrenzePpm: null, gas: null,
    behaelter: [], antriebe: [], motoren: [],
  } : undefined));
  get('/sites/:site/biogas-befunde', ({ teile }) => (bhkw(teile.site) ? { befunde: [] } : undefined));
  get('/sites/:site/anlagensteuerungen/:geraet/leistungsgrenze', () => undefined);
  get('/sites/:site/erzeuger/jetzt', ({ teile }) => {
    const a = bhkw(teile.site);
    return a ? jetzt(a) : w.anlagen.some((x) => x.id === teile.site) ? null : undefined;
  });
  get('/sites/:site/erzeuger/vorgaben/heute', ({ teile }): ErzeugerVorgabenHeute | undefined => {
    const a = bhkw(teile.site);
    if (!a) return undefined;
    const b = begrenzungen(a, heute());
    return {
      site_id: a.id, tag: heute(), abgerufen_am: vorMinuten(0), verarbeitet_bis: vorMinuten(1),
      // Der Abruf des Direktvermarkters steht den ganzen Tag (`dvBits`), Kachel und Tagesleiste nennen ihn gleich.
      je_urheber: [
        { urheber: 'direktvermarkter', anzahl: 1, dauer_s: Math.round((Date.now() - mitternacht(heute())) / 1000), energie_kwh: null, wert_eur: null },
        ...(b.length ? [{
          urheber: 'netzbetreiber' as const, anzahl: b.length, dauer_s: b.reduce((n, x) => n + Math.round((x.ende - x.beginn) / 1000), 0),
          energie_kwh: Math.round(b.reduce((n, x) => n + x.kwh, 0) * 10) / 10, wert_eur: null,
        }] : []),
      ],
      laufend: b.filter((x) => x.laeuft).map((x) => vorgabe(a, x)),
    };
  });
  get('/sites/:site/erzeuger/vorgaben/:id', ({ teile }): ErzeugerVorgabeDetail | undefined => {
    const a = bhkw(teile.site);
    const tag = /-vg-(\d{4}-\d{2}-\d{2})-\d+$/.exec(teile.id)?.[1];
    const b = a && tag ? begrenzungen(a, tag).find((x) => x.id === teile.id) : undefined;
    return a && b ? { vorgabe: vorgabe(a, b), roh_beginn: [], roh_ende: [], signale: [], signale_gekuerzt: false } : undefined;
  });
}
