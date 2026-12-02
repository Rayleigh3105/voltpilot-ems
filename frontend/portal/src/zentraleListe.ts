/**
 * Die VEREINTE „Ihre Geräte"-Liste der Anlagen-Zentrale (Konzept
 * `data/vp-anlagen-zentrale-konzept-h6` **§13 Revision 2**, Captain-Review
 * 20.08.2026, Entscheid **D6**).
 *
 * **Der behobene Befund war DOPPELUNG.** Der Einstieg stellte jedes Ding
 * zweimal dar: als Geräte-Kachel („Fronius Eco 27.0-3-S · WR 1 · misst: Dach
 * Süd") und, eine Karte tiefer, als Komponenten-Zeile („Dach Süd · gemessen
 * über Fronius Eco 27 · WR 1 · 21,2 kW"). Bei 1:1-Geräten - also jedem Fronius,
 * jeder Säule, jedem Zähler - ist das DIESELBE Information in zwei Formen; nur
 * der Hybrid (1 Gerät → 4 Komponenten) und der abgeleitete Hausverbrauch
 * rechtfertigen überhaupt zwei Ebenen.
 *
 * **Die Verschmelzung: Geräte sind der RAHMEN, Komponenten die ZEILEN.** Es ist
 * ausdrücklich eine RENDER-Änderung, kein Datenumbau - `plantModel`
 * (`komponenten.ts`) verknüpft jede Komponente längst mit ihrem Gerät
 * (`PlantDevice.componentIds`); die Seite rendert bloß `model.devices` statt
 * `model.groups`. Neu ist hier nur, was `plantModel` nicht kennt: die Säulen
 * aus `/chargers`, die Ausnahme-Karten und die Reihenfolge.
 *
 * **Warum Geräte führen und nicht Komponenten** (das revidiert w7 Variante A -
 * auf ausdrücklichen Wunsch des Captains, benannt statt still): ein Gerät ist
 * das, worauf man zeigen kann, und das, was eine SEITE hat. Umgekehrt erschiene
 * der Deye viermal, und die Box, „Neues Gerät gefunden" und die Säule hätten
 * gar keinen Wohnort - obwohl genau sie die Geräteseiten tragen.
 *
 * Rein + framework-frei (das `komponenten.ts`/`geraetSeite.ts`-Muster): die
 * Fläche rendert nur, was hier entschieden wird.
 */
import type { Device, EntityLocalSetup, SiteComponents, SiteSource } from './api';
import { deviceName } from './entityLabel';
import { fmtRelative } from './format';
import {
  ART_WORT,
  geraeteArtWort,
  geraetAdressierbar,
  chargerGeraetId,
  type GeraetTon,
} from './geraetSeite';
import type { ComponentHealth, PlantComponent, PlantModel } from './komponenten';
import { chargerName, type ChargePoint, type SiteCharging } from './ladepunkte';
import { komponenteIdOf } from './geraetAdresse';
import { boxSeiteHash, geraetSeiteHash, komponenteHash } from './nav';
import type { AdoptableSource } from './rollen';

/** Welche ART von Karte die Liste zeigt. */
export type KartenArt = 'box' | 'geraet' | 'ladepunkt' | 'neu' | 'verwaist';

/** Eine Karte der Liste - EIN Gerät (bzw. eine der zwei Ausnahmen). */
export interface GeraeteKarte {
  /** Stabiler Schlüssel; bei einem Gerät die Kennung auf der Box. */
  id: string;
  art: KartenArt;
  /** Der primäre Kundenname nach Geräte-Erlebnis D7. */
  titel: string;
  /** Technischer Hersteller/Modell-Name; unter dem Anzeigenamen. */
  technischerName?: string | null;
  /** „Hybrid-Wechselrichter · Hauptgerät" / „Ladesäule · 2 Stecker". */
  untertitel: string;
  /** Zustand MIT Zeitbezug („liefert Daten · vor 12 Sek."). */
  zustand: string;
  /**
   * Derselbe Zustand in seinen zwei Teilen - Wort und Zeitbezug -, für
   * Flächen, die sie getrennt setzen (die Aufbau-Tabelle: Wort fett, Zeit
   * darunter). Fehlt er, gilt `zustand` als Wort ohne Zeit.
   */
  zustandWort?: string;
  zustandZeit?: string | null;
  /**
   * Wann die Box die Quelle dieses Geräts zuletzt las (`/sources.readAt`, roh); null = unbekannt. Derselbe Zeitpunkt,
   * aus dem `zustandZeit` entsteht - der Anlagenkopf nennt damit das Alter der Werte, die er aus diesen Zeilen bildet.
   */
  gelesenAm?: string | null;
  ton: GeraetTon;
  /** VoltPilot steuert das Gerät, statt es abzulesen (`PlantDevice.nurGesteuert`): kein Grund zur Aufmerksamkeit. */
  nurGesteuert?: boolean;
  /** Die Adresse der Geräteseite; null = es gibt keine (nie ein Weg ins Leere). */
  href: string | null;
  /** Die Komponenten-Zeilen dieser Karte. */
  komponenten: PlantComponent[];
  /** Eine ruhige Zusatzzeile unter der Kopfzeile; null = keine. */
  zusatz: string | null;
  /** Nur bei `neu`: die gemeldete Quelle, die übernommen werden kann. */
  quelle?: AdoptableSource;
}

/** Der eine Satz über der Liste. `off` = grau, während die Anlage noch eingerichtet wird (S1/D5). */
export interface ZentraleSatz {
  ton: GeraetTon;
  text: string;
}

/** Der Ton einer Gesundheit - dieselbe Zuordnung wie überall. */
const HEALTH_TON: Record<ComponentHealth, GeraetTon> = {
  ok: 'ok',
  stale: 'warn',
  never: 'off',
  unknown: 'off',
};

/**
 * Das Zustandswort der BOX. Sie spricht bewusst anders als die Geräte an ihr:
 * eine Box ist mit VoltPilot VERBUNDEN, ein Gerät LIEFERT DATEN - zwei
 * verschiedene Tatsachen, die nie unter ein Wort fallen dürfen.
 */
function boxWort(health: ComponentHealth): string {
  switch (health) {
    case 'ok':
      return 'verbunden';
    case 'stale':
      return 'meldet sich gerade nicht';
    default:
      return 'wartet auf die erste Verbindung';
  }
}

function alter(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return fmtRelative(iso, new Date(now));
}

function mitZeit(wort: string, rel: string | null): string {
  return rel ? `${wort} · ${rel}` : wort;
}

/**
 * Ein Zustandswort klein am Satzanfang EINER ANDEREN Stelle (S2, Review-Nachbesserung): die
 * Zeilen-Zustände sind groß geschrieben, weil sie dort eine eigene Zeile beginnen - mitten im
 * Satz („„Wechselrichter" meldet sich gerade nicht.") braucht es den Kleinbuchstaben.
 */
function kleinErst(s: string): string {
  return s ? s.charAt(0).toLocaleLowerCase('de-DE') + s.slice(1) : s;
}

/** Der Zustand einer Karte: zusammengesetzt UND in seinen zwei Teilen. */
function zustandFelder(
  wort: string,
  rel: string | null,
): Pick<GeraeteKarte, 'zustand' | 'zustandWort' | 'zustandZeit'> {
  return { zustand: mitZeit(wort, rel), zustandWort: wort, zustandZeit: rel };
}

/** Der Satz unter der Säulen-Kopfzeile: „2 Stecker · 1 lädt". */
function steckerSatz(c: ChargePoint): string {
  const stecker = c.connectors ?? [];
  if (stecker.length === 0) return ART_WORT.ladepunkt;
  const laedt = stecker.filter((k) => k.charging).length;
  const teile = [ART_WORT.ladepunkt, `${stecker.length} Stecker`];
  if (laedt > 0) teile.push(`${laedt} lädt`);
  return teile.join(' · ');
}

/**
 * Die Komponente, die das Gerät SELBST ist - ihr Alias ist der Kundenname der
 * Karte. Nie der eines Bauteils, das nur ÜBER das Gerät gemessen oder an
 * seinem Ausgang geschaltet wird: ein umbenannter Netzanschluss oder ein
 * Verbraucher, der in der Liste vorn steht, gab sonst dem Wechselrichter
 * seinen Namen (der Deye hieß „Wallbox Garage", die Bearbeiten-Seite sagte
 * „SUN-12K-SG04LP3").
 *
 * Ein 1:1-Gerät hat genau eine Entität. Am Hauptgerät ist es der Speicher,
 * sonst die Erzeugung - Netz und Haus sind nie der Wechselrichter selbst.
 */
function eigeneKomponente(komponenten: PlantComponent[]): PlantComponent | undefined {
  const eigene = komponenten.filter((c) => c.aspect === 'main' && !c.io);
  if (new Set(eigene.map((c) => c.entityId)).size === 1) return eigene[0];
  return eigene.find((c) => c.role === 'storage') ?? eigene.find((c) => c.role === 'pv');
}

/** Die Eingabe der Liste - alles, was die Zentrale ohnehin lädt. */
export interface ZentraleListeInput {
  siteId: string;
  model: PlantModel;
  /** Die Geräteliste der Schale, auf diese Anlage gefiltert. */
  devices: Device[] | null;
  /** Bezugszeit der Geräteliste (`liveness.ts`); null = nie geladen. */
  devicesFetchedAt?: number | null;
  /** Die Referenz der EINEN Box; null = kein Weg auf eine Geräteseite. */
  boxRef: string | null;
  /**
   * Der gemeldete Bestand der Box (`/entities.localSetup`). Er trägt die
   * ART eines Geräts (`kind`/`role`) - **die Kennung tut das NICHT**: dass das
   * Hauptgerät `inverter` heisst, ist eine Konvention des Edge-Berichts, `kind`
   * ist der Fakt.
   */
  localSetup: EntityLocalSetup[] | null;
  /**
   * Der gemeldete Ist-Stand je Gerät (`/sources`) - er trägt den ZWEITEN
   * Frische-Anker: ein Gerät hinter der Box altert gegen `readAt`, nie gegen
   * den Status-Herzschlag der Box.
   */
  sources: SiteSource[] | null;
  /** `GET /sites/{id}/chargers`, fail-soft geholt; null = nicht gemeldet. */
  charging: SiteCharging | null;
  /**
   * Die Geräte, die die Box NICHT anwendet, je Komponente mit ihrem Grund
   * (`ablehnungenAus`, wörtlich von der Box). Ein solches Gerät wartet nicht
   * auf Daten - die Box liest es gar nicht; ohne die Angabe gilt das alte Wort.
   */
  abgelehnt?: ReadonlyMap<string, string> | null;
  /**
   * Trägt diese Anlage je eine angewandte Fassung (`components.appliedAt != null`)? Default `true`
   * hält bestehende Aufrufe unverändert. S1/D5: ohne je angewandte Fassung ist das Ersatzgerät ohne
   * Seite (Befund B2) KEIN Gerät, das „sich nicht meldet" - es ist die Einrichtung selbst.
   */
  everApplied?: boolean;
  now?: number;
}

/** Das Zustandswort eines Geräts, das die Box nicht anwendet (statt „Wartet auf die ersten Daten“). */
export const BOX_LIEST_NICHT = 'Box liest es nicht';

/** Der Satz zum Grund - derselbe Wortlaut wie an der Geräteseite (Einrichtung). */
export function ablehnungSatz(grund: string): string {
  return `Die Box wendet dieses Gerät nicht an: ${grund}.`;
}

/**
 * Die von der Box übersprungenen Geräte je Komponente (`rejectedReason` der
 * Komponenten-Zeilen; Schramm, KOSTAL PIKO 07.11.2026). Leer, wenn nichts
 * geladen ist - dann behauptet die Liste nichts.
 */
export function ablehnungenAus(components: SiteComponents | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const row of components?.components ?? []) {
    const grund = row.rejectedReason?.trim();
    if (grund) out.set(row.id, grund);
  }
  return out;
}

/**
 * Die Liste, in Lese-Reihenfolge: die EINE Box, dann die Geräte an ihr, dann
 * die Säulen, zuletzt die zwei AUSNAHME-Karten (ein Gerät ohne Komponente, eine
 * Komponente ohne Gerät). Die Ausnahmen stehen am Ende, weil sie Aufgaben sind
 * und der Normalfall zuerst gelesen wird.
 */
export function zentraleListe(input: ZentraleListeInput): GeraeteKarte[] {
  const now = input.now ?? Date.now();
  const { model, siteId, boxRef } = input;
  const karten: GeraeteKarte[] = [];

  // --- Die EINE VoltPilot-Box ------------------------------------------------
  const boxen = input.devices ?? [];
  // S1/D5 (Review-Nachbesserung): EIN Gerät kann nicht aktueller sein als die Box, die es liest - ohne
  // ihre Verbindung ist kein Wert dahinter neu. Der Geräte-Schleife unten gereicht, nie zweimal berechnet.
  let boxGesundheit: ComponentHealth | null = null;
  let boxAlter: string | null = null;
  if (boxen.length > 0) {
    const box = boxen.find((d) => d.externalRef === boxRef);
    if (box) {
      const health = boxHealth([box], input.devicesFetchedAt, now);
      boxGesundheit = health;
      boxAlter = box.lastSeenAt;
      const n = model.devices.length;
      karten.push({
      id: `box:${box.externalRef}`,
      art: 'box',
      titel: `VoltPilot-Box ${deviceName({ storedLabel: box.name }) || box.externalRef}`,
      untertitel: ART_WORT.box,
      ...zustandFelder(boxWort(health), alter(box.lastSeenAt, now)),
      ton: HEALTH_TON[health],
      href: boxRef ? boxSeiteHash(siteId, boxRef) : null,
      komponenten: [],
      zusatz:
        n === 0
          ? 'Vermittelt zwischen Ihren Geräten und VoltPilot — noch kein Gerät gemeldet.'
          : `Vermittelt zwischen Ihren Geräten und VoltPilot — ${n} ${
              n === 1 ? 'Gerät' : 'Geräte'
            } angebunden.`,
      });
    }
  }
  const boxOffline = boxGesundheit != null && boxGesundheit !== 'ok';

  // --- Die Geräte AN der Box -------------------------------------------------
  const komponenteVon = (id: string): PlantComponent | undefined =>
    model.components.find((c) => c.id === id);
  const quelleVon = (id: string) => (input.sources ?? []).find((s) => s.sourceId === id);
  const setupVon = (id: string) => (input.localSetup ?? []).find((l) => l.id === id);
  const leseZeit = (id: string) => quelleVon(id)?.readAt ?? null;
  const rolleVon = (id: string) => setupVon(id)?.role ?? quelleVon(id)?.role ?? null;
  // ⚠ Das HAUPTGERÄT führt: es trägt die Grundausstattung der Anlage (Speicher,
  // Netz, Haus), und eine Liste, die mit einem Nebengerät beginnt, liest sich,
  // als sei der Wechselrichter nachrangig. Innerhalb der zwei Klassen bleibt die
  // Reihenfolge des Modells - sie ist die des Geräts, nicht unsere.
  const geraete = [...model.devices].sort(
    (a, b) =>
      Number(setupVon(b.id)?.kind === 'inverter') -
      Number(setupVon(a.id)?.kind === 'inverter'),
  );
  for (const d of geraete) {
    const komponenten = d.componentIds
      .map(komponenteVon)
      .filter((c): c is PlantComponent => c != null);
    const art = setupVon(d.id)?.kind === 'inverter' ? 'hauptgeraet' : 'quelle';
    const customerName = eigeneKomponente(komponenten)?.alias?.trim();
    // Eine Komponente, die sich selbst trägt (noch an keinem gemeldeten Gerät), hat keine
    // Geräteseite - ihre Karte führt auf ihre Zeile im Anlagen-Modell.
    const eigeneKomponenteId = komponenteIdOf(d.id);
    // Die Box wendet das Gerät nicht an (sie liest seine Anbindung nicht): das sagt der Zustand, nicht
    // „Wartet auf die ersten Daten“. Liefert es trotzdem (eine andere Komponente derselben Karte), gilt das.
    const grund = d.health === 'ok' ? undefined
      : komponenten.map((c) => input.abgelehnt?.get(c.entityId)).find((g): g is string => Boolean(g));
    const titel = customerName || d.label;
    // S1/D5 (Befund B2): das generische Ersatzgerät ohne Seite (`dev:…`, Titel „Wechselrichter" nur
    // aus `fallbackDeviceLabel`, nie ein Kundenname) ist ohne je angewandte Fassung die Einrichtung
    // selbst, kein Gerät, das „sich nicht meldet" - EIN `ton: 'ok'` hier trägt Satz, Schritte-Liste,
    // Zeile UND den Aufmerksamkeits-Zähler gleichermaßen (keine vier verschiedenen Stellen).
    const istSetupPlatzhalter = !input.everApplied && !customerName && d.id.startsWith('dev:') && titel === 'Wechselrichter';
    // S1/D5 (Review-Nachbesserung): eine Box, die seit n Minuten nicht antwortet, kann kein Gerät
    // dahinter aktuell beliefert haben - „Liefert Daten" grün wäre unmöglich. Dieselbe Quelle (die
    // Box-Gesundheit oben) trägt deshalb auch die Geräte-Zeile, nicht ihr eigener, älterer Schnappschuss.
    const wegenBox = boxOffline && !grund && !d.nurGesteuert && !istSetupPlatzhalter;
    karten.push({
      id: d.id,
      art: 'geraet',
      titel,
      technischerName: customerName ? d.label : null,
      untertitel: geraeteArtWort(art, rolleVon(d.id), komponenten),
      // S7-Rest (Bericht §6.2/§6.13, D5 "EINE Ableitung"): `d.state` und sein Alter müssen aus
      // DERSELBEN Lesung kommen - sonst widerspricht "Meldet sich gerade nicht" einem "gerade eben"
      // aus einem älteren, separaten `/sources`-Schnappschuss (Fund an der Privathaus-Störungszeile).
      // `d.lastTelemetryAt` (vom selben Bauteil wie `d.health`/`d.state`) hat Vorrang; `leseZeit`
      // bleibt nur der Rückfall für Geräte ohne v2-Entität.
      ...(grund
        ? zustandFelder(BOX_LIEST_NICHT, null)
        : wegenBox
          ? zustandFelder('Meldet sich gerade nicht', alter(boxAlter, now))
          : zustandFelder(d.state, alter(d.lastTelemetryAt ?? leseZeit(d.id), now))),
      gelesenAm: leseZeit(d.id),
      ton: grund ? 'warn' : d.nurGesteuert || istSetupPlatzhalter ? 'ok' : wegenBox ? 'warn' : HEALTH_TON[d.health],
      nurGesteuert: grund ? false : d.nurGesteuert,
      href: eigeneKomponenteId
        ? komponenteHash(siteId, eigeneKomponenteId)
        : boxRef && geraetAdressierbar(d.id) ? geraetSeiteHash(siteId, boxRef, d.id) : null,
      komponenten,
      // R4: eine Karte OHNE Zeile sagt das - sonst stünde ein leerer Rahmen da.
      zusatz: grund ? ablehnungSatz(grund) : komponenten.length === 0 ? 'Misst noch nichts.' : null,
    });
  }

  // --- Die Ladesäulen (R7) ---------------------------------------------------
  for (const c of input.charging?.chargers ?? []) {
    const komponenten = c.entityId
      ? model.components.filter((k) => k.entityId === c.entityId)
      : [];
    karten.push({
      id: chargerGeraetId(c.chargePointId),
      art: 'ladepunkt',
      titel: chargerName(c),
      untertitel: steckerSatz(c),
      ...zustandFelder(c.connected ? 'verbunden' : 'getrennt', alter(c.lastSeen, now)),
      ton: c.connected ? 'ok' : 'warn',
      href: boxRef ? geraetSeiteHash(siteId, boxRef, chargerGeraetId(c.chargePointId)) : null,
      komponenten,
      zusatz: komponenten.length === 0 ? 'Die Ladeleistung verteilt das Lastmanagement.' : null,
    });
  }

  // --- Ausnahme 1: „Neues Gerät gefunden" (R5) -------------------------------
  for (const s of model.newlyReported) {
    karten.push({
      id: `neu:${s.id}`,
      art: 'neu',
      titel: 'Neues Gerät gefunden',
      untertitel: s.summary,
      zustand: 'noch keine Komponente',
      ton: 'warn',
      href: null,
      komponenten: [],
      zusatz: 'Übernehmen Sie es — dann erscheint hier seine Zeile.',
      quelle: s,
    });
  }

  // --- Ausnahme 2: „Nicht mehr verbunden" (R6) -------------------------------
  // Nur BEWIESEN verwaiste Pins: `plantModel` erfindet für sie bewusst kein
  // synthetisches Gerät, sie hätten sonst gar keinen Wohnort in dieser Liste.
  const verwaist = model.components.filter((c) => c.orphaned);
  if (verwaist.length > 0) {
    karten.push({
      id: 'verwaist',
      art: 'verwaist',
      titel: 'Nicht mehr verbunden',
      untertitel: `${verwaist.length} ${
        verwaist.length === 1 ? 'Komponente wartet' : 'Komponenten warten'
      } auf ihr Gerät`,
      zustand: 'zuletzt gemeldet',
      ton: 'warn',
      href: null,
      komponenten: verwaist,
      zusatz: null,
    });
  }

  return karten;
}

/**
 * Zustand EINER Box für den Aufbau-Baum (`aufbauBaum.ts`): dieselben Wörter
 * und dieselbe Frische-Regel wie die Box-Karte oben, nur je Box statt über
 * alle Boxen der Anlage zusammengefasst - im Baum steht jede Box für sich.
 */
export function boxLage(
  box: Device,
  fetchedAt: number | null | undefined,
  now: number = Date.now(),
): { ton: GeraetTon; zustand: string; zustandWort: string; zustandZeit: string | null } {
  const health = boxHealth([box], fetchedAt, now);
  const wort = boxWort(health);
  const rel = alter(box.lastSeenAt, now);
  return { ton: HEALTH_TON[health], zustand: mitZeit(wort, rel), zustandWort: wort, zustandZeit: rel };
}

/** Die Lebendigkeit der Box - der Anker ist ihr Status-Herzschlag (`liveness.ts`). */
function boxHealth(
  devices: Device[],
  fetchedAt: number | null | undefined,
  now: number,
): ComponentHealth {
  const at = fetchedAt == null ? now : Math.min(fetchedAt, now);
  let worst: ComponentHealth = 'ok';
  const rank: Record<ComponentHealth, number> = { ok: 0, unknown: 1, never: 2, stale: 3 };
  for (const d of devices) {
    const alterMs = d.lastSeenAt ? at - Date.parse(d.lastSeenAt) : null;
    const h: ComponentHealth =
      alterMs == null ? 'never' : alterMs <= 5 * 60_000 ? 'ok' : 'stale';
    if (rank[h] > rank[worst]) worst = h;
  }
  return worst;
}

/**
 * Der EINE Satz über der Liste (§13.2): Gesundheit statt der früheren
 * Vier-Zahlen-Kopfzeile. Er folgt der Regel von `komponenten.plantHeadline` -
 * grün NUR, wenn alle liefern; sonst bernstein, **und er nennt das schweigende
 * Gerät beim Namen** (dieselbe Mechanik wie der Cockpit-Satz).
 *
 * `everApplied` (S1/E7/D5, Konzept `vp-anlage-konzept-n1` §6.2/§6.13): ohne je
 * angewandte Fassung UND ohne Störung ist eine verbundene Box grau „Box
 * verbunden" - es gibt noch nichts, das „alles" wäre. Dieselbe Ableitung trägt
 * auch die Schritte-Liste und die gestrichelte Platzhalter-Zeile - EIN
 * Zustand, keine drei verschiedenen Sätze zur selben Lage (Befund B1).
 */
export function zentraleSatz(karten: GeraeteKarte[], everApplied = true): ZentraleSatz {
  const box = karten.find((k) => k.art === 'box');
  // Das generische Ersatzgerät ohne Seite (Befund B2) trägt ohne je angewandte Fassung schon hier
  // `ton: 'ok'` (`zentraleListe`, derselbe Parameter `everApplied`) - es ist die Einrichtung, noch
  // nicht ihr Ergebnis, und zählt deshalb nicht als still/gestört. EINE Ableitung (D5), nicht zwei.
  const geraete = karten.filter((k) => k.art === 'geraet' || k.art === 'ladepunkt');
  const neu = karten.filter((k) => k.art === 'neu').length;
  const verwaist = karten.find((k) => k.art === 'verwaist');

  if (!box && geraete.length === 0) {
    return {
      ton: 'warn',
      text: 'Noch kein Gerät verbunden.',
    };
  }

  const still = geraete.filter((g) => g.ton !== 'ok');
  const alleKlar = still.length === 0 && neu === 0 && !verwaist && box?.ton === 'ok';

  if (!everApplied && alleKlar) {
    return { ton: 'off', text: 'Box verbunden.' };
  }
  if (alleKlar && geraete.length > 0) {
    // Alles läuft - EIN Wort statt der Bauteil-Liste (Konzept: „Alles verbunden").
    return { ton: 'ok', text: 'Alles verbunden.' };
  }

  const teile: string[] = [];
  const boxOk = box?.ton === 'ok';
  const boxSatz = box ? (boxOk ? 'Box verbunden' : 'Ihre Box meldet sich gerade nicht') : null;
  if (boxSatz) teile.push(boxSatz);

  // Review-Nachbesserung (S2, erster Fund): eine stille Box ist EINE Störung, keine zwei - die
  // Geräte dahinter schweigen nur deshalb (`wegenBox` in der Geräte-Schleife oben), das ist eine
  // FOLGE, keine zweite, zu nennende Tatsache. Nur ohne Box-Störung wird ein stilles Gerät benannt.
  if (box && !boxOk) {
    // nichts weiter - der Box-Satz allein trägt die Lage.
  } else if (geraete.length === 0) {
    teile.push('noch kein Gerät gemeldet');
  } else if (still.length === 0) {
    const gesteuert = geraete.filter((g) => g.nurGesteuert).length;
    const liefern = geraete.length - gesteuert;
    if (gesteuert === 0) {
      teile.push(
        geraete.length === 1
          ? 'Ihr Gerät liefert Daten'
          : `alle ${geraete.length} Geräte liefern Daten`,
      );
    } else if (liefern === 0) {
      teile.push(
        gesteuert === 1
          ? 'Ihr Gerät wird von VoltPilot gesteuert'
          : `alle ${gesteuert} Geräte werden von VoltPilot gesteuert`,
      );
    } else {
      teile.push(
        `${liefern} ${liefern === 1 ? 'Gerät liefert' : 'Geräte liefern'} Daten, ` +
          `${gesteuert} ${gesteuert === 1 ? 'wird' : 'werden'} von VoltPilot gesteuert`,
      );
    }
  } else {
    // Die Regel von `plantHeadline`: das schweigende Gerät wird BENANNT. Klein weiter, nicht groß -
    // der Zustand steht hier MITTEN im Satz, nicht als eigene Zeile (Review-Nachbesserung, zweiter Fund).
    teile.push(
      still.length === 1
        ? `„${still[0].titel}" ${kleinErst(still[0].zustand.split(' · ')[0])}`
        : `${still.length} Geräte melden sich gerade nicht`,
    );
  }

  if (neu > 0) {
    teile.push(
      neu === 1 ? '1 neues Gerät wartet auf Übernahme' : `${neu} neue Geräte warten auf Übernahme`,
    );
  }
  if (verwaist) teile.push(verwaist.untertitel);

  const ton: 'ok' | 'warn' =
    (box && box.ton !== 'ok') || still.length > 0 || neu > 0 || verwaist ? 'warn' : 'ok';
  return { ton, text: `${teile.join(' · ')}.` };
}

/** Der Satz der Fußzeile, der den Register-Weg nennt (§6.2). */
export const REGISTER_VERWEIS =
  'Register lesen oder schreiben: auf der Seite des jeweiligen Geräts („Geräteseite").';

/** Das Leitwort der Liste und ihres Knopfs (D6). */
export const LISTE_TITEL = 'Ihre Geräte';
export const HINZUFUEGEN_LABEL = 'Gerät hinzufügen';
