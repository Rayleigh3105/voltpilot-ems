import './rollen-fixture';
import ReactDOM from 'react-dom/client';
import App from '../src/App';
import { installSteuerungFixtures } from './steuerung-fixtures';
import { anliegenStummel } from './anliegen-fixture';
import { installMeldungenFixtures } from './meldungen-fixture';
import { installKlickDaten } from './klick-probe-daten';
import { installIndustrieDaten } from './klick-probe-industrie';
import { installStringWechselrichter } from './klick-probe-strings';
import { api } from '../src/api';
import { modulKunde } from './modul-fixture';
import { MODULE, type BasisId } from '../src/modulKatalog';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

installSteuerungFixtures();
anliegenStummel();
const params = new URLSearchParams(location.search);
const gebucht = (params.get('module') ?? '').split(',').filter(Boolean);
const industrie = params.get('haus') === 'industrie';

// Die Anlagenseiten (Cockpit, Verlauf, Steuerung, Geräte) sprechen in beiden Häusern die Beispieldaten der Steuerung.
if (industrie) {
  // Das Referenzunternehmen Ahrenberg (`startansicht.tsx`) stellt Unternehmen, Standorte, Messstellen und das Paket; es
  // legt seine Stummel über die der Steuerung und rendert selbst. Darum erst danach laden.
  (window as unknown as { __anlagenStummel: Record<string, unknown> }).__anlagenStummel = { ...(api as unknown as Record<string, unknown>) };
  await import('./startansicht');
  // Die Momentaufnahme gibt Verlauf und Erlösen bewusst keine Antwort; der Klicktest braucht sie auf Messwerte- und Lastspitzen-Seite.
  const stummel = (window as unknown as { __anlagenStummel: Record<string, unknown> }).__anlagenStummel;
  Object.assign(api, { history: stummel.history, earnings: stummel.earnings });
  // Außen um das `fetch` der Bühne: sie antwortet auf jeden unbekannten Pfad mit 404.
  installKlickDaten();
  installMeldungenFixtures({ unternehmen: true, ausfall: false, anfragen: [], mitAnlagen: false });
  installIndustrieDaten();
  if (gebucht.includes('strings-anomalien')) installStringWechselrichter();
} else {
  installKlickDaten();
  const basis = 'basis-zuhause' satisfies BasisId;
  const buchbar = MODULE.filter((m) => m.fertig && m.fuer.includes(basis) && !gebucht.includes(m.id)).map((m) => m.id);
  modulKunde(basis, buchbar, gebucht);
  installMeldungenFixtures({ unternehmen: false, ausfall: false, anfragen: [], mitAnlagen: false });
  // `anlage=leer`: die Anlage ist angelegt, aber nichts daran angeschlossen - keine Box, kein Gerät, keine Anlagenteile.
  if (params.get('anlage') === 'leer') {
    const leer = (wert: unknown) => async () => structuredClone(wert);
    const vorher = api.siteEntities.bind(api);
    const geraeteVorher = api.listDevices.bind(api);
    const topologieVorher = api.topology.bind(api);
    Object.assign(api, {
      listDevices: async () => ({ ...(await geraeteVorher()), eintraege: [] }), siteAssets: leer([]), siteChargers: leer({ budget: null, chargers: [] }),
      topology: async (...a: Parameters<typeof api.topology>) => ({ ...(await topologieVorher(...a)), entities: [] }),
      siteEntities: async (...a: Parameters<typeof api.siteEntities>) => ({ ...(await vorher(...a)), entities: [], localSetup: [] }),
    });
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(<App initialAuth />);
}
