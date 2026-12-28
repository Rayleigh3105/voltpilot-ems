import { api, type Device } from '../src/api';
import { FIXTURE_IDS } from '../src/test/standorteFixtures';

/**
 * Ein Wechselrichter mit vier Strings an der Box in Halle 1 des Referenzunternehmens, für „Strings und Anomalien“
 * (Klicktest und Bildschirmfotos). Erfundener Kunde, erfundene Werte.
 */
export const STRING_WR = { entityId: `${FIXTURE_IDS.an1}-wr`, geraetId: 'inverter', boxRef: 'VP-BOX-2024-0117' };

export function installStringWechselrichter(): void {
  const an1 = FIXTURE_IDS.an1;
  const jetzt = () => new Date().toISOString();
  const alt = { entities: api.siteEntities.bind(api), sources: api.siteSources.bind(api), devices: api.listDevices.bind(api) };
  const entity = {
    id: STRING_WR.entityId, entityType: 'producer', typeLabel: 'Erzeuger', role: 'pv', label: 'Wechselrichter Halle 1',
    control: false, deviceId: null as string | null, capabilities: { measure: [{ channel: 'pv_power_kw' }] },
    guards: null, syncStatus: 'in_sync', observed: null, edgeSourceId: null,
  };
  const vorTagen = (n: number) => new Date(Date.now() - n * 86_400_000);
  const befund = { eingang: 3, art: 'schwach' as const, defizitProzent: 38 };
  Object.assign(api, {
    strings: async (id: string) => ({
      geraete: id !== an1 ? [] : [{
        entityId: STRING_WR.entityId, geraetId: 'inverter', name: 'Wechselrichter Halle 1', wort: 'String',
        stand: 'eingaenge' as const, gemessenAm: new Date(Date.now() - 60_000).toISOString(), summeKw: 22.1,
        eingaenge: [6.1, 6.0, 3.8, 6.2].map((kw, i) => ({ nr: i + 1, kw, auffaellig: i === 2 })),
        lernt: false,
        befunde: [{
          ...befund, seit: vorTagen(5).toISOString(),
          verlauf: [99, 101, 63, 61, null, 60, 62].map((prozent, i) => ({
            tag: vorTagen(6 - i).toISOString().slice(0, 10), prozent,
          })),
        }],
      }],
    }),
    stringBefunde: async () => ({
      befunde: [{
        ...befund, siteId: an1, boxRef: STRING_WR.boxRef, geraetId: STRING_WR.geraetId,
        geraetName: 'Wechselrichter Halle 1', wort: 'String', seit: vorTagen(5).toISOString(),
      }],
    }),
    geraetSummenwerte: async () => [],
    siteEntities: async (id: string) => {
      const vorher = await alt.entities(id);
      if (id !== an1) return vorher;
      const box = (await alt.devices()).eintraege.find((d: Device) => d.siteId === an1);
      return {
        ...vorher,
        entities: [...vorher.entities, { ...entity, deviceId: box?.id ?? null }],
        localSetup: [...(vorher.localSetup ?? []), {
          id: 'inverter', kind: 'inverter', role: null, brand: 'huawei', model: 'SUN2000-30KTL-M3',
          family: 'huawei_sun2000_luna', label: 'Wechselrichter Halle 1', reportedAt: jetzt(), adoptedEntityId: entity.id,
        }],
      };
    },
    siteSources: async (id: string) => {
      if (id !== an1) return alt.sources(id);
      const box = (await alt.devices()).eintraege.find((d: Device) => d.siteId === an1);
      return [{
        deviceId: box?.id, sourceId: 'inverter', kind: 'primary', role: null, label: 'Wechselrichter Halle 1', brand: 'huawei',
        model: 'SUN2000-30KTL-M3', pvKw: 22.1, powerKw: null, loadKw: null, health: 'ok', readAt: jetzt(), reportedAt: jetzt(),
      }];
    },
  });
}
