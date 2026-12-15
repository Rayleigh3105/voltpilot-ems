import { describe, expect, it } from 'vitest';
import { healthBadge, healthChecklist, zustandView } from './health';
import {
  lageAnsage, lageBild, lageErklaerung, lageStreifen, lageZeile, restText, verlaufRest, verlaufStand, type LageBild,
} from './lage';
import { erzeugerNachschub, LIVE_MS, liveMoment } from './liveWerte';
import { kopfChip } from './liveDetail';
import { ENGELHARDT, HAUS, LAGEN, lageBeispiel, type LagenFall } from './test/lagenFixtures';

const JETZT = new Date(HAUS.jetzt);
const glatt = (t: string | null | undefined) => t?.replace(/[  ]/g, ' ') ?? null;

function bild(fall: LagenFall, anlage = HAUS): LageBild | null {
  return lageBild(lageBeispiel(anlage, fall), fall === 'keine_verbindung' ? anlage.jetzt : null);
}
/** Messzeit der gespeicherten Werte in dieser Lage. */
const gespeichert = (fall: LagenFall) => (fall === 'aktuell' || fall === 'keine_verbindung' ? lageBeispiel(HAUS, 'aktuell').standBis : HAUS.standBis);

describe('die sechs Lagen (Konzept §4.1)', () => {
  // Je Lage: was Abzeichen, Streifen, Chip, Listenzeile und Verlauf sagen. Ein Baustein, der hier etwas anderes
  // behauptet als die anderen, ist der Fehler, den die eine Lage behebt.
  const soll: Record<LagenFall, {
    abzeichen: [string, string];
    streifen: string | null;
    chip: string | null;
    zeile: string | null;
    verlauf: string | null;
  }> = {
    aktuell: { abzeichen: ['ok', 'Alles in Ordnung'], streifen: null, chip: 'Live', zeile: null, verlauf: null },
    holt_auf: {
      abzeichen: ['nachlieferung', 'Liefert Werte nach'],
      streifen: 'Ihre Anlage liefert Werte nach – bis 09:15 Uhr sind sie da.',
      chip: 'Stand gerade eben',
      zeile: 'liefert Werte nach · bis 09:15 Uhr',
      verlauf: 'der Rest wird nachgeliefert, noch etwa 8 Minuten',
    },
    werte_fehlen: {
      abzeichen: ['warnung', 'Werte fehlen'],
      streifen: 'Ihre Box ist verbunden, bekommt aber seit 09:15 Uhr keine Werte vom Wechselrichter.',
      chip: null,
      zeile: 'Werte fehlen seit 09:15 Uhr',
      verlauf: 'Werte fehlen seit 09:15 Uhr',
    },
    box_nicht_verbunden: {
      abzeichen: ['warnung', 'Box nicht verbunden'],
      streifen: 'Ihre Box ist seit 09:16 Uhr nicht verbunden.',
      chip: null,
      zeile: 'Box seit 09:16 Uhr nicht verbunden',
      verlauf: 'Box seit 09:16 Uhr nicht verbunden',
    },
    stoerung_voltpilot: {
      abzeichen: ['warnung', 'Störung bei VoltPilot'],
      streifen: 'Bei VoltPilot ist gerade eine Störung. Ihre Anlage läuft weiter.',
      chip: null,
      zeile: 'Störung bei VoltPilot · Stand 09:15 Uhr',
      verlauf: 'Störung bei VoltPilot, der Rest wird danach nachgeliefert',
    },
    keine_verbindung: {
      abzeichen: ['warnung', 'Keine Verbindung'],
      streifen: 'Keine Verbindung zu VoltPilot. Sie sehen den Stand von 12:30 Uhr.',
      chip: 'Stand 12:30 Uhr',
      zeile: 'keine Verbindung zu VoltPilot',
      verlauf: 'keine Verbindung zu VoltPilot',
    },
  };

  for (const fall of LAGEN) {
    it(`${fall}: überall dieselbe Aussage`, () => {
      const b = bild(fall);
      const s = soll[fall];
      // Die Geräteliste sagt in jeder Lage „verbunden“ bzw. „still“ - die Lage geht vor.
      const online = fall === 'box_nicht_verbunden' || fall === 'stoerung_voltpilot' ? 0 : 1;
      const badge = healthBadge({ devices: { deviceCount: 1, onlineCount: online, waitingCount: 0 }, lage: lageAnsage(b, JETZT) });
      expect([badge.state, badge.label]).toEqual(s.abzeichen);
      expect(glatt(lageStreifen(b, JETZT)?.titel)).toBe(s.streifen);
      const moment = liveMoment(gespeichert(fall), b, JETZT);
      const chip = kopfChip(b, moment, fall === 'aktuell' ? 'live' : 'stale', gespeichert(fall), JETZT);
      if (fall === 'aktuell') expect(chip?.tone).toBe('ok');
      else expect(glatt(chip?.label)).toBe(s.chip);
      expect(glatt(lageZeile(b, JETZT))).toBe(s.zeile);
      const rest = verlaufRest(b, JETZT, false, '2026-11-07T23:00:00.000Z');
      expect(glatt(rest && [rest.text, rest.zusatz].filter(Boolean).join(', '))).toBe(s.verlauf);
    });
  }

  it('„Box meldet sich nicht“ steht in keiner anderen Lage, auch nicht wenn die Geräteliste es nahelegt', () => {
    for (const fall of LAGEN) {
      if (fall === 'aktuell') continue;
      const lage = lageAnsage(bild(fall), JETZT);
      const items = healthChecklist({
        deviceCount: 1, onlineCount: 0, waitingCount: 0, hasPlanToday: true, hasAnyPlan: true, controlState: null,
        batteryWithoutDevice: false, batteryLinked: false, lage,
      });
      const text = JSON.stringify([items, zustandView(items, lage)]);
      expect(text).not.toMatch(/meldet sich nicht|melden sich nicht/);
    }
  });

  it('holt auf ist keine Warnung: die Zustandszeile ist blau und nennt das Gerät verbunden', () => {
    const lage = lageAnsage(bild('holt_auf'), JETZT);
    const items = healthChecklist({
      deviceCount: 1, onlineCount: 1, waitingCount: 0, hasPlanToday: true, hasAnyPlan: true, controlState: null,
      batteryWithoutDevice: false, batteryLinked: false, lage,
    });
    expect(zustandView(items, lage)?.line).toBe('Liefert Werte nach — Gerät ist verbunden.');
  });

  it('jede Lage hat eine Erklärung, keine verspricht Vollständigkeit', () => {
    for (const fall of ['holt_auf', 'werte_fehlen', 'box_nicht_verbunden', 'stoerung_voltpilot'] as const) {
      const blatt = lageErklaerung(bild(fall), JETZT)!;
      expect(blatt.zeilen.length).toBeGreaterThan(0);
      expect(JSON.stringify([blatt, lageStreifen(bild(fall), JETZT)])).not.toMatch(/nichts (geht|ging) verloren|vollständig|alle Werte kommen/i);
    }
    // Ohne Verbindung hilft kein Blatt, nur ein neuer Versuch.
    expect(lageErklaerung(bild('keine_verbindung'), JETZT)).toBeNull();
    expect(lageStreifen(bild('keine_verbindung'), JETZT)?.aktion.art).toBe('neu_versuchen');
  });

  it('eine unbekannte oder fehlende Lage ist keine Aussage', () => {
    expect(lageBild(null)).toBeNull();
    expect(lageBild({ ...lageBeispiel(HAUS, 'aktuell'), zustand: 'neu' as never })).toBeNull();
  });
});

describe('holt auf', () => {
  it('nennt eine gemessene Restzeit mit „etwa“ und lässt sie sonst weg', () => {
    const ohne = lageBild({ ...lageBeispiel(HAUS, 'holt_auf'), restMinuten: null });
    expect(glatt(lageStreifen(bild('holt_auf'), JETZT)?.text)).toBe(
      'Was gerade passiert, sehen Sie unten live. Verlauf und Tagessummen sind in etwa 8 Minuten wieder aktuell.',
    );
    expect(lageStreifen(ohne, JETZT)?.text).toContain('Verlauf und Tagessummen folgen.');
    expect(JSON.stringify(lageStreifen(ohne, JETZT))).not.toContain('etwa');
    expect(glatt(restText(1))).toBe('etwa 1 Minute');
    expect(glatt(restText(125))).toBe('etwa 2 Stunden');
  });

  it('verspricht keine Live-Werte, wenn der Herzschlag keine trägt', () => {
    const ohne = lageBild({ ...lageBeispiel(HAUS, 'holt_auf'), jetzt: null });
    expect(lageStreifen(ohne, JETZT)?.text).not.toContain('live');
  });

  it('der Balken läuft von der ersten fehlenden Messzeit bis jetzt', () => {
    expect(lageStreifen(bild('holt_auf'), JETZT)?.fortschritt).toEqual({ von: '07:10', bis: '12:30', prozent: 39 });
  });

  it('danach: kein Streifen mehr, aber der Verlauf folgt noch', () => {
    const nachlauf = lageBild({ ...lageBeispiel(HAUS, 'aktuell'), verlaufBis: '2026-11-07T11:15:00.000Z', restMinuten: 6 });
    expect(lageStreifen(nachlauf, JETZT)).toBeNull();
    expect(lageAnsage(nachlauf, JETZT)).toBeNull();
    expect(verlaufStand(nachlauf)).toMatchObject({ bis: new Date('2026-11-07T11:15:00.000Z'), folgt: true });
    expect(verlaufStand(bild('aktuell'))).toBeNull();
  });

  it('ein Zeitraum, der vor der offenen Zeit endet, bekommt keinen Hinweis', () => {
    expect(verlaufRest(bild('holt_auf'), JETZT, false, '2026-11-06T23:00:00.000Z')).toBeNull();
    expect(glatt(verlaufRest(bild('holt_auf'), JETZT, true, null)?.zusatz)).toBe('noch etwa 8 Min.');
  });

  it('fehlende Werte sind nicht „unterwegs“: der Verlauf behält dort seine Lücke', () => {
    expect(verlaufStand(bild('werte_fehlen'))?.folgt).toBe(false);
    expect(verlaufStand(bild('box_nicht_verbunden'))?.folgt).toBe(false);
    expect(verlaufStand(bild('stoerung_voltpilot'))?.folgt).toBe(true);
  });
});

describe('„Live“ nur neben echten Live-Werten (E2 = A)', () => {
  const b = bild('holt_auf', ENGELHARDT);
  const um0933 = new Date(ENGELHARDT.jetzt);

  it('Engelhardt, 12.12.2026, 09:33: die Werte kommen aus dem Herzschlag, nicht aus der Uhr des Browsers', () => {
    const m = liveMoment(ENGELHARDT.standBis, b, um0933)!;
    expect(m).toMatchObject({ live: true, gespeichert: ENGELHARDT.standBis });
    expect(m.herzschlag?.pvKw).toBe(59.7);
    expect(um0933.getTime() - Date.parse(m.ts)).toBeLessThanOrEqual(LIVE_MS);
  });

  it('ohne Werte im Herzschlag bleibt der alte Stand, ohne „Live“', () => {
    const leer = lageBild({ ...b!.lage!, jetzt: { ts: b!.lage!.jetzt!.ts, pvKw: null, loadKw: null, gridKw: null, battKw: null, socPct: 50 } });
    expect(liveMoment(ENGELHARDT.standBis, leer, um0933)).toEqual({
      live: false, ts: ENGELHARDT.standBis, herzschlag: null, gespeichert: ENGELHARDT.standBis,
    });
  });

  it('ein Herzschlag von gestern macht nichts live', () => {
    const alt = lageBild({ ...b!.lage!, jetzt: { ...b!.lage!.jetzt!, ts: '2026-12-12T08:30:00.000Z' } });
    expect(liveMoment(ENGELHARDT.standBis, alt, um0933)).toMatchObject({ live: false, ts: '2026-12-12T08:30:00.000Z' });
  });

  it('ohne Verbindung ist auch ein Wert von vor Sekunden nicht mehr „Live“', () => {
    const frisch = new Date(um0933.getTime() - 5_000).toISOString();
    expect(liveMoment(frisch, bild('keine_verbindung', ENGELHARDT), um0933)).toMatchObject({ live: false, ts: frisch });
    expect(liveMoment(frisch, bild('aktuell', ENGELHARDT), um0933)?.live).toBe(true);
  });

  it('frische gespeicherte Werte gehen vor', () => {
    const frisch = new Date(um0933.getTime() - 5_000).toISOString();
    expect(liveMoment(frisch, b, um0933)).toEqual({ live: true, ts: frisch, herzschlag: null, gespeichert: frisch });
  });

  it('die Steuerung gilt nur als unterwegs, wenn jemand belegt, dass ihre Werte existieren', () => {
    const m = liveMoment(ENGELHARDT.standBis, b, um0933);
    expect(erzeugerNachschub(b, false, m).grund).toBe('unterwegs');
    expect(erzeugerNachschub(bild('werte_fehlen', ENGELHARDT), true, null).grund).toBe('offen');
    // Ruhige Lage, alte Werte der Steuerung: nur die Meldung der Box, dass sie liest, entlastet sie.
    expect(erzeugerNachschub(bild('aktuell'), true, null).grund).toBe('unterwegs');
    expect(erzeugerNachschub(bild('aktuell'), false, null).grund).toBeNull();
  });
});
