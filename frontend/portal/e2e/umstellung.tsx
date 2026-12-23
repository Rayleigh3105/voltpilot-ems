/**
 * Plattform-Verwaltung › Benutzer: die Karte „Umstellung auf Pakete“ (VOE-156, Teil umstellung). Die Admin-API-Stummel
 * sind ZUSTANDSBEHAFTET und halten die Regeln des Servers nach (Stand aus Nutzung, Buchung und „Basis genügt“, Start
 * erst wenn jeder entschieden ist, Rücknahme), damit die Spec Entscheiden, Starten und Zurücknehmen wirklich durchspielt.
 */
import { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { AppShell } from '../src/shell/AppShell';
import { MandantenPage } from '../src/pages/admin/MandantenPage';
import {
  adminApi, type ModulStand, type Tenant, type UmstellungKunde, type UmstellungNutzung, type UmstellungUebersicht,
} from '../src/admin/adminApi';
import { benutzerApi } from '../src/benutzer';
import { fleetApi } from '../src/admin/fleetApi';
import { api, ApiError } from '../src/api';
import { keycloak } from '../src/auth';
import { MODULE } from '../src/modulKatalog';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

Object.assign(keycloak, {
  tokenParsed: { name: 'Lena Voss', email: 'support-voss@voltpilot.local', realm_access: { roles: ['platform-admin'] } },
});

const ART: Record<string, UmstellungNutzung> = {
  speicher: { kennung: 'speicher', modul: 'speicher-fahrplan' },
  ueberwachungen: { kennung: 'ueberwachungen', modul: 'alarme' },
  ladepunkte: { kennung: 'ladepunkte', modul: 'ladepark' },
};

function kunde(id: string, name: string, segment: 'CI' | 'B2C'): Tenant {
  return { id, name, segment, plan: 'basic', betriebsart: null, betriebsartEffective: null, createdAt: '2026-11-03T09:00:00Z' };
}

const tenants: Tenant[] = [
  kunde('t-berger', 'Familie Berger', 'B2C'),
  kunde('t-demir', 'Familie Demir', 'B2C'),
  kunde('t-kunststoff', 'Beispiel Kunststoff GmbH', 'CI'),
  kunde('t-logistik', 'Muster Logistik AG', 'CI'),
];
const nutzung: Record<string, UmstellungNutzung[]> = {
  't-berger': [ART.speicher], 't-demir': [], 't-kunststoff': [ART.ueberwachungen, ART.ladepunkte], 't-logistik': [],
};
const gebucht: Record<string, string[]> = { 't-berger': ['speicher-fahrplan'], 't-demir': [], 't-kunststoff': [], 't-logistik': [] };
const hingenommen = new Set<string>();
let laeuft = false;

const basisVon = (t: Tenant) => (t.segment === 'B2C' ? 'basis-zuhause' : 'basis-industrie') as 'basis-zuhause' | 'basis-industrie';

function zeile(t: Tenant): UmstellungKunde {
  const basis = basisVon(t);
  const offen = nutzung[t.id].filter((n) => !gebucht[t.id].includes(n.modul));
  const stand = nutzung[t.id].length === 0 || offen.length === 0 ? (nutzung[t.id].length === 0 ? 'basis-genuegt' : 'gebucht')
    : hingenommen.has(t.id) ? 'basis-genuegt' : 'entscheiden';
  const buchbar = MODULE.filter((m) => m.fertig && m.fuer.includes(basis) && !gebucht[t.id].includes(m.id)).map((m) => m.id);
  return {
    tenantId: t.id, name: t.name, basis, nutzung: nutzung[t.id], ohneBuchung: offen.map((n) => n.kennung),
    gebuchteModule: gebucht[t.id], buchbar, stand,
  };
}

function uebersicht(): UmstellungUebersicht {
  const kunden = tenants.map(zeile);
  const entschieden = kunden.filter((k) => k.stand !== 'entscheiden').length;
  return {
    durchsetzung: laeuft, umgebung: false, boxenNeuSenden: false,
    gestartetAm: laeuft ? '2026-12-23T08:00:00Z' : null, gestartetVon: laeuft ? 'Lena Voss' : null,
    zurueckgenommenAm: null, zurueckgenommenVon: null, entschieden, gesamt: kunden.length,
    startbar: !laeuft && entschieden === kunden.length, startSperre: null, kunden,
  };
}

Object.assign(adminApi, {
  listUsers: async () => [],
  listSites: async () => [],
  personensuche: async () => [],
  modulStand: async (id: string): Promise<ModulStand> => ({
    basis: basisVon(tenants.find((t) => t.id === id)!), heute: '2026-12-23', buchungen: [], buchbar: [], anfragen: [],
  }),
  modulBuchen: async (id: string, modul: string) => {
    if (!zeile(tenants.find((t) => t.id === id)!).buchbar.includes(modul)) throw new ApiError(409, 'nicht buchbar');
    gebucht[id] = [...gebucht[id], modul];
    return { basis: null, heute: '2026-12-23', buchungen: [], buchbar: [], anfragen: [] };
  },
  modulUmstellung: async () => uebersicht(),
  umstellungBasisGenuegt: async (id: string) => { hingenommen.add(id); return uebersicht(); },
  umstellungStarten: async () => {
    if (!uebersicht().startbar) throw new ApiError(409, 'nicht startbar');
    laeuft = true;
    return uebersicht();
  },
  umstellungZuruecknehmen: async () => { laeuft = false; return uebersicht(); },
});
Object.assign(benutzerApi, { liste: async () => [] });
Object.assign(fleetApi, {
  fleet: async () => ({ sites: [], releases: [], unterstuetzungBis: {}, unterstuetzungStandorte: [] }),
});
Object.assign(api, { selbstauskunft: async () => ({ kundenbereich: { beendet: null }, standorte: [] }) });

function Fixture() {
  const [liste] = useState(tenants);
  return (
    <AppShell page="mandanten" onNavigate={() => undefined} isAdmin showOverview={false}
      showAddAnlage={false} counts={{ sites: 0, devices: 0 }} tenants={liste} tenantOverride={null}
      onTenantChange={() => undefined}>
      <MandantenPage tenants={liste} onReloadTenants={() => undefined} onJumpToTenant={() => undefined} />
    </AppShell>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<Fixture />);
