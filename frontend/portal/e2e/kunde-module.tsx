/**
 * Plattform-Verwaltung › Benutzer: „Neuer Kunde“ mit Basis und Modulen und die Karte „Paket und Module“ der
 * Kundenakte (VOE-156, Teil kunde-anlegen). Die Admin-API-Stummel sind ZUSTANDSBEHAFTET und halten die Regeln des
 * Servers nach (fertig, Basis, braucht, Kündigen zu einem Tag), damit die Spec Anlegen, Buchen und Kündigen
 * wirklich durchspielt. Der Betriebstag ist fest (12.01.2027), damit „läuft noch“ nicht von der Uhr abhängt.
 */
import { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { AppShell } from '../src/shell/AppShell';
import { MandantenPage } from '../src/pages/admin/MandantenPage';
import { adminApi, type ModulBuchung, type ModulStand, type Tenant } from '../src/admin/adminApi';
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

const HEUTE = '2027-01-12';

Object.assign(keycloak, {
  tokenParsed: { name: 'Lena Voss', email: 'support-voss@voltpilot.local', realm_access: { roles: ['platform-admin'] } },
});

function kunde(id: string, name: string, segment: 'CI' | 'B2C'): Tenant {
  return { id, name, segment, plan: 'basic', betriebsart: null, betriebsartEffective: null, createdAt: '2026-11-03T09:00:00Z' };
}

let tenants: Tenant[] = [
  kunde('t-solar', 'Solarhof Beispiel', 'B2C'),
  kunde('t-nord', 'Musterwerk Nord GmbH', 'CI'),
  kunde('t-ahrenberg', 'Kunststoffwerk Ahrenberg GmbH', 'CI'),
];

function buchung(modul: string, ab: string, endetAm: string | null): ModulBuchung {
  return { id: `${modul}-${ab}`, modul, gebuchtAb: ab, endetAm, gebuchtVon: 'Lena Voss', angelegtAt: `${ab}T08:00:00Z` };
}
const buchungen: Record<string, ModulBuchung[]> = {
  't-solar': [],
  't-nord': [],
  't-ahrenberg': [buchung('alarme', '2027-01-04', '2027-01-31'), buchung('messstellen-berichte', '2027-01-04', null)],
};

const basisVon = (t: Tenant) => (t.segment === 'B2C' ? 'basis-zuhause' : 'basis-industrie') as ModulStand['basis'];
const laeuft = (b: ModulBuchung) => b.gebuchtAb <= HEUTE && (b.endetAm == null || b.endetAm >= HEUTE);

function stand(id: string): ModulStand {
  const t = tenants.find((x) => x.id === id)!;
  const basis = basisVon(t)!;
  const gebucht = new Set((buchungen[id] ?? []).filter(laeuft).map((b) => b.modul));
  const buchbar = MODULE.filter((m) => m.fertig && m.fuer.includes(basis) && !gebucht.has(m.id) && m.braucht.every((x) => gebucht.has(x)))
    .map((m) => m.id);
  return { basis, heute: HEUTE, buchungen: buchungen[id] ?? [], buchbar };
}

Object.assign(adminApi, {
  listUsers: async () => [],
  listSites: async () => [],
  personensuche: async () => [],
  createTenant: async (input: { name: string; basis: 'basis-zuhause' | 'basis-industrie'; module: string[] }) => {
    const t = kunde('t-' + (tenants.length + 1), input.name, input.basis === 'basis-zuhause' ? 'B2C' : 'CI');
    tenants = [...tenants, t];
    buchungen[t.id] = input.module.map((m) => buchung(m, HEUTE, null));
    return t;
  },
  modulStand: async (id: string) => stand(id),
  modulBuchen: async (id: string, modul: string) => {
    if (!stand(id).buchbar.includes(modul)) throw new ApiError(409, 'nicht buchbar');
    buchungen[id] = [...buchungen[id], buchung(modul, HEUTE, null)];
    return stand(id);
  },
  modulKuendigen: async (id: string, modul: string, endetAm: string) => {
    buchungen[id] = buchungen[id].map((b) => (b.modul === modul && laeuft(b) ? { ...b, endetAm } : b));
    return stand(id);
  },
});
Object.assign(benutzerApi, { liste: async () => [] });
Object.assign(fleetApi, {
  fleet: async () => ({ sites: [], releases: [], unterstuetzungBis: {}, unterstuetzungStandorte: [] }),
});
Object.assign(api, { selbstauskunft: async () => ({ kundenbereich: { beendet: null }, standorte: [] }) });

function Fixture() {
  const [liste, setListe] = useState(tenants);
  return (
    <AppShell page="mandanten" onNavigate={() => undefined} isAdmin showOverview={false}
      showAddAnlage={false} counts={{ sites: 0, devices: 0 }} tenants={liste} tenantOverride={null}
      onTenantChange={() => undefined}>
      <MandantenPage tenants={liste} onReloadTenants={() => setListe([...tenants])} onJumpToTenant={() => undefined} />
    </AppShell>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<Fixture />);
