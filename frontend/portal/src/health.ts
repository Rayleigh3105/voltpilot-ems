/**
 * Pure derivation of the Anlage-Seite Gesundheits-Checklist (desktop Zone C):
 * the "ist sie gesund?" answer as a compact list - Gerät online, Fahrplan
 * aktiv, Steuerung ok, Speicher verknüpft. Each item is a plain-German label
 * plus a state (ok/warn/off) and a short detail; the component only renders it.
 * No React, no internal vocabulary. Unit-tested in health.test.ts.
 */
import type { PlatformCertVerdict } from './api';
import type { ControlState } from './control';
import { AUFBAU_REITER } from './ebenenNav';
import { DIREKTVERMARKTUNG } from './glossarEinstieg';
import type { LageAnsage } from './lage';

export type HealthState = 'ok' | 'warn' | 'off';

export interface HealthItem {
  key: 'device' | 'plan' | 'control' | 'battery' | 'grenze' | 'direktvermarktung' | 'wallbox' | 'biogas';
  label: string;
  state: HealthState;
  detail: string;
  /** Nur `wallbox`: je Wallbox ein Befund - Kennung und Sprung auf ihre Seite. */
  id?: string;
  href?: string | null;
}

/** Eine nicht verbundene oder nicht gesteuerte Wallbox (`ladepunkte.wallboxBefunde`), mit dem Sprung auf ihre Seite. */
export interface WallboxBefundZeile {
  id: string;
  name: string;
  state: 'warn' | 'off';
  detail: string;
  href: string | null;
}

export interface HealthInput {
  deviceCount: number;
  onlineCount: number;
  waitingCount: number;
  /** The plan carries slots for today (the optimizer is actively planning). */
  hasPlanToday: boolean;
  /** Any plan at all exists for the site. */
  hasAnyPlan: boolean;
  /**
   * Konzept Anlagenarten S5 (AK-4 A): ist an dieser Anlage ein Fahrplan zu erwarten - die vorhandene Fähigkeit
   * `fahrplan` der Oberfläche (`surface.ts`: Speicher oder Marktvermarktung). `false` = keine Fahrplan-Zeile, denn
   * „noch keiner erstellt“ wäre an einem BHKW oder einer PV ohne Speicher kein Befund. Absent/`null` = unbekannt,
   * die Zeile bleibt wie bisher.
   */
  planErwartet?: boolean | null;
  /**
   * The control-strip state, or null when the site is not controllable / no
   * control signal exists (the item is then omitted).
   */
  controlState: ControlState | null;
  /**
   * WARUM die Steuerung aussteht, in einem Wort (Plattform-Register): das
   * Urteil des Modell-Registers. Absent/`null`/`unknown` = keine Aussage, die
   * Zeile bleibt beim allgemeinen „noch nicht freigegeben" - „unbekannt" darf
   * nie wie „Prüfstand nötig" klingen.
   */
  platformCertVerdict?: PlatformCertVerdict | null;
  /** A battery asset exists but has no controlling device (silent failure). */
  batteryWithoutDevice: boolean;
  /** A battery is linked to a controlling device (the plan reaches it). */
  batteryLinked: boolean;
  /**
   * Der belegte Satz `deviceLimitLine` (curtailment.ts): die Einspeisegrenze IM Wechselrichter liegt
   * unter der hinterlegten. Ein Befund mit Weg in die Einstellungen (Konzept b1, 20.10.2026) statt
   * eines dauernden Absatzes in der Steuerzeile. Absent/null = keine belegte Abweichung - dann gibt
   * es auch keine Zeile (nie „Einspeisegrenze: in Ordnung", das ist nicht gemessen).
   */
  geraeteGrenze?: string | null;
  /**
   * Direktvermarktung (Konzept vp-direktvermarktung-konzept d2 §7.3): der belegte Satz, WARUM der
   * Anschluss gestört ist ("luox erreicht die Anlage nicht · seit 12 Min."). Absent/null = kein
   * Anschluss oder er läuft - dann gibt es auch keine Zeile (Regel 6, §7.2: "Begrenzen ist Vertrag
   * und kein Fehler", nie eine Zeile fürs ruhige "luox begrenzt").
   */
  direktvermarktungGestoert?: string | null;
  /**
   * Die Lage der Anlage (`lage.ts`), solange etwas los ist. Sie ersetzt die Box-Zeile: „verbunden“ und „meldet sich
   * nicht“ stammen aus der letzten ANKUNFT von Messwerten, und die steht in jeder Aufholphase still.
   */
  lage?: LageAnsage | null;
  /** Je nicht verbundener oder nicht gesteuerter Wallbox ein Befund; absent = unbekannt, keine Zeile. */
  wallboxen?: WallboxBefundZeile[] | null;
}

/**
 * The checklist, in priority order. Items that would be dishonest are omitted:
 * the battery row appears only when there IS a battery (linked or unlinked),
 * and the control row only when a control signal exists. Warnings sort before
 * healthy so a problem is never buried.
 */
export function healthChecklist(input: HealthInput): HealthItem[] {
  const items: HealthItem[] = [];

  // 1 · Box verbunden. Der Ein-Box-Wortlaut bleibt als Bestandsschutz
  // zeichengleich; mehrere Boxen nennen die sichtbare n-von-m-Aussage.
  if (input.lage?.art === 'holt_auf') {
    items.push({ key: 'device', label: 'Gerät online', state: 'ok', detail: 'verbunden, liefert Werte nach' });
  } else if (input.lage) {
    items.push({ key: 'device', label: 'Anlage', state: 'warn', detail: input.lage.satz });
  } else if (input.deviceCount === 0) {
    items.push({ key: 'device', label: 'Gerät', state: 'off', detail: 'noch nicht verbunden' });
  } else {
    const stale = input.deviceCount - input.onlineCount - input.waitingCount;
    if (stale > 0) {
      items.push(input.deviceCount === 1
        ? { key: 'device', label: 'Gerät', state: 'warn', detail: 'meldet sich nicht' }
        : { key: 'device', label: 'Boxen', state: 'warn', detail: `${input.onlineCount} von ${input.deviceCount} Boxen verbunden` });
    } else if (input.waitingCount > 0) {
      items.push(input.deviceCount === 1
        ? { key: 'device', label: 'Gerät', state: 'warn', detail: 'wartet auf erste Daten' }
        : { key: 'device', label: 'Boxen', state: 'warn', detail: `${input.onlineCount} von ${input.deviceCount} Boxen verbunden` });
    } else {
      items.push({
        key: 'device',
        label: input.deviceCount === 1 ? 'Gerät online' : 'Boxen',
        state: 'ok',
        detail: input.deviceCount === 1 ? 'verbunden' : `${input.onlineCount} von ${input.deviceCount} Boxen verbunden`,
      });
    }
  }

  // 2 · Fahrplan aktiv - nur, wo ein Plan zu erwarten ist (S5, AK-4 A).
  if (input.planErwartet === false || input.lage?.art === 'stoerung_voltpilot' || input.lage?.art === 'keine_verbindung') {
    // keine Zeile: ohne Speicher und ohne Marktvermarktung plant VoltPilot keinen Fahrplan; und solange VoltPilot
    // selbst gestört oder nicht erreichbar ist, sagt ein fehlender Plan nichts über die Anlage
  } else if (input.hasPlanToday) {
    items.push({ key: 'plan', label: 'Fahrplan aktiv', state: 'ok', detail: 'für heute geplant' });
  } else if (input.hasAnyPlan) {
    items.push({ key: 'plan', label: 'Fahrplan', state: 'warn', detail: 'kein aktueller Plan' });
  } else {
    items.push({ key: 'plan', label: 'Fahrplan', state: 'off', detail: 'noch keiner erstellt' });
  }

  // 3 · Steuerung (only when a control signal exists).
  if (input.controlState) {
    items.push(controlItem(input.controlState, pendingDetail(input.platformCertVerdict)));
  }

  // 4 · Speicher verknüpft (only when a battery is present at all).
  if (input.batteryWithoutDevice) {
    items.push({ key: 'battery', label: 'Speicher', state: 'warn', detail: 'keinem Gerät zugeordnet' });
  } else if (input.batteryLinked) {
    items.push({ key: 'battery', label: 'Speicher verknüpft', state: 'ok', detail: 'wird gesteuert' });
  }

  // 5 · Einspeisegrenze im Gerät weicht ab (nur mit Beleg, wortgleich mit `deviceLimitLine`).
  if (input.geraeteGrenze) {
    items.push({ key: 'grenze', label: 'Einspeisegrenze', state: 'off', detail: input.geraeteGrenze });
  }

  // 6 · Direktvermarktung gestört (nur mit Beleg, §7.3 Stelle 5 "eine Zeile bei Störung" -
  // begrenzen/verbunden sind kein Befund und bekommen nie eine Zeile hier).
  if (input.direktvermarktungGestoert) {
    items.push({
      key: 'direktvermarktung', label: DIREKTVERMARKTUNG, state: 'warn',
      detail: input.direktvermarktungGestoert,
    });
  }

  // 7 · Wallboxen: je eine Zeile, die nicht verbunden oder nicht gesteuert ist (VOE-261).
  for (const w of input.wallboxen ?? []) {
    items.push({ key: 'wallbox', label: w.name, state: w.state, detail: w.detail, id: w.id, href: w.href });
  }

  // Warnings first so a problem is visible at the top of the list.
  const rank: Record<HealthState, number> = { warn: 0, off: 1, ok: 2 };
  return items.sort((a, b) => rank[a.state] - rank[b.state]);
}

// ---------------------------------------------------------------------------
// Die Zustand-Fläche des Cockpits (vp-cockpit-unten-ux-n3 PR 3, D5/D6)
// ---------------------------------------------------------------------------

/** Basiswort je Checklisten-Schlüssel (Aufzählung der grünen Zeile). */
const KEY_WORD: Record<HealthItem['key'], string> = {
  device: 'Gerät',
  plan: 'Fahrplan',
  control: 'Steuerung',
  battery: 'Speicher',
  grenze: 'Einspeisegrenze',
  direktvermarktung: DIREKTVERMARKTUNG,
  wallbox: 'Wallbox',
  biogas: 'Biogas',
};

/** „a, b und c" — die deutsche Aufzählung. */
function joinDe(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} und ${words[words.length - 1]}`;
}

/** Der Hebel je Befund: wohin ein Tipp führt (Unterseite der Anlage). */
export const ZUSTAND_LEVER: Record<
  HealthItem['key'],
  { sub: 'modell' | 'fahrplan' | 'steuerung' | 'technik' | 'direktvermarktung'; label: string }
> = {
  device: { sub: 'modell', label: AUFBAU_REITER },
  plan: { sub: 'fahrplan', label: 'Fahrplan' },
  control: { sub: 'steuerung', label: 'Steuerung' },
  battery: { sub: 'modell', label: 'Einstellungen' },
  // Die hinterlegte Einspeisegrenze steht in den Einstellungen der Anlage (`AnlageTechnik`).
  grenze: { sub: 'modell', label: 'Einstellungen' },
  direktvermarktung: { sub: 'direktvermarktung', label: DIREKTVERMARKTUNG },
  // Die Wallbox springt auf ihre eigene Seite (`ZustandFinding.href`); ohne Link bleibt Steuerung › Laden.
  wallbox: { sub: 'steuerung', label: 'Wallbox' },
  // Der offene Biogas-Befund springt in die Meldungen (`ZustandFinding.href`).
  biogas: { sub: 'steuerung', label: 'Details' },
};

/** Kopftitel der lauten Karte — wortgleich mit dem Popover des Abzeichens. */
export const ZUSTAND_TITLE = 'Zustand der Anlage';

export interface ZustandFinding {
  key: HealthItem['key'];
  /** Eindeutig je Zeile (mehrere Wallboxen teilen den Schlüssel `wallbox`). */
  id: string;
  /** Der Sprung auf die Seite des Befunds (Wallbox); `null` = der Hebel `lever`. */
  href: string | null;
  /** warn = laut (bernstein), off = ruhig (die Vier-Klassen-Lehre, D5). */
  state: Exclude<HealthState, 'ok'>;
  /** „Gerät: meldet sich nicht" — wortgleich mit den Badge-Befunden. */
  text: string;
  lever: { sub: 'modell' | 'fahrplan' | 'steuerung' | 'technik' | 'direktvermarktung'; label: string };
}

export interface ZustandView {
  /** ok = die eine ruhige Zeile; nachlieferung = dieselbe Zeile in Blau; befund = die laute Karte; meldung = ein offener Biogas-Befund des Servers in einer Zeile mit Link in die Meldungen. */
  state: 'ok' | 'nachlieferung' | 'befund' | 'meldung';
  /** Das fett gesetzte Wort am Anfang von {@link line}. */
  leadWord?: string;
  /** Grüner Fall: der EINE Satz — er zählt nur auf, was GEMESSEN wurde. */
  line: string | null;
  /** Befund-Fall: warn-zuerst (die healthChecklist-Sortierung bleibt). */
  findings: ZustandFinding[];
  /** „Steuerung und Speicher: in Ordnung." — die gesunden Reste, eine Zeile. */
  okSummary: string | null;
  /** Das Kopf-Wort der lauten Karte (Badge-Vokabular), sonst null. */
  toneWord: 'Warnung' | 'Hinweis' | null;
  /** `meldung`: wohin „Details“ springt (die Meldungen). */
  href?: string;
}

/**
 * Die Zustand-Fläche des Cockpits: **leise, wenn gesund — laut nur mit
 * Befund** (die Asymmetrie, die der vier-Häkchen-Karte fehlte). Im Grün-Fall
 * EINE Zeile, die ausschließlich die GEMESSENEN Bereiche aufzählt (die
 * Checkliste lässt unehrliche Zeilen weg — der Satz erbt das und behauptet
 * nie Gesundheit über Ungemessenes). Bei IRGENDEINEM Befund (warn UND off,
 * D5) explodiert die Fläche zur Karte: Befunde warn-zuerst, jede Zeile in
 * Kundendeutsch mit ihrem Hebel; `off` bleibt im ruhigen Ton — laut ist nur,
 * was kaputt ist. Die gesunden Reste kollabieren zu einer gedämpften Zeile.
 *
 * Leer (nichts gemessen) → null: eine Zustand-Fläche ohne einen einzigen
 * Fakt hätte nichts zu sagen.
 */
export function zustandView(items: HealthItem[], lage: LageAnsage | null = null): ZustandView | null {
  if (items.length === 0) return null;
  const findings = items.filter((i) => i.state !== 'ok');
  if (findings.length === 0 && lage?.art === 'holt_auf') {
    return {
      state: 'nachlieferung',
      leadWord: lage.wort,
      line: `${lage.wort} — Gerät ist verbunden.`,
      findings: [],
      okSummary: null,
      toneWord: null,
    };
  }
  if (findings.length === 0) {
    const boxen = items.find((i) => i.key === 'device' && i.label === 'Boxen');
    if (boxen) {
      const rest = items.filter((i) => i !== boxen);
      const restWords = joinDe(rest.map((i) => KEY_WORD[i.key]));
      const line = restWords
        ? `Alles in Ordnung — ${boxen.detail}; ${restWords} ${rest.length === 1 ? 'läuft' : 'arbeiten zusammen'}.`
        : `Alles in Ordnung — ${boxen.detail}.`;
      return { state: 'ok', line, findings: [], okSummary: null, toneWord: null };
    }
    const words = joinDe(items.map((i) => KEY_WORD[i.key]));
    const line =
      items.length === 1
        ? `Alles in Ordnung — ${words} läuft.`
        : `Alles in Ordnung — ${words} arbeiten zusammen.`;
    return { state: 'ok', line, findings: [], okSummary: null, toneWord: null };
  }
  // Ist ein offener Biogas-Befund das Einzige, was nicht stimmt, sagt die Statuskarte ihn in einer Zeile statt als Karte
  // „Zustand der Anlage“: „Dringend — Motor 1 steht seit 12:58.“
  const biogas = findings.length === 1 ? findings[0] : null;
  if (biogas && biogas.key === 'biogas' && biogas.href) {
    const wort = biogas.label;
    return { state: 'meldung', leadWord: wort, line: `${wort} — ${biogas.detail}`, findings: [], okSummary: null, toneWord: null, href: biogas.href };
  }
  const ok = items.filter((i) => i.state === 'ok');
  return {
    state: 'befund',
    line: null,
    findings: findings.map((i) => ({
      key: i.key,
      id: i.id ?? i.key,
      href: i.href ?? null,
      state: i.state as Exclude<HealthState, 'ok'>,
      // Die Lage ist schon ein ganzer Satz; „Gerät: Störung bei VoltPilot“ gäbe ihr die falsche Ursache.
      text: lage && i.key === 'device' ? i.detail : `${KEY_WORD[i.key]}: ${i.detail}`,
      lever: ZUSTAND_LEVER[i.key],
    })),
    okSummary: ok.length > 0 ? `${joinDe(ok.map((i) => KEY_WORD[i.key]))}: in Ordnung.` : null,
    toneWord: findings.some((f) => f.state === 'warn') ? 'Warnung' : 'Hinweis',
  };
}

// ---------------------------------------------------------------------------
// Portal v3 · M1 — the ONE aggregated plant state for the shell's top bar
// ---------------------------------------------------------------------------

/** The states of the shell health badge (concept tab 2); `nachlieferung` = die Lage holt auf (blau, kein Befund). */
export type HealthBadgeState = 'ok' | 'nachlieferung' | 'hinweis' | 'warnung';

/** One non-OK finding, named in plain German ("Gerät: meldet sich nicht"). */
export interface HealthFinding {
  state: Exclude<HealthState, 'ok'>;
  text: string;
}

export interface HealthBadge {
  state: HealthBadgeState;
  /** The badge word itself. */
  label: string;
  /** The WORST finding, named in plain German; null = nothing to report. */
  detail: string | null;
  /**
   * EVERY current non-OK finding, worst first (`detail` is `findings[0]`).
   * A warning must be able to name its cause AND let the customer see the
   * rest in one click, so the badge carries the whole list - not just the
   * worst one hidden in a hover title.
   */
  findings: HealthFinding[];
  /** Die Lage der Anlage spricht: ihr Wort IST die Ursache und steht auch am Telefon. */
  lage?: boolean;
}

/**
 * What the badge may know. Every fact is OPTIONAL and an ABSENT fact
 * contributes NOTHING — the shell composes the badge from data it already
 * holds (the "—" discipline: never invent a finding, and never claim health
 * about something that was not measured).
 */
export interface HealthBadgeInput {
  /** Device liveness of the Anlage; absent = unknown, no device finding. */
  devices?: { deviceCount: number; onlineCount: number; waitingCount: number } | null;
  /**
   * Plan presence; absent = unknown, no Fahrplan finding. `erwartet` wie `HealthInput.planErwartet` (S5):
   * `false` = an dieser Anlage gibt es keinen Fahrplan-Befund.
   */
  plan?: { hasPlanToday: boolean; hasAnyPlan: boolean; erwartet?: boolean | null } | null;
  /** The control-strip state; absent/null = no control finding. */
  controlState?: ControlState | null;
  /** Das Register-Urteil zum Modell; absent = keine Aussage. */
  platformCertVerdict?: PlatformCertVerdict | null;
  /** Battery link state; absent = unknown, no Speicher finding. */
  battery?: { withoutDevice: boolean; linked: boolean } | null;
  /**
   * v2 Soll/Ist drift (E1b): the device does not yet carry the current setup.
   * Absent/false = no finding — an un-migrated plant can never produce one.
   */
  entityDrift?: boolean | null;
  /** Die belegte Abweichung der Einspeisegrenze im Gerät (`deviceLimitLine`); absent = keine. */
  geraeteGrenze?: string | null;
  /** Direktvermarktung gestört (§7.3 Stelle 2/5); absent/null = kein Anschluss oder er läuft. */
  direktvermarktungGestoert?: string | null;
  /** Die Lage der Anlage, solange etwas los ist ({@link HealthInput.lage}); ihr Wort führt das Abzeichen. */
  lage?: LageAnsage | null;
}

/**
 * The facts only the Anlagen-Seite has measured (plan, control, battery link,
 * v2 drift). It reports them upward so the shell badge and the plant's own
 * Zustand card are ONE truth — before this the header ran on device liveness
 * alone and could disagree with the cockpit about the same Anlage.
 */
export type AnlageHealthFacts = Pick<
  HealthBadgeInput,
  'plan' | 'controlState' | 'battery' | 'entityDrift' | 'geraeteGrenze' | 'direktvermarktungGestoert'
>;

/**
 * Value equality for the reported facts, so a re-render that measured the same
 * thing does not restate it upward (and the shell does not re-render for
 * nothing). Absent and present-but-equal are distinguished: `null` (unknown)
 * must never compare equal to a measured value.
 */
export function sameHealthFacts(a: AnlageHealthFacts, b: AnlageHealthFacts): boolean {
  const plan = (f: AnlageHealthFacts) =>
    f.plan ? `${f.plan.hasPlanToday}/${f.plan.hasAnyPlan}/${f.plan.erwartet ?? '?'}` : '-';
  const battery = (f: AnlageHealthFacts) =>
    f.battery ? `${f.battery.withoutDevice}/${f.battery.linked}` : '-';
  return (
    plan(a) === plan(b) &&
    battery(a) === battery(b) &&
    (a.controlState ?? null) === (b.controlState ?? null) &&
    (a.entityDrift ?? null) === (b.entityDrift ?? null) &&
    (a.geraeteGrenze ?? null) === (b.geraeteGrenze ?? null) &&
    (a.direktvermarktungGestoert ?? null) === (b.direktvermarktungGestoert ?? null)
  );
}

const BADGE_LABELS: Record<HealthBadgeState, string> = {
  ok: 'Alles in Ordnung',
  nachlieferung: 'Liefert Werte nach',
  hinweis: 'Hinweis',
  warnung: 'Warnung',
};

/**
 * The aggregated plant state for the top bar: any `warn` finding makes it a
 * **Warnung**, any `off` finding a **Hinweis**, otherwise **OK**. It is
 * therefore never green while a device is silent. The detail names the worst
 * finding ("Gerät: meldet sich nicht"), so the badge says WHAT is wrong, not
 * just that something is.
 *
 * Reuses `healthChecklist` verbatim for the wording and then drops the rows
 * whose facts the caller did not supply — an empty input is honestly OK with
 * no invented detail.
 */
export function healthBadge(input?: HealthBadgeInput | null): HealthBadge {
  const facts = input ?? {};
  const items = healthChecklist({
    deviceCount: facts.devices?.deviceCount ?? 0,
    onlineCount: facts.devices?.onlineCount ?? 0,
    waitingCount: facts.devices?.waitingCount ?? 0,
    hasPlanToday: facts.plan?.hasPlanToday ?? false,
    hasAnyPlan: facts.plan?.hasAnyPlan ?? false,
    planErwartet: facts.plan?.erwartet ?? null,
    controlState: facts.controlState ?? null,
    platformCertVerdict: facts.platformCertVerdict ?? null,
    batteryWithoutDevice: facts.battery?.withoutDevice ?? false,
    batteryLinked: facts.battery?.linked ?? false,
    geraeteGrenze: facts.geraeteGrenze ?? null,
    direktvermarktungGestoert: facts.direktvermarktungGestoert ?? null,
    lage: facts.lage ?? null,
  }).filter((i) => {
    if (i.key === 'device') return facts.devices != null && !facts.lage;
    if (i.key === 'plan') return facts.plan != null;
    if (i.key === 'battery') return facts.battery != null;
    return true;
  });

  const collected: HealthFinding[] = items
    .filter((i) => i.state !== 'ok')
    .map((i) => ({ state: i.state as Exclude<HealthState, 'ok'>, text: `${i.label}: ${i.detail}` }));

  if (facts.entityDrift) {
    collected.push({ state: 'off', text: 'Einstellungen: noch nicht auf dem Gerät' });
  }

  // `healthChecklist` already sorts warn before off; the drift row is appended
  // as an `off`, so a stable sort keeps warnings first either way.
  const findings = [
    ...collected.filter((f) => f.state === 'warn'),
    ...collected.filter((f) => f.state === 'off'),
  ];
  // Die Lage führt: sie erklärt, warum Zahlen fehlen oder alt sind. Andere Befunde stehen im Aufklapper darunter.
  if (facts.lage) {
    const { ton, wort, satz } = facts.lage;
    const eigener: HealthFinding = { state: ton === 'nachlieferung' ? 'off' : 'warn', text: satz };
    return {
      state: ton === 'nachlieferung' ? 'nachlieferung' : 'warnung',
      label: wort,
      detail: null,
      findings: [eigener, ...findings],
      lage: true,
    };
  }
  const worst = findings[0] ?? null;
  const state: HealthBadgeState = !worst ? 'ok' : worst.state === 'warn' ? 'warnung' : 'hinweis';
  return { state, label: BADGE_LABELS[state], detail: worst?.text ?? null, findings };
}

/**
 * Die Kurzform des Grundes fürs Abzeichen. Ohne Angabe (ältere Edge-Version,
 * `unknown`) bleibt es beim allgemeinen Wortlaut - nie eine Behauptung.
 */
function pendingDetail(verdict?: PlatformCertVerdict | null): string {
  switch (verdict) {
    case 'covered_not_activated':
      return 'Aktivierung ausstehend';
    case 'not_covered':
      return 'Modell noch nicht freigegeben';
    default:
      return 'noch nicht freigegeben';
  }
}

/**
 * WARUM die Steuerung noch aussteht, in der Kurzform des Zustands-Abzeichens.
 * Die Sätze leben in `control.ts` (der Strip zeigt sie aus); hier steht nur das
 * eine Wort, das den Unterschied macht - „Aktivierung ausstehend" ist eine
 * andere Aufgabe als „Prüfstand nötig", und ohne Angabe wird nichts behauptet.
 */
function controlItem(state: ControlState, pendingDetail = 'noch nicht freigegeben'): HealthItem {
  switch (state) {
    case 'healthy':
      return { key: 'control', label: 'Steuerung ok', state: 'ok', detail: 'Sollwert bestätigt' };
    case 'mismatch':
      return { key: 'control', label: 'Steuerung', state: 'warn', detail: 'Abweichung gemeldet' };
    case 'stale':
      return { key: 'control', label: 'Steuerung', state: 'warn', detail: 'länger keine Bestätigung' };
    case 'preparing':
      return { key: 'control', label: 'Steuerung', state: 'off', detail: 'wird vorbereitet' };
    case 'off':
      return { key: 'control', label: 'Steuerung', state: 'off', detail: 'ausgeschaltet' };
    default: // pending
      return { key: 'control', label: 'Steuerung', state: 'off', detail: pendingDetail };
  }
}
