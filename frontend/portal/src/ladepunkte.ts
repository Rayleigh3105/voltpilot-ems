// Die Ladepunkt-Fläche (Lastmanagement Stufe 3) - die EINE reine Schicht, aus
// der jede Zahl und jeder Satz über Wallboxen kommt.
//
// Grundlage sind die ABGENOMMENEN Mockups (`data/vp-ocpp-mockups-r5`): die
// Erklärtexte in §2b stehen hier WÖRTLICH, weil sie die Bau-Vorlage sind.
//
// ⚠ DREI Ehrlichkeitsregeln tragen dieses Modul:
//  1. Der deutsche Satz der BOX wird durchgereicht, nie neu formuliert. Budget,
//     Ausfall-Profil und die Warte-Gründe entstehen EINMAL im Lastmanagement
//     der Box; nur sie kennt die Zahlen dahinter. Wo dieses Modul selbst
//     formuliert, tut es das für Dinge, die die Box gar nicht kennt (die
//     Bedienung der Fläche).
//  2. Was nicht gemessen ist, wird nicht behauptet: ein fehlender Messwert ist
//     `null` und führt zu einem Satz ÜBER die Lücke, nie zu einer 0.
//  3. Warten ist kein Fehler. Grau = wartet/ruhig, immer MIT Grund; Bernstein =
//     die Wallbox selbst hat ein Problem. Es gibt keinen Alarm-Ton und kein
//     Pulsieren - die einzige Bewegung dieses Hauses ist `busy` im Admin-Puls.

import type { RahmenSoll } from './ladeparkRahmen';

/** Der Katalog-Typ einer Wallbox (seit Stufe 0 im Typkatalog). */
export const EV_CHARGER = 'ev-charger';

/**
 * Das Live-Fenster, in dem ein Messwert als AKTUELL gilt (Cockpit Phase 1 / E2).
 *
 * ⚠ Es ist ein bewusster ZWILLING von `api.ts` `ONLINE_WINDOW_MS`: dieses Modul
 * ist import-frei (jede Zahl und jeder Satz über Wallboxen kommt aus GENAU
 * hier), und `api.ts` hereinzuziehen hinge die reine Schicht an den ganzen
 * HTTP-Baum. Beide Zahlen zusammen ändern - `messwertAlterFensterStimmtMitApiUeberein`
 * in `ladepunkte.test.ts` liest sie beidseitig und fällt sonst um.
 */
const ONLINE_WINDOW_MS = 5 * 60 * 1000;

// ---------------------------------------------------------------------------
// Die Form, in der die api liefert (`GET /sites/{id}/chargers`)
// ---------------------------------------------------------------------------

export interface ChargeConnector {
  connectorId: number;
  status?: string | null;
  charging: boolean;
  allocatedKw?: number | null;
  reason?: string | null;
  reasonText?: string | null;
  nextTurn?: string | null;
  powerKw?: number | null;
  energyKwh?: number | null;
  socPct?: number | null;
  commandStatus?: string | null;
  readback?: string | null;
  readbackNote?: string | null;
  sessionSince?: string | null;
  /**
   * Die Bilanz DIESES Ladevorgangs (Cockpit Phase 1 / E2). `energyKwh` daneben
   * ist ein KUMULATIVES Register - was in der laufenden Sitzung geflossen ist,
   * weiss nur die Box. null = kein Ladevorgang / kein Register.
   */
  sessionKwh?: number | null;
  /**
   * Der Überschuss, ab dem „Nur Sonnenstrom“ diesen Stecker starten darf (kW).
   * Nur neben `reason: kein_ueberschuss`; `null` = nicht gemeldet, nie 0.
   */
  needKw?: number | null;
  /**
   * Die Wallbox hält die vorgegebene Ladegrenze dauerhaft nicht ein; das
   * Lastmanagement rechnet mit der gemessenen Leistung.
   */
  limitIgnored?: boolean | null;
  /**
   * Wann die Wallbox zuletzt MeterValues gemeldet hat - das ALTER von
   * `powerKw`/`energyKwh`/`socPct` (Cockpit Phase 1 / E2).
   *
   * ⚠ `null` heisst „nicht gemeldet" (ein älterer Box-Stand), NIE „gerade
   * eben": ohne den Stempel bleibt jede Fläche bei ihrem Vor-Phase-1-Verhalten,
   * statt eine Frische zu behaupten, die niemand gemessen hat.
   */
  meteredAt?: string | null;
  /** An diesem Stecker läuft „Jetzt voll laden" (Stufe 4). */
  boost?: boolean;
  /**
   * Das PSEUDONYM der Ladekarte dieses Ladevorgangs (P7) - der Wert, den die
   * BOX aus dem IdTag rechnet. Der Klartext verlässt sie nie.
   *
   * ⚠ Es ist NICHT der Bezug aus dem OCPP-Journal
   * (`OcppTransaction.startIdTagRef`): den pfeffert die Cloud ein zweites Mal,
   * dieselbe Karte trägt dort einen anderen Wert. Nur DIESER hier ist der, den
   * die Box wiedererkennt.
   *
   * `null`/abwesend = kein Ladevorgang, eine Wallbox ohne Karte, oder ein
   * älterer Box-Stand - nie eine erfundene Karte.
   */
  tagRef?: string | null;
}

export interface ChargePoint {
  deviceId: string;
  chargePointId: string;
  label?: string | null;
  priority: boolean;
  connected: boolean;
  vendor?: string | null;
  model?: string | null;
  firmware?: string | null;
  ready: boolean;
  note?: string | null;
  lastSeen?: string | null;
  /**
   * WO die Wallbox laut BOX hängt (Cockpit Phase 1 / C1) - das IST.
   *
   * ⚠ `null` heisst „eine ältere Box meldet es nicht" - weder `haus` noch
   * `eigen`: erst eine Meldung belegt, dass die Unterscheidung dort angekommen
   * ist. Was der KUNDE gewählt hat, steht in der Allowlist - Soll und Ist sind
   * zwei Aussagen.
   */
  connection?: ChargerConnection | null;
  entityId?: string | null;
  reportedAt?: string | null;
  /**
   * Die Bahn, die die BOX für diese Wallbox fährt (Echo im Herzschlag, Konzept k1
   * Regel 4, `docs/contracts/ladepunkt-quelle-echo.md`). `null` = eine ältere
   * Box meldet es nicht.
   */
  quelle?: QuellenEcho | null;
  /**
   * Hat die Box die Wahl je Wallbox übernommen? Der Server vergleicht Wahl und
   * Echo. DREIWERTIG: `null` = unbekannt (ältere Box, keine Wahl je Wallbox) -
   * nie „übernommen".
   */
  quelleUebernommen?: boolean | null;
  connectors?: ChargeConnector[] | null;
  /**
   * Das Maschinenwort neben `note` (z. B. `verdrahtung_fehlt`). Das Portal liest
   * nur das Wort, nie den Satz; `null` = eine ältere Box oder kein Satz.
   */
  noteCode?: string | null;
  /**
   * Die Kennungen, die an der Box dieser Wallbox gerade anklopfen.
   * ⚠ DREIWERTIG: `null` = unbekannt, nie „niemand klopft an“; `[]` = niemand.
   */
  rejected?: KlopftAn[] | null;
  /** Letzter Kontakt dieser Kennung an allen Boxen der Anlage; `null` = nie gesehen. */
  lastContactAt?: string | null;
  lastContactDeviceId?: string | null;
  /** Wann die Box ausgebaut wurde, wenn das nach dem letzten Kontakt war. */
  boxSwapAt?: string | null;
  /** Kennungen, die diese Wallbox vor „Ja, übernehmen“ trug (älteste zuerst). */
  formerIds?: string[] | null;
}

/** Eine Kennung, die an der Box anklopft und abgewiesen wurde. */
export interface KlopftAn {
  id: string;
  firstSeen: string;
  lastSeen: string;
  attempts: number;
}

/** Das Echo der Bahn einer Wallbox. */
export interface QuellenEcho {
  source: SurplusPolicy;
  minKw: number | null;
  storageRelease: boolean | null;
}

/** Die drei QUELLEN-Prioritäten des Kunden (Stufe 4, Mockups §2b). */
export type SurplusPolicy = 'nur_sonne' | 'sonne_zuerst' | 'schnell';

/** Wer den Sonnenüberschuss zuerst bekommt. */
export type StoragePriority = 'speicher_vor_auto' | 'auto_vor_speicher';

export interface ChargingBudget {
  deviceId: string;
  enabled: boolean;
  controlEnabled: boolean;
  controlNote?: string | null;
  gridLimitKw?: number | null;
  marginPct?: number | null;
  minPowerKw?: number | null;
  budgetKw?: number | null;
  allocatedKw?: number | null;
  reservedKw?: number | null;
  measuredKw?: number | null;
  siteLoadKw?: number | null;
  siteGridKw?: number | null;
  budgetMode?: string | null;
  budgetNote?: string | null;
  budgetBlind?: boolean;
  effLimitKw?: number | null;
  safeDefaultKw?: number | null;
  safeDefaultNote?: string | null;
  safeDefaultHolds?: boolean | null;
  safeWorstCaseKw?: number | null;
  maxHouseLoadKw?: number | null;
  connectorCount: number;
  // --- Stufe 4: die QUELLEN-Bahn, so wie die BOX sie fährt ---
  surplusPolicy?: string | null;
  storagePriority?: string | null;
  surplusActive?: boolean;
  surplusKw?: number | null;
  surplusMode?: string | null;
  surplusNote?: string | null;
  surplusBlind?: boolean;
  surplusTotalKw?: number | null;
  surplusBatteryKw?: number | null;
  sourceAllocatedKw?: number | null;
  /**
   * Port und Pfad, unter denen der OCPP-Server der Box lauscht - zusammen mit
   * ihrer LAN-Adresse der Endpunkt, den eine Wallbox anwählt.
   *
   * ⚠ DREIWERTIG: `null`/abwesend heißt „eine ältere Box meldet es nicht" ODER
   * „der Server lauscht gerade nicht" - nie Port 0. Eine Fläche, die einen
   * Port nennt, auf dem niemand antwortet, ist schlechter als eine, die
   * ehrlich nichts nennt.
   */
  ocppPort?: number | null;
  ocppUrlPath?: string | null;
  reportedAt?: string | null;
  /**
   * „Sonne + Speicher“ (06.10.2026): was die BOX gerade aus der Untergrenze
   * des Fahrplans macht. `null`/abwesend = eine ältere Box, oder keine Wallbox
   * fährt die Quelle.
   */
  storageRelease?: SpeicherFreigabe | null;
}

/**
 * Die Speicherfreigabe der Box („Sonne + Speicher“). Jede Zahl darf fehlen -
 * fehlend ist keine Null. `mode` ist das geschlossene Vokabular der Box
 * (`docs/contracts/v2/sonne-speicher-vectors.json`), `note` ihr Satz.
 */
export interface SpeicherFreigabe {
  active: boolean;
  kw?: number | null;
  floorSocPct?: number | null;
  socPct?: number | null;
  mode?: string | null;
  note?: string | null;
}

export interface SiteCharging {
  budget: ChargingBudget | null;
  chargers: ChargePoint[];
  /** Additiv: der OCPP-Anschluss je Box; `budget` bleibt die Bestandssicht. */
  budgets?: ChargingBudget[];
}

/** Die im Portal gepflegte Konfiguration (`GET/PUT /sites/{id}/charging-config`). */
export interface ChargingConfig {
  gridLimitKw: number | null;
  priorityChargePointIds: string[];
  /**
   * Die QUELLEN-Wahl (Stufe 4). null = der Kunde hat nichts gewählt und die Box
   * behält ihre eigene Einstellung - das ist NICHT dasselbe wie `schnell`.
   */
  surplusPolicy?: SurplusPolicy | null;
  storagePriority?: StoragePriority | null;
  /**
   * Der im Portal hinterlegte Ladepark-RAHMEN (P5/E10) — das SOLL.
   *
   * ⚠ `null` (und jedes einzelne `null`-Feld darin) heißt „das Portal äußert
   * sich dazu nicht und die Box behält ihre eigene Zahl" — die PATCH-Regel des
   * retained Dokuments —, NIE 0. Was die Box daraufhin wirklich rechnet, sagt
   * ihr Budget-Block (`LadeparkRahmen`, das IST).
   */
  frame?: RahmenSoll | null;
  /**
   * Die ALLOWLIST: die Kennungen, unter denen die Box eine Wallbox überhaupt
   * annimmt.
   *
   * ⚠ Sie FÜGT NUR HINZU. Eine leere Liste heißt hier „das Portal hat noch
   * keine eingetragen" - anders als beim Vorrang ist sie KEINE Aussage „keine
   * Wallbox". Eine Kennung hier WEGZULASSEN ist kein Löschen; das sagt
   * `removedChargePointIds` ausdrücklich.
   */
  chargePoints?: AllowedChargePoint[];
  /**
   * Die ZURÜCKGENOMMENEN Kennungen - die GRABSTEIN-Liste des Servers.
   *
   * ⚠ Sie reist in JEDEM folgenden Dokument an die Box mit, nicht einmal: das
   * retained Dokument wird als Ganzes ersetzt, also hätte eine nur einmal
   * genannte Löschung eine gerade offline gewesene Box nie erreicht. Eine
   * Kennung steht nie zugleich in `chargePoints` - ein erneutes Eintragen
   * belebt sie wieder. Ein ÄLTERES Backend sendet das Feld nicht.
   */
  removedChargePointIds?: string[];
  updatedAt?: string | null;
  updatedBy?: string | null;
  /** Der Schalter „Jede Phase schützen“. */
  phaseProtection?: boolean;
  /** Hauptsicherung je Phase in A; bleibt beim Ausschalten gespeichert. */
  mainFuseA?: number | null;
  /** Nachfrage, wenn Sicherung und vereinbarte Leistung nicht zusammenpassen. */
  mainFuseHint?: string | null;
  /** Die ans Register gebundenen Wallboxen, die keine OCPP-Kennung brauchen. */
  wallboxes?: unknown[];
  /**
   * „Sonne + Speicher“: die Reserve dieser Anlage in kWh über dem
   * Reservestapel des Speichers. `null` = keine eigene Angabe, es gilt
   * `storageReleaseReserveStandardKwh`. Ein älteres Backend sendet beides nicht.
   */
  storageReleaseReserveKwh?: number | null;
  storageReleaseReserveStandardKwh?: number | null;
}

/**
 * Eine im Portal eingetragene Wallbox. Alles außer der Kennung ist das, was
 * der Betreiber zufällig schon weiß - `null` heißt „unbekannt", nie 0.
 */
/**
 * WO eine Wallbox hängt (Cockpit Phase 1 / C1, Captain-Entscheid E5).
 *
 * `haus` = hinter dem Hausanschluss - der Normalfall: ihre Leistung steckt in
 * der Netzmessung der Anlage, das Budget-Gesetz der Box gilt für sie.
 * `eigen` = ein EIGENER Netzanschluss/Zähler: ihre Leistung steckt NICHT in
 * dieser Messung, sie darf dort also nicht zurückaddiert werden.
 */
export type ChargerConnection = 'haus' | 'eigen';

/**
 * Der SOLL-Anschluss einer eingetragenen Wallbox: `null` heisst „der Kunde hat
 * nichts gesagt" und die Box behält, was sie hat - NIE `eigen`.
 */
export interface AllowedChargePoint {
  chargePointId: string;
  label?: string | null;
  ratedKw?: number | null;
  connectors?: number | null;
  connection?: ChargerConnection | null;
  addedAt?: string | null;
  addedBy?: string | null;
  /** „Sonne + Speicher“ auf der Bahn nur_sonne (06.10.2026). */
  storageRelease?: boolean | null;
}

/** Die Antwort auf „Jetzt voll laden". */
export interface ChargingBoostResult {
  chargePointId: string;
  connectorId: number;
  active: boolean;
  requestedAt?: string | null;
  note: string;
}

// ---------------------------------------------------------------------------
// Die Bühne: das Budget-Band
// ---------------------------------------------------------------------------

/** Ein Abschnitt des Bandes. `hatched` = der Sicherheitsabstand. */
export interface BandSegment {
  id: 'gebaeude' | 'laden' | 'abstand' | 'frei';
  label: string;
  kw: number;
  hatched?: boolean;
}

export interface BudgetBand {
  /** Die Anschlussgrenze - das Ende des Bandes. null = nicht gepflegt. */
  limitKw: number | null;
  segments: BandSegment[];
  /** „246 kW von 277" - null, solange die Grenze fehlt. */
  headline: string | null;
  /** EIN Satz, der die Lage benennt (K1). */
  line: string;
  /** Der Satz der BOX über die Herkunft des Budgets, unverändert. */
  sourceLine: string | null;
  /** true = das Budget entstand NICHT aus einer frischen Messung. */
  blind: boolean;
}

/**
 * Die kW-Schreibweise der Ladepunkt-Flächen: HÖCHSTENS eine Nachkommastelle,
 * also „32 kW" und „22,5 kW".
 *
 * ⚠ Sie weicht bewusst von `format.fmtNum` ab (das rundet auf eine FESTE
 * Stelle, „32,0 kW") - eine Anschlussgrenze ist eine glatte Vertragszahl, und
 * die Ladepunkt-Flächen einer Seite müssen sie gleich schreiben. Wer eine neue
 * Ladepunkt-Zahl rendert, nimmt DIESE Funktion, keine eigene.
 */
export const kwText = (v: number): string =>
  `${new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(v)} kW`;

const KW = kwText;

/**
 * Das Band der Bühne. Es zeigt AUSSCHLIESSLICH, was gemessen bzw. gepflegt ist:
 * ohne Anschlussgrenze gibt es kein Band, und ohne gemessenen Netzbezug keinen
 * Gebäude-Abschnitt - dort steht dann ein Satz statt eines erfundenen Balkens.
 */
export function budgetBand(budget: ChargingBudget | null): BudgetBand | null {
  if (!budget) return null;
  const limit = num(budget.effLimitKw) ?? num(budget.gridLimitKw);
  const laden = num(budget.measuredKw) ?? num(budget.allocatedKw) ?? 0;
  const house = num(budget.siteLoadKw);
  const margin = limit != null && budget.marginPct ? (limit * budget.marginPct) / 100 : 0;
  // ⚠ Der Rest der Box ist `Netz − Laden` MIT Vorzeichen: bei Einspeisung ist
  // er negativ. Er belegt dann nichts am Anschluss - als Gebäude-Anteil
  // gerechnet machte er „frei" größer als die ganze Grenze (Audit W-14).
  const belegt = Math.max(house ?? 0, 0);
  const segments: BandSegment[] = [];
  if (house != null) segments.push({ id: 'gebaeude', label: 'Gebäude', kw: belegt });
  segments.push({ id: 'laden', label: 'Laden', kw: Math.max(laden, 0) });
  if (margin > 0) {
    segments.push({ id: 'abstand', label: 'Sicherheitsabstand', kw: margin, hatched: true });
  }
  if (limit != null) {
    const used = belegt + Math.max(laden, 0) + margin;
    if (limit - used > 0.05) {
      segments.push({ id: 'frei', label: 'Frei', kw: limit - used });
    }
  }
  const shown = belegt + Math.max(laden, 0);
  return {
    limitKw: limit,
    segments,
    headline: limit == null ? null : `${KW(shown)} von ${KW(limit)}`,
    line: bandLine(budget, house, laden),
    // ⚠ DURCHGEREICHT, nie neu formuliert: der Satz wird EINMAL auf der Box
    // geschrieben, und nur sie kennt die Zahlen dahinter.
    sourceLine: text(budget.budgetNote),
    blind: budget.budgetBlind === true,
  };
}

function bandLine(budget: ChargingBudget, house: number | null, laden: number): string {
  if (num(budget.gridLimitKw) == null && num(budget.effLimitKw) == null) {
    return 'Ihre Anschlussgrenze ist noch nicht hinterlegt - bis dahin gibt VoltPilot keine Ladeleistung frei.';
  }
  if (house == null) {
    return `Ihre Ladepunkte beziehen gerade ${KW(laden)}. Was das Gebäude zieht, misst diese Anlage noch nicht - das Ladebudget rechnet deshalb mit den hinterlegten Zahlen.`;
  }
  if (house < 0) {
    const ein = einspeisungKw(house, laden);
    return ein != null && ein > 0.05
      ? `Ihr Anschluss ist geschützt: Ihre Anlage speist gerade ${KW(ein)} ein, ${KW(laden)} Laden bleiben unter Ihrer Grenze.`
      : `Ihr Anschluss ist geschützt: Ihr Haus bezieht gerade keinen Netzstrom, ${KW(laden)} Laden bleiben unter Ihrer Grenze.`;
  }
  return `Ihr Anschluss ist geschützt: ${KW(house)} Gebäude und ${KW(laden)} Laden bleiben unter Ihrer Grenze.`;
}

/**
 * Was die Anlage gerade ins Netz speist - aus dem Rest der Box (`Netz − Laden`,
 * mit Vorzeichen) und der Ladeleistung zurückgerechnet: Netz = Rest + Laden.
 * `null`, solange der Rest nicht negativ ist (dann ist er wirklich Hauslast);
 * 0, wenn das Laden den Überschuss ganz aufnimmt.
 */
export function einspeisungKw(restKw: number | null | undefined, ladenKw: number): number | null {
  const rest = num(restKw);
  if (rest == null || rest >= 0) return null;
  return Math.max(0, -(rest + Math.max(ladenKw, 0)));
}

// ---------------------------------------------------------------------------
// Die Ladevorgangs-Zeilen
// ---------------------------------------------------------------------------

/** Grün = lädt · Grau = wartet/ruhig · Bernstein = die Wallbox hat ein Problem. */
export type LadeTone = 'laedt' | 'ruhig' | 'stoerung';

/**
 * Das MASCHINEN-Wort eines Ladepunkt-Zustands - die geschlossene Menge aus dem
 * abgenommenen Konzept (`vp-verbraucher-cockpit-k1` §4.2).
 *
 * Es steht NEBEN dem deutschen Wort, damit keine Fläche einen deutschen Satz
 * nach Stichworten durchsuchen muss (die Haus-Regel des `target_verdict`).
 */
export type LadeZustandKind =
  | 'getrennt'
  | 'frei'
  | 'startet'
  | 'laedt'
  | 'laedt_ohne_messung'
  | 'nimmt_nichts'
  | 'wartet'
  | 'saeule_pausiert'
  | 'auto_pausiert'
  | 'beendet'
  | 'stoerung'
  | 'nicht_verfuegbar'
  | 'reserviert'
  | 'kein_ladevorgang';

// Die gemeinsame Regel „ein Ladevorgang läuft“ und „Auto steckt, kein
// Ladevorgang“ wohnt in `ladeRegel.ts` - klein und ohne Abhängigkeiten, damit
// auch das erste Bild des Cockpits sie fragen kann, ohne diese Datei zu laden.
export { KEIN_LADEVORGANG_SATZ, keinLadevorgang, ladungLaeuft } from './ladeRegel';
import { KEIN_LADEVORGANG_SATZ, keinLadevorgang, ladungLaeuft } from './ladeRegel';

export interface LadeZustand {
  /** Das MASCHINEN-Wort des Zustands - worauf eine Fläche schlüsseln darf. */
  kind: LadeZustandKind;
  /** Das ZUSTANDS-WORT - nie nur eine Farbe (K5/K10). */
  word: string;
  /**
   * Dasselbe Wort OHNE die Übersteuerung („Lädt" statt „Lädt voll auf Ihren
   * Wunsch"). Für Flächen, die den Handeingriff daneben als eigene Angabe
   * nennen - sonst stünde er zweimal in einer Zeile.
   */
  basisWort: string;
  tone: LadeTone;
  /**
   * Läuft an DIESEM Ladevorgang eine „Laden pausieren"-Übersteuerung des
   * Kunden? (Verbrauchsmanagement v1 / P3b, Entscheid E5)
   *
   * ⚠ Abgeleitet aus dem MASCHINEN-Wort des Grundes (`handeingriff`), nie aus
   * dem deutschen Satz - die Haus-Regel des `target_verdict`. Es ist das
   * Geschwister von `boost`, und die zwei schliessen einander aus: die Box
   * hält je Stecker EINE Übersteuerung.
   */
  handeingriff: boolean;
  /** Der Grund, wo es einen gibt - der Satz der BOX, unverändert. */
  reason: string | null;
  /** Das Maschinen-Wort desselben Grundes (`kein_ueberschuss`, `budget`, …). */
  reasonCode: string | null;
  /**
   * Unser EIGENER Zusatz zum Zustand, wo der Zustand allein zu wenig sagt
   * („zuletzt 09:12", „voll oder Auto-Timer") - getrennt vom Satz der Box
   * gehalten, damit die zwei Herkünfte nie zu einer verschmelzen.
   */
  detail: string | null;
}

const ZUSTAND_WORT: Record<LadeZustandKind, string> = {
  getrennt: 'Säule getrennt',
  frei: 'Kein Auto eingesteckt',
  startet: 'Auto eingesteckt · startet',
  laedt: 'Lädt',
  laedt_ohne_messung: 'Lädt — Leistung nicht messbar',
  nimmt_nichts: 'Eingesteckt · nimmt gerade keinen Strom',
  wartet: 'Eingesteckt · wartet',
  saeule_pausiert: 'Eingesteckt · Säule pausiert',
  auto_pausiert: 'Auto pausiert',
  beendet: 'Ladung beendet · Auto noch eingesteckt',
  stoerung: 'Störung an der Säule',
  nicht_verfuegbar: 'Nicht verfügbar',
  reserviert: 'Reserviert',
  kein_ladevorgang: 'Eingesteckt · kein Ladevorgang',
};

/**
 * Grün = lädt, Bernstein = die Wallbox selbst hat ein Problem, sonst grau.
 *
 * ⚠ `beendet` ist GRAU, obwohl das Konzept „grün-grau ✓" notiert: dieses Haus
 * kennt drei Töne, und Grün heißt in jeder anderen Zeile „es fließt gerade".
 * Ein beendeter Ladevorgang fließt nicht mehr - ihn grün zu färben wäre genau
 * die Verwechslung, gegen die dieser Fix gebaut ist.
 */
const ZUSTAND_TON: Record<LadeZustandKind, LadeTone> = {
  getrennt: 'stoerung',
  frei: 'ruhig',
  startet: 'ruhig',
  laedt: 'laedt',
  laedt_ohne_messung: 'laedt',
  nimmt_nichts: 'ruhig',
  wartet: 'ruhig',
  saeule_pausiert: 'ruhig',
  auto_pausiert: 'ruhig',
  beendet: 'ruhig',
  stoerung: 'stoerung',
  nicht_verfuegbar: 'ruhig',
  reserviert: 'ruhig',
  // Bernstein: hier muss jemand etwas tun (neu einstecken), sonst lädt nichts.
  kein_ladevorgang: 'stoerung',
};

/** Unsere eigenen Zusätze - nur dort, wo der Zustand allein zu wenig sagt. */
const ZUSTAND_DETAIL: Partial<Record<LadeZustandKind, string>> = {
  // Beides ist möglich, und die Wallbox sagt nicht, welches - also wird nichts
  // geraten, sondern die Unschärfe benannt.
  auto_pausiert: 'voll oder Auto-Timer',
};

/**
 * DER ZUSTAND EINES LADEPUNKTS - die EINE Stelle, an der aus einem Herzschlag
 * ein Wort wird. Ladevorgänge-Seite und Cockpit lesen sie beide.
 *
 * ⚠ DIE TRAGENDE REGEL (Konzept `vp-verbraucher-cockpit-k1` §1.5/§4.2): DER
 * OCPP-STATUS ENTSCHEIDET DAS WORT, das `charging`-Flag der Box entscheidet
 * NUR den Budget-Anspruch. Die Box hält `charging` ausdrücklich auch für
 * `SuspendedEVSE` (unser eigenes Lastmanagement hält die Wallbox auf 0 kW) und
 * `SuspendedEV` (das Auto nimmt nichts) auf TRUE, weil die Sitzung lebt und
 * ihre Zuteilung nicht hin- und herwandern darf (`csms/model.go`
 * `ChargingStatus`). Wer das Flag als Wort liest, sagt „lädt" über ein Auto,
 * das GERADE VON UNS ausgebremst wird - und schreibt den Widerspruch
 * „lädt · wartet - Budget vergeben" in eine einzige Zeile.
 *
 * ⚠ OHNE gemeldeten Status gibt es kein OCPP-Wort. Dann - und NUR dann - fällt
 * diese Funktion auf das Flag zurück: einen Zustand zu behaupten, den niemand
 * gemeldet hat, wäre schlimmer. Der gefährliche Fall oben trägt seinen Status
 * per Konstruktion, das Loch geht dadurch also nicht wieder auf. Ein Wort
 * ausserhalb des OCPP-Vokabulars kann hier ohnehin nicht ankommen - der Ingest
 * verwirft es, statt es zu speichern (`ChargerStatusListener`).
 */
export function ladeZustand(
  con: ChargeConnector,
  point?: Pick<ChargePoint, 'connected' | 'lastSeen'> | null,
  nowMs?: number,
): LadeZustand {
  const kind = zustandKind(con, point, nowMs);
  // ⚠ Der Handeingriff wird am MASCHINEN-Wort erkannt, nicht am Satz. Er wird
  // NICHT an einen Zustand gebunden (anders als der Boost): eine pausierte
  // Ladung kann als `wartet`, `saeule_pausiert` oder `nimmt_nichts` gemeldet
  // werden - welches Wort die Wallbox wählt, ist ihre Sache, dass WIR sie halten,
  // ist unsere.
  const handeingriff = text(con.reason) === 'handeingriff';
  const boost = con.boost === true && (kind === 'laedt' || kind === 'laedt_ohne_messung');
  // ⚠ Eine übersteuerte Ladung SAGT es: eine volle Ladung, die niemand
  // angefordert hat, wäre ein stiller Bruch der eigenen Priorität des Kunden.
  // Sie sagt es aber NUR, wo wirklich geladen wird - „Lädt voll auf Ihren
  // Wunsch" über einem wartenden Stecker wäre dieselbe Lüge in Grün.
  // ⚠ Eine von HAND pausierte Ladung sagt es genauso - sonst läse sie sich als
  // „Eingesteckt · wartet", also als Leistungsmangel, und der Kunde suchte den
  // Fehler bei seiner Anlage statt bei seinem eigenen Knopf.
  const word = handeingriff
    ? 'Laden pausiert auf Ihren Wunsch'
    : boost
      ? 'Lädt voll auf Ihren Wunsch'
      : ZUSTAND_WORT[kind];
  let detail = ZUSTAND_DETAIL[kind] ?? null;
  if (kind === 'getrennt') {
    const seen = point?.lastSeen ? zeitpunktKurz(point.lastSeen, nowMs) : '';
    detail = seen === '' ? null : `zuletzt ${seen}`;
  } else if (messwertAlter(con, nowMs) === 'veraltet') {
    // ⚠ Die Lücke wird BENANNT, nicht verschwiegen: ohne diesen Satz sähe eine
    // Wallbox, die zu messen aufgehört hat, aus wie eine ohne Messung ab Werk.
    const seen = con.meteredAt ? clock(con.meteredAt) : '';
    detail = seen === '' ? 'Leistung veraltet' : `Leistung veraltet · zuletzt ${seen}`;
  }
  return {
    kind,
    word,
    handeingriff,
    // ⚠ Das Wort OHNE die Übersteuerung. Eine Fläche, die den Urheber schon
    // NEBEN dem Zustand nennt (die Jetzt-Zeile: „lädt 22,0 kW · Jetzt voll
    // laden"), sagte ihn sonst zweimal - dieselbe Regel, aus der `reason`
    // gegen das Basis-Wort verglichen wird.
    basisWort: ZUSTAND_WORT[kind],
    tone: ZUSTAND_TON[kind],
    // ⚠ Der Grund wird nur genannt, wenn er MEHR sagt als das Wort: der
    // Verteiler nennt einen ladenden Stecker selbst „lädt", und die Zeile
    // zweimal dasselbe sagen zu lassen ist Rauschen, kein Beleg. Verglichen
    // wird auch gegen das BASIS-Wort - eine übersteuerte Ladung trägt sonst
    // „lädt" unter „Lädt voll auf Ihren Wunsch".
    // ⚠ Bei einem Handeingriff steht der Urheber schon IM Wort - der Satz der
    // Box („pausiert — Handeingriff") wäre daneben dieselbe Aussage ein zweites
    // Mal, genau die Doppelung, gegen die `basisWort` gebaut ist.
    // ⚠ „Kein Ladevorgang“ trägt IMMER seinen Ausweg - auch von einer Box,
    // die den Satz noch nicht schickt.
    reason: kind === 'kein_ladevorgang'
      ? text(con.reasonText) ?? KEIN_LADEVORGANG_SATZ
      : handeingriff
        || sameWord(con.reasonText, word)
        || sameWord(con.reasonText, ZUSTAND_WORT[kind])
        ? null
        : text(con.reasonText),
    reasonCode: kind === 'kein_ladevorgang' ? 'kein_ladevorgang' : text(con.reason),
    detail,
  };
}

/**
 * Darf `powerKw` als AKTUELL gelesen werden? (Cockpit Phase 1 / E2)
 *
 * Die Box misst je Stecker über MeterValues; hört eine Wallbox damit auf (Funk
 * weg, Firmware hängt, das Auto ist abgesteckt und sie schweigt), bleibt die
 * zuletzt gemeldete Zahl im Herzschlag stehen. Bis Phase 1 konnte das keine
 * Fläche sehen - „lädt mit 11 kW" war dann eine Aussage über eine halbe Stunde
 * alte Zahl.
 *
 * Drei Antworten, und die dritte ist die tragende:
 * - `frisch` - innerhalb des Fensters, das dieses Haus überall „online" nennt.
 * - `veraltet` - älter, also KEIN aktueller Messwert mehr.
 * - `unbekannt` - die Box meldet den Stempel gar nicht (ein älterer Stand).
 *   Dann bleibt alles byte-identisch zum Vor-Phase-1-Verhalten: eine Frische zu
 *   BEHAUPTEN, die niemand gemessen hat, wäre die gefährlichere der beiden
 *   Auskünfte.
 */
export function messwertAlter(
  con: Pick<ChargeConnector, 'meteredAt'>,
  nowMs?: number,
): 'frisch' | 'veraltet' | 'unbekannt' {
  const stamp = text(con.meteredAt);
  if (stamp == null) return 'unbekannt';
  const t = Date.parse(stamp);
  if (!Number.isFinite(t)) return 'unbekannt';
  const now = nowMs ?? Date.now();
  return now - t <= ONLINE_WINDOW_MS ? 'frisch' : 'veraltet';
}

/**
 * Die Leistung, die eine Fläche als AKTUELL ausgeben darf - `null`, sobald der
 * Messwert nachweislich veraltet ist. Ohne Stempel unverändert der gemeldete
 * Wert (siehe `messwertAlter`).
 */
export function aktuelleLeistung(con: ChargeConnector, nowMs?: number): number | null {
  return messwertAlter(con, nowMs) === 'veraltet' ? null : num(con.powerKw);
}

function zustandKind(
  con: ChargeConnector,
  point?: Pick<ChargePoint, 'connected' | 'lastSeen'> | null,
  nowMs?: number,
): LadeZustandKind {
  // Was eine getrennte Wallbox tut, wissen wir gerade nicht - jedes Wort über
  // ihren Stecker wäre eine Behauptung.
  if (point && point.connected === false) return 'getrennt';
  // ⚠ Ein VERALTETER Messwert zählt wie gar keiner: sonst hiesse ein
  // stehengebliebenes Kilowatt weiterhin „lädt mit 11 kW". Die Zeile fällt
  // damit auf den Zustand zurück, den es dafür längst gibt
  // (`laedt_ohne_messung`) - kein neues Wort, keine neue Farbe.
  const power = aktuelleLeistung(con, nowMs);
  // Auto verbunden, aber kein Ladevorgang: kein „wartet“, denn worauf es
  // wartet, kommt nie - erst neu einstecken hilft.
  if (keinLadevorgang(con)) return 'kein_ladevorgang';
  switch (text(con.status)) {
    case 'Faulted':
      return 'stoerung';
    case 'Unavailable':
      return 'nicht_verfuegbar';
    case 'Reserved':
      return 'reserviert';
    case 'Available':
      return 'frei';
    case 'Preparing':
      return 'startet';
    case 'Finishing':
      return 'beendet';
    case 'SuspendedEV':
      return 'auto_pausiert';
    case 'SuspendedEVSE':
      // Die Zuteilung trennt die zwei Ursachen: bei 0 kW halten WIR die Wallbox
      // an (mit einem Grund, den die Box mitliefert), sonst hält sie selbst.
      return (num(con.allocatedKw) ?? 0) > 0.05 ? 'saeule_pausiert' : 'wartet';
    case 'Charging':
      if (power == null) return 'laedt_ohne_messung';
      return power > 0.05 ? 'laedt' : 'nimmt_nichts';
    default:
      // Kein gemeldeter Status - siehe die Rückfall-Regel im Kopf.
      if (con.charging) return power == null ? 'laedt_ohne_messung' : power > 0.05 ? 'laedt' : 'nimmt_nichts';
      return con.sessionSince ? 'wartet' : 'frei';
  }
}

export interface LadevorgangRow {
  key: string;
  /** „Wallbox Hof Nord · Stecker A" */
  title: string;
  /** Das MASCHINEN-Wort des Zustands - worauf eine Fläche schlüsseln darf. */
  kind: LadeZustandKind;
  /** Das ZUSTANDS-WORT - nie nur eine Farbe (K5/K10). */
  word: string;
  /** Dasselbe Wort ohne die Übersteuerung (siehe `LadeZustand.basisWort`). */
  basisWort: string;
  tone: LadeTone;
  /** Der Grund, wo es einen gibt - der Satz der Box, unverändert. */
  reason: string | null;
  /**
   * Das MASCHINEN-Wort desselben Grundes (`kein_ueberschuss`, `budget`, …).
   * Es steht NEBEN dem deutschen Satz, damit keine Fläche einen deutschen Satz
   * nach Stichworten durchsuchen muss - die Haus-Regel des `target_verdict`.
   * Ein Wort, das dieser Portal-Stand nicht kennt, reist als Datum mit und
   * begründet nichts.
   */
  reasonCode: string | null;
  /** Unser Zusatz zum Zustand („voll oder Auto-Timer", „Leistung veraltet · zuletzt 10:40"). */
  detail: string | null;
  /**
   * Gemessene Leistung; null = die Wallbox meldet keine (nie eine 0) ODER der
   * Messwert ist veraltet - dieselbe Altersregel wie Kachel und Karte
   * (`aktuelleLeistung`, Audit W-13).
   */
  powerKw: number | null;
  /** Zugeteilt; null = dieser Stecker ist nicht Teil der Entscheidung. */
  allocatedKw: number | null;
  /** Ladestand des Autos; null = nicht gemeldet oder so alt wie ein veralteter Messwert. */
  socPct: number | null;
  /** „seit 10:41" - null ohne laufende Sitzung. */
  since: string | null;
  /** „dran in ca. 2 Min." - null, wenn kein Termin berechenbar ist. */
  nextTurn: string | null;
  priority: boolean;
  /** Der Stecker, an dem dieser Ladevorgang hängt - für „Jetzt voll laden". */
  chargePointId: string;
  connectorId: number;
  /** Diese Ladung läuft auf Wunsch des Kunden, ohne die Quellen-Bahn. */
  boost: boolean;
  /**
   * Läuft hier ein Ladevorgang ({@link ladungLaeuft})? Ohne ihn bietet keine
   * Fläche „Schnell“, „Aus“ oder „bis Abstecken“ an - Server und Box lehnten ab.
   */
  ladungLaeuft: boolean;
  /** Läuft an dieser Ladung ein „Laden pausieren" des Kunden? (P3b) */
  handeingriff: boolean;
  /** Das Pseudonym der Karte, die hier lädt (P7); null = keine gemeldet. */
  tagRef: string | null;
  /**
   * Die Bahn, die die BOX für DIESE Wallbox fährt (Echo `ChargePoint.quelle`,
   * `docs/contracts/ladepunkt-quelle-echo.md`); `null` = eine ältere Box meldet
   * es nicht. Sie entscheidet, ob „Schnell“ hier etwas übersteuern kann
   * (`quellenBahnWirkt`).
   */
  bahn: SurplusPolicy | null;
}

/** Der Name einer Wallbox: der vergebene, sonst ihre Kennung (nie erfunden). */
export function chargerName(c: ChargePoint): string {
  const label = text(c.label);
  return label ?? c.chargePointId;
}

/** Stecker A/B/C statt „Connector 1" - der Kunde steht davor. */
export function connectorName(id: number): string {
  return id >= 1 && id <= 26 ? `Stecker ${String.fromCharCode(64 + id)}` : `Stecker ${id}`;
}

/**
 * Die Zeilen aller Ladevorgänge. Eine getrennte Wallbox liefert KEINE Zeilen -
 * was sie tut, wissen wir gerade nicht, und eine Zeile ohne Wissen wäre eine
 * Behauptung; ihr Zustand steht auf ihrer Komponenten-Karte.
 */
export function ladevorgangRows(chargers: ChargePoint[], nowMs?: number): LadevorgangRow[] {
  const rows: LadevorgangRow[] = [];
  for (const c of chargers) {
    if (!c.connected) continue;
    for (const con of c.connectors ?? []) {
      rows.push(rowFor(c, con, nowMs));
    }
  }
  return rows;
}

function rowFor(c: ChargePoint, con: ChargeConnector, nowMs?: number): LadevorgangRow {
  // ⚠ EINE Wortquelle: Wort, Ton und Grund kommen aus `ladeZustand`, damit
  // Ladevorgänge-Seite und Cockpit über dieselbe Sekunde nie Verschiedenes
  // behaupten können.
  const z = ladeZustand(con, c, nowMs);
  // ⚠ Ein veralteter Messwert steht nicht neben „Leistung nicht messbar" wie
  // ein neuer: Leistung UND Ladestand reisen mit demselben Stempel (`meteredAt`).
  const veraltet = messwertAlter(con, nowMs) === 'veraltet';
  return {
    key: `${c.chargePointId}#${con.connectorId}`,
    title: `${chargerName(c)} · ${connectorName(con.connectorId)}`,
    kind: z.kind,
    word: z.word,
    basisWort: z.basisWort,
    tone: z.tone,
    reason: z.reason,
    reasonCode: z.reasonCode,
    detail: z.detail,
    powerKw: aktuelleLeistung(con, nowMs),
    allocatedKw: num(con.allocatedKw),
    socPct: veraltet ? null : num(con.socPct),
    since: con.sessionSince ? `seit ${clock(con.sessionSince)}` : null,
    nextTurn: turnIn(con.nextTurn, nowMs),
    priority: c.priority === true,
    chargePointId: c.chargePointId,
    connectorId: con.connectorId,
    boost: con.boost === true,
    ladungLaeuft: ladungLaeuft(con),
    handeingriff: z.handeingriff,
    tagRef: con.tagRef ?? null,
    bahn: asPolicy(c.quelle?.source),
  };
}

/** Sagt der Grund dasselbe wie das Zustands-Wort? Dann bleibt er weg. */
function sameWord(reason: string | null | undefined, word: string): boolean {
  return (reason ?? '').trim().toLowerCase() === word.trim().toLowerCase();
}

/** „dran in ca. 2 Min." - null, wenn kein Termin gemeldet wurde. */
export function turnIn(iso: string | null | undefined, nowMs?: number): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const minutes = Math.round((t - (nowMs ?? Date.now())) / 60000);
  if (minutes <= 0) return 'dran in Kürze';
  return `dran in ca. ${minutes} Min.`;
}

/** Der ehrliche Leerlauf: keine erfundenen Nullzeilen (Mockups Fläche 1). */
export function idleLine(charging: SiteCharging): string | null {
  if (ladevorgangRows(charging.chargers).some((r) => r.tone !== 'ruhig' || r.since)) return null;
  const plugs = charging.budget?.connectorCount ?? 0;
  if (plugs <= 0) return 'Gerade lädt niemand.';
  return `Gerade lädt niemand - alle ${plugs} Stecker sind frei.`;
}

// ---------------------------------------------------------------------------
// Die Wallbox selbst
// ---------------------------------------------------------------------------

export type ChargerState = 'angemeldet' | 'getrennt' | 'nie_gesehen';

export interface ChargerView {
  state: ChargerState;
  word: string;
  tone: LadeTone;
  /** Die FOLGE, nicht nur die Tatsache (Mockups Fläche 3). */
  detail: string;
}

export function chargerView(c: ChargePoint): ChargerView {
  if (c.connected && c.ready) {
    return {
      state: 'angemeldet',
      word: 'angemeldet',
      tone: 'laedt',
      detail: 'Die Wallbox ist verbunden und hat ihr Sicherheitsprofil bestätigt.',
    };
  }
  if (c.connected) {
    // ⚠ Verbunden ist nicht eingerichtet: ohne bestätigtes Sicherheitsprofil
    // ist die Wallbox nicht grün (Audit W-05) - der Satz der Box sagt, warum.
    const note = text(c.note);
    return {
      state: 'angemeldet',
      word: note ? 'nimmt keine Ladegrenzen an' : 'wird eingerichtet',
      tone: note ? 'stoerung' : 'ruhig',
      detail: note ?? 'Die Wallbox ist verbunden; ihr Sicherheitsprofil wird gerade hinterlegt.',
    };
  }
  if (!c.lastSeen) {
    return {
      state: 'nie_gesehen',
      word: 'noch nie gesehen',
      tone: 'ruhig',
      detail:
        'Diese Wallbox hat sich noch nicht gemeldet. Während der Einrichtung ist das normal - die Wallbox wählt VoltPilot selbst an.',
    };
  }
  return {
    state: 'getrennt',
    word: 'getrennt',
    tone: 'stoerung',
    detail:
      'Die Verbindung zu dieser Wallbox steht gerade nicht. Sie lädt weiter, begrenzt sich dabei aber selbst auf ihr hinterlegtes Sicherheitsprofil.',
  };
}

// ---------------------------------------------------------------------------
// Regelt VoltPilot diese Wallbox gerade? (Audit vp-ocpp-haushalt W-01/W-05/W-12)
// ---------------------------------------------------------------------------

/**
 * Warum VoltPilot an einer Wallbox gerade NICHTS bewirkt - in der Reihenfolge, in
 * der die Gründe einander schlagen:
 *
 * - `nie_gemeldet` / `getrennt`: die Wallbox schweigt. `connected=false` gewinnt
 *   vor jedem Status (Vektor-Fall `getrennt`) - was sie tut, weiß niemand.
 * - `nicht_freigegeben`: die BOX schreibt keine Ladegrenzen
 *   (`ChargingBudget.controlEnabled=false`, ab Werk) - die Wallbox lädt voll.
 * - `keine_grenzen`: die Wallbox hat ihr Sicherheitsprofil abgelehnt oder hält
 *   die Grenze nicht (`ready=false` mit Satz der Box, Rücklesung `abweichend`).
 * - `wird_eingerichtet`: verbunden, das Sicherheitsprofil ist noch nicht
 *   bestätigt (`ready=false` ohne Satz) - auch dann wirkt noch keine Grenze.
 */
export type LadepunktSperreKind =
  | 'nie_gemeldet'
  | 'getrennt'
  | 'nicht_freigegeben'
  | 'keine_grenzen'
  | 'verdrahtung_fehlt'
  | 'wird_eingerichtet';

export interface LadepunktSperre {
  kind: LadepunktSperreKind;
  /** Der eine Satz über der Karte, ohne Schlusspunkt. */
  satz: string;
  /** Was daraus folgt - zugleich der Grund an den gesperrten Knöpfen. */
  folge: string;
}

/** Die Sätze der Sperre - EINE Quelle für Laden-Karte, Cockpit, Geräteseite und Assistent. */
export const SPERRE_SATZ = {
  nie_gemeldet: 'Nicht verbunden – die Wallbox hat sich noch nicht gemeldet',
  getrennt: 'Nicht verbunden',
  verdrahtung_fehlt: 'Verbunden, aber noch nicht gesteuert – der Anschluss der Wallbox fehlt',
  nicht_freigegeben: 'VoltPilot regelt diese Wallbox noch nicht – sie lädt mit voller Leistung',
  keine_grenzen: 'Diese Wallbox nimmt keine Ladegrenzen an – VoltPilot kann sie nicht steuern',
  wird_eingerichtet: 'Die Wallbox wird gerade eingerichtet – VoltPilot steuert sie noch nicht',
} as const satisfies Record<LadepunktSperreKind, string>;

const SPERRE_FOLGE: Record<LadepunktSperreKind, string> = {
  nie_gemeldet: 'Sobald sie sich bei Ihrer VoltPilot-Box meldet, erscheint hier ihr Zustand.',
  getrennt: 'Was sie gerade tut, weiß VoltPilot nicht – ein Eingriff käme nicht an.',
  nicht_freigegeben: 'Bis die Steuerung an Ihrer VoltPilot-Box freigegeben ist, wirkt keine Ladewahl.',
  keine_grenzen: 'Ladewahl und Eingriffe wirken an dieser Wallbox nicht.',
  verdrahtung_fehlt: 'Bis der Anschluss angegeben ist, lädt sie ungesteuert und Ihre Ladewahl wirkt nicht.',
  wird_eingerichtet: 'Sobald sie ihr Sicherheitsprofil bestätigt hat, wirkt Ihre Ladewahl.',
};

/** Das Maschinenwort der Box für „die Verdrahtung aller Stecker fehlt“ (`ocpp-chargers-gruende.md`). */
export const NOTE_VERDRAHTUNG_FEHLT = 'verdrahtung_fehlt';

/** Das Budget der Box, an der diese Wallbox hängt (`budgets`), sonst die Bestandssicht. */
export function budgetFuer(
  charging: Pick<SiteCharging, 'budget' | 'budgets'> | null | undefined,
  cp: Pick<ChargePoint, 'deviceId'>,
): ChargingBudget | null {
  return (charging?.budgets ?? []).find((b) => b.deviceId === cp.deviceId) ?? charging?.budget ?? null;
}

/**
 * Regelt VoltPilot diese Wallbox gerade? `null` = ja, soweit gemeldet.
 *
 * ⚠ Ohne Budget-Block (eine Box, die noch nichts gemeldet hat) behauptet diese
 * Funktion keine fehlende Freigabe - fehlend ist kein `false`.
 */
export function ladepunktSperre(
  cp: Pick<ChargePoint, 'connected' | 'ready' | 'note' | 'lastSeen' | 'connectors'> & Partial<Pick<ChargePoint, 'noteCode' | 'lastContactAt'>>,
  budget: Pick<ChargingBudget, 'controlEnabled'> | null | undefined,
  nowMs?: number,
): LadepunktSperre | null {
  const sperre = (kind: LadepunktSperreKind, satz: string = SPERRE_SATZ[kind]): LadepunktSperre => ({
    kind,
    satz,
    folge: SPERRE_FOLGE[kind],
  });
  if (!cp.connected) {
    // ⚠ Der letzte Kontakt gilt über alle Boxen der Anlage: eine Wallbox, die sich nur an der ausgebauten
    // Box meldete, ist nicht „nie gemeldet“.
    const zuletzt = text(cp.lastSeen) ?? text(cp.lastContactAt);
    if (!zuletzt) return sperre('nie_gemeldet');
    const seit = zeitpunktKurz(zuletzt, nowMs);
    return sperre('getrennt', seit ? `${SPERRE_SATZ.getrennt} seit ${seit} Uhr` : SPERRE_SATZ.getrennt);
  }
  if (budget && budget.controlEnabled === false) return sperre('nicht_freigegeben');
  // ⚠ Fehlende Verdrahtung ist ein eigener Zustand mit EINER Frage, kein „nimmt keine Ladegrenzen an“:
  // die Wallbox kann sie annehmen, sobald der Anschluss angegeben ist. Nur das Maschinenwort zählt.
  if (!cp.ready && cp.noteCode === NOTE_VERDRAHTUNG_FEHLT) return sperre('verdrahtung_fehlt');
  const abweichend = (cp.connectors ?? []).some((con) => con.readback === 'abweichend');
  if (abweichend || (!cp.ready && text(cp.note))) return sperre('keine_grenzen');
  if (!cp.ready) return sperre('wird_eingerichtet');
  return null;
}

/** Der Befund der Box, dass eine Wallbox dauerhaft mehr zieht, als vorgegeben ist (`limit_ignored`). */
export const GRENZE_NICHT_GEHALTEN = {
  satz: 'Die Wallbox hält die vorgegebene Ladegrenze nicht ein',
  folge:
    'Sie zieht dauerhaft mehr. VoltPilot rechnet deshalb mit dem gemessenen Wert, die anderen Ladepunkte bekommen nur, was daneben frei ist. Prüfen Sie die Firmware der Wallbox beim Hersteller.',
} as const;

export function haeltGrenzeNicht(cp: Pick<ChargePoint, 'connected' | 'connectors'>): boolean {
  return cp.connected && (cp.connectors ?? []).some((con) => con.limitIgnored === true);
}

// ---------------------------------------------------------------------------
// Verbunden? Die Zustände einer Wallbox in EINEM Wortschatz (VOE-261)
// ---------------------------------------------------------------------------

/**
 * Warum eine Wallbox nicht verbunden ist - in der Reihenfolge, in der die Gründe einander schlagen:
 * die Box selbst schweigt · eine andere Kennung klopft an · die Box wurde nach dem letzten Kontakt
 * getauscht · sie hat sich nie gemeldet · sie war schon einmal da.
 */
export type NichtVerbundenUrsache = 'box_offline' | 'klopft_an' | 'box_tausch' | 'nie_gemeldet' | 'zuvor_gesehen';

export interface WallboxAnbindung {
  /** Die Wallbox ist verbunden (Herzschlag der Box: `connected`). */
  verbunden: boolean;
  ursache: NichtVerbundenUrsache | null;
  /** Der letzte Kontakt (ISO), über alle Kennungen und Boxen; `null` = nie gesehen. */
  seit: string | null;
  /** „seit 27.09. 18:40“ oder `null` ohne Kontakt. */
  seitText: string | null;
  /** Der EINE Satz zur Ursache, ohne Folgesatz; leer, solange sie verbunden ist. */
  satz: string;
  /** Die Kennung, die anklopft (jüngste zuerst), sonst `null`. */
  klopft: KlopftAn | null;
}

/** Die jüngste anklopfende Kennung - die, die der Kunde gerade erlebt. */
export function klopftAn(cp: Pick<ChargePoint, 'rejected'>): KlopftAn | null {
  const liste = (cp.rejected ?? []).filter((k) => text(k.id));
  if (!liste.length) return null;
  return liste.reduce((a, b) => (Date.parse(b.lastSeen) > Date.parse(a.lastSeen) ? b : a));
}

/** Der letzte Kontakt einer Wallbox: der der Anlage, sonst der Stand der Box. */
export function letzterKontakt(cp: Pick<ChargePoint, 'lastContactAt' | 'lastSeen'>): string | null {
  return text(cp.lastContactAt) ?? text(cp.lastSeen);
}

/**
 * @param boxOffline  Schweigt die Box, an der die Wallbox hängt? `null` = unbekannt - nie „offline“.
 */
export function wallboxAnbindung(
  cp: Pick<ChargePoint, 'connected' | 'lastSeen' | 'lastContactAt' | 'rejected' | 'boxSwapAt'>,
  boxOffline: boolean | null = null,
  nowMs?: number,
): WallboxAnbindung {
  const seit = letzterKontakt(cp);
  const zeit = seit ? zeitpunktKurz(seit, nowMs) : '';
  const seitText = zeit ? `seit ${zeit}` : null;
  const klopft = klopftAn(cp);
  if (cp.connected) return { verbunden: true, ursache: null, seit, seitText: null, satz: '', klopft: null };
  const art = (ursache: NichtVerbundenUrsache, satz: string): WallboxAnbindung =>
    ({ verbunden: false, ursache, seit, seitText, satz, klopft });
  if (boxOffline === true) {
    return art('box_offline', 'Ihre VoltPilot-Box ist nicht erreichbar - darum weiß VoltPilot nichts über die Wallbox.');
  }
  if (klopft) {
    return art('klopft_an', `Unter der Kennung ${klopft.id} meldet sich eine Wallbox. Ist es diese?`);
  }
  if (text(cp.boxSwapAt)) {
    const tausch = zeitpunktKurz(cp.boxSwapAt as string, nowMs);
    return art(
      'box_tausch',
      `Die Wallbox hat die neue Box noch nicht gefunden.${zeit ? ` Zuletzt gemeldet: ${zeit}, an der alten Box.` : ''} Seit dem Box-Tausch (${tausch}) steuert VoltPilot sie nicht.`,
    );
  }
  if (!seit) return art('nie_gemeldet', 'Die Wallbox hat sich noch nie gemeldet. Prüfen Sie Adresse und Kennung in der Wallbox.');
  return art('zuvor_gesehen', `Die Wallbox meldet sich nicht mehr bei Ihrer Box${zeit ? ` (zuletzt ${zeit})` : ''}. Prüfen Sie Strom und Netzwerk der Wallbox.`);
}

/** Ein Befund für „Zustand der Anlage“: eine Wallbox, die nicht verbunden oder nicht gesteuert ist. */
export interface WallboxBefund {
  chargePointId: string;
  name: string;
  /** `warn`: sie war schon da oder lädt ungesteuert; `off`: noch nie gemeldet (Einrichtung, kein Alarm). */
  state: 'warn' | 'off';
  detail: string;
}

/**
 * Je Wallbox, die nicht verbunden oder nicht gesteuert ist, EIN Befund; verbundene und gesteuerte
 * (und die noch eingerichtet werden) nennen sich nicht.
 */
export function wallboxBefunde(charging: Pick<SiteCharging, 'chargers' | 'budget' | 'budgets'> | null | undefined, nowMs?: number): WallboxBefund[] {
  const out: WallboxBefund[] = [];
  for (const cp of charging?.chargers ?? []) {
    const name = chargerName(cp);
    if (!cp.connected) {
      const a = wallboxAnbindung(cp, null, nowMs);
      out.push({
        chargePointId: cp.chargePointId,
        name,
        state: a.seit ? 'warn' : 'off',
        detail: a.seitText ? `nicht verbunden ${a.seitText}` : 'noch nie gemeldet',
      });
      continue;
    }
    const sperre = ladepunktSperre(cp, budgetFuer(charging, cp), nowMs);
    if (sperre && sperre.kind !== 'wird_eingerichtet') {
      out.push({ chargePointId: cp.chargePointId, name, state: 'warn', detail: 'verbunden, aber nicht gesteuert' });
    } else if (haeltGrenzeNicht(cp)) {
      out.push({ chargePointId: cp.chargePointId, name, state: 'warn', detail: 'hält die Ladegrenze nicht ein' });
    }
  }
  return out;
}

/** Das Wort der Technik-Zeile: „Verbunden und gesteuert“ NUR, wenn verbunden und die Grenzen angenommen sind. */
export function technikWort(
  cp: Pick<ChargePoint, 'connected' | 'ready' | 'note' | 'lastSeen' | 'connectors' | 'chargePointId'> & Partial<Pick<ChargePoint, 'noteCode' | 'lastContactAt'>>,
  budget: Pick<ChargingBudget, 'controlEnabled'> | null | undefined,
): string {
  if (!cp.connected) return `Kennung ${cp.chargePointId} · nicht verbunden`;
  return ladepunktSperre(cp, budget) ? 'Verbunden · noch nicht gesteuert' : 'Verbunden und gesteuert';
}

/** Ein Vorschlag für die eine Frage nach dem Anschluss, aus der Nennleistung. */
export interface Anschluss {
  phasen: 1 | 3;
  ampere: number;
}

/** Nennleistung (kW) → Anschluss: 3,7 kW 1×16 A, 7,4 kW 1×32 A, 11 kW 3×16 A, 22 kW 3×32 A. */
const ANSCHLUSS_VORSCHLAG: Array<{ kw: number; anschluss: Anschluss }> = [
  { kw: 3.7, anschluss: { phasen: 1, ampere: 16 } },
  { kw: 7.4, anschluss: { phasen: 1, ampere: 32 } },
  { kw: 11, anschluss: { phasen: 3, ampere: 16 } },
  { kw: 22, anschluss: { phasen: 3, ampere: 32 } },
];

/** `null` = die Nennleistung passt zu keiner gängigen Bauform: nichts vorschlagen, nie raten. */
export function anschlussVorschlag(ratedKw: number | null | undefined): Anschluss | null {
  const kw = num(ratedKw);
  if (kw == null) return null;
  const treffer = ANSCHLUSS_VORSCHLAG.find((v) => Math.abs(v.kw - kw) / v.kw <= 0.05);
  return treffer ? { ...treffer.anschluss } : null;
}

/** „3 Phasen · 16 A“ */
export function anschlussText(a: Anschluss): string {
  return `${a.phasen} ${a.phasen === 1 ? 'Phase' : 'Phasen'} · ${a.ampere} A`;
}

/** Der Rumpf für `PUT …/wiring` - Spannung ist die Netzspannung 230 V je Phase. */
export function anschlussRumpf(a: Anschluss): { phases: number[]; voltageV: number; maxCurrentA: number } {
  return { phases: Array.from({ length: a.phasen }, (_, i) => i + 1), voltageV: 230, maxCurrentA: a.ampere };
}

export interface WartetAufSonne {
  /** Der Überschuss, der gerade übrig ist (kW), sonst `null`. */
  uebrigKw: number | null;
  /** Ab diesem Überschuss startet die Wallbox (kW). */
  startKw: number;
}

/**
 * „Wartet auf Sonne“ gilt ab dem Einstecken: ein Auto steckt, kein Ladevorgang läuft und die Box nennt als
 * Grund `kein_ueberschuss` MIT der Schwelle. Ohne gemeldete Schwelle (`needKw`) steht hier nichts - fehlend ist keine Null.
 */
export function wartetAufSonne(
  cp: Pick<ChargePoint, 'connected'>,
  con: Pick<ChargeConnector, 'reason' | 'needKw' | 'charging' | 'status'> | null | undefined,
  budget: Pick<ChargingBudget, 'surplusTotalKw' | 'surplusKw'> | null | undefined,
): WartetAufSonne | null {
  if (!cp.connected || !con) return null;
  if (text(con.reason) !== 'kein_ueberschuss') return null;
  if (/available|unavailable|faulted|charging/i.test(con.status ?? '')) return null;
  const start = num(con.needKw);
  if (start == null || start <= 0) return null;
  const uebrig = num(budget?.surplusTotalKw) ?? num(budget?.surplusKw);
  return { uebrigKw: uebrig == null ? null : Math.max(0, uebrig), startKw: start };
}

/** Die ruhige Zeile statt toter Knöpfe: die gespeicherte Wahl wartet. */
export function wahlWartetSatz(wahl: string, bis: 'verbunden' | 'anschluss'): string {
  return `Ihre Wahl bleibt gespeichert: ${wahl}. Sie wirkt, ${bis === 'verbunden' ? 'sobald die Wallbox verbunden ist' : 'sobald der Anschluss angegeben ist'}.`;
}

// ---------------------------------------------------------------------------
// Regeln & Ausfall-Schutz (Mockups Fläche 4, Texte §2b WÖRTLICH)
// ---------------------------------------------------------------------------

export const LADEPARK_LINE =
  'Verteilt die verfügbare Leistung Ihres Netzanschlusses dynamisch und fair auf alle ladenden Fahrzeuge. Was Gebäude und Anlage gerade ziehen, wird laufend abgezogen, damit die Summe am Netzanschluss in der Grenze bleibt.';

export const LADEPARK_SUBLINE = 'Anschlussgrenze und Vorrang stellen Sie unter Steuerung → Laden.';

export const PV_UEBERSCHUSS_LINE =
  'Ihre Fahrzeuge laden bevorzugt mit Sonnenstrom, der sonst ins Netz fließen würde. Reicht der Überschuss nicht, entscheidet Ihre Priorität, ob Netzstrom dazukommt.';

/** Ohne PV wird die Karte SICHTBAR ausgegraut - mit Grund, nie versteckt. */
export const PV_UEBERSCHUSS_OHNE_PV = 'Auf dieser Anlage nicht verfügbar - sie hat keine PV.';

export const VERTEILUNG_TEXT =
  'Dynamisch fair: Alle ladenden Fahrzeuge teilen sich die verfügbare Leistung gleichmäßig - laufend neu berechnet, wenn Gebäude oder Fahrzeuge sich ändern. Reicht sie nicht für alle, wechseln sich Fahrzeuge alle 15 Minuten ab.';

export const VORRANG_TEXT =
  'Vorrang-Wallboxen bekommen zuerst ihre volle Leistung - z. B. für Einsatz- oder Dienstfahrzeuge. Alle anderen teilen sich fair den Rest.';

export const VORRANG_OHNE_AUSWAHL =
  'Zurzeit hat keine Wallbox Vorrang - alle fair. Mit Vorrang lädt die gewählte Wallbox zuerst voll; die Wartezeit der anderen steigt, und genau das sagen wir dort dann ehrlich an.';

// ---------------------------------------------------------------------------
// PV-Überschussladen (Stufe 4) - Mockups §2a/§2b, Texte WÖRTLICH
// ---------------------------------------------------------------------------

/** Die Kunden-Wörter der drei Prioritäten. Sie leben HIER und nirgends sonst. */
export const POLICY_LABEL: Record<SurplusPolicy, string> = {
  nur_sonne: 'Nur Sonnenstrom',
  sonne_zuerst: 'Sonne zuerst, Netz wenn günstig',
  schnell: 'Schnell laden',
};

export const POLICY_HELP: Record<SurplusPolicy, string> = {
  nur_sonne:
    'Geladen wird ausschließlich Ihr Überschuss. Zieht eine Wolke auf, pausiert das Laden, statt Netzstrom zu kaufen.',
  sonne_zuerst:
    'Der Überschuss wird immer zuerst genutzt. Netzstrom kommt nur dazu, wenn ein Fahrzeug sonst stehen bliebe - so werden Fahrzeuge planbar voll.',
  schnell: 'Volle verfügbare Leistung, Quelle egal. Die Anschlussgrenze gilt natürlich weiter.',
};

/** Die Vorgabe INNERHALB der Karte - nicht die einer Anlage, die nie gefragt wurde. */
export const POLICY_DEFAULT: SurplusPolicy = 'sonne_zuerst';

export const POLICY_FOOTER =
  'Gilt für alle Wallboxen. Einen einzelnen Ladevorgang übersteuern Sie an seiner Zeile mit „Jetzt voll laden".';

export const STORAGE_LABEL: Record<StoragePriority, string> = {
  speicher_vor_auto: 'Speicher vor Auto',
  auto_vor_speicher: 'Auto vor Speicher',
};

export const STORAGE_HELP: Record<StoragePriority, string> = {
  speicher_vor_auto:
    'Der Speicher nimmt den Überschuss zuerst; die Fahrzeuge bekommen, was übrig bleibt.',
  auto_vor_speicher:
    'Die Fahrzeuge bekommen den Überschuss zuerst; der Speicher wird währenddessen auf den Rest begrenzt.',
};

/** Ein Wort, das wir nicht kennen, wird NICHT zu einer Auswahl. */
export function asPolicy(v: string | null | undefined): SurplusPolicy | null {
  return v === 'nur_sonne' || v === 'sonne_zuerst' || v === 'schnell' ? v : null;
}

export function asStorage(v: string | null | undefined): StoragePriority | null {
  return v === 'speicher_vor_auto' || v === 'auto_vor_speicher' ? v : null;
}

/**
 * Der SATZ der Box über die Quellen-Bahn, unverändert durchgereicht.
 *
 * ⚠ Er entsteht EINMAL im Lastmanagement der Box; nur sie kennt die Zahlen
 * dahinter, und zwei Renderings desselben Urteils könnten es sonst verschieden
 * sagen (die Regel des Einspeise-Wächters, hier ein weiteres Mal).
 */
export function surplusLine(budget: ChargingBudget | null): string | null {
  return text(budget?.surplusNote);
}

/**
 * Der KOMBINATIONS-STREIFEN (Mockups §2b, wörtlich): wie die zwei Bahnen
 * ineinandergreifen, mit den ECHTEN Zahlen dieser Anlage.
 *
 * Ohne aktive Quellen-Bahn gibt es nichts zu kombinieren - dann ist es EINE
 * Grenze, und ein Streifen über zwei wäre erfunden.
 */
export function kombinationsStreifen(budget: ChargingBudget | null): string | null {
  if (!budget || budget.surplusActive !== true) return null;
  const quelle = num(budget.surplusKw);
  const physisch = num(budget.budgetKw);
  if (quelle == null || physisch == null) return null;
  return (
    // Kurz und ohne Großbuchstaben-Betonung („WIE VIEL … WOHER“) - dieselbe Aussage, dieselben Zahlen.
    `Zwei Grenzen gelten zugleich: Ihr Anschluss lässt jetzt ${KW(physisch)} zu, Ihre Sonne liefert ` +
    `${KW(quelle)}. Es gilt die niedrigere Grenze - Anschlussgrenze und Ausfall-Schutz bleiben immer bestehen.`
  );
}

/**
 * Wie viel der aktuellen Ladeleistung die Sonne deckt.
 *
 * ⚠ Es ist eine STANDORT-Aussage, nie eine Solarquote je Fahrzeug: Strom ist am
 * Hub nicht etikettiert (Mockups §1a). null, solange nichts gedeckt wird.
 */
export function sonnenDeckung(budget: ChargingBudget | null): string | null {
  const kw = num(budget?.sourceAllocatedKw);
  if (kw == null || kw <= 0.05) return null;
  return `${KW(kw)} davon deckt gerade Ihre Sonne`;
}

/** Ohne PV ist die Karte SICHTBAR ausgegraut - mit Grund, nie versteckt. */
export function ueberschussVerfuegbar(hasPv: boolean, charging: SiteCharging): boolean {
  return hasPv && charging.chargers.length > 0;
}

// --- „Jetzt voll laden" ----------------------------------------------------

/**
 * Hält eine Quellen-Bahn DIESE Wallbox an der Sonne? Nur dann gibt es für
 * „Schnell“ etwas zu übersteuern.
 *
 * ⚠ Die Bahn der SÄULE geht vor dem Block der Anlage. Seit P5 schreibt das
 * Portal „Womit laden“ je Wallbox und keine Vorgabe der Anlage mehr; eine Box vor
 * dem Fix leitete `surplusActive` aber allein aus dieser (leeren) Vorgabe ab
 * und meldete `false`, während sie ein Auto auf „Nur Sonne“ ohne Sonne bei
 * 0 kW hielt - „Schnell“ war genau dort grau, wo es helfen sollte. Das Echo je
 * Wallbox (Konzept k1 Regel 4) nennt die Bahn, die die Box wirklich fährt, und
 * gilt damit auch für die Boxen im Feld.
 *
 * Eine Wallbox auf `schnell` ist ausgenommen, auch wenn eine Nachbarwallbox die
 * Bahn des Standorts aufspannt (`lastmgmt.splitExempt`). Ohne Echo (ältere Box)
 * bleibt nur der Block der Anlage.
 */
export function quellenBahnWirkt(
  budget: Pick<ChargingBudget, 'surplusActive'> | null | undefined,
  row: Pick<LadevorgangRow, 'bahn'>,
): boolean {
  if (row.bahn === 'schnell') return false;
  if (row.bahn === 'nur_sonne' || row.bahn === 'sonne_zuerst') return true;
  return budget?.surplusActive === true;
}

/**
 * Der Knopf wird NUR angeboten, wo er etwas ändern kann: ein laufender
 * Ladevorgang, den die Quellen-Bahn wirklich zurückhält. Ein Knopf, der
 * strukturell nichts bewirkt, ist Lärm - und wo er fehlt, sagt
 * {@link schnellWirktNichtGrund} warum.
 */
export function boostbar(budget: ChargingBudget | null, row: LadevorgangRow): boolean {
  // ⚠ Zuerst die Regel des Servers: ohne laufenden Ladevorgang endete der Knopf in seinem 409.
  if (!row.ladungLaeuft) return false;
  if (!quellenBahnWirkt(budget, row)) return false;
  if (row.boost) return false;
  // ⚠ Geprüft wird das MASCHINEN-Wort, nie der deutsche Satz: der trägt bei
  // „kein Überschuss" zusätzlich die Priorität und passte auf keinen Vergleich.
  return row.tone === 'laedt' || row.reasonCode === 'kein_ueberschuss' || row.kind === 'wartet';
}

/**
 * WARUM „Schnell“ an diesem Ladevorgang nichts ändern kann - der eine Satz
 * statt eines stummen grauen Knopfs (Portal-Regel: keine unsichtbare
 * Voraussetzung ohne Ausweg). `null`, solange {@link boostbar} ihn anbietet
 * oder schon eine Übersteuerung läuft.
 *
 * ⚠ Geschlüsselt auf die MASCHINEN-Wörter (Bahn, Zustand), nie auf den Satz
 * der Box. Ohne Zeile (kein Stecker gemeldet) fragt der Aufrufer mit `null`.
 */
export function schnellWirktNichtGrund(
  budget: ChargingBudget | null,
  row: LadevorgangRow | null,
): string | null {
  if (!row) return 'Schnell gilt für eine laufende Ladung.';
  if (row.boost || boostbar(budget, row)) return null;
  if (row.kind === 'kein_ladevorgang') return KEIN_LADEVORGANG_SATZ;
  if (!row.ladungLaeuft) {
    if (row.kind === 'startet') return 'Schnell geht, sobald die Ladung begonnen hat.';
    if (row.kind === 'beendet') return 'Diese Ladung ist beendet. Schnell gilt für eine laufende Ladung.';
    return 'Schnell gilt für eine laufende Ladung.';
  }
  if (!quellenBahnWirkt(budget, row)) {
    // Ohne Echo (ältere Box) weiß das Portal nur, dass die Box keine Bahn meldet - mehr wird nicht behauptet.
    return row.bahn === 'schnell'
      ? 'Schnell ändert gerade nichts: Diese Ladung wartet nicht auf die Sonne, sie lädt schon so schnell es geht.'
      : 'Schnell ändert gerade nichts: Für diese Ladung meldet die Box keine Sonnen-Vorgabe.';
  }
  switch (row.kind) {
    case 'auto_pausiert':
      return 'Schnell ändert gerade nichts: Das Auto nimmt keinen Strom an (voll oder Auto-Timer).';
    case 'nimmt_nichts':
      return 'Schnell ändert gerade nichts: Das Auto nimmt gerade keinen Strom.';
    case 'saeule_pausiert':
      return 'Schnell ändert gerade nichts: Die Wallbox hält die Ladung selbst an.';
    case 'startet':
      return 'Schnell geht, sobald die Ladung begonnen hat.';
    case 'beendet':
      return 'Diese Ladung ist beendet. Schnell gilt für eine laufende Ladung.';
    default:
      return `Schnell geht gerade nicht: ${row.word}.`;
  }
}

/**
 * Die Folgenliste des Haus-Dialogs (Mockups §2b, WÖRTLICH) - inklusive der zwei
 * Punkte, die sagen, was GLEICH bleibt.
 */
export function boostFolgen(): string[] {
  return [
    'Dieser Ladevorgang lädt ab sofort mit voller verfügbarer Leistung - auch mit Netzstrom.',
    'Ihre Überschuss-Priorität bleibt für alle anderen Ladevorgänge unverändert.',
    'Anschlussgrenze, Sicherheitsabstand und Ausfall-Schutz gelten weiter - daran ändert dieser Knopf nichts.',
    `Gilt, bis das Fahrzeug voll ist, längstens ${LADEPUNKT_DECKEL_MIN / 60} Stunden - danach gilt wieder Ihre Priorität.`,
  ];
}

export const BOOST_INTRO = 'Sie übersteuern Ihre Überschuss-Priorität für diesen einen Ladevorgang.';

// --- Der HANDEINGRIFF je Ladepunkt (Verbrauchsmanagement v1, P3a) ----------
//
// Der Boost bekommt hier seine ZWEITE Fläche: bis Paket P3a lag er allein auf
// *Fahrplan › Ladevorgänge* (vier Klicks, andere Seite - Befund S6 des
// Konzepts `vp-verbrauchsmgmt-konzept-v1`), jetzt steht er zusätzlich im
// Menü „Eingreifen ▾" der Jetzt-Zeile.
//
// ⚠ Es entsteht KEIN zweiter Mechanismus und KEINE zweite Wortquelle: beide
// Flächen lesen diese Funktionen, und beide rufen denselben
// `POST /charging-boost`. Was ein Ladepunkt-Eingriff heisst, was er tut und wie
// er endet, steht damit genau einmal im Haus.

/**
 * Was das Zeilen-Menü eines Ladepunkts anbieten kann.
 *
 * ⚠ `laden_pausieren` (der Session-Deckel 0, Konzept §4.6 / Entscheid E5) ist
 * seit Paket **P3b** dabei - das GESCHWISTER des Boosts, nicht ein zweiter
 * Mechanismus: dieselbe Route, dieselbe Bindung an EINEN Ladevorgang, dasselbe
 * „Automatik fortsetzen" als Rückweg.
 */
export type LadepunktAktion = 'voll_laden' | 'laden_pausieren' | 'resume';

/** Die Beschriftungen des Menüs (Mockups §4, Frame „Eingreifen-Bottom-Sheet"). */
export const LADEPUNKT_LABEL: Record<LadepunktAktion, string> = {
  voll_laden: 'Jetzt voll laden (nur diese Ladung)',
  laden_pausieren: 'Laden pausieren',
  resume: 'Automatik fortsetzen',
};

/**
 * Der Deckel der Box für einen Ladepunkt-Eingriff OHNE Dauer (Vertrag
 * `mqtt-charging-boost.schema.json`, `minutes`: ABWESEND = 240 Minuten, jeder
 * größere Wunsch wird geklemmt). Er gilt jedem Aufruf ohne Minuten, der NICHT
 * „bis Abstecken" sagt - etwa „Jetzt voll laden" auf *Fahrplan › Ladevorgänge*.
 */
export const LADEPUNKT_DECKEL_MIN = 240;

/**
 * Der Deckel der Box für die Wahl „bis Abstecken" (Vertrag, `until_unplug`:
 * „14 Stunden statt 4"). Die Fläche sendet dafür `untilUnplug: true`, die Box
 * hält bis zum Ende der Sitzung und begrenzt nur eine Sitzung, die niemand
 * beendet - jede Fläche sagt diesen Deckel, statt ein Ende allein beim
 * Abstecken zu versprechen (Audit W-10).
 */
export const LADEPUNKT_ABSTECKEN_DECKEL_MIN = 14 * 60;

/** „14 Std" - der Deckel von „bis Abstecken" im Wort der Dauer-Chips. */
export const LADEPUNKT_ABSTECKEN_DECKEL_TEXT = `${LADEPUNKT_ABSTECKEN_DECKEL_MIN / 60} Std`;

/** Die Wahl „bis Abstecken" - mit ihrem Deckel, nie ohne. */
export const BIS_ABSTECKEN = `bis Abstecken, höchstens ${LADEPUNKT_ABSTECKEN_DECKEL_TEXT}`;

/**
 * Der Rumpf-Teil einer Dauer-Wahl für `POST /charging-boost`: Minuten ODER
 * „bis Abstecken" (`untilUnplug`), nie beides. Ohne das Feld klemmte die Box
 * „bis Abstecken" auf 4 Stunden.
 */
export function boostDauer(minutes: number | null): { minutes: number } | { untilUnplug: true } {
  return minutes == null ? { untilUnplug: true } : { minutes };
}

/** Das Ende eines Eingriffs ohne Dauer: „zum Abstecken, spätestens 15:10". */
export function bisAbsteckenSatz(spaetestens: string): string {
  return `zum Abstecken, spätestens ${spaetestens}`;
}

/** Die zweite Zeile je Menü-Eintrag - sie sagt die FOLGE, nicht die Tatsache. */
export const LADEPUNKT_HINWEIS: Record<LadepunktAktion, string> = {
  voll_laden: `Netzstrom erlaubt. Endet beim Abstecken, spätestens nach ${LADEPUNKT_ABSTECKEN_DECKEL_TEXT}.`,
  laden_pausieren: `Bis Sie fortsetzen oder das Auto absteckt, höchstens ${LADEPUNKT_ABSTECKEN_DECKEL_TEXT}.`,
  resume: 'Für diese Ladung gilt danach wieder Ihre Priorität.',
};

/**
 * Die angebotenen Dauern (Konzept §4.6, Mockup-Chips WÖRTLICH).
 *
 * ⚠ `minutes: null` heisst „bis Abstecken" und wird als `untilUnplug: true`
 * gesendet (`boostDauer`): der Deckel der Box für diesen Fall (14 h) gilt dann,
 * und die Bindung an die Transaktion beendet den Eingriff beim Abstecken. Eine ausgerechnete
 * Minutenzahl wäre an dieser Stelle eine erfundene Zusage über ein Fahrzeug,
 * dessen Abfahrt niemand kennt.
 */
export interface LadepunktDauer {
  key: string;
  label: string;
  minutes: number | null;
}

export const LADEPUNKT_DAUERN: LadepunktDauer[] = [
  { key: '30m', label: '30 min', minutes: 30 },
  { key: '1h', label: '1 h', minutes: 60 },
  { key: '2h', label: '2 h', minutes: 120 },
  { key: '4h', label: '4 h', minutes: 240 },
  { key: 'abstecken', label: BIS_ABSTECKEN, minutes: null },
];

/** Die Vorauswahl - der `on`-Chip des abgenommenen Mockups. */
export const LADEPUNKT_DAUER_VORGABE = '2h';

/**
 * WELCHE Handeingriffe eine Ladepunkt-Zeile wirklich anbietet.
 *
 * ⚠ Die Reihenfolge ist eine AUSSAGE (dieselbe wie bei `speicherAktionen`):
 * läuft ein Eingriff, steht ZUERST sein Rückweg - wer eingegriffen hat, muss
 * ihn zurücknehmen können. Ohne laufenden Eingriff entscheidet `boostbar`,
 * also genau die Regel, die die Ladevorgänge-Seite seit je fährt: ein Knopf,
 * der strukturell nichts bewirken kann, wird nicht angeboten.
 */
export function ladepunktAktionen(
  budget: ChargingBudget | null,
  row: LadevorgangRow,
): LadepunktAktion[] {
  if (row.boost || row.handeingriff) return ['resume'];
  const aktionen: LadepunktAktion[] = [];
  if (boostbar(budget, row)) aktionen.push('voll_laden');
  if (pausierbar(row)) aktionen.push('laden_pausieren');
  return aktionen;
}

/**
 * Die Zustände, in denen an diesem Stecker nachweislich eine SITZUNG läuft.
 *
 * ⚠ Es ist die Portal-Hälfte der Ablehnung, die der Server ohnehin spricht
 * („An diesem Stecker läuft gerade kein Ladevorgang."): ein Knopf, der
 * strukturell in einen 409 läuft, wird nicht angeboten. `startet` (Preparing)
 * hat noch keine Transaktion, `beendet` (Finishing) verliert sie gerade.
 */
const LAUFENDE_LADUNG: ReadonlySet<LadeZustandKind> = new Set<LadeZustandKind>([
  'laedt',
  'laedt_ohne_messung',
  'nimmt_nichts',
  'wartet',
  'saeule_pausiert',
  'auto_pausiert',
]);

/**
 * „Laden pausieren" wird überall dort angeboten, wo eine Ladung LÄUFT.
 *
 * ⚠ Anders als `boostbar` fragt es NICHT nach der Überschuss-Bahn: pausieren
 * kann man auch eine Ladung, die gerade mit voller Leistung aus dem Netz läuft
 * - es gibt dort nichts zu übersteuern, aber sehr wohl etwas zu stoppen.
 */
export function pausierbar(row: LadevorgangRow): boolean {
  if (row.handeingriff || !row.ladungLaeuft) return false;
  return LAUFENDE_LADUNG.has(row.kind);
}

/** Warum an diesem Ladepunkt gerade nichts zu greifen ist (nur ohne Aktion). */
export function ladepunktKeinEingriff(
  budget: ChargingBudget | null,
  row: LadevorgangRow,
): string | null {
  if (ladepunktAktionen(budget, row).length > 0) return null;
  // ⚠ Der Grund wird nur genannt, wenn er MEHR sagt als das Zustands-Wort -
  // dieselbe Regel, unter der schon `ladeZustand.reason` steht. Über einem
  // Stecker, der „Kein Auto eingesteckt" ALS ZUSTAND trägt, wäre derselbe Satz
  // ein zweites Mal Rauschen, kein Beleg (im Browser-Beweis aufgefallen).
  if (row.kind === 'frei' || row.kind === 'beendet') {
    return row.word.trim().toLowerCase().startsWith('kein auto')
      ? null
      : 'Kein Auto eingesteckt.';
  }
  if (row.kind === 'getrennt' || row.kind === 'stoerung' || row.kind === 'nicht_verfuegbar') {
    return 'Dieser Ladepunkt meldet sich gerade nicht - ein Eingriff käme nicht an.';
  }
  if (row.kind === 'kein_ladevorgang') return KEIN_LADEVORGANG_SATZ;
  // ⚠ Seit P3b bleibt für eine LAUFENDE Ladung immer mindestens „Laden
  // pausieren" übrig - dieser Zweig gilt also nur noch dem Stecker, an dem
  // (noch) kein Ladevorgang läuft, und sagt genau das.
  if (!LAUFENDE_LADUNG.has(row.kind) || !row.ladungLaeuft) {
    return 'An diesem Stecker läuft gerade kein Ladevorgang.';
  }
  if (!quellenBahnWirkt(budget, row)) {
    return 'Diese Ladung folgt keiner Überschuss-Priorität - es gibt nichts zu übersteuern.';
  }
  return null;
}

/**
 * Der Banner-Satz eines laufenden „Jetzt voll laden" (Mockup 1440, Marker 19).
 *
 * ⚠ Er trägt KEINEN Countdown, und das ist Absicht: der Herzschlag meldet je
 * Stecker nur `boost: true|false`, kein Ende. Eine Restzeit wäre hier erfunden
 * - der Eingriff endet beim Abstecken, und genau das steht stattdessen da.
 */
export function boostBanner(name: string): string {
  return ladepunktBanner(name, 'voll_laden');
}

/** Welche der zwei Richtungen an einer Zeile läuft. */
export type LadepunktEingriff = 'voll_laden' | 'pausiert';

/**
 * Der Banner-Satz eines laufenden Ladepunkt-Eingriffs - je Richtung sein
 * eigener. Der Countdown fehlt in BEIDEN aus demselben Grund (siehe oben).
 */
export function ladepunktBanner(name: string, eingriff: LadepunktEingriff): string {
  const was = eingriff === 'pausiert'
    ? 'pausiert (nur diese Ladung)'
    : 'lädt voll (nur diese Ladung)';
  return `Handeingriff läuft: ${name} ${was} · endet beim Abstecken, spätestens nach ${LADEPUNKT_ABSTECKEN_DECKEL_TEXT}`;
}

// --- Die Folgen-Karte ------------------------------------------------------

/**
 * Ein Block der Folgen-Karte. Die Schlüssel sind bewusst die des Haus-Musters
 * (`handeingriff.ts` `FolgenBlock`), damit der BESTEHENDE Dialog sie rendert -
 * es gibt in der Jetzt-Zone genau eine Folgen-Karte, nicht zwei.
 */
export interface LadepunktFolgenBlock {
  key: 'passiert' | 'risiko' | 'gleich' | 'ende';
  titel: string;
  zeilen: string[];
}

export interface LadepunktFolgen {
  titel: string;
  intro: string;
  bloecke: LadepunktFolgenBlock[];
  bestaetigen: string;
}

/**
 * Die Folgen-Karte VOR dem Klick - vier feste Blöcke (das b3-Haus-Muster) mit
 * den Sätzen des abgenommenen Mockups.
 *
 * ⚠ DIE EINZIGE ZAHL IST DIE GEMESSENE: die Anschlussgrenze wird nur genannt,
 * wenn die Box sie meldet (`gridLimitKw`); ohne sie steht der Satz ohne Zahl da
 * statt mit einer geratenen. Wie viel Leistung dieser Ladung dadurch wirklich
 * zufällt, weiss niemand vorher - deshalb behauptet die Karte es auch nicht.
 */
export function boostFolgenKarte(
  budget: ChargingBudget | null,
  dauer: LadepunktDauer,
): LadepunktFolgen {
  const limit = num(budget?.gridLimitKw);
  const netz = limit == null
    ? 'Ihr Netzanschluss bleibt geschützt.'
    : `Ihr Netzanschluss (${KW(limit)}) bleibt geschützt.`;
  return {
    titel: 'Jetzt voll laden',
    intro: BOOST_INTRO,
    bloecke: [
      {
        key: 'passiert',
        titel: 'Das passiert',
        zeilen: ['Diese Ladung bekommt volle Leistung - auch aus dem Netz, auch ohne Sonne.'],
      },
      {
        key: 'risiko',
        titel: 'Risiko',
        zeilen: [
          'Die anderen Ladepunkte teilen sich den Rest und können dadurch langsamer laden.',
        ],
      },
      {
        key: 'gleich',
        titel: 'Das bleibt gleich',
        zeilen: [
          netz,
          'Ihre Überschuss-Priorität bleibt für alle anderen Ladevorgänge unverändert.',
          'Anschlussgrenze, Sicherheitsabstand und Ausfall-Schutz gelten weiter - daran ändert dieser Knopf nichts.',
        ],
      },
      {
        key: 'ende',
        titel: 'Ende / Rücknahme',
        zeilen: [
          // ⚠ „bis Abstecken" bekommt KEINE Minutenzahl in den Satz - dort
          // gilt allein der Deckel der Box für diesen Fall (14 Stunden), und
          // eine Zahl daneben wäre eine zweite, erfundene Frist.
          dauer.minutes == null
            ? `Endet beim Abstecken, längstens nach ${LADEPUNKT_ABSTECKEN_DECKEL_MIN / 60} Stunden - danach gilt wieder Ihre Priorität.`
            : `Endet beim Abstecken, längstens nach ${dauer.label} - danach gilt wieder Ihre Priorität.`,
          'Sie können jederzeit früher „Automatik fortsetzen" wählen.',
        ],
      },
    ],
    bestaetigen: `Jetzt voll laden - ${dauer.label}`,
  };
}

/**
 * Die Folgen-Karte von „Laden pausieren" (Konzept §4.6 / E5) - dasselbe
 * Vier-Block-Muster, mit den Folgen DIESER Richtung.
 *
 * ⚠ „Das bleibt gleich" ist hier die halbe Aussage des Dialogs: die Pause gilt
 * GENAU DIESEM Ladevorgang, jeder andere Ladepunkt lädt unverändert weiter -
 * genau das ist es, was ein Kunde vor dem Klick wissen muss.
 */
export function pauseFolgenKarte(dauer: LadepunktDauer): LadepunktFolgen {
  return {
    titel: 'Laden pausieren',
    intro: PAUSE_INTRO,
    bloecke: [
      {
        key: 'passiert',
        titel: 'Das passiert',
        zeilen: ['Dieser Ladevorgang pausiert - das Auto bleibt eingesteckt und lädt nicht weiter.'],
      },
      {
        key: 'risiko',
        titel: 'Risiko',
        zeilen: [
          'Das Fahrzeug wird in dieser Zeit nicht voller. Denken Sie an eine geplante Abfahrt.',
        ],
      },
      {
        key: 'gleich',
        titel: 'Das bleibt gleich',
        zeilen: [
          'Alle anderen Ladepunkte laden unverändert weiter.',
          'Anschlussgrenze, Sicherheitsabstand und Ausfall-Schutz gelten weiter - daran ändert dieser Knopf nichts.',
        ],
      },
      {
        key: 'ende',
        titel: 'Ende / Rücknahme',
        zeilen: [
          dauer.minutes == null
            ? `Endet beim Abstecken, längstens nach ${LADEPUNKT_ABSTECKEN_DECKEL_MIN / 60} Stunden - danach lädt dieser Ladevorgang wieder nach Ihrer Priorität.`
            : `Endet beim Abstecken, längstens nach ${dauer.label} - danach lädt dieser Ladevorgang wieder nach Ihrer Priorität.`,
          'Sie können jederzeit früher „Automatik fortsetzen" wählen.',
        ],
      },
    ],
    bestaetigen: `Laden pausieren - ${dauer.label}`,
  };
}

export const PAUSE_INTRO = 'Sie halten diesen einen Ladevorgang an - alle anderen laufen weiter.';

/** Die Folgen-Karte der RÜCKNAHME - sie wirkt sofort und braucht keine Dauer. */
export function boostEndeKarte(eingriff: LadepunktEingriff = 'voll_laden'): LadepunktFolgen {
  if (eingriff === 'pausiert') {
    return {
      titel: 'Automatik fortsetzen',
      intro: 'Sie beenden die Pause für diesen einen Ladevorgang.',
      bloecke: [
        {
          key: 'passiert',
          titel: 'Das passiert',
          zeilen: [
            'Der Eingriff endet sofort. Dieser Ladevorgang lädt wieder nach Ihrer Priorität.',
          ],
        },
        {
          key: 'gleich',
          titel: 'Das bleibt gleich',
          zeilen: [
            'Anschlussgrenze, Sicherheitsabstand und Ausfall-Schutz gelten weiter - daran ändert dieser Knopf nichts.',
          ],
        },
        {
          key: 'ende',
          titel: 'Ende / Rücknahme',
          zeilen: ['Sie können jederzeit wieder eingreifen.'],
        },
      ],
      bestaetigen: 'Automatik fortsetzen',
    };
  }
  return boostEndeKarteVoll();
}

function boostEndeKarteVoll(): LadepunktFolgen {
  return {
    titel: 'Automatik fortsetzen',
    intro: 'Sie beenden die volle Ladung für diesen einen Ladevorgang.',
    bloecke: [
      {
        key: 'passiert',
        titel: 'Das passiert',
        zeilen: [
          'Der Eingriff endet sofort. Für diese Ladung gilt wieder Ihre Überschuss-Priorität.',
        ],
      },
      {
        key: 'gleich',
        titel: 'Das bleibt gleich',
        zeilen: [
          'Anschlussgrenze, Sicherheitsabstand und Ausfall-Schutz gelten weiter - daran ändert dieser Knopf nichts.',
        ],
      },
      {
        key: 'ende',
        titel: 'Ende / Rücknahme',
        zeilen: ['Sie können jederzeit wieder eingreifen.'],
      },
    ],
    bestaetigen: 'Automatik fortsetzen',
  };
}


/**
 * Der Ausfall-Schutz in drei Schritten - und der dritte trägt die RECHNUNG,
 * nicht eine nackte Zahl. Ohne berechenbare Zahlen wird der dritte Schritt
 * weggelassen statt geraten (die Box sagt dann selbst, warum sie nicht rechnen
 * kann).
 */
export function ausfallSchutz(budget: ChargingBudget | null): string[] {
  if (!budget) return [];
  const per = num(budget.safeDefaultKw);
  const steps: string[] = [];
  steps.push(
    per == null || per <= 0
      ? text(budget.safeDefaultNote) ??
          'Jede Wallbox hat ein eigenes Sicherheitsprofil gespeichert. VoltPilot hinterlegt es beim Verbinden.'
      : `Jede Wallbox hat ein eigenes Sicherheitsprofil gespeichert: höchstens ${KW(per)} je Stecker. VoltPilot hat es beim Verbinden hinterlegt und die Wallbox hat es bestätigt.`,
  );
  steps.push(
    'Jedes Limit von VoltPilot läuft nach 2 Minuten von selbst ab. Bleibt die Box still, fällt die Wallbox automatisch auf ihr Sicherheitsprofil zurück - dafür muss nichts funktionieren, das ist in der Wallbox eingebaut.',
  );
  const sum = failsafeSum(budget);
  if (sum) steps.push(`Laden geht weiter, nur langsamer. Ihr Anschluss bleibt auch im schlimmsten Fall geschützt: ${sum}`);
  return steps;
}

/** Die nachrechenbare Zeile `6 × 15 kW + 180 kW = 270 kW < Grenze 277 kW ✓`. */
export function failsafeSum(budget: ChargingBudget | null): string | null {
  if (!budget) return null;
  const per = num(budget.safeDefaultKw);
  const worst = num(budget.safeWorstCaseKw);
  const house = num(budget.maxHouseLoadKw);
  const limit = num(budget.gridLimitKw);
  const plugs = budget.connectorCount;
  if (per == null || worst == null || house == null || limit == null || plugs <= 0) return null;
  const holds = budget.safeDefaultHolds === true;
  const relation = holds ? '<' : '>';
  const mark = holds ? '✓' : '- diese Anlage prüfen wir gemeinsam';
  return `${plugs} Stecker × ${KW(per)} + höchste Gebäudelast ${KW(house)} = ${KW(worst)} ${relation} Grenze ${KW(limit)} ${mark}`;
}

// ---------------------------------------------------------------------------
// Wallbox anbinden (Mockups Fläche 3)
// ---------------------------------------------------------------------------

/**
 * Der EINE Satz, der die gewohnte Richtung umdreht - er steht überall dort, wo
 * eine Wallbox GESUCHT wird, und führt in den Assistenten.
 *
 * ⚠ Seit Geräteseiten Stufe 3 (E1) sind aus den drei erklärenden Sätzen ein
 * ASSISTENT geworden (`ladesaeuleAnbinden.ts`): er nennt die konkrete Adresse
 * zum Kopieren, weil die Box ihre eigene seit D5 MELDET - vorher konnte diese
 * Fläche nur den Weg beschreiben. Die Regel dahinter ist unverändert: eine
 * Adresse wird nie erfunden, sondern nur weitergereicht.
 */
export const ANBINDEN_EINSTIEG =
  'Wallboxen verbinden sich selbst: Sie tragen in der Wallbox die Adresse Ihrer Box und eine Kennung ein.';

/** Nur eine eingetragene Kennung wird zugelassen - die Zusage als Satz. */
export const ANBINDEN_ALLOWLIST =
  'VoltPilot nimmt nur Wallboxen mit eingetragener Kennung an.';

// ---------------------------------------------------------------------------
// Der Aktivieren-Dialog (Anschlussgrenze)
// ---------------------------------------------------------------------------

/** Die Folgenliste des Haus-Dialogs - sie sagt auch, was GLEICH bleibt. */
export function aktivierenFolgen(gridLimitKw: number | null): string[] {
  const folgen = [
    gridLimitKw == null
      ? 'VoltPilot verteilt ab sofort die verfügbare Leistung Ihres Netzanschlusses auf die ladenden Fahrzeuge.'
      : `VoltPilot rechnet ab sofort mit einer Anschlussgrenze von ${KW(gridLimitKw)} und verteilt die verfügbare Leistung auf die ladenden Fahrzeuge.`,
    'Was Gebäude und Anlage gerade ziehen, wird laufend abgezogen, damit die Summe am Netzanschluss in der Grenze bleibt.',
    'Der Ausfall-Schutz Ihrer Wallboxen gilt unverändert weiter: er ist in der Wallbox gespeichert und wirkt auch, wenn VoltPilot still bleibt.',
    'Sie können die Grenze jederzeit ändern; sie gilt für alle Wallboxen dieser Anlage.',
  ];
  return folgen;
}

/** Die Warnung, die eine fehlende Grenze verdient - sie ist kein Detail. */
export const GRENZE_FEHLT =
  'Ohne hinterlegte Anschlussgrenze gibt VoltPilot keine Ladeleistung frei. Sie steht in Ihrem Netzanschlussvertrag.';

/** Prüft die Eingabe des Dialogs, bevor irgendetwas gespeichert wird. */
export function grenzeFehler(raw: string): string | null {
  const v = Number(String(raw).replace(',', '.').trim());
  if (!Number.isFinite(v) || v <= 0) return 'Bitte eine Leistung größer 0 kW eintragen.';
  if (v > 100000) return 'Diese Leistung ist unplausibel - bitte den Wert prüfen.';
  return null;
}

// ---------------------------------------------------------------------------
// Kleinkram
// ---------------------------------------------------------------------------

function num(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function text(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
}

function clock(iso: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime())
    ? ''
    : new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' }).format(t);
}

/**
 * „09:12" am selben Tag, sonst „28.09. 09:12" - eine Uhrzeit ohne Datum
 * behauptete über eine Wallbox, die seit gestern schweigt, sie sei heute noch
 * da gewesen (Audit W-12).
 */
export function zeitpunktKurz(iso: string, nowMs?: number): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '';
  const tag = (d: Date) => new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
  if (tag(t) === tag(new Date(nowMs ?? Date.now()))) return clock(iso);
  return `${new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' }).format(t)} ${clock(iso)}`;
}

export const __test = { KW, clock };
