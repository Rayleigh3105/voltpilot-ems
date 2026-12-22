import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Design-system tokens (CSS custom properties) - loaded once, app-wide.
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
// Core component styles (Button / Card / Skeleton affordance + focus rings).
import '../designsystem/components/core/core.css';
// Shell primitives (NavItem / Modal / KpiCard) styles.
import '../designsystem/components/shell/shell.css';
import './index.css';

import { initAuth, keycloak, login, wasRateLimited, wasSessionExpired } from './auth';
import { BOOT_TIMEOUT_MS, BootTimeoutError, bootOutcome, withTimeout } from './boot';
import { BootErrorBoundary, BootSplash } from './components/Boot';
import { initInstallApp } from './installApp';
import { koppelEmpfang, koppelLinkAnnehmen } from './koppelLink';
import {
  externerEmpfaengerAbbestellenToken,
  externerEmpfaengerBestaetigenToken,
  isRegisterRoute,
  istMailLink,
  zustellwegAbmeldenToken,
  zustellwegBestaetigenToken,
} from './nav';
import { registerServiceWorker } from './serviceWorker';

// Die Bestätigungsseite braucht nur, wer den Link aus der Mail öffnet - ein Lazy-Stück, nicht Teil des
// ersten Bilds (Bündel-Wächter `test/bundle-smoke.sh`). Bis es da ist, steht der Ladeschirm.
const ZustellwegBestaetigenScreen = lazy(() =>
  import('./components/ZustellwegBestaetigenScreen').then((m) => ({ default: m.ZustellwegBestaetigenScreen })),
);
const ZustellwegAbmeldenScreen = lazy(() =>
  import('./components/ZustellwegAbmeldenScreen').then((m) => ({ default: m.ZustellwegAbmeldenScreen })),
);
const ExternerEmpfaengerBestaetigenScreen = lazy(() =>
  import('./components/ExternerEmpfaengerScreen').then((m) => ({ default: m.ExternerEmpfaengerBestaetigenScreen })),
);
const ExternerEmpfaengerAbbestellenScreen = lazy(() =>
  import('./components/ExternerEmpfaengerScreen').then((m) => ({ default: m.ExternerEmpfaengerAbbestellenScreen })),
);

// App-Hülle. Beides läuft VOR dem Auth-Bootstrap, weil beides von ihm
// unabhängig ist: `beforeinstallprompt` feuert kurz nach dem Laden und wird
// nicht wiederholt (wer erst beim Öffnen der Einstellungen zuhört, hat es
// verpasst), und die Registrierung wartet ohnehin selbst auf `load`, damit sie
// nie mit dem ersten Bild um Bandbreite konkurriert.
initInstallApp(window);
registerServiceWorker();

// Alerting Scheibe 3 (§6.8): ein Klick auf eine Push-Benachrichtigung in einem
// bereits offenen Tab schickt ihre Ziel-Adresse hierher (public/sw.js
// `notificationclick`) - der Tab navigiert dann selbst, statt einen zweiten zu öffnen.
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const daten = event.data as { type?: string; url?: string } | undefined;
    if (daten?.type === 'vp-push-click' && daten.url) {
      window.location.hash = daten.url;
    }
  });
}

// Keep the access token fresh in the background.
keycloak.onTokenExpired = () => {
  void keycloak.updateToken(30);
};

// ONE root, re-rendered as the boot progresses (splash -> outcome). The error
// boundary wraps every render so an exception anywhere lands on a German
// recovery card, never a blank page.
const root = ReactDOM.createRoot(document.getElementById('root')!);

function render(app: React.ReactElement) {
  root.render(
    <React.StrictMode>
      <BootErrorBoundary>{app}</BootErrorBoundary>
    </React.StrictMode>,
  );
}

// Loop guard for the automatic login redirect: set right before redirecting to
// Keycloak, cleared on an authenticated boot. If a boot finds it STILL set and
// unauthenticated (browser back from Keycloak, a refused/failed code exchange),
// the portal shows the manual login card instead of bouncing to Keycloak again -
// Keycloak's own error pages stay visible, never an infinite redirect loop.
const AUTO_LOGIN_GUARD = 'vp.auth.autoLoginRedirect';

// White-page fix, part 1: something is on screen from the first frame on -
// whatever initAuth() does afterwards can only ever REPLACE this splash.
render(<BootSplash />);

// Der Direktlink vom Gehäuse (`#/k/<referenz>`, nginx leitet `/k/<referenz>` hierher): die Referenz
// in den Speicher (Tab und 24 Stunden im Browser) und aus der Adresse, BEVOR die Anmeldung die Adresse
// mitnimmt. Ohne Sitzung zeigt das Portal dann die Empfangsseite; angemeldet bietet die App sie an.
const koppelAnnahme = koppelLinkAnnehmen(window.location, (url) =>
  window.history.replaceState(window.history.state, '', url),
);

// The confirmation-mail link (`#/zustellweg/bestaetigen?token=...`, §6.6):
// its API endpoint takes no login, so this short-circuits BEFORE initAuth()
// even runs - an unreachable/slow Keycloak (the very reason the click often
// has no session: another device/browser) must never block it. Works
// whether the browser happens to be logged in or not, since it never asks.
const zustellwegToken = zustellwegBestaetigenToken();
// Kunden-Alarmierung P0: derselbe Link im SCHON OFFENEN Portal (in die Adresszeile desselben Tabs eingefügt) ändert
// nur den Hash - kein neuer Boot. Die App las ihn als unbekannte Route, zeigte die Startseite, und die Adresse blieb
// unbestätigt. Darum neu laden: der Boot oben zeigt dann die Bestätigungsseite, die Anmeldung des Tabs bleibt
// (`sessionStorage`). Vor der App angemeldet, also vor ihren `hashchange`-Hörern - die sehen den Link nie.
// Kunden-Alarmierung P2 (KA-1 A): „Abmelden" unter jeder Mail - derselbe Weg ohne Anmeldung.
const abmeldenToken = zustellwegAbmeldenToken();
// Alerting Scheibe 6 (Entscheid 11B): die Links aus den Mails an einen externen Empfänger einer Überwachung. Er hat
// kein Portal-Konto und käme über die Anmeldung nie hinaus - darum ebenfalls vor `initAuth()`.
const externBestaetigenToken = externerEmpfaengerBestaetigenToken();
const externAbbestellenToken = externerEmpfaengerAbbestellenToken();
window.addEventListener('hashchange', (e) => {
  if (!istMailLink()) return;
  e.stopImmediatePropagation();
  window.location.reload();
});
if (zustellwegToken) {
  render(
    <Suspense fallback={<BootSplash />}>
      <ZustellwegBestaetigenScreen token={zustellwegToken} />
    </Suspense>,
  );
} else if (abmeldenToken) {
  render(
    <Suspense fallback={<BootSplash />}>
      <ZustellwegAbmeldenScreen token={abmeldenToken} />
    </Suspense>,
  );
} else if (externBestaetigenToken) {
  render(
    <Suspense fallback={<BootSplash />}>
      <ExternerEmpfaengerBestaetigenScreen token={externBestaetigenToken} />
    </Suspense>,
  );
} else if (externAbbestellenToken) {
  render(
    <Suspense fallback={<BootSplash />}>
      <ExternerEmpfaengerAbbestellenScreen token={externAbbestellenToken} />
    </Suspense>,
  );
} else {
  // White-page fix, part 2: the whole auth bootstrap is bounded. keycloak-js
  // contains unbounded iframe/postMessage waits (a Keycloak/proxy error page
  // inside a hidden iframe never answers), so a hard ceiling here is the only
  // reliable guarantee that the boot always settles into a rendered state.
  Promise.resolve()
    .then(() => withTimeout(initAuth(), BOOT_TIMEOUT_MS))
    .then((authenticated) => {
      const outcome = bootOutcome({
        authenticated,
        registerRoute: isRegisterRoute(),
        guardWasSet: sessionStorage.getItem(AUTO_LOGIN_GUARD) !== null,
        rateLimited: wasRateLimited(),
        koppel: authenticated ? null : (koppelEmpfang(koppelAnnahme)?.art ?? null),
      });
      switch (outcome.kind) {
        case 'app':
          sessionStorage.removeItem(AUTO_LOGIN_GUARD);
          render(<App initialAuth sessionExpired={wasSessionExpired()} />);
          return;
        case 'register':
          // Self-registration lives in the portal, not Keycloak - its route must
          // render without the redirect (the Keycloak login page links here).
          render(<App initialAuth={false} initialView="register" />);
          return;
        case 'koppel':
          // Kein Ziel für den Schleifenschutz: die Empfangsseite leitet nicht selbst weiter.
          sessionStorage.removeItem(AUTO_LOGIN_GUARD);
          render(<App initialAuth={false} initialView={outcome.lesbar ? 'koppel' : 'koppel-unlesbar'} />);
          return;
        case 'autoLogin':
          // No session, no stored tokens: go STRAIGHT to the Keycloak login
          // instead of a "Jetzt anmelden" pre-step. The card behind stays as a
          // fallback if the navigation is interrupted.
          sessionStorage.setItem(AUTO_LOGIN_GUARD, '1');
          render(<App initialAuth={false} redirecting />);
          login();
          return;
        case 'login':
          sessionStorage.removeItem(AUTO_LOGIN_GUARD);
          render(
            <App
              initialAuth={false}
              sessionExpired={wasSessionExpired()}
              rateLimited={wasRateLimited()}
            />,
          );
          return;
      }
    })
    .catch((err) => {
      // Never leave a blank page, whatever failed.
      // eslint-disable-next-line no-console
      console.error('Keycloak init failed', err);
      if (err instanceof BootTimeoutError) {
        // The init hung (hidden-iframe error page, stalled proxy, ...). Fall to
        // the manual card WITHOUT wiping stored state - "Anmelden" does a clean
        // full-page login() that works even when the silent iframes are broken.
        render(<App initialAuth={false} authTimeout rateLimited={wasRateLimited()} />);
        return;
      }
      render(<App initialAuth={false} authError />);
    });
}
