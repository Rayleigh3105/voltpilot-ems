/**
 * Prüfbühne „Lage der Anlage“, Biogas Engelhardt am 12.12.2026 um 09:33 (Konzept „Live zuerst, der Rest kommt nach“):
 * das echte Portal mit den Antworten jenes Morgens. `?fall=` nennt die Lage (`src/test/lagenFixtures.ts`); die
 * Anlagensteuerung wurde zuletzt um 00:27 Uhr gelesen. Die Uhr stellt der Test.
 */
import './rollen-fixture';
import ReactDOM from 'react-dom/client';
import App from '../src/App';
import { api } from '../src/api';
import { installHelpFixtures, devices, site, sites } from './help-fixtures';
import { erzeugerBeispiel } from '../src/test/erzeugerFixtures';
import { ENGELHARDT } from '../src/test/lagenFixtures';
import { sichtbareListe } from '../src/test/rollenFixtures';
import { derive } from '../src/topology';
import { lageAntwort, mitAusschalter, stand } from './lage-werkzeug';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

const STEUERUNG_GELESEN = '2026-12-11T23:27:00.000Z';

installHelpFixtures();
Object.assign(site, { name: 'Biogas Engelhardt' });
Object.assign(sites[0], site);
const s = stand(ENGELHARDT);
const antwort = (v: unknown) => async () => structuredClone(v);
const ov = (await api.overview()) as unknown as { sites: Record<string, unknown>[]; totals: Record<string, unknown> };
const anlage = {
  ...ov.sites[0], name: site.name, lastSeenAt: s.lastSeenAt, onlineCount: s.online ? 1 : 0, waitingCount: 0, deviceCount: 1,
  worstStatus: s.online ? 'online' : 'stale', live: { ts: s.ts, pvKw: 59.7, loadKw: null, gridKw: null, socPct: null },
  lage: lageAntwort(ENGELHARDT),
};
const steuerung = {
  id: 'eh-steuerung', entityType: 'anlagensteuerung', typeLabel: 'Anlagensteuerung', role: 'pv', category: 'producer', label: 'Anlagensteuerung',
  control: false, health: s.frisch || s.online ? 'ok' : 'stale', observed: null,
  measures: [{ channel: 'power_kw', unit: 'kW', role: 'pv', primary: true, value: 59.7 }],
};
Object.assign(api, {
  lage: antwort(anlage.lage),
  overview: antwort({ ...ov, sites: [anlage], totals: { ...ov.totals, sites: 1, devices: 1, online: anlage.onlineCount } }),
  listSites: antwort(sichtbareListe([site as never])),
  listDevices: antwort(sichtbareListe([{ ...devices[0], lastSeenAt: s.lastSeenAt } as never])),
  tenantContext: antwort({ tenantId: 'help-tenant', name: 'Biogas Engelhardt', betriebsart: 'endkunde' }),
  topology: antwort({
    schemaVersion: '1.0',
    entities: [{ ...steuerung, capabilities: steuerung.measures }],
    topology: derive({ entities: [{ ...steuerung, type: steuerung.entityType, capabilities: steuerung.measures }] } as never),
  }),
  erzeugerJetzt: async () => {
    const e = erzeugerBeispiel('engelhardt', new Date(), 'nb');
    e.steuerung.name = 'Anlagensteuerung';
    if (!s.frisch) for (const w of Object.values(e.werte)) w.gelesenAm = STEUERUNG_GELESEN;
    return e;
  },
});
mitAusschalter();
ReactDOM.createRoot(document.getElementById('root')!).render(<App initialAuth />);
