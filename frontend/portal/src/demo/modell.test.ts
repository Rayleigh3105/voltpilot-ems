import { afterEach, describe, expect, it, vi } from 'vitest';
import { ladeArt, ladeWahl, lage, tagesgang } from './modell';
import { plusTage } from './zeit';
import { ALLE_ANLAGEN } from './welten';

// Absicht (Bauplan der Demo: die erfundenen Zahlen passen zum Portal): ein Betrieb mit Lastspitzenziel hält es, und
// sein Speicher lädt nicht in den teuren Abendstunden aus dem Netz.
describe('Tagesgang der Demo mit Lastspitzenziel', () => {
  const betriebe = ALLE_ANLAGEN.filter((a) => a.zielKw != null);
  const januarUndJuli = ['01', '07'].flatMap((monat) => Array.from({ length: 31 }, (_, i) => `2027-${monat}-${String(i + 1).padStart(2, '0')}`));

  it('bleibt beim Netzbezug unter dem Ziel und lädt abends nicht aus dem Netz', () => {
    expect(betriebe.length).toBeGreaterThan(0);
    for (const a of betriebe) {
      for (const tag of januarUndJuli) {
        expect(tagesgang(a, tag).some((w) => w.battKw < 0)).toBe(true);
        tagesgang(a, tag).forEach((w, viertel) => {
          expect(w.gridKw).toBeLessThanOrEqual(a.zielKw!);
          const stunde = viertel / 4;
          if (stunde >= 17 && stunde < 22) expect(w.battKw > 0 && w.battKw > w.pvKw).toBe(false);
        });
      }
    }
  });
});

// Absicht (ebenso): der Ladestand läuft über Mitternacht weiter, geladener Strom verschwindet nicht.
describe('Speicher der Demo', () => {
  it('beginnt einen Tag, wo der vorige endet', () => {
    const mitSpeicher = ALLE_ANLAGEN.filter((a) => a.akkuKwh);
    expect(mitSpeicher.length).toBeGreaterThan(0);
    for (const a of mitSpeicher) {
      for (let i = 0; i < 365; i++) {
        const tag = plusTage('2027-01-01', i);
        const gestern = tagesgang(a, plusTage(tag, -1))[95].socPct!;
        const erste = tagesgang(a, tag)[0];
        const schritt = (Math.abs(erste.battKw) * 26) / a.akkuKwh;
        expect(Math.abs(erste.socPct! - gestern)).toBeLessThanOrEqual(schritt + 1);
      }
    }
  });
});

// Absicht (Bauplan: Besucher dürfen die Schalter probieren): jede Wahl tut, was das Portal neben ihr zusagt.
describe('Womit der Ladepark der Demo lädt', () => {
  const werk = ALLE_ANLAGEN.find((a) => a.id === 'demo-kupferlohe')!;
  const um = (uhr: string, tag = '2027-01-01') => vi.setSystemTime(new Date(`${tag}T${uhr}:00+01:00`));
  afterEach(() => { ladeArt.clear(); ladeWahl.clear(); vi.useRealTimers(); });

  it('Sonne + Minimum lädt auch im Dunkeln mit dem Minimum, Nur Sonne gar nicht', () => {
    vi.useFakeTimers();
    um('19:00');
    ladeArt.set(werk.id, { quelle: 'ueberschuss', herkunft: 'policy', ueberschussModus: 'mindestleistung', mindestleistungKw: 4.2 });
    expect(lage(werk).ladenKw).toBe(4.2);
    ladeArt.set(werk.id, { quelle: 'ueberschuss', herkunft: 'policy', ueberschussModus: 'pausieren' });
    expect(lage(werk).ladenKw).toBe(0);
  });

  it('Günstig lädt voll, genau solange der Bezugspreis unter der Grenze liegt', () => {
    vi.useFakeTimers();
    um('19:00');
    const bezugCt = lage(werk).preisEurMwh / 10 + 17;
    ladeArt.set(werk.id, { quelle: 'guenstig', herkunft: 'policy', preisgrenzeCtKwh: bezugCt + 0.1 });
    expect(lage(werk).ladenKw).toBe(werk.wallboxKw);
    ladeArt.set(werk.id, { quelle: 'guenstig', herkunft: 'policy', preisgrenzeCtKwh: bezugCt - 0.1 });
    expect(lage(werk).ladenKw).toBe(0);
  });

  it.each(['voll', 'guenstig'] as const)('hält das Ziel auch beim Laden am Wintermittag (%s)', (wahl) => {
    vi.useFakeTimers();
    um('14:00', '2027-01-04');
    if (wahl === 'voll') ladeWahl.set(werk.id, wahl);
    else ladeArt.set(werk.id, { quelle: wahl, herkunft: 'policy', preisgrenzeCtKwh: 100 });
    expect(lage(werk).ladenKw).toBe(werk.wallboxKw);
    expect(lage(werk).gridKw).toBeLessThanOrEqual(werk.zielKw!);
  });

  it.each(['pause', 'ueberschuss'] as const)('speist an einem Sommerabend nicht aus dem Speicher ins Netz (%s)', (wahl) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-07-05T18:30:00+02:00'));
    expect(lage(werk).battKw).toBeLessThan(0);
    if (wahl === 'pause') ladeWahl.set(werk.id, wahl);
    else ladeArt.set(werk.id, { quelle: wahl, herkunft: 'policy', ueberschussModus: 'pausieren' });
    expect(lage(werk).ladenKw).toBe(0);
    expect(lage(werk).gridKw).toBeGreaterThanOrEqual(0);
  });
});
