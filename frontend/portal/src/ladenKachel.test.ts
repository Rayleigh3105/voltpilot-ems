import { describe, expect, it } from 'vitest';
import type { ChargePoint, ChargingBudget, SiteCharging } from './ladepunkte';
import { flussKnoten, ladeFlussKnoten, ladenKachel, VOLLE_ZEILEN } from './ladenKachel';

function saeule(over: Partial<ChargePoint> & { chargePointId: string }): ChargePoint {
  return {
    deviceId: 'd1',
    chargePointId: over.chargePointId,
    label: over.label ?? null,
    priority: false,
    connected: over.connected ?? true,
    ready: over.ready ?? true,
    note: over.note ?? null,
    lastSeen: over.lastSeen ?? '2026-08-28T09:41:00Z',
    entityId: null,
    reportedAt: '2026-08-28T09:41:00Z',
    connection: over.connection ?? null,
    connectors: over.connectors ?? [],
  };
}

const BUDGET: ChargingBudget = {
  deviceId: 'd1',
  enabled: true,
  controlEnabled: true,
  gridLimitKw: 32,
  effLimitKw: 32,
  marginPct: 10,
  minPowerKw: 4.2,
  budgetKw: 22,
  allocatedKw: 22,
  measuredKw: 11,
  siteLoadKw: 12.2,
  siteGridKw: 12.2,
  budgetMode: 'gemessen',
  budgetNote: 'Das Budget folgt der Messung am Netzanschluss.',
  budgetBlind: false,
  connectorCount: 1,
};

const laedt = (id: string, kw: number | null, label?: string) =>
  saeule({
    chargePointId: id,
    label: label ?? id,
    connectors: [{
      connectorId: 1, status: 'Charging', charging: true, powerKw: kw,
      sessionSince: '2026-08-28T12:10:00Z',
    }],
  });

function k(chargers: ChargePoint[], budget: ChargingBudget | null = null) {
  return ladenKachel({ charging: { budget, chargers } as SiteCharging })!;
}

describe('ladenKachel · der Kopf sagt die Lage', () => {
  it('eine einzelne Ladung nennt ihre Leistung und ihre Geschichte', () => {
    const v = k([laedt('GARAGE-1', 11, 'Wallbox Garage')]);
    expect(v.kopf).toBe('Lädt · 11,0 kW');
    expect(v.unterzeile).toBe('Auto eingesteckt · seit 14:10');
    expect(v.ladenKw).toBe(11);
    expect(v.zeilen).toHaveLength(1);
  });

  it('mehrere Säulen zählen - und die Unterzeile sagt, was die anderen tun', () => {
    const v = k([
      laedt('P1', 11, 'Stellplatz 1'),
      laedt('P2', 11, 'Stellplatz 2'),
      saeule({ chargePointId: 'P3', label: 'Stellplatz 3', connectors: [{
        connectorId: 1, status: 'SuspendedEVSE', charging: true, allocatedKw: 0,
        reasonText: 'Budget vergeben' }] }),
      saeule({ chargePointId: 'P4', label: 'Stellplatz 4', connectors: [{
        connectorId: 1, status: 'Available', charging: false }] }),
    ]);
    expect(v.kopf).toBe('2 von 4 laden · 22,0 kW');
    expect(v.unterzeile).toBe('1 wartet · 1 frei');
    expect(v.ladend).toBe(2);
  });

  it('ohne Auto wird kein Auto behauptet', () => {
    const v = k([saeule({ chargePointId: 'P1', connectors: [{
      connectorId: 1, status: 'Available', charging: false }] })]);
    expect(v.kopf).toBe('Kein Auto eingesteckt');
    expect(v.ladenKw).toBeNull();
  });

  it('ein eingestecktes, aber wartendes Auto ist NICHT „kein Auto"', () => {
    const v = k([saeule({ chargePointId: 'P1', connectors: [{
      connectorId: 1, status: 'SuspendedEVSE', charging: true, allocatedKw: 0,
      reasonText: 'kein Überschuss (Ihre Priorität: Nur Sonnenstrom)' }] })]);
    expect(v.kopf).toBe('Eingesteckt · lädt gerade nicht');
    expect(v.zeilen[0].word).toBe('Eingesteckt · wartet');
    // Der Satz der Box reist unverändert mit.
    expect(v.zeilen[0].note).toBe('kein Überschuss (Ihre Priorität: Nur Sonnenstrom)');
  });

  it('lädt ohne Messwert: der Kopf SAGT die Lücke, statt sie zu füllen', () => {
    const v = k([laedt('GARAGE-1', null, 'Wallbox')]);
    expect(v.kopf).toBe('Lädt · Leistung nicht messbar');
    expect(v.ladenKw).toBeNull();
    expect(v.zeilen[0].kw).toBeNull();
  });

  it('sind ALLE Säulen getrennt, gibt es keine Aussage über Autos', () => {
    const v = k([
      saeule({ chargePointId: 'P1', connected: false, lastSeen: '2026-08-28T06:50:00Z',
        connectors: [{ connectorId: 1, status: 'Charging', charging: true, powerKw: 11 }] }),
      saeule({ chargePointId: 'P2', connected: false, lastSeen: '2026-08-28T06:50:00Z',
        connectors: [{ connectorId: 1, status: 'Available', charging: false }] }),
    ]);
    expect(v.kopf).toBe('Wallboxen nicht verbunden');
    expect(v.unterzeile).toBe('2 nicht verbunden');
    // …und ihre gemeldete Leistung wird NICHT als aktuell ausgegeben.
    expect(v.ladenKw).toBeNull();
    expect(v.zeilen.every((z) => z.kw == null)).toBe(true);
  });

  it('ohne Ladepunkt gibt es die Kachel gar nicht', () => {
    expect(ladenKachel({ charging: { budget: BUDGET, chargers: [] } })).toBeNull();
    expect(ladenKachel({ charging: null })).toBeNull();
  });
});

describe('ladenKachel · E6 · die Kachel ist keine Liste', () => {
  const viele = (n: number, ladend: number) =>
    Array.from({ length: n }, (_, i) =>
      i < ladend
        ? laedt(`P${i}`, 11, `Stellplatz ${i}`)
        : saeule({ chargePointId: `P${i}`, label: `Stellplatz ${i}`, connectors: [{
            connectorId: 1, status: 'Available', charging: false }] }));

  it(`bis ${VOLLE_ZEILEN} Zeilen steht jede voll da`, () => {
    const v = k(viele(VOLLE_ZEILEN, 2));
    expect(v.zeilen).toHaveLength(VOLLE_ZEILEN);
    expect(v.ruhendText).toBeNull();
  });

  it('ab der siebten bleiben die AKTIVEN voll und die Ruhenden kollabieren', () => {
    const v = k(viele(12, 6));
    expect(v.zeilen).toHaveLength(6);
    expect(v.zeilen.every((z) => z.word === 'Lädt')).toBe(true);
    expect(v.ruhendText).toBe('6 weitere laden gerade nicht');
    // Der Kopf zählt weiterhin ALLE - kollabiert heisst zusammengefasst.
    expect(v.kopf).toBe('6 von 12 laden · 66,0 kW');
  });

  it('sortiert Aktive zuerst nach Leistung, Getrennte zuletzt', () => {
    const v = k([
      saeule({ chargePointId: 'A', label: 'Getrennt', connected: false,
        connectors: [{ connectorId: 1, status: 'Available', charging: false }] }),
      saeule({ chargePointId: 'B', label: 'Frei', connectors: [{
        connectorId: 1, status: 'Available', charging: false }] }),
      laedt('C', 7, 'Sieben'),
      laedt('D', 11, 'Elf'),
      saeule({ chargePointId: 'E', label: 'Wartet', connectors: [{
        connectorId: 1, status: 'SuspendedEVSE', charging: true, allocatedKw: 0 }] }),
    ]);
    expect(v.zeilen.map((z) => z.label)).toEqual(['Elf', 'Sieben', 'Wartet', 'Frei', 'Getrennt']);
  });
});

describe('ladenKachel · die Fusszeile IST das Netzanschluss-Band', () => {
  it('trägt das Band, sobald ein Budget gemeldet ist', () => {
    const v = k([laedt('P1', 11)], BUDGET);
    expect(v.band).not.toBeNull();
    expect(v.band!.headline).not.toBeNull();
    expect(v.band!.sourceLine).toBe('Das Budget folgt der Messung am Netzanschluss.');
  });

  it('ohne gemeldetes Budget gibt es KEINE Fusszeile - nie eine erfundene 0', () => {
    const v = k([laedt('P1', 11)]);
    expect(v.band).toBeNull();
  });
});

describe('ladenKachel · Sprünge und Namen', () => {
  it('verlinkt Kopf und Zeilen nur, wenn es ein Ziel gibt', () => {
    const ohne = k([laedt('P1', 11)]);
    expect(ohne.href).toBeNull();
    expect(ohne.zeilen[0].href).toBeNull();

    const mit = ladenKachel({
      charging: { budget: null, chargers: [laedt('P1', 11, 'Wallbox')] },
      links: { uebersicht: () => '#/anlage/s/ladevorgaenge', charger: (id) => `#/g/${id}` },
    })!;
    expect(mit.href).toBe('#/anlage/s/ladevorgaenge');
    expect(mit.zeilen[0].href).toBe('#/g/P1');
  });

  it('nennt den Stecker nur, wo es mehrere gibt', () => {
    const eins = k([laedt('P1', 11, 'Wallbox Garage')]);
    expect(eins.zeilen[0].label).toBe('Wallbox Garage');
    const zwei = k([saeule({ chargePointId: 'P1', label: 'Doppel', connectors: [
      { connectorId: 1, status: 'Charging', charging: true, powerKw: 11 },
      { connectorId: 2, status: 'Available', charging: false },
    ] })]);
    expect(zwei.zeilen.map((z) => z.label)).toEqual(['Doppel · Stecker A', 'Doppel · Stecker B']);
  });

  it('eine Säule ohne gemeldeten Stecker behauptet kein „kein Auto"', () => {
    const v = k([saeule({ chargePointId: 'NEU', label: 'Neue Säule', connectors: [] })]);
    expect(v.zeilen[0].word).toBe('Noch kein Stecker gemeldet');
    expect(v.kopf).toBe('Kein Auto eingesteckt');
  });
});

describe('flussKnoten · der Knoten „Laden" des Energieflusses (Konzept §6)', () => {
  const frei = (id: string) =>
    saeule({
      chargePointId: id,
      connectors: [{ connectorId: 1, status: 'Available', charging: false, powerKw: null }],
    });
  const steckt = (id: string) =>
    saeule({
      chargePointId: id,
      connectors: [{ connectorId: 1, status: 'SuspendedEV', charging: false, powerKw: null }],
    });
  const getrennt = (id: string) =>
    saeule({
      chargePointId: id, connected: false,
      connectors: [{ connectorId: 1, status: 'Available', charging: false, powerKw: null }],
    });

  it('⚠ leitet aus DERSELBEN Kachel-Sicht ab - Diagramm und Kachel behaupten nie Verschiedenes', () => {
    const view = k([laedt('CP1', 11)]);
    const n = flussKnoten(view)!;
    expect(n.kw).toBe(view.ladenKw);
    expect(n.count).toBe(view.stecker);
    expect(n.aktiv).toBe(true);
    expect(n.wort).toBe('lädt');
  });

  it('sagt „Auto eingesteckt", wenn eines steckt aber nichts fliesst', () => {
    expect(flussKnoten(k([steckt('CP1')]))!.wort).toBe('Auto eingesteckt');
  });

  it('sagt „kein Auto" an einer freien, verbundenen Säule', () => {
    const n = flussKnoten(k([frei('CP1')]))!;
    expect(n.wort).toBe('kein Auto');
    expect(n.aktiv).toBe(false);
    expect(n.kw).toBeNull();
  });

  it('⚠ sind ALLE Säulen getrennt, sagt er das - über ein Auto daran wissen wir nichts', () => {
    expect(flussKnoten(k([getrennt('CP1')]))!.wort).toBe('nicht verbunden');
    expect(flussKnoten(k([getrennt('CP1'), getrennt('CP2')]))!.wort).toBe('nicht verbunden');
    // ⚠ Eine freie, verbundene daneben macht daraus KEIN „kein Auto": über den
    // Stecker der getrennten weiß niemand etwas (Audit W-12).
    expect(flussKnoten(k([getrennt('CP1'), frei('CP2')]))!.wort).toBe('nicht verbunden');
    // Steckt nebenan ein Auto, ist DAS die Aussage.
    expect(flussKnoten(k([getrennt('CP1'), steckt('CP2')]))!.wort).toBe('Auto eingesteckt');
  });

  it('lässt die Speiche laufen, auch wenn die Leistung nicht messbar ist', () => {
    const n = flussKnoten(k([laedt('CP1', null)]))!;
    expect(n.aktiv).toBe(true);
    // ⚠ Es fliesst nachweislich etwas - wir wissen nur nicht, wie viel.
    expect(n.kw).toBeNull();
  });

  it('gibt es ohne Ladepunkt gar nicht', () => {
    expect(flussKnoten(null)).toBeNull();
    expect(flussKnoten(undefined)).toBeNull();
    expect(ladenKachel({ charging: { budget: null, chargers: [] } as SiteCharging })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Cockpit Phase 1 / C2 · die BEIDEN Lade-Kreise, getrennt nach Anschlusspunkt
// ---------------------------------------------------------------------------

describe('ladeFlussKnoten · Abzweig vom Haus und eigener Anschluss (Konzept §6, E3)', () => {
  const eigen = (id: string, kw: number | null) =>
    ({ ...laedt(id, kw), connection: 'eigen' }) as ChargePoint;
  const j = (chargers: ChargePoint[]) =>
    ladeFlussKnoten({ budget: null, chargers } as SiteCharging);

  it('ohne Ladepunkt gibt es KEINEN der beiden Kreise', () => {
    expect(j([])).toEqual({ haus: null, eigen: null });
    expect(ladeFlussKnoten(null)).toEqual({ haus: null, eigen: null });
  });

  // ⚠ Ohne gemeldete Angabe wird als `haus` gelesen - die sichere Richtung.
  it('liest eine fehlende Angabe als „hinter dem Haus"', () => {
    const n = j([laedt('CP1', 11)]);
    expect(n.haus?.kw).toBe(11);
    expect(n.eigen).toBeNull();
  });

  it('trennt die beiden Anschlusspunkte, jeder Kreis zählt nur SEINE Säulen', () => {
    const n = j([laedt('CP1', 11), eigen('CP2', 4)]);
    expect(n.haus?.kw).toBe(11);
    expect(n.haus?.count).toBe(1);
    expect(n.eigen?.kw).toBe(4);
    expect(n.eigen?.count).toBe(1);
  });

  it('eine Anlage NUR mit eigenem Anschluss hat keinen Abzweig vom Haus', () => {
    const n = j([eigen('CP1', 11)]);
    expect(n.haus).toBeNull();
    expect(n.eigen?.wort).toBe('lädt');
  });

  // ⚠ Beide Hälften laufen durch DIESELBE Kachel-Ableitung - Diagramm und
  // Kachel können über dieselbe Säule nichts Verschiedenes behaupten.
  it('leitet jede Hälfte aus DERSELBEN Kachel-Sicht ab', () => {
    const nur = k([eigen('CP2', 4)]);
    expect(j([laedt('CP1', 11), eigen('CP2', 4)]).eigen).toEqual(flussKnoten(nur));
  });
});

// Audit vp-ocpp-haushalt: die Cockpit-Kachel eines Haushalts mit Wallbox.
describe('ladenKachel · Audit vp-ocpp-haushalt', () => {
  const werkstatt = (over: Partial<ChargePoint> = {}) => saeule({
    chargePointId: 'CP-WERKSTATT', label: 'Wallbox Werkstatt',
    connectors: [{ connectorId: 1, status: 'Charging', charging: true, powerKw: 11 }],
    ...over,
  });
  const carport = saeule({
    chargePointId: 'CP-CARPORT', label: 'Ladepunkt Carport',
    connectors: [{ connectorId: 1, status: 'Available', charging: false, powerKw: null }],
  });

  it('⚠ W-01 · Box ab Werk: die Kachel sagt groß, dass VoltPilot nicht regelt', () => {
    const v = k([werkstatt()], { ...BUDGET, controlEnabled: false, controlNote: 'Die Verbrauchersteuerung ist an dieser Box noch nicht freigegeben.' });
    expect(v.hinweise).toEqual(['VoltPilot regelt diese Wallbox noch nicht – sie lädt mit voller Leistung.']);
    // Zwei Säulen: der Satz nennt, welche.
    const zwei = k([werkstatt(), carport], { ...BUDGET, controlEnabled: false });
    expect(zwei.hinweise[0]).toBe('Wallbox Werkstatt: VoltPilot regelt diese Wallbox noch nicht – sie lädt mit voller Leistung.');
    // Eine freigegebene Box mit eingerichteter Säule: kein Hinweis.
    expect(k([werkstatt()], BUDGET).hinweise).toEqual([]);
  });

  it('W-05 · Säule nimmt keine Ladegrenzen an: Hinweis in der Kachel', () => {
    const v = k([werkstatt({ ready: false, note: 'Ladesäule nicht eingerichtet: das Sicherheitsprofil wurde abgelehnt (NotSupported)' })], BUDGET);
    expect(v.hinweise).toEqual(['Diese Wallbox nimmt keine Ladegrenzen an – VoltPilot kann sie nicht steuern.']);
  });

  it('⚠ W-12 · eine getrennte Säule neben einer freien: kein „Kein Auto eingesteckt"', () => {
    const v = k([werkstatt({ connected: false, lastSeen: '2026-09-29T09:10:00Z' }), carport], BUDGET);
    expect(v.kopf).toBe('Eine Wallbox nicht verbunden');
    expect(v.kopf).not.toBe('Kein Auto eingesteckt');
    expect(v.unterzeile).toBe('1 frei · 1 nicht verbunden');
    // Der Hinweis gilt den verbundenen - die getrennte sagt ihr Wort selbst.
    expect(v.hinweise).toEqual([]);
  });
});
