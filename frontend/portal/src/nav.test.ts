import { describe, expect, it } from 'vitest';
import {
  anlagenLabel,
  anlageRoute,
  befehleGeraetHash,
  befehleHash,
  parseBefehleGeraet,
  parseBefehleKomponente,
  canonicalAnlageHash,
  hashForRoute,
  geraetBearbeitenHash,
  geraetBearbeitenKomponente,
  geraetKomponenteBearbeitenHash,
  geraetSeiteHash,
  istGeraetBearbeitenHash,
  isBootHash,
  pageLabel,
  pageRoute,
  parseGeraetRef,
  parseRoute,
  routeDepth,
  transitionKind,
  komponenteBearbeitenHash,
  modellBearbeitenKomponente,
  ohneModellBearbeiten,
  ohneGeraetBearbeiten,
  PLATTFORM_ROOMS,
  PLATFORM_PAGES,
  PLATFORM_TAB_PAGES,
  PLATTFORM_BEREICH,
  GERAETE_BEREICH,
  KATALOG_TABS,
  katalogSektionPage,
  navPageFor,
  isPlattformBereich,
  isGeraeteBereich,
  canonicalPlatformHash,
  sektionHash,
  parseSektion,
  messstelleRoute,
  parseMessstelleWerte,
  type AnlagenSub,
  type Route,
  komponenteHash,
  parseKomponente,
  boxSeiteHash,
  fernwartungHash,
  parseFernwartungBox,
  werkstattHash,
  geraeteAkteHash,
  geraeteAkteRoute,
  geraeteListeHash,
  parseGeraeteListeFilter,
  parseGeraeteListeWerkzeug,
  mandantHash,
  mandantAusHash,
  aufbauHash,
  parseAufbauRef,
  ohneAufbauNeu,
  parseAufbauSuche,
  parseAufbauNeu,
  standortAufbauHash,
  zustellwegAbmeldenToken,
  zustellwegBestaetigenToken,
  externerEmpfaengerAbbestellenToken,
  externerEmpfaengerBestaetigenToken,
  istMailLink,
} from './nav';
import { anlageSidebar } from './ebenenNav';
import { sprungziel } from './uemsOberflaechen';
import { anlageSurface } from './surface';

/** Every AnlagenSub route that exists. */
const ALL_SUBS: AnlagenSub[] = [
  'fahrplan',
  'messwerte',
  'erloese',
  'prognose',
  'prognosemodelle',
  'modell',
  'steuerung',
  'lastspitzen',
  // ⚠ `geraet`/`box` stehen bewusst NICHT hier: beide sind eine Ebene UNTER
  // dem Anlagen-Modell und haben keinen eigenen Navigationspunkt.
  // ⚠ `technik` auch nicht mehr (Scheibe S3, E1 = A): seit „Aufbau" und
  // „Einstellungen" zu EINER Seite verschmolzen sind, leitet die Adresse auf
  // `modell` um wie jeder andere retirierte Schlüssel - eigener Test unten.
];

/**
 * The hash router of the Anlagen IA (captain decision 2026-07-07): four
 * customer nav entries, the Anlagen-Seite at #/anlage/{siteId} with its
 * subpages, and the RETIRED menu hashes redirecting into the Anlage so old
 * bookmarks keep working.
 */
describe('parseRoute', () => {
  it('maps the top-level pages', () => {
    expect(parseRoute('')).toEqual(route('uebersicht'));
    expect(parseRoute('#/')).toEqual(route('uebersicht'));
    expect(parseRoute('#/uebersicht')).toEqual(route('uebersicht'));
    expect(parseRoute('#/mandanten')).toEqual(route('mandanten'));
    // Stufe 4 (F5): „Benutzer" ist im Mandanten-Drawer aufgegangen - das
    // Lesezeichen bleibt gültig und landet auf der Mandanten-Liste, wo der
    // Betreiber seinen Kunden wählt. Scheibe S1: die kanonische Adresse ist
    // seither der Raum „Benutzer" (§4.2).
    expect(parseRoute('#/benutzer')).toEqual(route('mandanten'));
    expect(canonicalPlatformHash('#/benutzer')).toBe('#/plattform/benutzer');
    expect(parseRoute('#/geraete-registry')).toEqual(route('geraete-registry'));
  });

  it('maps the Anlagen entry and one Anlage with its subpages', () => {
    expect(parseRoute('#/anlagen')).toEqual(route('anlagen'));
    expect(parseRoute('#/anlage/site-1')).toEqual({
      page: 'anlagen',
      siteId: 'site-1',
      sub: null,
    });
    for (const sub of ['fahrplan', 'messwerte', 'erloese', 'prognose'] as const) {
      expect(parseRoute(`#/anlage/site-1/${sub}`)).toEqual({
        page: 'anlagen',
        siteId: 'site-1',
        sub,
      });
    }
  });

  it('redirects every retired menu hash into the Anlage (bookmarks keep working)', () => {
    // Site-scoped deep views keep their intent as the Anlage subpage...
    expect(parseRoute('#/fahrplan')).toEqual({ page: 'anlagen', siteId: null, sub: 'fahrplan' });
    // Die Historie ist zwei Welten - ihre Route erbt die BASIS-Welt.
    expect(parseRoute('#/historie')).toEqual({ page: 'anlagen', siteId: null, sub: 'messwerte' });
    // Die alte Wetter-Seite ist in der Prognose aufgegangen (Konzept vp-prognosen-konzept, E2 = A).
    expect(parseRoute('#/wetter')).toEqual({ page: 'anlagen', siteId: null, sub: 'prognose' });
    // ...the entity lists land on the Anlagen-Modell page (Scheibe S3 merged
    // the former Technik subpage into it; `modell` is the one canonical route).
    expect(parseRoute('#/standorte')).toEqual({ page: 'anlagen', siteId: null, sub: 'modell' });
    expect(parseRoute('#/geraete')).toEqual({ page: 'anlagen', siteId: null, sub: 'modell' });
    // Both hash spellings work (the router always accepted #foo and #/foo).
    expect(parseRoute('#standorte')).toEqual({ page: 'anlagen', siteId: null, sub: 'modell' });
  });

  it('redirects the retired live routes into the cockpit (Cockpit+Live merge)', () => {
    // Option A: the Live-Daten page is gone — the cockpit hosts the board +
    // Verlauf. Both the old top-level hash and the subpage hash land on the
    // Anlage itself (sub null), never a 404.
    expect(parseRoute('#/live')).toEqual({ page: 'anlagen', siteId: null, sub: null });
    expect(parseRoute('#/anlage/site-1/live')).toEqual({
      page: 'anlagen',
      siteId: 'site-1',
      sub: null,
    });
  });

  it('redirects the retired optimierung subpage into steuerung (U3 merge)', () => {
    // "Optimierung" merged into "Steuerung" as its Level 1 "Was läuft"; the old
    // hash keeps working as a redirect (no bookmark break).
    expect(parseRoute('#/anlage/site-1/optimierung')).toEqual({
      page: 'anlagen',
      siteId: 'site-1',
      sub: 'steuerung',
    });
  });

  it('redirects the retired technik subpage into modell - Aufbau und Einstellungen sind eine Seite (Scheibe S3)', () => {
    // vp-anlage-konzept-n1 E1 = A: die zwei Reiter des Bereichs „Anlage" sind
    // zu EINER Seite verschmolzen; jedes Lesezeichen auf die frühere
    // Einstellungen-Seite landet weiterhin genau dort.
    expect(parseRoute('#/anlage/site-1/technik')).toEqual({
      page: 'anlagen',
      siteId: 'site-1',
      sub: 'modell',
    });
  });

  it('redirects the retired entitaeten subpage into the Anlagen-Modell (M6)', () => {
    // The "Geräte & Entitäten" list became the Anlagen-Modell in Portal v3 M6;
    // the old hash keeps working as a redirect so bookmarks never break.
    expect(parseRoute('#/anlage/site-1/entitaeten')).toEqual({
      page: 'anlagen',
      siteId: 'site-1',
      sub: 'modell',
    });
  });

  it('redirects the retired profile subpage into steuerung (v3.1-M2 container)', () => {
    // The standalone Modus-Profile shelf became the per-mode container opened
    // from the Steuerung capsule; the old hash keeps working as a redirect.
    expect(parseRoute('#/anlage/site-1/profile')).toEqual({
      page: 'anlagen',
      siteId: 'site-1',
      sub: 'steuerung',
    });
  });

  it('ignores an unknown sub segment instead of breaking the Anlage', () => {
    expect(parseRoute('#/anlage/site-1/unbekannt')).toEqual({
      page: 'anlagen',
      siteId: 'site-1',
      sub: null,
    });
  });

  it('falls back to the Übersicht for unknown hashes and a bare #/anlage', () => {
    expect(parseRoute('#/nope')).toEqual(route('uebersicht'));
    expect(parseRoute('#/anlage')).toEqual(route('uebersicht'));
    expect(parseRoute('#register')).toEqual(route('uebersicht'));
  });

  it('drops a query string like the previous router', () => {
    expect(parseRoute('#/mandanten?state=abc')).toEqual(route('mandanten'));
  });
});

describe('hashForRoute', () => {
  it('round-trips every route shape', () => {
    const routes: Route[] = [
      pageRoute('uebersicht'),
      pageRoute('anlagen'),
      anlageRoute('site-1'),
      anlageRoute('site-1', 'fahrplan'),
      anlageRoute('site-1', 'messwerte'),
      anlageRoute('site-1', 'erloese'),
    ];
    for (const r of routes) {
      expect(parseRoute(hashForRoute(r))).toEqual(r);
    }
  });

  it('writes the canonical hashes', () => {
    expect(hashForRoute(pageRoute('anlagen'))).toBe('#/anlagen');
    expect(hashForRoute(anlageRoute('s', 'fahrplan'))).toBe('#/anlage/s/fahrplan');
  });
});

describe('anlagenLabel', () => {
  it('is singular for 0-1 Anlagen and plural from 2', () => {
    expect(anlagenLabel(null)).toBe('Meine Anlage');
    expect(anlagenLabel(0)).toBe('Meine Anlage');
    expect(anlagenLabel(1)).toBe('Meine Anlage');
    expect(anlagenLabel(2)).toBe('Meine Anlagen');
    expect(pageLabel('anlagen', 3)).toBe('Meine Anlagen');
  });
});

/**
 * M1 (#529): the per-Anlage tab bar is retired, but NO route may break with it
 * - every subpage hash and every retired top-level hash still resolves, and
 * every deep view reachable in the UI is a real route.
 */
describe('M1: no route breaks when the tab bar is retired', () => {
  it('still resolves every Anlage subpage hash', () => {
    for (const sub of ALL_SUBS) {
      expect(parseRoute(`#/anlage/s-1/${sub}`)).toEqual({ page: 'anlagen', siteId: 's-1', sub });
    }
  });

  /**
   * Die GERÄTE-DETAILSEITE der Anlagen-Zentrale (Stufe 1): zwei zusätzliche
   * Abschnitte, ADDITIV - jede bestehende Adresse ist unverändert gültig.
   */
  it('liest die zwei zusätzlichen Abschnitte der Geräteseite', () => {
    // ⚠ OHNE Gerät dahinter meint die Adresse die BOX (E3) - sie ist ein TOR,
    // kein Gerät, und das sagt seit Geräteseiten Stufe 1 auch die Adresse. Die
    // Referenz reist mit, die Weiterleitung ist also verlustfrei.
    expect(parseRoute('#/anlage/s-1/geraet/edge-45gz7da')).toEqual({
      page: 'anlagen',
      siteId: 's-1',
      sub: 'box',
      geraet: { ref: 'edge-45gz7da', geraetId: null },
    });
    expect(parseRoute('#/anlage/s-1/geraet/edge-45gz7da/inverter')).toEqual({
      page: 'anlagen',
      siteId: 's-1',
      sub: 'geraet',
      geraet: { ref: 'edge-45gz7da', geraetId: 'inverter' },
    });
    // Eine Säulen-Kennung darf kodiert sein - sie ist keine topic-sichere Referenz.
    expect(parseRoute('#/anlage/s-1/geraet/edge-1/cp-CARPORT%201')?.geraet).toEqual({
      ref: 'edge-1',
      geraetId: 'cp-CARPORT 1',
    });
  });

  it('fällt OHNE Referenz auf die Zentrale zurück - nie ins Leere', () => {
    expect(parseRoute('#/anlage/s-1/geraet')).toEqual({
      page: 'anlagen',
      siteId: 's-1',
      sub: 'modell',
    });
  });

  /**
   * Die BOX-Seite (`#/anlage/{id}/box[/{ref}]`, E3): das Tor bekommt eine
   * eigene Adresse, und JEDES Lesezeichen der alten bleibt gültig - die
   * Weiterleitung trägt die Referenz mit, damit auch eine Anlage mit mehreren
   * beanspruchten Geräten sie noch auflösen kann.
   */
  it('gibt der BOX eine eigene Adresse und leitet die alte verlustfrei um', () => {
    expect(parseRoute('#/anlage/s-1/box')).toEqual({
      page: 'anlagen',
      siteId: 's-1',
      sub: 'box',
      geraet: undefined,
    });
    expect(parseRoute('#/anlage/s-1/box/edge-45gz7da')).toEqual({
      page: 'anlagen',
      siteId: 's-1',
      sub: 'box',
      geraet: { ref: 'edge-45gz7da', geraetId: null },
    });
    // Rundlauf über den Schreiber, mit und ohne Referenz.
    expect(boxSeiteHash('s-1')).toBe('#/anlage/s-1/box');
    expect(parseRoute(boxSeiteHash('s-1', 'edge-45gz7da')).geraet)
      .toEqual({ ref: 'edge-45gz7da', geraetId: null });
    // Und die kanonische Umschreibung der ALTEN Adresse - sie behält die
    // Referenz UND die Parameter (die `canonicalAnlageHash`-Zusage).
    expect(canonicalAnlageHash('#/anlage/s-1/geraet/edge-45gz7da'))
      .toBe('#/anlage/s-1/box/edge-45gz7da');
    expect(canonicalAnlageHash('#/anlage/s-1/geraet/edge-45gz7da?ansicht=schaltbild'))
      .toBe('#/anlage/s-1/box/edge-45gz7da?ansicht=schaltbild');
    // Eine Adresse MIT Gerät bleibt unangetastet - `geraet` ist nicht
    // stillgelegt, nur seine geräteLOSE Form.
    expect(canonicalAnlageHash('#/anlage/s-1/geraet/edge-45gz7da/inverter')).toBeNull();
  });

  it('schreibt die Geräteseite als Hash zurück (Rundlauf)', () => {
    for (const geraetId of ['inverter', 'cp-CARPORT 1']) {
      const hash = geraetSeiteHash('s-1', 'edge-45gz7da', geraetId);
      expect(parseRoute(hash).geraet).toEqual({ ref: 'edge-45gz7da', geraetId });
      expect(hashForRoute(parseRoute(hash))).toBe(hash);
    }
    // ⚠ Die geräteLOSE Form ist die AUSNAHME: sie meint die Box, wird also
    // beim Zurückschreiben auf deren Adresse kanonisiert (E3) - genau das ist
    // die Weiterleitung, und ihr Ziel behält die Referenz.
    const boxAlt = geraetSeiteHash('s-1', 'edge-45gz7da', null);
    expect(parseRoute(boxAlt).geraet).toEqual({ ref: 'edge-45gz7da', geraetId: null });
    expect(hashForRoute(parseRoute(boxAlt))).toBe('#/anlage/s-1/box/edge-45gz7da');
  });

  it('öffnet Bearbeiten auf derselben Geräteseite und verbraucht nur diesen Eintritt', () => {
    const hash = geraetBearbeitenHash('s-1', 'edge-45gz7da', 'src-fronius');
    expect(hash).toBe('#/anlage/s-1/geraet/edge-45gz7da/src-fronius?bearbeiten=1');
    expect(parseRoute(hash).geraet).toEqual({ ref: 'edge-45gz7da', geraetId: 'src-fronius' });
    expect(istGeraetBearbeitenHash(hash)).toBe(true);
    expect(ohneGeraetBearbeiten(`${hash}&kachel=leistung`))
      .toBe('#/anlage/s-1/geraet/edge-45gz7da/src-fronius?kachel=leistung');

    const componentHash = geraetKomponenteBearbeitenHash(
      's-1', 'edge-45gz7da', 'inverter', 'grid/main',
    );
    expect(componentHash).toBe(
      '#/anlage/s-1/geraet/edge-45gz7da/inverter?bearbeiten=1&komponente=grid%2Fmain',
    );
    expect(geraetBearbeitenKomponente(componentHash)).toBe('grid/main');
    expect(ohneGeraetBearbeiten(`${componentHash}&abschnitt=komponenten`)).toBe(
      '#/anlage/s-1/geraet/edge-45gz7da/inverter?abschnitt=komponenten',
    );
  });

  it('trägt das Geräte-Feld NUR auf der Geräteseite', () => {
    expect(parseRoute('#/anlage/s-1/modell').geraet).toBeUndefined();
    expect(parseRoute('#/uebersicht').geraet).toBeUndefined();
  });

  it('still redirects the retired top-level hashes into the Anlage', () => {
    expect(parseRoute('#/live')).toEqual({ page: 'anlagen', siteId: null, sub: null });
    expect(parseRoute('#/fahrplan')).toEqual({ page: 'anlagen', siteId: null, sub: 'fahrplan' });
    expect(parseRoute('#/historie')).toEqual({ page: 'anlagen', siteId: null, sub: 'messwerte' });
    // Die alte Wetter-Seite ist in der Prognose aufgegangen (Konzept vp-prognosen-konzept, E2 = A).
    expect(parseRoute('#/wetter')).toEqual({ page: 'anlagen', siteId: null, sub: 'prognose' });
    expect(parseRoute('#/standorte')).toEqual({ page: 'anlagen', siteId: null, sub: 'modell' });
    expect(parseRoute('#/geraete')).toEqual({ page: 'anlagen', siteId: null, sub: 'modell' });
    expect(parseRoute('#/anlage/s-1/optimierung')).toEqual({
      page: 'anlagen',
      siteId: 's-1',
      sub: 'steuerung',
    });
  });

  it('zieht Marktpreise/Prognose UNTER die Anlage - ohne ein Lesezeichen zu brechen', () => {
    // Navigations-Runde „zwei Ebenen" (E3): sie sind Reiter des Verlaufs
    // geworden. Die alten Adressen bleiben gültig und lösen sich wie jede
    // andere stillgelegte Route auf (die EINE Anlage eines Einzel-Kunden,
    // sonst die Flotten-Ebene) - das `#/fahrplan`-Muster.
    expect(parseRoute('#/marktpreise')).toEqual({
      page: 'anlagen',
      siteId: null,
      sub: 'marktpreise',
    });
    expect(parseRoute('#/prognose')).toEqual({ page: 'anlagen', siteId: null, sub: 'prognose' });
    // Und als Unterseite tragen sie ihre eigene Adresse.
    expect(parseRoute(hashForRoute(anlageRoute('s-1', 'marktpreise')))).toEqual({
      page: 'anlagen',
      siteId: 's-1',
      sub: 'marktpreise',
    });
  });

  it('routet jede Fläche, die die fünf Bereiche und ihre Reiter erreichen', () => {
    // Die breitest mögliche Navigation, damit jeder abgeleitete Reiter da ist.
    const sidebar = anlageSidebar(
      anlageSurface({
        entities: [{ id: 'e1', entityType: 'battery-hybrid' }],
        config: {
          plantKind: 'direktvermarktung',
          tarifArt: 'dynamisch',
          leistungspreisEurKw: 120,
        },
      }),
    );
    const reachable = sidebar.bereiche
      .flatMap((b) =>
        b.tabs.length > 0
          ? b.tabs.map((t) => t.sub as AnlagenSub | null)
          : [b.target.kind === 'sub' ? b.target.sub : null],
      )
      .filter((s): s is AnlagenSub => s != null);
    for (const sub of reachable) {
      expect(parseRoute(hashForRoute(anlageRoute('s-1', sub)))).toEqual({
        page: 'anlagen',
        siteId: 's-1',
        sub,
      });
    }
  });
});

/**
 * Zwei Welten (Captain-Struktur H1, 30.07.2026): die eine Historie-Seite wurde
 * zu `messwerte` + `erloese`. Weiterleiten heißt hier ausdrücklich AUCH: die
 * Parameter überleben - ohne das wäre jedes `?m=…&z=…`-Lesezeichen ein stiller
 * Datenverlust.
 */
describe('zwei Welten: die Historie-Route leitet MIT Parametern weiter', () => {
  it('parst die alte Route auf die Messwerte-Welt', () => {
    expect(parseRoute('#/anlage/s-1/historie')).toEqual({
      page: 'anlagen',
      siteId: 's-1',
      sub: 'messwerte',
    });
  });

  it('schreibt die Adresse kanonisch um und behält ?m=/z=/at=', () => {
    // Einzelne Messwerte (`m=`) wohnen seit dem Verlauf-Rework im Reiter
    // „Messwerte" (`einzelwerte`) — aus der alten und der heutigen Adresse.
    expect(canonicalAnlageHash('#/anlage/s-1/historie?m=e:c&z=woche&at=2026-05-01')).toBe(
      '#/anlage/s-1/einzelwerte?m=e:c&z=woche&at=2026-05-01',
    );
    expect(canonicalAnlageHash('#/anlage/s-1/messwerte?m=e:c&z=woche')).toBe(
      '#/anlage/s-1/einzelwerte?m=e:c&z=woche',
    );
    expect(canonicalAnlageHash('#/anlage/s-1/historie?z=woche')).toBe('#/anlage/s-1/messwerte?z=woche');
    // Auch ohne Parameter, und für die anderen stillgelegten Unterseiten.
    expect(canonicalAnlageHash('#/anlage/s-1/historie')).toBe('#/anlage/s-1/messwerte');
    expect(canonicalAnlageHash('#/anlage/s-1/entitaeten')).toBe('#/anlage/s-1/modell');
    // Scheibe S3 (E1 = A): „Aufbau" und „Einstellungen" sind eine Seite.
    expect(canonicalAnlageHash('#/anlage/s-1/technik')).toBe('#/anlage/s-1/modell');
    // `live` zeigt auf das Cockpit selbst (sub null).
    expect(canonicalAnlageHash('#/anlage/s-1/live?x=1')).toBe('#/anlage/s-1?x=1');
  });

  it('schreibt NICHTS um, was schon kanonisch ist', () => {
    expect(canonicalAnlageHash('#/anlage/s-1/messwerte?z=tag')).toBeNull();
    expect(canonicalAnlageHash('#/anlage/s-1/erloese')).toBeNull();
    expect(canonicalAnlageHash('#/anlage/s-1')).toBeNull();
    expect(canonicalAnlageHash('#/marktpreise')).toBeNull();
    expect(canonicalAnlageHash('')).toBeNull();
  });
});

function route(page: Route['page']): Route {
  return { page, siteId: null, sub: null };
}

/**
 * Admin-Umbau Stufe 1 „Ordnung" (Konzept `vp-admin-neu-konzept-a9` §3.1,
 * Captain-Entscheid F1). Die Gruppierung ist reine PRÄSENTATION - geprüft wird
 * deshalb vor allem, dass sie NICHTS verändert: keine Route, keine Seite, kein
 * Lesezeichen.
 */
describe('PLATTFORM_ROOMS - die drei Räume (Scheibe S1, Konzept vp-adminview-konzept-k1 §4.1/4.2)', () => {
  it('nennt die drei Räume in Arbeits-Reihenfolge', () => {
    expect(PLATTFORM_ROOMS.map((r) => [r.key, r.label, r.page])).toEqual([
      ['plattform', 'Plattform', 'plattform-uebersicht'],
      ['geraete', 'Geräte', 'geraete-registry'],
      ['benutzer', 'Benutzer', 'mandanten'],
    ]);
  });

  it('verliert keine Seite: die flache Liste sind die drei Landungen PLUS die Reiter-Seiten', () => {
    const ids = PLATFORM_PAGES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const room of PLATTFORM_ROOMS) expect(ids).toContain(room.page);
    for (const t of PLATTFORM_BEREICH.tabs) expect(ids).toContain(t.id);
    for (const t of GERAETE_BEREICH.tabs) expect(ids).toContain(t.id);
  });

  it('hält jede Plattform-Route gültig (kein Lesezeichen bricht)', () => {
    for (const p of PLATFORM_PAGES) {
      expect(parseRoute(hashForRoute(pageRoute(p.id)))).toEqual(route(p.id));
      // Beide Hash-Schreibweisen, wie überall im Router.
      expect(parseRoute(`#${p.id}`)).toEqual(route(p.id));
    }
  });

  it('gibt jedem Punkt ein EIGENES Icon (die Doppel-Icons waren das Anhäng-Symptom)', () => {
    const icons = PLATFORM_PAGES.map((p) => p.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it('lässt jeden Reiter des Raums „Plattform" dessen Landung leuchten, jeden Reiter „Geräte" seine', () => {
    // Der Raum ist EIN Ort; ein Reiter darf die Leiste nicht ins Nichts zeigen
    // lassen. Jede andere Seite bleibt sie selbst. Software/Werkstatt/Fernwartung
    // sind vom Raum „Plattform" in den Raum „Geräte" umgehängt (gerätebezogene
    // Flächen) - ihre Landung ist seither die Geräte-Liste, nicht die Plattform-Übersicht.
    expect(navPageFor('edge-updates')).toBe('geraete-registry');
    expect(navPageFor('werkstatt')).toBe('geraete-registry');
    expect(navPageFor('fernwartung')).toBe('geraete-registry');
    expect(navPageFor('katalog')).toBe('plattform-uebersicht');
    expect(navPageFor('geraete-registry')).toBe('geraete-registry');
    expect(navPageFor('mandanten')).toBe('mandanten');
    expect(isPlattformBereich('edge-updates')).toBe(false);
    expect(isPlattformBereich('fernwartung')).toBe(false);
    expect(isPlattformBereich('geraete-registry')).toBe(false);
    expect(isPlattformBereich('katalog')).toBe(true);
    expect(isPlattformBereich('optimizer')).toBe(false);
    expect(isGeraeteBereich('edge-updates')).toBe(true);
    expect(isGeraeteBereich('werkstatt')).toBe(true);
    expect(isGeraeteBereich('fernwartung')).toBe(true);
    expect(isGeraeteBereich('geraete-registry')).toBe(true);
    expect(isGeraeteBereich('katalog')).toBe(false);
    expect(isGeraeteBereich('plattform-uebersicht')).toBe(false);
  });

  it('nennt die zwei Reiter des Raums „Plattform" und die vier des Raums „Geräte" in Lese-Reihenfolge, jeweils mit der Landung', () => {
    expect(PLATTFORM_BEREICH.tabs.map((t) => [t.id, t.label])).toEqual([
      ['plattform-uebersicht', 'Übersicht'],
      ['katalog', 'Katalog'],
    ]);
    expect(GERAETE_BEREICH.tabs.map((t) => [t.id, t.label])).toEqual([
      ['geraete-registry', 'Geräte'],
      ['edge-updates', 'Software'],
      ['werkstatt', 'Werkstatt'],
      ['fernwartung', 'Fernwartung'],
    ]);
    // Der Wirt IST einer der Reiter - sonst wäre der Raum ohne Auswahl leer.
    expect(PLATTFORM_BEREICH.tabs.some((t) => t.id === PLATTFORM_BEREICH.host)).toBe(true);
    expect(GERAETE_BEREICH.tabs.some((t) => t.id === GERAETE_BEREICH.host)).toBe(true);
  });

  it('zeigt Katalog als drei Unter-Reiter (Scheibe S3: Prognosemodelle statt Komponenten)', () => {
    expect(KATALOG_TABS.map((t) => t.id)).toEqual(['vorlagen', 'modelle', 'prognose', 'hochlast']);
    expect(katalogSektionPage('vorlagen')).toBe('vorlagen');
    expect(katalogSektionPage('modelle')).toBe('steuerungs-freigabe');
    // „Prognose" lebt als Sektion IN der Katalog-Seite selbst, keine eigene `PageId`.
    expect(katalogSektionPage('prognose')).toBe('katalog');
    expect(katalogSektionPage('hochlast')).toBe('katalog');
    // Die Meldung „Folgejahr fehlt“ springt auf den Reiter, nicht auf den Anfang des Katalogs.
    expect(hashForRoute({ page: 'katalog', siteId: null, sub: null, katalogSektion: 'hochlast' }))
      .toBe('#/katalog?sektion=hochlast');
  });

  it('Scheibe S1 §4.2: jede alte Plattform-Adresse leitet auf ihren neuen Raum, mit Parametern', () => {
    expect(canonicalPlatformHash('#/plattform-uebersicht')).toBe('#/plattform');
    expect(canonicalPlatformHash('#/edge-updates')).toBe('#/plattform/software');
    expect(canonicalPlatformHash('#/geraete-registry')).toBe('#/plattform/geraete');
    // Scheibe S2 (Umzugstabelle §4.7): eine Adresse MIT Box-Referenz führt
    // direkt in die Geräteakte, nicht mehr auf die alte Seite.
    expect(canonicalPlatformHash('#/geraete-registry?geraet=edge-1')).toBe('#/plattform/geraete/edge-1');
    expect(canonicalPlatformHash('#/fernwartung?box=edge-1')).toBe('#/plattform/geraete/edge-1/fernwartung');
    expect(canonicalPlatformHash('#/werkstatt?box=edge-1')).toBe('#/plattform/geraete/edge-1/einrichtung');
    expect(canonicalPlatformHash('#/werkstatt?werkbank=1')).toBe('#/plattform/werkstatt?werkbank=1');
    expect(canonicalPlatformHash('#/mandanten')).toBe('#/plattform/benutzer');
    expect(canonicalPlatformHash('#/benutzer')).toBe('#/plattform/benutzer');
    // Scheibe S5: der geöffnete Mandant (`?mandant=<id>`) zieht ins Pfad-Segment der Kundenakte um.
    expect(canonicalPlatformHash('#/mandanten?mandant=t-1')).toBe('#/plattform/benutzer/t-1');
    // Vorlagen/Steuerungs-Freigabe sind seit S1 Katalog-Unter-Reiter.
    expect(canonicalPlatformHash('#/vorlagen')).toBe('#/plattform/katalog?sektion=vorlagen');
    expect(canonicalPlatformHash('#/steuerungs-freigabe')).toBe('#/plattform/katalog?sektion=modelle');
    // Scheibe S3 (Umzugstabelle §4.7): die alten Anlagen-Werkzeuge lösen sich auf.
    expect(canonicalPlatformHash('#/optimizer')).toBe('#/plattform/geraete?werkzeug=plan');
    expect(canonicalPlatformHash('#/flows')).toBe('#/plattform/geraete?werkzeug=flows');
    expect(canonicalPlatformHash('#/komponenten-flotte')).toBe('#/plattform/geraete?filter=fassung');
    // Ein vorhandenes `?sektion=` (die alte Gerätetypen-Sektion) bleibt erhalten.
    expect(canonicalPlatformHash('#/steuerungs-freigabe?sektion=geraetetypen'))
      .toBe('#/plattform/katalog?sektion=geraetetypen');
    expect(canonicalPlatformHash('#/geraetetypen')).toBe('#/plattform/katalog?sektion=geraetetypen');
    // Die neue, nested Adresse selbst wird nicht nochmal umgeschrieben.
    expect(canonicalPlatformHash('#/plattform')).toBeNull();
    expect(canonicalPlatformHash('#/plattform/software')).toBeNull();
  });

  it('`#/plattform/…` parst auf die richtige Seite, ein unbekanntes Segment auf die Landung', () => {
    expect(parseRoute('#/plattform')).toEqual(route('plattform-uebersicht'));
    expect(parseRoute('#/plattform/software')).toEqual(route('edge-updates'));
    expect(parseRoute('#/plattform/werkstatt')).toEqual(route('werkstatt'));
    expect(parseRoute('#/plattform/fernwartung')).toEqual(route('fernwartung'));
    expect(parseRoute('#/plattform/katalog')).toEqual(route('katalog'));
    expect(parseRoute('#/plattform/geraete')).toEqual(route('geraete-registry'));
    expect(parseRoute('#/plattform/benutzer')).toEqual(route('mandanten'));
    expect(parseRoute('#/plattform/unbekannt')).toEqual(route('plattform-uebersicht'));
    expect(hashForRoute(route('plattform-uebersicht'))).toBe('#/plattform');
    expect(hashForRoute(route('edge-updates'))).toBe('#/plattform/software');
    expect(hashForRoute(route('mandanten'))).toBe('#/plattform/benutzer');
  });

  it('Scheibe S2 §4.2/4.4: die Geräteakte adressiert die Box-Referenz statt der UUID, Reiter als Pfad-Abschnitt', () => {
    expect(parseRoute('#/plattform/geraete/edge-k2m4pqj')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'edge-k2m4pqj', reiter: null, werkzeug: null },
    });
    expect(parseRoute('#/plattform/geraete/edge-k2m4pqj/software')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'edge-k2m4pqj', reiter: 'software', werkzeug: null },
    });
    expect(parseRoute('#/plattform/geraete/VP-DEMO-0001/fernwartung')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'VP-DEMO-0001', reiter: 'fernwartung', werkzeug: null },
    });
    // Ein Lesezeichen auf den alten Reiter „Verbindung" öffnet den umbenannten Reiter „Fernwartung".
    expect(parseRoute('#/plattform/geraete/VP-DEMO-0001/verbindung')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'VP-DEMO-0001', reiter: 'fernwartung', werkzeug: null },
    });
    // Die Liste, aus der man kam, reist als ?von= mit und fehlt, wenn es die Geräteliste war.
    expect(parseRoute('#/plattform/geraete/edge-1/einrichtung?von=werkstatt')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'edge-1', reiter: 'einrichtung', werkzeug: null, von: 'werkstatt' },
    });
    expect(geraeteAkteHash('edge-1', 'software', null, 'fernwartung')).toBe('#/plattform/geraete/edge-1/software?von=fernwartung');
    expect(geraeteAkteHash('edge-1', null, null, 'software')).toBe('#/plattform/geraete/edge-1?von=software');
    // Ein unbekannter Reiter fällt auf den Überblick zurück, statt ins Leere zu zeigen.
    expect(parseRoute('#/plattform/geraete/edge-1/unbekannt')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'edge-1', reiter: null, werkzeug: null },
    });
    expect(hashForRoute(geraeteAkteRoute('edge-k2m4pqj'))).toBe('#/plattform/geraete/edge-k2m4pqj');
    expect(hashForRoute(geraeteAkteRoute('edge-k2m4pqj', 'einrichtung'))).toBe('#/plattform/geraete/edge-k2m4pqj/einrichtung');
    expect(geraeteAkteHash('edge-a b', 'verlauf')).toBe('#/plattform/geraete/edge-a%20b/verlauf');
    expect(geraeteListeHash('offline')).toBe('#/plattform/geraete?filter=offline');
    expect(geraeteListeHash()).toBe('#/plattform/geraete');
    expect(parseGeraeteListeFilter(geraeteListeHash('offline'))).toBe('offline');
    expect(parseGeraeteListeFilter('#/plattform/geraete')).toBeNull();
  });

  it('die Kundenakte steht als Pfad in der Adresse und wird nur von dort gelesen', () => {
    expect(mandantAusHash(mandantHash('a b'))).toBe('a b');
    expect(mandantAusHash('#/plattform/benutzer')).toBeNull();
    expect(mandantAusHash('#/mandanten?mandant=t-1')).toBeNull();
    expect(mandantAusHash('#/werkstatt?mandant=x')).toBeNull();
    expect(mandantHash(null)).toBe('#/plattform/benutzer');
  });

  it('Scheibe S3 §4.2/4.4: der Reiter „Anlage" trägt ein Werkzeug mit vorgewählter Anlage', () => {
    expect(parseRoute('#/plattform/geraete/edge-1/anlage')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'edge-1', reiter: 'anlage', werkzeug: null },
    });
    expect(parseRoute('#/plattform/geraete/edge-1/anlage/plan')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'edge-1', reiter: 'anlage', werkzeug: 'plan' },
    });
    expect(parseRoute('#/plattform/geraete/edge-1/anlage/flows')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'edge-1', reiter: 'anlage', werkzeug: 'flows' },
    });
    // Ein Werkzeug gilt nur unter `anlage` - an einem anderen Reiter wird es ignoriert.
    expect(parseRoute('#/plattform/geraete/edge-1/software/plan')).toEqual({
      page: 'geraete-registry', siteId: null, sub: null, geraeteAkte: { ref: 'edge-1', reiter: 'software', werkzeug: null },
    });
    expect(hashForRoute(geraeteAkteRoute('edge-1', 'anlage', 'plan'))).toBe('#/plattform/geraete/edge-1/anlage/plan');
    expect(hashForRoute(geraeteAkteRoute('edge-1', 'anlage'))).toBe('#/plattform/geraete/edge-1/anlage');
    // `#/optimizer`/`#/flows` landen auf der Geräte-Liste mit dem Werkzeug im Gepäck - „Box wählen, dann Werkzeug".
    expect(geraeteListeHash(null, 'plan')).toBe('#/plattform/geraete?werkzeug=plan');
    expect(parseGeraeteListeWerkzeug('#/plattform/geraete?werkzeug=plan')).toBe('plan');
    expect(parseGeraeteListeWerkzeug('#/plattform/geraete?werkzeug=unbekannt')).toBeNull();
    expect(parseGeraeteListeWerkzeug('#/plattform/geraete')).toBeNull();
  });

  it('faltet die Gerätetypen in den Katalog - MIT ihrem Anker', () => {
    expect(parseRoute('#/geraetetypen')).toEqual(route('steuerungs-freigabe'));
    expect(parseRoute('#geraetetypen')).toEqual(route('steuerungs-freigabe'));
    expect(parseSektion(canonicalPlatformHash('#/geraetetypen')!)).toBe('geraetetypen');
  });

  it('sektionHash/parseSektion: der Anker ist ein Parameter, nie eine eigene Route', () => {
    expect(sektionHash('steuerungs-freigabe', 'geraetetypen'))
      .toBe('#/steuerungs-freigabe?sektion=geraetetypen');
    // Ohne Sektion bleibt es die nackte Seite.
    expect(sektionHash('steuerungs-freigabe')).toBe('#/steuerungs-freigabe');
    expect(sektionHash('steuerungs-freigabe', '  ')).toBe('#/steuerungs-freigabe');
    // Und die Route ist in JEDEM Fall dieselbe Seite.
    expect(parseRoute(sektionHash('steuerungs-freigabe', 'geraetetypen')))
      .toEqual(route('steuerungs-freigabe'));
    expect(parseSektion('#/steuerungs-freigabe')).toBeNull();
  });

  it('behält die Beschriftungen, die Lesezeichen und Copy schon kennen', () => {
    expect(pageLabel('geraete-registry')).toBe('Geräte');
    expect(pageLabel('edge-updates')).toBe('Software');
    expect(pageLabel('steuerungs-freigabe')).toBe('Steuerungs-Freigabe');
    expect(pageLabel('plattform-uebersicht')).toBe('Plattform');
    expect(pageLabel('mandanten')).toBe('Benutzer');
  });
});

/**
 * `isBootHash` trennt „ohne Ziel gestartet" von „ausdrücklich zur Übersicht" -
 * die Bedingung der Admin-Landung (F1). `parseRoute` kann das nicht: es bildet
 * beides auf `uebersicht` ab.
 */
describe('isBootHash', () => {
  it('ist wahr für den nackten Boot-Hash', () => {
    for (const h of ['', '#', '#/', '#?x=1']) expect(isBootHash(h)).toBe(true);
  });

  it('ist falsch, sobald der Aufruf ein Ziel nennt - auch die Übersicht', () => {
    for (const h of ['#/uebersicht', '#uebersicht', '#/anlage/s-1', '#/plattform-uebersicht']) {
      expect(isBootHash(h)).toBe(false);
    }
  });
});

/**
 * Der DEEP-LINK-VERTRAG der abgelösten Plattform-Vollansicht (Anlagen-Zentrale
 * Stufe 3, PR 3b). Geschrieben wird die Adresse nirgends mehr - GELESEN muss
 * sie für immer werden, damit kein altes Lesezeichen bricht.
 */
describe('parseGeraetRef (der Deep-Link-Vertrag)', () => {
  it('liest die Referenz aus einer alten Adresse', () => {
    expect(parseGeraetRef('#/geraete-registry?geraet=edge-k2m4pqj')).toBe('edge-k2m4pqj');
    expect(parseGeraetRef('#/geraete-registry?geraet=VP-DEMO-0001')).toBe('VP-DEMO-0001');
  });

  it('lässt die Route dabei die Geräte-Seite bleiben', () => {
    expect(parseRoute('#/geraete-registry?geraet=edge-k2m4pqj')).toEqual(
      route('geraete-registry'),
    );
  });

  it('ist null, wo kein Gerät genannt ist', () => {
    expect(parseGeraetRef('#/geraete-registry')).toBeNull();
    expect(parseGeraetRef('')).toBeNull();
    expect(parseGeraetRef('#/geraete-registry?geraet=   ')).toBeNull();
  });

  it('dekodiert eine Referenz, die Sonderzeichen trägt', () => {
    expect(parseGeraetRef('#/geraete-registry?geraet=edge-a%20b')).toBe('edge-a b');
  });

  it('trägt die gewählte Box der Fernwartung als ?box= und liest sie zurück', () => {
    expect(fernwartungHash('edge-k7m2xq3')).toBe('#/fernwartung?box=edge-k7m2xq3');
    expect(fernwartungHash(null)).toBe('#/fernwartung');
    expect(parseFernwartungBox(fernwartungHash('edge-k7m2xq3'))).toBe('edge-k7m2xq3');
    expect(parseFernwartungBox('#/fernwartung')).toBeNull();
    expect(parseRoute('#/fernwartung?box=edge-k7m2xq3')).toEqual(route('fernwartung'));
  });

  it('trägt die Box der Werkstatt als ?box= wie die Fernwartung; die Werkstatt ist ein Reiter des Raums „Geräte"', () => {
    expect(werkstattHash('edge-wrk7abg')).toBe('#/werkstatt?box=edge-wrk7abg');
    expect(werkstattHash(' ')).toBe('#/werkstatt');
    expect(parseFernwartungBox(werkstattHash('edge-wrk7abg'))).toBe('edge-wrk7abg');
    expect(parseRoute('#/werkstatt?box=edge-wrk7abg')).toEqual(route('werkstatt'));
    expect(isGeraeteBereich('werkstatt')).toBe(true);
    expect(navPageFor('werkstatt')).toBe('geraete-registry');
    expect(PLATFORM_TAB_PAGES.find((p) => p.id === 'werkstatt')?.adminOnly).toBe(true);
  });

  it('trägt beim Direktlink die Referenz für „Box hinzufügen“ als ?ref= und nimmt sie mit ?neu= wieder heraus', () => {
    expect(aufbauHash('s1', 'box', { ref: 'edge-wrk7abg' })).toBe('#/anlage/s1/modell?neu=box&ref=edge-wrk7abg');
    // Nur zu „Box hinzufügen“: an einem Gerät oder einer Anlage hat die Referenz nichts zu suchen.
    expect(aufbauHash('s1', 'geraet', { ref: 'edge-wrk7abg' })).toBe('#/anlage/s1/modell?neu=geraet');
    expect(parseAufbauRef('#/anlage/s1/modell?neu=box&ref=edge-wrk7abg')).toBe('edge-wrk7abg');
    expect(parseAufbauRef('#/anlage/s1/modell?neu=box')).toBeNull();
    expect(ohneAufbauNeu('#/anlage/s1/modell?neu=box&ref=edge-wrk7abg&x=1')).toBe('#/anlage/s1/modell?x=1');
  });

  it('„Geräte suchen“ führt mit der Box in den Aufbau (?neu=suche&box=), Mitansehen und Verlauf reisen mit', () => {
    expect(aufbauHash('s1', 'suche', { box: 'b1' })).toBe('#/anlage/s1/modell?neu=suche&box=b1');
    expect(aufbauHash('s1', 'suche', { box: 'b1', such: 'x9' })).toBe('#/anlage/s1/modell?neu=suche&box=b1&such=x9');
    expect(aufbauHash('s1', 'suche', { box: 'b1', verlauf: true })).toBe('#/anlage/s1/modell?neu=suche&box=b1&ansicht=verlauf');
    // Nur zur Suche: an „Gerät hinzufügen“ hat die Box der Suche nichts zu suchen.
    expect(aufbauHash('s1', 'geraet', { box: 'b1' })).toBe('#/anlage/s1/modell?neu=geraet');
    expect(standortAufbauHash('st1', { anlage: 'a1', neu: 'suche', box: 'b1' })).toBe('#/standort/st1/aufbau?anlage=a1&neu=suche&box=b1');
    expect(parseAufbauNeu('#/anlage/s1/modell?neu=suche&box=b1')).toBe('suche');
    expect(parseAufbauSuche('#/anlage/s1/modell?neu=suche&box=b1&such=x9&ansicht=verlauf')).toEqual({ box: 'b1', such: 'x9', verlauf: true });
    expect(parseAufbauSuche('#/anlage/s1/modell')).toEqual({ box: null, such: null, verlauf: false });
    expect(ohneAufbauNeu('#/anlage/s1/modell?neu=suche&box=b1&such=x9&ansicht=verlauf&x=1')).toBe('#/anlage/s1/modell?x=1');
  });

  // ⚠ Der No-Orphan-Wächter: der frühere SCHREIBER ist ersatzlos entfallen.
  // Käme er zurück, erzeugte er wieder Adressen auf eine Fläche, die es nicht
  // mehr gibt.
  it('hat keinen Schreiber mehr (geraetHash ist entfallen)', async () => {
    const nav = await import('./nav');
    expect('geraetHash' in nav).toBe(false);
  });
});

/**
 * Der Geräte-Filter der Befehle-Seite (Anlagen-Zentrale Stufe 1,
 * Captain-Entscheid D3: die Seite bleibt, die Geräteseite zeigt die gefilterte
 * Sicht).
 */
describe('befehleGeraetHash - das Gerät als Hash-Parameter', () => {
  it('trägt das Gerät und findet es wieder', () => {
    const h = befehleGeraetHash('s-1', 'src-7c1e9a2b');
    expect(h).toBe('#/anlage/s-1/befehle?geraet=src-7c1e9a2b');
    expect(parseBefehleGeraet(h)).toBe('src-7c1e9a2b');
    // Eine Referenz mit Sonderzeichen überlebt den Weg.
    const ref = 'cp-CARPORT 1';
    expect(parseBefehleGeraet(befehleGeraetHash('s-1', ref))).toBe(ref);
  });

  it('lässt die Route dabei die Befehle-Seite bleiben', () => {
    expect(parseRoute(befehleGeraetHash('s-1', 'inverter')))
      .toEqual({ page: 'anlagen', siteId: 's-1', sub: 'befehle' });
  });

  it('hält Komponente und Gerät auseinander - zwei Fragen, zwei Parameter', () => {
    // Der Server lehnt beides zusammen mit 400 ab; die zwei Adressen können es
    // deshalb gar nicht erst gemeinsam ausdrücken.
    expect(parseBefehleGeraet(befehleHash('s-1', 'e-1'))).toBeNull();
    expect(parseBefehleKomponente(befehleGeraetHash('s-1', 'inverter'))).toBeNull();
    expect(parseBefehleGeraet('#/anlage/s-1/befehle')).toBeNull();
    expect(parseBefehleGeraet('#/anlage/s-1/befehle?geraet=%20%20')).toBeNull();
  });
});

/**
 * Der Weg ZURÜCK auf EINE Komponente (Anlagen-Zentrale Stufe 3, PR 3c): die
 * Gegenrichtung jedes Drill-ins - Cockpit, Regel-Karte und Schaltbild führen
 * alle an dieselbe Zeile.
 */
describe('komponenteHash / parseKomponente', () => {
  it('trägt die Komponente als Hash-Parameter und lässt die Route unberührt', () => {
    const h = komponenteHash('s-1', 'batt');
    expect(h).toBe('#/anlage/s-1/modell?komponente=batt');
    expect(parseRoute(h)).toEqual({ page: 'anlagen', siteId: 's-1', sub: 'modell' });
    expect(parseKomponente(h)).toBe('batt');
  });

  it('kodiert eine Kennung mit Sonderzeichen und liest sie zurück', () => {
    const id = 'cp/1 a';
    expect(komponenteHash('s-1', id)).toContain('cp%2F1%20a');
    expect(parseKomponente(komponenteHash('s-1', id))).toBe(id);
  });

  it('ist null, wo keine Komponente genannt ist', () => {
    expect(parseKomponente('#/anlage/s-1/modell')).toBeNull();
    expect(parseKomponente('#/anlage/s-1/modell?ansicht=schaltbild')).toBeNull();
    expect(parseKomponente('')).toBeNull();
  });
});

describe('komponenteBearbeitenHash', () => {
  it('round-trips and consumes the inline model entry', () => {
    const hash = komponenteBearbeitenHash('s-1', 'pv/garage');
    expect(hash).toBe('#/anlage/s-1/modell?bearbeiten=1&komponente=pv%2Fgarage');
    expect(modellBearbeitenKomponente(hash)).toBe('pv/garage');
    expect(ohneModellBearbeiten(hash)).toBe('#/anlage/s-1/modell');
    expect(modellBearbeitenKomponente(komponenteHash('s-1', 'pv/garage'))).toBeNull();
  });
});

describe('Bewegung P5 · die Richtung eines Seitenwechsels', () => {
  const portfolio = pageRoute('portfolio');
  const mandanten = pageRoute('mandanten');
  const anlage = anlageRoute('s-1');
  const messwerte = anlageRoute('s-1', 'messwerte');
  const erloese = anlageRoute('s-1', 'erloese');
  const geraet = anlageRoute('s-1', 'geraet');

  it('die Tiefe folgt der Brotkrume, die der Kunde liest', () => {
    expect(routeDepth(portfolio)).toBe(0);
    expect(routeDepth(mandanten)).toBe(0);
    expect(routeDepth(anlage)).toBe(1);
    expect(routeDepth(messwerte)).toBe(2);
    // Geräte- und Box-Seite wohnen EINE Ebene unter dem Anlagen-Modell
    // (`ebenenNav.OHNE_BEREICHS_REITER`: sie tragen keinen Reiter).
    expect(routeDepth(geraet)).toBe(3);
    expect(routeDepth(anlageRoute('s-1', 'box'))).toBe(3);
  });

  it('`#/anlagen` OHNE Anlage ist Flotten-Ebene, keine geöffnete Anlage', () => {
    // Die Umleitungs-Adresse der Flotten-Ebene — sie zeigt nie einen
    // Anlagen-Kopf, also darf sie auch nicht als Anlage zählen.
    expect(routeDepth({ page: 'anlagen', siteId: null, sub: null })).toBe(0);
  });

  it('tiefer schiebt, flacher zieht zurück', () => {
    expect(transitionKind(portfolio, anlage)).toBe('push');
    expect(transitionKind(anlage, messwerte)).toBe('push');
    expect(transitionKind(anlageRoute('s-1', 'modell'), geraet)).toBe('push');
    expect(transitionKind(anlage, portfolio)).toBe('pop');
    expect(transitionKind(messwerte, anlage)).toBe('pop');
    expect(transitionKind(geraet, anlageRoute('s-1', 'modell'))).toBe('pop');
  });

  it('Geschwister blenden — auf jeder Ebene', () => {
    // Reiter neben Reiter (der Fall, für den es die Regel gibt) …
    expect(transitionKind(messwerte, erloese)).toBe('fade');
    // … Flotten-Seite neben Flotten-Seite …
    expect(transitionKind(portfolio, mandanten)).toBe('fade');
    // … und Anlage neben Anlage (der Umschalter in der Kopfzeile).
    expect(transitionKind(anlage, anlageRoute('s-2'))).toBe('fade');
  });

  it('ZURÜCK gewinnt gegen die Tiefe — sonst führe das Browser-Zurück vorwärts', () => {
    // Genau der Fall, den eine Heuristik am Hash falsch macht: über die
    // Brotkrume flacher (pop), dann Browser-Zurück — die Tiefe sagt `push`,
    // der Kunde erlebt ein Zurück.
    expect(transitionKind(anlage, messwerte, true)).toBe('pop');
    expect(transitionKind(portfolio, geraet, true)).toBe('pop');
    expect(transitionKind(messwerte, erloese, true)).toBe('pop');
  });

  it('das erste Bild ist kein Wechsel — es blendet (das Ankommen gehört P4)', () => {
    expect(transitionKind(null, anlage)).toBe('fade');
    expect(transitionKind(null, portfolio)).toBe('fade');
  });

  it('dieselbe Route auf sich selbst schiebt nichts', () => {
    expect(transitionKind(messwerte, anlageRoute('s-1', 'messwerte'))).toBe('fade');
  });
});

describe('parseMessstelleWerte — Periode, Version und Vergleich der Werte einer Messstelle (UEMS AP-13 IP-3/IP-5)', () => {
  it('liest, was `sprungziel` schreibt; die Route bleibt die Messstellen-Seite', () => {
    const hash = '#/portfolio/messstellen/MS-12?periode=2026-10&version=2';
    expect(parseMessstelleWerte(hash)).toEqual({ periode: '2026-10', version: 2, vergleich: null, stand: null });
    expect(parseRoute(hash)).toEqual(messstelleRoute('MS-12'));
    expect(parseMessstelleWerte('#/portfolio/messstellen/MS-06?periode=2026-10-25')).toEqual({
      periode: '2026-10-25',
      version: null,
      vergleich: null,
      stand: null,
    });
  });

  it('aus „Stand am …“: der Tag als `stand=` - nur ein ganzer Tag gilt (Review r4 S4)', () => {
    expect(parseMessstelleWerte('#/portfolio/messstellen/MS-12?periode=2029-04-30&stand=2029-04-30').stand).toBe('2029-04-30');
    expect(parseMessstelleWerte('#/portfolio/messstellen/MS-12?stand=2029-04').stand).toBeNull();
    const s = sprungziel({ art: 'messstelle', id: 'MS-12', periode: '2029-04-30', stand: '2029-04-30' });
    expect(s?.hash).toBe('#/portfolio/messstellen/MS-12?periode=2029-04-30&stand=2029-04-30');
  });

  it('ohne Parameter nichts; eine Version, die keine ganze Zahl ab 1 ist, gilt nicht', () => {
    expect(parseMessstelleWerte('#/portfolio/messstellen/MS-12')).toEqual({ periode: null, version: null, vergleich: null, stand: null });
    for (const v of ['0', '-1', '2.5', 'zwei', '']) {
      expect(parseMessstelleWerte(`#/portfolio/messstellen/MS-12?periode=2026-10&version=${v}`).version, v).toBeNull();
    }
  });

  // AP-13 IP-5: `v=` kommt ROH aus der Adresse — welche Wahl ein Zeitraum anbietet, entscheidet `uemsVergleich.wahlAus`.
  it('trägt die Wahl des Vergleichs als `v=` — und `sprungziel` schreibt sie zurück', () => {
    expect(parseMessstelleWerte('#/portfolio/messstellen/MS-12?periode=2026-11&v=vorperiode')).toEqual({
      periode: '2026-11',
      version: null,
      vergleich: 'vorperiode',
      stand: null,
    });
    expect(parseMessstelleWerte('#/portfolio/messstellen/MS-12?v=').vergleich).toBeNull();
    const s = sprungziel({ art: 'messstelle', id: 'MS-12', periode: '2026-11', vergleich: 'vorjahr' });
    expect(s?.hash).toBe('#/portfolio/messstellen/MS-12?periode=2026-11&v=vorjahr');
    // „aus“ ist die Vorgabe: ohne Wahl steht nichts in der Adresse.
    expect(sprungziel({ art: 'messstelle', id: 'MS-12', periode: '2026-11' })?.hash).toBe('#/portfolio/messstellen/MS-12?periode=2026-11');
  });
});

// Der Link aus der Bestätigungs-Mail (ZustellwegService#anfordern, §6.6) - sein Endpunkt
// verlangt keine Anmeldung, die Route muss den Token also schon VOR dem Auth-Bootstrap lesen.
describe('zustellwegBestaetigenToken', () => {
  it('liest den Token aus der echten Link-Adresse', () => {
    window.location.hash = '#/zustellweg/bestaetigen?token=abc123';
    expect(zustellwegBestaetigenToken()).toBe('abc123');
  });

  it('ist null auf jeder anderen Route', () => {
    window.location.hash = '#/uebersicht';
    expect(zustellwegBestaetigenToken()).toBeNull();
    window.location.hash = '#register';
    expect(zustellwegBestaetigenToken()).toBeNull();
  });

  it('ist null ohne Token oder mit einem leeren Token', () => {
    window.location.hash = '#/zustellweg/bestaetigen';
    expect(zustellwegBestaetigenToken()).toBeNull();
    window.location.hash = '#/zustellweg/bestaetigen?token=';
    expect(zustellwegBestaetigenToken()).toBeNull();
    window.location.hash = '#/zustellweg/bestaetigen?token=%20';
    expect(zustellwegBestaetigenToken()).toBeNull();
  });
});

// „Abmelden" unter jeder Mail (Kunden-Alarmierung P2, KA-1 A) - wie der Bestätigungs-Link vor dem Auth-Bootstrap.
describe('zustellwegAbmeldenToken', () => {
  it('liest den Token nur auf seiner eigenen Route', () => {
    window.location.hash = '#/zustellweg/abmelden?token=xyz789';
    expect(zustellwegAbmeldenToken()).toBe('xyz789');
    expect(zustellwegBestaetigenToken()).toBeNull();
    window.location.hash = '#/zustellweg/bestaetigen?token=xyz789';
    expect(zustellwegAbmeldenToken()).toBeNull();
    window.location.hash = '#/zustellweg/abmelden';
    expect(zustellwegAbmeldenToken()).toBeNull();
  });
});

// Die Links aus den Mails an einen externen Empfänger einer Überwachung (ExterneEmpfaengerService, Entscheid 11B): er
// hat kein Portal-Konto, beide Routen müssen den Token also vor dem Auth-Bootstrap lesen.
describe('externerEmpfaengerBestaetigenToken / externerEmpfaengerAbbestellenToken', () => {
  it('liest den Token aus der Link-Adresse der Mail, jeder nur auf seiner Route', () => {
    window.location.hash = '#/ueberwachungen/externe-empfaenger/bestaetigen?token=Vr3xQ9kTz2mLp8sW';
    expect(externerEmpfaengerBestaetigenToken()).toBe('Vr3xQ9kTz2mLp8sW');
    expect(externerEmpfaengerAbbestellenToken()).toBeNull();
    expect(istMailLink()).toBe(true);

    window.location.hash = '#/ueberwachungen/externe-empfaenger/abbestellen?token=Hn4pW8qZc2xLm7sD';
    expect(externerEmpfaengerAbbestellenToken()).toBe('Hn4pW8qZc2xLm7sD');
    expect(externerEmpfaengerBestaetigenToken()).toBeNull();
    expect(istMailLink()).toBe(true);
  });

  it('ist null ohne Token und auf jeder anderen Route', () => {
    window.location.hash = '#/ueberwachungen/externe-empfaenger/bestaetigen?token=';
    expect(externerEmpfaengerBestaetigenToken()).toBeNull();
    window.location.hash = '#/ueberwachungen/externe-empfaenger/abbestellen';
    expect(externerEmpfaengerAbbestellenToken()).toBeNull();
    window.location.hash = '#/meldungen?reiter=einstellen';
    expect(externerEmpfaengerBestaetigenToken()).toBeNull();
    expect(istMailLink()).toBe(false);
  });
});
