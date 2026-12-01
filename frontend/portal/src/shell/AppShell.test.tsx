import { setSelbstauskunft, technikSchalterAn } from '../rollen';
import { rechteSeed } from '../test/rollenFixtures';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { anlageSidebar, ebenenLeiste } from '../ebenenNav';
import { pageRoute, standortBereichRoute } from '../nav';
import { anlageSurface } from '../surface';
import { ahrenbergFunktionen } from '../test/funktionenFixtures';
import { ahrenbergKennzahlen } from '../test/kennzahlenFixtures';
import { werkAhrenberg, werkLindach } from '../test/standorteFixtures';
import { logout } from '../auth';
import { DESKTOP_QUERY } from '../useIsPhone';

// Avoid pulling in keycloak-js: the shell only needs a name for the avatar.
// `isPlatformAdmin` false by default (S7 §6.8: the Technik-Schalter's role check,
// `rollen.kannTechnikSchalterSehen`, calls it directly) - the installer path below
// is covered via `setSelbstauskunft`/`rechteSeed` instead of this mock.
vi.mock('../auth', () => ({
  currentUser: () => ({ name: 'Erika Kaiser', email: 'erika@example.com', roles: [] }),
  isPlatformAdmin: () => false,
  logout: vi.fn(),
}));


/**
 * Der Seitenleisten-Eintrag mit diesem SICHTBAREN Namen (`.vp-nav-lbl`); null =
 * keiner. Seit dem Befund vom 02.11.2026 trägt ein Eintrag seinen Namen nicht
 * mehr als `title`, wo der Text zu sehen ist - ein Test findet ihn am Text.
 */
function navEintrag(label: string): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>('.vp-navitem')].find(
      (b) => b.querySelector('.vp-nav-lbl')?.textContent?.trim() === label,
    ) ?? null
  );
}

const baseProps = {
  page: 'anlagen' as const,
  onNavigate: vi.fn(),
  isAdmin: false,
  showOverview: false,
  counts: { sites: 1, devices: 1 },
  tenants: [],
  tenantOverride: null,
  onTenantChange: vi.fn(),
};

describe('AppShell "＋ Anlage hinzufügen" header action', () => {
  it('renders the action and opens the flow when showAddAnlage is true', () => {
    const onAddAnlage = vi.fn();
    render(
      <AppShell {...baseProps} showAddAnlage onAddAnlage={onAddAnlage}>
        <div>content</div>
      </AppShell>,
    );
    const btn = screen.getByRole('button', { name: 'Anlage hinzufügen' });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(onAddAnlage).toHaveBeenCalledTimes(1);
  });

  it('is absent when showAddAnlage is false (fleets/admins already have one)', () => {
    render(
      <AppShell {...baseProps} showAddAnlage={false} onAddAnlage={vi.fn()}>
        <div>content</div>
      </AppShell>,
    );
    expect(screen.queryByRole('button', { name: 'Anlage hinzufügen' })).toBeNull();
  });
});

describe('AppShell Suche statt Mandanten-Umschalter (Scheibe S1, E3 = A)', () => {
  const tenants = [
    { id: 't-1', name: 'Stadtwerke Musterstadt', segment: 'CI', plan: 'basic', betriebsart: null, betriebsartEffective: 'betreiber' as const, createdAt: '2026-01-01T00:00:00Z' },
    { id: 't-2', name: 'Familie Kaiser', segment: 'B2C', plan: 'basic', betriebsart: null, betriebsartEffective: 'endkunde' as const, createdAt: '2026-01-01T00:00:00Z' },
  ];

  it('sucht über die geladenen Kunden; die Wahl öffnet die Kundenansicht', () => {
    const onTenantChange = vi.fn();
    render(
      <AppShell
        {...baseProps}
        isAdmin
        showOverview
        showAddAnlage={false}
        onAddAnlage={vi.fn()}
        tenants={tenants}
        onTenantChange={onTenantChange}
      >
        <div>content</div>
      </AppShell>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Box, Kunde, Anlage, Person suchen' });
    fireEvent.click(trigger);
    expect(screen.getByRole('option', { name: /Familie Kaiser/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Familie Kaiser/ }));
    expect(onTenantChange).toHaveBeenCalledWith('t-2');
  });

  it('ein Kunde aus der Suche springt in seine Kundensicht (nicht nur Mandant setzen)', () => {
    const onTenantChange = vi.fn();
    const onKundeOeffnen = vi.fn();
    render(
      <AppShell
        {...baseProps}
        isAdmin
        showAddAnlage={false}
        onAddAnlage={vi.fn()}
        tenants={tenants}
        onTenantChange={onTenantChange}
        onKundeOeffnen={onKundeOeffnen}
      >
        <div>content</div>
      </AppShell>,
    );
    fireEvent.click(screen.getByRole('combobox', { name: 'Box, Kunde, Anlage, Person suchen' }));
    fireEvent.click(screen.getByRole('option', { name: /Familie Kaiser/ }));
    expect(onKundeOeffnen).toHaveBeenCalledWith('t-2');
    expect(onTenantChange).not.toHaveBeenCalled();
  });

  it('das Feld nennt den offenen Kunden statt „Bitte wählen …“', () => {
    const { rerender } = render(
      <AppShell {...baseProps} isAdmin showAddAnlage={false} onAddAnlage={vi.fn()} tenants={tenants}>
        <div>content</div>
      </AppShell>,
    );
    const feld = () => screen.getByRole('combobox', { name: 'Box, Kunde, Anlage, Person suchen' });
    expect(feld()).toHaveTextContent('Kunde suchen …');
    expect(feld()).not.toHaveTextContent('Bitte wählen');
    rerender(
      <AppShell {...baseProps} isAdmin showAddAnlage={false} onAddAnlage={vi.fn()} tenants={tenants} tenantOverride="t-2">
        <div>content</div>
      </AppShell>,
    );
    expect(feld()).toHaveTextContent('Familie Kaiser');
    fireEvent.click(feld());
    expect(screen.getByRole('option', { name: /Familie Kaiser/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('sucht auch über die Plattform-Seiten und navigiert dorthin', () => {
    const onNavigate = vi.fn();
    render(
      <AppShell
        {...baseProps}
        isAdmin
        showOverview
        showAddAnlage={false}
        onAddAnlage={vi.fn()}
        onNavigate={onNavigate}
        tenants={tenants}
      >
        <div>content</div>
      </AppShell>,
    );
    fireEvent.click(screen.getByRole('combobox', { name: 'Box, Kunde, Anlage, Person suchen' }));
    fireEvent.click(screen.getByRole('option', { name: /^Werkstatt/ }));
    expect(onNavigate).toHaveBeenCalledWith('werkstatt');
  });

  it('zeigt keine Suche für einen Kunden', () => {
    render(
      <AppShell {...baseProps} isAdmin={false} showAddAnlage={false} onAddAnlage={vi.fn()} tenants={[]}>
        <div>content</div>
      </AppShell>,
    );
    expect(screen.queryByRole('combobox', { name: 'Box, Kunde, Anlage, Person suchen' })).toBeNull();
  });

  it('zeigt das Rückweg-Band "Wie der Kunde es sieht" nur mit gewähltem Kunden', () => {
    const onTenantChange = vi.fn();
    const { rerender } = render(
      <AppShell {...baseProps} isAdmin showAddAnlage={false} onAddAnlage={vi.fn()} tenants={tenants} onTenantChange={onTenantChange}>
        <div>content</div>
      </AppShell>,
    );
    expect(screen.queryByText('Zur Plattform zurück')).toBeNull();
    rerender(
      <AppShell {...baseProps} isAdmin showAddAnlage={false} onAddAnlage={vi.fn()} tenants={tenants} tenantOverride="t-2" onTenantChange={onTenantChange}>
        <div>content</div>
      </AppShell>,
    );
    expect(document.querySelector('.vp-kundenansicht-band')).toHaveTextContent('Familie Kaiser');
    fireEvent.click(screen.getByRole('button', { name: 'Zur Plattform zurück' }));
    expect(onTenantChange).toHaveBeenCalledWith(null);
  });
});

describe('AppShell Anlage nav (v3 M1: grouped sidebar + health badge + bottom bar)', () => {
  // Ein DV-Park OHNE Speicher: dort trägt der Markt-Modus den Fahrplan + die
  // Prognose selbst, es gibt also eine echte Modus-Gruppe zu rendern. Auf einer
  // SPEICHER-Anlage sind beide inzwischen Basis-Ansichten (Captain 2026-07-29),
  // dann entfällt die Gruppe - das prüft `ebenenNav.test.ts`.
  const MARKT = anlageSurface({
    entities: [{ id: 'e1', entityType: 'producer', capabilities: { measure: [{ channel: 'pv_power_kw' }] } }],
    config: { plantKind: 'direktvermarktung', tarifArt: 'dynamisch' },
  });

  const anlage = {
    siteId: 's-1',
    siteName: 'Hof Lindenberg',
    sites: [{ id: 's-1', name: 'Hof Lindenberg' }],
    onSelectSite: vi.fn(),
    sidebar: anlageSidebar(null, 3),
    activeKey: 'cockpit',
    onOpenSub: vi.fn(),
    onOpenPage: vi.fn(),
    onOpenFleet: null,
    health: { state: 'ok' as const, label: 'Alles in Ordnung', detail: null, findings: [] },
  };

  const renderShell = (over: Partial<typeof anlage> = {}) =>
    render(
      <AppShell
        {...baseProps}
        showAddAnlage={false}
        onAddAnlage={vi.fn()}
        anlage={{ ...anlage, ...over }}
      >
        <div>content</div>
      </AppShell>,
    );

  it('rendert die BEREICHE der Anlage - ohne Gruppen-Überschrift', () => {
    // E3: die Seitenleiste trägt die Bereiche, nicht mehr eine Gruppe „Anlage"
    // über Einträgen, von denen einer ebenfalls „Anlage" heißt.
    const { container } = renderShell();
    expect(container.querySelector('.vp-anlagenav .vp-nav-group-label')).toBeNull();
    // Ohne Speicher/Ladepunkte gibt es den Bereich „Fahrplan" nicht - aber die
    // Prognose ist UNBEDINGT (R.2) und füllt den zweiten Platz als eigener Bereich.
    expect(
      [...container.querySelectorAll('.vp-anlagenav .vp-nav-lbl')].map((n) => n.textContent),
    ).toEqual(['Cockpit', 'Prognose', 'Verlauf', 'Steuerung', 'Anlage']);
    // Und die früheren Einzel-Einträge sind Reiter geworden, keine Nav-Zeilen.
    expect(container.querySelector('.vp-anlagenav')?.textContent).not.toContain('Messwerte');
    expect(screen.queryByRole('button', { name: /Live-Daten/ })).toBeNull();
  });

  it('trägt die Anwendungs-Ansichten als REITER, nicht als Nav-Gruppe', () => {
    // Ein DV-Park: Fahrplan/Marktpreise/Prognose kommen aus dem Modus. Sie
    // stehen im Bereich, nicht in einer farbigen Gruppe daneben.
    const { container } = renderShell({ sidebar: anlageSidebar(MARKT) });
    const nav = container.querySelector('.vp-anlagenav') as HTMLElement;
    expect(nav.textContent).not.toContain('Anwendung · ');
    expect([...nav.querySelectorAll('.vp-nav-lbl')].map((n) => n.textContent)).toEqual([
      'Cockpit',
      'Fahrplan',
      'Verlauf',
      'Steuerung',
      'Anlage',
    ]);
  });

  it('hat KEINEN „Mehr ▾"-Auslöser und kein Blatt mehr', () => {
    const { container } = renderShell();
    expect(container.querySelector('.vp-more-btn')).toBeNull();
    expect(container.querySelector('.vp-sheet')).toBeNull();
  });

  it('carries the active-mode count as the Steuerung badge', () => {
    renderShell();
    // Sidebar count + bottom-bar badge both read the same number.
    expect(screen.getAllByText('3').length).toBe(2);
  });

  const WARN_HEALTH = {
    state: 'warnung' as const,
    label: 'Warnung',
    detail: 'Gerät: meldet sich nicht',
    findings: [
      { state: 'warn' as const, text: 'Gerät: meldet sich nicht' },
      { state: 'off' as const, text: 'Steuerung: noch nicht freigegeben' },
    ],
  };

  it('renders the health badge with its state and names the worst finding', () => {
    const { container } = renderShell({ health: WARN_HEALTH });
    const badge = container.querySelector('.vp-topbar .vp-healthbadge');
    expect(badge).not.toBeNull();
    expect(badge?.className).toContain('state-warnung');
    expect(badge?.getAttribute('title')).toBe('Gerät: meldet sich nicht');
    expect(badge?.textContent).toContain('Warnung');
  });

  it('shows the CAUSE as visible text, not only in a hover title', () => {
    const { container } = renderShell({ health: WARN_HEALTH });
    const cause = container.querySelector('.vp-topbar .vp-healthbadge-cause');
    // The cause must be real text in the DOM - a `title=` alone is invisible
    // on touch and undiscoverable everywhere else.
    expect(cause?.textContent).toBe('Gerät: meldet sich nicht');
  });

  it('is a real, keyboard-reachable control with a cause-carrying accessible name', () => {
    renderShell({ health: WARN_HEALTH });
    // The name starts with the visible text (label, cause) in the same order
    // (WCAG 2.5.3) and appends the context "Zustand der Anlage" at the end.
    const badge = screen.getByRole('button', {
      name: /Warnung – Gerät: meldet sich nicht\. Zustand der Anlage/,
    });
    expect(badge.tagName).toBe('BUTTON');
    expect(badge.getAttribute('aria-expanded')).toBe('false');
  });

  it('one click opens a popover listing EVERY finding, and drills into the Anlage', () => {
    const onOpenSub = vi.fn();
    renderShell({ health: WARN_HEALTH, onOpenSub });
    fireEvent.click(screen.getByRole('button', { name: /Zustand der Anlage/ }));
    const pop = screen.getByRole('dialog', { name: 'Zustand der Anlage' });
    expect(pop.textContent).toContain('Gerät: meldet sich nicht');
    expect(pop.textContent).toContain('Steuerung: noch nicht freigegeben');
    // The drill target: the plant's own Zustand card on its cockpit.
    fireEvent.click(screen.getByRole('button', { name: /Zur Anlage/ }));
    expect(onOpenSub).toHaveBeenCalledWith(null);
    expect(screen.queryByRole('dialog', { name: 'Zustand der Anlage' })).toBeNull();
  });

  it('a healthy plant opens an honest "nichts zu melden" popover', () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: /Zustand der Anlage/ }));
    expect(screen.getByRole('dialog', { name: 'Zustand der Anlage' }).textContent).toContain(
      'nichts zu melden',
    );
  });

  it('renders no health badge when the state is not known yet', () => {
    const { container } = renderShell({ health: null });
    expect(container.querySelector('.vp-healthbadge')).toBeNull();
  });

  it('„Alles in Ordnung" trägt den grünen Zustand - GENAU EINMAL, in der Kopfzeile', () => {
    const { container } = renderShell();
    const badge = container.querySelector('.vp-topbar .vp-healthbadge');
    expect(badge?.className).toContain('state-ok');
    expect(badge?.textContent).toContain('Alles in Ordnung');
    // Der Punkt hängt an genau dem Zustand, den das Stylesheet einfärbt.
    expect(badge?.querySelector('.vp-health-dot')).not.toBeNull();
    // E3: die Anlagen-Karte der Seitenleiste ist entfallen - der Zustand steht
    // nur noch im Pfad, sonst wären es zwei Orte für dieselbe Aussage.
    expect(container.querySelectorAll('.vp-healthbadge')).toHaveLength(1);
    expect(container.querySelector('.vp-anlagenav-health')).toBeNull();
    // Eine Warnung behält ihre eigene Farbe - der grüne Zustand darf sie nicht
    // vereinnahmen.
    const warn = renderShell({ health: WARN_HEALTH }).container.querySelector(
      '.vp-topbar .vp-healthbadge',
    );
    expect(warn?.className).toContain('state-warnung');
    expect(warn?.className).not.toContain('state-ok');
  });

  it('zeigt einem Einzel-Anlagen-Kunden Namen + Zustand, aber keinen Umschalter', () => {
    const { container } = renderShell();
    // E3: keine Picker-Karte in der Seitenleiste mehr.
    expect(container.querySelector('.vp-anlagenav-label')).toBeNull();
    expect(container.querySelector('.vp-topbar .here')?.textContent).toBe('Hof Lindenberg');
    expect(container.querySelector('.vp-topbar .vp-healthbadge')?.textContent).toContain(
      'Alles in Ordnung',
    );
    // Eine Anlage, keine Flotte: es gibt nichts zu wechseln, also auch keinen
    // Wechsler - ein Knopf, der nichts bewirken kann, wird nicht angeboten.
    expect(screen.queryByRole('combobox', { name: 'Anlage wechseln' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Anlage wählen' })).toBeNull();
  });

  it('der Umschalter wohnt im PFAD - und die erste Zeile führt zurück auf die Flotte', () => {
    const onSelectSite = vi.fn();
    const onOpenFleet = vi.fn();
    const { container } = renderShell({
      sites: [
        { id: 's-1', name: 'Hof Lindenberg' },
        { id: 's-2', name: 'Halle Nord' },
      ],
      onSelectSite,
      onOpenFleet,
    });
    // E3: die Picker-KARTE der Seitenleiste ist entfallen, es gibt genau EINEN
    // Umschalter - den im Pfad der Kopfzeile.
    expect(screen.queryByRole('combobox', { name: 'Anlage wählen' })).toBeNull();
    const pfad = container.querySelector('.vp-topbar-anlage') as HTMLElement;
    fireEvent.click(within(pfad).getByRole('combobox', { name: 'Anlage wechseln' }));
    fireEvent.click(screen.getByRole('option', { name: /Halle Nord/ }));
    expect(onSelectSite).toHaveBeenCalledWith('s-2');
  });

  it('der PFAD nennt die Flotten-Ebene und führt zurück', () => {
    const onOpenFleet = vi.fn();
    const { container } = renderShell({ onOpenFleet, sites: [{ id: 's-1', name: 'Hof Lindenberg' }] });
    const up = container.querySelector('.vp-crumb-up') as HTMLElement;
    // Ohne eigene Angabe trägt er den Vorgabe-Namen der Flotten-Ebene.
    expect(up.textContent).toBe('Portfolio');
    fireEvent.click(up);
    expect(onOpenFleet).toHaveBeenCalledTimes(1);
  });

  it('nennt die Flotten-Ebene beim WORT des Kunden (fleetLabel)', () => {
    const { container } = render(
      <AppShell
        {...baseProps}
        showAddAnlage={false}
        onAddAnlage={vi.fn()}
        fleetLabel="Meine Anlagen"
        anlage={{ ...anlage, onOpenFleet: vi.fn() }}
      >
        <div>content</div>
      </AppShell>,
    );
    expect(container.querySelector('.vp-crumb-up')?.textContent).toBe('Meine Anlagen');
  });

  it('zeigt ohne Flotten-Ebene NUR den Anlagen-Namen', () => {
    const { container } = renderShell();
    expect(container.querySelector('.vp-crumb-up')).toBeNull();
    expect(container.querySelector('.vp-topbar .here')?.textContent).toBe('Hof Lindenberg');
  });

  it('opens an area on click', () => {
    const onOpenSub = vi.fn();
    renderShell({ onOpenSub });
    fireEvent.click(screen.getAllByRole('button', { name: /Steuerung/ })[0]);
    expect(onOpenSub).toHaveBeenCalledWith('steuerung');
  });

  /**
   * E4 · die Telefon-Leiste: die FÜNF Bereiche, kein „Mehr", kein Blatt. Sie
   * heißt am Telefon wie in der Seitenleiste - derselbe Ort, dasselbe Wort.
   */
  it('belegt die Leiste mit den BEREICHEN der Anlage - ohne „Mehr"', () => {
    renderShell({ sidebar: anlageSidebar(MARKT) });
    const bar = screen.getByLabelText('Bereiche der Anlage Hof Lindenberg');
    expect([...bar.querySelectorAll('.lbl')].map((n) => n.textContent)).toEqual([
      'Cockpit',
      'Fahrplan',
      'Verlauf',
      'Steuerung',
      'Anlage',
    ]);
    expect(bar.textContent).not.toContain('Mehr');
    expect(bar.getAttribute('style')).toContain('--vp-bar-slots: 5');
    expect(screen.queryByRole('dialog', { name: 'Weitere Bereiche' })).toBeNull();
  });

  it('rückt nach, wo ein Bereich fehlt - die Prognose füllt den Platz (R.2)', () => {
    renderShell();
    const bar = screen.getByLabelText(/Bereiche der Anlage/);
    expect([...bar.querySelectorAll('.lbl')].map((n) => n.textContent)).toEqual([
      'Cockpit',
      'Prognose',
      'Verlauf',
      'Steuerung',
      'Anlage',
    ]);
    expect(bar.getAttribute('style')).toContain('--vp-bar-slots: 5');
  });

  it('die Leiste NAVIGIERT in ihren Bereich', () => {
    const onOpenSub = vi.fn();
    renderShell({ sidebar: anlageSidebar(MARKT), onOpenSub });
    const bar = screen.getByLabelText(/Bereiche der Anlage/);
    fireEvent.click(bar.querySelectorAll('.vp-bottombar-item')[1]);
    expect(onOpenSub).toHaveBeenCalledWith('fahrplan');
  });

  it('das Steuerungs-Abzeichen BLEIBT an der Steuerung - in Leiste und Seitenleiste', () => {
    const { container } = renderShell({ sidebar: anlageSidebar(MARKT, 2) });
    const bar = screen.getByLabelText(/Bereiche der Anlage/);
    const steuerung = [...bar.querySelectorAll('.vp-bottombar-item')].find((n) =>
      n.textContent?.includes('Steuerung'),
    ) as HTMLElement;
    expect(steuerung.querySelector('.vp-bottombar-badge')?.textContent).toBe('2');
    // Und derselbe Zähler steht in der Seitenleiste - eine Zahl, zwei Orte.
    expect(container.querySelector('.vp-anlagenav')?.textContent).toContain('2');
  });

  it('hat KEINEN Hamburger mehr - Leiste und Blatt tragen alles', () => {
    const { container } = renderShell();
    expect(container.querySelector('.vp-hamburger')).toBeNull();
    expect(container.querySelector('.vp-sidebar-close')).toBeNull();
    expect(container.querySelector('.vp-sidebar.mobile-open')).toBeNull();
  });

  it('macht den Anlagen-Namen in der Kopfzeile antippbar - und nur, wenn es etwas zu wechseln gibt', () => {
    const onSelectSite = vi.fn();
    const { container } = renderShell({
      sites: [
        { id: 's-1', name: 'Hof Lindenberg' },
        { id: 's-2', name: 'Halle Nord' },
      ],
      onSelectSite,
    });
    const block = container.querySelector('.vp-topbar-anlage') as HTMLElement;
    // Name + Zustands-Unterzeile leben in EINEM Block (am Telefon gestapelt).
    expect(block.querySelector('.here')?.textContent).toBe('Hof Lindenberg');
    expect(block.querySelector('.vp-healthbadge')).not.toBeNull();
    // Der Wechsler ist seit dem Picker-System eine unsichtbare Fläche über dem
    // ganzen Block, die das Sheet öffnet - kein natives Auswahlfeld mehr.
    fireEvent.click(within(block).getByRole('combobox', { name: 'Anlage wechseln' }));
    fireEvent.click(screen.getByRole('option', { name: /Halle Nord/ }));
    expect(onSelectSite).toHaveBeenCalledWith('s-2');

    // Ein Kunde mit genau EINER Anlage bekommt keinen Wechsler vorgegaukelt.
    cleanup();
    const single = renderShell();
    expect(
      single.container.querySelector('.vp-topbar-anlage .vp-tb-switch'),
    ).toBeNull();
  });

  it('⚠ versteckt den Telefon-Wechsler mit einem Spezifitäts-SCHRITT', () => {
    // Im Browser gemessen: `.vp-picker` setzt `display: flex` aus einem
    // komponenten-lokalen Stylesheet - bei gleicher Spezifität entschiede die
    // Bündel-Reihenfolge, und der Wechsler stand bei 1440 px in der Kopfzeile.
    const css = readFileSync(join(process.cwd(), 'src/shell/Shell.css'), 'utf8');
    expect(css).toContain('.vp-app .vp-tb-switchwrap,');
    expect(css).toMatch(/\.vp-app \.vp-tb-switchwrap \{\s*display: block;/);
  });

  /**
   * E4 · das Avatar-Menü ist der Wohnort von Hilfe · Abmelden — und am Telefon
   * zusätzlich der Plattform-Gruppe: die Seitenleiste rendert dort nicht, das
   * „Mehr"-Blatt gibt es nicht mehr, und einen Hamburger gab es schon vorher
   * nicht. Ohne dieses Menü käme ein Admin am Telefon nirgends hin.
   */
  it('trägt Hilfe, Einstellungen und Abmelden im Avatar-Menü', () => {
    renderShell();
    // Zu ist zu: kein Menü im DOM, bevor jemand es öffnet.
    expect(screen.queryByRole('menu', { name: 'Konto-Menü' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
    const menu = screen.getByRole('menu', { name: 'Konto-Menü' });
    expect(menu.textContent).toContain('Hilfe & Kontakt');
    expect(menu.textContent).toContain('Einstellungen');
    expect(menu.textContent).toContain('Abmelden');
  });

  // B8: ein Klick auf „Abmelden" räumt erst das Push-Abo dieses Geräts auf, bevor er abmeldet -
  // beides muss am Ende wirklich passieren, auch ohne Push-Unterstützung in jsdom.
  it('meldet nach einem Klick auf Abmelden tatsächlich ab', async () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Abmelden' }));

    await waitFor(() => expect(logout).toHaveBeenCalled());
  });

  /**
   * Einstellungen Scheibe 1 (Entscheid 1A): „Einstellungen" ersetzt „Meine
   * Benachrichtigungen" und „Als App auf dem Handy" - EIN Eintrag, der auf die
   * Seite navigiert statt ein Blatt zu öffnen.
   */
  it('„Einstellungen" navigiert auf die Seite - kein eigenes Blatt mehr', () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Einstellungen' }));
    expect(screen.queryByRole('menu', { name: 'Konto-Menü' })).toBeNull();
    // Innerhalb einer Anlage reist die Navigation über ihren eigenen Weg (wie „Benutzer" auch).
    expect(anlage.onOpenPage).toHaveBeenCalledWith('einstellungen');
  });

  it('lässt weder „Meine Benachrichtigungen" noch „Als App auf dem Handy" im Menü', () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
    expect(screen.queryByRole('menuitem', { name: 'Meine Benachrichtigungen' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Als App auf dem Handy' })).toBeNull();
  });

  /** Behebt M8: der Kopf des Avatar-Menüs nennt Name, Anmelde-E-Mail und Rolle auf JEDER Breite. */
  it('nennt Name, Anmelde-E-Mail und Rolle im Kopf des Avatar-Menüs (behebt M8)', () => {
    setSelbstauskunft(rechteSeed('JW').me);
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
    const menu = screen.getByRole('menu', { name: 'Konto-Menü' });
    expect(within(menu).getByText('Erika Kaiser')).toBeInTheDocument();
    expect(within(menu).getByText('erika@example.com')).toBeInTheDocument();
    expect(within(menu).getByText('Kundenadministrator')).toBeInTheDocument();
    setSelbstauskunft(null);
  });

  it('das Avatar-Menü schließt mit Escape', () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Konto-Menü' })).toBeNull();
  });

  it('the foot Hilfe entry navigates to the global handbook', () => {
    renderShell();
    // Der Fuß der Seitenleiste trägt ihn weiterhin (am Rechner), das
    // Avatar-Menü am Telefon - beide öffnen dieselbe Fläche.
    fireEvent.click(screen.getAllByRole('button', { name: /Hilfe & Kontakt/ })[0]);
    expect(baseProps.onNavigate).toHaveBeenCalledWith('hilfe');
  });

  it('renders no Anlage nav without an Anlage in scope', () => {
    const { container } = render(
      <AppShell {...baseProps} showAddAnlage={false} onAddAnlage={vi.fn()} anlage={null}>
        <div>content</div>
      </AppShell>,
    );
    expect(screen.queryByLabelText(/Bereiche der Anlage/)).toBeNull();
    expect(container.querySelector('.vp-anlagenav')).toBeNull();
    expect(container.querySelector('.vp-topbar-anlage')).toBeNull();
    expect(screen.queryByRole('button', { name: /Anlagen-Modell/ })).toBeNull();
  });
});

/**
 * E4 · die Flotten-Ebene hat KEINE Leiste: dort navigieren die Reiter der
 * Portfolio-Seite, eine zweite Leiste daneben wäre ein zweites Menü für
 * dieselbe Ebene.
 */
describe('AppShell: die Flotten-Ebene navigiert ohne Leiste', () => {
  const renderFleet = (over: Partial<React.ComponentProps<typeof AppShell>> = {}) =>
    render(
      <AppShell
        {...baseProps}
        page="uebersicht"
        showOverview
        counts={{ sites: 3, devices: 4 }}
        showAddAnlage={false}
        onAddAnlage={vi.fn()}
        anlage={null}
        {...over}
      >
        <div>content</div>
      </AppShell>,
    );

  it('rendert weder Leiste noch Blatt', () => {
    const { container } = renderFleet();
    expect(container.querySelector('.vp-bottombar')).toBeNull();
    expect(screen.queryByLabelText('Hauptbereiche')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Weitere Bereiche' })).toBeNull();
  });

  it('führt beim Betreiber mit dem Portfolio - unter SEINEM Namen', () => {
    const onNavigate = vi.fn();
    renderFleet({
      page: 'portfolio',
      showOverview: false,
      showPortfolio: true,
      fleetLabel: 'Portfolio',
      onNavigate,
    });
    const nav = screen.getByLabelText('Hauptnavigation');
    const eintraege = [...nav.querySelectorAll('.vp-nav-lbl')].map((n) => n.textContent);
    expect(eintraege[0]).toBe('Portfolio');
    // Die frühere Listen-Seite „Meine Anlagen" ist ersatzlos aufgegangen.
    expect(eintraege).not.toContain('Meine Anlage');
    expect(eintraege).not.toContain('Meine Anlagen');
    fireEvent.click(within(nav).getByRole('button', { name: 'Portfolio' }));
    expect(onNavigate).toHaveBeenCalledWith('portfolio');
  });

  it('nennt dieselbe Ebene beim Endkunden „Meine Anlagen"', () => {
    renderFleet({
      page: 'portfolio',
      showOverview: false,
      showPortfolio: true,
      fleetLabel: 'Meine Anlagen',
    });
    expect(within(screen.getByLabelText('Hauptnavigation')).getByRole('button', { name: 'Meine Anlagen' })).toBeInTheDocument();
    expect(navEintrag('Portfolio')).toBeNull();
  });

  it('trägt Hilfe und Abmelden auch hier im Avatar-Menü', () => {
    renderFleet();
    fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
    const menu = screen.getByRole('menu', { name: 'Konto-Menü' });
    expect(menu.textContent).toContain('Hilfe & Kontakt');
    expect(menu.textContent).toContain('Abmelden');
  });
});

/**
 * Admin-Umbau Stufe 1 „Ordnung": die Plattform-Gruppe ist nicht mehr eine
 * flache Liste aus elf Punkten, sondern die Landung plus vier benannte
 * Gruppen. Geprüft wird die ORDNUNG in der Schale - die Mengen-Invarianten
 * liegen in `nav.test.ts`.
 */
describe('AppShell: die drei Räume (Scheibe S1, Konzept vp-adminview-konzept-k1 §4.2)', () => {
  const adminProps = {
    ...baseProps,
    isAdmin: true,
    showOverview: true,
    showAddAnlage: false,
    onAddAnlage: vi.fn(),
  };

  it('rendert die drei Räume Plattform · Geräte · Benutzer, ungefaltet', () => {
    render(
      <AppShell {...adminProps}>
        <div>content</div>
      </AppShell>,
    );
    for (const label of ['Plattform', 'Geräte', 'Benutzer']) {
      expect(navEintrag(label)).not.toBeNull();
    }
  });

  it('behält jeden Raum bedienbar, mit dem Mandanten-Zähler am Raum "Benutzer"', () => {
    const onNavigate = vi.fn();
    render(
      <AppShell
        {...adminProps}
        onNavigate={onNavigate}
        tenants={[
          { id: 't-1', name: 'A', segment: 'CI', plan: 'basic', betriebsart: null, betriebsartEffective: 'endkunde' as const, createdAt: '2026-01-01T00:00:00Z' },
        ]}
      >
        <div>content</div>
      </AppShell>,
    );
    fireEvent.click(navEintrag('Geräte')!);
    expect(onNavigate).toHaveBeenCalledWith('geraete-registry');
    expect(navEintrag('Benutzer')!.textContent).toContain('1');
    fireEvent.click(navEintrag('Benutzer')!);
    expect(onNavigate).toHaveBeenCalledWith('mandanten');
    fireEvent.click(navEintrag('Plattform')!);
    expect(onNavigate).toHaveBeenCalledWith('plattform-uebersicht');
  });

  it('lässt "Plattform" auf seinem Reiter Katalog leuchten, "Geräte" auf Software/Werkstatt/Fernwartung (umgehängt)', () => {
    const { unmount: unmountKatalog } = render(
      <AppShell {...adminProps} page="katalog">
        <div>content</div>
      </AppShell>,
    );
    expect(navEintrag('Plattform')!.className).toContain('active');
    unmountKatalog();

    for (const page of ['edge-updates', 'werkstatt', 'fernwartung'] as const) {
      const { unmount } = render(
        <AppShell {...adminProps} page={page}>
          <div>content</div>
        </AppShell>,
      );
      expect(navEintrag('Geräte')!.className).toContain('active');
      unmount();
    }
  });

  it('bleibt mit gewähltem Mandanten unverändert sichtbar - kein Falten mehr', () => {
    render(
      <AppShell {...adminProps} tenantOverride="t-1">
        <div>content</div>
      </AppShell>,
    );
    expect(navEintrag('Benutzer')).not.toBeNull();
    expect(navEintrag('Geräte')).not.toBeNull();
    expect(navEintrag('Plattform')).not.toBeNull();
  });

  it('zeigt einem Kunden keinen einzigen Raum', () => {
    render(
      <AppShell {...baseProps} showAddAnlage={false} onAddAnlage={vi.fn()}>
        <div>content</div>
      </AppShell>,
    );
    expect(navEintrag('Plattform')).toBeNull();
    expect(navEintrag('Geräte')).toBeNull();
    expect(navEintrag('Benutzer')).toBeNull();
  });
});

describe('AppShell: die Telefon-Leiste je Ebene (UEMS AP-01 IP-7, E4 = A)', () => {
  const titel = 'Bereiche des Unternehmens Kunststoffwerk Ahrenberg GmbH';
  // Das Bild mit eingehängten Seiten (AP-04 IP-5, AP-13) — heute gäbe es für Ahrenberg keine Leiste.
  const kacheln = ebenenLeiste(
    { art: 'unternehmen' },
    { standorte: [werkAhrenberg(), werkLindach()], funktionen: ahrenbergFunktionen(), kennzahlen: ahrenbergKennzahlen() },
    () => ({
      uebersicht: pageRoute('portfolio'),
      standorte: pageRoute('portfolio-standorte'),
      messstellen: pageRoute('portfolio'),
      bezugsgroessen: pageRoute('portfolio-bezugsgroessen'),
      kennzahlen: pageRoute('portfolio'),
      berichte: pageRoute('portfolio'),
    }),
  );
  const ebenen: NonNullable<React.ComponentProps<typeof AppShell>['ebenen']> =
    { titel, kacheln, aktiv: 'uebersicht', onOpen: vi.fn() };

  const renderEbene = (over: Partial<typeof ebenen> | null = {}, anlage: React.ComponentProps<typeof AppShell>['anlage'] = null) =>
    render(
      <AppShell
        {...baseProps}
        page="portfolio"
        showPortfolio
        showAddAnlage={false}
        onAddAnlage={vi.fn()}
        anlage={anlage}
        ebenen={over == null ? null : { ...ebenen, ...over }}
      >
        <div>content</div>
      </AppShell>,
    );

  it('trägt die Kacheln der Ebene — am Unternehmen Gruppen; `--vp-bar-slots` folgt ihrer Zahl, die offene ist markiert', () => {
    renderEbene();
    const bar = screen.getByLabelText(titel);
    expect([...bar.querySelectorAll('.lbl')].map((n) => n.textContent)).toEqual(['Übersicht', 'Messen', 'Auswerten', 'Nachweisen']);
    expect(bar.getAttribute('style')).toContain('--vp-bar-slots: 4');
    expect(bar.querySelector('[aria-current="page"]')?.textContent).toBe('Übersicht');
    expect(bar.textContent).not.toMatch(/Steuer/);
  });

  it.each([
    ['standorte', 'Übersicht'],
    ['bezugsgroessen', 'Messen'],
    ['kennzahlen', 'Auswerten'],
    ['berichte', 'Nachweisen'],
  ] as const)('ein offener Bereich markiert die Kachel seiner Gruppe: %s → %s', (aktiv, kachel) => {
    renderEbene({ aktiv });
    const bar = screen.getByLabelText(titel);
    expect(bar.querySelector('[aria-current="page"]')?.textContent).toBe(kachel);
    expect(bar.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('eine Kachel navigiert auf die Seite des ersten Bereichs ihrer Gruppe', () => {
    const onOpen = vi.fn();
    renderEbene({ onOpen });
    fireEvent.click(within(screen.getByLabelText(titel)).getByRole('button', { name: 'Messen' }));
    expect(onOpen).toHaveBeenCalledWith(pageRoute('portfolio'));
    fireEvent.click(within(screen.getByLabelText(titel)).getByRole('button', { name: 'Übersicht' }));
    expect(onOpen).toHaveBeenLastCalledWith(pageRoute('portfolio'));
  });

  it('am Standort: jeder Bereich eine Kachel, „Anschlüsse“ statt „Netzanschlüsse“, kein Umbruch-Pflaster', () => {
    const lm = { standorte: [werkAhrenberg(), werkLindach()], funktionen: ahrenbergFunktionen(), kennzahlen: ahrenbergKennzahlen() };
    const standort = ebenenLeiste({ art: 'standort', standortId: werkAhrenberg().id }, lm);
    renderEbene({ kacheln: standort, aktiv: 'netzanschluesse', titel: 'Bereiche des Standorts Werk Ahrenberg' });
    const bar = screen.getByLabelText('Bereiche des Standorts Werk Ahrenberg');
    expect([...bar.querySelectorAll('.lbl')].map((n) => n.textContent)).toEqual(['Übersicht', 'Aufbau', 'Gebäude', 'Messstellen', 'Anschlüsse']);
    expect(bar.getAttribute('style')).toContain('--vp-bar-slots: 5');
    const aktiv = within(bar).getByRole('button', { name: 'Anschlüsse' });
    expect(aktiv.className).toBe('vp-bottombar-item active');
    expect(aktiv.getAttribute('aria-current')).toBe('page');
  });

  it('ohne Kacheln — unter drei Bereichen mit Seite — gibt es keine Leiste, wie heute', () => {
    const { container, unmount } = renderEbene({ kacheln: [] });
    expect(container.querySelector('.vp-bottombar')).toBeNull();
    unmount();
    const ohne = renderEbene(null);
    expect(ohne.container.querySelector('.vp-bottombar')).toBeNull();
  });

  it('in einer Anlage gilt IHRE Leiste — die Ebene ändert daran nichts', () => {
    renderEbene({}, {
      siteId: 's-1',
      siteName: 'Hof Lindenberg',
      sites: [{ id: 's-1', name: 'Hof Lindenberg' }],
      onSelectSite: vi.fn(),
      sidebar: anlageSidebar(null, 3),
      activeKey: 'steuerung',
      onOpenSub: vi.fn(),
      onOpenPage: vi.fn(),
      onOpenFleet: null,
      health: null,
    });
    expect(screen.queryByLabelText(titel)).toBeNull();
    const bar = screen.getByLabelText('Bereiche der Anlage Hof Lindenberg');
    expect([...bar.querySelectorAll('.lbl')].map((n) => n.textContent)).toEqual([
      'Cockpit',
      'Prognose',
      'Verlauf',
      'Steuerung',
      'Anlage',
    ]);
    expect(bar.getAttribute('style')).toContain('--vp-bar-slots: 5');
    expect(bar.querySelector('[aria-current="page"]')?.textContent).toContain('Steuerung');
  });
});


describe('AppShell: die Seitenleiste je Ebene (Konzept „Navigation aus einem Guss“, N1/N2/N4)', () => {
  const lm = {
    standorte: [werkAhrenberg(), werkLindach()],
    funktionen: ahrenbergFunktionen(),
    kennzahlen: ahrenbergKennzahlen(),
    bewertung: true,
    verbesserung: true,
    energiemanagement: true,
  };
  const gruppen = ebenenLeiste({ art: 'unternehmen' }, lm);
  const nav = () => screen.getByLabelText('Hauptnavigation');
  const eintraege = () => [...nav().querySelectorAll('.vp-navitem')].map((n) => n.textContent);
  const zeige = (ebenen: React.ComponentProps<typeof AppShell>['ebenen'], anlage: React.ComponentProps<typeof AppShell>['anlage'] = null) =>
    render(
      <AppShell {...baseProps} page="portfolio" showPortfolio fleetLabel="Ahrenberg" showAddAnlage={false} onAddAnlage={vi.fn()} anlage={anlage} ebenen={ebenen}>
        <div>content</div>
      </AppShell>,
    );

  it('N1 · am Unternehmen stehen die fünf Gruppen links — dieselben wie in der Telefon-Leiste; der Eintrag der Flotte entfällt', () => {
    zeige({ titel: 'Bereiche', kacheln: gruppen, aktiv: 'kennzahlen', aktivKey: 'auswerten', onOpen: vi.fn() });
    expect(eintraege()).toEqual([
      'Übersicht',
      'Messen',
      'AuswertenWo geht die Energie hin, wird es besser?',
      'Verbessern',
      'Nachweisen',
    ]);
    expect(navEintrag('Ahrenberg')).toBeNull();
    const bar = screen.getByLabelText('Bereiche');
    expect([...bar.querySelectorAll('.lbl')].map((n) => n.textContent)).toEqual(['Übersicht', 'Messen', 'Auswerten', 'Verbessern', 'Nachweisen']);
  });

  it('N4 · die Frage steht als zweite Zeile nur beim offenen Eintrag; der Titel nennt sie immer', () => {
    zeige({ titel: 'Bereiche', kacheln: gruppen, aktiv: 'messstellen', aktivKey: 'messen', onOpen: vi.fn() });
    const messen = screen.getByTestId('seitenleiste-messen');
    expect(messen.getAttribute('aria-current')).toBe('page');
    expect(messen.querySelector('.vp-nav-frage')?.textContent).toBe('Wird alles erfasst?');
    expect(screen.getByTestId('seitenleiste-auswerten').querySelector('.vp-nav-frage')).toBeNull();
    expect(screen.getByTestId('seitenleiste-auswerten').getAttribute('title')).toBe('Auswerten – Wo geht die Energie hin, wird es besser?');
  });

  it('ein Eintrag navigiert auf sein Ziel — dieselbe Funktion wie die Kachel der Leiste', () => {
    const onOpen = vi.fn();
    zeige({ titel: 'Bereiche', kacheln: gruppen, aktiv: 'uebersicht', aktivKey: 'uebersicht', onOpen });
    fireEvent.click(screen.getByTestId('seitenleiste-nachweisen'));
    expect(onOpen).toHaveBeenCalledWith(gruppen.find((g) => g.key === 'nachweisen')!.ziel);
  });

  it('N2 · am Standort steht oben der Weg zum Unternehmen, darunter die Bereiche mit vollem Wort', () => {
    const hochZu = vi.fn();
    const standort = ebenenLeiste({ art: 'standort', standortId: werkAhrenberg().id }, lm);
    zeige({ titel: 'Bereiche des Standorts', kacheln: standort, aktiv: 'aufbau', aktivKey: 'aufbau', hoch: { wert: '__unternehmen__', label: 'Ahrenberg', onOpen: hochZu }, onOpen: vi.fn() });
    expect(eintraege()).toEqual(['Ahrenberg', 'Übersicht', 'Aufbau', 'Gebäude', 'Messstellen', 'Netzanschlüsse']);
    fireEvent.click(screen.getByTestId('seitenleiste-hoch'));
    expect(hochZu).toHaveBeenCalled();
    expect(screen.getByTestId('seitenleiste-hoch').getAttribute('title')).toBe('Zurück zu Ahrenberg');
  });

  it('N2 · in der Anlage ersetzt der Weg zu ihrem Standort den Eintrag der Flotte — ohne Ebene darüber kein Eintrag', () => {
    const anlage = {
      siteId: 's-1',
      siteName: 'Halle 1',
      sites: [{ id: 's-1', name: 'Halle 1' }],
      onSelectSite: vi.fn(),
      sidebar: anlageSidebar(null, 0),
      activeKey: 'cockpit',
      onOpenSub: vi.fn(),
      onOpenPage: vi.fn(),
      onOpenFleet: vi.fn(),
      health: null,
    };
    const { unmount } = zeige(null, { ...anlage, hoch: { wert: '__standort__', label: 'Werk Ahrenberg', onOpen: vi.fn() } });
    expect(eintraege()[0]).toBe('Werk Ahrenberg');
    expect(navEintrag('Ahrenberg')).toBeNull();
    unmount();
    zeige(null, { ...anlage, hoch: null });
    expect(screen.queryByTestId('seitenleiste-hoch')).toBeNull();
    expect(navEintrag('Ahrenberg')).toBeNull();
  });

  it('ohne Einträge der Ebene und ohne Weg nach oben bleibt der Eintrag der Flotte wie bisher', () => {
    zeige(null);
    expect(navEintrag('Ahrenberg')).not.toBeNull();
  });
});

describe('AP-03 IP-13 · Avatar-Menü Benutzer', () => {
  for (const [person, sichtbar] of [['JW', true], ['IK', true], ['CB', false], ['MD', false]] as const) {
    it(`Benutzer-Eintrag für ${person}: ${sichtbar}`, () => {
      setSelbstauskunft(rechteSeed(person).me);
      const onNavigate = vi.fn();
      render(<AppShell {...baseProps} onNavigate={onNavigate}><div>Inhalt</div></AppShell>);
      fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
      const eintrag = screen.queryByRole('menuitem', { name: 'Benutzer', exact: true });
      expect(!!eintrag).toBe(sichtbar);
      if (eintrag) { fireEvent.click(eintrag); expect(onNavigate).toHaveBeenCalledWith('kunden-benutzer'); }
      cleanup(); setSelbstauskunft(null);
    });
  }
});


describe('Anlage v1 §6.8 (Scheibe S7) · der Technik-Schalter im Avatar-Menü', () => {
  afterEach(() => { cleanup(); setSelbstauskunft(null); window.localStorage.clear(); });

  for (const [person, sichtbar] of [['JW', false], ['IK', false], ['PH', false], ['TB', true]] as const) {
    it(`Eintrag „Technik" für ${person}: ${sichtbar}`, () => {
      setSelbstauskunft(rechteSeed(person).me);
      render(<AppShell {...baseProps}><div>Inhalt</div></AppShell>);
      fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
      expect(!!screen.queryByRole('menuitemcheckbox', { name: /Technik/ })).toBe(sichtbar);
    });
  }

  it('ist aus beim ersten Besuch (default) und schaltet je Klick um, je Person getrennt', () => {
    setSelbstauskunft(rechteSeed('TB').me);
    render(<AppShell {...baseProps}><div>Inhalt</div></AppShell>);
    fireEvent.click(screen.getByRole('button', { name: /Konto-Menü/ }));
    const eintrag = screen.getByRole('menuitemcheckbox', { name: /Technik/ });
    expect(eintrag).toHaveAttribute('aria-checked', 'false');
    expect(eintrag).toHaveTextContent('AUS');
    fireEvent.click(eintrag);
    expect(eintrag).toHaveAttribute('aria-checked', 'true');
    expect(eintrag).toHaveTextContent('AN');
    // Eine andere Person am selben Browser hat ihren eigenen Schalter.
    expect(technikSchalterAn()).toBe(true);
  });
});

describe('IP-15: Kundenbereich-Wechsel des Partners', () => {
  it('bietet bei mehreren Bereichen nur gültige eigene an, ohne doppelte Einträge je Umfang', () => {
    const me = rechteSeed().me;
    const zukunft = new Date(Date.now() + 86400000).toISOString();
    setSelbstauskunft({ ...me, konto: 'partner', zugang: 'unterstuetzung', unternehmen_rechte: [],
      kundenbereiche: [
        { id: 'a', name: 'Werk Ahrenberg', umfang: 'ansehen', endet: zukunft },
        { id: 'a', name: 'Werk Ahrenberg', umfang: 'einrichten', endet: zukunft },
        { id: 'b', name: 'Werk Lindach', umfang: 'ansehen', endet: zukunft },
        { id: 'alt', name: 'Abgelaufener Kundenbereich', umfang: 'ansehen', endet: '2020-01-01T00:00:00Z' },
      ] });
    const wechsel = vi.fn();
    render(<AppShell {...baseProps} onTenantChange={wechsel}><div>Unveränderter Inhalt</div></AppShell>);
    fireEvent.click(screen.getByRole('combobox', { name: 'Kundenbereich' }));
    expect(screen.queryByRole('option', { name: 'Abgelaufener Kundenbereich' })).toBeNull();
    const optionen = screen.getAllByRole('option', { name: 'Werk Ahrenberg' });
    expect(optionen).toHaveLength(1); fireEvent.click(optionen[0]);
    expect(wechsel).toHaveBeenCalledWith('a'); expect(screen.getByText('Unveränderter Inhalt')).toBeVisible();
    setSelbstauskunft(null);
  });

  // Befund B15: mit genau EINEM gültigen Kundenbereich gibt es nichts zu wählen - die Schale
  // zeigt dann kein ungewähltes Feld „Kundenbereich wählen" mehr (`App.tsx` wählt ihn stattdessen
  // selbst, siehe `rollen.test.ts` `aktiveKundenbereiche`).
  it('zeigt die Wahl nicht, wenn nur EIN gültiger Kundenbereich übrig bleibt', () => {
    const me = rechteSeed().me;
    const zukunft = new Date(Date.now() + 86400000).toISOString();
    setSelbstauskunft({ ...me, konto: 'partner', zugang: 'unterstuetzung', unternehmen_rechte: [],
      kundenbereiche: [
        { id: 'a', name: 'Werk Ahrenberg', umfang: 'ansehen', endet: zukunft },
        { id: 'a', name: 'Werk Ahrenberg', umfang: 'einrichten', endet: zukunft },
        { id: 'alt', name: 'Abgelaufener Kundenbereich', umfang: 'ansehen', endet: '2020-01-01T00:00:00Z' },
      ] });
    render(<AppShell {...baseProps} onTenantChange={vi.fn()}><div>Unveränderter Inhalt</div></AppShell>);
    expect(screen.queryByRole('combobox', { name: 'Kundenbereich' })).toBeNull();
    setSelbstauskunft(null);
  });
});

describe('AppShell · Kontexthilfe am Telefon in der Kopfleiste (UX-Review V-03)', () => {
  it('führt die Hilfe zusätzlich als „?" in der Kopfleiste - mit zugänglichem Namen', () => {
    const { container } = render(
      <AppShell {...baseProps} helpArticle="fahrplan">
        <div>content</div>
      </AppShell>,
    );
    const oben = container.querySelector('header .vp-topbar-help a')!;
    expect(oben).not.toBeNull();
    expect(oben.textContent).toBe('Diese Ansicht verstehen');
    expect(oben.querySelector('.vp-visually-hidden')).not.toBeNull();
    // Die Zeile in <main> bleibt für breite Bildschirme; CSS wählt je Breite eine.
    expect(container.querySelector('main > .vp-context-help a')).not.toBeNull();
  });

  it('das Stylesheet zeigt am Telefon nur die Kopfleisten-Hilfe', () => {
    const css = readFileSync(join(process.cwd(), 'src/help/HelpLink.css'), 'utf8');
    const telefon = css.slice(css.indexOf('@media (max-width: 720px)'));
    expect(telefon).toMatch(/\.vp-topbar-help\s*\{\s*display:\s*inline-flex/);
    expect(telefon).toMatch(/\.vp-main > \.vp-context-help\s*\{\s*display:\s*none/);
  });

  it('ohne Hilfe-Artikel gibt es auch kein „?"', () => {
    const { container } = render(
      <AppShell {...baseProps}>
        <div>content</div>
      </AppShell>,
    );
    expect(container.querySelector('.vp-topbar-help')).toBeNull();
  });
});

describe('Seitenleiste: ein Titel nur, wo er mehr sagt als der sichtbare Text (Befund 02.11.2026)', () => {
  // Der `title` ist ein nativer Tooltip des Browsers: er steht am Zeiger, nicht
  // am Eintrag, und bleibt stehen, bis die Maus sich bewegt. Rücken die Einträge
  // unter dem ruhenden Zeiger nach (die Bereiche einer Anlage kommen erst mit
  // ihrer Oberfläche), hängt ein „Fahrplan" irgendwo über der Seite. Darum trägt
  // ein Eintrag seinen Namen nur dort als Titel, wo der Text NICHT zu sehen ist:
  // in der Symbolleiste am Tablet (721–1023 px). Was mehr sagt, bleibt überall.
  function fenster(rechner: boolean) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (q: string) => ({
        matches: q === DESKTOP_QUERY ? rechner : false,
        media: q,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
  afterEach(() => {
    cleanup();
    // @ts-expect-error - der Stub gehört dem einzelnen Test
    delete window.matchMedia;
  });

  const SPEICHER = anlageSurface({
    entities: [{ id: 'b', entityType: 'battery-hybrid', capabilities: { measure: [{ channel: 'soc_pct' }] } }],
    config: { plantKind: 'eigenverbrauch', tarifArt: 'dynamisch' },
  });
  const anlage = {
    siteId: 's-1',
    siteName: 'Pilsting / Herzogau',
    sites: [{ id: 's-1', name: 'Pilsting / Herzogau' }],
    onSelectSite: vi.fn(),
    sidebar: anlageSidebar(SPEICHER, 2, '2 Dinge brauchen Aufmerksamkeit'),
    activeKey: 'fahrplan',
    onOpenSub: vi.fn(),
    onOpenPage: vi.fn(),
    onOpenFleet: vi.fn(),
    hoch: { wert: 'flotte', label: 'Meine Anlagen', onOpen: vi.fn() },
    health: null,
  };
  /** Je Eintrag (nach seinem sichtbaren Namen) der Titel - null, wo keiner steht. */
  const titel = () =>
    Object.fromEntries(
      [...screen.getByLabelText('Hauptnavigation').querySelectorAll('.vp-navitem')].map((b) => [
        b.querySelector('.vp-nav-lbl')?.textContent?.trim(),
        b.getAttribute('title'),
      ]),
    );
  const renderAnlage = () =>
    render(
      <AppShell {...baseProps} showAddAnlage={false} onAddAnlage={vi.fn()} anlage={anlage}>
        <div>content</div>
      </AppShell>,
    );

  it('wiederholt auf dem Rechner nicht den sichtbaren Namen als Tooltip', () => {
    fenster(true);
    renderAnlage();
    const t = titel();
    expect(Object.keys(t)).toEqual(['Meine Anlagen', 'Cockpit', 'Fahrplan', 'Verlauf', 'Steuerung', 'Anlage']);
    expect(t.Cockpit).toBeNull();
    expect(t.Fahrplan).toBeNull();
    expect(t.Verlauf).toBeNull();
    expect(t.Anlage).toBeNull();
    // Was MEHR sagt als der Name, bleibt: der Satz zum Abzeichen, das „Zurück zu".
    expect(t.Steuerung).toBe('Steuerung — 2 Dinge brauchen Aufmerksamkeit');
    expect(t['Meine Anlagen']).toBe('Zurück zu Meine Anlagen');
    expect(screen.getByRole('button', { name: 'Hilfe & Kontakt' }).getAttribute('title')).toBeNull();
  });

  it('nennt in der Symbolleiste am Tablet den Namen - dort ist der Text versteckt', () => {
    fenster(false);
    renderAnlage();
    const t = titel();
    expect(t.Cockpit).toBe('Cockpit');
    expect(t.Fahrplan).toBe('Fahrplan');
    expect(t.Steuerung).toBe('Steuerung — 2 Dinge brauchen Aufmerksamkeit');
    expect(t['Meine Anlagen']).toBe('Zurück zu Meine Anlagen');
    expect(screen.getByRole('button', { name: 'Hilfe & Kontakt' }).getAttribute('title')).toBe('Hilfe & Kontakt');
  });

  it('gilt auch für die Flotten-Ebene und ihre Seiten', () => {
    fenster(true);
    render(
      <AppShell {...baseProps} page="portfolio" showPortfolio showAddAnlage={false} onAddAnlage={vi.fn()}>
        <div>content</div>
      </AppShell>,
    );
    expect(titel().Portfolio).toBeNull();
    cleanup();
    fenster(false);
    render(
      <AppShell {...baseProps} page="portfolio" showPortfolio showAddAnlage={false} onAddAnlage={vi.fn()}>
        <div>content</div>
      </AppShell>,
    );
    expect(titel().Portfolio).toBe('Portfolio');
  });
});

describe('AppShell: Sprung zum Inhalt vor Seitenleiste und Kopfzeile (WCAG 2.4.1)', () => {
  it('ist der erste fokussierbare Knoten der Schale und setzt den Fokus auf <main>, ohne die Adresse zu ändern', () => {
    window.location.hash = '#/fahrplan';
    const { container } = render(
      <AppShell {...baseProps}>
        <div>content</div>
      </AppShell>,
    );
    const app = container.querySelector('.vp-app')!;
    const sprung = app.firstElementChild as HTMLElement;
    expect(sprung).toBe(screen.getByRole('button', { name: 'Zum Inhalt springen' }));
    expect(sprung.className).toContain('vp-skip-link');
    const main = container.querySelector('main')!;
    expect(main.getAttribute('tabindex')).toBe('-1');
    fireEvent.click(sprung);
    expect(document.activeElement).toBe(main);
    // Jeder Hash ist eine Route - ein Anker hätte die Seite gewechselt.
    expect(window.location.hash).toBe('#/fahrplan');
  });
});
