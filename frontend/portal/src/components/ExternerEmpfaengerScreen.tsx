import { useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { externenEmpfaengerAbbestellen, externenEmpfaengerBestaetigen, type ZustellwegBestaetigungsErgebnis } from '../api';
import { AuthScreen, TrustRow } from './AuthScreen';

/** Der Browser trennt sonst am Bindestrich: „per E-“ am Zeilenende, „Mail“ in der nächsten Zeile. */
function Ungetrennt({ children }: { children: string }) {
  return <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
}

/**
 * Die zwei Seiten hinter den Links aus den Mails an einen externen Empfänger einer Überwachung (Alerting Scheibe 6,
 * Entscheid 11B): `#/ueberwachungen/externe-empfaenger/bestaetigen?token=...` und `…/abbestellen?token=...`.
 * Gerendert von `main.tsx` vor und ohne den Auth-Bootstrap: ein externer Empfänger hat kein Portal-Konto. Darum
 * führt auch kein Knopf ins Portal.
 *
 * Beide Seiten fragen erst und handeln erst auf den Knopf: Mail-Dienste öffnen Links aus Mails zur Prüfung selbst.
 * Die Bestätigungs-Mail verspricht „ignorieren Sie diese Mail - es passiert nichts“; ein Bestätigen schon beim Laden
 * der Seite bräche das, und ein Abbestellen beim Laden träfe Menschen, die nie geklickt haben.
 */
export function ExternerEmpfaengerBestaetigenScreen({ token }: { token: string }) {
  const [zustand, setZustand] = useState<ZustellwegBestaetigungsErgebnis | 'frage' | 'laedt' | 'fehler'>('frage');

  function bestaetigen() {
    setZustand('laedt');
    externenEmpfaengerBestaetigen(token).then(
      (ergebnis) => setZustand(ergebnis),
      () => setZustand('fehler'),
    );
  }

  if (zustand === 'frage' || zustand === 'laedt') {
    return (
      <AuthScreen>
        <h1>Meldungen per E-Mail erhalten?</h1>
        <p className="vp-auth-hint">
          Jemand hat Ihre Adresse bei VoltPilot eingetragen, damit Sie die Meldungen einer Überwachung
          per <Ungetrennt>E-Mail</Ungetrennt> erhalten. Ein Konto brauchen Sie dafür nicht.
        </p>
        <Button variant="primary" size="lg" fullWidth onClick={bestaetigen} disabled={zustand === 'laedt'}>
          Ja, Meldungen erhalten
        </Button>
        <p className="vp-auth-note">Haben Sie das nicht erwartet? Dann schließen Sie diese Seite. Es passiert nichts.</p>
        <TrustRow />
      </AuthScreen>
    );
  }

  if (zustand === 'bestaetigt') {
    return (
      <AuthScreen>
        <h1>Bestätigt</h1>
        <div className="vp-alert vp-alert-ok" role="status">
          Sie erhalten die Meldungen dieser Überwachung jetzt per <Ungetrennt>E-Mail</Ungetrennt>. In jeder Mail steht ein
          Link zum Abbestellen.
        </div>
        <TrustRow />
      </AuthScreen>
    );
  }

  if (zustand === 'abgelaufen') {
    return (
      <AuthScreen>
        <h1>Link nicht mehr gültig</h1>
        <div className="vp-alert vp-alert-err" role="alert">
          Dieser Bestätigungslink ist ungültig, abgelaufen oder schon verwendet. Haben Sie schon bestätigt, ist nichts
          weiter zu tun. Sonst bitten Sie die Person, die Ihre Adresse eingetragen hat, Sie erneut einzutragen.
        </div>
        <TrustRow />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen>
      <h1>Das hat gerade nicht geklappt</h1>
      <div className="vp-alert vp-alert-err" role="alert">
        Die Bestätigung ist zurzeit nicht möglich. Bitte versuchen Sie es in wenigen Minuten erneut.
      </div>
      <Button variant="primary" size="lg" fullWidth onClick={bestaetigen}>
        Erneut versuchen
      </Button>
      <TrustRow />
    </AuthScreen>
  );
}

export function ExternerEmpfaengerAbbestellenScreen({ token }: { token: string }) {
  const [zustand, setZustand] = useState<'frage' | 'laedt' | 'abbestellt' | 'fehler'>('frage');

  function abbestellen() {
    setZustand('laedt');
    externenEmpfaengerAbbestellen(token).then(
      () => setZustand('abbestellt'),
      () => setZustand('fehler'),
    );
  }

  if (zustand === 'frage' || zustand === 'laedt') {
    return (
      <AuthScreen>
        <h1>Meldungen abbestellen?</h1>
        <p className="vp-auth-hint">
          Sie erhalten dann keine <Ungetrennt>E-Mails</Ungetrennt> mehr zu dieser Überwachung.
        </p>
        <Button variant="primary" size="lg" fullWidth onClick={abbestellen} disabled={zustand === 'laedt'}>
          Abbestellen
        </Button>
        <TrustRow />
      </AuthScreen>
    );
  }

  if (zustand === 'abbestellt') {
    return (
      <AuthScreen>
        <h1>Abbestellt</h1>
        <div className="vp-alert vp-alert-ok" role="status">
          Sie erhalten keine <Ungetrennt>E-Mails</Ungetrennt> mehr zu dieser Überwachung.
        </div>
        <TrustRow />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen>
      <h1>Das hat gerade nicht geklappt</h1>
      <div className="vp-alert vp-alert-err" role="alert">
        Das Abbestellen ist zurzeit nicht möglich. Bitte versuchen Sie es in wenigen Minuten erneut.
      </div>
      <Button variant="primary" size="lg" fullWidth onClick={abbestellen}>
        Erneut versuchen
      </Button>
      <TrustRow />
    </AuthScreen>
  );
}
