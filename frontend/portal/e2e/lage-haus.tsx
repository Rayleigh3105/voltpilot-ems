/**
 * Prüfbühne „Lage der Anlage“, Haus am Mühlbach am 07.11.2026 um 12:30 (Konzept „Live zuerst, der Rest kommt nach“):
 * die Bühne `cockpit-privat` (`?lage=mittag`), deren gespeicherte Werte in jeder Lage außer „aktuell“ um 09:15 Uhr
 * enden. `?fall=` nennt die Lage (`src/test/lagenFixtures.ts`). Die Uhr stellt der Test.
 */
import './cockpit-privat';
import { api, type History, type HistoryBucket, type SiteEarnings } from '../src/api';
import { HAUS } from '../src/test/lagenFixtures';
import { lageAntwort, mitAusschalter, stand } from './lage-werkzeug';

const s = stand(HAUS);
const antwort = (v: unknown) => async () => structuredClone(v);
const ov = (await api.overview()) as unknown as { sites: Record<string, unknown>[] };
const ganz = (await api.history('muehlbach', 'day')) as History;
const geld = (await api.siteEarnings('muehlbach', 'day')) as SiteEarnings;
const ende = s.frisch ? Infinity : Date.parse(HAUS.standBis);
const eimer = ganz.buckets.filter((b) => Date.parse(b.start) < ende);
const summe = (k: keyof HistoryBucket) => Math.round(eimer.reduce((a, b) => a + Number(b[k] ?? 0), 0) * 100) / 100;
const heute = { pvKwh: summe('pvKwh'), loadKwh: summe('loadKwh'), gridImportKwh: summe('gridImportKwh'), gridExportKwh: summe('gridExportKwh') };
const selbst = heute.pvKwh - heute.gridExportKwh;

const anlage = ov.sites[0];
Object.assign(anlage, {
  lage: lageAntwort(HAUS), lastSeenAt: s.lastSeenAt, onlineCount: s.online ? 1 : 0, waitingCount: 0, deviceCount: 1,
  worstStatus: s.online ? 'online' : 'stale',
  live: { ...(anlage.live as object), ts: s.ts, ...(s.frisch ? {} : { pvKw: 2.1, loadKw: 5.1, gridKw: 3 }) },
  ...(s.frisch ? {} : { energyToday: heute }),
});
// Der Server zählt nur, was er schon erwarten kann: die nachkommende Zeit ist dort keine Lücke. Ohne Box ist sie eine.
const folgt = (anlage.lage as { zustand: string }).zustand === 'holt_auf' || (anlage.lage as { zustand: string }).zustand === 'stoerung_voltpilot';
const verlauf: History = s.frisch
  ? ganz
  : {
      ...ganz, buckets: eimer,
      totals: {
        ...ganz.totals, pvGenerationKwh: heute.pvKwh, consumptionKwh: heute.loadKwh, gridImportKwh: heute.gridImportKwh,
        gridExportKwh: heute.gridExportKwh, autarkiePct: Math.round((selbst / heute.loadKwh) * 1000) / 10,
        eigenverbrauchPct: Math.round((selbst / heute.pvKwh) * 1000) / 10,
      },
      coverage: ganz.coverage && {
        ...ganz.coverage, lastDataAt: HAUS.standBis, measuredBuckets: eimer.length,
        expectedBuckets: folgt ? eimer.length : ganz.coverage.expectedBuckets, gaps: folgt ? 0 : 1,
      },
      events: folgt
        ? []
        : [{ type: 'geraet-still', start: HAUS.standBis, end: ganz.coverage!.expectedTo, text: 'Keine Messwerte mehr - das Gerät meldet sich nicht', value: null, unit: null, planned: false, minutes: 195, count: 1 } as never],
    };
const geldBis = s.frisch
  ? geld
  : { ...geld, bezogenKwh: heute.gridImportKwh, eingespeistKwh: heute.gridExportKwh, selbstverbrauchKwh: selbst, coveredSlots: eimer.length,
      series: geld.series.filter((b) => Date.parse(b.start) < ende) };
const mitternacht = new Date(HAUS.jetzt).setHours(0, 0, 0, 0);
const istGestern = (at: unknown) => typeof at === 'string' && new Date(`${at.slice(0, 10)}T00:00:00`).getTime() < mitternacht;

Object.assign(api, {
  lage: antwort(anlage.lage),
  overview: antwort(ov),
  // Der Vortag ist ganz da: nur heute fehlt der Rest.
  history: async (_site: string, _range: string, at?: string) => structuredClone(istGestern(at) ? ganz : verlauf),
  siteEarnings: antwort(geldBis),
});
mitAusschalter();
