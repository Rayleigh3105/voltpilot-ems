import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { FahrplanSection } from './DataPages';
import type { ControlStatus, SchedulePlan, ScheduleSlot, Site, TelemetryPoint } from '../api';

/**
 * Das SEITENGERÜST der Fahrplan-Seite (Überblick 20.10.2026, Variante A):
 * Warnungen → das TAGESBILD mit der Status-Zeile (das Gerät spricht), der Uhr
 * (in jsdom ohne Breite immer die Uhr), den Kacheln und eingeklappt „Ihr Tag"
 * und „Gut zu wissen". Das Warum (Satz, Waage, Messwerte, alle Gründe) wohnt
 * im Blatt hinter der Status-Zeile. Das bisherige Diagramm öffnet sich nur als
 * Dialog „Alle Werte" - es steht nicht als zweites Bild auf der Seite. Die
 * Zustands-Vollständigkeit liegt in den reinen Modul-Tests; hier wird geprüft,
 * dass die Blöcke wirklich in dieser Ordnung stehen, dass die Seite keine
 * zweite Geldzahl gegen „ohne Speicher" nennt (E6) und dass ein Plan OHNE die
 * persistierten Warum-Fakten sauber zur bisherigen Seite degradiert (kein
 * Tagesbild, kein Film, kein erfundener Grund).
 */

vi.mock('../ScheduleChart', () => ({
  ScheduleChart: (p: { peakTargetKw?: number | null }) => <div data-testid="chart" data-ziel={p.peakTargetKw ?? ''} />,
}));

const controlStatus = vi.fn();
const weather = vi.fn();
const curtailmentStatus = vi.fn();
const schedule = vi.fn();
const telemetry = vi.fn();
const siteEarnings = vi.fn();
const tenantCockpitLayout = vi.fn();
const saveTenantCockpitLayout = vi.fn();

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      schedule: (...a: unknown[]) => schedule(...a),
      controlStatus: (...a: unknown[]) => controlStatus(...a),
      curtailmentStatus: (...a: unknown[]) => curtailmentStatus(...a),
      telemetry: (...a: unknown[]) => telemetry(...a),
      // Speicher-Ziel: die Zeile darüber liest die Eingriffe FAIL-SOFT; hier läuft keiner.
      siteInterventions: () => Promise.resolve({ automationPaused: false, pausedUntil: null, interventions: [] }),
      // Verbrauchssteuerung §14.11: the SHADOW empty document - the section
      // must render byte-identical without consumer slots.
      consumerSchedule: () =>
        Promise.resolve({ planId: null, generatedAt: null, slotMinutes: 15, entities: [] }),
      // Erklärbarkeit Stufe 2: die „Lage"-Zeile liest das Wetter FAIL-SOFT.
      weather: (...a: unknown[]) => weather(...a),
      // Tagesbild E6: „Was bringt es heute?" liest die Tages-Erlöse FAIL-SOFT.
      siteEarnings: (...a: unknown[]) => siteEarnings(...a),
      // Tagesbild E11: die „gesehen"-Marke der Einführung.
      tenantCockpitLayout: (...a: unknown[]) => tenantCockpitLayout(...a),
      saveTenantCockpitLayout: (...a: unknown[]) => saveTenantCockpitLayout(...a),
    },
  };
});

const SITE = { id: 's1', name: 'Sonnenhof', plantKind: 'eigenverbrauch' } as unknown as Site;

/** Klappt am Telefon einen Abschnitt auf („Ihr Tag", „Gut zu wissen"). */
function aufklappen(name: RegExp | string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

/** „jetzt" liegt im ersten Slot, wie bei einem echten MPC-Lauf. */
function slot(over: Partial<ScheduleSlot> & { start: string }): ScheduleSlot {
  return {
    batteryKw: -4.3,
    gridKw: 0,
    socPct: 78,
    priceEurMwh: 212,
    costEur: 0.1,
    baselineCostEur: 0.4,
    curtailKw: null,
    pvKw: null,
    loadKw: null,
    slotRole: 'eigenverbrauch',
    slotFlags: null,
    storedValueCtKwh: 21.5,
    gridValueCtKwh: null,
    peakPressureEurKw: null,
    importPriceCtKwh: 32.5,
    importPriceSource: 'preisblatt',
    ...over,
  } as ScheduleSlot;
}

function plan(over: Partial<SchedulePlan> = {}): SchedulePlan {
  // Auf dem 15-Minuten-Raster wie jeder echte Lauf: „jetzt" liegt im ersten
  // Slot, und kurz nach Mitternacht beginnt er HEUTE (ein Slot „vor fünf
  // Minuten" läge dann auf gestern, und das Tagesbild kennte kein Jetzt).
  const t0 = Math.floor(Date.now() / (15 * 60_000)) * 15 * 60_000;
  return {
    planId: 'p1',
    deviceId: 'dev-1',
    generatedAt: new Date(t0).toISOString(),
    slotMinutes: 15,
    savingsEur: 3.42,
    bankedValueEur: null,
    socStartPct: null,
    socEndPct: null,
    peakTargetKw: null,
    fallback14a: null,
    slots: Array.from({ length: 8 }, (_, i) =>
      slot({ start: new Date(t0 + i * 15 * 60_000).toISOString() }),
    ),
    ...over,
  };
}

/**
 * Was `api.schedule(id, 'day')` liefert: der GANZE Tag - vier schon gelaufene
 * Viertelstunden „Sonne speichern" vor dem jüngsten Lauf.
 */
function dayPlan(): SchedulePlan {
  const base = plan();
  const t0 = new Date(base.slots[0].start).getTime();
  const morgens = Array.from({ length: 4 }, (_, i) =>
    slot({
      start: new Date(t0 - (4 - i) * 15 * 60_000).toISOString(),
      slotRole: 'pv_speichern',
      batteryKw: 6,
    }),
  );
  return {
    ...base,
    // Die lauf-bezogenen Felder beschreiben EINEN Lauf - der Splice trägt sie
    // nicht (die api liefert sie in dieser Lesart null).
    planId: null,
    peakTargetKw: null,
    fallback14a: null,
    slots: [...morgens, ...base.slots],
  };
}

/**
 * Die Fälle mit `dayPlan()` laufen zur Tagesmitte: kurz nach Mitternacht
 * lägen seine gelaufenen Viertelstunden am Vortag und fehlten im Tagesbild.
 * Nur `Date` steht still - die Timer von `waitFor` bleiben echt.
 */
function zurTagesmitte() {
  zurStunde(12);
}

/**
 * Stellt nur `Date` auf die volle Stunde von heute; die Timer von `waitFor`
 * bleiben echt. Die Kachel „Heute Abend" gibt es nur, wenn der Plan über
 * 16 Uhr reicht (`ABEND_AB_MIN`) - ein Fall, der sie erwartet, darf darum
 * nicht an der Wanduhr des Testlaufs hängen.
 */
function zurStunde(stunde: number) {
  const t = new Date();
  t.setHours(stunde, 0, 0, 0);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(t);
}

const CONTROL: ControlStatus = {
  deviceId: 'dev-1',
  commandedKw: -6.1,
  confirmedKw: -6.1,
  allMatch: true,
  controlEnabled: true,
  certified: true,
  mismatchRoles: null,
  slotStart: null,
  checkedAt: new Date().toISOString(),
};

const POINTS: TelemetryPoint[] = [
  {
    ts: new Date().toISOString(),
    powerKw: 0,
    socPct: 78,
    pvPowerKw: 1,
    loadKw: 7.1,
    gridLimitKw: null,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  schedule.mockResolvedValue(plan());
  controlStatus.mockResolvedValue(CONTROL);
  // Ohne Abregel-Beleg (204) - die Fläche bleibt beim Plan-Wortlaut.
  curtailmentStatus.mockResolvedValue(null);
  telemetry.mockResolvedValue(POINTS);
  // Ohne Vorhersage (der Normalfall der übrigen Fälle) fehlt nur das
  // Himmels-Wort - die Seite bleibt sonst zeichengleich.
  weather.mockResolvedValue({ runAt: null, points: [] });
  // Ohne Tages-Erlöse (älteres Backend) entfällt nur „Was bringt es heute?".
  siteEarnings.mockRejectedValue(new Error('404'));
  tenantCockpitLayout.mockResolvedValue({ vorgabe: null, eigen: null });
  saveTenantCockpitLayout.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('FahrplanSection · das Seitengerüst', () => {
  it.each([
    [false, '190'],
    [true, ''],
  ])('nennt das Lastspitzen-Ziel nur ohne „Hochlastzeiten meiden“ (gewählt: %s; Auftrag: Hochlastzeit statt Lastspitze)', async (meidenAn, ziel) => {
    schedule.mockResolvedValue(plan({ peakTargetKw: 190 }));
    const { container } = render(<FahrplanSection site={SITE} meidenAn={meidenAn} />);
    await waitFor(() => expect(container.querySelector('.vp-uhr')).toBeTruthy());
    aufklappen('Gut zu wissen');
    expect(container.textContent?.includes('höchstens 190')).toBe(!meidenAn);
    fireEvent.click(screen.getByRole('button', { name: /Alle Werte im Diagramm/ }));
    expect(screen.getByTestId('chart').getAttribute('data-ziel')).toBe(ziel);
  });


  it('beantwortet „was macht meine Batterie gerade" ganz oben, dann Uhr, Kacheln und eingeklappt der Rest', async () => {
    // Um 17 Uhr reicht der Plan (zwei Stunden ab jetzt) in den Abend: die
    // Kachel „Heute Abend" steht. Vor 14:15 stünde sie nie (siehe unten,
    // „Mittags … keine Kacheln") - der Fall war darum vormittags rot.
    // Plan, Rücklesen und Messwerte entstehen erst nach dem Stellen der Uhr.
    zurStunde(17);
    schedule.mockResolvedValue(plan());
    controlStatus.mockResolvedValue({ ...CONTROL, checkedAt: new Date().toISOString() });
    telemetry.mockResolvedValue(POINTS.map((p) => ({ ...p, ts: new Date().toISOString() })));
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb .vp-tb-status')).toBeTruthy());
    expect(container.querySelector('.vp-kompakt')).toBeNull();
    const reihe = [...container.querySelectorAll('.vp-tb-status, .vp-uhr, .vp-antw, .vp-tb-zu')].map((b) => b.classList[0]);
    expect(reihe).toEqual(['vp-tb-status', 'vp-uhr', 'vp-antw', 'vp-tb-zu']);
    // Die Ausführung (Rücklesen) statt des Plan-Watts - und der Plan bleibt
    // sichtbar: die Nachführung steht als Gerätezeile mit dem Plan-Wert.
    await waitFor(() => expect(container.querySelector('.vp-tb-status')?.textContent).toMatch(/6,1/));
    expect(container.querySelector('.vp-tb-zustand')?.textContent).toMatch(/Gerät führt nach · Plan 4,3/);
    fireEvent.click(container.querySelector('.vp-tb-zustand') as HTMLElement);
    expect(screen.getByText(/Fahrplan sah/)).toBeInTheDocument();
    // Diese Anlage rechnet flach (§ 5.1): Lesehöhe b zeigt die Spanne der
    // Sonnen-Erzählung statt der λ-Waage (Konzept `vp-fahrplan-eigenverbrauch-konzept`).
    fireEvent.click(container.querySelector('button.vp-tb-status') as HTMLElement);
    expect(screen.getByRole('region', { name: 'Die Waage dieser Viertelstunde' }).textContent).toContain(
      'Kilowattstunde Sonnenstrom wert ist',
    );
    // Keine KPI-Reihe, KEINE Geldzahl gegen „ohne Speicher" (E6) und kein
    // Aufklapper „Mehr erklären" neben dem Tagesbild.
    expect(container.querySelector('.vp-kpis')).toBeNull();
    expect(screen.queryByRole('button', { name: /Mehr erklären/ })).toBeNull();
    expect(screen.queryByText(/Heute geplant:/)).toBeNull();
    expect(container.textContent).not.toContain('ohne Speicher');
  });

  it('zeigt das bisherige Diagramm nur als Dialog „Alle Werte" - mit den kWh-Summen', async () => {
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-uhr')).toBeTruthy());
    // Kein zweites Bild desselben Tages auf der Seite; das Diagramm entsteht
    // erst beim Öffnen (ECharts misst sonst 0 × 0).
    expect(screen.queryByTestId('chart')).toBeNull();
    expect(screen.queryByText(/geplantes Laden/)).toBeNull();
    aufklappen('Gut zu wissen');
    fireEvent.click(screen.getByRole('button', { name: /Alle Werte im Diagramm/ }));
    const dialog = screen.getByRole('dialog', { name: 'Alle Werte im Diagramm' });
    expect(within(dialog).getByTestId('chart')).toBeInTheDocument();
    expect(within(dialog).getByText(/geplantes Laden/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));
    expect(screen.queryByTestId('chart')).toBeNull();
  });

  it('degradiert ohne persistierte Warum-Fakten: kein Film, kein erfundener Grund', async () => {
    schedule.mockResolvedValue(
      plan({
        slots: plan().slots.map((s) => ({ ...s, slotRole: null, storedValueCtKwh: null })),
      }),
    );
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-kompakt')).toBeTruthy());
    expect(screen.queryByText(/32,5 ct\/kWh/)).toBeNull();
    // ...das Diagramm und die Euro-Lesart (in „Mehr erklären") bleiben.
    expect(screen.getByTestId('chart')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Mehr erklären/ }));
    expect(screen.getByText(/Heute geplant:/)).toBeInTheDocument();
    // In „Mehr erklären" steht kein Film.
    expect(container.querySelector('.vp-film')).toBeNull();
  });

  it('bleibt ohne Rücklesen ehrlich: „—" mit Grund statt einer erfundenen Zahl', async () => {
    controlStatus.mockResolvedValue(null);
    const { container } = render(<FahrplanSection site={SITE} />);
    // Keine Zahl der Ausführung - eine Gerätezeile sagt, warum.
    await waitFor(() => expect(container.querySelector('.vp-tb-zustand')).toBeTruthy());
    fireEvent.click(container.querySelector('.vp-tb-zustand') as HTMLElement);
    expect(container.querySelector('.vp-tb-zustand-detail')?.textContent).toMatch(/Rückmeldung/);
    expect(container.querySelector('.vp-tb-status')?.textContent).not.toMatch(/6,1/);
    expect(screen.queryByText(/6,1/)).toBeNull();
  });

  it('überlebt einen Ausfall der beiden Live-Abrufe (fail-soft)', async () => {
    controlStatus.mockRejectedValue(new Error('down'));
    curtailmentStatus.mockRejectedValue(new Error('down'));
    telemetry.mockRejectedValue(new Error('down'));
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb .vp-tb-status')).toBeTruthy());
    aufklappen('Gut zu wissen');
    fireEvent.click(screen.getByRole('button', { name: /Alle Werte im Diagramm/ }));
    expect(screen.getByText(/geplantes Laden/)).toBeInTheDocument();
  });
});

/**
 * Die Abregel-Wahrheit erreicht die Fläche (PR 3): der WARN-Konflikt bleibt
 * sichtbar (Status-Slot), der GRÜNE Ausführungs-Beleg der Stufe 3 wohnt ruhig
 * im „Warum & Messwerte"-Aufklapper des Helden.
 */
describe('FahrplanSection · die Abregel-Wahrheit erreicht die Fläche (PR 3)', () => {
  /** Der laufende Slot regelt ab, die Anlage speist messbar 16,6 kW ein. */
  function abregelnPlan(): SchedulePlan {
    const base = plan();
    return {
      ...base,
      slots: base.slots.map((s, i) =>
        i === 0 ? { ...s, slotRole: 'abregeln', batteryKw: 0, curtailKw: 12, priceEurMwh: -21 } : s,
      ),
    };
  }
  const EXPORTING: TelemetryPoint[] = [
    { ts: new Date().toISOString(), powerKw: -16.6, socPct: 78, pvPowerKw: 23.9, loadKw: 4.3, gridLimitKw: null },
  ];

  beforeEach(() => {
    schedule.mockResolvedValue(abregelnPlan());
    controlStatus.mockResolvedValue({ ...CONTROL, commandedKw: 0, confirmedKw: 0 });
    telemetry.mockResolvedValue(EXPORTING);
  });

  it('nennt ohne Block die zwei Möglichkeiten (Stufe 1 - älteres Backend/Edge)', async () => {
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-jetzt-conflict')).toBeTruthy());
    expect(container.querySelector('.vp-jetzt-conflict')!.textContent).toContain(
      'noch nicht freigegeben oder nicht bestätigt',
    );
    // K10: die Warnung steht GENAU EINMAL und ÜBER dem Tagesbild, nie in
    // einem Aufklapper.
    expect(container.querySelectorAll('.vp-jetzt-conflict')).toHaveLength(1);
    const reihe = [...container.querySelectorAll('.vp-jetzt-conflict, .vp-uhr')].map((e) =>
      e.classList.contains('vp-uhr') ? 'uhr' : 'warnung',
    );
    expect(reihe).toEqual(['warnung', 'uhr']);
  });

  it('nennt mit Block die ECHTE Ursache (Stufe 2 - die Pilsting-Lage)', async () => {
    curtailmentStatus.mockResolvedValue({
      deviceId: 'dev-1',
      units: 2,
      certifiedUnits: 0,
      controlEnabled: true,
      active: false,
      appliedCapKw: null,
      allMatch: null,
      possibleOverride: false,
      checkedAt: new Date().toISOString(),
    });
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() =>
      expect(container.querySelector('.vp-jetzt-conflict')?.textContent).toContain(
        '0 von 2 Wechselrichtern freigegeben',
      ),
    );
  });

  it('bestätigt mit Block die Ausführung im Aufklapper (Stufe 3) - und warnt dann nicht mehr', async () => {
    curtailmentStatus.mockResolvedValue({
      deviceId: 'dev-1',
      units: 2,
      certifiedUnits: 2,
      controlEnabled: true,
      active: true,
      appliedCapKw: 12.5,
      allMatch: true,
      possibleOverride: false,
      checkedAt: new Date().toISOString(),
    });
    const { container } = render(<FahrplanSection site={SITE} />);
    // Die Status-Zeile darf jetzt Gegenwart sagen - sie steht ganz oben.
    await waitFor(() => expect(container.querySelector('.vp-tb-status')?.textContent).toContain('Anlage pausiert die Einspeisung'));
    expect(container.querySelector('.vp-jetzt-conflict')).toBeNull();
    // Der grüne Ausführungs-Beleg wohnt ruhig bei den Messwerten im Warum-Blatt.
    // (Bewusst auf die BEGRENZUNG geprüft: „vom Wechselrichter bestätigt" sagt
    // auch die Rücklese-Zeile des Batterie-Sollwerts - die Zahl unterscheidet.)
    expect(document.body.textContent).not.toContain('Die Einspeisung ist auf 12,5');
    fireEvent.click(container.querySelector('button.vp-tb-status') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /Messwerte/ }));
    expect(document.body.textContent).toContain('Die Einspeisung ist auf 12,5');
  });
});

/**
 * Der Tages-Splice: die STATIONEN erzählen den GANZEN Tag - die gelaufenen
 * Phasen abgehakt und ehrlich als PLAN, nie als Ist. Sie stehen offen im
 * Tagesbild; fällt die neue Lesart aus, beginnt der Tag beim jüngsten Lauf.
 */
describe('FahrplanSection · die Stationen zeigen den ganzen Tag', () => {
  beforeEach(() => {
    zurTagesmitte();
    schedule.mockImplementation((_id: unknown, mode?: unknown) =>
      Promise.resolve(mode === 'day' ? dayPlan() : plan()),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holt den ganzen Tag und hakt die gelaufenen Phasen ab', async () => {
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb-zu')).toBeTruthy());
    aufklappen('Ihr Tag');
    await waitFor(() => expect(container.querySelectorAll('.vp-st-halt.is-vorbei')).toHaveLength(1));
    // Die laufende Station trägt „Jetzt", der Vormittag steht abgehakt davor.
    expect(container.querySelector('.vp-st-halt.is-jetzt .vp-st-jetzt')?.textContent).toBe('Jetzt');
    expect(container.querySelector('.vp-st-halt.is-vorbei')?.textContent).toContain('Sonne speichern');
    // Die zweite Lesart wurde wirklich angefragt - und die alte daneben auch.
    expect(schedule).toHaveBeenCalledWith('s1', 'day');
    expect(schedule).toHaveBeenCalledWith('s1');
  });

  it('sagt, dass die abgehakten Phasen der PLAN sind - und verweist auf die Messwerte', async () => {
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb-zu')).toBeTruthy());
    aufklappen('Ihr Tag');
    await waitFor(() => expect(container.querySelector('.vp-st-halt.is-vorbei')).toBeTruthy());
    const karte = container.querySelector('.vp-tb-zu-inhalt') as HTMLElement;
    // Ohne Verlauf (keine Ist-Spur) bleibt es beim Plan - und das steht da.
    expect(karte.textContent).toContain('Vergangene Phasen zeigen den Plan, der damals galt');
    expect(karte.querySelector('.vp-st-halt.is-vorbei .vp-st-soc')).toHaveAttribute('title', 'war geplant');
    expect(within(karte).getByRole('link', { name: /Messwerte/ })).toHaveAttribute(
      'href',
      '#/anlage/s1/messwerte',
    );
  });

  it('öffnet das Erklär-Panel einer VERGANGENEN Phase an ihrer Station', async () => {
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb-zu')).toBeTruthy());
    aufklappen('Ihr Tag');
    await waitFor(() => expect(container.querySelectorAll('.vp-st-halt.is-vorbei')).toHaveLength(1));
    const done = container.querySelector('.vp-st-halt.is-vorbei .vp-st-zeile') as HTMLElement;
    fireEvent.click(done);
    // Das Panel gehört zur GANZTAGES-Liste (sonst zeigte der Index in die
    // Slots des jüngsten Laufs und erklärte die falsche Phase). Es öffnet sich
    // im Blatt der Phase.
    const panel = screen.getByRole('dialog', { name: /^Sonne speichern ·/ }).querySelector('.vp-fw-panel');
    expect(panel).toBeTruthy();
    // Das Panel spricht das volle Vokabular (die Liste die Kurzform) - und es
    // beschreibt die VIER Vormittags-Viertelstunden, die nur in der
    // Ganztages-Liste stehen.
    expect(panel?.textContent).toContain('PV-Überschuss speichern');
    expect(panel?.textContent).toContain('4 Viertelstunden');
  });

  it('fällt ohne die neue Lesart exakt auf den Rest des Tages zurück', async () => {
    // Eine ältere api kennt `mode` nicht und antwortet mit 400.
    schedule.mockImplementation((_id: unknown, mode?: unknown) =>
      mode === 'day' ? Promise.reject(new Error('400')) : Promise.resolve(plan()),
    );
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb-zu')).toBeTruthy());
    aufklappen('Ihr Tag');
    expect(container.querySelectorAll('.vp-st-halt.is-vorbei')).toHaveLength(0);
    // Der Tag beginnt beim jüngsten Lauf, die laufende Station führt.
    expect(container.querySelector('.vp-st-halt')?.classList.contains('is-jetzt')).toBe(true);
    expect(container.querySelector('.vp-st-halt.is-jetzt .vp-st-jetzt')?.textContent).toBe('Jetzt');
    expect(container.querySelector('.vp-tb')).toBeTruthy();
  });

  it('nutzt den Splice nur, wenn er die Warum-Ebene vollständig trägt', async () => {
    // Ein Vormittags-Slot ohne Rolle (älterer Lauf) macht die Ganztages-Liste
    // unerklärbar - dann lieber die geprüfte Rest-des-Tages-Fassung als eine
    // halbe Erzählung.
    schedule.mockImplementation((_id: unknown, mode?: unknown) => {
      if (mode !== 'day') return Promise.resolve(plan());
      const d = dayPlan();
      return Promise.resolve({
        ...d,
        slots: d.slots.map((s, i) => (i === 0 ? { ...s, slotRole: null } : s)),
      });
    });
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb-zu')).toBeTruthy());
    aufklappen('Ihr Tag');
    expect(container.querySelectorAll('.vp-st-halt.is-vorbei')).toHaveLength(0);
    expect(container.querySelector('.vp-st-halt')?.classList.contains('is-jetzt')).toBe(true);
  });
});

/**
 * ERKLÄRBARKEIT STUFE 2 „Die Lage": Tages-Bogen und Morgen-Ausblick stehen im
 * Tagesbild unter „Gut zu wissen" (Zeilen „Der Tag" und „Morgen"), am Telefon
 * eingeklappt. Die Regel-Vollständigkeit liegt in `fahrplanLage.test.ts`;
 * hier wird geprüft, dass sie am richtigen Ort steht, ihre Fakten wirklich aus
 * dem geladenen Plan zieht und ohne sie ersatzlos verschwindet.
 */
describe('FahrplanSection · die Lage in „Gut zu wissen"', () => {
  const annahmen = () => document.querySelector('.vp-annahmen') as HTMLElement;
  /** Wartet auf das Tagesbild und klappt „Gut zu wissen" auf. */
  const oeffnen = async () => {
    await screen.findByRole('button', { name: 'Gut zu wissen' });
    aufklappen('Gut zu wissen');
  };
  const HEUTE = new Date();

  /** Ein GANZER heutiger Tag mit Mittagstal - Zeitzonen-unabhängig gebaut. */
  function talPlan(): SchedulePlan {
    const base = plan();
    const slots = [];
    for (let h = 0; h < 24; h++) {
      for (let q = 0; q < 4; q++) {
        const start = new Date(
          HEUTE.getFullYear(),
          HEUTE.getMonth(),
          HEUTE.getDate(),
          h,
          q * 15,
        );
        const mittags = h >= 11 && h < 16;
        const rand = (h >= 6 && h < 11) || (h >= 16 && h < 22);
        slots.push(
          slot({
            start: start.toISOString(),
            priceEurMwh: mittags ? 140 : rand ? 206 : 180,
            batteryKw: mittags ? 8 : rand ? -6 : 0,
          }),
        );
      }
    }
    return { ...base, slots };
  }

  /** Ein Lauf, der bis morgen Abend reicht - mit den Prognosen von morgen. */
  function mitMorgen(): SchedulePlan {
    const base = talPlan();
    const morgen = [];
    for (let h = 0; h < 21; h++) {
      for (let q = 0; q < 4; q++) {
        const start = new Date(
          HEUTE.getFullYear(),
          HEUTE.getMonth(),
          HEUTE.getDate() + 1,
          h,
          q * 15,
        );
        const tag = h >= 8 && h < 17;
        morgen.push(
          slot({ start: start.toISOString(), pvKw: tag ? 0.6 : 0, loadKw: 1, batteryKw: 0 }),
        );
      }
    }
    return { ...base, slots: [...base.slots, ...morgen] };
  }

  it('unterdrückt den Börsenpreis-Tagesbogen bei dieser Klasse (B1) und nennt stattdessen den sonnen-sicheren Horizont', async () => {
    // SITE rechnet flach (`importPriceCtKwh` konstant 32,5, kein Netzladen,
    // keine Direktvermarktung) - die Sonnen-Erzählung (§ 5.1), die den
    // Börsenpreis-Bogen „Der Tag" ersatzlos unterdrückt (§4.8, B1).
    schedule.mockResolvedValue(talPlan());
    const { container } = render(<FahrplanSection site={SITE} />);
    await oeffnen();
    aufklappen('Ihr Tag');
    await waitFor(() => expect(annahmen().textContent).toContain('ab etwa 13 Uhr auch für morgen'));
    expect(annahmen().textContent).not.toContain('Der Tag:');
    expect(annahmen().textContent).not.toContain('mittags am günstigsten');
    // Am Telefon (jsdom misst keine Breite): Uhr → Kacheln → Ihr Tag → Gut zu wissen.
    const reihe = [...container.querySelectorAll('.vp-uhr, .vp-antw, .vp-st, .vp-annahmen')].map((b) => b.classList[0]);
    expect(reihe).toEqual(['vp-uhr', 'vp-antw', 'vp-st', 'vp-annahmen']);
    // Keine zweite Lage-Zeile über dem Bild.
    expect(container.querySelector('.vp-lage')).toBeNull();
  });

  it('nennt den Morgen-Ausblick mit dem Wetter-Wort - und wie oft neu geplant wird', async () => {
    schedule.mockResolvedValue(mitMorgen());
    weather.mockResolvedValue({
      runAt: null,
      points: Array.from({ length: 12 }, (_, i) => ({
        ts: new Date(
          HEUTE.getFullYear(),
          HEUTE.getMonth(),
          HEUTE.getDate() + 1,
          7 + i,
        ).toISOString(),
        temperatureC: null,
        cloudCoverPct: 96,
        ghiWM2: null,
        dniWM2: null,
        dhiWM2: null,
        dniNormalWM2: null,
      })),
    });
    render(<FahrplanSection site={SITE} />);
    await oeffnen();
    await waitFor(() => expect(annahmen().textContent).toContain('Solar-Überschuss'));
    const morgen = [...annahmen().querySelectorAll('li')].find((li) => li.textContent?.startsWith('Morgen:'));
    expect(morgen?.textContent).toContain('kaum Sonne');
    // Dass der Plan alle 15 Minuten neu rechnet, steht in derselben Karte.
    expect(annahmen().textContent).toContain('alle 15 Minuten neu');
  });

  it('verschwindet ersatzlos, wenn der Lauf nichts Belegtes trägt', async () => {
    // Kein Preisbogen, keine Prognosen, und der Horizont reicht bis morgen -
    // also gibt es weder einen Bogen noch einen Ausblick noch den Horizont-Satz.
    const nackt = mitMorgen();
    schedule.mockResolvedValue({
      ...nackt,
      slots: nackt.slots.map((s) => ({ ...s, priceEurMwh: null, pvKw: null, loadKw: null })),
    });
    render(<FahrplanSection site={SITE} />);
    await oeffnen();
    await waitFor(() => expect(annahmen()).toBeTruthy());
    expect(annahmen().textContent).not.toContain('Der Tag:');
    expect(annahmen().textContent).not.toContain('Morgen:');
  });

  it('überlebt einen Ausfall des Wetter-Abrufs (fail-soft)', async () => {
    schedule.mockResolvedValue(talPlan());
    weather.mockRejectedValue(new Error('down'));
    render(<FahrplanSection site={SITE} />);
    await oeffnen();
    await waitFor(() => expect(annahmen().textContent).toContain('ab etwa 13 Uhr auch für morgen'));
    expect(annahmen().textContent).not.toContain('Wettervorhersage');
  });
});

describe('P7 · eine Anlage ohne Ladestand', () => {
  /**
   * Der Lauf, den der Optimierer für einen Deye im Spannungsmodus schreibt:
   * `socSource: 'unbekannt'`, lauter 0-kW-Balken, keine SoC-Bahn, keine
   * Baseline - also auch keine Ersparnis. Genau so kommt er aus der api.
   */
  function ohneLadestand(): SchedulePlan {
    const base = plan();
    return {
      ...base,
      socSource: 'unbekannt',
      savingsEur: null,
      slots: base.slots.map((s) => ({
        ...s,
        batteryKw: 0,
        socPct: null,
        baselineCostEur: null,
        slotRole: 'warten',
      })),
    };
  }

  it('nennt den Grund, statt die leeren Balken unerklärt zu lassen', async () => {
    schedule.mockResolvedValue(ohneLadestand());
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb')).toBeTruthy());
    expect(container.textContent).toContain('meldet derzeit keinen Ladestand');
    expect(container.textContent).toContain('weist für ihn auch keine Ersparnis aus');
  });

  it('weist KEINE Speicher-Ersparnis aus - und sagt nicht "kein Fahrplan"', async () => {
    schedule.mockResolvedValue(ohneLadestand());
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb')).toBeTruthy());
    // Keine Euro-Zahl: weder eine erfundene 0,00 € noch irgendeine andere.
    expect(container.querySelector('.vp-fp-euro')).toBeNull();
    // Und NICHT der Leer-Satz: es GIBT einen Fahrplan, er plant nur den
    // Speicher nicht - „kein Fahrplan" wäre hier die zweite Unwahrheit.
    expect(container.textContent).not.toContain('Für heute liegt noch kein Fahrplan vor');
  });

  it('lässt eine Anlage MIT Ladestand unverändert', async () => {
    schedule.mockResolvedValue(plan());
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-uhr')).toBeTruthy());
    expect(container.textContent).not.toContain('meldet derzeit keinen Ladestand');
    // Die Status-Zeile trägt den Ladestand (gemessen, die Telemetrie ist frisch).
    await waitFor(() => expect(container.querySelector('.vp-tb-status-unter')?.textContent).toMatch(/^78\u00a0%/));
  });

  it('liest einen Lauf VOR der Spalte wie gemessen, nie wie "kein Ladestand"', async () => {
    // socSource fehlt (älterer Lauf / ältere api) - die Seite darf ihm nicht
    // rückwirkend unterstellen, er habe ohne Ladestand geplant.
    schedule.mockResolvedValue({ ...plan(), socSource: undefined });
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb')).toBeTruthy());
    expect(container.textContent).not.toContain('meldet derzeit keinen Ladestand');
  });
});


/**
 * Konzept „Tagesuhr und Bildfahrplan" (Rückmeldung 25.09.2026: „zwei doppelte
 * Diagramme"): neben dem Tagesbild steht kein zweites Bild desselben Tages,
 * kein Film „Der ganze Tag", kein „Mehr erklären" und keine Vorteil-Karte
 * gegen „ohne Speicher" (E6). Die Geldzahl der Seite ist die Antwort „Was
 * bringt es heute?".
 */
describe('FahrplanSection · keine Karte wiederholt eine andere (E6, E9)', () => {
  it('zeigt neben dem Tagesbild weder Diagramm noch Film noch Aufklapper', async () => {
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb')).toBeTruthy());
    expect(screen.queryByText('Ihr Vorteil')).toBeNull();
    expect(container.querySelector('section.vp-fp-vorteil')).toBeNull();
    expect(screen.queryByTestId('chart')).toBeNull();
    expect(container.querySelector('.vp-film')).toBeNull();
    expect(screen.queryByText('Der ganze Tag')).toBeNull();
    expect(screen.queryByRole('button', { name: /Mehr erklären/ })).toBeNull();
    // Alles, was das Tagesbild zeigt, steht IN ihm - keine Karte daneben.
    expect(container.querySelectorAll('.vp-tb')).toHaveLength(1);
  });
});

/**
 * Das TAGESBILD auf der Seite (Konzept „Tagesuhr und Bildfahrplan"): es liest
 * dieselben Listen wie der Film, die Geld-Antwort kommt aus der Erlöse-Welt
 * (E6), und das Warum einer Viertelstunde öffnet dasselbe Erklär-Panel wie
 * bisher - aus dem JÜNGSTEN Lauf, wenn er die Viertelstunde trägt.
 */
describe('FahrplanSection · das Tagesbild', () => {
  it('beantwortet „Was bringt es heute?" mit der Steuerungs-Aussage des Tages (E6)', async () => {
    const heute = new Date();
    const morgen = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + 1);
    siteEarnings.mockResolvedValue({
      range: 'day',
      from: new Date(heute.getFullYear(), heute.getMonth(), heute.getDate()).toISOString(),
      to: morgen.toISOString(),
      savedEur: 1.25,
      savedSpeicherEur: 0.85,
      savedSteuerungEur: 0.4,
      steuerungSplitReason: null,
    });
    const { container } = render(<FahrplanSection site={SITE} />);
    const kachel = await screen.findByRole('button', { name: /Was bringt es heute\?/ });
    expect(kachel.textContent).toContain('0,40');
    // Der volle Satz steht nach dem Tipp darunter - mit Abzeichen und dem Weg zu den Erlösen.
    fireEvent.click(kachel);
    const detail = container.querySelector('.vp-antw-detail')!;
    expect(detail.textContent).toContain('Gemessen');
    expect(detail.textContent).toContain('demselben Speicher ohne smarte Steuerung');
    expect(screen.getByRole('link', { name: /Zu den Erlösen/ })).toHaveAttribute('href', '#/anlage/s1/erloese');
    expect(siteEarnings).toHaveBeenCalledWith('s1', 'day', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect(container.textContent).not.toContain('ohne Speicher gegenüber');
  });

  it('führt am laufenden Tag mit dem Plan des Tages - der Zwischenstand steht darunter', async () => {
    const heute = new Date();
    const morgen = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + 1);
    siteEarnings.mockResolvedValue({
      range: 'day',
      from: new Date(heute.getFullYear(), heute.getMonth(), heute.getDate()).toISOString(),
      to: morgen.toISOString(),
      savedEur: -0.2,
      savedSpeicherEur: -0.17,
      savedSteuerungEur: -0.03,
      steuerungSplitReason: null,
      steuerungPlannedEur: 6.39,
    });
    render(<FahrplanSection site={SITE} />);
    const kachel = await screen.findByRole('button', { name: /Was bringt es heute\?/ });
    expect(kachel.textContent).toMatch(/Heute geplant.*6,39/);
    fireEvent.click(kachel);
    expect(document.querySelector('.vp-antw-detail')?.textContent).toContain('Zwischenstand Steuerung');
  });

  it('lässt nur diese Antwort weg, wenn die Erlöse fehlen - auch bei einer api ohne die Methode', async () => {
    siteEarnings.mockImplementation(() => {
      throw new TypeError('api.siteEarnings is not a function');
    });
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb-status')).toBeTruthy());
    expect(screen.queryByRole('button', { name: /Was bringt es heute/ })).toBeNull();
  });

  it('öffnet das Warum der laufenden Viertelstunde aus dem jüngsten Lauf', async () => {
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('button.vp-tb-status')).toBeTruthy());
    fireEvent.click(container.querySelector('button.vp-tb-status') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /Alle Gründe/ }));
    const panel = screen.getByRole('dialog', { name: 'Erklärung der Viertelstunde' });
    // Der Lauf-Satz der laufenden Viertelstunde: 32,5 ct Bezug gegen 21,5 ct
    // gespeicherten Wert - dieselbe Aussage wie das bisherige Slot-Panel.
    expect(panel.textContent).toContain('32,5');
    // Das Blatt trägt das eine Schließen (das Panel liegt flach darin).
    const blatt = screen.getByRole('dialog', { name: /^Warum: / });
    fireEvent.click(blatt.querySelector('.dhead button') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Erklärung der Viertelstunde' })).toBeNull());
  });

  it('nennt in den Stationen keine Phasen-Beträge gegen „ohne Speicher" (E6)', async () => {
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb-zu')).toBeTruthy());
    aufklappen('Ihr Tag');
    await waitFor(() => expect(container.querySelector('.vp-st')).toBeTruthy());
    expect(container.querySelector('.vp-st')?.textContent).not.toMatch(/€/);
    fireEvent.click(container.querySelector('.vp-st-zeile') as HTMLElement);
    const panel = document.querySelector('[role="dialog"] .vp-fw-panel');
    expect(panel).toBeTruthy();
    expect(panel?.textContent).not.toContain('Beitrag dieser Phase');
  });

  it('zeigt die Stationen des Tages im Tagesbild, unter der Uhr', async () => {
    zurTagesmitte();
    schedule.mockImplementation((_id: unknown, mode?: unknown) =>
      Promise.resolve(mode === 'day' ? dayPlan() : plan()),
    );
    const { container } = render(<FahrplanSection site={SITE} />);
    await waitFor(() => expect(container.querySelector('.vp-tb-zu')).toBeTruthy());
    aufklappen('Ihr Tag');
    await waitFor(() => expect(container.querySelectorAll('.vp-st-halt.is-vorbei')).toHaveLength(1));
    // Mittags reicht der Plan noch nicht bis zum Abend und es gibt keine
    // Erlöse - dann gibt es keine Kacheln, und „Ihr Tag" folgt der Uhr.
    const reihe = [...container.querySelectorAll('.vp-uhr, .vp-antw, .vp-st')].map((e) => e.classList[0]);
    expect(reihe).toEqual(['vp-uhr', 'vp-st']);
    expect(container.querySelector('.vp-tb')?.contains(container.querySelector('.vp-st'))).toBe(true);
  });
});

/**
 * Der TAGESSCHALTER (Konzept „Tagesuhr und Bildfahrplan", E2 = A; Wunsch vom
 * 25.09.2026 „gestern anschauen und morgen wie beim Prototyp"): gestern ist
 * der Tages-Splice des Vortags (`mode=day&date=`), morgen der jüngste Lauf ab
 * Mitternacht. Nur heute spricht das Gerät; gestern nennt, was der ganze Tag
 * gebracht hat, morgen keine Geldzahl.
 */
describe('FahrplanSection · der Tagesschalter (E2 = A)', () => {
  const lokal = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const heute0 = () => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  };
  const vortag0 = () => {
    const h = heute0();
    return new Date(h.getFullYear(), h.getMonth(), h.getDate() - 1);
  };
  const folgetag0 = () => {
    const h = heute0();
    return new Date(h.getFullYear(), h.getMonth(), h.getDate() + 1);
  };
  /** Ein ganzer Tag ab `tag0`: Warten, mittags Sonne speichern, abends Verbrauch decken. */
  function ganzerTag(tag0: Date): ScheduleSlot[] {
    const rollen: [string, number][] = [
      ['warten', 40],
      ['pv_speichern', 20],
      ['warten', 12],
      ['eigenverbrauch', 20],
      ['warten', 4],
    ];
    const out: ScheduleSlot[] = [];
    for (const [rolle, n] of rollen) {
      for (let k = 0; k < n; k++) {
        out.push(
          slot({
            start: new Date(tag0.getTime() + out.length * 15 * 60_000).toISOString(),
            slotRole: rolle,
            batteryKw: rolle === 'pv_speichern' ? 3 : rolle === 'eigenverbrauch' ? -2 : 0,
          }),
        );
      }
    }
    return out;
  }
  /** Der jüngste Lauf, strikt auf heute beschnitten - morgen ist noch nicht geplant. */
  const nurHeute = () => {
    const p = plan();
    return { ...p, slots: p.slots.filter((s) => lokal(new Date(s.start)) === lokal(heute0())) };
  };
  const GELD_GESTERN = {
    range: 'day',
    from: vortag0().toISOString(),
    to: heute0().toISOString(),
    savedEur: 2.1,
    savedSpeicherEur: 1.4,
    savedSteuerungEur: 0.7,
    steuerungSplitReason: null,
  };

  it('steht über dem Tagesbild - der Seitenkopf ist unsichtbar wie bei Preise und Wetter', async () => {
    schedule.mockImplementation(() => Promise.resolve(nurHeute()));
    render(<FahrplanSection site={SITE} />);
    const schalter = await screen.findByRole('tablist', { name: 'Tag' });
    const reiter = within(schalter).getAllByRole('tab');
    expect(reiter.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^Gestern/),
      expect.stringMatching(/^Heute/),
      expect.stringMatching(/^Morgen(ab ca\. 13 Uhr|noch kein Plan)$/),
    ]);
    expect(reiter[1]).toHaveAttribute('aria-selected', 'true');
    // Die Überschrift bleibt für Screenreader und Dokumentstruktur.
    const h1 = screen.getByRole('heading', { level: 1, name: 'Fahrplan' });
    expect(h1).toHaveClass('vp-sr-only');
  });

  it('zeigt gestern den Plan, wie er galt - und was der ganze Tag gebracht hat', async () => {
    const gesternIso = lokal(vortag0());
    schedule.mockImplementation((_id: unknown, mode?: unknown, date?: unknown) =>
      Promise.resolve(
        date === gesternIso
          ? { ...plan(), planId: null, slots: ganzerTag(vortag0()) }
          : mode === 'day'
            ? dayPlan()
            : plan(),
      ),
    );
    siteEarnings.mockImplementation((_id: unknown, _r: unknown, at: unknown) =>
      at === gesternIso ? Promise.resolve(GELD_GESTERN) : Promise.reject(new Error('404')),
    );
    const { container } = render(<FahrplanSection site={SITE} />);
    fireEvent.click(await screen.findByRole('tab', { name: /^Gestern/ }));
    await waitFor(() => expect(container.querySelector('.vp-tb-tagsatz')?.textContent).toMatch(/^Gestern:/));
    expect(schedule).toHaveBeenCalledWith('s1', 'day', gesternIso);
    expect(siteEarnings).toHaveBeenCalledWith('s1', 'day', gesternIso);
    const antworten = screen.getByRole('list', { name: 'Antworten zum Fahrplan' });
    await waitFor(() => expect(within(antworten).getByRole('button', { name: /Was hat es gebracht\?/ })).toBeInTheDocument());
    // „Hat er gereicht?" weiß nur die Messung - die Frage bleibt aus.
    expect(within(antworten).queryByRole('button', { name: /Reicht der Speicher/ })).toBeNull();
    // Ohne Jetzt zeigt die Uhr eine Tageshälfte und keinen Zeiger; das Gerät spricht nur über jetzt.
    expect(screen.getByRole('group', { name: /Die Uhr: Vormittag/ })).toBeInTheDocument();
    expect(container.querySelector('.vp-uhr-zeiger')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Nachmittag' }));
    expect(screen.getByRole('group', { name: /Die Uhr: Nachmittag/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Eingreifen/ })).toBeNull();
    expect(container.querySelector('.vp-tb-status')).toBeNull();
    // Gut zu wissen beschreibt den Plan von JETZT - nicht den von gestern.
    expect(screen.queryByRole('button', { name: 'Gut zu wissen' })).toBeNull();
    // Zurück auf heute: das Jetzt führt wieder.
    fireEvent.click(screen.getByRole('tab', { name: /^Heute/ }));
    await waitFor(() => expect(container.querySelector('.vp-tb-status')).toBeTruthy());
    expect(container.querySelector('.vp-uhr-zeiger')).toBeTruthy();
  });

  it('klassiert jeden Tag über seine EIGENEN Preise - gestern Preis-Erzählung, heute bleibt Sonne (Konzept vp-fahrplan-eigenverbrauch-konzept §5.3, Scheibe S5)', async () => {
    // Heute (und der jüngste Lauf): die Standard-Fixtur ist flach (32,5 ct
    // konstant) - sonne. Gestern bekommt einen Tag mit SCHWANKENDEM Bezugspreis
    // (ein dynamischer Tarif, der heute womöglich gar nicht mehr gilt) - preis.
    const gesternIso = lokal(vortag0());
    const schwankenderTag = Array.from({ length: 40 }, (_, i) =>
      slot({
        start: new Date(vortag0().getTime() + i * 15 * 60_000).toISOString(),
        slotRole: 'eigenverbrauch',
        importPriceCtKwh: i % 2 === 0 ? 20 : 40,
      }),
    );
    schedule.mockImplementation((_id: unknown, mode?: unknown, date?: unknown) =>
      Promise.resolve(
        date === gesternIso
          ? { ...plan(), planId: null, slots: schwankenderTag }
          : mode === 'day'
            ? dayPlan()
            : plan(),
      ),
    );
    siteEarnings.mockImplementation((_id: unknown, _r: unknown, at: unknown) =>
      at === gesternIso ? Promise.resolve(GELD_GESTERN) : Promise.reject(new Error('404')),
    );
    const { container } = render(<FahrplanSection site={SITE} />);
    // Die Uhr trägt denselben Phasen-Namen als eigenes Bogen-Element (role
    // "button") - die Station in „Ihr Tag"/„Der Tag …" ist deshalb nur über
    // ihre eigene Klasse eindeutig anzusprechen; heute trägt der Tages-Splice
    // (`dayPlan()`) zusätzlich eine frühere „Sonne speichern"-Phase, darum
    // gezielt die „Verbrauch decken"-Zeile suchen statt die erste Station.
    const stationKlicken = () => {
      const zeilen = [...container.querySelectorAll('.vp-st-zeile')];
      const ziel = zeilen.find((z) => z.textContent?.includes('Verbrauch decken'));
      fireEvent.click((ziel ?? zeilen[0]) as HTMLElement);
    };

    // Gestern: der Tag selbst schwankt - die Preis-Erzählung, auch wenn heute Sonne gilt.
    fireEvent.click(await screen.findByRole('tab', { name: /^Gestern/ }));
    await waitFor(() => expect(screen.getByRole('group', { name: /Die Uhr:/ })).toBeInTheDocument());
    aufklappen('Der Tag gestern');
    await waitFor(() => expect(container.querySelector('.vp-st-zeile')).toBeTruthy());
    stationKlicken();
    await waitFor(() => expect(screen.getByText(/vermeidet teuren Netzbezug/)).toBeInTheDocument());
    expect(screen.queryByText(/Sonnenstrom vom Tag/)).toBeNull();

    // Zurück auf heute: derselbe Phasentyp erzählt wieder die Sonne. „Ihr Tag"
    // steht schon offen (dasselbe Bauteil, derselbe Umschalt-Zustand).
    fireEvent.click(screen.getByRole('tab', { name: /^Heute/ }));
    await waitFor(() => expect(container.querySelector('.vp-st-zeile')).toBeTruthy());
    stationKlicken();
    await waitFor(() => expect(screen.getByText(/Sonnenstrom vom Tag/)).toBeInTheDocument());
  });

  it('bietet nach einem gescheiterten Abruf von gestern „Erneut versuchen"', async () => {
    const gesternIso = lokal(vortag0());
    let versuche = 0;
    schedule.mockImplementation((_id: unknown, mode?: unknown, date?: unknown) => {
      if (date === gesternIso) {
        versuche += 1;
        return versuche === 1
          ? Promise.reject(new Error('502'))
          : Promise.resolve({ ...plan(), planId: null, slots: ganzerTag(vortag0()) });
      }
      return Promise.resolve(mode === 'day' ? dayPlan() : plan());
    });
    const { container } = render(<FahrplanSection site={SITE} />);
    fireEvent.click(await screen.findByRole('tab', { name: /^Gestern/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(container.querySelector('.vp-tb-tagsatz')?.textContent).toMatch(/^Gestern:/));
    expect(versuche).toBe(2);
  });

  it('sagt morgen ohne Plan den Grund - mit Plan zeigt es ihn, ohne Geldzahl und ohne Gerät', async () => {
    schedule.mockImplementation(() => Promise.resolve(nurHeute()));
    const { container, unmount } = render(<FahrplanSection site={SITE} />);
    fireEvent.click(await screen.findByRole('tab', { name: /^Morgen/ }));
    expect(await screen.findByText('Für morgen gibt es noch keinen Plan')).toBeInTheDocument();
    expect(container.querySelector('.vp-tb')).toBeNull();
    unmount();

    // Der jüngste Lauf trägt den Folgetag, sobald dessen Preise da sind.
    schedule.mockImplementation((_id: unknown, mode?: unknown) =>
      Promise.resolve(
        mode === 'day' ? dayPlan() : { ...nurHeute(), slots: [...nurHeute().slots, ...ganzerTag(folgetag0())] },
      ),
    );
    siteEarnings.mockResolvedValue({ ...GELD_GESTERN, from: heute0().toISOString(), to: folgetag0().toISOString() });
    const zwei = render(<FahrplanSection site={SITE} />);
    const morgen = await screen.findByRole('tab', { name: /^Morgen/ });
    expect(morgen.textContent).not.toMatch(/13 Uhr|noch kein Plan/);
    fireEvent.click(morgen);
    await waitFor(() => expect(zwei.container.querySelector('.vp-tb-tagsatz')?.textContent).toMatch(/^Morgen:/));
    const antworten = screen.getByRole('list', { name: 'Antworten zum Fahrplan' });
    expect(within(antworten).getByRole('button', { name: /Reicht der Speicher morgen Abend\?/ })).toBeInTheDocument();
    expect(within(antworten).queryByRole('button', { name: /Was bringt es/ })).toBeNull();
    expect(zwei.container.querySelector('.vp-uhr-zeiger')).toBeNull();
    aufklappen('Der Tag morgen');
    expect(zwei.container.querySelector('.vp-tb-zu-inhalt')?.textContent).toContain(
      'rechnet den Plan bis dahin alle 15 Minuten neu',
    );
  });
});

/**
 * „Ihr Sonnenstrom heute" · die Wallbox-Hinweiszeile hängt am Ladepunkt der
 * Anlage (`ladepunktAnzahl` aus den Entities der Schale): mit Ladepunkt und
 * Überschuss steht sie, ohne Ladepunkt - und solange die Zahl unbekannt ist -
 * nie.
 */
describe('FahrplanSection · Wallbox-Hinweis in „Ihr Sonnenstrom heute"', () => {
  const HINWEIS = /ein Auto an der Wallbox könnte sie nutzen/;

  /** Ein ganzer Tag mit Überschuss: Sonne 6 kW, Haus 1 kW, Speicher still. */
  function ueberschussPlan(): SchedulePlan {
    const heute = new Date();
    const slots = [];
    for (let h = 0; h < 24; h++) {
      for (let q = 0; q < 4; q++) {
        slots.push(
          slot({
            start: new Date(heute.getFullYear(), heute.getMonth(), heute.getDate(), h, q * 15).toISOString(),
            pvKw: 6,
            loadKw: 1,
            batteryKw: 0,
          }),
        );
      }
    }
    return { ...plan(), slots };
  }

  async function zeigeSonnenstrom(ladepunktAnzahl: number | null) {
    schedule.mockResolvedValue(ueberschussPlan());
    const { container } = render(<FahrplanSection site={SITE} ladepunkte={ladepunktAnzahl} />);
    await screen.findByRole('button', { name: 'Ihr Sonnenstrom heute' });
    fireEvent.click(screen.getByRole('button', { name: 'Ihr Sonnenstrom heute' }));
    expect(container.textContent).toContain('Ihre Sonne:');
    return container;
  }

  it('nennt den Überschuss bei einer Anlage mit Ladepunkt', async () => {
    const container = await zeigeSonnenstrom(1);
    expect(container.textContent).toMatch(HINWEIS);
  });

  it('schweigt bei einer Anlage ohne Ladepunkt', async () => {
    const container = await zeigeSonnenstrom(0);
    expect(container.textContent).not.toMatch(HINWEIS);
  });

  it('schweigt, solange die Zahl der Ladepunkte unbekannt ist', async () => {
    const container = await zeigeSonnenstrom(null);
    expect(container.textContent).not.toMatch(HINWEIS);
  });
});
