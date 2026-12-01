import './rollen-fixture';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { api, type Site, type SiteAsset, type Device } from '../src/api';
import { keycloak } from '../src/auth';
import { consumersApi } from '../src/consumers/consumersApi';
import { GeraetSeiteSection } from '../src/pages/GeraetSeiteSection';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

(keycloak as unknown as { token: string; updateToken: () => Promise<boolean> }).token = 'e2e-token';
(keycloak as unknown as { updateToken: () => Promise<boolean> }).updateToken = async () => false;

/**
 * E2E-Bühne der Geräteseite für vp-anlage-konzept-n1 §6.4 (Scheibe S5, Review 1 Punkt 1): die ECHTE
 * `GeraetSeiteSection` mit denselben Fixture-Werten wie der Vitest-Bestandsschutz
 * (`src/pages/GeraetSeiteSection.test.tsx`, Hybrid-Wechselrichter „edge-45gz7da" / geraetId
 * „inverter"), damit das Bild zum belegten Verhalten passt - keine zweite, abweichende Wahrheit.
 *
 * `?art=hybrid` (Default) oder `?art=zaehler`; `&stoerung=1` setzt die gemeldete Quelle auf
 * `health: 'stale'` (derselbe Befund, der `kopf.zustand.ton` auf `warn` kippt und damit
 * `GeraetVerbindungPruefen` zeigt); `&speicher=0` lässt den Speicher-Datensatz ganz weg
 * (`battery == null`, die Karte zeigt dann „Speicher hinzufügen").
 */
const frage = new URLSearchParams(window.location.search);
const art = frage.get('art') === 'zaehler' ? 'zaehler' : 'hybrid';
const stoerung = frage.get('stoerung') === '1';
const speicher = frage.get('speicher') !== '0';
const JETZT = new Date().toISOString();
const ALT = new Date(Date.now() - 25 * 60_000).toISOString();
const GERAET_ID = art === 'hybrid' ? 'inverter' : 'src-zaehler-01';

const site: Site = {
  id: 's-1',
  name: 'Pilsting',
  biddingZone: 'DE-LU',
  latitude: null,
  longitude: null,
  plantKind: 'eigenverbrauch',
  anzulegenderWertCtKwh: null,
  tarifArt: 'ohne',
  tarifParamCtKwh: null,
  netzladenErlaubt: true,
  maxFeedInKw: null,
} as Site;

const box: Device = {
  id: 'gw',
  siteId: 's-1',
  externalRef: 'edge-45gz7da',
  kind: 'inverter',
  name: 'Pilsting',
  status: 'active',
  lastSeenAt: JETZT,
  createdAt: null,
};

// Dieselben Objekte wie GeraetSeiteSection.test.tsx (Bestandsschutz „ohne Messfunktion") - ein
// zweites, abweichendes Hybrid-Fixture wäre eine zweite Wahrheit über dasselbe Gerät.
const hybridEntities = {
  registry: null,
  entities: [
    {
      id: 'batt', entityType: 'battery-hybrid', typeLabel: 'Batteriespeicher', role: 'storage',
      label: 'Wechselrichter Scheune', control: true, deviceId: 'gw',
      capabilities: { measure: [{ channel: 'soc_pct' }, { channel: 'battery_power_kw' }], actuate: [{ command: 'setpoint_kw' }] },
      guards: null, syncStatus: 'in_sync', observed: null, edgeSourceId: null,
    },
    {
      id: 'fr1', entityType: 'producer', typeLabel: 'Erzeuger', role: 'pv', label: 'Dach Süd',
      control: false, deviceId: 'gw', capabilities: { measure: [{ channel: 'pv_power_kw' }] },
      guards: null, syncStatus: 'in_sync', observed: null, edgeSourceId: 'src-7c1e9a2b',
    },
  ],
  localSetup: [
    {
      id: 'inverter', kind: 'inverter', role: null, brand: 'deye', model: 'SUN-30K-SG01HP3-EU',
      family: 'hybrid_3p', label: null, reportedAt: JETZT, adoptedEntityId: null,
    },
    {
      id: 'src-7c1e9a2b', kind: 'source', role: 'pv-generation', brand: 'fronius_sunspec',
      model: 'Eco 27.0-3-S', family: 'sunspec_live', label: null, reportedAt: JETZT, adoptedEntityId: 'fr1',
    },
  ],
  staleOnDevice: [],
};

const zaehlerEntities = {
  registry: null,
  entities: [
    {
      id: 'zaehler-1', entityType: 'grid-meter', typeLabel: 'Zähler', role: 'grid',
      label: 'Unterzähler Wärmepumpe', control: false, deviceId: 'gw',
      capabilities: { measure: [{ channel: 'power_kw' }] }, guards: null, syncStatus: 'in_sync',
      observed: null, edgeSourceId: GERAET_ID,
    },
  ],
  localSetup: [
    {
      id: GERAET_ID, kind: 'source', role: 'grid-meter', brand: null, model: null,
      family: 'modbus-generic', label: null, reportedAt: JETZT, adoptedEntityId: 'zaehler-1',
    },
  ],
  staleOnDevice: [],
};

const entities = art === 'hybrid' ? hybridEntities : zaehlerEntities;

const topology = art === 'hybrid' ? {
  schemaVersion: '1.0',
  entities: [
    {
      id: 'batt', entityType: 'battery-hybrid', typeLabel: 'Batteriespeicher', label: 'Wechselrichter Scheune',
      category: 'storage', health: 'ok',
      capabilities: [
        { channel: 'soc_pct', unit: '%', role: 'storage', primary: true, value: 76 },
        { channel: 'battery_power_kw', unit: 'kW', role: 'storage', primary: false, value: 9.3 },
      ],
    },
  ],
  topology: { schema_version: '1.0', nodes: [] },
} : { schemaVersion: '1.0', entities: [], topology: { schema_version: '1.0', nodes: [] } };

const hybridSources = [
  {
    deviceId: 'gw', sourceId: 'inverter', kind: 'primary', role: null, label: null, brand: 'deye',
    model: 'SUN-30K-SG01HP3-EU', pvKw: 0.2, powerKw: -30, loadKw: 5.5,
    health: stoerung ? 'stale' : 'ok', readAt: stoerung ? ALT : JETZT, reportedAt: JETZT,
  },
  {
    deviceId: 'gw', sourceId: 'src-7c1e9a2b', kind: 'source', role: 'pv-generation', label: null,
    brand: 'fronius_sunspec', model: 'Eco 27.0-3-S', pvKw: 21.2, powerKw: null, loadKw: null,
    health: 'ok', readAt: JETZT, reportedAt: JETZT,
  },
];

const zaehlerSources = [
  {
    deviceId: 'gw', sourceId: GERAET_ID, kind: 'source', role: 'grid-meter', label: null, brand: null,
    model: null, pvKw: null, powerKw: null, loadKw: 1.0,
    health: stoerung ? 'stale' : 'ok', readAt: stoerung ? ALT : JETZT, reportedAt: JETZT,
  },
];

const sources = art === 'hybrid' ? hybridSources : zaehlerSources;

const battery: SiteAsset[] = speicher && art === 'hybrid' ? [{
  id: 'asset-batt', type: 'battery', deviceId: 'gw', capacityKwh: 10, maxChargeKw: 5, maxDischargeKw: 5,
  roundtripEfficiencyPct: 92, speicherschonung: 'ausgewogen', pvCapacityKwp: null, moduleCount: null,
  azimuthDeg: null, tiltDeg: null, commissionedOn: null, registry: null, registryUnitId: null,
  registryFetchedAt: null,
}] : [];

const ok = <T,>(wert: T) => () => Promise.resolve(wert);
const belegt: Record<string, (...args: never[]) => Promise<unknown>> = {
  siteEntities: ok(entities),
  topology: ok(topology),
  siteSources: ok(sources),
  siteAssets: ok(battery),
  siteComponents: ok({
    componentAuthority: 'portal',
    components: art === 'hybrid' ? [{
      id: 'comp-inverter', role: null, entityType: 'inverter', label: null, brand: 'deye',
      model: 'SUN-30K-SG01HP3-EU', family: 'hybrid_3p', communication: 'modbus-tcp',
      connection: { host: '192.168.0.28', port: 8899 }, sourceKind: null, templateRef: 'deye-hybrid-v1',
      templateVersion: 1, definitionVersion: 1, edgeSourceId: 'inverter', syncStatus: 'in_sync',
    }] : [{
      id: 'comp-zaehler', role: null, entityType: 'grid-meter', label: null, brand: null, model: null,
      family: 'modbus-generic', communication: 'modbus-rtu', connection: {}, sourceKind: null,
      templateRef: 'generic-meter-v1', templateVersion: 1, definitionVersion: 1, edgeSourceId: GERAET_ID,
      syncStatus: 'in_sync',
    }],
  }),
  controlStatus: ok(null),
  curtailmentStatus: ok(null),
  edgeVersions: ok([{ deviceId: box.id, siteId: site.id, coreVersion: 'edge-2026.11.0', paletteVersion: '0.9.0', reportedAt: JETZT }]),
  siteChargers: ok({ budget: null, chargers: [] }),
  entityStrategies: ok({}),
  siteInterventions: ok({ automationPaused: false, pausedUntil: null, interventions: [] }),
  schedule: ok({ slots: [], generatedAt: null }),
  registerWriteTargets: ok([]),
  registerWriteHistory: ok([]),
  registerKnowledge: ok([]),
  datenquellen: ok({ datenquellen: [] }),
  uemsGeraete: ok({ geraete: [] }),
  // Review 2 auf PR #2069 (Punkt 7, dritte Runde auf fm/vp-anlage-s5b): „Heute · Ladestand" liest
  // DENSELBEN Kanal (`soc_pct` an „batt"), den die Bühne mit 76 % zeigt - ein echter Tagesverlauf
  // (Nacht entladen, ab dem Vormittag mit Solarstrom geladen), der genau beim aktuellen Wert endet,
  // statt eines einzelnen, erfundenen Punkts.
  entityHistory: (async (_siteId: string, entityId: string) => {
    const von = Date.now() - 86_400_000;
    const SCHRITT = 15 * 60_000;
    const bucket = (stundenVorJetzt: number, wert: number) => ({
      start: new Date(Math.round((Date.now() - stundenVorJetzt * 3_600_000 - von) / SCHRITT) * SCHRITT + von)
        .toISOString(),
      avg: wert, min: wert, max: wert, last: wert, n: 4,
    });
    return {
      range: 'day', from: new Date(von).toISOString(), to: JETZT,
      bucketMinutes: 15,
      channels: entityId === 'batt' && art === 'hybrid' ? {
        soc_pct: [
          bucket(23, 42), bucket(20, 31), bucket(16, 28), bucket(12, 35),
          bucket(8, 51), bucket(4, 64), bucket(1, 71), bucket(0.25, 76),
        ],
      } : {},
    };
  }) as never,
  geraetSummenwerte: ok([]),
  // Baustein „Aktivität" (BefehleVerlauf) - ohne Stub zeigt die Fläche „Verlauf nicht abrufbar.".
  commandHistory: ok({
    recordingSince: new Date(Date.now() - 2 * 86_400_000).toISOString(), accuracySeconds: 15,
    from: new Date(Date.now() - 86_400_000).toISOString(), to: JETZT, entityId: null, entityLabel: null,
    writes: false, truncated: false, total: 0, matched: 0, entries: [], control: null, curtailment: null,
  }),
  testComponentConnection: ok({ requestId: 'e2e', results: [{ id: 'r1', ok: true, reading: {}, samples: [] }] }),
  updateSite: (async (_id: string, body: unknown) => ({ ...site, ...(body as object) })) as never,
  saveBattery: (async () => battery) as never,
};

const offen = api as unknown as Record<string, unknown>;
for (const [name, wert] of Object.entries(offen)) {
  if (typeof wert !== 'function') continue;
  offen[name] = belegt[name] ?? (() => Promise.reject(new Error(`E2E-Bühne geraeteseite-s5: ${name} ist nicht belegt`)));
}
Object.assign(consumersApi, { list: ok([]), overrides: ok([]), status: ok([]) });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="vp-content">
      <header className="vp-topbar">
        <div className="crumbs">{site.name}</div>
      </header>
      <main className="vp-main">
        <GeraetSeiteSection site={site} boxRef={box.externalRef} geraetId={GERAET_ID} devices={[box]} />
      </main>
    </div>
  </React.StrictMode>,
);
