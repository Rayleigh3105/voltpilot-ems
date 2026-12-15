import { describe, expect, it } from 'vitest';
import {
  ausAdresse, filterBoxenListe, filterRest, geraeteListe, kachelZahlen, modellName,
} from './geraeteListe';
import type { AdminDeviceRow, AdminGeraeteListeEintrag, PendingEnrollment } from './admin/adminApi';
import type { FleetRow } from './adminEdgeUpdates';
import type { WerkstattBox } from './werkstatt';

const now = new Date('2026-12-15T12:00:00Z');
const vor = (ms: number) => new Date(now.getTime() - ms).toISOString();
const TAG = 24 * 3600_000;

const fleetRow = (over: Partial<FleetRow> = {}): FleetRow => ({
  deviceId: 'd1', label: 'edge-a1', externalRef: 'edge-a1', siteId: 's1', siteName: 'Hof',
  tenantId: 't1', tenantName: 'Muster Solar GmbH', ist: 'edge-2026.12.0', soll: 'edge-2026.12.0', sollSeq: 12,
  state: 'bestaetigt', reason: null, since: null, reportedAt: vor(10_000),
  rolloutId: null, lastSeenAt: vor(10_000), boxArt: 'docker', linie: 'docker',
  stand: 'aktuell', istRelease: 'edge-2026.12.0', releasesDahinter: 0, istSeit: null, fakten: null,
  ...over,
} as FleetRow);

const eintrag = (over: Partial<AdminGeraeteListeEintrag> = {}): AdminGeraeteListeEintrag => ({
  externalRef: 'edge-a1', lebensabschnitt: 'kunde', seit: null, deviceId: 'd1', siteId: 's1', tenantId: 't1',
  tenantName: 'Muster Solar GmbH', name: null, ausWerkstatt: true, benutzer: [], ...over,
});

const werkstattBox = (over: Partial<WerkstattBox> = {}): WerkstattBox => ({
  id: 'w1', edgeRef: 'edge-a1', boxArt: 'edge-app', lanNetz: null, schritte: {}, notiz: null,
  angelegtAm: vor(TAG), angelegtVon: 'admin', geaendertAm: vor(TAG), abnahmen: [], ...over,
});

const wartend = (over: Partial<PendingEnrollment> = {}): PendingEnrollment => ({
  externalRef: 'edge-w1', deviceInfo: null, csrUpdatedAt: vor(15 * TAG), everIssued: false, issuedAt: null, ...over,
});

const leer = { fleet: [], devices: [], pending: [], werkstattBoxen: [] as WerkstattBox[], eintraege: [] as AdminGeraeteListeEintrag[] };

/** Kapitän, Dezember 2026: „Eigentlich will ich in der Geräteliste kein Gerät haben, was nicht aus der Werkstatt ist." */
describe('geraeteListe: oben nur Boxen mit Werkstatt-Eintrag', () => {
  it('eine Kundenbox im Register steht oben, eine ohne Eintrag unter „Nicht bei Kunden"', () => {
    const l = geraeteListe({
      ...leer,
      fleet: [fleetRow(), fleetRow({ externalRef: 'edge-fremd', deviceId: 'd2', siteName: 'Garten' })],
      werkstattBoxen: [werkstattBox()],
      eintraege: [eintrag(), eintrag({ externalRef: 'edge-fremd', deviceId: 'd2', ausWerkstatt: false })],
    }, now);
    expect(l.boxen.map((z) => z.ref)).toEqual(['edge-a1']);
    expect(l.rest.ohne_eintrag.map((z) => z.ref)).toEqual(['edge-fremd']);
  });

  it('ist das Register nicht lesbar, bleibt jede Kundenbox oben - unbekannt ist nicht „ohne Eintrag"', () => {
    const l = geraeteListe({ ...leer, fleet: [fleetRow()], werkstattBoxen: null, eintraege: null }, now);
    expect(l.registerBekannt).toBe(false);
    expect(l.boxen).toHaveLength(1);
    expect(l.rest.ohne_eintrag).toHaveLength(0);
  });

  it('sortiert verbundene Boxen vor offline Boxen', () => {
    const l = geraeteListe({
      ...leer,
      fleet: [
        fleetRow({ externalRef: 'edge-aus', deviceId: 'd2', tenantName: 'AAA', lastSeenAt: vor(15 * TAG) }),
        fleetRow(),
      ],
      werkstattBoxen: [werkstattBox(), werkstattBox({ edgeRef: 'edge-aus' })],
    }, now);
    expect(l.boxen.map((z) => z.ref)).toEqual(['edge-a1', 'edge-aus']);
    expect(l.boxen[1].verbindung).toMatchObject({ wort: 'Offline', seit: 'seit 15 Tagen' });
  });
});

describe('geraeteListe: Benutzer, Hinweise, Modell', () => {
  it('trägt die Benutzer des Eintrags; ohne Antwort bleiben sie unbekannt (nie „niemand")', () => {
    const mit = geraeteListe({
      ...leer, fleet: [fleetRow()], werkstattBoxen: [werkstattBox()],
      eintraege: [eintrag({ benutzer: [{ name: 'Carla Chefin', email: 'carla@example.org' }] })],
    }, now);
    expect(mit.boxen[0].benutzer).toEqual([{ name: 'Carla Chefin', email: 'carla@example.org' }]);
    const ohne = geraeteListe({ ...leer, fleet: [fleetRow()], werkstattBoxen: [werkstattBox()], eintraege: null }, now);
    expect(ohne.boxen[0].benutzer).toBeNull();
  });

  it('die Suche findet Kunde, Benutzer-E-Mail, Anlage, Kennung und Modell', () => {
    const l = geraeteListe({
      ...leer, fleet: [fleetRow({ geraetModell: 'GL-MT300N-V2' } as Partial<FleetRow>)], werkstattBoxen: [werkstattBox()],
      eintraege: [eintrag({ benutzer: [{ name: 'Carla Chefin', email: 'carla@example.org' }] })],
    }, now);
    for (const q of ['muster solar', 'carla@example', 'hof', 'edge-a1', 'mango']) {
      expect(filterBoxenListe(l.boxen, null, q), q).toHaveLength(1);
    }
    expect(filterBoxenListe(l.boxen, null, 'nirgendwo')).toHaveLength(0);
  });

  it('WLAN schwach nur bei verbundener Box und nach 5 Minuten; „mit Hinweis" zählt es', () => {
    const schwach = { linkKind: 'wlan' as const, signalDbm: -78, linkWeakSince: vor(10 * 60_000) };
    const l = geraeteListe({
      ...leer, fleet: [fleetRow()], werkstattBoxen: [werkstattBox()], eintraege: [eintrag(schwach)],
    }, now);
    expect(l.boxen[0].wlanSchwach).toBe(true);
    expect(kachelZahlen(l.boxen)).toEqual({ verbunden: 1, offline: 0, hinweis: 1 });
    const frisch = geraeteListe({
      ...leer, fleet: [fleetRow()], werkstattBoxen: [werkstattBox()],
      eintraege: [eintrag({ ...schwach, linkWeakSince: vor(60_000) })],
    }, now);
    expect(frisch.boxen[0].wlanSchwach).toBe(false);
    const aus = geraeteListe({
      ...leer, fleet: [fleetRow({ lastSeenAt: vor(2 * TAG) })], werkstattBoxen: [werkstattBox()], eintraege: [eintrag(schwach)],
    }, now);
    expect(aus.boxen[0].wlanSchwach).toBe(false);
  });

  it('meldet fehlgeschlagene Updates und ältere Software als Hinweis', () => {
    const l = geraeteListe({
      ...leer,
      fleet: [
        fleetRow({ stand: 'fehler' } as Partial<FleetRow>),
        fleetRow({ externalRef: 'edge-alt', deviceId: 'd2', stand: 'aelter', releasesDahinter: 1 } as Partial<FleetRow>),
      ],
      werkstattBoxen: [werkstattBox(), werkstattBox({ edgeRef: 'edge-alt' })],
    }, now);
    expect(l.boxen.map((z) => z.stand?.text).sort()).toEqual(['Update fehlgeschlagen', 'ältere Software']);
    expect(kachelZahlen(l.boxen).hinweis).toBe(2);
  });

  it('nennt das Gerät beim Namen: Mango, WAGO PFC200, sonst die Bauart', () => {
    expect(modellName('GL-MT300N-V2', 'light')).toBe('Mango');
    expect(modellName('WAGO 750-8212', 'industrie')).toBe('WAGO PFC200');
    expect(modellName(null, 'docker')).toBe('Docker-Box');
    expect(modellName(null, null)).toBe('Box-Art unbekannt');
  });
});

describe('geraeteListe: „Nicht bei Kunden"', () => {
  it('ordnet jede Kennung genau einer Gruppe zu; ausgebaut gewinnt vor dem Register', () => {
    const l = geraeteListe({
      ...leer,
      devices: [{ deviceId: null, externalRef: 'VP-1', label: null, provisionedAt: vor(TAG), note: null } as unknown as AdminDeviceRow],
      pending: [wartend(), wartend({ externalRef: 'edge-reg' }), wartend({ externalRef: 'edge-aus' })],
      werkstattBoxen: [werkstattBox({ edgeRef: 'edge-reg' }), werkstattBox({ edgeRef: 'edge-aus' }), werkstattBox({ edgeRef: 'edge-neu' })],
      eintraege: [eintrag({ externalRef: 'edge-aus', lebensabschnitt: 'ausgebaut', seit: vor(3 * TAG), deviceId: null })],
    }, now);
    const refs = (g: keyof typeof l.rest) => l.rest[g].map((z) => z.ref).sort();
    expect(refs('unbekannt')).toEqual(['edge-w1']);
    expect(refs('werkstatt')).toEqual(['edge-neu', 'edge-reg']);
    expect(refs('ausgebaut')).toEqual(['edge-aus']);
    expect(refs('vorab')).toEqual(['VP-1']);
  });

  it('„zuletzt gehört vor N Tagen" statt „Meldet sich seit"; eine Box mit je ausgestelltem Zertifikat ist nicht löschbar', () => {
    const l = geraeteListe({
      ...leer,
      pending: [wartend(), wartend({ externalRef: 'edge-zert', everIssued: true, issuedAt: vor(20 * TAG) })],
    }, now);
    const [frei, zert] = [l.rest.unbekannt.find((z) => z.ref === 'edge-w1')!, l.rest.unbekannt.find((z) => z.ref === 'edge-zert')!];
    expect(frei.zeit).toBe('zuletzt gehört vor 15 Tagen');
    expect(frei.loeschen).toMatchObject({ ref: 'edge-w1', art: 'wartet' });
    expect(zert.loeschen).toBeNull();
  });

  it('die Suche wirkt auch in den Gruppen', () => {
    const l = geraeteListe({ ...leer, pending: [wartend(), wartend({ externalRef: 'edge-zzz' })] }, now);
    expect(filterRest(l.rest.unbekannt, 'zzz').map((z) => z.ref)).toEqual(['edge-zzz']);
  });
});

describe('ausAdresse: alte Links bleiben gültig', () => {
  it('?filter= der alten Chips wählt einen Filter oder klappt die Gruppe auf', () => {
    expect(ausAdresse('braucht')).toEqual({ filter: 'braucht', offen: [] });
    expect(ausAdresse('offline')).toEqual({ filter: 'offline', offen: [] });
    expect(ausAdresse('fassung')).toEqual({ filter: 'fassung', offen: [] });
    expect(ausAdresse('werkstatt')).toEqual({ filter: null, offen: ['werkstatt'] });
    expect(ausAdresse('ausgebaut').offen).toEqual(['ausgebaut']);
    expect(ausAdresse('ohne_kunde').offen).toContain('unbekannt');
    expect(ausAdresse(null)).toEqual({ filter: null, offen: [] });
    expect(ausAdresse('quatsch')).toEqual({ filter: null, offen: [] });
  });
});
