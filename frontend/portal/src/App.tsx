import { aktiveKundenbereiche, darf, kannTechnikSchalterSehen, ohneStandort, RechteStandort, setSelbstauskunft, showTechnicalLayer, sichtbareStandorte, teilansichtKopf, useRollen, useTechnikSchalter } from './rollen';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../designsystem/components/core/Button';
import { Card } from '../designsystem/components/core/Card';
import { Icon } from '../designsystem/components/core/Icon';
import { ANMELDE_TEXT, AuthScreen, TrustRow } from './components/AuthScreen';
import { currentRoles, isPlatformAdmin, keycloak, login } from './auth';
import { leseEntwurf, meinEntwurfSchluessel } from './anlageEntwurf';
import { einrichtungSpaeter, merkeEinrichtungSpaeter } from './einrichtungSpaeter';
import {
  api,
  ApiError,
  setTenantOverride,
  setKundenbereich,
  type Betriebsart,
  type Device,
  type Funktionen,
  type Site,
  type StandorteAmStichtag,
  type Unternehmen,
} from './api';
import { type Tenant } from './admin/adminApi';
import {
  canonicalShellHash,
  canonicalShellRoute,
  flottenName,
  flottenLandung,
  kopfPfad,
  orteAus,
  pfadWert,
  pfadZeile,
  redirectAdminToPlattform,
  showOverviewNav,
  showPortfolioNav,
  startEbene,
  type PfadGlied,
} from './betriebsart';
import { AppShell } from './shell/AppShell';
import {
  anlageRoute,
  aufbauHash,
  boxSeiteHash,
  canonicalAnlageHash,
  canonicalStandortHash,
  canonicalVerbrauchHash,
  canonicalPlatformHash,
  isPlattformBereich,
  isGeraeteBereich,
  hashForRoute,
  isBootHash,
  pageRoute,
  parseMessstelleWerte,
  PLATFORM_PAGES,
  routeFromHash,
  standortMessstellenRoute,
  standortBereichRoute,
  kennzahlRoute,
  berichtRoute,
  energieeinsatzRoute,
  verbrauchEinsatzHash,
  verbrauchListeHash,
  energiezielRoute,
  massnahmeRoute,
  abweichungRoute,
  verbesserungRoute,
  energiemanagementRoute,
  dokumentRoute,
  personRoute,
  auditRoute,
  feststellungRoute,
  managementbewertungRoute,
  messstelleRoute,
  standortRoute,
  transitionKind,
  type PageId,
  type Route,
  werkstattHash,
} from './nav';
import { PAGE_CHUNK } from './pageChunks';
import { darfEnergieeinsaetzeSehen, darfEnergiemanagementSehen, darfVerbesserungSehen } from './bereichSicht';
import { transitionToRoute } from './pageTransition';
import { hatGeldWelt } from './geldWelt';
import { geldAnlagen } from './funktionenRegeln';
import type { UebersichtEbene } from './uebersicht';
import { showAddAnlageButton } from './addAnlage';
import {
  activeAreaKey,
  aktiverEintrag,
  anlageSidebar,
  ebenenAktiv,
  ebenenBereiche,
  ebenenLeiste,
  ebenenOrt,
  ebenenReiter,
  ebenenTitel,
  EBENEN_SEITEN,
  istDetailseite,
  misstAnlage,
  resolveAnlage,
  standortEinstiege,
  telefonReiterBereiche,
  standortBereichFuer,
  unternehmensGruppen,
  type EbenenLesemodell,
} from './ebenenNav';
import { paketAus, paketFlaechen, paketLandung } from './ebenenNav';
import type { Paket } from './modulKatalog';
import { PaketAnbieter } from './paketKontext';
import { healthBadge, sameHealthFacts, type AnlageHealthFacts } from './health';
import { lageAnsage } from './lage';
import { LageKontext, useLageQuelle } from './LageKontext';
import { deviceHealthForSite, LIVENESS_POLL_MS } from './liveness';
import { anlagenOptionen } from './anlagenWahl';
import {
  recordCurrentNavigation,
  recordNewNavigation,
  replaceCurrentNavigation,
  requestNavigation,
} from './navigationBlocker';
import { useFreshnessPoll } from './useFreshnessPoll';
import { sprungziel, type Sprung } from './uemsSprung';
import { useDeployWatch } from './deployWatch';
import { aufmerksamkeitTitel } from './steuerungAufmerksamkeit';
import { useAnlageSurface } from './useAnlageSurface';
import { seitendatenVorab } from './seitenVorab';
import { merkeStartAnlage, vergissStartAnlage, vorabAdresse } from './startAnlage';
import { AnlageAnlegenDrawerLazy as AnlageAnlegenDrawer } from './components/AnlageAnlegenDrawerLazy';
import { LazyBoundary } from './components/Lazy';
import { MessenEinstiegKontext, type MessenZiel } from './messenEinstieg';
import { LOADER_HINT_SLOW, LOADER_TEXT, VpLoaderScreen } from './components/VpLoader';
import { ReportFirstPaint } from './bootReady';
import { useAusblenden } from '../designsystem/components/shell/ausblenden';
import { PortfolioTabs } from './components/PortfolioTabs';
import { EbenenTabs } from './components/EbenenTabs';
import { helpForRoute } from './help/context';
import { useEntscheidFokus } from './useEntscheidFokus';
import { offeneKoppelRef, vergissKoppelRef } from './koppelLink';
import type { KoppelSeiteArt } from './components/KoppelSeite';
const HelpPage = lazy(PAGE_CHUNK.hilfe);
// „Konto erstellen“: nur die Registrierung braucht es, nie das erste Bild (Bündel-Wächter, Anlage-Flow a1).
// Keine Seite (kein Eintrag in PAGE_CHUNK, nichts vorzuladen): das Stück lädt, wenn das Formular rendert.
const RegisterForm = lazy(() => import('./Registrierung').then((m) => ({ default: m.RegisterForm })));
// Das Band der Anmeldekarte lädt nach (Bündel-Wächter): ohne Box aus dem QR-Code braucht es niemand.
const AnmeldeBand = lazy(() => import('./components/KoppelBand').then((m) => ({ default: m.AnmeldeBand })));
const KoppelSeite = lazy(() => import('./components/KoppelSeite').then((m) => ({ default: m.KoppelSeite })));
const KoppelEmpfang = lazy(() => import('./components/KoppelEmpfang').then((m) => ({ default: m.KoppelEmpfang })));
// Der Anlege-Assistent des ERSTEN Besuchs - nachgeladen statt mitgeliefert
// (Perf-Review `vp-cockpit-perf-p7` §2 U2). Er hängt über
// `Onboarding.tsx → AnlageFlow.tsx → LocationMap` an **Leaflet** (146 kB) und
// war damit der schwerste Rückfall der Lazy-Welle vom 06.08.: statisch
// importiert lag er in JEDEM Cockpit-Aufruf, obwohl ihn ein Kunde höchstens
// einmal sieht (`showOnboarding` = ein Konto OHNE Gerät). Gemessen:
// Einstiegs-Bündel 249 → 187 kB gzip.
//
// **Ein blosses `lazy` genügt hier - anders als beim `AnlageAnlegenDrawerLazy`**
// (dessen Aufrufer halten den Drawer DAUERHAFT montiert und steuern ihn über
// `open`, ein direktes `lazy` lüde also sofort). Der Wizard rendert
// ausschliesslich im Onboarding-Zweig, also lädt er auch nur dort.
//
// Der Suspense-Fallback ist bewusst `null`: das Boot-Skelett aus `index.html`
// steht zu diesem Zeitpunkt ohnehin, ein Skelett darunter wäre ein zweiter
// Ladezustand für dieselbe Sekunde.
const OnboardingWizard = lazy(() =>
  PAGE_CHUNK.onboarding().then((m) => ({ default: m.OnboardingWizard })),
);
// Die Anlagen-Seite ist das Ziel fast jedes Besuchs und bleibt deshalb im
// Einstiegs-Bündel. Jede ANDERE Seite wird lazy geladen: die Plattform-Seiten
// sieht ein Kunde nie, Portfolio nur ein Betreiber, Marktpreise/Prognose nur
// auf Klick - statisch importiert zogen sie ECharts, Leaflet und den
// Automations-Editor in den Startpfad (siehe `components/Lazy.tsx`).
import { AnlagenPage } from './pages/AnlagenPage';
const UebersichtPage = lazy(() =>
  PAGE_CHUNK.uebersicht().then((m) => ({ default: m.UebersichtPage })),
);
const PortfolioPage = lazy(() =>
  PAGE_CHUNK.portfolio().then((m) => ({ default: m.PortfolioPage })),
);
// UEMS AP-13 IP-2: die Seiten des Standorts reisen im Chunk seiner Übersicht.
const StandortGebaeudePage = lazy(() =>
  PAGE_CHUNK.standort().then((m) => ({ default: m.StandortGebaeudePage })),
);
const StandortAufbauPage = lazy(() =>
  PAGE_CHUNK.standort().then((m) => ({ default: m.StandortAufbauPage })),
);
const StandortNetzanschluessePage = lazy(() => import('./pages/StandortNetzanschluessePage').then(m => ({ default: m.StandortNetzanschluessePage })));
const StandortUebersichtPage = lazy(() =>
  PAGE_CHUNK.standort().then((m) => ({ default: m.StandortUebersichtPage })),
);

/** Die zwei Antworten des Standort-Lesemodells, wie sie ankamen (UEMS AP-01 IP-5). */
interface OrteQuelle {
  liste: StandorteAmStichtag;
  unternehmen: Unternehmen | null;
}

/**
 * Lädt die Ortsstruktur fail-soft: jeder Fehler — auch ein älteres Backend ohne
 * die Route — heisst `null`, und `null` heisst für die Startansicht „wie heute".
 */
async function orteLaden(): Promise<OrteQuelle | null> {
  try {
    const [liste, unternehmen] = await Promise.all([
      api.standorte(),
      api.unternehmen().catch(() => null),
    ]);
    return { liste, unternehmen };
  } catch {
    return null;
  }
}

const StandortePage = lazy(() =>
  PAGE_CHUNK['portfolio-standorte']().then((m) => ({ default: m.StandortePage })),
);
// „Benutzer“ öffnet nur, wer Personen verwaltet - die Seite trägt die ganze
// Unterstützungs-Karte (42 kB) und kommt deshalb mit ihrem Klick, nicht mit dem Einstieg.
const BenutzerPage = lazy(() =>
  PAGE_CHUNK['kunden-benutzer']().then((m) => ({ default: m.BenutzerPage })),
);
const MessstellenPage = lazy(() =>
  PAGE_CHUNK['portfolio-messstellen']().then((m) => ({ default: m.MessstellenPage })),
);
// Meldungs-Center (Alerting Scheibe 1, Entscheid 4A): öffnet nur über die Glocke oder einen Link.
const MeldungenPage = lazy(() =>
  PAGE_CHUNK['meldungen']().then((m) => ({ default: m.MeldungenPage })),
);
// Einstellungen (Konzept vp-einstellungen-konzept-e1, Scheibe 1): öffnet nur über das Avatar-Menü.
const EinstellungenPage = lazy(() =>
  PAGE_CHUNK['einstellungen']().then((m) => ({ default: m.EinstellungenPage })),
);
const BezugsgroessenPage = lazy(() =>
  PAGE_CHUNK['portfolio-bezugsgroessen']().then((m) => ({ default: m.BezugsgroessenPage })),
);
const KennzahlenPage = lazy(() =>
  PAGE_CHUNK['portfolio-kennzahlen']().then((m) => ({ default: m.KennzahlenPage })),
);
const BerichtePage = lazy(() =>
  PAGE_CHUNK['portfolio-berichte']().then((m) => ({ default: m.BerichtePage })),
);
const BewertungPage = lazy(() =>
  PAGE_CHUNK['portfolio-bewertung']().then((m) => ({ default: m.BewertungPage })),
);
const VerbrauchPage = lazy(() =>
  PAGE_CHUNK['portfolio-verbrauch']().then((m) => ({ default: m.VerbrauchPage })),
);
const VerbesserungBereich = lazy(() =>
  PAGE_CHUNK['portfolio-verbesserung']().then((m) => ({ default: m.VerbesserungBereich })),
);
const EnergiemanagementBereich = lazy(() =>
  PAGE_CHUNK['portfolio-energiemanagement']().then((m) => ({ default: m.EnergiemanagementBereich })),
);
const PortfolioMesswerte = lazy(() =>
  PAGE_CHUNK['portfolio-messwerte']().then((m) => ({ default: m.PortfolioMesswerte })),
);
const PortfolioErloese = lazy(() =>
  PAGE_CHUNK['portfolio-erloese']().then((m) => ({ default: m.PortfolioErloese })),
);
const MandantenPage = lazy(() =>
  PAGE_CHUNK.mandanten().then((m) => ({ default: m.MandantenPage })),
);
// Scheibe S1 (seither umgehängt): der Raum „Plattform" mit seinen zwei
// Reitern (Übersicht · Katalog) rendert über EINEN Lade-Einstieg.
const PlattformBereich = lazy(() =>
  PAGE_CHUNK['plattform-uebersicht']().then((m) => ({ default: m.PlattformBereich })),
);
// Der Raum „Geräte" mit seinen vier Reitern (Liste/Akte · Software ·
// Werkstatt · Fernwartung) - Software/Werkstatt/Fernwartung sind vom Raum
// „Plattform" umgehängt.
const GeraeteBereich = lazy(() =>
  PAGE_CHUNK['geraete-registry']().then((m) => ({ default: m.GeraeteBereich })),
);
const OptimizerPage = lazy(() =>
  PAGE_CHUNK.optimizer().then((m) => ({ default: m.OptimizerPage })),
);
const FlowsPage = lazy(() =>
  PAGE_CHUNK.flows().then((m) => ({ default: m.FlowsPage })),
);
const SteuerungsFreigabePage = lazy(() =>
  PAGE_CHUNK['steuerungs-freigabe']().then((m) => ({
    default: m.SteuerungsFreigabePage,
  })),
);
const VorlagenPage = lazy(() =>
  PAGE_CHUNK.vorlagen().then((m) => ({ default: m.VorlagenPage })),
);
// AP-01 E5 = A: der Assistent „Messen & Auswerten“ an genau EINER Stelle der App. Er wird nur gerendert, solange
// ein Einstieg ihn geöffnet hat - ein blosses `lazy` lädt also erst beim ersten Öffnen.
const MessenAssistent = lazy(() =>
  import('./components/MessenAssistent').then((m) => ({ default: m.MessenAssistent })),
);
const KomponentenFlottePage = lazy(() =>
  PAGE_CHUNK['komponenten-flotte']().then((m) => ({
    default: m.KomponentenFlottePage,
  })),
);

/** Was die Karte ohne Sitzung zeigt. */
type AnmeldeAnsicht = 'login' | 'register' | 'koppel' | 'koppel-unlesbar';

export default function App({
  initialAuth,
  authError = false,
  authTimeout = false,
  rateLimited = false,
  sessionExpired = false,
  redirecting = false,
  initialView = 'login',
}: {
  initialAuth: boolean;
  authError?: boolean;
  /** True when the auth bootstrap hit the hard boot timeout (init hung). */
  authTimeout?: boolean;
  /** True when the token endpoint refused with 429/brute-force lockout. */
  rateLimited?: boolean;
  sessionExpired?: boolean;
  /** True while main.tsx is navigating to the Keycloak login (no pre-step). */
  redirecting?: boolean;
  /**
   * 'register' when the visitor deep-linked the portal's #register route; 'koppel' / 'koppel-unlesbar'
   * nach dem Scan des Gehäuse-QR ohne Sitzung (Empfangsseite, `KoppelEmpfang`).
   */
  initialView?: AnmeldeAnsicht;
}) {
  if (!initialAuth)
    return (
      <LoginScreen
        authError={authError}
        authTimeout={authTimeout}
        rateLimited={rateLimited}
        sessionExpired={sessionExpired}
        redirecting={redirecting}
        initialView={initialView}
      />
    );
  // ONE app for both roles (unified shell): a Portal-Admin gets the same
  // customer pages via the tenant switcher plus the additive "Plattform" nav
  // group. The backend enforces the role split (403 / header-gated tenant
  // override) - the UI only adapts the surface.
  return <UnifiedPortal />;
}

function LoginScreen({
  authError,
  authTimeout = false,
  rateLimited = false,
  sessionExpired = false,
  redirecting = false,
  initialView = 'login',
}: {
  authError: boolean;
  authTimeout?: boolean;
  rateLimited?: boolean;
  sessionExpired?: boolean;
  redirecting?: boolean;
  initialView?: AnmeldeAnsicht;
}) {
  const [view, setViewState] = useState<AnmeldeAnsicht>(initialView);
  // Keep the URL in sync so a reload on the register form stays on the form
  // (main.tsx only auto-redirects to Keycloak OFF the #register route).
  function setView(v: AnmeldeAnsicht) {
    setViewState(v);
    window.location.hash = v === 'register' ? '#register' : '';
  }
  // Die Box aus dem QR-Code (Tab oder 24 Stunden im Browser): Band über der Anmeldekarte (M4).
  const [koppelRef] = useState(() => offeneKoppelRef());
  if (view === 'koppel' || view === 'koppel-unlesbar') {
    return (
      <AuthScreen>
        <Suspense fallback={<p className="vp-auth-hint" aria-busy="true">Wird geladen …</p>}>
          <KoppelEmpfang
            kennung={view === 'koppel' ? koppelRef : null}
            onKontoErstellen={() => setView('register')}
            onAnmelden={() => login()}
          />
        </Suspense>
        <TrustRow />
      </AuthScreen>
    );
  }
  if (redirecting) {
    // The Keycloak redirect is already underway (no pre-step). The panel is
    // only a fallback if the navigation is interrupted.
    return (
      <AuthScreen>
        <h1>Willkommen zurück</h1>
        <p className="vp-auth-hint">Sie werden zur Anmeldung weitergeleitet …</p>
        <Button variant="primary" size="lg" fullWidth onClick={() => login()}>
          Zur Anmeldung
        </Button>
        <TrustRow />
      </AuthScreen>
    );
  }
  // Ein Hinweis gehoert VOR die Handlung, nicht darunter - sonst steht der
  // Grund unter dem Knopf, den er erklaert. Es wird IMMER hoechstens einer
  // gezeigt (die Sperre ist die schaerfere Aussage als ein Timeout, und ein
  // nicht erreichbarer Dienst schlaegt alles - er erklaert auch die anderen).
  const banner = authError
    ? 'Der Anmeldedienst ist zurzeit nicht erreichbar. Bitte versuchen Sie es in wenigen Minuten erneut.'
    : view !== 'login'
      ? null
      : rateLimited
        ? 'Zu viele Anmeldeversuche. Bitte versuchen Sie es in ein paar Minuten erneut.'
        : authTimeout
          ? 'Die Anmeldung dauert ungewöhnlich lange. Bitte versuchen Sie es erneut.'
          : sessionExpired
            ? 'Ihre Sitzung ist abgelaufen, bitte erneut anmelden.'
            : null;
  return (
    <AuthScreen>
      {banner && (
        <div className="vp-alert vp-alert-err" role="alert">
          {banner}
        </div>
      )}
      {view === 'login' ? (
        <>
          {koppelRef && (
            <Suspense fallback={null}>
              <AnmeldeBand kennung={koppelRef} />
            </Suspense>
          )}
          <h1>Willkommen zurück</h1>
          <p className="vp-auth-hint">{ANMELDE_TEXT.vpLoginHint}</p>
          {authError ? (
            // Keycloak is unreachable: sending the user to keycloak.login()
            // would just redirect to the same dead host, OUTSIDE the SPA, with
            // no way back. Offer a plain in-app retry instead (M4).
            <Button
              variant="primary"
              size="lg"
              fullWidth
              iconLeft={<Icon name="refresh-cw" size={18} />}
              onClick={() => window.location.reload()}
            >
              Erneut versuchen
            </Button>
          ) : (
            <Button variant="primary" size="lg" fullWidth onClick={() => login()}>
              Anmelden
            </Button>
          )}
          {/* Registration also needs a reachable Keycloak, so hide it while
              the auth service is down - it would be a second dead path (M4). */}
          {!authError && (
            <p className="vp-auth-note">
              Neu bei VoltPilot?{' '}
              <button type="button" className="vp-linklike" onClick={() => setView('register')}>
                Konto erstellen
              </button>
            </p>
          )}
          {/* No self-service reset without SMTP - point at support (m8). */}
          <p className="vp-auth-note" style={{ marginTop: authError ? 16 : 8 }}>
            Passwort vergessen? Bitte kontaktieren Sie unseren Support.
          </p>
        </>
      ) : (
        // "Zur Anmeldung" goes straight to the Keycloak login (there is no
        // in-portal login pre-step anymore).
        <Suspense fallback={<p className="vp-auth-hint" aria-busy="true">Wird geladen …</p>}>
          <RegisterForm onBack={() => login()} />
        </Suspense>
      )}
      {view === 'login' && <TrustRow />}
    </AuthScreen>
  );
}

function UnifiedPortal() {
  const isAdmin = useMemo(() => isPlatformAdmin(), []);
  const { selbst } = useRollen();
  // Anlage v1 §6.8 (Scheibe S7): nur zum Abonnieren - der Schalter „Technik" sitzt im Avatar-Menü
  // der Schale, aber `showTechnicalLayer()` wird hier frisch je Standort gerufen (`technischeSicht`
  // unten). Ohne dieses Abonnement wüsste dieser Baum nichts von einem Klick auf den Schalter.
  useTechnikSchalter();
  const [zugriffBeendet, setZugriffBeendet] = useState<string | null>(null);
  const ladeNummer = useRef(0);
  // Die Seitendaten nach Route gehen nur beim ERSTEN Laden vorab hinaus (`seitenVorab.ts`): danach steht die Seite
  // schon und fragt selbst - ein späteres Neuladen der Stammdaten (Gerät gekoppelt, Mandant gewechselt) würde sie
  // sonst ein zweites Mal stellen, ohne dass jemand sie abholt.
  const vorabOffen = useRef(true);
  const [route, setRoute] = useState<Route>(() => {
    const r = routeFromHash();
    return !isAdmin && PLATFORM_PAGES.some((d) => d.id === r.page) ? pageRoute('uebersicht') : r;
  });
  const page = route.page;
  const helpReturnHash = useRef<string | null>(page === 'hilfe' ? null : window.location.hash);
  useEffect(() => {
    if (route.page !== 'hilfe') helpReturnHash.current = window.location.hash;
  }, [route]);

  // Admin tenant context (the switcher). Customers never have an override -
  // their tenant comes from the JWT and the backend ignores the header anyway.
  // The selection survives a reload (sessionStorage) so an admin does not
  // land back on "Mandanten-Kontext wählen" after every refresh.
  const [tenantId, setTenantId] = useState<string | null>(() =>
    isAdmin ? sessionStorage.getItem('vp-tenant-override') : currentRoles().includes('partner') ? sessionStorage.getItem('vp-kundenbereich') : null,
  );
  // Welle 3: der Kundenbereich des ersten Ladens, für die Anlage des leeren Starts (`startAnlage.ts`).
  const bereichBeimStart = useRef(tenantId);
  // Startet das Portal OHNE Adresse (installierte App: `start_url` = `/`)? Dann merkt die Weiche unten, wo dieser
  // Start landet, und der nächste leere Start fragt die Seitendaten dieser Anlage vorab (`startAnlage.ts`).
  const leererStart = useRef(!isAdmin && isBootHash(window.location.hash));
  const [tenants, setTenants] = useState<Tenant[]>([]);
  // Ob die Mandantenliste eines Admins schon einmal geantwortet hat - trennt
  // "noch nicht geladen" von "geladen, leer" (siehe `MandantenPage`).
  const [tenantsLoaded, setTenantsLoaded] = useState(false);
  // Ob der letzte Mandanten-Abruf FEHLGESCHLAGEN ist - trennt „leer" von
  // „Fehler" (siehe `MandantenPage`: kein Endlos-Skelett bei Fehler).
  const [tenantsError, setTenantsError] = useState(false);

  const [sites, setSites] = useState<Site[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  // Die Bezugszeit der Geräteliste: WANN der Server diese `lastSeenAt`-Werte
  // gemeldet hat. Sie wird NUR gemeinsam mit `devices` gesetzt - genau das
  // verhindert, dass ein stehender Schnappschuss gegen eine weiterlaufende
  // Uhr altert und die Kopfzeile grundlos auf „Gerät meldet sich nicht"
  // kippt (siehe `liveness.ts`).
  const [devicesAt, setDevicesAt] = useState<number | null>(null);
  // U0 shell frame: the tenant's EFFECTIVE Betriebsart from /tenant-context
  // (resolved server-side; null until loaded or when the call fails - the
  // shell decision then falls back to the v1 site-count heuristic).
  const [betriebsart, setBetriebsart] = useState<Betriebsart | null>(null);
  // Das Paket des Kunden (VOE-156); `null` = nichts einschränken (Schalter aus oder Kontext nicht gelesen).
  const [paket, setPaket] = useState<Paket | null>(null);
  const [paketHinweis, setPaketHinweis] = useState<{ text: string; hash: string } | null>(null);
  const [selectedSite, setSelectedSite] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // F6 (Anlage-Flow a1): „Später einrichten" gilt je Kundenbereich über Neuladen und neue Anmeldung -
  // vorher kam der Vollbild-Assistent nach jedem Laden wieder, beim Register mit leeren Feldern.
  const [onboardingDismissed, setOnboardingDismissedState] = useState(() => einrichtungSpaeter(isAdmin));
  const setOnboardingDismissed = useCallback((spaeter: boolean) => {
    setOnboardingDismissedState(spaeter);
    merkeEinrichtungSpaeter(spaeter);
  }, []);
  // B1: einmal offen, beendet den Assistenten nur der Kunde - nicht die Geräte-Abfrage, die nach dem
  // Verbinden der Box ein Gerät findet (vorher kippte er 30 s nach „Ihre Anlage ist verbunden" auf
  // „Noch keine Anlage").
  const [onboardingOffen, setOnboardingOffen] = useState(false);
  // The shell's "＋ Anlage hinzufügen" one-flow drawer (single-Anlage customers).
  const [addAnlageOpen, setAddAnlageOpen] = useState(false);
  // AP-01 E5 = A: Ziel des offenen Messen-Assistenten (`null` = zu), Zahl der Schließungen, Avatar → Karte.
  const [messenZiel, setMessenZiel] = useState<MessenZiel | null>(null);
  const [messenRunde, setMessenRunde] = useState(0);
  const [karteGezeigtAm, setKarteGezeigtAm] = useState<number | null>(null);
  // Der EINE Marken-Lade-Moment des ersten Starts (Boot-Cover). Er hält, bis die
  // Startseite ihr erstes ECHTES Bild gemeldet hat (`ReportFirstPaint`) - EIN
  // Übergang Lader → Inhalt, keine Kette Lader → Skelett → Inhalt
  // (Feedback-1 Punkt 6). Einmal gehoben, kehrt er nicht zurück: spätere
  // Seitenwechsel und stückweises Nachladen tragen wieder ihre Skelette.
  const [landingReady, setLandingReady] = useState(false);
  const [coverSlow, setCoverSlow] = useState(false);
  const markLandingReady = useCallback(() => setLandingReady(true), []);
  // Deploy-Erkennung (deployWatch.ts): ein tagelang offener Tab erfuhr sonst
  // NIE von einem Deploy und zeigte die UI seines Boot-Stands weiter (die
  // APIs sind additiv, die alte App läuft klaglos - Scout vp-stale-view-w2).
  const updateAvailable = useDeployWatch();

  /* ---------------------------------------------------------------------
     DER SEITENWECHSEL LÄUFT DURCH GENAU EINE HÜLLE (Bewegungs-Programm P5)
     Konzept `data/vp-motion-konzept-m1/report.md` §6, Empfehlung E5 (a).

     Jede Navigation des Portals endet in `window.location.hash = …` und damit
     in `onHash` — die zwei Ausnahmen sind `navigate()` (setzt den Hash SELBST
     und stellt die Route sofort, damit ein Klick nicht auf ein Ereignis
     wartet) und die zwei Umleitungen beim Start, die ERSETZEN statt zu
     navigieren und deshalb bewusst keinen Übergang zeigen (das Ankommen der
     Anwendung gehört P4).

     ⚠ `commit` ist die EINZIGE Stelle, die `setRoute` für einen echten
       Wechsel ruft. Wer eine neue Navigationsart einführt, ruft sie hier —
       nicht ein zweites `setRoute` daneben, sonst hätte das Portal zwei
       Übergänge für dieselbe Sache.
     --------------------------------------------------------------------- */
  const routeRef = useRef<Route>(route);
  useEffect(() => { routeRef.current = route; }, [route]);
  // Der Verlaufs-Index, den `navigationBlocker` ohnehin mitführt: SINKT er,
  // war es ein Zurück — die einzige belastbare Quelle dafür (ein Vergleich am
  // Hash-Text rät, siehe `nav.transitionKind`).
  const navIndex = useRef<number>(-1);
  // Welche Adresse gerade durch die Hülle läuft. Sie verhindert, dass das
  // `hashchange`-Echo eines `navigate()` einen ZWEITEN Übergang auf dasselbe
  // Ziel startet (das Vorladen kann zwischen beiden liegen).
  const committedHref = useRef<string>(window.location.href);

  const commit = useCallback((next: Route, back: boolean) => {
    committedHref.current = window.location.href;
    const kind = transitionKind(routeRef.current, next, back);
    transitionToRoute(next, kind, () => setRoute(next));
  }, []);

  // Jeder Seitenwechsel läuft hier durch — auch ein Sprung, dessen Adresse mehr trägt als die Route
  // (UEMS AP-13 IP-3: `?periode=…&version=…` aus `uemsOberflaechen.sprungziel`).
  const geheZu = useCallback(
    (r: Route, nextHash: string) => {
      if (requestNavigation(new URL(nextHash, window.location.href).href)) return;
      window.location.hash = nextHash;
      navIndex.current = recordNewNavigation();
      commit(r, false);
      // A page switch is a navigation, not a scroll continuation.
      window.scrollTo({ top: 0 });
    },
    [commit],
  );

  const navigate = useCallback(
    (target: Route | PageId) => {
      let r: Route = typeof target === 'string' ? pageRoute(target) : target;
      if (!isAdmin && PLATFORM_PAGES.some((d) => d.id === r.page)) r = pageRoute('uebersicht');
      geheZu(r, hashForRoute(r));
    },
    [isAdmin, geheZu],
  );

  const springe = useCallback((s: Sprung) => geheZu(s.route, s.hash), [geheZu]);
  // Konzept Wiedervorlage w1: ein Schritt öffnet das Objekt mit offenem Entscheid (`?entscheid=`); der Haken führt
  // den Blick dorthin, sobald die Zielseite ihn zeigt, und nimmt den Parameter danach aus der Adresse.
  useEntscheidFokus();

  // Hash routing: back/forward + direct edits.
  useEffect(() => {
    navIndex.current = recordCurrentNavigation();
    const onHash = () => {
      if (requestNavigation(window.location.href, true)) return;
      const index = recordNewNavigation();
      const back = index < navIndex.current;
      navIndex.current = index;
      // Das Echo eines `navigate()`: der Wechsel läuft schon.
      if (window.location.href === committedHref.current) return;
      const r = routeFromHash();
      commit(!isAdmin && PLATFORM_PAGES.some((d) => d.id === r.page) ? pageRoute('uebersicht') : r, back);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [isAdmin, commit]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey
        || event.shiftKey || event.altKey) return;
      const source = event.target;
      const link = source instanceof Element ? source.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.download) return;
      if (!requestNavigation(link.href)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  // Eine stillgelegte Unterseite (`…/historie` → `…/messwerte`, `…/entitaeten`
  // → `…/modell`, …) wird in der ADRESSE auf die kanonische Route umgeschrieben
  // - MIT ihren Parametern, damit ein Lesezeichen wie
  // `…/historie?m=…&z=woche` denselben Messwert im selben Zeitraum öffnet.
  // `replaceState` erzeugt keinen Verlaufseintrag und kein `hashchange`; die
  // geparste Route ist ohnehin dieselbe.
  useEffect(() => {
    const canonical =
      canonicalAnlageHash(window.location.hash)
      ?? canonicalStandortHash(window.location.hash)
      ?? canonicalPlatformHash(window.location.hash)
      ?? canonicalVerbrauchHash(window.location.hash);
    if (canonical) {
      replaceCurrentNavigation(canonical);
    }
  }, [route]);

  const reloadTenants = useCallback(
    (selectId?: string) => {
      if (!isAdmin) return;
      setTenantsError(false);
      import('./admin/adminApi')
        .then(({ adminApi }) => adminApi.listTenants())
        .then((t) => {
          setTenants(t);
          // „Fehlend ist keine Null": erst NACH der Antwort darf die
          // Mandanten-Seite ihren Leer-Zustand zeigen (davor ein Skelett).
          setTenantsLoaded(true);
          setTenantsError(false);
          if (selectId) setTenantId(selectId);
        })
        .catch((e) => {
          // ⚠ Kein ENDLOS-Skelett bei Fehler (Review SOLLTE-3): `tenantsLoaded`
          // wird true (Skelett endet), `tenantsError` schaltet den ehrlichen
          // Fehler-Zustand der Mandanten-Seite mit „Erneut laden", das WIRKLICH
          // den Mandanten-Abruf wiederholt (nicht nur den Anlagen-/Geräte-Abruf).
          setTenantsLoaded(true);
          setTenantsError(true);
          setError(e instanceof ApiError ? `API-Fehler: ${e.message}` : 'Unbekannter Fehler');
        });
    },
    [isAdmin],
  );

  useEffect(() => {
    reloadTenants();
  }, [reloadTenants]);

  // A restored override may point at a meanwhile-deleted tenant - drop it.
  useEffect(() => {
    if (isAdmin && tenantId && tenants.length > 0 && !tenants.some((t) => t.id === tenantId)) {
      setTenantId(null);
      sessionStorage.removeItem('vp-tenant-override');
    }
  }, [isAdmin, tenants, tenantId]);

  // Tenant-scoped data. For an admin without a selected tenant this yields
  // empty lists (backend default-deny) - the pages show a pick-a-tenant hint.
  const tenantReady = !isAdmin || tenantId != null;
  // UEMS AP-01 IP-5: die Ortsstruktur HEUTE für die Startansicht-Weiche und den
  // Pfad der Kopfzeile. `null` = nicht geladen, älteres Backend oder Fehler.
  const [orteQuelle, setOrteQuelle] = useState<OrteQuelle | null>(null);
  const reload = useCallback(
    async (selectSiteId?: string, opts?: { background?: boolean }) => {
      const nummer = ++ladeNummer.current;
      const erstesLaden = vorabOffen.current;
      vorabOffen.current = false;
      if (!tenantReady) {
        try { const me = await api.selbstauskunft(); if (nummer === ladeNummer.current) setSelbstauskunft(me); } catch { if (nummer === ladeNummer.current) setSelbstauskunft(null); }
        if (nummer !== ladeNummer.current) return;
        setOrteQuelle(null);
        setSites([]);
        setDevices([]);
        setDevicesAt(null);
        setBetriebsart(null);
        setPaket(null);
        setSelectedSite(null);
        return;
      }
      try {
        // The tenant-context read is fail-soft: an older backend (or a
        // transient blip) leaves the frame on its last known value - never a
        // broken portal, and never a mid-session shell flip from one failed
        // background poll. A never-succeeding read keeps the initial null =
        // the v1 site-count fallback.
        // IP-5: die Standorte reisen im SELBEN Schnappschuss wie die Anlagen —
        // die Weiche sieht beide zugleich und ersetzt die Adresse genau einmal.
        // Fail-soft wie der Kontext; eine Hintergrund-Auffrischung behält den
        // letzten Stand.
        //
        // ⚠ Die Stammdaten laufen GLEICHZEITIG mit `/me`, nicht danach (Performance-Runde
        // vp-perf-portal-reaktiv): keiner der vier Abrufe braucht die Selbstauskunft als Eingabe - der
        // Server schneidet jede Antwort selbst auf die Rechte zu. Vorher stand vor jedem ersten Bild eine
        // ganze `/me`-Runde mehr. Benutzt werden die Antworten erst NACH `/me`: ohne Standort verwirft der
        // Zweig unten sie still (ihre Ablehnung wird hier aufgefangen, nie als roter Balken).
        const stammdaten = Promise.all([
          api.listSites().then((antwort) => antwort.eintraege),
          api.listDevices().then((antwort) => antwort.eintraege),
          api.tenantContext().catch(() => null),
          opts?.background ? Promise.resolve(undefined) : orteLaden(),
        ]);
        stammdaten.catch(() => undefined);
        const meAbruf = api.selbstauskunft();
        // Die Seitendaten der Adresse gleich mit (Performance-Runde vp-perf2-portal, Idee 2): die Anlagen-Seite fragte
        // sie sonst erst nach `/me` und `/sites`. Nach Stammdaten und `/me` gestellt, damit die zuerst hinausgehen.
        // Ohne Anlage in der Adresse (Start der installierten App) die Anlage, auf der der letzte leere Start
        // dieses Nutzers gelandet ist (Welle 3, `startAnlage.ts`) - nur vorab, die Weiche entscheidet weiter selbst.
        if (erstesLaden && !opts?.background) {
          seitendatenVorab(
            isAdmin ? window.location.hash : vorabAdresse(window.location.hash, keycloak.subject, bereichBeimStart.current),
          );
        }
        const me = await meAbruf;
        if (nummer !== ladeNummer.current) return;
        setSelbstauskunft(me);
        if (ohneStandort(me)) {
          setSites([]);
          setDevices([]);
          setOrteQuelle(null);
          setSelectedSite(null);
          setError(null);
          return;
        }
        const [s, d, ctx, orte] = await stammdaten;
        if (nummer !== ladeNummer.current) return;
        setSites(s);
        if (orte !== undefined) setOrteQuelle(orte ? {
          ...orte,
          liste: { ...orte.liste, standorte: orte.liste.standorte.filter((ort) => me.standorte.some((x) => x.id === ort.id)) },
        } : null);
        setDevices(d);
        setDevicesAt(Date.now());
        if (ctx) {
          setBetriebsart(ctx.betriebsart);
          setPaket(paketAus(ctx));
        }
        setSelectedSite((cur) =>
          selectSiteId ?? (cur && s.some((x) => x.id === cur) ? cur : s[0]?.id ?? null),
        );
        setError(null);
      } catch (e) {
        // A background poll (Geräte-Seite alle 30 s) must not raise the app-wide
        // red banner on a momentary blip - it keeps the last good data and
        // fails silently; only a user-triggered/initial load surfaces the error.
        if (nummer === ladeNummer.current && !opts?.background) {
          setError(e instanceof ApiError ? `API-Fehler: ${e.message}` : 'Unbekannter Fehler');
        }
      } finally {
        if (nummer === ladeNummer.current) setLoaded(true);
      }
    },
    [tenantReady],
  );

  // Keep the module-level API header in sync in an EFFECT (not during render):
  // mutating shared module state in the render body is impure and, under React
  // concurrent features, an interrupted/discarded render would still stamp the
  // header - a cross-tenant leak hazard. Declared BEFORE the tenant-scoped fetch
  // effect so it runs first (effects fire in declaration order), guaranteeing
  // the header is set before any listSites/listDevices call.
  useEffect(() => {
    ++ladeNummer.current;
    setSelbstauskunft(null);
    setLoaded(false);
    setSites([]);
    setDevices([]);
    setOrteQuelle(null);
    setTenantOverride(isAdmin ? tenantId : null);
    setKundenbereich(tenantId);
  }, [isAdmin, tenantId]);

  useEffect(() => {
    void reload();
  }, [reload, tenantId]);

  useEffect(() => { const neu = () => void reload(); window.addEventListener('vp-unterstuetzung-geaendert', neu); return () => window.removeEventListener('vp-unterstuetzung-geaendert', neu); }, [reload]);

  useEffect(() => {
    let laedt = false;
    const entzogen = (event: Event) => {
      if (laedt) return;
      laedt = true;
      setZugriffBeendet((event as CustomEvent<string>).detail);
      setLoaded(false);
      setSelbstauskunft(null);
      setSites([]);
      setDevices([]);
      setOrteQuelle(null);
      setSelectedSite(null);
      setAddAnlageOpen(false);
      replaceCurrentNavigation('#/uebersicht');
      setRoute(pageRoute('uebersicht'));
      void reload().finally(() => { laedt = false; });
    };
    window.addEventListener('vp-zugriff-beendet', entzogen);
    return () => window.removeEventListener('vp-zugriff-beendet', entzogen);
  }, [reload]);

  // Admin-Umbau Stufe 1 (Captain-Entscheid F1): ein Admin-Boot OHNE Ziel
  // landet auf der PLATTFORM-ÜBERSICHT statt auf der Kunden-Übersicht, die
  // ohne gewählten Mandanten praktisch leer ist. Sie ist als „täglicher
  // erster Blick" gebaut (Q1) - der Admin soll auf ihr aufwachen.
  //
  // ⚠ Nur der LEERE Boot-Hash, und genau EINMAL: der Nav-Punkt „Übersicht"
  // bleibt für Admins bedienbar, ein Deep-Link (auch `#/uebersicht`) wird nie
  // umgeleitet. `replace()` hält den Verlauf sauber (Zurück verlässt die App,
  // statt hierher zurückzuspringen) - dieselbe Mechanik wie die
  // Endkunden-/Betreiber-Weiterleitungen darunter. Sie läuft VOR dem Laden,
  // also greift die Portfolio-Weiterleitung danach nicht mehr (ein Admin, der
  // einen Betreiber-Mandanten gewählt hat, erreicht das Portfolio weiterhin
  // über die Seitenleiste).
  const bootHash = useRef(isBootHash(window.location.hash));
  useEffect(() => {
    if (!bootHash.current) return;
    bootHash.current = false;
    if (!redirectAdminToPlattform({ isAdmin, bootHash: true })) return;
    window.location.replace(hashForRoute(pageRoute('plattform-uebersicht')));
    setRoute(pageRoute('plattform-uebersicht'));
  }, [isAdmin]);

  // UEMS AP-01 IP-5 (E1): die Ebene, auf der der Kunde landet, EINMAL aus
  // Anlagen und Standorten abgeleitet — Weiche, Seitenleiste und Pfad lesen sie.
  const orte = useMemo(
    () => {
      const basis = orteQuelle ? orteAus(orteQuelle.liste, orteQuelle.unternehmen) : null;
      if (!selbst) return null;
      if (selbst.standorte.length === 0) return basis;
      return {
        standorte: selbst.standorte.map((s) => ({ id: s.id, name: s.name,
          anlagen: basis?.standorte.find((o) => o.id === s.id)?.anlagen ?? [] })),
        standorteGesamt: selbst.teilansicht?.gesamt ?? null,
        unternehmen: basis?.unternehmen ?? selbst.kundenbereich?.name ?? null,
      };
    },
    [orteQuelle, selbst],
  );
  // firstmate K2 (09.10.2026): die Standort-/Unternehmensebene ist erst die Landung, wenn
  // mindestens ein lebender Standort misst — `startEbene` braucht die Funktionen also VOR sich
  // selbst, nicht erst danach (der bisherige `aufEbene`-Abruf unten wäre ein Zirkel). Ein
  // eigener, unabhängiger Abruf: fail-soft, `null` (lädt/Fehler/keine Standorte) bleibt unbekannt.
  // `startFunktionenBereit` hält fest, ob dieser Abruf fertig ist (auch im Fehlerfall/ohne
  // Standorte) — die Kanonisierung unten wartet darauf, statt mit dem unbekannten Zwischenstand
  // (`ebene` fällt dann auf `EBENE_HEUTE` zurück) einmal falsch umzuleiten und sich danach zu
  // korrigieren (zwei Adressänderungen/Übergänge für einen Seitenaufruf statt einer, firstmate K2 Nachtrag).
  const [startFunktionen, setStartFunktionen] = useState<Funktionen | null>(null);
  const [startFunktionenBereit, setStartFunktionenBereit] = useState(false);
  useEffect(() => {
    if ((orte?.standorte.length ?? 0) === 0) {
      setStartFunktionen(null);
      setStartFunktionenBereit(true);
      return;
    }
    setStartFunktionenBereit(false);
    let active = true;
    api.funktionen().then(
      (f) => {
        if (active) {
          setStartFunktionen(f);
          setStartFunktionenBereit(true);
        }
      },
      () => {
        if (active) {
          setStartFunktionen(null);
          setStartFunktionenBereit(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [orte]);
  const ebene = useMemo(
    () => startEbene({
      isAdmin, betriebsart, siteIds: sites.map((site) => site.id), orte,
      eingeschraenkt: selbst != null && !selbst.unternehmensweit, funktionen: startFunktionen, paket,
    }),
    [isAdmin, betriebsart, sites, orte, selbst, startFunktionen, paket],
  );

  // UEMS AP-01 IP-6, Geld-Regel: auf der Unternehmens- und der Standort-Ebene
  // zeigt der Reiter „Erlöse" nur Anlagen, die steuern oder Erzeuger/Speicher
  // haben — ein reiner Messkunde bekommt ihn nicht. Solange die Fakten unbekannt
  // sind (lädt, Fehler, keine Ebene), gilt die heutige Regel `hatGeldWelt`.
  const [geldIds, setGeldIds] = useState<Set<string> | null>(null);
  // UEMS AP-01 IP-7: dieselbe Welle liest die Lesemodelle der Ebenen-Leiste mit
  // (`ebenenNav.ebenenBereiche`); jedes einzeln `null`, wenn es fehlt.
  const [ebenenFakten, setEbenenFakten] = useState<Pick<EbenenLesemodell, 'funktionen' | 'kennzahlen'> | null>(null);
  const aufEbene = ebene.art === 'unternehmen' || ebene.art === 'standort';
  const anlagenSchluessel = sites.map((site) => site.id).join(',');
  useEffect(() => {
    if (!aufEbene) {
      setGeldIds(null);
      setEbenenFakten(null);
      return;
    }
    let active = true;
    Promise.all([
      api.overview(),
      api.funktionen().catch(() => null),
      api.kennzahlen().then((k) => k.kennzahlen, () => null),
    ]).then(
      ([o, f, k]) => {
        if (!active) return;
        setGeldIds(geldAnlagen(o.sites, f));
        setEbenenFakten({ funktionen: f, kennzahlen: k });
      },
      () => {
        if (!active) return;
        setGeldIds(null);
        setEbenenFakten(null);
      },
    );
    return () => {
      active = false;
    };
  }, [aufEbene, anlagenSchluessel]);
  const geldSites = aufEbene && geldIds ? sites.filter((site) => geldIds.has(site.id)) : sites;

  // One stable post-hydration canonicalization. The old three independent
  // redirects could emit `uebersicht -> anlagen -> portfolio -> uebersicht`
  // for a one-site customer. The pure decision below sees one shell snapshot,
  // chooses the final target directly and performs at most one replacement.
  // firstmate K2 Nachtrag: `startFunktionenBereit` davor — sonst feuert diese Kanonisierung einmal
  // auf den unbekannten Zwischenstand (`ebene` fällt auf `EBENE_HEUTE` zurück, solange die
  // Funktionen noch laden) und dann noch einmal auf die echte `ebene`, zwei Adressänderungen und
  // zwei Seitenübergänge für einen Seitenaufruf statt einer.
  useEffect(() => {
    if (error != null || !selbst || !startFunktionenBereit) return;
    if (ohneStandort(selbst)) {
      if (leererStart.current) {
        leererStart.current = false;
        vergissStartAnlage();
      }
      return;
    }
    const shell = { isAdmin, loaded, tenantReady, betriebsart, siteCount: sites.length, ebene };
    const target = canonicalShellRoute({ shell, route, siteIds: sites.map((site) => site.id) });
    // Welle 3: wo landet der leere Start? Genau hier steht die Entscheidung fest (`loaded`, Funktionen da). Nur die
    // Startseite selbst zählt (`uebersicht` aus der leeren Adresse); wer vorher schon wegnavigiert ist, ändert nichts.
    if (leererStart.current && loaded && tenantReady) {
      leererStart.current = false;
      if (route.page === 'uebersicht') {
        const ziel = target ?? route;
        merkeStartAnlage(
          keycloak.subject,
          bereichBeimStart.current,
          ziel.page === 'anlagen' && ziel.sub == null ? ziel.siteId : null,
        );
      }
    }
    if (!target) return;
    replaceCurrentNavigation(canonicalShellHash(target, window.location.hash));
    setRoute(target);
  }, [
    isAdmin,
    loaded,
    tenantReady,
    betriebsart,
    error,
    selbst,
    sites,
    ebene,
    startFunktionenBereit,
    route.page,
    route.siteId,
    route.sub,
    route.geraet,
    route.standortId,
  ]);

  // An Anlage opened by route is also the context of the site-scoped pages
  // (Marktpreise, Prognosequalität) - switching there stays on "their" site.
  useEffect(() => {
    if (route.page === 'anlagen' && route.siteId) setSelectedSite(route.siteId);
  }, [route]);

  // `useCallback`: der B15-Effekt unten ruft sie auf und braucht eine über Render-Durchläufe
  // stabile Referenz in seiner Abhängigkeitsliste, sonst liefe er bei jedem Render erneut.
  const changeTenant = useCallback((id: string | null) => {
    ++ladeNummer.current;
    setSelbstauskunft(null);
    setLoaded(false);
    setSites([]); setDevices([]); setOrteQuelle(null);
    setTenantId(id);
    if (!isAdmin) { if (id) sessionStorage.setItem('vp-kundenbereich', id); else sessionStorage.removeItem('vp-kundenbereich'); }
    setSelectedSite(null);
    if (isAdmin) { if (id) sessionStorage.setItem('vp-tenant-override', id); else sessionStorage.removeItem('vp-tenant-override'); }
    if (!isAdmin) { replaceCurrentNavigation('#/uebersicht'); setRoute(pageRoute('uebersicht')); }
  }, [isAdmin]);

  // B15: ein Partner (Installateur) mit genau EINEM Kundenbereich landet direkt darin - vorher
  // stand „Kein Standort zugewiesen" und ein ungewähltes Feld „Kundenbereich wählen" im Weg, obwohl
  // es dort nichts zu wählen gab.
  useEffect(() => {
    if (isAdmin || tenantId != null || selbst?.konto !== 'partner') return;
    const bereiche = aktiveKundenbereiche(selbst);
    if (bereiche.length === 1) changeTenant(bereiche[0].id);
  }, [isAdmin, tenantId, selbst, changeTenant]);

  // Der Sprung in einen Mandanten-Kontext. `target` ist bewusst eine ganze
  // Route (nicht nur eine PageId), damit der Flotten-Puls direkt in DIE Anlage
  // springen kann statt nur auf die Übersicht des Mandanten.
  const jumpToTenant = (id: string, target: Route | PageId) => {
    changeTenant(id);
    navigate(target);
  };

  const customerProps = {
    sites,
    devices,
    selectedSite,
    onSelectSite: setSelectedSite,
    onReload: (selectSiteId?: string) => void reload(selectSiteId),
  };

  // M1 (#529): the Anlage-scoped shell nav. Scoped to the SAME Anlage the
  // AnlagenPage renders (resolveAnlage is shared, so the two can never
  // disagree), and only while that page is open - the Portfolio, the fleet
  // list and the Plattform pages keep the plain shell. The Steuerung badge +
  // the mode-scoped knowledge group come from the M0 read-model; the fetch is
  // fail-soft, so an older backend just yields no badge and no group.
  // The mode-scoped pages (Marktpreise/Prognosequalität) keep the Anlage nav
  // too - they are that Anlage's market-mode deep views, so leaving the trio
  // behind when opening one would strand the customer.
  // Marktpreise/Prognose sind seit der Navigations-Runde „zwei Ebenen" (E3)
  // REITER des Verlaufs, also gewöhnliche Unterseiten - ein eigener Zweig für
  // sie gibt es nicht mehr.
  const shellSite = page === 'anlagen' ? resolveAnlage(sites, route.siteId) : null;
  const { surface, aufmerksam, ladepunktAnzahl } = useAnlageSurface(shellSite, 0, paket);

  // Die stille Auffrischung der Geräteliste - das Gegenstück zur Bezugszeit
  // oben. Vorher tickte hier nur eine Uhr über einem EINMAL geladenen
  // Schnappschuss: `lastSeenAt` blieb stehen, `now` lief weiter, also kippte
  // die Kopfzeile nach fünf Minuten offenem Portal zwangsläufig auf „Gerät
  // meldet sich nicht" und heilte erst mit F5 (Captain-Meldung 30.07.). Jetzt
  // wird die Wahrheit selbst nachgeholt: jede erfolgreiche Antwort setzt
  // Zustand UND Bezugszeit, ein Fehlschlag lässt beides unberührt (er kann den
  // Zustand also nicht kippen) und meldet NIE das rote Banner - das gehört
  // einem vom Kunden ausgelösten Laden. Der Tenant wird beim Absenden
  // festgehalten, damit eine spät eintreffende Antwort nach einem
  // Mandantenwechsel nicht die falschen Geräte einsetzt.
  const tenantRef = useRef(tenantId);
  tenantRef.current = tenantId;
  const refreshDevices = useCallback(() => {
    if (!tenantReady || !selbst || ohneStandort(selbst)) return;
    const forTenant = tenantRef.current;
    const nummer = ladeNummer.current;
    api.listDevices().then((antwort) => antwort.eintraege).then(
      (d) => {
        if (tenantRef.current !== forTenant || nummer !== ladeNummer.current) return;
        setDevices(d);
        setDevicesAt(Date.now());
      },
      () => {},
    );
  }, [tenantReady, selbst]);
  useFreshnessPoll(refreshDevices, LIVENESS_POLL_MS, tenantReady && selbst !== null && !ohneStandort(selbst));
  // N3 (vp-box-verbinden-konzept): die Box-Liste des Kopfs lief unabhängig von der des
  // Einrichtungs-Assistenten - bis zu 30 s nach einem Verbinden sagte der Kopf noch
  // „noch nicht verbunden", während die Seite darunter schon „Box verbunden" sagte.
  useEffect(() => {
    const neu = () => refreshDevices();
    window.addEventListener('vp-geraet-verbunden', neu);
    return () => window.removeEventListener('vp-geraet-verbunden', neu);
  }, [refreshDevices]);

  // Die eine Lage der geöffneten Anlage: Abzeichen, Cockpit und Verlauf lesen dieselbe.
  const lageZugang = useLageQuelle(tenantReady ? (shellSite?.id ?? null) : null);

  // Device liveness of the Anlage in scope, judged against the moment the
  // server answered - never against a clock that ran past a snapshot we could
  // not refresh (`liveness.ts` carries the full rule).
  const deviceHealth = useMemo(
    () => (shellSite ? deviceHealthForSite({ devices, fetchedAt: devicesAt }, shellSite.id) : null),
    [shellSite, devices, devicesAt],
  );

  // The facts only the Anlagen-Seite measures (plan / control / battery link),
  // reported upward so header and cockpit are ONE health truth — the badge used
  // to run on device liveness alone, so it could only ever say something about
  // a device while the cockpit's checklist knew about control and Speicher too.
  // They are kept per Anlage and dropped the moment the scope changes, so a
  // switch never carries the previous plant's findings.
  const [anlageFacts, setAnlageFacts] = useState<{
    siteId: string;
    facts: AnlageHealthFacts;
  } | null>(null);
  const onHealthFacts = useCallback((siteId: string, facts: AnlageHealthFacts) => {
    setAnlageFacts((prev) =>
      prev?.siteId === siteId && sameHealthFacts(prev.facts, facts) ? prev : { siteId, facts },
    );
  }, []);
  const scopedFacts = shellSite && anlageFacts?.siteId === shellSite.id ? anlageFacts.facts : null;

  // Die zwei Rahmen-Fragen EINMAL beantwortet (sonst rechnete jede Fläche sie
  // neu): gibt es eine Flotten-Ebene, und heißt sie „Portfolio"?
  const shellFrame = { isAdmin, loaded, tenantReady, betriebsart, siteCount: sites.length, ebene };
  const portfolioNav = showPortfolioNav(shellFrame);
  const overviewNav = showOverviewNav(shellFrame);
  const fleetLevel = portfolioNav || overviewNav;
  // D6: mit mehreren Standorten heißt die Flotten-Ebene wie das Unternehmen — Seitenleiste, Pfad und
  // Anlagen-Umschalter tragen DASSELBE Wort.
  const flotte = flottenName(betriebsart, ebene);
  // UEMS AP-01 IP-5: der Pfad der Kopfzeile „Unternehmen › Standort › Anlage".
  // Jedes Glied navigiert und ist am Telefon eine Zeile des Umschalters.
  const pfad = kopfPfad({
    shell: shellFrame,
    route,
    anlageId: shellSite?.id ?? null,
    fleetLabel: flotte,
  });
  const pfadEintrag = (glied: PfadGlied) => ({
    wert: pfadWert(glied),
    label: glied.label,
    onOpen: () => navigate(glied.route),
  });
  // Nur die NEUEN Glieder (Unternehmen, Standort) ersetzen die Flotten-Zeile
  // des Umschalters; ohne sie bleibt er Zeichen für Zeichen der von heute.
  const rueckwege = pfad.vor.some((glied) => glied.ebene !== 'flotte')
    ? pfad.vor.map(pfadZeile)
    : undefined;
  // Seitenleiste und Reiter „Übersicht" meinen die Flotten-Ebene — ist der
  // Standort die oberste Ebene, ist ER sie (kein Umweg über `#/portfolio`).
  // Direktlink auf eine Seite, die nicht zum Paket gehört: die nächste sinnvolle Seite, mit einem Satz dazu.
  // Die Adresse wird ERSETZT (kein Zurück-Schritt in die Sackgasse); der Satz gilt nur für diese Adresse.
  useEffect(() => {
    if (!paket) return;
    let ziel: Route | null = null;
    let text = '';
    if (route.page === 'anlagen') {
      const landung = paketLandung(route.sub, paket);
      const siteId = shellSite?.id ?? route.siteId;
      if (landung && siteId) {
        ziel = anlageRoute(siteId, landung.sub);
        text = landung.hinweis;
      }
    } else if (
      !paketFlaechen(paket).messen &&
      (route.page === 'portfolio-messstellen' || route.page === 'portfolio-bezugsgroessen' ||
        route.page === 'portfolio-kennzahlen' || route.page === 'portfolio-berichte' ||
        route.page === 'portfolio-bewertung' || route.page === 'portfolio-verbrauch' ||
        route.page === 'portfolio-verbesserung' || route.page === 'portfolio-energiemanagement' ||
        (route.page === 'standort' && route.standortBereich !== undefined && route.standortBereich !== 'gebaeude'))
    ) {
      ziel = pageRoute('portfolio');
      text = 'Diese Seite gehört nicht zu Ihrem Angebot. Hier sehen Sie Ihre Übersicht.';
    } else if (route.page === 'portfolio-erloese' && !paketFlaechen(paket).erloese) {
      ziel = pageRoute('portfolio');
      text = 'Die Erlöse gehören nicht zu Ihrem Angebot. Hier sehen Sie Ihre Übersicht.';
    }
    if (!ziel) return;
    const hash = hashForRoute(ziel);
    setPaketHinweis({ text, hash });
    window.location.replace(hash);
  }, [paket, route, shellSite?.id]);

  const navigateSchale = (target: Route | PageId) => {
    if (ebene.art === 'standort' && target === 'portfolio') return navigate(flottenLandung(shellFrame));
    // AP-04 IP-5: dasselbe für „Messstellen" — oberster Standort = seine Messstellen.
    if (ebene.art === 'standort' && target === 'portfolio-messstellen') {
      return navigate(standortMessstellenRoute(ebene.standort.id));
    }
    return navigate(target);
  };
  const standortOffen =
    page === 'standort'
      ? orteQuelle?.liste.standorte.find((s) => s.id === route.standortId) ?? null
      : null;
  // IP-6: bei mehreren Standorten ist `#/portfolio` die Unternehmens-Übersicht.
  const unternehmensEbene: UebersichtEbene | null =
    ebene.art === 'unternehmen' && orteQuelle
      ? {
          art: 'unternehmen',
          name: orteQuelle.unternehmen?.name?.trim() || ebene.name || 'Ihr Unternehmen',
          standorte: orteQuelle.liste.standorte,
        }
      : null;

  const anlageNav = shellSite
    ? {
        siteId: shellSite.id,
        siteName: shellSite.name,
        sites: sites.map((s) => ({ id: s.id, name: s.name })),
        // Die angereicherten Zeilen des Vorzeige-Pickers: je Anlage
        // Gesundheits-Punkt + Nebenzeile. Sie entstehen HIER, weil hier beides
        // liegt (Anlagen UND die Geräteliste samt Bezugszeit) - die Schale
        // rechnet keine Gesundheit, sonst könnten Kopfzeile und Liste über
        // dieselbe Anlage Verschiedenes behaupten.
        siteOptions: anlagenOptionen({
          sites,
          devices: { devices, fetchedAt: devicesAt },
          mitFlotte: sites.length > 1,
          // Der Pfad der Kopfzeile und diese Zeile führen an denselben Ort,
          // also tragen sie DASSELBE Wort.
          flottenLabel: flotte,
          rueckwege,
          lage: { siteId: shellSite.id, ansage: lageAnsage(lageZugang.bild, new Date()) },
        }),
        onSelectSite: (id: string) => navigate(anlageRoute(id)),
        // ⚠ Das Abzeichen zählt seit Steuerung Stufe 8 die Dinge, die
        // AUFMERKSAMKEIT brauchen (§3.1) - nicht mehr die aktiven Anwendungen.
        // Der ORT ist derselbe geblieben, also ist das hier genau der
        // Argument-Wechsel, den `ebenenNav.ts` vorgesehen hatte.
        sidebar: anlageSidebar(
          surface,
          aufmerksam.anzahl,
          aufmerksamkeitTitel(aufmerksam),
          // Das EINE Tor (`rollen.showTechnicalLayer` = Plattform-Admin).
          isAdmin,
          betriebsart,
          ladepunktAnzahl,
        ),
        // Hervorgehoben wird der BEREICH, in dem die offene Unterseite wohnt
        // (`activeAreaKey`) - ein Reiter darf die Leiste nie ins Nichts zeigen
        // lassen.
        // `surface` ist null, bis die Oberfläche einmal da ist (jeder Abruf dort ist fail-soft, sie kommt immer) - auch im
        // ersten Bild, in dem `loading` noch nicht gesetzt ist.
        bereicheLaden: surface == null,
        activeKey: activeAreaKey(route.sub, anlageSidebar(surface)),
        onOpenSub: (sub: Parameters<typeof anlageRoute>[1]) =>
          navigate(anlageRoute(shellSite.id, sub ?? null)),
        onOpenPage: (target: PageId) => navigate(target),
        // Die FLOTTEN-Ebene ist seit E3 das Portfolio - die erste Picker-Zeile
        // und das führende Wort des Pfades führen dorthin, wo es eine gibt
        // (`showPortfolio`), sonst auf die Übersicht. Die frühere Listen-Seite
        // `#/anlagen` ist ersatzlos aufgegangen.
        onOpenFleet: fleetLevel ? () => navigate(flottenLandung(shellFrame)) : null,
        pfad: pfad.vor.map(pfadEintrag),
        // N2 (Konzept „Navigation aus einem Guss“): ganz oben in der Seitenleiste der Weg EINE Ebene höher — der
        // Standort der Anlage, sonst die Flotte; ohne Ebene darüber keiner.
        hoch: pfad.vor.length > 0 ? pfadEintrag(pfad.vor[pfad.vor.length - 1]) : null,
        // Composed from the devices list the shell holds (kept current by the
        // silent refresh above - a freshness verdict needs FRESH data, not a
        // clock ticking over a frozen one) plus whatever the Anlagen-Seite
        // already measured and reported up. A fact nobody supplied contributes
        // nothing (`healthBadge` drops the row), so the badge still never
        // claims health it did not measure.
        health:
          loaded && tenantReady
            ? healthBadge({
                devices: deviceHealth,
                ...(scopedFacts ?? {}),
                lage: lageAnsage(lageZugang.bild, new Date()),
              })
            : null,
      }
    : null;

  // UEMS AP-01 IP-7 (E4 = A): auf einer Seite der Unternehmens- oder
  // Standort-Ebene die Leiste ihrer Bereiche MIT Seite, erst ab drei — sonst
  // keine, und die Reiter navigieren wie heute. In einer Anlage gilt ihre Leiste.
  const ebenenOrtHier = anlageNav ? null : ebenenOrt(route, ebene);
  const ebenenLesemodell: EbenenLesemodell = {
    standorte: orteQuelle?.liste.standorte ?? null,
    funktionen: ebenenFakten?.funktionen ?? null,
    kennzahlen: ebenenFakten?.kennzahlen ?? null,
    // AP-16 IP-6: „Bewertung“ nur mit `energieeinsatz.ansehen` — ohne Selbstauskunft kein Bereich.
    bewertung: selbst ? darfEnergieeinsaetzeSehen(selbst) : null,
    // AP-18 IP-8: „Ziele und Maßnahmen“ nur mit `verbesserung.ansehen`.
    verbesserung: selbst ? darfVerbesserungSehen(selbst) : null,
    // AP-19 IP-9: „Energiemanagement“ nur mit `energiemanagement.ansehen`.
    energiemanagement: selbst ? darfEnergiemanagementSehen(selbst) : null,
    // N3: der Eintrag „Erlöse“ der Flotte nur mit Geld — wie bisher der Reiter.
    geldWelt: hatGeldWelt(geldSites) && paketFlaechen(paket).erloese,
    paket,
  };
  // firstmate K2 (09.10.2026): solange kein Standort misst (`ebene.art === 'heute'`), bleibt die
  // Navigation zeichengleich zu main — nur EIN Eintrag „Meine Anlagen"/„Portfolio" in Seitenleiste
  // und Telefon-Leiste, kein „Standorte" davor (der Weg dahin ist der leise Einstieg im ⋯-Menü).
  // Das frühere N3 „Navigation aus einem Guss" trug der Flotte ohne Ebene dieselben Einträge wie
  // jeder echten Ebene auf (Übersicht · Standorte · Energie · Erlöse) — das entfällt hier bewusst;
  // eine echte Ebene (`ebenenOrtHier`, nur erreichbar sobald ein Standort misst) ist unverändert.
  const ebenenKacheln = ebenenOrtHier
    ? ebenenLeiste(ebenenOrtHier, ebenenLesemodell, EBENEN_SEITEN, page)
    : [];
  const standortBereich = standortBereichFuer(route, ebenenLesemodell);
  const aktivHier = ebenenAktiv(page, standortBereich, route.energiemanagementReiter);
  const ebenenNav =
    ebenenOrtHier && ebenenKacheln.length > 0
      ? {
          titel: ebenenOrtHier
            ? ebenenTitel(ebenenOrtHier, ebenenLesemodell, unternehmensEbene?.name ?? 'Ihr Unternehmen')
            : `Bereiche von ${flotte}`,
          kacheln: ebenenKacheln,
          aktiv: aktivHier,
          aktivKey: aktiverEintrag(ebenenKacheln, page, aktivHier),
          // N2: am Standort unter einem Unternehmen der Weg zu ihm; auf der obersten Ebene keiner.
          hoch: pfad.vor.length > 0 ? pfadEintrag(pfad.vor[pfad.vor.length - 1]) : null,
          onOpen: (ziel: Route) => navigate(ziel),
        }
      : null;
  // UEMS AP-04 IP-5: die Bereiche der Ebene steuern die Reiter mit — „Messstellen"
  // nur, wo ein Standort misst; am Telefon trägt die Leiste (ab drei) die Bereiche,
  // die Reiter dann nur noch, was zum offenen Bereich gehört.
  const bereicheHier = ebenenOrtHier ? ebenenBereiche(ebenenOrtHier, ebenenLesemodell).map((b) => b.key) : [];
  const messstellenDa = ebenenFakten ? bereicheHier.includes('messstellen') : null;
  // AP-09 IP-9: Unternehmenswelt auch ohne vorhandene Bezugsgröße, sobald ein Standort misst.
  const bezugsgroessenDa = ebenenFakten ? ebenenBereiche({ art: 'unternehmen' }, ebenenLesemodell).some(b => b.key === 'bezugsgroessen') : null;
  // AP-11 IP-13: Kennzahlen zusätzlich erst mit einer Kennzahl.
  const kennzahlenDa = ebenenFakten ? bereicheHier.includes('kennzahlen') : null;
  // AP-12 IP-13: der Reiter „Berichte" nur, wo die Ebene den Bereich hat (ein Standort misst).
  const berichteDa = ebenenFakten ? bereicheHier.includes('berichte') : null;
  // AP-16 IP-6: der Reiter „Bewertung“ nach derselben Regel, dazu das Recht aus `/me`.
  const bewertungDa = ebenenFakten ? bereicheHier.includes('bewertung') : null;
  // Konzept Auswerten a1: der Reiter „Verbrauch“ nach der Regel der Bewertung.
  const verbrauchDa = ebenenFakten ? bereicheHier.includes('verbrauch') : null;
  // AP-18 IP-8: der Reiter „Ziele und Maßnahmen“ nach derselben Regel mit `verbesserung.ansehen`.
  const verbesserungDa = ebenenFakten ? bereicheHier.includes('verbesserung') : null;
  // AP-19 IP-9: der Reiter „Energiemanagement“ nach derselben Regel mit `energiemanagement.ansehen`.
  const energiemanagementDa = ebenenFakten ? bereicheHier.includes('energiemanagement') : null;
  // Die Bereiche und Seiten, die Seitenleiste und Telefon-Leiste tragen (am Unternehmen in Gruppen) — über der Seite
  // stehen sie kein zweites Mal —, und die Reiter der Gruppe, in der die offene Seite wohnt.
  const leisteHier = ebenenKacheln.flatMap((k) => k.bereiche);
  const leisteSeitenHier = ebenenKacheln.flatMap((k) => k.seiten ?? []);
  const gruppenListe = ebenenOrtHier?.art === 'unternehmen' ? unternehmensGruppen(ebenenLesemodell) : [];
  const telefonReiterHier = gruppenListe.length > 0 ? telefonReiterBereiche(gruppenListe, aktivHier) : null;
  // N1: die Gruppen stehen in der Seitenleiste (am Telefon in der Leiste); über der Seite nur die Reiter der offenen.
  const gruppenHier = telefonReiterHier !== null ? gruppenListe : [];
  // Unter einem Unternehmen hat der Standort eigene Reiter (Übersicht · Aufbau · Gebäude · Messstellen · Netzanschlüsse);
  // ist er die oberste Ebene, trägt `PortfolioTabs` sie.
  const standortReiter =
    page === 'standort' && ebene.art !== 'standort' && ebenenOrtHier?.art === 'standort'
      ? ebenenReiter(ebenenOrtHier, ebenenLesemodell)
      : [];
  // AP-13 IP-2: als oberste Ebene bringt der Standort Aufbau · Gebäude · Netzanschlüsse in `PortfolioTabs` mit
  // (Messstellen trägt dort die Welt der Ebene).
  const standortObenReiter =
    ebene.art === 'standort' && ebenenOrtHier?.art === 'standort'
      ? ebenenReiter(ebenenOrtHier, ebenenLesemodell)
          .filter((r) => r.key === 'aufbau' || r.key === 'gebaeude' || r.key === 'netzanschluesse')
      : [];
  // AP-13 IP-2 (Ü8): die Einstiege der Standort-Übersicht in „Kennzahlen/Berichte dieses Standorts“.
  const einstiegeHier = ebenenOrtHier?.art === 'standort' ? standortEinstiege(ebenenOrtHier, ebenenLesemodell) : [];
  const messstellenEbene =
    page === 'portfolio-messstellen' && ebene.art !== 'standort'
      ? { art: 'unternehmen' as const, name: unternehmensEbene?.name ?? 'Ihr Unternehmen' }
      : page === 'portfolio-messstellen' && ebene.art === 'standort'
        ? { art: 'standort' as const, id: ebene.standort.id, name: ebene.standort.name }
        : page === 'standort' && route.standortBereich === 'messstellen' && standortOffen
          ? { art: 'standort' as const, id: standortOffen.id, name: standortOffen.name }
          : null;

  const needsTenantPick = isAdmin && tenantId == null && !isPlatformPage(page);

  // An INITIAL sites/devices load failure must not masquerade as an empty
  // account ("Willkommen … ersten Standort anlegen"): with no data AND an
  // error we render a distinct error+retry state instead (M2). A transient
  // error while data is already present only raises the top banner.
  const loadFailed =
    error != null && loaded && tenantReady && sites.length === 0 && devices.length === 0;

  // First-run journey: a customer without any Anlage gets the full-page assistant ONCE. Once an Anlage
  // exists, what is still open (Box, Geräte, Steuerung) is the Einrichtungs-Karte in its cockpit - never
  // the full page again (Anlage-Flow a1, D7; R7: vorher Banner, Einrichtungspfad und Kopfknopf zugleich).
  // Customers only - an admin browsing an empty tenant keeps the normal pages.
  const onboardingGewollt =
    !isAdmin && loaded && !error && sites.length === 0 && devices.length === 0 && !onboardingDismissed
    && darf('anlage.verwalten');
  useEffect(() => {
    if (onboardingGewollt) setOnboardingOffen(true);
  }, [onboardingGewollt]);
  // F9 (Anlage-Flow a1, Paket 3): ein offener Anlege-Fluss dieses Tabs kommt nach Neuladen oder Anmeldung
  // zurück - am selben Schritt, mit denselben Eingaben (`anlageEntwurf.ts`). Einmal je Laden geprüft.
  const entwurfGeprueft = useRef(false);
  useEffect(() => {
    if (entwurfGeprueft.current || isAdmin || !loaded || error || !tenantReady) return;
    entwurfGeprueft.current = true;
    const entwurf = leseEntwurf(meinEntwurfSchluessel());
    if (!entwurf || !darf('anlage.verwalten')) return;
    if (entwurf.wirt === 'assistent') {
      setOnboardingDismissed(false);
      setOnboardingOffen(true);
    } else {
      setAddAnlageOpen(true);
    }
  }, [isAdmin, loaded, error, tenantReady, darf, setOnboardingDismissed]);
  const showOnboarding = !isAdmin && !onboardingDismissed && (onboardingGewollt || onboardingOffen);

  // Der Direktlink vom Gehäuse (`koppelLink.ts`, Konzept vp-qr-einstieg QE-2 A): die gemerkte Referenz
  // dorthin, wo eine Box verbunden wird. Ohne Anlage bietet sie der Einrichtungs-Assistent an, mit einer
  // Anlage der Aufbau („Box hinzufügen“), mit mehreren erst die Wahl der Anlage. Gehört die Box schon zum
  // Konto oder fehlt das Recht, steht eine eigene Seite. Ein VoltPilot-Admin landet in der Werkstatt.
  // Entschieden wird EINMAL je Laden: Legt der Assistent in Schritt 1 die Anlage an, springt die Weiche
  // nicht mehr um (Befund §7). Vergessen wird die Referenz erst nach dem Verbinden, beim Abbruch oder beim
  // Abmelden (QE-3 B); verbunden wird nie von selbst.
  const [koppelRef, setKoppelRef] = useState<string | null>(() => offeneKoppelRef());
  const [koppelSeite, setKoppelSeite] = useState<KoppelSeiteArt | null>(null);
  const koppelEntschieden = useRef(false);
  useEffect(() => {
    if (!koppelRef || koppelEntschieden.current) return;
    if (!isAdmin && (!loaded || error != null || !tenantReady)) return;
    koppelEntschieden.current = true;
    const ref = koppelRef;
    const lage = {
      admin: isAdmin,
      siteIds: sites.map((s) => s.id),
      boxen: devices,
      darfAnlegen: darf('anlage.verwalten'),
      darfVerbinden: darf('geraet.einrichten') || sichtbareStandorte().some((o) => o.rechte.includes('geraet.einrichten')),
      aufbau: (siteId: string, r: string) => aufbauHash(siteId, 'box', { ref: r }),
      werkstatt: (r: string) => werkstattHash(r),
    };
    // Die Weiche lädt nach (Bündel-Wächter): das erste Bild trägt sie nicht.
    void import('./koppelZiel').then(({ koppelZiel }) => {
      const ziel = koppelZiel(ref, lage);
      switch (ziel.art) {
        case 'assistent':
          setOnboardingDismissed(false);
          setOnboardingOffen(true);
          return;
        case 'adresse':
          // Die Werkstatt ist das Ende für den Admin; der Aufbau vergisst die Referenz selbst (verbunden/Abbruch).
          if (isAdmin) {
            vergissKoppelRef();
            setKoppelRef(null);
          }
          window.location.hash = ziel.hash;
          return;
        case 'schonDeins':
          // Nichts mehr zu tun: die Referenz ist erledigt.
          vergissKoppelRef();
          setKoppelSeite(ziel);
          return;
        default:
          setKoppelSeite(ziel);
      }
    });
  }, [koppelRef, isAdmin, loaded, error, tenantReady, sites, devices, darf, setOnboardingDismissed]);
  function koppelSeiteSchliessen(vergessen: boolean) {
    if (vergessen) {
      vergissKoppelRef();
      setKoppelRef(null);
    }
    setKoppelSeite(null);
  }

  // The always-visible shell action for the one case with no obvious entry
  // point: a customer with exactly one Anlage (no Übersicht, no Anlagen-Liste).
  const showAddAnlage = darf('anlage.verwalten') && showAddAnlageButton({
    isAdmin,
    loaded,
    tenantReady,
    onboarding: showOnboarding,
    siteCount: sites.length,
  });

  function finishOnboarding(ziel?: Route) {
    setOnboardingDismissed(true);
    setOnboardingOffen(false);
    // Die Referenz aus dem QR-Code vergisst der Schritt „Box“ beim Verbinden; „später verbinden“ behält
    // sie bis morgen (QE-3 B) - beim nächsten Laden öffnet dann der Aufbau „Box hinzufügen“.
    setKoppelRef(null);
    void reload();
    // Modus „nur messen“ (`anlegeNurMessen.ts`): das Ende nennt „Standort › Messstellen“ als Ziel.
    if (ziel) navigate(ziel);
  }

  // ─────────────────────────────────────────────────────────────────────
  // DER BOOT-COVER (erster Start): der Marken-Lade-Moment über der
  // montierenden App, bis die Startseite ihr erstes echtes Bild hat.
  //
  // Er gilt NUR den mandantengebundenen Startseiten (Anlage/Flotte). Die
  // Plattform-Seiten des Admins bringen ihre eigenen Skelette mit; die
  // Hilfe, die Mandanten-Auswahl und der Ladefehler haben eigene Flächen.
  // Während der Shell-Boot läuft (`!loaded`), rendert der Seitenbaum NICHT
  // (er bräuchte `sites`) - der Cover trägt die Zeit; danach steht er noch
  // über der schon fetchenden Startseite, bis sie meldet.
  const isPlatform = isPlatformPage(page);
  // ⚠ Nach `loaded` HÄLT der Cover nur über den echten LANDESEITEN, die ihr
  // erstes Bild melden (`useReportFirstPaint`): Übersicht/Portfolio (→
  // PortfolioCockpit bzw. EbenenCockpit), Anlagen (→ AnlageSeite/AnlagenListe) -
  // die Anlage nur ohne Reiter: `#/anlage/{id}/energiebilanz` und jeder andere
  // Reiter meldet nicht. Flotten-Unterreiter wie `portfolio/messwerte`/
  // `portfolio/erloese` (und jede künftige Unterseite) melden ebenfalls NICHT und
  // würden sonst bis zur 3-s-Grenze unter fertigem Inhalt hängen (Review
  // SOLLTE-2). Für sie hebt der Cover ab, sobald `loaded` steht - die Seite trägt
  // dann ihre eigenen Skelette. Wer eine neue meldende Landeseite baut, trägt sie
  // hier ein.
  const isReportingLanding = page === 'uebersicht' || page === 'portfolio' || (page === 'anlagen' && route.sub == null);
  const asyncLanding =
    loaded &&
    !error &&
    !loadFailed &&
    !needsTenantPick &&
    !showOnboarding &&
    sites.length > 0 &&
    isReportingLanding;
  const coverActive =
    !landingReady &&
    page !== 'hilfe' &&
    !isPlatform &&
    !needsTenantPick &&
    !loadFailed &&
    error == null &&
    (!loaded || asyncLanding);
  // Sicherheitsgrenze: nach dem Eintreffen der Anlagenliste bekommt die
  // Startseite ~3 s, ihr erstes Bild zu zeichnen. Danach hebt der Lader ab und
  // die Seite zeigt ihren Rahmen mit Skeletten für die noch fehlenden Teile -
  // der Lader steht nie endlos.
  useEffect(() => {
    if (landingReady || !asyncLanding) return;
    const cap = window.setTimeout(() => setLandingReady(true), 3000);
    return () => window.clearTimeout(cap);
  }, [asyncLanding, landingReady]);
  // Einmal gehoben, kehrt der Cover nicht zurück: steht nach dem Laden eine
  // Seite, die nicht meldet (Unterseite, Hilfe, Plattform, Onboarding), endet
  // der Boot-Moment hier. Sonst käme die Lade-Bühne beim ersten späteren Wechsel
  // auf eine meldende Landeseite zurück. Ohne Mandantenwahl oder bei einem
  // Ladefehler bleibt er offen - der nächste Ladelauf ist wieder ein Start.
  useEffect(() => {
    if (!landingReady && loaded && !error && !loadFailed && !needsTenantPick && !asyncLanding) setLandingReady(true);
  }, [landingReady, loaded, error, loadFailed, needsTenantPick, asyncLanding]);
  // Bei ungewöhnlich langer Ladezeit ein ruhiger Hinweis (kein endloses Kreisen).
  useEffect(() => {
    if (!coverActive) {
      setCoverSlow(false);
      return;
    }
    const t = window.setTimeout(() => setCoverSlow(true), 2200);
    return () => window.clearTimeout(t);
  }, [coverActive]);
  // Überblenden Lader → Inhalt über die Bewegungs-Tokens (P6-Muster): der Cover
  // bleibt montiert, solange seine Ausblendung läuft.
  const cover = useAusblenden(coverActive);
  // Der Seitenbaum der mandantengebundenen Seiten rendert erst, wenn die
  // Anlagenliste da ist (`loaded`) - so entsteht vor der ersten Antwort KEIN
  // Leer-Zustand ("Noch keine Anlage"). Plattform-Seiten laden selbst.
  const showPageTree = isPlatform || loaded;

  // Ein Plattform-Konto hat keinen Standort (/me: konto „plattform“, standorte leer) - die Plattform-Seiten
  // brauchen keinen und bleiben erreichbar, wie schon im Lade-Zweig unten.
  const leer = ohneStandort(selbst) && !(isAdmin && PLATFORM_PAGES.some((p) => p.id === page));
  // Die Plattform hat einen Mandanten gewählt, aber /me nimmt ihn nicht an (`kundenbereich` null): der Sprung ist in
  // dieser Umgebung abgeschaltet und es gibt dort keine wirksame Unterstützung. Das ist kein fehlender Standort - die
  // Karte nennt den Grund und den Weg. Bei offenem Umschalter (Vorgabe seit 26.10.2026) kommt sie nicht vor.
  const ohneUnterstuetzung = leer && isAdmin && tenantId != null && selbst?.kundenbereich == null;
  const rechteStandort = route.standortId ?? orte?.standorte.find((s) => s.anlagen.includes(shellSite?.id ?? ''))?.id ?? null;
  // Avatar-Menü „Funktionen“ (AP-01 E5 = A): nur, wo die Landung eine Ebene mit der Karte ist. Die Anlage- und die
  // Bestands-Landung haben keine Karte - dort bleibt das Menü, wie es war. Die Unternehmens-Übersicht trägt die
  // Funktionen-Karte seit PR2 §5.1 nicht mehr (EbenenCockpit.tsx), darum bleibt auch dieses Ziel dort aus (#1407 P1).
  const funktionenZiel: Route | null = ebene.art === 'standort' ? standortRoute(ebene.standort.id) : null;
  const messenWirt = { oeffnen: setMessenZiel, runde: messenRunde, karteGezeigtAm };
  return (
    <PaketAnbieter value={paket}>
    <ReportFirstPaint.Provider value={markLandingReady}>
    <RechteStandort.Provider value={rechteStandort}>
    <MessenEinstiegKontext.Provider value={messenWirt}>
    <LageKontext.Provider value={lageZugang}>
    <AppShell
      page={page}
      onNavigate={navigateSchale}
      isAdmin={isAdmin}
      // U0: the "Übersicht" nav item follows the tenant's Betriebsart frame
      // (betreiber = always the fleet level; endkunde = only from the second
      // Anlage on, where it renders the calm card overview), not the raw site
      // count. Unknown frame falls back to the v1 heuristic.
      showOverview={!leer && overviewNav}
      // U5: a betreiber frame swaps "Übersicht" for the "Portfolio" landing.
      showPortfolio={!leer && portfolioNav}
      fleetLabel={flotte}
      showAddAnlage={showAddAnlage}
      onAddAnlage={() => {
        // EIN Ort: die neue Anlage entsteht im Aufbau — dort stehen Standort und Nachbarn schon fest.
        if (sites.length === 1) window.location.hash = aufbauHash(sites[0].id, 'anlage');
        else setAddAnlageOpen(true);
      }}
      onFunktionen={funktionenZiel ? () => {
        navigate(funktionenZiel);
        setKarteGezeigtAm(Date.now());
      } : undefined}
      counts={{
        sites: tenantReady ? sites.length : null,
        devices: tenantReady ? devices.length : null,
      }}
      tenants={tenants}
      tenantOverride={tenantId}
      onTenantChange={changeTenant}
      onKundeOeffnen={(id) => jumpToTenant(id, 'uebersicht')}
      anlage={leer ? null : anlageNav}
      ebenen={leer ? null : ebenenNav}
      ohneStandort={leer}
      teilansicht={teilansichtKopf(selbst)}
      ortsPfad={!anlageNav && pfad.hier ? { vor: pfad.vor.map(pfadEintrag), hier: pfad.hier } : null}
      helpArticle={page === 'hilfe' ? null : loadFailed ? 'probleme' : showOnboarding ? null : helpForRoute(route)}
    >
      {zugriffBeendet && <div className="vp-alert" role="alert">
        <strong>Zugriff beendet</strong><p>{zugriffBeendet}</p>
        <Button variant="outline" onClick={() => setZugriffBeendet(null)}>Verstanden</Button>
      </div>}
      {updateAvailable && (
        // Der Server liefert einen neueren Stand als den, den dieser Tab
        // ausführt (useDeployWatch). Sichtbar = dezenter Hinweis, nie ein
        // Reload unter dem Kunden; verdeckte Tabs hat der Hook schon selbst
        // still neu geladen. position: fixed - der DOM-Platz ist egal.
        <div className="vp-update-toast" role="status">
          <span>Eine neue Version des Portals ist verfügbar.</span>
          <Button
            variant="primary"
            size="sm"
            iconLeft={<Icon name="refresh-cw" size={16} />}
            onClick={() => window.location.reload()}
          >
            Jetzt aktualisieren
          </Button>
        </div>
      )}
      {error && !loadFailed && (
        <div
          className="vp-alert vp-alert-err"
          style={{ marginBottom: 'var(--vp-space-4)', display: 'flex', alignItems: 'center', gap: 'var(--vp-space-3)', flexWrap: 'wrap' }}
        >
          <span style={{ flex: '1 1 320px' }}>{error}</span>
          <Button variant="outline" size="sm" iconLeft={<Icon name="refresh-cw" size={16} />} onClick={() => void reload()}>
            Erneut laden
          </Button>
        </div>
      )}

      {page === 'hilfe' ? (
        <LazyBoundary><HelpPage articleId={route.helpArticle}
          returnHref={helpReturnHash.current || hashForRoute(
            isAdmin && !tenantId ? pageRoute('plattform-uebersicht')
              : sites.length === 1 ? anlageRoute(sites[0].id)
                : flottenLandung(shellFrame),
          )} /></LazyBoundary>
      ) : needsTenantPick ? (
        <PickTenantNotice tenants={tenants} onPick={changeTenant} />
      ) : loadFailed ? (
        <LoadErrorNotice onRetry={() => void reload()} admin={isAdmin} />
      ) : tenantReady && !selbst && !PLATFORM_PAGES.some((p) => p.id === page) ? (
        <Card padding="lg" radius="lg"><p>Wird geladen …</p></Card>
      ) : ohneUnterstuetzung ? (
        <OhneUnterstuetzungNotice
          mandant={tenants.find((t) => t.id === tenantId)?.name ?? null}
          onMandanten={() => { changeTenant(null); navigate('mandanten'); }}
        />
      ) : koppelSeite && koppelRef ? (
        <LazyBoundary fallback={null}>
          <KoppelSeite
            seite={koppelSeite}
            kennung={koppelRef}
            sites={sites}
            devices={devices}
            kundenadministratoren={selbst?.kundenadministratoren ?? []}
            onAnlage={(siteId) => {
              koppelSeiteSchliessen(false);
              window.location.hash = aufbauHash(siteId, 'box', { ref: koppelRef });
            }}
            onBoxAnsehen={(siteId) => {
              koppelSeiteSchliessen(true);
              window.location.hash = boxSeiteHash(siteId, koppelRef);
            }}
            onCockpit={(siteId) => {
              koppelSeiteSchliessen(true);
              navigate(anlageRoute(siteId));
            }}
            // Wahl: „später verbinden“ behält die Referenz bis morgen; M12: „Zur Übersicht“ ist der Abbruch.
            onSchliessen={() => koppelSeiteSchliessen(koppelSeite.art !== 'wahl')}
          />
        </LazyBoundary>
      ) : leer ? (
        <Card padding="lg" radius="lg"><h1>Kein Standort zugewiesen</h1><p>{selbst?.text}</p>
          {selbst?.kuenftig.map((z) => <p key={`${z.standort}-${z.ab}`}>{z.text}</p>)}
        </Card>
      ) : showOnboarding ? (
        <LazyBoundary fallback={null}>
          <OnboardingWizard
            sites={sites}
            vorschlagKennung={koppelRef ? offeneKoppelRef() : null}
            // B1: die neue Anlage steht sofort in der Liste - nie „Noch keine Anlage" neben einer angelegten.
            onSiteCreated={(s) => void reload(s.id, { background: true })}
            onDone={(ziel) => finishOnboarding(ziel)}
            onSkip={() => finishOnboarding()}
          />
        </LazyBoundary>
      ) : !showPageTree ? (
        // Shell-Boot läuft (`!loaded`) und es ist eine mandantengebundene Seite:
        // der Seitenbaum bräuchte `sites`, die noch nicht da sind. Im Normalfall
        // trägt der Boot-Cover die Zeit (dann ist dieses `null` verdeckt). ⚠ Nur
        // wenn schon ein FEHLER steht (z. B. Mandanten-Fetch scheiterte vor den
        // Sites), ist der Cover aus - dann NIE leer unter der Schale (Review
        // NICE-5), sondern die ehrliche Fehlerkarte.
        error != null ? <LoadErrorNotice onRetry={() => void reload()} admin={isAdmin} /> : null
      ) : (
        <>
          {(page === 'uebersicht' || page === 'anlagen') &&
            !isAdmin &&
            loaded &&
            !error &&
            sites.length === 0 &&
            devices.length === 0 && darf('anlage.verwalten') && (
              // The customer skipped the guided setup ("Später einrichten") before the first
              // Anlage: keep one clear way back in. With an Anlage the Einrichtungs-Karte in
              // its cockpit is that way (D7) - no second prompt.
              <Card padding="lg" radius="lg" accent="primary" className="vp-resume-banner">
                <div style={{ flex: '1 1 360px', minWidth: 0 }}>
                  <h4 style={{ marginBottom: 4 }}>Noch keine Anlage eingerichtet</h4>
                  <p className="vp-muted" style={{ margin: 0 }}>
                    In wenigen Minuten startklar: Adresse, Box, Anlage -
                    wir führen Sie Schritt für Schritt durch.
                  </p>
                </div>
                <Button variant="primary" onClick={() => setOnboardingDismissed(false)}>
                  Einrichtung fortsetzen
                </Button>
              </Card>
            )}
          {/* Jede lazy geladene Seite hinter EINER Suspense-Grenze: die
              Anlagen-Seite bleibt statisch (sie ist das Ziel fast jedes
              Besuchs), alles andere kommt beim ersten Aufruf nach. Der
              Platzhalter ist ein Skelett, nie eine erfundene Zahl. */}
          {paketHinweis && paketHinweis.hash === hashForRoute(route) && (
            <p className="vp-paket-hinweis" role="status">{paketHinweis.text}</p>
          )}
          <LazyBoundary>
          {/* Die Reiter der FLOTTEN-Ebene (E3/S4) - sie ersetzen die
              Seitenleisten-Gruppe „Alle Anlagen". */}
          <PortfolioTabs
            // IP-5: ist der Standort die oberste Ebene, IST seine Übersicht der
            // Reiter „Übersicht"; unter einem Unternehmen trägt sie keine Reiter.
            page={
              page === 'standort' && ebene.art === 'standort'
                ? route.standortBereich === 'messstellen'
                  ? 'portfolio-messstellen'
                  : 'portfolio'
                : page
            }
            showErloese={hatGeldWelt(geldSites) && paketFlaechen(paket).erloese}
            // firstmate K2: kein Standort misst (`ebene.art === 'heute'`) → kein Reiter „Standorte",
            // zeichengleich zu main (der Weg ist dort der leise Einstieg im ⋯-Menü).
            showStandorte={ebene.art !== 'heute' || (paket != null && (orteQuelle?.liste.standorte.length ?? 0) >= 2)}
            showMessstellen={messstellenDa === true}
            showBezugsgroessen={bezugsgroessenDa === true}
            showKennzahlen={kennzahlenDa === true}
            showBerichte={berichteDa === true}
            showBewertung={bewertungDa === true}
            showVerbesserung={verbesserungDa === true}
            showEnergiemanagement={energiemanagementDa === true}
            showVerbrauch={verbrauchDa === true}
            leiste={leisteHier}
            leisteSeiten={leisteSeitenHier}
            telefonReiter={telefonReiterHier}
            fleetLabel={flotte}
            onNavigate={navigateSchale}
            standortBereiche={standortObenReiter}
            standortAktiv={ebenenAktiv(page, standortBereich)}
            onOpenBereich={navigate}
            gruppen={gruppenHier}
            energiemanagementReiter={route.energiemanagementReiter ?? null}
            verbesserungReiter={route.verbesserungReiter ?? null}
            // R4: eine Detailseite zeigt ihren Rückweg statt der Reiter des Bereichs.
            detail={istDetailseite(route)}
          />
          {standortReiter.length > 0 && ebenenOrtHier && (
            <EbenenTabs
              reiter={standortReiter}
              aktiv={ebenenAktiv(page, standortBereich)}
              leiste={leisteHier}
              label={`Reiter des Standorts ${standortOffen?.name ?? ''}`.trim()}
              onOpen={navigate}
            />
          )}
          {page === 'portfolio' && (
            <PortfolioPage
              sites={sites}
              onNavigate={navigate}
              onReload={(selectSiteId?: string) => void reload(selectSiteId)}
              isAdmin={isAdmin}
              betriebsart={betriebsart}
              ebene={unternehmensEbene}
              tieferGruppen={gruppenListe}
            />
          )}
          {/* PR G: die zwei Historie-Welten des Portfolios. Sie leben auf der
              Portfolio-EBENE, tragen also dieselben Anlagen wie die Landung. */}
          {/* UEMS AP-02 IP-6: „Unternehmen › Standorte“ als Reiter der Übersicht. */}
          {page === 'portfolio-standorte' && <StandortePage />}
          {/* AP-09 IP-9: Unternehmenswelt; Direktadressen beachten dieselbe Messkunden-Grenze. */}
          {page === 'portfolio-bezugsgroessen' && (
            bezugsgroessenDa === true ? <BezugsgroessenPage bezugsgroesseId={route.bezugsgroesseId ?? null} /> : (
              <p>{bezugsgroessenDa === null ? 'Wird geladen …' : 'Bezugsgrößen stehen zur Verfügung, sobald ein Standort misst.'}</p>
            )
          )}
          {/* UEMS AP-11 IP-13: „Unternehmen › Kennzahlen“ und die Kennzahl-Seite. */}
          {page === 'portfolio-kennzahlen' && (
            <KennzahlenPage
              kennzahlId={route.kennzahlId ?? null}
              ebene={route.kennzahlEbene ?? null}
              onOeffnen={(id, ebene) => navigate(kennzahlRoute(id, null, ebene))}
              onListe={() => navigate(pageRoute('portfolio-kennzahlen'))}
            />
          )}
          {/* UEMS AP-12 IP-13: „Unternehmen › Berichte" und die Berichtsseite. */}
          {page === 'portfolio-berichte' && (
            <BerichtePage
              kennung={route.berichtKennung ?? null}
              onOeffnen={(kennung) => navigate(berichtRoute(kennung))}
              onListe={() => navigate(pageRoute('portfolio-berichte'))}
              onBewertung={() => navigate(pageRoute('portfolio-bewertung'))}
              onManagementbewertung={(kennung) => navigate(managementbewertungRoute(kennung))}
            />
          )}
          {/* UEMS AP-16 IP-6: „Unternehmen › Bewertung“ (Umfang, Energieeinsätze) und die Seite eines Einsatzes. */}
          {page === 'portfolio-bewertung' && <BewertungPage onOeffnen={(id) => navigate(energieeinsatzRoute(id))} />}
          {/* Konzept Auswerten a1 (Entscheid 10.1): „Unternehmen › Verbrauch“ und die Seite eines Energieeinsatzes. */}
          {page === 'portfolio-verbrauch' && (
            <VerbrauchPage
              einsatzId={route.energieeinsatzId ?? null}
              onOeffnen={(id) => geheZu(energieeinsatzRoute(id), verbrauchEinsatzHash(id, window.location.hash))}
              onListe={() => geheZu(pageRoute('portfolio-verbrauch'), verbrauchListeHash(window.location.hash))}
              onNavigate={navigate}
            />
          )}
          {/* UEMS AP-18 IP-8: „Unternehmen › Ziele und Maßnahmen“ (Energieziele, Maßnahmen, Abweichungen) und die
              Seite eines Energieziels. */}
          {page === 'portfolio-verbesserung' && (
            <VerbesserungBereich
              reiter={route.verbesserungReiter ?? 'energieziele'}
              energiezielId={route.energiezielId ?? null}
              massnahmeId={route.massnahmeId ?? null}
              abweichungId={route.abweichungId ?? null}
              onReiter={(r) => navigate(verbesserungRoute(r))}
              onOeffnen={(id) => navigate(energiezielRoute(id))}
              onListe={() => navigate(verbesserungRoute())}
              onKennzahl={(id) => navigate(kennzahlRoute(id))}
              onMassnahme={(id) => navigate(massnahmeRoute(id))}
              onAbweichung={(id) => navigate(abweichungRoute(id))}
              // N1: mit Gruppen stehen die Reiter in der Reihe von „Verbessern“ über der Seite.
              reiterOben={gruppenHier.length > 0}
            />
          )}
          {/* UEMS AP-19 IP-9/IP-13/IP-20/IP-24: „Unternehmen › Energiemanagement“ (Verzeichnis, Wiedervorlage, Dokumente,
              Aufgaben, Audits, Feststellungen, Managementbewertung, Zuschnitt-Hilfe) und die Seiten eines Dokuments, einer
              Person, eines Audits, einer Feststellung, einer Managementbewertung. */}
          {page === 'portfolio-energiemanagement' && (
            <EnergiemanagementBereich
              reiter={route.energiemanagementReiter ?? 'ueberblick'}
              dokumentId={route.dokumentId ?? null}
              personId={route.personId ?? null}
              auditId={route.auditId ?? null}
              feststellungId={route.feststellungId ?? null}
              managementbewertungKennung={route.managementbewertungKennung ?? null}
              mappeId={route.mappeId ?? null}
              reiterOben={gruppenHier.length > 0}
              onReiter={(r) => navigate(energiemanagementRoute(r))}
              onDokument={(id) => navigate(dokumentRoute(id))}
              onPerson={(id) => navigate(personRoute(id))}
              onAudit={(id) => navigate(auditRoute(id))}
              onFeststellung={(id) => navigate(feststellungRoute(id))}
              onManagementbewertung={(kennung) => navigate(managementbewertungRoute(kennung))}
              onSprung={navigate}
            />
          )}
          {/* UEMS AP-01 IP-5: die Standort-Übersicht `#/standort/{id}`. */}
          {/* UEMS AP-04 IP-5: „Unternehmen › Messstellen" und „Standort › Messstellen". */}
          {messstellenEbene && (
            <MessstellenPage
              key={messstellenEbene.art === 'standort' ? messstellenEbene.id : 'unternehmen'}
              ebene={messstellenEbene}
              bereichDa={messstellenDa}
              // AP-13 IP-9: Kostenstellen und Prozesse gehören dem Unternehmen — ihre Reiter nur in dessen Welt Messstellen
              // (auch, wenn der eine Standort oben steht), nie am Standort unter dem Unternehmen, nie in einer Teilansicht.
              organisation={page === 'portfolio-messstellen' && !(ebene.art === 'standort' && ebene.teilansicht)}
              // N5: mit Gruppen stehen „Kostenstellen“ und „Prozesse“ in der Reihe von „Messen“ über der Seite.
              reiterOben={gruppenHier.length > 0}
              zone={
                messstellenEbene.art === 'standort'
                  ? orteQuelle?.liste.standorte.find((s) => s.id === messstellenEbene.id)?.zeitzone
                  : undefined
              }
              onUebersicht={() =>
                navigate(messstellenEbene.art === 'standort' ? standortRoute(messstellenEbene.id) : pageRoute('portfolio'))
              }
              // AP-01 E5 = A: der Leerzustand führt in den Assistenten (am Standort mit Vorwahl).
              onMessenEinrichten={() =>
                setMessenZiel({ standortId: messstellenEbene.art === 'standort' ? messstellenEbene.id : null })
              }
              // AP-04 IP-8: die Messstellen-Seite im Bereich, aus dem sie geöffnet wird.
              messstelleId={route.messstelleId ?? null}
              // AP-13 IP-3: der Abschnitt „Werte“ mit Periode (und Version) in der Adresse; eine neue Wahl auf der Seite
              // ersetzt nur die Adresse. Die Liste öffnet die Seite selbst (Konzept Messen m1: die ganze Reihe ist der
              // Einstieg) - mit „Stand am …“ an genau diesem Tag.
              onOeffnen={(id, periode) => {
                // Die Liste nennt eine Periode nur mit „Stand am …“: dann liest die Seite diesen Tag, nur lesend.
                const s = periode
                  ? sprungziel({ art: 'messstelle', id, standortId: page === 'standort' ? route.standortId : null, periode, stand: periode })
                  : null;
                if (s) springe(s);
                else navigate(page === 'standort' && route.standortId ? messstelleRoute(id, route.standortId) : messstelleRoute(id));
              }}
              werte={parseMessstelleWerte(window.location.hash)}
              onWerteZeitraum={(periode) => {
                // AP-13 IP-5: der Vergleich überlebt einen Zeitraum-Wechsel; die Version tut es nicht (neue Periode, neue Zahl).
                const jetzt = parseMessstelleWerte(window.location.hash);
                const s = route.messstelleId
                  ? sprungziel({
                      art: 'messstelle',
                      id: route.messstelleId,
                      standortId: page === 'standort' ? route.standortId : null,
                      periode,
                      vergleich: jetzt.vergleich,
                      stand: jetzt.stand,
                    })
                  : null;
                if (s) replaceCurrentNavigation(s.hash);
              }}
              // AP-13 IP-5: die Wahl des Umschalters als `v=`; Periode und Version der Adresse bleiben stehen.
              onWerteVergleich={(v) => {
                const jetzt = parseMessstelleWerte(window.location.hash);
                const s = route.messstelleId
                  ? sprungziel({
                      art: 'messstelle',
                      id: route.messstelleId,
                      standortId: page === 'standort' ? route.standortId : null,
                      periode: jetzt.periode,
                      version: jetzt.version,
                      vergleich: v,
                      stand: jetzt.stand,
                    })
                  : null;
                if (s) replaceCurrentNavigation(s.hash);
              }}
              // „Zurück zu heute“ aus „Stand am …“: dieselbe Messstelle ohne Tag und ohne dessen Periode.
              onWerteHeute={() => {
                const s = route.messstelleId
                  ? sprungziel({ art: 'messstelle', id: route.messstelleId, standortId: page === 'standort' ? route.standortId : null })
                  : null;
                if (s) springe(s);
              }}
              onListe={() =>
                navigate(
                  page === 'standort' && route.standortId
                    ? standortMessstellenRoute(route.standortId)
                    : pageRoute('portfolio-messstellen'),
                )
              }
            />
          )}
          {page === 'standort' && standortOffen && !standortBereich && (
            <StandortUebersichtPage
              standort={standortOffen}
              sites={sites}
              onNavigate={navigate}
              onReload={(selectSiteId?: string) => void reload(selectSiteId)}
              isAdmin={isAdmin}
              betriebsart={betriebsart}
              einstiege={einstiegeHier}
            />
          )}
          {/* „Standort › Aufbau“: der EINE Ort für Anlagen, VoltPilot-Boxen und Geräte (Boxen und Anlagen sind darin
              aufgegangen); UEMS AP-13 IP-2: „Standort › Gebäude“ (Ortsbaum + Stand am). */}
          {page === 'standort' && standortOffen && standortBereich === 'aufbau' && (
            <StandortAufbauPage
              key={standortOffen.id}
              standort={standortOffen}
              sites={sites}
              devices={devices}
              devicesFetchedAt={devicesAt}
              onReload={(selectSiteId?: string) => void reload(selectSiteId)}
            />
          )}
          {page === 'standort' && standortOffen && standortBereich === 'gebaeude' && (
            <StandortGebaeudePage
              key={standortOffen.id}
              standort={standortOffen}
              onGeaendert={() => void reload()}
              onNavigate={navigate}
              springe={springe}
            />
          )}
          {page === 'standort' && standortOffen && standortBereich === 'netzanschluesse' && (
            <StandortNetzanschluessePage key={standortOffen.id} standort={standortOffen} onGeaendert={() => void reload()} />
          )}
          {/* UEMS AP-13 IP-2 (Ü8): „Kennzahlen dieses Standorts“ und „Berichte dieses Standorts“ — Seite und Rückweg bleiben im Standort. */}
          {page === 'standort' && standortOffen && standortBereich === 'kennzahlen' && (
            <KennzahlenPage
              key={standortOffen.id}
              standort={{ id: standortOffen.id, name: standortOffen.name }}
              zone={standortOffen.zeitzone}
              kennzahlId={route.kennzahlId ?? null}
              ebene={route.kennzahlEbene ?? null}
              onOeffnen={(id, ebene) => navigate(kennzahlRoute(id, standortOffen.id, ebene))}
              onListe={() => navigate(standortBereichRoute(standortOffen.id, 'kennzahlen'))}
            />
          )}
          {page === 'standort' && standortOffen && standortBereich === 'berichte' && (
            <BerichtePage
              key={standortOffen.id}
              standort={{ id: standortOffen.id, name: standortOffen.name }}
              kennung={route.berichtKennung ?? null}
              onOeffnen={(kennung) => navigate(berichtRoute(kennung, standortOffen.id))}
              onListe={() => navigate(standortBereichRoute(standortOffen.id, 'berichte'))}
            />
          )}
          {page === 'kunden-benutzer' && <BenutzerPage sites={sites} />}
          {page === 'meldungen' && <MeldungenPage />}
          {page === 'einstellungen' && <EinstellungenPage />}
          {page === 'portfolio-messwerte' && <PortfolioMesswerte sites={sites} />}
          {page === 'portfolio-erloese' && <PortfolioErloese sites={geldSites} />}
          {page === 'uebersicht' && (
            <UebersichtPage
              {...customerProps}
              onNavigate={navigate}
              isAdmin={isAdmin}
              betriebsart={betriebsart}
            />
          )}
          {page === 'anlagen' && (
            <AnlagenPage
              sites={sites}
              devices={devices}
              devicesFetchedAt={devicesAt}
              route={route}
              onNavigate={navigate}
              onReload={(selectSiteId?: string) => void reload(selectSiteId)}
              isAdmin={isAdmin}
              technischeSicht={showTechnicalLayer(rechteStandort)}
              kannTechnikSchalterSehen={kannTechnikSchalterSehen(rechteStandort)}
              onHealthFacts={onHealthFacts}
              surface={surface}
              // AP-13 IP-11 (E2 = A, O18): der EINE Weg „Messstellen dieser Anlage“ — nur, wenn der
              // Standort dieser Anlage misst. Sonst fragt das Cockpit nichts und zeigt nichts Neues.
              misstHier={route.siteId ? misstAnlage(ebenenLesemodell, route.siteId) : false}
              standortId={orte?.standorte.find((s) => s.anlagen.includes(shellSite?.id ?? ''))?.id ?? null}
              betriebsart={betriebsart}
              ladepunktAnzahl={ladepunktAnzahl}
            />
          )}
          {isPlattformBereich(page) && isAdmin && (
            <PlattformBereich page={page} onNavigate={navigate} />
          )}
          {page === 'mandanten' && isAdmin && (
            <MandantenPage
              tenants={tenants}
              tenantsLoaded={tenantsLoaded}
              tenantsError={tenantsError}
              onReloadTenants={reloadTenants}
              onJumpToTenant={jumpToTenant}
            />
          )}
          {isGeraeteBereich(page) && isAdmin && (
            <GeraeteBereich page={page} geraeteAkte={route.geraeteAkte ?? null} onNavigate={navigate}
              onJumpToTenant={jumpToTenant} tenants={tenants} />
          )}
          {page === 'optimizer' && isAdmin && <OptimizerPage tenants={tenants} />}
          {page === 'steuerungs-freigabe' && isAdmin && <SteuerungsFreigabePage />}
          {page === 'vorlagen' && isAdmin && <VorlagenPage />}
          {page === 'komponenten-flotte' && isAdmin && <KomponentenFlottePage />}
          {page === 'flows' && isAdmin && <FlowsPage tenants={tenants} />}
          </LazyBoundary>
        </>
      )}

      {/* The shell's "＋ Anlage hinzufügen" action opens the SAME one-flow
          drawer as everywhere else; on finish we reload and land the customer
          on their new Anlage. Always mounted so `open` alone drives it. */}
      <AnlageAnlegenDrawer
        open={addAnlageOpen}
        onClose={() => setAddAnlageOpen(false)}
        existingSites={sites}
        onChanged={(createdSiteId, ziel) => {
          void reload(createdSiteId);
          // Modus „nur messen“: auf die Messstellen statt auf die neue Anlage.
          navigate(ziel ?? anlageRoute(createdSiteId));
        }}
      />

      {messenZiel && (
        <LazyBoundary fallback={null}>
          <MessenAssistent
            standortId={messenZiel.standortId ?? null}
            schritt={messenZiel.schritt ?? null}
            onClose={() => {
              setMessenZiel(null);
              setMessenRunde((r) => r + 1);
              void reload();
            }}
          />
        </LazyBoundary>
      )}
    </AppShell>
    </LageKontext.Provider>
    </MessenEinstiegKontext.Provider>
    </RechteStandort.Provider>
    {/* Der EINE VoltPilot-Lade-Moment des ersten Starts über der montierenden
        App - hält bis zum ersten echten Bild der Startseite, blendet dann zum
        Inhalt aus. */}
    {cover.sichtbar && (
      <VpLoaderScreen
        text={LOADER_TEXT.sites}
        hint={coverSlow ? LOADER_HINT_SLOW : undefined}
        leaving={cover.schliessend}
      />
    )}
    </ReportFirstPaint.Provider>
    </PaketAnbieter>
  );
}

function isPlatformPage(page: PageId): boolean {
  return PLATFORM_PAGES.some((d) => d.id === page);
}

/**
 * Initial data load failed (backend outage/unreachable): a distinct error +
 * retry, NEVER the "Willkommen … ersten Standort anlegen" onboarding copy on
 * top of an outage (M2).
 */
/**
 * `admin` (vp-admin-du): nur setzen, wenn an dieser Stelle schon SICHER bekannt ist,
 * dass ein Plattform-Admin angemeldet ist (z. B. `isAdmin`, aus dem Token, nicht aus
 * einem noch ladenden Abruf) - sonst bleibt die Sie-Fassung, nie eine Rolle raten.
 */
export function LoadErrorNotice({ onRetry, admin = false }: { onRetry: () => void; admin?: boolean }) {
  return (
    <Card padding="lg" radius="lg">
      <div className="vp-empty">
        <h3>Daten konnten nicht geladen werden</h3>
        <p>
          {admin
            ? 'Deine Anlagen und Geräte ließen sich gerade nicht laden. Das liegt meist an einer kurzen Verbindungsstörung. Versuch es erneut.'
            : 'Ihre Anlagen und Geräte ließen sich gerade nicht laden. Das liegt meist an einer kurzen Verbindungsstörung. Bitte versuchen Sie es erneut.'}
        </p>
        <Button variant="primary" iconLeft={<Icon name="refresh-cw" size={18} />} onClick={onRetry}>
          Erneut laden
        </Button>
      </div>
    </Card>
  );
}

/**
 * Die Plattform ist in einen Mandanten gesprungen, und die API nimmt den Kundenbereich nicht an (404 auf jeder
 * Kundenroute, /me ohne Kundenbereich). Seit dem 26.10.2026 heißt das: der Sprung ist in dieser Umgebung abgeschaltet
 * (Not-Aus `VOLTPILOT_UEMS_UNTERSTUETZUNG_UMSCHALTER_ENABLED=false`), und es gibt keine wirksame Unterstützung. Die
 * Karte öffnet nichts - sie sagt nur, warum die Ansicht leer ist und welcher Weg dann noch bleibt.
 */
function OhneUnterstuetzungNotice({ mandant, onMandanten }: { mandant: string | null; onMandanten: () => void }) {
  return (
    <Card padding="lg" radius="lg">
      <h1>Kein Zugriff auf diesen Kundenbereich</h1>
      <p>
        Die Ansicht von {mandant ? <b>{mandant}</b> : 'diesem Mandanten'} hat sich nicht geöffnet. Der Sprung der
        Plattform in die Mandanten-Ansicht ist in dieser Umgebung abgeschaltet, und für diesen Mandanten besteht
        keine wirksame Unterstützung.
      </p>
      <p>
        Solange der Sprung abgeschaltet ist, öffnet sich die Ansicht nur mit einer Unterstützung, die der
        Kundenadministrator bestätigt hat, oder mit einem Notfall-Zugriff. Beides beginnt unter Plattform › Mandanten
        im Dialog des Mandanten: „Unterstützung anfragen“ oder „Notfall-Zugriff“ (24 Stunden, Grund Pflicht, die
        Kundenadministratoren erhalten einen Hinweis).
      </p>
      <Button variant="primary" onClick={onMandanten}>Zu den Mandanten</Button>
    </Card>
  );
}

/** Admin on a customer page without a tenant context: never a dead-end. */
function PickTenantNotice({
  tenants,
  onPick,
}: {
  tenants: Tenant[];
  onPick: (tenantId: string) => void;
}) {
  return (
    <Card padding="lg" radius="lg">
      <div className="vp-empty">
        <h3>Mandanten wählen</h3>
        <p>
          Diese Seite zeigt Kundendaten. Wähl oben im Mandanten-Umschalter einen
          Mandanten (oder hier direkt), um dessen Ansicht zu sehen.
        </p>
        <div style={{ display: 'flex', gap: 'var(--vp-space-3)', justifyContent: 'center', flexWrap: 'wrap' }}>
          {tenants.slice(0, 6).map((t) => (
            <Button key={t.id} variant="outline" size="sm" onClick={() => onPick(t.id)}>
              {t.name}
            </Button>
          ))}
        </div>
      </div>
    </Card>
  );
}
