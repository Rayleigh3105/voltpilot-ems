/** Das Portal in einer Welt: Antworten anmelden, die Demo-Anmeldung setzen, die App unter der Leiste zeichnen. */
import type { Root } from 'react-dom/client';
import App from '../App';
import { keycloak } from '../auth';
import { BootErrorBoundary } from '../components/Boot';
import { fuehrung } from './fuehrung';
import { registriereAnlagen, BEREICH_ID } from './antworten/anlagen';
import { registriereBedienung } from './antworten/bedienung';
import { registriereEinstellungen } from './antworten/einstellungen';
import { registriereUems } from './antworten/uems';
import { registriereSteuerung } from './antworten/steuerung';
import { registriereErzeuger } from './antworten/erzeuger';
import { registriereHochlast } from './antworten/hochlast';
import { registriereNetzentgelt } from './antworten/netzentgelt';
import { registriereWerte } from './antworten/werte';
import { Rahmen } from './Rahmen';
import { adresse } from './sitzung';
import { welt, type KachelId, type Sicht, type Welt } from './welten';

/** Eine Anmeldung, die nie abläuft und nirgends hinführt. */
function meldeAn(w: Welt): void {
  const name = w.rolle === 'leser' ? 'Kundensicht' : 'Demo';
  Object.assign(keycloak, {
    token: 'demo', authenticated: true, updateToken: async () => false,
    tokenParsed: { name, email: '', tenant_id: BEREICH_ID, realm_access: { roles: ['operator'] } },
    // Abmelden führt zur ersten Seite; Konto-Schritte gibt es hier nicht.
    login: async () => {}, accountManagement: async () => {},
    logout: async () => location.assign(adresse(null)),
  });
}

export function zeigePortal(root: Root, kachel: KachelId, sicht: Sicht): void {
  const w = welt(kachel, sicht);
  meldeAn(w);
  registriereAnlagen(w);
  registriereWerte(w);
  registriereErzeuger(w);
  registriereBedienung(w);
  registriereSteuerung(w);
  registriereEinstellungen(w);
  registriereUems(w);
  registriereHochlast(w);
  registriereNetzentgelt(w);
  // Ein Aufruf mit Kachel beginnt beim ersten Schritt der Führung, sonst sähe man ihren Hinweis nie.
  const beginn = fuehrung(w).find((s) => s.sicht === w.sicht);
  if (!location.hash && beginn) history.replaceState(null, '', beginn.hash);
  root.render(
    <BootErrorBoundary>
      <Rahmen welt={w}>
        <App initialAuth sessionExpired={false} />
      </Rahmen>
    </BootErrorBoundary>,
  );
}
