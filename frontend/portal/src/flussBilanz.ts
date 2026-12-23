/**
 * **Die Bilanz des Moments „jetzt“** im Cockpit: EIN stimmiger Satz aus Erzeugung, Netz, Speicher
 * und Verbrauch, aus dem Knoten, Satz und Anteile gerechnet werden.
 *
 * Die Box bildet ihre Hausbilanz aus den FRISCHEN Erzeugern (`Haus = PV + Netz − Speicher`,
 * `docs/edge-runtime.md#messwerte`); das Haus-Mitglied der Topologie ist genau diese Zahl. Das
 * Cockpit muss deshalb dieselben Erzeuger zählen wie die Box, sonst stehen an den Knoten Zahlen aus
 * zwei verschiedenen Sätzen. Gefunden bei Schramm „Zuhause“ am 07.11.2026, 14:20: „Erzeugung 1,2 kW,
 * Bezug 5,9 kW, Verbrauch 9,6 kW, Sonne deckt 12 %“. Eine PV-Zuordnung nannte nur den PIKO; das
 * Cockpit nahm sie als Sonne der ganzen Anlage, das Haus der Box enthielt aber auch die drei KACO
 * (2,5 kW). Die Regeln:
 *
 *  1. **Eine PV-Zuordnung ersetzt die Zahl der beteiligten Geräte, nicht die der Anlage.** So
 *     verspricht es der Dialog („Ersetzt in der Anlagen-Übersicht die PV-Zahl der beteiligten
 *     Geräte“, `RolleAendernDialog`, Vertrag `rollen-zuordnung.md`). Erzeuger ohne Zuordnung zählen
 *     mit ihrer eigenen Messung weiter. Der Wert der Zuordnung bleibt die Zahl des Servers: ein
 *     Summenwert an mehreren Geräten zählt einmal, er wird nie aus Gerätezeilen nachgerechnet.
 *     Je Gerät ersetzt wird nur, wo jedes zugeordnete Gerät ein Erzeuger mit eigenem Wert ist;
 *     sonst (Hybrid ohne eigene Reihe, Zähler als Erzeugung) bleibt die Zuordnung die ganze Sonne.
 *     Dieselbe Regel rechnet die Übersicht im Server (`PvJeGeraet.java`).
 *  2. **Ein Erzeuger ohne aktuellen Wert zählt nicht still mit.** Die Box rechnet ihn nicht ins Haus.
 *     Das Cockpit legt seinen letzten Wert deshalb nicht zur Erzeugung, sondern nennt ihn
 *     („Nicht mitgezählt: …“). „Aktuell“ ist dieselbe Regel wie im Anlagenkopf und in den
 *     Gruppenköpfen der Anlage ({@link wertAktuell}). Ebenso Netz, Haus und Speicher, wenn sie allein
 *     keinen aktuellen Wert tragen; ist die ganze Anlage still, gilt die Frische-Anzeige der Bühne.
 *  3. **Passen die vier Werte trotzdem nicht zusammen** (ein zugeordneter Teilverbrauch, ein
 *     Summenwert auf anderer Zeitbasis, eine Box ohne Hausbilanz), rechnet das Cockpit keine Anteile
 *     aus. Der Satz nennt beide Seiten ({@link widerspruchSatz}).
 *
 * Netz und Verbrauch mit Zuordnung bleiben, wie sie sind (H-3): der kanonische Wert ersetzt den
 * Knoten. Rein und rahmenfrei (getestet in `flussBilanz.test.ts`).
 */
import type { RollenKanonischerWert, SiteTopology, TopologyEntity } from './api';
import { jetztFluss, type JetztFluss } from './flussJetzt';
import { kw, TOTBAND_KW, type FlussWerte } from './flussHerkunft';
import type { LiveSnapshot } from './live';
import type { PvComposition, PvContribution } from './pvComposition';
import { cockpitRollenTopologie } from './pvRolle';
import { wertAktuell } from './wertAktuell';

/** Ein Rest bis hierher ist Messrauschen zweier Zähler, kein Widerspruch (kW). */
export const BILANZ_TOLERANZ_KW = 0.3;
/** …oder bis zu diesem Anteil der umgesetzten Leistung - bei großen Anlagen springt die Last in Sekunden. */
export const BILANZ_TOLERANZ_ANTEIL = 0.1;

/** Höchstens so viele Namen nennt die Zeile „Nicht mitgezählt“, danach „und n weitere“. */
const LUECKEN_NAMEN = 3;

/** Der Grund, mit dem ein veralteter Teil benannt wird - dasselbe Wort wie in den Gerätezeilen. */
export const GRUND_VERALTET = 'meldet sich gerade nicht';

/** Ein Teil des Moments, der fehlt oder veraltet ist - der Satz nennt ihn, statt ihn still zu verrechnen. */
export interface BilanzLuecke {
  rolle: 'pv' | 'grid' | 'batt' | 'load';
  /** Gerätename (wie in den Listen) oder das Kundenwort der Rolle. */
  name: string;
  /** Der Grund in Worten, z. B. „meldet sich gerade nicht“ oder „wartet auf erste Daten“. */
  grund: string;
}

export interface FlussBilanz extends JetztFluss {
  /**
   * Die Erzeugung je Gerät ohne PV-Zuordnung, wie sie zählt: ein veralteter Erzeuger steht ohne
   * Wert unter `unmeasured` (Σ `parts` = Sonnen-Knoten). `null` ohne Zusammensetzung.
   */
  erzeugung: PvComposition | null;
  /**
   * Mit PV-Zuordnung: die Erzeuger, die sie NICHT erfasst. Sie zählen mit ihrer eigenen Messung
   * (die ohne Wert stehen mit ihrem Grund dabei). Leer ohne Zuordnung.
   */
  weitereErzeuger: PvContribution[];
  /** Was im Moment fehlt oder veraltet ist. */
  luecken: BilanzLuecke[];
  /** Erzeugung + Netz − Speicher − Verbrauch (kW); `null`, wenn ein Wert fehlt. */
  restKw: number | null;
  /** Passen die vier Werte als ein Satz zusammen? Nur dann gibt es Anteile und Prozente. */
  stimmig: boolean;
  /**
   * Die vier Werte, wie die Bühne sie zeigt (Knoten, Satz, Leitungsplan): passend (`stimmig`), geht
   * GENAU EINER - die am wenigsten „eigene" Rolle ({@link absorberKandidaten}) - aus den anderen drei
   * NACH der Rundung auf 0,1 kW hervor, damit Sonne, Speicher, Netz und Haus nach dem Runden immer
   * exakt aufgehen. Gefunden bei Schramm „Zuhause" am 28.11.2026, 20:13: Speicher „entlädt 0,4 kW",
   * Haus „0,5 kW Verbrauch" - 0,44 und 0,46 runden auseinander, obwohl sie zusammenpassen (Captain:
   * „das muss immer synchron sein"). Würde die am wenigsten eigene Rolle dabei ein unmögliches Haus
   * oder eine unmögliche Sonne zeigen (negativ - beide sind ihrer Natur nach nie negativ), springt
   * {@link anzeigeWerteVon} zur nächsten Rolle statt die unmögliche Zahl zu zeigen. Passt es NICHT
   * zusammen, ist es `werte` unverändert: der Satz nennt dann ohnehin beide Seiten
   * ({@link widerspruchSatz}), eine erzwungene Null wäre dort die erfundene Übereinstimmung, die
   * `verbrauchKomposition.ts` Regel 4 ausdrücklich verbietet.
   */
  anzeigeWerte: FlussWerte;
}

export interface FlussBilanzEingabe {
  /** Die ROHE Topologie (ohne kanonische Rollen): sie trägt die Werte, aus denen die Box ihr Haus bildet. */
  topology: SiteTopology | null;
  snapshot: LiveSnapshot;
  /** Die PV-Zusammensetzung aus der rohen Topologie (`pvComposition`), `null` ohne PV-Knoten. */
  pv: PvComposition | null;
  /** Die kanonischen Rollenwerte (`GET …/rollen/{pv|consumer|grid}`); ohne Zuordnung `null`. */
  rollen?: {
    pv?: RollenKanonischerWert | null;
    load?: RollenKanonischerWert | null;
    grid?: RollenKanonischerWert | null;
  } | null;
}

function aktiv(r: RollenKanonischerWert | null | undefined): RollenKanonischerWert | null {
  return r?.zuordnung_vorhanden === true ? r : null;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Rundung auf die Anzeige-Stufe (0,1 kW) wie `zahl()`/`kw()` - zum Rechnen, nicht zum Formatieren.
 * `zahl()` rundet den BETRAG (nie ein Minus, Richtung steht im Wort): `Math.round(v * 10) / 10` rundet
 * dagegen den VORZEICHENBEHAFTETEN Wert und weicht bei negativen Halbschritten ab (z. B. -4,95 → -4,9
 * statt des angezeigten 5,0) - deshalb rundet diese Funktion den Betrag und setzt das Vorzeichen zurück.
 */
function tick(v: number): number {
  return Math.sign(v) * (Math.round(Math.abs(v) * 10) / 10);
}

type AnzeigeRolle = 'load' | 'grid' | 'batt' | 'pv';

interface AbsorberEingabe {
  loadKanonisch: boolean;
  gridKanonisch: boolean;
  pvKanonisch: boolean;
  hatBatt: boolean;
  hatPv: boolean;
}

/**
 * Die Rollen, die der Reihe nach versuchen, die Rundung und einen Rest im Messrauschen zu tragen, wenn
 * die Bilanz stimmt: zuerst die, die NICHT die Zahl einer eigenen, kanonischen Zuordnung ist (Konzept
 * `rollen-zuordnung.md`) und die die Anlage tatsächlich hat - sonst entfällt ihr Knoten ohnehin, eine
 * Zahl dort wäre erfunden. Haus zuerst: die Box bildet ihn selbst als `pv + Netz − Speicher`
 * (`docs/edge-runtime.md#messwerte`, s. Modulkommentar) - diese Funktion wendet nur dieselbe Formel
 * auf die gerundeten Geschwister an, keine neue Regel. Ohne Haus-Zuordnung ist Netz die nächste Wahl:
 * am Hausanschluss ist er ohnehin nur das, was Sonne, Speicher und Verbrauch übrig lassen
 * (Kirchhoff) - für ihn UND für Speicher gibt es (bislang) gar keine kanonische Rollen-Zuordnung je
 * Gerät. Mehrere Kandidaten, in dieser Reihenfolge: {@link anzeigeWerteVon} springt zum nächsten, wenn
 * der erste eine Zahl ergäbe, die diese Rolle nicht zeigen darf (Haus/Sonne nie negativ - Regel 7 der
 * Verträge: „Verbrauch“ und „Erzeugung“ sind ihrer Natur nach nie negativ).
 */
function absorberKandidaten(o: AbsorberEingabe): AnzeigeRolle[] {
  const kandidaten: AnzeigeRolle[] = [];
  if (!o.loadKanonisch) kandidaten.push('load');
  if (!o.gridKanonisch) kandidaten.push('grid');
  if (o.hatBatt) kandidaten.push('batt');
  if (o.hatPv && !o.pvKanonisch) kandidaten.push('pv');
  return kandidaten;
}

/**
 * Die Werte, wie die Bühne sie zeigt ({@link FlussBilanz.anzeigeWerte}). Ohne Kandidaten oder bei
 * einer nicht stimmigen Bilanz unverändert; fehlt einer der vier Werte, lässt sich nichts herleiten.
 *
 * ALLE VIER Werte kommen - sobald ein Kandidat greift - aus derselben Rundungs-Stufe (0,1 kW), nicht
 * nur der eine hergeleitete: sonst rechnet die Herkunft ({@link herkunftMoment}, die Mix-Anteile im
 * Blatt) noch mit dem vollpräzisen Rohwert eines NICHT hergeleiteten Feldes weiter, während der Knoten
 * längst die gerundete Zahl zeigt - Review-Befund PR #2058: Sonne 0,02 kW (Knoten zeigt „0,0 kW keine
 * Erzeugung“) floss ungerundet in die Herkunft („Sonne 5 %“), obwohl die Anzeige „0,0 kW“ dort keinen
 * Anteil mehr hätte. Für die TEXT-Anzeige ändert das nichts (`kw()`/`zahl()` runden ohnehin genauso),
 * aber jede Rechnung, die direkt mit `anzeigeWerte` weiterrechnet (Herkunft, Anteile, Prozente), sieht
 * jetzt dieselben vier Zahlen wie die Knoten.
 *
 * AUSNAHME: ein kanonisch zugeordnetes Feld (Verbrauch/Netz/Sonne mit eigener Rollen-Zuordnung) bleibt
 * seine exakte, servergelieferte Zahl - das ist eine feste Zuweisung, keine unabhängig gerundete
 * Messung mit Rundungsrauschen, und genau deshalb ist es nie selbst Kandidat für die Herleitung
 * (s. {@link absorberKandidaten}). Seine Anzeige rundet trotzdem ganz normal über `kw()`/`zahl()`.
 *
 * Haus und Sonne sind ihrer Natur nach nie negativ (`LiveSnapshot.loadKw`/`pvKw`, s. `live.ts`) - ein
 * Rest im Messrauschen darf sie nicht unters Nichts drücken (Befund: Sonne 0,04 kW, Netz -0,06 kW
 * Einspeisung, Speicher ruht, Haus ~0 kW ergäbe als Haus PV+Netz−Speicher = 0,0 + (-0,1) − 0 = -0,1 kW -
 * ein unmögliches „Verbrauch -0,1 kW"). Würde der erste Kandidat das zeigen, springt diese Funktion zum
 * nächsten Kandidaten (Netz und Speicher dürfen beide Vorzeichen zeigen - Bezug/Einspeisung bzw.
 * lädt/entlädt sind beides echte Zustände, kein unmöglicher Wert); ergibt keiner der Kandidaten eine
 * zulässige Zahl, bleiben alle vier Werte unverändert (`werte`, ROH) - lieber die unveränderte Rundung
 * als eine unmögliche Anzeige.
 */
function anzeigeWerteVon(werte: FlussWerte, stimmig: boolean, o: AbsorberEingabe): FlussWerte {
  const { pv, grid, batt, load } = werte;
  if (!stimmig || pv == null || grid == null || batt == null || load == null) return werte;
  const PV = tick(pv);
  const GR = tick(grid);
  const BA = tick(batt);
  const LO = tick(load);
  // Alle vier auf 0,1 kW gerundet, außer ein kanonisch zugeordnetes Feld: das bleibt exakt - die
  // Basis, aus der EIN Feld unten noch die Herleitung bekommt.
  const getickt: FlussWerte = {
    ...werte,
    pv: o.pvKanonisch ? pv : PV,
    grid: o.gridKanonisch ? grid : GR,
    batt: BA,
    load: o.loadKanonisch ? load : LO,
  };
  for (const rolle of absorberKandidaten(o)) {
    switch (rolle) {
      case 'load': {
        const v = PV + GR - BA;
        if (v >= 0) return { ...getickt, load: v };
        break;
      }
      case 'grid':
        return { ...getickt, grid: BA + LO - PV };
      case 'batt':
        return { ...getickt, batt: PV + GR - LO };
      case 'pv': {
        const v = BA + LO - GR;
        if (v >= 0) return { ...getickt, pv: v };
        break;
      }
    }
  }
  return werte;
}

/**
 * Dieselbe Herleitung wie {@link FlussBilanz.anzeigeWerte}, aber direkt aus einem `JetztFluss` statt
 * aus der ganzen `flussBilanz()` - für Stellen, die die Ist-Werte eigenständig lesen, OHNE auf die
 * ganze Bilanz (Topologie, PV-Zusammensetzung) zu warten (z. B. die Speicher-Kachel, die schon vor
 * `/overview` dasteht, s. `AnlagenPage.tsx`). Sie müssen trotzdem DIESELBE Zahl zeigen wie der
 * Speicher-Knoten der Bühne - sonst sieht die Person denselben Rundungs-Widerspruch einen Blick
 * weiter (Captain-Befund). `rollen` wie in {@link FlussBilanzEingabe.rollen}; ohne sie gilt keine
 * Rolle als kanonisch zugeordnet.
 */
export function anzeigeWerteFuerJetzt(
  jetzt: JetztFluss,
  rollen?: { pv?: RollenKanonischerWert | null; load?: RollenKanonischerWert | null; grid?: RollenKanonischerWert | null } | null,
): FlussWerte {
  const restKw = bilanzRest(jetzt.werte);
  const stimmig = restKw == null || Math.abs(restKw) <= bilanzToleranz(jetzt.werte);
  return anzeigeWerteVon(jetzt.werte, stimmig, {
    loadKanonisch: aktiv(rollen?.load) != null,
    gridKanonisch: aktiv(rollen?.grid) != null,
    pvKanonisch: aktiv(rollen?.pv) != null,
    hatBatt: jetzt.hat.batt,
    hatPv: jetzt.hat.pv,
  });
}

function summe(teile: PvContribution[]): number {
  return teile.reduce((s, p) => s + (p.kw ?? 0), 0);
}

/** Der Name eines Topologie-Mitglieds wie in den Listen; ein leerer Name wird das Kundenwort der Rolle. */
function nameVon(e: TopologyEntity | undefined, rueckfall: string): string {
  const n = (e?.label ?? '').trim();
  return n || rueckfall;
}

/**
 * Ein Erzeuger mit einem Wert, der nicht aktuell ist ({@link wertAktuell}): die Box rechnet ihn nicht
 * ins Haus. Gilt für die Werte je Gerät (`entity`); in der Rekonstruktion aus `/sources` steckt die
 * Summe schon im Hybrid und bleibt die der Box. Die Gesundheit ist die der Zeile (`pvComposition`):
 * der Bericht der Box über ihre Quelle, sonst die Lebendigkeit der Komponente.
 */
function zaehltNicht(c: PvComposition, p: PvContribution): boolean {
  // Ein verwaister Erzeuger trägt in der Zusammensetzung `never` und keinen Wert.
  return c.origin === 'entity' && p.kw != null && !wertAktuell({ health: p.health, verwaist: false, hatWert: true });
}

/** Die Zusammensetzung, wie sie zählt: Erzeuger ohne aktuellen Wert stehen ohne Zahl, mit ihrem Grund. */
function zaehlendeErzeugung(c: PvComposition): PvComposition {
  const still = c.parts.filter((p) => zaehltNicht(c, p));
  if (still.length === 0) return c;
  const parts = c.parts.filter((p) => !zaehltNicht(c, p));
  return {
    ...c,
    parts,
    unmeasured: [
      ...c.unmeasured,
      ...still.map((p) => ({ ...p, kw: null, note: p.health === 'never' ? 'wartet auf erste Daten' : GRUND_VERALTET })),
    ],
    totalKw: parts.length === 0 ? null : round3(summe(parts)),
  };
}

/** „über den Wechselrichter mitgemessen“ fehlt nicht - seine Leistung steckt im Hybrid. */
function fehltWirklich(p: PvContribution): boolean {
  return p.kw == null && p.note !== 'über den Wechselrichter mitgemessen';
}

/**
 * Die Bilanz des Moments. Ohne Topologie bleibt es beim Schnappschuss der Übersicht (eine Zahlenquelle,
 * nichts zu verrechnen).
 */
export function flussBilanz(e: FlussBilanzEingabe): FlussBilanz {
  const pvRolle = aktiv(e.rollen?.pv);
  const loadRolle = aktiv(e.rollen?.load);
  const gridRolle = aktiv(e.rollen?.grid);
  // Netz und Verbrauch mit Zuordnung ersetzen ihren Knoten (H-3); die PV rechnet diese Funktion selbst.
  const topo = cockpitRollenTopologie(e.topology, [gridRolle, loadRolle]);
  const basis = jetztFluss(topo, e.snapshot, {
    pvTotalKw: null,
    loadKanonisch: loadRolle ? { wert: loadRolle.wert } : null,
  });
  const luecken: BilanzLuecke[] = [];
  const werte: FlussWerte = { ...basis.werte };
  let hat = basis.hat;
  // Nur wenn die Anlage sonst lebt, ist ein veralteter Teil eine Lücke. Schweigt alles, zeigt die
  // Bühne den letzten Stand mit ihrer Frische-Marke - dann wird nichts herausgenommen.
  const lebt = (e.topology?.entities ?? []).some((x) => x.health === 'ok');

  // --- Erzeugung -------------------------------------------------------------
  const roh = e.pv;
  const erzeugung = roh ? (lebt ? zaehlendeErzeugung(roh) : roh) : null;
  let weitereErzeuger: PvContribution[] = [];
  if (pvRolle) {
    // Je Gerät ersetzen geht nur, wo jedes zugeordnete Gerät ein Erzeuger mit eigenem Wert ist - nur
    // dann ist sein Anteil an der Box-Zahl bekannt. In der Rekonstruktion aus `/sources` trägt der
    // Hybrid die Summe der Anlage, ein Zähler als Erzeugung misst meist dieselbe PV: dort bleibt die
    // Zuordnung die ganze Sonne (wie bisher, wie `PvJeGeraet.java`) - passt das nicht zum Haus, sagt
    // es die Prüfung unten.
    const mitWert = new Set((roh?.parts ?? []).filter((p) => p.kw != null).map((p) => p.entityId));
    const jeGeraet = erzeugung?.origin === 'entity' && pvRolle.geraete.every((g) => mitWert.has(g.entity_id));
    const erfasst = new Set(pvRolle.geraete.map((g) => g.entity_id));
    const frei = (p: PvContribution) => p.entityId == null || !erfasst.has(p.entityId);
    weitereErzeuger = erzeugung && jeGeraet ? [...erzeugung.parts, ...erzeugung.unmeasured].filter(frei) : [];
    const gemessen = weitereErzeuger.filter((p) => p.kw != null);
    // Eine stumme Zuordnung bleibt unbekannt (Vertrag: kein stiller Rückfall auf die Rohzahl).
    werte.pv = pvRolle.wert == null ? null : round3(Math.abs(pvRolle.wert) + summe(gemessen));
    for (const g of pvRolle.geraete) {
      if (!g.liefernd) luecken.push({ rolle: 'pv', name: g.name?.trim() || 'Gerät', grund: 'liefert gerade nicht' });
    }
    for (const p of weitereErzeuger) {
      if (fehltWirklich(p)) luecken.push({ rolle: 'pv', name: p.label, grund: p.note ?? 'ohne Messung' });
    }
    hat = { ...hat, pv: true };
  } else if (erzeugung) {
    if (erzeugung.parts.length > 0) werte.pv = erzeugung.totalKw;
    // Alle Erzeuger mit Wert sind veraltet: die Erzeugung ist gerade unbekannt, nicht ihr letzter Stand.
    else if (roh!.parts.length > 0) werte.pv = null;
    for (const p of erzeugung.unmeasured) {
      if (fehltWirklich(p)) luecken.push({ rolle: 'pv', name: p.label, grund: p.note ?? 'ohne Messung' });
    }
  }

  // --- Netz, Haus und Speicher: allein veraltet zählen sie nicht -----------------
  const entities = new Map((e.topology?.entities ?? []).map((x) => [x.id, x] as const));
  const nodes = e.topology?.topology.nodes ?? [];
  if (lebt) {
    const grN = nodes.find((n) => n.role === 'grid');
    const netzMitglied = grN?.members.find((m) => m.primary) ?? grN?.members[0];
    const netz = netzMitglied ? entities.get(netzMitglied.entity_id) : undefined;
    if (!gridRolle && werte.grid != null && netz != null && netz.health !== 'ok') {
      werte.grid = null;
      luecken.push({ rolle: 'grid', name: nameVon(netz, 'Netz'), grund: GRUND_VERALTET });
    }
    const haus = (e.topology?.entities ?? []).find((x) => x.entityType === 'house-load');
    if (!loadRolle && werte.load != null && haus != null && haus.health !== 'ok') {
      werte.load = null;
      luecken.push({ rolle: 'load', name: 'Verbrauch', grund: 'ohne aktuelle Messung' });
    }
    const stN = nodes.find((n) => n.role === 'storage');
    const speicher = (stN?.members ?? []).map((m) => entities.get(m.entity_id)).filter((x): x is TopologyEntity => x != null);
    if (werte.batt != null && speicher.length > 0 && speicher.every((x) => x.health !== 'ok')) {
      werte.batt = null;
      luecken.push({ rolle: 'batt', name: nameVon(speicher[0], 'Speicher'), grund: GRUND_VERALTET });
    }
  }
  for (const [rolle, r] of [['grid', gridRolle], ['load', loadRolle]] as const) {
    for (const g of r?.geraete ?? []) {
      if (!g.liefernd) luecken.push({ rolle, name: g.name?.trim() || 'Gerät', grund: 'liefert gerade nicht' });
    }
  }

  const restKw = bilanzRest(werte);
  const stimmig = restKw == null || Math.abs(restKw) <= bilanzToleranz(werte);
  return {
    ...basis,
    werte,
    hat,
    erzeugung,
    weitereErzeuger,
    // Schweigt die ganze Anlage, sagt es die Frische-Marke der Bühne - keine Liste stummer Geräte.
    luecken: lebt ? luecken : [],
    restKw,
    stimmig,
    anzeigeWerte: anzeigeWerteVon(werte, stimmig, {
      loadKanonisch: !!loadRolle,
      gridKanonisch: !!gridRolle,
      pvKanonisch: !!pvRolle,
      hatBatt: hat.batt,
      hatPv: hat.pv,
    }),
  };
}

/** Ein Knoten, dessen Zahl der Herzschlag nicht trägt: sein letzter gespeicherter Wert steht weiter da, mit Uhrzeit. */
export type AelterePosten = Partial<Record<'pv' | 'load' | 'batt' | 'grid', number>>;

/**
 * Derselbe Moment aus dem Herzschlag der Box, während die gespeicherten Werte noch unterwegs sind (`liveWerte.ts`).
 *
 * Welche Knoten die Anlage hat, bleibt die Auskunft der gespeicherten Bilanz. Eine Rolle mit eigener Zuordnung
 * (`rollen-zuordnung.md`) trägt der Herzschlag nicht: die Box kennt sie nicht, ihre Zahl wäre eine andere Größe unter
 * demselben Namen. Was fehlt, wird nie 0 - es steht in `aeltere` mit seinem letzten Wert.
 */
export function bilanzAusHerzschlag(
  gespeichert: Pick<FlussBilanz, 'hat' | 'socPct' | 'anzeigeWerte'>,
  jetzt: { pvKw: number | null; loadKw: number | null; gridKw: number | null; battKw: number | null; socPct: number | null },
  rollen?: FlussBilanzEingabe['rollen'],
): { bilanz: FlussBilanz; aeltere: AelterePosten } {
  const { hat } = gespeichert;
  const pvRolle = aktiv(rollen?.pv);
  const loadRolle = aktiv(rollen?.load);
  const gridRolle = aktiv(rollen?.grid);
  const werte: FlussWerte = {
    pv: !hat.pv ? 0 : pvRolle ? null : jetzt.pvKw,
    load: loadRolle ? null : jetzt.loadKw,
    batt: hat.batt ? jetzt.battKw : 0,
    grid: gridRolle ? null : jetzt.gridKw,
  };
  const aeltere: AelterePosten = {};
  for (const rolle of ['pv', 'load', 'batt', 'grid'] as const) {
    const alt = gespeichert.anzeigeWerte[rolle];
    if (werte[rolle] == null && alt != null) aeltere[rolle] = alt;
  }
  const restKw = bilanzRest(werte);
  const stimmig = restKw == null || Math.abs(restKw) <= bilanzToleranz(werte);
  return {
    aeltere,
    bilanz: {
      werte,
      socPct: jetzt.socPct ?? gespeichert.socPct,
      hat,
      // Die Zahlen je Gerät sind von damals; unter der Leistung von jetzt ergäben sie eine falsche Summe.
      erzeugung: null,
      weitereErzeuger: [],
      luecken: [],
      restKw,
      stimmig,
      anzeigeWerte: anzeigeWerteVon(werte, stimmig, {
        loadKanonisch: false,
        gridKanonisch: false,
        pvKanonisch: false,
        hatBatt: hat.batt,
        hatPv: hat.pv,
      }),
    },
  };
}

/** Was sich sagen lässt, wenn nicht alle vier Zahlen von jetzt sind: jede für sich, keine Aufteilung. */
export function teilSatz(w: FlussWerte): string | null {
  const saetze: string[] = [];
  if (w.pv != null && w.pv > TOTBAND_KW) saetze.push(`Die Sonne liefert ${kw(w.pv)}.`);
  if (w.grid != null && w.grid > TOTBAND_KW) saetze.push(`Aus dem Netz kommen ${kw(w.grid)}.`);
  if (w.grid != null && w.grid < -TOTBAND_KW) saetze.push(`Ins Netz gehen ${kw(-w.grid)}.`);
  return saetze.length > 0 ? saetze.join(' ') : null;
}

/** Erzeugung + Netz − Speicher − Verbrauch (kW), `null` sobald ein Wert fehlt. */
export function bilanzRest(w: FlussWerte): number | null {
  if (w.pv == null || w.grid == null || w.batt == null || w.load == null) return null;
  return round3(w.pv + w.grid - w.batt - w.load);
}

/** Wie groß ein Rest werden darf, bevor die Werte „nicht zusammenpassen“ (kW). */
export function bilanzToleranz(w: FlussWerte): number {
  const zufluss = Math.max(w.pv ?? 0, 0) + Math.max(w.grid ?? 0, 0) + Math.max(-(w.batt ?? 0), 0);
  const skala = Math.max(Math.abs(w.load ?? 0), zufluss);
  return Math.max(BILANZ_TOLERANZ_KW, BILANZ_TOLERANZ_ANTEIL * skala);
}

function und(namen: readonly string[]): string {
  return namen.length <= 1 ? namen.join('') : `${namen.slice(0, -1).join(', ')} und ${namen[namen.length - 1]}`;
}

/**
 * Der Satz, wenn die vier Werte nicht zusammenpassen: was liefert und was abnimmt, beide Seiten mit Zahl,
 * keine Ursache erfunden („Erzeugung und Bezug liefern 7,1 kW, der Verbrauch zeigt 9,6 kW“).
 */
export function widerspruchSatz(w: FlussWerte): string | null {
  if (w.pv == null || w.grid == null || w.batt == null || w.load == null) return null;
  const liefern: [string, number][] = [['Erzeugung', Math.max(w.pv, 0)]];
  if (w.grid > TOTBAND_KW) liefern.push(['Bezug', w.grid]);
  if (w.batt < -TOTBAND_KW) liefern.push(['Speicher', -w.batt]);
  const nehmen: [string, number][] = [['Verbrauch', Math.max(w.load, 0)]];
  if (w.grid < -TOTBAND_KW) nehmen.push(['Einspeisung', -w.grid]);
  if (w.batt > TOTBAND_KW) nehmen.push(['Laden', w.batt]);
  const summe = (l: [string, number][]) => kw(l.reduce((s, [, v]) => s + v, 0));
  const namen = (l: [string, number][]) => und(l.map(([n]) => n));
  const links = `${namen(liefern)} ${liefern.length > 1 ? 'liefern' : 'liefert'} ${summe(liefern)}`;
  const rechts = nehmen.length > 1 ? `${namen(nehmen)} zeigen ${summe(nehmen)}` : `der Verbrauch zeigt ${summe(nehmen)}`;
  return `Die Werte passen gerade nicht zusammen: ${links}, ${rechts}. Darum rechnet das Cockpit keine Anteile aus.`;
}

/** Die Zeile unter dem Satz: welche Teile fehlen oder veraltet sind. `null` ohne Lücke. */
export function lueckenSatz(luecken: readonly BilanzLuecke[]): string | null {
  if (luecken.length === 0) return null;
  const gesehen = new Set<string>();
  const eindeutig = luecken.filter((l) => {
    const k = `${l.name}|${l.grund}`;
    if (gesehen.has(k)) return false;
    gesehen.add(k);
    return true;
  });
  const genannt = eindeutig.slice(0, LUECKEN_NAMEN).map((l) => `${l.name} (${l.grund})`);
  const mehr = eindeutig.length - genannt.length;
  return `Nicht mitgezählt: ${genannt.join(', ')}${mehr > 0 ? ` und ${mehr} weitere` : ''}.`;
}
