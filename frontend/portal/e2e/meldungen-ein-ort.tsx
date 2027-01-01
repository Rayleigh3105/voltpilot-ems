// Kunden-Alarmierung P3 („Ein Ort: Jetzt · Verlauf · Einstellen“): die Seite Meldungen mit festen Daten, je Kundenart
// (`?kunde=privat|unternehmen`) und Reiter (`?reiter=`). Dasselbe Fetch-Stell-Muster wie `ueberwachung-loeschen.tsx` -
// kein Server, aber derselbe Vertrag (`Meldung` mit P1-Text, `UeberwachungsRegel` mit Bedingung und Empfängern, Wege).
// Nichts verlässt den Browser: Probe, Push und Schalten antworten aus diesem Modul.
import ReactDOM from 'react-dom/client';
import { MeldungenPage } from '../src/pages/MeldungenPage';
import { keycloak } from '../src/auth';
import { PaketAnbieter } from '../src/paketKontext';
import type { Paket } from '../src/modulKatalog';
import './rollen-fixture';
import { modulKunde, ohnePaket } from './modul-fixture';
import { installMeldungenFixtures } from './meldungen-fixture';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';
import '../src/components/Profile.css'; // .vp-switch-knob der Einstellungs-Schalter (in der App lädt die Schale es)

Object.assign(keycloak, { token: 'e2e-token', authenticated: true, updateToken: async () => false });

const suche = new URLSearchParams(location.search);
const unternehmen = suche.get('kunde') === 'unternehmen';
const reiter = suche.get('reiter') ?? 'jetzt';
// Kunden-Alarmierung P4: `?ausfall=1` lässt einen Weg ausfallen (privat: die E-Mail, im Unternehmen ein Push-Gerät).
const ausfall = suche.get('ausfall') === '1';
const anfragen: unknown[] = [];
// `paket=industrie`: der Kunde mit durchgesetzter Basis (VOE-156), dem die Seite die Alarme anbietet.
if (suche.get('paket') === 'industrie') modulKunde('basis-industrie', ['alarme'], [], null);
// `paket=basis`: der Kunde der Basis ohne gebuchtes Modul (VOE-291): „Das melden wir“ zeigt nur die fünf Meldungen der Basis.
else if (suche.get('paket') === 'basis') modulKunde(unternehmen ? 'basis-industrie' : 'basis-zuhause', [], [], null);
else ohnePaket();
(window as unknown as { __anfragen: unknown[] }).__anfragen = anfragen;

installMeldungenFixtures({ unternehmen, ausfall, anfragen, mitAnlagen: true, pruefungAus: suche.get('pruefung') === 'aus' });


window.location.hash = `#/meldungen?reiter=${reiter}`;
// Die Schale setzt das Paket einmal; ohne diese Hülle liefe jede Regel, auch die eines nicht gebuchten Moduls.
const basis: Paket | null = suche.get('paket') === 'basis'
  ? { basis: unternehmen ? 'basis-industrie' : 'basis-zuhause', gebucht: [] }
  : null;
ReactDOM.createRoot(document.getElementById('root')!).render(
  <PaketAnbieter value={basis}>
    <MeldungenPage />
  </PaketAnbieter>,
);
