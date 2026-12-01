import ts from 'typescript';
import { createHash } from 'node:crypto';
import kundenBestand from './test/kundenBestand-vor-ip12.json';
import { renderToStaticMarkup } from 'react-dom/server';
import { Recht } from './components/Recht';
import { darf, setSelbstauskunft } from './rollen';
import { rechteSeed, RECHTE_MATRIX } from './test/rollenFixtures';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { anlageSidebar } from './ebenenNav';
import { healthBadge } from './health';
import { flussKnoten, ladenKachel } from './ladenKachel';
import { layoutFlow } from './adaptiveFlow';
import type { Topology } from './topology';
import { anlageDecision, cockpitStack, projectionActive } from './cockpit';
import { cockpitWidgets } from './cockpitWidgets';
import { hasTopology } from './adaptiveLive';
import { modeChips } from './portfolio';
import {
  ANWENDUNGEN,
  AUSSERHALB_REGAL,
  REGAL,
  betriebsmodellVorschlag,
  derivedAnwendungen,
  istCockpitGesteuert,
  presetSchaltplan,
  vorauswahl,
} from './anwendungen';
import { fleetKind, fleetTonalitaet, siteTonalitaet } from './fleet';
import { profileStatesFrom, type SiteProfile } from './profiles';
import { betriebsmodellKarten, betriebsmodellZone } from './betriebsmodelle';
import { profileRows } from './steuerungArea';
import { showTechnicalLayer } from './rollen';
import { JETZT_LEER, jetztZone } from './steuerungJetzt';
import { vorschlaege } from './vorschlaege';
import { regelFolgen } from './regeln/folgen';
import { VORRANG_FOLGEN, VORRANG_ZEILE } from './regeln/satz';
import {
  BAUSTEINE,
  CANONICAL_DESKTOP,
  CANONICAL_PHONE,
  anpassenDokument,
  eigeneAusSchichten,
  layoutResolve,
  mitEigenen,
  presetLayout,
} from './cockpitLayout';
import { MODE_RANK, anlageSurface, type AnlageSurfaceInput } from './surface';
import {
  CANONICAL_PORTFOLIO,
  PORTFOLIO_BAUSTEINE,
  anwendungenVonAnlage,
  portfolioDichte,
  portfolioKennzahlen,
  verfuegbareBausteine,
} from './portfolioCockpit';
import {
  canonicalShellRoute,
  isFleetShell,
  kopfPfad,
  orteAus,
  pfadWert,
  pfadZeile,
  redirectOverviewToAnlage,
  redirectToPortfolio,
  showOverviewNav,
  showPortfolioNav,
  startEbene,
  type Orte,
  type ShellInput,
} from './betriebsart';
import type { OverviewSite, Site } from './api';
import { anlagenOptionen } from './anlagenWahl';
import { anlageRoute, hashForRoute, parseRoute, pageRoute, standortRoute, type Route } from './nav';
import { AppShell } from './shell/AppShell';
import { ahrenbergUnternehmen, bestandEineAnlage, FIXTURE_IDS, halle1Entwurf } from './test/standorteFixtures';
import { ahrenbergFunktionen } from './test/funktionenFixtures';

// Die Schale braucht für den Byte-Vergleich (UEMS AP-01 IP-5) nur einen Namen
// am Avatar; alles andere aus `auth` bleibt echt (`rollen` liest `isPlatformAdmin`).
vi.mock('./auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./auth')>()),
  currentUser: () => ({ name: 'Jonas Wendlinger', email: 'jonas@example.test', roles: [] }),
}));

/**
 * M6 (#534) — die Migrations-Invarianten der „Projektion" an EINER Stelle
 * (report `data/vp-anlagen-face-k9/report.md` §6), erweitert um die
 * Captain-Nachtrag-Invarianten vom 06.08.2026 (`fm/vp-erst-alt-layout-r5`):
 * der v1-Zonen-Dashboard-Renderpfad ist ERSATZLOS entfallen.
 *
 * Die Cockpit-Hälfte des v1-Beweises steht in `pages/AnlagenPage.test.tsx`
 * (M3: zwei DOMs, zeichengleich) und `pages/AnlagenPage.v1.test.tsx` (der
 * Beweis über die ECHTEN Weichen inkl. Lade-/Fehler-/Nicht-zugeordnet-Zustand).
 * Hier wird die Invariante über ALLE Projektions-Oberflächen konsolidiert —
 * Shell (M1), Cockpit-Weiche (M3) und Portfolio-Spalte (M6) — plus die
 * Abbau-Invarianten (FACES weg, `usage_profile_override` nur noch als
 * Template-Wähler, und seit dem Nachtrag: KEIN v1-Renderpfad kehrt zurück).
 *
 * Alles hier ist pur: eine nie migrierte Anlage darf NIRGENDWO etwas Neues
 * erzeugen, und das lässt sich ohne DOM festnageln.
 */

/** Das Portal-Quellverzeichnis (vitest läuft im `frontend/portal`-Root). */
const SRC = join(process.cwd(), 'src') + '/';

/**
 * Kommentare weg (das `copy.test.ts`-Muster): ein Abbau-Wächter prüft, was der
 * Code TUT, nicht was eine Grabstein-Notiz über einen entfernten Namen sagt.
 * Über-Strippen kann höchstens einen Verstoß verstecken, nie einen erfinden.
 */
function ohneKommentare(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/** Alle Portal-Quelldateien (ohne Tests) — für die Abbau-Invarianten. */
function sourceFiles(dir = SRC): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/** Wie `sourceFiles`, aber inklusive `.css` — für den CSS-Teardown-Wächter. */
function allSourceFiles(dir = SRC): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...allSourceFiles(full));
    } else if (/\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Die nie migrierte Anlage: keine v2-Entitäten, keine Strategie-Knoten, keine
 * Geld-/Vertrags-Stammdaten, keine Flows. Genau der Zustand jeder heutigen
 * Bestandsanlage vor der Umstellung.
 */
const NIE_MIGRIERT: AnlageSurfaceInput = {
  signals: {
    hasStorage: false,
    hasPv: false,
    hasControllableConsumer: false,
    activeStrategyNodeTypes: [],
    plantKind: 'eigenverbrauch',
    hasLeistungspreis: false,
  },
  config: { plantKind: 'eigenverbrauch', tarifArt: 'ohne', netzladenErlaubt: false },
  flows: [],
  entities: [],
};

/** Ein älteres Backend / ein Ladefehler: gar nichts geladen. */
const NICHTS_GELADEN: AnlageSurfaceInput = {};

function overviewSite(over: Partial<OverviewSite> = {}): OverviewSite {
  return {
    id: 's-alt',
    name: 'Bestandsanlage',
    plantKind: 'eigenverbrauch',
    netzladenErlaubt: false,
    batteryWithoutDevice: false,
    deviceCount: 1,
    onlineCount: 1,
    waitingCount: 0,
    worstStatus: 'online',
    lastSeenAt: null,
    live: null,
    plannedSavingsTodayEur: null,
    ...over,
  };
}

describe('v1 bleibt v1 — eine nie migrierte Anlage erzeugt nirgendwo Neues', () => {
  it('die Projektion ist leer (kein Modus, kein Block, keine Tiefe)', () => {
    for (const input of [NIE_MIGRIERT, NICHTS_GELADEN]) {
      const s = anlageSurface(input);
      expect(s.base.hasEntities).toBe(false);
      expect(s.modes).toEqual([]);
      expect(s.cockpitBlocks).toEqual([]);
      expect(s.moneyStreams).toEqual([]);
      expect(s.deepViews).toEqual([]);
      // Auch der Renderer bekommt nichts zu stapeln.
      expect(cockpitStack(s.cockpitBlocks, null)).toEqual([]);
      // Portal v3 M2: und das Live-Cockpit bekommt keine einzige Kachel -
      // selbst mit vollständigen Tages- und Wetterdaten.
      expect(
        cockpitWidgets({
          blocks: s.cockpitBlocks,
          modes: s.modes,
          lead: null,
          dayTotals: {
            consumptionKwh: 10,
            pvGenerationKwh: 20,
            gridImportKwh: 1,
            gridExportKwh: 2,
            gridCostEur: 0.5,
            tarifArt: 'ohne',
            batterySavingsPlannedEur: 0.4,
            autarkiePct: 70,
            eigenverbrauchPct: 60,
          },
          streams: s.moneyStreams,
          range: 'month',
          now: new Date('2026-07-22T12:00:00+02:00'),
          weather: { nextHourTempC: 21, why: 'Sonnig bis 18 Uhr.' },
        }),
      ).toEqual([]);
    }
  });

  it('die Cockpit-Weiche bleibt zu — BEIDE Tore müssen offen sein', () => {
    const s = anlageSurface(NIE_MIGRIERT);
    expect(projectionActive({ hasEntities: s.base.hasEntities, adaptive: true })).toBe(false);
    // Selbst MIT Entitäten: die bestehende Topologie-Weiche bleibt Gesetz.
    expect(projectionActive({ hasEntities: true, adaptive: false })).toBe(false);
    // Unbekannt (älteres Backend / Ladefehler, NACH dem Laden) ⇒ kein Stapel.
    expect(projectionActive({ hasEntities: null, adaptive: null })).toBe(false);
    expect(projectionActive({ hasEntities: undefined, adaptive: undefined })).toBe(false);
    expect(projectionActive({ hasEntities: true, adaptive: true })).toBe(true);
  });

  it('anlageDecision: eine nie migrierte, aber FERTIG geladene Anlage ist "unassigned", nie "stack"', () => {
    // Captain-Nachtrag 06.08.2026: es gibt keinen v1-Rückfall mehr - eine
    // Anlage ohne Entitäten ist entweder der M5-Einrichtungspfad (siehe
    // `setupPath.ts`, außerhalb dieses Moduls) oder der ehrliche
    // "nicht zugeordnet"-Endzustand. `anlageDecision` selbst kennt den
    // Einrichtungspfad nicht - das entscheidet der Aufrufer zusätzlich.
    const s = anlageSurface(NIE_MIGRIERT);
    expect(
      anlageDecision({
        loading: false,
        failed: false,
        timedOut: false,
        hasEntities: s.base.hasEntities,
        adaptive: true,
      }),
    ).toBe('unassigned');
    // Und solange die Entscheidungs-Eingaben noch laufen, wird GAR NICHTS
    // entschieden - das ist der eigentliche Fix des "erst die alte Ansicht"-
    // Defekts.
    expect(
      anlageDecision({
        loading: true,
        failed: false,
        timedOut: false,
        hasEntities: s.base.hasEntities,
        adaptive: true,
      }),
    ).toBe('pending');
  });

  it('die Live-Weiche (hasTopology) bleibt unverändert Gesetz', () => {
    expect(hasTopology(null)).toBe(false);
    expect(hasTopology(undefined)).toBe(false);
    expect(hasTopology({ entities: [], topology: { nodes: [], flows: [] } } as never)).toBe(false);
    expect(
      hasTopology({ entities: [{}], topology: { nodes: [], flows: [] } } as never),
    ).toBe(false);
  });

  it('die Schale trägt weder Badge noch einen Bereich, den die Anlage nicht hat', () => {
    for (const input of [NIE_MIGRIERT, NICHTS_GELADEN]) {
      const s = anlageSurface(input);
      const sidebar = anlageSidebar(s);
      // Ohne Speicher und ohne Ladepunkte fehlt der Bereich „Fahrplan" -
      // die Prognose ist UNBEDINGT (R.2) und füllt den zweiten Platz.
      expect(sidebar.bereiche.map((b) => b.key)).toEqual([
        'cockpit',
        'prognose',
        'verlauf',
        'steuerung',
        'anlage',
      ]);
      // Der Verlauf trägt genau seine EINE Basis-Welt; „Erlöse"/„Marktpreise"
      // sind modusgebunden und fehlen auf einer nie migrierten Anlage
      // folgerichtig - der Reiter-Streifen rendert damit gar nicht.
      expect(sidebar.bereiche.find((b) => b.key === 'verlauf')?.tabs.map((t) => t.key)).toEqual([
        'messwerte',
        'einzelwerte',
      ]);
      // Kein „0"-Badge, das die Anlage schlechter aussehen lässt, als sie ist.
      expect(sidebar.bereiche.every((b) => b.badge === null)).toBe(true);
    }
  });

  it('das Gesundheits-Abzeichen erfindet nichts (kein v2-Drift, keine Fakten)', () => {
    // Ohne geladene Fakten: grün, aber OHNE erfundenen Befund.
    expect(healthBadge({})).toEqual({ state: 'ok', label: 'Alles in Ordnung', detail: null, findings: [] });
    // Eine Bestandsanlage hat keine v2-Entitäten - Soll/Ist-Drift ist damit
    // strukturell unmöglich und darf nie einen Hinweis erzeugen.
    expect(healthBadge({ entityDrift: false }).detail).toBeNull();
    expect(healthBadge({ entityDrift: null }).state).toBe('ok');
    // Ein stilles Gerät bleibt aber auch auf einer v1-Anlage sichtbar.
    expect(
      healthBadge({ devices: { deviceCount: 1, onlineCount: 0, waitingCount: 0 } }).state,
    ).toBe('warnung');
  });

  it('die Portfolio-Zeile zeigt keine Modus-Chips (die Zelle liest „—")', () => {
    expect(modeChips(overviewSite(), null)).toEqual([]);
    // Auch dann nicht, wenn ein älteres Backend roleCounts/usageProfile weglässt
    // und der SiteDto keine Tarif-/Leistungspreis-Angabe trägt.
    expect(
      modeChips(overviewSite({ roleCounts: undefined, usageProfile: undefined }), {
        tarifArt: 'ohne',
        leistungspreisEurKw: null,
      }),
    ).toEqual([]);
  });
});

describe('Verlauf-Sprache P1 · das Chrome der sechs Reiter', () => {
  /**
   * ⚠ **Der Wächter über Befund B1.** Vier der sechs Verlauf-Reiter trugen
   * einen SICHTBAREN Seitenkopf (`SUB_PAGES` in `AnlagenPage`), die anderen
   * zwei nie — die Bereichs-Reiter standen dadurch je nach Reiter bei 140 oder
   * 287/316 px und SPRANGEN bei jedem Wechsel. Ein neu eingetragener Kopf
   * bräche das still wieder: er sieht wie eine Verbesserung aus und ist die
   * teuerste Verletzung der stabilen Bühne (App-Kriterien A5/A8).
   *
   * Seit Preise und Wetter Reiter des FAHRPLANS sind, gilt dasselbe für ihn
   * (25.09.2026): ein Kopf nur über „Fahrplan" ließ genau diese Leiste
   * springen. Die übrigen Bereiche (Einstellungen, Aufbau) behalten ihren
   * Kopf — dort trägt jeder Reiter einen, nichts springt. Die STEUERUNG trägt
   * Kopf und Reiter selbst (für alle drei Reiter derselbe), sie steht deshalb
   * gar nicht in `SUB_PAGES`.
   */
  it('kein Verlauf- oder Fahrplan-Reiter trägt einen sichtbaren Seitenkopf', () => {
    const code = ohneKommentare(readFileSync(join(SRC, 'pages/AnlagenPage.tsx'), 'utf8'));
    const block = code.slice(code.indexOf('const SUB_PAGES'));
    const gedeckelt = block.slice(0, block.indexOf('\n};'));
    for (const reiter of ['marktpreise', 'lastspitzen', 'prognose', 'wetter', 'fahrplan']) {
      expect(gedeckelt, reiter).not.toMatch(new RegExp(`\\n\\s*${reiter}\\s*:`));
    }
    // Nicht-vakuum: die übrigen Bereiche stehen weiterhin drin.
    expect(gedeckelt).toMatch(/\n\s*technik\s*:/);
    expect(gedeckelt).toMatch(/\n\s*modell\s*:/);
  });

  /**
   * ⚠ Es gibt GENAU EINE Zeit-Leiste (V3). Vorher baute Marktpreise sie in
   * einem zweiten `vp-page-head` nach (Befund B2: drei Zeitraum-Bedienungen im
   * selben Bereich). Eine Kopie sieht im Browser gleich aus und driftet beim
   * ersten Feinschliff auseinander.
   */
  it('die Zeit-Leiste wird von den Reitern benutzt, nie nachgebaut', () => {
    for (const f of sourceFiles()) {
      if (/components\/HistorieWelt\.tsx$/.test(f)) continue;
      const code = ohneKommentare(readFileSync(f, 'utf8'));
      expect(code, f).not.toMatch(/className="vp-zeitleiste/);
    }
  });

  /**
   * ⚠ EINE Telefon-Grenze im Verlauf. `useIsPhone` fragt `(max-width: 720px)`;
   * eine zweite Grenze (700) ließ die Fläche zwischen 701 und 720 ihre
   * Telefon-Fassung in Schreibtisch-Maßen rendern.
   */
  it('kein Verlauf-Stylesheet trägt eine zweite Telefon-Grenze', () => {
    for (const f of sourceFiles()) {
      if (!/\.css$/.test(f)) continue;
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/@media\s*\((?:min|max)-width:\s*700px\)/);
    }
  });
});

describe('Abbau-Invarianten (M6)', () => {
  it('der Picker-Nullbestand gilt für jede Produktionsdatei, auch neue Geräteflächen', () => {
    for (const file of sourceFiles()) {
      const code = ohneKommentare(readFileSync(file, 'utf8'));
      expect(code, file).not.toMatch(/<select(?:\s|>)/i);
      expect(code, file).not.toMatch(/type\s*=\s*["'](?:date|time|datetime-local)["']/i);
      expect(code, file).not.toMatch(/<datalist(?:\s|>)/i);
    }
  });

  it('FACES ist vollständig weg — kein adaptiveNav-Modul, keine FACES-Konstante', () => {
    const files = sourceFiles();
    expect(files.some((f) => /adaptiveNav\.tsx?$/.test(f))).toBe(false);
    for (const f of files) {
      const code = readFileSync(f, 'utf8');
      // Der Doc-Kommentar in ebenenNav.ts erklärt die LÖSCHUNG - erlaubt ist
      // nur die Erwähnung in einem Kommentar, nie eine echte Verwendung.
      expect(code).not.toMatch(/\bconst\s+FACES\b|\bFACES\s*[:=]|from\s+'.*adaptiveNav'/);
    }
  });

  /**
   * Das Anlagen-Modell komponiert der SERVER (Captain-Order 10.08.2026): der
   * Assistent rief `entitiesApi.bootstrap` hinter einem `if (admin)` auf, und
   * genau deshalb bekam ein KUNDE nie eine Komposition. Der Aufruf ist
   * ersatzlos entfallen; bliebe er „als Sofort-Refresh für Admins" stehen,
   * gäbe es wieder zwei Wege zu derselben Wirkung - und der Kunden-Weg wäre
   * erneut der stille.
   */
  it('kein Kunden-Assistent stösst die v2-Komposition an - das tut der Server', () => {
    for (const f of sourceFiles()) {
      // Die Admin-Konsole darf den Bootstrap-Endpunkt weiter besitzen; jede
      // ANDERE Fläche (allen voran der Anlege-Assistent) nicht.
      if (f.includes('/pages/admin/') || f.endsWith('entitiesApi.ts')) continue;
      expect(readFileSync(f, 'utf8')).not.toMatch(/entitiesApi\.bootstrap|v2-entities\/bootstrap/);
    }
  });

  it('das „Mehr ▾"-Popover ist vollständig weg (v3 M1)', () => {
    const files = sourceFiles();
    expect(files.some((f) => /AnlageMoreMenu\.tsx?$/.test(f))).toBe(false);
    for (const f of files) {
      const code = readFileSync(f, 'utf8');
      expect(code).not.toMatch(/AnlageMoreMenu|DEEP_VIEW_ITEMS|vp-more-btn/);
    }
  });

  it('V2: das Widget-Detail-Modal ist vollständig weg (Teardown-Wächter)', () => {
    // Die Modal-Dateien sind gelöscht (`AnlageMoreMenu`-Präzedenzfall) …
    const files = sourceFiles();
    expect(files.some((f) => /components\/WidgetModal\.tsx?$/.test(f))).toBe(false);
    expect(files.some((f) => /components\/WidgetHistoryChart\.tsx?$/.test(f))).toBe(false);
    expect(files.some((f) => /widgetHistory\.tsx?$/.test(f))).toBe(false);
    // … kein `widgetHistory`-Import mehr irgendwo …
    for (const f of files) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/from\s+'.*widgetHistory'|WidgetModal|WidgetHistoryChart/);
    }
    // … und keine `vp-wmodal`/`vp-chart-modal`-Klasse mehr, auch nicht im CSS.
    for (const f of allSourceFiles()) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/vp-wmodal|vp-chart-modal/);
    }
  });

  it('Cockpit+Live-Merge: die Live-Daten-Seite ist vollständig weg (Teardown-Wächter)', () => {
    // Option A: die frühere Live-Daten-Seite und ihre beiden Hero-Komponenten
    // sind gelöscht (das Cockpit hostet Board + Verlauf selbst). Der Wächter
    // liest die Quellen (AnlageMoreMenu-Präzedenzfall): keine Datei, kein
    // Import, keine Verwendung mehr — auch nicht in einem Kommentar.
    const files = sourceFiles();
    expect(files.some((f) => /pages\/LiveSection\.tsx?$/.test(f))).toBe(false);
    expect(files.some((f) => /components\/AdaptiveLiveView\.tsx?$/.test(f))).toBe(false);
    expect(files.some((f) => /components\/LiveHero\.tsx?$/.test(f))).toBe(false);
    for (const f of files) {
      const code = readFileSync(f, 'utf8');
      expect(code).not.toMatch(/LiveSection|AdaptiveLiveView|\bLiveHero\b/);
    }
  });

  it('Captain-Nachtrag 06.08.2026: der v1-Zonen-Dashboard-Renderpfad kehrt NIE zurück', () => {
    // `fm/vp-erst-alt-layout-r5`: der frühere v1-Rückfall der Anlagen-Seite ist
    // ERSATZLOS entfallen (nicht nur "während des Ladens vermieden") - die
    // Seite kennt seither drei Zustände (pending/error/entschieden), nie mehr
    // ein Ersatz-Layout. Der Wächter liest die Quellen (AnlageMoreMenu-
    // Präzedenzfall): keine Datei, kein Import, keine Verwendung mehr.
    const files = sourceFiles();
    const goneFiles = [
      /planAccuracy\.tsx?$/,
      /moneyEmphasis\.tsx?$/,
      /components\/ErtragChart\.tsx?$/,
      /components\/HealthChecklist\.tsx?$/,
      /components\/PeakBand\.tsx?$/,
    ];
    for (const pattern of goneFiles) {
      expect(files.some((f) => pattern.test(f))).toBe(false);
    }
    for (const f of files) {
      const code = readFileSync(f, 'utf8');
      // Die v1-only Komponenten/Helfer - AnlagenPage.tsx darf keine davon mehr
      // definieren, importieren oder tatsächlich AUFRUFEN; kein anderer Ort
      // darf sie neu erfinden. Gematcht wird ECHTE Verwendung (JSX-Tag,
      // Funktionsaufruf, Import) - nicht die bloße Erwähnung in einem
      // erklärenden Kommentar (der FACES-Präzedenzfall oben).
      expect(code).not.toMatch(
        /<AnlageHero\b|<EnergyStatsRow\b|<MonthRail\b|<MoneyGlanceCard\b|<PlanTrafCard\b|<DetailCard\b|\bplanTrafZu\(|:\s*PlanTrafZu\b|\bleadArtifact\(|\bmoneyLayout\(|from\s+'\.\.?\/planAccuracy'|from\s+'\.\.?\/moneyEmphasis'/,
      );
      // Und keine v1-Zonen-Dashboard-Klasse mehr, auch nicht im CSS.
      expect(code).not.toMatch(
        /vp-anlage-dash|vp-zone-money|vp-zone-live|vp-zone-rail|vp-dash-hero|vp-dash-ertrag|vp-dash-energy|vp-dash-plantraf|vp-dash-rail|vp-detail-grid|vp-detail-card|vp-money-glance|vp-plantraf\b|vp-mstrip-mobile|vp-lead-peakband|vp-money-nachweis\b|vp-money-min\b/,
      );
    }
  });

  it('M3: eine Anlage ohne Profil-Zeilen erzeugt NICHTS Neues', () => {
    // Ein Backend ohne `GET /sites/{id}/profiles` (oder eine Anlage, auf der
    // noch nie ein Profil geschaltet wurde) liefert KEINE Zustände - die
    // Projektion muss dann zeichengleich zu vorher sein.
    const ohne = anlageSurface(NIE_MIGRIERT);
    expect(anlageSurface({ ...NIE_MIGRIERT, profileStates: null })).toEqual(ohne);
    expect(anlageSurface({ ...NIE_MIGRIERT, profileStates: {} })).toEqual(ohne);
    expect(profileStatesFrom(null)).toBeNull();
    // Und die Projektion selbst bleibt leer: keine Modi, keine Blöcke.
    expect(ohne.modes).toEqual([]);
    expect(ohne.cockpitBlocks).toEqual([]);
    // Das Regal einer Anlage ohne Server-Antwort ist leer, nie erfunden.
    expect(profileRows(null, ohne.modes, null)).toEqual([]);
    expect(profileRows([], ohne.modes, null)).toEqual([]);
  });

  it('Anwendungs-Katalog Stufe 1: eine Bestandsanlage rendert exakt wie vorher', () => {
    // Der EINE Anwendungs-Katalog bringt VIER neue Regal-Einträge mit
    // (monitoring · speicher-fahrplan · ueberschuss · verbraucher). KEINER von
    // ihnen ist eine M0-Modus-Art - die PROJEKTION (Cockpit-Blöcke, Nav-Gruppen,
    // Manifeste) bleibt damit unberührt, und eine nie migrierte Anlage sieht
    // zeichengleich aus wie vor der Stufe.
    const ohne = anlageSurface(NIE_MIGRIERT);
    expect(ohne.modes).toEqual([]);
    expect(ohne.cockpitBlocks).toEqual([]);
    expect(ohne.deepViews).toEqual([]);
    expect(ohne.moneyStreams).toEqual([]);
    // Die Projektions-Rangfolge ist NICHT katalog-gespeist (der Katalog-`rang`
    // ordnet das REGAL, `MODE_RANK` die aktiven Modi) - sie steht unverändert.
    expect(MODE_RANK).toEqual({
      lastmanagement: 5,
      lastspitzenkappung: 10,
      'atypische-netznutzung': 20,
      marktvermarktung: 30,
      automation: 50,
    });
    // Es gibt genau die vier bekannten Modus-Arten; ein neuer Katalog-Eintrag
    // darf sich NICHT in die Projektion schleichen.
    expect(Object.keys(MODE_RANK).sort()).toEqual([
      'atypische-netznutzung',
      'automation',
      'lastmanagement',
      'lastspitzenkappung',
      'marktvermarktung',
    ]);
  });

  it('Anwendungs-Katalog Stufe 1: `site_profile_state` behält Schlüssel und Semantik', () => {
    // Die gespeicherten Zeilen einer Bestandsanlage tragen die alten Schlüssel
    // - der Katalog hat keinen davon umbenannt (eine angewandte Migration ist
    // unveränderlich, und das Regal ist der An/Aus-Ort derselben Ids).
    for (const id of [
      'marktvermarktung',
      'lastspitzenkappung',
      'atypische-netznutzung',
    ]) {
      expect(REGAL.map((a) => a.id)).toContain(id);
    }
    // ⚠ `lastmanagement` behält seinen SCHLÜSSEL, hat aber seit dem
    // Verbrauchsmanagement v1 keinen Schalter mehr (Klasse `basis`); seine
    // Zeilen räumt die Migration V20260862000000 weg, damit ein gespeichertes
    // `aus` die Ladepunkt-Flächen nicht ohne Rückweg unterdrückt.
    expect(ANWENDUNGEN.find((a) => a.id === 'lastmanagement')?.klasse).toBe('basis');
    expect(REGAL.map((a) => a.id)).not.toContain('lastmanagement');
    // `aus` unterdrückt weiterhin einen abgeleiteten Modus, `an` erfindet keinen.
    const dv: AnlageSurfaceInput = {
      ...NIE_MIGRIERT,
      config: { plantKind: 'direktvermarktung' },
    };
    expect(anlageSurface(dv).modes.map((m) => m.kind)).toEqual(['marktvermarktung']);
    expect(
      anlageSurface({ ...dv, profileStates: { marktvermarktung: 'aus' } }).modes,
    ).toEqual([]);
    expect(anlageSurface({ ...NIE_MIGRIERT, profileStates: { marktvermarktung: 'an' } }).modes)
      .toEqual([]);
  });

  it('Anwendungs-Katalog Stufe 1: eine Anlage OHNE Fähigkeiten aktiviert nur Monitoring', () => {
    // Der Server erfindet nichts: ohne Speicher, ohne Ladepunkt, ohne Flow und
    // ohne Leistungspreis ist genau EINE Anwendung abgeleitet aktiv - die
    // Beobachtung selbst; die zwei Regel-Anwendungen bleiben aus.
    expect(
      derivedAnwendungen({
        hasStorage: false,
        hasPv: false,
        hasControllableConsumer: false,
        hasChargePoint: false,
        hasMeasurement: false,
        hasLeistungspreis: false,
        hasGridLimit: false,
        activeNodeTypes: [],
        hasCustomerRule: false,
        plantKind: 'eigenverbrauch',
        tarifArt: 'ohne',
        netzladenErlaubt: false,
      }),
    ).toEqual(['monitoring']);
    // Der RESERVIERTE Eintrag steht im Katalog, aber nie im Regal.
    expect(ANWENDUNGEN.map((a) => a.id)).toContain('berichte');
    expect(REGAL.map((a) => a.id)).not.toContain('berichte');
    // Steuerung Stufe 8: die eigene Auswertung hat ihren SCHALTER verloren
    // (Klasse `cockpit`) - sie wird im Cockpit unter „Anpassen" gesteuert.
    // Abgeleitet wird sie weiterhin NIE (wie `ueberschuss`), und im Regal steht
    // sie seit Stufe 0 nicht: ausgeblendet, nicht gelöscht.
    expect(REGAL.map((a) => a.id)).not.toContain('eigene-auswertung');
    expect(AUSSERHALB_REGAL.map((a) => a.id)).toContain('eigene-auswertung');
  });

  it('Anwendungs-Preset Stufe 2: eine Anlage OHNE Profil rendert exakt wie vorher', () => {
    // `site.profil` ist bei JEDER Bestandsanlage null (die Migration setzt
    // keinen Default). Daraus folgen drei Byte-Identitäten:
    //  1. die Tonalität fällt auf die bisherige plant_kind-Regel zurück,
    expect(siteTonalitaet({ plantKind: 'eigenverbrauch' })).toBe('eigenverbrauch');
    expect(siteTonalitaet({ profil: null, plantKind: 'direktvermarktung' })).toBe(
      'direktvermarktung',
    );
    expect(
      fleetTonalitaet([
        { plantKind: 'direktvermarktung' },
        { plantKind: 'eigenverbrauch' },
      ]),
    ).toBe(fleetKind(['direktvermarktung', 'eigenverbrauch']));
    //  2. und der Assistent schlägt NICHTS vor, schaltet also auch nichts.
    expect(vorauswahl(null)).toEqual([]);
    const karten = [
      { id: 'marktvermarktung', label: 'Marktoptimierung', state: null, active: true, requirements: [] },
    ];
    expect(betriebsmodellVorschlag(null, karten)).toEqual({
      ticken: null,
      zurueckgestellt: null,
    });
    expect(presetSchaltplan([], ['marktvermarktung'], karten)).toEqual([]);
  });

  it('Anwendungs-Preset Stufe 2: das Profil ist NIE ein Signal der Ableitung', () => {
    // Captain-Entscheid E3. Die Ableitung kennt das Feld gar nicht - ihre
    // Eingabe (`AnwendungSignals`) hat keinen Platz dafür, und genau das ist
    // der Beweis: was auf einer Anlage läuft, bleibt Anwendungen x Fähigkeiten.
    const signals = {
      hasStorage: false,
      hasPv: false,
      hasControllableConsumer: false,
      hasChargePoint: false,
      hasMeasurement: false,
      hasLeistungspreis: false,
      hasGridLimit: false,
      activeNodeTypes: [],
      hasCustomerRule: false,
      plantKind: 'eigenverbrauch',
      tarifArt: 'ohne',
      netzladenErlaubt: false,
    };
    expect(Object.keys(signals)).not.toContain('profil');
    expect(derivedAnwendungen(signals)).toEqual(['monitoring']);
  });

  it('Steuerung Stufe 0: eine Bestandsanlage verliert NICHTS - nur das Regal wird kurz', () => {
    // Die Stufe blendet aus, sie löscht nicht. Der Beweis in vier Teilen:
    //  1. das Regal führt genau die Betriebsmodelle,
    expect(REGAL.map((a) => a.id)).toEqual([
      'marktvermarktung',
      'lastspitzenkappung',
      'atypische-netznutzung',
    ]);
    //  2. die anderen sind ausgeblendet, nicht weg,
    expect(AUSSERHALB_REGAL.map((a) => a.id)).toEqual([
      'monitoring',
      'speicher-fahrplan',
      'ueberschuss',
      'verbraucher',
      'lastmanagement',
      'netz-und-vermarktung',
      'eigene-auswertung',
    ]);
    //  3. das WILLENS-Overlay liest weiterhin JEDE Karte - ein gespeichertes
    //     `aus` einer Regel-Anwendung darf nicht verloren gehen, sonst würde
    //     ein abgeschalteter Modus stillschweigend wiederbelebt,
    expect(
      profileStatesFrom({
        profiles: [{ id: 'marktvermarktung', state: 'an' } as never],
        weitere: [{ id: 'ueberschuss', state: 'aus' } as never],
      }),
    ).toEqual({ marktvermarktung: 'an', ueberschuss: 'aus' });
    //     ... auch aus der Antwort eines ÄLTEREN Backends ohne `weitere`.
    expect(
      profileStatesFrom({ profiles: [{ id: 'ueberschuss', state: 'aus' } as never] }),
    ).toEqual({ ueberschuss: 'aus' });
    //  4. und die M0-Projektion ist unberührt: eine nie migrierte Anlage
    //     erzeugt weiterhin nichts.
    expect(anlageSurface(NIE_MIGRIERT).modes).toEqual([]);
  });

  it('M7: die technische Schicht ist standardmäßig zu (ohne Admin-Token)', () => {
    // Ohne Plattform-Admin-Token (der Kundenfall UND ein älteres Backend / ein
    // Ladefehler) bleibt die Installateur-Ansicht geschlossen - eine Bestands-
    // oder Kundenanlage bekommt nie Entitätstypen, Kanäle oder Guard-Bänder zu
    // sehen. Genau EIN Helfer entscheidet das (rollen.showTechnicalLayer).
    expect(showTechnicalLayer()).toBe(false);
  });

  it('`usage_profile_override` wird NIRGENDS mehr geschrieben (Anwendungs-Programm Stufe 2)', () => {
    // Stufe 2 hat den letzten Schreibpfad entfernt (der Wizard-Vorwahl-Block).
    // Die DB-SPALTE bleibt lesbar und das Backend ist unangetastet - das
    // Portal schreibt sie nur nicht mehr. Geprüft wird auf dem KOMMENTAR-freien
    // Text: die Grabstein-Notizen in `adaptiveOnboarding.ts`/`AnlageFlow.tsx`
    // nennen die entfernten Namen absichtlich, und ein Wächter, der daran
    // scheitert, verböte seine eigene Dokumentation.
    const schreiber = sourceFiles().filter((f) =>
      /setUsageProfileOverride|overrideForChoice/.test(ohneKommentare(readFileSync(f, 'utf8'))),
    );
    expect(schreiber.map((f) => f.slice(SRC.length))).toEqual([]);
  });

  it('Stufe 2: das PRESET wird über die schmale Route geschrieben, nie über updateSite', () => {
    // Der EINE Schreibpfad ist `api.setAnwendungsPreset` (die schmale Route);
    // ein voll-repräsentatives `updateSite` aus dem Assistenten heraus wäre ein
    // Überschreib-Risiko für die Tarif-/Vergütungsfelder, die der Schritt nie
    // geladen hat.
    const schreiber = sourceFiles().filter((f) =>
      /setAnwendungsPreset/.test(ohneKommentare(readFileSync(f, 'utf8'))),
    );
    // api.ts = die Route selbst. „Profil ändern" in den Einstellungen ist seit Scheibe S3
    // (vp-anlage-konzept-n1 E3 = A, Bericht Paragraph 6.6) keine Kundenzeile mehr - die Registrierung
    // fragt „Zuhause oder Unternehmen" schon, das Preset braucht keinen zweiten, manuellen Schreibweg.
    // Der Anlege-Fluss schreibt das Preset ebenfalls nicht: sein Schritt „Betrieb" ist entfallen
    // (Anlage-Flow a1, D6).
    expect(schreiber.map((f) => f.slice(SRC.length)).sort()).toEqual([
      'api.ts',
    ]);
  });
});

describe('Anwendungs-Programm Stufe 3 — das Cockpit-Layout einer Bestandsanlage', () => {
  /**
   * Die tragende Invariante der Stufe: `cockpit_layout` ist für JEDE
   * Bestandsanlage leer, und `site.profil` ist NULL. Ohne beides muss die
   * Auflösung Zeichen für Zeichen die kanonische Reihenfolge liefern — die
   * DOM-Hälfte des Beweises steht in `pages/AnlagenPage.test.tsx` („rendert
   * OHNE gespeicherte Zeile Zeichen für Zeichen dasselbe wie ohne die Route").
   */
  const ALLE = [...CANONICAL_DESKTOP];

  it('ohne Zeile und ohne Profil ist die Auflösung der Katalog-Standard', () => {
    for (const canonical of [CANONICAL_DESKTOP, CANONICAL_PHONE]) {
      const r = layoutResolve({ canonical, verfuegbar: ALLE });
      expect(r.order).toEqual(canonical);
      expect(r.hidden).toEqual([]);
      expect(r.quelle).toBe('katalog');
    }
  });

  it('eine Anlage ohne Profil bekommt keine Preset-Schicht', () => {
    expect(presetLayout(null)).toBeNull();
    expect(presetLayout(undefined)).toBeNull();
  });

  it('die kanonischen Listen führen dieselben Bausteine wie der Katalog', () => {
    const katalog = BAUSTEINE.map((b) => b.id).sort();
    expect([...CANONICAL_DESKTOP].sort()).toEqual(katalog);
    expect([...CANONICAL_PHONE].sort()).toEqual(katalog);
  });

  it('die Rechner-Reihenfolge ist die frühere hart codierte Folge des Stapels', () => {
    // Vor Stufe 3 stand sie als JSX-Folge in `pages/AnlagenPage.tsx`: Bühne
    // (mit Geld-Leiste und Steuerungs-Fuß in ihr) → Kacheln → Börsenpreis →
    // Fahrplan → Komponenten → Zustand. Wer sie ändert, ändert das Cockpit
    // JEDER Bestandsanlage — deshalb steht sie hier als Wächter.
    expect(CANONICAL_DESKTOP).toEqual([
      'status',
      'energiefluss',
      'geld',
      'steuerung',
      // Die Kachel „Laden" - am Rechner nach der Steuerungs-Zeile (E2).
      'laden',
      'kacheln',
      'strompreis',
      'fahrplan',
      'komponenten',
      'zustand',
    ]);
    // Am Telefon führen die zwei täglichen Fragen als Zeilen (Mobil-Umbau).
    expect(CANONICAL_PHONE).toEqual([
      'status',
      'energiefluss',
      'geld',
      // Am Telefon direkt unter der Bühne (E2) - dort ist „lädt mein Auto?"
      // die erste Frage nach dem Fluss.
      'laden',
      'fahrplan',
      'steuerung',
      'strompreis',
      'kacheln',
      'komponenten',
      'zustand',
    ]);
  });

  it('Stufe 5: OHNE eigene Auswertungen ist alles Zeichen für Zeichen wie vorher', () => {
    // Die tragende Invariante der Stufe: `document.custom` ist für JEDE
    // Bestandsanlage leer (das Feld existierte nicht einmal). Ohne einen
    // einzigen Eintrag darf sich weder die kanonische Reihenfolge noch die
    // Auflösung noch das gespeicherte Dokument um ein Zeichen ändern.
    expect(mitEigenen(CANONICAL_DESKTOP, [])).toEqual(CANONICAL_DESKTOP);
    expect(mitEigenen(CANONICAL_PHONE, [])).toEqual(CANONICAL_PHONE);
    expect(eigeneAusSchichten({})).toEqual([]);
    expect(
      eigeneAusSchichten({
        eigen: { order: ['status'], hidden: [], shown: [], lead: null },
      }),
    ).toEqual([]);
    // Das gespeicherte Dokument trägt das Feld gar nicht erst - ein leeres
    // `custom: []` wäre eine Aussage, die es vorher nicht gab.
    const doc = anpassenDokument({
      arrangement: [...CANONICAL_DESKTOP],
      hidden: [],
      lead: null,
    });
    expect('custom' in doc).toBe(false);
    // Und die Auflösung bleibt der Katalog-Standard.
    const r = layoutResolve({ canonical: CANONICAL_DESKTOP, verfuegbar: ALLE });
    expect(r.order).toEqual(CANONICAL_DESKTOP);
    expect(r.quelle).toBe('katalog');
  });

  it('Stufe 5: eine eigene Auswertung landet an ihrer KANONISCHEN Stelle', () => {
    // Hinter den Kennzahlen (der Anker ihrer Vorlage), nicht hinten dran -
    // dieselbe Regel wie für jeden anderen frisch aufgetauchten Baustein.
    const def = {
      id: 'eigen:k1',
      titel: 'Wärmepumpe',
      darstellung: 'kachel' as const,
      entityId: 'e1',
      channel: 'power_kw',
      aggregat: 'jetzt' as const,
    };
    const canonical = mitEigenen(CANONICAL_DESKTOP, [def]);
    expect(canonical[canonical.indexOf('kacheln') + 1]).toBe('eigen:k1');
    expect(canonical.length).toBe(CANONICAL_DESKTOP.length + 1);
    // Sie ist erst verfügbar, wenn sie definiert ist - sonst würde die
    // Auflösung einen Schlüssel rendern, hinter dem nichts steht.
    expect(
      layoutResolve({ canonical, verfuegbar: [...ALLE, 'eigen:k1'] }).order,
    ).toContain('eigen:k1');
    expect(layoutResolve({ canonical, verfuegbar: ALLE }).order).not.toContain('eigen:k1');
  });

  it('Kachel „Laden": eine Anlage OHNE Ladepunkt sieht sie nie', () => {
    // Der Baustein steht in beiden kanonischen Listen, aber `verfuegbar` ist
    // der harte Filter davor: ohne Ladepunkt fällt er heraus, und das Cockpit
    // einer Bestandsanlage ist Zeichen für Zeichen das von vorher.
    const ohneLaden = ALLE.filter((id) => id !== 'laden');
    for (const canonical of [CANONICAL_DESKTOP, CANONICAL_PHONE]) {
      const r = layoutResolve({ canonical, verfuegbar: ohneLaden });
      expect(r.order).toEqual(canonical.filter((id) => id !== 'laden'));
      expect(r.order).not.toContain('laden');
      expect(r.quelle).toBe('katalog');
    }
    // Und die reine Ableitung sagt dasselbe: ohne Ladepunkt keine Kachel.
    expect(ladenKachel({ charging: { budget: null, chargers: [] } })).toBeNull();
    expect(ladenKachel({ charging: null })).toBeNull();
  });

  it('Knoten „Laden": ohne Ladepunkt ist der Energiefluss ZEICHENGLEICH zu vorher', () => {
    // Der fünfte Kreis (Konzept `vp-verbraucher-cockpit-k1` §6, E3) hängt an
    // GENAU einer Eingabe. Fehlt sie - und ohne Ladepunkt fehlt sie immer,
    // weil `flussKnoten` dann null liefert -, sind viewBox, Knotenmenge und
    // jede Koordinate dieselben wie vor dieser Runde.
    expect(flussKnoten(ladenKachel({ charging: null }))).toBeNull();
    expect(flussKnoten(ladenKachel({ charging: { budget: null, chargers: [] } }))).toBeNull();
    const ohne = layoutFlow(FLUSS_TOPO, []);
    for (const charging of [undefined, null]) {
      const l = layoutFlow(FLUSS_TOPO, [], { charging });
      expect([l.W, l.H, l.hubX, l.hubY]).toEqual([ohne.W, ohne.H, ohne.hubX, ohne.hubY]);
      expect(l.vertices.map((v) => [v.key, v.role, v.x, v.y, v.toX, v.toY])).toEqual(
        ohne.vertices.map((v) => [v.key, v.role, v.x, v.y, v.toX, v.toY]),
      );
    }
    // Nicht vakuum: MIT Knoten wächst die viewBox und es gibt einen Kreis mehr.
    const mit = layoutFlow(FLUSS_TOPO, [], {
      charging: { kw: 11, wort: 'lädt', aktiv: true, count: 1 },
    });
    expect(mit.H).toBeGreaterThan(ohne.H);
    expect(mit.vertices).toHaveLength(ohne.vertices.length + 1);
  });

  it('das Layout ist server-seitig — im Portal gibt es dafür KEIN localStorage', () => {
    // Hausregel (§2.4): Layout-Präferenzen liegen nie im Browser; der Admin
    // gestaltet für den Kunden, also muss der Speicher RLS-gefenced sein.
    const layoutCode = readFileSync(join(SRC, 'cockpitLayout.ts'), 'utf8');
    const hookCode = readFileSync(join(SRC, 'useCockpitLayout.ts'), 'utf8');
    for (const code of [layoutCode, hookCode]) {
      expect(ohneKommentare(code)).not.toContain('localStorage');
      expect(ohneKommentare(code)).not.toContain('sessionStorage');
    }
  });
});

/**
 * Die Bestands-Anlage des Energiefluss-Wächters: vier Rollen, ein Haus - genau
 * die Form, an der ein fünfter Knoten sich zeigen WÜRDE.
 */
const FLUSS_TOPO: Topology = {
  schema_version: '1.0',
  nodes: [
    { role: 'pv', value_kw: 69.8, flow_active: true, direction: 'in', members: [{ entity_id: 'deye', label: null, primary: true, value_kw: 69.8 }] },
    { role: 'storage', value_kw: 8.2, soc_pct: 69, flow_active: true, direction: 'out', members: [{ entity_id: 'deye', label: 'B', primary: true, value_kw: 8.2 }] },
    { role: 'consumer', value_kw: 14.1, flow_active: true, direction: 'out', members: [{ entity_id: 'haus', label: 'H', primary: true, value_kw: 14.1 }] },
    { role: 'grid', value_kw: 33.3, flow_active: true, direction: 'out', members: [{ entity_id: 'deye', label: 'N', primary: true, value_kw: -33.3 }] },
  ],
};

describe('Anwendungs-Programm Stufe 4 — das Portfolio-Cockpit über Bestandsdaten', () => {
  /**
   * Die tragende Invariante der Stufe hat ZWEI Hälften, und nur die zweite
   * ändert sich sichtbar (E5, gewollt):
   *
   * 1. **Der EINZEL-Anlagen-Kunde ist zeichengleich unberührt** — er hat keine
   *    Flotten-Ebene, also weder Portfolio-Punkt noch Portfolio-Landung; seine
   *    Übersicht IST seine Anlagen-Seite wie seit je.
   * 2. **Der BETREIBER-Pfad behält Fläche und Dichte** — er bekam schon vor
   *    Stufe 4 das Portfolio mit der Operator-Tabelle, und genau das bekommt
   *    er weiter; NEU sind darin nur die Bausteine, die eine aktive Anwendung
   *    beisteuert.
   *
   * Was sich ändert, ist der Endkunde AB ZWEI Anlagen — die U0/U5-Änderung.
   * Sie steht hier ausdrücklich als Wächter, damit niemand sie versehentlich
   * zurücknimmt oder unbemerkt ausweitet.
   */
  const flotte = (siteCount: number, betriebsart: 'endkunde' | 'betreiber' | null) => ({
    isAdmin: false,
    loaded: true,
    tenantReady: true,
    betriebsart,
    siteCount,
  });

  it('EINE Anlage: kein Portfolio, keine Weiterleitung — byte-identisch zu vorher', () => {
    for (const betriebsart of ['endkunde', null] as const) {
      const i = flotte(1, betriebsart);
      expect(isFleetShell(betriebsart, 1)).toBe(false);
      expect(showPortfolioNav(i)).toBe(false);
      expect(redirectToPortfolio(i)).toBe(false);
      expect(showOverviewNav(i)).toBe(false);
      // Seine Übersicht ist die Anlagen-Seite - unverändert seit der IA.
      expect(redirectOverviewToAnlage(i)).toBe(true);
    }
  });

  it('der BETREIBER behält Fläche UND Dichte (auch mit einer Anlage)', () => {
    const i = flotte(1, 'betreiber');
    expect(showPortfolioNav(i)).toBe(true);
    expect(redirectToPortfolio(i)).toBe(true);
    expect(showOverviewNav(i)).toBe(false);
    // Die kompakte Zeile bleibt seine Dichte.
    expect(portfolioDichte('betreiber')).toBe('kompakt');
  });

  it('U0/U5: der Endkunde ab ZWEI Anlagen wechselt auf das Portfolio - in Karten-Dichte', () => {
    const i = flotte(3, 'endkunde');
    // Vor Stufe 4: showPortfolioNav false, showOverviewNav true
    // (die `FleetUebersicht`). Jetzt dieselbe Fläche wie der Betreiber ...
    expect(showPortfolioNav(i)).toBe(true);
    expect(showOverviewNav(i)).toBe(false);
    // ... aber in der RUHIGEN Dichte (Revision 2: dieselbe Tabelle, nur mit
    // mehr Luft und einer Satz-Unterzeile).
    expect(portfolioDichte('endkunde')).toBe('komfortabel');
    // Und sein altes Lesezeichen `#/uebersicht` gilt weiter.
    expect(redirectToPortfolio(i)).toBe(true);
  });

  it('ein Bestandskunde OHNE gesetzten Rahmen folgt derselben Heuristik + Komfort', () => {
    expect(showPortfolioNav(flotte(2, null))).toBe(true);
    expect(portfolioDichte(null)).toBe('komfortabel');
  });

  it('eine Flotten-Zeile eines ÄLTEREN Backends erfindet keine Anwendung', () => {
    // Ohne `anwendungen` (kein Stufe-4-Server) leitet das Portal aus der Zeile
    // ab, was es belegen kann - Monitoring plus, mit Speicher, den Fahrplan.
    const alt = {
      id: 'a',
      name: 'Bestandsanlage',
      plantKind: 'eigenverbrauch',
      netzladenErlaubt: false,
      batteryWithoutDevice: false,
      deviceCount: 1,
      onlineCount: 1,
      waitingCount: 0,
      worstStatus: 'online',
      lastSeenAt: null,
      live: null,
      plannedSavingsTodayEur: null,
    } as never;
    expect(anwendungenVonAnlage(alt)).toEqual(['monitoring']);
  });

  it('eine Flotte ohne Kennzahlen zeigt NUR die Pflicht-Bausteine, nie Zellen mit „—"', () => {
    const leer = portfolioKennzahlen(null, null, new Date());
    const ids = verfuegbareBausteine({
      anwendungen: ['monitoring', 'speicher-fahrplan'],
      kennzahlen: leer,
      anlagen: 3,
    });
    expect(ids).toEqual(['flotten-status', 'anlagen']);
  });

  it('die kanonische Portfolio-Reihenfolge ist der Wächter über den Standard', () => {
    // Wer sie ändert, ändert die Landung JEDES Mehr-Anlagen-Kunden, der keine
    // eigene Zeile in `cockpit_layout` hat - also fast aller.
    expect(CANONICAL_PORTFOLIO).toEqual([
      'flotten-status',
      // UEMS AP-01 IP-6: nur auf der Unternehmens-/Standort-Übersicht verfügbar,
      // jede andere Flotte behält ihre Anordnung (`verfuegbareBausteine`).
      'datenlage',
      'netzbezug-gesamt',
      'erloese',
      'speicher',
      'lastspitzen',
      'ladepunkte',
      'pv-jetzt',
      'erzeugung-heute',
      'verbrauch-heute',
      'netz-heute',
      // UEMS AP-13 IP-7: nur auf einer Übersicht UND nur mit Inhalt — jede andere Flotte bleibt, wie sie ist.
      'messstellen',
      'energiebilanz',
      'kennzahlen',
      // UEMS AP-16 IP-24: nur am Unternehmen, nur mit freigegebenem Bewertungsstand und `energieeinsatz.ansehen`.
      'bewertung',
      // UEMS AP-18 IP-19: nur am Unternehmen, nur mit einem Energieziel, einer Maßnahme, Abweichung oder Auffälligkeit.
      'ziele-massnahmen',
      // UEMS AP-19 IP-21: nur am Unternehmen, nur mit einer fälligen oder in den nächsten Tagen fälligen Frist.
      'energiemanagement',
      'anlagen',
    ]);
    expect([...CANONICAL_PORTFOLIO].sort()).toEqual(PORTFOLIO_BAUSTEINE.map((b) => b.id).sort());
  });

  it('die frühere FleetUebersicht ist ERSATZLOS übergegangen, nicht dupliziert', () => {
    // Zwei Flotten-Bilder auf zwei Adressen waren der Zustand, den E5 beendet.
    const code = ohneKommentare(readFileSync(join(SRC, 'pages/UebersichtPage.tsx'), 'utf8'));
    expect(code).not.toContain('function FleetUebersicht');
    expect(code).toContain('PortfolioCockpit');
  });
});

// ---------------------------------------------------------------------------
// Portfolio Revision 2 — was ERSATZLOS entfallen ist
// ---------------------------------------------------------------------------

describe('Portfolio Revision 2 — Abbau-Invarianten', () => {
  it('der Geld-HELD ist weg: kein Marken-Verlauf mehr im Betriebs-Portal', () => {
    // Captain 25.08.2026: der Verlauf gehört Login und Marketing. Kehrt
    // `EarningsHero` zurück, kehrt mit ihm die Fläche zurück, gegen die
    // Revision 2 gebaut ist.
    for (const f of sourceFiles()) {
      expect(ohneKommentare(readFileSync(f, 'utf8')), f).not.toMatch(
        /\bEarningsHero\b|\bFleetStatusCard\b/,
      );
    }
  });

  it('die Kennzahlen-Leiste hat das 235-px-Kachelgitter abgelöst', () => {
    // `.vp-portfolio-kpis` war das `auto-fit`-Gitter, dessen letzte Kachel bei
    // fast jeder Breite als Waise in einer eigenen Reihe stand (Befund P1).
    for (const f of sourceFiles()) {
      expect(ohneKommentare(readFileSync(f, 'utf8')), f).not.toContain('vp-portfolio-kpis');
    }
  });

  it('es gibt nur EINE Übersicht: die vier Blöcke - für jede Betriebsart', () => {
    // Entscheid 25.09.2026: Endkunde, Automatisch und Betreiber sehen dieselbe
    // Übersicht. Kehren Leiste und Tabelle oder eine Weiche nach Betriebsart
    // zurück, sieht ein Konto ohne gesetzte Betriebsart wieder eine andere
    // Fläche als eines mit „Endkunde".
    const code = ohneKommentare(readFileSync(join(SRC, 'components/PortfolioCockpit.tsx'), 'utf8'));
    expect(code).toContain('KundenUebersicht');
    expect(code).not.toMatch(/\bAnlagenTabelle\b|\bKennzahlLeiste\b|\bbetriebsart\b/i);
    // Die Flotten-Karte lebt weiter - aber als Karte der Anlagen-LISTE
    // (`#/anlagen`), nicht als zweite Flotten-Fassung des Portfolios.
    expect(code).not.toContain('FleetSiteCard');
  });

  it('der Layout-Speicher bleibt SERVER-seitig, auch für die neuen Flächen', () => {
    // Der Admin gestaltet für den Kunden - eine Browser-Ablage wäre pro Gerät
    // und damit keine Vorgabe.
    for (const name of [
      'components/PortfolioCockpit.tsx',
      'components/AnlagenTabelle.tsx',
      'components/KennzahlLeiste.tsx',
      'portfolioCockpit.ts',
      'portfolioVorschau.ts',
    ]) {
      const code = ohneKommentare(readFileSync(join(SRC, name), 'utf8'));
      expect(code, name).not.toMatch(/localStorage|sessionStorage/);
    }
  });
});

describe('Steuerung Stufen 1+2: eine Anlage OHNE Daten bleibt ehrlich leer', () => {
  it('die Jetzt-Zone erfindet ohne Steuerbares keine Zeile', () => {
    const v = jetztZone({ now: new Date('2026-08-25T12:00:00Z') });
    expect(v.zeilen).toEqual([]);
    expect(v.banner).toBeNull();
    // Statt einer Zeile mit „—" steht dort der WEG.
    expect(v.leer).toBe(JETZT_LEER);
  });

  it('die Jetzt-Zone behauptet ohne Rücklesen keinen Speicher-Zustand', () => {
    const v = jetztZone({
      speicher: {
        control: null, expectControl: false,
        plantKind: 'eigenverbrauch', now: new Date('2026-08-25T12:00:00Z'),
      },
      now: new Date('2026-08-25T12:00:00Z'),
    });
    expect(v.zeilen).toEqual([]);
  });

  it('die Folgen-Karte trägt ohne Fahrplan-Zahl NIE einen erfundenen Betrag', () => {
    const k = regelFolgen({ name: 'R', satz: null, art: 'geraet' });
    const alles = k.bloecke.flatMap((b) => b.zeilen).join(' ');
    expect(alles).not.toMatch(/\d+[,.]\d+\s*(€|kWh)/);
    expect(alles).toContain('Nicht abschätzbar');
  });

  it('der Vorrang-Hinweis sagt seit Stufe 3 auf BEIDEN Zweigen „Ihre Regel geht vor"', () => {
    // ⚠ Der Umschaltpunkt WAR Stufe 3 (A3-A5): seit die Box für eine
    // beanspruchte Komponente keinen Fahrplan-Sollwert mehr einspeist und der
    // Optimierer sie als gehalten plant, hält die Anlage die Zusage - vorher
    // wäre sie eine gewesen, die sie nicht hält.
    expect(VORRANG_FOLGEN.speicher).toContain('Ihre Regel geht vor');
    expect(VORRANG_FOLGEN.geraet).toContain('Ihre Regel geht vor');
    for (const zeile of Object.values(VORRANG_ZEILE)) {
      expect(zeile).toContain('Regel vor Fahrplan');
      expect(zeile).not.toContain('Fahrplan vor Regel');
    }
    // ... aber KEINE Zahl: „was das kostet" ist Stufe 7, bis dahin wäre sie
    // erfunden (die Echtheits-Regel des Hauses).
    for (const text of [...Object.values(VORRANG_FOLGEN), ...Object.values(VORRANG_ZEILE)]) {
      expect(text).not.toMatch(/\d+[,.]\d+\s*(€|kWh)/);
    }
  });

  it('eine SPEICHER-Regel nennt die Folge für ein laufendes Betriebsmodell (A5b)', () => {
    // Der Server legt das konkurrierende Betriebsmodell bei der Aktivierung
    // stillt statt die Regel mit V-5 abzulehnen - die Folgen-Karte sagt das
    // VOR dem Klick, sonst wäre es eine Überraschung.
    expect(VORRANG_FOLGEN.speicher).toContain('Betriebsmodell');
    expect(VORRANG_FOLGEN.speicher).toContain('pausiert');
    // Bei einem GERÄT gibt es kein Betriebsmodell, das pausieren könnte.
    expect(VORRANG_FOLGEN.geraet).not.toContain('Betriebsmodell');
  });

  it('die Jetzt-Zone speichert nichts im Browser', () => {
    // Seit den Reitern trägt `steuerung/` den Jetzt-Kopf.
    for (const name of ['steuerungJetzt.ts', 'steuerung/GeraeteReiter.tsx', 'steuerung/bild.ts', 'regeln/folgen.ts']) {
      const code = ohneKommentare(readFileSync(join(SRC, name), 'utf8'));
      expect(code, name).not.toMatch(/localStorage|sessionStorage/);
    }
  });
});

// ---------------------------------------------------------------------------
// Steuerung Stufe 5 — Bestandsanlagen und der Abbau
// ---------------------------------------------------------------------------

describe('Steuerung Stufe 5: eine Anlage OHNE aktives Betriebsmodell ist unberührt', () => {
  const NOW = new Date('2026-08-25T12:00:00');

  function profil(over: Partial<SiteProfile> & { id: string }): SiteProfile {
    return {
      label: over.id,
      state: null,
      derivedActive: false,
      active: false,
      unlocks: { views: [], widgets: [], moneyStream: null },
      requirements: [],
      blockedReason: null,
      origin: null,
      flowRef: null,
      gatedNodeTypes: [],
      gatedNodesEnabled: true,
      ...over,
    };
  }

  it('⚠ ohne aktives Modell steht der GRUNDMODUS - kein Altbestand, kein „seit"', () => {
    // Der Zustand jeder Anlage, die nie ein Betriebsmodell eingeschaltet hat.
    const zone = betriebsmodellZone(
      [profil({ id: 'lastspitzenkappung' }), profil({ id: 'marktvermarktung' })],
      [], null, NOW,
    );
    expect(zone.aktiv).toBeNull();
    expect(zone.altbestand).toEqual([]);
    expect(zone.radio.every((k) => k.seit === null && k.beleg === null)).toBe(true);
  });

  it('ohne Server-Antwort (älteres Backend) behauptet die Zone GAR NICHTS', () => {
    expect(betriebsmodellZone(null, [], null, NOW)).toEqual({
      radio: [], eigene: [], nichtMoeglich: [], aktiv: null, altbestand: [],
    });
    expect(betriebsmodellZone(undefined, [], null, NOW).radio).toEqual([]);
  });

  it('⚠ ein ÄLTERER Server ohne `exklusivGruppe` fällt auf den KATALOG zurück', () => {
    // Die Gruppe ist eine Server-Angabe; kennt der Server sie nicht, entscheidet
    // die byte-gleiche Katalog-Kopie - und die kennt sie.
    const karten = betriebsmodellKarten(
      [profil({ id: 'marktvermarktung' }), profil({ id: 'lastmanagement' })],
      [], null, NOW,
    );
    expect(karten.map((k) => k.id)).toEqual(['marktvermarktung']);
    expect(karten[0].gruppe).toBe('speicher');
    // ⚠ Und der Katalog filtert die Karte, die kein Betriebsmodell mehr ist:
    // ein ÄLTERER Server, der `lastmanagement` noch im Regal schickt, bringt
    // sie NICHT zurück (Verbrauchsmanagement v1).
    expect(karten.map((k) => k.id)).not.toContain('lastmanagement');
  });

  it('die Zone speichert nichts im Browser', () => {
    for (const name of ['betriebsmodelle.ts', 'steuerung/Blaetter.tsx']) {
      const code = ohneKommentare(readFileSync(join(SRC, name), 'utf8'));
      expect(code, name).not.toMatch(/localStorage|sessionStorage/);
    }
  });
});

describe('Steuerung Stufe 5 — Abbau-Invarianten', () => {
  /**
   * ⚠ Der Ko-Optimierungs-Streifen und der SoC-Reservierungs-Stack sind
   * ERSATZLOS entfallen: es läuft immer nur EIN Betriebsmodell, ein Streifen
   * über die gemeinsame Optimierung zweier erklärte also einen Zustand, den die
   * Fläche gerade abschafft — und auf einem Altbestand argumentierte er GEGEN
   * die Wahl, um die die Zone bittet.
   */
  it('coOptimization / socReservationStack / CoOptimizationStrip existieren nicht mehr', () => {
    const dateien = [
      'steuerungArea.ts',
      'pages/SteuerungSection.tsx',
      'steuerung/SteuerungSeite.tsx',
    ];
    for (const name of dateien) {
      const code = ohneKommentare(readFileSync(join(SRC, name), 'utf8'));
      expect(code, name).not.toMatch(/\bcoOptimization\b/);
      expect(code, name).not.toMatch(/\bsocReservationStack\b/);
      expect(code, name).not.toMatch(/\bCoOptimizationStrip\b/);
      expect(code, name).not.toMatch(/\bbatteryModes\b/);
    }
  });

  it('die Kunden-Steuerung ruft KEINE Admin-Route mehr auf', () => {
    // Der Streifen war der einzige Verbraucher der admin-only
    // `optimizerApi.configViaSwitcher` auf einer Kundenfläche.
    const code = ohneKommentare(readFileSync(join(SRC, 'pages/SteuerungSection.tsx'), 'utf8'));
    expect(code).not.toMatch(/optimizerApi/);
  });

  it('die alte Profil-ZEILE (ProfileRowView) ist durch die Karten ersetzt', () => {
    const code = ohneKommentare(readFileSync(join(SRC, 'pages/SteuerungSection.tsx'), 'utf8'));
    expect(code).not.toMatch(/ProfileRowView/);
    // Seit den Reitern wählt man das Betriebsmodell im Blatt „Speicher".
    const blatt = ohneKommentare(readFileSync(join(SRC, 'steuerung/Blaetter.tsx'), 'utf8'));
    expect(blatt).not.toMatch(/ProfileRowView/);
    expect(blatt).toMatch(/Betriebsmodell/);
  });
});

// ---------------------------------------------------------------------------
// Steuerung Stufe 6 — eine Anlage OHNE Vorschlags-Zutaten ist unberührt
// ---------------------------------------------------------------------------

describe('Steuerung Stufe 6: ohne Zutaten gibt es keine Vorschlags-Karte', () => {
  const NOW = new Date('2026-08-25T08:00:00Z');

  it('ohne Fahrplan UND ohne steuerbare Komponente entsteht nichts', () => {
    expect(vorschlaege({ slots: null, consumers: [], now: NOW })).toEqual([]);
    expect(vorschlaege({ slots: [], consumers: [], now: NOW })).toEqual([]);
  });

  it('ein Vorschlag erzeugt NIE selbst eine Regel — er füllt nur den Baukasten', () => {
    // Der Beleg ist strukturell: die reine Schicht kennt keinen einzigen
    // Schreibpfad, und die Fläche reicht `prefill` in den BESTEHENDEN
    // Baukasten. Eine Vorlagen-Mechanik wäre genau das, was der Captain
    // ausgeschlossen hat („nur freier Builder").
    const code = ohneKommentare(readFileSync(join(SRC, 'vorschlaege.ts'), 'utf8'));
    expect(code).not.toMatch(/\bapi\./);
    expect(code).not.toMatch(/fetch\(/);
    expect(code).not.toMatch(/localStorage|sessionStorage/);
  });

  it('die Vorschlags-Fläche speichert nichts im Browser', () => {
    // Die Ablehnung ist server-seitig (§7 `localStorage`-Verbot) - sonst
    // überlebte sie den Gerätewechsel nicht und wäre keine Entscheidung.
    for (const name of ['vorschlaege.ts', 'steuerung/neu.ts', 'steuerung/GeraeteReiter.tsx']) {
      const code = ohneKommentare(readFileSync(join(SRC, name), 'utf8'));
      expect(code, name).not.toMatch(/localStorage|sessionStorage/);
    }
  });
});

// ---------------------------------------------------------------------------
// Steuerung Stufen 8+9 „Umzüge + Datenbereinigung"
// ---------------------------------------------------------------------------

describe('Steuerung Stufen 8+9: Umzüge und Datenbereinigung', () => {
  it('„Eigene Auswertung" hat KEINEN Schalter mehr — sie wohnt im Cockpit', () => {
    // Stufe 8: die Klasse wechselt von `regel` auf `cockpit`. Der Unterschied
    // zu `basis` ist NICHT „läuft immer", sondern „wird AN EINEM ANDEREN ORT
    // gesteuert" — deshalb ein eigenes Wort und ein eigener Ablehnungs-Satz.
    const eigen = ANWENDUNGEN.find((a) => a.id === 'eigene-auswertung');
    expect(eigen?.klasse).toBe('cockpit');
    expect(eigen?.abschaltbar).toBe(false);
    expect(istCockpitGesteuert('eigene-auswertung')).toBe(true);
    // Sie steht in KEINEM Preset auf „an": ein Preset kann sie nicht wählen.
    expect(eigen?.preset.privat).toBe('abgeleitet');
    expect(eigen?.preset.gewerbe).toBe('abgeleitet');
    expect(vorauswahl('privat')).not.toContain('eigene-auswertung');
    expect(vorauswahl('gewerbe')).not.toContain('eigene-auswertung');
    // Und der Schaltplan legt für sie NIE einen Schalter um.
    for (const profil of ['privat', 'gewerbe'] as const) {
      const plan = presetSchaltplan(profil, [], []);
      expect(plan.map((p) => p.id)).not.toContain('eigene-auswertung');
    }
  });

  it('istCockpitGesteuert urteilt über eine UNBEKANNTE Id nie „ja"', () => {
    expect(istCockpitGesteuert('marktvermarktung')).toBe(false);
    expect(istCockpitGesteuert('monitoring')).toBe(false);
    // Ein neuerer Server mit einer Anwendung, die diese Kopie nicht kennt.
    expect(istCockpitGesteuert('brandneu')).toBe(false);
    expect(istCockpitGesteuert(null)).toBe(false);
    expect(istCockpitGesteuert(undefined)).toBe(false);
  });

  it('Stufe 9: die Klassen, deren Zeilen die Migration löscht, sind GENAU zwei', () => {
    // Die Migration V20260847000000 löscht `site_profile_state`-Zeilen der
    // Klassen `basis` und `regel` — die Ids stehen dort AUSGESCHRIEBEN (eine
    // angewandte Migration darf ihre Wirkung nicht von einer Ressource
    // abhängig machen, die sich morgen ändert). Dieser Wächter hält fest,
    // WELCHE Ids das heute sind: wer eine Anwendung in eine dieser Klassen
    // schiebt, muss die Migrations-Liste bewusst mitziehen.
    //
    // ⚠ `lastmanagement` ist mit dem Verbrauchsmanagement v1 in die Klasse
    // `basis` gewechselt (es ist SCHUTZ, kein Betriebsmodell) - und genau
    // deshalb trägt es eine EIGENE Migration (V20260862000000), die seine
    // Zeilen wegräumt. Wer eine weitere Anwendung hierher schiebt, zieht seine
    // Migrations-Liste bewusst mit.
    const geloescht = ANWENDUNGEN
      .filter((a) => a.klasse === 'basis' || a.klasse === 'regel')
      .map((a) => a.id)
      .sort();
    // `netz-und-vermarktung` (UEMS EZ-6) kam NEU als `basis` dazu: nicht abschaltbar, also lehnt der
    // Server jeden Schreibweg ab (SiteProfileService) - es gibt keine Zeile, die eine Migration räumen müsste.
    expect(geloescht).toEqual(
      ['monitoring', 'speicher-fahrplan', 'ueberschuss', 'verbraucher', 'lastmanagement',
        'netz-und-vermarktung'].sort(),
    );
    // Was BLEIBT: die vier Betriebsmodelle und die cockpit-Anwendung. Ihre
    // Zeilen tragen eine Entscheidung, die der Kunde wirklich getroffen hat.
    const bleibt = ANWENDUNGEN
      .filter((a) => a.klasse === 'geschaeft' || a.klasse === 'cockpit')
      .map((a) => a.id)
      .sort();
    expect(bleibt).toEqual(
      [
        'marktvermarktung',
        'lastspitzenkappung',
        'atypische-netznutzung',
        'eigene-auswertung',
      ].sort(),
    );
  });

  it('das Kundenwort „Anwendung" kommt in keinem Katalog-Text mehr vor', () => {
    // Stufe 8 Wortprüfung: „Betriebsmodell" ist das Kundenwort; „Anwendung"
    // bleibt das INTERNE Modell (jede Code-Id, jeder Feldname). Der volle
    // Wächter über alle Kundenflächen steht in `copy.test.ts`.
    for (const a of ANWENDUNGEN) {
      for (const [feld, text] of Object.entries({
        label: a.label,
        nutzen: a.nutzen,
        leer_zustand: a.leer_zustand ?? '',
      })) {
        expect(text, `${a.id}.${feld}`).not.toMatch(/\bAnwendung(en)?\b/);
      }
    }
  });

  it('„Komponenten & Regeln" existiert nirgends mehr — die Seite heisst „Komponenten"', () => {
    for (const a of ANWENDUNGEN) {
      expect(a.leer_zustand ?? '', a.id).not.toContain('Komponenten & Regeln');
    }
  });
});

describe('UEMS AP-01 IP-5 — die Startansicht-Weiche lässt den Einzel-Anlagen-Kunden stehen', () => {
  /**
   * Die härteste Anforderung des Pakets: ein Kunde mit genau einer Anlage merkt
   * NICHTS — gleich, in welcher Form die Standorte ankommen (gar nicht, ohne
   * Standort, mit dem Standort der Bestandsübernahme, mit einem Standort ohne
   * Zuordnung). Verglichen wird gegen die Schale OHNE Ebene — genau die
   * Eingabe, die `canonicalShellRoute` vor IP-5 bekam — und die gerenderte
   * Schale Zeichen für Zeichen gegen die von vorher (Aufruf ohne `pfad`).
   */
  const halle1 = FIXTURE_IDS.an1;
  const ids = [halle1];
  const heute: ShellInput = { isAdmin: false, loaded: true, tenantReady: true, betriebsart: 'endkunde', siteCount: 1 };
  const formen: [string, Orte | null][] = [
    ['nicht geladen / älteres Backend', null],
    [
      'Unternehmen ohne Standort',
      orteAus(
        {
          stichtag: '2026-09-20',
          standorte: [],
          nichtGezeigt: [],
          nochNichtZugeordnet: { anlagenZahl: 1, anlagen: [{ id: halle1, name: 'Werk Ahrenberg – Halle 1' }] },
        },
        ahrenbergUnternehmen({ standortZahl: 0, anlagenZahl: 1, nochNichtZugeordnetZahl: 1, sitz: null }),
      ),
    ],
    [
      'Standort aus der Bestandsübernahme (AP-02 A5)',
      orteAus(bestandEineAnlage(), ahrenbergUnternehmen({ standortZahl: 1, anlagenZahl: 1, sitz: null })),
    ],
    [
      'Standort, die Anlage noch nicht zugeordnet',
      orteAus(
        { ...bestandEineAnlage(), standorte: [{ ...halle1Entwurf(), anlagen: [], anlagenZahl: 0 }] },
        ahrenbergUnternehmen({ standortZahl: 1, anlagenZahl: 1, nochNichtZugeordnetZahl: 1, sitz: null }),
      ),
    ],
  ];
  // firstmate K2: Werk Ahrenberg misst bereits (ahrenbergFunktionen Vorgabe) — die härteste
  // Anforderung gilt für einen Bestandskunden, der längst misst, nicht für einen Entwurf.
  const mitEbene = (orte: Orte | null): ShellInput => ({
    ...heute,
    ebene: startEbene({ isAdmin: false, betriebsart: 'endkunde', siteIds: ids, orte, funktionen: ahrenbergFunktionen() }),
  });
  const routen: Route[] = [
    pageRoute('uebersicht'),
    pageRoute('anlagen'),
    anlageRoute(halle1),
    anlageRoute(halle1, 'fahrplan'),
    anlageRoute('unbekannt', 'messwerte'),
    { page: 'anlagen', siteId: halle1, sub: 'geraet', geraet: { ref: 'VP-DEMO-0001', geraetId: 'inverter' } },
    pageRoute('portfolio'),
    pageRoute('portfolio-messwerte'),
    pageRoute('portfolio-standorte'),
    pageRoute('hilfe'),
    standortRoute(FIXTURE_IDS.st1),
  ];

  it('Einzel-Anlagen-Kunde byte-identisch', () => {
    for (const [form, orte] of formen) {
      const shell = mitEbene(orte);
      for (const route of routen) {
        const fall = `${form} · ${hashForRoute(route)}`;
        expect(JSON.stringify(canonicalShellRoute({ shell, route, siteIds: ids })), fall)
          .toBe(JSON.stringify(canonicalShellRoute({ shell: heute, route, siteIds: ids })));
        expect(JSON.stringify(kopfPfad({ shell, route, anlageId: halle1, fleetLabel: 'Meine Anlagen' })), fall)
          .toBe(JSON.stringify(kopfPfad({ shell: heute, route, anlageId: halle1, fleetLabel: 'Meine Anlagen' })));
      }
      expect([showPortfolioNav(shell), showOverviewNav(shell), redirectOverviewToAnlage(shell)], form)
        .toEqual([showPortfolioNav(heute), showOverviewNav(heute), redirectOverviewToAnlage(heute)]);
    }

    // Die Schale, wie `App.tsx` sie baut — vorher ohne Pfad, nachher mit dem Pfad der Weiche.
    const sites = [{ id: halle1, name: 'Werk Ahrenberg – Halle 1' }] as Site[];
    const devices = { devices: [], fetchedAt: null };
    const surface = anlageSurface({
      entities: [],
      config: { plantKind: 'eigenverbrauch', tarifArt: 'dynamisch' },
    } as unknown as AnlageSurfaceInput);
    const schaleHtml = (anlage: Parameters<typeof AppShell>[0]['anlage']) => {
      const { container } = render(
        createElement(AppShell, {
          page: 'anlagen',
          onNavigate: () => {},
          isAdmin: false,
          showOverview: false,
          showPortfolio: false,
          fleetLabel: 'Meine Anlagen',
          showAddAnlage: true,
          onAddAnlage: () => {},
          counts: { sites: 1, devices: 1 },
          tenants: [],
          tenantOverride: null,
          onTenantChange: () => {},
          anlage,
          children: createElement('p', null, 'Cockpit'),
        }),
      );
      const html = container.innerHTML;
      cleanup();
      return html;
    };
    const gemeinsam = {
      siteId: halle1,
      siteName: 'Werk Ahrenberg – Halle 1',
      sites,
      onSelectSite: () => {},
      sidebar: anlageSidebar(surface, 0),
      activeKey: 'cockpit',
      onOpenSub: () => {},
      onOpenPage: () => {},
      onOpenFleet: null,
      health: null,
    };
    const vorher = schaleHtml({
      ...gemeinsam,
      siteOptions: anlagenOptionen({ sites, devices, mitFlotte: false, flottenLabel: 'Meine Anlagen' }),
    });
    expect(vorher).toContain('Werk Ahrenberg – Halle 1');
    // Der Vergleich beisst: ein einziges Glied davor wäre ein anderes Bild.
    expect(
      schaleHtml({
        ...gemeinsam,
        pfad: [{ wert: '__standort__', label: 'Werk Ahrenberg – Halle 1', onOpen: () => {} }],
      }),
    ).not.toBe(vorher);
    for (const [form, orte] of formen) {
      const p = kopfPfad({ shell: mitEbene(orte), route: anlageRoute(halle1), anlageId: halle1, fleetLabel: 'Meine Anlagen' });
      const rueckwege = p.vor.some((g) => g.ebene !== 'flotte') ? p.vor.map(pfadZeile) : undefined;
      const nachher = schaleHtml({
        ...gemeinsam,
        siteOptions: anlagenOptionen({ sites, devices, mitFlotte: false, flottenLabel: 'Meine Anlagen', rueckwege }),
        pfad: p.vor.map((g) => ({ wert: pfadWert(g), label: g.label, onOpen: () => {} })),
      });
      expect(nachher, form).toBe(vorher);
    }
  });
});


describe('AP-03 IP-12 · Kundenadministrator byte-identisch zu heute', () => {
  it('alle 922 bestehenden Bedienelemente in den 162 Kundendateien entsprechen dem Ausgangsstand mit einzeln belegten Fortschreibungen', () => {
    // Vor IP-12 aus origin/uems aufgenommen: sämtliche Kunden-TSX, nicht nur die angefassten Dateien.
    // Der Schlüssel wandert beim Einklammern vom Knopf zum Recht; React rendert ihn nie ins DOM.
    // Leerraum normalisiert nur die TSX-Schreibweise, niemals Texte/Handler/Attribute.
    const drucker = ts.createPrinter({ removeComments: true });
    const tags = new Set(['Button', 'button', 'Switch', 'Input', 'input', 'select', 'textarea']);
    const verwendeteFortschreibungen = new Set<(typeof kundenBestand.fortschreibungen)[number]>();
    // Nachzüge main → uems (26.09.2026, 04.10.2026 Steuerung neu, 05.10.2026 OCPP): ausgelieferte Neubauten von main, je
    // Bedienelement mit Commit und Nachfolger. Steht eine Datei in mehreren, gilt `main` des neuesten; die Entfallenen zählen zusammen.
    type NachzugDatei = { main?: string[]; entfallen_datei?: boolean; wohin: string; entfallen: { vorher: string; commit: string }[] };
    type Nachzug = { main: string; dateien: Record<string, NachzugDatei> };
    const nachzuege: Nachzug[] = [kundenBestand.mainNachzug, kundenBestand.mainNachzugSteuerung, kundenBestand.mainNachzugOcpp];
    const nachzugDateien: Record<string, NachzugDatei & { nachzug: string }> = {};
    for (const n of nachzuege) {
      for (const [pfad, d] of Object.entries(n.dateien)) {
        const frueher = nachzugDateien[pfad];
        nachzugDateien[pfad] = {
          main: d.main ?? frueher?.main,
          entfallen_datei: d.entfallen_datei || frueher?.entfallen_datei,
          wohin: d.wohin,
          entfallen: [...(frueher?.entfallen ?? []), ...d.entfallen],
          nachzug: n.main,
        };
      }
    }
    const verwendeteEntfallene = new Set<string>();
    // Ein Bedienelement kann mehrmals belegt fortgeschrieben werden (AP-10 IP-15, dann Messen-Bau m2): jeder Schritt
    // trägt seinen eigenen Commit und Grund, und die Kette führt vom Bestand bis zur heutigen Fassung (`null` = entfallen).
    const kette = (pfad: string, start: string): string | null => {
      let soll: string | null = start;
      for (let schritt = 0; soll !== null && schritt < 20; schritt++) {
        // Ein Umzug (`verschoben_nach`) ist kein Glied der Kette - er sagt nur, WO die Kette endet.
        const f = kundenBestand.fortschreibungen.find(x => x.datei === pfad && x.vorher === soll && !('verschoben_nach' in x));
        if (!f || 'menue' in f) break;
        verwendeteFortschreibungen.add(f);
        soll = f.nachher;
      }
      return soll;
    };
    let zahl = 0;
    for (const [pfad, vorher] of Object.entries(kundenBestand.bedienelemente)) {
      const nachfolger = kundenBestand.fortschreibungen.find(f => f.datei === pfad && 'nachher_datei' in f);
      const quellpfad = nachfolger && 'nachher_datei' in nachfolger ? String(nachfolger.nachher_datei) : pfad;
      const nz = nachzugDateien[pfad];
      if (nz?.entfallen_datei) {
        // main hat die Datei gelöscht: sie kehrt nicht still zurück, und jedes ihrer Bedienelemente ist einzeln belegt.
        expect(existsSync(join(SRC, quellpfad)), `${pfad}: von main ${nz.nachzug} gelöscht`).toBe(false);
        expect(nz.entfallen.map(e => e.vorher).sort(), `${pfad}: ${nz.wohin}`).toEqual([...vorher].sort());
        nz.entfallen.forEach((_, i) => verwendeteEntfallene.add(`${pfad}#${i}`));
        zahl += vorher.length;
        continue;
      }
      // Ein beschlossener Umbau einer uems-Fläche (Konzept mit Entscheid): die Datei entfällt und nennt, wohin ihre Aufgabe
      // ging, oder sie trägt danach genau die Bedienelemente des Umbaus (geschützt wie ein Neubau, unten). Ihre bisherigen
      // Fortschreibungen gehen im Umbau auf.
      const umbau = kundenBestand.umbauten.find((u) => pfad in u.dateien);
      const umbauZiel = umbau ? (umbau.dateien[pfad as keyof typeof umbau.dateien] as { nachher?: string[]; entfaellt?: boolean; wohin?: string }) : null;
      if (umbau && umbauZiel) {
        kundenBestand.fortschreibungen.filter((f) => f.datei === pfad).forEach((f) => verwendeteFortschreibungen.add(f));
        if (umbauZiel.entfaellt) {
          expect(existsSync(join(SRC, pfad)), `${pfad}: ${umbau.entscheid} (${umbauZiel.wohin})`).toBe(false);
          zahl += vorher.length;
          continue;
        }
      }
      const datei = ts.createSourceFile(quellpfad, readFileSync(join(SRC, quellpfad), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const jetzt: string[] = [];
      const besuche = (knoten: ts.Node) => {
        if (ts.isJsxElement(knoten) || ts.isJsxSelfClosingElement(knoten)) {
          const auf = ts.isJsxElement(knoten) ? knoten.openingElement : knoten;
          if (tags.has(auf.tagName.getText(datei))) {
            const text = drucker.printNode(ts.EmitHint.Unspecified, knoten, datei)
              .replace(/\s+/g, ' ').replace(/\bkey=\{[^}]*\} /g, '').trim();
            jetzt.push(createHash('sha256').update(text).digest('hex'));
          }
        }
        ts.forEachChild(knoten, besuche);
      };
      besuche(datei);
      if (umbau && umbauZiel) {
        expect(jetzt, `${pfad}: ${umbau.entscheid}`).toEqual(umbauZiel.nachher);
        zahl += vorher.length;
        continue;
      }
      const zusammen = kundenBestand.assistentZusammenfuehrung;
      const umgebaut = zusammen.dateien[pfad as keyof typeof zusammen.dateien];
      if (umgebaut) {
        // E1/H-5 ersetzt ausdrücklich beide Flüsse durch EINEN Assistenten. Der ursprüngliche
        // Bestand bleibt in der Datei; die neuen Bedienelemente werden vollständig geschützt.
        expect(jetzt, zusammen.entscheid).toEqual(umgebaut);
        if (pfad === 'components/GesamtwertDialog.tsx') {
          expect(createHash('sha256').update(readFileSync(join(SRC, pfad))).digest('hex')).toBe(zusammen.wrapper);
        }
        zahl += vorher.length;
        continue;
      }
      if (nz?.main) {
        // Der ausgelieferte Neubau ist geschützt: jedes Bedienelement der main-Fassung steht unverändert im Merge.
        const rest = [...jetzt];
        for (const fingerabdruck of nz.main) {
          // Auch ein Bedienelement der main-Fassung ändert sich nur mit einzeln belegter Fortschreibung - oder
          // entfällt mit belegtem Wegfall (`nachher: null`, wie im Bestand unten): dann steht es nicht mehr da.
          const ziel = kette(pfad, fingerabdruck);
          if (ziel === null) {
            expect(rest, `${pfad}: von main ${nz.nachzug} als entfallen belegt, steht aber noch da`).not.toContain(fingerabdruck);
            continue;
          }
          const stelle = rest.indexOf(ziel);
          expect(stelle, `${pfad}: Bedienelement von main ${nz.nachzug}`).toBeGreaterThanOrEqual(0);
          rest.splice(stelle, 1);
        }
      }
      for (const fingerabdruck of vorher) {
        // Unverändert in eine andere Datei verschoben (Anlage-Flow a1: „Konto erstellen“ lädt nach): der Abdruck
        // muss dort Zeichen für Zeichen stehen - geschützt wie am alten Ort.
        const umzug = kundenBestand.fortschreibungen.find(f => f.datei === pfad && f.vorher === fingerabdruck
          && 'verschoben_nach' in f) as { verschoben_nach?: string } | undefined;
        if (umzug?.verschoben_nach) {
          verwendeteFortschreibungen.add(umzug as (typeof kundenBestand.fortschreibungen)[number]);
          const ziel = ts.createSourceFile(umzug.verschoben_nach, readFileSync(join(SRC, umzug.verschoben_nach), 'utf8'),
            ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
          const dort: string[] = [];
          const sammle = (knoten: ts.Node) => {
            if (ts.isJsxElement(knoten) || ts.isJsxSelfClosingElement(knoten)) {
              const auf = ts.isJsxElement(knoten) ? knoten.openingElement : knoten;
              if (tags.has(auf.tagName.getText(ziel))) {
                const text = drucker.printNode(ts.EmitHint.Unspecified, knoten, ziel)
                  .replace(/\s+/g, ' ').replace(/\bkey=\{[^}]*\} /g, '').trim();
                dort.push(createHash('sha256').update(text).digest('hex'));
              }
            }
            ts.forEachChild(knoten, sammle);
          };
          sammle(ziel);
          expect(dort, `${pfad} → ${umzug.verschoben_nach}: verschobenes Bedienelement`).toContain(kette(pfad, fingerabdruck) ?? fingerabdruck);
          expect(jetzt, `${pfad}: als verschoben belegt, steht aber noch da`).not.toContain(kette(pfad, fingerabdruck) ?? fingerabdruck);
          zahl++;
          continue;
        }
        // Der ursprüngliche Bestand bleibt erhalten. Nur ein ausdrücklich belegter Nachfolger
        // ersetzt seinen Fingerabdruck; auch dessen gesamte Attribute/Handler bleiben geschützt.
        const fortschreibung = kundenBestand.fortschreibungen.find(f => f.datei === pfad && f.vorher === fingerabdruck);
        if (fortschreibung && 'menue' in fortschreibung) {
          verwendeteFortschreibungen.add(fortschreibung);
          // Ins Menü ⋯ verlegt (Konzept Auswerten a1 §6.5): kein eigener Knopf mehr, sondern ein Eintrag des RowMenu -
          // Beschriftung, Recht und Handler stehen wörtlich in der Datei, sonst gilt der Knopf als verloren. Trägt der
          // Eintrag sein Recht über eine Variable, steht deren Belegung als `recht` daneben und ebenso wörtlich in der
          // Datei (Review r3: sonst prüfte niemand, welches Recht der Eintrag verlangt).
          const quelle = readFileSync(join(SRC, quellpfad), 'utf8');
          expect(quelle, `${pfad}: ${fortschreibung.grund}`).toContain(String(fortschreibung.menue));
          expect('recht' in fortschreibung, `${pfad}: Fortschreibung ins Menü ohne belegtes Recht`).toBe(true);
          expect(quelle, `${pfad}: das Recht des Menüeintrags`).toContain(String((fortschreibung as { recht?: string }).recht));
          zahl++;
          continue;
        }
        const soll = kette(pfad, fingerabdruck);
        if (soll === null) {
          // Ein ausdrücklich belegter Wegfall (Neubau einer Fläche nach freigegebenem Konzept, Grund und Commit am
          // Eintrag): das Bedienelement ist wirklich weg, nicht nur verschoben.
          expect(jetzt, `${pfad}: als entfallen belegt, steht aber noch da`).not.toContain(fingerabdruck);
          zahl++;
          continue;
        }
        const stelle = jetzt.indexOf(soll);
        if (stelle < 0 && nz) {
          // Nur was main selbst entfernt hat, darf fehlen — einzeln belegt und auf main wirklich nicht mehr da.
          const i = nz.entfallen.findIndex((e, j) => e.vorher === fingerabdruck && !verwendeteEntfallene.has(`${pfad}#${j}`));
          expect(i, `${pfad}: Bedienelement aus ${kundenBestand.basis} ohne Beleg im Nachzug`).toBeGreaterThanOrEqual(0);
          expect(nz.main ?? [], `${pfad}: steht auf main ${nz.nachzug} noch`).not.toContain(soll);
          verwendeteEntfallene.add(`${pfad}#${i}`);
          zahl++;
          continue;
        }
        expect(stelle, `${pfad}: Bedienelement aus ${kundenBestand.basis}`).toBeGreaterThanOrEqual(0);
        jetzt.splice(stelle, 1);
        zahl++;
      }
    }
    expect(zahl).toBe(922);
    expect(verwendeteFortschreibungen).toEqual(new Set(kundenBestand.fortschreibungen));
    // Kein Nachzug-Eintrag ohne Wirkung: jeder belegt genau ein fehlendes Bedienelement.
    expect(verwendeteEntfallene.size).toBe(Object.values(nachzugDateien).reduce((n, d) => n + d.entfallen.length, 0));
  });
  it('jeder Rechte-Hebel aller Kundenflächen erhält das bisherige Markup ohne zusätzliche Hülle', () => {
    setSelbstauskunft(rechteSeed('JW').me);
    const hebel = sourceFiles().filter(f => !f.includes('/admin/') && !f.includes('/test/'))
      .flatMap(f => [...readFileSync(f, 'utf8').matchAll(/(?:aktion|recht)=["']([a-z_]+\.[a-z_]+)["']/g)]
        .map(m => ({ f, aktion: m[1] })));
    expect(hebel.length).toBeGreaterThan(180);
    for (const { f, aktion } of hebel) {
      expect(RECHTE_MATRIX.has(aktion), f + ': ' + aktion).toBe(true);
      expect(darf(aktion), f + ': ' + aktion).toBe(true);
      const vorher = createElement('button', { type: 'button', className: 'vp-btn', disabled: true }, 'Bestehender Knopf');
      expect(renderToStaticMarkup(createElement(Recht, { aktion, children: vorher })), f)
        .toBe(renderToStaticMarkup(vorher));
    }
  });
  it('auch dynamische Aktionen behalten für Jonas an jedem sichtbaren Standort das Markup', () => {
    const { me } = rechteSeed('JW'); setSelbstauskunft(me);
    for (const aktion of RECHTE_MATRIX.keys()) {
      for (const standort of [null, ...me.standorte.map(s => s.id)]) {
        if (!darf(aktion, standort)) continue;
        const vorher = createElement('section', { 'aria-label': 'Bestandsfläche' }, createElement('button', null, 'Speichern'));
        expect(renderToStaticMarkup(createElement(Recht, { aktion, standort, children: vorher })))
          .toBe(renderToStaticMarkup(vorher));
      }
    }
  });
});

// AP-09 IP-10 ergänzt Kundenhebel für bereits vorhandene Schreibrouten. Der Fingerabdruck
// des Bestands oben bleibt unverändert: kein vorhandener Knopf wird ersetzt oder entfernt.
describe('AP-09 IP-10 · additive Kundenhebel für Werte und Ablesungen', () => {
  it.each([
    ['components/BezugsKanalbindung.tsx', 'bezugsgroesse.verwalten'],
    ['components/BezugswertDialog.tsx', 'bezugsgroesse.eingeben'],
    // Messen m1 §6.8: die Werte einer Bezugsgröße stehen auf ihrer Seite (die frühere Inline-Liste entfällt).
    ['pages/BezugsgroesseSeite.tsx', 'bezugsgroesse.eingeben'],
    ['components/AblesungDialog.tsx', 'ablesung.erfassen'],
    ['components/Ablesungen.tsx', 'ablesung.erfassen'],
  ])('%s verwendet die bestehende Rechte-Weiche für %s', (pfad, recht) => {
    const quelle = readFileSync(join(SRC, pfad), 'utf8');
    expect(quelle).toContain('useRollen');
    expect(quelle).toContain(`darf('${recht}'`);
    expect(quelle).toContain('{erlaubt &&');
  });
});

describe('AP-03 IP-13 · Benutzerverwaltung additiv', () => {
  it('hängt die Kundenseite unter Unternehmen/Einstellungen ein und erhält den bisherigen Plattform-Link', () => {
    expect(hashForRoute(pageRoute('kunden-benutzer'))).toBe('#/unternehmen/einstellungen/benutzer');
    expect(parseRoute('#/unternehmen/einstellungen/benutzer').page).toBe('kunden-benutzer');
    expect(parseRoute('#/benutzer').page).toBe('mandanten');
  });
});

describe('AP-01 IP-13 · Ladegrenze bleibt eine additive Bestandsfläche', () => {
  it('verwendet die Rechte-Weiche und fügt für O18 weder Seite noch Navigation hinzu', () => {
    // Seit dem Nachzug „Steuerung neu“ wohnt der Rahmen im Rahmen-Blatt des Reiters Laden (Paket 1c bringt die Prüfung dorthin).
    const karte = readFileSync(join(SRC, 'steuerung/LadenReiter.tsx'), 'utf8');
    // Die Route steht seit Performance Welle 3 in `apiVoll.ts` (Routen außerhalb des ersten Bilds).
    const api = readFileSync(join(SRC, 'api.ts'), 'utf8') + readFileSync(join(SRC, 'apiVoll.ts'), 'utf8');
    const nav = readFileSync(join(SRC, 'ebenenNav.ts'), 'utf8') + readFileSync(join(SRC, 'nav.ts'), 'utf8');
    expect(karte).toContain('<Recht aktion="grenze.eintragen">');
    expect(api).toContain('/api/v1/sites/${siteId}/charging-frame');
    expect(nav).not.toContain('charging-frame');
    expect(nav).not.toContain('ladegrenze');
  });
});

// AP-02 IP-10: die Unternehmens-Ebene zeigt die Vorschlagskarte weiterhin nur bei einer
// tatsächlich offenen Vorschlagsmenge. Ohne sie bleibt der O18-Bestand zeichengleich.
describe('AP-02 IP-10 · Vorschau-Zuordnung auf der Unternehmens-Ebene bleibt additiv', () => {
  it('lädt und rendert die Karte nur mit Unternehmensrecht und offenen Anlagen', () => {
    const quelle = ohneKommentare(readFileSync(join(SRC, 'components/EbenenCockpit.tsx'), 'utf8'));
    expect(quelle).toContain("rollen.darf('standort.verwalten', null)");
    expect(quelle).toContain('v.anlagenZahl > 0 ? v : null');
    expect(quelle).toContain('{standortVorschlag &&');
  });
});

// firstmate K2 (09.10.2026): die grosse Vorschlagskarte verschwindet aus der Kunden-Übersicht
// (`EBENE_HEUTE`) — Ersatz ist der leise Einstieg im ⋯-Menü, nur sichtbar mit `standort.verwalten`
// (von `RowMenu` selbst gefiltert) und ohne Hintergrund-Abruf vor dem Klick.
describe('firstmate K2 · der leise Einstieg ersetzt die Vorschlagskarte auf der gewohnten Übersicht', () => {
  it('trägt das Recht am Menü-Eintrag, lädt erst beim Klick und zeigt keine Karte von sich aus', () => {
    const quelle = ohneKommentare(readFileSync(join(SRC, 'components/MessenEinrichtenEintrag.tsx'), 'utf8'));
    expect(quelle).toContain("recht: 'standort.verwalten'");
    expect(quelle).not.toContain('NochNichtZugeordnetKarte');
    expect(quelle).not.toMatch(/useEffect/);
    // `PortfolioCockpit` selbst bleibt blind für die Betriebsart (siehe oben) — der Hook läuft
    // in den Aufrufern, die das fertige Paar nur noch als Prop einhängen.
    for (const datei of ['pages/UebersichtPage.tsx', 'pages/PortfolioPage.tsx']) {
      expect(ohneKommentare(readFileSync(join(SRC, datei), 'utf8')), datei).toContain('useMessenEinrichtenEintrag');
    }
    const cockpit = ohneKommentare(readFileSync(join(SRC, 'components/PortfolioCockpit.tsx'), 'utf8'));
    expect(cockpit).toContain('messenEinrichtenEintrag');
    expect(cockpit).not.toMatch(/\bbetriebsart\b/i);
  });
});
