import { describe, expect, it } from 'vitest';
import type { Device, EntityLocalSetup, OverviewSite } from './api';
import { aufbauBaum, type AufbauEingabe } from './aufbauBaum';
import {
  LEERER_FILTER,
  OHNE_BOX,
  OHNE_MARKE,
  aktiveFilter,
  artVon,
  aufbauZahlen,
  filterAktiv,
  filterOptionen,
  kurzfilter,
  mitFilter,
  tabellenZeilen,
  type Aufklappzustand,
  type AufbauFilter,
  type TabellenZeile,
} from './aufbauTabelle';
import type { PlantComponent } from './komponenten';
import type { ChargePoint, SiteCharging } from './ladepunkte';
import type { GeraeteKarte } from './zentraleListe';

const NOW = Date.parse('2026-09-10T10:00:00Z');
const FRISCH = new Date(NOW - 12_000).toISOString();

const box = (o: Partial<Device> & Pick<Device, 'id' | 'externalRef'>): Device => ({
  siteId: 's-1',
  kind: 'inverter',
  name: null,
  status: 'active',
  lastSeenAt: FRISCH,
  createdAt: null,
  ...o,
});

const komp = (o: Partial<PlantComponent> & Pick<PlantComponent, 'id' | 'role'>): PlantComponent => ({
  entityId: o.id,
  aspect: 'main',
  label: o.id,
  alias: null,
  derivedLabel: o.id,
  renameable: true,
  summary: '',
  deviceIds: [],
  provenance: null,
  reading: null,
  channels: [],
  control: false,
  schaltbar: false,
  freigabeQuelle: null,
  freigabeFaehig: false,
  primary: false,
  health: 'ok',
  measuredVia: null,
  orphaned: false,
  ...o,
});

const karte = (o: Partial<GeraeteKarte> & Pick<GeraeteKarte, 'id' | 'art'>): GeraeteKarte => ({
  titel: o.id,
  technischerName: null,
  untertitel: 'Gerät',
  zustand: 'liefert Daten · vor 12 Sek.',
  zustandWort: 'liefert Daten',
  zustandZeit: 'vor 12 Sek.',
  ton: 'ok',
  href: null,
  komponenten: [],
  zusatz: null,
  ...o,
});

const HYBRID = karte({
  id: 'inverter',
  art: 'geraet',
  titel: 'Speicher Scheune',
  untertitel: 'Hybrid-Wechselrichter · Hauptgerät',
  komponenten: [
    komp({ id: 'batt', role: 'storage', label: 'Speicher', reading: { value: 64, unit: '%', caption: 'geladen' } }),
    komp({ id: 'batt#pv', role: 'pv', aspect: 'pv', label: 'Solarmodule', reading: { value: 6.2, unit: 'kW', caption: null } }),
    komp({ id: 'grid', role: 'grid', label: 'Netzanschluss', reading: { value: 3.4, unit: 'kW', caption: 'Einspeisung' } }),
  ],
});
const HEIZSTAB = karte({
  id: 'heizstab',
  art: 'geraet',
  titel: 'Heizstab',
  untertitel: 'Verbraucher',
  ton: 'warn',
  zustand: 'meldet sich nicht · vor 2 Std.',
  zustandWort: 'meldet sich nicht',
  zustandZeit: 'vor 2 Std.',
  komponenten: [komp({ id: 'heiz', role: 'consumer', label: 'Heizstab' })],
});
const SAEULE = karte({ id: 'cp-CP-1', art: 'ladepunkt', titel: 'Wallbox Carport', untertitel: 'Ladesäule · 1 Stecker' });
const FUND = karte({
  id: 'neu:src-7',
  art: 'neu',
  titel: 'Neues Gerät gefunden',
  untertitel: 'Erzeuger · 192.0.2.31',
  ton: 'warn',
  quelle: {
    id: 'src-7',
    role: 'pv-generation',
    brand: 'fronius',
    model: null,
    label: null,
    roleLabel: 'Erzeuger',
    summary: 'Erzeuger · 192.0.2.31',
    suggestedType: 'producer',
  },
});

const LOCAL_SETUP: EntityLocalSetup[] = [
  {
    id: 'inverter',
    kind: 'inverter',
    role: 'storage',
    brand: 'deye',
    model: 'SUN-12K-SG04LP3-EU',
    label: 'Speicher Scheune',
    reportedAt: FRISCH,
    adoptedEntityId: 'batt',
  } as EntityLocalSetup,
  {
    id: 'heizstab',
    kind: 'source',
    role: 'consumer',
    brand: 'shelly',
    model: null,
    label: 'Heizstab',
    reportedAt: FRISCH,
    adoptedEntityId: 'heiz',
  } as EntityLocalSetup,
];

const saeule = (o: Partial<ChargePoint> = {}): ChargePoint => ({
  deviceId: 'b-1',
  chargePointId: 'CP-1',
  priority: false,
  connected: true,
  ready: true,
  connectors: [{ connectorId: 1, charging: true, powerKw: 1.4, status: 'Charging' }],
  ...o,
});

const eingabe = (o: Partial<AufbauEingabe> = {}): AufbauEingabe => ({
  siteId: 's-1',
  siteName: 'Sonnenhof',
  standorte: null,
  devices: [box({ id: 'b-1', externalRef: 'VP-DEMO-0001', name: 'Box Scheune' })],
  devicesFetchedAt: NOW,
  karten: [karte({ id: 'box:VP-DEMO-0001', art: 'box' }), HYBRID, HEIZSTAB, SAEULE, FUND],
  localSetup: LOCAL_SETUP,
  charging: { budget: null, chargers: [saeule()] } as unknown as SiteCharging,
  registryBoxId: 'b-1',
  overview: null,
  now: NOW,
  ...o,
});

const ALLES_OFFEN: Aufklappzustand = { offen: (_id, vorgabe) => vorgabe, geraete: new Set() };
const zeilen = (f: Partial<AufbauFilter> = {}, z: Aufklappzustand = ALLES_OFFEN, e = eingabe()) =>
  tabellenZeilen(aufbauBaum(e), { ...LEERER_FILTER, ...f }, z);
const kurz = (rows: TabellenZeile[]) => rows.map((r) => `${r.typ}:${r.key}`);

describe('tabellenZeilen — ohne Suche und Filter', () => {
  it('legt Anlage, Baum und Box in Lese-Reihenfolge mit Ebenen aus', () => {
    const rows = zeilen();
    // S2 (E2 A): der Netzanschluss (die Wurzel des Zählerbaums, hier der Hybrid-Wechselrichter mit seiner
    // Rolle grid) steht zuerst, keine Gruppen-Köpfe mehr. heizstab (ohne gesetztes haengtAn) hängt an dieser
    // Wurzel und steht darum eine Ebene unter „inverter". Die Box steht als eigene Zeile UNTER dem Baum.
    expect(kurz(rows)).toEqual([
      'anlage:s-1',
      'geraet:inverter',
      'geraet:heizstab',
      // Rest je Knoten (§3.1): inverter trägt keinen Haus-Wert (kein `overview` in dieser Eingabe) - "nicht
      // bestimmbar" (R2) statt einer erfundenen Zahl.
      'rest:inverter::rest',
      'geraet:cp-CP-1',
      'fund:neu:src-7',
      'box:b-1',
    ]);
    expect(rows.map((r) => r.ebene)).toEqual([0, 1, 2, 2, 1, 1, 1]);
  });

  // vp-anlage-konzept-n1 S2-Rest (Bericht §6.2 Punkt 6, D5 "EINE Ableitung"): `hausKw` kommt aus der
  // Übersicht (`site.live`), nicht aus derselben Topologie-Lesung wie die Zeile der Wurzel selbst - ohne
  // Übersicht darf der Hinweis nicht die Wurzel (hier gesund, Rolle `grid`) beschuldigen, "meldet sich
  // gerade nicht" zu sein. Das widerspräche ihrer eigenen, direkt darüber stehenden Zeile.
  it('beschuldigt bei fehlender Übersicht nicht die (gesunde) Wurzel, sondern nennt den Hausverbrauch', () => {
    const rows = zeilen({}, ALLES_OFFEN, eingabe({ overview: null }));
    const rest = rows.find((r) => r.typ === 'rest');
    expect(rest?.typ === 'rest' && rest.note).toBe('nicht bestimmbar (Hausverbrauch meldet sich gerade nicht)');
    expect(rest?.typ === 'rest' && rest.note).not.toContain('Speicher Scheune');
  });

  /**
   * S7-Rest (Fund an der Privathaus-Störungszeile): ein gesunder Erzeuger (kein Verbraucher-Bauteil)
   * mit einem eigenen Kind (z. B. ein daran hängender Speicher) wurde fälschlich zum Blocker des
   * Rests SEINES Elternknotens - `eigeneLeistungKw` las "kein Verbraucher-Bauteil" als "unbekannt"
   * statt als "verbraucht 0 kW, kein Blocker".
   */
  it('macht einen gesunden Erzeuger mit eigenem Kind nicht zum erfundenen Blocker des Rests seiner Wurzel', () => {
    // `haengtAn` zeigt auf die ENTITY-ID der Eltern-KOMPONENTE (hier HYBRIDs Netz-Komponente "grid"),
    // nie auf eine Karten-/Geräte-ID.
    const PV = karte({
      id: 'pv-1', art: 'geraet', titel: 'Dach Süd',
      komponenten: [komp({ id: 'pv-1-c', role: 'pv', haengtAn: 'grid' })],
    });
    const BATT = karte({
      id: 'batt-1', art: 'geraet', titel: 'Speicher am Dach',
      komponenten: [komp({ id: 'batt-1-c', role: 'storage', haengtAn: 'pv-1-c' })],
    });
    // Ohne HEIZSTAB (in der Basis-Einrichtung absichtlich "meldet sich nicht") - der hier zu prüfende
    // Fund ist der ERZEUGER mit seinem Kind, nicht ein unabhängig bereits bekannter echter Blocker.
    const rows = zeilen({}, ALLES_OFFEN, eingabe({
      karten: [karte({ id: 'box:VP-DEMO-0001', art: 'box' }), HYBRID, SAEULE, FUND, PV, BATT],
      overview: [{ id: 's-1', name: 'Sonnenhof', onlineCount: 1, live: { ts: FRISCH, pvKw: 11, loadKw: 5.4, gridKw: -3.4, socPct: 64 } } as unknown as OverviewSite],
    }));
    const rest = rows.find((r) => r.typ === 'rest' && r.key === 'inverter::rest');
    expect(rest?.typ === 'rest' && rest.note).toBeNull();
    expect(rest?.typ === 'rest' && rest.kw).not.toBeNull();
  });

  it('bietet nur Geräten mit mehreren Komponenten die Unterzeilen an', () => {
    const rows = zeilen();
    const hybrid = rows.find((r) => r.key === 'inverter');
    const heiz = rows.find((r) => r.key === 'heizstab');
    expect(hybrid?.typ === 'geraet' && hybrid.teilbar).toBe(true);
    expect(heiz?.typ === 'geraet' && heiz.teilbar).toBe(false);
  });

  it('klappt die Messwerte eines Geräts als Unterzeilen eine Ebene tiefer auf (K5)', () => {
    const rows = zeilen({}, { ...ALLES_OFFEN, geraete: new Set(['inverter']) });
    const teile = rows.filter((r) => r.typ === 'teil');
    expect(teile.map((r) => (r.typ === 'teil' ? r.komponente.label : ''))).toEqual([
      'Speicher',
      'Solarmodule',
      'Netzanschluss',
    ]);
    expect(teile.every((r) => r.ebene === 2)).toBe(true);
    // Die Unterzeilen stehen direkt unter ihrem Gerät.
    expect(kurz(rows).indexOf('teil:inverter::batt')).toBe(kurz(rows).indexOf('geraet:inverter') + 1);
  });

  it('zeigt eine zugeklappte Anlage als EINE Zeile', () => {
    const rows = zeilen({}, { offen: (id) => id !== 's-1', geraete: new Set() });
    expect(kurz(rows)).toEqual(['anlage:s-1']);
    expect(rows[0].typ === 'anlage' && rows[0].offen).toBe(false);
  });

  it('nennt eine Box ohne Gerät und eine Anlage ohne Box ehrlich', () => {
    const leer = zeilen({}, ALLES_OFFEN, eingabe({ karten: [] }));
    expect(leer.find((r) => r.typ === 'leer')).toMatchObject({ text: 'Noch kein Gerät an dieser Box', ebene: 1 });
    const ohneBox = zeilen({}, ALLES_OFFEN, eingabe({ devices: [], karten: [] }));
    expect(ohneBox.find((r) => r.typ === 'leer')).toMatchObject({
      text: 'Noch keine VoltPilot-Box',
      boxHinzufuegen: true,
    });
  });
});

describe('tabellenZeilen — Suche', () => {
  it('findet ein Gerät über sein Modell in jeder Schreibweise', () => {
    // Ein Treffer zeigt Anlage, Gerät und seine Box.
    const treffer = ['anlage:s-1', 'geraet:inverter', 'box:b-1'];
    expect(kurz(zeilen({ q: 'sun12k' }))).toEqual(treffer);
    expect(kurz(zeilen({ q: 'SUN-12K' }))).toEqual(treffer);
  });

  it('findet eine Ladesäule über ihre Kennung', () => {
    expect(kurz(zeilen({ q: 'cp-1' }))).toContain('geraet:cp-CP-1');
    expect(kurz(zeilen({ q: 'cp-1' }))).not.toContain('geraet:inverter');
  });

  it('findet ein Gerät über den Namen seiner Komponente', () => {
    expect(kurz(zeilen({ q: 'netzanschluss' }))).toEqual(['anlage:s-1', 'geraet:inverter', 'box:b-1']);
  });

  it('zeigt über den Box-Namen alle Geräte dieser Box', () => {
    const rows = zeilen({ q: 'scheune' });
    expect(rows.filter((r) => r.typ === 'geraet' || r.typ === 'fund')).toHaveLength(4);
  });

  it('öffnet Anlage und Box mit Treffern, auch wenn sie zugeklappt waren', () => {
    const zu: Aufklappzustand = { offen: () => false, geraete: new Set() };
    // heizstab hängt an der Wurzel (dem Netzanschluss im Hybrid-Wechselrichter) - „inverter" trägt den Treffer mit.
    expect(kurz(zeilen({ q: 'heizstab' }, zu))).toEqual(['anlage:s-1', 'geraet:inverter', 'geraet:heizstab', 'box:b-1']);
  });

  it('verlangt JEDEN Begriff (UND) und liefert ohne Treffer keine Zeile', () => {
    expect(kurz(zeilen({ q: 'deye heizstab' }))).toEqual([]);
    expect(zeilen({ q: 'gibtsnicht' })).toEqual([]);
  });
});

describe('tabellenZeilen — Filter', () => {
  it('filtert nach Zustand: nur das Gemeldete', () => {
    expect(kurz(zeilen({ zustand: ['gemeldet'] }))).toEqual(['anlage:s-1', 'fund:neu:src-7', 'box:b-1']);
  });

  it('filtert nach Zustand: was Aufmerksamkeit braucht', () => {
    // Zählerbaum-Vorgabe: heizstab (ohne gesetztes haengtAn) hängt an der Wurzel - hier der Netzanschluss im
    // Hybrid-Wechselrichter (HYBRID trägt auch eine Rolle grid) - darum trägt „inverter" die Zeile mit, auch
    // ohne selbst zu treffen.
    expect(kurz(zeilen({ zustand: ['achtung'] }))).toEqual(['anlage:s-1', 'geraet:inverter', 'geraet:heizstab', 'box:b-1']);
  });

  it('filtert nach Hersteller - ohne Angabe ist ein eigener Wert', () => {
    expect(kurz(zeilen({ marke: ['Deye'] }))).toEqual(['anlage:s-1', 'geraet:inverter', 'box:b-1']);
    expect(kurz(zeilen({ marke: [OHNE_MARKE] }))).toEqual(['anlage:s-1', 'geraet:cp-CP-1', 'box:b-1']);
  });

  it('filtert nach Art, ohne die Rolle („Hauptgerät") mitzuzählen', () => {
    const baum = aufbauBaum(eingabe());
    expect(artVon(baum.anlagen[0].boxen[0].geraete[0])).toBe('Hybrid-Wechselrichter');
    expect(kurz(zeilen({ art: ['Hybrid-Wechselrichter'] }))).toEqual(['anlage:s-1', 'geraet:inverter', 'box:b-1']);
  });

  it('verbindet Filter verschiedener Art mit UND, Werte eines Filters mit ODER', () => {
    // Wie oben: heizstab hängt an der Wurzel (dem Netzanschluss im Hybrid-Wechselrichter) - „inverter" trägt die
    // Zeile mit, obwohl sein eigener Art-Wert „Hybrid-Wechselrichter" den Filter nicht trifft.
    expect(kurz(zeilen({ art: ['Ladesäule', 'Verbraucher'] }))).toEqual([
      'anlage:s-1',
      'geraet:inverter',
      'geraet:heizstab',
      'geraet:cp-CP-1',
      'box:b-1',
    ]);
    expect(kurz(zeilen({ art: ['Ladesäule', 'Verbraucher'], zustand: ['ok'] }))).toEqual([
      'anlage:s-1',
      'geraet:cp-CP-1',
      'box:b-1',
    ]);
  });

  it('filtert nach Box - bei zwei Boxen steht das Gemeldete „ohne sichere Box"', () => {
    const zwei = eingabe({
      devices: [
        box({ id: 'b-1', externalRef: 'VP-1', name: 'Box Scheune' }),
        box({ id: 'b-2', externalRef: 'VP-2', name: 'Box Halle' }),
      ],
    });
    const optionen = filterOptionen(aufbauBaum(zwei));
    expect(optionen.box.map((o) => o.label)).toEqual(['Box Scheune', 'Box Halle', 'Ohne sichere Box']);
    expect(kurz(zeilen({ box: [OHNE_BOX] }, ALLES_OFFEN, zwei))).toEqual(['anlage:s-1', 'fund:neu:src-7']);
  });
});

describe('filterOptionen, aktiveFilter, aufbauZahlen', () => {
  it('zählt je Eintrag und stellt „Ohne Herstellerangabe" ans Ende', () => {
    const o = filterOptionen(aufbauBaum(eingabe()));
    expect(o.art.map((x) => `${x.label} ${x.anzahl}`)).toEqual([
      'Hybrid-Wechselrichter 1',
      'Ladesäule 1',
      'Verbraucher 1',
      'Von der Box gemeldet 1',
    ]);
    expect(o.zustand.map((x) => x.label)).toEqual(['In Ordnung', 'Braucht Aufmerksamkeit', 'Von der Box gemeldet']);
    expect(o.marke.map((x) => x.label)).toEqual(['Deye', 'Fronius', 'Shelly', OHNE_MARKE]);
  });

  it('beschriftet aktive Filter als Chips', () => {
    const o = filterOptionen(aufbauBaum(eingabe()));
    const f = mitFilter(mitFilter(LEERER_FILTER, 'zustand', ['achtung']), 'marke', ['Deye']);
    expect(aktiveFilter(f, o).map((a) => a.label)).toEqual(['Zustand: Braucht Aufmerksamkeit', 'Hersteller: Deye']);
  });

  it('zählt Geräte, Treffer, Aufmerksamkeit und Gemeldetes der geöffneten Anlage', () => {
    const baum = aufbauBaum(eingabe());
    expect(aufbauZahlen(baum, LEERER_FILTER)).toEqual({ geraete: 3, gateways: 0, treffer: 3, achtung: 1, gemeldet: 1, aktiv: false });
    expect(aufbauZahlen(baum, { ...LEERER_FILTER, q: 'deye' })).toMatchObject({ treffer: 1, aktiv: true });
  });

  it('ersetzt mit einem Kurzfilter Suche und Filter', () => {
    expect(kurzfilter('gemeldet')).toEqual({ ...LEERER_FILTER, zustand: ['gemeldet'] });
    expect(filterAktiv(kurzfilter('ok'))).toBe(true);
    expect(filterAktiv(LEERER_FILTER)).toBe(false);
  });
});
