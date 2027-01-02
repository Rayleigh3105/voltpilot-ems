import { lazy, Suspense, type ReactNode } from 'react';
import { Card } from '../../designsystem/components/core/Card';
import { Icon } from '../../designsystem/components/core/Icon';
import type { RollenKanonischerWert, SiteEntity, SiteSource, SiteTopology } from '../api';
import type { LiveSnapshot } from '../live';
import type { AnlagenSub } from '../nav';
import { flowHasValues } from '../liveDetail';
import type { ChargingNodeOpts } from '../adaptiveFlow';
import { cockpitRollenTopologie } from '../pvRolle';
import { pvComposition } from '../pvComposition';
import type { ErzeugerBuehne } from '../erzeuger';
import { bilanzAusHerzschlag, flussBilanz } from '../flussBilanz';
import type { VerlaufStand } from '../lage';
import type { LiveMoment } from '../liveWerte';
import type { Betrieb, Rolle } from '../leitungsplan';
import type { PlanWordingKind } from '../schedule';
import type { Tag } from '../tagesleiste';
import type { VerbrauchKomposition } from '../verbrauchKomposition';
// Die Bühne ist ein eigenes, nachgeladenes Stück: der Einstieg bleibt unter
// seiner Grenze (`test/bundle-smoke.sh`), und der Platzhalter hält ihre Höhe,
// damit beim Nachladen nichts springt.
const EnergieBuehne = lazy(() => import('./EnergieBuehne').then((m) => ({ default: m.EnergieBuehne })));
import type { AusstattungStand } from '../ausstattungFlaechen';
import type { BuehnenStand } from './EnergieBuehne';
import './CockpitBlocks.css';

/**
 * Der obere Cockpit-Bereich: **die Bühne** (abgenommenes Konzept
 * `data/vp-cockpit-konzept-f4`, Richtung A; Captain-Go 30.07.2026).
 *
 * Seit Konzept `vp-cockpit-privat-konzept` (E4 = A, 08.11.2026) steht die
 * rechte Spalte IN der Bühne neben Kopf, Satz und Leitungsplan; Tagesleiste und
 * Listen laufen darunter über die volle Kartenbreite. Der Abschnitt zur
 * Bilanz-Leiste unten beschreibt den Stand davor.
 *
 * Links, auf ~62 % der Kartenbreite, das **bestehende** Energiefluss-Diagramm —
 * `AdaptiveEnergyFlow` für eine migrierte Anlage (die vorhandene
 * `hasTopology`-Weiche entscheidet), sonst `EnergyFlow`. **Es wird KEIN neues
 * Diagramm gebaut** (BUILD.md §2), und es wird auch nicht kleiner: die bindende
 * Captain-Vorgabe ist, dass der Fluss groß und präsent bleibt — er FÜLLT jetzt
 * seine Spalte (`size="hero"`), statt zusätzlich von einem eigenen Deckel
 * begrenzt zu werden.
 *
 * Rechts die **Bilanz-Leiste**: das kompakte Zeitraum-Segment steht direkt über
 * den Zahlen, die es regiert (§6.3), darunter der Geldblock mit der
 * Steuerungs-Zurechnung als Unterzeile, die Ringe (Autarkie/Eigenverbrauch,
 * die dem Zeitraum folgen — v3.2 M1) und die eine Fahrplan-Zeile. Die Blöcke
 * verteilen sich per `space-between` über die volle Bühnenhöhe, **deshalb gibt
 * es die tote Zone unter dem Geldblock strukturell nicht mehr**. Der
 * Energiefluss selbst bleibt „jetzt gerade". Ein Zeitraum-Wert, der nicht
 * vorliegt, erzeugt **keinen Ring** — nie „0 %"; und eine Komposition, die
 * KEINEN Leisten-Block beisteuert, bekommt gar keine Leiste (kein leerer
 * Rahmen, die Bühne wird dann einspaltig).
 *
 * Die Steuerzeile (`ControlStrip variant="zeile"`, Konzept b1 vom 20.10.2026,
 * Entscheid E2): am Rechner rechts unter der Leitkachel, am Telefon - und wo
 * es keine Leitkachel gibt - am Bühnenfuß über die volle Kartenbreite.
 *
 * Render-only: alles Abgeleitete kommt aus `cockpitWidgets.ts` `cockpitHero`.
 *
 * **V14 (Audit): schweigt das Gerät, entfällt das Diagramm.** Vier „—"-Knoten
 * auf ~450 px sind keine Information; dann bekommt der WEG NACH VORN diesen
 * Platz (Was kann ich tun?, drei konkrete Schritte, ein Absprung zum Gerät).
 * **V11:** die Wetter-Zeile stand doppelt auf einem Bildschirm (hier UND in
 * der Wetter-Kachel) — hier ist sie weg, die Kachel trägt sie.
 */
export function CockpitHero({
  topology,
  snapshot,
  stale = false,
  ruhig = false,
  sources = null,
  pins = null,
  onOpenSub,
  footer,
  steuerung = null,
  ladenHinweis = null,
  showRail = true,
  seite = null,
  pvRollen = null,
  verbrauchRollen = null,
  netzRollen = null,
  buehne = null,
  moment,
  verlauf = null,
}: {
  /** Nicht-null = migrierte Anlage → das adaptive Diagramm. */
  topology: SiteTopology | null;
  snapshot: LiveSnapshot;
  stale?: boolean;
  /**
   * B11: der Kopf-Satz hat schon „Alles läuft …" gesagt (Ton `ok`, aber ohne
   * zeichenbaren Fluss) - dann darf die Hilfe hier nicht gleichzeitig
   * „Ist Ihr Gerät mit Strom versorgt?" fragen. Zwei Aussagen zur selben Lage
   * sind eine zu viel (Leitsatz 1).
   */
  ruhig?: boolean;
  /**
   * Die Messstellen der Anlage: eine Multi-Wechselrichter-Anlage erklärt ihre
   * Solar-Zahl unter dem Diagramm (#524; rendert sich bei < 2 messenden
   * Geräten selbst weg). Die Frische-Zeile lebt seit dem Cockpit+Live-Merge
   * NUR noch als Kopf-Chip (R4: eine Frischewahrheit).
   */
  sources?: SiteSource[] | null;
  /** Die PIN-Fakten der Komponenten (`edgeSourceId`/`orphanedPin`) - sie
      ordnen jede Quelle ihrer Komponente zu, nie die Reihenfolge. */
  pins?: SiteEntity[] | null;
  onOpenSub: (sub: AnlagenSub) => void;
  /**
   * Der **Bühnenfuß** in voller Kartenbreite (heute: die Steuerungs-Zeile).
   * Er hängt bewusst NICHT mehr in der Fluss-Spalte — dort blieb die rechte
   * Hälfte daneben leer (Befund P4 des Konzepts).
   */
  footer?: ReactNode;
  /**
   * Die Steuerzeile (Konzept b1, E2): rechts unter der Leitkachel, wenn es die
   * rechte Spalte gibt, sonst am Bühnenfuß.
   */
  steuerung?: ReactNode;
  /**
   * Der Satz „Laden bei Bezug" (K8/B2, `ladenBeiBezug.ts`) - steht unter dem
   * Fluss, solange der Speicher lädt, während das Netz liefert. null = nichts.
   */
  ladenHinweis?: string | null;
  /**
   * Der fünfte Kreis „Laden" (Konzept `vp-verbraucher-cockpit-k1` §6, E3) —
   * ein Abzweig VOM Haus. Er wird durchgereicht, nie hier abgeleitet: die
   * eine Ableitung ist `ladenKachel.ladeFlussKnoten`, damit Diagramm und Kachel
   * über dieselbe Säule nichts Verschiedenes behaupten können. null (keine
   * Ladepunkte) rendert das Diagramm ZEICHENGLEICH zu vorher.
   */
  charging?: ChargingNodeOpts | null;
  /**
   * Der Kreis „Laden (eigener Anschluss)" (Cockpit Phase 1 / C2) - Säulen an
   * einem EIGENEN Netzanschluss hängen am HUB neben dem Haus, nicht als Abzweig
   * darunter: ihre Kilowatt stecken nicht in der Hausmessung.
   */
  chargingOwn?: ChargingNodeOpts | null;
  /**
   * Ob rechts neben dem Fluss eine Spalte steht (am Rechner). Am Telefon steht
   * die Leitkachel als erste Kachel unter der Bühne.
   */
  showRail?: boolean;
  /**
   * Die **Leitkachel** rechts neben dem Fluss (Konzept „Cockpit als
   * Tagesfilm“): „Unterm Strich“, der Börsenpreis oder die Lastspitze. Sie
   * steht dann nicht noch einmal im Raster darunter.
   */
  seite?: ReactNode;
  /**
   * Aktiviert die Umbenennen-Stifte in der PV-Zusammensetzung (Konzept
   * `vp-entity-alias-k1` §5): der Wunsch entsteht beim Blick auf DIESE Liste.
   * Es führt in denselben Bearbeitungsort wie das Anlagen-Modell.
   */
  rename?: { siteId: string; boxRef: string | null; onRenamed: () => void } | null;
  /**
   * Die Eingaben der Bühne (Konzept „Cockpit als Tagesfilm“): Betriebsmodell,
   * der heutige Tag (Verlauf + Plan), das Lastspitzen-Ziel und „Verbrauch im
   * Detail“. Fehlt sie, zeigt die Bühne nur „jetzt“, ohne Tagesleiste.
   */
  buehne?: {
    betrieb: Betrieb;
    tag: Tag | null;
    zielKw: number | null;
    /** Läuft eine Hochlastzeit, heißt die Linie am Netz „Grenze“ und der Satz nennt das Fenster. */
    grenze?: { satz: string; von: number; bis: number } | null;
    /** Ein ruhiger Satz unter dem Satz zum Moment. */
    hinweis?: string | null;
    verbrauch: VerbrauchKomposition | null;
    planKind: PlanWordingKind;
    isPhone: boolean;
    now: Date;
    /** Ein Knoten-Blatt geht auf/zu (z. B. um die Tagessummen je Gerät zu holen). */
    onBlatt?: (art: Rolle | null) => void;
    /** Die Anlage: „Verlauf ansehen“ im Blatt öffnet ihren Messwert im Reiter „Messwerte“. */
    siteId?: string;
    /**
     * Erzeugeranlage an einer Anlagensteuerung (EZ-8): der Moment kommt aus dem Bild der Steuerung,
     * nicht aus der Hausbilanz der Box (die Werte gehen in V1 nicht in die Energiebilanz, Konzept §4.2).
     */
    erzeuger?: ErzeugerBuehne | null;
    /** §7.3 Stelle 3: der ruhige Chip am Netz-Knoten, nur solange die Partner-Grenze unter 100 % liegt. */
    direktvermarktungChip?: string | null;
    /** Was die Anlage erzeugt (Wind, Motor, Sonne). */
    ausstattung?: AusstattungStand;
  } | null;
  /**
   * Der kanonische PV-ROLLEN-Wert der Anlage (`GET …/rollen/pv`, vp-agg §2.4/B). Er ersetzt die Zahl
   * der zugeordneten Geräte; Erzeuger ohne Zuordnung zählen mit ihrer eigenen Messung weiter
   * (`flussBilanz`). Das Blatt der Sonne nennt beide. null / keine Zuordnung = das Cockpit bleibt bei
   * der PV-Zusammensetzung.
   */
  pvRollen?: RollenKanonischerWert | null;
  verbrauchRollen?: RollenKanonischerWert | null;
  netzRollen?: RollenKanonischerWert | null;
  /**
   * Von wann die Werte von „jetzt“ sind (`liveWerte.ts`). Sind die gespeicherten alt, trägt er das Bild aus dem
   * Herzschlag der Box. `null` = noch unbekannt; ohne Angabe (Prüfbühnen) gelten die Werte als live.
   */
  moment?: LiveMoment | null;
  /** Bis wohin die Tageswerte reichen, solange das nicht „bis jetzt“ ist. */
  verlauf?: VerlaufStand | null;
}) {
  const rollenTopologie = cockpitRollenTopologie(topology, [pvRollen, verbrauchRollen, netzRollen]);
  const erzeuger = buehne?.erzeuger ?? null;
  // Die EINE Ableitung der PV-Zusammensetzung aus der ROHEN Topologie: sie liefert die Zahl am
  // Sonnen-Knoten UND „Erzeugung im Detail“ - beide können sich nicht widersprechen. Auch mit
  // PV-Zuordnung: die Zuordnung ersetzt nur die Zahl der beteiligten Geräte, die übrigen Erzeuger
  // zählen mit dieser Messung weiter (`flussBilanz`, Schramm „Zuhause“ 07.11.2026).
  const composition = topology ? pvComposition(topology, sources, pins) : null;
  // Der Moment „jetzt“ als EIN stimmiger Satz aus Erzeugung, Netz, Speicher und Verbrauch.
  const rollen = { pv: pvRollen, load: verbrauchRollen, grid: netzRollen };
  const gespeichert = erzeuger ? null : flussBilanz({ topology, snapshot, pv: composition, rollen });
  const ausHerzschlag = gespeichert && moment?.herzschlag ? bilanzAusHerzschlag(gespeichert, moment.herzschlag, rollen) : null;
  const bilanz = ausHerzschlag?.bilanz ?? gespeichert;
  const stand: BuehnenStand | null | undefined = moment && {
    live: moment.live,
    ts: moment.ts,
    ohneGeraete: ausHerzschlag != null,
    aeltere:
      ausHerzschlag && moment.gespeichert && Object.keys(ausHerzschlag.aeltere).length > 0
        ? { werte: ausHerzschlag.aeltere, ts: moment.gespeichert }
        : null,
  };
  // Was die Sonne zeigt, ist auch ein Fluss: eine reine Erzeugeranlage ohne Hauptgerät (Schramm
  // „Zuhause“, 07.11.2026) hat ihre PV nur über die gepinnten Quellen - die Zahl am Sonnen-Knoten
  // kommt genau daher. Ohne diese Zeile sagte das Cockpit „Ist Ihr Gerät mit Strom versorgt?“,
  // während drei Wechselrichter lieferten.
  const hasFlow = erzeuger != null || flowHasValues(rollenTopologie, snapshot) || composition?.totalKw != null;
  // Rechts neben dem Fluss steht am Rechner die LEITKACHEL (Konzept „Cockpit
  // als Tagesfilm“) - „Unterm Strich“, der Börsenpreis oder die Lastspitze -,
  // und wenn der Fluss selbst führt, der Block „Heute“ (Konzept
  // `vp-cockpit-privat-konzept`, E1/E4). Einen Werteblock „Dieser Moment“ gibt
  // es dort nicht mehr (Konzept b1, E1): die Werte stehen an den Knoten.
  // Die Spalte steht IN der Bühne, nur neben Kopf, Satz und Leitungsplan; nur
  // wenn es keinen Fluss gibt (V14), bleibt sie die rechte Spalte der Karte.
  const spalte = showRail && seite != null;
  const seitenInhalt = spalte ? (
    <>
      <div className="vp-hero-leit">{seite}</div>
      {steuerung && <div className="vp-hero-steuer">{steuerung}</div>}
    </>
  ) : null;
  const hasRail = spalte && !hasFlow;
  return (
    <Card
      padding="lg"
      radius="lg"
      className={`vp-cockpit-hero${hasRail ? '' : ' vp-stage-norail'}`}
      style={{ minWidth: 0 }}
    >
      <div className="vp-hero-flow">
        {hasFlow ? (
          <Suspense fallback={<div className="vp-eb-warten" aria-hidden="true" />}>
          <EnergieBuehne
            jetzt={erzeuger ? erzeuger.jetzt : bilanz!}
            stale={stale}
            betrieb={buehne?.betrieb ?? 'eigenverbrauch'}
            tag={buehne?.tag ?? null}
            zielKw={buehne?.zielKw ?? null}
            grenze={buehne?.grenze ?? null}
            hinweis={buehne?.hinweis ?? null}
            verbrauch={buehne?.verbrauch ?? null}
            pv={bilanz?.erzeugung ?? composition}
            bilanz={bilanz}
            rollen={rollen}
            stand={stand}
            verlauf={verlauf}
            planKind={buehne?.planKind ?? 'eigenverbrauch'}
            isPhone={buehne?.isPhone ?? false}
            now={buehne?.now ?? new Date()}
            onBlatt={buehne?.onBlatt}
            onOpenSub={onOpenSub}
            verlaufAnlage={buehne?.siteId ? { siteId: buehne.siteId, topology } : null}
            erzeuger={erzeuger}
            seite={seitenInhalt}
            direktvermarktungChip={buehne?.direktvermarktungChip ?? null}
            ausstattung={buehne?.ausstattung ?? null}
          />
          </Suspense>
        ) : (
          <NoFlowGuidance onOpenSub={onOpenSub} ruhig={ruhig} />
        )}
        {hasFlow && ladenHinweis && (
          <p className="vp-hero-hinweis" role="status">
            <Icon name="info" size={14} />
            <span>{ladenHinweis}</span>
          </p>
        )}
        {/* vp-agg §2.4/B: die Aufschlüsselung der kanonischen Rollen je Gerät
            steht im Blatt des jeweiligen Knotens - nicht noch einmal hier. */}
      </div>

      {hasRail && <div className="vp-hero-side">{seitenInhalt}</div>}

      {(footer || (steuerung && !spalte)) && (
        <div className="vp-stage-foot">
          {footer}
          {!spalte && steuerung}
        </div>
      )}
    </Card>
  );
}

/**
 * V14: der Platz des Diagramms, wenn es nichts zu zeichnen gibt. Kein leeres
 * Diagramm, keine erfundene Null — die drei Dinge, die wirklich helfen.
 */
function NoFlowGuidance({ onOpenSub, ruhig = false }: { onOpenSub: (sub: AnlagenSub) => void; ruhig?: boolean }) {
  // B11: der Kopf sagt in dieser Lage schon „Alles läuft …" - die Fehlersuche
  // (Strom? Internet?) würde das Gegenteil behaupten. Der Weg zum Gerät bleibt,
  // nur ohne die Checkliste für ein Problem, das es gerade nicht gibt.
  if (ruhig) {
    return (
      <div className="vp-hero-noflow">
        <p className="vp-muted">
          Ihr Gerät meldet sich - der Energiefluss erscheint, sobald die ersten Werte eintreffen.
        </p>
        <button type="button" className="vp-btn vp-btn-ghost" onClick={() => onOpenSub('modell')}>
          <Icon name="cpu" size={16} />
          Gerät ansehen
        </button>
      </div>
    );
  }
  return (
    <div className="vp-hero-noflow">
      <h3>Was kann ich tun?</h3>
      <ol>
        <li>Ist Ihr Gerät mit Strom versorgt?</li>
        <li>Hat es Verbindung zum Internet (Kabel oder WLAN)?</li>
        <li>Nach einem Neustart dauert es ein paar Minuten, bis Werte ankommen.</li>
      </ol>
      <button type="button" className="vp-btn vp-btn-ghost" onClick={() => onOpenSub('modell')}>
        <Icon name="cpu" size={16} />
        Gerät prüfen
      </button>
      <p className="vp-muted">
        Sobald Ihr Gerät wieder sendet, erscheint hier automatisch der Energiefluss.
      </p>
    </div>
  );
}

