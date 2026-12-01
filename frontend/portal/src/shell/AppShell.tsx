import { KundenbereichEndeHinweis } from '../components/KundenbereichEndeHinweis';
import { UnterstuetzungBanner } from '../components/UnterstuetzungBanner';
import { aktiveKundenbereiche, kannTechnikSchalterSehen, useRollen, useTechnikSchalter } from '../rollen';
import { useIsDesktop } from '../useIsPhone';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Badge } from '../../designsystem/components/core/Badge';
import { Icon } from '../../designsystem/components/core/Icon';
import { FUNKTIONEN_EINTRAG } from '../messenEinstieg';
import { NavItem } from '../../designsystem/components/shell/NavItem';
// Die BESCHNITTENE Wortmarke (640x152, 9 kB), nicht die 292-kB-Bestandsdatei
// (Perf-Review `vp-cockpit-perf-p7` §2 U3): die grosse Datei traegt einen
// grosszuegigen transparenten Rand und lud KALT VOR der ersten API-Welle -
// 292 kB, die auf Mobilfunk um Bandbreite und Verbindungsplaetze konkurrierten,
// fuer ein Bild, dessen sichtbarer Teil ~40 % der Flaeche fuellt. Die
// Wortmarke ist laut `designsystem/assets/README.md` genau dafuer angelegt
// (und die Anmeldeseite benutzt sie seit dem 23.08. schon).
import logoUrl from '../../designsystem/assets/voltpilot-wordmark.png';
import { currentUser, logout } from '../auth';
import type { Tenant } from '../admin/adminApi';
import {
  MAIN_PAGES,
  PLATTFORM_ROOMS,
  PLATFORM_PAGES,
  navPageFor,
  isPlattformBereich,
  isGeraeteBereich,
  PORTFOLIO_PAGE,
  pageLabel,
  STANDORT_PAGE,
  type PageId,
} from '../nav';
import {
  bottomBarSlots,
  HELP_ITEM,
  type AnlageSidebar,
  type EbenenBereichId,
  type EbenenLeistenKachel,
  type NavTarget,
  type SidebarItem,
} from '../ebenenNav';
import type { HealthBadge } from '../health';
import { VpPicker } from '../components/VpPicker';
import type { VpOption } from '../picker/optionen';
import type { AnlagenSub, Route } from '../nav';
import { HealthBadgeButton } from './HealthBadgeButton';
import { GlockeButton } from './GlockeButton';
import { ADMIN_SUCHE_PLATZHALTER, ADMIN_SUCHE_SUCHTEXT, adminSucheOptionen, adminSucheWert, adminSucheZiel } from './adminSuche';
import { meldungenApi, zaehltAlsOffen } from '../meldungenApi';
import './Shell.css';
import { HelpProvider, HelpLink } from '../help/HelpProvider';
import type { HelpArticleId } from '../help/model';

// Das Rollen-Wort zum Kopf des Avatar-Menüs (behebt M8) - ABSICHTLICH ein kleiner, lokaler Auszug
// aus `rechte.ts` (`ROLLE_KUNDENWORT`/`ROLLE_NOETIG_REIHENFOLGE`) statt eines Imports: die Schale
// liegt im Einstiegs-Bündel (Bewegungs-Programm P0, `test/bundle-smoke.sh`), `rechte.ts` zieht mit
// seiner Rechte-Ableitung mehrere tausend Zeilen nach - für ein einzelnes Anzeige-Wort zu teuer.
// Niedrigste zuerst, dieselbe Liste wie `ROLLE_NOETIG_REIHENFOLGE` (rechte.ts) - die größte
// vorhandene Rolle gewinnt. „Einsicht" steht dort absichtlich nicht drin (siehe dessen Kommentar).
const AVATARMENU_ROLLEN: readonly [string, string][] = [
  ['leser', 'Leser'],
  ['bearbeiter', 'Bearbeiter'],
  ['bedienberechtigt', 'Bedienberechtigt'],
  ['energiemanager', 'Energiemanager'],
  ['kundenadministrator', 'Kundenadministrator'],
  ['voltpilot_betrieb', 'VoltPilot-Betrieb'],
];

/**
 * Die Anlagen-Navigation der Schale — seit der Navigations-Runde „zwei Ebenen"
 * (Konzept `data/vp-portfolio-konzept-r2` §5.5, Captain-Entscheide E3/E4 vom
 * 25.08.2026) sind es die FÜNF BEREICHE aus `ebenenNav.ts`, der Pfad
 * („Portfolio › Solarpark Dachau ▾") in der Kopfzeile und der Fuß
 * (Hilfe & Kontakt).
 *
 * Was dabei ERSATZLOS entfallen ist: die Anlagen-Picker-KARTE der Seitenleiste
 * (der Umschalter wohnt im Pfad), der Link „‹ Alle Anlagen" (der Pfad IST der
 * Rückweg) und die farbigen Anwendungs-Gruppen (ihre Ansichten sind Reiter
 * geworden). Die Seitenleiste ändert ihre FORM damit nie: Portfolio · fünf
 * Bereiche · Fuß.
 */
export interface AnlageNav {
  /** The Anlage in scope (the switcher's current value). */
  siteId: string;
  siteName: string;
  /** All Anlagen of the tenant; 2+ turn the label into a real switcher. */
  sites: { id: string; name: string }[];
  /**
   * Die ANGEREICHERTEN Zeilen des Anlagen-Pickers (`anlagenWahl.anlagenOptionen`):
   * je Anlage Gesundheits-Punkt + Nebenzeile, plus die Flotten-Zeile ganz oben.
   *
   * ⚠ Sie kommen FERTIG von aussen - die Schale rechnet keine Gesundheit. Eine
   * zweite Ableitung liesse Kopfzeile und Liste über dieselbe Anlage
   * Verschiedenes behaupten. Fehlen sie (älterer Aufrufer), fällt der Picker
   * auf blosse Namen zurück.
   */
  siteOptions?: VpOption[];
  onSelectSite: (siteId: string) => void;
  /** Das Bereichs-Modell (`anlageSidebar`), hier NIE neu abgeleitet. */
  sidebar: AnlageSidebar;
  /** Welcher BEREICH gerade offen ist (`activeAreaKey`). */
  activeKey: string | null;
  onOpenSub: (sub: AnlagenSub | null) => void;
  onOpenPage: (page: PageId) => void;
  /** Der Rückweg auf die Flotten-Ebene; null = es gibt keine. */
  onOpenFleet: (() => void) | null;
  /**
   * UEMS AP-01 IP-5: die Glieder des Pfades VOR dem Anlagennamen
   * („Ahrenberg › Werk Ahrenberg ›", `betriebsart.kopfPfad`); jedes ist auch
   * eine Zeile des Umschalters (`wert`). Absent = der Rückweg von heute
   * (`onOpenFleet` unter `fleetLabel`).
   */
  pfad?: PfadEintrag[];
  /**
   * N2 (Konzept „Navigation aus einem Guss“): der Weg EINE Ebene höher, ganz oben in der Seitenleiste („‹ Werk
   * Ahrenberg“) — er ersetzt dort den Eintrag der Flotte. `null` = es gibt keine Ebene darüber; absent = wie bisher.
   */
  hoch?: PfadEintrag | null;
  /** The aggregated plant state; null = not known yet (no badge is shown). */
  health: HealthBadge | null;
  /**
   * Die Oberfläche der Anlage (`useAnlageSurface`) ist noch nicht da: „Fahrplan" und „Ladevorgänge" kommen erst mit
   * ihr. Die Schale hält dann den Platz des zweiten Bereichs frei (eine Zeile in Eintragshöhe), damit Verlauf,
   * Steuerung und Anlage beim Eintreffen nicht um eine Zeile nachrücken.
   */
  bereicheLaden?: boolean;
}

/**
 * Die Telefon-Leiste der Unternehmens- oder Standort-Ebene (UEMS AP-01 IP-7,
 * E4 = A). Die Kacheln kommen FERTIG aus `ebenenNav.ebenenLeiste` — Bereiche
 * mit Seite, erst ab drei; die Schale leitet hier nichts ab.
 */
export interface EbenenLeisteNav {
  /** Der Name der Leiste („Bereiche des Unternehmens Kunststoffwerk Ahrenberg GmbH"). */
  titel: string;
  /** Die Kacheln: am Standort je ein Bereich, am Unternehmen je eine Gruppe (`ebenenNav.ebenenLeiste`). */
  kacheln: EbenenLeistenKachel[];
  /** Welcher Bereich gerade offen ist (`ebenenAktiv`) — hervorgehoben ist die Kachel, die ihn trägt. */
  aktiv: EbenenBereichId | null;
  /**
   * Welcher Eintrag leuchtet (`ebenenNav.aktiverEintrag`) — die Einträge der Flotte meinen Seiten, nicht Bereiche.
   * Absent = der Eintrag, der `aktiv` trägt.
   */
  aktivKey?: string | null;
  /** N2: der Weg eine Ebene höher über den Einträgen („‹ Ahrenberg“ am Standort); `null`/absent = keiner. */
  hoch?: PfadEintrag | null;
  onOpen: (ziel: Route) => void;
}

/** Ein Glied des Pfades in der Kopfzeile (UEMS AP-01 IP-5). */
export interface PfadEintrag {
  /** Zugleich der Wert seiner Zeile im Anlagen-Umschalter. */
  wert: string;
  label: string;
  onOpen: () => void;
}

/**
 * Der Wert, mit dem der Umschalter die FLOTTEN-Ebene meint - wortgleich mit
 * `anlagenWahl.ALLE_ANLAGEN` (die Zeilen kommen von dort). Wie sie HEISST,
 * sagt `fleetLabel`; hier steht nur ihr Schlüssel.
 */
const ALL_SITES = '__all__';

/**
 * The unified dashboard shell: left sidebar (primary navigation, identical for
 * both roles; Portal-Admins additively get the "Plattform" group), top bar
 * (breadcrumb, tenant context, user menu) and the main content area.
 *
 * Seit E4 hat das TELEFON keine „Mehr"-Klappe mehr: die Leiste trägt die fünf
 * Bereiche der Anlage, und Hilfe · Abmelden · Plattform wohnen im Avatar-Menü.
 * Auf der Flotten-Ebene gibt es GAR KEINE Leiste — dort navigieren die Reiter
 * der Portfolio-Seite.
 */
export function AppShell({
  page,
  onNavigate,
  isAdmin,
  showOverview,
  showPortfolio,
  fleetLabel = PORTFOLIO_PAGE.label,
  showAddAnlage,
  onAddAnlage,
  onFunktionen,
  counts,
  tenants,
  tenantOverride,
  onTenantChange,
  onKundeOeffnen,
  anlage = null,
  ebenen = null,
  ortsPfad = null,
  helpArticle = null,
  children,
  ohneStandort = false,
  teilansicht = null,
}: {
  ohneStandort?: boolean;
  teilansicht?: string | null;
  page: PageId;
  onNavigate: (page: PageId) => void;
  isAdmin: boolean;
  /** Show the "Übersicht" nav item (fleet customers + admins only). */
  showOverview: boolean;
  /**
   * Zeigt die Schale die FLOTTEN-EBENE (das Portfolio) als Punkt — und ist die
   * Landung damit dort? Er ersetzt „Übersicht" (dann ist `showOverview` false).
   */
  showPortfolio: boolean;
  /**
   * Wie die Flotten-Ebene HEISST (`betriebsart.fleetLabel`): „Portfolio" beim
   * Betreiber, „Meine Anlagen" beim Endkunden — nur das WORT folgt der
   * Tonalität, die Ebene gibt es genau einmal.
   */
  fleetLabel?: string;
  /**
   * UEMS AP-01 IP-5: der Pfad einer Seite OHNE Anlage — die Standort-Übersicht
   * („Ahrenberg › Werk Ahrenberg") und die Unternehmens-Übersicht („Ahrenberg").
   * `null` = wie heute der Seitenname.
   */
  ortsPfad?: { vor: PfadEintrag[]; hier: string } | null;
  /**
   * Show the always-visible "＋ Anlage hinzufügen" header action. Scoped to a
   * single-Anlage customer (see `showAddAnlageButton`) - their only obvious way
   * to a second Anlage, reachable from every page.
   */
  showAddAnlage: boolean;
  /** Open the "Anlage anlegen" one-flow drawer (hosted by the caller). */
  onAddAnlage: () => void;
  /**
   * AP-01 E5 = A: „Funktionen“ im Avatar-Menü führt zur Karte „Funktionen“ der Übersicht. Ohne Ziel (Anlage-
   * oder Bestands-Landung, keine Karte) gibt es den Eintrag nicht.
   */
  onFunktionen?: () => void;
  counts: { sites: number | null; devices: number | null };
  /** Admin only: tenants for the context switcher. */
  tenants: Tenant[];
  /** Admin only: the selected tenant id ('' = Alle Mandanten). */
  tenantOverride: string | null;
  onTenantChange: (tenantId: string | null) => void;
  /**
   * Admin: ein Kunde aus der Suche oben öffnet seine Kundensicht — derselbe Sprung wie „Wie der Kunde es sieht“
   * in der Kundenakte (Mandant setzen UND dorthin navigieren). Fehlt er, setzt die Suche nur den Mandanten.
   */
  onKundeOeffnen?: (tenantId: string) => void;
  /** Die Anlagen-Navigation (fünf Bereiche + Pfad); null = keine Anlage offen. */
  anlage?: AnlageNav | null;
  /**
   * UEMS AP-01 IP-7: die Telefon-Leiste der Unternehmens- oder Standort-Ebene;
   * null = keine (unter drei Bereichen mit Seite). In einer Anlage gilt IHRE Leiste.
   */
  ebenen?: EbenenLeisteNav | null;
  helpArticle?: HelpArticleId | null;
  children: React.ReactNode;
}) {
  const user = currentUser();
  const { benutzerLesen, selbst } = useRollen();
  const [technikAn, setTechnikAn] = useTechnikSchalter();
  const zeigeTechnikSchalter = kannTechnikSchalterSehen();
  const [menuOpen, setMenuOpen] = useState(false);
  /**
   * Der `title` eines Seitenleisten-Eintrags ist ein NATIVER Tooltip des
   * Browsers: er steht am Mauszeiger, nicht am Eintrag, und bleibt stehen,
   * bis die Maus sich bewegt - rücken die Einträge unter dem ruhenden Zeiger
   * nach (die Bereiche einer Anlage kommen erst mit ihrer Oberfläche), hängt
   * er irgendwo in der Seite (Befund vom 02.11.2026: ein dunkles „Fahrplan"
   * über der Brotkrume). Darum trägt ein Eintrag den bloßen Namen nur dort
   * als Titel, wo sein Text NICHT zu sehen ist: in der Symbolleiste am Tablet
   * (721–1023 px, `Shell.css` versteckt `.vp-nav-lbl`). Auf dem Rechner ist
   * der Name sichtbar, ein Tooltip mit demselben Wort sagt nichts. Bleiben
   * darf, was MEHR sagt als der sichtbare Text: der Satz zum Abzeichen, die
   * Frage einer Ebene, das „Zurück zu".
   */
  const labelSichtbar = useIsDesktop();
  const navTitel = (label: string, zusatz?: string | null, trenner = ' – '): string | undefined =>
    zusatz ? `${label}${trenner}${zusatz}` : labelSichtbar ? undefined : label;

  // Alerting Scheibe 1 (Entscheid 4A): "N Meldungen dieser Anlage" im Popover der
  // Zustands-Anzeige - die Anzahl ihrer nicht erledigten Meldungen (§6.2).
  // Kunden-Alarmierung P4 (B9): dieselbe Regel wie an der Glocke und in der Übersicht (`zaehltAlsOffen`) - Hinweise
  // sind leise und zählen nirgends; bei genau einer führt der Link direkt zu ihr.
  const [anlageMeldungen, setAnlageMeldungen] = useState<{ anzahl: number; eine: string | null }>({ anzahl: 0, eine: null });
  const anlageSiteId = anlage?.siteId ?? null;
  useEffect(() => {
    if (!anlageSiteId) {
      setAnlageMeldungen({ anzahl: 0, eine: null });
      return;
    }
    let aktiv = true;
    meldungenApi
      .jetzt()
      .then((liste) => {
        if (!aktiv) return;
        const offen = liste.filter((m) => m.anlageId === anlageSiteId && zaehltAlsOffen(m));
        setAnlageMeldungen({ anzahl: offen.length, eine: offen.length === 1 ? offen[0].id : null });
      })
      .catch(() => {
        /* die Zustands-Anzeige zeigt ohne Link weiter, nie einen Fehler */
      });
    return () => {
      aktiv = false;
    };
  }, [anlageSiteId]);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const topbarRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const topbar = topbarRef.current;
    const app = topbar?.closest<HTMLElement>('.vp-app');
    if (!topbar || !app) return;
    const updateHeight = () => app.style.setProperty('--vp-topbar-height', `${topbar.getBoundingClientRect().height}px`);
    updateHeight();
    // The admin tenant picker adds a row on phones. Fixed cockpit summaries
    // follow the measured header, including font changes and picker resizing.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);

  // Navigation schliesst das Avatar-Menü.
  useEffect(() => {
    setMenuOpen(false);
  }, [page]);

  // Escape oder ein Klick daneben schliesst das Avatar-Menü.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [menuOpen]);

  const initials = (user.name || 'VP')
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  // Einstellungen Scheibe 1 (behebt M8): der Kopf des Avatar-Menüs nennt die Rolle, auf jeder
  // Breite - die GRÖSSTE Rolle der Person, derselben Reihenfolge wie `rolleNoetig` (rechte.ts).
  const rolle = [...AVATARMENU_ROLLEN].reverse().find(([k]) => selbst?.rollen.includes(k))?.[1];

  /**
   * ONE place that turns a nav target into navigation — sidebar, bottom bar and
   * the Avatar menu all go through it, so they can never drift.
   */
  const openTarget = (target: NavTarget) => {
    setMenuOpen(false);
    switch (target.kind) {
      case 'sub':
        anlage?.onOpenSub(target.sub);
        return;
      case 'page':
        // Inside an Anlage the page jump keeps its Anlage context; at fleet
        // level there is none, so the plain shell navigation carries it.
        if (anlage) anlage.onOpenPage(target.page);
        else onNavigate(target.page);
        return;
      case 'help':
        onNavigate('hilfe');
        return;
      case 'action':
      default:
        if (target.action === 'add-anlage') onAddAnlage();
        // B8 (Push auf geteilten Geräten): erst dieses Geräts Push-Abo beenden - sauber beim Server
        // abmelden und lokal aufräumen - dann die Keycloak-Abmeldung; bestmöglich, hält sie nie auf.
        // `../push` wird nur HIER gebraucht (nie beim Laden) - ein dynamischer Import hält es aus dem
        // Einstiegs-Chunk (test/bundle-smoke.sh). Die Kette hält die Reihenfolge exakt: `logout` läuft
        // erst, wenn das Nachladen UND das Aufräumen fertig sind - bei langsamem Netz wartet das
        // Abmelden länger, das Abo-Ende geht nie verloren; ein Nachlade-Fehler darf das Abmelden nie
        // aufhalten (bestmöglich, wie im Modul selbst).
        else void import('../push').then((m) => m.pushBeiAbmeldenAufraeumen()).catch(() => {}).finally(logout);
    }
  };

  /**
   * Leuchtet ein Eintrag der Ebene? Nach `aktivKey`, wo der Aufrufer ihn kennt (die Einträge der Flotte meinen Seiten),
   * sonst nach dem Bereich, den er trägt — Seitenleiste und Telefon-Leiste fragen dieselbe Funktion.
   */
  const eintragAktiv = (kachel: EbenenLeistenKachel) =>
    ebenen?.aktivKey !== undefined
      ? ebenen.aktivKey === kachel.key
      : ebenen?.aktiv != null && kachel.bereiche.includes(ebenen.aktiv);

  // Scheibe S1 §4.2: auf einer Seite der drei Räume (Plattform/Geräte/Benutzer),
  // ohne offene Anlage - die Telefon-Leiste trägt dann dieselben drei Räume
  // wie die Seitenleiste, statt der Ebenen-Kacheln eines Kunden.
  const aufPlattformRaum =
    isAdmin && !anlage &&
    (isPlattformBereich(page) || isGeraeteBereich(page) || PLATTFORM_ROOMS.some((r) => r.page === page));

  /**
   * Die Telefon-Leiste: in einer Anlage ihre fünf Bereiche (E4), auf der
   * Unternehmens- oder Standort-Ebene deren Bereiche mit Seite, erst ab drei
   * (UEMS AP-01 IP-7) — sonst keine: dann navigieren die Reiter der Seite, eine
   * zweite Leiste daneben wäre ein zweites Menü für dieselbe Ebene.
   */
  const barSlots: { key: string; label: string; icon: SidebarItem['icon']; badge: number | null; aktiv: boolean; oeffnen: () => void }[] =
    anlage
      ? bottomBarSlots(anlage.sidebar).map((item) => ({
          key: item.key,
          label: item.label,
          icon: item.icon,
          badge: item.badge,
          aktiv: anlage.activeKey === item.key,
          oeffnen: () => openTarget(item.target),
        }))
      : aufPlattformRaum
        ? PLATTFORM_ROOMS.map((room) => ({
            key: room.key,
            label: room.label,
            icon: room.icon,
            badge: null,
            aktiv: navPageFor(page) === room.page,
            oeffnen: () => onNavigate(room.page),
          }))
        : (ebenen?.kacheln ?? []).map((kachel) => ({
            key: kachel.key,
            label: kachel.kurz ?? kachel.label,
            icon: kachel.icon,
            badge: null,
            aktiv: eintragAktiv(kachel),
            oeffnen: () => ebenen?.onOpen(kachel.ziel),
          }));
  /**
   * Hält die Seitenleiste/Telefon-Leiste den Platz des zweiten Bereichs frei, bis die Oberfläche der Anlage da ist?
   * `prognose` (ebenenNav.ts, Stand ohne Oberfläche) FÜLLT diesen Platz schon als Übergangs-Eintrag derselben Höhe -
   * ein zusätzlicher Platzhalter daneben liess „Verlauf" beim Eintreffen der echten Oberfläche um eine Zeile nach
   * OBEN rücken (Befund vom 04.11.2026), nicht nach unten.
   */
  const platzFuerBereich =
    !!anlage?.bereicheLaden &&
    !anlage.sidebar.bereiche.some((b) => b.key === 'fahrplan' || b.key === 'ladevorgaenge' || b.key === 'prognose');
  const barName = anlage
    ? `Bereiche der Anlage ${anlage.siteName ?? ''}`.trim()
    : aufPlattformRaum
      ? 'Räume der Plattform'
      : ebenen?.titel ?? '';
  /** 2+ Anlagen or a fleet level to return to = there is something to switch. */
  const canSwitchAnlage =
    !!anlage && (anlage.sites.length > 1 || !!anlage.onOpenFleet || (anlage.pfad?.length ?? 0) > 0);
  /** Die Glieder VOR dem Anlagennamen: der Pfad (IP-5), sonst der Rückweg von heute. */
  const anlagePfad: PfadEintrag[] = anlage
    ? anlage.pfad
      ?? (anlage.onOpenFleet ? [{ wert: ALL_SITES, label: fleetLabel ?? '', onOpen: anlage.onOpenFleet }] : [])
    : [];

  const navEntry = (item: SidebarItem) => (
    <NavItem
      key={item.key}
      icon={<Icon name={item.icon} size={18} />}
      // The label is wrapped so the tablet icon rail can hide it in CSS while
      // the accessible name (and the tooltip) stay intact.
      label={<span className="vp-nav-lbl">{item.label}</span>}
      count={item.badge}
      active={item.target.kind === 'help' ? page === 'hilfe' : anlage?.activeKey === item.key}
      // ⚠ Der Titel NENNT das Abzeichen, wo es eines gibt (Steuerung Stufe 8):
      // ein nacktes „2" an einer Seitenleiste ist ein Rätsel, und der Satz ist
      // die EINE Stelle, an der steht, was gezählt wurde.
      title={navTitel(item.label, item.badgeTitel, ' — ')}
      onClick={() => openTarget(item.target)}
    />
  );

  /**
   * Die Zeilen des Anlagen-Pickers. Kommen sie fertig von aussen
   * (`anlagenWahl.anlagenOptionen`), tragen sie Punkt und Nebenzeile; sonst
   * bleibt es beim blossen Namen - nie eine hier erfundene Gesundheit.
   */
  const anlagenZeilen: VpOption[] = anlage
    ? anlage.siteOptions
      ?? [
        ...anlage.sites.map((s) => ({ value: s.id, label: s.name })),
        ...(anlage.onOpenFleet
          ? [{ value: ALL_SITES, label: fleetLabel, sub: 'Zurück zur Übersicht' }]
          : []),
      ]
    : [];

  /** Der EINE Ort, an dem ein Anlagen-Wechsel entschieden wird. */
  const waehleAnlage = (wert: string) => {
    const glied = anlage?.pfad?.find((g) => g.wert === wert);
    if (glied) glied.onOpen();
    else if (wert === ALL_SITES) anlage?.onOpenFleet?.();
    else anlage?.onSelectSite(wert);
  };

  /**
   * Die fünf Bereiche der offenen Anlage — OHNE Gruppen-Überschrift und ohne
   * Picker-Karte (E3): der Umschalter wohnt im Pfad der Kopfzeile, und eine
   * Überschrift „Anlage" über einem Bereich, der ebenfalls „Anlage" heisst,
   * wäre nur Rauschen.
   */
  const anlageNav = anlage && (
    <div className="vp-anlagenav">
      {anlage.sidebar.bereiche.flatMap((item) =>
        item.key === 'cockpit' && platzFuerBereich
          ? [navEntry(item), <div key="bereich-platz" className="vp-navitem vp-navitem--platz" aria-hidden="true" data-bereich-platz />]
          : [navEntry(item)],
      )}
    </div>
  );

  /**
   * Konzept „Navigation aus einem Guss“ (N1): auf der Unternehmens-, Standort- und Flotten-Ebene trägt die Seitenleiste
   * die EINTRÄGE der Ebene — dieselben wie die Telefon-Leiste, wie in der Anlage ihre fünf Bereiche. Der offene
   * Eintrag nennt seine Frage in einer zweiten Zeile (N4); der Titel nennt sie immer (Symbolleiste am Tablet).
   */
  const ebenenEintraege = !anlage && ebenen && ebenen.kacheln.length > 0 ? ebenen.kacheln : null;
  const ebenenNavEintrag = (kachel: EbenenLeistenKachel) => {
    const an = eintragAktiv(kachel);
    return (
      <NavItem
        key={kachel.key}
        icon={<Icon name={kachel.icon} size={18} />}
        label={
          an && kachel.frage ? (
            <span className="vp-nav-lbl vp-nav-zwei">
              <span>{kachel.label}</span>
              <span className="vp-nav-frage">{kachel.frage}</span>
            </span>
          ) : (
            <span className="vp-nav-lbl">{kachel.label}</span>
          )
        }
        title={navTitel(kachel.label, kachel.frage)}
        active={an}
        data-testid={`seitenleiste-${kachel.key}`}
        onClick={() => ebenen?.onOpen(kachel.ziel)}
      />
    );
  };
  /**
   * N2: der Weg EINE Ebene höher, ganz oben — in der Anlage zu ihrem Standort, am Standort zum Unternehmen. Er ersetzt
   * den Eintrag der Flotte; der Pfad der Kopfzeile nennt weiter alle Ebenen. Absent (ältere Aufrufer) = wie bisher.
   */
  const hochEintrag: PfadEintrag | null | undefined = anlage ? anlage.hoch : ebenenEintraege ? (ebenen?.hoch ?? null) : undefined;
  const hochNav = hochEintrag ? (
    <NavItem
      className="vp-nav-hoch"
      icon={<Icon name="chevron-left" size={16} />}
      label={<span className="vp-nav-lbl">{hochEintrag.label}</span>}
      title={`Zurück zu ${hochEintrag.label}`}
      data-testid="seitenleiste-hoch"
      onClick={hochEintrag.onOpen}
    />
  ) : null;

  const sidebar = (
    // Desktop (>=1024px) and the tablet icon rail (721-1023px) are unchanged.
    // The phone slide-over is GONE since Mobil-Umbau Stufe 1: the bottom bar
    // covers every destination of an Anlage, so a second menu (and its
    // hamburger) would only compete with the thumb pattern.
    <aside className="vp-sidebar">
      <div className="brand">
        <img className="vp-brand-wortmarke" src={logoUrl} alt="VoltPilot EMS" />
        {/* Tablet-Schiene (721-1023 px, B3): die Wortmarke bleibt bei 56 px
            Breite unlesbar (~4 px hohe Schrift) - dort zeigt sich nur das
            Bildzeichen (`public/favicon.svg`), CSS tauscht die beiden. */}
        <img className="vp-brand-zeichen" src="/favicon.svg" alt="" aria-hidden="true" />
      </div>
      <nav aria-label="Hauptnavigation">
        {hochEintrag !== undefined ? hochNav : showPortfolio && (
          // Die FLOTTEN-Ebene führt die Leiste. Ihre zwei Welten (Messwerte ·
          // Erlöse) sind seit E3 REITER der Portfolio-Seite — die frühere
          // Gruppe der Flotten-Welten ist dort aufgegangen.
          <NavItem
            icon={<Icon name={PORTFOLIO_PAGE.icon} size={18} />}
            label={<span className="vp-nav-lbl">{fleetLabel}</span>}
            title={navTitel(fleetLabel)}
            active={page === PORTFOLIO_PAGE.id || page === STANDORT_PAGE.id}
            onClick={() => onNavigate(PORTFOLIO_PAGE.id)}
          />
        )}
        {hochEintrag === undefined && MAIN_PAGES.filter((p) => !ohneStandort && (p.id !== 'uebersicht' || showOverview)).map((p) => (
          <NavItem
            key={p.id}
            icon={<Icon name={p.icon} size={18} />}
            label={<span className="vp-nav-lbl">{p.label}</span>}
            title={navTitel(p.label)}
            active={page === p.id}
            onClick={() => onNavigate(p.id)}
          />
        ))}
        {anlageNav}
        {ebenenEintraege && <div className="vp-ebenennav">{ebenenEintraege.map(ebenenNavEintrag)}</div>}
        {isAdmin && (
          // Scheibe S1 (Konzept `vp-adminview-konzept-k1` §4.1/4.2): drei
          // Räume statt vier Aufgaben-Gruppen hinter einer Landung - Plattform
          // (mit ihren Reitern), Geräte, Benutzer. Kein Falten mehr: die
          // Räume sind IMMER sichtbar, auch mit gewähltem Mandanten.
          <div className="vp-navgroup vp-plattform-raeume">
            {PLATTFORM_ROOMS.map((room) => (
              <NavItem
                key={room.key}
                icon={<Icon name={room.icon} size={18} />}
                label={<span className="vp-nav-lbl">{room.label}</span>}
                title={navTitel(room.label)}
                // Ein Reiter des Raums „Plattform" (oder ein Katalog-Unter-Reiter)
                // lässt den Raum-Punkt leuchten, nicht nichts.
                active={navPageFor(page) === room.page}
                count={room.key === 'benutzer' && tenants.length ? tenants.length : null}
                onClick={() => onNavigate(room.page)}
              />
            ))}
          </div>
        )}
      </nav>
      <div className="side-foot">
        {(anlage?.sidebar.foot ?? [HELP_ITEM]).map(navEntry)}
        <p className="vp-note vp-nav-lbl" style={{ margin: 0, padding: '0 var(--vp-space-3)' }}>
          VoltPilot EMS
        </p>
      </div>
    </aside>
  );

  return (
    <HelpProvider><div className="vp-app">
      {/* Ein Knopf, kein `<a href="#…">`: jeder Hash ist hier eine Route - ein
          Anker sprang auf `#vp-main`, `parseRoute` fiel auf die Übersicht
          zurück, und der Navigations-Wächter fragte bei offenem Formular nach. */}
      <button type="button" className="vp-skip-link" onClick={() => mainRef.current?.focus()}>
        Zum Inhalt springen
      </button>
      {sidebar}

      <div className="vp-content">
        <header className="vp-topbar" ref={topbarRef}>
          {/* Der PFAD ersetzt den Sprung (E3): „Portfolio › Solarpark Dachau ▾".
              Der Name IST der Anlagen-Umschalter, das führende Wort der
              Rückweg auf die Flotten-Ebene. Auf einer Anlage ohne Flotte
              bleibt nur der Name. */}
          <div className={anlage ? 'vp-topbar-anlage' : ortsPfad ? 'crumbs vp-crumbs-ort' : 'crumbs'}>
            {anlage ? (
              <div className="crumbs">
                {/* IP-5: „Ahrenberg › Werk Ahrenberg ›" — übersprungene Ebenen
                    fehlen, ohne Standorte ist es der Rückweg von heute. */}
                {anlagePfad.map((glied) => (
                  <Fragment key={glied.wert}>
                    <button type="button" className="vp-crumb-up" onClick={glied.onOpen}>
                      {glied.label}
                    </button>
                    <span className="vp-crumb-sep" aria-hidden="true">
                      ›
                    </span>
                  </Fragment>
                ))}
                {/* The breadcrumb names the ANLAGE, not the menu item ("Hof
                    Lindenberg", not "Meine Anlagen") - that is what the
                    customer is looking at (G1). The full text stays in the
                    title for a truncated phone width. */}
                {/* Der NAME ist der Umschalter — auf BEIDEN Breiten (E3: es
                    gibt keine Picker-Karte in der Seitenleiste mehr, das hier
                    ist der einzige Wechsler). Die unsichtbare Fläche liegt am
                    Rechner über genau diesem Block, damit der Rückweg links
                    und das Zustands-Abzeichen daneben anklickbar bleiben; am
                    Telefon über der ganzen Kopfzeile (die dokumentierte
                    68-px-Trefferfläche). EINE absolute Regel, zwei Anker. */}
                <span className="vp-crumb-anlage">
                  <span className="here" title={anlage.siteName}>
                    {anlage.siteName}
                  </span>
                  {canSwitchAnlage && (
                    <>
                      <Icon name="chevron-down" size={16} className="vp-tb-caret" />
                      <VpPicker
                        className="vp-tb-switchwrap"
                        triggerClassName="vp-tb-switch"
                        ariaLabel="Anlage wechseln"
                        options={anlagenZeilen}
                        value={anlage.siteId}
                        onChange={waehleAnlage}
                        searchPlaceholder="Anlage suchen …"
                      />
                    </>
                  )}
                </span>
              </div>
            ) : ortsPfad ? (
              // IP-5: die Standort- und die Unternehmens-Übersicht nennen ihren
              // Ort; der Rückweg bleibt am Telefon sichtbar (keine Leiste dort).
              <>
                {ortsPfad.vor.map((glied) => (
                  <Fragment key={glied.wert}>
                    <button type="button" className="vp-crumb-up" onClick={glied.onOpen}>
                      {glied.label}
                    </button>
                    <span className="vp-crumb-sep" aria-hidden="true">
                      ›
                    </span>
                  </Fragment>
                ))}
                <span className="here" title={ortsPfad.hier}>
                  {ortsPfad.hier}
                </span>
              </>
            ) : (
              // Die Flotten-Landung heißt wie im Menü („Meine Anlagen" beim
              // Endkunden, „Portfolio" beim Betreiber) — nie zwei Namen.
              <span className="here">
                {page === PORTFOLIO_PAGE.id ? fleetLabel : pageLabel(page, counts.sites)}
              </span>
            )}
            {anlage?.health && (
              // ONE aggregated plant state, always in sight (concept tab 2) —
              // and a REAL control: the worst cause is visible text, one click
              // lists every finding, and "Zur Anlage" leads to the plant's
              // Zustand card (a warning names its cause and is reachable in one
              // click). On a phone it renders as the switcher's sub-line.
              <HealthBadgeButton
                health={anlage.health}
                onOpenDetail={() => anlage.onOpenSub(null)}
                meldungenLink={{
                  anzahl: anlageMeldungen.anzahl,
                  onOpen: () => {
                    window.location.hash = anlageMeldungen.eine
                      ? `#/meldungen?meldung=${encodeURIComponent(anlageMeldungen.eine)}`
                      : `#/meldungen?anlage=${encodeURIComponent(anlage.siteId)}`;
                  },
                }}
              />
            )}
          </div>
          <div className="spacer" />

          {showAddAnlage && (
            // The single-Anlage customer's always-visible way to a second
            // Anlage. Icon + label on wider screens, icon-only on phones (the
            // aria-label keeps it accessible). Opens the same one-flow drawer.
            <Button
              variant="primary"
              size="sm"
              className="vp-add-anlage-btn"
              iconLeft={<Icon name="plus" size={18} />}
              onClick={onAddAnlage}
              aria-label="Anlage hinzufügen"
            >
              <span className="vp-add-anlage-label">Anlage hinzufügen</span>
            </Button>
          )}

          {isAdmin && (
            // Scheibe S1 (E3 = A, Konzept §4.2): die Suche ersetzt den
            // Mandanten-Umschalter - sie sucht über die bereits geladenen
            // Listen (zunächst Kunden und die Plattform-Seiten selbst).
            // Ein Kunde öffnet seine Kundenansicht ("Wie der Kunde es sieht");
            // das Rückweg-Band darunter führt zurück, solange sie offen ist.
            <span className="vp-context vp-admin-suche" title="Box, Kunde, Anlage, Person suchen">
              <Icon name="search" size={16} className="vp-context-ic" />
              <VpPicker
                className="vp-context-picker"
                ariaLabel="Box, Kunde, Anlage, Person suchen"
                options={adminSucheOptionen(tenants, PLATFORM_PAGES)}
                // Das Feld nennt den Kunden, dessen Sicht offen ist — nie „Bitte wählen …“ über einer Kundensicht.
                value={adminSucheWert(tenantOverride)}
                placeholder={ADMIN_SUCHE_PLATZHALTER}
                onChange={(v) => {
                  const ziel = adminSucheZiel(v);
                  if (ziel?.art === 'kunde') (onKundeOeffnen ?? onTenantChange)(ziel.id);
                  else if (ziel?.art === 'seite') onNavigate(ziel.id as PageId);
                }}
                searchPlaceholder={ADMIN_SUCHE_SUCHTEXT}
              />
            </span>
          )}

          {/* Alerting Scheibe 1 (Entscheid 4A): die Glocke im Kopf, auf JEDER Ebene (dieser
              Kopf ist der eine gemeinsame) - rechts vor Hilfe und Konto, kein Eintrag in der
              Leiste. Die Zustands-Anzeige oben bleibt und verlinkt die Meldungen ihrer Anlage
              (siehe HealthBadgeButton `meldungenLink`). */}
          <GlockeButton />

          {/* V-03: am Telefon wohnt die Kontexthilfe als „?" hier oben statt
              als eigene Zeile über jeder Seite (CSS blendet sie nur dort ein
              und die Zeile in <main> dort aus). */}
          {helpArticle && (
            <span className="vp-topbar-help">
              <HelpLink article={helpArticle} iconOnly />
            </span>
          )}
          <div className="vp-usermenu" ref={menuRef}>
            <div className="meta">
              <div className="n">
                {user.name}{' '}
                {isAdmin && (
                  <Badge variant="solid" style={{ fontSize: '0.62rem', verticalAlign: 'middle' }}>
                    ADMIN
                  </Badge>
                )}
              </div>
              {user.email && user.email !== user.name && <div className="e">{user.email}</div>}
            </div>
            {/* E4: das Avatar-Menü ist der Wohnort von Hilfe · Abmelden — und am
                Telefon zusätzlich der Plattform-Gruppe, weil die Seitenleiste
                dort nicht rendert und es keinen Hamburger mehr gibt. */}
            <button
              type="button"
              className="vp-avatar vp-avatar-btn"
              title={user.name}
              aria-label={`${initials} – Konto-Menü`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              {initials}
            </button>
            {menuOpen && (
              <div className="vp-avatarmenu" role="menu" aria-label="Konto-Menü">
                {/* Einstellungen Scheibe 1 (Entscheid 1A, behebt M8): Name, Anmelde-E-Mail und Rolle -
                    auf jeder Breite, nicht erst ab 1280 px wie die Kopfzeile. */}
                <div className="vp-avatarmenu-person">
                  <span className="vp-avatar" aria-hidden="true">{initials}</span>
                  <span className="vp-avatarmenu-person-txt">
                    <span className="vp-avatarmenu-person-n">{user.name}</span>
                    {user.email && user.email !== user.name && (
                      <span className="vp-avatarmenu-person-e">{user.email}</span>
                    )}
                    {rolle && <span className="vp-avatarmenu-person-r">{rolle}</span>}
                  </span>
                </div>
                {/* Anlage v1 §6.8 (Scheibe S7): die eine Person-Einstellung „Technik" - aus beim
                    ersten Besuch, nur sichtbar für VoltPilot und Unterstützer ab Einrichten
                    ({@link kannTechnikSchalterSehen}). Reine Anzeige, nie eine zweite Sicherheitsgrenze. */}
                {zeigeTechnikSchalter && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={technikAn}
                    className="vp-avatarmenu-item"
                    onClick={() => setTechnikAn(!technikAn)}
                  >
                    <Icon name="sliders" size={18} />
                    Technik
                    <Badge variant={technikAn ? 'ok' : 'off'} style={{ fontSize: '0.62rem', marginLeft: 'auto' }}>
                      {technikAn ? 'AN' : 'AUS'}
                    </Badge>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="vp-avatarmenu-item"
                  onClick={() => openTarget({ kind: 'page', page: 'einstellungen' })}
                >
                  <Icon name="settings" size={18} />
                  Einstellungen
                </button>
                {benutzerLesen && <button type="button" role="menuitem" className="vp-avatarmenu-item"
                  onClick={() => openTarget({ kind: 'page', page: 'kunden-benutzer' })}>
                  <Icon name="users" size={18} />Benutzer
                </button>}
                {onFunktionen && (
                  <button
                    type="button"
                    role="menuitem"
                    className="vp-avatarmenu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onFunktionen();
                    }}
                  >
                    <Icon name="layers" size={18} />
                    {FUNKTIONEN_EINTRAG}
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="vp-avatarmenu-item"
                  onClick={() => openTarget({ kind: 'help' })}
                >
                  <Icon name="help-circle" size={18} />
                  Hilfe &amp; Kontakt
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="vp-avatarmenu-item"
                  onClick={() => openTarget({ kind: 'action', action: 'logout' })}
                >
                  <Icon name="log-out" size={18} />
                  Abmelden
                </button>
              </div>
            )}
          </div>
        </header>

        {isAdmin && tenantOverride && (
          // E3 (Konzept §4.2/§4.6): "Wie der Kunde es sieht" - ein sichtbares
          // Rückweg-Band, solange die Suche einen Kunden geöffnet hat.
          // Am Telefon EINE Zeile: Auge + Name, rechts „Zurück“ (Name des Knopfs bleibt
          // „Zur Plattform zurück“); vorher brach der Knopf in eine eigene zweite Zeile.
          <div className="vp-kundenansicht-band" role="status">
            <Icon name="eye" size={16} />
            <span className="vp-kundenansicht-text">
              <span className="vp-kundenansicht-vorsatz">Wie der Kunde es sieht: </span>
              <strong>{tenants.find((t) => t.id === tenantOverride)?.name ?? tenantOverride}</strong>
            </span>
            <button type="button" className="vp-kundenansicht-zurueck" aria-label="Zur Plattform zurück" onClick={() => onTenantChange(null)}>
              <span className="vp-kundenansicht-zurueck-lang">Zur Plattform zurück</span>
              <span className="vp-kundenansicht-zurueck-kurz" aria-hidden="true">Zurück</span>
            </button>
          </div>
        )}

        <main className="vp-main has-bottombar" ref={mainRef} tabIndex={-1}>
          {helpArticle && <div className="vp-context-help"><HelpLink article={helpArticle} /></div>}
          {teilansicht && <p className="vp-alert" role="status">{teilansicht}</p>}
          {/* B15: bei genau einem Kundenbereich wählt App.tsx ihn selbst - die Wahl steht nur noch,
              wenn es wirklich etwas zu wählen gibt. */}
          {selbst?.konto === 'partner' && aktiveKundenbereiche(selbst).length > 1 && <div className="vp-kundenbereich-wechsel"><VpPicker label="Kundenbereich"
            value={tenantOverride ?? ''} onChange={v => onTenantChange(v || null)} options={[
              { value: '', label: 'Kundenbereich wählen' },
              ...aktiveKundenbereiche(selbst).map(k => ({ value: k.id, label: k.name })),
            ]} /></div>}
          <KundenbereichEndeHinweis beendet={selbst?.kundenbereich?.beendet} />
          <UnterstuetzungBanner />
          {/* Anlage v1 §6.8 (Scheibe S7): `showTechnicalLayer()` ist eine gewöhnliche Funktion (sie
              läuft auch in `useMemo`/Bedingungen), kein Hook - sie liest den Schalter nur bei einem
              eigenen Rendern neu. Der `key` erzwingt genau das bei jedem Klick auf „Technik": ein
              frischer Blick auf dieselbe Seite, kein stiller Rest vom alten Stand. */}
          <Fragment key={technikAn ? 'technik-an' : 'technik-aus'}>{children}</Fragment>
        </main>
      </div>

      {/* Die Telefon-Leiste trägt seit E4 die FÜNF Bereiche der Anlage und
          KEINE „Mehr"-Kachel — es gibt nichts mehr zu falten. Auf der
          Unternehmens- und Standort-Ebene trägt sie deren Bereiche mit Seite,
          erst ab drei (IP-7); darunter rendert sie gar nicht (dort navigieren
          die Reiter). Oberhalb von 720 px blendet CSS sie aus. */}
      {barSlots.length > 0 && (
        <nav
          className="vp-bottombar"
          aria-label={barName}
          style={{ ['--vp-bar-slots' as string]: String(barSlots.length + (platzFuerBereich ? 1 : 0)) } as React.CSSProperties}
        >
          {barSlots.flatMap((item) => {
            const active = item.aktiv;
            const eintrag = (
              <button
                key={item.key}
                type="button"
                className={`vp-bottombar-item${active ? ' active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={item.oeffnen}
              >
                <span className="ic" aria-hidden="true">
                  <Icon name={item.icon} size={20} />
                  {item.badge != null && <span className="vp-bottombar-badge">{item.badge}</span>}
                </span>
                <span className="lbl">{item.label}</span>
              </button>
            );
            return item.key === 'cockpit' && platzFuerBereich
              ? [eintrag, <span key="bereich-platz" className="vp-bottombar-item vp-bottombar-item--platz" aria-hidden="true" data-bereich-platz />]
              : [eintrag];
          })}
        </nav>
      )}

    </div></HelpProvider>
  );
}
