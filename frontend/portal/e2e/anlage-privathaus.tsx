import './rollen-fixture';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { keycloak } from '../src/auth';
import { api } from '../src/apiVoll';
import { entitiesApi } from '../src/entitiesApi';
import { consumersApi } from '../src/consumers/consumersApi';
import type {
  Device,
  Einspeiseverguetung,
  RegisterEinheit,
  Site,
  SiteEntities,
  SiteSource,
  SiteTopology,
  StandorteAmStichtag,
} from '../src/api';
import { AufbauSection } from '../src/pages/AufbauSection';
import { TechnikSection } from '../src/pages/AnlageTechnik';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

/**
 * E2E-Bühne „Anlage" eines Privathauses (Review 2 zu PR #2067, Punkt 7: Pflichtbild, der
 * Hauptfall des Captains): die ECHTEN `AufbauSection` + `TechnikSection` nebeneinander im
 * `.vp-anlage-modell-raster` (wie `AnlagenPage.tsx` für `sub==='modell'`), gegen eine
 * handgebaute, in sich stimmige Anlage mit allen vier Gerätearten (Wechselrichter, Speicher,
 * Wallbox, Zähler) UND allen fünf Angaben ausgefüllt - keine Fehlerzustände.
 *
 * `?fall=einrichtung` zeigt stattdessen eine frische, gerade erst verbundene Anlage (Bericht
 * §6.10: „Noch 4 Schritte").
 *
 * Auth ist in der Bühne gestellt (wie die anderen E2E-Bühnen); die Cloud ist per
 * `Object.assign(api, …)` verdrahtet (wie `startansicht.tsx`/`meine-anlage.tsx`), nicht per
 * `page.route` - `AufbauSection` ruft zu viele Endpunkte auf, als dass ein Netzwerk-Mock je
 * einzeln sinnvoll wäre.
 */
(keycloak as unknown as { token: string; updateToken: () => Promise<boolean> }).token = 'e2e-token';
(keycloak as unknown as { updateToken: () => Promise<boolean> }).updateToken = async () => false;

const fall = new URLSearchParams(window.location.search).get('fall') ?? 'voll';
// S2-Rest (§6.2 Punkt 5, Pflichtbild „Störung"): dieselbe Anlage wie `voll`, nur die Wallbox meldet sich
// seit einer Weile nicht mehr - zeigt die ehrliche Zeile dafür, ohne eine zweite Bühne aufzubauen.
const stoerung = fall === 'stoerung';
const WALLBOX_LETZTE_MELDUNG = new Date(Date.now() - 2 * 3_600_000).toISOString();

const SITE_ID = 's-birkenweg';
const BOX_ID = 'gw-birkenweg';

const siteVoll: Site = {
  id: SITE_ID,
  name: 'Haus Birkenweg',
  biddingZone: 'DE-LU',
  latitude: 48.1374,
  longitude: 11.5755,
  plantKind: 'eigenverbrauch',
  anzulegenderWertCtKwh: null,
  tarifArt: 'fest',
  tarifParamCtKwh: 32.5,
  netzladenErlaubt: false,
  maxFeedInKw: 7.5,
};

const siteEinrichtung: Site = {
  ...siteVoll,
  id: 's-einrichtung',
  name: 'Haus am Mühlbach',
  tarifArt: 'ohne',
  tarifParamCtKwh: null,
  maxFeedInKw: null,
};

const site = fall === 'einrichtung' ? siteEinrichtung : siteVoll;

const boxDevice: Device = {
  id: BOX_ID,
  siteId: site.id,
  externalRef: fall === 'einrichtung' ? 'VP-MUEHLBACH-01' : 'VP-BIRKENWEG-01',
  kind: 'edge',
  name: null,
  status: 'active',
  lastSeenAt: new Date().toISOString(),
  createdAt: null,
  // S7-Rest (§6.2 Punkt d): "VoltPilot-Box · WLAN · Empfang gut · Verbunden" statt der Kennung.
  linkKind: 'wlan',
  signalDbm: -55,
  linkSeenAt: new Date().toISOString(),
  linkWeakSince: null,
};

/** Review 2 Punkt 7: alle vier Gerätearten bestätigt, keine Platzhalter-Zeile. */
const entitiesVoll: SiteEntities = {
  registry: null,
  entities: [
    {
      id: 'wr', entityType: 'producer', typeLabel: 'Erzeuger', role: 'pv', label: 'Deye SUN-10K-SG04LP3-EU',
      control: false, deviceId: BOX_ID, capabilities: { measure: [{ channel: 'pv_power_kw', unit: 'kW' }] },
      guards: null, syncStatus: 'in_sync', observed: { health: 'ok', lastTelemetryAt: null, channels: [], appliedType: null, reportedAt: '' },
      edgeSourceId: 'src-wr',
      // S2-Rest (§6.2 Punkt 2/7): der Wechselrichter hängt am Netzanschluss - alles, was Strom zieht oder
      // liefert, hängt sichtbar am Baum, nicht lose daneben.
      haengtAn: 'grid',
    },
    {
      id: 'batt', entityType: 'battery-hybrid', typeLabel: 'Batteriespeicher', role: 'storage', label: null,
      control: true, deviceId: BOX_ID, capabilities: { measure: [{ channel: 'battery_power_kw', unit: 'kW' }, { channel: 'soc_pct', unit: '%' }] },
      guards: null, syncStatus: 'in_sync', observed: { health: 'ok', lastTelemetryAt: null, channels: [], appliedType: null, reportedAt: '' },
      edgeSourceId: 'src-batt',
      // S2-Rest (§6.2 Punkt 7): der Speicher hängt am Deye, nicht lose daneben als generisches "Gerät".
      haengtAn: 'wr',
    },
    {
      id: 'wallbox', entityType: 'wallbox', typeLabel: 'Wallbox', role: 'consumer', label: 'Wallbox Garage',
      control: true, deviceId: null, capabilities: { measure: [{ channel: 'power_kw', unit: 'kW' }] },
      guards: null, syncStatus: 'in_sync',
      observed: {
        health: stoerung ? 'stale' : 'ok',
        lastTelemetryAt: stoerung ? WALLBOX_LETZTE_MELDUNG : null,
        channels: [], appliedType: null, reportedAt: '',
      },
      edgeSourceId: 'src-wallbox',
    },
    {
      id: 'grid', entityType: 'grid-meter', typeLabel: 'Netzanschluss', role: 'grid', label: null,
      control: false, deviceId: null, capabilities: { measure: [{ channel: 'power_kw', unit: 'kW' }] },
      guards: null, syncStatus: 'in_sync', observed: { health: 'ok', lastTelemetryAt: null, channels: [], appliedType: null, reportedAt: '' },
      edgeSourceId: 'src-grid',
    },
  ],
  // S2-Rest (§6.2 Punkt 7): `src-batt`/`src-grid` brauchen wie `src-wr`/`src-wallbox` eine eigene
  // `localSetup`-Zeile, sonst trägt die bestätigte Entität keine eigene, angereicherte Zeile und fällt auf
  // das generische Ersatzgerät zurück - genau das war die doppelte "Wechselrichter"-Zeile im Review-2-Stand.
  localSetup: [
    { id: 'src-wr', kind: 'source', role: 'pv-generation', brand: 'deye', model: null, label: null, reportedAt: new Date().toISOString(), adoptedEntityId: 'wr' },
    // Ein eigener Name (nicht die Marke des Deye): sonst heißen Wechselrichter und Speicher beide "Deye".
    { id: 'src-batt', kind: 'source', role: 'storage', brand: 'deye', model: null, label: 'Batteriespeicher', reportedAt: new Date().toISOString(), adoptedEntityId: 'batt' },
    { id: 'src-wallbox', kind: 'source', role: 'consumer', brand: 'go-e', label: 'Wallbox Garage', reportedAt: new Date().toISOString(), adoptedEntityId: 'wallbox' },
    { id: 'src-grid', kind: 'source', role: 'grid', brand: 'shelly', label: null, reportedAt: new Date().toISOString(), adoptedEntityId: 'grid' },
  ],
  staleOnDevice: [],
};

const entitiesEinrichtung: SiteEntities = { registry: null, entities: [], localSetup: [], staleOnDevice: [] };

const topologyVoll: SiteTopology = {
  schemaVersion: '1.0',
  entities: [
    { id: 'wr', entityType: 'producer', typeLabel: 'Erzeuger', label: 'Deye SUN-10K-SG04LP3-EU', category: 'producer', health: 'ok', capabilities: [{ channel: 'pv_power_kw', unit: 'kW', role: 'pv', primary: true, value: 3.1 }] },
    { id: 'batt', entityType: 'battery-hybrid', typeLabel: 'Batteriespeicher', label: 'Batteriespeicher', category: 'storage', health: 'ok', capabilities: [{ channel: 'battery_power_kw', unit: 'kW', role: 'storage', primary: true, value: -0.6 }, { channel: 'soc_pct', unit: '%', role: 'storage', primary: true, value: 68 }] },
    {
      id: 'wallbox', entityType: 'wallbox', typeLabel: 'Wallbox', label: 'Wallbox Garage', category: 'consumer',
      health: stoerung ? 'stale' : 'ok',
      capabilities: stoerung ? [] : [{ channel: 'power_kw', unit: 'kW', role: 'consumer', primary: true, value: 0 }],
    },
    { id: 'grid', entityType: 'grid-meter', typeLabel: 'Netzanschluss', label: 'Netzanschluss', category: 'meter', health: 'ok', capabilities: [{ channel: 'power_kw', unit: 'kW', role: 'grid', primary: true, value: -1.8 }] },
  ],
  topology: {
    schema_version: '1.0',
    nodes: [
      { role: 'pv', flow_active: true, members: [{ entity_id: 'wr', label: 'Deye SUN-10K-SG04LP3-EU', primary: true, value_kw: 3.1 }, { entity_id: 'batt', label: 'Batteriespeicher', primary: false, value_kw: -0.6 }] },
    ],
  },
};

const sourcesVoll: SiteSource[] = [
  { deviceId: BOX_ID, sourceId: 'src-wr', kind: 'source', role: 'pv-generation', label: 'Deye SUN-10K-SG04LP3-EU', brand: 'deye', model: 'SUN-10K-SG04LP3-EU', pvKw: 3.1, powerKw: null, loadKw: null, health: 'ok', readAt: new Date().toISOString(), reportedAt: '' },
  { deviceId: BOX_ID, sourceId: 'src-wallbox', kind: 'source', role: 'consumer', label: 'Wallbox Garage', brand: 'go-e', model: null, pvKw: null, powerKw: 0, loadKw: null, health: 'ok', readAt: new Date().toISOString(), reportedAt: '' },
  { deviceId: BOX_ID, sourceId: 'src-grid', kind: 'source', role: 'grid', label: 'Netzanschluss', brand: 'shelly', model: 'shelly-pro-3em', pvKw: null, powerKw: -1.8, loadKw: null, health: 'ok', readAt: new Date().toISOString(), reportedAt: '' },
];

function standortMit(s: Site, strasse: string, plz: string, ort: string): StandorteAmStichtag {
  return {
    stichtag: '2026-12-01',
    nichtGezeigt: [],
    nochNichtZugeordnet: null,
    standorte: [
      {
        id: `st-${s.id}`, kurzzeichen: 'ST-1', name: s.name,
        adresse: { strasse, plz, ort, land: 'DE' },
        zeitzone: 'Europe/Berlin', zustand: 'aktiv', esFehlt: [], bestand: 'vorhanden', bestandText: null,
        anlagen: [{ id: s.id, name: s.name, gueltigAb: '2024-06-01', gueltigBis: null }],
        anlagenZahl: 1, gebaeudeZahl: 0, bereichZahl: 0, flaecheM2: null, flaecheQuelle: null,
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

const assetsVoll = [
  {
    id: 'batt-asset', type: 'battery', deviceId: BOX_ID, capacityKwh: 10.5, maxChargeKw: 5, maxDischargeKw: 5,
    roundtripEfficiencyPct: 92, speicherschonung: 'ausgewogen', pvCapacityKwp: 9.8, moduleCount: 24,
    azimuthDeg: 180, tiltDeg: 30, commissionedOn: '2024-06-01', registry: null, registryUnitId: null, registryFetchedAt: null,
  },
];

const registerEinheitenVoll: RegisterEinheit[] = [
  {
    id: 'einheit-pv', art: 'pv', registry: 'mastr', registryUnitId: 'SEE123456', bezeichnung: 'Deye SUN-10K-SG04LP3-EU',
    inbetriebnahme: '2024-06-01', leistungKwp: 9.8, speicherKwh: null, speicherKw: null,
    bestaetigtAm: '2024-06-02T08:00:00Z', registryFetchedAt: '2024-06-02T08:00:00Z', abweichungVonRegister: false, flaechen: [],
  },
];

const einspeiseverguetungVoll: Einspeiseverguetung = {
  zustand: 'eeg', wirksamCtKwh: 8.03, angegebenCtKwh: null, inbetriebnahmeAbSolarspitzengesetz: null,
  hergeleitetCtKwh: 8.03, hergeleitetGenaehert: false, inbetriebnahme: '2024-06-01', leistungKwp: 9.8,
  eegEndeAm: '2044-06-30', ohneVerguetungBeiNegativpreis: true, anzulegenderWertCtKwh: null, einheiten: [],
}

Object.assign(api, {
  siteEntities: async () => (fall === 'einrichtung' ? entitiesEinrichtung : entitiesVoll),
  topology: async () => (fall === 'einrichtung' ? { schemaVersion: '1.0', entities: [], topology: { schema_version: '1.0', nodes: [] } } : topologyVoll),
  siteSources: async () => (fall === 'einrichtung' ? [] : sourcesVoll),
  siteChargers: async () => ({ budget: null, chargers: [] }),
  siteComponents: async () => (fall === 'einrichtung'
    ? { componentAuthority: 'portal', components: [], appliedAt: null }
    : {
        componentAuthority: 'portal',
        appliedAt: '2024-06-02T08:00:00Z',
        components: [
          { id: 'wr', role: 'inverter', entityType: 'producer', templateRef: 'builtin:deye:sun-10k-sg04lp3-eu', definitionVersion: 1, syncStatus: 'in_sync' },
          { id: 'batt', role: 'inverter', entityType: 'battery-hybrid', templateRef: 'builtin:deye:sun-10k-sg04lp3-eu', definitionVersion: 1, syncStatus: 'in_sync' },
          { id: 'wallbox', role: 'standalone', entityType: 'wallbox', templateRef: 'builtin:go-e:charger', definitionVersion: 1, syncStatus: 'in_sync' },
          { id: 'grid', role: 'standalone', entityType: 'grid-meter', templateRef: 'builtin:shelly:pro-3em', definitionVersion: 1, syncStatus: 'in_sync' },
        ],
      }),
  standorte: async () => (fall === 'einrichtung' ? standortMit(site, 'Mühlbachweg 9', '82362', 'Weilheim') : standortMit(site, 'Birkenweg 4', '82362', 'Weilheim')),
  // S7-Rest (§6.2 Punkt c): die Übersicht muss Werte liefern, damit "im Haus" am Netzanschluss und der
  // "übriger Haushalt"-Rest eine echte Zahl tragen, statt "nicht bestimmbar" - das Hauptbild zeigt
  // KEINEN Fehlerzustand. 3,1 kW Sonne, 1,4 kW im Haus, der Rest lädt den Speicher/speist ein. Eine
  // frisch eingerichtete Anlage hat noch keine Übersicht (unverändert, wie bisher gestellt).
  overview: async () => (fall === 'einrichtung'
    ? (() => { throw new Error('In der Bühne nicht gestellt.'); })()
    : {
        sites: [{
          id: site.id, name: site.name, plantKind: site.plantKind, netzladenErlaubt: site.netzladenErlaubt,
          batteryWithoutDevice: false, deviceCount: 1, onlineCount: 1, waitingCount: 0, worstStatus: 'online',
          lastSeenAt: new Date().toISOString(),
          live: { ts: new Date().toISOString(), pvKw: 3.1, loadKw: 1.4, gridKw: -1.8, socPct: 68 },
          plannedSavingsTodayEur: null, roleCounts: { pv: 1, storage: 1, consumer: 1, grid: 1 },
          usageProfile: 'privat', lastPlanGeneratedAt: null, storageCapacityKwh: 10.5, energyToday: null,
          chargePointCount: 0, anwendungen: ['monitoring'], standort: null,
        }],
        totals: { sites: 1, devices: 1, online: 1, plannedSavingsTodayEur: null, liveSitesCovered: 1, storageCapacityKwh: 10.5, storagePowerKw: null },
        dailySavings: [],
        teilansicht: { sichtbar: 1, gesamt: 1 },
      }),
  entityStrategies: async () => ({}),
  datenquellenVorschlag: async () => ({ gefunden: [] }),
  funktionen: async () => ({ unternehmen: { messen: { laeuft_an: 1, standorte: 1, text: null }, steuern: { laeuft_an: 0, standorte: 1, text: null } }, standorte: [] }),
  einspeiseverguetung: async () => (fall === 'einrichtung'
    ? { zustand: 'ohne_angabe', wirksamCtKwh: null, angegebenCtKwh: null, inbetriebnahmeAbSolarspitzengesetz: null, hergeleitetCtKwh: null, hergeleitetGenaehert: false, inbetriebnahme: null, leistungKwp: null, eegEndeAm: null, ohneVerguetungBeiNegativpreis: false, anzulegenderWertCtKwh: null, einheiten: [] }
    : einspeiseverguetungVoll),
  siteAssets: async () => (fall === 'einrichtung' ? [] : assetsVoll),
  registerEinheiten: async () => (fall === 'einrichtung' ? [] : registerEinheitenVoll),
  registerEinheitenHinweis: async () => ({ moeglicherweiseFehlendeEinheit: false, gemessenePeakKw: null, summeKwp: null, messwerteViertelstunden: 0 }),
  gemeinsameSteuerung: async () => ({ eingerichtet: false, zustand: 'nicht_eingerichtet' }),
  anlagensteuerungen: async () => null,
  controlStatus: async () => ({ active: false }),
  curtailmentStatus: async () => null,
  edgeVersions: async () => ({ eintraege: [] }),
  uemsGeraete: async () => ({ geraete: [] }),
});
Object.assign(entitiesApi, { typeCatalog: async () => CATALOG });
Object.assign(consumersApi, { list: async () => [], options: async () => ({ types: [], signals: [], intents: [], hasStorage: false, reportedSources: [] }), status: async () => [], overrides: async () => [], fulfillment: async () => ({ tasks: [] }) });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="vp-content">
      <header className="vp-topbar">
        <div className="crumbs">{site.name}</div>
      </header>
      <main className="vp-main">
        <div className="vp-anlage-modell-raster">
          <AufbauSection site={site} sites={[site]} devices={[boxDevice]} devicesFetchedAt={Date.now()} aufAnlageSeite />
          <TechnikSection
            site={site}
            devices={[boxDevice]}
            sites={[site]}
            onReload={() => undefined}
            onSiteSaved={() => undefined}
            onSiteDeleted={() => undefined}
          />
        </div>
      </main>
    </div>
  </React.StrictMode>,
);
