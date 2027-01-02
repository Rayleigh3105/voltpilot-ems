import { describe, expect, it } from 'vitest';
import type { AnlagenCheck, AnlagenCheckEinheit, AnlagenCheckUrteil, SpeicherBilanz, SpeicherGesundheit } from './api';
import { aufzaehlung, kachelFuss, seitKurz, seitLang, solarKachel, solarKarte, speicherBilanz, speicherGesundheit } from './anlagenCheck';

const NB = ' ';

function einheit(id: string, verhaeltnis: number | null, zustand: AnlagenCheckEinheit['zustand'], extra: Partial<AnlagenCheckEinheit> = {}): AnlagenCheckEinheit {
  return {
    id,
    name: id,
    gemessenKwh: 100,
    erwartetKwh: 100,
    verhaeltnis,
    zustand,
    keineWerteSeit: null,
    wenigerSeit: null,
    gewerteteTage: 7,
    ...extra,
  };
}

function urteil(gesamt: AnlagenCheckUrteil['gesamt'], einheiten: AnlagenCheckEinheit[], extra: Partial<AnlagenCheckUrteil> = {}): AnlagenCheckUrteil {
  // bis = Sonntag, 08.11.2026
  return { gesamt, von: '2026-11-02', bis: '2026-11-08', fensterTage: 7, sonnenTage: 7, abgeregelteTage: 0, einheiten, ...extra };
}

function check(u: AnlagenCheckUrteil, modus: AnlagenCheck['modus'] = 'einheiten'): AnlagenCheck {
  return { pv: true, modus, kachel: u, zeitraum: null, ohneGeraet: [] };
}

describe('Kachel „Solaranlage“ (Bedienkonzept §6.3, Zustände)', () => {
  it('alle gut: „Alle 4 liefern wie erwartet“, grün, breit', () => {
    const k = solarKachel(check(urteil('wie_erwartet', [
      einheit('Kaco 1', 1.01, 'wie_erwartet'), einheit('Kaco 2', 0.98, 'wie_erwartet'),
      einheit('Kaco 3', 0.99, 'wie_erwartet'), einheit('PIKO', 1.0, 'wie_erwartet'),
    ])))!;
    expect(k.marke).toEqual({ text: 'Alle 4 liefern wie erwartet', art: 'ok' });
    expect(k.zeilen.map((z) => z.wert)).toEqual([`101${NB}%`, `98${NB}%`, `99${NB}%`, `100${NB}%`]);
    expect(k.zeilen[0].fuellung).toBe(100);
    expect(k.klein).toBe(false);
    expect(k.fuss).toBe('letzte 7 Tage · gemessen gegen erwartet');
  });

  it('eine Einheit fällt ab: Marke im Warn-Ton, Zeile im Warn-Ton', () => {
    const k = solarKachel(check(urteil('weniger', [
      einheit('Kaco 1', 1.01, 'wie_erwartet'), einheit('Kaco 3', 0.76, 'weniger'),
    ])))!;
    expect(k.marke).toEqual({ text: 'Kaco 3 liefert weniger', art: 'warn' });
    expect(k.zeilen[1]).toMatchObject({ wert: `76${NB}%`, warn: true, fuellung: 76 });
  });

  it('zwei fallen ab: beide genannt, Plural', () => {
    const k = solarKachel(check(urteil('weniger', [
      einheit('A', 0.6, 'weniger'), einheit('B', 0.6, 'weniger'), einheit('C', 1, 'wie_erwartet'),
    ])))!;
    expect(k.marke.text).toBe('A und B liefern weniger');
  });

  it('ganze Anlage: eine Zeile, klein, „Liefert wie erwartet“', () => {
    const k = solarKachel(check(urteil('wie_erwartet', [einheit('Ganze Anlage', 0.96, 'wie_erwartet')], { fensterTage: 14 }), 'ganze_anlage'))!;
    expect(k.marke.text).toBe('Liefert wie erwartet');
    expect(k.klein).toBe(true);
    expect(k.fuss).toBe('letzte 14 Tage · gemessen gegen erwartet');
  });

  it('zu wenig Sonne: Striche, Fuß nennt die Bedingung', () => {
    const k = solarKachel(check(urteil('zu_wenig_sonne', [einheit('A', null, 'offen'), einheit('B', null, 'offen')], { sonnenTage: 2 })))!;
    expect(k.marke).toEqual({ text: 'Zu wenig Sonne für einen Vergleich', art: 'ohne' });
    expect(k.zeilen.map((z) => [z.wert, z.fuellung])).toEqual([['—', 0], ['—', 0]]);
    expect(k.fuss).toBe('letzte 7 Tage · ab 3 Tagen mit Sonne');
  });

  it('Messwerte fehlen: nie „liefert weniger“, sondern „keine Werte seit Di.“', () => {
    const k = solarKachel(check(urteil('messwerte_fehlen', [
      einheit('Kaco 1', 1.0, 'wie_erwartet'),
      einheit('Kaco 3', null, 'fehlt', { keineWerteSeit: '2026-11-03' }),
    ])))!;
    expect(k.marke).toEqual({ text: 'Von Kaco 3 fehlen Messwerte', art: 'ohne' });
    expect(k.zeilen[1]).toMatchObject({ wert: 'keine Werte seit Di.', wort: true, warn: false });
  });

  it('abgeregelte Tage: „5 von 7 Tagen · 2 Tage abgeregelt, nicht gewertet“', () => {
    expect(kachelFuss(urteil('wie_erwartet', [], { sonnenTage: 5, abgeregelteTage: 2 }))).toBe(
      '5 von 7 Tagen · 2 Tage abgeregelt, nicht gewertet',
    );
    expect(kachelFuss(urteil('wie_erwartet', [], { sonnenTage: 6, abgeregelteTage: 1 }))).toBe(
      '6 von 7 Tagen · 1 Tag abgeregelt, nicht gewertet',
    );
  });

  it('keine PV: keine Kachel', () => {
    expect(solarKachel({ ...check(urteil('noch_zu_frueh', [])), pv: false })).toBeNull();
    expect(solarKachel(null)).toBeNull();
  });

  it('über 100 % füllt die Spur höchstens ganz', () => {
    const k = solarKachel(check(urteil('wie_erwartet', [einheit('A', 1.4, 'wie_erwartet'), einheit('B', 1, 'wie_erwartet')])))!;
    expect(k.zeilen[0]).toMatchObject({ wert: `140${NB}%`, fuellung: 100 });
  });
});

describe('Karte „Erzeugung nach Einheiten“', () => {
  const zeitraum = (gesamt: AnlagenCheckUrteil['gesamt'] | null, einheiten: AnlagenCheckEinheit[], bisAbgeschlossen: string | null = '2026-09-06') => ({
    ...check(urteil('wie_erwartet', einheiten)),
    zeitraum: {
      z: 'woche' as const, von: '2026-08-31', bis: '2026-09-06', bisAbgeschlossen,
      gemessenKwh: 249.7, erwartetKwh: 262.2, gesamt, sonnenTage: 7, abgeregelteTage: 0, einheiten,
      eimer: 'tag' as const,
      saeulen: [{ start: '2026-08-31', kwh: [20, 10, 3] }, { start: '2026-09-06', kwh: [15, null, 2] }],
    },
  });

  it('Kopf, Zeilen, Säulen und der Satz „seit Mittwoch“', () => {
    const m = solarKarte(zeitraum('weniger', [
      einheit('Dach Scheune', 0.98, 'wie_erwartet', { gemessenKwh: 152.3, erwartetKwh: 155 }),
      einheit('Dach Wohnhaus', 0.98, 'wie_erwartet', { gemessenKwh: 74.6, erwartetKwh: 76 }),
      einheit('Carport', 0.74, 'weniger', { gemessenKwh: 22.8, erwartetKwh: 31, wenigerSeit: '2026-09-02' }),
    ]))!;
    expect(m.sub).toBe(`249,7${NB}kWh · erwartet 262${NB}kWh`);
    expect(m.zeilen[2]).toEqual({ id: 'Carport', name: 'Carport', erwartet: `erwartet 31${NB}kWh`, wert: `22,8${NB}kWh`, prozent: `74${NB}%`, warn: true });
    expect(m.saeulen.map((s) => [s.kopf, s.summe])).toEqual([['Mo., 31.08.', 33], ['So., 06.09.', 17]]);
    expect(m.satz).toBe('Carport liefert seit Mittwoch weniger als erwartet.');
  });

  it('alles gut, Tag ohne Satz, heute offen', () => {
    const e = [einheit('A', 1, 'wie_erwartet'), einheit('B', 1, 'wie_erwartet'), einheit('C', 1, 'wie_erwartet')];
    expect(solarKarte(zeitraum('wie_erwartet', e))!.satz).toBe('Alle 3 liefern wie erwartet.');
    expect(solarKarte(zeitraum(null, e))!.satz).toBeNull();
    expect(solarKarte(zeitraum(null, e, null))!.satz).toBe('Der Vergleich beginnt mit dem ersten abgeschlossenen Tag.');
  });

  it('nennt Einheiten ohne gemessenes Gerät', () => {
    const c = { ...zeitraum('wie_erwartet', [einheit('A', 1, 'wie_erwartet'), einheit('B', 1, 'wie_erwartet')]), ohneGeraet: ['Dach Ost'] };
    expect(solarKarte(c)!.hinweis).toBe('Ohne gemessenes Gerät, nicht verglichen: Dach Ost.');
  });

  it('ohne Zeitraum oder ohne PV keine Karte', () => {
    expect(solarKarte(check(urteil('wie_erwartet', [])))).toBeNull();
  });
});

describe('Wörter für Tage', () => {
  it('innerhalb der Woche der Wochentag, sonst das Datum', () => {
    expect(seitKurz('2026-11-03', '2026-11-08')).toBe('seit Di.');
    expect(seitKurz('2026-10-20', '2026-11-08')).toBe('seit 20.10.');
    expect(seitLang('2026-11-04', '2026-11-08')).toBe('seit Mittwoch');
    expect(seitLang('2026-10-20', '2026-11-08')).toBe('seit dem 20.10.');
    expect(aufzaehlung(['A', 'B', 'C'])).toBe('A, B und C');
  });
});

describe('Speicher-Bilanz (§6.5)', () => {
  const basis: SpeicherBilanz = {
    zustand: 'normal', von: '2026-10-14', bis: '2026-11-12', fensterTage: 30, tageMitDaten: 30,
    hineinKwh: 212.2, herausKwh: 193.4, ausgleichKwh: 0, wirkungsgrad: 0.9114, verlustKwh: 18.8,
    vollzyklen: 19.34, vollzyklenSeitBeginn: 412.4, kapazitaetKwh: 10, vergleichMin: 0.904, vergleichMax: 0.921,
    vergleichMonate: 12, satz: 'unauffaellig', gesundheit: null,
    monate: [{ monat: '2026-10', hineinKwh: 220, herausKwh: 200, wirkungsgrad: 0.91, vollzyklen: 20 }],
  };

  it('normal: drei Zahlen und der Satz gegen die 12 Monate', () => {
    const m = speicherBilanz(basis)!;
    expect(m.titel).toBe('Speicher-Bilanz · 30 Tage');
    expect(m.zellen).toEqual([
      { titel: 'Wirkungsgrad', wert: `91${NB}%`, sub: `212${NB}kWh hinein, 193${NB}kWh heraus` },
      { titel: 'Vollzyklen', wert: '19', sub: 'seit Beginn 412' },
      { titel: 'Verlust', wert: `19${NB}kWh`, sub: 'Wärme und Eigenbedarf' },
    ]);
    expect(m.satz).toEqual({ text: `Unauffällig – wie in den letzten 12 Monaten (90–92${NB}%).`, ton: 'ok' });
    expect(m.monate[0]).toEqual({ monat: 'Okt. 2026', wirkungsgrad: `91${NB}%`, vollzyklen: '20', verlust: `20${NB}kWh` });
  });

  it('niedriger: kein Urteil, nur der Vergleich', () => {
    expect(speicherBilanz({ ...basis, wirkungsgrad: 0.78, satz: 'niedriger' })!.satz).toEqual({
      text: `Niedriger als in den letzten 12 Monaten (90–92${NB}%).`, ton: 'warn',
    });
  });

  it('wenig geladen: Striche und der Satz ab 5 Vollzyklen', () => {
    const m = speicherBilanz({ ...basis, zustand: 'wenig', hineinKwh: 14, wirkungsgrad: null, verlustKwh: null, vollzyklen: 1, satz: null })!;
    expect(m.zellen[0]).toEqual({ titel: 'Wirkungsgrad', wert: '—', sub: `erst 14${NB}kWh geladen` });
    expect(m.satz!.text).toBe('Noch zu wenig geladen für eine Bilanz – ab etwa 5 Vollzyklen.');
  });

  it('ohne Kapazität: 90 Tage, ohne Vollzyklen', () => {
    const m = speicherBilanz({ ...basis, kapazitaetKwh: null, vollzyklen: null, vollzyklenSeitBeginn: null, fensterTage: 90 })!;
    expect(m.titel).toBe('Speicher-Bilanz · 90 Tage');
    expect(m.zellen.map((z) => z.titel)).toEqual(['Wirkungsgrad', 'Verlust']);
  });

  it('ohne Daten keine Karte', () => {
    expect(speicherBilanz({ ...basis, zustand: 'ohne_daten' })).toBeNull();
    expect(speicherBilanz(null)).toBeNull();
  });

  // Auftrag »Gesundheit des Speichers«: Zustände des freigegebenen Konzepts, »Größe prüfen« laut Entscheid.
  describe('Gesundheit', () => {
    const heute = new Date('2026-09-29T09:00:00Z');
    const g: SpeicherGesundheit = {
      zustand: 'sicher', anteil: 0.9165, kwh: 59.57, nennKwh: 65, plusMinus: 1, zyklen: 24, stand: '2026-09-28',
      springt: false, vergleich: null, vorJahr: false, stabilSeit: '2026-06', vomGeraet: 0.97,
      verlauf: [{ monat: '2026-07', anteil: null }, { monat: '2026-08', anteil: 0.92 }],
    };
    const modell = (aender: Partial<SpeicherGesundheit>) =>
      speicherGesundheit({ ...basis, gesundheit: { ...g, ...aender } }, heute)!;

    it('ziemlich sicher: Prozent, kWh, Band und seit wann stabil', () => {
      const m = modell({});
      expect(m.zahl).toEqual({ vor: '', wert: '92', einheit: '%', neben: `59,6${NB}kWh von 65${NB}kWh` });
      expect(m.balken).toMatchObject({ art: 'sicher', fuell: 92, band: { links: 91, breite: 2 } });
      expect(m.sub).toBe(`Ziemlich sicher: ±1${NB}%, aus 24 Vollzyklen`);
      expect(m.satz).toEqual({ text: 'Stabil seit Juni 2026.', ton: 'ok' });
      expect(m.stand).toBeNull();
      expect(m.verlauf!.vomGeraet).toBe(`Der Speicher selbst meldet 97${NB}%.`);
    });

    it('noch unsicher und starker Abfall', () => {
      const u = modell({ zustand: 'unsicher', springt: true, plusMinus: 8 });
      expect(u.zahl!.vor).toBe('etwa');
      expect(u.sub).toBe(`Noch unsicher: ±8${NB}%, aus 24 Vollzyklen`);
      expect(u.satz!.text).toBe('Der Ladestand dieses Speichers springt. VoltPilot misst weiter.');
      const a = modell({ zustand: 'abfall', anteil: 0.79, vergleich: 0.93, vorJahr: true });
      expect(a.satz).toEqual({
        text: `Deutlich weniger als vor einem Jahr (93${NB}%). Lassen Sie den Speicher von Ihrem Installateur prüfen.`,
        ton: 'warn',
      });
      expect(a.balken!.art).toBe('abfall');
    });

    it('über 100 %: nur die kWh und »Größe prüfen«, ohne Prozent und Verlauf', () => {
      const m = modell({ zustand: 'pruefen', anteil: null, kwh: 11.44, nennKwh: 10 });
      expect(m.zahl).toEqual({ vor: '', wert: '11,4', einheit: 'kWh', neben: 'gemessen nutzbar' });
      expect(m.satz).toEqual({ text: `Größe prüfen: eingetragen sind 10${NB}kWh.`, ton: 'warn' });
      expect([m.balken, m.sub, m.verlauf]).toEqual([null, null, null]);
    });

    it('zu wenig geladen, alte Werte, nichts zu messen', () => {
      const w = modell({ zustand: 'wenig', anteil: null, kwh: null, plusMinus: null, zyklen: 3, vomGeraet: null, verlauf: [] });
      expect(w.leer).toBe('Noch zu wenig geladen für einen Messwert.');
      expect(w.sub).toBe('3 von etwa 10 Vollzyklen gesammelt');
      expect(w.balken!.fuell).toBe(30);
      expect(w.verlauf).toBeNull();
      expect(modell({ zustand: 'wenig', kwh: null, anteil: null, stand: null }).leer).toBe('Seit über 90 Tagen keine Messwerte.');
      expect(modell({ stand: '2026-08-20' }).stand).toBe('Letzte Messwerte am 20. August 2026.');
      expect(speicherGesundheit(basis, heute)).toBeNull();
    });
  });
});
