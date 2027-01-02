import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AufbauSection } from './AufbauSection';
import {
  ApiError,
  type Device,
  type Site,
  type SiteEntities,
  type SiteSource,
  type SiteTopology,
  type StandorteAmStichtag,
  type UemsDatenquelle,
} from '../api';
import { api } from '../apiVoll';
import * as auth from '../auth';
import { entitiesApi } from '../entitiesApi';
import { consumersApi } from '../consumers/consumersApi';
import { OHNE_STANDORT } from '../aufbauBaum';
import { setSelbstauskunft, setTechnikSchalter } from '../rollen';
import { rechteSeed } from '../test/rollenFixtures';
import { GS_GOE, GS_TEMPLATES, geraetesucheFaelle } from '../test/geraetesucheFixtures';

// Die nachgeladenen Stücke der Seite (`…Lazy`-Hüllen) einmal vorab übersetzen: die Fälle prüfen das Verhalten,
// nicht die erste Übersetzung eines Moduls durch Vitest (auf einer ausgelasteten Maschine länger als `findBy` wartet).
beforeAll(async () => {
  await Promise.all([import('../components/AnlegenFlow')]);
});

/*
  Der Reiter „Aufbau" (Konzept „Anlage – neu gedacht", E1–E6 = A). Die
  Verteilung auf Standort → Anlage → Box → Gerät prüft `aufbauBaum.test.ts`
  erschöpfend; hier steht, was nur die Fläche beantworten kann - und der
  Kein-Verlust-Beweis gegenüber der früheren Geräteliste: jede Handlung des
  alten Orts hat im Baum oder im Kurzblick ihren neuen.
*/

// Der Anlage-Assistent ist ein eigenes, lazy geladenes Stück; hier zählt nur,
// dass er AM Standort geöffnet wird.
vi.mock('../components/AnlageAnlegenDrawerLazy', () => ({
  AnlageAnlegenDrawerLazy: ({ open, standortId }: { open: boolean; standortId?: string | null }) =>
    open ? <div data-testid="anlage-anlegen" data-standort={standortId ?? ''} /> : null,
}));

const site: Site = {
  id: 's-1',
  name: 'Testanlage',
  biddingZone: 'DE-LU',
  latitude: null,
  longitude: null,
  plantKind: 'eigenverbrauch',
  anzulegenderWertCtKwh: null,
  tarifArt: 'ohne',
  tarifParamCtKwh: null,
  netzladenErlaubt: false,
  maxFeedInKw: null,
};

/** ONE VoltPilot-Box, a hybrid + a Fronius behind it, and a newly reported go-e. */
const entities: SiteEntities = {
  registry: null,
  entities: [
    {
      id: 'batt',
      entityType: 'battery-hybrid',
      typeLabel: 'Batteriespeicher',
      role: 'storage',
      label: null,
      control: true,
      deviceId: 'gw',
      capabilities: {
        measure: [
          { channel: 'pv_power_kw', unit: 'kW' },
          { channel: 'soc_pct', unit: '%' },
        ],
      },
      guards: null,
      syncStatus: 'in_sync',
      observed: { health: 'ok', lastTelemetryAt: null, channels: [], appliedType: null, reportedAt: '' },
      edgeSourceId: null,
    },
    {
      id: 'grid',
      entityType: 'grid-meter',
      typeLabel: 'Netzanschluss',
      role: 'grid',
      label: null,
      control: false,
      deviceId: 'gw',
      capabilities: { measure: [{ channel: 'power_kw', unit: 'kW' }] },
      guards: null,
      syncStatus: 'in_sync',
      observed: { health: 'ok', lastTelemetryAt: null, channels: [], appliedType: null, reportedAt: '' },
      edgeSourceId: null,
    },
    {
      id: 'fr1',
      entityType: 'producer',
      typeLabel: 'Erzeuger',
      role: 'pv',
      label: 'Fronius Anlage',
      control: false,
      deviceId: 'gw',
      capabilities: { measure: [{ channel: 'pv_power_kw', unit: 'kW' }] },
      guards: null,
      syncStatus: 'in_sync',
      observed: { health: 'ok', lastTelemetryAt: null, channels: [], appliedType: null, reportedAt: '' },
      edgeSourceId: 'src-1',
    },
  ],
  localSetup: [
    { id: 'inv', kind: 'inverter', role: null, brand: 'deye', model: 'SUN-30K-SG01HP3-EU', label: null, reportedAt: '', adoptedEntityId: null },
    { id: 'src-1', kind: 'source', role: 'pv-generation', brand: 'fronius_sunspec', model: null, label: 'Fronius Anlage', reportedAt: '', adoptedEntityId: 'fr1' },
    { id: 'goe-1', kind: 'source', role: 'consumer', brand: 'go-e', label: 'Charger 3', reportedAt: '', adoptedEntityId: null },
  ],
  staleOnDevice: [],
};

const topology: SiteTopology = {
  schemaVersion: '1.0',
  entities: [
    {
      id: 'batt',
      entityType: 'battery-hybrid',
      typeLabel: 'Batteriespeicher',
      label: 'Batteriespeicher',
      category: 'storage',
      health: 'ok',
      capabilities: [
        { channel: 'pv_power_kw', unit: 'kW', role: 'pv', primary: false, value: 27 },
        { channel: 'battery_power_kw', unit: 'kW', role: 'storage', primary: true, value: 9.3 },
        { channel: 'soc_pct', unit: '%', role: 'storage', primary: true, value: 76 },
      ],
    },
    {
      id: 'grid',
      entityType: 'grid-meter',
      typeLabel: 'Netzanschluss',
      label: 'Netzanschluss',
      category: 'meter',
      health: 'ok',
      capabilities: [{ channel: 'power_kw', unit: 'kW', role: 'grid', primary: true, value: -30 }],
    },
    {
      id: 'fr1',
      entityType: 'producer',
      typeLabel: 'Erzeuger',
      label: 'Fronius Anlage',
      category: 'producer',
      health: 'never',
      capabilities: [],
    },
  ],
  topology: {
    schema_version: '1.0',
    nodes: [
      {
        role: 'pv',
        flow_active: true,
        members: [
          { entity_id: 'batt', label: 'Batteriespeicher', primary: false, value_kw: 27 },
          { entity_id: 'fr1', label: 'Fronius Anlage', primary: false },
        ],
      },
    ],
  },
};

const sources: SiteSource[] = [
  {
    deviceId: 'gw',
    sourceId: 'src-1',
    kind: 'source',
    role: 'pv-generation',
    label: 'Fronius Anlage',
    brand: 'fronius_sunspec',
    model: null,
    pvKw: 21.2,
    powerKw: null,
    loadKw: null,
    health: 'ok',
    readAt: null,
    reportedAt: '',
  },
];

const boxDevice: Device = {
  id: 'gw',
  siteId: 's-1',
  externalRef: 'VP-ABC123',
  kind: 'inverter',
  name: null,
  status: 'active',
  lastSeenAt: new Date().toISOString(),
  createdAt: null,
};

function standortMit(anlagen: { id: string; name: string }[]): StandorteAmStichtag {
  return {
    stichtag: '2026-09-25',
    nichtGezeigt: [],
    nochNichtZugeordnet: null,
    standorte: [
      {
        id: 'st-1',
        kurzzeichen: 'ST-1',
        name: 'Sonnenhof',
        adresse: { strasse: 'Sonnenweg 1', plz: '80331', ort: 'München', land: 'DE' },
        zeitzone: 'Europe/Berlin',
        zustand: 'aktiv',
        esFehlt: [],
        bestand: 'vorhanden',
        bestandText: null,
        anlagen: anlagen.map((a) => ({ ...a, gueltigAb: '2026-08-01', gueltigBis: null })),
        anlagenZahl: anlagen.length,
        gebaeudeZahl: 0,
        bereichZahl: 0,
        flaecheM2: null,
        flaecheQuelle: null,
      },
    ],
  } as StandorteAmStichtag;
}

const CATALOG = {
  catalog_version: '1.0.0',
  types: [
    { type: 'wallbox', label: 'Wallbox', category: 'consumer', controllable: true, composed: false, default_failsafe: 'release' },
    { type: 'grid-meter', label: 'Netzanschlusszähler', category: 'meter', controllable: false, composed: true, default_failsafe: 'measure-only' },
  ],
};

/** Alles gestubbt; was ein Test nicht braucht, fällt fail-soft aus (Standort, Übersicht, Fassung). */
function stub(hash = `#/anlage/${site.id}/modell`) {
  window.history.replaceState(null, '', hash);
  vi.spyOn(api, 'siteEntities').mockResolvedValue(entities);
  vi.spyOn(api, 'topology').mockResolvedValue(topology);
  vi.spyOn(api, 'siteSources').mockResolvedValue(sources);
  vi.spyOn(api, 'siteChargers').mockResolvedValue({ budget: null, chargers: [] });
  vi.spyOn(api, 'siteComponents').mockRejectedValue(new ApiError(404, 'Not Found'));
  vi.spyOn(api, 'standorte').mockRejectedValue(new ApiError(404, 'Not Found'));
  vi.spyOn(api, 'overview').mockRejectedValue(new ApiError(503, 'Unavailable'));
  vi.spyOn(api, 'entityStrategies').mockResolvedValue({});
  vi.spyOn(entitiesApi, 'typeCatalog').mockResolvedValue(CATALOG as never);
  vi.spyOn(consumersApi, 'list').mockResolvedValue([]);
  vi.spyOn(api, 'siteComponentTemplates').mockResolvedValue([]);
}

/** Ein Katalog-Modell, wie `GET /component-templates` es liefert. */
const DEYE_12K = {
  templateRef: 'builtin:deye:sun-12k-sg04lp3-eu',
  kind: 'builtin',
  version: 1,
  brand: 'deye',
  brandLabel: 'Deye',
  model: 'sun-12k-sg04lp3-eu',
  modelLabel: 'SUN-12K-SG04LP3-EU',
  deviceType: 'inverter',
  communication: 'solarman_v5',
  communicationLabel: 'Solarman-V5 (WiFi-Datenlogger, TCP 8899)',
  transportSchema: [
    { key: 'host', label: 'IP-Adresse', type: 'text', required: true },
    { key: 'serial', label: 'Logger-Seriennummer', type: 'text', required: true },
    { key: 'port', label: 'Port', type: 'number', default: 8899 },
  ],
};

function portalVerwaltet(extra: object = {}) {
  vi.spyOn(api, 'siteComponents').mockResolvedValue({
    componentAuthority: 'portal',
    components: [
      { id: 'batt', role: 'inverter', entityType: 'battery-hybrid', templateRef: 'builtin:deye:sun-30k', definitionVersion: 3, syncStatus: 'in_sync' },
    ],
    ...extra,
  } as never);
  vi.spyOn(api, 'componentTemplates').mockResolvedValue([]);
}

function rendere(props: Partial<Parameters<typeof AufbauSection>[0]> = {}) {
  return render(
    <AufbauSection
      site={site}
      sites={[site]}
      devices={[boxDevice]}
      devicesFetchedAt={Date.now()}
      {...props}
    />,
  );
}

/** Die Baum-Zeile eines Geräts (Kennung auf der Box). */
async function zeile(id: string): Promise<HTMLElement> {
  return waitFor(() => {
    const el = document.querySelector(`[data-aufbau-geraet="${id}"]`);
    if (!el) throw new Error(`keine Zeile ${id}`);
    return el as HTMLElement;
  });
}

/** Die Zeile, die einen Titel trägt. */
async function zeileMit(titel: string): Promise<HTMLElement> {
  const treffer = await screen.findAllByText(titel);
  const el = treffer.map((n) => n.closest('[data-aufbau-geraet]')).find(Boolean);
  if (!el) throw new Error(`keine Zeile mit ${titel}`);
  return el as HTMLElement;
}

/** Tippen öffnet den Kurzblick (E2). */
async function kurzblick(el: HTMLElement | Promise<HTMLElement>) {
  fireEvent.click(await el);
  return screen.findByRole('dialog');
}

/** Die Zeile einer Komponente im Kurzblick. */
function komponente(dialog: HTMLElement, label: string): HTMLElement {
  return within(dialog).getByText(label).closest('li') as HTMLElement;
}

const FORBIDDEN = /Entität|Messpunkt|Quelle|Mess-Einheit|Kanal/;

describe('AufbauSection · der Baum', () => {
  afterEach(() => vi.restoreAllMocks());

  it('steht als Tabelle mit allen Ebenen da - Standort, Anlage, Box, Geräte - auch mit EINER Box', async () => {
    stub();
    vi.mocked(api.standorte).mockResolvedValue(standortMit([{ id: 's-1', name: 'Testanlage' }]));
    rendere();

    const ort = await screen.findByLabelText('Standort Sonnenhof');
    expect(ort).toHaveTextContent('ST-1');
    expect(ort).toHaveTextContent('Sonnenweg 1 · 80331 München');
    expect(ort).toHaveTextContent('1 Anlage · 1 Box');

    const tabelle = screen.getByRole('table', { name: /Aufbau/ });
    // vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 8; §6.2/§6.11): keine Tabellenspalten mehr,
    // und auf EINER einzigen Anlage gibt es nichts zu unterscheiden - keine Marke "Sie sind hier".
    expect(within(tabelle).queryAllByRole('columnheader')).toHaveLength(0);
    const anlage = within(tabelle).getByRole('button', { name: /Anlage Testanlage/ });
    expect(anlage).toHaveAttribute('aria-expanded', 'true');
    expect(anlage).not.toHaveTextContent('Sie sind hier');

    // Die Box ist ein TOR mit eigener Seite.
    expect(within(tabelle).getByRole('link', { name: 'VoltPilot-Box' })).toHaveAttribute(
      'href',
      '#/anlage/s-1/box/VP-ABC123',
    );
    // Die Geräte stehen darunter - ihr Name führt direkt auf die Geräteseite, kein Modal mehr dazwischen.
    for (const id of ['inv', 'src-1']) {
      const z = await zeile(id);
      expect(z).toHaveAttribute('role', 'row');
      expect(within(z).getByRole('link', { name: new RegExp(id === 'inv' ? 'Deye' : 'Fronius') })).toHaveAttribute(
        'href',
        expect.stringContaining(`/geraet/VP-ABC123/${id}`),
      );
    }
  });

  it('bleibt ohne Standort-Auskunft ehrlich - keine erfundene Adresse', async () => {
    stub();
    rendere();
    const ort = await screen.findByLabelText('Standort');
    expect(ort).toHaveTextContent('Ihre Anlage');
    expect(screen.queryByText(/Adresse/)).toBeNull();
  });

  it('sagt es, wenn die Anlage noch keinem Standort zugeordnet ist', async () => {
    stub();
    vi.mocked(api.standorte).mockResolvedValue({
      stichtag: '2026-09-25',
      standorte: [],
      nichtGezeigt: [],
      nochNichtZugeordnet: { anlagenZahl: 1, anlagen: [{ id: 's-1', name: 'Testanlage' }] },
    });
    rendere();
    expect(await screen.findByText(OHNE_STANDORT)).toBeInTheDocument();
  });

  it('trägt den Hauptwert in der Zeile und die Messwerte als Unterzeilen - die Richtung bleibt ein Wort', async () => {
    stub();
    rendere();
    const deye = await zeile('inv');
    expect(deye).toHaveTextContent('Deye SUN-30K');
    // Der Hybrid steht unter Erzeugung und zeigt dort seine PV-Leistung; den Ladestand zeigen Kopf und Aufklappen
    // (vp-anlage-geraete-gruppiert).
    expect(deye).not.toHaveTextContent('76 %');
    // Die weiteren Messwerte klappen darunter auf (K5).
    fireEvent.click(within(deye).getByRole('button', { name: /Messwerte von .* aufklappen/ }));
    const teile = await waitFor(() => {
      const t = [...document.querySelectorAll('[data-komponente-zeile]')];
      if (t.length === 0) throw new Error('keine Unterzeilen');
      return t;
    });
    const text = teile.map((t) => t.textContent ?? '').join(' | ');
    // Der Ladestand steht als ganze Zahl - wie am Kopf der Anlage.
    expect(text).toMatch(/76\s%/);
    expect(text).toContain('Einspeisung');
    expect(text).not.toMatch(/[-−]30,0/);
    // Der Fronius liefert über die Box - sein Wert steht an seiner Zeile.
    expect(await zeile('src-1')).toHaveTextContent('21,2');
  });

  it('zeigt nur Filter mit einer Wahl - eine einzige Box bekommt keinen Box-Filter', async () => {
    stub();
    rendere();
    await zeile('inv');
    const gruppe = screen.getByRole('group', { name: 'Filter' });
    const knoepfe = within(gruppe).getAllByRole('combobox').map((k) => k.getAttribute('aria-label'));
    expect(knoepfe).not.toContain('Nach Box filtern');
    expect(knoepfe.length).toBeGreaterThan(0);
  });

  it('findet Geräte über die Suche und filtert nach Zustand - Gruppen bleiben sichtbar', async () => {
    stub();
    rendere();
    await zeile('inv');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Liste durchsuchen' }), { target: { value: 'sun30k' } });
    await waitFor(() => expect(document.querySelector('[data-aufbau-geraet="src-1"]')).toBeNull());
    expect(await zeile('inv')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'VoltPilot-Box' })).toBeInTheDocument();
    expect(screen.getByText(/von \d+ Geräten/)).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Liste durchsuchen' }), { target: { value: 'gibtsnicht' } });
    expect(await screen.findByText(/Kein Gerät passt zu „gibtsnicht"/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Suche und Filter zurücksetzen' }));
    expect(await zeile('src-1')).toBeInTheDocument();

    // Der Kurzfilter zeigt nur, was die Box meldet - als entfernbarer Chip.
    fireEvent.click(await screen.findByRole('button', { name: /von der Box gemeldet/ }));
    await waitFor(() => expect(document.querySelector('[data-aufbau-geraet="inv"]')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Zustand: Von der Box gemeldet entfernen' }));
    expect(await zeile('inv')).toBeInTheDocument();
  });

  it('hält die Filter am Telefon hinter EINEM Knopf im Suchfeld - mit der Zahl der aktiven', async () => {
    stub();
    rendere();
    await zeile('inv');
    const knopf = screen.getByRole('button', { name: 'Filter' });
    expect(knopf).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(knopf.getAttribute('aria-controls') ?? '')).toHaveAttribute('aria-label', 'Filter');
    fireEvent.click(knopf);
    expect(knopf).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(await screen.findByRole('button', { name: /von der Box gemeldet/ }));
    expect(await screen.findByRole('button', { name: 'Filter, 1 aktiv' })).toBeInTheDocument();
  });

  it('zeigt ein neues Gerät gestrichelt im Baum - Übernehmen öffnet den Zuordnen-Dialog', async () => {
    stub();
    rendere();
    const neu = await zeile('neu:goe-1');
    expect(neu).toHaveTextContent('go-e gefunden');
    expect(neu).toHaveTextContent('Noch nicht übernommen');
    // Ein Fund hat keine Geräteseite und keinen Kurzblick - dort steht die Übernahme.
    expect(neu.tagName).not.toBe('BUTTON');
    fireEvent.click(within(neu).getByRole('button', { name: 'Übernehmen' }));
    expect(await screen.findByText('Gerät zuordnen')).toBeInTheDocument();
    expect(screen.getByText('Wird angezeigt als')).toBeInTheDocument();
    expect(screen.getByText('Wallbox')).toBeInTheDocument();
  });

  it('zeigt den ehrlichen Rückweg, wenn die Übernahme dem Kunden fehlt (403)', async () => {
    stub();
    vi.spyOn(entitiesApi, 'adopt').mockRejectedValue(new ApiError(403, 'Forbidden'));
    rendere();
    fireEvent.click(within(await zeile('neu:goe-1')).getByRole('button', { name: 'Übernehmen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Zuordnen' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/VoltPilot/));
  });

  it('nennt eine Ausnahme schon in der Zeile - „ohne Ladestand" - und den Grund im InfoTip', async () => {
    stub();
    vi.mocked(api.siteComponents).mockResolvedValue({
      componentAuthority: 'portal',
      components: [
        {
          id: 'batt',
          definitionVersion: 2,
          syncStatus: 'in_sync',
          connection: {
            ip: '192.168.0.28',
            allow_missing_soc: true,
            reading_override: {
              channel: 'soc_pct',
              accepted_at: '2026-08-21T13:41:07Z',
              accepted_by: 'sub-1',
              origin: 'kunde',
            },
          },
        },
      ],
    } as never);
    rendere();
    const deye = await waitFor(async () => {
      const z = await zeile('inv');
      expect(z).toHaveTextContent('ohne Ladestand');
      return z;
    });

    // Das Gerät hat eine eigene Seite - der Klick führt dorthin; der Grund hinter „ohne Ladestand" steht jetzt
    // an einem InfoTip derselben Zeile, kein Kurzblick mehr dazwischen.
    fireEvent.click(within(deye).getByRole('button', { name: 'Erklärung anzeigen' }));
    const tip = screen.getByRole('tooltip');
    expect(within(tip).getByText(/mit unplausiblen Testwerten angelegt am 21\.08\.2026/)).toBeInTheDocument();
    expect(within(tip).getByText(/Steuerung des Speichers bleibt deshalb aus/)).toBeInTheDocument();
  });

  it('schweigt ohne Beleg - eine gewöhnliche Anlage trägt keine Ausnahme', async () => {
    stub();
    vi.mocked(api.siteComponents).mockResolvedValue({
      componentAuthority: 'portal',
      components: [{ id: 'batt', definitionVersion: 2, syncStatus: 'in_sync', connection: { ip: '192.168.0.28' } }],
    } as never);
    rendere();
    await zeile('inv');
    expect(screen.queryByText('ohne Ladestand')).toBeNull();
  });

  it('spricht in der Kundensicht keine technischen Wörter', async () => {
    stub();
    const { container } = rendere();
    await zeile('inv');
    expect(FORBIDDEN.test(container.textContent ?? '')).toBe(false);
  });
});

/** Eine Datenquelle der Testanlage, gelesen von der Box `gw`, die Daten liefert. */
const datenquelle = (o: Partial<UemsDatenquelle> & Pick<UemsDatenquelle, 'id' | 'kennzeichen'>): UemsDatenquelle => ({
  name: null, anlage: 's-1', protokoll: 'sunspec_modbus', adresse: '192.168.10.20:502', geraete_ids: [1], netz: null,
  mehrere_leser: false, steuerquelle: false, vergleichsquelle: false, kadenz_s: 10, archiviert_am: null,
  zustaendige_box: { id: 'gw', name: null, heimat_anlage: 's-1' }, zeitraeume: [],
  rueckmeldung: {
    zustand: 'liefert', fehlerklasse: null, seit: null, gelesen_am: new Date().toISOString(), anfragen_pro_minute: 6,
    messwerte_pro_minute: 30, gemeldet_am: new Date().toISOString(), text: 'Liefert Daten',
  },
  ...o,
});

describe('AufbauSection · Gerät an einem Gateway hinzufügen (GE-5)', () => {
  afterEach(() => vi.restoreAllMocks());

  const ZAEHLER = {
    templateRef: 'builtin:janitza:umg-604',
    kind: 'builtin',
    version: 1,
    brand: 'janitza',
    brandLabel: 'Janitza',
    model: 'umg-604',
    modelLabel: 'UMG 604',
    deviceType: 'meter',
    communication: 'modbus_tcp',
    communicationLabel: 'Modbus TCP',
    transportSchema: [
      { key: 'ip', label: 'IP-Adresse', type: 'text', required: true },
      { key: 'port', label: 'Port', type: 'number', default: 502 },
      { key: 'unit_id', label: 'Geräte-ID', type: 'number', default: 1 },
    ],
  };

  it('die Gateway-Zeile führt auf die Seite des Gateways — Name und Zeile', async () => {
    stub();
    vi.spyOn(api, 'datenquellen').mockResolvedValue({
      datenquellen: [datenquelle({ id: 'dq-3', kennzeichen: 'DQ-3', name: 'Zählergateway', protokoll: 'modbus_tcp', geraete_ids: [1, 2] })],
    });
    const gr = (id: string, entity: string, nr: number) => ({
      id, kennzeichen: id.toUpperCase(), einbau_kennzeichen: id.toUpperCase(), ausgebaut_am: null, data_source_id: 'dq-3', geraete_id: nr,
      komponenten: [{ entity_id: entity, gueltig_ab: '2026-09-01T00:00:00Z', gueltig_bis: null }],
    });
    vi.spyOn(api, 'uemsGeraete').mockResolvedValue({ geraete: [gr('gr-batt', 'batt', 1), gr('gr-fr1', 'fr1', 2)] });
    const { container } = rendere();
    const gateway = await waitFor(() => {
      const el = container.querySelector('[data-aufbau-weg="dq-3"]');
      if (!el) throw new Error('keine Gateway-Zeile');
      return el as HTMLElement;
    });
    expect(within(gateway).getByRole('link', { name: 'Zählergateway' }))
      .toHaveAttribute('href', '#/anlage/s-1/geraet/VP-ABC123/dq-3');
    fireEvent.click(within(gateway).getByText('2 Geräte'));
    expect(window.location.hash).toBe('#/anlage/s-1/geraet/VP-ABC123/dq-3');
  });

  it('`?neu=geraet&an=DQ-3` öffnet den Katalog; das Modell kommt mit Adresse, Port und freier Geräte-ID des Gateways', async () => {
    stub(`#/anlage/${site.id}/modell?neu=geraet&an=DQ-3`);
    portalVerwaltet();
    vi.mocked(api.componentTemplates).mockResolvedValue([ZAEHLER] as never);
    vi.spyOn(api, 'datenquellen').mockResolvedValue({
      datenquellen: [datenquelle({ id: 'dq-3', kennzeichen: 'DQ-3', protokoll: 'modbus_tcp', adresse: '192.168.10.31:502', geraete_ids: [1, 2] })],
    });
    vi.spyOn(api, 'uemsGeraete').mockResolvedValue({ geraete: [] });
    rendere();

    const katalog = await screen.findByRole('dialog', { name: 'Gerät hinzufügen' });
    // Einmal je Adresse: der Parameter ist verbraucht, ein Neuladen öffnet nichts erneut.
    expect(window.location.hash).toBe(`#/anlage/${site.id}/modell`);
    fireEvent.change(within(katalog).getByRole('searchbox', { name: 'Katalog durchsuchen' }), { target: { value: 'umg' } });
    fireEvent.click(await within(katalog).findByRole('button', { name: /UMG\s*604/ }));

    const seite = await screen.findByRole('dialog', { name: 'Gerät einrichten' });
    await waitFor(() => expect((within(seite).getByLabelText(/IP-Adresse/) as HTMLInputElement).value).toBe('192.168.10.31'));
    expect((within(seite).getByLabelText(/Geräte-ID/) as HTMLInputElement).value).toBe('3');
    expect((within(seite).getByLabelText(/^Port/) as HTMLInputElement).value).toBe('502');
  });
});

describe('AufbauSection · ein Eintrag je Kasten (GE-1)', () => {
  afterEach(() => { vi.restoreAllMocks(); setTechnikSchalter(false); });

  it('liest die Verweise der Anlage: der Fronius trägt seinen Weg, ein Weg ohne Gerät steht als Anschluss da — keine Datenquellen-Zeile', async () => {
    // Anlage v1 §6.8 (Scheibe S7): der Weg (Protokoll/Adresse) ist Technik - diese Probe prüft genau ihn.
    vi.spyOn(auth, 'isPlatformAdmin').mockReturnValue(true);
    setTechnikSchalter(true);
    stub();
    portalVerwaltet();
    vi.spyOn(api, 'datenquellen').mockResolvedValue({
      datenquellen: [
        datenquelle({ id: 'dq-1', kennzeichen: 'DQ-1' }),
        datenquelle({ id: 'dq-2', kennzeichen: 'DQ-2', protokoll: 'modbus_tcp', adresse: '192.168.10.40:502', rueckmeldung: null }),
      ],
    });
    const uems = vi.spyOn(api, 'uemsGeraete').mockResolvedValue({
      geraete: [{
        id: 'gr-fr1', kennzeichen: 'GR-2', einbau_kennzeichen: 'GR-2', ausgebaut_am: null, data_source_id: 'dq-1',
        komponenten: [{ entity_id: 'fr1', gueltig_ab: '2026-09-01T00:00:00Z', gueltig_bis: null }],
      }],
    });
    const { container } = rendere();
    const fronius = await zeile('src-1');
    await waitFor(() => expect(fronius).toHaveTextContent('SunSpec-Modbus · 192.168.10.20:502'));
    expect(uems).toHaveBeenCalledWith('s-1');
    // S2-Rest (§6.2 Punkt 5): „Anschluss ohne Gerät" trägt dieselbe leise, gestrichelte Sprache wie ein
    // fehlendes Gerät heute - ein ruhiger „Verbinden"-Verweis statt eines auffälligen
    // „Gerät hinzufügen"-Knopfs. Dieser Block schaltet die Technik an (`isPlatformAdmin` oben) - mit ihr
    // bleibt die Kennung/Adresse sichtbar (Review 1 zu PR #2074, §6.2/§6.3/§6.8).
    const anschluss = container.querySelector('[data-aufbau-weg="dq-2"]') as HTMLElement;
    expect(anschluss).toHaveTextContent('Kennung DQ-2');
    expect(within(anschluss).getByRole('button', { name: 'Verbinden' })).toBeInTheDocument();
    expect(anschluss).toHaveTextContent('DQ-2');
    expect(container.querySelector('[data-aufbau-weg="dq-1"]')).toBeNull();
    expect(container.textContent).not.toMatch(/Datenquelle/);
    // Das Gerät hat eine eigene Seite - der Klick springt dorthin, kein Kurzblick mehr dazwischen.
    expect(within(fronius).getByRole('link', { name: /Fronius/ })).toHaveAttribute(
      'href',
      '#/anlage/s-1/geraet/VP-ABC123/src-1',
    );
  });

  it('ohne Antwort von `…/geraete` bleibt es fail-soft: die Geräte wie vorher, kein geratener Anschluss', async () => {
    stub();
    vi.spyOn(api, 'datenquellen').mockResolvedValue({ datenquellen: [datenquelle({ id: 'dq-1', kennzeichen: 'DQ-1' })] });
    vi.spyOn(api, 'uemsGeraete').mockRejectedValue(new ApiError(503, 'Unavailable'));
    const { container } = rendere();
    const fronius = await zeile('src-1');
    await waitFor(() => expect(api.uemsGeraete).toHaveBeenCalled());
    expect(fronius).not.toHaveTextContent('192.168.10.20');
    expect(container.querySelector('[data-aufbau-weg]')).toBeNull();
  });
});

describe('AufbauSection · ein Gerät mit eigener Seite springt direkt dorthin (kein Modal mehr)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('springt beim Tippen auf die Zeile direkt auf die Geräteseite - kein Kurzblick dazwischen', async () => {
    stub();
    rendere();
    const deye = await zeile('inv');
    // Titel UND Zeile sind dasselbe Ziel - „Bearbeiten", Sofortmaßnahmen und Entfernen stehen bereits dort.
    expect(within(deye).getByRole('link', { name: 'Deye SUN-30K' })).toHaveAttribute(
      'href',
      '#/anlage/s-1/geraet/VP-ABC123/inv',
    );
    fireEvent.click(deye);
    expect(window.location.hash).toBe('#/anlage/s-1/geraet/VP-ABC123/inv');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // S2 (E2 A, Bericht §6.2/§10 „keine Zeilenmenüs"): Zuordnung ändern, Komponente löschen und Regel mit
  // dieser Komponente erstellen hatten für ein Gerät MIT eigener Seite keinen anderen Weg als das jetzt
  // entfallene „…"-Zeilenmenü - sie bleiben bis S5/S7 (Geräteseite „Details", Technik-Schalter) ohne
  // eigenen Weg, genau wie der Bericht die Scheiben ordnet (§6.9: „Regeln mit diesem Gerät" zieht erst
  // dorthin). Der eine Weg, der nicht entfallen darf (vp-wr-loeschen-2, §13), ist oben geprüft.
});

describe('AufbauSection · der Kurzblick (E2) - für Geräte ohne eigene Seite', () => {
  afterEach(() => vi.restoreAllMocks());

  it('bietet einem Gerät ohne Seite weder Bearbeiten noch Geräteseite - der Stift bleibt im Aufbau', async () => {
    stub();
    const syntheticId = 'synthetic-pv';
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      entities: [
        ...entities.entities,
        {
          id: syntheticId,
          entityType: 'producer',
          typeLabel: 'Erzeuger',
          role: 'pv',
          label: 'Freistehende PV',
          control: false,
          deviceId: 'missing-device',
          capabilities: { measure: [{ channel: 'pv_power_kw', unit: 'kW' }] },
          guards: null,
          syncStatus: 'in_sync',
          observed: null,
          edgeSourceId: 'missing-source',
        },
      ],
    });
    vi.mocked(api.siteComponents).mockResolvedValue({
      componentAuthority: 'portal',
      components: [
        {
          id: syntheticId,
          role: 'pv-generation',
          entityType: 'producer',
          label: 'Freistehende PV',
          templateRef: 'builtin:missing:pv',
          definitionVersion: 1,
          edgeSourceId: 'missing-source',
        },
      ],
    } as never);
    rendere();

    const dialog = await kurzblick(zeileMit('Freistehende PV'));
    expect(within(dialog).queryByRole('link', { name: /Bearbeiten/ })).toBeNull();
    expect(within(dialog).queryByRole('link', { name: /Geräteseite/ })).toBeNull();
    expect(within(dialog).getByRole('link', { name: /umbenennen/ })).toHaveAttribute(
      'href',
      '#/anlage/s-1/modell?bearbeiten=1&komponente=synthetic-pv',
    );
  });

  // VOE-606: „bei »Nein« zählen die Werte nicht in die Bilanz, bis sie geklärt sind“ - ein Profil-Gerät hat
  // keine Geräteseite, der Rückweg ist deshalb der Hinweis auf der Anlage.
  it('führt ein mit „Nein“ beantwortetes Profil-Gerät von der Anlage zurück zum Vergleich', async () => {
    stub();
    const id = 'profil-pv';
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      entities: [
        ...entities.entities,
        {
          id,
          entityType: 'producer',
          typeLabel: 'Erzeuger',
          role: 'pv',
          label: 'ACME Solar',
          control: false,
          deviceId: 'missing-device',
          capabilities: { measure: [{ channel: 'pv_power_kw', unit: 'kW' }] },
          guards: null,
          syncStatus: 'in_sync',
          observed: null,
          edgeSourceId: null,
          sourceKind: 'certified',
        },
      ],
    });
    vi.mocked(api.siteComponents).mockResolvedValue({
      componentAuthority: 'portal',
      components: [
        {
          id,
          role: 'pv-generation',
          entityType: 'producer',
          label: 'ACME Solar',
          templateRef: 'certified:acmetest:profil_a',
          definitionVersion: 1,
          brand: 'acmetest',
          model: 'profil_a',
          templateVersion: 1,
          communication: 'modbus_profil',
          connection: { ip: '10.0.0.10', port: 502, vergleich: 'nein' },
        },
      ],
    } as never);
    vi.spyOn(api, 'componentTemplates').mockResolvedValue([{
      templateRef: 'certified:acmetest:profil_a', kind: 'certified', version: 1, brand: 'acmetest', brandLabel: 'ACME Prüfstand',
      model: 'profil_a', modelLabel: 'ACME Solar 5', deviceType: 'inverter', communication: 'modbus_profil',
      communicationLabel: 'Modbus TCP',
      transportSchema: [{ key: 'ip', label: 'IP-Adresse', type: 'text', required: true }, { key: 'port', label: 'Port', type: 'number', default: 502 }],
    }] as never);
    const test = vi.spyOn(api, 'testComponentConnection')
      .mockRejectedValueOnce(new Error('Box nicht erreichbar'))
      .mockResolvedValue({ results: [{ ok: true, reading: { pvKw: 6.4 } }] } as never);
    rendere();

    const hinweis = (await screen.findByText(/Diese Werte zählen noch nicht in Ihre Energiebilanz\./)).closest('[role="status"]') as HTMLElement;
    expect(hinweis).toHaveTextContent('„ACME Solar“');
    fireEvent.click(within(hinweis).getByRole('button', { name: 'Werte vergleichen' }));
    expect(await screen.findByRole('heading', { name: 'ACME Solar bearbeiten' })).toBeVisible();
    const frage = await screen.findByRole('group', { name: 'Stimmen die Werte mit der Anzeige am Gerät überein?' });
    expect(await screen.findByText('Die Prüfung ist fehlgeschlagen.')).toBeVisible();

    // Die Antwort bleibt auch ohne bestandenen Test speicherbar (geraeteprofil.md).
    fireEvent.click(within(frage).getByRole('button', { name: 'Ja, stimmt' }));
    expect(screen.getByText('1 Änderung bereit')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Änderungen speichern' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Erneut prüfen' }));
    const wert = await screen.findByText('6,4 kW');
    expect(wert.compareDocumentPosition(frage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(test).toHaveBeenLastCalledWith(site.id, expect.objectContaining({ entityId: id, connection: expect.objectContaining({ ip: '10.0.0.10' }) }));
  });

  it('öffnet eine nicht adressierbare Komponente per Adresse inline im Aufbau', async () => {
    stub(`#/anlage/${site.id}/modell?bearbeiten=1&komponente=grid`);
    rendere();
    expect(await screen.findByTestId('geraet-bearbeiten')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Netzanschluss bearbeiten' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Komponente umbenennen' })).toBeNull();
    expect(window.location.hash).toBe(`#/anlage/${site.id}/modell`);
  });

  // Das Umbenennen je Komponente und der markierte Speicher-Abschnitt („§5.3") sind seit diesem Wechsel Sache
  // der Geräteseite selbst (sie bietet beides inline, Inhalt der Geräteseite ist nicht Gegenstand dieser Fläche).

  /**
   * S1/E7 (Konzept §6.2, §6.10, Befund B2): eine frisch verbundene Box, die noch nie eine Fassung
   * angewandt hat und noch keinen Wechselrichter gemeldet hat - `batt` (battery-hybrid) wird zum
   * Ersatzgerät „dev:gw" OHNE eigene Seite -, zeigt dafür keine Geräte-Zeile mehr, die vier leere
   * Teile vorgaukelt: die Zeile heißt „Wechselrichter verbinden", gestrichelt, ein Tipp startet
   * direkt die Gerätesuche statt des Kurzblicks. Entfernen bleibt trotzdem erreichbar - über das
   * „…"-Menü derselben Zeile (vp-wr-loeschen-2, nächster Fall) -, das Konzept ersetzt den Fix aus
   * PR #2050 nicht (§13).
   */
  it('die gestrichelte „Wechselrichter verbinden"-Zeile öffnet beim Tippen die Gerätesuche, nicht den Kurzblick', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      localSetup: entities.localSetup.filter((l) => l.kind !== 'inverter'),
    });
    const F = geraetesucheFaelle(Date.now());
    const start = vi.spyOn(api, 'geraetesucheStarten').mockResolvedValue(structuredClone(F.laeuft));
    rendere();

    const zeile = await zeileMit('Wechselrichter verbinden');
    expect(within(zeile).getByText('Tippen, um zu suchen')).toBeInTheDocument();
    fireEvent.click(zeile);

    expect(await screen.findByRole('dialog', { name: 'Geräte suchen' })).toBeInTheDocument();
    expect(start).toHaveBeenCalledWith(site.id, 'gw', expect.any(String));
    // vp-anlage-konzept-n1 E6: die vereinheitlichte Rückfrage heißt seitdem ohne Anführungszeichen -
    // ein Tipp auf die Zeile öffnet trotzdem nur die Gerätesuche, nie die Entfernen-Rückfrage (die bleibt
    // dem „…"-Menü vorbehalten, siehe den nächsten Fall).
    expect(screen.queryByRole('dialog', { name: 'Wechselrichter entfernen?' })).toBeNull();
  });

  /**
   * vp-wr-loeschen-2 (Live-Fall „Zuhause", 28.11.2026): dieselbe Lage NOCH EINMAL beim Captain. Der
   * Kurzblick-Weg von PR #2050 war real, aber verdeckt (er lag im zugeklappten „Mehr zu Speicher");
   * das „…"-Zeilenmenü, in das PR #2050 den Eintrag ebenfalls legte, wurde für das Ersatzgerät gar
   * nicht gebaut (`mehr` hing an `href`, ein `dev:…`-Gerät hat keine Seite). Das Entfernen steht
   * jetzt DIREKT an der Zeile, heißt nach ihr („Wechselrichter entfernen …", Titel, Knopf und das
   * Wort zum Tippen sagen dasselbe), und die Rückfrage nennt Teile, Bleibendes und die Box-Folge.
   * S1: die Zeile selbst heißt seitdem „Wechselrichter verbinden" (gestrichelt, Tipp = Suche). S2
   * (keine Zeilenmenüs mehr): der Knopf öffnet die Rückfrage DIREKT, nicht den Kurzblick - dort läge
   * derselbe Knopf wieder im zugeklappten „Mehr zu Speicher", genau der behobene tote Punkt.
   */
  it('trägt einen eigenen Entfernen-Knopf an der gestrichelten Zeile, kein Zeilenmenü (vp-wr-loeschen-2)', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      localSetup: entities.localSetup.filter((l) => l.kind !== 'inverter'),
    });
    const abgemeldet = vi.spyOn(api, 'unregisterBattery').mockResolvedValue([] as never);
    rendere();

    // S2 (keine Zeilenmenüs mehr): die Zeile bleibt gestrichelt - sie trägt aber die echte, später
    // verwaiste battery-hybrid-Komponente, darum behält sie EINEN eigenen Knopf zum Entfernen (§13).
    const wr = await zeileMit('Wechselrichter verbinden');
    fireEvent.click(within(wr).getByRole('button', { name: 'Wechselrichter entfernen …' }));

    // vp-anlage-konzept-n1 E6: ohne Anführungszeichen, ohne Namen tippen (Bildschirm e15).
    const bestaetigen = await screen.findByRole('dialog', { name: 'Wechselrichter entfernen?' });
    // Die ehrliche Folgenliste: die Teile dieses Geräts gehen, die Grundausstattung bleibt, die Box folgt.
    const folgen = within(bestaetigen).getByTestId('gz-folgen');
    expect(folgen).toHaveTextContent('Die Teile Speicher und Solarmodule verschwinden aus dem Aufbau - Netzanschluss und Hausverbrauch bleiben Teil Ihrer Anlage.');
    expect(folgen).toHaveTextContent('Ihre VoltPilot-Box erhält den Stand ohne dieses Gerät und liest es nicht mehr.');
    expect(folgen).toHaveTextContent('Aufgezeichnete Messwerte bleiben');
    const confirm = within(bestaetigen).getByRole('button', { name: 'Entfernen' });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(abgemeldet).toHaveBeenCalledWith(site.id));
  });
});

/**
 * Die Pilsting-Lage (29.07.): alle gemeldeten Geräte sind verpinnt, nur an die
 * falschen Komponenten - der Baum muss trotzdem einen Weg zur Bereinigung haben.
 */
describe('AufbauSection · nicht mehr verbunden', () => {
  afterEach(() => vi.restoreAllMocks());

  const pilsting: SiteEntities = {
    registry: null,
    entities: [
      { ...entities.entities[2], id: 'wr1', label: 'Fronius WR1', edgeSourceId: 'src-weg', orphanedPin: true, capacityKwp: 9.8 },
      { ...entities.entities[2], id: 'wr2', label: 'Fronius WR2', edgeSourceId: 'src-a', orphanedPin: false },
      { ...entities.entities[2], id: 'geist', label: 'Geist', edgeSourceId: 'src-b', orphanedPin: false },
    ],
    localSetup: [
      { id: 'src-a', kind: 'source', role: 'pv-generation', brand: 'fronius_sunspec', model: null, label: 'Fronius Anlage', reportedAt: '', adoptedEntityId: 'wr2' },
      { id: 'src-b', kind: 'source', role: 'pv-generation', brand: 'fronius_sunspec', model: null, label: 'Fronius Anlage WR2', reportedAt: '', adoptedEntityId: 'geist' },
    ],
    staleOnDevice: [],
  };

  function stubPilsting() {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue(pilsting);
    vi.mocked(api.topology).mockResolvedValue({ ...topology, entities: [], topology: { schema_version: '1.0', nodes: [] } });
    vi.mocked(api.siteSources).mockResolvedValue([
      { ...sources[0], sourceId: 'src-a', label: 'Fronius Anlage', pvKw: 4 },
      { ...sources[0], sourceId: 'src-b', label: 'Fronius Anlage WR2', pvKw: 16.9 },
    ]);
  }

  it('warnt im Baum und bietet im Kurzblick „wieder verbinden" UND „löschen"', async () => {
    stubPilsting();
    rendere();
    const verwaist = await zeile('verwaist');
    expect(verwaist).toHaveTextContent('Nicht mehr verbunden');
    // Nichts ist frei - also auch kein Fund im Baum …
    expect(document.querySelector('[data-aufbau-geraet^="neu:"]')).toBeNull();
    // … und beide Hebel stehen trotzdem an der Warnung.
    const dialog = await kurzblick(verwaist);
    expect(within(dialog).getByText(/nicht mehr mit einem gemeldeten Gerät verbunden/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'wieder verbinden' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'löschen' })).toBeInTheDocument();
  });

  it('führt „wieder verbinden" in die Zuordnung', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      entities: [{ ...entities.entities[2], id: 'fr2', label: 'Fronius WR2', edgeSourceId: 'gone', orphanedPin: true }],
      localSetup: [
        { id: 'new-src', kind: 'source', role: 'pv-generation', brand: 'fronius_sunspec', model: null, label: 'Fronius WR2', reportedAt: '', adoptedEntityId: null },
      ],
    });
    vi.mocked(api.topology).mockResolvedValue({ ...topology, entities: [], topology: { schema_version: '1.0', nodes: [] } });
    vi.mocked(api.siteSources).mockResolvedValue([]);
    rendere();

    const dialog = await kurzblick(zeile('verwaist'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'wieder verbinden' }));
    expect(await screen.findByText('Zuordnung ändern')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Fronius WR2/ })).toBeInTheDocument();
  });

  // S2 (E2 A, §6.2/§10 „keine Zeilenmenüs"), Review-Nachbesserung zu PR #2064 Punkt 2: „Zuordnung ändern"
  // und „Woanders anhängen …" für ein Gerät MIT eigener Seite hatten keinen anderen Weg als das jetzt
  // entfallene Zeilenmenü - der Kurzblick selbst öffnet für solche Geräte seit „ein Gerät mit eigener Seite
  // springt direkt dorthin" ohnehin nicht mehr per Tipp. Jetzt im „⋯"-Menü der Geräteseite selbst
  // (`GeraetSeiteSection.test.tsx`), vorgezogen aus S5/S7 statt wie hier bis dahin ohne eigenen Weg.

  it('löscht eine Komponente erst nach den genannten Folgen', async () => {
    stubPilsting();
    const remove = vi.spyOn(entitiesApi, 'removeComponent').mockResolvedValue(undefined);
    rendere();

    const dialog = await kurzblick(zeile('verwaist'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'löschen' }));
    expect(await screen.findByRole('button', { name: 'Endgültig löschen' })).toBeInTheDocument();
    expect(screen.getByText(/„Fronius WR1“ verschwindet/)).toBeInTheDocument();
    expect(screen.getByText(/9,8/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Endgültig löschen' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('s-1', 'wr1'));
  });

  it('zeigt den ehrlichen Hinweis, wenn das Aufräumen dem Kunden fehlt (403)', async () => {
    stubPilsting();
    vi.spyOn(entitiesApi, 'removeComponent').mockRejectedValue(new ApiError(403, 'Forbidden'));
    rendere();

    const dialog = await kurzblick(zeile('verwaist'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'löschen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Endgültig löschen' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/VoltPilot/));
  });
});

describe('AufbauSection · Steuern freigeben an der Komponente', () => {
  afterEach(() => vi.restoreAllMocks());

  /** EIN selbst gebautes Gerät, wahlweise schon freigegeben. */
  function stubSelbstbau(freigegeben: boolean) {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({
      registry: null,
      entities: [
        {
          id: 'sb',
          entityType: freigegeben ? 'modbus-load' : 'modbus-generic',
          typeLabel: 'Messgerät',
          role: 'consumer',
          label: 'Heizstab Keller',
          control: freigegeben,
          deviceId: 'gw',
          capabilities: {
            measure: [{ channel: 'power_kw', unit: 'kW' }],
            ...(freigegeben ? { actuate: [{ command: 'on_off' }] } : {}),
          },
          guards: null,
          syncStatus: 'in_sync',
          observed: { health: 'ok', lastTelemetryAt: null, channels: [], appliedType: null, reportedAt: '' },
          edgeSourceId: null,
        },
      ],
      localSetup: [],
    } as unknown as SiteEntities);
    vi.mocked(api.topology).mockResolvedValue({
      schemaVersion: '1.0',
      entities: [],
      topology: { nodes: [], flows: [] },
    } as unknown as SiteTopology);
    vi.mocked(api.siteSources).mockResolvedValue([]);
  }

  it('sagt „Nur messen" - ein Gerät ohne Freigabe ist in Ordnung, kein Fehler', async () => {
    stubSelbstbau(false);
    rendere();
    const dialog = await kurzblick(zeileMit('Heizstab Keller'));
    const marke = within(dialog).getByText('Nur messen').closest('.vp-auf-marke') as HTMLElement;
    expect(marke.className).not.toContain('warn');
    expect(marke.getAttribute('title')).toContain('liefert Messwerte');
  });

  it('öffnet den Freigabe-Assistenten aus dem Kurzblick', async () => {
    stubSelbstbau(false);
    rendere();
    const dialog = await kurzblick(zeileMit('Heizstab Keller'));
    fireEvent.click(within(dialog).getByRole('button', { name: /Steuern freigeben/ }));
    expect(await screen.findByText('Wie wird geschaltet?')).toBeInTheDocument();
  });

  it('sagt nach der Freigabe, WER sie erteilt hat - und bietet den Rückweg', async () => {
    stubSelbstbau(true);
    rendere();
    const dialog = await kurzblick(zeileMit('Heizstab Keller'));
    expect(within(dialog).getByText('Von Ihnen freigegeben')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /Steuerung dieses Geräts/ }));
    expect(await screen.findByRole('button', { name: 'Freigabe zurücknehmen' })).toBeInTheDocument();
  });

  it('führt in den vorbefüllten Regel-Einstieg (Brücke)', async () => {
    stubSelbstbau(true);
    rendere();
    const dialog = await kurzblick(zeileMit('Heizstab Keller'));
    expect(
      within(dialog).getByRole('link', { name: /Regel mit dieser Komponente erstellen/ }).getAttribute('href'),
    ).toContain('/steuerung?komponente=');
  });
});

describe('AufbauSection · Hinzufügen (K6)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('bietet „Gerät hinzufügen" und im Menü VoltPilot-Box und Anlage an', async () => {
    stub();
    portalVerwaltet();
    rendere();
    await waitFor(() => expect(screen.getByRole('button', { name: /Gerät hinzufügen/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Box oder Anlage hinzufügen' }));
    expect(await screen.findByRole('menuitem', { name: /VoltPilot-Box hinzufügen/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Anlage hinzufügen/ })).toBeInTheDocument();
  });

  it('beginnt mit „Gerät hinzufügen" im Katalog - ein Modell öffnet seine Einrichten-Seite, der Pfeil führt zurück', async () => {
    stub();
    portalVerwaltet();
    vi.mocked(api.componentTemplates).mockResolvedValue([DEYE_12K] as never);
    rendere();
    await waitFor(() => expect(screen.getByRole('button', { name: /Gerät hinzufügen/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Gerät hinzufügen/ }));
    const katalog = await screen.findByRole('dialog', { name: 'Gerät hinzufügen' });
    fireEvent.change(within(katalog).getByRole('searchbox', { name: 'Katalog durchsuchen' }), { target: { value: '12k' } });
    // Der Treffer ist markiert (<mark>) - jsdom setzt dort Leerzeichen in den Namen.
    fireEvent.click(await within(katalog).findByRole('button', { name: /SUN-\s*12K\s*-SG04LP3-EU/ }));

    const seite = await screen.findByRole('dialog', { name: 'Gerät einrichten' });
    expect(within(seite).getByText('Anschluss')).toBeInTheDocument();
    expect(within(seite).getByText('Test mit echten Werten')).toBeInTheDocument();
    fireEvent.click(within(seite).getByRole('button', { name: 'Zurück zum Katalog' }));
    expect(await screen.findByRole('dialog', { name: 'Gerät hinzufügen' })).toBeInTheDocument();
  });

  it('stellt im Katalog obenan, was die Box meldet - „Übernehmen" öffnet die Zuordnung', async () => {
    stub();
    portalVerwaltet();
    rendere();
    await waitFor(() => expect(screen.getByRole('button', { name: /Gerät hinzufügen/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Gerät hinzufügen/ }));
    const katalog = await screen.findByRole('dialog', { name: 'Gerät hinzufügen' });
    const gemeldet = await within(katalog).findByRole('region', { name: 'Von Ihrer Box gemeldet' });
    fireEvent.click(within(gemeldet).getByRole('button', { name: /go-e gefunden/ }));
    expect(await screen.findByText('Gerät zuordnen')).toBeInTheDocument();
  });

  it('öffnet über den Katalog auch die Wege ohne Vorlage - hier die Ladesäule mit OCPP', async () => {
    stub();
    portalVerwaltet();
    rendere();
    await waitFor(() => expect(screen.getByRole('button', { name: /Gerät hinzufügen/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Gerät hinzufügen/ }));
    const katalog = await screen.findByRole('dialog', { name: 'Gerät hinzufügen' });
    // S2 (Bericht §6.3): der OCPP-Weg steht als „Andere Wallbox" innerhalb der Kachel „Wallbox".
    fireEvent.click(await within(katalog).findByRole('button', { name: 'Wallbox' }));
    fireEvent.click(await within(katalog).findByRole('button', { name: /Andere Wallbox/ }));
    expect(await screen.findByTestId('typ-ladesaeule')).toBeInTheDocument();
  });

  it('meldet eine VoltPilot-Box mit der Geräte-ID an', async () => {
    stub();
    rendere();
    fireEvent.click(await screen.findByRole('button', { name: 'Box oder Anlage hinzufügen' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /VoltPilot-Box hinzufügen/ }));
    expect(await screen.findByRole('dialog', { name: 'VoltPilot-Box hinzufügen' })).toBeInTheDocument();
  });

  it('legt eine weitere Anlage AM Standort an', async () => {
    stub();
    vi.mocked(api.standorte).mockResolvedValue(standortMit([{ id: 's-1', name: 'Testanlage' }]));
    rendere();
    await screen.findByLabelText('Standort Sonnenhof');
    fireEvent.click(screen.getByRole('button', { name: 'Box oder Anlage hinzufügen' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Anlage hinzufügen/ }));
    expect(await screen.findByTestId('anlage-anlegen')).toHaveAttribute('data-standort', 'st-1');
  });

  it('bleibt auf einer box-verwalteten Anlage ehrlich - kein Gerät aus dem Portal', async () => {
    stub();
    vi.mocked(api.siteComponents).mockResolvedValue({
      componentAuthority: 'box',
      components: [{ id: 'batt', definitionVersion: 1, syncStatus: 'in_sync' }],
    } as never);
    rendere();
    expect(await screen.findByText(/Diese Anlage wird an Ihrer VoltPilot-Box verwaltet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Gerät an .* hinzufügen/ })).toBeNull();
    const knopf = screen.getByRole('button', { name: /Gerät hinzufügen/ });
    expect(knopf).toBeDisabled();
    // Nie ein stummer grauer Knopf: der Grund steht EINMAL über der Tabelle
    // (oben geprüft) und am Knopf - nicht ein zweites Mal als Satz darunter.
    expect(knopf).toHaveAttribute('title', 'Geräte dieser Anlage verwalten Sie an Ihrer VoltPilot-Box.');
    expect(screen.queryByText('Geräte dieser Anlage verwalten Sie an Ihrer VoltPilot-Box.')).toBeNull();
  });

  it('erfindet bei einer unbekannten Berechtigung keine Verwaltung durch die Box', async () => {
    stub();
    vi.mocked(api.siteComponents).mockResolvedValue({
      componentAuthority: 'read-only',
      components: [{ id: 'batt', definitionVersion: 1, syncStatus: 'in_sync' }],
    } as never);
    rendere();
    expect(await screen.findAllByText(/keine Gerätebearbeitung im Portal freigegeben/)).not.toHaveLength(0);
    expect(screen.queryByText(/wird an Ihrer VoltPilot-Box verwaltet/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Gerät an .* hinzufügen/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Gerät hinzufügen/ })).toBeDisabled();
  });

  it('fordert ohne Box aktiv zur ersten VoltPilot-Box auf', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({ registry: null, entities: [], localSetup: [], staleOnDevice: [] });
    vi.mocked(api.siteSources).mockResolvedValue([]);
    rendere({ devices: [] });
    fireEvent.click(await screen.findByRole('button', { name: /Noch keine VoltPilot-Box – jetzt hinzufügen/ }));
    expect(await screen.findByRole('dialog', { name: 'VoltPilot-Box hinzufügen' })).toBeInTheDocument();
  });

  /**
   * Review-Nachbesserung (zweite Runde): eine leere, geladene Liste (keine Box, keine Geräte) ist ein
   * ehrliches Ergebnis - der Satz darf nicht verschwinden, nur weil `karten` leer statt `null` ist.
   */
  it('zeigt auch ganz ohne Box den warnenden Satz, nicht nur eine leere Fläche', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({ registry: null, entities: [], localSetup: [], staleOnDevice: [] });
    vi.mocked(api.siteSources).mockResolvedValue([]);
    rendere({ devices: [] });
    const satz = await waitFor(() => {
      const el = document.querySelector('.vp-auf-satz');
      if (!el) throw new Error('kein Satz');
      return el as HTMLElement;
    });
    expect(satz.className).toContain('is-warn');
    expect(satz.textContent).toContain('Noch kein Gerät verbunden');
  });

  it('sagt an einer leeren Box, dass dort noch kein Gerät hängt', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({ registry: null, entities: [], localSetup: [], staleOnDevice: [] });
    vi.mocked(api.siteSources).mockResolvedValue([]);
    rendere();
    expect(await screen.findByText('Noch kein Gerät an dieser Box')).toBeInTheDocument();
  });
});

describe('AufbauSection · Rechte (UEMS AP-03 IP-12)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('ohne „geraet.einrichten“ wird „Gerät hinzufügen“ zum Satz, das Menü nennt nur noch die Anlage', async () => {
    const me = rechteSeed('JW').me;
    const ohne = (rechte: readonly string[]) => rechte.filter((r) => r !== 'geraet.einrichten');
    setSelbstauskunft({
      ...me,
      unternehmen_rechte: ohne(me.unternehmen_rechte),
      standorte: me.standorte.map((st) => ({ ...st, rechte: ohne(st.rechte) })),
    });
    stub();
    portalVerwaltet();
    rendere();
    const menue = await screen.findByRole('button', { name: 'Box oder Anlage hinzufügen' });
    expect(screen.queryByRole('button', { name: /Gerät hinzufügen/ })).toBeNull();
    expect(screen.getAllByRole('note').length).toBeGreaterThan(0);
    fireEvent.click(menue);
    expect(await screen.findByRole('menuitem', { name: /Anlage hinzufügen/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /VoltPilot-Box hinzufügen/ })).toBeNull();
  });
});

describe('AufbauSection · mehrere Boxen und Anlagen (UEMS)', () => {
  afterEach(() => vi.restoreAllMocks());

  const garage: Device = { ...boxDevice, id: 'gw2', externalRef: 'VP-XYZ789', name: 'Garage' };

  it('stellt die führende Box zuerst - ihre Geräte darunter, die zweite Box ehrlich leer', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      registry: { revision: 'r1', composedAt: '', deviceId: 'gw2', reportedRevision: 'r1', reportedAt: '' },
    });
    rendere({ devices: [boxDevice, garage] });

    await zeile('inv');
    const boxen = screen.getAllByRole('link', { name: /^(Garage|VoltPilot-Box)$/ });
    expect(boxen.map((b) => b.getAttribute('href'))).toEqual([
      '#/anlage/s-1/box/VP-XYZ789',
      '#/anlage/s-1/box/VP-ABC123',
    ]);
    const zeileVon = (el: Element) => el.closest('[role="row"]') as HTMLElement;
    expect(zeileVon(boxen[0])).toHaveTextContent('führend');
    expect(zeileVon(boxen[1])).not.toHaveTextContent('führend');
    // S2 (E2 A, Bericht §6.2): der Baum steht VOR den Box-Zeilen, nicht mehr dahinter - die führende Box
    // steht als erste Box-Zeile, die zweite danach. S7-Rest (§6.2 Punkt d): die Box-Zeile trägt ihre
    // Kennung nicht mehr sichtbar - über ihren Link (per href eindeutig) statt über Zeilentext finden.
    const rows = screen.getAllByRole('row');
    const reihen = rows.map((r) => r.textContent ?? '');
    const garageAt = rows.indexOf(zeileVon(boxen[0]));
    const zweiteAt = rows.indexOf(zeileVon(boxen[1]));
    const deyeAt = reihen.findIndex((t) => t.includes('Deye SUN-30K'));
    expect(deyeAt).toBeLessThan(garageAt);
    expect(garageAt).toBeLessThan(zweiteAt);
    expect(reihen[zweiteAt + 1]).toContain('Noch kein Gerät an dieser Box');
    expect(screen.getByLabelText('Standort')).toHaveTextContent('2 Boxen');
  });

  it('lädt eine Nachbar-Anlage erst beim Aufklappen - ihre Geräte führen auf ihre Seiten', async () => {
    stub();
    const halle: Site = { ...site, id: 's-2', name: 'Halle' };
    const halleBox: Device = { ...boxDevice, id: 'gw3', siteId: 's-2', externalRef: 'VP-HAL001' };
    vi.mocked(api.standorte).mockResolvedValue(
      standortMit([
        { id: 's-1', name: 'Testanlage' },
        { id: 's-2', name: 'Halle' },
      ]),
    );
    vi.mocked(api.siteEntities).mockImplementation(async (id: string) =>
      id === 's-2'
        ? {
            registry: null,
            entities: [
              { ...entities.entities[2], id: 'pv-h', label: 'Dach Halle', deviceId: 'gw3', edgeSourceId: 'src-h' },
            ],
            localSetup: [
              { id: 'src-h', kind: 'source', role: 'pv-generation', brand: 'fronius_sunspec', model: null, label: 'Dach Halle', reportedAt: '', adoptedEntityId: 'pv-h' },
            ],
            staleOnDevice: [],
          }
        : entities,
    );
    rendere({ sites: [site, halle], devices: [boxDevice, halleBox] });

    const nachbar = await screen.findByRole('button', { name: /Anlage Halle/ });
    expect(nachbar).toHaveAttribute('aria-expanded', 'false');
    expect(api.siteEntities).not.toHaveBeenCalledWith('s-2');
    expect(screen.getByRole('link', { name: 'Zu Anlage Halle wechseln' })).toHaveAttribute('href', '#/anlage/s-2/modell');

    fireEvent.click(nachbar);
    await waitFor(() => expect(screen.getByRole('button', { name: /Anlage Halle/ })).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(api.siteEntities).toHaveBeenCalledWith('s-2'));

    const geraet = await screen.findByRole('link', { name: /Dach Halle/ });
    expect(geraet.getAttribute('href')).toContain('#/anlage/s-2/geraet/VP-HAL001/');
    // Keine Handlungen an einer fremden Anlage von hier aus - nur der Weg dorthin.
    expect(screen.queryByRole('button', { name: /Dach Halle/ })).toBeNull();
  });
});

describe('AufbauSection · der Sprung auf EINE Komponente', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.location.hash = '';
  });

  it('springt auf das Gerät der genannten Komponente und hebt es kurz hervor', async () => {
    vi.spyOn(auth, 'isPlatformAdmin').mockReturnValue(false);
    stub(`#/anlage/s-1/modell?komponente=grid`);
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    rendere();
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector('[data-aufbau-geraet="inv"]')?.className).toContain('is-angesprungen'));
  });

  it('reißt niemanden mit, wenn keine Komponente genannt ist', async () => {
    stub();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    rendere();
    await zeile('inv');
    expect(scroll).not.toHaveBeenCalled();
  });

  it('behauptet nichts über eine Komponente, die es nicht gibt', async () => {
    stub(`#/anlage/s-1/modell?komponente=gibt-es-nicht`);
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    rendere();
    await zeile('inv');
    expect(scroll).not.toHaveBeenCalled();
    expect(document.querySelector('.is-angesprungen')).toBeNull();
  });
});

/*
  Die technische Sicht steht - wie vorher - ausschließlich hinter dem EINEN Tor
  `showTechnicalLayer()`: der Kunde sieht nichts davon, ein Plattform-Admin
  sieht sie ZUSÄTZLICH, an denselben Zeilen.
*/
describe('AufbauSection · die technische Sicht', () => {
  afterEach(() => { vi.restoreAllMocks(); setTechnikSchalter(false); });

  async function adminRender() {
    vi.spyOn(auth, 'isPlatformAdmin').mockReturnValue(true);
    setTechnikSchalter(true);
    stub();
    rendere();
    await zeile('inv');
  }

  // S2 (E2 A, Bericht §6.2/§6.8/§10 „keine Zeilenmenüs"): der Zeilenmenü-Eintrag „Technisch …" war für
  // ein Gerät MIT eigener Seite der einzige Weg zum technischen Rumpf des Kurzblicks (Strategien, Rollen,
  // Entfernen mit purgePoint) - Kurzblick selbst öffnet für solche Geräte seit „ein Gerät mit eigener
  // Seite springt direkt dorthin" ohnehin nicht mehr per Tipp. Der Bericht gibt dem Schalter „Technik"
  // (S7, E5) die eigene, dauerhafte Stelle auf der Geräteseite (gestrichelter Block „Technik" - Rollen
  // und Zuordnung, Diagnose); bis dahin bleibt dieser Rumpf für Geräte mit Seite ohne eigenen Weg.

  it('bietet die technische Übernahme NEBEN der geführten', async () => {
    await adminRender();
    const neu = await zeile('neu:goe-1');
    expect(within(neu).getByRole('button', { name: 'Übernehmen' })).toBeInTheDocument();
    fireEvent.click(within(neu).getByRole('button', { name: 'technisch' }));
    expect(await screen.findByText('Gerät übernehmen')).toBeInTheDocument();
    expect(screen.getByLabelText('Als Typ übernehmen')).toBeInTheDocument();
  });

  it('legt eine Komponente technisch an - nur nicht zusammengesetzte Typen', async () => {
    await adminRender();
    await waitFor(() => expect(entitiesApi.typeCatalog).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /Komponente technisch anlegen/ }));
    expect(await screen.findByText('Entität anlegen')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: 'Typ' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Wallbox']);
  });

  it('legt einen Fühler an, ohne einen Messkanal zu verlangen (Steuerlogik-Konzept Stufe 1)', async () => {
    // Fühler ist wie modbus-generic measure-only (composed=false, controllable=false),
    // aber seine Werte kommen über den Messpunkt-Katalog der Box, nie über einen hier
    // getippten Kanalnamen - die Pflichtfrage nach einem Messkanal wäre hier sinnlos.
    vi.spyOn(auth, 'isPlatformAdmin').mockReturnValue(true);
    setTechnikSchalter(true);
    stub();
    vi.spyOn(entitiesApi, 'typeCatalog').mockResolvedValue({
      catalog_version: '1.0.0',
      types: [
        ...CATALOG.types,
        { type: 'fuehler', label: 'Fühler', category: 'meter', controllable: false, composed: false, default_failsafe: 'measure-only' },
      ],
    } as never);
    const create = vi.spyOn(entitiesApi, 'create').mockResolvedValue(undefined as never);
    rendere();
    await zeile('inv');
    await waitFor(() => expect(entitiesApi.typeCatalog).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /Komponente technisch anlegen/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Entität anlegen' });
    fireEvent.click(within(dialog).getByRole('combobox', { name: 'Typ' }));
    fireEvent.click(screen.getByRole('option', { name: 'Fühler' }));

    expect(within(dialog).queryByLabelText('Messkanäle (kommagetrennt)')).toBeNull();
    expect(within(dialog).getByText(/Messkanal hinzufügen/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(site.id,
      expect.objectContaining({ entityType: 'fuehler', capabilities: undefined })));
  });

  it('zeigt den Registry-Stand und die Rollen-Zuordnung', async () => {
    await adminRender();
    expect(await screen.findByText('Diese Anlage wurde noch nicht an das Gerät übertragen.')).toBeInTheDocument();
    expect(await screen.findByText('Rollen & Zuordnung')).toBeInTheDocument();
  });

  it('hält ALLES davon hinter dem EINEN Tor - ein Kunde sieht nichts davon', async () => {
    vi.spyOn(auth, 'isPlatformAdmin').mockReturnValue(false);
    stub();
    rendere();
    // Kein Kurzblick mehr für dieses Gerät - der Klick würde auf die Geräteseite springen; die Abwesenheit
    // technischer Elemente gilt ohnehin für die ganze Fläche, nicht nur innerhalb eines Dialogs.
    await zeile('inv');
    expect(screen.queryAllByTestId('tech-zeile')).toHaveLength(0);
    expect(screen.queryByText('Rollen & Zuordnung')).toBeNull();
    expect(screen.queryByRole('button', { name: /Technisch bearbeiten/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Komponente technisch anlegen/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^technisch/ })).toBeNull();
    expect(api.entityStrategies).not.toHaveBeenCalled();
  });
});

describe('AufbauSection · Gerätesuche (Konzept „Geräte suchen“)', () => {
  afterEach(() => vi.restoreAllMocks());
  const F = geraetesucheFaelle(Date.now());
  const bestanden = { results: [{ ok: true, reading: { value: 7.4, unit: 'kW' } }] };

  it('`?neu=suche&box=` öffnet „Geräte suchen“ an genau dieser Box; der Parameter ist danach verbraucht', async () => {
    stub(`#/anlage/${site.id}/modell?neu=suche&box=gw`);
    portalVerwaltet();
    const start = vi.spyOn(api, 'geraetesucheStarten').mockResolvedValue(structuredClone(F.fertig));
    rendere();
    const dialog = await screen.findByRole('dialog', { name: 'Geräte suchen' });
    // Der Dialog steht schon da („Suche wird gestartet …“), bevor sein Effekt die Suche startet; ob React den Effekt
    // vor oder nach diesem Fund ausführt, hängt am Takt der Maschine. Das Ergebnis zeigt er erst mit der Antwort
    // auf genau diesen Start - erst danach ist der Aufruf sicher geschehen.
    expect(await within(dialog).findByTestId('gs-ergebnis')).toBeInTheDocument();
    expect(start).toHaveBeenCalledWith(site.id, 'gw', expect.stringMatching(/^portal-/));
    expect(window.location.hash).toBe(`#/anlage/${site.id}/modell`);
  });

  it('an einer leeren Box steht „Geräte suchen“ neben „Noch kein Gerät an dieser Box“', async () => {
    stub();
    portalVerwaltet();
    vi.mocked(api.siteEntities).mockResolvedValue({ registry: null, entities: [], localSetup: [], staleOnDevice: [] });
    vi.mocked(api.siteSources).mockResolvedValue([]);
    const start = vi.spyOn(api, 'geraetesucheStarten').mockResolvedValue(structuredClone(F.laeuft));
    rendere();
    fireEvent.click(await screen.findByRole('button', { name: 'Geräte suchen an VoltPilot-Box' }));
    expect(await screen.findByRole('heading', { name: 'Suche im Heimnetz …' })).toBeInTheDocument();
    expect(start).toHaveBeenCalledWith(site.id, 'gw', expect.any(String));
  });

  /**
   * Captain-Befund (vp-aufbau-geraete): der Kunde fand „Geräte suchen“ beim Einrichten nicht und
   * verzweifelte. „Geräte suchen“ ist jetzt die Haupthandlung der Werkzeugleiste - ein Klick, kein
   * Umweg über den Katalog; „Gerät hinzufügen“ bleibt daneben als zweite Wahl.
   */
  it('„Geräte suchen“ steht als Haupthandlung in der Werkzeugleiste - ein Klick, kein Katalog-Umweg', async () => {
    stub();
    portalVerwaltet();
    const start = vi.spyOn(api, 'geraetesucheStarten').mockResolvedValue(structuredClone(F.laeuft));
    rendere();

    const haupt = await screen.findByRole('button', { name: 'Geräte suchen' });
    expect(haupt.className).toContain('vp-btn--primary');
    const hinzufuegen = screen.getByRole('button', { name: 'Gerät hinzufügen' });
    expect(hinzufuegen.className).toContain('vp-btn--outline');

    fireEvent.click(haupt);
    expect(await screen.findByRole('dialog', { name: 'Geräte suchen' })).toBeInTheDocument();
    expect(start).toHaveBeenCalledWith(site.id, 'gw', expect.any(String));
  });

  it('der Katalog „Gerät hinzufügen“ beginnt mit „Im Heimnetz suchen“', async () => {
    stub();
    portalVerwaltet();
    const start = vi.spyOn(api, 'geraetesucheStarten').mockResolvedValue(structuredClone(F.laeuft));
    rendere();
    fireEvent.click(await screen.findByRole('button', { name: 'Gerät hinzufügen' }));
    const katalog = await screen.findByRole('dialog', { name: 'Gerät hinzufügen' });
    fireEvent.click(await within(katalog).findByRole('button', { name: /Im Heimnetz suchen/ }));
    expect(await screen.findByRole('dialog', { name: 'Geräte suchen' })).toBeInTheDocument();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('„Übernehmen“ öffnet den Anlege-Fluss vorbelegt, der Test startet von selbst; danach zurück zur Liste', async () => {
    stub(`#/anlage/${site.id}/modell?neu=suche&box=gw`);
    portalVerwaltet();
    vi.mocked(api.componentTemplates).mockResolvedValue(GS_TEMPLATES as never);
    vi.spyOn(api, 'geraetesucheStarten').mockResolvedValue(structuredClone(F.breit));
    const test = vi.spyOn(api, 'testComponentConnection').mockResolvedValue(bestanden as never);
    vi.spyOn(api, 'matchComponent').mockResolvedValue(undefined);
    const anlegen = vi.spyOn(api, 'createComponent').mockResolvedValue({
      componentAuthority: 'portal',
      components: [{ id: 'goe-neu', role: 'consumer', templateRef: GS_GOE.templateRef, definitionVersion: 1, syncStatus: 'pending' }],
    } as never);
    rendere();

    fireEvent.click(await screen.findByRole('button', { name: 'go-e Wallbox übernehmen' }));
    const seite = await screen.findByRole('dialog', { name: 'Gerät einrichten' });
    expect((within(seite).getByLabelText(/IP-Adresse der Wallbox/) as HTMLInputElement).value).toBe('192.168.178.52');
    expect(within(seite).getByTestId('aus-der-suche')).toHaveTextContent('Aus der Gerätesuche: IP-Adresse der Wallbox, Port.');
    await waitFor(() => expect(test).toHaveBeenCalledWith(site.id, expect.objectContaining({
      deviceId: 'gw', templateRef: GS_GOE.templateRef, connection: { ip: '192.168.178.52', port: 80 },
    })), { timeout: 3_000 });
    expect(await within(seite).findByTestId('richtung-pruefen')).toBeInTheDocument();
    expect(within(seite).getByRole('button', { name: 'Zurück zur Gerätesuche' })).toBeInTheDocument();
    const speichern = within(seite).getByTestId('einrichten-speichern');
    await waitFor(() => expect(speichern).toBeEnabled());
    fireEvent.click(speichern);
    await waitFor(() => expect(anlegen).toHaveBeenCalled());

    const suche = await screen.findByRole('dialog', { name: 'Geräte suchen' });
    expect(await within(suche).findByText(/„go-e Charger“ ist angelegt\./)).toBeInTheDocument();
    expect(within(suche).getByRole('region', { name: 'Übernommen' })).toHaveTextContent('go-e Charger');
    // Kein Sprung auf das neue Gerät - der Weg führt zurück zur Liste (m5c).
    expect(window.location.hash).toBe(`#/anlage/${site.id}/modell`);
  });
});

// Ladesäule entfernen (vp-ladesaeule-entfernen): S2 (E2 A, Bericht §6.2/§10 „keine Zeilenmenüs") nahm der
// Zeile ihr „…"-Menü, den einzigen Weg, den diese vier Fälle hier prüften. Die Ladesäule hat aber eine
// eigene Seite (OcppWallboxPage), die dieselbe LadesaeuleEntfernenDialog-Komponente längst unabhängig
// trägt und testet (OcppWallboxPage.test.tsx: „bietet im '…'-Menü …", „fragt nach den Folgen …", „zeigt
// den Grund des Servers …", „ohne 'ladepunkt.anbinden' fehlt der Eintrag …") - kein Verlust, nur ein
// doppelter, nun toter Pfad weniger.

/**
 * Captain-Befund (vp-aufbau-hinweise, Nachtrag zu PR #2050): eine frisch verbundene Box ohne je
 * angewandte Fassung meldet `held` genau wie eine Anlage, deren Anbindung einmal bestand und jetzt
 * fehlt - die beiden Zeilen darüber behaupteten dann eine Geschichte, die es nie gab, und
 * widersprachen der Telemetrie-Zeile darüber („Wartet auf die ersten Daten"). Ein Zustand, eine
 * Aussage: `everApplied=false` trägt EINEN Hinweis statt zweier sich widersprechender.
 */
describe('AufbauSection · der eine Satz oben (Captain-Befund B1, S1/D5, vormals vp-aufbau-hinweise)', () => {
  afterEach(() => vi.restoreAllMocks());

  /**
   * S1 (Befund B1): die früheren drei Hinweise zur selben Lage (`sollIstText`/`haltGrund` in der
   * Hinweis-Liste, daneben der Satz) sind EIN Satz oben auf der Seite (`.vp-auf-satz`, `zentraleSatz`
   * mit `everApplied`) - er behauptet ohne je angewandte Fassung keine erfundene Geschichte.
   */
  /**
   * Review-Nachbesserung (29.11.2026): der Satz stand früher DOPPELT - „Box verbunden." oben UND
   * nochmal als erster, erledigter Schritt. Solange die Schritte-Liste steht, IST ihr Titel der
   * eine Satz - keine eigene `.vp-auf-satz`-Zeile daneben.
   */
  it('verdoppelt den Satz nicht - solange Schritte offen sind, ist „Noch n Schritte" der eine Satz', async () => {
    stub();
    // Kein unübernommener Fund („goe-1") - sonst bliebe der Satz unabhängig von `everApplied` bei „1 neues
    // Gerät wartet auf Übernahme" stehen und die Zustände wären nicht zu unterscheiden.
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      localSetup: entities.localSetup.filter((l) => l.id !== 'goe-1'),
    });
    portalVerwaltet({
      appliedAt: null,
      components: [{ id: 'batt', role: 'inverter', entityType: 'battery-hybrid', templateRef: 'builtin:deye:sun-30k', definitionVersion: 1, syncStatus: 'held' }],
    });
    rendere();
    await screen.findByText('Deye SUN-30K');
    expect(document.querySelector('.vp-auf-satz')).toBeNull();
    const titel = document.querySelector('.vp-auf-schritte-titel') as HTMLElement;
    expect(titel.textContent).toMatch(/^Noch \d+ Schritte?$/);
    expect(screen.queryByText(/letzten Gerätestand|zuletzt angewandten|neu eingerichtet/)).toBeNull();
  });

  /**
   * Review-Nachbesserung: der Kopf-Punkt der Schritte-Liste liest dieselbe Ableitung (D5) wie der
   * Satz - niemals das stille Grau der Geräte-Gesundheit für eine GESUNDE Box mitten in der
   * Einrichtung (das läse sich wie „Box antwortet nicht"), sondern die Handlungsfarbe.
   */
  it('zeigt an einer gesunden, noch nicht fertigen Anlage die Handlungsfarbe - nie Grau', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      localSetup: entities.localSetup.filter((l) => l.id !== 'goe-1'),
    });
    portalVerwaltet({
      appliedAt: null,
      components: [{ id: 'batt', role: 'inverter', entityType: 'battery-hybrid', templateRef: 'builtin:deye:sun-30k', definitionVersion: 1, syncStatus: 'held' }],
    });
    rendere();
    await screen.findByText('Deye SUN-30K');
    const titel = document.querySelector('.vp-auf-schritte-titel') as HTMLElement;
    expect(titel.className).not.toContain('is-off');
    expect(titel.className).not.toContain('is-warn');
    expect(titel.className).toContain('is-gang');
  });

  /**
   * Ohne Schritte-Liste (box-verwaltete Anlage, kein Portal-Weg zum Einrichten) steht der Satz
   * weiter für sich - grün, sobald alles läuft.
   */
  it('zeigt ohne Schritte-Liste weiter den eigenständigen Satz - grün, sobald alles läuft', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      localSetup: entities.localSetup.filter((l) => l.id !== 'goe-1'),
    });
    portalVerwaltet({
      componentAuthority: 'box',
      appliedAt: '2026-01-01T00:00:00Z',
      components: [{ id: 'batt', role: 'inverter', entityType: 'battery-hybrid', templateRef: 'builtin:deye:sun-30k', definitionVersion: 1, syncStatus: 'in_sync' }],
    });
    rendere();
    await screen.findByText('Deye SUN-30K');
    const satz = document.querySelector('.vp-auf-satz') as HTMLElement;
    expect(satz.textContent).toBe('Alles verbunden.');
    expect(satz.className).toContain('is-ok');
    expect(document.querySelector('.vp-auf-schritte')).toBeNull();
  });
});

describe('AufbauSection · „Noch n Schritte" (E7, S1)', () => {
  afterEach(() => vi.restoreAllMocks());

  /**
   * Review-Nachbesserung: eine Box, die nicht antwortet, ist nicht „erledigt" - der Schritt „Box
   * verbunden" bleibt offen, UND der Kopf warnt (orange) über dieselbe Ableitung (D5).
   */
  /**
   * Review-Nachbesserung (29.11.2026, zweite Runde): eine Box, die seit Minuten nicht antwortet, ist
   * eine Störung, kein Einrichtungsschritt - die Liste tritt zurück, der eine Satz benennt sie.
   */
  it('zeigt bei einer Box, die nicht antwortet, nur den benennenden Satz - keine Schritte-Liste', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({ ...entities, localSetup: [] });
    portalVerwaltet({ appliedAt: null });
    rendere({ devices: [{ ...boxDevice, lastSeenAt: new Date(Date.now() - 47 * 60_000).toISOString() }] });

    const satz = await waitFor(() => {
      const el = document.querySelector('.vp-auf-satz');
      if (!el) throw new Error('kein Satz');
      return el as HTMLElement;
    });
    expect(satz.className).toContain('is-warn');
    expect(satz.textContent).toContain('Ihre Box meldet sich gerade nicht');
    expect(document.querySelector('.vp-auf-schritte')).toBeNull();
  });

  /**
   * Review-Nachbesserung (zweite Runde, Punkt 2): ein Gerät kann nicht aktueller sein als die Box,
   * die es liest - eine seit Minuten stille Box darf keine grüne „Liefert Daten"-Zeile dahinter
   * stehen lassen.
   */
  it('zeigt ein Gerät hinter einer stillen Box nicht mehr als „Liefert Daten"', async () => {
    stub();
    portalVerwaltet({ appliedAt: '2026-01-01T00:00:00Z' });
    rendere({ devices: [{ ...boxDevice, lastSeenAt: new Date(Date.now() - 47 * 60_000).toISOString() }] });

    await waitFor(() => expect(document.querySelector('.vp-auf-satz')).not.toBeNull());
    const zeile = await waitFor(() => {
      const el = document.querySelector('[data-aufbau-geraet="inv"]');
      if (!el) throw new Error('keine Gerätezeile');
      return el as HTMLElement;
    });
    expect(zeile).not.toHaveTextContent('Liefert Daten');
    expect(zeile).toHaveTextContent('Meldet sich gerade nicht');
  });

  it('zeigt die Liste auf einer frischen Anlage, „Wechselrichter verbinden" als nächstes, „Suchen" startet die Suche', async () => {
    stub();
    // Ganz frisch: keine Quelle gemeldet - sonst zählte „Wechselrichter verbinden" schon über die
    // Fronius-PV-Quelle (die kein Hauptgerät ist) als erledigt.
    vi.mocked(api.siteEntities).mockResolvedValue({ ...entities, localSetup: [] });
    portalVerwaltet({ appliedAt: null });
    const F = geraetesucheFaelle(Date.now());
    const start = vi.spyOn(api, 'geraetesucheStarten').mockResolvedValue(structuredClone(F.laeuft));
    rendere();

    const karte = await waitFor(() => {
      const el = document.querySelector('.vp-auf-schritte');
      if (!el) throw new Error('keine Schritte-Karte');
      return el as HTMLElement;
    });
    expect(karte).toHaveAttribute('aria-label', 'Noch 4 Schritte');
    expect(within(karte).getByText('Box verbunden').closest('li')).toHaveClass('is-done');
    expect(within(karte).getByText('Wechselrichter verbinden').closest('li')).toHaveClass('is-current');
    expect(within(karte).getByText('Strompreis angeben').closest('li')).toHaveClass('is-todo');

    // Review-Nachbesserung (29.11.2026, D5): ein Schritt, der einfach noch nicht erledigt ist, ist keine
    // Störung - der Zähler und die Anlagen-Zeile dürfen auf einer frischen, gesunden Anlage nicht warnen.
    expect(screen.queryByText(/braucht Aufmerksamkeit/)).toBeNull();
    expect(screen.queryByText(/keine aktuellen Werte/)).toBeNull();

    fireEvent.click(within(karte).getByRole('button', { name: 'Suchen' }));
    expect(await screen.findByRole('dialog', { name: 'Geräte suchen' })).toBeInTheDocument();
    expect(start).toHaveBeenCalledWith(site.id, 'gw', expect.any(String));
  });

  it('zählt „Wechselrichter verbinden", Strompreis und Einspeisung als erledigt, sobald die Daten da sind', async () => {
    stub();
    vi.mocked(api.siteEntities).mockResolvedValue({
      ...entities,
      localSetup: entities.localSetup.filter((l) => l.id !== 'goe-1'),
    });
    portalVerwaltet({ appliedAt: '2026-01-01T00:00:00Z' });
    vi.spyOn(api, 'einspeiseverguetung').mockResolvedValue({ zustand: 'eeg' } as never);
    rendere({ site: { ...site, tarifArt: 'fest', tarifParamCtKwh: 32.5 } });

    await screen.findByText('Deye SUN-30K');
    const karte = await waitFor(() => {
      const el = document.querySelector('.vp-auf-schritte');
      if (!el) throw new Error('keine Schritte-Karte');
      return el as HTMLElement;
    });
    expect(karte).toHaveAttribute('aria-label', 'Noch 1 Schritt');
    expect(within(karte).getByText('Wechselrichter verbinden').closest('li')).toHaveClass('is-done');
    expect(within(karte).getByText('Strompreis angeben').closest('li')).toHaveClass('is-done');
    expect(within(karte).getByText('Einspeisung angeben').closest('li')).toHaveClass('is-done');
    expect(within(karte).getByText('Steuerung wählen').closest('li')).toHaveClass('is-current');
  });
});
