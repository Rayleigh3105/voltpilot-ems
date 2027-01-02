import { describe, expect, it } from 'vitest';
import { behaelterSeite, antriebeSatz, fuellstandTrendText, laufzeitText, tiefsterWertHeute } from './behaelterSeite';
import { behaelterAdresseOf, behaelterGeraetId, einheitAdresseOf, anlagensteuerungIdOf } from './geraetAdresse';
import type { BiogasBefund } from './biogasBefundApi';
import type { BiogasLage, BiogasWert } from './biogasLageApi';

/**
 * Die Wörter der Behälterseite (VOE-293 Teil behaelter-antriebe) an den Zahlen der Vorschau der Anlage Engelhardt:
 * Fermenter 41,8 °C (üblich 41,5 bis 42,2), 82 %, Soll 42,0 °C, ein Rührwerk läuft, eines in der Pause. Unbekannt ist
 * „—“, nie 0; die Seite sagt nur, was gelesen wurde.
 */
const JETZT = Date.parse('2026-12-23T12:00:00Z');
const w = (wert: number | null, vorS = 5): BiogasWert => ({ wert, gemessenAm: wert == null ? null : new Date(JETZT - vorS * 1000).toISOString(), aktuell: wert != null });

const lage = (): BiogasLage => ({
  geraetId: 'g1', vorhanden: true, stand: 'aktuell', gemessenAm: new Date(JETZT - 5000).toISOString(), h2sGrenzePpm: 200, gas: null,
  behaelter: [
    { nr: 1, art: 1, name: null, temperatur: w(41.8), sollTemperatur: w(42), fuellstand: w(82), volumen: w(2000), bits: w(null), ueblich: { von: 41.5, bis: 42.2 } },
    { nr: 2, art: 2, name: null, temperatur: w(39.6), sollTemperatur: w(null), fuellstand: w(75), volumen: w(null), bits: w(null), ueblich: null },
  ],
  antriebe: [
    { nr: 1, art: 1, name: null, behaelter: 1, zustand: w(1), strom: w(11.2), laufzeitHeute: w(370) },
    { nr: 2, art: 1, name: null, behaelter: 1, zustand: w(2), strom: w(null), laufzeitHeute: w(null) },
    { nr: 3, art: 2, name: 'Zentralpumpe', behaelter: 2, zustand: w(0), strom: w(null), laufzeitHeute: w(null) },
  ],
  motoren: [],
});
const befund = (art: BiogasBefund['art'], ueber: Partial<BiogasBefund>): BiogasBefund => ({
  art, einheitName: null, seit: '2026-12-23T10:40:00Z', sollKw: null, fuellstandPct: null, vollInMin: null, motorSteht: false, verlustKwh: null,
  druckMbar: null, fackelStunden: null, methanPct: null, sauerstoffPct: null, h2sPpm: null, h2sGrenzePpm: null, gruende: null, ...ueber,
});

describe('behaelterSeite', () => {
  it('im üblichen Bereich: Kopf, große Zahl, Satz und Zeilen der Vorschau', () => {
    const v = behaelterSeite(lage(), [], 1, 'Anlagensteuerung', JETZT)!;
    expect(v.kopf.titel).toBe('Fermenter');
    expect(v.kopf.typ).toBe('Behälter · Fermenter · 2.000\u00a0m³');
    expect(v.kopf.zustand).toEqual({ wort: 'in Ordnung', ton: 'ok', detail: 'gerade eben' });
    expect(v.temperatur).toEqual({ zahl: '41,8', einheit: '°C' });
    expect(v.satz).toBe('Im üblichen Bereich - in den letzten 7 Tagen 41,5 bis 42,2\u00a0°C.');
    expect(v.zeilen).toEqual(['Füllstand 82\u00a0%', 'Soll 42,0\u00a0°C', 'Rührwerke: 1 läuft, 1 in der Pause']);
    expect(v.fuellung).toBe(82);
  });

  it('die Antriebe stehen mit Zustand, Laufzeit heute und Strom - ohne Wert „—“ und keine Schalter-Wörter', () => {
    const v = behaelterSeite(lage(), [], 1, 'Anlagensteuerung', JETZT)!;
    expect(v.antriebe).toEqual([
      { id: 'a1', name: 'Rührwerk 1', wert: 'läuft', unter: 'heute 6\u00a0h 10\u00a0min · 11,2\u00a0A', ton: 'ok' },
      { id: 'a2', name: 'Rührwerk 2', wert: 'Pause', unter: null, ton: 'ruhig' },
    ]);
    const alles = JSON.stringify(v).toLowerCase();
    expect(alles).not.toMatch(/einschalten|ausschalten|starten|stoppen|schalten/);
  });

  it('über dem üblichen Bereich: Satz und Befund-Zeile (Behälter zu warm), Zustand warn', () => {
    const l = lage();
    l.behaelter[0].temperatur = w(44.1);
    const warm = befund('behaelter_zu_warm', { einheitName: 'Fermenter', einheitNr: 1, temperaturC: 44.1, ueblichVonC: 41.5, ueblichBisC: 42.2 });
    const v = behaelterSeite(l, [warm], 1, 'Anlagensteuerung', JETZT)!;
    expect(v.satz).toBe('Über dem üblichen Bereich - in den letzten 7 Tagen 41,5 bis 42,2\u00a0°C.');
    expect(v.satzTon).toBe('warn');
    expect(v.kopf.zustand).toEqual({ wort: 'Fermenter ist zu warm', ton: 'warn', detail: null });
    expect(v.befunde).toEqual([{ key: 'behaelter_zu_warm:1', seit: '11:40', titel: 'Fermenter ist zu warm', sub: 'Jetzt 44,1\u00a0°C, üblich 41,5 bis 42,2\u00a0°C.' }]);
  });

  it('Prüfbefund: Satz, Ton und Bereich kommen vom Befund; ohne Befund warnt ein Wert neben dem Anzeigebereich nicht', () => {
    const l = lage();
    l.behaelter[0].temperatur = w(42.4);
    const ohne = behaelterSeite(l, [], 1, 'Anlagensteuerung', JETZT)!;
    expect(ohne.satz).toBe('Über dem üblichen Bereich, noch ohne Befund - in den letzten 7 Tagen 41,5 bis 42,2\u00a0°C.');
    expect(ohne.satzTon).toBe('off');
    expect(ohne.kopf.zustand.wort).toBe('in Ordnung');
    // Der Befund ging mit einem anderen Bereich auf (40,0 bis 42,0): Satz und Kurve messen an diesem.
    const warm = befund('behaelter_zu_warm', { einheitName: 'Fermenter', einheitNr: 1, temperaturC: 42.4, ueblichVonC: 40, ueblichBisC: 42 });
    const mit = behaelterSeite(l, [warm], 1, 'Anlagensteuerung', JETZT)!;
    expect(mit.satz).toBe('Über dem üblichen Bereich - in den letzten 7 Tagen 40,0 bis 42,0\u00a0°C.');
    expect(mit.satzTon).toBe('warn');
    expect(mit.ueblich).toEqual({ von: 40, bis: 42 });
  });

  it('Prüfbefund: tiefster Wert heute und Trend des Füllstands aus der Tageskurve, nie erfunden', () => {
    const h = {
      nr: 1, von: '2026-12-22T23:00:00Z', bis: '2026-12-23T12:00:00Z',
      temperatur: [{ zeit: '2026-12-23T04:00:00Z', wert: 41.9 }, { zeit: '2026-12-23T05:15:00Z', wert: 41.6 }, { zeit: '2026-12-23T08:00:00Z', wert: 42 }],
      fuellstand: [{ zeit: '2026-12-22T23:00:00Z', wert: 81 }, { zeit: '2026-12-23T11:00:00Z', wert: 82 }],
    };
    expect(tiefsterWertHeute(h)).toBe('Tiefster Wert heute 41,6\u00a0°C um 06:15.');
    expect(fuellstandTrendText(h)).toBe('steigt um etwa 2\u00a0% am Tag');
    expect(fuellstandTrendText({ ...h, fuellstand: [{ zeit: '2026-12-23T09:00:00Z', wert: 81 }, { zeit: '2026-12-23T11:00:00Z', wert: 82 }] })).toBeNull();
    expect(tiefsterWertHeute({ ...h, temperatur: [] })).toBeNull();
    expect(tiefsterWertHeute(null)).toBeNull();
  });

  it('der Befund eines Antriebs im Behälter erscheint dort, der eines Antriebs in einem anderen nicht', () => {
    const stoert = befund('antrieb_gestoert', { einheitName: 'Rührwerk 2', einheitNr: 2 });
    const fremd = befund('antrieb_gestoert', { einheitName: 'Zentralpumpe', einheitNr: 3 });
    const v = behaelterSeite(lage(), [stoert, fremd], 1, 'Anlagensteuerung', JETZT)!;
    expect(v.befunde.map((b) => b.titel)).toEqual(['Rührwerk 2 meldet eine Störung']);
  });

  it('ohne üblichen Bereich wird gelernt, ohne Temperatur steht keine große Zahl', () => {
    const l = lage();
    expect(behaelterSeite(l, [], 2, 'Anlagensteuerung', JETZT)!.satz).toBe('Der übliche Bereich wird noch gelernt.');
    l.behaelter[0].temperatur = w(null);
    const v = behaelterSeite(l, [], 1, 'Anlagensteuerung', JETZT)!;
    expect(v.temperatur).toBeNull();
    expect(v.satz).toBe('Keine Temperatur gemeldet.');
    expect(v.kopf.zustand.ton).toBe('off');
  });

  // Befund der Prüfung zu VOE-598: Spalte und Satz eines Befunds von früher.
  it('ein Befund von vor Tagen nennt den Tag in der Spalte und schneidet den Satz sauber ab', () => {
    const l = lage();
    const warm = befund('behaelter_zu_warm', { einheitName: 'Fermenter', einheitNr: 1, temperaturC: 44.1, ueblichVonC: 41.5, ueblichBisC: 42.2, seit: '2026-12-20T10:40:00Z' });
    const v = behaelterSeite(l, [warm], 1, 'Anlagensteuerung', JETZT)!;
    expect(v.befunde[0]).toMatchObject({ seit: '20.12., 11:40', sub: 'Jetzt 44,1\u00a0°C, üblich 41,5 bis 42,2\u00a0°C.' });
  });

  it('fast voll nennt „voll in etwa“; ein Behälter, den das Bild nicht trägt, hat keine Seite', () => {
    const voll = befund('behaelter_fast_voll', { einheitName: 'Fermenter', einheitNr: 1, fuellstandPct: 96, vollInMin: 20 * 1440 });
    expect(behaelterSeite(lage(), [voll], 1, 'Anlagensteuerung', JETZT)!.zeilen[0]).toBe('Füllstand 82\u00a0% · voll in etwa 20 Tagen');
    expect(behaelterSeite(lage(), [], 5, 'Anlagensteuerung', JETZT)).toBeNull();
    expect(behaelterSeite(null, [], 1, 'Anlagensteuerung', JETZT)).toBeNull();
  });
});

describe('Hilfen', () => {
  it('Laufzeit in Stunden und Minuten', () => {
    expect(laufzeitText(370)).toBe('6\u00a0h 10\u00a0min');
    expect(laufzeitText(45)).toBe('45\u00a0min');
  });
  it('Antriebe zusammengefasst: Pumpen und Rührwerke gemischt heißen „Rührwerke und Pumpen“', () => {
    const l = lage();
    expect(antriebeSatz(l.antriebe)).toBe('Rührwerke und Pumpen: 1 läuft, 1 in der Pause, 1 aus');
    expect(antriebeSatz([])).toBeNull();
  });
});

describe('Adresse des Behälters', () => {
  it('hin und zurück; eine Einheit oder die Steuerung ist kein Behälter', () => {
    const id = behaelterGeraetId('ent-1', 3);
    expect(id).toBe('as-ent-1~bh-3');
    expect(behaelterAdresseOf(id)).toEqual({ entityId: 'ent-1', nr: 3 });
    expect(behaelterAdresseOf('as-ent-1~bh-9')).toBeNull();
    expect(behaelterAdresseOf('as-ent-1~te-3')).toBeNull();
    expect(einheitAdresseOf(id)).toBeNull();
    expect(anlagensteuerungIdOf(id)).toBeNull();
  });
});
