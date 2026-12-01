/**
 * Pure, unit-tested derivations for the U2 "Geräte" area (design
 * data/vp-ems-ui-overhaul/report.md §3): the "Rollen & Zuordnung" boxes, the
 * per-card role pills, and the "Vom Gerät gemeldet" adoption suggestions.
 * Components only render what these functions decide - the exhaustive state
 * coverage lives here (the entities.ts / topology.ts pattern).
 *
 * A role assignment is presentation-level and never widens control (guards /
 * arbitration key on capabilities, not roles), which is why the customer may
 * set it (src/api.ts setTopologyRoles). The default state (no override) is the
 * shared DefaultRole mapping - shown as "automatisch zugeordnet", never blank.
 */
import type {
  EntityLocalSetup,
  SiteTopology,
  TopologyEntity,
  TopologyRoleAssignment,
} from './api';
import { currentUser, isPlatformAdmin } from './auth';
import { channelLabel } from './channels';
import { deviceName } from './entityLabel';
import { defaultRole } from './topology';
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Selbstauskunft } from './api';
import { teilansicht, TEXTE } from './rechteTexte';

/** AP-03 IP-12: Kundenrechte kommen ausschließlich aus der Selbstauskunft.
 * Die Route wendet den Java-Zwilling der Matrix an und liefert die wirksamen
 * Rechte je Standort. Sie liefert keine rohen Zuweisungen; das Portal erfindet
 * deshalb weder Gültigkeitszeiten noch Rechte aus Realm-Rollen.
 */
let selbst: Selbstauskunft | null = null;
const zuhoerer = new Set<() => void>();
export function setSelbstauskunft(neu: Selbstauskunft | null): void {
  selbst = neu;
  zuhoerer.forEach((f) => f());
}
export function selbstauskunft(): Selbstauskunft | null { return selbst; }
const abonnieren = (f: () => void) => { zuhoerer.add(f); return () => { zuhoerer.delete(f); }; };
export const RechteStandort = createContext<string | null>(null);

export function sichtbareStandorte(s = selbst): Selbstauskunft['standorte'] {
  return s?.standorte ?? [];
}

/** null = Unternehmensebene, eine Kennung = exakt dieser sichtbare Standort. */
export function darf(aktion: string, standort: string | null = null, s = selbst): boolean {
  if (!s || s.zustand !== 'aktiv') return false;
  return darfInListen({ unternehmen: s.unternehmen_rechte, standorte: new Map(s.standorte.map((x) => [x.id, x.rechte])) }, aktion, standort);
}


/** Gemeinsamer Leser der API-Aktionslisten, auch für bestehende reine Berichtsableitungen. */
export function darfInListen(rechte: { unternehmen: readonly string[]; standorte: ReadonlyMap<string, readonly string[]> } | null,
  aktion: string, standort: string | null): boolean {
  if (!rechte) return false;
  return (standort === null ? rechte.unternehmen : rechte.standorte.get(standort))?.includes(aktion) ?? false;
}

export function grundUndWeg(s = selbst): string {
  const weg = wegZuKundenadministratoren(s);
  return TEXTE.recht_fehlt + (weg ? ` ${weg}` : '');
}

/** „Ihr Kundenadministrator: Jonas Wendlinger.“ - wer es kann; leer ohne bekannte Person. */
export function wegZuKundenadministratoren(s = selbst): string {
  const personen = s?.kundenadministratoren ?? [];
  if (!personen.length) return '';
  const weg = personen.length === 1 ? TEXTE.weg_ein_kundenadministrator : TEXTE.weg_kundenadministratoren;
  return weg.replace('{namen}', personen.map((p) => p.name).join(', '));
}

/**
 * Konzept Messen m1 (§8.2 Punkt 9, Rechte mit Grund und Person): wer die Aktion darf, aber nicht rückwirkend, liest,
 * was nicht geht und wer es kann - „Rückwirkend eintragen dürfen Kundenadministratoren und Energiemanager. Ab heute
 * können Sie es selbst eintragen. Ihr Kundenadministrator: Jonas Wendlinger.“
 */
export function rueckwirkendGrund(s = selbst): string {
  const weg = wegZuKundenadministratoren(s);
  return TEXTE.recht_rueckwirkend + (weg ? ` ${weg}` : '');
}

export function teilansichtKopf(s = selbst): string | null {
  if (!s?.teilansicht) return null;
  // Wortlaut aus dem TS-Zwilling; nur Namen und Anzahl aus /me, keine Summen.
  return teilansicht(s.standorte.map((x) => x.name), s.teilansicht.gesamt, s.unternehmensweit).exportKopfzeile;
}

export function ohneStandort(s = selbst): boolean {
  return s !== null && !s.unternehmensweit && s.standorte.length === 0;
}

/**
 * Die noch nicht geendeten Kundenbereiche eines Partners (Installateurs), einmal je `id` - dieselbe
 * Quelle für die Wahl im Kopf (`AppShell`) und B15 (App.tsx: genau einer wählt sich selbst).
 */
export function aktiveKundenbereiche(
  s: Selbstauskunft | null,
): { id: string; name: string }[] {
  const eindeutig = [...new Map(
    (s?.kundenbereiche ?? []).filter((k) => Date.parse(k.endet) > Date.now()).map((k) => [k.id, k]),
  ).values()];
  return eindeutig.map(({ id, name }) => ({ id, name }));
}

/**
 * Der Kundenadministrator dieses Kundenbereichs: das eigene Kundenkonto mit dieser Rolle — oder die
 * Plattform-Administration im Mandantensprung (`zugang` „umschalter“), die dort als Kundenadministrator handelt
 * (Auftrag vom 29.10.2026). Der Zwilling von `ZugriffContext.Zugriff#kundenadministrator` (Java).
 */
export function kundenadministrator(s = selbst): boolean {
  if (!s || s.zustand !== 'aktiv') return false;
  if (s.konto === 'plattform' && s.zugang === 'umschalter') return true;
  return s.konto === 'benutzer' && s.zugang === 'konto' && s.rollen.includes('kundenadministrator');
}

/**
 * UEMS AP-20 IP-17: den Gesamtabzug lädt nur der Kundenadministrator ({@link kundenadministrator}) — der Zwilling von
 * `KundenbereichEndeFilter.kundenadministrator` (Java); die API entscheidet trotzdem selbst (403).
 */
export function gesamtabzugLaden(s = selbst): boolean {
  return kundenadministrator(s);
}

/** Die Benutzerliste hat keine eigene Aktionskennung (AP-03 E2): Energiemanager lesen mit. */
export function benutzerLesen(s = selbst): boolean {
  return kundenadministrator(s) || (!!s && s.zustand === 'aktiv' && s.konto === 'benutzer' && s.zugang === 'konto'
    && (darf('benutzer.verwalten', null, s) || s.rollen.includes('energiemanager')));
}

export function useRollen() {
  const s = useSyncExternalStore(abonnieren, selbstauskunft, selbstauskunft);
  const standort = useContext(RechteStandort);
  return {
    selbst: s,
    benutzerLesen: benutzerLesen(s),
    standort,
    darf: (aktion: string, ziel: string | null = standort) => darf(aktion, ziel, s),
    grund: grundUndWeg(s),
    rueckwirkendGrund: rueckwirkendGrund(s),
  };
}

/**
 * Anlage v1 §6.8 (vp-anlage-konzept-n1, Scheibe S7): die eine Person-Einstellung „Technik" im
 * Seitenkopf - ein localStorage-Schalter je Person (Schlüssel aus `currentUser().email`, sonst
 * `anonym`), aus beim ersten Besuch (§6.8: „off by default"). Reiner Anzeige-Schalter, nie eine
 * zweite Sicherheitsgrenze - jede Handlung prüft weiter ihr eigenes Recht gegen /me.
 */
const TECHNIK_SCHALTER_PREFIX = 'vp-technik-schalter:';
const technikZuhoerer = new Set<() => void>();
const technikAbonnieren = (f: () => void) => { technikZuhoerer.add(f); return () => { technikZuhoerer.delete(f); }; };

function technikSchalterKey(): string {
  return TECHNIK_SCHALTER_PREFIX + (currentUser().email ?? 'anonym');
}

export function technikSchalterAn(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(technikSchalterKey()) === '1';
  } catch {
    return false;
  }
}

export function setTechnikSchalter(an: boolean): void {
  if (typeof window !== 'undefined') {
    try {
      if (an) window.localStorage.setItem(technikSchalterKey(), '1');
      else window.localStorage.removeItem(technikSchalterKey());
    } catch { /* privater Modus: der Schalter bleibt für diese Sitzung nur im Speicher */ }
  }
  technikZuhoerer.forEach((f) => f());
}

export function useTechnikSchalter(): [boolean, (an: boolean) => void] {
  const an = useSyncExternalStore(technikAbonnieren, technikSchalterAn, () => false);
  return [an, setTechnikSchalter];
}

/**
 * Wer den Schalter „Technik" im Seitenkopf überhaupt sehen darf (§6.8): VoltPilot-Betrieb
 * unbedingt, Installateure (Partner) erst ab Unterstützer-Umfang „Einrichten" - das neue Recht
 * `anlage.technische_sicht` der Matrix trägt genau das (Zelle „Ei"). Mit `standort` wie bei
 * {@link darf} geprüft (eine Anlage-Seite kennt ihren Standort); ohne einen (der Seitenkopf ist
 * global) genügt irgendein sichtbarer Standort - eine Unterstützung ist nie unternehmensweit
 * zugewiesen, `darf(aktion, null)` (Unternehmensebene) träfe sie darum nie.
 */
export function kannTechnikSchalterSehen(standort: string | null = null): boolean {
  if (isPlatformAdmin()) return true;
  if (standort != null) return darf('anlage.technische_sicht', standort);
  return sichtbareStandorte().some((st) => darf('anlage.technische_sicht', st.id));
}

/**
 * Portal v3 · M7 — THE single decision for whether the technical/installer
 * layer is shown on the (otherwise customer-facing) Anlagen pages: the entity
 * type badges, raw channels, guard bands, the registry Soll/Ist sync + drift,
 * and the adoption plumbing. Every technical panel gates on THIS helper and
 * nothing else, so the customer view stays free of `Entität`/`Messpunkt`/
 * `Quelle` while a platform-admin or installer sees the same pages with the
 * extra panels added on top (M7 goal: "two views, one product").
 *
 * S7 (§6.8): zusätzlich zur Rolle muss der Schalter „Technik" an sein - eine reine
 * Anzeige-Einstellung je Person, nie eine zweite Sicherheitsgrenze. Wer den Schalter
 * sehen darf, entscheidet {@link kannTechnikSchalterSehen}.
 *
 * ⚠ Eine GEWÖHNLICHE Funktion, keine Hook - sie läuft auch in `useMemo`/`.map()`/Bedingungen, wo
 * sie heute schon aufgerufen wird. Reaktiv auf einen Klick im Seitenkopf wird eine Seite dadurch,
 * dass `AppShell` ihren Inhalt mit dem Schalterstand im `key` neu mountet (ein Wechsel ist selten
 * und absichtlich ein neuer Blick auf dieselbe Seite) - nie dadurch, dass diese Funktion selbst
 * einen Hook versteckt.
 */
export function showTechnicalLayer(standort: string | null = null): boolean {
  return kannTechnikSchalterSehen(standort) && technikSchalterAn();
}

export type Role = 'pv' | 'storage' | 'grid' | 'consumer';

/** Canonical role order (matches the topology deriver / the AE0 mockup). */
export const ROLE_ORDER: Role[] = ['pv', 'storage', 'grid', 'consumer'];

/** German role labels (the AE0-mockup headings). */
export const ROLE_LABELS: Record<Role, string> = {
  pv: 'PV-Erzeugung',
  storage: 'Speicher',
  grid: 'Netz',
  consumer: 'Verbraucher',
};

const SOC_CHANNEL = 'soc_pct';

/** One member of a role box: an entity capability assigned to that role. */
export interface RoleMember {
  entityId: string;
  entityLabel: string;
  channel: string;
  unit: string | null;
  primary: boolean;
  value: number | null;
  /** State-of-charge (percent, not kW) - rendered specially. */
  isSoc: boolean;
  /** The channel's plain-German label ("Ladestand", "Batterieleistung", …). */
  channelLabel: string;
  /**
   * True when the SAME device contributes several measurements to this role -
   * then the channel label is what tells the two rows apart (a hybrid inverter
   * feeds Speicher with both `soc_pct` and `battery_power_kw`, which otherwise
   * rendered as two identical "Batteriespeicher (Hybrid-Wechselrichter)" rows).
   * False when the device name alone is unambiguous - the box stays calm.
   */
  needsChannelLabel: boolean;
}

/** One "Rollen & Zuordnung" box (the AE0 right column, one per role). */
export interface RoleBox {
  role: Role;
  label: string;
  members: RoleMember[];
  /** The role's aggregate power (from the derived hub node), or null. */
  sumKw: number | null;
  /** Storage only: the SoC of the maßgebliche/first battery. */
  socPct: number | null;
  direction: 'in' | 'out' | null;
  active: boolean;
}

/** A human label for an entity (label else type label else id). */
function entityLabel(e: TopologyEntity): string {
  return e.label ?? e.typeLabel ?? e.id;
}

/**
 * The role boxes for "Rollen & Zuordnung": one per role that has members, in
 * canonical order, with member chips (per capability), the Σ aggregate + SoC +
 * direction taken from the server-derived hub node (so the numbers agree with
 * the energy-flow diagram exactly).
 */
export function roleBoxes(topology: SiteTopology): RoleBox[] {
  const nodeByRole = new Map<string, SiteTopology['topology']['nodes'][number]>();
  for (const node of topology.topology.nodes) {
    nodeByRole.set(node.role, node);
  }
  const boxes: RoleBox[] = [];
  for (const role of ROLE_ORDER) {
    const members: RoleMember[] = [];
    for (const e of topology.entities) {
      for (const cap of e.capabilities) {
        if (cap.role !== role) continue;
        members.push({
          entityId: e.id,
          entityLabel: entityLabel(e),
          channel: cap.channel,
          unit: cap.unit,
          primary: cap.primary,
          value: cap.value,
          isSoc: cap.channel === SOC_CHANNEL,
          channelLabel: channelLabel(cap.channel),
          // Resolved below, once the whole box is known.
          needsChannelLabel: false,
        });
      }
    }
    if (members.length === 0) continue;
    // A device that appears more than once in this role needs its channel
    // label to stay distinguishable (G5); a single-row device does not.
    const perEntity = new Map<string, number>();
    for (const m of members) perEntity.set(m.entityId, (perEntity.get(m.entityId) ?? 0) + 1);
    for (const m of members) m.needsChannelLabel = (perEntity.get(m.entityId) ?? 0) > 1;
    const node = nodeByRole.get(role);
    boxes.push({
      role,
      label: ROLE_LABELS[role],
      members,
      sumKw: node?.value_kw ?? null,
      socPct: node?.soc_pct ?? null,
      direction: node?.direction ?? null,
      active: node?.flow_active ?? false,
    });
  }
  return boxes;
}

/** One role pill on an entity card ("Ihre Geräte"). */
export interface RolePill {
  role: Role;
  label: string;
  primary: boolean;
}

/**
 * Wo „maßgeblich“ etwas bedeutet: der Topologie-Vertrag wählt mit `primary` den maßgeblichen Netzwert und den
 * Ladestand; PV und Verbraucher summieren ihre Mitglieder. Dort legte „maßgeblich setzen“ trotzdem eine
 * Rollen-Zuordnung an, die Cockpit und Übersicht als ganze Sonne lasen (Schramm „Zuhause“, 07.11.2026: „PIKO
 * allein maßgeblich“). Darum gibt es das Wort und den Knopf nur für Netz und Ladestand.
 */
export function massgeblichWaehlbar(role: Role, channel: string): boolean {
  return role === 'grid' ? channel !== SOC_CHANNEL : role === 'storage' && channel === SOC_CHANNEL;
}

/**
 * The distinct roles an entity's capabilities resolve to, for its card's role
 * pills. A hybrid inverter shows several (PV + Speicher); primary = maßgeblich,
 * nur wo es etwas bedeutet ({@link massgeblichWaehlbar}: Netzwert, Ladestand).
 */
export function rolePillsFor(entityId: string, topology: SiteTopology): RolePill[] {
  const entity = topology.entities.find((e) => e.id === entityId);
  if (!entity) return [];
  const seen = new Map<Role, boolean>();
  for (const cap of entity.capabilities) {
    if (cap.role == null || !ROLE_ORDER.includes(cap.role as Role)) continue;
    const role = cap.role as Role;
    seen.set(role, (seen.get(role) ?? false) || (cap.primary && massgeblichWaehlbar(role, cap.channel)));
  }
  return ROLE_ORDER.filter((r) => seen.has(r)).map((role) => ({
    role,
    label: ROLE_LABELS[role],
    primary: seen.get(role) ?? false,
  }));
}

/** A capability that could be assigned INTO a role (not already in it). */
export interface AssignableCapability {
  entityId: string;
  entityLabel: string;
  channel: string;
  /** The channel's plain-German label (never the raw identifier in copy). */
  channelLabel: string;
  currentRole: Role | null;
}

/**
 * The capabilities NOT already assigned to {@code role} - the "＋ zuordnen"
 * picker for that box. SoC is excluded (it always belongs to Speicher).
 */
export function assignableCapabilities(
  topology: SiteTopology,
  role: Role,
): AssignableCapability[] {
  const out: AssignableCapability[] = [];
  for (const e of topology.entities) {
    for (const cap of e.capabilities) {
      if (cap.channel === SOC_CHANNEL) continue;
      if (cap.role === role) continue;
      out.push({
        entityId: e.id,
        entityLabel: entityLabel(e),
        channel: cap.channel,
        channelLabel: channelLabel(cap.channel),
        currentRole:
          cap.role != null && ROLE_ORDER.includes(cap.role as Role) ? (cap.role as Role) : null,
      });
    }
  }
  return out;
}

/**
 * True when every capability resolves to its DefaultRole mapping - i.e. no
 * manual override is in effect, so the section shows "automatisch zugeordnet".
 * (A primary-only change is intentionally not counted here; the caption is
 * about role assignment.)
 */
export function isAutoAssigned(topology: SiteTopology): boolean {
  for (const e of topology.entities) {
    for (const cap of e.capabilities) {
      const resolved = cap.role ?? '';
      if (resolved !== defaultRole(e.entityType, e.category, cap.channel, e.connection ?? '')) {
        return false;
      }
    }
  }
  return true;
}

/** The PUT payload that assigns one capability to a role. */
export function assignToRole(
  entityId: string,
  channel: string,
  role: Role,
): TopologyRoleAssignment[] {
  return [{ entityId, channel, role, primary: false }];
}

/** The PUT payload that makes one capability the maßgebliche member of its role. */
export function setPrimaryAssignment(
  entityId: string,
  channel: string,
  role: Role,
): TopologyRoleAssignment[] {
  return [{ entityId, channel, role, primary: true }];
}

/**
 * The PUT payload that resets EVERY capability to its default role (blank role
 * clears the override; clearing a non-existent one is a harmless no-op) - the
 * "Automatisch zuordnen" button.
 */
export function resetAssignments(topology: SiteTopology): TopologyRoleAssignment[] {
  const out: TopologyRoleAssignment[] = [];
  for (const e of topology.entities) {
    for (const cap of e.capabilities) {
      out.push({ entityId: e.id, channel: cap.channel, role: '', primary: false });
    }
  }
  return out;
}

// ---- "Vom Gerät gemeldet" adoption bridge (§3.3) ---------------------------

/** German label for a reported source role. */
export function sourceRoleLabel(role: string | null): string {
  switch (role) {
    case 'pv-generation':
      return 'Erzeuger (PV)';
    case 'grid-meter':
      return 'Netz-Zähler';
    case 'consumer':
      return 'Verbraucher';
    default:
      return 'Energiequelle';
  }
}

/** EV-charger brands that map a consumer source to a wallbox entity. */
const WALLBOX_BRANDS = ['go-e', 'goe', 'keba', 'alfen', 'wallbe', 'easee', 'abl', 'mennekes'];

/**
 * Suggest the catalog entity type for an adopted source (type from role+brand,
 * report §3.3). null = no confident suggestion (the admin picks in the drawer).
 */
export function suggestEntityType(role: string | null, brand: string | null): string | null {
  switch (role) {
    case 'pv-generation':
      return 'producer';
    case 'grid-meter':
      return 'grid-meter';
    case 'consumer': {
      const b = (brand ?? '').toLowerCase();
      return WALLBOX_BRANDS.some((w) => b.includes(w)) ? 'wallbox' : 'generic-load';
    }
    default:
      return null;
  }
}

/**
 * A one-line summary of a reported source: the ONE `entityLabel.deviceName`
 * chain (operator name > brand + short model), never a raw-token join - the
 * old "brand · label" concatenation put catalog ids like `fronius_sunspec`
 * in front of the customer (scout vp-vier-erzeuger-p9).
 */
export function sourceSummary(source: EntityLocalSetup): string {
  return (
    deviceName({ edgeLabel: source.label, brand: source.brand, model: source.model }) ?? source.id
  );
}

/** One adoptable source in "Vom Gerät gemeldet". */
export interface AdoptableSource {
  id: string;
  role: string | null;
  brand: string | null;
  model: string | null;
  label: string | null;
  roleLabel: string;
  summary: string;
  suggestedType: string | null;
}

/**
 * Edge-reported SOURCES with no matching entity yet (kind='source', not yet
 * adopted) - the "Vom Gerät gemeldet" list. The primary inverter (kind
 * 'inverter') is not adoptable here (it comes from the battery editor +
 * bootstrap) - see {@link inverterSetup}.
 */
export function adoptableSources(localSetup: EntityLocalSetup[]): AdoptableSource[] {
  return localSetup
    .filter((l) => l.kind === 'source' && l.adoptedEntityId == null)
    .map((l) => ({
      id: l.id,
      role: l.role,
      brand: l.brand,
      model: l.model ?? null,
      label: l.label,
      roleLabel: sourceRoleLabel(l.role),
      summary: sourceSummary(l),
      suggestedType: suggestEntityType(l.role, l.brand),
    }));
}

/** Edge-reported sources ALREADY adopted into an entity (rendered "übernommen"). */
export function adoptedSources(localSetup: EntityLocalSetup[]): EntityLocalSetup[] {
  return localSetup.filter((l) => l.kind === 'source' && l.adoptedEntityId != null);
}

/** The reported inverter(s) - shown as info, never adoptable here. */
export function inverterSetup(localSetup: EntityLocalSetup[]): EntityLocalSetup[] {
  return localSetup.filter((l) => l.kind === 'inverter');
}
