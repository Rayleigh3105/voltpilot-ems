import type { SteuerZiel } from './ebenenNav';
/**
 * Portal v3 · M6 — the pure derivation behind the Anlagen-Modell.
 *
 * Since the approved UX rework (`data/vp-anlagenmodell-ux-w7`, **Variante A**,
 * Captain-Go 2026-07-29) the page is no longer three columns of abstraction. It
 * answers ONE question — „Kennt VoltPilot meine Anlage richtig, und woher kommt
 * jede Zahl?" — in this order:
 *
 *   1. ein Kopfsatz (Zustand in einem Satz),
 *   2. die VoltPilot-Box(en) als Vermittler, darunter die Geräte, die ihnen die
 *      Messwerte liefern,
 *   3. die Komponenten in Rollen-Gruppen, **mit Live-Werten und Herkunft**,
 *   4. eine Fußzeile (Schutz-Satz + wo die Komponenten wieder auftauchen).
 *
 * Die frühere dritte Spalte („Ihre Anlage" = fünf Karten Erklärprosa) ist
 * ersatzlos aufgelöst: ihr Inhalt steckt jetzt im Kopfsatz (Zustand), im
 * Steuer-Abzeichen (Rechte) und in der Fußzeile (Verweise).
 *
 * **Captain-Korrektur (verbindlich):** Deye-Hybrid und die zwei Fronius sind
 * Geräte DAHINTER, die der Box Messwerte liefern - die Seite darf nie so
 * aussehen, als wären sie selbst Boxen. Deshalb trägt {@link edgeBoxLine} die
 * Box als Vermittler-Zeile über der Geräte-Leiste, und die Geräte hängen
 * sichtbar an ihr.
 *
 * **UEMS AP-13 IP-12 (W10) berichtigt den Satz „eine Anlage hat genau EINE
 * Box":** es ist eine Box **je Datenquelle**, und sie wechselt mit der Zeit
 * (das Referenzunternehmen führt vier Boxen und sieben Datenquellen; ein
 * Box-Tausch hängt am 04.11.2026 09:38 alle Zuständigkeiten um). Diese Zeile
 * bleibt trotzdem EINE Zeile: {@link edgeBoxLine} fasst mehrere Boxen zu
 * „N VoltPilot-Boxen" zusammen, und WELCHE Box eine einzelne Quelle liest,
 * beantwortet nicht das Anlagen-Modell, sondern die Zuständigkeit der
 * Datenquelle (`boxAnQuelle.ts`, an der Quelle-Karte und im Register). Die
 * Box-Seite selbst und die Box-Übersicht je Standort bleiben AP-06 IP-16.
 *
 * The customer dictionary is locked (D3): **Gerät / Komponente / Messwert**.
 * The words Entität · Messpunkt · Quelle · Mess-Einheit · Kanal never appear in
 * anything this module produces (they stay in the installer/admin panels). The
 * `komponenten.test.ts` vocabulary guard greps every produced label for them,
 * and no device name may be a raw-token join (kein „ · "-Kette, kein snake_case
 * - vp-vier-erzeuger-p9 / PR #269).
 *
 * Pure + framework-free (the `rollen.ts` / `topology.ts` precedent): components
 * only render what this decides. It REUSES `rollen.ts`
 * (`adoptableSources` / `suggestEntityType`), `entityLabel.ts` (`deviceName` -
 * die EINE Namenskette) und `pvReconcile.ts` (`reconcileProducerPv` - die EINE
 * PV-Aufteilung, die auch der Energiefluss benutzt). There is no second role,
 * name or value derivation.
 *
 * KEY facts of the current backend that shape the mapping:
 * - A Komponente = one v2 entity - PLUS the PV **aspect** of a hybrid inverter:
 *   the composed backfill mints no separate producer for the inverter's own
 *   modules, so without that aspect row a plain single-inverter plant would
 *   render NO PV at all and a multi-inverter plant's Σ would silently miss the
 *   hybrid's share (see {@link PlantComponent.aspect}).
 * - A Gerät = a physical box the edge REPORTS (`localSetup`), NOT the single
 *   `device` uuid every entity is bound to. That uuid is the VoltPilot-Box.
 * - Gerät↔Komponente is matched by PIN (`edgeSourceId` / `adoptedEntityId`,
 *   PR #272), never by order or by name. Since `vp-pin-werte-f8` that holds for
 *   the LIVE VALUES too: `reconcileProducerPv` fills a producer only from the
 *   source its own pin names.
 * - A component whose pin is PROVEN orphaned (`orphanedPin === true`) never
 *   carries a current value - its state is „nicht mehr verbunden", so a value
 *   would contradict its own row (the captain's Pilsting proof: the orphan
 *   showed 20,1 kW while the correctly pinned ghost showed "–").
 * - The "—" discipline is law: an unknown value stays absent, never a
 *   fabricated 0, and a component without a device link still renders.
 */
import type {
  Device,
  EntityLocalSetup,
  SiteEntity,
  SiteSource,
  SiteTopology,
  TopologyEntity,
} from './api';
import { deviceLiveStatus } from './api';
import { channelLabel, channelLabelFor } from './channels';
import { deviceName } from './entityLabel';
import { fmtNum } from './format';
import { toComponentHealth, type ComponentHealth } from './komponentenHealth';
import { anlagensteuerungGeraetId, komponenteGeraetId, profilGeraetId } from './geraetAdresse';
import { EV_CHARGER } from './ladepunkte';
import { reconcileProducerPv } from './pvReconcile';
import { adoptableSources, suggestEntityType, type AdoptableSource } from './rollen';

// Das Modul `komponentenHealth.ts` trägt die Abbildung; hier bleibt sie unter dem alten Namen erreichbar.
export { toComponentHealth, type ComponentHealth };

/** The customer-facing component role buckets. */
/**
 * Das Ziel eines Steuerbefehls an dieser Komponente (`ebenenNav.darfSteuern`); `null` für Zeilen, die nichts steuern
 * lassen (Netz, Haus, Solarmodule) - sie bleiben in jedem Paket unverändert.
 */
export function komponentenSteuerZiel(c: Pick<PlantComponent, 'role' | 'entityType'>): SteuerZiel | null {
  if (c.role === 'storage') return 'speicher';
  if (c.role !== 'consumer') return null;
  if (c.entityType === 'heating-rod') return 'heizstab';
  if (c.entityType === 'ev-charger' || c.entityType === 'wallbox') return 'wallbox';
  if (c.entityType === 'sub-meter') return null;
  return 'anderes';
}

export type ComponentRole = 'pv' | 'storage' | 'grid' | 'house' | 'consumer';

/** Canonical group order on the page (the energy-flow reading order). */
export const COMPONENT_ROLE_ORDER: ComponentRole[] = [
  'pv',
  'storage',
  'grid',
  'house',
  'consumer',
];


/** German role labels — the customer names for the roles. */
export const COMPONENT_ROLE_LABELS: Record<ComponentRole, string> = {
  pv: 'PV-Erzeugung',
  storage: 'Speicher',
  grid: 'Netzanschluss',
  house: 'Haus',
  consumer: 'Verbraucher',
};

/** Design-system Icon name per role (never emoji; the portfolio.ts precedent). */
export const COMPONENT_ROLE_ICONS: Record<ComponentRole, string> = {
  pv: 'sun',
  storage: 'battery',
  grid: 'activity',
  house: 'home',
  consumer: 'zap',
};

/** Below this magnitude a reading counts as idle (the live.ts 0.05 kW deadband). */
const DEADBAND_KW = 0.05;

/** One measured value a device knows about a component (the "Messwert" word). */
export interface Messwert {
  /** Plain-German label ("PV-Leistung", "Ladestand", …). */
  label: string;
  /** The raw channel identifier — kept only as a support/debug title. */
  raw: string;
}

/**
 * One live reading rendered on a component row.
 *
 * The magnitude is ALWAYS positive: a sign never reaches the customer, the
 * direction is a WORD (`caption`) — the portal-wide `live.ts` convention. The
 * concept mockup wrote „− 30,0 kW / Einspeisung"; the product rule wins, so we
 * render „30,0 kW / Einspeisung".
 */
export interface LiveReading {
  value: number;
  unit: 'kW' | '%';
  /** The direction/meaning word under the number, or null. */
  caption: string | null;
}

/** Which part of an entity a component represents. */
export type ComponentAspect = 'main' | 'pv';

/** One Komponente: the role the plant is thought in. */
export interface PlantComponent {
  /** Unique row id (`entityId`, or `entityId#pv` for a hybrid's own modules). */
  id: string;
  /** The v2 entity this row is derived from. */
  entityId: string;
  /** 'main' = the entity itself; 'pv' = the PV aspect of a hybrid inverter. */
  aspect: ComponentAspect;
  /** Customer-facing name (its own label, else a role/type default). */
  label: string;
  /**
   * The customer's OWN name for this component (the alias), or null when they
   * have not given one. Distinct from {@link label}, which already falls back
   * to the derivation - the rename dialog needs to tell "no name yet" from
   * "named exactly like the default" (concept `vp-entity-alias-k1`).
   */
  alias: string | null;
  /**
   * What this row is called WITHOUT an alias. The dialog shows it as the
   * placeholder (so the fallback is visible BEFORE typing) and names it in the
   * reset hint ("Ohne eigenen Namen zeigt VoltPilot wieder …").
   */
  derivedLabel: string;
  /**
   * May the customer name this row? Every real component may (including the
   * platform-composed battery / grid / house rows - a name changes neither what
   * a component is nor whether it exists).
   *
   * false ONLY for the PV ASPECT row of a hybrid: it is an aspect of another
   * component, not one of its own, so renaming it would rename its carrier and
   * silently retitle the Speicher row too. It FOLLOWS the carrier's alias
   * instead ("Solarmodule am Wechselrichter Scheune").
   */
  renameable: boolean;
  role: ComponentRole;
  /**
   * Der Typ der Entität aus dem Typkatalog (`sub-meter`, `heating-rod`, …); absent = unbekannt (eine vom Portal
   * gebildete Zeile ohne eigene Entität). Nur zum Unterscheiden innerhalb einer Rolle - ein Unterzähler ist
   * `consumer` wie ein Heizstab, zählt aber anders (Aufbau-Gruppen).
   */
  entityType?: string;
  /** One plain-German line describing what this component is/does. */
  summary: string;
  /** The device(s) that feed/host this component (edge source ids). */
  deviceIds: string[];
  /** „misst selbst" / „gemessen über Deye SUN-30K"; null when meaningless. */
  provenance: string | null;
  /** The live reading, or null — never a fabricated 0. */
  reading: LiveReading | null;
  /** The measured values (Messwerte) — never raw channel names in copy. */
  channels: Messwert[];
  /** Steuerbar (a controllable component — Speicher / Wallbox). */
  control: boolean;
  /** Das Gerät wird nur gelesen (Geräteprofil oder Vorlage ohne Steuerung). */
  nurGelesen?: boolean;
  /**
   * Darf VoltPilot dieses Gerät SCHALTEN? (Einheitsmodell Stufe 4.) Die
   * Tatsache ist die Schreib-Fähigkeit der Entität - genau das, was die
   * Freigabe schreibt und worauf die Guard-Kette am Gerät keyt; ein Gerät ohne
   * sie ist ein Sensor. „gesperrt" ist damit ein ZUSTAND, kein Fehler.
   */
  schaltbar: boolean;
  /**
   * Woher die Freigabe kommt - die drei Vertrauens-Stufen (Konzept
   * `vp-komponenten-einheit-h2` §3.3). `null` solange nicht geschaltet wird.
   *
   * ⚠ Abgeleitet aus der HERKUNFT der Komponente, nie geraten: eine vom Portal
   * komponierte Zeile (Speicher/Netz/Haus) trägt eine Freigabe, die VoltPilot
   * am Prüfstand erteilt hat; ein selbst gebautes Gerät kann sie ausschließlich
   * über den Schalt-Test des Kunden bekommen.
   */
  freigabeQuelle: 'pruefstand' | 'erprobung' | 'vorlage' | 'selbst' | null;
  /**
   * Darf der KUNDE das Schalten dieser Komponente selbst freigeben? Nur ein
   * selbst gebautes Modbus-Gerät - für alles andere erteilt VoltPilot die
   * Freigabe, und ein Knopf, der dort nichts bewirken kann, wäre einer ins
   * Leere (die Haus-Regel der Freigabe-Flächen).
   */
  freigabeFaehig: boolean;
  /** The maßgebliche (primary) grid measurement. */
  primary: boolean;
  health: ComponentHealth;
  /**
   * F1 producer caveat: a Fronius/producer component has no telemetry_v2 of its
   * OWN — its PV is measured THROUGH the hybrid inverter — so a plain health dot
   * would read „noch keine Daten" forever. This carries the honest note
   * („über den Wechselrichter gemessen") the UI shows instead, or null.
   */
  measuredVia: string | null;
  /**
   * S7-Rest (vp-anlage-konzept-n1, Bericht §6.2/§6.13, D5 "EINE Ableitung"): wann diese Komponente
   * zuletzt gemeldet hat - aus DERSELBEN Lesung wie {@link health}, nie aus einem separaten
   * `/sources`-Schnappschuss. null = keine bekannt (zeigt dann auch keine Zeit).
   */
  lastTelemetryAt: string | null;
  /**
   * true = the component's pinned edge source is no longer reported by the
   * device (identity churn, vp-vier-erzeuger-p9) — the UI says „nicht mehr
   * verbunden" and offers „Wieder verbinden" instead of minting a duplicate.
   * Only a PROVEN orphan (backend tri-state true) counts.
   */
  orphaned: boolean;
  /**
   * K4: der Relais-Ausgang, über den dieser Verbraucher geschaltet wird - das
   * Gerät des Moduls und die Nummer des Ausgangs. Absent/null = kein Ausgang.
   */
  io?: { modulGeraetId: string; kanal: number } | null;
  /**
   * Zählerbaum-Konzept (E1 A): die Eltern-Komponente im elektrischen Baum
   * HEUTE, oder `null` = hängt an der Wurzel (dem Netzanschluss).
   */
  haengtAn: string | null;
}

/** K4: ein Verbraucher am Relais-Ausgang eines I/O-Moduls (aus seinem Profil). */
export interface IoBindung {
  /** Die Entität des Verbrauchers. */
  entityId: string;
  /** Die Entität des I/O-Moduls. */
  ioEntityId: string;
  /** Der 1-basierte Ausgang. */
  ioChannel: number;
}

/** K4: die Bindungen aus den Verbraucher-Profilen - nur vollständige (Modul UND Ausgang). */
export function ioBindungenAus(
  consumers: readonly { id: string; ioEntityId?: string | null; ioChannel?: number | null }[],
): IoBindung[] {
  const out: IoBindung[] = [];
  for (const c of consumers) {
    if (c.ioEntityId && typeof c.ioChannel === 'number' && c.ioChannel >= 1) {
      out.push({ entityId: c.id, ioEntityId: c.ioEntityId, ioChannel: c.ioChannel });
    }
  }
  return out;
}

/** One Gerät: a physical box the edge reports BEHIND the VoltPilot-Box. */
export interface PlantDevice {
  /** The edge-reported source/inverter id. */
  id: string;
  label: string;
  brand: string | null;
  health: ComponentHealth;
  /** The components it measures / controls. */
  componentIds: string[];
  /** The role dots of the strip card, in canonical order. */
  roles: ComponentRole[];
  /** „Liefert Daten" — the device's state in one word. */
  state: string;
  /**
   * S7-Rest (Bericht §6.2/§6.13, D5): wann {@link state}/{@link health} zuletzt galten - vom
   * schlechtesten Bauteil, derselben Lesung wie {@link health} (nie ein separater, älterer
   * `/sources`-Schnappschuss). null = keine bekannt.
   */
  lastTelemetryAt: string | null;
  /**
   * VoltPilot steuert dieses Gerät, statt es abzulesen: jede seiner Komponenten hat einen Schreibweg, und es
   * hat noch nie Messwerte gemeldet (Heizstab am Shelly Pro 3, der nicht misst). Dann ist „wartet auf die
   * ersten Daten" falsch - es schickt von sich aus nichts -, und kein Grund zur Aufmerksamkeit.
   */
  nurGesteuert: boolean;
  /** „Misst Netz, Speicher, Haus und eigene PV · steuert den Speicher". */
  summary: string;
}

/** One role group of the components list, with its live headline. */
export interface RoleGroup {
  role: ComponentRole;
  label: string;
  components: PlantComponent[];
  /** „Σ 44,9 kW" / „lädt 9,3 kW" / „Einspeisung 30,0 kW"; null = nothing known. */
  headline: string | null;
  /** Honest note when the headline covers only part of the group. */
  note: string | null;
}

/** The one-sentence answer to „ist meine Anlage richtig erkannt?". */
export interface PlantHeadline {
  tone: 'ok' | 'warn';
  text: string;
}

/** The ONE VoltPilot-Box: the mediator every device hangs off. */
export interface EdgeBoxLine {
  label: string;
  health: ComponentHealth;
  /** „Verbunden · empfängt Messwerte von 3 Geräten". */
  summary: string;
}

/** The whole model the page renders. */
export interface PlantModel {
  headline: PlantHeadline;
  devices: PlantDevice[];
  components: PlantComponent[];
  /** The components grouped by role, in canonical order (empty groups dropped). */
  groups: RoleGroup[];
  /** "Neues Gerät gefunden … jetzt zuordnen" — reported but not yet assigned. */
  newlyReported: AdoptableSource[];
}

/** Composed/pilot entity types that map to a specific customer role bucket. */
const HOUSE_LOAD_TYPE = 'house-load';
const BATTERY_HYBRID_TYPE = 'battery-hybrid';
const PRODUCER_TYPE = 'producer';
const GRID_METER_TYPE = 'grid-meter';

const PV_CHANNEL = 'pv_power_kw';
const SOC_CHANNEL = 'soc_pct';
const BATTERY_CHANNEL = 'battery_power_kw';

/** The honest note for a producer whose PV is read through the hybrid inverter. */
export const MEASURED_VIA_INVERTER = 'über den Wechselrichter gemessen';

/** The customer-German guard footnote (no „Guard-Kette" — that is internal). */
export const GUARD_FOOTNOTE =
  'Umbenennen und Zuordnen sind gefahrlos: Sie ändern nur die Darstellung. Was VoltPilot ' +
  'steuern darf, entscheidet das Gerät selbst mit seinen Schutzgrenzen — erkennbar am grünen ' +
  'Abzeichen, nie an einem Namen.';

/** The badge on the one component VoltPilot may actually command. */
export const CONTROL_BADGE = 'Wird von VoltPilot gesteuert';

/** What the mediator line explains, once, in customer German. */
export const EDGE_BOX_HINT =
  'Ihre VoltPilot-Box ist die einzige Verbindung zu VoltPilot. Die Geräte darunter liefern ihr ' +
  'die Messwerte.';

/** Fallback category per entity type when no topology row is present. */
function inferCategory(entityType: string): string {
  switch (entityType) {
    case BATTERY_HYBRID_TYPE:
      return 'storage';
    case PRODUCER_TYPE:
      return 'producer';
    case GRID_METER_TYPE:
    case 'modbus-generic':
    case 'fuehler':
      return 'meter';
    case HOUSE_LOAD_TYPE:
      return 'consumer';
    default:
      return 'consumer';
  }
}

/** Die Anlagensteuerung einer Erzeugeranlage (UEMS EZ-6): nur messen, ein Gerät für sich (EZ-10). */
export const ANLAGENSTEUERUNG_TYPE = 'anlagensteuerung';

/** Der Typ, den die Selbstbau-Tür für ein freigegebenes Schalt-Gerät vergibt. */
const SELF_BUILT_SWITCH_TYPE = 'modbus-load';

/** Die selbst gebauten Typen - nur sie kennen den Freigabe-Assistenten. */
const SELF_BUILT_TYPES = new Set(['modbus-generic', SELF_BUILT_SWITCH_TYPE]);

/**
 * Woher die Freigabe eines schaltbaren Geräts stammt (Einheitsmodell Stufe 4,
 * die drei Vertrauens-Stufen). Abgeleitet aus der HERKUNFT der Komponente:
 *
 * - ein selbst gebautes Gerät kann sie AUSSCHLIESSLICH über den Schalt-Test des
 *   Kunden bekommen - für beliebige Fremdgeräte ist eine Typ-Zertifizierung
 *   strukturell unmöglich;
 * - alles andere trägt eine Freigabe, die VoltPilot erteilt hat (Prüfstand bzw.
 *   geprüfte Vorlage; die Vorlagen-Stufe unterscheidet erst Stufe 6, solange
 *   nennen wir die belastbarere der beiden).
 */
function freigabeQuelleFor(entityType: string, certificationStatus?: string | null): 'pruefstand' | 'erprobung' | 'selbst' {
  if (entityType === SELF_BUILT_SWITCH_TYPE) return 'selbst';
  // Der Katalog-Stand des Typs (EntityDto.certificationStatus): nur `certified` - oder ein Typ ohne Stand
  // (Wechselrichter, deren Freigabe am Modell hängt) - trägt „Von VoltPilot freigegeben“.
  return certificationStatus && certificationStatus !== 'certified' && certificationStatus !== 'per_device'
    ? 'erprobung'
    : 'pruefstand';
}

/**
 * The customer role bucket for an entity. The composed/pilot types map directly
 * (a house-load is "Haus", never a generic Verbraucher); everything else falls
 * to its topology category (the SAME buckets `topology.defaultRole` uses).
 */
export function componentRole(entityType: string, category: string | null): ComponentRole {
  switch (entityType) {
    case HOUSE_LOAD_TYPE:
      return 'house';
    case BATTERY_HYBRID_TYPE:
      return 'storage';
    case PRODUCER_TYPE:
      return 'pv';
    case GRID_METER_TYPE:
      return 'grid';
  }
  switch (category ?? inferCategory(entityType)) {
    case 'storage':
      return 'storage';
    case 'producer':
      return 'pv';
    case 'meter':
    case 'measure-only':
      return 'grid';
    case 'consumer':
    default:
      return 'consumer';
  }
}

/**
 * The customer-facing name of a component: its own label, else the role default
 * (a Verbraucher keeps its type label so a Wallbox reads "Wallbox", not
 * "Verbraucher").
 */
export function componentLabel(
  label: string | null,
  role: ComponentRole,
  typeLabel: string,
): string {
  const own = label?.trim();
  if (own) return own;
  if (role === 'consumer' && typeLabel.trim()) return typeLabel.trim();
  return COMPONENT_ROLE_LABELS[role];
}

/** One plain-German line describing a component's function. */
function componentSummary(
  role: ComponentRole,
  control: boolean,
  primary: boolean,
  entityType?: string | null,
): string {
  // Ein Ladepunkt ist zwar ein Verbraucher, aber „Schaltbar per Regel" wäre
  // über ihn eine Falschaussage: seine Leistung verteilt das Lastmanagement
  // auf der Box, nicht eine Regel (Lastmanagement Stufe 3).
  if (entityType === 'ev-charger') {
    return 'Ladepunkt — die Ladeleistung verteilt das Lastmanagement';
  }
  if (entityType === 'wallbox') {
    return control
      ? 'Ladepunkt - steuerbar durch VoltPilot'
      : 'Ladepunkt - wird nur gelesen';
  }
  // Ein Unterzähler misst einen Teil des Hauses (eine Unterverteilung) und wird nie geschaltet.
  if (entityType === 'sub-meter') {
    return 'Unterzähler — misst einen Teil des Verbrauchs';
  }
  switch (role) {
    case 'pv':
      return 'Erzeugt Solarstrom';
    case 'storage':
      return control ? 'Speichert Strom · steuerbar durch VoltPilot' : 'Speichert Strom';
    case 'grid':
      return primary
        ? 'Maßgebliche Messung — hier zählen Bezug und Einspeisung'
        : 'Verbindung zum öffentlichen Netz';
    case 'house':
      return 'Errechnet aus PV, Netz und Speicher — braucht kein eigenes Messgerät';
    case 'consumer':
    default:
      return control ? 'Schaltbar per Regel' : 'Verbraucher';
  }
}

/** Worst-wins device/component health (any stale → amber, else never → grey). */
const HEALTH_RANK: Record<ComponentHealth, number> = {
  ok: 0,
  unknown: 1,
  never: 2,
  stale: 3,
};

function worstHealth(items: ComponentHealth[]): ComponentHealth {
  let worst: ComponentHealth = 'ok';
  for (const h of items) {
    if (HEALTH_RANK[h] > HEALTH_RANK[worst]) worst = h;
  }
  return worst;
}


/** The measured values (Messwerte) an entity reports. */
function componentChannels(entity: SiteEntity): Messwert[] {
  const seen = new Set<string>();
  const out: Messwert[] = [];
  for (const m of entity.capabilities?.measure ?? []) {
    if (seen.has(m.channel)) continue;
    seen.add(m.channel);
    out.push({ label: channelLabelFor(m.channel, entity.entityType), raw: m.channel });
  }
  return out;
}

/** Per-source PV presence, keyed by the edge source id (SiteEntity.edgeSourceId). */
interface SourceReading {
  hasReading: boolean;
  health: ComponentHealth;
  readAt: string | null;
}

/**
 * Index the reported measurement points (`/sources`) by their edge source id, so
 * a producer entity (linked via `edgeSourceId`) can learn whether its PV is
 * actually flowing right now. Grid meters / consumers are irrelevant here.
 */
function sourceReadingIndex(sources: SiteSource[] | null | undefined): Map<string, SourceReading> {
  const idx = new Map<string, SourceReading>();
  for (const s of sources ?? []) {
    if (s.role === 'grid-meter' || s.role === 'consumer') continue;
    idx.set(s.sourceId, {
      hasReading: s.pvKw != null && s.health !== 'never',
      health: s.health === 'stale' ? 'stale' : s.health === 'ok' ? 'ok' : 'unknown',
      readAt: s.readAt ?? null,
    });
  }
  return idx;
}

/** What a box-read meter reports about itself: its health, its own value (kW) and when. */
interface MeterReading {
  health: ComponentHealth;
  valueKw: number;
  readAt: string | null;
}

/**
 * Index the box-read METERS (`/sources`: a grid meter's signed `powerKw`, a sub-meter's
 * `loadKw`) by their edge source id - only those with a value and a reported health, so a
 * component pinned to one can say „Liefert Daten" with its own number. A point that never
 * delivered, or a role without a meter value, is not in the index (absent, never a 0).
 */
function meterReadingIndex(sources: SiteSource[] | null | undefined): Map<string, MeterReading> {
  const idx = new Map<string, MeterReading>();
  for (const s of sources ?? []) {
    const valueKw = s.role === 'grid-meter' ? s.powerKw : s.role === 'consumer' ? s.loadKw : null;
    if (valueKw == null || (s.health !== 'ok' && s.health !== 'stale')) continue;
    idx.set(s.sourceId, { health: s.health, valueKw, readAt: s.readAt ?? null });
  }
  return idx;
}

/** A customer-safe role word for a reported-but-unassigned source (no "Quelle"). */
function reportedRoleLabel(role: string | null): string {
  switch (role) {
    case 'pv-generation':
      return 'PV-Erzeuger';
    case 'grid-meter':
      return 'Netz-Zähler';
    case 'consumer':
      return 'Verbraucher';
    default:
      return 'Gerät';
  }
}

/**
 * The reported-but-unassigned devices — "Neues Gerät gefunden … jetzt zuordnen".
 * Reuses `rollen.adoptableSources` (kind='source', not yet adopted) and then
 * drops anything an entity already claims via `edgeSourceId` (belt-and-braces)
 * and re-labels the role customer-safe (never "Energiequelle").
 */
export function newlyReported(
  localSetup: EntityLocalSetup[],
  entities: SiteEntity[],
): AdoptableSource[] {
  const claimed = new Set(
    entities.map((e) => e.edgeSourceId).filter((s): s is string => s != null),
  );
  return adoptableSources(localSetup)
    .filter((s) => !claimed.has(s.id))
    .map((s) => ({ ...s, roleLabel: reportedRoleLabel(s.role) }));
}

/** One re-connect candidate for a reported-but-unassigned source. */
export interface ReconnectCandidate {
  entityId: string;
  label: string;
}

// ---------------------------------------------------------------------------
// Bereinigung: Zuordnung ändern + Komponente löschen (vp-bereinigung-ui-k3)
// ---------------------------------------------------------------------------

/**
 * The two entity types the PLATFORM composes and maintains — the battery/hybrid
 * inverter and the derived house consumption. They carry no device pin, they are
 * the plant's Grundausstattung, and the server refuses to re-pin or delete them.
 * Offering either action on them would be a button that can only ever fail.
 */
export const PLATFORM_COMPONENT_TYPES = ['battery-hybrid', 'house-load'] as const;

/**
 * The types the platform SYNTHESIZES from the gateway (grid-meter + house-load).
 * A pinless row of one of these is ALWAYS the plant's Grundausstattung, so it
 * stays undeletable even without the `sourceKind === 'composed'` marker — legacy
 * composed rows carry `sourceKind = null` (never back-filled), and the server
 * mirrors this by ALSO guarding on the role (`COMPOSED_BASE_ROLES`).
 */
export const COMPOSED_BASE_TYPES = ['grid-meter', 'house-load'] as const;

/**
 * Die Anbindungs-Herkünfte einer Komponente, die ÜBER EINE VORLAGE im Portal
 * angelegt wurde (Server: `ComponentService.SOURCE_KIND_BUILTIN` /
 * `SOURCE_KIND_CERTIFIED`, Spalte `measurement_point.source_kind`). Eine solche
 * Zeile trägt immer eine eigene Verbindung (IP, Port, Kanäle …) - sie ist ein
 * Gerät mit eigenem Weg zur Box, auch solange die Box die daraus abgeleitete
 * Quelle noch nicht gemeldet hat. `composed` (von der Plattform aus den
 * Stammdaten zusammengesetzt) und `null` (vor dem Begriff entstanden) sind es
 * nicht.
 */
/** Die Anbindung eines Geräteprofils (Server: `Geraeteprofil.COMMUNICATION`). */
const PROFIL_KOMMUNIKATION = 'modbus_profil';

const EIGENER_TRANSPORT_KINDS: ReadonlySet<string> = new Set(['builtin', 'certified']);

/**
 * Hat diese Komponente einen eigenen Weg zur Box, den der Wechselrichter nicht
 * misst? Der Wechselrichter selbst (`battery-hybrid`) trägt zwar seine
 * Verbindung aus derselben Vorlage - er IST aber das Gerät, das die Box als
 * Wechselrichter meldet, und bleibt damit das Hauptgerät der Anlage.
 */
export function eigenerTransport(
  e: Pick<SiteEntity, 'entityType' | 'sourceKind' | 'communication'> | undefined | null,
): boolean {
  if (!e) return false;
  // Ein Profil-Gerät meldet die Box nie als Wechselrichter - auch als Hybrid ist es ein eigenes Gerät.
  if (e.communication === PROFIL_KOMMUNIKATION) return true;
  if (e.entityType === BATTERY_HYBRID_TYPE) return false;
  return e.sourceKind != null && EIGENER_TRANSPORT_KINDS.has(e.sourceKind);
}

/** What a customer may do with one component row. */
export interface ComponentActions {
  /** „Zuordnung ändern" — pick which reported device feeds this component. */
  canRepin: boolean;
  /** „Komponente löschen" — remove the adopted component outright. */
  canDelete: boolean;
}

/**
 * Which cleanup actions a component offers, mirroring the server guards ONE to
 * one (`SiteEntityAdoptController`): the PV aspect of a hybrid is not an entity
 * of its own, and the platform-composed types (battery-hybrid / house-load) are
 * untouchable here.
 *
 * <p><b>Deletable without a pin (Captain-Entscheid E2, vp-komp-loeschen):</b> a
 * component a customer created and never connected should be removable. Only a
 * platform-SYNTHESIZED base row stays refused when it has no pin, because it IS
 * the plant's Grundausstattung. It is recognised by TWO signals, mirroring the
 * server: the `sourceKind === 'composed'` marker AND the composed base type
 * (`COMPOSED_BASE_TYPES`). The type is load-bearing - a grid-meter composed
 * before `source_kind` existed carries `sourceKind = null`, so guarding by type
 * too keeps those legacy rows protected. A producer is never synthesized, so a
 * never-connected producer is deletable - exactly the case the report calls out.
 *
 * This is the fix for the captain's dead end: before it, the ONLY way back was
 * the „Wieder verbinden"-Dialog of a NEWLY reported device — and on a fully
 * pinned plant (Pilsting) there is no such device, so nothing was reachable.
 */
export function componentActions(
  component: PlantComponent,
  entity: SiteEntity | undefined,
): ComponentActions {
  if (component.aspect !== 'main' || entity == null) return { canRepin: false, canDelete: false };
  if ((PLATFORM_COMPONENT_TYPES as readonly string[]).includes(entity.entityType)) {
    return { canRepin: false, canDelete: false };
  }
  const isComposedBase =
    entity.sourceKind === 'composed'
    || (COMPOSED_BASE_TYPES as readonly string[]).includes(entity.entityType);
  return { canRepin: true, canDelete: entity.edgeSourceId != null || !isComposedBase };
}

/** One device a component can be assigned to („Zuordnung ändern"). */
export interface AssignChoice {
  /** The edge source id — the pin the server writes. */
  sourceId: string;
  /** The device name through the ONE `deviceName` chain. */
  label: string;
  /** „21,2 kW" — what this device measures right now, or null. */
  valueLabel: string | null;
  health: ComponentHealth;
  /** The component this device currently feeds, or null when it is free. */
  heldByLabel: string | null;
  /** true = this is the component's CURRENT assignment. */
  current: boolean;
}

/** Does a reported role fit this entity type? (the server's `requireRoleFit`). */
function sourceFitsType(sourceRole: string | null, entityType: string): boolean {
  if (sourceRole == null || sourceRole === '') return true;
  switch (sourceRole) {
    case 'pv-generation':
      return entityType === PRODUCER_TYPE;
    case 'grid-meter':
      return entityType === GRID_METER_TYPE;
    case 'consumer':
      return componentRole(entityType, null) === 'consumer';
    default:
      return true;
  }
}

/** The live reading a reported device carries, per its role. */
function sourceValueLabel(source: SiteSource | undefined): string | null {
  if (!source) return null;
  const v =
    source.role === 'grid-meter'
      ? source.powerKw
      : source.role === 'consumer'
        ? source.loadKw
        : source.pvKw;
  return v == null ? null : fmtNum(round1(Math.abs(v)), 'kW');
}

/**
 * The devices this component can be assigned to — every CURRENTLY reported
 * device whose role fits, each with its own live value and, when it is already
 * taken, the component that holds it (so a swap is a decision, not a surprise).
 *
 * A device the report no longer carries is deliberately absent: the server
 * refuses a blind pin (422), so offering it would be a button that fails.
 */
export function assignChoices(
  component: PlantComponent,
  entities: SiteEntity[],
  localSetup: EntityLocalSetup[],
  sources?: SiteSource[] | null,
): AssignChoice[] {
  const entity = entities.find((e) => e.id === component.entityId);
  if (!entity) return [];
  const sourceById = new Map((sources ?? []).map((s) => [s.sourceId, s] as const));
  const holderBySource = new Map<string, SiteEntity>();
  for (const e of entities) {
    if (e.edgeSourceId != null) holderBySource.set(e.edgeSourceId, e);
  }
  const out: AssignChoice[] = [];
  for (const l of localSetup) {
    if (l.kind !== 'source') continue;
    if (!sourceFitsType(l.role, entity.entityType)) continue;
    const holder = holderBySource.get(l.id);
    const src = sourceById.get(l.id);
    out.push({
      sourceId: l.id,
      label:
        deviceName({ edgeLabel: l.label, brand: l.brand, model: l.model }) ??
        reportedRoleLabel(l.role),
      valueLabel: sourceValueLabel(src),
      health: src ? toComponentHealth(src.health) : 'unknown',
      heldByLabel:
        holder == null || holder.id === entity.id
          ? null
          : componentLabel(holder.label, componentRole(holder.entityType, null), holder.typeLabel),
      current: entity.edgeSourceId === l.id,
    });
  }
  return out;
}

/** Was „Geräte suchen“ einer wartenden Komponente anbietet: ihr Zuordnen, mit Vorschlag. */
export interface WiederVerbindenAusSuche {
  komponente: PlantComponent;
  /** Die eine freie, passende Meldung an der Adresse des Fundes - vorgewählt, nie still gespeichert. */
  vorschlag: string | null;
}

/**
 * „Geräte suchen“ hat ein Gerät gefunden, das die Anlage schon kennt (Abgleich über die Adresse) - wartet
 * die Komponente dazu auf ihr Gerät, führt der Fund direkt in ihr Zuordnen (Live-Fall „Zuhause“,
 * 04.11.2026: der Heizstab „nicht mehr verbunden“, die Suche fand seinen Shelly und zeigte nur
 * „✓ eingerichtet“ - kein Weg weiter).
 *
 * Sie wartet, wenn ihr Pin ins Leere zeigt (`orphanedPin`), oder wenn sie noch keinen trägt und die Box
 * an der Adresse des Fundes eine freie, passende Quelle meldet. Eine lebende Bindung wartet nie.
 *
 * ⚠ Die Adresse beweist keine Gerätegleichheit (Hausregel). Sie wählt nur VOR: gespeichert wird erst
 * mit „Übernehmen“ im Zuordnen-Dialog, und nur bei genau einer freien Quelle an dieser Adresse - bei
 * zweien wählt der Kunde selbst.
 */
export function wiederVerbindenAusSuche(
  komponenteId: string,
  adresse: { ip: string | null; port: number | null },
  components: PlantComponent[],
  entities: SiteEntity[],
  localSetup: EntityLocalSetup[],
  sources?: SiteSource[] | null,
): WiederVerbindenAusSuche | null {
  const komponente = components.find((c) => c.entityId === komponenteId && c.aspect === 'main');
  const entity = entities.find((e) => e.id === komponenteId);
  if (!komponente || !entity || !componentActions(komponente, entity).canRepin) return null;
  const hostById = new Map(localSetup.map((l) => [l.id, l] as const));
  const ip = adresse.ip?.trim().toLowerCase() || null;
  const anAdresse = assignChoices(komponente, entities, localSetup, sources).filter((ch) => {
    if (ch.current || ch.heldByLabel != null || ip == null) return false;
    const l = hostById.get(ch.sourceId);
    const host = l?.host?.trim().toLowerCase() || null;
    return host === ip && (adresse.port == null || l?.port == null || l.port === adresse.port);
  });
  const ohnePin = entity.edgeSourceId == null || entity.edgeSourceId === '';
  const wartet = entity.orphanedPin === true || (ohnePin && anAdresse.length > 0);
  if (!wartet) return null;
  return { komponente, vorschlag: anAdresse.length === 1 ? anAdresse[0].sourceId : null };
}

/** The choice a component is currently assigned to, or null (orphaned/unpinned). */
export function currentChoice(choices: AssignChoice[]): AssignChoice | null {
  return choices.find((c) => c.current) ?? null;
}

/**
 * The consequence sentence of picking an already-taken device: BOTH assignments
 * move in ONE step (the server swaps them inside one transaction, so the
 * customer can never strand half-way).
 *
 * The second wording is load-bearing: when this component's own device is gone
 * (the orphan case), the other component is RELEASED rather than handed a dead
 * assignment — moving the defect would be the worse outcome, and the sentence
 * says exactly what happens.
 */
export function swapNote(choice: AssignChoice, own: AssignChoice | null): string | null {
  if (choice.heldByLabel == null || choice.current) return null;
  return own
    ? `„${choice.heldByLabel}“ übernimmt im Gegenzug „${own.label}“ — beides wird in einem Schritt getauscht.`
    : `„${choice.heldByLabel}“ ist danach keinem Gerät mehr zugeordnet und zeigt keinen Wert, bis Sie ihm eines zuweisen.`;
}

/** What deleting a component does, in plain German — the confirm dialog's text. */
export interface DeleteConsequences {
  lines: string[];
  /** „Die hinterlegten 9,8 kWp …" — only when a nameplate hangs on the total. */
  kwpNote: string | null;
}

/**
 * The consequence list of „Komponente löschen". It names the freed device,
 * because the customer's next step is exactly that: the device comes back as
 * „Neues Gerät gefunden" and can be assigned to the RIGHT component.
 *
 * `deviceLabel` is the CURRENTLY REPORTED device (null for an orphan, whose
 * device is gone). The freed-device promise is made only then — telling the
 * owner of an orphan that a vanished device will reappear would be a lie.
 */
export function deleteConsequences(
  component: PlantComponent,
  entity: SiteEntity | undefined,
  deviceLabel: string | null,
): DeleteConsequences {
  const lines = [
    `„${component.label}“ verschwindet aus Ihrer Anlage — im Cockpit, in der Historie und in der Steuerung.`,
    'Bereits aufgezeichnete Werte dieser Komponente werden nicht mehr angezeigt.',
  ];
  if (entity?.edgeSourceId != null && deviceLabel) {
    lines.push(
      `Das Gerät „${deviceLabel}“ wird wieder frei und erscheint danach als „Neues Gerät gefunden“.`,
    );
  }
  const kwp = entity?.capacityKwp;
  const kwpNote =
    kwp == null || kwp === 0
      ? null
      : `Die hinterlegten ${fmtNum(kwp, 'kWp')} werden von der Gesamtleistung Ihrer Anlage abgezogen.`;
  return { lines, kwpNote };
}

/**
 * Existing components a newly reported source most likely IS (vp-vier-
 * erzeuger-p9): components of the matching type that have NO LIVING BINDING —
 * either their pin is PROVEN orphaned (`orphanedPin === true`, the delete+
 * re-add churn) or they carry no pin at all. The Zuordnen dialog leads with
 * „Wieder verbinden" for these — adopting again would mint a duplicate (the
 * Pilsting ghost) and strand the customer's own name on the old row.
 *
 * <p><b>⚠ Ein Punkt OHNE Pin gehört dazu</b> (Alias-Kontinuität, Live-Fall
 * Herzogau 20.08.2026). Er entsteht auf drei Wegen, und alle drei sind genau
 * der Fall, für den es diese Liste gibt: die von der Plattform komponierte
 * Zeile, die ihr erstes Gerät noch sucht; eine über den Anlege-Assistenten
 * angelegte Komponente, die noch keine Kennung getragen hat; und die Zeile,
 * deren Pin beim Tauschen freigegeben wurde. Vorher fielen alle drei heraus
 * (`orphanedPin` ist dort `null`, nicht `true`), und der Dialog bot nur „Als
 * neue Komponente anlegen" an - die namenlose Parallel-Komponente.
 *
 * <p><b>⚠ Ein VERBRAUCHER passt auf jeden Verbraucher-Typ</b> (Live-Fall
 * „Zuhause“, 04.11.2026). Die Box meldet nur die Rolle `consumer`; welcher
 * Verbraucher es ist (Heizstab, Wallbox, allgemeine Last), weiß sie nicht. Der
 * vorgeschlagene Typ ist für einen Shelly `generic-load` - der wartende
 * HEIZSTAB desselben Shelly kam deshalb nie als „Wieder verbinden“ vor, und
 * „Fertig“ legte eine zweite Komponente „Heizstab“ daneben an. Die Regel ist
 * jetzt die des Servers (`requireRoleFit`, hier `sourceFitsType`): jede wartende
 * Komponente der Verbraucher-Seite; der vorgeschlagene Typ steht vorn.
 */
export function reconnectCandidates(
  source: AdoptableSource,
  entities: SiteEntity[],
): ReconnectCandidate[] {
  const type = source.suggestedType ?? suggestEntityType(source.role, source.brand);
  if (!type) return [];
  const passt = (e: SiteEntity) =>
    source.role === 'consumer' ? sourceFitsType(source.role, e.entityType) : e.entityType === type;
  const wartet = (e: SiteEntity) =>
    e.orphanedPin === true || e.edgeSourceId == null || e.edgeSourceId === '';
  return entities
    .filter((e) => passt(e) && wartet(e))
    // Stabil: erst der vorgeschlagene Typ, sonst die Reihenfolge der Anlage.
    .sort((a, b) => Number(b.entityType === type) - Number(a.entityType === type))
    .map((e) => ({
      entityId: e.id,
      label: componentLabel(e.label, componentRole(e.entityType, null), e.typeLabel),
    }));
}

/** The device's state in one plain word (never a Messwert count). */
export function deviceState(health: ComponentHealth): string {
  switch (health) {
    case 'ok':
      return 'Liefert Daten';
    case 'stale':
      return 'Meldet sich gerade nicht';
    case 'never':
      return 'Wartet auf die ersten Daten';
    default:
      return 'Noch keine Rückmeldung';
  }
}

/** The role word used when listing what a device measures. */
const ROLE_MEASURE_WORD: Record<ComponentRole, string> = {
  pv: 'PV',
  storage: 'Speicher',
  grid: 'Netz',
  house: 'Haus',
  consumer: 'Verbraucher',
};

/** „a, b und c" — a German enumeration. */
function joinDe(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} und ${words[words.length - 1]}`;
}

/**
 * What a device does, in verbs instead of counts (concept Teil 6): „Misst seine
 * PV-Leistung" / „Misst Netz, Speicher, Haus und eigene PV · steuert den
 * Speicher". A device without a single component says so honestly.
 */
export function deviceSummary(components: PlantComponent[]): string {
  if (components.length === 0) return 'Noch keiner Komponente zugeordnet';
  const nurGelesen = components.every((c) => c.nurGelesen) ? ' · wird nur gelesen' : '';
  const controlled = components.filter((c) => c.control);
  const controls =
    controlled.length === 0
      ? ''
      : ` · steuert ${
          controlled.length === 1 && controlled[0].role === 'storage'
            ? 'den Speicher'
            : joinDe(controlled.map((c) => c.label))
        }`;
  if (components.length === 1) {
    const only = components[0];
    // One component that VoltPilot also commands reads as one sentence, never
    // „Misst X · steuert X".
    const verb = only.control ? 'Misst und steuert' : 'Misst';
    switch (only.role) {
      case 'pv':
        return `${verb} seine PV-Leistung${nurGelesen}`;
      case 'storage':
        return `${verb} den Speicher${nurGelesen}`;
      case 'grid':
        return `${verb} den Netzanschluss${nurGelesen}`;
      case 'house':
        return `${verb} den Hausverbrauch${nurGelesen}`;
      default:
        return `${verb} ${only.label}${nurGelesen}`;
    }
  }
  const words: string[] = [];
  for (const role of COMPONENT_ROLE_ORDER) {
    const inRole = components.filter((c) => c.role === role);
    if (inRole.length === 0) continue;
    // A hybrid's own modules are „eigene PV" - it does not measure the separate
    // inverters, only what hangs on itself.
    const ownPvOnly = role === 'pv' && inRole.every((c) => c.aspect === 'pv');
    words.push(ownPvOnly ? 'eigene PV' : ROLE_MEASURE_WORD[role]);
  }
  return `Misst ${joinDe(words)}${controls}${nurGelesen}`;
}

/** The role dots of a device card, in canonical order, each role once. */
function deviceRoles(components: PlantComponent[]): ComponentRole[] {
  return COMPONENT_ROLE_ORDER.filter((r) => components.some((c) => c.role === r));
}

/** A device label fallback derived from what it feeds. */
function fallbackDeviceLabel(components: PlantComponent[]): string {
  if (components.length === 1) return components[0].label;
  // A gateway that feeds Speicher / Netz / Haus is the plant's inverter.
  if (components.some((c) => c.role === 'storage' || c.role === 'grid' || c.role === 'house')) {
    return 'Wechselrichter';
  }
  return 'Gerät';
}

/**
 * The ONE VoltPilot-Box line (Captain-Korrektur): the mediator every reported
 * device hangs off. Without a claimed device it returns null — nothing is
 * invented. Several claimed boxes are counted honestly rather than collapsed
 * into a singular that would be a lie.
 */
export function edgeBoxLine(
  devices: Device[] | null | undefined,
  reportedDeviceCount: number,
  now: Date = new Date(),
): EdgeBoxLine | null {
  const list = devices ?? [];
  if (list.length === 0) return null;
  const healths = list.map((d) => {
    const status = deviceLiveStatus(d, now);
    return status === 'online' ? 'ok' : status === 'stale' ? 'stale' : 'never';
  }) as ComponentHealth[];
  const health = worstHealth(healths);
  const name = (d: Device): string => d.name?.trim() || d.externalRef;
  const label =
    list.length === 1 ? `VoltPilot-Box ${name(list[0])}` : `${list.length} VoltPilot-Boxen`;
  const state =
    health === 'ok'
      ? 'Verbunden'
      : health === 'stale'
        ? 'Meldet sich gerade nicht'
        : 'Wartet auf die ersten Daten';
  const feed =
    reportedDeviceCount === 0
      ? 'noch kein Gerät gemeldet'
      : reportedDeviceCount === 1
        ? 'empfängt Messwerte von 1 Gerät'
        : `empfängt Messwerte von ${reportedDeviceCount} Geräten`;
  return { label, health, summary: `${state} · ${feed}` };
}

/** n × „Komponente"/„Gerät" with the right German plural. */
function countWord(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The Kopfsatz — Job 1 („richtig erkannt?") answered in one line. Amber the
 * moment a device is not delivering, and it NAMES that device (the same
 * mechanic as the cockpit status sentence / `composeFleetSentence`).
 */
export function plantHeadline(devices: PlantDevice[], components: PlantComponent[]): PlantHeadline {
  const base = `VoltPilot kennt Ihre Anlage als ${countWord(
    components.length,
    'Komponente',
    'Komponenten',
  )}, gemessen von ${countWord(devices.length, 'Gerät', 'Geräten')}`;
  if (devices.length === 0) {
    return {
      tone: 'warn',
      text: 'Noch kein Gerät gemeldet — sobald sich eines meldet, erscheint hier Ihre Anlage.',
    };
  }
  const silent = devices.find((d) => d.health !== 'ok' && !d.nurGesteuert);
  if (!silent) {
    const gesteuert = devices.filter((d) => d.nurGesteuert).length;
    return {
      tone: 'ok',
      text: gesteuert === 0
        ? `${base} — alle liefern Daten.`
        : gesteuert === devices.length
          ? `${base} — alle von VoltPilot gesteuert.`
          : `${base} — ${countWord(devices.length - gesteuert, 'liefert', 'liefern')} Daten, ${gesteuert} von VoltPilot gesteuert.`,
    };
  }
  const why =
    silent.health === 'stale'
      ? 'meldet sich gerade nicht'
      : silent.health === 'never'
        ? 'wartet auf die ersten Daten'
        : 'hat sich noch nicht zurückgemeldet';
  return { tone: 'warn', text: `${base}. „${silent.label}“ ${why}.` };
}

/** The live value + direction word for one component. */
function readingFor(
  role: ComponentRole,
  caps: Map<string, number>,
  pvKw: number | null,
): LiveReading | null {
  switch (role) {
    case 'pv': {
      const v = pvKw ?? caps.get(PV_CHANNEL) ?? null;
      return v == null ? null : { value: round1(Math.max(0, v)), unit: 'kW', caption: null };
    }
    case 'storage': {
      const soc = caps.get(SOC_CHANNEL);
      if (soc != null) {
        return {
          value: round1(soc),
          unit: '%',
          caption: 'geladen',
        };
      }
      const p = caps.get(BATTERY_CHANNEL);
      if (p == null) return null;
      return { value: round1(Math.abs(p)), unit: 'kW', caption: batteryWord(p) };
    }
    case 'grid': {
      const p = caps.get('power_kw') ?? caps.get('grid_power_kw');
      if (p == null) return null;
      return { value: round1(Math.abs(p)), unit: 'kW', caption: gridWord(p) };
    }
    case 'house': {
      const p = caps.get('load_kw') ?? caps.get('power_kw');
      return p == null ? null : { value: round1(Math.abs(p)), unit: 'kW', caption: null };
    }
    case 'consumer':
    default: {
      const p = caps.get('power_kw');
      return p == null ? null : { value: round1(Math.abs(p)), unit: 'kW', caption: null };
    }
  }
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function gridWord(p: number): string {
  if (p > DEADBAND_KW) return 'Bezug';
  if (p < -DEADBAND_KW) return 'Einspeisung';
  return 'ausgeglichen';
}

function batteryWord(p: number): string {
  if (p > DEADBAND_KW) return 'lädt';
  if (p < -DEADBAND_KW) return 'entlädt';
  return 'hält die Ladung';
}

/**
 * The group headline: the number the customer checks the cockpit against. It is
 * ALWAYS the sum of what the group actually shows — a component without a value
 * is counted in `note`, never as a 0 (so „21,2 + 23,5 + 0,2 = 44,9" holds).
 */
function groupHeadline(
  role: ComponentRole,
  components: PlantComponent[],
  batteryKw: number | null,
): { headline: string | null; note: string | null } {
  const missing = components.filter((c) => c.reading == null).length;
  const note =
    missing === 0
      ? null
      : `${countWord(missing, 'Komponente', 'Komponenten')} ohne aktuellen Wert`;
  if (role === 'storage') {
    if (batteryKw == null) return { headline: null, note };
    const word = batteryWord(batteryKw);
    return {
      headline:
        word === 'hält die Ladung' ? word : `${word} ${fmtNum(Math.abs(batteryKw), 'kW')}`,
      note,
    };
  }
  const kw = components
    .filter((c) => c.reading?.unit === 'kW')
    .map((c) => c.reading as LiveReading);
  if (kw.length === 0) return { headline: null, note };
  if (role === 'grid') {
    // A grid group reads as ONE connection point: the maßgebliche measurement
    // leads, and its direction word carries the sign.
    const lead = components.find((c) => c.primary && c.reading != null) ?? components.find((c) => c.reading != null);
    const r = lead?.reading as LiveReading | undefined;
    if (!r) return { headline: null, note };
    return {
      headline: r.caption === 'ausgeglichen' ? r.caption : `${r.caption} ${fmtNum(r.value, 'kW')}`,
      note,
    };
  }
  const sum = round1(kw.reduce((s, r) => s + r.value, 0));
  const prefix = kw.length > 1 ? 'Σ ' : '';
  return { headline: `${prefix}${fmtNum(sum, 'kW')}`, note };
}

/** Group the components by role, in canonical order; empty groups are dropped. */
export function roleGroups(components: PlantComponent[], batteryKw: number | null): RoleGroup[] {
  const out: RoleGroup[] = [];
  for (const role of COMPONENT_ROLE_ORDER) {
    // Devices of their own come first; a hybrid's own modules ("Solarmodule am
    // …") close the group - the reading order of the concept, and stable
    // (Array.sort is stable, so the backend's entity order survives inside each
    // block).
    const inRole = components
      .filter((c) => c.role === role)
      .sort((a, b) => (a.aspect === b.aspect ? 0 : a.aspect === 'main' ? -1 : 1));
    if (inRole.length === 0) continue;
    const { headline, note } = groupHeadline(role, inRole, role === 'storage' ? batteryKw : null);
    out.push({ role, label: COMPONENT_ROLE_LABELS[role], components: inRole, headline, note });
  }
  return out;
}

/**
 * The plant model. Pure + deterministic:
 * - components = one per v2 entity + the PV aspect of a hybrid inverter;
 * - devices = the edge-reported physical boxes BEHIND the VoltPilot-Box
 *   (adopted sources feed their one entity, matched by PIN; the inverter feeds
 *   the composed entities; any leftover linked entity falls into a synthetic
 *   device so nothing measuring is orphaned);
 * - newlyReported = reported-but-unassigned sources ("Neues Gerät gefunden").
 */
export function plantModel(
  entities: SiteEntity[],
  topology: SiteTopology | null,
  localSetup: EntityLocalSetup[],
  sources?: SiteSource[] | null,
  /**
   * K4: welche Verbraucher über einen Relais-AUSGANG eines I/O-Moduls
   * geschaltet werden (aus ihren Profilen, `consumersApi.list`). Ohne sie gilt
   * die bisherige Zuordnung - dann nimmt der erste Wechselrichter sie.
   */
  ioBindungen?: readonly IoBindung[] | null,
): PlantModel {
  const categoryById = new Map<string, string>();
  // F1: the topology entity's `health` is telemetry_v2 liveness — the SAME
  // signal the Cockpit reads. Health from real data presence, not the edge
  // `observed` echo (which is empty-by-construction for composed/adopted
  // entities → false „noch keine Daten" on every migrated plant).
  const topoHealthById = new Map<string, string>();
  const capsById = new Map<string, Map<string, number>>();
  for (const t of topology?.entities ?? []) {
    const te = t as TopologyEntity;
    categoryById.set(te.id, te.category);
    topoHealthById.set(te.id, te.health);
    const caps = new Map<string, number>();
    for (const c of te.capabilities) {
      if (c.value != null) caps.set(c.channel, c.value);
    }
    capsById.set(te.id, caps);
  }
  const sourceByEdgeId = sourceReadingIndex(sources);
  const meterByEdgeId = meterReadingIndex(sources);

  // The per-device PV split: the SAME reconciliation the energy flow uses, so
  // the Anlagen-Modell can never disagree with the cockpit's PV number. On a
  // backend that already publishes PV per entity this is a no-op.
  const pvByEntity = new Map<string, number>();
  if (topology) {
    // Pin-based, never positional: the entities carry `edgeSourceId` /
    // `orphanedPin`, which is the ONLY link between a component and the edge
    // device that measures it.
    const resolved = reconcileProducerPv(topology, sources, entities);
    const pvNode = resolved.topology.nodes.find((n) => n.role === 'pv');
    for (const m of pvNode?.members ?? []) {
      if (m.value_kw != null) pvByEntity.set(m.entity_id, m.value_kw);
    }
  }

  const components: PlantComponent[] = [];
  for (const e of entities) {
    const role = componentRole(e.entityType, categoryById.get(e.id) ?? null);
    const control = e.control === true;
    // Die Schreib-Fähigkeit IST die Tatsache: `actuate` ist, was die Freigabe
    // schreibt und was die Klemme am Gerät prüft. Ein `control`-Flag ohne
    // Schreibweg wäre eine Behauptung.
    const schaltbar = (e.capabilities?.actuate?.length ?? 0) > 0;
    const primary = role === 'grid' && isPrimaryGrid(e, topology);
    const caps = capsById.get(e.id) ?? new Map<string, number>();
    // Honesty rule (vp-pin-werte-f8): a PROVEN orphan says „nicht mehr mit
    // einem gemeldeten Gerät verbunden" — a current value next to that word
    // would contradict the row itself, so it carries none at any role.
    const orphaned = e.orphanedPin === true;
    // Prefer the topology (telemetry_v2) liveness; fall back to the edge echo
    // only when no topology row exists (v1/un-migrated site).
    let health = toComponentHealth(topoHealthById.get(e.id) ?? e.observed?.health);
    // S7-Rest (D5): dieselbe Lesung wie `health` trägt auch ihr Alter - keine Topologie-Zeit
    // vorhanden (s. o.), also immer die der Entität selbst, auch wenn `health` von der Topologie kam.
    let lastTelemetryAt = e.observed?.lastTelemetryAt ?? null;
    let measuredVia: string | null = null;
    // Producer caveat: a producer has NO telemetry_v2 of its own (its PV is
    // measured through the hybrid inverter), so topology liveness reads `never`.
    // Say so honestly — and go green when /sources proves it IS delivering —
    // instead of the blanket „noch keine Daten".
    if (role === 'pv' && e.entityType === PRODUCER_TYPE && health !== 'ok') {
      measuredVia = MEASURED_VIA_INVERTER;
      const src = e.edgeSourceId != null ? sourceByEdgeId.get(e.edgeSourceId) : undefined;
      if (src?.hasReading) {
        health = src.health;
        lastTelemetryAt = src.readAt ?? null;
      }
    }
    // Dasselbe für einen Zähler, den die Box als eigene Quelle liest (Unterzähler, Netz-Zähler): er
    // hat auf einer Box ohne Wechselrichter keine eigene telemetry_v2, ein Unterzähler nie
    // (Schramm „Zuhause“, 07.11.2026) - die Box meldet seinen Wert aber im Herzschlag. Liefert die
    // gepinnte Quelle, sagt die Zeile das samt Wert, statt für immer „Wartet auf die ersten Daten“.
    // Nur Anzeige an der eigenen Zeile: in den Energiefluss geht er dadurch nicht ein.
    let zaehlerWert: number | null = null;
    if ((role === 'consumer' || role === 'grid') && health !== 'ok' && e.edgeSourceId != null) {
      const src = meterByEdgeId.get(e.edgeSourceId);
      if (src != null) {
        health = src.health;
        lastTelemetryAt = src.readAt;
        // Ein veralteter Wert steht nie als aktueller da - „Meldet sich gerade nicht" ohne Zahl.
        zaehlerWert = src.health === 'ok' ? src.valueKw : null;
      }
    }
    components.push({
      id: e.id,
      entityId: e.id,
      aspect: 'main',
      label: componentLabel(e.label, role, e.typeLabel),
      alias: e.label?.trim() ? e.label.trim() : null,
      derivedLabel: componentLabel(null, role, e.typeLabel),
      renameable: true,
      role,
      entityType: e.entityType,
      summary: componentSummary(role, control, primary, e.entityType),
      deviceIds: [],
      provenance: null,
      reading: orphaned
        ? null
        : readingFor(
          role,
          zaehlerWert != null && !caps.has('power_kw') ? new Map(caps).set('power_kw', zaehlerWert) : caps,
          role === 'pv' ? (pvByEntity.get(e.id) ?? null) : null,
        ),
      channels: componentChannels(e),
      control,
      nurGelesen: e.nurGelesen === true,
      schaltbar,
      freigabeQuelle: schaltbar ? freigabeQuelleFor(e.entityType, e.certificationStatus) : null,
      freigabeFaehig: SELF_BUILT_TYPES.has(e.entityType),
      primary,
      health,
      lastTelemetryAt,
      measuredVia,
      orphaned,
      haengtAn: e.haengtAn ?? null,
    });
    // The PV ASPECT of a hybrid inverter: the composed backfill mints no own
    // producer for the modules hanging on the inverter itself, so without this
    // row a plain single-inverter plant would show no PV at all and a
    // multi-inverter plant's Σ would silently miss the inverter's share.
    if (role !== 'pv' && measuresPv(e, capsById.get(e.id))) {
      components.push({
        id: `${e.id}#pv`,
        entityId: e.id,
        aspect: 'pv',
        label: 'Solarmodule',
        // An aspect of the hybrid, not a component of its own: it FOLLOWS the
        // carrier's name (composed below) and carries no pencil.
        alias: null,
        derivedLabel: 'Solarmodule',
        renameable: false,
        role: 'pv',
        summary: componentSummary('pv', false, false),
        deviceIds: [],
        provenance: null,
        reading: orphaned ? null : readingFor('pv', caps, pvByEntity.get(e.id) ?? null),
        channels: [{ label: channelLabel(PV_CHANNEL), raw: PV_CHANNEL }],
        control: false,
        nurGelesen: e.nurGelesen === true,
        // Ein Aspekt schaltet nie selbst - der Schreibweg gehört seinem Träger.
        schaltbar: false,
        freigabeQuelle: null,
        freigabeFaehig: false,
        primary: false,
        health,
        lastTelemetryAt,
        measuredVia: null,
        orphaned: false,
        haengtAn: e.haengtAn ?? null,
      });
    }
  }
  const componentById = new Map(components.map((c) => [c.id, c] as const));
  const componentsOfEntity = (entityId: string): PlantComponent[] =>
    components.filter((c) => c.entityId === entityId);

  const devices: PlantDevice[] = [];
  const assigned = new Set<string>();

  const linkDevice = (
    id: string,
    label: string,
    brand: string | null,
    componentIds: string[],
  ): void => {
    for (const cid of componentIds) {
      componentById.get(cid)?.deviceIds.push(id);
      assigned.add(cid);
    }
    devices.push({
      id,
      label,
      brand,
      componentIds,
      health: 'ok',
      roles: [],
      state: '',
      lastTelemetryAt: null,
      nurGesteuert: false,
      summary: '',
    });
  };

  // 1. Adopted sources feed their one entity, matched by PIN in BOTH directions
  //    (the entity's `edgeSourceId` and the reported item's `adoptedEntityId`,
  //    PR #272) — never by order or by name. The device NAME goes through the
  //    ONE `entityLabel.deviceName` chain (operator name > brand + short model)
  //    - never the raw stored string (the Pilsting "fronius_sunspec · …" bug).
  const pinnedEntityBySource = new Map<string, string>();
  for (const e of entities) {
    if (e.edgeSourceId != null) pinnedEntityBySource.set(e.edgeSourceId, e.id);
  }
  for (const l of localSetup) {
    if (l.kind !== 'source') continue;
    const entityId = pinnedEntityBySource.get(l.id) ?? l.adoptedEntityId;
    if (entityId == null) continue;
    // EZ-22: die Quelle einer Anlagensteuerung ist nur ihr Transport (EZ-21) - das Gerät ist die Steuerung (EZ-10).
    if (entities.some((e) => e.id === entityId && e.entityType === ANLAGENSTEUERUNG_TYPE)) continue;
    const comps = componentsOfEntity(entityId);
    linkDevice(
      l.id,
      deviceName({ edgeLabel: l.label, brand: l.brand, model: l.model }) ??
        (comps[0] ? comps[0].label : 'Gerät'),
      l.brand,
      comps.map((c) => c.id),
    );
  }

  // K4. A consumer switched through an I/O module's RELAY has no edge source
  //    of its own - without this step the first inverter would take it (2.),
  //    and the Zentrale showed a heating rod "gemessen über Deye SUN-12K".
  //    It belongs to the module that switches it. A binding whose module has
  //    no device here changes nothing (never a guessed device).
  const ioKanal = new Map<string, { modul: string; kanal: number }>();
  for (const b of ioBindungen ?? []) {
    const modul = devices.find((d) =>
      d.componentIds.some((cid) => componentById.get(cid)?.entityId === b.ioEntityId));
    if (!modul) continue;
    for (const c of componentsOfEntity(b.entityId)) {
      if (assigned.has(c.id)) continue;
      c.deviceIds.push(modul.id);
      assigned.add(c.id);
      modul.componentIds.push(c.id);
      c.io = { modulGeraetId: modul.id, kanal: b.ioChannel };
      ioKanal.set(c.id, { modul: modul.label, kanal: b.ioChannel });
    }
  }

  // L1. A charging point is a device of its OWN. The API composes its
  //    component at the BOX (`ChargerComponentComposer`), but it is read via
  //    the charger path (`/chargers`) and the Zentrale gives it its own card.
  //    Without this step the first inverter took it (2.): the wallbox read
  //    „gemessen über Deye SUN-12K", and the Deye card carried the WALLBOX's
  //    name. A charger adopted from its own reported source (1.) keeps it.
  for (const c of components) {
    if (assigned.has(c.id)) continue;
    if (entities.find((e) => e.id === c.entityId)?.entityType === EV_CHARGER) assigned.add(c.id);
  }

  // EZ-10. Eine ANLAGENSTEUERUNG (Erzeuger-Registerbild, UEMS EZ-6) ist ein Gerät für sich: die Box liest
  //    sie über eine Datenquelle, und sie ist kein Teil des Wechselrichters (ohne diesen Schritt nähme sie 2.).
  //    Ihre Seite heißt `as-<Entität>` (`geraetAdresse.ts`) - auch mit Pin (EZ-22): die Quelle, die die Box seit
  //    EZ-21 für sie meldet, ist ihr Transport, kein zweites Gerät. Über den Pin landete sie sonst auf einer
  //    gewöhnlichen Quellen-Seite und trug dort das Gesicht eines Zählers (Gore, Neue Halle).
  for (const e of entities) {
    if (e.entityType !== ANLAGENSTEUERUNG_TYPE) continue;
    const comps = componentsOfEntity(e.id).filter((c) => !assigned.has(c.id));
    if (comps.length === 0) continue;
    linkDevice(anlagensteuerungGeraetId(e.id), e.label?.trim() || 'Anlagensteuerung', null, comps.map((c) => c.id));
  }

  // 2. The inverter (gateway) feeds the composed entities — those not adopted
  //    from a source AND without a transport of their own. The first reported
  //    inverter takes them; extras get [].
  //
  //    Eine im Portal über eine Vorlage angelegte Komponente (Heizstab am Shelly,
  //    Fronius-Erzeuger, eigener Netz-Zähler) hat ihren EIGENEN Weg zur Box;
  //    der Wechselrichter misst sie nicht. Bis die Box die daraus abgeleitete
  //    Quelle meldet (Erstbindung, 1.), trägt sie keinen Pin - und landete hier
  //    als „gemessen über Deye SUN-29.9K" auf der Karte des Wechselrichters: der
  //    eben eingerichtete Heizstab stand im Aufbau auf KEINER eigenen Karte
  //    (Live-Fall „Zuhause", 02.11.2026, zweiter Teil - die Box hatte den Push
  //    mit dem Stab abgelehnt, also meldete sie die Quelle nie). Sie bleibt
  //    unzugeordnet und bekommt in 4. ihr eigenes Gerät. Der Wechselrichter
  //    selbst (battery-hybrid) IST das gemeldete Gerät und bleibt bei 2.
  const inverters = localSetup.filter((l) => l.kind === 'inverter');
  const composed = components.filter((c) => {
    if (assigned.has(c.id)) return false;
    const e = entities.find((x) => x.id === c.entityId);
    return !e?.edgeSourceId && !eigenerTransport(e);
  });
  inverters.forEach((inv, i) => {
    const comps = i === 0 ? composed.map((c) => c.id) : [];
    linkDevice(
      inv.id,
      deviceName({ edgeLabel: inv.label, brand: inv.brand, model: inv.model }) ?? 'Wechselrichter',
      inv.brand,
      comps,
    );
  });

  // 3. Any still-unassigned component that has a device binding falls into a
  //    synthetic device, so every measuring component appears under a box.
  const byDeviceId = new Map<string, PlantComponent[]>();
  for (const c of components) {
    if (assigned.has(c.id)) continue;
    // A PROVEN orphan has no reported device — inventing a synthetic box for it
    // would contradict the row's own „nicht mehr verbunden" (vp-vier-erzeuger-p9).
    if (c.orphaned) continue;
    const e = entities.find((x) => x.id === c.entityId);
    // Ein Gerät mit eigenem Weg (2.) ist kein Teil eines Ersatzgeräts der Box.
    if (eigenerTransport(e)) continue;
    const deviceId = e?.deviceId;
    if (deviceId == null) continue;
    const list = byDeviceId.get(deviceId) ?? [];
    list.push(c);
    byDeviceId.set(deviceId, list);
  }
  // EZ-20. Besteht der Rest aus NUR der Grundausstattung (Netz + Haus, über die Box zusammengesetzt) und meldet die
  //    Box keinen Wechselrichter, ist er kein Gerät: das Ersatzgerät hieße „Wechselrichter“ (Gore Pleinfeld, reine
  //    Verbraucher-Anlage) - ein Gerät, das es nicht gibt. Das gilt mit Anlagensteuerung (die Wechselrichter sind
  //    Einheiten der Steuerung) wie ohne sie. Netz und Haus bleiben Komponenten (Energiefluss, Cockpit), sie stehen
  //    nur an keiner Karte. Eine frisch verbundene Box, deren Wechselrichter noch nicht meldet, zeigt kurz nur die Box.
  const mitSteuerung = entities.some((e) => e.entityType === ANLAGENSTEUERUNG_TYPE);
  const ohneGemeldetenWr = inverters.length === 0;
  const nurGrundausstattung = (comps: PlantComponent[]): boolean =>
    comps.every((c) => {
      const e = entities.find((x) => x.id === c.entityId);
      return e != null && e.edgeSourceId == null &&
        (COMPOSED_BASE_TYPES as readonly string[]).includes(e.entityType);
    });
  for (const [deviceId, comps] of byDeviceId) {
    if ((mitSteuerung || ohneGemeldetenWr) && nurGrundausstattung(comps)) continue;
    linkDevice(`dev:${deviceId}`, fallbackDeviceLabel(comps), null, comps.map((c) => c.id));
  }

  // 4. Was jetzt noch an keinem Gerät hängt, bekommt sein eigenes - statt zu verschwinden.
  //    Eine im Portal angelegte Komponente trägt keinen Pin, bis die Box die daraus abgeleitete
  //    Quelle meldet (ComponentRebind, Erstbindung), und keine Gerätebindung. Meldet die Box
  //    einen Wechselrichter, nimmt er sie (2.); meldet sie keinen - der Wechselrichter ließ sich
  //    nicht speichern, oder die Anlage hat gar keinen -, stand sie bisher auf KEINER Karte:
  //    der eben eingerichtete Heizstab war „weg" (Live-Fall „Zuhause", 02.11.2026). Nur der
  //    Hauptaspekt bekommt ein Gerät; ein PV-Aspekt folgt seinem Träger. Bewiesene Waisen
  //    bleiben, was sie sind (R6) - sie haben ihren eigenen Wohnort in der Liste. Und die
  //    GRUNDAUSSTATTUNG der Plattform (Netz und Haus über die Box, ein nur komponierter, nie
  //    eingerichteter Speicher) ist kein Gerät, das jemand eingerichtet hat (EZ-20): sie bleibt
  //    Komponente ohne Karte, wie bisher.
  const grundausstattung = (c: PlantComponent): boolean => {
    const e = entities.find((x) => x.id === c.entityId);
    return e != null && e.edgeSourceId == null && !eigenerTransport(e) &&
      ((COMPOSED_BASE_TYPES as readonly string[]).includes(e.entityType) || e.sourceKind === 'composed');
  };
  const ohneGeraet = new Set<string>();
  for (const c of components) {
    if (assigned.has(c.id) || c.orphaned || c.aspect !== 'main' || grundausstattung(c)) continue;
    const geschwister = componentsOfEntity(c.entityId).filter((k) => !assigned.has(k.id));
    const profil = entities.find((e) => e.id === c.entityId)?.communication === PROFIL_KOMMUNIKATION;
    const id = profil ? profilGeraetId(c.entityId) : komponenteGeraetId(c.entityId);
    linkDevice(id, c.label, null, geschwister.map((k) => k.id));
    for (const k of geschwister) ohneGeraet.add(k.id);
  }

  // Finalise device health + the verb sub-line from their components.
  const deviceLabelById = new Map(devices.map((d) => [d.id, d.label] as const));
  for (const d of devices) {
    const comps = d.componentIds
      .map((cid) => componentById.get(cid))
      .filter((c): c is PlantComponent => c != null);
    d.health = worstHealth(comps.map((c) => c.health));
    // S7-Rest (D5): dasselbe Bauteil, das den Zustand des Geräts bestimmt, trägt auch sein Alter -
    // nie ein anderes, das zufällig zuerst/zuletzt in der Liste steht.
    d.lastTelemetryAt = comps.find((c) => c.health === d.health)?.lastTelemetryAt ?? null;
    d.roles = deviceRoles(comps);
    // Nur `never` (nie eine Lesung): ein Gerät, das früher Werte lieferte und verstummt (`stale`), bleibt eine
    // Störung, und ohne Rückmeldung der Box (`unknown`) wird nichts behauptet.
    d.nurGesteuert = d.health === 'never' && comps.length > 0 &&
      comps.every((c) => c.aspect === 'main' && c.schaltbar && !c.orphaned);
    // Das Wort ist das der Steuer-Marke (`CONTROL_BADGE`): es sagt, WAS das Gerät für VoltPilot ist, nicht „bereit“.
    d.state = d.nurGesteuert ? CONTROL_BADGE : deviceState(d.health);
    d.summary = deviceSummary(comps);
  }

  // Herkunft is a chip, not a riddle: every component says where its number
  // comes from. A device measuring ITSELF (an adopted 1:1 box) says so; a
  // composed one names the box it is read through.
  for (const c of components) {
    const label = c.deviceIds.length > 0 ? deviceLabelById.get(c.deviceIds[0]) : undefined;
    if (c.aspect === 'pv') {
      // The concept's „Solarmodule am Deye SUN-30K" — the modules of THAT box.
      // It FOLLOWS the carrier's alias: once the customer calls their hybrid
      // „Wechselrichter Scheune", this row must say so too, or the same box
      // would carry two names one row apart.
      const carrier = entities.find((e) => e.id === c.entityId)?.label?.trim();
      const on = carrier || label;
      if (on) {
        c.label = `Solarmodule am ${on}`;
        c.derivedLabel = c.label;
      }
    }
    if (c.role === 'house' || label == null || ohneGeraet.has(c.id)) {
      // Ein Gerät, das sich selbst trägt (4.), misst nicht „über" sich selbst.
      c.provenance = null;
      continue;
    }
    // K4: am Ausgang eines Moduls wird GESCHALTET, nicht gemessen.
    const io = ioKanal.get(c.id);
    if (io) {
      c.provenance = `geschaltet über ${io.modul} · Ausgang DO${io.kanal}`;
      continue;
    }
    const ownBox =
      c.aspect === 'main' && entities.find((e) => e.id === c.entityId)?.edgeSourceId != null;
    c.provenance = ownBox ? 'misst selbst' : `gemessen über ${label}`;
  }

  // The storage group's headline is the battery's POWER (the row shows SoC).
  let batteryKw: number | null = null;
  for (const c of components) {
    if (c.role !== 'storage') continue;
    const p = capsById.get(c.entityId)?.get(BATTERY_CHANNEL);
    if (p == null) continue;
    batteryKw = (batteryKw ?? 0) + p;
  }

  return {
    headline: plantHeadline(devices, components),
    devices,
    components,
    groups: roleGroups(components, batteryKw),
    newlyReported: newlyReported(localSetup, entities),
  };
}

/** True when a non-PV entity ALSO measures PV (a hybrid inverter's own modules). */
function measuresPv(entity: SiteEntity, caps: Map<string, number> | undefined): boolean {
  if (caps?.has(PV_CHANNEL)) return true;
  return (entity.capabilities?.measure ?? []).some((m) => m.channel === PV_CHANNEL);
}

/** True when this entity carries the maßgebliche (primary) grid capability. */
function isPrimaryGrid(entity: SiteEntity, topology: SiteTopology | null): boolean {
  const t = topology?.entities.find((e) => e.id === entity.id);
  if (!t) return false;
  return t.capabilities.some((c) => c.role === 'grid' && c.primary);
}

// Re-export the suggestion helper so the assign dialog derives the guided type
// through the SAME rollen.ts truth (no second suggestion logic).
export { suggestEntityType };
