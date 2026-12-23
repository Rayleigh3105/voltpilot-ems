import { describe, expect, it } from 'vitest';
import type { AnlagenCheck, AnlagenCheckVergleichEinheit, AnlagenCheckZelle } from './api';
import { auffaelligster, nachSchlechtesterQuote, stufeVon, vergleichModell, zellenText } from './wrVergleich';

const NB = '\u00a0';
const SITE = '5a1d0000-0000-4000-8000-000000000001';

/** Vierzehn Tage bis Sonntag, 14.06.2026, so wie `AnlagenCheckService.vergleich` sie liefert. */
function tage(zelle: (k: number, tag: string) => Partial<AnlagenCheckZelle> = () => ({})): AnlagenCheckZelle[] {
  return Array.from({ length: 14 }, (_, k) => {
    const tag = new Date(Date.UTC(2026, 5, 1 + k)).toISOString().slice(0, 10);
    return { tag, art: 'wert', gemessenKwh: 48, erwartetKwh: 50, ...zelle(k, tag) };
  });
}

function einheit(name: string, extra: Partial<AnlagenCheckVergleichEinheit> = {}): AnlagenCheckVergleichEinheit {
  return { id: name, name, komponente: `komp-${name}`, verhaeltnis: 0.96, zustand: 'wie_erwartet', wenigerSeit: null, tage: tage(), ...extra };
}

function check(einheiten: AnlagenCheckVergleichEinheit[]): AnlagenCheck {
  return {
    pv: true,
    modus: 'einheiten',
    kachel: { gesamt: 'wie_erwartet', von: '2026-06-08', bis: '2026-06-14', fensterTage: 7, sonnenTage: 7, abgeregelteTage: 0, einheiten: [] },
    zeitraum: null,
    ohneGeraet: [],
    vergleich: { von: '2026-06-01', bis: '2026-06-14', einheiten },
  };
}

describe('Stufen der Farbe (Vorschaubild VOE-280: ab 95, 88-95, 75-88, unter 75 %)', () => {
  it.each([
    [1.2, 'ab95'],
    [0.95, 'ab95'],
    [0.9499, 'von88'],
    [0.88, 'von88'],
    [0.8799, 'von75'],
    [0.75, 'von75'],
    [0.7499, 'unter75'],
    [0, 'unter75'],
  ])('%s -> %s', (anteil, stufe) => {
    expect(stufeVon(anteil)).toBe(stufe);
  });
});

describe('Modell der Karte', () => {
  it('gibt es erst ab drei Wechselrichtern und nur mit PV', () => {
    expect(vergleichModell(check([einheit('A'), einheit('B')]), SITE)).toBeNull();
    expect(vergleichModell(check([einheit('A'), einheit('B'), einheit('C')]), SITE)).not.toBeNull();
    expect(vergleichModell({ ...check([einheit('A'), einheit('B'), einheit('C')]), pv: false }, SITE)).toBeNull();
    expect(vergleichModell({ ...check([einheit('A'), einheit('B'), einheit('C')]), vergleich: null }, SITE)).toBeNull();
    expect(vergleichModell(null, SITE)).toBeNull();
  });

  it('färbt nach gemessen ÷ erwartet, schraffiert Abgeregeltes, lässt Lücken leer', () => {
    const m = vergleichModell(
      check([
        einheit('WR 01'),
        einheit('WR 02', {
          tage: tage((k) =>
            k === 3 ? { art: 'abgeregelt', gemessenKwh: 30 } : k === 5 ? { art: 'luecke', gemessenKwh: null } : k === 13 ? { gemessenKwh: 30 } : k === 12 ? { gemessenKwh: 44 } : {},
          ),
        }),
        einheit('WR 03'),
      ]),
      SITE,
    )!;
    const z = m.zeilen[1].zellen;
    expect(z[0]).toMatchObject({ art: 'wert', stufe: 'ab95' }); // 48 / 50 = 96 %
    expect(z[3]).toMatchObject({ art: 'abgeregelt', stufe: null }); // 60 %, aber nie eingefärbt
    expect(z[5]).toMatchObject({ art: 'luecke', stufe: null }); // unbekannt ist keine Null
    expect(z[12].stufe).toBe('von88'); // 88 %
    expect(z[13].stufe).toBe('unter75'); // 30 ÷ 50 = 60 %
  });

  it('die Zeile nennt die Quote des Servers, ohne Urteil nichts', () => {
    const m = vergleichModell(
      check([einheit('A', { verhaeltnis: 0.874 }), einheit('B', { verhaeltnis: null, zustand: 'offen' }), einheit('C')]),
      SITE,
    )!;
    expect(m.zeilen.map((z) => z.quote)).toEqual([`87${NB}%`, null, `96${NB}%`]);
  });

  it('die Achse trägt an jeder zweiten Spalte den Tag im Monat, der letzte Tag immer', () => {
    const m = vergleichModell(check([einheit('A'), einheit('B'), einheit('C')]), SITE)!;
    expect(m.achse).toHaveLength(14);
    expect(m.achse[13].marke).toBe('14');
    expect(m.achse[12].marke).toBeNull();
    expect(m.achse[11].marke).toBe('12');
    expect(m.achse[1].marke).toBe('02');
  });
});

describe('Antippen: kWh gemessen und erwartet', () => {
  const z = (extra: Partial<AnlagenCheckZelle>): AnlagenCheckZelle => ({ tag: '2026-06-12', art: 'wert', gemessenKwh: 41.6, erwartetKwh: 50, ...extra });
  it('Wert: Tag, beide kWh gerundet auf ganze und der Anteil', () => {
    expect(zellenText('WR 07', '2026-06-12', z({}))).toBe(`WR 07 · Fr. 12.06. · gemessen 42${NB}kWh, erwartet 50${NB}kWh (83${NB}%)`);
  });
  it('abgeregelt: nicht bewertet, die Zahlen stehen trotzdem da', () => {
    expect(zellenText('WR 07', '2026-06-12', z({ art: 'abgeregelt' }))).toBe(`WR 07 · Fr. 12.06. · abgeregelt, nicht bewertet · gemessen 42${NB}kWh, erwartet 50${NB}kWh`);
  });
  it('Lücke: sagt, was fehlt, und schreibt nie 0', () => {
    expect(zellenText('WR 07', '2026-06-12', z({ art: 'luecke', gemessenKwh: null }))).toBe(`WR 07 · Fr. 12.06. · keine Messwerte, kein Vergleich · gemessen unbekannt, erwartet 50${NB}kWh`);
    expect(zellenText('WR 07', '2026-06-12', z({ art: 'luecke', erwartetKwh: null }))).toContain('keine Erwartung');
  });
});

describe('Der auffälligste Wechselrichter', () => {
  const alle = (extra: AnlagenCheckVergleichEinheit[]) => ({ von: '2026-06-01', bis: '2026-06-14', einheiten: [einheit('WR 01'), ...extra] });

  it('der mit dem niedrigsten Anteil, mit Seit-Tag und Link auf seine Komponente', () => {
    const a = auffaelligster(
      alle([
        einheit('WR 03', { zustand: 'weniger', verhaeltnis: 0.9, wenigerSeit: '2026-06-13' }),
        einheit('WR 07', { zustand: 'weniger', verhaeltnis: 0.87, wenigerSeit: '2026-06-09' }),
      ]),
      SITE,
    )!;
    expect(a.satz).toBe('WR 07 liefert seit 09.06. weniger als die anderen.');
    expect(a.name).toBe('WR 07');
    expect(a.href).toBe(`#/anlage/${SITE}/modell?komponente=komp-WR%2007`);
  });

  it('ein schweigender geht vor, mit dem ersten Tag ohne Messwert', () => {
    const a = auffaelligster(
      alle([
        einheit('WR 03', { zustand: 'weniger', verhaeltnis: 0.5 }),
        einheit('WR 05', { zustand: 'fehlt', verhaeltnis: null, tage: tage((k) => (k >= 11 ? { art: 'luecke', gemessenKwh: null } : {})) }),
      ]),
      SITE,
    )!;
    expect(a.satz).toBe('WR 05 meldet seit 12.06. keine Werte.');
  });

  it('nichts auffällig: kein Satz mit Link, auch wenn die Farben schwanken', () => {
    expect(auffaelligster(alle([einheit('WR 02', { tage: tage((k) => (k === 13 ? { gemessenKwh: 30 } : {})) })]), SITE)).toBeNull();
  });

  it('ohne einzelne Messreihe führt der Link auf das Modell der Anlage', () => {
    const a = auffaelligster(alle([einheit('WR 04', { zustand: 'weniger', verhaeltnis: 0.8, komponente: null })]), SITE)!;
    expect(a.href).toBe(`#/anlage/${SITE}/modell`);
  });
});

describe('Übersicht: schlechteste Erwartungsquote zuerst', () => {
  const anlagen = [
    { id: 'a', name: 'Anger' },
    { id: 'b', name: 'Birke' },
    { id: 'c', name: 'Carport' },
    { id: 'd', name: 'Dorf' },
  ];
  it('aufsteigend nach Quote; ohne Quote hinten in der bisherigen Reihenfolge', () => {
    const q = [
      { siteId: 'a', quote: 0.97, gesamt: 'wie_erwartet' as const },
      { siteId: 'b', quote: null, gesamt: 'zu_wenig_sonne' as const },
      { siteId: 'c', quote: 0.83, gesamt: 'weniger' as const },
    ];
    expect(nachSchlechtesterQuote(anlagen, q).map((a) => a.id)).toEqual(['c', 'a', 'b', 'd']);
  });
  it('eine Quote von 0 ist die schlechteste, keine fehlende', () => {
    const q = [
      { siteId: 'a', quote: 0.5, gesamt: 'weniger' as const },
      { siteId: 'd', quote: 0, gesamt: 'weniger' as const },
    ];
    expect(nachSchlechtesterQuote(anlagen, q).map((a) => a.id)).toEqual(['d', 'a', 'b', 'c']);
  });
});
