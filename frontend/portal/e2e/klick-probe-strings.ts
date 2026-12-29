import { api, type Device } from '../src/api';
import { FIXTURE_IDS } from '../src/test/standorteFixtures';

/**
 * Ein Wechselrichter mit sechs Strings an der Box in Halle 1 des Referenzunternehmens, für „Strings und Anomalien“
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
  // String 3 ohne Strom seit drei Stunden, String 5 seit fünf Tagen mit weniger Spannung.
  const befunde = [
    { eingang: 3, art: 'offen' as const, defizitProzent: 100, seit: new Date(Date.now() - 3 * 3_600_000).toISOString() },
    { eingang: 5, art: 'spannung' as const, defizitProzent: 6, seit: vorTagen(5).toISOString() },
  ];
  const verlauf = (werte: (number | null)[]) => werte.map((prozent, i) => ({
    tag: vorTagen(6 - i).toISOString().slice(0, 10), prozent,
  }));
  const eingaenge = [[8.7, 612], [8.6, 610], [0, 618], [8.8, 611], [8.7, 574], [8.6, 613]].map(([a, v], i) => {
    const art = befunde.find((b) => b.eingang === i + 1)?.art ?? null;
    return { nr: i + 1, kw: (a * v) / 1000, a, v, auffaellig: art != null, art };
  });
  Object.assign(api, {
    strings: async (id: string) => ({
      geraete: id !== an1 ? [] : [{
        entityId: STRING_WR.entityId, geraetId: 'inverter', name: 'Wechselrichter Halle 1', wort: 'String',
        stand: 'eingaenge' as const, gemessenAm: new Date(Date.now() - 60_000).toISOString(),
        summeKw: eingaenge.reduce((summe, e) => summe + e.kw, 0), eingaenge, lernt: false,
        befunde: [
          { ...befunde[0], verlauf: verlauf([99, 101, 100, 99, null, 62, 60]) },
          { ...befunde[1], verlauf: verlauf([100, 99, 94, 94, null, 93, 94]) },
        ],
      }],
    }),
    stringBefunde: async () => ({
      befunde: befunde.map((b) => ({
        ...b, siteId: an1, boxRef: STRING_WR.boxRef, geraetId: STRING_WR.geraetId,
        geraetName: 'Wechselrichter Halle 1', wort: 'String',
      })),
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
