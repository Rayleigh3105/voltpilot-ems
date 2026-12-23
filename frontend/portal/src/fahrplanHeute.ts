/**
 * Was das Cockpit vom Fahrplan im ersten Bild braucht: die Art eines Slots ({@link chargeKind}), die Slots von
 * heute ({@link todaySlots}) und den einen Satz der Karte „Fahrplan · heute“ ({@link planSentence}).
 *
 * Eigenes Modul (Bündel-Wächter `test/bundle-smoke.sh`): Rollup legt ein Modul nur als Ganzes in ein Stück. Über
 * `schedule.ts` lagen Diagramm-Reihen, Legende, Abregel-Band und die Hinweise der Fahrplan-Seite im Einstieg,
 * dazu `chartStyle.ts`, obwohl das Cockpit davon nichts zeichnet. `schedule.ts` reicht alles unverändert weiter.
 */

import { NBSP } from './format';

/** Matches the chart's "hält" deadband (0.05 kW) so tiny solver noise stays idle. */
export const SLOT_DEADBAND_KW = 0.05;

/**
 * How far the charge must exceed the slot's available PV before it counts as
 * grid-fed - forecast jitter and persisted rounding must not flicker a solar
 * charge cyan (the EEG solver binds charge == pv exactly on cloudy days).
 */
export const PV_SOURCE_DEADBAND_KW = 0.1;

export type ChargeKind = 'netzladen' | 'solarladen' | 'entladen' | 'ruhe';

/** What one plan slot does with the battery, energy-source-honest. */
export function chargeKind(
  batteryKw: number | null,
  gridKw: number | null,
  pvKw?: number | null,
  curtailKw?: number | null,
): ChargeKind {
  // Coerce defensively (API decimals arrive as JSON numbers, but the chart
  // code wraps every value in Number() - mirror that convention here).
  const batt = batteryKw == null ? null : Number(batteryKw);
  const grid = gridKw == null ? null : Number(gridKw);
  if (batt == null || Math.abs(batt) <= SLOT_DEADBAND_KW) return 'ruhe';
  if (batt < 0) return 'entladen';
  // Charging: grid energy can only flow INTO the battery while the slot
  // net-imports - an exporting slot's charge is covered by PV by definition.
  if (grid == null || grid <= SLOT_DEADBAND_KW) return 'solarladen';
  const pv = pvKw == null ? null : Number(pvKw);
  if (pv == null || !Number.isFinite(pv)) {
    // No PV data (pre-pvKw runs): the old, coarser import-based rule.
    return 'netzladen';
  }
  // PV-bus semantics (FK3): the battery may charge up to the PV actually
  // produced (pv minus planned curtailment) while the house imports its load
  // in parallel - only charge BEYOND that draws grid energy.
  const curtail = curtailKw == null ? 0 : Math.max(Number(curtailKw), 0);
  const available = Math.max(pv - curtail, 0);
  return batt > available + PV_SOURCE_DEADBAND_KW ? 'netzladen' : 'solarladen';
}

/** „12,3 ct/kWh“ (eine Nachkommastelle, geschütztes Leerzeichen); auch `schedule.ts` nutzt es. */
export function ctLabel(v: number): string {
  return `${v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}${NBSP}ct/kWh`;
}

/** The slot fields the idle-reason derivation reads (all optional: a plan from
 * a pre-why optimizer simply carries none of them). */
export interface IdleSlotLike {
  batteryKw: number | null;
  priceEurMwh?: number | null;
  slotRole?: string | null;
  slotFlags?: string[] | null;
  storedValueCtKwh?: number | null;
}

/**
 * Why an idle stretch of the plan is idle - taken from what the optimizer
 * RECORDED, never guessed.
 *
 * `null` means the reason was not computed (a plan from before the why-layer,
 * or a run whose explain pass failed). Callers must then say only that the
 * battery is idle and stop: the whole point of this function is that an
 * uncomputed cause stays absent instead of being invented.
 *
 * Background: the previous copy asserted "die Preisunterschiede lohnen kein
 * Laden und Entladen" as a blanket fallback that inspected no price at all.
 * That is what hid the flat-tariff freeze (scout vp-fahrplan-idle-n7) for as
 * long as it lasted - the plan was idle over a 20 ct spread and told its owner
 * the spread was too small. Had it named the real cause ("stored energy is
 * valued at 28.3 ct/kWh, above the 20 ct peak") it would have pointed straight
 * at the terminal value.
 */
export type IdleReason =
  | { kind: 'reserve'; driver: 'notstrom' | 'lastspitze' | null }
  | { kind: 'stored_value_above_peak'; storedCt: number; bestCt: number }
  | { kind: 'warten' };

export function idleReason(slots: IdleSlotLike[]): IdleReason | null {
  const idle = slots.filter(
    (s) => Math.abs(Number(s.batteryKw ?? 0)) < SLOT_DEADBAND_KW,
  );
  const roles = idle.map((s) => s.slotRole).filter((r): r is string => !!r);
  if (roles.length === 0) return null; // not computed - say nothing

  const counts = new Map<string, number>();
  for (const r of roles) counts.set(r, (counts.get(r) ?? 0) + 1);
  let dominant = roles[0];
  for (const [role, n] of counts) {
    if (n > (counts.get(dominant) ?? 0)) dominant = role;
  }

  const flagged = (flag: string) =>
    idle.some((s) => s.slotRole === dominant && (s.slotFlags ?? []).includes(flag));

  if (dominant === 'reserve_halten') {
    if (flagged('reserve_backup')) return { kind: 'reserve', driver: 'notstrom' };
    if (flagged('reserve_peak')) return { kind: 'reserve', driver: 'lastspitze' };
    return { kind: 'reserve', driver: null };
  }

  if (dominant === 'warten') {
    // The diagnostic that would have exposed the freeze: stored energy valued
    // above anything the window can pay for it. Compared on the SHOWN (0.1 ct)
    // precision so the sentence's "mehr als" is always literally true - equal
    // values are a tie, and a tie is honestly just "waiting".
    const stored = idle
      .map((s) => s.storedValueCtKwh)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const prices = slots
      .map((s) => s.priceEurMwh)
      .filter((v): v is number => v != null && Number.isFinite(v));
    if (stored.length > 0 && prices.length > 0) {
      const storedCt = round1(Math.max(...stored));
      const bestCt = round1(Math.max(...prices) / 10);
      if (storedCt > bestCt) {
        return { kind: 'stored_value_above_peak', storedCt, bestCt };
      }
    }
    return { kind: 'warten' };
  }

  // Any other role on an idle stretch (or a vocabulary we do not know yet):
  // no verified claim to make.
  return null;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** The slot fields the mini-preview derivations need. */
export interface PlanSlotLike {
  start: string;
  batteryKw: number | null;
  gridKw: number | null;
  /** PV forecast the slot planned with (kW); absent = pre-pvKw fallback. */
  pvKw?: number | null;
  /** Planned PV curtailment (kW held back, >= 0). */
  curtailKw?: number | null;
  /** Why-layer facts, used only to name the reason an all-idle day is idle
   * (absent on plans from before the explain layer). */
  priceEurMwh?: number | null;
  slotRole?: string | null;
  slotFlags?: string[] | null;
  storedValueCtKwh?: number | null;
}

/** The plan's slots that fall on the local calendar day of `now`. */
export function todaySlots<T extends { start: string }>(slots: T[], now: Date): T[] {
  // Über die Grenzen des Ortstages statt `toDateString` je Slot (gleiches Ergebnis, auch an der Zeitumstellung;
  // ein ungültiger Start fällt wie vorher heraus) - das Cockpit ruft das je Neu-Rendern für ~200 Slots (Performance-Runde vp-perf2-portal).
  const von = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const bis = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return slots.filter((s) => {
    const t = Date.parse(s.start);
    return t >= von && t < bis;
  });
}

/** Plant kind steering the discharge verb (mirrors api.ts PlantKind). */
export type PlanWordingKind = 'direktvermarktung' | 'eigenverbrauch';

interface PlanRun {
  dir: 'laden' | 'entladen';
  from: Date;
  to: Date;
  energy: number;
  gridEnergy: number;
  /**
   * Die NETTO-Netzenergie des Laufs in kWh, mit dem Vorzeichen des Fahrplans
   * (+ = Bezug, − = Einspeisung). Sie entscheidet, ob eine Entladung wirklich
   * VERKAUFT — siehe {@link netExports}.
   */
  gridNetEnergy: number;
  /** At least one discharge slot really exports / does not export. */
  hasExportSlot: boolean;
  hasNonExportSlot: boolean;
}

/**
 * Kilowattstunden-Totband der Netto-Netzbilanz eines Laufs. Unterhalb davon ist
 * der Netzanschluss ausgeglichen und es wird nichts verkauft; abgeleitet aus
 * dem kW-Totband des Hauses über eine Viertelstunde.
 */
const NET_EXPORT_DEADBAND_KWH = 0.05;

/**
 * Verkauft dieser Lauf wirklich? Nur, wenn er NETTO einspeist.
 *
 * **Der behobene Anzeige-Defekt (Herzogau 17.08.2026, Report
 * `vp-nacht-ruhe-warum-q8` §0):** Bei Direktvermarktung hieß JEDE Entladung
 * „verkaufen" — auch eine reine Lastdeckung. Die drei Nacht-Balken der Anlage
 * lagen weit UNTER dem Hausverbrauch, der Fahrplan plante in genau diesen
 * Slots also Netz-BEZUG; die Kopfzeile sagte trotzdem „nachts verkaufen".
 * Verkauft wird, was den Netzanschluss verlässt, nicht was die Batterie
 * verlässt — und das steht im geplanten `gridKw`, nicht im `batteryKw`.
 *
 * Ohne verwertbares `gridKw` (ältere Plan-Zeilen) bleibt die Netto-Bilanz 0,
 * der Lauf gilt also NICHT als Verkauf: lieber die vorsichtigere, immer wahre
 * Aussage „Verbrauch decken" als ein behaupteter Erlös.
 */
function netExports(run: PlanRun): boolean {
  return run.gridNetEnergy < -NET_EXPORT_DEADBAND_KWH;
}

/**
 * ONE plain-German sentence describing today's plan (the Anlagen-Seite's
 * Fahrplan preview, captain mockup: "Mittags laden, abends verkaufen
 * (17–20 Uhr)."): the dominant charge and discharge windows by energy, worded
 * by daypart. Direktvermarktung discharges to "verkaufen" only when the window
 * NET EXPORTS (else "den Verbrauch decken" — see {@link netExports}),
 * Eigenverbrauch to "nutzen"; a mostly grid-fed charge window says "günstig
 * laden". Null when
 * today has no plan slots; an all-idle day says the battery holds its charge.
 */
export function planSentence(
  slots: PlanSlotLike[],
  kind: PlanWordingKind,
  now: Date,
  slotMinutes = 15,
): string | null {
  const today = [...todaySlots(slots, now)].sort(
    (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime(),
  );
  if (today.length === 0) return null;

  const runs = planRuns(today, slotMinutes);
  const charge = dominantRun(runs, 'laden');
  const discharge = dominantRun(runs, 'entladen');
  // „verkaufen" nur, wenn der Lauf NETTO einspeist (siehe `netExports`) - eine
  // Entladung unterhalb des Hausverbrauchs deckt den Verbrauch, sie verkauft
  // nichts. Eigenverbrauch sagt unverändert „nutzen".
  const verb =
    kind === 'direktvermarktung'
      ? discharge?.hasExportSlot && discharge.hasNonExportSlot
        ? 'den Verbrauch decken und Überschuss verkaufen'
        : discharge && netExports(discharge)
          ? 'verkaufen'
          : 'den Verbrauch decken'
      : 'nutzen';

  if (charge && discharge) {
    const chargeWord = charge.gridEnergy > charge.energy / 2 ? 'günstig laden' : 'laden';
    return `${cap(daypart(midHour(charge)))} ${chargeWord}, ${daypart(midHour(discharge))} ${verb} (${hourRange(discharge)}).`;
  }
  if (charge) {
    const chargeWord = charge.gridEnergy > charge.energy / 2 ? 'günstig laden' : 'laden';
    return `${cap(daypart(midHour(charge)))} ${chargeWord} (${hourRange(charge)}).`;
  }
  if (discharge) {
    return `${cap(daypart(midHour(discharge)))} ${verb} (${hourRange(discharge)}).`;
  }
  // An all-idle day: name the reason the optimizer recorded, or state only the
  // observation when it recorded none (never a fabricated cause - the same
  // discipline as planInsightParts).
  const reason = idleReason(today);
  if (reason == null) return 'Der Speicher hält heute seine Ladung.';
  if (reason.kind === 'reserve') {
    return reason.driver === 'notstrom'
      ? 'Der Speicher hält seine Ladung heute als Notstrom-Reserve zurück.'
      : reason.driver === 'lastspitze'
        ? 'Der Speicher hält seine Ladung heute als Reserve für die Lastspitzenkappung zurück.'
        : 'Der Speicher hält seine Ladung heute als Reserve zurück.';
  }
  if (reason.kind === 'stored_value_above_peak') {
    return (
      `Der Speicher hält heute seine Ladung - sie ist mit ${ctLabel(reason.storedCt)} ` +
      `bewertet, mehr als der höchste Preis heute (${ctLabel(reason.bestCt)}).`
    );
  }
  // Beobachtend wie `idleParts` - ohne exportierten Treiber keine Ursache.
  return 'Der Speicher wartet heute - weder Laden noch Entladen ist eingeplant.';
}

/** Contiguous same-direction windows; gaps of up to 30 min idle are bridged. */
function planRuns(sorted: PlanSlotLike[], slotMinutes: number): PlanRun[] {
  const maxGapMs = (2 * slotMinutes + 1) * 60_000;
  const runs: PlanRun[] = [];
  let current: PlanRun | null = null;
  for (const s of sorted) {
    const k = chargeKind(s.batteryKw, s.gridKw, s.pvKw, s.curtailKw);
    if (k === 'ruhe') continue;
    const dir = k === 'entladen' ? 'entladen' : 'laden';
    const start = new Date(s.start);
    const end = new Date(start.getTime() + slotMinutes * 60_000);
    const kw = Math.abs(Number(s.batteryKw ?? 0));
    const energy = (kw * slotMinutes) / 60;
    // Netto-Netzenergie MIT Vorzeichen (+ Bezug / − Einspeisung). Ein Slot ohne
    // geplanten Netzwert zählt 0 - er behauptet weder Bezug noch Einspeisung.
    const gridKw = s.gridKw == null || !Number.isFinite(s.gridKw) ? 0 : Number(s.gridKw);
    const gridNet = (gridKw * slotMinutes) / 60;
    const gridKnown = s.gridKw != null && Number.isFinite(s.gridKw);
    const exports = dir === 'entladen' && gridKnown && gridKw < -0.05;
    const doesNotExport = dir === 'entladen' && gridKnown && gridKw >= -0.05;
    if (current && current.dir === dir && start.getTime() - current.to.getTime() <= maxGapMs) {
      current.to = end;
      current.energy += energy;
      current.gridNetEnergy += gridNet;
      current.hasExportSlot ||= exports;
      current.hasNonExportSlot ||= doesNotExport;
      if (k === 'netzladen') current.gridEnergy += energy;
    } else {
      current = {
        dir,
        from: start,
        to: end,
        energy,
        gridEnergy: k === 'netzladen' ? energy : 0,
        gridNetEnergy: gridNet,
        hasExportSlot: exports,
        hasNonExportSlot: doesNotExport,
      };
      runs.push(current);
    }
  }
  return runs;
}

function dominantRun(runs: PlanRun[], dir: PlanRun['dir']): PlanRun | null {
  return runs
    .filter((r) => r.dir === dir)
    .reduce<PlanRun | null>((best, r) => (best == null || r.energy > best.energy ? r : best), null);
}

function midHour(run: PlanRun): number {
  const mid = new Date((run.from.getTime() + run.to.getTime()) / 2);
  return mid.getHours() + mid.getMinutes() / 60;
}

/** German daypart of a local decimal hour. */
export function daypart(hour: number): string {
  if (hour < 5 || hour >= 23) return 'nachts';
  if (hour < 11) return 'morgens';
  if (hour < 15) return 'mittags';
  if (hour < 18) return 'nachmittags';
  return 'abends';
}

/** "17–20 Uhr": start hour floored, end hour ceiled to the full hour. */
function hourRange(run: PlanRun): string {
  const startH = run.from.getHours();
  const endH = run.to.getMinutes() > 0 ? run.to.getHours() + 1 : run.to.getHours();
  return `${startH}–${endH === 0 ? 24 : endH} Uhr`;
}

function cap(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}
