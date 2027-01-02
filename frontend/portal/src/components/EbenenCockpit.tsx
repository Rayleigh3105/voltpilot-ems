import { Recht } from './Recht';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Card } from '../../designsystem/components/core/Card';
import { Icon } from '../../designsystem/components/core/Icon';
import { IconTile } from '../../designsystem/components/core/IconTile';
import {
  type Betriebsart,
  type ControlStatus,
  type Earnings,
  type Funktionen,
  type Overview,
  type SchedulePlan,
  type Site,
  type StandorteAmStichtag,
  type StandortZuordnungVorschau as StandortZuordnungVorschauDaten,
} from '../api';
import { api } from '../apiVoll';
import { berlinDay, fleetTonalitaet } from '../fleet';
import { ortsHinweis } from '../cockpitLayout';
import { anlageRoute, aufbauHash, pageRoute, standortAufbauHash, standortRoute, type AufbauNeu, type Route } from '../nav';
import { misst, type EbenenLeistenKachel } from '../ebenenNav';
import { hatHauptzaehler } from '../anlageEnergiebilanz';
import {
  CANONICAL_PORTFOLIO,
  anlagenZeilen,
  flottenAussage,
  leistenZellen,
  portfolioAnwendungen,
  portfolioDichte,
  portfolioKennzahlen,
  ruheSatz,
  tabellenSpalten,
  verfuegbareBausteine,
  type AnlagenZeile,
  type PortfolioBausteinId,
} from '../portfolioCockpit';
import { anlageEnergie, anlageKurve } from '../anlageEnergie';
import { ohneErzeugungsMesswert } from '../nurNetzZaehler';
import { useAusstattungen } from '../useAusstattungen';
import { AnlagenEnergie } from './AnlagenEnergie';
import { usePortfolioHistorie } from '../usePortfolioHistorie';
import { usePortfolioKpis } from '../usePortfolioKpis';
import { portfolioKacheln } from '../portfolioKacheln';
import { PortfolioKacheln } from './PortfolioKacheln';
import { vorschauZeilen, type VorschauZeile } from '../portfolioVorschau';
import {
  anlagenDerEbene,
  funktionenDesStandorts,
  funktionenKarte,
  geldAnlagen,
  kopfzeile,
  standortGruppen,
  standortLeerzustand,
  steuerndeAnlagen,
  type UebersichtEbene,
} from '../uebersicht';
import { useCockpitLayout } from '../useCockpitLayout';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { useIsPhone } from '../useIsPhone';
import { AnlageAnlegenDrawerLazy as AnlageAnlegenDrawer } from './AnlageAnlegenDrawerLazy';
import { AnlagenTabelle } from './AnlagenTabelle';
import { AnlageStandortDialog } from './AnlageStandortDialog';
import { AnpassenLeiste, AnpassenListe } from './CockpitAnpassen';
import { KennzahlLeiste } from './KennzahlLeiste';
import { RowMenu } from './RowMenu';
import { FunktionenKarte } from './FunktionenKarte';
import { SteuernAssistentLazy as SteuernAssistent } from './SteuernAssistentLazy';
import { UebersichtBausteine, useUebersichtBausteine } from './UebersichtBausteine';
import { TieferEinsteigen } from './TieferEinsteigen';
import { useRollen } from '../rollen';
import { browserSpeicher, entwurfLesen, messenEinstiegeDerKarte } from '../messenAssistent';
import { useMessenEinstieg } from '../messenEinstieg';
import { NochNichtZugeordnetKarte, StandortVorschau } from './StandortVorschau';
import { FunktionsZustaende, StandortGruppeKopf } from './StandortGruppeKopf';
import { EmptyState, ErrorState, Skeleton } from './States';
import { useReportFirstPaint } from '../bootReady';
import './PortfolioCockpit.css';
import { HochlastFristenAbschnitt } from './HochlastFristen';
import { useHochlastFristen } from '../useHochlastFristen';
import './EbenenCockpit.css';
// LIVE: die Kennzahlen-Leiste zeigt gemessene Ist-Werte (PV jetzt, Netz).
import { ERLOES_POLL_MS, LIVE_POLL_MS } from '../pollCadence';

/** Re-render cadence of the freshness/liveness derivations. */
const TICK_MS = 5_000;

/** Bis zu so vielen Anlagen tragen die Karten eine Tageskurve; darüber entfällt sie (Perf). */
const KURVEN_BIS_ANLAGEN = 12;

/**
 * DIE UEMS-ÜBERSICHT EINER EBENE — Unternehmens- und Standort-Übersicht
 * (UEMS AP-01 IP-6, E2) sowie „Standort › Anlagen“ (AP-13 IP-2, `nurAnlagen`).
 *
 * Bis zum Nachzug von main (d1d67b97e, 25.09.2026) war sie der Ebenen-Zweig des
 * `PortfolioCockpit`. main hat die FLOTTE („Meine Anlagen“/„Portfolio“) auf
 * die vier Blöcke der Kunden-Übersicht umgestellt und Kennzahlen-Leiste und
 * Anlagen-Tabelle dort entfernt; die UEMS-Ebenen tragen beides unverändert weiter
 * (Kopfzeile mit Zahlen und Datenlage, Standort-Gruppen, Geld-Regel A13,
 * Übersichts-Bausteine der Messstellen-Welt, Karte „Funktionen“, Vorschlags-
 * Karte, Zuordnung korrigieren). Deshalb wohnt dieser Zweig jetzt hier: die Flotte
 * bleibt frei von Tabelle, Leiste und Betriebsart-Weiche (`migration.test.ts`),
 * die Ebenen bleiben zeichengleich.
 *
 * Sie liest von oben nach unten: **Kopf** (Titel/Kopfzeile, Aktionen im „···"-
 * Menü) → **Kennzahlen-Leiste** → **EINE Anlagen-Tabelle** in zwei Dichten, mit
 * aufklappbarer Vorschau je Zeile → Übersichts-Bausteine → Karte „Funktionen“.
 *
 * **Render-only.** Jede Zahl, jedes Wort, jede Auslassung und jede Sortierung
 * entsteht im reinen `portfolioCockpit.ts` / `portfolioVorschau.ts` /
 * `uebersicht.ts`, die Anordnung im ebenso reinen `cockpitLayout.ts`.
 */
export interface EbenenCockpitProps {
  sites: Site[];
  onNavigate: (route: Route) => void;
  onReload: (selectSiteId?: string) => void;
  isAdmin?: boolean;
  /** U0-Rahmen (effektiv, aus /tenant-context); null = unbekannt → komfortabel. */
  betriebsart?: Betriebsart | null;
  /** Der Titel der Fläche — er kommt von der Route (Portfolio / Meine Anlagen). */
  titel: string;
  /**
   * ⚠ Steht der Name der Ebene SCHON über dieser Fläche? Seit der
   * Navigations-Runde „zwei Ebenen" (#503) trägt die Betreiber-Ebene die
   * Reiter `Übersicht · Messwerte · Erlöse` ÜBER dem Seitenkopf, und die
   * Kopfzeile nennt die Ebene als Krume — der Titel stünde dann ZWEIMAL auf
   * einem Bildschirm, während der aktive Reiter „Übersicht" sagt und die
   * Überschrift „Portfolio". Die Überschrift BLEIBT dann als Sprungziel
   * (`vp-sr-only`, das `AnlageSeite`-Muster des Mobil-Umbaus) und die
   * Flotten-Aussage führt sichtbar.
   *
   * Der Endkunden-Wirt (`UebersichtPage`, ohne Reiter) setzt es NICHT — dort
   * ist die Überschrift die einzige Stelle, die die Fläche benennt.
   */
  titelBereitsGenannt?: boolean;
  /** Der Kundenname für das Admin-Band des Anpassen-Modus. */
  kunde?: string | null;
  /**
   * UEMS AP-01 IP-6 — die Ebene: Unternehmens- oder Standort-Übersicht. Sie
   * bringt die Kopfzeile, die Standort-Gruppen, den Standort-Filter, die
   * Übersichts-Bausteine und die Geld-Regel mit. Die Flotte ohne Ebene ist das
   * `PortfolioCockpit`.
   */
  ebene: UebersichtEbene;
  /**
   * UEMS AP-13 IP-2 (Ü7): „Standort › Anlagen“ — nur die heutige Anlagen-Tabelle
   * der Ebene mit Titel, Zahlen und Datenlage; ohne Kennzahlen-Leiste, „Anpassen“,
   * Funktions-Zustände und Karte „Funktionen“ (die gehören der Übersicht). Die
   * Tabelle selbst ist dieselbe — dieselben Zeilen, Spalten und Vorschau.
   */
  nurAnlagen?: boolean;
  /**
   * §5.1 „Tiefer einsteigen": die Arbeitsgruppen des Unternehmens
   * ({@link unternehmensGruppen}, aus `App.tsx`) als Sprungkarten am Fuß der
   * Unternehmens-Übersicht. Leer am Standort und unter drei messenden
   * Standorten — dann steht dort nichts.
   */
  tieferGruppen?: readonly EbenenLeistenKachel[];
}

export function EbenenCockpit({
  sites,
  onNavigate,
  onReload,
  isAdmin = false,
  betriebsart = null,
  titel,
  titelBereitsGenannt = false,
  kunde = null,
  ebene,
  nurAnlagen = false,
  tieferGruppen = [],
}: EbenenCockpitProps) {
  const hochlastFristen = useHochlastFristen();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [siteDrawer, setSiteDrawer] = useState(false);
  // Boot-Cover: die Übersicht der Ebene hat ihr erstes echtes Bild, sobald die Übersicht steht, der Fehlerzustand
  // greift oder es (leer) gar keine Anlage gibt - wie im Portfolio-Cockpit. Ohne die Meldung hing der Lader bei jeder
  // Anmeldung eines UEMS-Kunden bis zur 3-s-Grenze über fertigem Inhalt.
  useReportFirstPaint(overview != null || failed || sites.length === 0);
  const [steuernStandort, setSteuernStandort] = useState<string | null>(null);
  const [offen, setOffen] = useState<string | null>(null);
  /** `undefined` = lädt noch, `null` = nicht abrufbar (fail-soft). */
  const [funktionen, setFunktionen] = useState<Funktionen | null | undefined>(undefined);
  const [standortVorschlag, setStandortVorschlag] = useState<StandortZuordnungVorschauDaten | null>(null);
  const [standortVorschauOffen, setStandortVorschauOffen] = useState(false);
  const [korrektur, setKorrektur] = useState<{
    anlage: Site;
    standorte: StandorteAmStichtag;
    ersterTag: string;
  } | null>(null);
  const isPhone = useIsPhone();
  const mitEbene = ebene != null;
  const rollen = useRollen();
  // AP-01 E5 = A: die Karte „Funktionen“ öffnet den EINEN Messen-Assistenten der App; ohne Wirt bleibt der Hinweis.
  const messen = useMessenEinstieg();
  const messenRunde = messen?.runde ?? 0;
  // Vor der Bestätigung gibt es noch keine UEMS-Ebene: der Mehr-Anlagen-Bestand landet im
  // bisherigen Portfolio (dort trägt `PortfolioCockpit` den leisen Einstieg im ⋯-Menü, firstmate
  // K2); nach der Bestätigung bleibt sie zusätzlich auf der Unternehmens-Ebene zulässig.
  const darfStandorteEinrichten = ebene.art === 'unternehmen' && rollen.darf('standort.verwalten', null);

  useEffect(() => {
    let active = true;
    api.overview().then(
      (o) => {
        if (!active) return;
        setOverview(o);
        setFailed(false);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [reloadKey]);

  /*
   * Das Geld ist seit Revision 2 EINE Zelle („Vorteil heute") und braucht
   * deshalb nur noch den HEUTIGEN Tag — der frühere Zeitraum-Umschalter gehörte
   * zum Geld-Helden und ist mit ihm entfallen. Der Abruf ist fail-soft: ohne
   * ihn fehlt die Zelle, die Fläche bleibt.
   */
  useEffect(() => {
    let active = true;
    api.earnings('day').then(
      (e) => {
        if (active) setEarnings(e);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [reloadKey]);

  // UEMS AP-01 IP-6: der Zustand beider Funktionen je Standort — nur auf einer
  // Ebene geholt, jede andere Flotte fragt nichts Neues ab.
  useEffect(() => {
    if (!mitEbene) return;
    let active = true;
    api.funktionen().then(
      (f) => {
        if (active) setFunktionen(f);
      },
      () => {
        if (active) setFunktionen(null);
      },
    );
    return () => {
      active = false;
    };
  }, [reloadKey, mitEbene, messenRunde]);

  // AP-02 IP-10/O18: nur ein berechtigter Kunde auf der Unternehmensebene
  // lädt und sieht die neue Fläche. Ein reiner Betriebskunde bleibt zeichengleich.
  useEffect(() => {
    if (!darfStandorteEinrichten || nurAnlagen) {
      setStandortVorschlag(null);
      return;
    }
    let aktiv = true;
    api.standortZuordnungVorschlag().then(
      (v) => aktiv && setStandortVorschlag(v.anlagenZahl > 0 ? v : null),
      () => aktiv && setStandortVorschlag(null),
    );
    return () => { aktiv = false; };
  }, [darfStandorteEinrichten, nurAnlagen, reloadKey]);

  useFreshnessPoll(() => {
    setNow(new Date());
    api.overview().then(
      (o) => setOverview(o),
      () => {},
    );
  }, LIVE_POLL_MS);
  // Die Erlöse im eigenen Takt (`pollCadence.ts`): sie kommen aus 15-Minuten-Rollups, der Live-Takt holte
  // rund 90-mal dieselbe Zahl der teuersten Lese-Abfrage.
  useFreshnessPoll(() => {
    api.earnings('day').then(
      (e) => setEarnings(e),
      () => {},
    );
  }, ERLOES_POLL_MS);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const dichte = portfolioDichte(betriebsart);
  const configById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  // UEMS AP-13 IP-7: die Bausteine der Messstellen-Welt — nur auf einer Übersicht, nicht auf „Standort › Anlagen“.
  const anlagenDerSicht = useMemo(() => anlagenDerEbene(sites, ebene).map((s) => ({ id: s.id, name: s.name })), [sites, ebene]);
  // Konzept Runde 4: die Energie-Karten tragen eine Tages-Verlaufskurve — dieselbe
  // Tages-Historie wie der Reiter „Energie" (geteilter Cache); bei sehr vielen
  // Anlagen entfällt sie, statt die Seite zu bremsen (nur auf der Übersicht).
  const { daten: historien } = usePortfolioHistorie(
    anlagenDerSicht,
    'day',
    berlinDay(now),
    !nurAnlagen && anlagenDerSicht.length > 0 && anlagenDerSicht.length <= KURVEN_BIS_ANLAGEN,
  );
  const histById = useMemo(
    () => new Map((historien ?? []).map((h) => [h.siteId, h.history] as const)),
    [historien],
  );
  // Wer nur am Netz-Zähler misst, entscheidet die Ausstattung - mit derselben Grenze wie die Kurven.
  const ausstattungen = useAusstattungen(
    !nurAnlagen && anlagenDerSicht.length <= KURVEN_BIS_ANLAGEN ? anlagenDerSicht.map((a) => a.id) : [],
  );
  // Konzept §4.2: das Kennzahl-Kachelraster der Unternehmens-Übersicht (Leitkennzahl,
  // Verbrauch vs. Vorjahr, Lastspitze, Kosten) aus dem Backend-Aggregat.
  const kpiAktiv = !nurAnlagen && ebene?.art === 'unternehmen';
  const { kpis, laedt: kpiLaedt, fehler: kpiFehler, erneut: kpiErneut } = usePortfolioKpis(kpiAktiv);
  const kpiRaster = useMemo(() => (kpis ? portfolioKacheln(kpis) : null), [kpis]);
  const uems = useUebersichtBausteine(ebene && !nurAnlagen ? ebene : null, anlagenDerSicht, funktionen ?? null);
  // UEMS AP-13 IP-8 (Ü7, versprochen von IP-2): „Standort › Anlagen“ trägt je Zeile den Weg „Energiebilanz“ — nur für eine
  // Anlage mit Hauptzähler in der Stellung (dieselbe Frage wie der Reiter). Die Übersicht fragt nichts und bleibt gleich.
  // Seit „Standort › Anlagen“ im Aufbau aufgegangen ist, trägt die Standort-Übersicht diese Wege selbst — nur, wo der
  // Standort misst: ein Betriebskunde bekommt weder das Wort noch die Abfragen je Anlage (O18).
  const mitBilanzWeg =
    ebene?.art === 'standort' &&
    misst({ standorte: null, funktionen: funktionen ?? null, kennzahlen: null }, ebene.standort.id);
  const [energiebilanz, setEnergiebilanz] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!mitBilanzWeg) return;
    let aktiv = true;
    Promise.all(
      anlagenDerSicht.map((a) =>
        Promise.resolve()
          .then(() => api.anlageBilanz(a.id, 'tag'))
          .then(
            (b) => (hatHauptzaehler(b) ? a.id : null),
            () => null,
          ),
      ),
    ).then((ids) => aktiv && setEnergiebilanz(new Set(ids.filter((x): x is string => x !== null))));
    return () => {
      aktiv = false;
    };
  }, [mitBilanzWeg, anlagenDerSicht]);
  // AP-13 IP-8 (U7a, #1407 P2): derselbe geführte Einstieg in den bestehenden
  // Zuordnungsdialog, egal ob die Sicht die Tabelle oder die Energie-Karten zeigt.
  const zuordnungKorrigieren = mitBilanzWeg
    ? (id: string) => {
        void api.standorte().then((antwort) => {
          const anlage = sites.find((s) => s.id === id);
          // Die Vorschlags-Bestätigung schreibt `site.created_at` als Beginn dieser
          // ersten Zuordnung. Genau dieser bestätigte Tag ist die Korrektur-Vorgabe.
          const zuordnung = antwort.standorte.flatMap((s) => s.anlagen).find((a) => a.id === id);
          if (anlage && zuordnung) setKorrektur({ anlage, standorte: antwort, ersterTag: zuordnung.gueltigAb });
        });
      }
    : undefined;
  const uemsInhalt = uems?.inhalt.join(',') ?? '';
  // Die Standort-Übersicht ist DIESELBE Fläche, auf die Anlagen des Standorts
  // gefiltert: jede Zahl darunter geht nur über sie.
  const blick = useMemo<Overview | null>(
    () => (overview && ebene ? { ...overview, sites: anlagenDerEbene(overview.sites, ebene) } : overview),
    [overview, ebene],
  );
  // Die Geld-Regel (A13): auf einer Ebene zählt Geld nur über die Anlagen, die
  // steuern oder Erzeuger/Speicher haben; ohne Ebene gilt das heutige Verhalten.
  const geld = useMemo(
    () => (ebene && blick ? geldAnlagen(blick.sites, funktionen ?? null) : null),
    [ebene, blick, funktionen],
  );
  const kennzahlen = useMemo(
    () => portfolioKennzahlen(blick, earnings, now, geld),
    [blick, earnings, now, geld],
  );
  const anwendungen = useMemo(
    () => portfolioAnwendungen(blick, configById),
    [blick, configById],
  );
  const verfuegbar = useMemo(
    () =>
      verfuegbareBausteine({
        anwendungen,
        kennzahlen,
        anlagen: blick?.sites.length ?? 0,
        uebersicht: ebene ? { geld: (geld?.size ?? 0) > 0, uems: uemsInhalt ? uemsInhalt.split(',') : [] } : null,
      }),
    [anwendungen, kennzahlen, blick, ebene, geld, uemsInhalt],
  );

  const layout = useCockpitLayout<PortfolioBausteinId>({
    schluessel: 'portfolio',
    flaeche: 'portfolio',
    canonical: CANONICAL_PORTFOLIO,
    verfuegbar,
    // Das Portfolio hat keine Bühne: es gibt dort keinen lead-fähigen
    // Baustein, also auch keinen Stern (der Server lehnt jeden Lead ab).
    blocks: [],
    kunde,
    quelle: {
      laden: () => api.tenantCockpitLayout('portfolio'),
      speichern: (layer, document) => api.saveTenantCockpitLayout(layer, document, 'portfolio'),
      zuruecksetzen: (layer) => api.resetTenantCockpitLayout(layer, 'portfolio'),
    },
  });

  const vorschau = useVorschau(offen, overview, now);

  // EIN Ort für Anlagen, VoltPilot-Boxen und Geräte: der Aufbau des Standorts. Das Menü führt dorthin und öffnet
  // die Handlung dort (`?neu=`), statt eigene Dialoge zu stapeln. Misst der Standort nicht (dann hat er keinen
  // Reiter „Aufbau“), ist es der Aufbau seiner ersten Anlage — derselbe Baum. Am Unternehmen gibt es keinen
  // einen Aufbau: dort führt der Weg über den Standort; nur die ERSTE Anlage entsteht direkt (Leerzustand).
  const standortHier = ebene.art === 'standort' ? ebene.standort : null;
  const ersteAnlage = standortHier?.anlagen[0]?.id ?? null;
  const zumAufbau = (neu: AufbauNeu) => {
    if (!standortHier) return;
    const standortMisst = misst({ standorte: null, funktionen: funktionen ?? null, kennzahlen: null }, standortHier.id);
    const ziel = standortMisst ? standortAufbauHash(standortHier.id, { neu }) : ersteAnlage ? aufbauHash(ersteAnlage, neu) : null;
    if (ziel) window.location.hash = ziel;
  };
  const aktionen = !standortHier
    ? []
    : ersteAnlage
      ? [
          { label: 'Anlage hinzufügen', recht: 'anlage.verwalten', icon: 'plus' as const, onClick: () => zumAufbau('anlage') },
          { label: 'VoltPilot-Box hinzufügen', recht: 'geraet.einrichten', icon: 'wifi' as const, onClick: () => zumAufbau('box') },
        ]
      : [{ label: 'Anlage hinzufügen', recht: 'anlage.verwalten', icon: 'plus' as const, onClick: () => setSiteDrawer(true) }];

  const aussage = blick ? flottenAussage(blick.sites, now) : null;
  const kopf =
    ebene && blick
      ? kopfzeile({
          ebene,
          sites: blick.sites,
          funktionen: funktionen ?? null,
          mitDatenlage: layout.resolved.order.includes('datenlage'),
          now,
        })
      : null;

  const unternehmen = ebene?.art === 'unternehmen';
  // Review PR2 §5.1 / Punkt 2 — Status-Variante A: die ruhige Statuszeile eskaliert
  // bei Handlungsbedarf zur Hinweiskarte unter dem Kopf. Zwei Quellen, beide nur auf
  // der Unternehmens-Übersicht (der Standort-Kopf behält seine Zeile): die Datenlage
  // (nicht „ok") und die Wiedervorlage-Eskalation „N Fristen überfällig · älteste
  // seit …" aus PR #1396 (`wiedervorlageStatus`, Konzept Wiedervorlage w1 Entscheid 9).
  const statusHinweise: { text: string; ton: string; route?: Route }[] = [];
  if (unternehmen && !nurAnlagen) {
    if (kopf?.datenlage != null && kopf.datenlage.ton !== 'ok') {
      statusHinweise.push({ text: kopf.datenlage.text, ton: kopf.datenlage.ton });
    }
    const wv = uems?.wiedervorlageStatus ?? null;
    if (wv) {
      statusHinweise.push({ text: `${wv.titel} · ${wv.satz}`, ton: 'warn', route: wv.sprung.route });
    }
  }
  const handlungsbedarf = statusHinweise.length > 0;

  const head = (
    <div className="vp-portfolio-kopf">
      <div className="vp-portfolio-titel">
        <h1 className={titelBereitsGenannt && !kopf?.titel && !nurAnlagen ? 'vp-sr-only' : undefined}>
          {nurAnlagen ? titel : (kopf?.titel ?? titel)}
        </h1>
        {kopf ? (
          <>
            {/* AP-13 IP-2: auf „Standort › Anlagen“ ist der Titel der Bereich — der Standort steht vor den Zahlen
                (die Kopfzeile des Standorts nennt ihn nicht: dort trägt ihn der Standort-Kopf der Übersicht). */}
            {nurAnlagen ? (
              <p className="vp-portfolio-zahlen">
                {[ebene?.art === 'standort' ? ebene.standort.name : kopf.titel, kopf.zahlen].filter(Boolean).join(' · ')}
              </p>
            ) : (
              kopf.zahlen && <p className="vp-portfolio-zahlen">{kopf.zahlen}</p>
            )}
            {kopf.datenlage && !handlungsbedarf && (
              <p className={`vp-portfolio-satz is-${kopf.datenlage.ton}`}>
                <span className="vp-portfolio-punkt" aria-hidden="true" />
                {kopf.datenlage.text}
              </p>
            )}
          </>
        ) : (
          aussage && (
            <p className={`vp-portfolio-satz is-${aussage.tone}`}>
              <span className="vp-portfolio-punkt" aria-hidden="true" />
              {aussage.text}
            </p>
          )
        )}
        {ebene?.art === 'standort' && !nurAnlagen && (
          <div className="vp-portfolio-funktionen">
            <FunktionsZustaende
              zeilen={funktionenDesStandorts(ebene.standort.id, funktionen ?? null)}
              laedt={funktionen === undefined}
            />
          </div>
        )}
      </div>
      <div className="vp-portfolio-aktionen">
        {/* §5.1: die Unternehmens-Übersicht hat eine feste Standardstruktur —
            kein „Anpassen". Die Standort-Übersicht ordnet ihre Leiste weiter. */}
        {overview != null && !layout.anpassen && !nurAnlagen && !unternehmen && (
          <Recht aktion="cockpit.anpassen" still><Button
            variant="ghost"
            iconLeft={<Icon name="sliders" size={18} />}
            onClick={layout.start}
          >
            Anpassen
          </Button></Recht>
        )}
        {aktionen.length > 0 && <RowMenu items={aktionen} label="Weitere Aktionen" />}
      </div>
    </div>
  );

  const drawers = (
    <>
      <AnlageAnlegenDrawer
        open={siteDrawer}
        onClose={() => setSiteDrawer(false)}
        existingSites={sites}
        standortId={standortHier?.id ?? null}
        onChanged={(createdSiteId) => {
          onReload(createdSiteId);
          setReloadKey((k) => k + 1);
        }}
      />
    </>
  );

  if (sites.length === 0) {
    return (
      <>
        {head}
        <Card padding="lg" radius="lg">
          <div className="vp-empty">
            <IconTile category="solar" size={48} style={{ margin: '0 auto var(--vp-space-4)' }}>
              <Icon name="sun" size={24} />
            </IconTile>
            <h3>{isAdmin ? 'Dieser Mandant hat noch keine Anlage' : 'Noch keine Anlage'}</h3>
            <p>
              {isAdmin
                ? 'Sobald für diesen Mandanten eine Anlage angelegt ist, erscheint sie hier.'
                : 'Legen Sie Ihre erste Anlage an — danach sehen Sie hier alle Ihre Anlagen mit ihren Kennzahlen und ihrem Zustand.'}
            </p>
            <Recht aktion="anlage.verwalten"><Button
              variant="primary"
              iconLeft={<Icon name="plus" size={18} />}
              onClick={() => setSiteDrawer(true)}
            >
              {isAdmin ? 'Anlage anlegen' : 'Erste Anlage anlegen'}
            </Button></Recht>
          </div>
        </Card>
        {drawers}
      </>
    );
  }

  if (overview == null && failed) {
    return (
      <>
        {head}
        <Card padding="lg" radius="lg">
          <ErrorState
            message="Ihr Portfolio konnte gerade nicht geladen werden. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut."
            onRetry={() => setReloadKey((k) => k + 1)}
          />
        </Card>
        {drawers}
      </>
    );
  }

  if (overview == null) {
    return (
      <>
        {head}
        <Skeleton height={96} radius="var(--vp-radius-md)" />
        <div style={{ marginTop: 'var(--vp-space-4)' }}>
          <Skeleton height={240} radius="var(--vp-radius-md)" />
        </div>
        {drawers}
      </>
    );
  }

  const sicht = blick ?? overview;
  const tonalitaet = fleetTonalitaet(
    sicht.sites.map((s) => ({
      profil: configById.get(s.id)?.profil ?? null,
      plantKind: s.plantKind,
    })),
  );
  const zellen = leistenZellen({
    order: layout.resolved.order,
    kennzahlen,
    anlagen: sicht.sites.length,
    tonalitaet,
  });
  const zeilen = anlagenZeilen({ overview: sicht, earnings, configById, dichte, now, geld });
  const gruppen =
    ebene?.art === 'unternehmen'
      ? standortGruppen({ ebene, zeilen, sites: sicht.sites, funktionen: funktionen ?? null, now }).map(
          (g) => ({
            key: g.key,
            zeilen: g.zeilen,
            leer: g.leer,
            kopf: (
              <StandortGruppeKopf
                gruppe={g}
                laedt={funktionen === undefined}
                onOeffnen={(id) => onNavigate(standortRoute(id))}
                onZuordnen={() => onNavigate(pageRoute('portfolio-standorte'))}
              />
            ),
          }),
        )
      : null;
  const spalten = tabellenSpalten(zeilen, layout.resolved.order);
  const ruhe = ruheSatz(layout.resolved.order);
  // Konzept Runde 4: „Anlagen nach Standort" zeigt auf der Übersicht Energiedaten
  // je Anlage (reines Modell `anlageEnergie`), nicht mehr die Tabelle. Die Rollen
  // (PV/Speicher) entscheiden, welche Energiedaten je Anlagentyp Sinn ergeben.
  // Review PR2 §6: die Betriebsart (steuert / reine Messung) kommt aus den
  // Funktionen, NICHT aus den Rollen — eine gesteuerte Anlage ist nie „reine
  // Messung". `null` (Funktionen laden noch) zählt vorerst als nicht gesteuert.
  const steuertSet = steuerndeAnlagen(funktionen ?? null);
  const rollenById = new Map(
    sicht.sites.map(
      (s) =>
        [
          s.id,
          {
            pv: s.roleCounts?.pv ?? 0,
            storage: s.roleCounts?.storage ?? 0,
            steuert: steuertSet?.has(s.id) ?? false,
          },
        ] as const,
    ),
  );
  const nichtZugeordnetSet = new Set(
    standortVorschlag?.gruppen.flatMap((g) => g.anlagen.map((a) => a.anlageId)) ?? [],
  );
  const siteById = new Map(sicht.sites.map((s) => [s.id, s] as const));
  const energieKarte = (z: AnlagenZeile) => {
    const site = siteById.get(z.id);
    const history = histById.get(z.id) ?? null;
    return anlageEnergie(
      z,
      rollenById.get(z.id) ?? { pv: 0, storage: 0, steuert: false },
      nichtZugeordnetSet.has(z.id),
      anlageKurve(history, now, site != null && ohneErzeugungsMesswert(site, ausstattungen.get(z.id) ?? null, history)),
    );
  };
  const energieGruppen = gruppen
    ? gruppen.map((g) => ({ key: g.key, kopf: g.kopf, karten: g.zeilen.map(energieKarte), leer: g.leer }))
    : null;
  const energieKarten = energieGruppen ? [] : zeilen.map(energieKarte);
  // Review PR2 §5.1: die Unternehmens-Übersicht folgt der freigegebenen
  // Standardstruktur (Kopf+Statuszeile → Kacheln → Anlagen → „Was steht an" →
  // „Tiefer einsteigen"). Die rollengesteuerte Reihenfolge der Bausteine
  // (`einstieg.ts`) bleibt als Modul technisch möglich, führt die Übersicht
  // aber nicht mehr. Die dichten Bausteine (Messstellen, Energiebilanz,
  // Kennzahlen, Bewertung, Bezugsbasen, Ziele) verlassen die Unternehmens-
  // Übersicht; sie leben in den Bereichen und sind über „Tiefer einsteigen"
  // erreichbar. Nur die Standort-Übersicht trägt sie weiterhin unter der Tabelle.
  // AP-01 IP-8: ein Standort ohne Anlage zeigt Grund und nächsten Schritt statt
  // einer leeren Tabelle.
  const leerStandort = ebene?.art === 'standort' ? standortLeerzustand(ebene.standort) : null;

  return (
    <>
      {head}
      {/* Status-Variante A (Punkt 2): bei Handlungsbedarf wird aus der ruhigen
          Statuszeile im Kopf eine Hinweiskarte — die Datenlage (nennt die auffällige
          Anlage) und/oder die Wiedervorlage-Eskalation „N Fristen überfällig · älteste
          seit …" (PR #1396), die zur Wiedervorlage springt. */}
      {statusHinweise.length > 0 && (
        <div className="vp-portfolio-hinweise">
          {statusHinweise.map((h, i) => {
            const inhalt = (
              <>
                <span className="vp-portfolio-hinweis-icon" aria-hidden="true">
                  <Icon name="alert-triangle" size={20} />
                </span>
                <p className="vp-portfolio-hinweis-text">{h.text}</p>
                {h.route && (
                  <span className="vp-portfolio-hinweis-pfeil" aria-hidden="true">
                    <Icon name="chevron-right" size={18} />
                  </span>
                )}
              </>
            );
            return h.route ? (
              <button
                key={i}
                type="button"
                className={`vp-portfolio-hinweis is-${h.ton}`}
                onClick={() => onNavigate(h.route!)}
              >
                {inhalt}
              </button>
            ) : (
              <div key={i} className={`vp-portfolio-hinweis is-${h.ton}`} role="status">
                {inhalt}
              </div>
            );
          })}
        </div>
      )}
      {layout.anpassen && (
        <>
          <AnpassenLeiste
            quelle={layout.resolved.quelle}
            resetSatz={layout.resetSatz}
            dirty={layout.dirty}
            saving={layout.saving}
            fehler={layout.fehler}
            band={layout.band}
            alsVorgabe={layout.alsVorgabe}
            onAlsVorgabe={layout.setAlsVorgabe}
            onFertig={layout.fertig}
            onAbbrechen={layout.abbrechen}
            onZuruecksetzen={layout.zuruecksetzen}
            // Das Portfolio hat keine Bühne, also auch keinen Stern.
            mitStern={false}
          />
          {/*
           * Auf BEIDEN Breiten dieselbe Liste: hier ordnet man Zellen einer
           * Leiste und Spalten einer Tabelle, nicht Kacheln — eine Hülle um
           * eine Tabellenspalte gibt es nicht.
           */}
          <AnpassenListe
            zeilen={layout.zeilen}
            onVerschieben={layout.verschieben}
            onSichtbar={layout.setSichtbar}
            onLead={() => {}}
            note={(z) => ortsHinweis(z.id, true)}
          />
        </>
      )}

      {!nurAnlagen && (
        <>
          {/* Unternehmen: das Kennzahl-Kachelraster (Konzept §4.2). Standort: die
              schlanke Live-Leiste wie bisher. */}
          {ebene?.art === 'unternehmen' ? (
            <PortfolioKacheln raster={kpiRaster} laedt={kpiLaedt} fehler={kpiFehler} onErneut={kpiErneut} />
          ) : (
            <KennzahlLeiste zellen={zellen} label="Kennzahlen Ihrer Anlagen" />
          )}
          {ruhe && <p className="vp-portfolio-ruhe">{ruhe}</p>}
        </>
      )}

      {/* Noch nicht zugeordnete Anlagen: der Hinweis steht bei den „Anlagen nach
          Standort", um die es geht. */}
      {standortVorschlag && (
        <NochNichtZugeordnetKarte vorschau={standortVorschlag} onOeffnen={() => setStandortVorschauOffen(true)} />
      )}

      <section
        className="vp-portfolio-anlagen"
        aria-label={ebene?.art === 'unternehmen' ? 'Anlagen nach Standort' : 'Meine Anlagen'}
      >
        {leerStandort ? (
          <EmptyState
            icon="map-pin"
            category="primary"
            title={leerStandort.titel}
            description={
              <>
                {leerStandort.satz}{' '}
                <span className="vp-portfolio-schritt">
                  <strong>Nächster Schritt:</strong> {leerStandort.schritt}.
                </span>
              </>
            }
          />
        ) : nurAnlagen ? (
          // AP-13 IP-2 „Standort › Anlagen": die ausführliche Tabelle mit Vorschau-Zeile,
          // Energiebilanz-Weg und Zuordnungskorrektur bleibt die Verwaltungssicht.
          <AnlagenTabelle
            gruppen={gruppen}
            zeilen={zeilen}
            spalten={spalten}
            dichte={dichte}
            offen={offen}
            onToggle={(id) => setOffen((cur) => (cur === id ? null : id))}
            onOeffnen={(id) => onNavigate(anlageRoute(id))}
            vorschau={vorschau}
            energiebilanz={mitBilanzWeg ? energiebilanz : null}
            onEnergiebilanz={mitBilanzWeg ? (id) => onNavigate(anlageRoute(id, 'energiebilanz')) : undefined}
            onZuordnungKorrigieren={zuordnungKorrigieren}
            nichtZugeordnet={nichtZugeordnetSet}
          />
        ) : (
          // Konzept Runde 4: die Übersicht zeigt Energiedaten je Anlage als Karten.
          <AnlagenEnergie
            gruppen={energieGruppen}
            karten={energieKarten}
            onOeffnen={(id) => onNavigate(anlageRoute(id))}
            energiebilanz={mitBilanzWeg ? energiebilanz : null}
            onEnergiebilanz={mitBilanzWeg ? (id) => onNavigate(anlageRoute(id, 'energiebilanz')) : undefined}
            onZuordnungKorrigieren={zuordnungKorrigieren}
          />
        )}
      </section>

      {unternehmen && !nurAnlagen ? (
        <>
          {/* §5.1 „Was steht an": nur der Wiedervorlage-Baustein bleibt auf der
              Unternehmens-Übersicht (ohne den K7-Hinweis — „Tiefer einsteigen"
              führt weiter). Seine Ableitung gehört PR #1396. */}
          {!uems && <HochlastFristenAbschnitt fristen={hochlastFristen} />}
          {uems && (
            <UebersichtBausteine
              daten={uems}
              hochlastFristen={hochlastFristen}
              zeigen={['energiemanagement']}
              nur={['energiemanagement']}
              grenzHinweis={false}
              onNavigate={onNavigate}
            />
          )}
          {/* §5.1 „Tiefer einsteigen": der Weg in die Bereiche, in denen die aus
              der Übersicht entfernten Blöcke (Messstellen, Energiebilanz,
              Kennzahlen, Bewertung, Bezugsbasen, Ziele) jetzt leben. */}
          <TieferEinsteigen gruppen={tieferGruppen} onNavigate={onNavigate} />
        </>
      ) : (
        <>
          {/* Standort-Übersicht: die Bausteine der Messstellen-Welt unter der
              Tabelle, davor; die Karte „Funktionen" dahinter. (Die Unternehmens-
              Übersicht trägt sie nicht mehr — Review PR2 §5.1.) */}
          {uems && (
            <UebersichtBausteine daten={uems} zeigen={layout.resolved.order} onNavigate={onNavigate} />
          )}
          {/* AP-01 IP-8: die Karte „Funktionen" — nur auf der Standort-Übersicht. */}
          {ebene && !nurAnlagen && (
            <FunktionenKarte
              abschnitte={funktionenKarte(ebene, funktionen ?? null)}
              laedt={funktionen === undefined}
              onSteuernEinrichten={setSteuernStandort}
              onSteuernAktion={async (standortId, aktion) => {
                await api.funktionSteuernStandort(standortId, aktion);
                setReloadKey((k) => k + 1);
              }}
              // Der Entwurf liegt im Browser; nach jedem Schließen des Assistenten liest die Karte ihn neu (`messenRunde`).
              messenEinstiege={messen ? messenEinstiegeDerKarte(funktionen ?? null, entwurfLesen(browserSpeicher())) : undefined}
              onMessenOeffnen={messen ? (start) => messen.oeffnen({ standortId: start.standortId }) : undefined}
              gezeigtAm={messen?.karteGezeigtAm ?? null}
            />
          )}
        </>
      )}

      {steuernStandort && (
        <SteuernAssistent standortId={steuernStandort} onClose={() => setSteuernStandort(null)} />
      )}

      {/* Am Telefon dieselben Handlungen wie im „···“-Menü, als große Knöpfe — sie führen in den Aufbau. */}
      {isPhone && aktionen.length > 0 && (
        <div className="vp-portfolio-fuss">
          {aktionen.map((a, i) => (
            <Recht key={a.label} aktion={a.recht}><Button
              variant={i === aktionen.length - 1 ? 'primary' : 'outline'}
              iconLeft={<Icon name="plus" size={18} />}
              onClick={a.onClick}
            >
              {a.label}
            </Button></Recht>
          ))}
        </div>
      )}
      <StandortVorschau
        open={standortVorschauOffen}
        vorschau={standortVorschlag}
        aktuelleEbene={ebene?.art ?? 'heute'}
        isAdmin={isAdmin}
        betriebsart={betriebsart}
        anlagen={sites}
        anwendungen={anwendungen}
        onClose={() => setStandortVorschauOffen(false)}
        onBestaetigt={() => {
          setStandortVorschauOffen(false);
          setStandortVorschlag(null);
          setReloadKey((k) => k + 1);
          onReload();
        }}
      />
      {korrektur && (
        <AnlageStandortDialog
          open
          anlageId={korrektur.anlage.id}
          anlageName={korrektur.anlage.name}
          standorte={korrektur.standorte}
          anfangsSeitWann="schon_immer"
          gueltigAbVorgabe={korrektur.ersterTag}
          onClose={() => setKorrektur(null)}
          onGespeichert={() => {
            setKorrektur(null);
            setReloadKey((k) => k + 1);
            onReload();
          }}
        />
      )}
      {drawers}
    </>
  );
}

/**
 * Die Vorschau der aufgeklappten Zeile — LAZY, je Anlage genau einmal geholt.
 *
 * Das Portfolio lädt Plan und Rücklesen NICHT im Voraus: das wären zwei
 * Abrufe je Anlage bei jedem Seitenaufruf, für eine Fläche, die der Kunde
 * meistens gar nicht aufklappt. Beide Abrufe sind fail-soft — die Vorschau
 * sagt dann, was sie weiss, statt zu verschwinden.
 *
 * `null` heisst „lädt noch"; die Fläche sagt das, statt eine leere Vorschau zu
 * zeigen (Laden und „nichts da" sind zwei verschiedene Auskünfte).
 */
function useVorschau(
  siteId: string | null,
  overview: Overview | null,
  now: Date,
): VorschauZeile[] | null {
  const [daten, setDaten] = useState<
    Record<string, { plan: SchedulePlan | null; control: ControlStatus | null }>
  >({});
  const laufend = useRef(new Set<string>());

  const holen = useCallback((id: string) => {
    if (laufend.current.has(id)) return;
    laufend.current.add(id);
    Promise.all([
      api.schedule(id).catch(() => null),
      api.controlStatus(id).catch(() => null),
    ]).then(([plan, control]) => {
      setDaten((cur) => ({ ...cur, [id]: { plan, control } }));
    });
  }, []);

  useEffect(() => {
    if (siteId != null && daten[siteId] == null) holen(siteId);
  }, [siteId, daten, holen]);

  if (siteId == null) return null;
  const site = overview?.sites.find((s) => s.id === siteId) ?? null;
  const geladen = daten[siteId];
  if (site == null || geladen == null) return null;
  return vorschauZeilen({
    site,
    plan: geladen.plan,
    control: geladen.control,
    plantKind: site.plantKind,
    now,
  });
}
