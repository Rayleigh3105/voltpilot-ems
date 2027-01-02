import { Recht } from '../components/Recht';
import { InfoTip } from '../components/InfoTip';
import { HeizstabKarte } from '../components/HeizstabKarte';
import { HeizstabVerlauf, VerlaufUmschalter } from '../components/HeizstabVerlauf';
import { verlaufAnsichtHeute, type VerlaufAnsicht } from '../heizstabVerlauf';
import { SchaltSpurListe } from '../components/SchaltSpurListe';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Card } from '../../designsystem/components/core/Card';
import { Icon } from '../../designsystem/components/core/Icon';
import { VpPicker } from '../components/VpPicker';
import {
  ApiError,
  deviceLiveStatus,
  type SchedulePlan,
  type SiteInterventions,
  type DeviceExportLimit,
  type RegisterKnowledgeFamily,
  type RegisterWriteEvent,
  type RegisterWriteTarget,
  type ControlStatus,
  type CurtailmentStatus,
  type Device,
  type EntityStrategy,
  type Site,
  type SiteComponents,
  type SiteComponentRow,
  type SiteAsset,
  type ComponentDefinition,
  type SiteEntities,
  type SiteEntity,
  type SiteSource,
  type SiteTopology,
  type UemsDatenquelle,
  type UemsGeraet,
} from '../api';
import { api } from '../apiVoll';
import { ausfallSchutz, budgetFuer, type SiteCharging } from '../ladepunkte';
import {
  chargePointIdOf,
  geraetSeite,
  istIoModul,
  ioVerbraucherGeraetId,
  ioVerbraucherIdOf,
  NOT_AUS_LABEL,
  pvEinstiegEntityId,
  summenwertEinstieg,
  type GeraetArt,
  type GeraetSeiteView,
  type Zeile,
} from '../geraetSeite';
import {
  abregelungDiesesGeraets,
  blattHinweis,
  gesicht,
  typWort,
  type Gesicht,
} from '../geraetGesicht';
import { zaehlerWerte } from '../zaehlerWerte';
import { ANLAGENSTEUERUNG_TYPE, componentActions, ioBindungenAus, plantModel, type PlantComponent } from '../komponenten';
import { UmhaengenDialog } from '../components/UmhaengenDialog';
import { KomponenteLoeschenDialog, ZuordnungAendernDialog } from '../components/ZuordnungAendern';
import { fmtNum } from '../format';
import { deviceLimitLine, exportGuardView, WAECHTER_LABEL } from '../curtailment';
import type { IconName } from '../../designsystem/components/core/Icon';
import { EmptyState, ErrorState, TextSkeleton } from '../components/States';
import { GeraetProtokoll } from '../components/GeraetProtokoll';
import { GeraetHerkunft } from '../components/GeraetHerkunft';
import { GeraetMeldetInhalt, useGeraetMeldet } from '../components/GeraetMeldet';
import { GeraetGefahrenzone, gefahrMenueLabel } from '../components/GeraetGefahrenzone';
import { GeraetSummenwerte } from '../components/GeraetSummenwerte';
import { gefahrenzone } from '../geraetLoeschen';
import { herkunftZeile } from '../geraetesucheHerkunft';
import {
  anlageRoute,
  befehleGeraetHash,
  befehleHash,
  geraeteAkteHash,
  geraetBearbeitenKomponente,
  geraetSeiteHash,
  hashForRoute,
  istGeraetBearbeitenHash,
  ohneGeraetBearbeiten,
} from '../nav';
import {
  ABRUF_HINWEIS,
  abrufFehler,
  abrufZeile,
  LESE_FEHLGESCHLAGEN,
  QUELLE_WORT,
  registerSicht,
  type RegisterZeile,
} from '../geraetRegister';
import { klasseTon, klasseWort } from '../registerWrite';
import {
  EXPERTE_INTRO,
  geraeteVerlauf,
  KEIN_SCHREIBWEG,
  geraetRegisterZugang,
  LESE_DAUER_HINWEIS,
  LESE_LAEUFT,
  vorschau,
  zielInput,
  zielKey,
  type GeraetRegisterZugang,
} from '../registerWrite';
import { RegisterWriteDrawer } from '../components/RegisterWriteDrawer';
import {
  ANLAGENWEITE_BEFEHLE,
  aufzeichnungSeit,
  genauigkeitsSatz,
  NUR_LESEN,
} from '../befehle';
import { BefehleVerlauf, useBefehleVerlauf } from '../components/BefehleVerlauf';
import {
  DAUERN,
  endeVon,
  handeingriffFolgen,
  planVerzicht,
  type HandeingriffAktion,
} from '../handeingriff';
import { HandeingriffDialog } from '../components/HandeingriffDialog';
import { ConsumerOverrideDialog } from '../components/ConsumerOverrideDialog';
import { consumersApi } from '../consumers/consumersApi';
import { ioBelegung, ioBelegungSatz, VERALTET_MS } from '../consumers/ioZustand';
import type { ConsumerRuntimeStatus } from '../consumers/status';
import type { Consumer } from '../consumers/types';
import {
  fulfilmentSummary,
  type ConsumerFulfilment,
  type ManualOverride,
  type SofortAktion,
} from '../consumers/fulfillment';
import { consumerHasMeasurement, consumerNachweis } from '../consumers/questions';
import { controlStrip, steuerbarJetzt } from '../control';
import { geraetZeile, speicherZeile } from '../steuerungJetzt';
import {
  speicherSteuerung,
  verbraucherSteuerung,
  type SegmentAktion,
  type SteuerungView,
} from '../geraetSteuerung';
import { heuteKanal } from '../geraetHeute';
import { verlaufHash } from '../verlauf';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { wartetAufBestaetigung } from '../consumers/pendingPoll';
// LIVE: die Geräteseite zeigt gemessene Ist-Werte und Steuer-Rückmeldungen.
import { LIST_POLL_MS, LIVE_POLL_MS, SCHNELL_POLL_MS } from '../pollCadence';
import { showTechnicalLayer, useRollen } from '../rollen';
import { AnlegenFlowLazy as AnlegenFlow } from '../components/AnlegenFlowLazy';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { UmbenennenDialog, type RenameTarget } from '../components/UmbenennenDialog';
import { NO_DATA } from '../nodata';
import { replaceCurrentNavigation } from '../navigationBlocker';
import { OcppWallboxPage } from './OcppWallboxPage';
import { GeraetBrotkrume } from '../components/GeraetBrotkrume';
import {
  ENTFERNEN_FARBE,
  GeraetRahmen,
  type BausteinInhalt,
  type KernSymbol,
  type MenueEintrag,
  type TechnikTeil,
} from '../components/GeraetRahmen';
import { useSpeicherBilanzBausteine } from '../components/SpeicherBilanzKarte';
import { GeraetSpeicherKarte } from '../components/GeraetSpeicherKarte';
import { GeraetVerbindungPruefen } from '../components/GeraetVerbindungPruefen';
import { GeraetBuehne, grosseZahl, nebenKacheln, type BuehneGrafik } from '../components/GeraetBuehne';
import { GeraetSteuerung } from '../components/GeraetSteuerung';
import { GeraetHeute } from '../components/GeraetHeute';
import { IoKlemmenplan, useIoModulZustand } from '../components/IoKlemmenplan';
import { kopfHinweis, parseKachel, type Befund } from '../geraetRahmen';
import { BeobachteteRegister } from '../components/BeobachteteRegister';
import {
  BRUECKE_LABEL,
  BRUECKE_NICHT_MOEGLICH,
  brueckeAusLesung,
  type BrueckeVorschlag,
} from '../beobachteteRegister';
import { beobachtenMoeglich, geraetFamilien } from '../registerFamilie';
import '../components/AnlagenModell.css';
// ⚠ Ein Bauteil bringt sein Stylesheet SELBST mit (die RegelKarten-Lehre): die
// Aktivität rendert den VERLAUF, dessen Regeln in `Befehle.css` wohnen - ohne
// diesen Import stünde er ungestylt da, sobald ein Kunde direkt auf einer
// Geräteseite ankommt (im Browser gefunden).
import './Befehle.css';
import './GeraetSeite.css';
// Die Assistenten-Stile (`vp-assist-*`) brauchen auch Flächen dieser Seite selbst; bis zum Nachladen des
// Geräte-Assistenten (`AnlegenFlowLazy`) kamen sie nur nebenbei mit ihm. Wächter: `src/seitenBuendel.test.ts`.
import '../components/KomponenteAssistent.css';
// Ebenso die Stile der Datenquellen-Dialoge (`vp-dqa-*`), seit „Zuständige Box wechseln“ nachgeladen wird.
import '../components/DatenquelleAnlegen.css';
import { AUFBAU_REITER, darfSteuern, paketLandung } from '../ebenenNav';
import { profilKanaele, profilWerte, weitereWerte, type ProfilKanal } from '../profilGeraet';
import { VERGLEICH_NEIN_SATZ, vergleichAus } from '../komponentenAssistent';
import { usePaket } from '../paketKontext';
import { StringsAbschnitt } from '../components/StringsAbschnitt';
import { useStringGeraet } from '../components/useStrings';
import { ausfallMarke } from '../stringAnsicht';
import { BiogasAbschnitt } from '../components/BiogasAbschnitt';
import { BiogasFormular } from '../components/BiogasFormular';
import { einheitZeilen } from '../anlagensteuerung';
import { einheitHref } from '../erzeugungseinheit';
import { useBiogasLage } from '../useBiogasLage';
import { anlagensteuerungGeraetId, anlagensteuerungIdOf, boxRefOf, profilEntityIdOf } from '../geraetAdresse';
import { aufbauBaum } from '../aufbauBaum';
import { ablehnungenAus, zentraleListe } from '../zentraleListe';
import { anbindungen as anbindungenVon, anbindungKurz, geraetImAufbau, kopfZustand } from '../geraetAnbindung';
import { AnbindungAbschnitt, AnbindungVerlauf } from '../components/GeraetAnbindung';
import { DatenquelleWechselDialogLazy as DatenquelleWechselDialog } from '../components/DatenquelleWechselDialogLazy';
import { useAnlagensteuerung, useAnlagensteuerungWerte } from '../useAnlagensteuerung';
import { behaelterAdresseOf, behaelterGeraetId, einheitAdresseOf, gatewayKennzeichenOf } from '../geraetAdresse';
import { BehaelterSeiteSection } from './BehaelterSeiteSection';
import { EinheitSeiteSection } from './EinheitSeiteSection';
import { GatewaySeiteSection } from './GatewaySeiteSection';

/**
 * Die Geräteseite einer Adresse: eine Erzeugungseinheit hinter einer Anlagensteuerung (`as-<Entität>~te-<n>`, GE-3)
 * hat ihre eigene Seite im selben Rahmen ({@link EinheitSeiteSection}) — sie liest nur die Routen der Steuerung;
 * ebenso ein Behälter der Biogas-Anlage (`as-<Entität>~bh-<n>`, {@link BehaelterSeiteSection});
 * ein Gateway (`dq-<n>`, GE-5) ebenso ({@link GatewaySeiteSection}); jede andere Kennung ist ein Gerät der Box.
 */
export function GeraetSeiteSection(props: Parameters<typeof GeraetSeiteKern>[0]) {
  const einheit = einheitAdresseOf(props.geraetId);
  const gateway = gatewayKennzeichenOf(props.geraetId);
  const behaelter = behaelterAdresseOf(props.geraetId);
  if (behaelter) {
    return <BehaelterSeiteSection site={props.site} boxRef={props.boxRef} entityId={behaelter.entityId} nr={behaelter.nr} />;
  }
  if (gateway) {
    return (
      <GatewaySeiteSection
        site={props.site}
        boxRef={props.boxRef}
        kennzeichen={gateway}
        devices={props.devices ?? null}
        devicesFetchedAt={props.devicesFetchedAt}
      />
    );
  }
  return einheit ? (
    <EinheitSeiteSection
      site={props.site}
      boxRef={props.boxRef}
      entityId={einheit.entityId}
      teNr={einheit.teNr}
      devices={props.devices}
    />
  ) : (
    <GeraetSeiteKern {...props} />
  );
}

/**
 * Die Zeilen aus dem gemeldeten Bestand, die der Abschnitt „Anbindung" (GE-2) übernimmt, sobald ein gespeicherter
 * Weg da ist: Weg, Adresse, lesende Box und Takt stehen dann genau einmal - dort.
 */
const ANBINDUNG_TRAEGT = new Set(['Anbindung', 'Adresse', 'Lesetakt', 'Gelesen über']);

/**
 * Die GERÄTE-DETAILSEITE der Anlagen-Zentrale
 * (`#/anlage/{siteId}/geraet/{ref}[/{geraetId}]`).
 *
 * Seit dem Konzept „Geräteseiten: Ein Blick, eine Antwort" (25.09.2026) steht
 * sie auf dem gemeinsamen KERN (`components/GeraetRahmen`): Kopf, Jetzt,
 * Steuerung, Heute, Aktivität, Gerät &amp; Verbindung - und „Technik &amp;
 * Diagnose" als eigene Ansicht (`?ansicht=technik`). Jeder Typ bringt nur
 * seine Grafik und seine Knöpfe mit.
 *
 * **Kunde und Plattform-Admin sehen DIESELBE Seite**; der Admin bekommt
 * additiv die Plattform-Sicht hinter dem EINEN Tor `rollen.showTechnicalLayer()`.
 *
 * Diese Datei RENDERT nur. Jede Regel, jeder Satz und jedes Urteil liegt in
 * den reinen Ableitungen (`geraetSeite`, `geraetGesicht`, `geraetRahmen`,
 * `geraetSteuerung`, `geraetHeute`); die Komponenten kommen aus `plantModel` -
 * dieselbe Ableitung, die die Zentrale rendert.
 *
 * **Jeder Nebenabruf ist fail-soft.** Fällt einer aus, fällt sein Baustein
 * still weg, statt die Seite unbenutzbar zu machen - nur der Entitäts-Abruf
 * trägt die Seite.
 */
function GeraetSeiteKern({
  site,
  boxRef: geraeteRef,
  geraetId,
  devices,
  devicesFetchedAt = null,
  onReload,
}: {
  site: Site;
  /**
   * Die Referenz der VoltPilot-Box aus der Adresse. Sie heisst `boxRef` und
   * nicht `ref`, weil `ref` in React reserviert ist - ein gleichnamiger Prop
   * erreicht eine Funktions-Komponente gar nicht.
   */
  boxRef: string;
  /** `inverter` · `src-…` · `cp-…`; null = die Box selbst. */
  geraetId: string | null;
  devices?: Device[];
  /** Bezugszeit der Geräteliste - die Box altert dagegen (`liveness.ts`). */
  devicesFetchedAt?: number | null;
  /**
   * Nach einer gespeicherten Änderung an `site` (Baustein „Speicher", Netzladen) - dieselbe
   * Ableitung wie `AufbauSection`/`BoxSeiteSection`: die Schale lädt Anlage und Geräte neu.
   */
  onReload?: (selectSiteId?: string) => void;
}) {
  // `rollen.standort` (Standort, aus `RechteStandort.Provider`) - NIE `site.id` (die Anlage):
  // eine Unterstützung ist nie auf eine einzelne Anlage zugewiesen, nur auf ihren Standort. Früh
  // abgeleitet, weil Teile unten in einer IIFE stehen (dort selbst kein Hook erlaubt).
  const rollen = useRollen();
  const paket = usePaket();
  const ladenImPaket = !paketLandung('laden', paket);
  // Ohne Steuerung im Paket führt „Alle“ nur auf eine Seite, die weiterleitet.
  const befehleImPaket = !paketLandung('befehle', paket);
  // Die BOX dieser Adresse - der Schlüssel, unter dem jedes Journal dieses
  // Geräts liegt (geschrieben wird immer über sie). Früh abgeleitet, weil die
  // Abrufe sie brauchen.
  const boxDevice = (devices ?? []).find(
    (d) => d.siteId === site.id && d.externalRef === geraeteRef,
  );
  // vp-anlage-konzept-n1 §6.4 (Review 2 auf PR #2069, Scheibe S5): „Aktivität" ist kein eigener
  // Baustein mehr auf dieser Seite, sondern steht unter „Details" - ein altes Lesezeichen
  // `?abschnitt=aktivitaet` springt jetzt dorthin statt ins Leere. `useLayoutEffect`, damit die
  // Umschrift VOR dem eigenen Sprung-Zugriff von `GeraetRahmen` steht (alle Layout-Effekte eines
  // Commits laufen vor jedem gewöhnlichen `useEffect`).
  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    if (!/[?&]abschnitt=aktivitaet(?:&|$)/.test(window.location.hash)) return;
    const neu = window.location.hash.replace('abschnitt=aktivitaet', 'abschnitt=details');
    window.history.replaceState(null, '', neu);
  }, []);
  const [data, setData] = useState<SiteEntities | null>(null);
  const [entitiesLoadedRequest, setEntitiesLoadedRequest] = useState<string | null>(null);
  const [topology, setTopology] = useState<SiteTopology | null>(null);
  const [sources, setSources] = useState<SiteSource[] | null>(null);
  // Speicher-Angaben („Größe", „So nutzt VoltPilot ihn", „Aus dem Netz laden" - vp-anlage-konzept-n1
  // E3, Scheibe S5): nur der Baustein „Speicher" eines Wechselrichters mit Speicher braucht sie,
  // der Abruf bleibt trotzdem fail-soft wie jeder Nebenabruf dieser Seite.
  const [assets, setAssets] = useState<SiteAsset[] | null>(null);
  const [components, setComponents] = useState<SiteComponents | null>(null);
  const [componentsLoadedRequest, setComponentsLoadedRequest] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [versions, setVersions] = useState<ComponentDefinition[]>([]);
  const [rollbackTarget, setRollbackTarget] = useState<ComponentDefinition | null>(null);
  const [rollbackBusy, setRollbackBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [control, setControl] = useState<ControlStatus | null>(null);
  const [curtailment, setCurtailment] = useState<CurtailmentStatus | null>(null);
  const [charging, setCharging] = useState<SiteCharging | null>(null);
  const [chargingLoadedRequest, setChargingLoadedRequest] = useState<string | null>(null);
  const [strategies, setStrategies] = useState<Record<string, EntityStrategy[]> | null>(null);
  const [interventions, setInterventions] = useState<SiteInterventions | null>(null);
  const [consumers, setConsumers] = useState<Consumer[]>([]);
  const [consumerStatus, setConsumerStatus] = useState<ConsumerRuntimeStatus[]>([]);
  const [overrides, setOverrides] = useState<ManualOverride[]>([]);
  // Die Erfüllungs-Zeile der Bühne. Sie wird NUR geholt, wenn es wirklich
  // einen Verbraucher gibt - sonst gäbe es nichts zu erfüllen.
  const [fulfilment, setFulfilment] = useState<ConsumerFulfilment | null>(null);
  const [plan, setPlan] = useState<SchedulePlan | null>(null);
  const [regOffen, setRegOffen] = useState(false);
  const [hand, setHand] = useState<HandeingriffAktion | null>(null);
  const [handDauer, setHandDauer] = useState('2h');
  const [eingriff, setEingriff] = useState<{ consumer: Consumer; aktion: SofortAktion } | null>(null);
  const [aktionBusy, setAktionBusy] = useState(false);
  const [entfernenOffen, setEntfernenOffen] = useState(false);
  /**
   * Review-Nachbesserung zu PR #2064 (S2, Punkt 2): die Komponenten-Aktionen des früheren Zeilenmenüs
   * (`AufbauSection.tsx` `mehrFor`, bis zur Scheibe S2 im Aufbau) - für ein Gerät MIT eigener Seite jetzt
   * hier im „⋯"-Menü, dieselben Rechte wie vorher. Vor allem bei mehreren Hauptkomponenten (`gefahrenzone()`
   * gibt dann `null`) ist dies der einzige Weg zu „Zuordnung ändern" / „Komponente löschen".
   */
  const [umhaengen, setUmhaengen] = useState<PlantComponent | null>(null);
  const [repin, setRepin] = useState<PlantComponent | null>(null);
  const [remove, setRemove] = useState<PlantComponent | null>(null);
  const [heuteAusfall, setHeuteAusfall] = useState(false);
  const [verlaufAnsicht, setVerlaufAnsicht] = useState<VerlaufAnsicht | null>(null);
  const [targets, setTargets] = useState<RegisterWriteTarget[] | null>(null);
  const [writes, setWrites] = useState<RegisterWriteEvent[] | null>(null);
  const [knowledge, setKnowledge] = useState<RegisterKnowledgeFamily[] | null>(null);
  /**
   * Die BRÜCKE (Stufe 3a §7.2 Teil 3): eine gelesene Zeile wird zur
   * Beobachtung. Sie reist als ZUSTAND durch den Wirt, weil Lesung und
   * Beobachtungs-Liste zwei Bauteile sind - und wird nach dem Öffnen des
   * Formulars wieder abgeräumt, damit derselbe Vorschlag nicht bei jedem
   * Render erneut aufspringt.
   */
  const [bruecke, setBruecke] = useState<BrueckeVorschlag | null>(null);
  const brueckeVerbraucht = useCallback(() => setBruecke(null), []);
  /**
   * Trägt dieses Gerät die PV-Produktion der Anlage (eine Rollen-Zuordnung,
   * vp-agg-konzept3-r8)? Nur für die ehrliche Entfernen-Folge; der Zähler
   * frischt sie nach, wenn der Assistent die Zuordnung ändert.
   */
  const [pvZugeordnet, setPvZugeordnet] = useState(false);
  const [pvReload, setPvReload] = useState(0);
  // GE-2 „Anbindung": die Wege der Anlage und die UEMS-Geräte, deren `data_source_id` der einzige Verweis
  // Weg → Gerät ist (dieselbe Zuordnung wie der Aufbau, GE-1). null = nicht geladen — dann kein Abschnitt.
  const [datenquellen, setDatenquellen] = useState<UemsDatenquelle[] | null>(null);
  const [uemsGeraete, setUemsGeraete] = useState<UemsGeraet[] | null>(null);
  const [gemeinsamZustand, setGemeinsamZustand] = useState<string | null>(null);
  const [wechselQuelle, setWechselQuelle] = useState<UemsDatenquelle | null>(null);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const pageRequest = `${site.id}:${geraeteRef}:${geraetId ?? ''}:${reloadKey}`;

  // Ein offener Namensdialog gehört zur adressierten Säule. Bei einem
  // Gerätewechsel darf er nie mit dem Ziel der neuen Route wieder auftauchen.
  useEffect(() => {
    setRenameTarget(null);
    setEditOpen(false);
    setEditNotice(null);
    setEditError(null);
    setEntfernenOffen(false);
    setHeuteAusfall(false);
    setWechselQuelle(null);
  }, [site.id, geraeteRef, geraetId]);

  useEffect(() => {
    let active = true;
    setData(null);
    setEntitiesLoadedRequest(null);
    setComponents(null);
    setComponentsLoadedRequest(null);
    setChargingLoadedRequest(null);
    setError(false);
    // Der EINE tragende Abruf - ohne ihn gibt es kein Gerät zu zeigen.
    api.siteEntities(site.id).then(
      (d) => {
        if (!active) return;
        setData(d);
        setEntitiesLoadedRequest(pageRequest);
      },
      () => {
        if (!active) return;
        setError(true);
        setEntitiesLoadedRequest(pageRequest);
      },
    );
    // Alles Übrige fail-soft: ein Ausfall nimmt nur seinen Baustein weg.
    const soft = <T,>(p: Promise<T | null>, set: (v: T | null) => void) => {
      // `Promise<T | null>`, weil zwei dieser Antworten selbst schon `null`
      // sein dürfen (204: „das Gerät hat sich dazu nie geäußert") - ein
      // Fehlschlag und ein ehrliches Nichts landen hier im selben Zustand.
      void p.then(
        (v) => {
          if (active) set(v ?? null);
        },
        () => {
          if (active) set(null);
        },
      );
    };
    soft(api.topology(site.id), setTopology);
    soft(api.siteSources(site.id), setSources);
    soft(api.siteAssets(site.id), setAssets);
    setDatenquellen(null);
    setUemsGeraete(null);
    soft(api.datenquellen(site.id).then((a) => a.datenquellen), setDatenquellen);
    soft(api.uemsGeraete(site.id).then((a) => a.geraete), setUemsGeraete);
    void api.siteComponents(site.id).then(
      (value) => {
        if (!active) return;
        setComponents(value);
        setComponentsLoadedRequest(pageRequest);
      },
      () => {
        if (!active) return;
        setComponents(null);
        setComponentsLoadedRequest(pageRequest);
      },
    );
    soft(api.controlStatus(site.id), setControl);
    soft(api.curtailmentStatus(site.id), setCurtailment);
    void api.siteChargers(site.id).then(
      (value) => {
        if (!active) return;
        setCharging(value ?? null);
        setChargingLoadedRequest(pageRequest);
      },
      () => {
        if (!active) return;
        setCharging(null);
        setChargingLoadedRequest(pageRequest);
      },
    );
    soft(api.entityStrategies(site.id), setStrategies);
    // K4: die Verbraucher der Anlage - auch für die BINDUNG an I/O-Ausgänge,
    // ohne die `plantModel` einen Verbraucher am Ausgang dem Wechselrichter
    // zuschlüge. Fail-soft: ohne sie gilt die bisherige Zuordnung.
    void consumersApi.list(site.id).then(
      (v) => { if (active) setConsumers(v ?? []); },
      () => { if (active) setConsumers([]); },
    );
    // Die gelesenen Register kommen AUS DEM BESTAND - das Journal trägt die
    // einzigen Rohwörter, die es heute gibt, das Register-Wissen den Namen.
    soft(api.registerWriteHistory(site.id, boxDevice?.id), setWrites);
    soft(api.registerKnowledge(site.id), setKnowledge);
    // ⚠ Die Ziele des Register-Werkzeugs bewusst NICHT über `soft`: dort
    // fallen „lädt noch" und „Abruf gescheitert" in denselben Zustand. Ein
    // Fehlschlag ist hier eine LEERE Ziel-Liste - dann sagt die Technik
    // ehrlich, dass kein Schreibweg bekannt ist.
    void api.registerWriteTargets(site.id).then(
      (rows) => {
        if (active) setTargets(rows);
      },
      () => {
        if (active) setTargets([]);
      },
    );
    setNow(Date.now());
    return () => {
      active = false;
    };
  }, [site.id, geraeteRef, geraetId, boxDevice?.id, reloadKey, pageRequest]);

  // Der stille Takt: Zustand UND Bezugszeit werden ZUSAMMEN gesetzt, ein
  // Fehlschlag lässt beides unberührt (die `liveness.ts`-Lehre).
  useFreshnessPoll(() => {
    Promise.all([
      api.siteSources(site.id).catch(() => null),
      api.controlStatus(site.id).catch(() => null),
      api.curtailmentStatus(site.id).catch(() => null),
      api.siteChargers(site.id).catch(() => null),
      api.topology(site.id).catch(() => null),
    ]).then(([s, c, cu, ch, t]) => {
      if (s !== null) setSources(s);
      setControl(c);
      setCurtailment(cu);
      if (ch !== null) setCharging(ch);
      if (t !== null) setTopology(t);
      setNow(Date.now());
    });
  }, LIVE_POLL_MS);
  // GE-2: die Box-Rückmeldung je Weg trägt den Zustand im Kopf mit. Sie kommt mit dem Herzschlag der Box, nicht
  // im Takt der Messwerte - darum der ruhigere Listen-Takt; ein Fehlschlag lässt den letzten Stand stehen.
  useFreshnessPoll(() => {
    api.datenquellen(site.id).then((a) => setDatenquellen(a.datenquellen), () => {});
  }, LIST_POLL_MS);

  /** K4: welche Verbraucher an welchem I/O-Ausgang hängen - aus ihren Profilen. */
  const ioBindungen = useMemo(() => ioBindungenAus(consumers), [consumers]);

  const model = useMemo(
    () => (data ? plantModel(data.entities, topology, data.localSetup, sources, ioBindungen) : null),
    [data, topology, sources, ioBindungen],
  );

  // EZ-22: die Quelle, die die Box für eine Anlagensteuerung meldet (ihr Pin, EZ-21), ist kein eigenes Gerät -
  // eine Adresse auf sie führt auf die Seite der Steuerung, mit ihren Parametern.
  const steuerungDesPins = geraetId
    ? data?.entities.find((e) => e.entityType === ANLAGENSTEUERUNG_TYPE && e.edgeSourceId === geraetId)?.id ?? null
    : null;
  useEffect(() => {
    if (!steuerungDesPins) return;
    const query = window.location.hash.split('?').slice(1).join('?');
    window.location.replace(
      `${geraetSeiteHash(site.id, geraeteRef, anlagensteuerungGeraetId(steuerungDesPins))}${query ? `?${query}` : ''}`,
    );
  }, [steuerungDesPins, site.id, geraeteRef]);

  // UEMS EZ-10: die Seite `as-<Entität>` einer Anlagensteuerung - Gerät, Datenquelle und Werte kommen von ihren
  // Routen (EZ-6); jede andere Seite fragt nichts davon.
  const asEntity = anlagensteuerungIdOf(geraetId);
  const asStand = useAnlagensteuerung(asEntity ? site.id : null, false);
  const anlagensteuerung = useMemo(
    () => (asEntity ? asStand.liste?.steuerungen.find((x) => x.entity_id === asEntity) ?? null : null),
    [asEntity, asStand.liste],
  );
  const anlagensteuerungWerte = useAnlagensteuerungWerte(asEntity ? site.id : null, anlagensteuerung?.geraet_id ?? null);

  // Speichern im Abschnitt Biogas lädt nur die Biogas-Werte neu; die Seite selbst bleibt stehen.
  const [biogasKey, setBiogasKey] = useState(0);
  const biogas = useBiogasLage(asEntity ? site.id : null, reloadKey + biogasKey);

  const view: GeraetSeiteView | null = useMemo(() => {
    if (!data) return null;
    return geraetSeite({
      ref: geraeteRef,
      geraetId,
      siteName: site.name,
      devices: (devices ?? []).filter((d) => d.siteId === site.id),
      devicesFetchedAt,
      entities: data.entities,
      localSetup: data.localSetup,
      sources,
      components,
      control,
      curtailment,
      charging,
      strategies,
      model,
      anlagensteuerung,
      anlagensteuerungWerte,
      now,
    });
  }, [
    data, geraeteRef, geraetId, site.name, site.id, devices, devicesFetchedAt,
    sources, components, control, curtailment, charging, strategies, model, anlagensteuerung,
    anlagensteuerungWerte, now,
  ]);

  /**
   * GE-2: das Gerät dieser Seite im AUFBAU — dieselbe Ableitung, die die Aufbau-Zeile zeichnet (GE-1). Von dort
   * kommen seine Wege (nur über gespeicherte Verweise), das Gateway, hinter dem es antwortet, und die Regel für
   * den einen Zustand im Kopf. Diese Seite ordnet nichts selbst zu.
   */
  const imAufbau = useMemo(() => {
    if (!model || !data || !view?.gefunden || uemsGeraete == null || datenquellen == null) return null;
    const eigeneBoxen = (devices ?? []).filter((d) => d.siteId === site.id);
    const karten = zentraleListe({
      siteId: site.id,
      model,
      devices: eigeneBoxen,
      devicesFetchedAt,
      boxRef: boxRefOf(devices, site.id),
      localSetup: data.localSetup,
      sources,
      charging,
      abgelehnt: ablehnungenAus(components),
      now,
    });
    const baum = aufbauBaum({
      siteId: site.id,
      siteName: site.name,
      standorte: null,
      devices: devices ?? [],
      devicesFetchedAt,
      karten,
      localSetup: data.localSetup,
      charging,
      registryBoxId: data.registry?.deviceId ?? null,
      overview: null,
      datenquellen,
      uemsGeraete: { [site.id]: uemsGeraete },
      now,
    });
    return geraetImAufbau(baum, view.komponenten.map((c) => c.entityId));
  }, [model, data, view, uemsGeraete, datenquellen, devices, site.id, site.name, devicesFetchedAt, sources, charging, components, now]);
  const steuerquelleDa = Boolean(imAufbau?.geraet.anbindungen
    .some((a) => datenquellen?.find((q) => q.id === a.quelleId)?.steuerquelle));
  useEffect(() => {
    let aktiv = true;
    setGemeinsamZustand(null);
    // Nur eine Steuerquelle fragt die Gemeinsame Steuerung (die Weiche der Box-Seite, AP-15 T6).
    if (!steuerquelleDa) return;
    api.gemeinsameSteuerung(site.id).then(
      (z) => aktiv && setGemeinsamZustand(z?.zustand ?? null),
      () => aktiv && setGemeinsamZustand(null),
    );
    return () => {
      aktiv = false;
    };
  }, [site.id, steuerquelleDa]);
  const anbindung = useMemo(
    () => anbindungenVon({ imAufbau, datenquellen, devices: devices ?? [], siteId: site.id, gemeinsamZustand }),
    [imAufbau, datenquellen, devices, site.id, gemeinsamZustand],
  );

  const box = boxDevice;
  /** K4: diese Seite ist die eines Verbrauchers am Ausgang eines I/O-Moduls. */
  const ioVerbraucherSeite = ioVerbraucherIdOf(geraetId) != null;
  /**
   * Die Komponenten, die diesem Gerät SELBST gehören. Am Modul hängen seit K4
   * auch die Verbraucher an seinen Ausgängen - sie haben ihre eigene Seite und
   * werden dort gesteuert und entfernt, nicht hier.
   */
  const eigeneKomponenten = useMemo(
    () => (view?.komponenten ?? []).filter((c) => !c.io || ioVerbraucherSeite),
    [view, ioVerbraucherSeite],
  );
  const editRow: SiteComponentRow | null = useMemo(() => {
    // Ein Verbraucher am Ausgang hat keine eigene Verbindung - bearbeitet wird
    // sein Profil in der Steuerung, nicht eine Geräte-Einrichtung.
    if (!view || !geraetId || ioVerbraucherSeite) return null;
    return (components?.components ?? []).find(
      (row) => Boolean(row.templateRef) && (row.edgeSourceId === geraetId
        || view.komponenten.some((component) => component.entityId === row.id)),
    ) ?? null;
  }, [components, geraetId, view]);

  /**
   * Eine OCPP-Säule hat keine Portal-Verbindungsdefinition und deshalb keinen
   * ehrlichen vollständigen Geräte-Editor. Ihr Komponenten-Alias ist trotzdem
   * derselbe universelle Anzeigename wie bei jedem anderen Gerätetyp.
   */
  const chargerRenameTarget: RenameTarget | null = useMemo(() => {
    const chargePointId = chargePointIdOf(geraetId);
    if (!view || view.art !== 'ladepunkt' || !chargePointId) return null;
    const component = view.komponenten.find((row) => row.renameable && row.entityId);
    if (!component) return null;
    return {
      entityId: component.entityId,
      alias: component.alias,
      // Die technische Kennung ist der eindeutige, nie erfundene Rückfall der
      // Säulen-Anzeige. Sie wird gezeigt, aber nicht als Alias gespeichert.
      derivedLabel: chargePointId,
    };
  }, [geraetId, view]);

  /*
   * Der Bearbeiten-Link aus dem Anlagen-Modell führt an DIESEN einen Ort. Der
   * Parameter ist ein einmaliger Eintritt und wird sofort verbraucht, damit
   * Abbrechen/Speichern den Modus nicht durch einen alten Hash erneut öffnen.
   */
  useEffect(() => {
    if (typeof window === 'undefined' || !istGeraetBearbeitenHash(window.location.hash)) return;
    const requestedComponentId = geraetBearbeitenKomponente(window.location.hash);
    if (entitiesLoadedRequest !== pageRequest) return;
    const chargerDataSettled = !chargePointIdOf(geraetId)
      || chargingLoadedRequest === pageRequest;
    const componentDataSettled = componentsLoadedRequest === pageRequest;
    if (!chargerDataSettled) return;
    if (!requestedComponentId && !chargePointIdOf(geraetId) && !componentDataSettled) return;
    const requestedComponent = requestedComponentId
      ? view?.komponenten.find((row) => row.entityId === requestedComponentId && row.renameable)
      : null;
    const requestedTarget: RenameTarget | null = requestedComponent
      ? {
          entityId: requestedComponent.entityId,
          alias: requestedComponent.alias,
          derivedLabel: requestedComponent.derivedLabel,
        }
      : null;
    const componentEdit = !requestedComponentId
      && Boolean(editRow && components?.componentAuthority === 'portal');
    const renameEdit = requestedTarget ?? (!requestedComponentId ? chargerRenameTarget : null);
    setEditNotice(null);
    setEditError(null);
    if (componentEdit) setEditOpen(true);
    else if (renameEdit) setRenameTarget(renameEdit);
    else if (requestedComponentId) {
      setEditError('Diese Komponente ist an diesem Gerät nicht mehr verfügbar.');
    } else if (components === null && !chargePointIdOf(geraetId)) {
      setEditError('Die Bearbeitungsdaten dieses Geräts konnten nicht geladen werden. Versuchen Sie es erneut.');
    } else {
      setEditError('Dieses Gerät kann derzeit nicht im Portal bearbeitet werden.');
    }
    replaceCurrentNavigation(ohneGeraetBearbeiten(window.location.hash));
  }, [
    chargerRenameTarget, chargingLoadedRequest, components, componentsLoadedRequest,
    editRow?.id, entitiesLoadedRequest, geraetId, pageRequest, view,
  ]);

  useEffect(() => {
    if (!editRow) { setVersions([]); return; }
    let active = true;
    api.componentVersions(site.id, editRow.id).then(
      (rows) => active && setVersions(rows),
      () => active && setVersions([]),
    );
    return () => { active = false; };
  }, [editRow?.id, editRow?.definitionVersion, site.id]);

  async function rollback() {
    if (!editRow || !rollbackTarget) return;
    setRollbackBusy(true);
    setEditError(null);
    try {
      const result = await api.rollbackComponent(
        site.id, editRow.id, rollbackTarget.version, editRow.definitionVersion);
      setComponents(result);
      setRollbackTarget(null);
    } catch (cause) {
      setEditError(cause instanceof ApiError ? cause.message : 'Das Zurückrollen ist fehlgeschlagen.');
    } finally {
      setRollbackBusy(false);
    }
  }

  /**
   * Der Verbraucher DIESES Geräts - die Grundlage von Bühne (Erfüllung,
   * Nachweis) UND Steuerung.
   *
   * ⚠ Er steht VOR dem Gesicht: die Gattung hängt an Rolle und Entitätstyp,
   * nie an dieser Liste, also konvergiert es in zwei Läufen - eine Schleife
   * gibt es nicht. Umgekehrt wäre es ein TDZ-Fehler.
   */
  const eigenerVerbraucher = useMemo(() => {
    const ids = new Set(eigeneKomponenten.map((c) => c.entityId));
    return consumers.find((c) => ids.has(c.id)) ?? null;
  }, [consumers, eigeneKomponenten]);

  // Das I/O-Modul: Bühnen-Zahl und Klemmenplan aus DERSELBEN Meldung - und am
  // Verbraucher eines Ausgangs der gemeldete Zustand seines Relais (K4).
  const setupHier = (data?.localSetup ?? []).find((l) => l.id === geraetId);
  const rowHier = (components?.components ?? []).find(
    (r) => r.edgeSourceId === geraetId
      || (view?.komponenten ?? []).some((c) => !c.io && c.entityId === r.id),
  );
  const kommunikation = ioVerbraucherSeite
    ? null
    : rowHier?.communication ?? setupHier?.communication ?? null;
  const istModul = istIoModul(kommunikation);
  // Die Entität des Moduls: die gepflegte Zeile, sonst seine eigene Komponente
  // (die Box meldet es auch an einer box-verwalteten Anlage) - nie geraten.
  const modulEntityId = istModul
    ? editRow?.id ?? eigeneKomponenten.find((c) => !c.io)?.entityId ?? null
    : null;
  const io = useIoModulZustand(
    site.id,
    istModul ? modulEntityId : ioVerbraucherSeite ? eigenerVerbraucher?.ioEntityId ?? null : null,
  );
  /** Der gemeldete Zustand DIESES Ausgangs - nur, solange die Meldung aktuell ist. */
  const ioAusgangAn = useMemo(() => {
    if (!ioVerbraucherSeite || !eigenerVerbraucher || !io.dto) return null;
    const at = io.dto.receivedAt ? Date.parse(io.dto.receivedAt) : Number.NaN;
    if (!Number.isFinite(at) || now - at > VERALTET_MS) return null;
    const k = io.dto.outputs.find((o) => o.consumerId === eigenerVerbraucher.id);
    return k?.on ?? null;
  }, [ioVerbraucherSeite, eigenerVerbraucher, io.dto, now]);

  // ------------------------------------------------------------------
  // Das GESICHT dieser Seite - was die Bühne zeigt und welche Fächer es gibt.
  // ------------------------------------------------------------------
  // Ein Gerät mit Geräteprofil: Adresse `gp-<Entität>`, Werte aus den Kanälen seiner Komponente.
  const profilEntity = profilEntityIdOf(geraetId);
  const profilZeile = useMemo(
    () => (profilEntity ? (components?.components ?? []).find((r) => r.id === profilEntity) ?? null : null),
    [components, profilEntity],
  );
  const profilKanalListe = useMemo(() => profilKanaele(profilZeile), [profilZeile]);
  const profilTopologie = profilEntity
    ? (topology?.entities ?? []).find((t) => t.id === profilEntity)
    : undefined;
  const profil = useMemo(
    () => (profilEntity ? profilWerte(profilKanalListe, profilTopologie) : null),
    [profilEntity, profilKanalListe, profilTopologie],
  );

  const gesichtView: Gesicht | null = useMemo(() => {
    if (!view || !view.gefunden) return null;
    return gesicht({
      art: view.art,
      geraetId: geraetId ?? geraeteRef,
      rolle: setupHier?.role ?? null,
      // Das gepflegte SOLL führt, sonst das gemeldete Ist - dieselbe Reihenfolge
      // wie `geraetSeite.verbindungsWeg`.
      communication: kommunikation,
      komponenten: eigeneKomponenten,
      entities: data?.entities ?? null,
      src: (sources ?? []).find((s) => s.sourceId === geraetId) ?? null,
      charger: chargePointIdOf(geraetId)
        ? (charging?.chargers ?? []).find(
            (c) => c.chargePointId === chargePointIdOf(geraetId),
          ) ?? null
        : null,
      // ⚠ Die `eigenerBeleg`-Regel: ein Steuerungs-Beleg gehört dem Gerät, das
      // ihn GEMELDET hat - sonst wäre die Zuschreibung erfunden.
      control: control && box?.id && control.deviceId === box.id ? control : null,
      curtailment,
      regeln: regelNamenOf(strategies, eigeneKomponenten),
      topologie: topology?.entities ?? null,
      speicherKnoten: topology?.topology.nodes.find((n) => n.role === 'storage') ?? null,
      // Teil A (Captain-Befund 05.11.2026): dieselben Anlagen-weiten Knoten wie
      // das Dashboard - der Heizstab-Held prüft seine Annahme gegen sie.
      pvKnoten: topology?.topology.nodes.find((n) => n.role === 'pv') ?? null,
      netzKnoten: topology?.topology.nodes.find((n) => n.role === 'grid') ?? null,
      // WÖRTLICH die geteilte Erfüllungs-Kopfzeile bzw. die geteilte
      // D3-Regel - ein zweites Urteil hier wäre eine zweite Wahrheit.
      erfuellung: fulfilment ? fulfilmentSummary(fulfilment).headline : null,
      gemessen: eigenerVerbraucher ? consumerHasMeasurement(eigenerVerbraucher) : null,
      nachweis: eigenerVerbraucher ? consumerNachweis(eigenerVerbraucher) : null,
      ioAusgangAn,
      // Heizstab V1: die BESTÄTIGTE Stufe führt den Kopf (er misst keine Leistung).
      heizstab: eigenerVerbraucher?.type === 'heating-rod'
        ? { stufe: consumerStatus.find((st) => st.entityId === eigenerVerbraucher.id)?.stufe ?? null }
        : null,
      anlagensteuerungWerte,
      profil,
      now,
    });
  }, [view, data, sources, profil, charging, control, curtailment, strategies, topology, fulfilment,
    eigenerVerbraucher, geraetId, geraeteRef, box?.id, now, setupHier, kommunikation,
    eigeneKomponenten, ioAusgangAn, anlagensteuerungWerte, consumerStatus]);
  // Speicher-Bilanz (Anlagen-Check, BK-7 = A) und Gesundheit stehen auf der Seite des Speichers - dem Hybrid-Wechselrichter.
  const speicherAuswertung = useSpeicherBilanzBausteine(site.id, gesichtView?.gattung === 'wechselrichter-speicher');

  /**
   * Die Katalog-Familien DIESES Geräts - der Filter der Messbibliothek.
   * Dieselbe Soll-vor-Ist-Reihenfolge wie `communication` oben; ein Ladepunkt
   * spricht per Konstruktion OCPP.
   */
  const messFamilien = useMemo<string[] | null>(() => {
    if (!view || !view.gefunden) return [];
    const setup = (data?.localSetup ?? []).find((l) => l.id === geraetId);
    const row = (components?.components ?? []).find(
      (r) => r.edgeSourceId === geraetId
        || view.komponenten.some((c) => c.entityId === r.id),
    );
    // Ein Profil-Gerät wird nur über sein Profil gelesen - keine Messbibliothek daneben.
    if (profilEntity) return [];
    const familien = geraetFamilien({
      soll: row?.family ?? null,
      ist: setup?.family ?? null,
      ladepunkt: gesichtView?.gattung === 'ladepunkt',
    });
    // ⚠ Kennt niemand die Familie des PRIMÄREN Wechselrichters, fällt die
    // Fläche auf die Box-Semantik zurück (`null`) statt die Messbibliothek zu
    // verstecken. Auf jedem anderen Gerät bleibt es bei der Ausblende-Regel.
    if (familien.length === 0 && geraetId === 'inverter') return null;
    return familien;
  }, [view, data, components, geraetId, gesichtView, profilEntity]);

  // Die Grenzen-Zeilen - abgeleitet aus dem, was schon geladen ist; jede
  // Zeile nennt ihren Grund, keine wird erfunden.
  const grenzen: Zeile[] = useMemo(
    () => grenzenZeilen(view, curtailment, data?.entities ?? null),
    [view, curtailment, data],
  );
  // Der Netzwert, den DIESES Gerät selbst misst - der Beleg eines Geräts, das
  // den Netzanschluss regelt. ⚠ Nur eine frische Lesung zählt: ein veralteter
  // Wert neben „gerade" wäre eine Behauptung über das Jetzt.
  const eigeneNetzMessung = useMemo(() => {
    const src = (sources ?? []).find((s) => s.sourceId === geraetId) ?? null;
    return src?.health === 'ok' ? src.powerKw : null;
  }, [sources, geraetId]);
  const einspeiseZeilen: Zeile[] = useMemo(
    () => einspeiseSektion(curtailment, geraetId, now, eigeneNetzMessung),
    [curtailment, geraetId, now, eigeneNetzMessung],
  );
  const ausfallschutz: Zeile[] = useMemo(
    () => ausfallschutzZeilen(charging),
    [charging],
  );
  const ladepark: Zeile[] = useMemo(
    () => ladeparkZeilen(charging, geraetId),
    [charging, geraetId],
  );
  /** Die Wallbox dieser Seite, wie die Box sie meldet (`null` = keine Säule). */
  const wallbox = (charging?.chargers ?? []).find((item) => item.chargePointId === chargePointIdOf(geraetId)) ?? null;

  /**
   * Ein Gerät ohne Modbus-Register kann trotzdem MESSWERTE beobachten (D3):
   * dann gibt es Technik › Register, sie heißt nur „Messwerte".
   */
  const hatMessbibliothek = Boolean(
    view?.gefunden && (messFamilien == null || messFamilien.length > 0),
  );
  const registerSektion = Boolean(gesichtView?.sektionen.includes('register'));
  /**
   * Die Messbibliothek hängt am TRANSPORT der Box (dort wohnt die Selektion),
   * zeigt aber den Katalog DIESES Geräts - und auf dem Ladepunkt-Pfad in
   * dessen OCPP-Technik.
   */
  const beobachtung = view?.gefunden ? (
    <BeobachteteRegister
      deviceId={boxDevice?.id}
      siteId={site.id}
      entityId={editRow?.id}
      familien={messFamilien ?? undefined}
      eigeneErlaubt={geraetId === 'inverter'}
      registerFaehig={registerSektion}
      geraetName={view.kopf.titel}
      boxNamen={Object.fromEntries((devices ?? []).map((d) => [d.id, d.name ?? d.externalRef]))}
      lesbar={beobachtenMoeglich({ geraetId, familien: messFamilien ?? [] })}
      bruecke={bruecke}
      onBrueckeVerbraucht={brueckeVerbraucht}
    />
  ) : null;

  // ------------------------------------------------------------------
  // Aktivität: der Server entscheidet, was zu diesem Gerät gehört
  // (`?device=`) - die Fläche schneidet nichts selbst zurecht.
  // ------------------------------------------------------------------
  // K4: ein Verbraucher am Relais eines Moduls ist KEINE Quelle der Box - der
  // Server kennt `io-…` nicht als Gerät. Seine Befehle hängen an seiner
  // Komponente, also fragt die Seite nach ihr. Dasselbe gilt für eine
  // Anlagensteuerung (EZ-10): die Box liest sie über eine Datenquelle, und
  // `?device=as-…` beantwortet der Server mit 404 „Gerät nicht gefunden.“.
  const verlaufEntity = ioVerbraucherIdOf(geraetId) ?? asEntity ?? profilEntity;
  const verlauf = useBefehleVerlauf({
    siteId: site.id,
    entityId: verlaufEntity,
    geraetRef: geraetId ?? geraeteRef,
  });

  /**
   * Was die STEUERUNG braucht - fail-soft und GATTUNGS-GETAKTET: ein Zähler
   * oder ein PV-Melder bezahlt die Abrufe nie, weil er keinen Schalter hat.
   */
  const gattung = gesichtView?.gattung ?? null;
  const brauchtSpeicher = gattung === 'wechselrichter-speicher';
  // vp-anlage-konzept-n1 E3 (Scheibe S5): „Größe", „So nutzt VoltPilot ihn" und „Aus dem Netz
  // laden" ziehen von den Einstellungen auf die Gerätezeite DES SPEICHERS - derselbe `SiteAsset`.
  const battery = (assets ?? []).find((a) => a.type === 'battery') ?? null;
  const brauchtVerbraucher = gattung === 'verbraucher' || gattung === 'geraet';
  useEffect(() => {
    if (!brauchtSpeicher && !brauchtVerbraucher) return undefined;
    let active = true;
    const soft = <T,>(p: Promise<T>, set: (v: T) => void, leer: T) => {
      void p.then(
        (v) => { if (active) set(v); },
        () => { if (active) set(leer); },
      );
    };
    if (brauchtSpeicher) {
      soft(api.siteInterventions(site.id), setInterventions, null);
      // Der Fahrplan trägt Quelle und Grund der Speicher-Zeile UND den
      // Plan-Verzicht der Folgen-Karte. Ohne ihn sagt sie ehrlich „nicht
      // abschätzbar" - eine Zahl wird nie erfunden.
      soft(api.schedule(site.id), setPlan, null);
    }
    if (brauchtVerbraucher) {
      soft(consumersApi.overrides(site.id), setOverrides, []);
      soft(consumersApi.status(site.id), setConsumerStatus, []);
    }
    return () => { active = false; };
  }, [site.id, brauchtSpeicher, brauchtVerbraucher, reloadKey]);

  // vp-schalten-sofort: ohne eigenen Takt stand diese Rückmeldung bis zum
  // nächsten reloadKey (ein Klick auf dieser Seite) still. Solange ein
  // Handeingriff auf seine Bestätigung wartet, fragt sie im schnellen statt
  // im üblichen Live-Takt nach; GATTUNGS-GETAKTET wie oben.
  const wartetSchaltung = brauchtVerbraucher && wartetAufBestaetigung(overrides, consumerStatus);
  useFreshnessPoll(() => {
    consumersApi.overrides(site.id).then(setOverrides, () => {});
    consumersApi.status(site.id).then(setConsumerStatus, () => {});
  }, wartetSchaltung ? SCHNELL_POLL_MS : LIVE_POLL_MS, brauchtVerbraucher);

  /**
   * Die Erfüllung DIESES Verbrauchers. Eigener Effekt, weil sie an der
   * Verbraucher-KENNUNG hängt, nicht an der Anlage - und fail-soft wie jeder
   * Neben-Abruf: ohne sie fehlt die Zeile, die Seite bleibt.
   */
  useEffect(() => {
    const id = eigenerVerbraucher?.id;
    if (!id) { setFulfilment(null); return undefined; }
    let active = true;
    void consumersApi.fulfillment(site.id, id).then(
      (v) => { if (active) setFulfilment(v); },
      () => { if (active) setFulfilment(null); },
    );
    return () => { active = false; };
  }, [site.id, eigenerVerbraucher?.id, reloadKey]);

  /**
   * Der Register-Zugang DIESES Geräts - er entscheidet, ob Technik › Register
   * „Schreiben vorbereiten" anbietet. `targets == null` heisst „lädt noch" -
   * dann wird NICHTS behauptet, weder ein Weg noch sein Fehlen.
   */
  const zugang: GeraetRegisterZugang = useMemo(() => {
    if (!view?.gefunden) return { moeglich: false, grund: null, vorwahl: null, weg: null };
    if (targets == null) return { moeglich: false, grund: null, vorwahl: null, weg: null };
    if (!box?.id) return { moeglich: false, grund: KEIN_SCHREIBWEG, vorwahl: null, weg: null };
    return geraetRegisterZugang(targets, {
      art: view.art,
      deviceId: box.id,
      entityIds: view.komponenten.map((c) => c.entityId),
    });
  }, [view, targets, box?.id]);

  /** Der Beleg der Speicher-Steuerung - nur der, den DIESE Box gemeldet hat. */
  const eigenerBeleg = control && box?.id && control.deviceId === box.id ? control : null;

  /**
   * Der Baustein „Steuerung" (K1): Zustand, Quelle, Grund und die Handlungen
   * WÖRTLICH aus `steuerungJetzt` - dieselbe Zeile wie in der Jetzt-Zone der
   * Steuerungs-Seite.
   */
  const steuerung: SteuerungView | null = useMemo(() => {
    if (!view?.gefunden || !gesichtView) return null;
    if (gesichtView.gattung === 'wechselrichter-speicher') {
      const speicher = view.komponenten.find((c) => c.role === 'storage');
      const eingriffJetzt = interventions?.interventions.find((i) => i.entityId != null) ?? null;
      const zeile = speicherZeile({
        name: speicher?.alias ?? null,
        control: eigenerBeleg,
        // Ein Plan MIT Gerät heißt: diese Anlage wird wirklich gesteuert.
        expectControl: plan?.deviceId != null || Boolean(speicher?.control),
        slots: plan?.slots ?? null,
        curtail: curtailment,
        plantKind: site.plantKind === 'direktvermarktung' ? 'direktvermarktung' : 'eigenverbrauch',
        // `entity-strategies` nennt die AKTIVEN Regeln je Komponente - ein
        // Server-Fakt, nie geraten.
        regelHaeltAn: Boolean(speicher && (strategies?.[speicher.entityId] ?? []).length > 0),
        eingriff: eingriffJetzt,
        pausiert: interventions?.automationPaused === true,
        now: new Date(now),
      });
      return zeile ? speicherSteuerung(zeile, eingriffJetzt) : null;
    }
    if (eigenerVerbraucher && (gesichtView.gattung === 'verbraucher' || gesichtView.gattung === 'geraet')) {
      const override = overrides.find((o) => o.entityId === eigenerVerbraucher.id) ?? null;
      const zeile = geraetZeile({
        consumer: eigenerVerbraucher,
        status: consumerStatus.find((s) => s.entityId === eigenerVerbraucher.id) ?? null,
        override,
        anyStatusReported: consumerStatus.length > 0,
      }, new Date(now));
      return verbraucherSteuerung(zeile, override);
    }
    return null;
  }, [view, gesichtView, interventions, eigenerBeleg, plan, curtailment, site.plantKind,
    strategies, now, eigenerVerbraucher, overrides, consumerStatus]);

  const segmentAusloesen = useCallback((a: SegmentAktion) => {
    if (a.art === 'speicher') setHand(a.wert);
    else if (a.art === 'verbraucher' && eigenerVerbraucher) {
      setEingriff({ consumer: eigenerVerbraucher, aktion: a.wert });
    }
  }, [eigenerVerbraucher]);

  /**
   * Die Folgen-Karte des Speicher-Eingriffs - dieselbe Komposition wie in der
   * Jetzt-Zone der Steuerung (`handeingriffFolgen`).
   */
  const handEnde = useCallback((key: string) => {
    const gewaehlt = DAUERN.find((d) => d.key === key) ?? DAUERN[2];
    return endeVon(gewaehlt, new Date(now));
  }, [now]);

  const handFolgen = useMemo(() => {
    if (!hand) return null;
    const ende = handEnde(handDauer);
    return handeingriffFolgen({
      aktion: hand,
      endeText: `${ende.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`,
      // ⚠ Ladestand und Ladeleistung stehen auf DIESER Fläche nicht belegt zur
      // Verfügung - die Karte lässt die Klammern weg, statt eine Zahl zu
      // erfinden (wörtlich die Regel der Jetzt-Zone).
      socPct: null,
      leistungKw: null,
      verzicht: planVerzicht(plan?.slots ?? null, new Date(now), ende),
    });
  }, [hand, handDauer, handEnde, plan, now]);

  const handBestaetigen = useCallback(async (minutes: number | null) => {
    if (!hand) return;
    setAktionBusy(true);
    try {
      // ⚠ „bis morgen früh" reist als absolutes ENDE, jede andere Dauer als
      // Minuten - genau das, was der Server erwartet.
      const body = minutes == null
        ? { endsAt: handEnde(handDauer).toISOString() }
        : { durationMinutes: minutes };
      if (hand === 'resume') await api.clearBatteryOverride(site.id);
      else {
        await api.startBatteryOverride(site.id,
          { kind: hand as 'speicher_laden' | 'speicher_halten', ...body });
      }
      setReloadKey((k) => k + 1);
    } catch {
      // Ein abgelehnter Eingriff lässt die Seite stehen, wie sie war - nie ein
      // Schein-Erfolg.
    } finally {
      setAktionBusy(false);
      setHand(null);
    }
  }, [hand, handDauer, handEnde, site.id]);

  const eingriffBestaetigen = useCallback(async (minuten?: number) => {
    if (!eingriff) return;
    setAktionBusy(true);
    try {
      if (eingriff.aktion === 'resume') {
        await consumersApi.clearOverride(site.id, eingriff.consumer.id);
      } else {
        await consumersApi.startOverride(site.id, eingriff.consumer.id, {
          action: eingriff.aktion,
          durationMinutes: minuten,
        });
      }
      setReloadKey((k) => k + 1);
    } catch {
      // Wie oben: nie ein Schein-Erfolg.
    } finally {
      setAktionBusy(false);
      setEingriff(null);
    }
  }, [eingriff, site.id]);

  /**
   * Der EINE Kopf-Hinweis: der schlimmste anstehende Befund.
   *
   * ⚠ Jeder Satz kommt WÖRTLICH aus seiner geteilten Ableitung - der Kern
   * formuliert keinen, er WÄHLT nur den schlimmsten und verlinkt seinen Ort.
   */
  const istWechselrichter = gattung === 'wechselrichter-speicher' || gattung === 'wechselrichter';
  const erzeugt = Boolean(view?.komponenten.some((c) => c.role === 'pv'));
  // „Das Gerät meldet“: nur an einem Wechselrichter, und nur, wenn die Box ein Stör- oder Zustandswort liest.
  const geraetMeldet = useGeraetMeldet(
    istWechselrichter ? boxDevice?.id : null,
    istWechselrichter ? (view?.komponenten ?? []).map((c) => c.entityId) : [],
  );
  const strings = useStringGeraet(
    site.id,
    istWechselrichter ? (view?.komponenten ?? []).map((c) => c.entityId) : [],
  );
  const hinweis = useMemo(() => {
    const waechter = exportGuardView(curtailment, new Date(now));
    const befunde: (Befund | null)[] = [
      // K3: das Rücklesen gilt der SPEICHER-Steuerung des Wechselrichters -
      // über einen Heizstab sagt es nichts.
      (() => {
        if (!istWechselrichter || !eigenerBeleg) return null;
        const strip = controlStrip(eigenerBeleg, new Date(now));
        return strip?.state === 'mismatch'
          ? { art: 'ruecklesen' as const, satz: strip.sentence, ton: 'warn' as const }
          : null;
      })(),
      // Der Einspeise-Wächter nur an einem ERZEUGENDEN Gerät - an einem Zähler
      // wäre er eine Aussage über ein fremdes Gerät.
      erzeugt && waechter?.tone === 'warn' ? { art: 'waechter', satz: waechter.line, ton: 'warn' } : null,
      view?.art === 'hauptgeraet'
        ? (() => {
          const satz = deviceLimitLine(curtailment);
          return satz ? { art: 'grenze' as const, satz, ton: 'warn' as const } : null;
        })()
        : null,
    ];
    return kopfHinweis(befunde, {
      bausteine: ['buehne', 'steuerung', 'heute', 'details'],
      technik: registerSektion || hatMessbibliothek ? ['register'] : [],
    });
  }, [curtailment, eigenerBeleg, istWechselrichter, erzeugt, view?.art, now, registerSektion,
    hatMessbibliothek]);

  /**
   * Die angesprungene Kachel - sie kommt als PARAMETER im Hash, nie als zweites
   * `#`. Gelesen beim Aufbau UND bei jedem Hash-Wechsel.
   */
  const [angesprungeneKachel, setAngesprungeneKachel] = useState<string | null>(
    () => (typeof window === 'undefined' ? null : parseKachel(window.location.hash)),
  );
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const lesen = () => setAngesprungeneKachel(parseKachel(window.location.hash));
    lesen();
    window.addEventListener('hashchange', lesen);
    return () => window.removeEventListener('hashchange', lesen);
  }, []);

  /** Der Hilfetext dieses Blatts: eine Wärmepumpe ist ein schaltbarer Verbraucher. */
  const hinweisSatz = useMemo(() => {
    if (!view?.gefunden || !gesichtView) return null;
    return blattHinweis(gesichtView, {
      komponenten: view.komponenten,
      entities: data?.entities ?? null,
    });
  }, [view, gesichtView, data]);

  /**
   * Das ENTFERNEN dieses Geräts (vp-loeschen-konzept-l3, E4) - seit V7 im Menü
   * „⋯", mit derselben Rückfrage und denselben Folgen. Nie für eine Ladesäule.
   */
  const gefahr = useMemo(() => {
    if (!view || !view.gefunden || view.art === 'ladepunkt') return null;
    return gefahrenzone(eigeneKomponenten, (id) => data?.entities.find((e) => e.id === id), pvZugeordnet);
  }, [view, eigeneKomponenten, data, pvZugeordnet]);
  const gefahrName =
    gefahr?.kind === 'entfernen' ? gefahr.component.label : view?.kopf.titel ?? '';

  /**
   * Die Entität, mit der der Summenwert-Assistent „PV-Produktion dieses Geräts"
   * startet (vp-agg-konzept3-r8, Fix (b)) - null heißt: das Gerät erzeugt nichts.
   */
  const erzeugungEntityId = useMemo(
    () => (view?.gefunden ? pvEinstiegEntityId(view) : null),
    [view],
  );

  // Die PV-Rollen-Zuordnung dieses Geräts - für die Entfernen-Folge.
  useEffect(() => {
    let aktiv = true;
    if (!erzeugungEntityId) {
      setPvZugeordnet(false);
      return;
    }
    api.geraetRolle(site.id, erzeugungEntityId, 'pv').then(
      (r) => aktiv && setPvZugeordnet(r.zugeordnet != null),
      () => aktiv && setPvZugeordnet(false),
    );
    return () => {
      aktiv = false;
    };
  }, [erzeugungEntityId, site.id, pvReload]);


  const anlageHref = hashForRoute(anlageRoute(site.id));
  const komponentenHref = hashForRoute(anlageRoute(site.id, 'modell'));

  return (
    <div className="vp-geraet">
      {/* GENAU EIN Rückweg: im gefundenen Fall trägt ihn der Kern selbst -
          hier steht die Brotkrume nur über den Lade-/Fehler-/Leer-Zuständen,
          damit auch die einen Rückweg haben. */}
      {gesichtView?.gattung !== 'ladepunkt' && !(view && view.gefunden) && (
        <GeraetBrotkrume anlageHref={anlageHref} />
      )}

      {!data && !error && (
        <Card padding="lg" radius="lg">
          <TextSkeleton lines={6} />
        </Card>
      )}
      {error && (
        <Card padding="lg" radius="lg">
          <ErrorState
            message="Dieses Gerät konnte nicht geladen werden."
            onRetry={() => setReloadKey((k) => k + 1)}
          />
        </Card>
      )}

      {editNotice && !editOpen && !renameTarget && (
        <div className="vp-alert vp-alert-ok" role="status">
          <Icon name="check" size={16} /> {editNotice}
        </div>
      )}

      {editError && !editOpen && !renameTarget && (
        <div className="vp-alert vp-alert-err" role="alert">{editError}</div>
      )}

      {view && !view.gefunden && (
        <Card padding="lg" radius="lg">
          <EmptyState
            icon="cpu"
            category="primary"
            title="Dieses Gerät ist hier nicht (mehr) zu finden"
            description={view.grund ?? ''}
          />
        </Card>
      )}

      {view && view.gefunden && gesichtView?.gattung === 'ladepunkt' && chargePointIdOf(geraetId) && !renameTarget && (
        <OcppWallboxPage
          siteId={site.id}
          chargePointId={chargePointIdOf(geraetId) as string}
          fallbackTitle={view.kopf.titel}
          backHref={komponentenHref}
          siteHref={anlageHref}
          settingsHref={ladenImPaket ? hashForRoute(anlageRoute(site.id, 'laden')) : undefined}
          charger={wallbox}
          budget={wallbox ? budgetFuer(charging, wallbox) : charging?.budget ?? null}
          charging={charging}
          box={boxDevice ?? null}
          onRename={chargerRenameTarget ? () => {
            setEditNotice(null);
            setEditError(null);
            setRenameTarget(chargerRenameTarget);
          } : undefined}
          messwerte={beobachtung}
          heute={heuteBaustein(site.id, gesichtView, view, setHeuteAusfall, heuteAusfall)}
          ladeparkZeilen={[...ladepark, ...ausfallschutz.map((z) => ({ ...z, label: `Ausfall-Schutz · ${z.label}` }))]}
          onDatenGeaendert={() => setReloadKey((k) => k + 1)}
        />
      )}

      {view && view.gefunden && renameTarget && (
        <>
          <GeraetBrotkrume anlageHref={anlageHref} />
          <UmbenennenDialog
            key={`rename:${site.id}:${renameTarget.entityId}`}
            inline
            siteId={site.id}
            siteName={site.name}
            geraetKennung={view.kopf.kennung || geraetId || undefined}
            target={renameTarget}
            onClose={() => setRenameTarget(null)}
            onSaved={() => {
              setRenameTarget(null);
              setEditError(null);
              setEditNotice('Anzeigename gespeichert. Verbindung und Steuerung bleiben unverändert.');
              setReloadKey((key) => key + 1);
            }}
          />
        </>
      )}

      {view && view.gefunden && gesichtView?.gattung !== 'ladepunkt' && editOpen && !renameTarget && editRow && (
        <>
          <GeraetBrotkrume anlageHref={anlageHref} />
          <AnlegenFlow
            key={`edit:${site.id}:${editRow.id}`}
            siteId={site.id}
            box={boxDevice}
            bearbeiten={editRow}
            inlineBearbeitung
            siteName={site.name}
            geraetKennung={view.kopf.kennung || geraetId}
            onClose={() => setEditOpen(false)}
            onSaved={(result) => {
              const gespeichert = result.components.find((row) => row.id === editRow.id);
              setComponents(result);
              setData(null);
              setEditOpen(false);
              setEditError(null);
              setEditNotice(gespeichert?.syncStatus === 'in_sync'
                ? 'Änderungen gespeichert und auf der Box aktiv.'
                : 'Änderungen als neue Fassung gespeichert. Die bisherige Fassung läuft bis zur Bestätigung weiter.');
              setReloadKey((key) => key + 1);
            }}
          />
        </>
      )}

      {view && view.gefunden && gesichtView && gesichtView.gattung !== 'ladepunkt' && !editOpen && !renameTarget && (() => {
        const held = gesichtView.held;
        const zahl = grosseZahl(held);
        const src = (sources ?? []).find((s) => s.sourceId === geraetId) ?? null;
        const bearbeitbar = components?.componentAuthority === 'portal' && Boolean(editRow);
        const bearbeiten = () => {
          setEditNotice(null);
          setEditError(null);
          setEditOpen(true);
        };
        // vp-anlage-konzept-n1 E6 (Leitsatz 4): "Entfernen" ist ein Textlink ganz unten auf der
        // Geräteseite, kein Menüeintrag mehr - der Aufbau-Zeilenmenü-Weg (PR #2057) bleibt daneben
        // bestehen, führt aber auf DIESELBE Rückfrage (GeraetGefahrenzone), nie eine zweite.
        const gefahrLabel = gefahrMenueLabel(gefahr, gefahrName)?.replace(/ …$/, '') ?? null;
        const entfernenLink = gefahrLabel && (
          <Recht aktion="komponente.loeschen">
            <button
              type="button"
              className="vp-linklike"
              style={{ color: ENTFERNEN_FARBE }}
              onClick={() => setEntfernenOffen(true)}
            >
              {gefahrLabel}
            </button>
          </Recht>
        );
        /**
         * vp-anlage-konzept-n1 §6.9 (Review 2 auf PR #2069, Scheibe S5): keine Menüs mehr (§6.2/§6.4) -
         * „Zuordnung ändern"/„Woanders anhängen"/„Komponente löschen" je eigener Komponente stehen jetzt
         * als Text-Knöpfe am Ende von „Details" statt in einem Menü „⋯" (vor allem bei mehreren
         * Hauptkomponenten der einzige Weg dazu, `gefahrenzone()` gibt dann `null`). Die Komponente, die
         * `gefahr` schon über den Entfernen-Textlink (S6, oben) abdeckt, bekommt hier kein zweites, enger
         * benanntes „Komponente löschen" - ein Weg zum Entfernen genügt. Die vier Einträge „Regel mit
         * dieser Komponente erstellen" entfallen ersatzlos (§6.9); der EINE Weg zu Regeln ist „Regeln mit
         * diesem Gerät" unter „Details" (unten, B23).
         */
        const mehrfach = eigeneKomponenten.length > 1;
        const zuordnungEintraege: MenueEintrag[] = [];
        const loeschenEintraege: MenueEintrag[] = [];
        for (const c of eigeneKomponenten) {
          const suffix = mehrfach ? ` · ${c.label}` : '';
          if (c.orphaned) continue;
          if (c.entityType === 'sub-meter') {
            zuordnungEintraege.push({
              key: `umhaengen-${c.id}`, label: `Woanders anhängen …${suffix}`, icon: 'link',
              recht: 'geraet.einrichten', onClick: () => setUmhaengen(c),
            });
          }
          const actions = componentActions(c, data?.entities.find((e) => e.id === c.entityId));
          if (actions.canRepin) {
            zuordnungEintraege.push({
              key: `zuordnung-${c.id}`, label: `Zuordnung ändern${suffix}`, icon: 'link',
              recht: 'geraet.einrichten', onClick: () => setRepin(c),
            });
          }
          if (actions.canDelete && gefahr?.kind !== 'entfernen') {
            loeschenEintraege.push({
              key: `loeschen-${c.id}`, label: `Komponente löschen${suffix}`, icon: 'trash', danger: true,
              recht: 'komponente.loeschen', onClick: () => setRemove(c),
            });
          }
        }
        // „Bearbeiten" steht schon sichtbar am Kopf (`kopfAktion`) - kein zweiter, versteckter Weg
        // zu derselben Handlung.
        const komponentenAktionen: MenueEintrag[] = [...zuordnungEintraege, ...loeschenEintraege];

        const massgeblich = held.werte.massgeblich;
        // Ein Profil-Gerät ohne bestätigten Vergleich zählt nicht in die Bilanz - das gehört auf die Bühne.
        const vergleichNein = profilEntity != null && vergleichAus(profilZeile?.connection) === 'nein';
        const grafik: BuehneGrafik | null = gesichtView.ioModul
          ? null
          : gesichtView.gattung === 'wechselrichter-speicher'
            ? { art: 'speicher', werte: held.werte }
            : gesichtView.gattung === 'wechselrichter' || gesichtView.gattung === 'pv-melder'
              ? { art: 'sonne', werte: held.werte }
              : gesichtView.gattung === 'zaehler' && !gesichtView.eigenbau
                ? { art: 'netz', werte: held.werte }
                : gesichtView.gattung === 'verbraucher'
                  ? {
                    art: 'verbraucher',
                    werte: held.werte,
                    freigabe: eigenerVerbraucher ? consumerNachweis(eigenerVerbraucher) === 'freigabe' : false,
                  }
                  : null;
        const belegung = gesichtView.ioModul ? ioBelegung(io.dto) : null;

        // GE-2: EIN Zustand im Kopf - der eigene (bei der Steuerung das Werte-Alter, EZ-22) und die Box-Rückmeldung
        // zu ihrem Weg nach der Regel der Aufbau-Zeile; der schlechtere gewinnt, mit Grund. Vor der Bühne gebraucht
        // (vp-anlage-konzept-n1 §6.4, Scheibe S5): ein Störfall tauscht ihr Bild gegen „Was Sie prüfen können".
        const kopfJetzt = kopfZustand(view.kopf.zustand, imAufbau);
        // Ein Störfall ist nie eine Netzgrenze oder ein Rücklese-Mismatch (die stehen im Baustein
        // „Steuerung"): `ton === 'warn'` am KOPF bedeutet auf dieser Seite ausschließlich „meldet sich
        // nicht" (Quelle: `quellenZustand`/`wegStoerung`) - siehe die Analyse zu Scheibe S5.
        const istStoerung = !gesichtView.ioModul && kopfJetzt.ton === 'warn';
        const boxOffline = Boolean(box) && deviceLiveStatus(box!, new Date(now)) !== 'online';

        const buehne: BausteinInhalt = {
          inhalt: istStoerung ? (
            <GeraetVerbindungPruefen
              siteId={site.id}
              geraetName={view.kopf.titel}
              boxOffline={boxOffline}
              boxRef={geraeteRef}
              boxDeviceId={box?.id}
              komponente={editRow ? {
                id: editRow.id,
                templateRef: editRow.templateRef ?? null,
                templateVersion: editRow.templateVersion,
                role: editRow.role,
                connection: editRow.connection,
                communication: editRow.communication,
              } : null}
              onErneutGeladen={() => setReloadKey((k) => k + 1)}
            />
          ) : gesichtView.ioModul ? (
            <GeraetBuehne
              zahl={belegung ? {
                zahl: String(belegung.verbraucher),
                einheit: belegung.verbraucher === 1 ? 'Verbraucher' : 'Verbraucher',
                wort: null,
                ton: null,
                key: 'belegung',
              } : null}
              satz={ioBelegungSatz(io.dto, now)}
              inhalt={modulEntityId ? (
                <IoKlemmenplan
                  siteId={site.id}
                  entityId={modulEntityId}
                  dto={io.dto}
                  fehler={io.fehler}
                  now={now}
                  onNeuLaden={io.neuLaden}
                  verbraucherHref={(consumerId) => geraetSeiteHash(site.id, geraeteRef, ioVerbraucherGeraetId(consumerId))}
                />
              ) : null}
              hinweis={modulEntityId ? null : held.hinweis}
            />
          ) : (
            <GeraetBuehne
              zahl={zahl}
              satz={held.satz}
              satzTon={held.satzTon}
              grafik={grafik}
              chips={nebenKacheln(held, zahl, grafik)}
              zeilen={held.zeilen}
              hinweis={held.hinweis}
              warnung={vergleichNein ? (
                <>
                  <span>{VERGLEICH_NEIN_SATZ}</span>
                  {bearbeitbar && (
                    <Recht aktion="geraet.einrichten">
                      <button type="button" className="vp-linklike" onClick={bearbeiten}>Werte vergleichen</button>
                    </Recht>
                  )}
                </>
              ) : null}
              markiert={angesprungeneKachel}
            />
          ),
        };

        // --- Steuerung ------------------------------------------------------
        const notAus = view.steuerung.find((z) => z.label === NOT_AUS_LABEL) ?? null;
        const eigenEinspeisung = abregelungDiesesGeraets(
          curtailment, geraetId ?? '', eigeneNetzMessung,
        );
        // Ein Gerät, das den Netzanschluss REGELT, ist ein gesteuertes Gerät:
        // sein Ziel und die Messung gehören in denselben Baustein wie sein
        // Schalter, nicht in einen zweiten daneben.
        const netzRegelung = eigenEinspeisung?.netz ? eigenEinspeisung : null;
        // Heizstab: ein Heizstab über die Ausgänge eines Shelly hat seine eigene Steuerung (Smart zuerst, ein
        // Schalter je Phase mit der BESTÄTIGTEN Stellung, Einstellungen zum Aufklappen) - sie ersetzt Zustandszeile
        // und Segmente im Baustein seines Schalters.
        const heizstabZeile = eigenerVerbraucher?.type === 'heating-rod'
          ? (components?.components ?? []).find((r) => r.id === eigenerVerbraucher.id) ?? null
          : null;
        const heizstabKanaele = Array.isArray(heizstabZeile?.connection?.channels)
          ? (heizstabZeile!.connection!.channels as unknown[]).length
          : 0;
        const heizstabKarte = eigenerVerbraucher && heizstabKanaele > 0 ? (
          <HeizstabKarte
            siteId={site.id}
            consumer={eigenerVerbraucher}
            status={consumerStatus.find((s) => s.entityId === eigenerVerbraucher.id) ?? null}
            override={overrides.find((o) => o.entityId === eigenerVerbraucher.id) ?? null}
            kanaele={heizstabKanaele}
            komponente={heizstabZeile}
            jetzt={new Date(now)}
            onGeaendert={() => setReloadKey((k) => k + 1)}
          />
        ) : null;
        // vp-anlage-konzept-n1 §6.9 (Review 2, dritte Runde auf PR #2069, Scheibe fm/vp-anlage-s5b):
        // steuert VoltPilot den Speicher noch NICHT (kein Segment lässt sich bedienen, nichts Eigenes
        // darunter), ist „Steuerung" EINE Zeile, die zur Steuerung dieser Anlage führt - „VoltPilot
        // steuert den Speicher noch nicht ›". Der fette Zustands-Absatz samt Nachsatz („Die Steuerung
        // wird vorbereitet …") stand hier als Kopie derselben Auskunft, die die Steuerungs-Seite selbst
        // gibt. Gibt es einen echten Schalter (Automatik · Laden · Halten) oder eine eigene Zeile
        // (Netzregler, Heizstab, Not-Aus), bleibt die volle Karte - die ist keine Kopie, sondern die
        // eine Handlung, die hier hingehört.
        const steuerungHref = hashForRoute(anlageRoute(site.id, 'steuerung'));
        const steuerungNurZeile = gesichtView.gattung === 'wechselrichter-speicher'
          && steuerung?.segmente.length === 0 && !notAus && !netzRegelung && !heizstabKarte;
        // Dieselbe Ableitung wie der Kopf-Chip „steuert"/„nur Messung" (`steuerbarJetzt`) - nicht ein
        // zweites Urteil über denselben Augenblick.
        const steuertSchon = steuerbarJetzt(eigenerBeleg, new Date(now), true);
        // Ein Profil-Gerät wird nur gelesen: eine Zeile, die den Weg zur Steuerung zeigt - und nur, wo das
        // Paket sie trägt. Reine Messkunden sehen nichts über Steuern.
        const profilSteuerung: BausteinInhalt | null = gesichtView.gattung === 'wechselrichter-speicher'
          && darfSteuern(paket, 'speicher')
          ? {
            inhalt: (
              <a className="vp-steuer-zeile" href={steuerungHref}>
                <span>VoltPilot steuert den Speicher noch nicht</span>
                <Icon name="chevron-right" size={16} />
              </a>
            ),
          }
          : null;
        const steuerungBaustein: BausteinInhalt | null = profilEntity
          ? profilSteuerung
          : steuerung
          ? steuerungNurZeile
            ? {
              inhalt: (
                <a className="vp-steuer-zeile" href={steuerungHref}>
                  <span>
                    {steuertSchon ? 'VoltPilot steuert den Speicher · Smart' : 'VoltPilot steuert den Speicher noch nicht'}
                  </span>
                  <Icon name="chevron-right" size={16} />
                </a>
              ),
            }
            : {
              inhalt: (
                <GeraetSteuerung
                  view={steuerung}
                  busy={aktionBusy}
                  onAktion={segmentAusloesen}
                  nurZusatz={heizstabKarte != null}
                  zusatz={notAus || netzRegelung || heizstabKarte ? (
                    <>
                      {heizstabKarte}
                      {netzRegelung && (
                        <ZeilenListe
                          zeilen={[{
                            label: 'Am Netzanschluss',
                            wert: netzRegelung.satz,
                            ton: netzRegelung.ton,
                          }]}
                        />
                      )}
                      {notAus && (
                        <p className="vp-steuer-hinweis" role="status">
                          <Icon name="alert-triangle" size={15} />
                          <span>{`${notAus.label}: ${notAus.wert}`}</span>
                        </p>
                      )}
                    </>
                  ) : null}
                />
              ),
              kopfRechts: steuerung.zeile.quelle === 'handeingriff' ? 'Handeingriff' : null,
            }
          : gesichtView.gattung === 'pv-melder' && eigenEinspeisung
            ? {
              titel: 'Einspeise-Begrenzung',
              kopfRechts: 'automatisch',
              inhalt: <ZeilenListe zeilen={einspeiseZeilen} />,
            }
            : null;

        // --- Speicher (vp-anlage-konzept-n1 E3, Scheibe S5) ------------------
        const speicherBaustein: BausteinInhalt | null = gesichtView.gattung === 'wechselrichter-speicher'
          && !profilEntity
          ? {
            titel: 'Speicher',
            inhalt: (
              <GeraetSpeicherKarte
                site={site}
                battery={battery}
                devices={(devices ?? []).filter((d) => d.siteId === site.id)}
                onSiteGeaendert={() => onReload?.(site.id)}
                onBatteryGeaendert={setAssets}
              />
            ),
          }
          : null;

        // --- Heute ----------------------------------------------------------
        // Ein Heizstab, den VoltPilot schaltet, misst keine Leistung: sein Baustein „Heute" ist der Verlauf der
        // bestätigten Phasen. Ein nur gemessener Heizstab (keine Steuerkarte) behält „Heute · Leistung".
        const verlaufAnsichtHier = heizstabKarte && eigenerVerbraucher
          ? (verlaufAnsicht?.entityId === eigenerVerbraucher.id ? verlaufAnsicht : verlaufAnsichtHeute(eigenerVerbraucher.id))
          : null;
        const heute = verlaufAnsichtHier && eigenerVerbraucher
          ? {
            titel: 'Verlauf',
            kopfRechts: <VerlaufUmschalter ansicht={verlaufAnsichtHier} onAnsicht={setVerlaufAnsicht} />,
            inhalt: (
              <HeizstabVerlauf
                siteId={site.id}
                entityId={eigenerVerbraucher.id}
                ansicht={verlaufAnsichtHier}
                onAnsicht={setVerlaufAnsicht}
                jetzt={new Date(now)}
              />
            ),
          }
          : heuteBaustein(site.id, gesichtView, view, setHeuteAusfall, heuteAusfall, profilKanalListe);

        // --- Zählerwerte (Unterverteilungen, Entscheid UV-3 A) ----------------
        // Phasen und Zählerstände eines Shelly-Zählers - als Unterzähler wie am Netzanschluss.
        const zaehler = zaehlerWerte(view.komponenten.map((c) => c.entityId), topology?.entities);
        // Was das Profil außer den Werten der Bühne liest (Temperaturen, eigene Messwerte).
        const weitere = profilEntity ? weitereWerte(
          profilKanalListe, profilTopologie,
          gesichtView.gattung === 'wechselrichter-speicher' ? ['solar', 'consumption', 'grid', 'battery', 'soc']
            : gesichtView.gattung === 'zaehler' ? ['grid']
              : gesichtView.gattung === 'verbraucher' ? [] : ['solar'],
        ) : [];
        const zaehlerBaustein: BausteinInhalt | null = weitere.length > 0
          ? { titel: 'Weitere Werte', inhalt: <ZeilenListe zeilen={weitere} /> }
          : zaehler
          ? {
            titel: 'Zählerwerte',
            kopfRechts: (
              <a href={verlaufHash(site.id, ['power_l1_kw', 'power_l2_kw', 'power_l3_kw']
                .filter((k) => zaehler.zeilen.some((z) => z.kanal === k))
                .map((channel) => ({ entityId: zaehler.entityId, channel })), 'day')}>
                Messwerte <Icon name="chevron-right" size={14} />
              </a>
            ),
            inhalt: zaehler.stumm
              ? <p className="vp-note">{zaehler.stumm}</p>
              : <ZeilenListe zeilen={zaehler.zeilen.map((z) => ({ label: z.label, wert: z.wert }))} />,
          }
          : null;

        // --- Aktivität ------------------------------------------------------
        const history = verlauf.history;
        // vp-anlage-konzept-n1 §6.4 (Review 2 auf PR #2069, Scheibe S5): „Aktivität" gehört nicht in
        // den ersten Blick - der Weg zu Befehlen steht unter „Details" wie Messwerte und Regeln.
        // Dasselbe ⓘ (V8) wie zuvor, nur nicht mehr in der eigenen Karte.
        const aktivitaet = gesichtView.sektionen.includes('befehle') ? (
          <div data-testid="baustein-aktivitaet">
            <Block titel="Aktivität" icon="activity">
              <p className="vp-geraet-sec-sub">
                {befehleImPaket ? (
                  <a href={verlaufEntity
                    ? befehleHash(site.id, verlaufEntity)
                    : befehleGeraetHash(site.id, geraetId ?? geraeteRef)}
                  >
                    Alle <Icon name="chevron-right" size={14} />
                  </a>
                ) : <span>Letzte Einträge</span>}
                <InfoTip label={'Hinweise zu „Aktivität"'}>
                  <p>
                    {aufzeichnungSeit(history?.recordingSince ?? null)}
                    {' · '}
                    {genauigkeitsSatz(history?.accuracySeconds ?? 15)}
                  </p>
                  {history?.deviceIsBox === false && <p>{ANLAGENWEITE_BEFEHLE}</p>}
                </InfoTip>
              </p>
              {history && !history.writes && (
                <p className="vp-geraet-readonly">
                  <Icon name="shield" size={15} /> {NUR_LESEN}
                </p>
              )}
              <BefehleVerlauf state={verlauf} max={3} />
            </Block>
          </div>
        ) : null;

        // --- Biogas ---------------------------------------------------------
        // Nur an der Anlagensteuerung, deren Biogas-Bild die Lage beschreibt; sonst keine Karte, keine leere Hülle.
        const biogasBaustein: BausteinInhalt | null = biogas?.lage?.vorhanden && anlagensteuerung
          && biogas.lage.geraetId === anlagensteuerung.geraet_id
          ? {
            titel: 'Biogas',
            inhalt: (
              <BiogasAbschnitt
                lage={biogas.lage}
                befunde={biogas.befunde}
                motoren={einheitZeilen(anlagensteuerung, anlagensteuerungWerte, asStand.netzVermarktung, new Date(now))}
                motorHref={(teNr) => einheitHref(site.id, geraeteRef, anlagensteuerung.entity_id, teNr)}
                behaelterHref={(nr) => geraetSeiteHash(site.id, geraeteRef, behaelterGeraetId(anlagensteuerung.entity_id, nr))}
                jetzt={now}
                bearbeiten={rollen.darf('geraet.einrichten')
                  ? <BiogasFormular lage={biogas.lage} geraetId={anlagensteuerung.geraet_id} beiGespeichert={() => setBiogasKey((k) => k + 1)} />
                  : undefined}
              />
            ),
          }
          : null;

        // --- Gerät & Verbindung --------------------------------------------
        const bezuege = view.steuerung.filter(
          (z) => z.label !== NOT_AUS_LABEL
            // ⚠ Der Einspeise-Wächter steht dort, wo die Gattung ihn führt -
            // nie zweimal auf einem Bildschirm.
            && !(steuerungBaustein?.titel === 'Einspeise-Begrenzung' && z.label === WAECHTER_LABEL),
        );
        // Ein I/O-Modul misst keine Größe - seine Zustände stehen im
        // Klemmenplan, und „Misst: I/O-Modul Keller" nennte nur sich selbst.
        // Ein Heizstab misst nichts: er SCHALTET seine Phasen über die Ausgänge des Shelly.
        const misst = gesichtView.ioModul || heizstabZeile ? [] : eigeneKomponenten
          .filter((c) => (c.aspect === 'main' || c.role === 'pv') && !c.io)
          .map((c) => (c.primary ? `${c.label} (maßgeblich)` : c.label));
        // K4: was an den Ausgängen dieses Moduls hängt - geschaltet, nicht gemessen.
        const schaltet = [
          ...view.komponenten
            .filter((c) => c.io && !ioVerbraucherSeite)
            .map((c) => `${c.label} (DO${c.io?.kanal})`),
          ...(heizstabZeile && eigenerVerbraucher && heizstabKanaele > 0
            ? [`${eigenerVerbraucher.name} (${heizstabKanaele === 1 ? '1 Phase' : `${heizstabKanaele} Phasen`})`]
            : []),
        ];
        // GE-2: mit einem gespeicherten Weg trägt der Abschnitt „Anbindung" Weg, Box und Takt - die Zeilen aus
        // dem gemeldeten Bestand stünden sonst ein zweites Mal (und mit dem Wort „Datenquelle") daneben.
        const mitAnbindung = anbindung.length > 0;
        const verbindungZeilen = mitAnbindung
          ? view.verbindung.filter((z) => !ANBINDUNG_TRAEGT.has(z.label))
          : view.verbindung;
        // Woher das Gerät stammt („aus der Gerätesuche vom …") - nur, wenn der Server eine Herkunft liest.
        const herkunft = herkunftZeile((components?.components ?? [])
          .find((row) => row.herkunft && view.komponenten.some((c) => c.entityId === row.id))?.herkunft);
        const detailZeilen: Zeile[] = [
          ...(view.kopf.modell ? [{ label: 'Modell', wert: view.kopf.modell }] : []),
          ...(herkunft ? [herkunft] : []),
          ...verbindungZeilen,
          ...(misst.length > 0
            ? [{ label: 'Misst', wert: Array.from(new Set(misst)).join(' · ') }]
            : []),
          ...(schaltet.length > 0 ? [{ label: 'Schaltet', wert: schaltet.join(' · ') }] : []),
          ...(gesichtView.sektionen.includes('grenzen') ? grenzen : []),
          ...bezuege,
        ];
        const details = {
          kurz: (mitAnbindung ? anbindungKurz(anbindung) : null)
            ?? ([view.verbindung.find((z) => z.label === 'Anbindung')?.wert,
              view.verbindung.find((z) => z.label === 'Lesetakt')?.wert]
              .filter(Boolean).join(' · ') || null),
          inhalt: (
            <>
              {hinweisSatz && <p className="vp-note">{hinweisSatz}</p>}
              {view.verbindungLeer && !mitAnbindung && <p className="vp-note">{view.verbindungLeer}</p>}
              {view.komponentenLeer && <p className="vp-note">{view.komponentenLeer}</p>}
              <ZeilenListe zeilen={detailZeilen} />
              {anbindung.map((a) => (
                <AnbindungAbschnitt key={a.quelle.id} anbindung={a} onWechseln={() => setWechselQuelle(a.quelle)} />
              ))}
              {/* Gerät, Einstellungen und Messkanäle (UEMS AP-04 IP-12): die
                  Herkunftskette von der Technik-Seite — welches Gerät eingebaut
                  ist, womit es misst und welche Messstelle ein Kanal speist. Ohne
                  auflösbares UEMS-Gerät rendert es gar nichts (wie das Protokoll). */}
              <GeraetHerkunft
                siteId={site.id}
                komponenten={view.komponenten.map((c) => ({ entityId: c.entityId, label: c.label }))}
              />
              {view.bms.length > 0 && (
                <Block titel="BMS" icon="battery">
                  <p className="vp-note">
                    Diese Werte meldet der Wechselrichter über die Batterie, die per CAN an ihm
                    angemeldet ist - er misst sie nicht selbst.
                  </p>
                  <ZeilenListe zeilen={view.bms} />
                </Block>
              )}
              {aktivitaet}
              <p className="vp-geraet-sec-sub">
                <a href={komponentenHref}>In der Zentrale ansehen →</a>
                {/* Der Wohnort der Regeln bleibt die Steuerung (PR 3c) - der Weg
                    steht an jedem Gerät, das VoltPilot steuert oder eine Regel nutzt.
                    B23: öffnete bisher den Reiter „Geräte" (sub `steuerung`) statt den
                    Reiter „Regeln" (sub `regeln`). vp-anlage-konzept-n1 §6.9 (Review 2
                    auf PR #2069): „Regeln mit diesem Gerät" statt „Regeln dieser Anlage" -
                    derselbe Weg, der EINE statt der vier entfallenen Menüeinträge. */}
                {(view.kopf.steuerAbzeichen || (steuerung && !profilEntity)
                  || bezuege.some((z) => z.label === 'Regeln, die dieses Gerät nutzen')) && (
                  <>
                    {' · '}
                    <a href={hashForRoute(anlageRoute(site.id, 'regeln'))}>Regeln mit diesem Gerät →</a>
                  </>
                )}
              </p>
              {/* vp-anlage-konzept-n1 §6.9 (Review 2 auf PR #2069, Scheibe S5): kein Menü „⋯" mehr
                  (§6.2/§6.4) - „Zuordnung ändern"/„Woanders anhängen"/„Komponente löschen" je eigener
                  Komponente stehen am Ende von „Details". */}
              {komponentenAktionen.length > 0 && (
                <p className="vp-kern-entfernen-gruppe">
                  {komponentenAktionen.map((a) => (
                    <Recht key={a.key} aktion={a.recht ?? 'geraet.einrichten'}>
                      <button
                        type="button"
                        className="vp-linklike"
                        style={a.danger ? { color: ENTFERNEN_FARBE } : undefined}
                        onClick={a.onClick}
                      >
                        {a.label}
                      </button>
                    </Recht>
                  ))}
                </p>
              )}
            </>
          ),
        };

        // --- Technik & Diagnose -------------------------------------------
        const technik: TechnikTeil[] = [];
        if (registerSektion || hatMessbibliothek) {
          technik.push({
            id: 'register',
            // D3: „Register" wäre an einem HTTP-Gerät das falsche Wort, die
            // Fähigkeit ist es nicht.
            titel: registerSektion ? null : 'Messwerte',
            inhalt: (
              <>
                {beobachtung}
                {registerSektion && (
                  <RegisterSektion
                    onBeobachten={setBruecke}
                    siteId={site.id}
                    boxDeviceId={box?.id ?? null}
                    geraetName={view.kopf.titel}
                    art={view.art}
                    entityIds={view.komponenten.map((c) => c.entityId)}
                    targets={targets}
                    zugang={zugang}
                    offen={regOffen}
                    setOffen={setRegOffen}
                    exportLimit={view.art === 'hauptgeraet'
                      ? curtailment?.deviceExportLimit ?? null
                      : null}
                    writes={writes}
                    source={src}
                    familie={(targets ?? []).find((t) => (geraetId
                      ? t.entityId != null
                        && view.komponenten.some((c) => c.entityId === t.entityId)
                      : t.lane === 'primary'))?.family ?? null}
                    knowledge={knowledge}
                    now={now}
                  />
                )}
              </>
            ),
          });
        }
        if (mitAnbindung) {
          technik.push({
            id: 'anbindung',
            inhalt: <AnbindungVerlauf siteId={site.id} quellen={anbindung.map((a) => a.quelle)} devices={devices ?? []} />,
          });
        }
        const summenwert = summenwertEinstieg(view);
        if (summenwert && boxDevice?.id && geraetId && !profilEntity) {
          technik.push({
            id: 'auswertung',
            inhalt: (
              <>
                <GeraetSummenwerte
                  siteId={site.id}
                  deviceId={boxDevice.id}
                  entityId={summenwert}
                  entityIds={[...new Set(view.komponenten.map((k) => k.entityId))]}
                  geraetName={view.kopf.titel}
                  geraetId={geraetId}
                  onZuordnungGeaendert={() => setPvReload((x) => x + 1)}
                />
                {/* Das ÄNDERUNGSPROTOKOLL (UEMS AP-04 IP-21): was sich an Quellen,
                    Einstellungen und Ein-/Ausbau dieses Geräts geändert hat. */}
                <GeraetProtokoll
                  siteId={site.id}
                  entityIds={view.komponenten.map((c) => c.entityId)}
                />
              </>
            ),
          });
        }
        if (editRow || view.einrichtung.length > 0 || gefahr?.kind === 'geschuetzt') {
          technik.push({
            id: 'einrichtung',
            inhalt: (
              <>
                {/* Die Karte HEISST schon „Einrichtung" - ihr Stand steht als Satz,
                    nicht noch einmal unter derselben Überschrift. */}
                {view.einrichtung.map((z) => (
                  <p key={z.label} className="vp-geraet-einrichtung">
                    {`${z.wert.charAt(0).toUpperCase()}${z.wert.slice(1)}.`}
                  </p>
                ))}
                {editRow && (
                  <div className="vp-geraet-versionen" data-testid="geraet-fassungen">
                    <p className="vp-geraet-sec-sub">
                      {(() => {
                        const stand = editRow.rejectedReason ? 'von der Box nicht angewandt'
                          : editRow.syncStatus === 'in_sync' ? 'auf der Box aktiv'
                            : editRow.syncStatus === 'pending' ? 'Aktivierung läuft'
                              : 'Bestätigung der Box ausstehend';
                        return view.einrichtung.length > 0
                          ? `${stand.charAt(0).toUpperCase()}${stand.slice(1)}`
                          : `Fassung ${editRow.definitionVersion} · ${stand}`;
                      })()}
                    </p>
                    {components?.refusedReason && (
                      <p className="vp-assist-error" role="alert">
                        Die Box hat die neue Fassung abgelehnt: {components.refusedReason}. Die vorige Fassung läuft weiter.
                      </p>
                    )}
                    {editRow.rejectedReason && (
                      <p className="vp-assist-error" role="alert" data-testid="geraet-box-abgelehnt">
                        Die Box wendet dieses Gerät nicht an: {editRow.rejectedReason}. Die übrigen Geräte der Anlage hat sie angewandt.
                      </p>
                    )}
                    <p>Jede Änderung ist eine neue Fassung. Eine Rückkehr schreibt wiederum eine neue Fassung; nichts wird gelöscht.</p>
                    <div className="vp-geraet-version-list">
                      {versions.filter((version) => version.version < editRow.definitionVersion).slice(0, 4).map((version) => (
                        <Recht aktion="geraet.einrichten" key={version.version}><button key={version.version} type="button" className="vp-btn vp-btn--outline vp-btn--sm" onClick={() => setRollbackTarget(version)}>
                          Fassung {version.version} zurückholen
                        </button></Recht>
                      ))}
                    </div>
                    {editError && <p className="vp-assist-error" role="alert">{editError}</p>}
                  </div>
                )}
                {gefahr?.kind === 'geschuetzt' && <p className="vp-note">{gefahr.grund}</p>}
              </>
            ),
          });
        }
        if (view.diagnose.length > 0) {
          technik.push({ id: 'rohdaten', inhalt: <ZeilenListe zeilen={view.diagnose} /> });
        }
        if (showTechnicalLayer(rollen.standort) && eigenerVerbraucher) {
          technik.push({
            id: 'schaltspur',
            inhalt: <SchaltSpurListe siteId={site.id} entityId={eigenerVerbraucher.id} />,
          });
        }
        {/* E4 = A (Konzept `vp-adminview-konzept-k1` §4.6, Scheibe S2): die
            Admin-Karten entfallen hier - jeder Box-Fakt hat seither genau
            EINEN Ort, die Geräteakte. Für Admins steht nur noch der Weg hin. */}
        if (showTechnicalLayer(rollen.standort)) {
          technik.push({
            id: 'plattform',
            inhalt: (
              <div data-testid="geraet-admin">
                <a className="vp-box-oberflaeche" href={geraeteAkteHash(geraeteRef)}>
                  In der Geräteakte öffnen <Icon name="chevron-right" size={14} />
                </a>
              </div>
            ),
          });
        }

        return (
          <GeraetRahmen
            testId="geraet-rahmen"
            geraetKey={`${site.id}:${geraetId ?? geraeteRef}`}
            brotkrume={{ anlageHref }}
            kopf={{
              titel: view.kopf.titel,
              // Ein Shelly in einer Unterverteilung ist ein Unterzähler, kein schaltbarer Verbraucher (UV-3 A).
              typ: view.komponenten.some((c) => data?.entities.find((e) => e.id === c.entityId)?.entityType === 'sub-meter')
                ? 'Unterzähler'
                : typWort(gesichtView),
              modell: view.kopf.anschluss ?? view.kopf.modell,
              symbol: kopfSymbol(gesichtView),
              zustand: kopfJetzt,
              frische: profilEntity
                ? eigeneKomponenten[0]?.lastTelemetryAt ?? null
                : src?.readAt ?? null,
              hinweis,
              abzeichen: (
                <>
                  {strings && ausfallMarke(strings) && (
                    <span className="vp-kern-abzeichen is-ausfall" data-testid="strings-marke">
                      <Icon name="alert-triangle" size={13} /> {ausfallMarke(strings)}
                    </span>
                  )}
                  {view.kopf.steuerAbzeichen && (
                    <span className="vp-kern-abzeichen is-steuert">
                      <Icon name="zap" size={13} /> {view.kopf.steuerAbzeichen}
                    </span>
                  )}
                  {/* „nur Messung" steht NUR hier - die Bühne wiederholt es nicht. */}
                  {!view.kopf.steuerAbzeichen && !gesichtView.ioModul
                    && (gesichtView.gattung === 'zaehler' || gesichtView.gattung === 'pv-melder'
                      || gesichtView.gattung === 'wechselrichter'
                      || gesichtView.gattung === 'wechselrichter-speicher') && (
                    <span className="vp-kern-abzeichen" title={NUR_LESEN}>
                      <Icon name="activity" size={13} /> nur Messung
                    </span>
                  )}
                  {gesichtView.gattung === 'zaehler' && massgeblich && (
                    <span className="vp-kern-abzeichen">maßgeblich für die Bilanz</span>
                  )}
                </>
              ),
            }}
            kopfAktion={bearbeitbar ? (
              <Recht aktion="geraet.einrichten"><button type="button" className="vp-btn vp-btn--outline vp-btn--md" onClick={bearbeiten}>
                <Icon name="pencil" size={15} /> Bearbeiten
              </button></Recht>
            ) : null}
            veraltet={kopfJetzt.ton === 'warn'}
            unterKopf={strings ? <StringsAbschnitt geraet={strings} jetzt={now} /> : null}
            bausteine={{
              buehne,
              steuerung: steuerungBaustein,
              heute,
              gesundheit: speicherAuswertung.gesundheit,
              bilanz: speicherAuswertung.bilanz,
              modul: zaehlerBaustein,
              speicher: speicherBaustein,
              biogas: biogasBaustein,
              meldet: geraetMeldet ? { titel: 'Das Gerät meldet', inhalt: <GeraetMeldetInhalt sicht={geraetMeldet} /> } : null,
            }}
            details={details}
            technik={technik}
            entfernen={entfernenLink}
          />
        );
      })()}

      <ConfirmDialog
        open={Boolean(rollbackTarget)}
        title={`Auf Fassung ${rollbackTarget?.version ?? ''} zurückrollen?`}
        intro="Die gewählte, bereits gespeicherte Definition wird als neue Fassung aktiviert."
        consequences={[
          'Geräte-ID, Messhistorie, Transaktionen, Befehle und Audit bleiben erhalten.',
          'Die aktuelle Fassung bleibt in der Historie und kann später wieder gewählt werden.',
          'Die bisher aktive Fassung läuft, bis die Box den Rollback vollständig bestätigt.',
        ]}
        confirmLabel={rollbackBusy ? 'Rolle zurück …' : 'Fassung zurückholen'}
        onCancel={() => !rollbackBusy && setRollbackTarget(null)}
        onConfirm={() => void rollback()}
      />
      {gefahr && (
        <GeraetGefahrenzone
          siteId={site.id}
          zustand={gefahr}
          name={gefahrName}
          offen={entfernenOffen}
          onSchliessen={() => setEntfernenOffen(false)}
          onDone={() => {
            setEntfernenOffen(false);
            setEditNotice(gefahr.kind === 'batterie'
              ? 'Das Gerät wurde entfernt.'
              : 'Die Komponente wurde entfernt.');
            setData(null);
            setReloadKey((key) => key + 1);
          }}
        />
      )}
      {umhaengen && (
        <UmhaengenDialog
          siteId={site.id}
          component={umhaengen}
          komponenten={model?.components ?? []}
          onClose={() => setUmhaengen(null)}
          onSaved={() => {
            setUmhaengen(null);
            setData(null);
            setReloadKey((key) => key + 1);
          }}
        />
      )}
      {repin && data && (
        <ZuordnungAendernDialog
          siteId={site.id}
          component={repin}
          entities={data.entities}
          localSetup={data.localSetup}
          sources={sources}
          onClose={() => setRepin(null)}
          onSaved={() => {
            setRepin(null);
            setData(null);
            setReloadKey((key) => key + 1);
          }}
        />
      )}
      {remove && data && (
        <KomponenteLoeschenDialog
          siteId={site.id}
          component={remove}
          entities={data.entities}
          localSetup={data.localSetup}
          onClose={() => setRemove(null)}
          onDeleted={() => {
            setRemove(null);
            setData(null);
            setReloadKey((key) => key + 1);
          }}
        />
      )}
      {/* GE-2: „Zuständige Box wechseln" an der Anbindung - der Dialog der Box-Seite, kein zweiter. */}
      {wechselQuelle && (
        <DatenquelleWechselDialog
          quelle={wechselQuelle}
          devices={devices ?? []}
          onClose={() => setWechselQuelle(null)}
          onChanged={(neu) => {
            setDatenquellen((alt) => alt?.map((q) => (q.id === neu.id ? neu : q)) ?? [neu]);
            setWechselQuelle(neu);
          }}
        />
      )}
      {/* Die zwei BESTEHENDEN Dialoge der Steuerung - kein neuer Weg, nur ein
          weiterer Wirt. */}
      <HandeingriffDialog
        folgen={handFolgen}
        busy={aktionBusy}
        withDuration={hand !== 'resume'}
        dauerKey={handDauer}
        onDauer={setHandDauer}
        onConfirm={(m) => void handBestaetigen(m)}
        onCancel={() => !aktionBusy && setHand(null)}
      />
      <ConsumerOverrideDialog
        action={eingriff?.aktion ?? null}
        consumerName={eingriff?.consumer.name ?? ''}
        effectivePowerKw={eingriff?.consumer.ratedPowerKw ?? null}
        busy={aktionBusy}
        onConfirm={(m) => void eingriffBestaetigen(m)}
        onCancel={() => !aktionBusy && setEingriff(null)}
      />
    </div>
  );
}

/** Symbol und Farbe im Kopf - aus der Energiefluss-Familie. */
function kopfSymbol(g: Gesicht): KernSymbol {
  if (g.ioModul) return { icon: 'sliders', farbe: 'io' };
  if (g.eigenbau) return { icon: 'code', farbe: 'neutral' };
  switch (g.gattung) {
    case 'wechselrichter-speicher':
      return { icon: 'battery-charging', farbe: 'batt' };
    case 'wechselrichter':
    case 'pv-melder':
      return { icon: 'sun', farbe: 'pv' };
    case 'zaehler':
      return { icon: 'activity', farbe: 'grid' };
    case 'verbraucher':
      return { icon: 'zap', farbe: 'load' };
    case 'ladepunkt':
      return { icon: 'zap', farbe: 'ev' };
    default:
      return { icon: 'cpu', farbe: 'neutral' };
  }
}

/**
 * Der Baustein „Heute" - oder null, wenn dieses Gerät keine Hauptgröße hat
 * oder ihr Abruf ausgefallen ist (dann fällt er still weg).
 */
function heuteBaustein(
  siteId: string,
  g: Gesicht | null,
  view: GeraetSeiteView,
  setAusfall: (v: boolean) => void,
  ausfall: boolean,
  profil: readonly ProfilKanal[] = [],
): BausteinInhalt | null {
  if (!g || ausfall) return null;
  const kanal = heuteKanal(g, view.komponenten, g.held.werte.massgeblich, profil);
  if (!kanal) return null;
  return {
    titel: `Heute · ${kanal.titel}`,
    kopfRechts: (
      <a href={verlaufHash(siteId, { entityId: kanal.entityId, channel: kanal.channel }, 'day')}>
        Verlauf <Icon name="chevron-right" size={14} />
      </a>
    ),
    inhalt: <GeraetHeute siteId={siteId} kanal={kanal} onAusfall={setAusfall} />,
  };
}

function Block({
  titel,
  icon,
  children,
}: {
  titel: string;
  icon: IconName;
  children: React.ReactNode;
}) {
  return (
    <section className="vp-rahmen-block">
      <h3><Icon name={icon} size={14} />{titel}</h3>
      {children}
    </section>
  );
}


/** Die Namen der Regeln, die eine Komponente dieses Geräts anfassen. */
function regelNamenOf(
  strategies: Record<string, EntityStrategy[]> | null,
  komponenten: PlantComponent[],
): string[] {
  if (!strategies) return [];
  const out = new Set<string>();
  for (const c of komponenten) {
    for (const st of strategies[c.entityId] ?? []) {
      if (st.flowName?.trim()) out.add(st.flowName.trim());
    }
  }
  return Array.from(out);
}

/**
 * „Grenzen dieses Geräts" (Gattung B/B', Konzept §4.2 Punkt 4).
 *
 * <p>Die Zeile, die einen Register-Schreibvorgang MOTIVIERT (die Grenze IM
 * Gerät gegen die hinterlegte), steht damit direkt über dem Werkzeug. Sie wird
 * WÖRTLICH durchgereicht (`deviceLimitLine`) - der Satz entsteht an genau einer
 * Stelle und lastet dem Gerät nie unsere eigene Kappe an.
 */
function grenzenZeilen(
  view: GeraetSeiteView | null,
  cu: CurtailmentStatus | null,
  entities: SiteEntity[] | null,
): Zeile[] {
  if (!view) return [];
  const out: Zeile[] = [];
  const limit = cu?.deviceExportLimit;
  if (limit) {
    out.push({
      label: 'Einspeisegrenze im Gerät',
      wert: fmtNum(limit.limitKw, 'kW'),
      detail: [limit.register ? `Register ${limit.register}` : null,
        limit.readAt ? `zuletzt gelesen ${new Date(limit.readAt)
          .toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : null]
        .filter(Boolean).join(' · ') || null,
      mono: true,
    });
  }
  const abweichung = deviceLimitLine(cu);
  if (abweichung) out.push({ label: 'Hinterlegte Grenze', wert: abweichung, ton: 'warn' });
  // ⚠ Je ENTITÄT höchstens einmal: die PV-ASPEKT-Zeile eines Hybriden teilt
  // sich ihre Entität mit dem Speicher, ihre Grenzen stünden sonst zweimal
  // untereinander (im Browser aufgefallen).
  const gesehen = new Set<string>();
  for (const c of view.komponenten) {
    if (gesehen.has(c.entityId)) continue;
    gesehen.add(c.entityId);
    // ⚠ Die Guard-Grenzen wohnen an der ENTITÄT (die Komponenten-Zeile trägt
    // sie nicht) - sie werden gelesen, nie aus einem Messwert geschlossen.
    const g = (entities ?? []).find((e) => e.id === c.entityId)?.guards?.limits as
      Record<string, unknown> | undefined;
    if (!g) continue;
    const band = [g.max_charge_kw, g.max_discharge_kw]
      .map((v) => (typeof v === 'number' && Number.isFinite(v) ? fmtNum(v, 'kW') : null));
    if (band[0] || band[1]) {
      out.push({
        label: `Leistungsband ${c.label}`,
        wert: `${band[0] ?? NO_DATA} laden · ${band[1] ?? NO_DATA} abgeben`,
      });
    }
    const soc = [g.soc_min_pct, g.soc_max_pct]
      .map((v) => (typeof v === 'number' && Number.isFinite(v) ? `${v} %` : null));
    if (soc[0] || soc[1]) {
      out.push({
        label: `Ladestand-Fenster ${c.label}`,
        wert: `${soc[0] ?? NO_DATA} bis ${soc[1] ?? NO_DATA}`,
      });
    }
    const rated = g.max_consumption_kw ?? g.max_generation_kw;
    if (typeof rated === 'number' && Number.isFinite(rated)) {
      out.push({ label: `Nennleistung ${c.label}`, wert: fmtNum(rated, 'kW') });
    }
  }
  if (out.length === 0) {
    out.push({
      label: 'Grenzen',
      wert: 'Für dieses Gerät sind keine Grenzen hinterlegt.',
      ton: 'off',
    });
  }
  return out;
}

/**
 * „Einspeise-Begrenzung" AUS SICHT DIESES GERÄTS (Gattung C, Konzept §4.3).
 *
 * <p>Erst die Einheiten-Liste des Herzschlags (Geräteseiten Stufe 1) macht die
 * Aussage möglich; ohne sie steht dort die ehrliche anlagenweite Zahl - nie ein
 * geratener Name.
 */
function einspeiseSektion(
  cu: CurtailmentStatus | null,
  geraetId: string | null,
  now: number,
  eigeneNetzMessung: number | null,
): Zeile[] {
  const eigen = abregelungDiesesGeraets(cu, geraetId ?? '', eigeneNetzMessung);
  if (!eigen) {
    return [{
      label: 'Einspeise-Begrenzung',
      wert: 'Für dieses Gerät meldet Ihre Box keine Begrenzung.',
      ton: 'off',
    }];
  }
  const out: Zeile[] = [{ label: 'Dieses Gerät', wert: eigen.satz, ton: eigen.ton }];
  // ⚠ Der Wächter-Satz entsteht an GENAU EINER Stelle (`exportGuardView`) und
  // wird durchgereicht - zwei Formulierungen wären zwei Urteile.
  const guard = exportGuardView(cu, new Date(now));
  if (guard) {
    out.push({
      label: 'Am Netzanschluss',
      wert: guard.line,
      detail: guard.agoNote || null,
      ton: guard.tone,
    });
  }
  return out;
}

/**
 * „Ausfall-Schutz" einer Ladesäule (Gattung F, Konzept §4.6 Punkt 3).
 *
 * ⚠ Es wird NICHTS neu formuliert: die drei Schritte sind die bestehende
 * `ladepunkte.ausfallSchutz` - dieselbe Ableitung, die die Ladepark-Kapsel
 * rendert. Zwei Formulierungen über denselben Schutz wären zwei Zusagen.
 */
function ausfallschutzZeilen(charging: SiteCharging | null): Zeile[] {
  return ausfallSchutz(charging?.budget ?? null).map((satz, i) => ({
    label: `Schritt ${i + 1}`,
    wert: satz,
  }));
}

/** „Diese Säule im Ladepark" (Gattung F, Konzept §4.6 Punkt 5). */
function ladeparkZeilen(charging: SiteCharging | null, geraetId: string | null): Zeile[] {
  const id = chargePointIdOf(geraetId);
  const c = id ? (charging?.chargers ?? []).find((x) => x.chargePointId === id) : undefined;
  if (!c) return [];
  const out: Zeile[] = [{
    label: 'Vorrang',
    wert: c.priority ? 'hat Vorrang vor den anderen Säulen' : 'kein Vorrang',
  }];
  const budget = charging?.budget;
  if (budget) {
    if (typeof budget.gridLimitKw === 'number') {
      out.push({ label: 'Anschlussgrenze', wert: fmtNum(budget.gridLimitKw, 'kW') });
    }
    if (budget.budgetNote?.trim()) {
      out.push({ label: 'Verteilung', wert: budget.budgetNote.trim() });
    }
  }
  return out;
}

/**
 * D · Gelesene Register (Anlagen-Zentrale Stufe 1, Konzept §7.3).
 *
 * <p>Sie zeigt, was die Box von DIESEM Gerät liest - roh und dekodiert, jeder
 * Wert mit seiner Frische. **Die Zeilen entstehen aus dem BESTAND** (Journal,
 * Einspeisegrenze, laufende Messungen); jede Ehrlichkeitsregel steckt in der
 * reinen `geraetRegister.ts`, hier wird nur gerendert.
 */
function GeleseneRegisterTabelle({
  art,
  exportLimit,
  writes,
  source,
  familie,
  knowledge,
  entityIds,
  abruf,
  bruecken,
  onBeobachten,
  now,
}: {
  art: string;
  exportLimit: DeviceExportLimit | null;
  writes: RegisterWriteEvent[] | null;
  source: SiteSource | null;
  familie: string | null;
  knowledge: RegisterKnowledgeFamily[] | null;
  entityIds: string[];
  /** Die auf ABRUF gelesenen Zeilen dieser Sitzung - sie werden nie gespeichert. */
  abruf: RegisterZeile[];
  /**
   * Die BRÜCKE je gelesener Zeile: `null` heißt „aus dieser Lesung lässt sich
   * keine Beobachtung anlegen" (eine Spule), und der Grund steht dann dort -
   * ein Knopf, der nichts bewirken kann, wird nicht angeboten.
   */
  bruecken?: Record<string, BrueckeVorschlag | null>;
  onBeobachten?: (vorschlag: BrueckeVorschlag) => void;
  now: number;
}) {
  const sicht = registerSicht({
    art,
    exportLimit,
    // Dieselbe Grenze wie beim Kommando-Verlauf: die Box hat jeden Vorgang,
    // ein Gerät dahinter nur die seiner Komponenten.
    writes: geraeteVerlauf(writes ?? [], { box: false, entityIds }),
    source,
    familie,
    knowledge,
    now,
  });
  // Auf Abruf Gelesenes führt: es ist die frischeste Auskunft der Seite.
  const zeilen = [...abruf, ...sicht.zeilen];
  return (
    <>
      {zeilen.length > 0 && (
        <table className="vp-table responsive vp-geraet-register">
          <thead>
            <tr>
              <th>Bedeutung</th>
              <th>Wert</th>
              <th>Zuletzt gelesen</th>
              <th>Herkunft</th>
            </tr>
          </thead>
          <tbody>
            {zeilen.map((z) => (
              <tr key={z.key}>
                <td data-label="Bedeutung">
                  <span className="vp-register-name">{z.bedeutung}</span>
                  {/* Die Warnklasse trägt ihr WORT, nie nur eine Farbe. */}
                  {klasseWort(z.klasse) && (
                    <span className={`vp-regklasse is-${klasseTon(z.klasse)}`}>
                      {klasseWort(z.klasse)}
                    </span>
                  )}
                  <span className="vp-register-address vp-mono">
                    {z.register ? `Register ${z.register}` : 'Adresse nicht bekannt'}
                  </span>
                </td>
                <td data-label="Wert">
                  <strong className="vp-register-value">{z.dekodiert}</strong>
                  {z.roh !== NO_DATA && (
                    <span className="vp-register-raw">Rohwert {z.roh}</span>
                  )}
                </td>
                <td data-label="Zuletzt gelesen">{z.gelesen}</td>
                <td data-label="Herkunft">
                  {QUELLE_WORT[z.quelle]}
                  {/* Die Brücke: lesen, gut finden, behalten (§7.2 Teil 3). */}
                  {bruecken && z.key in bruecken && (
                    bruecken[z.key] ? (
                      <Recht aktion="mess_selektion.bearbeiten"><button
                        type="button"
                        className="vp-geraet-btn vp-beob-bruecke"
                        data-testid={`beob-bruecke-${z.key}`}
                        onClick={() => onBeobachten?.(bruecken[z.key]!)}
                      >
                        <Icon name="plus" size={12} /> {BRUECKE_LABEL}
                      </button></Recht>
                    ) : (
                      <span className="vp-muted vp-text-sm">{BRUECKE_NICHT_MOEGLICH}</span>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {zeilen.length === 0 && sicht.leer && <p className="vp-note">{sicht.leer}</p>}
      {sicht.hinweis && <p className="vp-note">{sicht.hinweis}</p>}
    </>
  );
}

/**
 * E · Register schreiben (Anlagen-Zentrale Stufe 1, Konzept §7.5).
 *
 * <p>Sie hostet DENSELBEN `RegisterWriteDrawer` wie die Zentrale und die
 * Plattform-Geräteseite - **es entsteht keine zweite Strecke**, nur ein
 * dritter Wirt mit VORGEWÄHLTEM Ziel. Jede Regel aus `vp-reg-schreib-konzept-p8`
 * gilt wörtlich weiter: Zwei-Schritt-Strecke, Vorschau nie journalisiert,
 * Notiz-Pflicht, Verantwortungs-Satz in der Rückfrage, Cloud-Not-Aus.
 *
 * <p><b>Ein Knopf, der strukturell nichts bewirken kann, wird nicht
 * angeboten</b> - dort steht der Grund des Servers (die `applyView`-Regel).
 */
function RegisterSektion({
  siteId,
  boxDeviceId,
  geraetName,
  art,
  entityIds,
  targets,
  zugang,
  offen,
  setOffen,
  exportLimit,
  writes,
  source,
  familie,
  knowledge,
  onBeobachten,
  now,
}: {
  siteId: string;
  boxDeviceId: string | null;
  geraetName: string;
  /** Die Gattung entscheidet, welche Register die Tabelle erklären kann. */
  art: GeraetArt;
  entityIds: string[];
  targets: RegisterWriteTarget[] | null;
  /**
   * Der Register-Zugang DIESES Geräts - gerechnet EINMAL im Wirt, damit die
   * Aktionszeile über dem Verlauf und der Knopf hier nicht auseinanderlaufen.
   */
  zugang: GeraetRegisterZugang;
  /** Der Einschub wohnt im Wirt: er hat ZWEI Auslöser (Zeile + Knopf). */
  offen: boolean;
  setOffen: (offen: boolean) => void;
  exportLimit: DeviceExportLimit | null;
  writes: RegisterWriteEvent[] | null;
  source: SiteSource | null;
  familie: string | null;
  knowledge: RegisterKnowledgeFamily[] | null;
  /** Die Brücke nach Teil 1 - der Wirt reicht den Vorschlag weiter. */
  onBeobachten?: (vorschlag: BrueckeVorschlag) => void;
  now: number;
}) {
  const [leseAdresse, setLeseAdresse] = useState('');
  const [leseArt, setLeseArt] = useState<'holding' | 'coil'>('holding');
  const [liest, setLiest] = useState(false);
  const [leseFehler, setLeseFehler] = useState<string | null>(null);
  const [abruf, setAbruf] = useState<RegisterZeile[]>([]);
  /**
   * Je gelesener Zeile ihr Beobachtungs-Vorschlag. Er entsteht AM LESEN, wo
   * Adresse, Registerart und das gelesene Paar vorliegen - aus der fertigen
   * Tabellen-Zeile ließe er sich nicht mehr rekonstruieren, ohne zu raten.
   */
  const [bruecken, setBruecken] = useState<Record<string, BrueckeVorschlag | null>>({});
  const verlaufFilter = useMemo(
    () => (rows: RegisterWriteEvent[]) => geraeteVerlauf(rows, { box: false, entityIds }),
    [entityIds.join('|')],
  );

  const ziel = (targets ?? []).find((t) => zielKey(t) === zugang.vorwahl) ?? null;

  /**
   * „Register jetzt lesen" - die VORSCHAU-Route, Schritt 1 der bekannten
   * Zwei-Schritt-Strecke (Konzept `vp-anlagen-zentrale-konzept-h6` §7.3).
   *
   * ⚠ Sie schreibt NICHTS und wird NICHT journalisiert (die Vorschau-Regel).
   * Die Zeile lebt deshalb nur in dieser Sitzung - ein Neuladen räumt sie ab,
   * und genau das sagt die Fläche auch.
   */
  async function jetztLesen() {
    const adresse = leseAdresse.trim();
    if (!adresse || !boxDeviceId || !ziel) return;
    setLiest(true);
    setLeseFehler(null);
    try {
      const out = await api.registerWritePreview(siteId, {
        ...zielInput(ziel),
        deviceId: boxDeviceId,
        address: adresse,
        registerKind: leseArt,
      });
      const sicht = vorschau(out);
      if (!sicht.gelesen) {
        setLeseFehler(abrufFehler(out));
        return;
      }
      const zeile = abrufZeile(adresse, out, new Date());
      setBruecken((bisher) => ({
        ...bisher,
        [zeile.key]: brueckeAusLesung({
          adresse,
          art: leseArt,
          registerLabel: out.registerLabel,
          scaleUnit: out.scaleUnit,
          beforeRaw: out.beforeRaw,
          beforeScaled: out.beforeScaled,
        }),
      }));
      setAbruf((bisher) => [
        zeile,
        // Dieselbe Adresse zweimal zu lesen ersetzt die Zeile, statt sie zu
        // verdoppeln - zwei Stände desselben Registers wären zwei Wahrheiten.
        ...bisher.filter((z) => z.key !== `abruf:${adresse.toLowerCase()}`),
      ]);
      setLeseFehler(null);
    } catch (e) {
      setLeseFehler(e instanceof ApiError ? e.message : LESE_FEHLGESCHLAGEN);
    } finally {
      setLiest(false);
    }
  }

  return (
    <>
      <section className="vp-rahmen-block vp-register-values" aria-labelledby="vp-register-values-title">
        <h3 id="vp-register-values-title"><Icon name="activity" size={14} />Zuletzt bekannte Werte</h3>
        <p className="vp-register-block-intro">
          Der letzte Wert, den VoltPilot von diesem Gerät erhalten hat.
        </p>
        <GeleseneRegisterTabelle
          art={art}
          exportLimit={exportLimit}
          writes={writes}
          source={source}
          familie={familie}
          knowledge={knowledge}
          entityIds={entityIds}
          abruf={abruf}
          bruecken={bruecken}
          onBeobachten={onBeobachten}
          now={now}
        />
      </section>

      <section className="vp-rahmen-block vp-register-tools" aria-labelledby="vp-register-tools-title">
        <h3 id="vp-register-tools-title"><Icon name="settings" size={14} />Register direkt prüfen</h3>
        <p className="vp-register-block-intro">{EXPERTE_INTRO}</p>
        {zugang.moeglich && (
          <form className="vp-geraet-lesen" onSubmit={(event) => {
            event.preventDefault();
            void jetztLesen();
          }}>
            <label>
              <span>Registeradresse</span>
              <input
                value={leseAdresse}
                onChange={(e) => setLeseAdresse(e.target.value)}
                placeholder="z. B. 0x00E7"
                inputMode="text"
                aria-label="Adresse des Registers, das jetzt gelesen wird"
              />
            </label>
            <VpPicker
              className="vp-geraet-lesen-art"
              label="Registertyp"
              ariaLabel="Registerart"
              options={[
                { value: 'holding', label: 'Holding-Register' },
                { value: 'coil', label: 'Spule' },
              ]}
              value={leseArt}
              onChange={(v) => setLeseArt(v as 'holding' | 'coil')}
            />
            <button
              type="submit"
              className="vp-geraet-btn"
              disabled={liest || !leseAdresse.trim()}
              data-testid="geraet-regread"
            >
              <Icon name="search" size={13} /> {liest ? LESE_LAEUFT : 'Register lesen'}
            </button>
            {liest && <p className="vp-note">{LESE_DAUER_HINWEIS}</p>}
            {leseFehler && <p className="vp-alert vp-alert-warn" role="alert">{leseFehler}</p>}
            {abruf.length > 0 && <p className="vp-note">{ABRUF_HINWEIS}</p>}
          </form>
        )}
        <div className="vp-register-write-action">
          <div>
            <strong>Register schreiben</strong>
            <p>Mit Vorschau, einmaliger Ausführung und dauerhaftem Protokoll.</p>
          </div>
          {zugang.moeglich ? (
            <Recht aktion="register.schreiben"><button
              type="button"
              className="vp-geraet-btn"
              onClick={() => setOffen(true)}
              data-testid="geraet-regwrite"
            >
              <Icon name="pencil" size={13} /> Schreiben vorbereiten
            </button></Recht>
          ) : (
            <p className="vp-muted vp-text-sm" data-testid="geraet-regwrite-grund">
              {zugang.grund ?? 'Die Ziele dieses Geräts werden geladen …'}
              {/* Ein Grund, der einen WEG nennt, führt auch hin - ein benannter
                  Weg ohne Klick wäre eine Aufgabe ohne Ort (§7). */}
              {zugang.weg === 'anlagen-modell' && (
                <>
                  {' '}
                  <a href={hashForRoute(anlageRoute(siteId, 'modell'))}>Zum {AUFBAU_REITER} →</a>
                </>
              )}
            </p>
          )}
        </div>
      </section>
      {offen && boxDeviceId && (
        <RegisterWriteDrawer
          open
          siteId={siteId}
          deviceId={boxDeviceId}
          geraetName={geraetName}
          vorwahl={zugang.vorwahl}
          verlaufFilter={verlaufFilter}
          onClose={() => setOffen(false)}
        />
      )}
    </>
  );
}


/** Die Label/Wert-Liste einer Sektion. Am Telefon stapeln die zwei Spalten. */
function ZeilenListe({ zeilen }: { zeilen: Zeile[] }) {
  if (zeilen.length === 0) return null;
  return (
    <dl className="vp-geraet-kv">
      {zeilen.map((z) => (
        <div key={z.label} className={z.ton ? `is-${z.ton}` : undefined}>
          <dt>{z.label}</dt>
          <dd>
            <span className={z.mono ? 'vp-mono' : undefined}>{z.wert}</span>
            {z.detail && <small>{z.detail}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

