/**
 * Bühne der Wallbox ohne OCPP: `?fall=einrichten` die Einrichten-Seite, `?fall=misst` und
 * `?fall=steuert` die Steuerung (Reiter Laden) mit genau dieser einen Wallbox.
 * `?fall=steckt`: gemessen, ein Auto steckt, lädt aber nicht.
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '../src/App';
import { api } from '../src/apiVoll';
import { setSelbstauskunft } from '../src/rollen';
import { rechteSeed, sichtbareListe } from '../src/test/rollenFixtures';
import { AnlegenFlow } from '../src/components/AnlegenFlow';
import { anliegenStummel } from './anliegen-fixture';
import { devices } from './help-fixtures';
import { installSteuerungFixtures, JETZT } from './steuerung-fixtures';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

const fall = new URLSearchParams(location.search).get('fall') ?? 'misst';
installSteuerungFixtures();
// Die Einrichten-Seite lädt ohne App-Schale: ihre /me-Antwort ist gestellt.
if (fall === 'einrichten') setSelbstauskunft(rechteSeed('JW').me);
anliegenStummel();

const vorlage = {
  templateRef: 'certified:keba:kecontact-p30-c-series', kind: 'certified', version: 1,
  brand: 'keba', brandLabel: 'KEBA', model: 'kecontact-p30-c-series', modelLabel: 'P30 c-series',
  deviceType: 'wallbox', communication: 'modbus_profil', communicationLabel: 'Modbus TCP · KEBA', neu: true,
  certificationStatus: 'in_certification',
  note: 'Ihre Elektrofachkraft stellt in der Wallbox am Schalterblock 1 den Schalter 3 (DSW1.3) auf ON. Die Wallbox braucht Firmware 3.10.16 oder neuer.',
  transportSchema: [
    { key: 'ip', label: 'IP-Adresse der Wallbox', type: 'text', required: true, advanced: false, help: 'Steht in Ihrem Router.' },
    { key: 'port', label: 'Port', type: 'number', required: false, advanced: true, default: 502 },
  ],
};

const steuern = fall === 'steuert';
const steckt = fall === 'steckt';
const wallbox = {
  entityId: 'e-keba', name: 'Wallbox Carport', typ: 'wallbox', typLabel: 'Wallbox', ladepunkt: true, chargePointId: null,
  steuerart: { quelle: 'ueberschuss', herkunft: steuern ? 'policy' : 'ohne', ueberschussModus: 'pausieren' }, regeln: 0,
  optionen: steuern
    ? { schreibbar: true, nichtSchreibbarGrund: null, quellen: [{ id: 'ueberschuss', gesperrt: false }, { id: 'sofort', gesperrt: false }], ziele: [], vorgaben: {} }
    : { schreibbar: false, nichtSchreibbarGrund: 'Steuern ist für dieses Modell noch nicht freigegeben. Sie lädt, sobald ein Auto steckt.', quellen: [], ziele: [], vorgaben: {} },
};
const kanal = (wert: number) => [{ start: new Date(Date.parse(JETZT) - 10 * 60_000).toISOString(), avg: wert, min: wert, max: wert, last: wert, n: 20 }];
const entity = {
  id: 'e-keba', entityType: 'wallbox', typeLabel: 'Wallbox', role: 'consumer', label: 'Wallbox Carport', control: steuern,
  deviceId: 'help-box', capabilities: { measure: [{ channel: 'power_kw' }], actuate: [] }, guards: null, syncStatus: 'in_sync',
  observed: { health: 'ok', lastTelemetryAt: JETZT, channels: ['power_kw', 'charge_state', 'plug_state', 'energy_kwh'], appliedType: 'wallbox', reportedAt: JETZT },
  edgeSourceId: null, communication: 'modbus_profil', nurGelesen: !steuern,
};
const liste = async () => ({
  verbraucher: [wallbox], ladepunkte: { standard: null, standardFolger: 0, gesamt: 1, rahmen: null },
  rangliste: [{ position: 1, art: 'ladepunkt', entityId: 'e-keba', name: 'Wallbox Carport' }],
});

Object.assign(api, {
  siteVerbraucher: liste,
  siteChargers: async () => ({ budget: null, chargers: [] }),
  siteFahrzeuge: async () => ({ fahrzeuge: [] }),
  consumerSchedule: async () => null,
  siteRuleEvents: async () => null,
  siteAssets: async () => [],
  siteEntities: async () => ({ registry: { revision: '1', composedAt: JETZT, deviceId: 'help-box', reportedRevision: '1', reportedAt: JETZT }, entities: [entity], localSetup: [], staleOnDevice: [] }),
  entityHistory: async () => ({
    range: 'day', from: JETZT, to: JETZT, bucketMinutes: 15,
    channels: { power_kw: kanal(steckt ? 0 : 7.4), charge_state: kanal(steckt ? 2 : 3), plug_state: kanal(2), energy_kwh: kanal(1284) },
  }),
  componentTemplate: async () => vorlage,
  componentTemplates: async () => [vorlage],
  siteComponents: async () => [],
  matchComponent: async () => undefined,
  listDevices: async () => sichtbareListe(devices.map((d) => ({ ...d, lastSeenAt: JETZT }))),
  testComponentConnection: async () => ({
    requestId: 'r',
    results: [{ id: 'verbindung', ok: true, reading: { loadKw: 7.4 }, samples: [
      { channel: 'charge_state', value: 3, count: 1 }, { channel: 'plug_state', value: 2, count: 1 }, { channel: 'energy_kwh', value: 1284, count: 1 },
    ] }],
  }),
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  fall === 'einrichten'
    ? <AnlegenFlow siteId="help-site" startTemplate={vorlage as never} onClose={() => {}} onSaved={() => {}} />
    : <App initialAuth />,
);
