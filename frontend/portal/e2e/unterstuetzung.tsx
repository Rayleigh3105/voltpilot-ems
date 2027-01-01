import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { BenutzerPage } from '../src/pages/BenutzerPage';
import { MandantenPage } from '../src/pages/admin/MandantenPage';
import { adminApi } from '../src/admin/adminApi';
import { AppShell } from '../src/shell/AppShell';
import { benutzerApi } from '../src/benutzer';
import { benutzerFixture } from '../src/test/benutzerFixtures';
import { rechteSeed } from '../src/test/rollenFixtures';
import { anfrageFixture, notfallFixture, unterstuetzungFixture } from '../src/test/unterstuetzungFixtures';
import { unterstuetzungApi } from '../src/unterstuetzung';
import { fleetApi } from '../src/admin/fleetApi';
import { setSelbstauskunft } from '../src/rollen';
import { keycloak } from '../src/auth';
import type { Unterstuetzung, UnterstuetzungGewaehren } from '../src/api';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';
const modus = new URLSearchParams(location.search).get('modus');
let me = rechteSeed().me;
let liste: Unterstuetzung[] = [modus === 'notfall' ? notfallFixture() : unterstuetzungFixture()];
let anfragen = modus === 'anfrage' ? [anfrageFixture()] : [];
if (modus === 'partner') { me = { ...rechteSeed('TB').me, kundenbereiche: [{ id: me.kundenbereich!.id, name: me.kundenbereich!.name, umfang: 'einrichten_und_bedienen', endet: '2026-12-15T23:00:00Z' }] }; }
if (modus === 'leser') me = rechteSeed('IK').me;
keycloak.tokenParsed = { sub: me.kennung!, name: me.name!, tenant_id: me.kundenbereich!.id, realm_access: { roles: modus === 'admin' ? ['platform-admin'] : modus === 'partner' ? ['partner'] : [] } };
function aktuell() { me = { ...me, unterstuetzungen: modus === 'partner' ? { eigene: liste, gewaehrte: [] } : { eigene: [], gewaehrte: liste.filter(u => u.zustand === 'aktiv' && !u.einladung) } }; setSelbstauskunft(me); }
aktuell();
benutzerApi.liste = async () => benutzerFixture(); benutzerApi.protokoll = async () => [];
unterstuetzungApi.standorte = async () => me.standorte;
unterstuetzungApi.liste = async () => [...liste]; unterstuetzungApi.anfragen = async () => [...anfragen]; unterstuetzungApi.hinweise = async () => [];
unterstuetzungApi.aktualisieren = async () => aktuell();
unterstuetzungApi.erneutEinladen = async id => liste.find(u => u.id === id)!;
unterstuetzungApi.ablehnen = async () => { anfragen = []; };
unterstuetzungApi.beenden = async id => { liste = liste.map(u => u.id === id ? { ...u, zustand: 'archiviert', banner: null, text: 'Beendet durch Jonas Wendlinger' } : u); aktuell(); };
unterstuetzungApi.verlaengern = async (id, bis) => { const neu = { ...liste.find(u => u.id === id)!, gueltig_bis: bis, id: 'verlaengert' }; liste = liste.map(u => u.id === id ? neu : u); aktuell(); return neu; };
declare global { interface Window { letzteGewaehrung?: UnterstuetzungGewaehren } }
unterstuetzungApi.gewaehren = async body => { window.letzteGewaehrung = body; const neu = { ...unterstuetzungFixture(), id: 'neu', einladung: body.anfrage_id ? null : { gesendet_am: '2026-10-20T08:15:00Z', gueltig_bis: '2026-10-27T08:15:00Z' }, ...(body.anfrage_id ? {} : { unterstuetzer: { kennung: 'TB', name: body.email! }, umfang: body.umfang!, gueltig_bis: body.gueltig_bis!, banner: null }) }; liste = [...liste, neu]; anfragen = []; aktuell(); return neu; };
adminApi.listUsers = async () => []; adminApi.listSites = async () => [];
// vp-kunde-sofort-loeschen-mit-daten: Kunde mit Daten - nicht Gegenstand dieser Bühne.
adminApi.kundeLoeschbarkeit = async () => ({ tenantId: me.kundenbereich!.id,
  daten: ['messwerte'], beendetAm: null,
  folgen: { anlagen: 0, boxen: [], personen: 0 } });
fleetApi.fleet = async () => ({ sites: [], releases: [], unterstuetzungBis: {}, unterstuetzungStandorte: me.standorte.map(s => ({ id: s.id, name: s.name, tenantId: me.kundenbereich!.id })) });
function Ansicht() {
  const [tenant, setTenant] = useState(me.kundenbereich!.id);
  return <AppShell page={modus === 'admin' ? 'mandanten' : modus === 'partner' ? 'uebersicht' : 'kunden-benutzer'} onNavigate={() => {}} isAdmin={modus === 'admin'} showOverview={false}
    counts={{ sites: 3, devices: 0 }} tenants={[]} tenantOverride={tenant} onTenantChange={v => { setTenant(v ?? ''); }}>
    {modus === 'admin' ? <MandantenPage tenants={[{ id: me.kundenbereich!.id, name: me.kundenbereich!.name, segment: 'CI', plan: 'basic', betriebsart: 'betreiber', betriebsartEffective: 'betreiber', createdAt: '2026-10-01T00:00:00Z' }]} onReloadTenants={() => {}} onJumpToTenant={() => {}} /> : modus === 'partner' ? null : <BenutzerPage />}
  </AppShell>;
}
ReactDOM.createRoot(document.getElementById('root')!).render(<Ansicht />);
