/**
 * Phasenschutz am Hausanschluss: das Portal sagt je Phase nur, was die Box belegt hat
 * (Nutzerwunsch: den Anschluss beim Laden je Phase schützen und es dem Kunden zeigen).
 * Die Blöcke sind die des Vertrags `docs/contracts/status-phase-protection-vectors.json`,
 * in die Feldnamen der API übersetzt.
 */
import { describe, expect, it } from 'vitest';
import vectors from '../../../docs/contracts/status-phase-protection-vectors.json';
import {
  aktiveSicherung,
  boxZuAlt,
  kuerzung,
  netzanschlussSatz,
  nurSumme,
  spitze,
  zuordnung,
  zustand,
  type Phasenschutz,
  type PhasenschutzStatus,
} from './phasenschutz';

const JETZT = new Date('2027-01-02T18:40:00+01:00');
const AN = { phaseProtection: true, mainFuseA: 35 };

function block(name: string): PhasenschutzStatus {
  const b = vectors.cases.find((c) => c.name === name)!.block as Record<string, unknown>;
  return {
    state: b.state, fuseA: b.fuse_a, reversedPhases: b.reversed_phases, gridA: b.grid_a, houseA: b.house_a, carA: b.car_a,
    freeA: b.free_a, stage: b.stage, limitingPhase: b.limiting_phase, assignments: b.assignments,
  } as PhasenschutzStatus;
}

function stand(status: PhasenschutzStatus | null, reportedAt = JETZT.toISOString()): Phasenschutz {
  return {
    peak30d: { days: 30, importA: [40, 18, 20] },
    boxes: status ? [{ deviceId: 'd', reportedAt, status }] : [],
  };
}

const kochfeld = stand(block('cooktop-on-l1'));
const EIN_AUTO = [{ kw: 4.8, ratedKw: 11 }];

describe('der Satz beim Kürzen', () => {
  it('nennt die volle Phase und was das Auto statt der Nennleistung lädt', () => {
    expect(kuerzung(kochfeld, AN, EIN_AUTO, JETZT)?.satz).toBe('Phase L1 ist fast voll. Ihr Auto lädt mit 4,8 statt 11 kW.');
  });

  it('erfindet keine Zahl: ohne Messung nur „langsamer“, ohne Nennleistung kein „statt“', () => {
    expect(kuerzung(kochfeld, AN, [{ kw: null, ratedKw: 11 }], JETZT)?.satz)
      .toBe('Phase L1 ist fast voll. Ihr Auto lädt langsamer.');
    expect(kuerzung(kochfeld, AN, [{ kw: 4.8, ratedKw: null }], JETZT)?.satz)
      .toBe('Phase L1 ist fast voll. Ihr Auto lädt mit 4,8 kW.');
    expect(kuerzung(kochfeld, AN, [{ kw: 0, ratedKw: 11 }], JETZT)?.satz)
      .toBe('Phase L1 ist fast voll. Ihr Auto wartet, bis wieder Strom frei ist.');
  });

  it('schweigt ohne eingeschalteten Schutz, ohne Auto, ohne bremsende Phase und bei alter Meldung', () => {
    expect(kuerzung(kochfeld, { phaseProtection: false, mainFuseA: 35 }, EIN_AUTO, JETZT)).toBeNull();
    expect(kuerzung(kochfeld, AN, [], JETZT)).toBeNull();
    expect(kuerzung(stand({ ...block('cooktop-on-l1'), limitingPhase: null }), AN, EIN_AUTO, JETZT)).toBeNull();
    expect(kuerzung(stand({ ...block('cooktop-on-l1'), stage: 'sicherheitswert' }), AN, EIN_AUTO, JETZT)).toBeNull();
    const alt = new Date(JETZT.getTime() - 6 * 60_000).toISOString();
    expect(kuerzung(stand(block('cooktop-on-l1'), alt), AN, EIN_AUTO, JETZT)).toBeNull();
  });
});

describe('was über die Sicherung versprochen wird', () => {
  it('nur bei aktivem Schutz', () => {
    expect(netzanschlussSatz(aktiveSicherung(kochfeld, AN, JETZT), 22)).toEqual({
      titel: 'Hauptsicherung 35 A je Phase', satz: 'Laden wird gekürzt, bevor eine Phase voll ist',
    });
  });

  it.each(['clamp-reversed', 'meter-gives-the-sum-only', 'switched-off-only-the-day-peak'])(
    'sonst nur die Summe (%s)',
    (fall) => {
      expect(netzanschlussSatz(aktiveSicherung(stand(block(fall)), AN, JETZT), 22)).toEqual({
        titel: 'Netzanschluss 22 kW', satz: 'Laden wird gekürzt, bevor 22 kW überschritten sind',
      });
    },
  );
});

describe('der Zustand unter der Hauptsicherung', () => {
  const text = (ps: Phasenschutz) => zustand(ps, 'Shelly Pro 3EM', JETZT).text;

  it('folgt der Meldung der Box', () => {
    expect(text(kochfeld)).toBe('Der Schutz ist aktiv. Shelly Pro 3EM misst jede Phase.');
    expect(text(stand(block('clamp-reversed')))).toBe('Klemme an L2 sitzt verkehrt herum.');
    expect(text(stand(block('meter-gives-the-sum-only'))))
      .toBe('Ihr Zähler misst nur die Summe. Einzelne Phasen schützt VoltPilot nicht.');
    expect(text(stand(null))).toBe('Wird beim nächsten Laden geprüft.');
  });

  it('kennt eine Anlage ohne Werte je Phase, auch bevor der Schalter je an war', () => {
    expect(nurSumme({ peak30d: { days: 0, importA: [null, null, null] }, boxes: [] })).toBe(true);
    expect(nurSumme(stand(block('switched-off-only-the-day-peak')))).toBe(false);
  });

  // Nutzerwunsch: eine ältere Box soll nicht als Zähler ohne Phasen dastehen.
  it('schreibt fehlende Werte der älteren Box zu, nicht dem Zähler', () => {
    const nichts: Phasenschutz = { peak30d: { days: 0, importA: [null, null, null] }, boxes: [] };
    expect(boxZuAlt(nichts, false)).toBe(true);
    expect(boxZuAlt(nichts, null)).toBe(true);
    expect(boxZuAlt(nichts, true)).toBe(false);
    // Die Docker-Box meldet `nur_summe`, ohne je eine Phase zu lesen.
    expect(boxZuAlt(stand(block('meter-gives-the-sum-only')), false)).toBe(true);
    expect(boxZuAlt(stand(block('meter-gives-the-sum-only')), true)).toBe(false);
    // Nach einem Tausch zählen die Messtage der früheren Box nicht für die jetzige.
    expect(boxZuAlt(stand(null), false)).toBe(true);
    // Werte je Phase beweisen die Box, auch wenn ihre Fähigkeiten nicht geladen sind.
    expect(boxZuAlt(stand(block('switched-off-only-the-day-peak')), null)).toBe(false);
  });
});

describe('Spitze und Zuordnung', () => {
  it('nennt die höchste Phase und nur so viele Tage, wie gemessen sind', () => {
    expect(spitze(kochfeld)).toEqual({ davor: 'Höchster Strom der letzten 30 Tage', wert: 'L1 mit 40 A' });
    expect(spitze({ peak30d: { days: 3, importA: [null, 18.4, 12] }, boxes: [] }))
      .toEqual({ davor: 'Höchster Strom an 3 gemessenen Tagen', wert: 'L2 mit 18 A' });
  });

  it('nennt je Ladepunkt die erkannten Hausphasen', () => {
    expect(zuordnung(kochfeld, 'WB#1', JETZT)).toBe('Am Haus auf L1, L2 und L3');
    expect(zuordnung(kochfeld, 'WB#2', JETZT)).toBeNull();
  });
});
