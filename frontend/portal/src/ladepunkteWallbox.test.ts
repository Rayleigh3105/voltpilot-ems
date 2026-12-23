// Absicht: VOE-261 (Wallbox-Zustände im Portal) - „Nicht verbunden“ mit Ursache, Anschlussfrage aus der
// Nennleistung, „Wartet auf Sonne“, Technik-Zeile nur bei gesteuerter Wallbox, Befund für „Zustand der Anlage“.
import { describe, expect, it } from 'vitest';
import type { Device } from './api';
import { boxSchweigt } from './steuerung/WallboxZustand';
import {
  anschlussRumpf,
  anschlussText,
  anschlussVorschlag,
  ladepunktSperre,
  technikWort,
  wallboxAnbindung,
  wallboxBefunde,
  wartetAufSonne,
  type ChargePoint,
} from './ladepunkte';

const JETZT = Date.parse('2026-10-02T12:00:00+02:00');

const cp = (over: Partial<ChargePoint> = {}): ChargePoint => ({
  deviceId: 'box-1',
  chargePointId: 'DE-HOF-0001',
  label: 'Hof Nord',
  priority: false,
  connected: false,
  ready: false,
  connectors: [],
  ...over,
});

describe('wallboxAnbindung · die Ursache steht in fester Reihenfolge', () => {
  it('verbunden: keine Ursache, kein Satz', () => {
    const a = wallboxAnbindung(cp({ connected: true }), null, JETZT);
    expect(a).toMatchObject({ verbunden: true, ursache: null, satz: '', klopft: null });
  });

  it('Box schweigt gewinnt vor einer anklopfenden Kennung', () => {
    const a = wallboxAnbindung(
      cp({ rejected: [{ id: 'DE-HOF-0002', firstSeen: '2026-10-02T09:00:00Z', lastSeen: '2026-10-02T09:30:00Z', attempts: 4 }] }),
      true,
      JETZT,
    );
    expect(a.ursache).toBe('box_offline');
  });

  it('eine anklopfende Kennung wird genannt, die jüngste zuerst', () => {
    const a = wallboxAnbindung(
      cp({
        rejected: [
          { id: 'ALT-1', firstSeen: '2026-10-01T08:00:00Z', lastSeen: '2026-10-01T08:10:00Z', attempts: 2 },
          { id: 'DE-HOF-0002', firstSeen: '2026-10-02T09:00:00Z', lastSeen: '2026-10-02T09:30:00Z', attempts: 4 },
        ],
      }),
      false,
      JETZT,
    );
    expect(a.ursache).toBe('klopft_an');
    expect(a.klopft?.id).toBe('DE-HOF-0002');
    expect(a.satz).toBe('Unter der Kennung DE-HOF-0002 meldet sich eine Wallbox. Ist es diese?');
  });

  it('nach einem Box-Tausch ohne neuen Kontakt sagt der Satz „noch nicht gefunden“', () => {
    const a = wallboxAnbindung(
      cp({ lastContactAt: '2026-09-27T16:40:00Z', boxSwapAt: '2026-09-30T10:00:00Z', rejected: [] }),
      false,
      JETZT,
    );
    expect(a.ursache).toBe('box_tausch');
    expect(a.satz).toContain('noch nicht gefunden');
    expect(a.seitText).toMatch(/^seit /);
  });

  it('nie gemeldet ist eine eigene Ursache und erfindet kein Datum', () => {
    const a = wallboxAnbindung(cp({ rejected: [] }), false, JETZT);
    expect(a.ursache).toBe('nie_gemeldet');
    expect(a.seit).toBeNull();
    expect(a.seitText).toBeNull();
  });

  it('unbekannte Box (null) heißt nie „Box offline“; unbekannte Liste der Kennungen (null) heißt nie „keine klopft an“', () => {
    const a = wallboxAnbindung(cp({ lastContactAt: '2026-09-27T16:40:00Z', rejected: null }), null, JETZT);
    expect(a.ursache).toBe('zuvor_gesehen');
    expect(a.klopft).toBeNull();
  });
});

describe('ladepunktSperre · fehlende Verdrahtung', () => {
  it('Verbunden, Maschinenwort verdrahtung_fehlt: eigener Zustand, nicht „keine Grenzen“', () => {
    const s = ladepunktSperre(cp({ connected: true, ready: false, noteCode: 'verdrahtung_fehlt' }), null, JETZT);
    expect(s?.kind).toBe('verdrahtung_fehlt');
  });

  it('eine Box ohne noteCode bleibt bei keine_grenzen - das Wort wird nie aus dem Satz erraten', () => {
    const s = ladepunktSperre(cp({ connected: true, ready: false, note: 'Anschluss fehlt' }), null, JETZT);
    expect(s?.kind).not.toBe('verdrahtung_fehlt');
  });
});

describe('anschlussVorschlag · die eine Frage ist aus der Nennleistung vorbelegt', () => {
  it.each([
    [3.7, 1, 16],
    [7.4, 1, 32],
    [11, 3, 16],
    [22, 3, 32],
  ])('%s kW → %s Phasen, %s A', (kw, phasen, ampere) => {
    expect(anschlussVorschlag(kw)).toEqual({ phasen, ampere });
  });

  it('eine ungewöhnliche Nennleistung bekommt keinen geratenen Vorschlag', () => {
    expect(anschlussVorschlag(9.2)).toBeNull();
    expect(anschlussVorschlag(null)).toBeNull();
  });

  it('Text und PUT-Rumpf: 3 Phasen · 16 A → Phasen 1-3, 230 V, 16 A', () => {
    const a = anschlussVorschlag(11)!;
    expect(anschlussText(a)).toBe('3 Phasen · 16 A');
    expect(anschlussRumpf(a)).toEqual({ phases: [1, 2, 3], voltageV: 230, maxCurrentA: 16 });
  });
});

describe('wartetAufSonne', () => {
  const con = { reason: 'kein_ueberschuss', needKw: 4.1, charging: false, status: 'Preparing' };

  it('nennt Überschuss und Startschwelle, sobald ein Auto steckt', () => {
    expect(wartetAufSonne({ connected: true }, con, { surplusTotalKw: 1.2, surplusKw: 0 })).toEqual({ uebrigKw: 1.2, startKw: 4.1 });
  });

  it('ohne gemeldete Schwelle steht nichts - fehlend ist keine Null', () => {
    expect(wartetAufSonne({ connected: true }, { ...con, needKw: null }, null)).toBeNull();
  });

  it('nicht verbunden: nie „wartet auf Sonne“', () => {
    expect(wartetAufSonne({ connected: false }, con, null)).toBeNull();
  });

  it('kein Auto (Available): kein Warten', () => {
    expect(wartetAufSonne({ connected: true }, { ...con, status: 'Available' }, null)).toBeNull();
  });
});

describe('technikWort', () => {
  it('„Verbunden und gesteuert“ nur mit angenommenen Grenzen', () => {
    expect(technikWort(cp({ connected: true, ready: true }), { controlEnabled: true })).toBe('Verbunden und gesteuert');
  });

  it('verbunden ohne Grenzen heißt „noch nicht gesteuert“', () => {
    expect(technikWort(cp({ connected: true, ready: false, noteCode: 'verdrahtung_fehlt' }), { controlEnabled: true })).toBe(
      'Verbunden · noch nicht gesteuert',
    );
  });

  it('nicht verbunden nennt die Kennung', () => {
    expect(technikWort(cp(), null)).toBe('Kennung DE-HOF-0001 · nicht verbunden');
  });
});

describe('wallboxBefunde · Zustand der Anlage', () => {
  it('eine früher gesehene, jetzt stumme Wallbox ist eine Warnung mit „seit“; eine nie gemeldete nur ein Hinweis', () => {
    const b = wallboxBefunde(
      {
        chargers: [
          cp({ lastContactAt: '2026-09-27T16:40:00Z' }),
          cp({ chargePointId: 'DE-GARAGE-0002', label: 'Garage' }),
          cp({ chargePointId: 'DE-OK-0003', label: 'Carport', connected: true, ready: true }),
        ],
        budget: null,
        budgets: [],
      },
      JETZT,
    );
    expect(b.map((x) => [x.name, x.state])).toEqual([
      ['Hof Nord', 'warn'],
      ['Garage', 'off'],
    ]);
    expect(b[0].detail).toMatch(/^nicht verbunden seit /);
    expect(b[1].detail).toBe('noch nie gemeldet');
  });
});

describe('boxSchweigt · unbekannt ist nicht offline', () => {
  const box = (lastSeenAt: string | null) => ({ id: 'box-1', lastSeenAt }) as unknown as Device;
  it('nie gesendet → unbekannt, vor Stunden gesendet → schweigt, eben gesendet → spricht', () => {
    expect(boxSchweigt(box(null), JETZT)).toBeNull();
    expect(boxSchweigt(box('2026-10-02T07:00:00Z'), JETZT)).toBe(true);
    expect(boxSchweigt(box('2026-10-02T09:59:30Z'), JETZT)).toBe(false);
    expect(boxSchweigt(null, JETZT)).toBeNull();
  });
});
