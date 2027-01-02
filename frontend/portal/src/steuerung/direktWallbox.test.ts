import { describe, expect, it } from 'vitest';
import type { EntityHistoryBucket } from '../api';
import { istDirektWallbox, wallboxWerte } from './direktWallbox';

// VOE-620: eine Wallbox ohne OCPP zeigt nur, was die Box gerade liest - unbekannt ist keine Null.
const JETZT = Date.parse('2027-01-02T12:00:00Z');
const eimer = (vorMin: number, last: number): EntityHistoryBucket[] =>
  [{ start: new Date(JETZT - vorMin * 60_000).toISOString(), avg: last, min: last, max: last, last, n: 15 }];

describe('wallboxWerte', () => {
  it('liest Auto, Leistung und Zähler aus den letzten Messwerten', () => {
    expect(wallboxWerte({ charge_state: eimer(10, 3), plug_state: eimer(10, 2), power_kw: eimer(10, 7.4), energy_kwh: eimer(10, 1284) }, JETZT))
      .toEqual({ auto: 'laedt', kw: 7.4, zaehlerKwh: 1284 });
    expect(wallboxWerte({ charge_state: eimer(0, 1), plug_state: eimer(0, 0) }, JETZT).auto).toBe('frei');
    expect(wallboxWerte({ charge_state: eimer(0, 2), plug_state: eimer(0, 2) }, JETZT).auto).toBe('angesteckt');
  });

  it('nennt veraltete Werte unbekannt statt sie als jetzt zu zeigen', () => {
    expect(wallboxWerte({ charge_state: eimer(60, 3), power_kw: eimer(60, 7.4) }, JETZT))
      .toEqual({ auto: null, kw: null, zaehlerKwh: null });
  });

  it('gilt nur für direkt gelesene Wallboxen, nicht für OCPP', () => {
    expect(istDirektWallbox({ entityType: 'wallbox', communication: 'modbus_profil' })).toBe(true);
    expect(istDirektWallbox({ entityType: 'wallbox', communication: 'goe_http_api' })).toBe(true);
    expect(istDirektWallbox({ entityType: 'ev-charger', communication: null })).toBe(false);
  });
});
