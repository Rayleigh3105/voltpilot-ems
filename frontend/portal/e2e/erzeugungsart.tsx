/**
 * Bühne „jede Erzeugungsart beim richtigen Namen“ (`erzeugungsart.spec.ts`): das echte Portal auf gestellten
 * Antworten. `?welt=haus|solarpark|windpark|windzaehler|biogas|flotte` wählt die Anlage
 * (`windzaehler`: ein Windpark, an dem nur der Zähler am Netzanschluss misst; `zaehlerflotte`: Windpark, Biogas und
 * Solarpark nur mit diesem Zähler neben einem Haushalt), `?rolle=leser` ein Konto, das nur lesen darf. Alle Namen und
 * Zahlen sind erfunden, die Tagesreihen der Zähler in ihrer Form der Erzeugungsart nachgebildet.
 */
import './rollen-fixture';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '../src/App';
import { api } from '../src/api';
import { ausstattungApi } from '../src/ausstattungApi';
import { ausstattungFaehigkeiten, type AusstattungArtId } from '../src/ausstattung';
import { derive } from '../src/topology';
import { RECHTE_MATRIX, rechteSeed, sichtbareListe } from '../src/test/rollenFixtures';
import { setSelbstauskunft } from '../src/rollen';
import matrix from '../../../docs/contracts/v2/rechte-matrix.json' with { type: 'json' };
import { installHelpFixtures, NOW, site } from './help-fixtures';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

const q = new URLSearchParams(location.search);
const welt = q.get('welt') ?? 'haus';

interface Anlage {
  id: string;
  name: string;
  arten: AusstattungArtId[];
  /** Erzeugung jetzt in kW. */
  kw: number;
}

const ANLAGEN: Record<string, Anlage> = {
  haus: { id: 'help-site', name: 'Haus Birkenweg', arten: ['solar', 'batteriespeicher'], kw: 6.2 },
  solarpark: { id: 'help-site', name: 'Solarpark Talweg', arten: ['solar'], kw: 752 },
  windpark: { id: 'help-site', name: 'Windpark Hohe Heide', arten: ['wind'], kw: 4947 },
  windzaehler: { id: 'help-site', name: 'Windpark Hohe Heide', arten: ['wind'], kw: 4947 },
  biogas: { id: 'help-site', name: 'Biogas Lindenhof', arten: ['bhkw'], kw: 98 },
};

const FLOTTE: Anlage[] = [
  { id: 'f-wind', name: 'Windpark Hohe Heide', arten: ['wind'], kw: 4947 },
  { id: 'f-bio', name: 'Biogas Lindenhof', arten: ['bhkw'], kw: 98 },
  { id: 'f-park', name: 'Solarpark Talweg', arten: ['solar'], kw: 752 },
  { id: 'f-haus', name: 'Haus Birkenweg', arten: ['solar', 'batteriespeicher'], kw: 6.2 },
];

const zaehlerflotte = welt === 'zaehlerflotte';
const anlagen = welt === 'flotte' || zaehlerflotte ? FLOTTE : [ANLAGEN[welt]];
const nurZaehler = welt === 'windzaehler';
/** An diesen Anlagen misst nur der Zähler am Netzanschluss. */
const nurEinZaehler = (a: Anlage) => nurZaehler || (zaehlerflotte && !a.arten.includes('batteriespeicher'));
const alsPark = welt === 'solarpark' || welt === 'windpark' || nurZaehler;

// Die Hilfe-Bühne liest Ausstattung und Anlagensteuerung aus der Adresse.
const adresse = new URL(location.href);
adresse.searchParams.set('state', 'single');
if (welt !== 'flotte' && !zaehlerflotte) adresse.searchParams.set('ausstattung', anlagen[0].arten.join(','));
if (welt === 'biogas') adresse.searchParams.set('erzeuger', 'buettner');
history.replaceState(null, '', adresse);
installHelpFixtures();

const result = (value: unknown) => async () => structuredClone(value);
const stamm = (a: Anlage) => ({
  ...site, id: a.id, name: a.name,
  ...(a.arten.includes('batteriespeicher') ? {} : { netzladenErlaubt: false, plantKind: 'direktvermarktung', maxFeedInKw: null }),
});
const sites = anlagen.map(stamm);
const live = (a: Anlage) => {
  // Das Haus wie in der Topologie der Hilfe-Bühne: Verbrauch und Laden gehen genau in der Sonne auf.
  if (a.arten.includes('batteriespeicher')) return { ts: NOW, pvKw: a.kw, loadKw: 4, gridKw: 0, socPct: 64 };
  // Ohne gemessene Erzeugung rechnet die Box auch keinen Verbrauch aus.
  return nurEinZaehler(a)
    ? { ts: NOW, pvKw: null, loadKw: null, gridKw: -a.kw, socPct: null }
    : { ts: NOW, pvKw: a.kw, loadKw: 0, gridKw: -a.kw, socPct: null };
};
const ausstattung = (a: Anlage) => ({
  arten: a.arten, quelle: 'angabe' as const, angabe: { arten: a.arten, angegebenAm: NOW }, abgeleitet: [],
  faehigkeiten: ausstattungFaehigkeiten(a.arten),
});

/**
 * Die eingespeisten kWh je Viertelstunde bis 12 Uhr. Wind ist böig und hat am Morgen fünf Viertelstunden ohne
 * Messwert (`null`), Biogas läuft fast gleichmäßig, der Solarpark folgt der Sonne.
 */
function tagesreihe(a: Anlage): (number | null)[] {
  return Array.from({ length: 49 }, (_, i) => {
    const h = i / 4;
    if (a.arten.includes('wind')) {
      if (i >= 26 && i <= 30) return null;
      return Math.round(a.kw * (0.62 + 0.22 * Math.sin(h * 0.9) + 0.14 * Math.sin(h * 2.7 + 1))) / 4;
    }
    if (a.arten.includes('bhkw')) return Math.round(a.kw * (0.86 + 0.09 * Math.sin(h * 1.7) - (h >= 6 && h < 8 ? 0.3 : 0))) / 4;
    return Math.round(a.kw * Math.max(0, Math.sin(((h - 6) * Math.PI) / 12)) * (1 - 0.12 * Math.abs(Math.sin(h * 3.1)))) / 4;
  });
}

const basisOverview = await api.overview();
Object.assign(ausstattungApi, {
  ausstattung: async (id: string) => structuredClone(ausstattung(anlagen.find((a) => a.id === id) ?? anlagen[0])),
});
Object.assign(api, {
  listSites: result(sichtbareListe(sites)),
  tenantContext: result({ tenantId: 'help-tenant', name: 'Beispielbetrieb', betriebsart: welt === 'flotte' ? 'betreiber' : 'endkunde' }),
  overview: result({
    ...basisOverview,
    sites: anlagen.map((a) => ({
      ...basisOverview.sites[0], ...stamm(a), batteryWithoutDevice: false, live: live(a),
      anwendungen: ['monitoring'],
      energyToday: a.arten.includes('batteriespeicher') ? basisOverview.sites[0].energyToday
        : {
          pvKwh: nurEinZaehler(a) ? null : a.kw * 12, loadKwh: nurEinZaehler(a) ? null : 0, gridImportKwh: 0,
          gridExportKwh: zaehlerflotte ? tagesreihe(a).reduce<number>((s, kwh) => s + (kwh ?? 0), 0) : a.kw * 12,
        },
    })),
    totals: { ...basisOverview.totals, sites: anlagen.length, devices: anlagen.length, online: anlagen.length },
  }),
});

if (zaehlerflotte) {
  const verlauf = await api.history('help-site', 'day');
  Object.assign(api, {
    history: async (id: string) => {
      const a = anlagen.find((x) => x.id === id)!;
      if (!nurEinZaehler(a)) return structuredClone(verlauf);
      const reihe = tagesreihe(a);
      return {
        ...verlauf,
        buckets: verlauf.buckets.map((b, i) => ({
          ...b, pvKwh: null, loadKwh: null, gridImportKwh: reihe[i] == null ? null : 0, gridExportKwh: reihe[i],
          batteryChargeKwh: null, batteryDischargeKwh: null, socMinPct: null, socMaxPct: null, socLastPct: null,
        })),
      };
    },
  });
}

if (alsPark) {
  // Ein Park ohne Speicher und ohne Verbrauch: alles, was erzeugt wird, geht ins Netz.
  const a = anlagen[0];
  const erzeugerMessung = [
    { id: 'park-erzeuger', entityType: 'producer', typeLabel: 'Erzeuger', role: 'pv', category: 'producer', label: a.name, control: false,
      measures: [{ channel: 'pv_power_kw', unit: 'kW', role: 'pv', primary: true, value: a.kw }] },
  ];
  const messungen = [
    ...(nurZaehler ? [] : erzeugerMessung),
    { id: 'park-netz', entityType: 'grid-meter', typeLabel: 'Netzanschluss', role: 'grid', category: 'meter', label: 'Netzanschluss', control: false,
      measures: [{ channel: 'power_kw', unit: 'kW', role: 'grid', primary: true, value: -a.kw }] },
  ];
  const topologie = {
    schemaVersion: '1.0', entities: messungen.map((d) => ({ ...d, health: 'ok', capabilities: d.measures })),
    topology: derive({ entities: messungen.map((d) => ({ ...d, type: d.entityType, health: 'ok', capabilities: d.measures })) }),
  };
  const verlauf = await api.history(a.id, 'day');
  const plaene = verlauf.buckets.map((b) => ({
    ...b, pvKwh: nurZaehler ? null : a.kw / 4, loadKwh: nurZaehler ? null : 0, gridImportKwh: 0, gridExportKwh: a.kw / 4,
    batteryChargeKwh: null, batteryDischargeKwh: null, socMinPct: null, socMaxPct: null, socLastPct: null,
  }));
  const eingespeist = plaene.reduce((s, b) => s + b.gridExportKwh, 0);
  const erzeugt = nurZaehler ? null : eingespeist;
  Object.assign(api, {
    topology: result(topologie),
    siteEntities: result({
      registry: { revision: '1', composedAt: NOW, deviceId: 'help-box', reportedRevision: '1', reportedAt: NOW },
      entities: messungen.map((d) => ({
        ...d, deviceId: 'help-box', capabilities: { measure: d.measures.map(({ channel, unit }) => ({ channel, unit })) },
        guards: {}, syncStatus: 'in_sync', edgeSourceId: null,
        observed: { health: 'ok', lastTelemetryAt: NOW, reportedAt: NOW, channels: d.measures.map((m) => m.channel), appliedType: d.entityType },
      })),
      localSetup: [], staleOnDevice: [],
    }),
    siteAssets: result([]),
    controlStatus: result(null),
    curtailmentStatus: result(null),
    schedule: async () => { throw new Error('Diese Anlage hat keinen Fahrplan'); },
    siteEarnings: async () => { throw new Error('Noch keine Erlöse für diese Anlage'); },
    history: result({
      ...verlauf, buckets: plaene,
      totals: { ...verlauf.totals, batteryChargedKwh: null, batteryDischargedKwh: null, consumptionKwh: nurZaehler ? null : 0, pvGenerationKwh: erzeugt, gridImportKwh: 0, gridExportKwh: eingespeist,
        gridCostEur: null, batterySavingsPlannedEur: null, autarkiePct: null, eigenverbrauchPct: null },
    }),
    telemetry: result([]),
    logikListe: result({ logiken: [], darfBearbeiten: false }),
    siteSteuerlogik: result({ logiken: [] }),
    siteChargers: async () => { throw new Error('Keine Ladepunkte an dieser Anlage'); },
    siteCharging: result(null),
    siteVerbraucher: async () => { throw new Error('Keine Verbraucher an dieser Anlage'); },
    weather: async () => { throw new Error('Keine Wetterdaten'); },
    forecast: async () => { throw new Error('Keine Prognose'); },
  });
}

if (q.get('rolle') === 'leser') {
  const me = rechteSeed().me;
  const lesen = [...RECHTE_MATRIX.keys()].filter(
    (k) => (matrix.aktionen.find((x) => x.kennung === k)?.zellen as Record<string, string> | undefined)?.leser !== '-',
  );
  const leser = {
    ...me, name: 'Birgit Berger', rollen: ['leser'], unternehmensweit: false, unternehmen_rechte: [], kundenadministratoren: [],
    standorte: me.standorte.slice(0, 1).map((s) => ({ ...s, id: 'help-standort', rollen: ['leser'], rechte: lesen })),
  };
  Object.assign(api, { selbstauskunft: result(leser) });
  setSelbstauskunft(leser as never);
}

ReactDOM.createRoot(document.getElementById('root')!).render(<App initialAuth />);
