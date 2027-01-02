/**
 * Die Kachel „Laden" - der GROSSE Teil der Verbraucher-Sichtbarkeit (Konzept
 * `vp-verbraucher-cockpit-k1` §5, Captain-Entscheide E1/E2/E6).
 *
 * Sie beantwortet, was die Aufschlüsselung ohne Klick NICHT beantworten kann:
 * „steckt ein Auto?" (Konzept §7). Reine Anzeige - kein Start, kein Stopp,
 * keine Freigabe (Captain); jede Zeile ist ein Absprung auf ihre Geräteseite,
 * der Kopf auf die Seite „Ladevorgänge".
 *
 * ⚠ Die WORTE kommen aus {@link ladeZustand} - dieselbe eine Quelle wie die
 * Ladevorgänge-Seite und die Aufschlüsselung. Geschlüsselt wird auf das
 * MASCHINEN-Wort {@link LadeZustandKind}, nie auf den deutschen Satz.
 *
 * Rein + rahmenfrei (getestet in `ladenKachel.test.ts`).
 */
import type { ChargingNodeOpts } from './adaptiveFlow';
import { fmtNum } from './format';
import {
  budgetBand,
  budgetFuer,
  chargerName,
  connectorName,
  ladepunktSperre,
  ladeZustand,
  wallboxAnbindung,
  type BudgetBand,
  type ChargePoint,
  type LadeZustandKind,
  type LadeTone,
  type SiteCharging,
} from './ladepunkte';
import { autosAmSchutz, kuerzung, nennKwVon, type Phasenschutz, type PhasenschutzEinstellung } from './phasenschutz';

/** E6: bis hierher trägt jede Wallbox ihre volle Zeile. */
export const VOLLE_ZEILEN = 6;

/** Die Zustände, in denen wirklich geladen wird. */
const LAEDT: ReadonlySet<LadeZustandKind> = new Set<LadeZustandKind>([
  'laedt',
  'laedt_ohne_messung',
]);

/** Die Zustände, in denen ein Auto steckt (aber nicht lädt). */
const STECKT: ReadonlySet<LadeZustandKind> = new Set<LadeZustandKind>([
  'startet',
  'nimmt_nichts',
  'wartet',
  'saeule_pausiert',
  'auto_pausiert',
  'beendet',
  // Ein Auto steckt - nur kennt die Box dazu keinen Ladevorgang (neu einstecken).
  'kein_ladevorgang',
]);

/** Eine Zeile der Kachel - ein Stecker, oder eine Wallbox ohne Stecker. */
export interface LadenZeile {
  key: string;
  /** Der Name wie auf der Geräteseite. */
  label: string;
  /** Das Zustandswort aus der EINEN Quelle. */
  word: string;
  /** Der Grund/Zusatz der Box (unverändert) plus „seit HH:MM", wo es passt. */
  note: string | null;
  tone: LadeTone;
  kind: LadeZustandKind;
  /** Gemessene Leistung; `null` = nicht gemessen (nie eine 0). */
  kw: number | null;
  /** Der Sprung auf die Geräteseite; `null` = kein Ziel. */
  href: string | null;
}

export interface LadenKachel {
  /** „Lädt · 11,0 kW" / „2 von 6 laden · 22,0 kW" / „Kein Auto eingesteckt". */
  kopf: string;
  /** Die Unterzeile des Kopfes („Auto eingesteckt · seit 14:10", „2 warten · 2 frei"). */
  unterzeile: string | null;
  zeilen: LadenZeile[];
  /**
   * E6: die ruhenden Wallboxen sind eingeklappt - dieser Satz sagt, wie viele und
   * warum. `null`, solange jede Zeile voll dasteht.
   */
  ruhendText: string | null;
  /** Das Netzanschluss-Band als Fußzeile - der Block zieht in diese Kachel. */
  band: BudgetBand | null;
  /**
   * Regelt VoltPilot eine verbundene Wallbox gar nicht (Box nicht freigegeben,
   * Wallbox nimmt keine Grenzen an), steht es HIER - groß, nicht grau auf einer
   * Unterseite (Audit W-01/W-05). Leer, solange VoltPilot jede regelt.
   */
  hinweise: string[];
  /** Der Sprung des Kopfes (die Seite „Ladevorgänge"). */
  href: string | null;
  /** Σ kW der ladenden Stecker; `null`, wenn keiner misst. */
  ladenKw: number | null;
  ladend: number;
  /** Stecker, an denen ein Auto steckt, aber gerade nicht geladen wird. */
  steckt: number;
  /** Stecker/Wallboxen, über die wir gerade GAR NICHTS wissen. */
  getrennt: number;
  stecker: number;
}

export interface LadenKachelInput {
  charging: SiteCharging | null | undefined;
  /** Der Phasenschutz am Hausanschluss mit dem gespeicherten Schalter und den Nennleistungen. */
  schutz?: {
    stand: Phasenschutz | null;
    config: (PhasenschutzEinstellung & { chargePoints?: { chargePointId: string; ratedKw?: number | null }[] }) | null;
  } | null;
  links?: {
    /** Die Seite „Ladevorgänge" - der Sprung des Kopfes. */
    uebersicht?: () => string | null;
    /** Die Geräteseite einer Wallbox. */
    charger?: (chargePointId: string) => string | null;
  } | null;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function num(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** „seit 14:10" - null, wenn der Zeitpunkt nicht lesbar ist. */
function seit(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return `seit ${new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' }).format(t)}`;
}

/**
 * Die Kachel, oder `null`, wenn es keinen einzigen Ladepunkt gibt - dann ist
 * der Baustein gar nicht erst verfügbar und lässt sich auch nicht anordnen.
 */
export function ladenKachel(input: LadenKachelInput): LadenKachel | null {
  const chargers = input.charging?.chargers ?? [];
  if (chargers.length === 0) return null;
  const links = input.links ?? {};

  const zeilen: LadenZeile[] = [];
  let ladend = 0;
  let steckt = 0;
  let frei = 0;
  let getrennt = 0;
  let ladenKw: number | null = null;
  let ersteLadung: { label: string; note: string | null } | null = null;
  const hinweise: string[] = [];
  const kurz = input.schutz
    ? kuerzung(input.schutz.stand, input.schutz.config,
        autosAmSchutz(input.charging, nennKwVon(input.schutz.config?.chargePoints)))
    : null;
  if (kurz) hinweise.push(kurz.satz);

  for (const c of chargers) {
    // ⚠ Eine getrennte Wallbox sagt ihr Zeilenwort selbst; der Hinweis gilt den
    // verbundenen, an denen VoltPilot trotzdem nichts bewirkt.
    const sperre = c.connected ? ladepunktSperre(c, budgetFuer(input.charging, c)) : null;
    if (sperre && sperre.kind !== 'wird_eingerichtet') {
      hinweise.push(chargers.length > 1 ? `${chargerName(c)}: ${sperre.satz}.` : `${sperre.satz}.`);
    }
    const cons = c.connectors ?? [];
    const href = links.charger?.(c.chargePointId) ?? null;
    if (cons.length === 0) {
      // Eine Wallbox ohne gemeldeten Stecker ist trotzdem ein Ladepunkt.
      const verbunden = c.connected === true;
      if (!verbunden) getrennt += 1;
      zeilen.push({
        key: `cp:${c.chargePointId}`,
        label: chargerName(c),
        word: verbunden ? 'Noch kein Stecker gemeldet' : 'nicht verbunden',
        note: verbunden ? null : nichtVerbundenNote(c),
        tone: verbunden ? 'ruhig' : 'stoerung',
        kind: verbunden ? 'frei' : 'getrennt',
        kw: null,
        href,
      });
      continue;
    }
    for (const con of cons) {
      const z = ladeZustand(con, c);
      const laedt = LAEDT.has(z.kind);
      // ⚠ Der Messwert gehört NUR einem wirklich ladenden Stecker.
      const kw = z.kind === 'laedt' ? num(con.powerKw) : null;
      if (laedt) {
        ladend += 1;
        if (kw != null) ladenKw = round3((ladenKw ?? 0) + kw);
      } else if (z.kind === 'getrennt') {
        getrennt += 1;
      } else if (STECKT.has(z.kind)) {
        steckt += 1;
      } else {
        frei += 1;
      }
      // ⚠ Über einen Stecker an einer nicht verbundenen Wallbox weiß niemand etwas: nur die Folge, kein Grund der Box.
      const note = z.kind === 'getrennt'
        ? nichtVerbundenNote(c)
        : [z.reason, z.detail, seit(con.sessionSince)]
          .filter((s): s is string => s != null && s !== '')
          .join(' · ');
      const label = cons.length > 1
        ? `${chargerName(c)} · ${connectorName(con.connectorId)}`
        : chargerName(c);
      if (laedt && ersteLadung == null) {
        ersteLadung = { label, note: note === '' ? null : note };
      }
      zeilen.push({
        key: `cp:${c.chargePointId}#${con.connectorId}`,
        label,
        word: z.kind === 'getrennt' ? 'nicht verbunden' : z.word,
        note: note === '' ? null : note,
        tone: z.tone,
        kind: z.kind,
        kw,
        href,
      });
    }
  }

  const stecker = zeilen.length;
  const sortiert = sortiere(zeilen);
  // E6: ab der siebten Zeile stehen die Aktiven voll da, die Ruhenden
  // kollabieren auf einen Satz - eine Kachel ist keine Liste.
  const kollabiert = sortiert.length > VOLLE_ZEILEN;
  const sichtbar = kollabiert ? sortiert.filter((z) => LAEDT.has(z.kind)) : sortiert;
  const ruhend = sortiert.length - sichtbar.length;

  return {
    kopf: kopfSatz(ladend, stecker, ladenKw, getrennt, steckt, zeilen.length === 1 && getrennt === 1 ? zeilen[0].label : null),
    unterzeile: unterSatz(ladend, steckt, frei, getrennt, ersteLadung),
    zeilen: sichtbar,
    ruhendText: ruhend > 0 ? ruhendSatz(ruhend) : null,
    band: budgetBand(input.charging?.budget ?? null),
    hinweise,
    href: links.uebersicht?.() ?? null,
    ladenKw,
    ladend,
    steckt,
    getrennt,
    stecker,
  };
}

/**
 * Der Knoten „Laden" des Energieflusses (Konzept `vp-verbraucher-cockpit-k1`
 * §6, Captain-Entscheid E3): Σ kW und EIN Wort darunter.
 *
 * ⚠ Er wird aus der SCHON gerechneten Kachel-Sicht abgeleitet, nie aus einem
 * zweiten Durchlauf über die Stecker: Diagramm und Kachel dürfen über dieselbe
 * Wallbox nichts Verschiedenes behaupten (und die Kachel darf ausgeblendet sein,
 * ohne dass der Knoten seine Zahl verliert — E4 blendet nur die ZEILEN aus).
 *
 * Ehrlichkeit wie überall: `kw` ist `null`, solange keine Ladung gemessen wird
 * (nie eine 0), und sind ALLE Wallboxen getrennt, sagt der Knoten „Wallbox
 * getrennt" statt „kein Auto" — über ein Auto an einer stummen Wallbox wissen wir
 * nichts (die `kopfSatz`-Regel, hier in kurz).
 */
export function flussKnoten(view: LadenKachel | null | undefined): ChargingNodeOpts | null {
  if (!view) return null;
  const alleGetrennt = view.stecker > 0 && view.getrennt === view.stecker;
  const wort = view.ladend > 0
    ? 'lädt'
    : alleGetrennt
      ? view.stecker === 1
        ? 'nicht verbunden'
        : 'nicht verbunden'
      : view.steckt > 0
        ? 'Auto eingesteckt'
        : view.getrennt > 0
          ? 'nicht verbunden'
          : 'kein Auto';
  return {
    // Ein ladender Stecker OHNE Messwert lässt die Speiche laufen, aber die
    // Zahl bleibt ein Strich - es fliesst nachweislich etwas, wir wissen nur
    // nicht wie viel.
    kw: view.ladenKw,
    wort,
    aktiv: view.ladend > 0,
    count: view.stecker,
  };
}

/**
 * Aktive zuerst nach Leistung, danach die eingesteckten, dann die freien und
 * zuletzt die getrennten - die Reihenfolge der Aufmerksamkeit.
 */
/**
 * Die BEIDEN Lade-Kreise des Flussbildes (Cockpit Phase 1 / C2), getrennt nach
 * Anschlusspunkt:
 *
 *  * `haus` = die Wallboxen HINTER dem Hausanschluss - ihre Kilowatt stecken schon
 *    in der gemessenen Hauslast, ihr Kreis ist ein Abzweig VOM Haus.
 *  * `eigen` = die Wallboxen an einem EIGENEN Netzanschluss - sie stecken NICHT in
 *    dieser Messung, ihr Kreis hängt am Hub neben dem Haus.
 *
 * ⚠ Geschlüsselt wird auf `ChargePoint.connection`, den IST der BOX - dieselbe
 * Quelle, aus der der Server die Topologie-Rolle auflöst. `null` heisst „eine
 * ältere Box meldet es nicht" und wird als `haus` gelesen: die sichere
 * Richtung, denn genau so rechnet auch das Budget-Gesetz der Box.
 *
 * ⚠ Beide Hälften laufen durch DIESELBE {@link ladenKachel}-Ableitung, die auch
 * die Kachel rendert - ein zweiter Rechenweg für dieselben Kreise wäre die
 * Stelle, an der Kachel und Diagramm sich widersprechen könnten. Ohne einen
 * einzigen Ladepunkt sind beide `null` und das Diagramm ist zeichengleich zu
 * vorher.
 */
export function ladeFlussKnoten(charging: SiteCharging | null | undefined): {
  haus: ChargingNodeOpts | null;
  eigen: ChargingNodeOpts | null;
} {
  const chargers = charging?.chargers ?? [];
  if (chargers.length === 0) return { haus: null, eigen: null };
  const teil = (list: ChargePoint[]): ChargingNodeOpts | null =>
    list.length === 0
      ? null
      : flussKnoten(ladenKachel({ charging: { budget: charging?.budget ?? null, chargers: list } }));
  return {
    haus: teil(chargers.filter((c) => c.connection !== 'eigen')),
    eigen: teil(chargers.filter((c) => c.connection === 'eigen')),
  };
}

function sortiere(zeilen: LadenZeile[]): LadenZeile[] {
  const rang = (z: LadenZeile) =>
    LAEDT.has(z.kind) ? 0 : z.kind === 'getrennt' ? 3 : STECKT.has(z.kind) ? 1 : 2;
  return [...zeilen].sort((a, b) => {
    const ra = rang(a);
    const rb = rang(b);
    if (ra !== rb) return ra - rb;
    if (a.kw != null && b.kw != null && a.kw !== b.kw) return b.kw - a.kw;
    if (a.kw != null && b.kw == null) return -1;
    if (a.kw == null && b.kw != null) return 1;
    return a.label.localeCompare(b.label, 'de');
  });
}

function kopfSatz(
  ladend: number,
  stecker: number,
  kw: number | null,
  getrennt: number,
  steckt: number,
  einzelName: string | null,
): string {
  // Alles nicht verbunden: dann gibt es GAR KEINE aktuelle Aussage über Autos. Die Wallbox wird einmal
  // beim Namen genannt (Kopf), die Zeile darunter wiederholt ihn nicht.
  if (getrennt > 0 && getrennt === stecker) {
    return einzelName ? `${einzelName} nicht verbunden` : stecker === 1 ? 'Wallbox nicht verbunden' : 'Wallboxen nicht verbunden';
  }
  if (ladend === 0) {
    if (steckt > 0) return 'Eingesteckt · lädt gerade nicht';
    // ⚠ „Kein Auto" wäre eine Aussage auch über die getrennte Wallbox - über
    // deren Stecker weiß niemand etwas (Audit W-12).
    if (getrennt > 0) return getrennt === 1 ? 'Eine Wallbox nicht verbunden' : `${getrennt} Wallboxen nicht verbunden`;
    return 'Kein Auto eingesteckt';
  }
  const zahl = kw == null ? 'Leistung nicht messbar' : fmtNum(kw, 'kW');
  if (stecker === 1) return `Lädt · ${zahl}`;
  return `${ladend} von ${stecker} ${ladend === 1 ? 'lädt' : 'laden'} · ${zahl}`;
}

function unterSatz(
  ladend: number,
  steckt: number,
  frei: number,
  getrennt: number,
  ersteLadung: { label: string; note: string | null } | null,
): string | null {
  // Eine EINZELNE Ladung sagt ihre Geschichte, statt zu zählen. „Auto
  // eingesteckt" ist dabei keine Vermutung: wer lädt, steckt.
  if (ladend === 1 && steckt === 0 && getrennt === 0 && frei === 0) {
    const note = ersteLadung?.note;
    return note ? `Auto eingesteckt · ${note}` : 'Auto eingesteckt';
  }
  const teile: string[] = [];
  if (steckt > 0) teile.push(`${steckt} ${steckt === 1 ? 'wartet' : 'warten'}`);
  if (frei > 0) teile.push(`${frei} frei`);
  if (getrennt > 0) teile.push(`${getrennt} nicht verbunden`);
  return teile.length > 0 ? teile.join(' · ') : null;
}

function ruhendSatz(n: number): string {
  return n === 1 ? '1 weiterer Ladepunkt lädt gerade nicht' : `${n} weitere laden gerade nicht`;
}

/**
 * „Seit 27.09. 18:40 · VoltPilot steuert sie nicht“ - der letzte Kontakt über alle Boxen der Anlage;
 * ohne Kontakt „Noch nie gemeldet“. Kein Grund: den nennt die Geräteseite.
 */
function nichtVerbundenNote(c: ChargePoint): string {
  const a = wallboxAnbindung(c);
  const wann = a.seitText ? `${a.seitText[0].toUpperCase()}${a.seitText.slice(1)}` : 'Noch nie gemeldet';
  return `${wann} · VoltPilot steuert sie nicht`;
}
