// Die Antworten, die der Klicktest zusätzlich zu den Beispieldaten der Steuerung braucht: Messwerte einer Box
// (Einzelwerte, Summenwert-Assistent) und die OCPP-Einrichtung der Ladepunkte. Eine Seite, die ohne sie "nicht erreichbar"
// zeigte, wäre ein Fehler der Bühne und kein Befund - darum stehen sie hier.
import { api } from '../src/api';
import { initialOcppControl, type OcppControlView } from '../src/ocppControl';

const JETZT = '2026-09-29T11:10:00.000Z';

const PUNKTE = [
  { pointKey: 'inverter.pv1_power', labelDe: 'PV 1 Leistung', group: 'PV', quantity: 'active_power', direction: 'generation', unit: 'kW', decodedValue: '3,1' },
  { pointKey: 'inverter.pv2_power', labelDe: 'PV 2 Leistung', group: 'PV', quantity: 'active_power', direction: 'generation', unit: 'kW', decodedValue: '3,0' },
  { pointKey: 'battery.soc', labelDe: 'Speicher Ladestand', group: 'Speicher', quantity: 'state_of_charge', direction: null, unit: '%', decodedValue: '64' },
].map((p) => ({
  ...p, family: 'deye-sg04lp3', sourceKind: 'modbus', address: null, selector: p.pointKey, widthBits: 16, valueType: 'uint16', signed: false,
  endian: 'big', scale: { kind: 'factor', value: 0.1 }, labelSource: 'katalog', semanticStatus: 'known', aggregationKind: 'gauge',
  defaultCadenceS: 60, minCadenceS: 10, longTermCadenceS: 900, pollGroup: 'schnell', sourceUrl: 'https://example.invalid/deye', sourceCommit: null,
  sourceRevision: null, dynamic: false, recommended: true, available: true, availabilityStatus: 'read', availabilityReason: 'gelesen', recorded: true,
  selected: true, selectedCadenceS: 60, lastReadAt: JETZT, estimatedDataPerYearBytes: 0,
}));

const OCPP: OcppControlView = {
  desired: {
    ...initialOcppControl(), revision: 3, enabled: true,
    electrical: [{ charge_point_id: 'CP-WERKSTATT', connector_id: 1, voltage_v: 230, phases: [1, 2, 3], max_current_a: 16 }],
  },
  observed: [{
    deviceId: 'help-box', reportedAt: JETZT,
    state: {
      revision: 3, enabled: true, authorization_mode: 'free', seen_tags: [],
      stations: ['CP-WERKSTATT', 'CP-CARPORT'].map((id) => ({
        id, connected: true, capabilities_read: true, profiles_accepted: true,
        connectors: [{ id: 1, reconciling: false, power_kw: 0, power_at: JETZT, fresh_power: true }],
      })),
    },
  }],
};

const ptKey = (k: string) => PUNKTE.find((x) => x.pointKey === k) ?? PUNKTE[0];

/** Setzt die Lese-Methoden der Messwerte und der OCPP-Einrichtung; `installHelpFixtures` lässt alle anderen werfen. */
export function installKlickDaten(): void {
  Object.assign(api, {
    measurementComparisonOptions: async () => PUNKTE.slice(0, 2).map((x) => ({
      deviceId: 'help-box', deviceLabel: 'VoltPilot Box', pointKey: x.pointKey, label: x.labelDe, unit: x.unit,
      aggregationKind: 'gauge', compatibilityKey: 'gauge|leistung', lastReadAt: JETZT,
    })),
    measurementCatalog: async () => ({
      catalogVersion: '2026.09.29.1', edgeMinVersion: '1.0.0', customPointActionLabel: 'Eigenen Messwert hinzufügen', total: PUNKTE.length,
      offset: 0, limit: 250, groups: [{ value: 'PV', count: 2 }, { value: 'Speicher', count: 1 }], semanticStatuses: [{ value: 'known', count: 3 }],
      points: PUNKTE, availabilityReason: null,
    }),
    measurementHistory: async (_d: string, pointKey: string) => ({
      meta: {
        pointKey, label: ptKey(pointKey).labelDe, sourceLabel: 'Wechselrichter', unit: 'kW', aggregationKind: 'gauge',
        semanticStatus: 'known', catalogVersion: '2026.09.29.1', representation: 'decoded', rawAvailable: false, from: '2026-09-22T11:10:00Z', to: JETZT,
        bucketSeconds: 900, aggregationExplanation: 'Mittelwert je Viertelstunde.', siteId: 'help-site',
      },
      data: Array.from({ length: 24 }, (_, i) => ({
        time: new Date(Date.parse(JETZT) - (24 - i) * 900_000).toISOString(), value: 2 + Math.sin(i / 4), minimum: 1.5, maximum: 3,
        text: null, sampleCount: 15, gap: false,
      })),
      markers: [],
    }),
    ocppControl: async () => structuredClone(OCPP),
    ocppStations: async (siteId: string) => ['CP-WERKSTATT', 'CP-CARPORT'].map((id) => ({
      deviceId: siteId === 'help-site' ? 'VP-DEMO-0001' : 'VP-DEMO-0002', chargePointId: id, connected: true, connectedAt: '2026-09-28T06:02:00Z',
      disconnectedAt: null, lastSeen: JETZT, bootedAt: '2026-09-28T06:01:00Z', chargeBoxSerialNumber: null, chargePointModel: 'Wallbox 11',
      chargePointSerialNumber: `SN-${id}`, chargePointVendor: 'Beispiel', firmwareVersion: '1.4.2', iccid: null, imsi: null, meterSerialNumber: null,
      meterType: null, diagnosticsStatus: null, diagnosticsStatusAt: null, firmwareStatus: null, firmwareStatusAt: null,
      connectors: [{ connectorId: 1, status: 'Available', errorCode: null, info: null, vendorId: null, vendorErrorCode: null, stationTimestamp: JETZT, reportedAt: JETZT }],
      supportedFeatureProfiles: ['Core', 'SmartCharging'],
    })),
    summenwertQuellen: async () => [{ entityId: 'inv-1', deviceId: 'help-box', name: 'Wechselrichter', grund: null }],
    measurementLesen: async () => ({ wert: 3.1, einheit: 'kW', gelesen_am: JETZT }),
    rueckblick: async () => ({
      kinds: (['pv', 'load'] as const).map((kind) => ({
        kind, model: kind === 'pv' ? 'pv-physical' : 'load-persistence',
        tage: Array.from({ length: 7 }, (_, i) => {
          const erwartet = (kind === 'pv' ? 42 : 9) * (0.92 + 0.02 * i);
          return {
            day: new Date(Date.parse(JETZT) - (7 - i) * 86_400_000).toISOString().slice(0, 10),
            erwartetKwh: Math.round(erwartet * 10) / 10, gemessenKwh: Math.round(erwartet * (0.88 + 0.03 * (i % 3)) * 10) / 10,
          };
        }),
        abweichungKwh: kind === 'pv' ? 3.4 : 1.8, bewerteteTage: 28,
      })),
    }),
    ocppEvents: async () => [],
    ocppGaps: async () => [],
    ocppTransactions: async () => [],
    ocppMeterValues: async () => [],
    ocppConfiguration: async () => [],
    ocppActionPermissions: async () => ({ actions: {} }),
    ocppActions: async () => [],
  });
}
