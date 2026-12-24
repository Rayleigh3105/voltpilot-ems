import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { behaelterZeile, antriebName, antriebZeile, behaelterName, einrichtenAnfrage, gasKachel, gasZeilen, gefunden, h2sGrenzeAus, motorWerte, namenFelder, vollInText } from './biogasLage';
import { NBSP } from './format';
import type { BiogasLage, BiogasWert } from './biogasLageApi';
import type { BiogasBefund } from './biogasBefundApi';

/**
 * Die Wörter der Biogas-Lage (VOE-293 Teil biogas-portal) an den Zahlen der Vorschau der Anlage Engelhardt: Methan 52 %,
 * Schwefelwasserstoff 120 ppm bei 200 ppm Motorgrenze, Fermenter 41,8 °C (üblich 41,5 bis 42,2), Nachgärer 39,6 °C.
 * Unbekannt ist „—“, nie 0; ein Wert mit alter Probe sagt sein Alter.
 */
const JETZT = Date.parse('2026-12-23T12:00:00Z');
const frisch = (wert: number | null): BiogasWert => ({ wert, gemessenAm: wert == null ? null : '2026-12-23T11:59:30Z', aktuell: wert != null });
const unbekannt: BiogasWert = { wert: null, gemessenAm: null, aktuell: false };

const lage = (ueber: Partial<BiogasLage> = {}): BiogasLage => ({
  geraetId: 'g1', vorhanden: true, stand: 'aktuell', gemessenAm: '2026-12-23T11:59:30Z', h2sGrenzePpm: 200,
  gas: {
    methan: { wert: 52, gemessenAm: '2026-12-23T11:59:30Z', aktuell: true }, co2: frisch(46), sauerstoff: frisch(0.4),
    schwefelwasserstoff: frisch(120), analyseAlterS: { wert: 510, gemessenAm: '2026-12-23T11:59:30Z', aktuell: true },
    fackel: frisch(0), fackelStunden: unbekannt, fackelStarts: unbekannt, gasBits: unbekannt, speicherdruck: unbekannt, gasspeicher: frisch(90),
  },
  behaelter: [
    { nr: 1, art: 1, name: null, temperatur: frisch(41.8), sollTemperatur: unbekannt, fuellstand: frisch(82), volumen: frisch(2000), bits: unbekannt, ueblich: { von: 41.5, bis: 42.2 } },
    { nr: 2, art: 2, name: 'Nachgärer', temperatur: frisch(39.6), sollTemperatur: unbekannt, fuellstand: frisch(75), volumen: unbekannt, bits: unbekannt, ueblich: { von: 39.2, bis: 40 } },
  ],
  antriebe: [{ nr: 1, art: 1, name: null, behaelter: 1, zustand: frisch(1), strom: unbekannt, laufzeitHeute: frisch(370) }],
  motoren: [{ nr: 1, einheit: 1, name: null, kuehlwasser: frisch(98), abgas: unbekannt, oeldruck: frisch(0), betriebsstunden: frisch(61240), starts: frisch(2), energie: unbekannt, wartung: frisch(312), fehler: [] }],
  ...ueber,
});

const warmBefund = (nr: number): BiogasBefund => ({
  art: 'behaelter_zu_warm', einheitName: 'Fermenter', einheitNr: nr, seit: '2026-12-23T10:40:00Z', sollKw: null, fuellstandPct: null, vollInMin: null,
  motorSteht: false, verlustKwh: null, druckMbar: null, fackelStunden: null, methanPct: null, sauerstoffPct: null, h2sPpm: null, h2sGrenzePpm: null, gruende: null,
});

describe('gasKachel', () => {
  it('im üblichen Bereich: Marke ok und die Zeilen der Vorschau', () => {
    const k = gasKachel(lage(), JETZT)!;
    expect(k.marke).toEqual({ art: 'ok', text: 'Im üblichen Bereich' });
    const z = Object.fromEntries(k.zeilen.map((x) => [x.id, x]));
    expect(z.methan).toMatchObject({ wert: '52\u00a0%', unter: 'Gasanalyse vor 9\u00a0min' });
    expect(z.h2s).toMatchObject({ wert: '120\u00a0ppm', unter: 'Motor verträgt 200\u00a0ppm' });
    expect(z.b1).toMatchObject({ name: 'Fermenter', wert: '41,8\u00a0°C', unter: 'üblich 41,5 bis 42,2\u00a0°C' });
    expect(z.b2.name).toBe('Nachgärer');
  });

  it('ein Behälter mit offenem Befund färbt die Marke und seine Zeile, nicht die anderen', () => {
    const l = lage();
    l.behaelter[0].temperatur = frisch(43.9);
    const k = gasKachel(l, JETZT, [warmBefund(1)])!;
    expect(k.marke).toEqual({ art: 'warn', text: 'Nicht im üblichen Bereich' });
    expect(k.zeilen.find((x) => x.id === 'b1')!.ton).toBe('warn');
    expect(k.zeilen.find((x) => x.id === 'b2')!.ton).toBe('ruhig');
  });

  it('mit offenem Befund nennt die Zeile den Bereich vom Öffnen, nicht den Anzeigebereich', () => {
    const l = lage();
    l.behaelter[0].temperatur = frisch(42.0);
    const b = { ...warmBefund(1), ueblichVonC: 40.5, ueblichBisC: 41.5 };
    const k = gasKachel(l, JETZT, [b])!;
    expect(k.zeilen.find((x) => x.id === 'b1')!.unter).toBe('üblich 40,5 bis 41,5\u00a0°C');
    expect(behaelterZeile(l.behaelter[0], l.behaelter, JETZT, [b]).unter).toContain('üblich 40,5 bis 41,5\u00a0°C');
  });

  it('ein Wert neben dem Anzeigebereich ohne Befund warnt nicht, wie auf der Geräteseite des Behälters', () => {
    const l = lage();
    l.behaelter[0].temperatur = frisch(43.9);
    const k = gasKachel(l, JETZT)!;
    expect(k.zeilen.find((x) => x.id === 'b1')!.ton).toBe('ruhig');
    expect(k.marke).toEqual({ art: 'ohne', text: 'Neben dem üblichen Bereich' });
    expect(behaelterZeile(l.behaelter[0], l.behaelter, JETZT).ton).toBe('ruhig');
    expect(behaelterZeile(l.behaelter[0], l.behaelter, JETZT, [warmBefund(1)]).ton).toBe('warn');
    expect(behaelterZeile(l.behaelter[1], l.behaelter, JETZT, [warmBefund(1)]).ton).toBe('ruhig');
  });

  it('Schwefelwasserstoff über der eingetragenen Grenze ist außerhalb', () => {
    const l = lage();
    l.gas!.schwefelwasserstoff = frisch(260);
    expect(gasKachel(l, JETZT)!.marke.art).toBe('warn');
  });

  it('ohne Grenze und ohne üblichen Bereich wird nichts beurteilt: „wird gelernt“, nie „im üblichen Bereich“', () => {
    const l = lage({ h2sGrenzePpm: null });
    l.behaelter.forEach((b) => (b.ueblich = null));
    const k = gasKachel(l, JETZT)!;
    expect(k.marke).toEqual({ art: 'ohne', text: 'Üblicher Bereich wird gelernt' });
    expect(k.zeilen.find((x) => x.id === 'h2s')!.unter).toBe('Grenze des Motors nicht eingetragen');
  });

  it('ein unbekannter Wert ist „—“, nie 0; ein veraltetes Bild trägt sein Alter in der Marke', () => {
    const l = lage({ stand: 'veraltet', gemessenAm: '2026-12-23T11:30:00Z' });
    l.behaelter[1].temperatur = unbekannt;
    const k = gasKachel(l, JETZT)!;
    expect(k.zeilen.find((x) => x.id === 'b2')!.wert).toBe('—');
    expect(k.marke).toEqual({ art: 'ohne', text: 'Stand vor 30\u00a0min' });
  });

  it('ohne Biogas-Bild gibt es keine Kachel', () => {
    expect(gasKachel(null, JETZT)).toBeNull();
    expect(gasKachel(lage({ vorhanden: false, gas: null }), JETZT)).toBeNull();
  });
});

describe('motorWerte', () => {
  it('der Motor wird über seine Einheit gefunden; Öldruck 0 bar ist ein Wert, Abgas ohne Probe „—“', () => {
    const r = motorWerte(lage(), 1, JETZT)!;
    const z = Object.fromEntries(r.zeilen.map((x) => [x.id, x]));
    expect(z.kuehlwasser.wert).toBe('98\u00a0°C');
    expect(z.oeldruck.wert).toBe('0,0\u00a0bar');
    expect(z.abgas.wert).toBe('—');
    expect(z.betriebsstunden).toMatchObject({ wert: '61.240\u00a0h', unter: 'nächste Wartung in 312\u00a0h' });
  });
  it('eine andere Einheit oder kein Bild: keine Karte', () => {
    expect(motorWerte(lage(), 2, JETZT)).toBeNull();
    expect(motorWerte(lage({ vorhanden: false }), 1, JETZT)).toBeNull();
  });
});

describe('Namen', () => {
  it('der eingetragene Name geht vor Art und Nummer; zwei Behälter der gleichen Art tragen die Nummer', () => {
    expect(behaelterName({ nr: 1, art: 1, name: 'Hauptfermenter' })).toBe('Hauptfermenter');
    const zwei = [{ art: 1 }, { art: 1 }];
    expect(behaelterName({ nr: 2, art: 1, name: null }, zwei)).toBe('Fermenter 2');
    expect(behaelterName({ nr: 3, art: null, name: null })).toBe('Behälter 3');
  });
  it('ein Rührwerk zeigt Zustand, Ort und Laufzeit heute (370 min = 6,2 h)', () => {
    const l = lage();
    expect(antriebZeile(l.antriebe[0], l.behaelter, JETZT)).toMatchObject({ name: 'Rührwerk 1', wert: 'läuft', unter: 'in Fermenter · heute 6,2\u00a0h gelaufen' });
  });
});

describe('Schritt Biogas des Assistenten', () => {
  it('gefunden: Chips aus dem Bild', () => {
    expect(gefunden(lage())).toEqual(['Gasanalyse', 'Gasspeicher', 'Fackel', '2 Behälter', '1 Rührwerk oder Pumpe', 'Motorwerte für Motor 1']);
  });
  it('Grenze: leer ist erlaubt, sonst eine ganze Zahl von 1 bis 100000', () => {
    expect(h2sGrenzeAus('')).toEqual({ wert: null, fehler: null });
    expect(h2sGrenzeAus(' 200 ')).toEqual({ wert: 200, fehler: null });
    for (const schlecht of ['0', '100001', '1,5', 'abc', '-3']) expect(h2sGrenzeAus(schlecht).fehler).not.toBeNull();
  });
  it('die Anfrage trägt jedes Feld; ein geleertes Feld löscht den Namen am Server', () => {
    const felder = namenFelder(lage());
    expect(felder[0]).toMatchObject({ abschnitt: 'b', nr: 1, label: 'Behälter 1', hinweis: 'Fermenter · 2.000\u00a0m³' });
    expect(einrichtenAnfrage(felder, { b1: ' Fermenter ', b2: '' }, 200)).toEqual({
      h2sGrenzePpm: 200, namen: { b: { '1': 'Fermenter', '2': '' }, a: { '1': '' } },
    });
  });
  it('ein Motor hat genau einen Namen: kein Namensfeld, der Chip nennt ihn wie seine Einheit', () => {
    const l = lage({ motoren: [{ ...lage().motoren[0], name: 'BHKW Nord' }] });
    expect(namenFelder(l).map((f) => f.label)).toEqual(['Behälter 1', 'Behälter 2', 'Antrieb 1']);
    expect(gefunden(l)).toContain('Motorwerte für BHKW Nord');
  });
});

describe('gasZeilen und vollInText (Abschnitt Biogas und Kachel sagen dasselbe)', () => {
  it('„voll in etwa“ nennt unter einer Stunde Minuten, sonst halbe Stunden', () => {
    expect(vollInText(40)).toBe("40 Minuten");
    expect(vollInText(150)).toBe(`2,5${NBSP}Stunden`);
  });

  it('eine alte Gasanalyse sagt ihr Alter, statt aktuell zu tun; der Gasspeicher nennt sein „voll in etwa“', () => {
    const alt = (wert: number): BiogasWert => ({ wert, gemessenAm: '2026-12-23T11:50:00Z', aktuell: false });
    const l = lage();
    const zeilen = gasZeilen({ ...l, gas: { ...l.gas!, methan: alt(52), schwefelwasserstoff: alt(120) } }, { vollInMin: 150 }, JETZT);
    const nach = (id: string) => zeilen.find((z) => z.id === id)!;
    expect(nach('methan').unter).toBe(`Stand vor 10${NBSP}min`);
    expect(nach('h2s').unter).toBe(`Stand vor 10${NBSP}min`);
    expect(nach('h2s').ton, 'ein alter Wert löst keine Warnung gegen die Grenze aus').toBe('ruhig');
    expect(nach('speicher').unter).toBe(`steigt, voll in etwa 2,5${NBSP}Stunden`);
    expect(nach('co2').unter, 'ein frischer Wert trägt keine Altersangabe').toBeNull();
  });

  it('ohne Biogas-Bild gibt es keine Gaszeilen', () => {
    expect(gasZeilen(lage({ gas: null }), undefined, JETZT)).toEqual([]);
  });
});

describe('vollInText ab zwei Tagen (Behälter fast voll)', () => {
  it('sagt Tage statt hunderte Stunden; darunter bleibt es bei Minuten und Stunden', () => {
    expect(vollInText(20 * 1440)).toBe('20 Tagen');
    expect(vollInText(2 * 1440 - 1)).toBe('48,0\u00a0Stunden');
    expect(vollInText(40)).toBe('40 Minuten');
  });
});

describe('Name eines Behälters und Antriebs: derselbe wie in Befunden und Meldungen (Prüfbefund: Regel ohne gemeinsame Fälle)', () => {
  type Fall = {
    name: string; einheit: 'behaelter' | 'antrieb'; nr: number; art: number | null; eingetragen: string | null;
    alle_arten?: number[]; name_erwartet: string;
  };
  const vektoren: { faelle: Fall[] } = JSON.parse(
    readFileSync(resolve(process.cwd(), '../../docs/contracts/v2/biogas-behaelter-antrieb-name-vectors.json'), 'utf8'),
  );
  it.each(vektoren.faelle.map((f) => [f.name, f] as const))('%s', (_name, f) => {
    const name = f.eingetragen;
    if (f.einheit === 'antrieb') {
      expect(antriebName({ nr: f.nr, art: f.art, name })).toBe(f.name_erwartet);
    } else {
      const alle = (f.alle_arten ?? []).map((art) => ({ art }));
      expect(behaelterName({ nr: f.nr, art: f.art, name }, alle)).toBe(f.name_erwartet);
    }
  });
});
