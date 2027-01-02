import { Recht } from '../components/Recht';
import { useRollen, useTechnikSchalter } from '../rollen';
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useBiogasLage } from '../useBiogasLage';
import { biogasStatus } from '../biogasBefund';
import type { ReactNode } from 'react';
import { SUB_CHUNK } from '../pageChunks';
import { useVerlaufVorladen } from '../verlaufVorladen';
import { useReportFirstPaint } from '../bootReady';
import { Badge } from '../../designsystem/components/core/Badge';
import { Button } from '../../designsystem/components/core/Button';
import { Card } from '../../designsystem/components/core/Card';
import { Icon } from '../../designsystem/components/core/Icon';
import { IconTile } from '../../designsystem/components/core/IconTile';
import {
  api,
  type Betriebsart,
  type ControlStatus,
  type CurtailmentStatus,
  type SiteCharging,
  type Device,
  type EarningsRange,
  type ForecastResponse,
  type History,
  type HistoryTotals,
  type Overview,
  type RollenKanonischerWert,
  type SchedulePlan,
  type Site,
  type StandortAusfall,
  type SiteEarnings,
  type SiteInterventions,
  type SiteSource,
} from '../api';
import { laufendesZiel, zielKurz, zielStandWort } from '../speicherZiel';
import { BATTERY_NO_DEVICE_WARNING, composeSiteSentence, siteLiveFresh, siteSnapshot } from '../fleet';
import { plantKindLabel } from '../format';
import { anwendungLabel } from '../anwendungen';
import { DEFAULT_EARNINGS_RANGE } from '../anlage';
import {
  anlageRoute,
  aufbauHash,
  geraetSeiteHash,
  hashForRoute,
  parseBefehleGeraet,
  parseBefehleKomponente,
  type AnlagenSub,
  type GeraetTarget,
  type Route,
  komponenteHash,
} from '../nav';
import { useStaffel, mitStaffel } from '../staffel';
import { boxRefOf, chargerGeraetId, einheitGeraetId } from '../geraetAdresse';
import { tagAus } from '../tagesleiste';
import type { Betrieb } from '../leitungsplan';
import { verbrauchKomposition } from '../verbrauchKomposition';
import { useVerbrauchHeute } from '../useVerbrauchHeute';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { useLeistungsgrenze } from '../useLeistungsgrenze';
// LIVE für alles Gemessene (Cockpit, Steuerung, Viertelstunden-Band), LIST für
// die Zeitraum-Aggregate der Historie.
import { ERLOES_POLL_MS, LIST_POLL_MS, LIVE_POLL_MS } from '../pollCadence';
import { useIsPhone } from '../useIsPhone';
import { useScrolledPast } from '../useScrolledPast';
import { useWake } from '../useWake';
import { anlageAusfallSatz } from '../ausfallAnzeige';
import { nextHourIndex, weatherWhy } from '../weather';
import { controlReasonSlot, controlStrip, isWrAutomatik, nextChargeStart, planOutlook } from '../control';
import { curtailTruth, curtailTruthForSlot, exportGuardView } from '../curtailment';
import { flowConflict, flowConflictCandidate, stepFlowConflict } from '../flowConflict';
import {
  flussAusKnoten,
  flussAusSnapshot,
  ladenBeiBezug,
  ladenBeiBezugJetzt,
  ladenBeiBezugSeit,
} from '../ladenBeiBezug';
import { cockpitRollenTopologie } from '../pvRolle';
import { todaySlots } from '../fahrplanHeute';
import { slotWhy, surplusWhy } from '../fahrplanWhy';
import { healthChecklist, type AnlageHealthFacts } from '../health';
import { AnlageAnlegenDrawerLazy as AnlageAnlegenDrawer } from '../components/AnlageAnlegenDrawerLazy';
import { anlageLeertext } from '../anlegeNurMessen';
import { useAnlegeArt } from '../useAnlegeArt';
import { AUFBAU_REITER, darfSteuern, paketLandung, resolveAnlage } from '../ebenenNav';
import { usePaket } from '../paketKontext';
import type { ErzeugerLage } from '../erzeuger';
import { fetchGate, readFace, rememberFace } from '../anlageFace';
import { consumersApi } from '../consumers/consumersApi';
import { ladeFlussKnoten, ladenKachel } from '../ladenKachel';
import { useLadeSchutz } from '../useLadeSchutz';
import { wallboxBefunde } from '../ladepunkte';
import type { ConsumerRuntimeStatus } from '../consumers/status';
import { ControlStrip } from '../components/ControlStrip';
import { useAdaptiveLive } from '../useAdaptiveLive';
import { liveState, type LiveState } from '../adaptiveLive';
import { flowHasValues, headSentenceVisible, kopfChip } from '../liveDetail';
import { useLage } from '../LageKontext';
import { lageAnsage, lageBild, lageSpricht, verlaufStand } from '../lage';
import { erzeugerNachschub, liveMoment } from '../liveWerte';
import { standTime } from '../datenAlter';
import { LageStreifen } from '../components/LageStreifen';
import { leadBlock } from '../leadSlot';
import { useCockpitLayout } from '../useCockpitLayout';
import {
  betriebAus,
  canonicalFuer,
  verstecktFuer,
  kachelDef,
  kachelGroesse,
  ortsHinweis,
  type BausteinId,
} from '../cockpitLayout';
import { GroessenWahl, type RasterGroesse } from '../components/kacheln/Kachel';
import type { KachelAuftrag } from '../components/kacheln/CockpitKacheln';
import { jetztFluss } from '../flussJetzt';
import { anzeigeWerteFuerJetzt, bilanzAusHerzschlag } from '../flussBilanz';
import { steuerSpalten } from '../steuerSpalten';
import type { ErzeugerJetzt, ErzeugerVorgabe, ErzeugerVorgabenHeute } from '../api';
import type { Programmstand } from '../programmstand';
import type { WeatherPoint } from '../api';
import {
  LEER_SATZ as EIGEN_LEER_SATZ,
  deckelSatz as eigenDeckelSatz,
  einheit as eigenEinheit,
  istEigen,
  werteNachId,
  type EigeneAuswertungDef,
  type EigeneAuswertungWerte,
} from '../eigeneAuswertung';
import { EigenerBaustein } from '../components/EigeneAuswertung';
import { useAnlageSurface } from '../useAnlageSurface';
import { autarkieSatz, nurMessen } from '../ausstattungFlaechen';
import { anzeige as direktvermarktungAnzeige, verbindungsbild as direktvermarktungBild, type DirektvermarktungStatus } from '../direktvermarktung';
import { DIREKTVERMARKTUNG } from '../glossarEinstieg';
import { useTaktZustand } from '../gleicheAntwort';
import { useTaktUhr } from '../useTaktUhr';
import { CockpitMessstellenWeg } from '../components/CockpitMessstellenWeg';
import { CockpitStringHinweise } from '../components/StringHinweisZeile';
import { hasMode, type AnlageSurface } from '../surface';
import { bausteineOhneGeld, unterseiteOhneGeld } from '../anlageGeld';
import { anlageDecision, hasBlock } from '../cockpit';
import {
  cockpitHero,
  cockpitWidgets,
  historyRangeForCockpit,
  stickyHead,
  type CockpitWidgetsInput,
} from '../cockpitWidgets';
import { CockpitHero } from '../components/CockpitHero';
import { MobileStickyHead } from '../components/CockpitBlocks';
import { ZustandCard } from '../components/ZustandCard';
import { useHochlastFristen } from '../useHochlastFristen';
import { hochlastzeitenApi, kw, laufendesFenster, ohneGrenzeSatz, uhr, type Betrieb as HochlastBetrieb, type Pruefung } from '../hochlastzeiten';
import { KachelRaster } from '../components/kacheln/KachelRaster';
import { gateStrompreis } from '../strompreisGate';
import { SETUP_STATUS_LINE, setupPathActive } from '../setupPathWeiche';
import { ersteWerteOffen } from '../ersteWerte';
import { peakBand, serverQuarterHourMean } from '../peakBand';
import { PeriodTabs } from '../components/MoneyView';
import { NetzladenBadge } from '../components/NetzladenBadge';
import { ErrorState, Skeleton } from '../components/States';
import { LazyBoundary } from '../components/Lazy';
import { Fehlergrenze } from '../components/Fehlergrenze';
import { BereichTabs } from '../components/BereichTabs';
import { anlageSidebar, bereichLabel, ladeSicht, tabsFor } from '../ebenenNav';
import { useSiteEarnings } from '../useSiteEarnings';
import { isoDate } from '../periodNav';
import { schnellZeileRelevant } from '../ladeRegel';
// Die Unterseiten einer Anlage werden LAZY geladen. Das Cockpit (`sub === null`)
// zeichnet keine von ihnen, zog aber über den statischen Import ihre gesamte
// Fracht ins Einstiegs-Bündel: ECharts (jede Diagramm-Fläche), Leaflet (die
// Karte auf „Einstellungen"), den Automations-Editor. Gemessen war das der
// grösste Einzelposten der Ladezeit - siehe `components/Lazy.tsx`.
// Die Flotten-Karten stehen nur in „Meine Anlagen“ ohne gewählte Anlage (mehrere Anlagen) und kommen mit dieser
// Ansicht (Performance Welle 3); bis dahin steht dasselbe Skelett wie beim Laden der Übersicht.
const FleetSiteCard = lazy(() => import('../components/FleetOverview').then((m) => ({ default: m.FleetSiteCard })));
const FLOTTEN_SKELETT = (
  <div className="vp-grid vp-fleet-grid">
    <Skeleton height={190} radius="var(--vp-radius-lg)" />
    <Skeleton height={190} radius="var(--vp-radius-lg)" />
    <Skeleton height={190} radius="var(--vp-radius-lg)" />
  </div>
);
const FahrplanSection = lazy(() =>
  SUB_CHUNK.daten().then((m) => ({ default: m.FahrplanSection })),
);
// Anlage-Flow a1 (D7, D9): die Karten „Ihre Anlage ist live“ und „Wo steht …?“ über dem Cockpit - ein
// eigenes Stück, das nur lädt, wenn eine Karte ansteht (die Entscheidung kostet hier nichts).
const AnlageHinweise = lazy(() => import('../components/AnlageHinweise'));
// „Auto steckt · Jetzt schnell laden“ (F3 b): ein eigenes Stück, das nur lädt, wenn an einer Säule eine Ladung
// läuft (`ladungLaeuft` unten) - das erste Bild jeder anderen Anlage trägt es nicht (Einstiegs-Budget).
const SchnellLadenZeile = lazy(() =>
  import('../components/SchnellLadenZeile').then((m) => ({ default: m.SchnellLadenZeile })),
);
// Die Einrichtungs-Karte („Ihr Weg zum fertigen EMS“) steht nur an einer neuen, noch leeren Anlage - sie kommt
// nachgeladen, das erste Bild jeder laufenden Anlage trägt sie nicht (Einstiegs-Budget, Anlage-Flow a1 Paket 2).
const AnlageSetup = lazy(() => import('../components/AnlageSetup').then((m) => ({ default: m.AnlageSetup })));
// Der Dialog „Eigene Auswertung“ öffnet nur aus dem Anpassen-Modus (beide Einstiege stehen dort) - er trägt den
// Messwert-Baum (`verlauf`/`komponenten`) und kommt deshalb nachgeladen. `ladeEigeneAuswertung` ist die EINE
// Aufrufstelle: der Anpassen-Modus holt das Stück vor, sobald er aufgeht, der Klick findet es schon da.
const ladeEigeneAuswertung = () => import('../components/EigeneAuswertungDialog');
// Der Anpassen-Modus (Leiste, Hüllen, Liste, „Ausgeblendet“) kommt mit dem Klick, der ihn öffnet (Performance Welle 3):
// statisch lag er in jedem ersten Bild. `layout.start` holt erst das Stück und schaltet dann den Modus ein - kein
// Zwischenbild ohne Hüllen; Zeigen auf die Kopf-Aktionen bzw. die Anpassen-Reihe holt es vor. Die beiden Knöpfe selbst
// bleiben Zeichen für Zeichen, wie sie waren (Bestandsschutz `migration.test.ts`, AP-03 IP-12).
type AnpassenModul = typeof import('../components/CockpitAnpassen');
const ladeAnpassen = () => import('../components/CockpitAnpassen');
const EigeneAuswertungDialog = lazy(() =>
  ladeEigeneAuswertung().then((m) => ({ default: m.EigeneAuswertungDialog })),
);
const MesswerteSection = lazy(() =>
  SUB_CHUNK.messwerte().then((m) => ({ default: m.MesswerteSection })),
);
const ErloeseSection = lazy(() =>
  SUB_CHUNK.erloese().then((m) => ({ default: m.ErloeseSection })),
);
const EnergiebilanzSection = lazy(() =>
  SUB_CHUNK.energiebilanz().then((m) => ({ default: m.EnergiebilanzSection })),
);
const EinzelwerteSection = lazy(() =>
  SUB_CHUNK.einzelwerte().then((m) => ({ default: m.EinzelwerteSection })),
);
const AufbauSection = lazy(() =>
  SUB_CHUNK.modell().then((m) => ({ default: m.AufbauSection })),
);
const GeraetSeiteSection = lazy(() =>
  SUB_CHUNK.geraet().then((m) => ({ default: m.GeraetSeiteSection })),
);
const BoxSeiteSection = lazy(() =>
  SUB_CHUNK.box().then((m) => ({ default: m.BoxSeiteSection })),
);
const DirektvermarktungSection = lazy(() =>
  SUB_CHUNK.direktvermarktung().then((m) => ({ default: m.DirektvermarktungSection })),
);
/** Die Bausteine, die im Kachelraster unter der Bühne stehen. */
const RASTER_BAUSTEINE = new Set<string>(['geld', 'strompreis', 'fahrplan', 'laden', 'kacheln']);
/** Führt der Fluss, steht „Unterm Strich“ als Zeile über die volle Breite, nicht im Raster (E2 = A). */
const GELD_ALS_ZEILE: ReadonlySet<string> = new Set(['geld']);
const LEIT_BAUSTEIN: Record<'strompreis' | 'lastspitze' | 'geld', string> = {
  strompreis: 'strompreis',
  lastspitze: 'kacheln',
  geld: 'geld',
};

/**
 * Der Stapel des Cockpits (Konzept „Cockpit als Tagesfilm“): aufeinander
 * folgende Kachel-Bausteine teilen EIN Raster, alles andere (Kopf, Bühne,
 * Zustand) steht über die volle Breite. Die Reihenfolge bleibt die aufgelöste;
 * am Telefon rückt die Leitkachel an den Anfang ihres Rasters. `breit` nennt
 * Raster-Bausteine, die gerade als Zeile über die volle Breite stehen („Unterm
 * Strich“, wenn der Fluss führt).
 */
function stapelMitRaster(
  order: readonly string[],
  knoten: (id: string) => ReactNode,
  leit: 'strompreis' | 'lastspitze' | 'geld' | null,
  breit: ReadonlySet<string> = new Set(),
): ReactNode[] {
  const out: ReactNode[] = [];
  let lauf: { id: string; node: ReactNode }[] = [];
  const schliesse = () => {
    if (lauf.length === 0) return;
    const vorn = leit ? LEIT_BAUSTEIN[leit] : null;
    const i = vorn ? lauf.findIndex((x) => x.id === vorn) : -1;
    if (i > 0) lauf.unshift(...lauf.splice(i, 1));
    out.push(
      <KachelRaster key={`raster-${lauf[0].id}`}>
        {lauf.map((x) => (
          <Fragment key={x.id}>{x.node}</Fragment>
        ))}
      </KachelRaster>,
    );
    lauf = [];
  };
  for (const id of order) {
    const node = knoten(id);
    if (node == null) continue;
    if (RASTER_BAUSTEINE.has(id) && !breit.has(id)) {
      lauf.push({ id, node });
    } else if (istEigen(id)) {
      lauf.push({ id, node: <div className="vp-k-platz is-breit">{node}</div> });
    } else {
      schliesse();
      out.push(<Fragment key={id}>{node}</Fragment>);
    }
  }
  schliesse();
  return out;
}

// Die Kacheln unter der Bühne laden als eigenes Stück nach (Einstiegs-Budget).
const KachelStueck = lazy(() => import('../components/kacheln/CockpitKacheln'));
function KachelSpaet(auftrag: KachelAuftrag) {
  const groesse = 'kachel' in auftrag && auftrag.kachel ? auftrag.kachel.groesse : 'groesse' in auftrag ? auftrag.groesse : null;
  return (
    <Suspense fallback={<div className={`vp-k-platz is-${groesse ?? 'klein'}`} aria-hidden="true" />}>
      <KachelStueck {...auftrag} />
    </Suspense>
  );
}
const LadevorgaengeSection = lazy(() =>
  SUB_CHUNK.ladevorgaenge().then((m) => ({ default: m.LadevorgaengeSection })),
);
const HochlastFristen = lazy(() =>
  import('../components/HochlastFristen').then((m) => ({ default: m.HochlastFristenAbschnitt })),
);
const HochlastzeitenBlatt = lazy(() =>
  import('../components/HochlastzeitenBlatt').then((m) => ({ default: m.HochlastzeitenBlatt })),
);
const LastspitzenSection = lazy(() =>
  SUB_CHUNK.lastspitzen().then((m) => ({ default: m.LastspitzenSection })),
);
const SteuerungSection = lazy(() =>
  SUB_CHUNK.steuerung().then((m) => ({ default: m.SteuerungSection })),
);
const TechnikSection = lazy(() =>
  SUB_CHUNK.technik().then((m) => ({ default: m.TechnikSection })),
);
const BefehleSection = lazy(() =>
  SUB_CHUNK.befehle().then((m) => ({ default: m.BefehleSection })),
);
const LogikSection = lazy(() =>
  SUB_CHUNK.logik().then((m) => ({ default: m.LogikSection })),
);
// Marktpreise und Prognose sind seit der Navigations-Runde „zwei Ebenen" (E3)
// REITER des Verlaufs, also gewöhnliche Unterseiten dieser Anlage - ihre alten
// Adressen leiten um (`nav.ts` LEGACY_ROUTES).
const MarktpreisePage = lazy(() =>
  SUB_CHUNK.daten().then((m) => ({ default: m.MarktpreisePage })),
);
const PrognosePage = lazy(() =>
  SUB_CHUNK.prognosemodelle().then((m) => ({ default: m.PrognosePage })),
);
// Die Kundenseite der Prognose (Konzept vp-prognosen-konzept, E1 = C
// Sonnen-Teppich): Reiter im Fahrplan/Ladepark, sonst ihr eigener Bereich.
const PrognoseSeite = lazy(() =>
  SUB_CHUNK.prognose().then((m) => ({ default: m.PrognoseSeite })),
);

/** Re-render cadence of the "Stand vor X" freshness note. */
const TICK_MS = 5_000;
/**
 * Die knappe, begründete Frist, bevor eine hängende Entscheidungs-Eingabe
 * (Netz hängt, Backend antwortet nie) als Fehlschlag behandelt wird - "kein
 * Dauer-Spinner" (Captain-Nachtrag 06.08.2026). Am `BOOT_TIMEOUT_MS`-Präzedenz
 * orientiert (`src/boot.ts`).
 */
const ANLAGE_DECISION_TIMEOUT_MS = 10_000;
/**
 * Die Platzhalter der Teile, die die Übersichts-Zeile trägt, solange sie noch kommt (Rang 4a): so hoch wie das, was an
 * ihre Stelle tritt, damit nichts springt. Die Höhen stehen als Eigenschaften am Stapel (`CockpitBlocks.css`,
 * `--vp-platzhalter-buehne`/`-zustand`, je Desktop und Telefon), gemessen an der fertigen Landung.
 */
const BUEHNE_PLATZHALTER = 'var(--vp-platzhalter-buehne)';
const ZUSTAND_PLATZHALTER = 'var(--vp-platzhalter-zustand)';

export interface AnlagenPageProps {
  sites: Site[];
  devices: Device[];
  /**
   * Bezugszeit der Geräteliste (Epoch-ms der Server-Antwort). Lebendigkeit wird
   * dagegen gemessen, nie gegen eine Uhr, die über einen nicht erneuerten
   * Schnappschuss hinausläuft - siehe `src/liveness.ts`.
   */
  devicesFetchedAt?: number | null;
  route: Route;
  onNavigate: (route: Route) => void;
  onReload: (selectSiteId?: string) => void;
  isAdmin?: boolean;
  /**
   * Anlage v1 §6.8 (Scheibe S7): VoltPilot-Betrieb oder Unterstützer ab Einrichten UND der
   * Schalter „Technik" an (`rollen.showTechnicalLayer`) - als Prop aus demselben Grund wie
   * `isAdmin` (die Hülle im Einstiegs-Bündel zieht die Rollen-Ableitung nicht mit).
   */
  technischeSicht?: boolean;
  /**
   * Review 1 zu PR #2074: wer den Schalter überhaupt SEHEN darf (`rollen.kannTechnikSchalterSehen`,
   * je Standort geprüft) - unabhängig von seinem Stand. Aus demselben Grund eine Prop wie
   * `technischeSicht`.
   */
  kannTechnikSchalterSehen?: boolean;
  /**
   * Reports the health facts only this page measures (plan / control / battery
   * link) up to the shell, so the top-bar badge and the plant's own Zustand
   * card are ONE truth. Absent facts stay absent — `healthBadge` drops every
   * row it was not given, so the badge never claims health it did not measure.
   */
  onHealthFacts?: (siteId: string, facts: AnlageHealthFacts) => void;
  /**
   * Das M0-Lese-Modell der Anlage, wie es die Schale ohnehin schon geladen hat
   * (`App.tsx` `useAnlageSurface`) - durchgereicht, damit die Historie-Welten
   * KEINEN eigenen Abruf brauchen, um zu wissen, ob es die Erlöse-Welt gibt.
   */
  surface?: AnlageSurface | null;
  /**
   * UEMS AP-13 IP-11 (E2 = A, O18): misst der Standort DIESER Anlage? Nur dann bekommt das Cockpit den
   * EINEN Weg „Messstellen dieser Anlage“ — und nur dann fragt es das Register überhaupt. Ein reiner
   * Betriebskunde sieht und lädt nichts Neues. Die Zahlen des Cockpits ändert der Weg NIE.
   */
  misstHier?: boolean;
  /** Standort der Anlage für die additive, fail-soft Ausfall-Lesesicht. */
  standortId?: string | null;
  /**
   * „Ein Ort fürs Laden" §4.6 (E2 = A): welches Gesicht der Bereich mit den
   * Ladepunkten trägt (Privatkunde „Laden" in der Steuerung, Betreiber
   * „Ladepark" an der heutigen Ladevorgänge-Stelle). Ohne gespeicherte
   * Betriebsart entscheidet die Zahl der Ladepunkte (`ladepunktAnzahl`).
   */
  betriebsart?: Betriebsart | null;
  /** Aus `useAnlageSurface` - ohne zweiten Abruf gezählt. */
  ladepunktAnzahl?: number | null;
}

/**
 * "Meine Anlage(n)": ONE site = ONE Anlage (captain decision 2026-07-07).
 * Single-Anlage customers land straight on their Anlagen-Seite; fleets get
 * the Anlagen list and drill in per card. `#/anlage/{siteId}` addresses one
 * Anlage, `#/anlage/{siteId}/{sub}` its deep views (the former Live-Daten/
 * Fahrplan/Historie/Wetter menu items). A legacy hash without a site id
 * (e.g. `#/fahrplan`) resolves to the single Anlage or falls back to the
 * list when the customer has several.
 */
export function AnlagenPage(props: AnlagenPageProps) {
  const { sites, route, onNavigate, isAdmin = false, technischeSicht = false, kannTechnikSchalterSehen = false } = props;
  const paket = usePaket();
  // Eine offene Anlage lädt ihre Verlaufsseiten im Leerlauf vor.
  useVerlaufVorladen(sites.length > 0 && resolveAnlage(sites, route.siteId) != null);

  if (sites.length === 0) {
    return <AnlagenEmpty onReload={props.onReload} isAdmin={isAdmin} />;
  }

  // The SAME resolution the shell uses to scope its trio (ebenenNav.ts).
  const site = resolveAnlage(sites, route.siteId);

  if (!site) {
    return (
      <AnlagenListe
        sites={sites}
        onOpen={(id) => onNavigate(anlageRoute(id))}
        onReload={props.onReload}
      />
    );
  }

  // Portal v3 M1: every area of an Anlage lives in the SHELL now - the grouped
  // sidebar (base group + one group per active mode) plus the phone 5-slot
  // bottom bar with its Mehr sheet (`ebenenNav.ts`). The page head carries no
  // navigation of its own any more; the cockpit's drill-in links stay as
  // shortcuts. Routes are unchanged, so every bookmark keeps working.
  // Eine Kachel, deren Fläche nicht im Paket liegt, führt gleich auf die Seite, die der Kunde hat - nicht auf den Hinweis "gehört nicht zu Ihrem Angebot".
  return route.sub ? (
    <AnlagenSubPage
      site={site}
      sites={sites}
      devices={props.devices}
      devicesFetchedAt={props.devicesFetchedAt ?? null}
      sub={route.sub}
      geraet={route.geraet ?? null}
      technischeSicht={technischeSicht}
      kannTechnikSchalterSehen={kannTechnikSchalterSehen}
      surface={props.surface ?? null}
      betriebsart={props.betriebsart ?? null}
      ladepunktAnzahl={props.ladepunktAnzahl ?? null}
      onBack={() => onNavigate(anlageRoute(site.id))}
      onOpenSub={(sub) => onNavigate(anlageRoute(site.id, paketLandung(sub, paket)?.sub ?? sub))}
      onReload={props.onReload}
    />
  ) : (
    <AnlageSeite
      {...props}
      site={site}
      onOpenSub={(sub) => onNavigate(anlageRoute(site.id, paketLandung(sub, paket)?.sub ?? sub))}
      onBackToList={
        sites.length > 1 ? () => onNavigate({ page: 'anlagen', siteId: null, sub: null }) : null
      }
    />
  );
}

/** Customer without any Anlage yet (admins: an empty tenant). */
function AnlagenEmpty({
  onReload,
  isAdmin,
}: {
  onReload: (selectSiteId?: string) => void;
  isAdmin: boolean;
}) {
  const [drawer, setDrawer] = useState(false);
  const anlegeArt = useAnlegeArt();
  return (
    <>
      <div className="vp-page-head">
        <div className="titles">
          <h1>Meine Anlage</h1>
          <p>
            {isAdmin
              ? 'Dieser Mandant hat noch keine Anlage.'
              : anlageLeertext(
                  anlegeArt,
                  'Hier erscheint Ihre Anlage: Live-Daten, Fahrplan, Technik und Erlöse an einem Ort.',
                  'Hier erscheint Ihre Anlage mit ihren Messwerten und ihrem technischen Zustand.',
                )}
          </p>
        </div>
      </div>
      <Card padding="lg" radius="lg">
        <div className="vp-empty">
          <IconTile category="solar" size={48} style={{ margin: '0 auto var(--vp-space-4)' }}>
            <Icon name="sun" size={24} />
          </IconTile>
          <h3>{isAdmin ? 'Dieser Mandant hat noch keine Anlage' : 'Noch keine Anlage'}</h3>
          <p>
            {isAdmin
              ? 'Sobald für diesen Mandanten eine Anlage angelegt ist, erscheint sie hier. Sie können im Namen des Mandanten eine Anlage anlegen.'
              : anlageLeertext(
                  anlegeArt,
                  'Legen Sie Ihre Anlage an - danach verbinden Sie Ihr Gerät und sehen Live-Daten, Fahrplan und Erlöse.',
                  'Legen Sie Ihre Anlage an - danach verbinden Sie Ihr Gerät und sehen ihre Messwerte.',
                )}
          </p>
          <Recht aktion="anlage.verwalten"><Button variant="primary" iconLeft={<Icon name="plus" size={18} />} onClick={() => setDrawer(true)}>
            Anlage anlegen
          </Button></Recht>
        </div>
      </Card>
      <AnlageAnlegenDrawer
        open={drawer}
        onClose={() => setDrawer(false)}
        onChanged={(createdSiteId) => onReload(createdSiteId)}
      />
    </>
  );
}

/** The fleet's Anlagen list: one card per Anlage, tap to open its Seite. */
function AnlagenListe({
  sites,
  onOpen,
  onReload,
}: {
  sites: Site[];
  onOpen: (siteId: string) => void;
  onReload: (selectSiteId?: string) => void;
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const { now, taktBeginn, taktEnde } = useTaktUhr(TICK_MS);
  const [drawer, setDrawer] = useState(false);

  // Boot-Cover: die Flottenliste hat ihr erstes echtes Bild, sobald die
  // Übersicht steht (oder der Fehlerzustand greift).
  useReportFirstPaint(overview != null || failed);

  useEffect(() => {
    let active = true;
    api.overview().then(
      (o) => {
        if (!active) return;
        setOverview(o);
        setFailed(false);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [reloadKey, sites]);

  // Freshness tick + silent background poll (the fleet-mode pattern). Der
  // DATEN-Takt läuft über `useFreshnessPoll`, damit die Rückkehr in einen
  // verdeckten Tab sofort nachholt statt den Stand von vorhin zu zeigen.
  // Die Uhr geht MIT den Daten weiter (`useTaktUhr`).
  useFreshnessPoll(() => {
    taktBeginn();
    api.overview().then(
      (o) => {
        taktEnde();
        setOverview(o);
      },
      taktEnde,
    );
  }, LIVE_POLL_MS);

  return (
    <>
      <div className="vp-page-head">
        <div className="titles">
          <h1>Meine Anlagen</h1>
          <p>Wählen Sie eine Anlage - jede hat ihre eigene Seite.</p>
        </div>
        <div className="actions">
          <Recht aktion="anlage.verwalten"><Button variant="outline" iconLeft={<Icon name="plus" size={18} />} onClick={() => setDrawer(true)}>
            Anlage anlegen
          </Button></Recht>
        </div>
      </div>

      {overview == null && failed ? (
        <Card padding="lg" radius="lg">
          <ErrorState
            message="Ihre Anlagen konnten gerade nicht geladen werden. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut."
            onRetry={() => setReloadKey((k) => k + 1)}
          />
        </Card>
      ) : overview == null ? (
        FLOTTEN_SKELETT
      ) : (
        <Suspense fallback={FLOTTEN_SKELETT}>
          <div className="vp-grid vp-fleet-grid">
            {overview.sites.map((s) => (
              <FleetSiteCard
                key={s.id}
                site={s}
                earnings={null}
                now={now}
                onOpen={() => onOpen(s.id)}
              />
            ))}
          </div>
        </Suspense>
      )}

      <AnlageAnlegenDrawer
        open={drawer}
        onClose={() => setDrawer(false)}
        existingSites={sites}
        onChanged={(createdSiteId) => onReload(createdSiteId)}
      />
    </>
  );
}

/**
 * Titel + Untertitel je Unterseite. **Die zwei Historie-Welten stehen bewusst
 * NICHT darin**: sie tragen ihren eigenen Welt-Kopf (Icon · Titel · Abzeichen ·
 * Kartenpaar), und eine zweite generische Überschrift darüber wäre genau die
 * Kopfzone, die das Konzept abbaut.
 */
/**
 * Der SICHTBARE Seitenkopf einer Unterseite — Titel + Lead-Absatz ÜBER den
 * Bereichs-Reitern.
 *
 * ⚠ **Die sechs Reiter des Bereichs „Verlauf" stehen hier bewusst NICHT mehr**
 * (Paket P1, Konzept `vp-verlauf-sprache-konzept-v5` §3.2 V1, Befund B1). Vier
 * von ihnen (`marktpreise`, `lastspitzen`, `prognose`, `wetter`) trugen einen
 * Kopf, die anderen zwei (`messwerte`, `erloese`) nie — die Reiterleiste sprang
 * dadurch bei JEDEM Reiterwechsel: gemessen 140 px auf Messwerte/Erlöse gegen
 * 287/316 px auf den vier anderen. Ein Reiter, der seine eigene Leiste
 * verschiebt, ist keine Bühne; das ist der teuerste Bruch der App-Kriterien
 * A5/A8.
 *
 * Was der Kopf SAGTE, sagen die Reiter darüber schon. Für Dokumentstruktur und
 * Screenreader trägt jeder der vier eine unsichtbare `h1` (`VerlaufKopf`), sein
 * Lead-Satz lebt als Fuß-Aufklapper weiter (`VerlaufFuss`) — Nachschlage-Text,
 * kein Scrollweg-Inhalt.
 *
 * Der FAHRPLAN folgt demselben Muster seit dem Tagesschalter (25.09.2026):
 * Preise und Wetter sind seine Reiter und trugen schon keinen Kopf — die
 * Leiste sprang also zwischen „Fahrplan" und ihnen um 140 px; und am Telefon
 * braucht die Tagesuhr den Platz (Kundenwunsch „so groß wie möglich" bei
 * E9: alle Antworten im ersten Bildschirm). Seine unsichtbare `h1` trägt
 * `FahrplanSection`; was der Untertitel sagte, sagt dort der Kopfsatz des Tages.
 *
 * Die übrigen Bereiche (Einstellungen, Komponenten, Steuerung) behalten ihren
 * Kopf: ihre Reiter tragen einheitlich einen, dort springt nichts.
 */
const SUB_PAGES: Partial<Record<AnlagenSub, { title: string; subtitle?: string }>> = {
  technik: {
    // D2 (Captain, 31.07.2026): die Seite heisst „Einstellungen". Der Untertitel
    // nennt, was dort WIRKLICH steht - seit E5 ohne die Box (die wohnt im Aufbau).
    title: 'Einstellungen',
    subtitle: 'Tarif, Vergütung, Speicher und die Grunddaten Ihrer Anlage.',
  },
  // vp-anlage-konzept-n1 Scheibe S3 (E1 = A, Bericht §6.2, Review 1): Titel „Anlage" statt
  // „Aufbau", OHNE Untertitel - der eine Satz mit Punkt (Baum/`AufbauSection`) steht direkt
  // darunter, kein zweiter Erklärsatz. Die Route bleibt `modell`, damit jedes Lesezeichen gilt.
  modell: {
    title: 'Anlage',
  },
  // Die STEUERUNG trägt Kopf und Reiter selbst (Konzept `docs/konzepte/steuerung`):
  // „Steuerung" mit dem Automatik-Knopf daneben und Reiter mit Zahlen - für
  // alle drei Reiter derselbe Kopf, die Leiste springt also nicht.
};

/** Die Unterseiten der Steuerung (Reiter Geräte · Laden · Regeln). */
const STEUERUNG_SUBS: ReadonlySet<AnlagenSub> = new Set<AnlagenSub>(['steuerung', 'laden', 'regeln']);

/** One deep view of an Anlage, with the way back always in sight. */
function AnlagenSubPage({
  site,
  sites,
  devices,
  devicesFetchedAt,
  sub: adresse,
  geraet,
  technischeSicht,
  kannTechnikSchalterSehen,
  surface,
  betriebsart,
  ladepunktAnzahl,
  onBack,
  onOpenSub,
  onReload,
}: {
  site: Site;
  sites: Site[];
  devices: Device[];
  devicesFetchedAt: number | null;
  sub: AnlagenSub;
  /** Nur bei `sub === 'geraet'`: WELCHES Gerät die Adresse nennt. */
  geraet: GeraetTarget | null;
  technischeSicht: boolean;
  kannTechnikSchalterSehen: boolean;
  surface: AnlageSurface | null;
  betriebsart: Betriebsart | null;
  ladepunktAnzahl: number | null;
  onBack: () => void;
  onOpenSub: (sub: AnlagenSub) => void;
  onReload: (selectSiteId?: string) => void;
}) {
  // UEMS AP-01 IP-8: ein Lesezeichen auf eine Geld-Seite einer geldfreien
  // Anlage landet auf den Messwerten — die Reiter bieten sie ohnehin nicht an.
  const sub = unterseiteOhneGeld(adresse, surface);
  const meta = SUB_PAGES[sub];
  // Review 1 zu PR #2074 (§6.8, Prototyp anlageSeite): der Schalter „Technik" sitzt im Kopf der
  // Anlage-Seite, nicht im Konto-Menü - dort findet ihn niemand. Ein Ort, EIN Schalter.
  const [technikAn, setTechnikAn] = useTechnikSchalter();
  // Review 1 zu PR #2074 (B14-Nachbarbefund): „Anlage" ist seit Scheibe S3 EINE Seite aus ZWEI
  // Geschwister-Flächen (Baum links, `AufbauSection`; Angaben rechts, `TechnikSection`) - jede
  // zählte ihre eigenen Rechte für sich und zeigte bei 2+ eigenen Treffern IHREN EIGENEN langen
  // Satz; fehlten derselben Person Rechte in BEIDEN Flächen, stand der Satz zweimal auf EINER
  // Seite. Die Vereinigung beider Listen zählt hier EINMAL für die ganze Seite; beide Flächen
  // bekommen dasselbe Ergebnis als Prop statt ihrer eigenen, lokalen Zählung.
  const rollenModell = useRollen();
  const MODELL_RECHTE = [
    'geraet.einrichten', 'standort.verwalten', 'komponente.loeschen', 'handeingriff.setzen',
    'freigabe.erteilen', 'schalttest.durchfuehren', 'betriebsweise.aendern',
    'anlage.verwalten', 'anlage.zuordnen', 'grenze.eintragen',
  ] as const;
  const mehrfachGesperrtModell = MODELL_RECHTE.filter((r) => !rollenModell.darf(r)).length >= 2;
  // Die REITER dieses Bereichs - aus DEMSELBEN Modell wie die Seitenleiste
  // (`anlageSidebar`), damit Leiste und Reiter nie Verschiedenes behaupten.
  // Ein Bereich, der EINE Seite ist (Cockpit, Steuerung), liefert keine.
  // Anlage v1 §6.8 (Scheibe S7): der Reiter „Prognosen" entfällt - seine Adresse bleibt über den
  // gestrichelten Technik-Block erreichbar (AufbauSection.tsx), nie mehr über einen eigenen Reiter.
  const sidebar = anlageSidebar(surface, undefined, undefined, false, betriebsart, ladepunktAnzahl);
  const tabs = tabsFor(sidebar, sub);

  // „Ein Ort fürs Laden" §4.6/§7.1 (E2 = A): „Ladevorgänge“ entfällt für
  // Privatkunden - ein altes Lesezeichen (nav.ts-Disziplin: jedes Lesezeichen
  // gilt) landet auf Steuerung › Laden, wo dieselbe Frage jetzt wohnt.
  // Betreiber bleiben an Ort und Stelle (als „Ladepark“, siehe `anlageSidebar`
  // oben) - nichts leitet dort um. Ohne gespeicherte Betriebsart entscheidet
  // die Ladepunktzahl erst, sobald sie geladen ist (`ladeEntschieden`) - sonst
  // träfe eine noch unbekannte Zahl kurz die Privatkunden-Annahme und würde
  // auch einen Betreiber-Ladepark einen Augenblick umleiten.
  const ladeEntschieden = betriebsart === 'betreiber' || betriebsart === 'endkunde' || ladepunktAnzahl != null;
  const ladevorgaengeUmleiten =
    sub === 'ladevorgaenge' && ladeEntschieden && ladeSicht(betriebsart, ladepunktAnzahl) === 'privatkunde';
  // Ein Lesezeichen auf `prognosemodelle` (VoltPilot-interne Modellqualität) zeigt Kunden nichts: es landet auf der Prognose.
  const prognosemodelleUmleiten = sub === 'prognosemodelle' && !technischeSicht;
  useEffect(() => {
    if (!prognosemodelleUmleiten) return;
    window.location.replace(hashForRoute(anlageRoute(site.id, 'prognose')));
  }, [prognosemodelleUmleiten, site.id]);
  useEffect(() => {
    if (!ladevorgaengeUmleiten) return;
    window.location.replace(hashForRoute(anlageRoute(site.id, 'laden')));
  }, [ladevorgaengeUmleiten, site.id]);

  /**
   * **Der Welt-Wechsel wohnt seit E3 in DIESEN Reitern** (Konzept
   * `vp-erloese-lesbar-konzept-u3` §3.5): die frühere Wechsel-Karte im
   * Welt-Kopf ist entfallen, weil sie denselben Schalter ein zweites Mal war.
   *
   * ⚠ Sie brachte aber etwas mit, das eine nackte Route nicht kennt: den
   * ZEITRAUM. Ihr `href` war `historieHash(...)` — mit `z=`, `at=` und seit F8
   * `v=`. Ein Wechsel über den Reiter reicht diese Parameter deshalb weiter,
   * sonst springt „Erlöse" beim Wechsel aus dem Juni 2026 zurück auf heute.
   * Nur ZWISCHEN den beiden Historie-Welten — jeder andere Reiter ist eine
   * andere Frage und startet mit seiner eigenen Vorgabe.
   */
  const oeffneReiter = (ziel: AnlagenSub) => {
    const welten: AnlagenSub[] = ['messwerte', 'erloese', 'einzelwerte'];
    if (ziel !== sub && welten.includes(ziel) && welten.includes(sub)) {
      // Die gewählten Einzel-Messwerte (`m=`) gehören nur dem Reiter
      // „Messwerte" — sie reisen nicht in Energie oder Erlöse mit.
      const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
      if (ziel !== 'einzelwerte') params.delete('m');
      const query = params.toString();
      if (query) {
        window.location.hash = `#/anlage/${site.id}/${ziel}?${query}`;
        return;
      }
    }
    onOpenSub(ziel);
  };
  // ⚠ Eine Unterseite EINE Ebene tiefer trägt ihren Rückweg selbst - als
  // Brotkrume `Anlage › Komponenten › {Gerät}` in ihrem eigenen Kopf. Der Knopf
  // hier stünde darüber als ZWEITER Rückweg auf denselben Weg (Stufe 0, §2.1,
  // Captain-Entscheid D1a); `tabsFor` schweigt aus demselben Grund.
  // `modell` ist seit Scheibe S3 (E1 = A, Bericht §6.2) die HEIMAT des Bereichs „Anlage" (keine
  // Reiter mehr daneben) - ein Rückweg auf sich selbst entfällt also ebenso.
  const eigenerRueckweg =
    sub === 'geraet' || sub === 'box' || sub === 'logik' || sub === 'direktvermarktung' || sub === 'modell';
  return (
    <>
      {!eigenerRueckweg && (
        /* `vp-bereich-back`: am Telefon ausgeblendet (V-03) - dort führen die
           Leiste unten („Cockpit") und der Anlagenname oben denselben Weg. */
        <button type="button" className="vp-fleet-back vp-bereich-back" onClick={onBack}>
          <Icon name="chevron-left" size={18} />
          Anlage {site.name}
        </button>
      )}
      {meta && (
        <div className="vp-page-head">
          <div className="titles">
            <h1>{meta.title}</h1>
            {meta.subtitle && <p>{meta.subtitle}</p>}
          </div>
          {/* Review 1 zu PR #2074 (§6.8, Prototyp anlageSeite): am Rechner eine Pille neben
              „Hinzufügen", am Telefon eine eigene Zeile darunter - eine Regel (`vp-technik-schalter`
              in Anlage.css) entscheidet die Breite, keine zweite Kopie der Pille. */}
          {sub === 'modell' && kannTechnikSchalterSehen && (
            <button
              type="button"
              role="switch"
              aria-checked={technikAn}
              className={`vp-technik-schalter${technikAn ? ' an' : ''}`}
              onClick={() => setTechnikAn(!technikAn)}
            >
              <span className="vp-technik-schalter-mini" aria-hidden="true" />
              Technik
            </button>
          )}
          {/* §6.2: „Hinzufügen" rechts im Kopf - derselbe Weg wie die anderen Einstiege
              (`?neu=geraet`, `AufbauSection` öffnet daraus den Gerätekatalog). */}
          {sub === 'modell' && (
            <div className="actions">
              <Recht aktion="geraet.einrichten">
                <a className="vp-btn vp-btn--primary vp-anlage-add-knopf" href={aufbauHash(site.id, 'geraet')}>
                  <Icon name="plus" size={18} />
                  <span className="vp-anlage-add-label">Hinzufügen</span>
                </a>
              </Recht>
            </div>
          )}
        </div>
      )}
      {!STEUERUNG_SUBS.has(sub) && (
        <BereichTabs
          tabs={tabs}
          active={sub}
          label={`Reiter des Bereichs ${bereichLabel(sidebar, sub)}`}
          onOpen={oeffneReiter}
        />
      )}
      <LazyBoundary>
        {sub === 'fahrplan' && (
          <FahrplanSection site={site} ladepunkte={ladepunktAnzahl}
            meidenAn={surface ? hasMode(surface.modes, 'atypische-netznutzung') : null} />
        )}
        {sub === 'messwerte' && (
          <MesswerteSection
            site={site}
            surface={surface}
            onOpenWelt={(welt) => onOpenSub(welt)}
          />
        )}
        {/* UEMS AP-13 IP-8: die Energiebilanz je Anlage — geldfrei, aus der Bilanz-Route (E7 = A). */}
        {sub === 'energiebilanz' && <EnergiebilanzSection site={site} />}
        {sub === 'erloese' && (
          <ErloeseSection site={site} surface={surface} onOpenWelt={(welt) => onOpenSub(welt)} />
        )}
        {sub === 'einzelwerte' && <EinzelwerteSection site={site} />}
        {/* Als Reiter des Verlaufs: die Anlage steht im Pfad, den Titel trägt
            der Seitenkopf oben - `embedded` unterdrückt darum Überschrift und
            Anlagen-Wähler der ehemals eigenständigen Seiten. */}
        {sub === 'marktpreise' && (
          <MarktpreisePage
            sites={[site]}
            selectedSite={site.id}
            onSelectSite={() => {}}
            embedded
          />
        )}
        {/* Die Kundenseite der Prognose (Konzept vp-prognosen-konzept, E1 = C
            Sonnen-Teppich): für JEDE Anlage, mit und ohne Speicher, mit und
            ohne PV - kein Admin-Tor mehr. */}
        {sub === 'prognose' && (
          <PrognoseSeite
            site={site}
            hatFahrplan={(surface?.deepViews ?? []).includes('fahrplan')}
            ausstattung={surface?.ausstattung ?? null}
          />
        )}
        {/* Das frühere `prognose`: VoltPilot-interne Modellqualität - seit S7 (§6.8) ohne eigenen
            Reiter, nur noch über den Technik-Block erreicht; der Inhalt bleibt hinter demselben
            Tor wie zuvor (jetzt mit dem Schalter „Technik"). */}
        {sub === 'prognosemodelle' && technischeSicht && (
          <PrognosePage sites={[site]} selectedSite={site.id} onSelectSite={() => {}} embedded />
        )}
      {/* Der Aufbau zeigt die Boxen aus der Geräteliste, die die Schale ohnehin
          hält und frisch hält. Ihre Bezugszeit reist mit: der Zustand einer Box
          altert gegen die Server-Antwort, nie gegen eine weiterlaufende Uhr
          (`liveness.ts`). vp-anlage-konzept-n1 Scheibe S3 (E1 = A): „Aufbau" und
          „Einstellungen" waren die letzten zwei Reiter dieses Bereichs - jetzt
          EINE Seite, der Baum gefolgt von `TechnikSection` (fünf Angaben, dann
          der Rest der früheren Einstellungen unverändert darunter). Die Route
          bleibt `modell`; `technik` leitet seit dieser Scheibe hierher um
          (`LEGACY_SUBS`). §6.12 (Review 1, Punkt 5): am Rechner Baum links,
          Angaben rechts - `TechnikSection` trägt seinen eigenen Wurzel-Knoten
          mit `display: contents` (Einstellungen.css), seine Angaben-Box und
          sein Rest bubbeln dadurch als eigene Kinder in DIESES Raster. */}
        {sub === 'modell' && (
          <div className="vp-anlage-modell-raster">
            <AufbauSection
              site={site}
              sites={sites}
              devices={devices}
              devicesFetchedAt={devicesFetchedAt}
              onReload={onReload}
              aufAnlageSeite
              mehrfachGesperrt={mehrfachGesperrtModell}
              ausstattung={surface?.ausstattung ?? null}
            />
            <TechnikSection
              site={site}
              devices={devices}
              sites={sites}
              onReload={onReload}
              onSiteSaved={(updated) => onReload(updated.id)}
              onSiteDeleted={onBack}
              mehrfachGesperrt={mehrfachGesperrtModell}
            />
          </div>
        )}
        {/* Die BOX ist ein TOR, kein Gerät (E3) - eigene Adresse, eigene
            Gattung. Die Referenz ist optional: eine Anlage hat genau EINE Box,
            die Fläche löst sie selbst auf. */}
        {sub === 'box' && (
          <BoxSeiteSection
            site={site}
            boxRef={geraet?.ref ?? null}
            devices={devices}
            devicesFetchedAt={devicesFetchedAt}
            onDeviceRemoved={() => {
              onOpenSub('modell');
              onReload(site.id);
            }}
          />
        )}
        {sub === 'direktvermarktung' && <DirektvermarktungSection site={site} />}
        {sub === 'geraet' && geraet && (
          <GeraetSeiteSection
            site={site}
            boxRef={geraet.ref}
            geraetId={geraet.geraetId}
            devices={devices}
            devicesFetchedAt={devicesFetchedAt}
            onReload={onReload}
          />
        )}
        {sub === 'lastspitzen' && (
          <LastspitzenSection site={site} meidenAn={surface ? hasMode(surface.modes, 'atypische-netznutzung') : null} />
        )}
        {sub === 'ladevorgaenge' && !ladevorgaengeUmleiten && (
          <LadevorgaengeSection site={site} devices={devices} />
        )}
        {ladevorgaengeUmleiten && (
          <p className="vp-muted">
            Das Laden steht jetzt in der{' '}
            <a href={hashForRoute(anlageRoute(site.id, 'laden'))}>Steuerung › Laden</a>.
          </p>
        )}
        {/* Die BEFEHLE-Seite gehört einer KOMPONENTE - sie kommt als
            Hash-Parameter, damit jedes Lesezeichen dieselbe wieder öffnet. */}
        {sub === 'befehle' && (
          <BefehleSection
            site={site}
            entityId={parseBefehleKomponente(window.location.hash)}
            geraetRef={parseBefehleGeraet(window.location.hash)}
          />
        )}
        {sub === 'logik' && <LogikSection site={site} onOpenSub={onOpenSub} />}
        {STEUERUNG_SUBS.has(sub) && nurMessen(surface?.ausstattung) && (
          <p className="vp-muted" data-testid="nur-messen-hinweis">
            Diese Anlage misst nur - es gibt hier nichts zu steuern. Ihren Verlauf finden Sie unter{' '}
            <a href={hashForRoute(anlageRoute(site.id, 'messwerte'))}>Verlauf</a>; was sich zubuchen lässt, steht unter{' '}
            <a href="#/einstellungen">Ihr Paket in den Einstellungen</a>.
          </p>
        )}
        {STEUERUNG_SUBS.has(sub) && !nurMessen(surface?.ausstattung) && (
          <SteuerungSection
            site={site}
            ausstattung={surface?.ausstattung ?? null}
            reiter={sub as 'steuerung' | 'laden' | 'regeln'}
            tabs={tabs}
            onOpenSub={onOpenSub}
            devices={devices}
          />
        )}
      </LazyBoundary>
    </>
  );
}

/**
 * THE Anlagen-Seite: one scrollable story per Anlage (captain mockup order) -
 * Kopf (name, status dot, one German sentence, badges), Geld (the measured
 * EarningsHero, site-scoped), Jetzt (energy flow + link into the live depth),
 * Fahrplan (mini preview + one derived German sentence + today's planned
 * saving), Technik (Wechselrichter/Speicher/Register/Standort - everything
 * that used to live on Standorte/Geräte), and Mehr (Historie & Erlöse,
 * Wetter). All wording derivation is pure (fleet.ts / schedule.ts).
 */
/** Die Einheiten ohne Soll und ohne Bereitschaft zur Vermarktung: beides gehört zur Steuerung. */
function ohneSoll(lage: ErzeugerLage): ErzeugerLage {
  return { ...lage, einheiten: lage.einheiten.map((e) => ({ ...e, sollKw: null, dvBereit: null, dvAktiv: null, gruende: [] })) };
}

/** `/overview` samt dem Zeitpunkt des Aufrufs (für den Rollen-Abruf der Anlagen-Seite, `rollenAbrufRef`). */
function overviewHolen() {
  const gesendet = Date.now();
  return api.overview().then((o) => ({ o, gesendet }));
}

export function AnlageSeite({
  site,
  sites,
  devices,
  onReload,
  onOpenSub,
  onHealthFacts,
  misstHier = false,
  standortId = null,
  betriebsart,
  ladepunktAnzahl,
}: AnlagenPageProps & {
  site: Site;
  onOpenSub: (sub: AnlagenSub) => void;
  /**
   * ⚠ Seit E3 UNGENUTZT: der Pfad in der Kopfzeile ist der Rückweg zur
   * Flotten-Ebene. Der Prop bleibt, damit die zwei Aufrufer (Anlagen-Seite,
   * Übersicht) unverändert bleiben — und als Andockpunkt, falls die Fläche
   * je wieder einen eigenen Rückweg braucht.
   */
  onBackToList?: (() => void) | null;
}) {
  const [overview, setOverview] = useTaktZustand<Overview | null>(null);
  const [overviewFailed, setOverviewFailed] = useState(false);
  const [ausfall, setAusfall] = useState<StandortAusfall | null>(null);
  // Das GEMESSENE Geld dieser Anlage. Seit dem Perf-Audit (vp-portal-perf-a4,
  // B2) vom anlagen-scharfen `/sites/{id}/earnings` (3 Queries, ~0,42 s) statt
  // vom mandantenweiten `/earnings` (8 Queries, 1,8 s bei range=year) mit
  // Client-Filter - der Flotten-Endpunkt bleibt der Portfolio-Seite.
  const [siteEarnings, setSiteEarnings] = useState<SiteEarnings | null>(null);
  // Die Prüfung der Hochlastzeiten; `null` (auch bei einem Ladefehler) lässt die Kachel „Lastspitze“ wie ohne sie.
  const [hochlast, setHochlast] = useState<{ siteId: string; p: Pruefung } | null>(null);
  // Die Grenze von „Hochlastzeiten meiden“: `b === null`, wenn keine gilt; `b === undefined`, wenn nie eine Antwort kam.
  const [meiden, setMeiden] = useState<{ siteId: string; b: HochlastBetrieb | null | undefined } | null>(null);
  const hochlastFristen = useHochlastFristen(site.id);
  const [hochlastOffen, setHochlastOffen] = useState<string | null>(null);
  // The period tabs govern the whole page (captain 2026-07-07). `at` is the
  // selected instance (a month tapped in the strip); null = the current period.
  // Die Voreinstellung ist „Heute" und steht an EINER Stelle (`anlage.ts`);
  // eine getroffene Wahl gewinnt danach wie bisher (Captain 2026-07-30).
  const [range, setRange] = useState<EarningsRange>(DEFAULT_EARNINGS_RANGE);
  const [at, setAt] = useState<string | null>(null);
  const [nextHourTempC, setNextHourTempC] = useState<number | null>(null);
  const [weatherWhyText, setWeatherWhyText] = useState<string | null>(null);
  const [wetterPunkte, setWetterPunkte] = useState<WeatherPoint[] | null>(null);
  // Die Kachel „Prognose" (Konzept vp-prognosen-konzept, Bericht §7): ersetzt
  // „Sonne" und braucht darum dieselbe Prognose wie die Kundenseite, nicht
  // mehr den Fahrplan-Plan - sie führt dann auch ohne Fahrplan und ohne PV.
  const [prognoseKachelDaten, setPrognoseKachelDaten] = useState<ForecastResponse | null>(null);
  const [controlStatus, setControlStatus] = useTaktZustand<ControlStatus | null>(null);
  // Die Abregel-Wahrheit (PR 3): setzt die Anlage eine geplante Drosselung
  // wirklich um? Eigener Abruf (der Herzschlag-Block kommt unabhängig vom
  // Rücklese-Block), fail-soft - null = kein Beleg = Plan-Wortlaut.
  const [curtailStatus, setCurtailStatus] = useTaktZustand<CurtailmentStatus | null>(null);
  // Direktvermarktung (Konzept vp-direktvermarktung-konzept d2 §7.3): fail-soft, null = kein
  // Anschluss oder älteres Backend - dann bleibt der Zustand/das Abzeichen wie bisher.
  const [dvStatus, setDvStatus] = useState<DirektvermarktungStatus | null>(null);
  // Erzeugeranlage an einer Anlagensteuerung (EZ-8): das Bild der Steuerung - fail-soft, null = keine
  // Anlagensteuerung oder älteres Backend; dann bleibt das Cockpit wie bisher.
  const [erzeugerJetzt, setErzeugerJetzt] = useTaktZustand<ErzeugerJetzt | null>(null);
  // Die Ableitung (`erzeuger.ts`) ist ein eigenes Stück: sie lädt erst, wenn die Anlage eine
  // Anlagensteuerung hat - das erste Bild jeder anderen Anlage trägt sie nicht (Einstiegs-Budget).
  const [erzModul, setErzModul] = useState<typeof import('../erzeuger') | null>(null);
  useEffect(() => {
    if (!erzeugerJetzt || erzModul) return undefined;
    let aktiv = true;
    import('../erzeuger').then(
      (m) => {
        if (aktiv) setErzModul(m);
      },
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, [erzeugerJetzt, erzModul]);
  // UEMS EZ-16: der Programmstand der Anlagensteuerung - einmal je Steuerung, nicht im Takt (er wechselt nur
  // mit einem neuen SPS-Programm). Fail-soft: ohne ihn steht im Blatt kein Grund „Programm“.
  const erzSteuerungId = erzeugerJetzt?.steuerung.geraetId ?? null;
  const [erzProgrammstand, setErzProgrammstand] = useState<Programmstand | null>(null);
  // GE-3: die Entität der Steuerung — die Seiten ihrer Einheiten heißen `as-<Entität>~te-<n>`.
  const [erzEntity, setErzEntity] = useState<string | null>(null);
  useEffect(() => {
    setErzProgrammstand(null);
    setErzEntity(null);
    if (!erzSteuerungId) return undefined;
    let aktiv = true;
    api.anlagensteuerungen(site.id).then(
      (l) => {
        const s = l?.steuerungen.find((x) => x.geraet_id === erzSteuerungId);
        if (aktiv) setErzProgrammstand(s?.programmstand ?? null);
        if (aktiv) setErzEntity(s?.entity_id ?? null);
      },
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, [site.id, erzSteuerungId]);
  // „Wer hat heute geregelt?“ (EZ-9): die heutigen Vorgaben vom Server (EZ-7) statt der Zustandswechsel im Portal -
  // im Listentakt, über das Erzeuger-Stück (nur Anlagen mit Anlagensteuerung laden es).
  const [erzHeute, setErzHeute] = useState<ErzeugerVorgabenHeute | null>(null);
  useEffect(() => {
    setErzHeute(null);
    return erzSteuerungId && erzModul ? erzModul.heuteAbonnieren(site.id, setErzHeute, LIST_POLL_MS) : undefined;
  }, [site.id, erzSteuerungId, erzModul]);
  // „Leistung begrenzen“: die Grenze aus dem Portal steht im Satz, in der Steuerzeile und im Tagesband. Die Steuerung
  // meldet sie nicht als eigene Quelle. Ein älteres Backend hat die Route nicht - dann bleibt das Cockpit wie bisher.
  const { lg: erzGrenze, neuLaden: ladeErzGrenze, setze: setzeErzGrenze } = useLeistungsgrenze(erzSteuerungId ? site.id : null, erzSteuerungId);
  const erzHandGeregelt = (erzHeute?.je_urheber.find((u) => u.urheber === 'hand')?.anzahl ?? 0) > 0;
  const erzHandDa = erzGrenze?.grenze != null || erzHandGeregelt;
  const [handModul, setHandModul] = useState<typeof import('../erzeugerVonHand') | null>(null);
  const [handVorgaben, setHandVorgaben] = useState<ErzeugerVorgabe[]>([]);
  useEffect(() => {
    if (!erzHandDa || handModul) return undefined;
    let aktiv = true;
    import('../erzeugerVonHand').then(
      (m) => {
        if (aktiv) setHandModul(m);
      },
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, [erzHandDa, handModul]);
  // Mit jeder neuen, geänderten oder beendeten Grenze gleich noch einmal, sonst im Listentakt.
  const erzGrenzeId = erzGrenze?.grenze?.id ?? null;
  useEffect(() => {
    if (!erzHandDa || !handModul) {
      setHandVorgaben([]);
      return undefined;
    }
    return handModul.handVorgabenAbonnieren(site.id, setHandVorgaben, LIST_POLL_MS);
  }, [site.id, erzHandDa, handModul, erzGrenzeId]);
  // Die Ladepunkte (Lastmanagement Stufe 3) - fail-soft wie jeder additive
  // Abruf hier: ein älteres Backend kennt die Route nicht, dann gibt es die
  // Kachel schlicht nicht.
  const [charging, setCharging] = useTaktZustand<SiteCharging | null>(null);
  const [plan, setPlan] = useTaktZustand<SchedulePlan | null>(null);
  const [planLoading, setPlanLoading] = useState(true);
  const [planFailed, setPlanFailed] = useState(false);
  // M3: today's Historie totals feed the Eigenverbrauchs-Block (Autarkie /
  // PV-Nutzung); since v3 M2 they ALSO feed the cockpit hero's rings and the
  // Haus/Netz widgets, so the projection path fetches them once for all of it.
  const [dayTotals, setDayTotals] = useTaktZustand<HistoryTotals | null>(null);
  // Der ganze Tagesverlauf (Viertelstunden) für die Tagesleiste der Bühne.
  const [dayHistory, setDayHistory] = useTaktZustand<History | null>(null);
  // v3.2 M1: the hero rings (Autarkie / Eigenverbrauch) follow the SELECTED
  // period tab, so they read range-scoped Historie totals (day/month/year) -
  // distinct from `dayTotals`, which stays "today" for the widget grid. The
  // energy flow stays live regardless. null while loading / for "Gesamt".
  // v3.2 M2: the SAME range-scoped Historie also feeds the rich widget-detail
  // modal's Verlauf chart (one fetch, buckets + totals), so we keep the whole
  // `History` and derive the totals from it.
  const [rangeHistory, setRangeHistory] = useTaktZustand<History | null>(null);
  const rangeTotals: HistoryTotals | null = rangeHistory?.totals ?? null;
  // The site's measurement points (primary inverter + configured sources), so
  // the hero can explain a multi-inverter site's composite PV (#524).
  // Fail-soft: an older backend simply yields no breakdown.
  const [sources, setSources] = useState<SiteSource[] | null>(null);
  // Der Cockpit-Verbraucherstreifen (§14.10): steuerbare Verbraucher + ihr
  // Live-Zustand, fail-soft geladen. Ohne Verbraucher / auf einem älteren
  // Backend bleibt es null und das Cockpit ist byte-identisch zu vorher.
  // Der ROHE Zustand steuerbarer Verbraucher: der Streifen verdichtet ihn zu
  // seiner eigenen Sicht, die Verbrauchs-Aufschlüsselung braucht ihn je Gerät
  // (ein Gerät ohne Messung hat NUR diesen Zustand).
  const [consumerStatus, setConsumerStatus] = useState<ConsumerRuntimeStatus[] | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Die Uhr der Seite (Frische, Alter, Satz): sie geht im Live-Takt MIT der Übersicht weiter (`useTaktUhr`).
  const { now, taktBeginn, taktEnde } = useTaktUhr(TICK_MS);
  // Aufwach-Signal: die drei BEDINGTEN Lade-Effekte unten holen beim Betreten
  // sofort und hängen sonst nur an einem Intervall - das ein verdeckter Tab
  // drosselt oder einfriert. `wake` in ihrer Abhängigkeitsliste lässt sie beim
  // Zurückkommen (auch aus dem bfcache) erneut laufen, ihre Bedingungen und
  // Abbruch-Wächter bleiben unangetastet (`useWake.ts`).
  const wake = useWake();
  // Mobil-Umbau Stufe 2: unterhalb der Telefon-Grenze rendert das Cockpit eine
  // eigene KOMPOSITION (Konzept `data/vp-mobile-views-x1`, Sektion „Cockpit").
  // Ohne `matchMedia` (jsdom/SSR) ist das `false` — also die Bühne, unverändert.
  const isPhone = useIsPhone();
  // Der Auslöser der Sticky-Kopfzahl: sie erscheint erst, wenn die Geld-Karte
  // nach oben aus dem Bild gescrollt ist.
  const [moneyRef, scrolledPastMoney] = useScrolledPast<HTMLDivElement>(isPhone);

  // Start the layout inputs before secondary reads can occupy the available
  // browser connections. The loading gate below still waits for real facts.
  // AE1/AE7: the compact "Jetzt gerade" flow becomes the adaptive N-node
  // diagram once the site has a renderable topology; otherwise the cockpit
  // falls back to the plain `EnergyFlow` (`CockpitHero` decides internally).
  // `reloadKey` doubles as the retry key: bumping it (an "Erneut versuchen"
  // click) forces a fresh fetch of the SAME site.
  const adaptiveLive = useAdaptiveLive(site.id, reloadKey);

  // M3 (#531): the cockpit is the PROJECTION of the Anlage — a deterministic
  // module stack derived from the ACTIVE MODES (M0 `surface.ts`). `blocks`/
  // `modes` come straight from the read-model - `cockpitBlocks` already
  // returns `[]` for a site without entities, so there is no separate
  // "projected ? … : []" ternary any more.
  const {
    surface,
    entities: siteEntityPins,
    loading: surfaceLoading,
    failed: surfaceFailed,
  } = useAnlageSurface(site, reloadKey);

  // Wann ging der Übersichts-Abruf hinaus, dessen Antwort gerade gilt? Der Rollen-Abruf vergleicht seine
  // eigene Sendezeit damit (unten bei `rollenAbrufRef`). Gestempelt beim AUFRUF: teilt der Aufruf eine schon
  // laufende Anfrage, liegt der Stempel etwas zu spät - dann holt der Rollen-Abruf eher einmal zu oft als zu selten.
  const overviewGesendetRef = useRef(0);

  // Status + live snapshot: the site's overview row (device health + newest
  // sample) - the same source the fleet cards render from.
  useEffect(() => {
    let active = true;
    overviewHolen().then(
      ({ o, gesendet }) => {
        if (!active) return;
        overviewGesendetRef.current = gesendet;
        setOverview(o);
        setOverviewFailed(false);
      },
      () => {
        if (active) setOverviewFailed(true);
      },
    );
    return () => {
      active = false;
    };
    // `sites` identity changes on explicit App reloads (device claimed, site
    // edited), keeping a fresh claim's status current without the 30 s poll.
  }, [site.id, sites, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!standortId) {
      setAusfall(null);
      return () => { active = false; };
    }
    api.standortAusfall(standortId).then(
      (a) => { if (active) setAusfall(a); },
      () => { if (active) setAusfall(null); },
    );
    return () => { active = false; };
  }, [standortId, site.id, reloadKey]);

  // The measured money numbers - site-scoped (B2). Refetched when the period
  // (range/at) changes; the page keeps the previous numbers until the new ones
  // arrive (no flash). Fail-soft: an older backend / a 404 leaves the last
  // value.
  useEffect(() => {
    let active = true;
    api.siteEarnings(site.id, range, at).then(
      (e) => {
        if (active) setSiteEarnings(e);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey, range, at]);

  useEffect(() => {
    let active = true;
    hochlastzeitenApi.pruefung(site.id).then(
      (p) => {
        if (active) setHochlast({ siteId: site.id, p });
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  // Jede Minute neu: Viertelstunde, laufendes Fenster und höchster Wert ändern sich ohne Zutun.
  useEffect(() => {
    let active = true;
    const laden = () =>
      hochlastzeitenApi.betrieb(site.id).then(
        (b) => {
          if (active) setMeiden({ siteId: site.id, b: b ?? null });
        },
        // Ein ausgefallener Takt lässt die letzte Antwort stehen.
        () => {
          if (active) setMeiden((alt) => (alt?.siteId === site.id ? alt : { siteId: site.id, b: undefined }));
        },
      );
    void laden();
    const takt = window.setInterval(() => void laden(), 60_000);
    return () => {
      active = false;
      window.clearInterval(takt);
    };
  }, [site.id, reloadKey]);

  // Inverter-control confirmation for the calm "Steuerung" strip, loaded
  // silently (null while none has arrived yet or on any failure).
  useEffect(() => {
    let active = true;
    api.controlStatus(site.id).then(
      (c) => {
        if (active) setControlStatus(c);
      },
      () => {
        if (active) setControlStatus(null);
      },
    );
    api.curtailmentStatus(site.id).then(
      (c) => {
        if (active) setCurtailStatus(c);
      },
      () => {
        if (active) setCurtailStatus(null);
      },
    );
    api.erzeugerJetzt(site.id).then(
      (e) => {
        if (active) setErzeugerJetzt(e);
      },
      () => {
        if (active) setErzeugerJetzt(null);
      },
    );
    api.siteChargers(site.id).then(
      (c) => {
        if (active) setCharging(c);
      },
      () => {
        if (active) setCharging(null);
      },
    );
    api.direktvermarktung(site.id).then(
      (d) => {
        if (active) setDvStatus(d);
      },
      () => {
        if (active) setDvStatus(null);
      },
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  // The PV breakdown's measurement points, loaded silently (#524).
  useEffect(() => {
    let active = true;
    api.siteSources(site.id).then(
      (s) => {
        if (active) setSources(s);
      },
      () => {
        if (active) setSources(null);
      },
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  // The cockpit consumer strip (§14.10): controllable consumers + their live
  // state. Fail-soft - an older backend / a site without consumers yields null,
  // and the strip renders nothing (cockpit byte-identical to before).
  useEffect(() => {
    let active = true;
    // Der Zustand je Verbraucher fließt in „Verbrauch im Detail“ der Bühne
    // (Konzept „Cockpit als Tagesfilm“: ein Gerät steht an EINER Stelle).
    consumersApi.status(site.id).catch(() => []).then((statuses) => {
      if (!active) return;
      setConsumerStatus(statuses ?? null);
    });
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  // Wetter: the "Mehr" card teaser temp AND the live-zone "why" one-liner
  // (report N3), loaded silently.
  useEffect(() => {
    let active = true;
    api.weather(site.id).then(
      (w) => {
        if (!active) return;
        const idx = nextHourIndex(w.points, Date.now());
        setNextHourTempC(idx >= 0 ? (w.points[idx].temperatureC ?? null) : null);
        setWeatherWhyText(weatherWhy(w.points, new Date()));
        setWetterPunkte(w.points);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  useEffect(() => {
    let active = true;
    api.forecast(site.id).then(
      (f) => {
        if (active) setPrognoseKachelDaten(f);
      },
      () => {
        if (active) setPrognoseKachelDaten(null);
      },
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  // The battery-dispatch plan: drives the promoted Fahrplan band, the
  // Fahrplan-aktiv health item and whether control is expected.
  useEffect(() => {
    let active = true;
    setPlanLoading(true);
    api.schedule(site.id).then(
      (p) => {
        if (!active) return;
        setPlan(p);
        setPlanFailed(false);
        setPlanLoading(false);
      },
      () => {
        if (!active) return;
        setPlanFailed(true);
        setPlanLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  // Das laufende Speicher-Ziel steht in der Steuerzeile; es entsteht und endet mit dem Fahrplan-Takt.
  const [eingriffe, setEingriffe] = useTaktZustand<SiteInterventions | null>(null);
  useEffect(() => {
    let active = true;
    setEingriffe(null);
    api.siteInterventions(site.id).then(
      (i) => { if (active) setEingriffe(i); },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  // Freshness tick (5 s) + silent 30 s background poll.
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const atRef = useRef(at);
  atRef.current = at;
  // Eine späte Antwort der ZUVOR gewählten Anlage darf die neue nie
  // überschreiben - der Ersatz für den `active`-Wächter des alten Intervalls.
  const siteIdRef = useRef(site.id);
  siteIdRef.current = site.id;
  // Daten-Takt über `useFreshnessPoll` (holt beim Aufwachen SOFORT nach), Uhr
  // daneben - sonst zeigt das Cockpit dem zurückkehrenden Kunden bis zu 30 s
  // lang die Zahlen von vorhin.
  //
  // ⚠ DREI Takte nach Datenart (Scout `vp-anlagen-cockpit-perf`, Rang 5; Regel in
  // `pollCadence.ts`). LIVE (10 s): was GEMESSEN ist oder die Frische bestimmt -
  // `/overview` trägt `live` (Fluss-Rückfall, Frische-Chip, `liveTs` für die
  // Rollen), die Steuerungs-Rückmeldung, der Erzeuger-Stand, die Ladepunkte.
  // LISTE (30 s): `/schedule` (der Plan, den der Optimierer alle 15 Minuten neu
  // schreibt, nach einer Änderung auch früher). ERLÖSE (5 min): `/earnings`
  // (Zeitraum-Summen aus 15-Minuten-Rollups, die teuerste Lese-Abfrage).
  useFreshnessPoll(() => {
    api.schedule(site.id).then(
      (p) => setPlan(p),
      () => {},
    );
    api.siteInterventions(site.id).then(
      (i) => setEingriffe(i),
      () => {},
    );
  }, LIST_POLL_MS);
  // ERLÖSE (5 min, `ERLOES_POLL_MS`): dieselben 15-Minuten-Rollups, aber ohne Neuplanung dazwischen - ein
  // Zeitraum-Wechsel fragt ohnehin sofort (Effekt oben).
  useFreshnessPoll(() => {
    api.siteEarnings(site.id, rangeRef.current, atRef.current).then(
      (e) => setSiteEarnings(e),
      () => {},
    );
  }, ERLOES_POLL_MS);
  useFreshnessPoll(() => {
    // Die Live-Zeit der Übersicht trägt Frische-Chip, Satz und Alter: die Uhr geht mit ihr weiter, in derselben
    // Übergabe (`useTaktUhr`), nicht schon eine Antwortzeit davor.
    taktBeginn();
    overviewHolen().then(
      ({ o, gesendet }) => {
        overviewGesendetRef.current = gesendet;
        taktEnde();
        setOverview(o);
      },
      taktEnde,
    );
    api.controlStatus(site.id).then(
      (c) => setControlStatus(c),
      () => {},
    );
    api.curtailmentStatus(site.id).then(
      (c) => setCurtailStatus(c),
      () => {},
    );
    // ⚠ Die Ladepunkte gehören in DENSELBEN Takt wie der Hausverbrauch: ohne
    // ihn stand die Wallbox auf dem Stand beim Öffnen der Seite, und eine
    // danach gestartete Ladung landete ganz im „übrigen Haushalt", bis die
    // Seite neu geladen wurde. Ein Fehler behält den letzten Stand.
    const id = site.id;
    // Das Bild der Anlagensteuerung (EZ-8): ein Fehler behält den letzten Stand - sein Alter sagt dann selbst, dass er veraltet.
    api.erzeugerJetzt(id).then(
      (e) => id === siteIdRef.current && setErzeugerJetzt(e),
      () => {},
    );
    api.siteChargers(id).then(
      (c) => id === siteIdRef.current && setCharging(c),
      () => {},
    );
  }, LIVE_POLL_MS);

  const ovSite = overview?.sites.find((x) => x.id === site.id) ?? null;
  // Die EINE Lage der Anlage (`lage.ts`): Streifen, Chip, Satz, Zustand und Kacheln lesen sie, niemand urteilt hier mit
  // der Uhr. Bis der eigene Abruf da ist, gilt die der Übersichts-Zeile.
  const lageZugang = useLage();
  const lage = lageZugang.bild ?? lageBild(ovSite?.lage);
  const verlauf = verlaufStand(lage);
  // Von wann die Werte von „jetzt“ sind; sind die gespeicherten alt, springt der Herzschlag der Box ein.
  const moment = liveMoment(ovSite?.live?.ts, lage, now);
  const sentence = ovSite ? composeSiteSentence(ovSite, now, lage) : null;
  const fresh = ovSite ? siteLiveFresh(ovSite, now) : false;
  const blocks = surface?.cockpitBlocks ?? [];
  // Die Staffel des ersten Bildes (Bewegungs-Programm P4). Sie fährt auf der
  // Erinnerung von P6 (`src/staffel.ts`): dieselbe Klasse, dieselbe Regel
  // „einmal je Sitzung" — der Stapel stellt sich beim ersten Mal vor und
  // steht bei jeder Rückkehr still.
  const staffel = useStaffel('cockpit-stapel');
  const modes = surface?.modes ?? [];
  const lead = leadBlock(blocks);
  const isPeakLead = hasBlock(blocks, 'peak-band');

  // Der DREIWERTIGE Render-Entscheid (Captain-Nachtrag 06.08.2026, `cockpit.ts`
  // `anlageDecision`): SOLANGE die Entscheidungs-Eingaben laufen — `/entities`,
  // `/topology` UND die Übersichts-Zeile (die `setupPathActive` unten braucht,
  // um „noch nie Daten geliefert" von „noch nicht geladen" zu unterscheiden) —
  // wird KEIN Layout gewählt. Das ist der eigentliche Fix des „erst zeigt das
  // Portal die alte Ansicht"-Defekts: die frühere Weiche entschied, BEVOR ihre
  // Eingaben geladen waren.
  const overviewPending = overview == null && !overviewFailed;
  // ⚠ Erstbild nicht an `/overview` hängen (Scout `vp-anlagen-cockpit-perf`, Rang 4a): die Übersichts-Zeile
  // entscheidet NUR über eine Frage - „noch nie Daten geliefert“ (Einrichtungspfad) oder „noch nicht
  // geladen“ (`setupPathActive`, Tor 2-4). Hat die Anlage Komponenten oder Modi, ist der Einrichtungspfad
  // ausgeschlossen, bevor die Zeile gelesen wird; dann steht der Stapel schon mit den Stammdaten
  // (`/entities`, `/topology`, 20-60 ms), und nur die Teile, die die Zeile selbst trägt (Fluss, Zustand,
  // Frische-Chip), laden mit Platzhaltern in Zielgröße nach. `/overview` ist der teuerste Aufruf der Landung
  // (300-1.000 ms nach vier Monaten) und hielt bis hierher den Boot-Vorhang. Eine Anlage OHNE Komponenten
  // und Modi (neu, leer, nicht zugeordnet) wartet unverändert auf die Zeile: nur sie kann der Einrichtungspfad
  // sein, und eine falsche erste Fassung wäre genau der Defekt, den diese Weiche abschafft.
  const einrichtungMoeglich = surface?.base.hasEntities === false && modes.length === 0;
  const decisionLoading = surfaceLoading || adaptiveLive.loading || (overviewPending && einrichtungMoeglich);
  const decisionFailed = surfaceFailed || adaptiveLive.failed || overviewFailed;
  const [decisionTimedOut, setDecisionTimedOut] = useState(false);
  // „Kein Dauer-Spinner“: die Frist gilt weiter auch für `/overview`, obwohl die Entscheidung nicht mehr auf sie
  // wartet (Rang 4a) - eine Antwort, die nie kommt, wird wie bisher zum ehrlichen Fehler mit „Erneut versuchen“.
  const decisionWartet = decisionLoading || overviewPending;
  useEffect(() => {
    if (!decisionWartet) {
      setDecisionTimedOut(false);
      return undefined;
    }
    const timer = setTimeout(() => setDecisionTimedOut(true), ANLAGE_DECISION_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [decisionWartet, site.id, reloadKey]);
  const decision = anlageDecision({
    loading: decisionLoading,
    failed: decisionFailed,
    timedOut: decisionTimedOut,
    hasEntities: surface?.base.hasEntities,
    adaptive: adaptiveLive.adaptive,
  });
  const decided = decision === 'stack' || decision === 'unassigned';

  // Boot-Cover (erster Start): sobald die Anlage einen terminalen Zustand hat
  // (nicht mehr `pending`), ist ihr erstes ECHTES Bild da - der Marken-Lader
  // der Schale blendet dann aus. `ReportFirstPaint` ist ausserhalb der Schale
  // ein No-op.
  useReportFirstPaint(decision !== 'pending');

  // M5 (#533): die Ausprägung "Neu / leer" — das Cockpit IST der
  // Einrichtungspfad. Die Weiche ist bewusst eng (siehe `setupPath.ts`): eine
  // bereits messende Anlage ohne v2-Entitäten bekommt NICHT den Einrichtungspfad
  // (siehe den „nicht zugeordnet"-Endzustand unten) — nur eine Anlage, die noch
  // nie Messdaten geliefert hat. `pinned` hält ihn stehen, während der Kunde
  // mitten in der Kette steht (nach einer Übernahme), damit die Seite nicht
  // unter ihm wegspringt. Ausgewertet erst, sobald wirklich ENTSCHIEDEN ist -
  // während `decision === 'pending'` bräuchte sie eine Übersichts-Zeile, die es
  // noch gar nicht gibt.
  const [setupPinned, setSetupPinned] = useState(false);
  const showSetup =
    decided &&
    (setupPinned ||
      setupPathActive({
        hasEntities: surface?.base.hasEntities,
        modeCount: surface?.modes.length ?? 0,
        statusLoaded: ovSite != null,
        lastSeenAt: ovSite?.lastSeenAt ?? null,
        hasLiveSample: ovSite?.live != null,
      }));
  // Der Modul-Stapel selbst rendert nur, wenn ENTSCHIEDEN, nicht der
  // Einrichtungspfad, UND `projectionActive` (in `decision` verrechnet) wirklich
  // zutrifft - sonst ist es der ehrliche „nicht zugeordnet"-Endzustand.
  const showStack = decided && !showSetup && decision === 'stack';
  // Anlage-Flow a1: die einmalige Karte „Ihre Anlage ist live“ (D7) steht, sobald die neue Anlage Werte
  // zeigt; „Wo steht …?“ (D9), solange ihr Standort keine Adresse hat. Beide über dem Cockpit, nie an seiner Stelle.
  const ersteWerteSteht = ersteWerteOffen(site.id) && (ovSite?.live != null || ovSite?.lastSeenAt != null);
  const ortOhneAdresse = ovSite?.standort?.adresseFehlt === true ? ovSite.standort : null;

  // B1 · Welle 3 startet MIT Welle 2 (Perf-Review `vp-cockpit-perf-p7` §3).
  // `/history` und `/telemetry` hingen an `showStack`/`isPeakLead` und damit
  // daran, dass `/entities` + `/topology` geantwortet haben - eine dritte
  // serielle Etappe, gemessen ~0,5 s bei Prod-Latenz. Das GESICHT dieser Anlage
  // aus der Tab-Sitzung laesst sie optimistisch sofort starten; faellt die
  // Entscheidung anders aus, verwerfen die Effekte ihr Ergebnis in ihrem
  // bestehenden `else`-Zweig. Es wandert NUR der Startzeitpunkt - gerendert
  // wird weiterhin ausschliesslich nach `showStack`/`isPeakLead`, und
  // `decision === 'pending'` zeigt unveraendert `AnlagePending`.
  // ⚠ Die Erinnerung wird je Anlage GENAU EINMAL gelesen, und zwar in der
  // RENDER-Phase (Reacts „Zustand an geaenderte Props anpassen"-Muster) - nicht
  // in einem Effekt: `AnlageSeite` ist nicht je Anlage gekeyt, ein
  // Anlagen-Wechsel montiert also nicht neu, und ein Effekt liefe erst NACH dem
  // ersten Render der neuen Anlage - genau in dem er spekulieren muesste. Nach
  // dem Lesen bleibt sie stehen, damit das `rememberFace` weiter unten die
  // laufende Spekulation nicht mitten im Boot umwirft.
  const [guess, setGuess] = useState(() => ({ site: site.id, face: readFace(site.id) }));
  if (guess.site !== site.id) setGuess({ site: site.id, face: readFace(site.id) });
  useEffect(() => {
    if (!decided) return;
    rememberFace(site.id, { stack: showStack, peak: isPeakLead });
  }, [site.id, decided, showStack, isPeakLead]);
  /** Das Gate der Historie-Abrufe: echte Entscheidung, sonst die Erinnerung. */
  const fetchStack = fetchGate(showStack, decided, guess.face?.stack);
  // M3: the Eigenverbrauchs-Block's Autarkie / PV-Nutzung come from the EXISTING
  // Historie totals of today (server-computed) - fetched ONLY while the stack
  // truly renders, so neither the setup nor the "nicht zugeordnet" end state
  // pays for it. A failure leaves the numbers null and the block simply omits
  // those tiles (never a fake 0 %).
  // Beim Standard-Zeitraum „Heute" (ohne getippten Vormonat) fragt dieser
  // Abruf ZEICHENGLEICH dasselbe wie der Zeitraum-Abruf darunter - es war zwei
  // Mal dieselbe Anfrage samt zweitem 30-s-Takt. Dann wird er ausgelassen und
  // der Wert kommt aus `rangeHistory`; die Aussage ist identisch, weil es
  // dieselbe Antwort ist.
  const dayIsRange = range === 'day' && at == null;
  /** Die Tages-Summen: eigener Abruf - oder die des Zeitraums, wenn er GENAU
   *  derselbe ist. Nie ein anderer Wert, nur eine Anfrage weniger. */
  const dayTotalsEffective: HistoryTotals | null = dayIsRange ? rangeTotals : dayTotals;
  const dayTotalsLoadRef = useRef<() => void>(() => {});
  dayTotalsLoadRef.current = () => {
    if (!fetchStack || dayIsRange) return;
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
    const id = site.id;
    api.history(id, 'day', today).then(
      (h) => {
        if (id !== siteIdRef.current) return;
        setDayTotals(h.totals);
        setDayHistory(h);
      },
      () => {},
    );
  };
  useEffect(() => {
    if (!fetchStack || dayIsRange) {
      setDayTotals(null);
      setDayHistory(null);
      return;
    }
    dayTotalsLoadRef.current();
  }, [site.id, fetchStack, dayIsRange, reloadKey, wake]);
  // LIST: eine Tages-SUMME aus den Viertelstunden-Rollups - sie bewegt sich
  // nicht sekündlich, ein Live-Takt fragte dreimal nach derselben Zahl.
  useFreshnessPoll(
    () => dayTotalsLoadRef.current(),
    LIST_POLL_MS,
    fetchStack && !dayIsRange,
  );

  // v3.2 M1: the hero rings follow the SELECTED period tab. They read
  // range-scoped Historie totals (Tag/Monat/Jahr) so "Autarkie · Monat" is
  // genuinely the month's autarky, not today's. The `at` selects a past month
  // (MonthStrip) exactly like the earnings fetch. "Gesamt" (`all`) has no
  // all-time Historie endpoint -> no fetch -> the rings are honestly absent
  // (never a wrong-range value). Fail-soft; the energy flow is untouched.
  const rangeHistoryLoadRef = useRef<() => void>(() => {});
  rangeHistoryLoadRef.current = () => {
    const hRange = historyRangeForCockpit(range);
    if (!fetchStack || hRange == null) return;
    const atForHistory =
      at ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
    const id = site.id;
    api.history(id, hRange, atForHistory).then(
      (h) => id === siteIdRef.current && setRangeHistory(h),
      () => {},
    );
  };
  useEffect(() => {
    if (!fetchStack || historyRangeForCockpit(range) == null) {
      setRangeHistory(null);
      return;
    }
    rangeHistoryLoadRef.current();
  }, [site.id, fetchStack, range, at, reloadKey, wake]);
  // LIST: dasselbe Zeitraum-Aggregat wie darüber, nur für den gewählten Tab.
  useFreshnessPoll(
    () => rangeHistoryLoadRef.current(),
    LIST_POLL_MS,
    fetchStack && historyRangeForCockpit(range) != null,
  );

  // The Peak-Band view: live ¼-h mean vs. the plan's Ziel + the PS-4 numbers.
  // Alerting Scheibe 4: the running ¼-h import mean is now computed on the
  // SERVER (AnlagenflussWerteLeser.netzLastspitzeLaufend, the same value the
  // "Lastspitze droht" Überwachung reads) and arrives on `peakShaving` - the
  // portal no longer derives it from its own telemetry poll (one truth, not two).
  // Null when not the peak lead.
  const hochlastAntwort = meiden?.siteId === site.id ? meiden : null;
  const hochlastBetrieb = hochlastAntwort?.b ?? null;
  // Auch ohne Grenze führt das gewählte Modell: keine Lastspitze, kein Ziel, keine Ersparnis.
  const hochlastGewaehlt = hochlastBetrieb != null || hasMode(modes, 'atypische-netznutzung');
  const fenster = hochlastBetrieb ? laufendesFenster(hochlastBetrieb, now) : null;
  const peakView = isPeakLead && !hochlastGewaehlt
    ? peakBand({
        current: serverQuarterHourMean(siteEarnings?.peakShaving?.currentQuarterMeanKw),
        targetKw: plan?.peakTargetKw ?? null,
        peak: siteEarnings?.peakShaving ?? null,
      })
    : null;

  // Fahrplan-derived flags: whether the plan is current for today (health) and
  // whether the site is controllable (a plan published to a battery device),
  // which keeps the Steuerung strip honest even before the first readback.
  const planSlots = plan?.slots ?? [];
  const hasPlanToday = todaySlots(planSlots, now).length > 0;
  const batteryLinked = plan?.deviceId != null;

  // Flussabgleich (Scout `vp-verkauf-praemisse-s8` §3, Pilsting/Herzogau): eine
  // register-bestätigte, aber anders fließende Order versöhnt Steuerzeile und
  // Flussbild - EINE Ableitung für den Satz der Steuerzeile (control.ts) UND den
  // Speicherknoten-Haken. Entprellt über den Rücklese-Zeitpunkt des Geräts.
  // Steht VOR `controlView`, weil dessen Satz den Befund konsumiert.
  const cockpitSnap = siteSnapshot(ovSite?.live ?? null);
  // Negativ = Einspeisung; die GEMESSENE Größe für den kappen-ehrlichen
  // Fahrplan-Satz (Teil 2 „gemessen").
  const measuredExportKw =
    fresh && cockpitSnap.gridKw != null && cockpitSnap.gridKw < 0 ? -cockpitSnap.gridKw : null;
  const cockpitFlowInput = {
    commandedKw: controlStatus?.commandedKw,
    snapshot: cockpitSnap,
    snapshotFresh: fresh,
    executionMode: controlStatus?.executionMode,
    maxFeedInKw: site.maxFeedInKw,
  };
  const hasFlowConflictCandidate = flowConflictCandidate(cockpitFlowInput) != null;
  const [flowConflictStreak, setFlowConflictStreak] = useState(0);
  const flowCandRef = useRef(hasFlowConflictCandidate);
  flowCandRef.current = hasFlowConflictCandidate;
  const flowConflictObs = controlStatus?.checkedAt ?? null;
  useEffect(() => {
    if (flowConflictObs == null) return;
    setFlowConflictStreak((s) => stepFlowConflict(s, flowCandRef.current));
  }, [flowConflictObs]);
  const cockpitFlow = flowConflict(cockpitFlowInput, flowConflictStreak);
  // Seit wann der Speicher lädt, während das Netz liefert (K8/B2) - null = gerade nicht.
  const ladenBeiBezugSeitRef = useRef<number | null>(null);

  // WHY the current setpoint is what it is: the OPTIMIZER's own recorded reason
  // for the slot being executed (Fahrplan-Warum), never a second explanation
  // logic here. Null outside the horizon or on a plan from before the why-layer
  // - the strip then claims no cause (the idleReason discipline).
  const activePlanSlot = controlReasonSlot(planSlots, now, plan?.slotMinutes ?? 15);
  // Die Abregel-Beleg-Lage gilt NUR für die laufende Viertelstunde und nur,
  // wenn dort abgeregelt werden soll - `curtailTruthForSlot` ist der Filter,
  // sonst behauptete die Karte etwas über eine Stunde, die noch kommt.
  const controlCurtail = curtailTruthForSlot(
    curtailTruth(curtailStatus, now),
    activePlanSlot?.slotRole,
  );
  const planKind =
    site.plantKind === 'direktvermarktung' ? 'direktvermarktung' : 'eigenverbrauch';
  // Teil 4b: warum geht der Solar-Überschuss GERADE ins Netz statt in die
  // Batterie? Overrides the plain slot reason when the slot exports; null
  // otherwise, so the strip falls back to the base reason (Null-Degradation).
  const surplusReason = activePlanSlot
    ? surplusWhy(activePlanSlot, planKind, nextChargeStart(planSlots, now), {
        // Teil 2/3: das Plan-Fenster für die Ladefenster-Ökonomie, die gepflegte
        // Grenze + die gemessene Einspeisung für den kappen-ehrlichen Satz.
        slots: planSlots,
        slotMinutes: plan?.slotMinutes ?? 15,
        maxFeedInKw: site.maxFeedInKw,
        measuredExportKw,
      })
    : null;
  const baseReason = activePlanSlot
    ? // Die LAUF-Fakten reisen mit (Erklärbarkeit Stufe 1): der Ruhe-Grund der
      // Steuerungs-Zeile nennt denselben Treiber wie die Fahrplan-Seite - EIN
      // Generator, EIN Satz, kein zweiter Wortlaut. Erklärbarkeit Stufe 3
      // reicht dazu die Grenzen-Fakten durch (Einspeisegrenze der Anlage + der
      // s0-Block der Box), damit ein Abregel-Slot hier dieselbe Ursache nennt.
      slotWhy(activePlanSlot, planKind, controlCurtail, planSlots, plan, {
        maxFeedInKw: site.maxFeedInKw,
        curtailment: curtailStatus,
      })
    : null;
  const controlReason = surplusReason ?? baseReason;
  // Teil 3: der nächste geplante Einsatz - im Ruhefall als eigene Ausblick-Zeile.
  const controlOutlook = planOutlook(planSlots, now);
  const controlView = controlStrip(
    controlStatus,
    now,
    batteryLinked,
    controlReason,
    controlCurtail,
    controlOutlook,
    surplusReason != null,
    // Die Anlage wurde ausdrücklich OHNE Ladestand eingerichtet - dann ist
    // „VoltPilot prüft das Modell am Prüfstand" die falsche Auskunft.
    controlStatus?.missingReadingChannel === 'soc_pct',
    // Der Flussabgleich: bei „pausiert, fließt aber" ersetzt sein Satz den
    // gesunden - `info` grün (voller Netzanschluss), `warn` bernstein.
    cockpitFlow ? { severity: cockpitFlow.severity, text: cockpitFlow.text } : null,
  );
  // Der EINSPEISEWÄCHTER („Grenzen & Wächter" Stufe 0): eine STEHENDE Aussage
  // über die Anlage - welche Einspeisegrenze gilt, wirkt sie überhaupt, und
  // hält der Wechselrichter selbst eine engere. Bewusst NICHT durch
  // `curtailTruthForSlot` gefiltert (das gilt der laufenden Viertelstunde) und
  // bewusst unabhängig von `controlView`: ein Gerät ohne Batterie-Rücklesung
  // liefert keine Steuerzeile, hält aber sehr wohl eine Grenze - genau die
  // Konstellation, die in Herzogau zwei Untersuchungsrunden gekostet hat.
  const guardView = exportGuardView(curtailStatus, now);

  // Direktvermarktung (§7.3 Stellen 2/5): nur die GENUINE Verbindungsstörung (`boxPartner ===
  // 'bruch'`, Muster der Geräteakte-"Jetzt neu verbinden"-Schaltfläche) wird eine Zeile - das
  // ruhige Begrenzen ist Vertrag, kein Fehler (§7.2 Regel 5), und bekommt hier nie eine.
  const direktvermarktungBildAktuell = dvStatus?.aktuell
    ? direktvermarktungBild(dvStatus.aktuell, dvStatus.stand ?? null, now)
    : null;
  const direktvermarktungGestoert = direktvermarktungBildAktuell?.boxPartner === 'bruch'
    ? direktvermarktungAnzeige(dvStatus!.aktuell, dvStatus!.partner?.name ?? null, dvStatus!.stand ?? null, now).statuszeile
    : null;
  // §7.3 Stelle 1 (Firstmate-Antwort msg 023): ein Chip im Kopf, NUR solange die Anlage eine
  // laufende Direktvermarktung hat (kein Etikett für alle anderen - kein Pixel ändert sich ohne
  // sie). Die FARBE ist EIN Vokabular mit der eigenen Seite (`anzeige`, §7.3/§7.6) - der Chip
  // selbst nennt nur Partner, nicht die ganze Statuszeile (die stünde doppelt).
  const direktvermarktungKopfAnzeige = dvStatus?.aktuell && dvStatus.aktuell.zustand !== 'beendet'
    ? direktvermarktungAnzeige(dvStatus.aktuell, dvStatus.partner?.name ?? null, dvStatus.stand ?? null, now)
    : null;
  // Firstmate-Bildbefund (msg 024, pr2000-bilder-Runde): EIN Name an jeder der drei Stellen, die
  // Kurzform des Katalogs ("luox", nicht "luox energy" wie auf der eigenen Seite - dort steht die
  // volle Statuszeile aus `anzeige()`, hier nur das Etikett). `aktuell.partner` IST diese Kurzform
  // (derselbe Schlüssel wie der Katalog, `partner.json`), nie eine zweite Quelle.
  const direktvermarktungKopfPartner = dvStatus?.aktuell?.partner ?? null;
  // §7.3 Stelle 3 (Firstmate-Antwort msg 023): der Chip am Netz-Knoten, NUR solange die
  // Partner-Grenze wirklich unter 100 % liegt - ruhig (Vertrag, kein Fehler, §7.2 Regel 5), darum
  // ohne weitere Bedingung an den Verbindungszustand.
  const direktvermarktungNetzChip = dvStatus?.stand?.vorgabePct != null && dvStatus.stand.vorgabePct < 100
    ? `begrenzt · ${direktvermarktungKopfPartner ?? 'Direktvermarkter'} ${dvStatus.stand.vorgabePct} %`
    : null;

  // Hat die Anlage einen Speicher? Aus den ROLLEN der Übersichts-Zeile, nie aus der Telemetrie;
  // `null` = noch unbekannt. Ohne Speicher gibt es keine Steuerungs-Aussage am Geld und kein
  // Netzladen-Abzeichen (Konzept `vp-cockpit-privat-konzept`, N1/N3).
  const mitSpeicher = ovSite?.roleCounts ? (ovSite.roleCounts.storage ?? 0) > 0 : null;
  // Konzept Anlagenarten S5 (AK-4 A): ein Fahrplan ist nur zu erwarten, wo die Oberfläche die Fähigkeit
  // `fahrplan` trägt - solange sie lädt, bleibt es unbekannt (null). Die Marktvermarktung trägt sie auch ohne
  // Speicher, der Optimierer plant aber nur Anlagen mit Speicher: dort fehlt nichts. Ein Plan, den es gibt, zählt.
  const planErwartet = surface == null ? null
    : surface.deepViews.includes('fahrplan') && (mitSpeicher !== false || planSlots.length > 0);

  // The Gesundheits-Checklist — rendered on BOTH cockpit paths (the projected
  // one lists it as its "Zustand" card, so a migrated plant has the surface the
  // header badge drills to; before this it existed only on the v1 branch).
  // Wallboxen, die nicht verbunden oder nicht gesteuert sind: je eine Zeile in „Zustand der Anlage“ mit Sprung auf ihre Seite.
  const wallboxBoxRef = (() => {
    const eigene = (devices ?? []).filter((d) => d.siteId === site.id);
    return eigene.length === 1 ? eigene[0].externalRef : null;
  })();
  const wallboxZeilen = wallboxBefunde(charging).map((w) => ({
    id: `wallbox:${w.chargePointId}`,
    name: w.name,
    state: w.state,
    detail: w.detail,
    href: wallboxBoxRef ? geraetSeiteHash(site.id, wallboxBoxRef, chargerGeraetId(w.chargePointId)) : null,
  }));
  const health = healthChecklist({
    deviceCount: ovSite?.deviceCount ?? 0,
    onlineCount: ovSite?.onlineCount ?? 0,
    waitingCount: ovSite?.waitingCount ?? 0,
    hasPlanToday,
    hasAnyPlan: planSlots.length > 0,
    planErwartet,
    controlState: controlView?.state ?? null,
    batteryWithoutDevice: ovSite?.batteryWithoutDevice ?? false,
    batteryLinked,
    geraeteGrenze: guardView?.deviceLimitLine ?? null,
    direktvermarktungGestoert,
    lage: lageAnsage(lage, now),
    wallboxen: wallboxZeilen,
  });

  // Report the facts only this page measures up to the shell badge, so header
  // and cockpit can never disagree about the same Anlage. The overview drives
  // whether the battery fact is KNOWN at all — without it the badge must not
  // conclude "kein Speicher" (an absent fact contributes nothing).
  // Der Kopf meldet den Plan erst, wenn auch feststeht, ob einer zu erwarten ist (S5) - sonst stünde an einer
  // Anlage ohne Speicher kurz „Fahrplan: noch keiner erstellt“ im Kopf.
  const planKnown = !planLoading && !planFailed && !surfaceLoading;
  const hasAnyPlan = planSlots.length > 0;
  const controlState = controlView?.state ?? null;
  const batteryKnown = ovSite != null;
  const batteryWithoutDevice = ovSite?.batteryWithoutDevice ?? false;
  const geraeteGrenze = guardView?.deviceLimitLine ?? null;
  useEffect(() => {
    if (!onHealthFacts) return;
    onHealthFacts(site.id, {
      plan: planKnown ? { hasPlanToday, hasAnyPlan, erwartet: planErwartet } : null,
      controlState,
      battery: batteryKnown ? { withoutDevice: batteryWithoutDevice, linked: batteryLinked } : null,
      geraeteGrenze,
      direktvermarktungGestoert,
    });
  }, [
    onHealthFacts,
    site.id,
    planKnown,
    hasPlanToday,
    hasAnyPlan,
    planErwartet,
    controlState,
    batteryKnown,
    batteryWithoutDevice,
    batteryLinked,
    geraeteGrenze,
    direktvermarktungGestoert,
  ]);

  // The selected period instance (`at` = a tapped past month; null = current).
  const atDate = at ? new Date(`${at}T12:00:00`) : now;
  // Der Anker der Monatszahl (Konzept k1 E4 = A): das Jahr aus `range=year` —
  // derselbe Endpunkt und Cache wie der Jahres-Reiter der Erlöse-Seite.
  const jahrEarnings = useSiteEarnings(site.id, 'year', isoDate(atDate), range === 'month');

  // v3 M2 · das Live-Cockpit: Hero (bestehendes Energiefluss-Diagramm groß +
  // Ringe + Geld + Fahrplan-Zeile) und das Widget-Raster. Beide Ableitungen
  // sind rein (`cockpitWidgets.ts`); hier wird nur gefüttert und gerendert.
  const heroView = cockpitHero({
    mitSpeicher,
    totals: rangeTotals,
    money: siteEarnings,
    range,
    at: atDate,
    now,
    jahrAnker:
      range === 'month' && jahrEarnings.money && !jahrEarnings.stale
        ? {
            eur: jahrEarnings.money.savedSteuerungEur ?? null,
            jahr: atDate.getFullYear(),
            laeuft: atDate.getFullYear() === now.getFullYear(),
          }
        : null,
    slots: planSlots,
    slotMinutes: plan?.slotMinutes ?? 15,
    plantKind: site.plantKind === 'direktvermarktung' ? 'direktvermarktung' : 'eigenverbrauch',
    // §7.3 Stelle 4: NICHT dasselbe wie `plantKind` - die Veräußerungsform lässt sich in den
    // Einstellungen auch OHNE einen echten Anschluss auf "Direktvermarktung" setzen (EEG-Angabe,
    // `AnlageTechnik.tsx`). "über luox" behauptet nur, was `dvStatus` wirklich zeigt (ein aktiver,
    // nicht beendeter Eintrag) - sonst stünde eine erfundene Quelle am Geld.
    direktvermarktungPartner: direktvermarktungKopfPartner,
  });
  // `cockpitWidgets` is safe to call unconditionally: `blocks`/`modes` are
  // already the correctly-empty read-model of a non-stack Anlage, so it
  // returns `[]` on its own - no separate gate needed here.
  const widgetInput: CockpitWidgetsInput = {
    blocks,
    modes,
    lead,
    dayTotals: dayTotalsEffective,
    money: siteEarnings,
    streams: surface?.moneyStreams ?? [],
    range,
    at: atDate,
    now,
    slots: planSlots,
    slotMinutes: plan?.slotMinutes ?? 15,
    plantKind: site.plantKind === 'direktvermarktung' ? 'direktvermarktung' : 'eigenverbrauch',
    peak: peakView,
    charging,
    weather: { nextHourTempC, why: weatherWhyText },
  };
  const widgets = cockpitWidgets(widgetInput);
  // ONE freshness truth (G3/R4): the three-state `liveState` drives BOTH the
  // head chip and the hero/board dimming. `site-only` (the Anlage delivers,
  // the per-device breakdown does not) gets its own honest chip wording and
  // never greys anything; only `stale` dims — values keep last-good, absent
  // stays "—", never a 0.
  const liveSt: LiveState = adaptiveLive.topology
    ? liveState({
        entityFresh: adaptiveLive.topology.entities.some((e) => e.health === 'ok'),
        siteFresh: fresh,
      })
    : fresh
      ? 'live'
      : 'stale';
  // Unbekannt ist nicht veraltet: solange die Übersichts-Zeile noch kommt (Rang 4a), dimmt nichts.
  const heroStale = ovSite != null && liveSt === 'stale' && moment?.live !== true;
  const chip = ovSite && !showSetup ? kopfChip(lage, moment, liveSt, ovSite.live?.ts ?? null, now) : null;

  // Die Kopfsatz-Regel der Bühne (Konzept §6.2): der Prosa-Satz doppelte im
  // Normalfall die drei Zahlen, die 100 px tiefer an den Fluss-Knoten stehen.
  // Er wird nicht abgeschafft - er spricht nur noch, wenn er etwas ANDERES
  // sagt als das Diagramm (Warnung, kein zeichenbarer Fluss, Einrichtung).
  // `flowHasValues` ist dieselbe reine Funktion, die auch der Hero benutzt -
  // kein zweites Urteil über dieselbe Frage.
  const heroSnapshot = ovSite ? siteSnapshot(ovSite.live) : null;
  const showHeadSentence = !lageSpricht(lage) && headSentenceVisible({
    projected: showStack,
    tone: sentence?.tone ?? null,
    hasFlow: flowHasValues(adaptiveLive.topology, heroSnapshot),
  });

  const switchRange = (r: EarningsRange) => {
    setRange(r);
    setAt(null);
  };

  // --- Mobil-Umbau Stufe 2 --------------------------------------------------
  // Dieselben zwei Bausteine, nur in zwei Kleidern und zwei Reihenfolgen: am
  // Rechner Preis → Fahrplan als Karten, am Telefon Fahrplan → Preis als je
  // EINE Zeile mit Absprung. Sie werden hier EINMAL gebaut, damit die zwei
  // Fassungen nicht auseinanderlaufen können.
  // Der Börsenpreis ist eine Kachel des Rasters (Konzept „Cockpit als
  // Tagesfilm“); hier steht nur, OB es ihn gibt.
  const strompreisVerfuegbar = gateStrompreis(modes, site.tarifArt);
  // Der Fahrplan ist eine Kachel (Tagesuhr); gated wie die Fahrplan-Ansicht.
  const fahrplanVerfuegbar = (surface?.deepViews ?? []).includes('fahrplan');

  // Die Referenz der Box dieser Anlage - dieselbe ehrliche Regel wie auf der
  // Box-Seite: eine Anlage hat GENAU EINE Box, und mehr als ein eigenes Gerät
  // lässt sie nicht eindeutig bestimmen. Dann führt keine Ladepunkt-Zeile
  // irgendwohin, statt auf ein geratenes Gerät zu zeigen.
  const eigeneGeraete = (devices ?? []).filter((d) => d.siteId === site.id);
  const boxRef = eigeneGeraete.length === 1 ? eigeneGeraete[0].externalRef : null;

  // Die Kachel „Laden" (Konzept `vp-verbraucher-cockpit-k1` §5): sie
  // beantwortet ohne Klick, was die Aufschlüsselung nicht kann - „steckt ein
  // Auto?". Ohne einen einzigen Ladepunkt ist sie null und der Baustein gar
  // nicht erst verfügbar.
  const ladeSchutz = useLadeSchutz(site.id, (charging?.chargers.length ?? 0) > 0);
  const ladenView = useMemo(
    () =>
      ladenKachel({
        charging,
        schutz: ladeSchutz,
        links: {
          // Konzept „Ein Ort fürs Laden" e1, §4.2: alle Türen führen zu „Laden".
          uebersicht: () => hashForRoute(anlageRoute(site.id, 'laden')),
          charger: (id) =>
            boxRef ? geraetSeiteHash(site.id, boxRef, chargerGeraetId(id)) : null,
        },
      }),
    [charging, site.id, boxRef, ladeSchutz],
  );

  // Die beiden Lade-Kreise des Flussbildes, getrennt nach Anschlusspunkt
  // (Cockpit Phase 1 / C2): der Abzweig hinter dem Haus und - falls eine Säule
  // an einem EIGENEN Netzanschluss hängt - ein Kreis am Hub daneben.
  const ladeKreise = useMemo(() => ladeFlussKnoten(charging), [charging]);
  // Läuft an einer verbundenen Säule eine Ladung, oder steckt ein Auto ohne Ladevorgang? Nur dann lädt die Zeile
  // „Jetzt schnell laden“ nach; ob sie einen Knopf oder den Ausweg anbietet, entscheidet sie selbst (`schnellZeilen`).
  const ladungLaeuft = useMemo(() => schnellZeileRelevant(charging), [charging]);

  // --- Anwendungs-Programm Stufe 3 · das anpassbare Cockpit ------------------
  // Welche BAUSTEINE diese Anlage GERADE hat: dieselbe Ehrlichkeit wie bisher -
  // was keine Quelle hat, ist gar nicht erst verfügbar (und lässt sich damit
  // auch nicht anordnen oder ausblenden). Der Status-Kopf und die Bühne
  // gehören zu jedem Cockpit, das überhaupt rendert. Das frühere
  // Komponenten-Board ist NICHT mehr verfügbar: es wiederholte die Knoten der
  // Bühne; deren Details öffnen sich jetzt im Blatt des Knotens (R2). Die Id
  // bleibt im Katalog, damit gespeicherte Layouts gültig bleiben.
  const verfuegbar = useMemo<BausteinId[]>(() => {
    // `geld` ist IMMER dabei: die Geld-Fläche (Rechner-Leiste bzw. Telefon-
    // Karte) rendert auch ohne Erlös-Komposition ehrlich - nur ihr
    // Zeitraum-Segment hängt an dem Block, genau wie vor dieser Stufe.
    const out: BausteinId[] = ['status', 'energiefluss', 'geld'];
    // Eine Erzeugeranlage hat ihre Steuerzeile auch ohne Speicher-Auftrag: die Soll-Kette (EZ-8).
    if (controlView || guardView || erzeugerJetzt) out.push('steuerung');
    if (fahrplanVerfuegbar) out.push('fahrplan');
    if (strompreisVerfuegbar) out.push('strompreis');
    // Die Kachel „Laden" erscheint, sobald ein Ladepunkt EXISTIERT - nicht
    // erst mit einem Budget, sonst fehlte sie genau während der Einrichtung
    // (Konzept `vp-verbraucher-cockpit-k1` §5.1). Abwählbar über „Anpassen".
    if (ladenView) out.push('laden');
    // Die Kacheln (Autarkie, Sonne, Speicher …) gibt es auf jedem Cockpit mit
    // Projektion; eine Kachel ohne Daten rendert sich selbst weg.
    if ((blocks ?? []).length > 0) out.push('kacheln');
    // Solange die Übersichts-Zeile noch kommt (Rang 4a), hält ein Platzhalter den Platz der Zustands-Karte;
    // ohne die Zeile gäbe es nur erfundene „noch nicht verbunden“-Befunde.
    if ((ovSite != null && health.length > 0) || (ovSite == null && overviewPending)) out.push('zustand');
    // UEMS AP-01 IP-8, Geld-Regel je Anlage: eine geldfreie Anlage hat weder
    // Geld-Held noch Steuerungs-Karte noch Marktpreise (`anlageGeld`).
    return bausteineOhneGeld(out, surface);
  }, [blocks, controlView, guardView, erzeugerJetzt, fahrplanVerfuegbar, strompreisVerfuegbar, ovSite, overviewPending, health, ladenView, surface]);
  // ⚠ Steuerung Stufe 8: es gibt hier KEIN Tor mehr. „Eigene Auswertung" ist
  // die Katalog-Klasse `cockpit` und hat keinen Schalter — der Weg zu einer
  // eigenen Kachel ist der Anpassen-Modus, und wer dort eine anlegt, hat seine
  // Absicht bewiesen. Der frühere Umweg (erst irgendwo einschalten, dann
  // anlegen) war genau der Absichts-Schalter ohne Wirkung, den das Konzept
  // abgeschafft hat.
  const layoutRoh = useCockpitLayout({
    schluessel: site.id,
    siteId: site.id,
    verfuegbar,
    blocks,
    isPhone,
    // Die Voreinstellung je Betriebsmodell (Konzept „Cockpit als Tagesfilm“).
    canonical: canonicalFuer(isPhone, betriebAus(blocks)),
    versteckt: verstecktFuer(betriebAus(blocks)),
  });
  const [anpassenModul, setAnpassenModul] = useState<AnpassenModul | null>(null);
  // Wer Erzeuger nicht steuern darf (Basis ohne Erzeuger und Vermarktung), sieht die Befunde der Motoren und die
  // Vorgaben des Netzbetreibers (nie am Paket), aber weder Soll noch einen Weg in die Steuerung (VOE-293, Teil basis-motor-steht).
  const erzeugerSteuern = darfSteuern(usePaket(), 'erzeuger');
  const layoutStart = useRef(layoutRoh.start);
  layoutStart.current = layoutRoh.start;
  const anpassenStarten = () => {
    void ladeAnpassen().then(
      (m) => {
        setAnpassenModul(m);
        layoutStart.current();
      },
      () => undefined,
    );
  };
  // Dasselbe Layout, nur `start` lädt vorher das Stück des Anpassen-Modus.
  const layout = { ...layoutRoh, start: anpassenStarten };
  /** Die Bausteine des Anpassen-Modus, solange er läuft (das Stück ist dann immer da). */
  const A = layout.anpassen ? anpassenModul : null;

  // --- Anwendungs-Programm Stufe 5 · die EIGENEN Auswertungen ---------------
  // Seit Steuerung Stufe 8 ohne jedes Tor: eine angelegte Kachel ist eine
  // Kachel. Die DEFINITIONEN bleiben wie bisher im Layout-Dokument, ein
  // ausgeblendeter Baustein behält seine Präferenz.
  const [eigenWerte, setEigenWerte] = useState<EigeneAuswertungWerte | null>(null);
  const [eigenDialog, setEigenDialog] = useState<
    { offen: true; bearbeiten: EigeneAuswertungDef | null } | null
  >(null);
  // Beide Einstiege des Dialogs stehen im Anpassen-Modus: sobald er aufgeht, ist das Stück schon unterwegs.
  useEffect(() => {
    if (layout.anpassen) void ladeEigeneAuswertung();
  }, [layout.anpassen]);
  // Der Rollenabruf frischt mit dem Schnappschuss auf; Antworten einer vorigen
  // Anlage werden auch vor dem nächsten Effekt niemals am neuen Standort gezeigt.
  const [rollenStand, setRollenStand] = useTaktZustand<{
    siteId: string; werte: (RollenKanonischerWert | null)[];
  } | null>(null);
  const [pvRollen, verbrauchRollen, netzRollen] = rollenStand?.siteId === site.id
    ? rollenStand.werte : [null, null, null];
  // Laden bei Bezug (K8/B2, Herzogau 24.09.2026): aus DENSELBEN Zahlen, die der
  // Fluss zeichnet (Topologie + kanonische Rollen, sonst der v1-Schnappschuss).
  // Die Uhr ist der Seiten-Takt `now`; der Beginn wird über die Abrufe gehalten.
  const ladenFluss = adaptiveLive.topology
    ? flussAusKnoten(
        cockpitRollenTopologie(adaptiveLive.topology, [pvRollen, verbrauchRollen, netzRollen])
          ?.topology.nodes,
      )
    : flussAusSnapshot(heroSnapshot);
  ladenBeiBezugSeitRef.current = ladenBeiBezugSeit(
    ladenBeiBezugSeitRef.current,
    ladenBeiBezugJetzt(ladenFluss, !heroStale),
    now.getTime(),
  );
  const ladenHinweis = ladenBeiBezug(ladenBeiBezugSeitRef.current, now.getTime(), {
    slotRole: activePlanSlot?.slotRole,
    grund: baseReason,
  });
  // ⚠ Der Abruf hängt an den GESPEICHERTEN Auswertungen, nicht am Entwurf: der
  // Server beantwortet genau die gespeicherten, und der Schlüssel ändert sich
  // damit exakt dann, wenn ein Speichern gelandet ist. Am Entwurf zu hängen
  // fragte beim Anlegen einmal zu früh (der Server kennt die Kachel noch nicht)
  // und danach nie wieder - die frisch gespeicherte Kachel bliebe für immer
  // ohne Zahl.
  const eigenIds = layout.eigeneGespeichert.map((d) => d.id).join('|');
  useEffect(() => {
    // Fail-soft wie jeder Zusatz-Abruf des Cockpits: ohne Antwort bleiben die
    // Kacheln stehen und sagen „noch keine Werte" - nie eine erfundene Zahl.
    if (eigenIds === '') {
      setEigenWerte(null);
      return undefined;
    }
    let aktiv = true;
    api.eigeneAuswertung(site.id).then(
      (w) => {
        if (aktiv) setEigenWerte(w);
      },
      () => {
        if (aktiv) setEigenWerte(null);
      },
    );
    return () => {
      aktiv = false;
    };
  }, [site.id, eigenIds, reloadKey]);
  // Drei unabhängige Lesewege, gemeinsam übernommen: ein fehlgeschlagener Abruf
  // verbirgt nur seine Aufschlüsselung. Die Flottenzahl bleibt die aus /overview.
  //
  // ⚠ Eine neue Live-Zeit holt die Rollen nur, wenn die vorliegende Antwort ÄLTER ist als sie
  // (Performance-Runde vp-perf2-portal, Idee 5): beim Öffnen fragt die Seite die Rollen, noch bevor
  // `/overview` die erste Live-Zeit bringt - kam deren Antwort danach, fragte die Live-Zeit dieselben
  // drei Rollen ein zweites Mal. Ging der Rollen-Abruf erst NACH dem Übersichts-Abruf hinaus, dessen
  // Live-Zeit gerade gilt, sieht er mindestens deren Stand; ein zweiter brächte nichts Neueres.
  // Jeder weitere Takt (neue Übersicht, neue Live-Zeit) holt wie bisher neu. `stand` allein taugt dafür
  // nicht: ohne Zuordnung oder ohne liefernde Geräte ist er leer.
  // Übernommen wird nur die Antwort des JÜNGSTEN Abrufs - auch eine, deren Abruf vor der neuen Live-Zeit
  // losging und die darum nicht wiederholt wird.
  //
  // ⚠ Ohne Zuordnung fragt die Seite im LISTEN-Takt statt im Live-Takt (vp-perf3-portal-takt): sagten alle drei
  // Rollen zuletzt `zuordnung_vorhanden = false`, gibt es keinen Rollen-Wert, der mit der Live-Zeit wandert - das
  // Cockpit zeigt dann den v1-Schnappschuss aus `/overview`. Gefragt wird trotzdem weiter (alle `LIST_POLL_MS`),
  // damit eine neu angelegte Zuordnung ohne Neuladen erscheint, wie jede andere Liste des Cockpits. Ein
  // fehlgeschlagener Abruf (`null`) zählt NICHT als „ohne Zuordnung": er bleibt im Live-Takt.
  const liveTs = ovSite?.live?.ts ?? null;
  const rollenAbrufRef = useRef<{
    siteId: string; reloadKey: number; gesendet: number; nummer: number; ohneZuordnung: boolean;
  } | null>(null);
  useEffect(() => {
    const letzter = rollenAbrufRef.current;
    const gleicheSeite = letzter?.siteId === site.id && letzter.reloadKey === reloadKey;
    if (liveTs != null && gleicheSeite && letzter.gesendet >= overviewGesendetRef.current) return;
    // Halber Live-Takt Spielraum: die Live-Zeit wechselt im Live-Takt, ein Abruf genau nach `LIST_POLL_MS` soll
    // nicht an ein paar Millisekunden scheitern und erst einen Live-Takt später gehen.
    if (liveTs != null && gleicheSeite && letzter.ohneZuordnung
      && Date.now() - letzter.gesendet < LIST_POLL_MS - LIVE_POLL_MS / 2) return;
    const abruf = {
      siteId: site.id, reloadKey, gesendet: Date.now(), nummer: (letzter?.nummer ?? 0) + 1, ohneZuordnung: false,
    };
    rollenAbrufRef.current = abruf;
    Promise.all(['pv', 'consumer', 'grid'].map((rolle) =>
      api.rollenWert(abruf.siteId, rolle).catch(() => null),
    )).then((werte) => {
      if (rollenAbrufRef.current?.nummer !== abruf.nummer) return;
      abruf.ohneZuordnung = werte.every((w) => w != null && !w.zuordnung_vorhanden);
      setRollenStand({ siteId: abruf.siteId, werte });
    });
  }, [site.id, liveTs, reloadKey]);
  const eigenWerteById = useMemo(() => werteNachId(eigenWerte), [eigenWerte]);
  /**
   * Der Stift AN der Zeile einer eigenen Auswertung — nur dort. Ein Baustein
   * des Katalogs hat nichts zu bearbeiten, und ein Knopf ohne Wirkung wäre
   * genau die Zusage, die dieses Haus nicht macht.
   */
  const eigenStift = (zeile: { id: string; eigen?: boolean; label: string }) => {
    if (!zeile.eigen) return null;
    const def = layout.eigene.find((d) => d.id === zeile.id);
    if (!def) return null;
    return (
      <Recht aktion="auswertung.anlegen"><button
        type="button"
        className="vp-anpassen-icon"
        onClick={() => setEigenDialog({ offen: true, bearbeiten: def })}
        aria-label={`${zeile.label} ändern`}
        title="Ändern"
      >
        <Icon name="pencil" size={16} />
      </button></Recht>
    );
  };
  const eigenEinheiten = useMemo(() => {
    const out = new Map<string, string>();
    for (const e of siteEntityPins ?? []) {
      for (const m of e.capabilities?.measure ?? []) {
        out.set(`${e.id}:${m.channel}`, eigenEinheit(m.channel, m.unit));
      }
    }
    return out;
  }, [siteEntityPins]);
  // Der Lead kommt seit dieser Stufe aus der AUFLÖSUNG (Katalog -> Preset ->
  // Vorgabe -> Eigen); ohne gespeicherte Zeile ist das exakt die M0-Regel
  // peak -> Geld -> Fluss, die `leadBlock` oben schon liefert.
  const effektiverLead = layout.resolved.lead;
  const zeigt = (id: BausteinId) => layout.resolved.order.includes(id);

  /**
   * AP-13 IP-11 (E2 = A, O18): der EINE neue Weg steht UNTER DER BÜHNE — keine
   * zweite Leiste, keine Kachel und kein getauschter Wert. Die Bühne steht nie
   * im Kachelraster, der Weg bleibt so über die volle Breite.
   */
  const mitMessstellenWeg = (id: string, node: ReactNode): ReactNode =>
    id === 'energiefluss' ? (
      <>
        {node}
        <CockpitMessstellenWeg siteId={site.id} misst={misstHier} />
        <CockpitStringHinweise siteId={site.id} />
      </>
    ) : node;

  /**
   * Der Knoten EINER eigenen Auswertung. Ohne Wert vom Server rendert sie
   * trotzdem — mit dem ehrlichen Satz statt einer erfundenen Zahl.
   */
  const eigenerKnoten = (id: string): ReactNode => {
    const def = layout.eigene.find((d) => d.id === id);
    if (!def) return null;
    // Eine Kachel, die der Server noch nicht kennt, hat NOCH KEINE Messwerte
    // verdient — sie ist schlicht ungespeichert. Das zu verwechseln wäre die
    // gefährlichere der beiden Auskünfte (der Kunde suchte einen Datenfehler).
    const gespeichert = layout.eigeneGespeichert.some((d) => d.id === id);
    const wert = eigenWerteById.get(id) ?? {
      ...def,
      wert: null,
      kanalart: null,
      komponente: null,
      entityType: null,
      hinweis: gespeichert
        ? 'Für diesen Tag liegen noch keine Messwerte vor.'
        : 'Wird berechnet, sobald Sie oben „Fertig“ gespeichert haben.',
      verlauf: [],
    };
    return (
      <EigenerBaustein
        wert={wert}
        einheit={eigenEinheiten.get(`${def.entityId}:${def.channel}`) ?? ''}
      />
    );
  };
  // Die Bausteine als Knoten unter ihrer Baustein-Id: der Stapel entsteht
  // danach aus der AUFGELÖSTEN Reihenfolge, nicht mehr aus einer hart
  // codierten Folge von JSX-Zeilen. Ohne gespeicherte Zeile kommt Zeichen für
  // Zeichen dieselbe Folge heraus (`migration.test.ts` / `AnlagenPage`-Tests).
  // --- Die Bühne (Konzept „Cockpit als Tagesfilm“) --------------------------
  // Der Tag aus Verlauf (bis jetzt) und Fahrplan (danach); ist der gewählte
  // Zeitraum genau „heute“, ist es dieselbe Antwort wie `rangeHistory`.
  const dayHistoryEffective = dayIsRange ? rangeHistory : dayHistory;
  const buehneTag = useMemo(
    () => (dayHistoryEffective || plan ? tagAus(dayHistoryEffective, plan, now) : null),
    [dayHistoryEffective, plan, now],
  );
  // Die Grenze gilt nur im Fenster; außerhalb zeigt die Bühne den gewöhnlichen Eigenverbrauch.
  const buehneBetrieb: Betrieb = hochlastGewaehlt ? (fenster ? 'spitze' : 'eigenverbrauch') : betriebAus(blocks);
  // Erzeugeranlage an einer Anlagensteuerung (Konzept „Erzeuger am WAGO-Modbus-Server“, EZ-8, EW-11 A):
  // Status oben, Bühne, Soll-Kette in der Steuerzeile, Spuren der Vorgaben und zwei Kacheln - kein Reiter.
  const E = erzModul;
  // Meldet die Box selbst, dass die Steuerung antwortet, sind alte Werte nur unterwegs - keine Störung der Steuerung.
  const boxLiestSteuerung = adaptiveLive.topology?.entities.some((e) => e.entityType === 'anlagensteuerung' && e.health === 'ok') ?? false;
  const erzLage = erzeugerJetzt && E
    ? E.erzeugerLage(erzeugerJetzt, now, erzeugerNachschub(lage, boxLiestSteuerung, moment))
    : null;
  const erzStatus = erzLage && E ? E.erzeugerStatus(erzLage) : [];
  const erzTagesbeginn = new Date(now);
  erzTagesbeginn.setHours(0, 0, 0, 0);
  const H = erzHandDa ? handModul : null;
  const handGrenze = H ? erzGrenze?.grenze ?? null : null;
  const erzGeregeltOhneHand = erzLage && E ? E.geregeltHeute(erzHeute, erzLage, erzTagesbeginn.getTime()) : null;
  const erzGeregelt = H ? H.handGeregelt(erzGeregeltOhneHand, erzHeute) : erzGeregeltOhneHand;
  const erzBoxRef = boxRefOf(devices, site.id);
  const erzBuehneOhneHand = erzeugerJetzt && erzLage && E
    ? E.erzeugerBuehne(erzeugerJetzt, erzeugerSteuern ? erzLage : ohneSoll(erzLage), buehneTag, now, (teNr) =>
        erzEntity && erzBoxRef ? geraetSeiteHash(site.id, erzBoxRef, einheitGeraetId(erzEntity, teNr)) : null)
    : null;
  const erzBuehne = H && erzLage && erzBuehneOhneHand
    ? H.handBuehne(erzBuehneOhneHand, erzLage, handGrenze, handVorgaben, buehneTag, now)
    : erzBuehneOhneHand;
  // Die Kette gilt für Anlagen, die VoltPilot nur liest; eine Speicheranlage behält ihre Steuerzeile.
  const erzZeileOhneHand =
    erzLage && E && !batteryLinked && controlStatus == null
      ? { kette: E.erzeugerKette(erzLage, now), blatt: E.erzeugerBlatt(erzLage, now, erzGeregelt), programmstand: erzProgrammstand }
      : null;
  const erzZeile = H && erzLage && erzZeileOhneHand && erzGrenze && handGrenze && erzSteuerungId
    ? {
        ...erzZeileOhneHand,
        kette: H.handKette(erzZeileOhneHand.kette, erzLage, handGrenze),
        blatt: H.handBlatt(erzZeileOhneHand.blatt, erzLage, handGrenze, H.handSubjekt(erzLage), now),
        grenze: H.handRegler(erzLage, erzGrenze, {
          siteId: site.id, geraetId: erzSteuerungId, standort: standortId, setze: setzeErzGrenze, neuLaden: ladeErzGrenze, now,
        }),
      }
    : erzZeileOhneHand;
  // Biogas hat bis EZ-12 keine Erlöse: „Unterm Strich“ zeigt „—“ statt einer Zahl ohne Grundlage.
  const erzGeldStrich = erzLage?.art === 'bhkw';
  // Das Blatt „Verbrauch“: woraus sich der Verbrauch zusammensetzt. Zwei
  // Durchläufe mit Absicht (wie früher im Komponenten-Board): der erste sagt,
  // WELCHE Geräte eine Tagessumme brauchen, der zweite trägt sie. Die
  // Tagessummen werden erst geholt, wenn das Blatt aufgeht.
  const [verbrauchBlattOffen, setVerbrauchBlattOffen] = useState(false);
  const verbrauchEingabe = useMemo(
    () => ({
      topology: adaptiveLive.adaptive ? adaptiveLive.topology : null,
      chargers: charging?.chargers ?? null,
      consumerStatus,
      hausTodayKwh: dayTotalsEffective?.consumptionKwh ?? null,
      // Die Ladepunkte stehen wie im Prototyp auch in „Verbrauch im Detail“.
      ladenKachelSichtbar: false,
      // Das Wort für den Rest folgt dem Anwendungsprofil (privat „übriger Haushalt“, gewerbe „ohne eigenen Zähler“).
      profil: site.profil ?? null,
      links: {
        charger: (id: string) => (boxRef ? geraetSeiteHash(site.id, boxRef, chargerGeraetId(id)) : null),
        komponente: (entityId: string) => komponenteHash(site.id, entityId),
      },
    }),
    [adaptiveLive.adaptive, adaptiveLive.topology, charging, consumerStatus, dayTotalsEffective, boxRef, site.id, site.profil],
  );
  const buehneVerbrauchRoh = useMemo(() => verbrauchKomposition(verbrauchEingabe), [verbrauchEingabe]);
  const verbrauchHeuteKwh = useVerbrauchHeute(site.id, buehneVerbrauchRoh, charging?.chargers ?? null, verbrauchBlattOffen);
  const buehneVerbrauch = useMemo(
    () =>
      verbrauchHeuteKwh == null
        ? buehneVerbrauchRoh
        : verbrauchKomposition({ ...verbrauchEingabe, todayKwh: verbrauchHeuteKwh }),
    [buehneVerbrauchRoh, verbrauchHeuteKwh, verbrauchEingabe],
  );

  // --- Die Kacheln unter der Bühne (Konzept „Cockpit als Tagesfilm“) --------
  // Ein Raster: jede Kachel hat Kopf (Absprung), Inhalt und eine Größe. Eine
  // Zahl hat einen Ort (R2): was an den Knoten der Bühne steht, wiederholt
  // keine Kachel.
  const groesseVon = (id: string, standard: RasterGroesse = 'klein'): RasterGroesse => {
    if (!kachelDef(id)) return standard;
    // Wie im Prototyp: die Sonne ist beim Eigenverbrauch breit, sonst klein -
    // solange niemand eine Größe gewählt hat.
    if (id === 'sonne' && buehneBetrieb !== 'eigenverbrauch' && !layout.resolved.groessen[id]) return 'klein';
    // Steht „Heute“, fehlen Autarkie und Eigenverbrauch neben ihm: dann steht der Speicher breit (eine Reihe
    // mit dem Fahrplan) - solange niemand eine Größe gewählt hat.
    if (id === 'speicher' && heuteDa && !layout.resolved.groessen[id]) return 'breit';
    return kachelGroesse(id, layout.resolved.groessen);
  };
  const groessenFuss = (id: string, label: string): ReactNode => {
    const def = kachelDef(id);
    if (!layout.anpassen || !def) return null;
    return (
      <GroessenWahl
        label={label}
        groessen={def.groessen}
        aktuell={kachelGroesse(id, layout.resolved.groessen)}
        onWahl={(g) => layout.setGroesse(id, g)}
      />
    );
  };
  // Die Topologie trägt die Ist-Werte selbst; der Schnappschuss der Übersichts-Zeile ist nur ihr Rückfall. Darum
  // stehen die Werte der Kacheln (Speicher) schon mit der Topologie da und warten nicht auf `/overview` (Rang 4a):
  // sonst käme die Kachel erst mit der Zeile und schöbe das Raster auseinander.
  const jetztWerte = ovSite || adaptiveLive.topology
    ? jetztFluss(adaptiveLive.topology, siteSnapshot(ovSite?.live ?? null), { pvTotalKw: null, loadKanonisch: null })
    : null;
  // Dieselbe Rundungs-Zusammenführung wie am Speicher-Knoten der Bühne (`flussBilanz.anzeigeWerte`):
  // ohne sie zeigten Speicher-Kachel und Steuerzeile hier einen anderen gerundeten Wert als der Knoten
  // (Captain-Befund „Zuhause“ 28.11.2026 - derselbe Widerspruch einen Blick weiter).
  const jetztRollen = { pv: pvRollen, load: verbrauchRollen, grid: netzRollen };
  const jetztGespeichert = jetztWerte ? anzeigeWerteFuerJetzt(jetztWerte, jetztRollen) : null;
  // Derselbe Griff wie an der Bühne: sind die gespeicherten Werte alt, gilt das Bild aus dem Herzschlag.
  const jetztHerz = jetztWerte && jetztGespeichert && moment?.herzschlag
    ? bilanzAusHerzschlag({ ...jetztWerte, anzeigeWerte: jetztGespeichert }, moment.herzschlag, jetztRollen).bilanz
    : null;
  const jetztAnzeige = jetztHerz?.anzeigeWerte ?? jetztGespeichert;
  // Ladestand und Leistung des Speichers sind älter als jetzt: dann nennt die Kachel ihren Stand.
  const speicherStand = moment == null || (moment.live && (jetztHerz == null || moment.herzschlag?.socPct != null))
    ? null
    : standTime(moment.live ? moment.gespeichert : moment.ts, now);
  const widgetIds = new Set(widgets.map((w) => w.id));
  const geldDa = heroView.money != null || hasBlock(blocks, 'erloes-komposition');
  // Die LEITKACHEL: am Rechner rechts neben dem Fluss, am Telefon die erste
  // Kachel. Sie folgt der Leit-Regel des Layouts - Lastspitze, dann Geld-Strom,
  // dann Fluss, und der Stern des Kunden gewinnt -, also derselben, die
  // „Cockpit anpassen“ zeigt (Konzept `vp-cockpit-privat-konzept`, E3 = A).
  // Marktoptimierung führt mit dem Börsenpreis, Lastspitzenkappung mit der
  // Lastspitze, ein Geld-Strom oder der Stern auf „Unterm Strich“ mit dem Euro.
  // Steht der Stern auf dem Energiefluss, gibt es keine Leitkachel - auch bei
  // Marktoptimierung, deren Geld-Strom sonst die Leitung hätte.
  const leitArt: 'strompreis' | 'lastspitze' | 'geld' | null =
    effektiverLead === 'energiefluss' && erzLage == null
      ? null
      : // Eine Erzeugeranlage führt wie im Bild des Konzepts mit dem Börsenpreis, wo es ihn gibt.
        (buehneBetrieb === 'markt' || erzLage != null) && zeigt('strompreis') && strompreisVerfuegbar
        ? 'strompreis'
        : effektiverLead === 'peak-band' && (peakView != null || hochlastBetrieb != null) && zeigt('kacheln')
          ? 'lastspitze'
          : (effektiverLead === 'erloes-komposition' || erzLage != null) && zeigt('geld') && geldDa
            ? 'geld'
            : null;
  // Führt der FLUSS (keine Lastspitzenkappung, keine Vermarktung, kein Stern auf dem Euro - fast jeder
  // Haushalt), steht neben ihm der Tag: der Block „Heute“ (E1 = A), und der Euro wird eine ruhige Zeile
  // am Ende (E2 = A). „Heute“ gehört zu den Kennzahlen: wer sie ausblendet, blendet ihn mit aus.
  const flussFuehrt = leitArt == null && erzLage == null && effektiverLead === 'energiefluss';
  const heuteDa = flussFuehrt && zeigt('kacheln') && dayTotalsEffective?.consumptionKwh != null;
  const heuteKnoten = (spalte: boolean) => (
    <KachelSpaet
      art="heute"
      totals={dayTotalsEffective}
      tag={buehneTag}
      bis={verlauf?.bis ?? now}
      ergaenzt={verlauf?.folgt}
      mitSpeicher={mitSpeicher !== false}
      autarkieSatz={autarkieSatz(surface?.ausstattung)}
      spalte={spalte}
      groesse="breit"
      onOpen={() => onOpenSub('messwerte')}
      platzRef={isPhone ? moneyRef : undefined}
    />
  );
  // Die geschrumpfte Kopfzahl beim Scrollen: die zwei Anker (Geld + Zustand). Führt der Fluss, trägt
  // sie keinen Euro (E2 = A) und erscheint nur noch, wenn der Zustand etwas meldet.
  const sticky = isPhone
    ? stickyHead({
        money: flussFuehrt ? null : heroView.money,
        // Ist etwas los, sagt es der Streifen - nicht noch ein Satz darunter.
        status: showSetup || lageSpricht(lage) ? null : (sentence ?? null),
      })
    : null;
  const inSeite = (art: string) => !isPhone && leitArt === art;
  const geldKachel = (seite: boolean) =>
    erzGeldStrich ? (
      zeigt('geld') ? <KachelSpaet art="erzeuger-geld" groesse="klein" onOpen={() => onOpenSub('erloese')} /> : null
    ) : zeigt('geld') && geldDa ? (
      <KachelSpaet
        art="geld"
        ergaenzt={verlauf?.folgt && heroView.money?.laeuft}
        money={heroView.money}
        periodSeg={
          hasBlock(blocks, 'erloes-komposition') ? (
            <PeriodTabs range={range} onRange={switchRange} variant="seg" />
          ) : null
        }
        nachtragHref={`#/anlage/${site.id}/modell`}
        lead={leitArt === 'geld'}
        groesse={seite ? 'breit' : 'breit'}
        onOpen={() => onOpenSub('erloese')}
        platzRef={isPhone ? moneyRef : undefined}
      />
    ) : null;
  const strompreisKachel = (seite: boolean) =>
    strompreisVerfuegbar ? (
      <KachelSpaet
        art="strompreis"
        siteId={site.id}
        isDv={site.plantKind === 'direktvermarktung'}
        tarifArt={site.tarifArt}
        kind={planKind}
        slots={planSlots}
        slotMinutes={plan?.slotMinutes ?? 15}
        activeSlot={activePlanSlot}
        onOpenMarktpreise={() => onOpenSub('marktpreise')}
        kachel={{ lead: leitArt === 'strompreis', groesse: 'breit', fuss: seite ? null : groessenFuss('strompreis', 'Börsenpreis') }}
      />
    ) : null;
  const hochlastPruefung = hochlast?.siteId === site.id && hochlast.p.zutreffend ? hochlast.p : null;
  const oeffneHochlast = () => setHochlastOffen(site.id);
  const lastspitzeKachel = () =>
    hochlastBetrieb ? (
      <KachelSpaet
        art="hochlastzeit"
        betrieb={hochlastBetrieb}
        tag={buehneTag}
        now={now}
        lead={leitArt === 'lastspitze'}
        groesse={isPhone ? 'breit' : 'hoch'}
        onOpen={() => onOpenSub('lastspitzen')}
      />
    ) : peakView ? (
      <KachelSpaet
        art="lastspitze"
        peak={peakView}
        tag={buehneTag}
        zielKw={plan?.peakTargetKw ?? null}
        lead={leitArt === 'lastspitze'}
        groesse={isPhone ? 'breit' : 'hoch'}
        onOpen={hochlastPruefung ? oeffneHochlast : () => onOpenSub('lastspitzen')}
      />
    ) : hochlastPruefung && !hochlastGewaehlt ? (
      <KachelSpaet art="hochlast" pruefung={hochlastPruefung} groesse={isPhone ? 'breit' : 'klein'} onOpen={oeffneHochlast} />
    ) : null;
  const wertWidget = (id: 'automatik' | 'wetter') => {
    const w = widgets.find((x) => x.id === id);
    if (!w) return null;
    return (
      <KachelSpaet
        art="wert"
        id={id}
        name={w.label}
        icon={id === 'wetter' ? 'thermometer' : 'settings'}
        ton={id === 'wetter' ? 'neutral' : 'load'}
        wert={w.value}
        sub={w.sub}
        groesse={groesseVon(id)}
        fuss={groessenFuss(id, w.label)}
        onOpen={() => onOpenSub(w.target.sub)}
      />
    );
  };
  // Die Kachel heißt „Wärmepumpe“: ein Heizstab der Gruppe „Wärme“ füllt sie nie (er steht in der Liste).
  const waerme = buehneVerbrauch?.gruppen.find((g) => g.id === 'waerme' && !g.collapsed)?.teile
    .find((t) => !t.heizstab) ?? null;
  // Die Reihenfolge der Kacheln je Betriebsmodell - wie im Prototyp
  // (`DEFAULTS`). „@geld“ ist der Platz von „Unterm Strich“, wenn der Baustein
  // `geld` direkt hinter den Kennzahlen steht (so die Voreinstellung).
  const KACHEL_REIHE: Record<Betrieb, string[]> = {
    eigenverbrauch: ['autarkie', 'eigenverbrauch', 'speicher', 'solaranlage', 'waermepumpe', 'grundlast', 'sonne', 'handel', 'lastspitze', 'automatik'],
    markt: ['sonne', 'speicher', 'handel', '@geld', 'netz', 'solaranlage', 'wetter', 'waermepumpe', 'grundlast', 'automatik'],
    spitze: ['lastspitze', 'sonne', '@geld', 'netz', 'speicher', 'solaranlage', 'handel', 'waermepumpe', 'grundlast', 'automatik', 'wetter'],
  };
  // Ein Abruf je Cockpit: Statuskarte, „Motoren“ und „Gas und Behälter“ zeigen denselben Stand des Biogas-Bilds.
  const biogas = useBiogasLage(erzLage?.art === 'bhkw' ? site.id : null, reloadKey);
  const biogasStatusZeile = biogas ? biogasStatus(biogas.befunde) : null;
  // „Gas und Behälter“ steht nur bei einem BHKW; die Kachel selbst verschwindet, wenn die Anlage kein Biogas-Bild sendet.
  const gasKachelReihe = erzLage?.art === 'bhkw' ? ['gas'] : [];
  // Eine Erzeugeranlage zeigt ihre Einheiten und wer heute geregelt hat (Bild Cockpit des Konzepts);
  // Speicher-, Autarkie- und Handelskacheln haben dort keine Grundlage.
  // Bei Biogas steht „Unterm Strich“ („—“) als dritte Kachel hinter den Einheiten, wie im Bild.
  const kachelReiheRoh = erzLage ? (erzGeldStrich ? ['einheiten', ...gasKachelReihe, 'geregelt', '@geld'] : ['einheiten', ...gasKachelReihe, 'geregelt']) : KACHEL_REIHE[buehneBetrieb];
  // Steht „Heute“, trägt er Autarkie, Eigenverbrauch und „PV heute“ - diese Kacheln entfallen. Am Telefon ist
  // „Heute“ selbst die erste Kachel; am Rechner steht er neben dem Fluss.
  const kachelReihe = heuteDa
    ? [...(isPhone ? ['heute'] : []), ...kachelReiheRoh.filter((id) => id !== 'autarkie' && id !== 'eigenverbrauch' && id !== 'sonne')]
    : kachelReiheRoh;
  const reihe = layout.resolved.order;
  const geldImRaster =
    !layout.anpassen &&
    // Führt der Fluss, steht der Euro als Zeile am Ende - nie zusätzlich im Raster.
    !flussFuehrt &&
    !inSeite('geld') &&
    kachelReihe.includes('@geld') &&
    (erzGeldStrich || reihe.indexOf('geld') === reihe.indexOf('kacheln') + 1) &&
    reihe.includes('kacheln');
  const kachelKnoten = (id: string): ReactNode => {
    const basis = { groesse: groesseVon(id), fuss: groessenFuss(id, kachelDef(id)?.label ?? id) };
    switch (id) {
      case 'heute':
        return heuteKnoten(false);
      case 'autarkie':
        return <KachelSpaet {...basis} art="autarkie" ergaenzt={verlauf?.folgt} totals={dayTotalsEffective} tag={buehneTag} onOpen={() => onOpenSub('messwerte')} />;
      case 'eigenverbrauch':
        return <KachelSpaet {...basis} art="eigenverbrauch" ergaenzt={verlauf?.folgt} totals={dayTotalsEffective} tag={buehneTag} onOpen={() => onOpenSub('messwerte')} />;
      case 'netz':
        return <KachelSpaet {...basis} art="netz" ergaenzt={verlauf?.folgt} totals={dayTotalsEffective} onOpen={() => onOpenSub('messwerte')} />;
      case 'speicher':
        return (
          <KachelSpaet
            {...basis}
            art="speicher"
            tag={buehneTag}
            kind={planKind}
            socPct={jetztHerz?.socPct ?? jetztWerte?.socPct ?? null}
            battKw={jetztAnzeige?.batt ?? null}
            stand={speicherStand && `Stand ${speicherStand}`}
            onOpen={() => onOpenSub('fahrplan')}
          />
        );
      case 'solaranlage':
        // Anlagen-Check (BK-4 = A): Abruf, Urteil und Wörter liegen ganz im nachgeladenen Kachel-Stück (Einstiegs-
        // Budget, `test/bundle-smoke.sh`); ohne PV oder ohne Urteil zeigt es nichts.
        return (
          <KachelSpaet
            {...basis}
            art="solaranlage"
            siteId={site.id}
            neuLaden={reloadKey}
            onOpen={() => {
              // Die Adresse von `historieHash(id, 'messwerte', 'week')` - ohne `historieWelten` (Einstieg).
              window.location.hash = `#/anlage/${site.id}/messwerte?z=woche`;
            }}
          />
        );
      case 'waermepumpe':
        return waerme ? <KachelSpaet {...basis} art="waermepumpe" teil={waerme} onOpen={() => onOpenSub('steuerung')} /> : null;
      case 'grundlast':
        // Den Absprung (Verlauf › Energie, Woche) setzt die Kachel selbst: `historieWelten` gehört nicht ins
        // Einstiegs-Bündel (test/bundle-smoke.sh, +8 kB gz über `verlauf.ts`).
        return <KachelSpaet {...basis} art="grundlast" siteId={site.id} />;
      case 'sonne':
        return (
          <KachelSpaet
            {...basis}
            art="sonne"
            forecast={prognoseKachelDaten}
            weather={wetterPunkte}
            now={now}
            onOpen={() => onOpenSub('prognose')}
          />
        );
      case 'handel':
        return widgetIds.has('handel') ? (
          <KachelSpaet {...basis} art="handel" tag={buehneTag} kind={planKind} onOpen={() => onOpenSub('fahrplan')} />
        ) : null;
      case 'lastspitze':
        return inSeite('lastspitze') ? null : lastspitzeKachel();
      case 'automatik':
      case 'wetter':
        return wertWidget(id);
      case 'einheiten':
        return erzLage && erzLage.einheiten.length > 0 ? (
          <KachelSpaet art="einheiten" groesse={isPhone ? 'breit' : 'klein'} lage={erzeugerSteuern ? erzLage : ohneSoll(erzLage)} befunde={biogas?.befunde ?? null} stand={E?.einheitenStand(erzLage, now)} onOpen={erzeugerSteuern ? () => onOpenSub('steuerung') : null} />
        ) : null;
      case 'gas':
        return erzLage?.art === 'bhkw' ? <KachelSpaet art="gas" groesse={isPhone ? 'breit' : 'klein'} lage={biogas?.lage ?? null} befunde={biogas?.befunde ?? []} onOpen={() => onOpenSub('steuerung')} /> : null;
      case 'geregelt':
        return erzLage ? <KachelSpaet art="geregelt" ergaenzt={verlauf?.folgt} groesse={isPhone ? 'breit' : 'klein'} zeilen={erzGeregelt} onOpen={() => onOpenSub('messwerte')} /> : null;
      default:
        return null;
    }
  };
  // Die Steuerzeile am Fuß der Bühne: Auftrag · Gerät · Wirkung - nur, wenn
  // es einen Sollwert gibt und kein Flussbefund den Satz braucht.
  const steuerSpaltenView =
    controlStatus && controlView && cockpitFlow == null &&
    (controlView.state === 'healthy' || controlView.state === 'mismatch' || controlView.state === 'stale')
      ? steuerSpalten({
          commandedKw: controlStatus.commandedKw,
          confirmedKw: controlStatus.confirmedKw,
          allMatch: controlStatus.allMatch,
          checkedAt: controlStatus.checkedAt,
          stale: controlView.state === 'stale',
          automatik: isWrAutomatik(controlStatus.executionMode),
          gemessenKw: jetztAnzeige?.batt ?? null,
        })
      : null;
  const zielLauf = laufendesZiel(eingriffe?.interventions, now.getTime());
  const zielZeile = zielLauf
    ? `Ihr Ziel ${zielKurz(zielLauf, now.getTime())}${zielLauf.stand === 'knapp' ? ` (${zielStandWort(zielLauf)})` : ''}`
    : null;
  const steuerzeileSichtbar = zeigt('steuerung') && (controlView != null || guardView != null || erzZeile != null);
  // Der Zustand nennt nur, was nicht schon an seinem eigenen Ort steht: die
  // Steuerung steht in der Steuerzeile, der Plan in der Fahrplan-Kachel.
  // Eine Erzeugeranlage, die VoltPilot nur liest, hat keinen Fahrplan - „noch keiner erstellt“ wäre kein Befund.
  // Ein BEFUND (warn/off) bleibt trotzdem stehen: das Kopf-Abzeichen zählt ihn und springt hierher
  // (`#zustand`) - fiele er weg, sagte die Zeile „Alles in Ordnung“ unter einer „Warnung“ im Kopf.
  const healthOhneDoppel = health.filter(
    (h) =>
      !(h.key === 'control' && steuerzeileSichtbar && h.state === 'ok') &&
      !(h.key === 'plan' && ((zeigt('fahrplan') && fahrplanVerfuegbar && h.state === 'ok') || erzZeile != null)),
  );
  // Ein offener Biogas-Befund steht in der Statuskarte statt „Alles in Ordnung“ (Befunde bildet der Server).
  if (biogasStatusZeile) {
    healthOhneDoppel.push({
      key: 'biogas',
      label: biogasStatusZeile.wort,
      state: biogasStatusZeile.wort === 'Dringend' ? 'warn' : 'off',
      detail: biogasStatusZeile.text,
      href: biogasStatusZeile.hash,
    });
  }

  const bausteinNodes: Partial<Record<BausteinId, ReactNode>> = {
    energiefluss:
      ovSite == null ? (
        <Skeleton height={BUEHNE_PLATZHALTER} radius="var(--vp-radius-lg)" />
      ) : (
        <CockpitHero
          topology={adaptiveLive.topology}
          snapshot={siteSnapshot(ovSite.live)}
          stale={heroStale}
          moment={moment}
          verlauf={verlauf}
          // B11: wenn der Kopf-Satz schon „Alles läuft …" sagt (Ton `ok`), darf die
          // Flussfläche daneben nicht die Strom-/Internet-Checkliste zeigen.
          ruhig={sentence?.tone === 'ok'}
          sources={sources}
          pins={siteEntityPins}
          pvRollen={pvRollen}
          verbrauchRollen={verbrauchRollen}
          netzRollen={netzRollen}
          onOpenSub={onOpenSub}
          buehne={{
            betrieb: buehneBetrieb,
            tag: buehneTag,
            zielKw: hochlastGewaehlt ? (fenster ? hochlastBetrieb!.grenzeKw : null) : (plan?.peakTargetKw ?? null),
            hinweis: hochlastGewaehlt && hochlastAntwort && !hochlastAntwort.b ? ohneGrenzeSatz(hochlastAntwort.b) : null,
            grenze: hochlastBetrieb && fenster
              ? { satz: `Hochlastzeit bis ${uhr(fenster.ende)}. Der Speicher hält den Netzbezug bei ${kw(hochlastBetrieb.grenzeKw)}.`,
                von: Date.parse(fenster.beginn), bis: Date.parse(fenster.ende) }
              : null,
            verbrauch: buehneVerbrauch,
            planKind,
            isPhone,
            now,
            onBlatt: (art) => { if (art === 'load') setVerbrauchBlattOffen(true); },
            siteId: site.id,
            erzeuger: erzBuehne,
            direktvermarktungChip: direktvermarktungNetzChip,
            ausstattung: surface?.ausstattung ?? null,
          }}
          /* Rechts neben dem Fluss: die Leitkachel (am Rechner). */
          showRail={!isPhone}
          seite={
            inSeite('geld')
              ? geldKachel(true)
              : inSeite('strompreis')
                ? strompreisKachel(true)
                : inSeite('lastspitze')
                  ? lastspitzeKachel()
                  : heuteDa && !isPhone
                    ? heuteKnoten(true)
                    : null
          }
          /* Der Stift in der PV-Zusammensetzung — die Abkürzung zum
             Umbenennen dort, wo der Wunsch entsteht. Nach dem Speichern
             dieselbe Auffrischung wie jeder „Erneut versuchen"-Klick, damit
             der neue Name sofort überall steht. */
          rename={{
            siteId: site.id,
            boxRef: boxRefOf(devices, site.id),
            onRenamed: () => setReloadKey((k) => k + 1),
          }}
          ladenHinweis={ladenHinweis?.text ?? null}
          /* Die Lade-Kreise (Konzept §6, E3; Phase 1 / C2) - der Abzweig VOM
             HAUS und, für Säulen an einem EIGENEN Anschluss, ein Kreis am HUB.
             Beide aus DERSELBEN Ableitung, die auch die Kachel rendert.
             Sie hängen bewusst NICHT an `zeigt('laden')`: die Kachel ist
             abwählbar, der Fluss zeigt trotzdem, wohin der Strom geht (E4
             blendet nur die ZEILEN der Aufschlüsselung aus). Ohne Ladepunkt
             sind beide null und das Diagramm zeichengleich zu vorher. */
          charging={ladeKreise.haus}
          chargingOwn={ladeKreise.eigen}
          /* Die Steuerzeile (Konzept b1, E2): am Rechner rechts unter der
             Leitkachel, am Telefon am Fuß der Bühne. Sie ist die einzige
             Fläche, die einen abweichenden Sollwert meldet; die Gründe stehen
             in ihrem Blatt „Warum?“. */
          steuerung={
            steuerzeileSichtbar ? (
              <ControlStrip
                view={controlView}
                ziel={zielZeile}
                variant="zeile"
                guard={guardView}
                spalten={steuerSpaltenView}
                isPhone={isPhone}
                onOpenSub={erzZeile && !erzeugerSteuern ? undefined : onOpenSub}
                erzeuger={erzZeile}
                anliegenBezug={site.id}
              />
            ) : null
          }
        />
      ),
    /* Die Kacheln (Konzept „Cockpit als Tagesfilm“). Die Leitkachel steht
       am Rechner in der Bühne und deshalb nicht noch einmal im Raster. */
    geld: flussFuehrt
      ? zeigt('geld') && heroView.money
        ? <KachelSpaet art="geld-zeile" bis={verlauf?.folgt ? verlauf.bis : null} money={heroView.money} onOpen={() => onOpenSub('erloese')} />
        : null
      : inSeite('geld') || geldImRaster
        ? null
        : geldKachel(false),
    fahrplan: fahrplanVerfuegbar ? (
      <KachelSpaet
        art="fahrplan"
        tag={buehneTag}
        kind={planKind}
        leer={planLoading && plan == null ? 'Der Plan wird geladen …' : planFailed ? 'Der Plan ist gerade nicht erreichbar.' : null}
        groesse="breit"
        onOpen={() => onOpenSub('fahrplan')}
      />
    ) : null,
    // Die Steuerung steht als Steuerzeile IN der Bühne (am Telefon und am Rechner).
    steuerung: null,
    strompreis: inSeite('strompreis') ? null : strompreisKachel(false),
    /* Die Kachel „Laden": reine Anzeige, der Kopf springt auf „Laden“
       (Konzept „Ein Ort fürs Laden" e1, §4.2), jede Zeile auf ihre Geräteseite. */
    laden: ladenView ? (
      <KachelSpaet
        art="laden"
        view={ladenView}
        kachel={{ groesse: 'breit', onOpen: () => onOpenSub('laden') }}
      />
    ) : null,
    kacheln: (
      <div className={layout.anpassen ? 'vp-kraster' : 'vp-k-gruppe'}>
        {kachelReihe.map((id) => (
          <Fragment key={id}>{id === '@geld' ? (geldImRaster ? geldKachel(false) : null) : kachelKnoten(id)}</Fragment>
        ))}
      </div>
    ),
    /* Zustand (vp-cockpit-unten-ux-n3 PR 3): leise, wenn gesund — EINE
       Zeile; laut nur mit Befund (Ursache + Hebel je Zeile). Der
       Modus-Fuß wohnt IN der Fläche (D6) — der Stack endet mit einer
       Karte statt mit einem baumelnden Absatz. Gated auf die geladene
       Übersicht: vor der ersten Antwort gäbe es nur erfundene
       „noch nicht verbunden"-Befunde. id="zustand" bleibt das
       Sprungziel des Schalen-Abzeichens. */
    zustand:
      ovSite != null && healthOhneDoppel.length > 0 ? (
        <div className="vp-cockpit-health" id="zustand">
          <ZustandCard
            items={healthOhneDoppel}
            lage={lageAnsage(lage, now)}
            kompakt
            onOpenSub={onOpenSub}
            onOpenModus={() => onOpenSub('steuerung')}
          />
        </div>
      ) : ovSite == null && overviewPending ? (
        <div className="vp-cockpit-health" id="zustand" aria-hidden="true">
          <Skeleton height={ZUSTAND_PLATZHALTER} radius="var(--vp-radius-lg)" />
        </div>
      ) : null,
  };

  const ausfallText = anlageAusfallSatz(ausfall, site.id);
  // Was Netzbetreiber, Direktvermarkter und Leitstelle gerade tun (EZ-8): Zeilen im Kopf „Status &
  // Warnungen“, nur solange es gilt - am Telefon in der Statuszeile neben dem Frische-Chip.
  const vorgabeBadges = erzStatus.map((st) => (
    <Badge key={st.key} variant={st.ton === 'warn' ? 'warn' : 'tint'} dot={st.ton === 'warn'} data-testid={`erzeuger-status-${st.key}`}>
      {st.text}
    </Badge>
  ));
  // §7.3 Stelle 1: eigener Chip, eigenes Vokabular ("Direktvermarktung · luox") - nie das Wort
  // „Direktvermarkter" der EZ-8-Anlagensteuerung (`erzStatus` oben), das ein ANDERES, hardware-
  // gestütztes Signal meint (Abgleich der beiden Felder ist ein eigener Auftrag).
  const direktvermarktungKopfChip = direktvermarktungKopfAnzeige ? (
    <Badge
      variant={direktvermarktungKopfAnzeige.farbe === 'gruen' ? 'ok'
        : direktvermarktungKopfAnzeige.farbe === 'bernstein' ? 'warn' : 'off'}
      dot
      data-testid="anlage-direktvermarktung-chip"
    >
      {DIREKTVERMARKTUNG} · {direktvermarktungKopfPartner}
    </Badge>
  ) : null;

  return (
    <>
      {/* Anwendungs-Programm Stufe 5: der geführte Dialog. Er hängt an der
          Seite (nicht am Anpassen-Modus), damit ein Speichern den Modus nicht
          aufreisst - der Kunde arrangiert weiter, wo er war. */}
      {eigenDialog && (
        <LazyBoundary fallback={null}>
          <EigeneAuswertungDialog
            open
            siteId={site.id}
            bearbeiten={eigenDialog.bearbeiten}
            onSpeichern={(def) => {
              layout.setzeEigene(def);
              setEigenDialog(null);
            }}
            onEntfernen={(id) => {
              layout.entferneEigene(id);
              setEigenDialog(null);
            }}
            onAbbrechen={() => setEigenDialog(null)}
          />
        </LazyBoundary>
      )}
      {/* vp-agg §2.5/C: der gerätefreie Gesamtwert-Assistent (Einstieg +
          Anzeige) ist aus der Cockpit-Bühne in die Auswertungen-/Verlauf-Fläche
          umgezogen (`MesswerteSection`). Die Cockpit-PV-Rolle (§2.4/B) bleibt
          hier - sie ist etwas anderes als ein frei zusammengestellter Wert. */}
      {/* Der Link „‹ Alle Anlagen" ist mit der Navigations-Runde „zwei
          Ebenen" ERSATZLOS entfallen (E3): der Pfad in der Kopfzeile
          („Portfolio › Solarpark Dachau ▾") IST der Rückweg, und zwei
          Rückwege auf einer Seite sind einer zu viel. */}

      {/* 1 · Kopf: Status + Warnungen bleiben oben sichtbar; Technik hinterm Zahnrad.
             Mobil-Umbau Stufe 2: am Telefon trägt die Topbar seit Stufe 1 die
             IDENTITÄT (Name als Wechsler + Zustands-Wort als Unterzeile), also
             ist dieser Block dort die zweite Kopie davon — er entfällt bis auf
             den Frische-Chip (die EINE Frischewahrheit, R4) und das Zahnrad.
             Die Überschrift bleibt als sr-only bestehen: 0 px hoch, aber die
             Seite verliert ihr Sprungziel nicht. */}
      <div className={`vp-page-head vp-anlage-head${isPhone ? ' is-phone' : ''}`}>
        {isPhone && <h1 className="vp-sr-only">{site.name}</h1>}
        <div className="titles">
          <h1>
            <span
              className={`vp-fleet-dot tone-${sentence?.tone ?? 'off'}`}
              aria-hidden="true"
            />
            {site.name}
          </h1>
          {ausfallText && !lageSpricht(lage) ? (
            <p className="vp-anlage-sentence tone-warn" data-testid="anlage-ausfall">{ausfallText}</p>
          ) : null}
          {lageSpricht(lage) ? null : !ausfallText && showSetup ? (
            // M5: der Leer-Zustand spricht nicht von "offline", sondern vom Weg.
            <p className="vp-anlage-sentence tone-warn">{SETUP_STATUS_LINE}</p>
          ) : ausfallText ? null : !showHeadSentence ? null : sentence ? (
            <p className={`vp-anlage-sentence tone-${sentence.tone}`}>{sentence.text}</p>
          ) : overviewFailed ? (
            <p className="vp-anlage-sentence tone-off">
              Der Status Ihrer Anlage konnte gerade nicht geladen werden.
            </p>
          ) : showStack ? (
            // Der Stapel steht schon, die Statuszeile kommt (Rang 4a). Im Normalfall (Ton „ok“, Fluss mit Werten) spricht
            // sie gar nicht (`headSentenceVisible`): eine sichtbare Platzhalterzeile würde beim Eintreffen verschwinden
            // und den ganzen Stapel anheben. Darum nur ein Hinweis für Vorlesegeräte; die Zeile erscheint nur, wenn sie
            // etwas zu sagen hat.
            <p className="vp-sr-only" role="status">Status wird geladen …</p>
          ) : (
            <p className="vp-anlage-sentence tone-off">Status wird geladen …</p>
          )}
        </div>
        <div className="vp-anlage-badges">
          {/* R4: the ONE freshness chip of the merged home (head sentence +
              chip; the hero/board dim on `stale` from the same signal). */}
          {/* ⚠ AM TELEFON WOHNT DER CHIP IN EINEM RESERVIERTEN RAHMEN
              (Bewegung · P7). Er trifft erst mit den Übersichts-Daten ein und
              belegt bei 375 px eine eigene Zeile — bis P7 schob dieses
              Eintreffen den halben Bildschirm um 30 px nach unten (gemessener
              größter Einzelsprung des App-Starts, CLS 0,308). Die Zeile steht
              deshalb von Anfang an da; solange der Chip unbekannt ist, hält
              ein UNSICHTBARER Zwilling genau seine Höhe frei. Er misst sich
              selbst — hier steht keine Pixelzahl, die veralten kann.
              Geometrie und Begründung: `components/CockpitBlocks.css`. */}
          {isPhone && !showSetup ? (
            <span className="vp-anlage-chipzeile">
              {chip ? (
                <Badge variant={chip.tone} dot>
                  {chip.label}
                </Badge>
              ) : (
                <Badge aria-hidden="true" style={{ visibility: 'hidden' }}>
                  &nbsp;
                </Badge>
              )}
              {vorgabeBadges}
              {direktvermarktungKopfChip}
            </span>
          ) : (
            <>
              {chip ? (
                <Badge variant={chip.tone} dot>
                  {chip.label}
                </Badge>
              ) : showStack && overviewPending ? (
                // Der Frische-Chip kommt mit der Übersichts-Zeile (Rang 4a): sein Platz steht von Anfang an da, damit
                // die Abzeichen daneben beim Eintreffen nicht rücken.
                <Badge aria-hidden="true" style={{ visibility: 'hidden' }}>
                  Stand gerade eben
                </Badge>
              ) : null}
              {!showSetup && vorgabeBadges}
              {!showSetup && direktvermarktungKopfChip}
            </>
          )}
          {/* Stammdaten-Abzeichen: sie ändern sich nie und beantworten keine Tagesfrage — am
              Telefon wohnen sie in den Einstellungen. Hat die Anlage eine laufende
              Direktvermarktung, übernimmt deren reicherer Chip (Partner + Statuspunkt, §7.3
              Stelle 1) diese Aussage - zwei Abzeichen für dieselbe Vermarktungsart wären doppelt. */}
          {!isPhone && !direktvermarktungKopfChip && <Badge variant="tint">{hochlastGewaehlt ? anwendungLabel('atypische-netznutzung') : plantKindLabel(site.plantKind)}</Badge>}
          {/* Netzladen betrifft einen Speicher - eine Erzeugeranlage, die VoltPilot nur liest, hat keinen, und
              eine Anlage ohne Speicher-Rolle auch nicht (Konzept `vp-cockpit-privat-konzept`, N3). */}
          {!isPhone && !erzZeile && mitSpeicher !== false && <NetzladenBadge erlaubt={site.netzladenErlaubt} small />}
          <div className="vp-anlage-actions" onPointerEnter={() => void ladeAnpassen()}>
            {/* Anwendungs-Programm Stufe 3 (E4): der Einstieg in den
                Anpassen-Modus wohnt in der Cockpit-Kopfzeile - dort, wo der
                Kunde auf das Cockpit schaut, das er anordnen will. Er erscheint
                nur, wenn es einen Stapel zum Anordnen gibt. */}
            {showStack && !layout.anpassen && (
              <Recht aktion="cockpit.anpassen" still><button
                type="button"
                className="vp-gear-btn"
                onClick={layout.start}
                aria-label="Cockpit anpassen"
                title="Cockpit anpassen"
              >
                <Icon name="sliders" size={18} />
              </button></Recht>
            )}
            <button
              type="button"
              className="vp-gear-btn"
              onClick={() => onOpenSub('technik')}
              aria-label="Einstellungen"
              title="Einstellungen"
            >
              <Icon name="settings" size={18} />
            </button>
          </div>
        </div>
      </div>

      {!showSetup && <LageStreifen bild={lage} now={now} isPhone={isPhone} onNeuVersuchen={lageZugang.neuVersuchen} />}

      {hochlastPruefung && hochlastOffen === site.id && (
        <Fehlergrenze>
          <Suspense fallback={null}>
            <HochlastzeitenBlatt
              siteId={site.id}
              anlage={site.name}
              pruefung={hochlastPruefung}
              onClose={() => setHochlastOffen(null)}
              onLastspitzen={isPeakLead ? () => {
                setHochlastOffen(null);
                onOpenSub('lastspitzen');
              } : null}
            />
          </Suspense>
        </Fehlergrenze>
      )}

      {ovSite?.batteryWithoutDevice && (
        <div className="vp-alert vp-alert-warn" style={{ marginBottom: 'var(--vp-space-4)' }}>
          {BATTERY_NO_DEVICE_WARNING}
        </div>
      )}

      {decided && (ersteWerteSteht || ortOhneAdresse || ovSite?.boxGeloestHinweis) && (
        <Fehlergrenze>
          <Suspense fallback={null}>
          <AnlageHinweise
            key={site.id}
            site={site}
            ersteWerte={ersteWerteSteht}
            standort={ortOhneAdresse}
            boxGeloest={ovSite?.boxGeloestHinweis ?? null}
            onGespeichert={() => {
              setReloadKey((k) => k + 1);
              onReload(site.id);
            }}
          />
          </Suspense>
        </Fehlergrenze>
      )}

      {decision === 'pending' ? (
        /* ===== Zwischenzustand: die Entscheidungs-Eingaben laufen noch =====
           Der eigentliche Fix (Captain-Nachtrag 06.08.2026): solange
           `/entities`/`/topology`/die Übersichts-Zeile noch laufen, wird KEIN
           Layout gewählt - weder der Modul-Stapel noch der Einrichtungspfad
           noch der „nicht zugeordnet"-Endzustand. Layout-stabil, ruhig,
           begrenzt (siehe die knappe Frist oben in `decisionTimedOut`). */
        <AnlagePending />
      ) : decision === 'error' ? (
        /* ===== Ehrlicher Fehlerzustand statt Dauer-Spinner ================
           Ein entscheidungskritischer Abruf ist fehlgeschlagen ODER die
           knappe Frist ist überschritten - beides wird wie „fertig"
           behandelt: kein endloses Warten, sondern Wiederholen. */
        <ErrorState
          message="Diese Anlage konnte gerade nicht geladen werden. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut."
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      ) : showSetup ? (
        /* ===== M5 · Der Leer-Zustand IST der Einrichtungspfad =============
           Ausprägung "Neu / leer" (report §3): keine Entitäten, keine Modi,
           noch nie Daten - also keine Platzhalter-Karten, sondern die drei
           Schritte zum fertigen EMS. */
        <Fehlergrenze>
          <Suspense fallback={<AnlagePending />}>
            <AnlageSetup
              site={site}
              deviceCount={ovSite?.deviceCount ?? 0}
              onlineCount={ovSite ? ovSite.onlineCount : null}
              onOpenSteuerung={() => onOpenSub('steuerung')}
              onOpenGeraete={() => onOpenSub('modell')}
              onStay={setSetupPinned}
            />
          </Suspense>
        </Fehlergrenze>
      ) : showStack ? (
        /* ===== v3 M2 · Das Live-Cockpit ==================================
           Der Hero trägt das BESTEHENDE Energiefluss-Diagramm groß und
           zentral (kein neues "Energie-Rad", BUILD.md §2) mit Autarkie/
           Eigenverbrauch als Ringen, dem Geld des Zeitraums und der einen
           Fahrplan-Zeile. Darunter das Widget-Raster: eine kompakte Kachel
           je Block/Modus, die WIRKLICH etwas beisteuert - ein Tipp öffnet
           ihr Modal (Jetzt | Verlauf). Was kein Modus und keine Quelle
           beisteuert, erscheint nicht - auch nicht als leere Karte.

           Der senkrechte Takt gehoert dem STAPEL, nicht den Bausteinen
           (`.vp-cockpit-stack` in CockpitBlocks.css): vorher brachte jeder
           Block seinen eigenen Aussenabstand mit und drei brachten gar keinen,
           also standen Kacheln, Boersenpreis und Fahrplan mit 0 px
           aneinander.

           `staffel` ist NUR beim ersten Bild dieser Sitzung gesetzt
           (Bewegungs-Programm P4 auf der Erinnerung von P6, `src/staffel.ts`)
           - danach ist es die leere Zeichenkette und der Stapel rendert
           Zeichen fuer Zeichen wie vorher. Der Versatz je Karte samt Deckel 8
           steht als reines CSS im P6-Block von `src/index.css`. */
        <div className={mitStaffel('vp-cockpit-stack', staffel)}>
          {sticky && !layout.anpassen && (
            <MobileStickyHead head={sticky} shown={scrolledPastMoney} />
          )}

          {/* „Auto steckt · Jetzt schnell laden“ (Kapitän 07.11.2026, F3 b): die
              eine Handlung im Cockpit, nur solange ein Auto steckt und „Schnell“
              etwas ändert, nur für Privatkunden. Beim Anordnen ruht sie. */}
          {!layout.anpassen && ladungLaeuft && (
            <Fehlergrenze>
            <Suspense fallback={null}>
            <SchnellLadenZeile
              siteId={site.id}
              charging={charging}
              betriebsart={betriebsart}
              ladepunktAnzahl={ladepunktAnzahl}
              nowMs={now.getTime()}
              onGesendet={() => {
                // Die Box meldet alle 15 s; nicht erst mit dem nächsten Takt lesen (wie die Steuerung).
                const id = site.id;
                for (const ms of [4000, 12_000, 25_000]) {
                  window.setTimeout(() => {
                    if (id !== siteIdRef.current) return;
                    api.siteChargers(id).then((c) => id === siteIdRef.current && setCharging(c), () => {});
                  }, ms);
                }
              }}
            />
            </Suspense>
            </Fehlergrenze>
          )}

          {/* Anwendungs-Programm Stufe 3 · der ANPASSEN-Modus (E4). Er liegt
              INLINE über dem echten Cockpit: der Kunde sieht beim Anordnen,
              was er anordnet. Am Telefon ist es dieselbe Baustein-Menge als
              Liste - auf 375 px ist ein Overlay über einem Diagramm nicht
              bedienbar. */}
          {A && (
            <A.AnpassenLeiste
              quelle={layout.resolved.quelle}
              resetSatz={layout.resetSatz}
              dirty={layout.dirty}
              saving={layout.saving}
              fehler={layout.fehler}
              band={layout.band}
              alsVorgabe={layout.alsVorgabe}
              onAlsVorgabe={layout.setAlsVorgabe}
              onFertig={layout.fertig}
              onAbbrechen={layout.abbrechen}
              onZuruecksetzen={layout.zuruecksetzen}
            />
          )}
          {/* Anwendungs-Programm Stufe 5: der EINE Weg zu einer eigenen
              Auswertung. Er steht im Anpassen-Modus, weil eine eigene Kachel
              genau das ist - eine Anordnungs-Entscheidung des Kunden. Seit
              Steuerung Stufe 8 steht er dort OHNE vorheriges Einschalten
              (Captain 25.08.2026: „Beobachten/Auswertung nur im Cockpit"). */}
          {layout.anpassen && (
            <div className="vp-eigen-neu">
              <Recht aktion="auswertung.anlegen"><Button
                variant="ghost"
                onClick={() => setEigenDialog({ offen: true, bearbeiten: null })}
                disabled={eigenDeckelSatz(layout.eigene.length) != null}
              >
                + Eigene Auswertung
              </Button></Recht>
              {/* vp-agg §2.5/C: „+ Gesamtwert" ist aus der Cockpit-Bühne entfernt
                  und lebt jetzt in „Verlauf › Messwerte" (der gerätefreie
                  Summenwert gehört zu den Auswertungen, nicht auf die Bühne). */}
              <p className="vp-eigen-hinweis">
                {eigenDeckelSatz(layout.eigene.length) ??
                  (layout.eigene.length === 0 ? EIGEN_LEER_SATZ : null)}
              </p>
            </div>
          )}
          {A && isPhone && (
            <A.AnpassenListe
              zeilen={layout.zeilen}
              onVerschieben={layout.verschieben}
              onSichtbar={layout.setSichtbar}
              onLead={layout.setLead}
              extra={eigenStift}
            />
          )}

          {/* Der Stapel entsteht aus der AUFGELÖSTEN Reihenfolge (Katalog ->
              Preset -> Vorgabe -> Eigen). Ohne gespeicherte Zeile ist das
              Zeichen für Zeichen die frühere hart codierte Folge. */}
          {A
            ? layout.resolved.order.map((id) => {
                const node = istEigen(id) ? eigenerKnoten(id) : bausteinNodes[id];
                const zeile = !isPhone ? layout.zeilen.find((z) => z.id === id) : undefined;
                if (zeile) {
                  return (
                    <A.AnpassenHuelle
                      key={id}
                      zeile={zeile}
                      /* Status und Steuerung wohnen im Kopf bzw. in der
                         Bühne und haben keinen eigenen Knoten. Ihre ZEILE
                         erscheint trotzdem - sonst ließen sie sich am Rechner
                         nicht ausblenden. */
                      note={node == null ? ortsHinweis(id) : null}
                      onVerschieben={layout.verschieben}
                      onSichtbar={layout.setSichtbar}
                      onLead={layout.setLead}
                      extra={eigenStift(zeile)}
                    >
                      {node ?? undefined}
                    </A.AnpassenHuelle>
                  );
                }
                if (node == null) return null;
                return <Fragment key={id}>{mitMessstellenWeg(id, node)}</Fragment>;
              })
            : stapelMitRaster(layout.resolved.order, (id) => {
                const node = istEigen(id) ? eigenerKnoten(id) : bausteinNodes[id as BausteinId];
                return node == null ? node : mitMessstellenWeg(id, node);
              },
              isPhone ? leitArt : null,
              flussFuehrt ? GELD_ALS_ZEILE : undefined)}
          {/* Hat der Kunde die Bühne ausgeblendet, steht der Weg am Fuß des Stapels statt gar nicht. */}
          {!layout.resolved.order.includes('energiefluss') && (
            <>
              <CockpitMessstellenWeg siteId={site.id} misst={misstHier} />
              <CockpitStringHinweise siteId={site.id} />
            </>
          )}

          {/* „Ausgeblendet (n)" bleibt erreichbar (§3.4) - ausblenden darf
              kein Weg ohne Rückweg sein. Am Telefon steht die Reihe schon in
              der Liste oben. */}
          {A && !isPhone && (
            <A.AusgeblendetZeile
              zeilen={layout.zeilen.filter((z) => !z.sichtbar)}
              onVerschieben={layout.verschieben}
              onSichtbar={layout.setSichtbar}
              onLead={layout.setLead}
              extra={eigenStift}
            />
          )}

          {/* Der zweite Weg ins Anpassen (Konzept „Cockpit als Tagesfilm“): am
              Ende des Cockpits, wo der Blick nach den Kacheln ankommt. */}
          {!layout.anpassen && (
            <div className="vp-cockpit-anpassen-reihe" onPointerEnter={() => void ladeAnpassen()}>
              <Button variant="ghost" onClick={layout.start}>
                <Icon name="sliders" size={18} />
                Cockpit anpassen
              </Button>
            </div>
          )}

          {/* vp-agg §2.5/C: die zusammengestellten Werte (Gesamtwerte) sind aus
              der Cockpit-Bühne nach „Verlauf › Messwerte" umgezogen - Einstieg
              und Anzeige leben dort gemeinsam (`MesswerteSection`). Die
              Cockpit-PV-Rolle unter dem Fluss (§2.4/B) bleibt hiervon
              unberührt. */}
        </div>
      ) : (
        /* ===== Ehrlicher Endzustand: Anlage MIT Daten, ohne Komponenten ====
           Captain-Nachtrag 06.08.2026 §3: der automatische v2-Backfill
           überspringt eine Anlage ohne EINDEUTIGES Gateway-Gerät (kein Gerät
           oder mehrere) - sie bleibt un-migriert, obwohl sie längst misst
           (eine Anlage ohne Gerät landet stattdessen im M5-Einrichtungspfad
           oben). Kein Ersatz-Layout mehr, das gleich wieder verschwindet -
           die NEUE Schale, plus eine ruhige, benennende Zeile und der
           konkrete Hebel (Anlagen-Modell / Zuordnung). */
        <AnlageUnassigned onOpenModell={() => onOpenSub('modell')} />
      )}

      {/* Wer nur eine Anlage hat, sieht keine Übersicht: Anzeige und Nachweis stehen darum auch hier. */}
      {hochlastFristen.length > 0 && (
        <div className="vp-hlz-cockpit">
          <Suspense fallback={null}>
            <HochlastFristen fristen={hochlastFristen} />
          </Suspense>
        </div>
      )}

      {/* Single-Anlage customers have no Übersicht/Anlagen-Liste; their way to
          a SECOND Anlage is the always-visible "＋ Anlage hinzufügen" action in
          the shell header (App.tsx / AppShell, gated by showAddAnlageButton).
          From the second Anlage on, the list and fleet Übersicht carry it. */}
    </>
  );
}

/**
 * Der ruhige Zwischenzustand, solange die Entscheidungs-Eingaben laufen
 * (Captain-Nachtrag 06.08.2026): weder v1 noch der Modul-Stapel - ein
 * layout-stabiler Platzhalter, der weder wie das eine noch wie das andere
 * aussieht, damit nie eine Fassung zu sehen ist, die gleich wieder
 * verschwindet. Die Kopf-Informationen (Name, Status-Satz, Badges) bleiben
 * unverändert sichtbar - sie sind bereits Teil des immer gerenderten Kopfs.
 */
function AnlagePending() {
  return (
    <div className="vp-anlage-pending" role="status" aria-live="polite" aria-busy="true">
      <span className="vp-note vp-sr-only">Wird geladen…</span>
      <Skeleton height={420} radius="var(--vp-radius-lg)" />
      <div className="vp-anlage-pending-grid">
        <Skeleton height={96} radius="var(--vp-radius-md)" />
        <Skeleton height={96} radius="var(--vp-radius-md)" />
        <Skeleton height={96} radius="var(--vp-radius-md)" />
      </div>
    </div>
  );
}

/**
 * Der ehrliche Endzustand einer Anlage, die MISST, aber (noch) keiner
 * v2-Komponente zugeordnet ist (Captain-Nachtrag 06.08.2026 §"Was entfällt"
 * Punkt 3). Der einzige heute bekannte Weg dorthin: der automatische Backfill
 * überspringt eine Anlage ohne EINDEUTIGES Gateway-Gerät (kein Gerät oder
 * mehrere) - eine Mehr-Geräte-Anlage bleibt dann un-migriert, obwohl sie
 * längst Daten liefert. Der frühere v1-Zonen-Dashboard-Rückfall ist mit
 * dieser Umstellung ENTFALLEN (kein Ersatz-Layout) - an seine Stelle tritt
 * diese ruhige, benennende Zeile mit dem konkreten Hebel, nie ein leeres
 * weißes Feld und nie ein Dauer-Spinner.
 */
function AnlageUnassigned({ onOpenModell }: { onOpenModell: () => void }) {
  return (
    <Card padding="lg" radius="lg" accent="primary" className="vp-resume-banner vp-anlage-unassigned">
      <div style={{ display: 'flex', gap: 'var(--vp-space-4)', flex: '1 1 360px', minWidth: 0 }}>
        <IconTile category="primary" size={48}>
          <Icon name="layers" size={22} />
        </IconTile>
        <div style={{ minWidth: 0 }}>
          <h4 style={{ marginBottom: 4 }}>Diese Anlage ist noch nicht zugeordnet</h4>
          <p className="vp-muted" style={{ margin: 0 }}>
            Ihre Anlage sendet bereits Messwerte, aber die Komponenten (PV, Speicher, Netz)
            fehlen - vermutlich, weil mehrere Geräte gemeldet werden. Ordnen Sie sie unter
            „{AUFBAU_REITER}“ zu.
          </p>
        </div>
      </div>
      <Button variant="primary" onClick={onOpenModell}>
        Zuordnung öffnen
      </Button>
    </Card>
  );
}
