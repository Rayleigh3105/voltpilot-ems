/** Gemeinsame Bühne der Werkstatt-Fixtures: Liste der Werkstatt, die Akte hinter einer Zeile und deren Stubs. */
import { useEffect, useState } from 'react';
import { AppShell } from '../src/shell/AppShell';
import { GeraeteBereich } from '../src/pages/admin/GeraeteRegistryPage';
import { ApiError } from '../src/api';
import type { AkteHerkunft, GeraeteAkteReiter, PageId } from '../src/nav';

// Die Akte (Zeile der Liste) lädt mehr als die Werkstatt: ohne Antwort ginge jeder dieser Aufrufe an den echten Server.
// Die Boxen der Werkstatt haben noch keinen Kunden und kein Gerät; die Akte zeigt dann die Seite der Werkstatt.
const nichtDa = async () => { throw new ApiError(404, 'unbekannt'); };
export const akteStubs = {
  edgeUpdates: async () => ({ releases: [], rollouts: [], fleet: [] }),
  listDevices: async () => [],
  listPendingEnrollments: async () => [],
  geraeteAkte: nichtDa,
  geraeteFernlauf: nichtDa,
  geraeteFernNeustart: async () => ({ auftraege: [], naechsterErlaubtUm: null }),
  fernwartungBox: nichtDa,
  fernwartungTechniker: async () => [],
  boxVerlauf: nichtDa,
  fernwartungProtokoll: async () => [],
};

// Die Bühne kennt keinen Hash-Router: Die Akte (Zeile der Liste, `?von=werkstatt`) hält sie selbst; ein
// Akte-Hash beim Laden öffnet sie gleich, damit Tests direkt auf der Seite einer Box beginnen können.
type Akte = { ref: string; reiter: GeraeteAkteReiter | null; von?: AkteHerkunft | null };
function akteAusHash(): Akte | null {
  const m = /^#\/plattform\/geraete\/([^/?]+)\/([^/?]+)(?:\?von=(\w+))?/.exec(window.location.hash);
  return m ? { ref: decodeURIComponent(m[1]), reiter: m[2] as GeraeteAkteReiter, von: (m[3] as AkteHerkunft | undefined) ?? null } : null;
}

export function WerkstattBuehne() {
  const [akte, setAkte] = useState<Akte | null>(akteAusHash);
  const [page, setPage] = useState<PageId>(() => (akteAusHash() ? 'geraete-registry' : 'werkstatt'));
  useEffect(() => {
    const f = () => { const a = akteAusHash(); setAkte(a); setPage(a ? 'geraete-registry' : 'werkstatt'); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return <AppShell page={page} onNavigate={setPage} isAdmin showOverview={false} showAddAnlage={false}
    counts={{ sites: 3, devices: 3 }} tenants={[]} tenantOverride={null} onTenantChange={() => {}}>
    <GeraeteBereich page={page} geraeteAkte={akte}
      onNavigate={(r) => {
        if (typeof r !== 'string' && 'geraeteAkte' in r && r.geraeteAkte) {
          setAkte(r.geraeteAkte);
          setPage('geraete-registry');
          window.location.hash = `#/plattform/geraete/${r.geraeteAkte.ref}/${r.geraeteAkte.reiter ?? 'ueberblick'}${r.geraeteAkte.von ? `?von=${r.geraeteAkte.von}` : ''}`;
          return;
        }
        setAkte(null);
        window.location.hash = '#/werkstatt';
        setPage(typeof r === 'string' ? r : r.page);
      }} />
  </AppShell>;
}
