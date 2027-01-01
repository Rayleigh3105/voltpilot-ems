import { describe, expect, it } from 'vitest';
import { anlageEnergie, anlageKurve, anlageTyp } from './anlageEnergie';
import type { AnlagenZeile } from './portfolioCockpit';
import type { History, HistoryBucket } from './api';

function bucket(start: string, pvKwh: number | null, loadKwh: number | null): HistoryBucket {
  return {
    start,
    pvKwh,
    loadKwh,
    gridImportKwh: null,
    gridExportKwh: null,
    batteryChargeKwh: null,
    batteryDischargeKwh: null,
    socMinPct: null,
    socMaxPct: null,
    socLastPct: null,
    priceEurMwh: null,
    costEur: null,
  };
}

function hist(buckets: HistoryBucket[]): History {
  return {
    range: 'day',
    from: '',
    to: '',
    bucketMinutes: 15,
    buckets,
    totals: {} as History['totals'],
    protocol: [],
    plan: [],
  };
}

function zeile(over: Partial<AnlagenZeile> = {}): AnlagenZeile {
  return {
    id: 'a1',
    name: 'Halle 1',
    unterzeile: null,
    speicherOhneGeraet: false,
    pvJetztKw: null,
    erzeugungKwh: null,
    verbrauchKwh: null,
    ladestandPct: null,
    ladestandWort: null,
    ladestandStand: null,
    netz: null,
    heuteEur: null,
    heuteGrund: null,
    zustand: { wort: 'Online', alter: null, ton: 'ok' },
    ...over,
  };
}

describe('anlageTyp', () => {
  it('benennt ohne Steuerung die Betriebsart "reine Messung" und haengt die Rollen an', () => {
    expect(anlageTyp({ pv: 0, storage: 0 })).toBe('reine Messung');
    expect(anlageTyp({ pv: 2, storage: 0 })).toBe('reine Messung · PV');
    expect(anlageTyp({ pv: 0, storage: 1 })).toBe('reine Messung · Speicher');
    expect(anlageTyp({ pv: 1, storage: 1 })).toBe('reine Messung · PV + Speicher');
  });

  it('nennt eine gesteuerte Anlage "steuert", nie "reine Messung"', () => {
    expect(anlageTyp({ pv: 0, storage: 0, steuert: true })).toBe('steuert');
    expect(anlageTyp({ pv: 2, storage: 0, steuert: true })).toBe('steuert · PV');
    expect(anlageTyp({ pv: 1, storage: 1, steuert: true })).toBe('steuert · PV + Speicher');
  });
});

describe('anlageEnergie', () => {
  it('reine Messung: nur Verbrauch heute und Netz jetzt', () => {
    const m = anlageEnergie(zeile({ verbrauchKwh: 54800, netz: { richtung: 'bezug', kw: 4.5 } }), {
      pv: 0,
      storage: 0,
    });
    expect(m.typ).toBe('reine Messung');
    expect(m.stats.map((s) => s.label)).toEqual(['Verbrauch', 'Netz']);
    expect(m.stats[0]).toMatchObject({ rolle: 'load', wert: '54.800', einheit: 'kWh', zeit: 'heute' });
    expect(m.stats[1]).toMatchObject({ rolle: 'grid', label: 'Netz', wert: 'Bezug 4,5', einheit: 'kW', zeit: 'jetzt' });
  });

  it('PV + Speicher: vier Angaben in Rollen-Farben', () => {
    const m = anlageEnergie(
      zeile({
        verbrauchKwh: 142300,
        erzeugungKwh: 31500,
        netz: { richtung: 'bezug', kw: 4.3 },
        ladestandPct: 64,
        ladestandWort: 'lädt',
      }),
      { pv: 1, storage: 1 },
    );
    // Ohne Steuerungs-Signal ist die Betriebsart „reine Messung"; die Rollen stehen dahinter.
    expect(m.typ).toBe('reine Messung · PV + Speicher');
    expect(m.stats.map((s) => s.rolle)).toEqual(['load', 'pv', 'grid', 'batt']);
    expect(m.stats[1]).toMatchObject({ label: 'Erzeugung', wert: '31.500', einheit: 'kWh' });
    expect(m.stats[3]).toMatchObject({ label: 'Speicher', wert: '64', einheit: '%', zeit: 'lädt' });
  });

  it('reine Messung bleibt reine Messung trotz PV-/Speicher-Telemetrie (Rolle ist die Wahrheit)', () => {
    // Die Demo publiziert reinen Messanlagen dasselbe PV-/Speicher-Profil; die
    // Karte folgt den ROLLEN, nicht der (womöglich simulierten) Live-Zahl —
    // sonst erschiene eine reine Messanlage fälschlich als „PV + Speicher".
    const m = anlageEnergie(
      zeile({
        verbrauchKwh: 4280,
        erzeugungKwh: 33994,
        ladestandPct: 98,
        pvJetztKw: 6.1,
        netz: { richtung: 'einspeisung', kw: 5.3 },
      }),
      { pv: 0, storage: 0 },
    );
    expect(m.typ).toBe('reine Messung');
    expect(m.stats.map((s) => s.label)).toEqual(['Verbrauch', 'Netz']);
    expect(m.stats.some((s) => s.rolle === 'pv' || s.rolle === 'batt')).toBe(false);
  });

  it('fehlender Wert steht als „–", nie als 0', () => {
    const m = anlageEnergie(zeile({ verbrauchKwh: null, netz: null }), { pv: 0, storage: 0 });
    expect(m.stats[0]).toMatchObject({ wert: '–', leer: true });
    expect(m.stats[1]).toMatchObject({ wert: '–', leer: true });
  });

  it('gemessene 0 bleibt 0 (nicht „–")', () => {
    const m = anlageEnergie(zeile({ erzeugungKwh: 0 }), { pv: 1, storage: 0 });
    const erz = m.stats.find((s) => s.label === 'Erzeugung');
    expect(erz?.wert).toBe('0');
    expect(erz?.leer).toBeUndefined();
  });

  it('veralteter Ladestand ist datiert und gedämpft, nicht „jetzt"', () => {
    const m = anlageEnergie(zeile({ ladestandPct: 6, ladestandStand: 'am 12.08.' }), { pv: 0, storage: 1 });
    const sp = m.stats.find((s) => s.label === 'Speicher');
    expect(sp).toMatchObject({ wert: '6', einheit: '%', zeit: 'am 12.08.', dim: true });
  });

  it('Netz: einheitliches Label „Netz", Richtung im Wert; Einspeisung und ausgeglichen', () => {
    expect(
      anlageEnergie(zeile({ netz: { richtung: 'einspeisung', kw: 2.1 } }), { pv: 1, storage: 0 }).stats.find(
        (s) => s.rolle === 'grid',
      ),
    ).toMatchObject({ label: 'Netz', wert: 'Einspeisung 2,1', einheit: 'kW' });
    expect(
      anlageEnergie(zeile({ netz: { richtung: 'ausgeglichen', kw: 0 } }), { pv: 0, storage: 0 }).stats.find(
        (s) => s.rolle === 'grid',
      ),
    ).toMatchObject({ label: 'Netz', wert: 'ausgeglichen', einheit: '' });
  });

  it('reicht den „noch nicht zugeordnet"-Zustand durch', () => {
    expect(anlageEnergie(zeile(), { pv: 0, storage: 0 }, true).nichtZugeordnet).toBe(true);
    expect(anlageEnergie(zeile(), { pv: 0, storage: 0 }).nichtZugeordnet).toBe(false);
  });

  it('reicht die Kurve durch (null als Vorgabe)', () => {
    expect(anlageEnergie(zeile(), { pv: 0, storage: 0 }).kurve).toBeNull();
    const k = anlageKurve(hist([bucket('2026-10-05T09:00:00+02:00', 1, 0.5)]), new Date('2026-10-05T09:30:00+02:00'));
    expect(anlageEnergie(zeile(), { pv: 1, storage: 0 }, false, k).kurve).toBe(k);
  });
});

describe('anlageKurve', () => {
  const now = new Date('2026-10-05T09:30:00+02:00');
  it('baut PV und Verbrauch je Viertelstunde (kWh × 4 = kW)', () => {
    const k = anlageKurve(hist([bucket('2026-10-05T09:00:00+02:00', 1, 0.5)]), now);
    expect(k).not.toBeNull();
    // 1 kWh je Viertelstunde × 4 = 4 kW; 0,5 × 4 = 2 kW — an irgendeiner Viertelstunde (TZ-unabhängig geprüft).
    expect(k!.pv.some((v) => v === 4)).toBe(true);
    expect(k!.load.some((v) => v === 2)).toBe(true);
  });
  it('fehlende Werte bleiben Lücken (null), keine 0', () => {
    const k = anlageKurve(hist([bucket('2026-10-05T09:00:00+02:00', null, 0.25)]), now);
    expect(k).not.toBeNull();
    expect(k!.pv.every((v) => v == null)).toBe(true);
    expect(k!.load.some((v) => v === 1)).toBe(true);
  });
  it('null ohne Historie oder Buckets', () => {
    expect(anlageKurve(null, now)).toBeNull();
    expect(anlageKurve(hist([]), now)).toBeNull();
  });
});

// Ziel „Übersicht rechnet Anlagen mit nur einem Netz-Zähler richtig mit“: die Anlagen-Karten von Unternehmen und
// Standort zeigen dieselbe Einspeisung wie die Übersicht. So liefert die Historie eine Anlage mit nur diesem Zähler.
describe('nur der Netz-Zähler misst', () => {
  const now = new Date(2026, 9, 5, 12, 0);
  const um = (viertel: number) => new Date(2026, 9, 5, 10, viertel * 15).toISOString();
  const zaehler = (viertel: number, gridExportKwh: number | null): HistoryBucket => ({
    ...bucket(um(viertel), null, null),
    gridExportKwh,
  });
  const boeig = hist([zaehler(0, 1012.25), zaehler(1, null), zaehler(2, 934.75)]);

  it('Kurve in kW mit Lücke, die Energie des Tages statt „Erzeugung –“', () => {
    const k = anlageKurve(boeig, now, true)!;
    expect(k.einspeisung!.reihe.slice(40, 43)).toEqual([4049, null, 3739]);
    const stats = anlageEnergie(zeile(), { pv: 1, storage: 0 }, false, k).stats;
    expect(stats.map((s) => s.label)).toEqual(['Verbrauch', 'Einspeisung', 'Netz']);
    expect(stats[1]).toEqual({ rolle: 'grid', label: 'Einspeisung', wert: '1.947', einheit: 'kWh', zeit: 'heute' });
  });

  it('auch ohne PV-Rolle (Windrad), und eine Flaute ist „0“, keine Lücke', () => {
    const k = anlageKurve(hist([zaehler(0, 0)]), now, true)!;
    expect(anlageEnergie(zeile(), { pv: 0, storage: 0 }, false, k).stats[1].wert).toBe('0');
  });

  it('ohne die Regel bleibt die Karte wie vorher: keine Einspeisung aus denselben Werten', () => {
    expect(anlageKurve(boeig, now)).toBeNull();
    expect(anlageKurve(hist([zaehler(0, null)]), now, true)).toBeNull();
  });
});
