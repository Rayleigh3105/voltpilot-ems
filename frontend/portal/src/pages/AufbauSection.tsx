import { useBoxSoftware } from '../boxweg/boxSoftware';
import { Recht } from '../components/Recht';
import { lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import { Modal } from '../../designsystem/components/shell/Modal';
import {
  type ComponentTemplate,
  type Device,
  type Einspeiseverguetung,
  type EntityStrategy,
  type Overview,
  type Site,
  type SiteComponents,
  type SiteComponentTemplate,
  type SiteEntities,
  type SiteEntity,
  type SiteSource,
  type SiteTopology,
  type StandorteAmStichtag,
  type UemsDatenquelle,
  type UemsGeraet,
} from '../api';
import { api } from '../apiVoll';
import {
  CONTROL_BADGE,
  komponentenSteuerZiel,
  componentActions,
  ioBindungenAus,
  plantModel,
  reconnectCandidates,
  wiederVerbindenAusSuche,
  type ComponentHealth,
  type PlantComponent,
} from '../komponenten';
import { showTechnicalLayer, useRollen, type AdoptableSource } from '../rollen';
import { fuehrendeBoxOf, boxRefOf } from '../geraetSeite';
import { ablehnungenAus, ablehnungSatz, BOX_LIEST_NICHT, zentraleListe, zentraleSatz, type GeraeteKarte } from '../zentraleListe';
import {
  aufbauBaum,
  type AufbauAnlage,
  type AufbauBox,
  type AufbauGeraet,
} from '../aufbauBaum';
import {
  LEERER_FILTER,
  aufbauZahlen,
  filterOptionen,
  tabellenZeilen,
  type AufbauFilter,
} from '../aufbauTabelle';
import { AufbauTabelle } from '../components/AufbauTabelle';
import { AufbauSymbol } from '../components/AufbauSymbol';
import type { SiteCharging } from '../ladepunkte';
import { ZuordnenDialog } from '../components/ZuordnenDialog';
import { darfSteuern, paketFlaechen } from '../ebenenNav';
import { usePaket } from '../paketKontext';
import { SchaltFreigabeDrawer } from '../components/SchaltFreigabeDrawer';
import { freigabeZustand } from '../schaltFreigabe';
import { REGEL_BRUECKE_LABEL, bietetRegelBruecke, regelBrueckeHash } from '../selbstbauBruecke';
import { UmbenennenDialog } from '../components/UmbenennenDialog';
import { KomponenteLoeschenDialog, ZuordnungAendernDialog } from '../components/ZuordnungAendern';
import { GeraetGefahrenzone } from '../components/GeraetGefahrenzone';
import { batterieAbmeldenFolgen } from '../geraetLoeschen';
import { ConsumerOverrideDialog } from '../components/ConsumerOverrideDialog';
import { consumersApi } from '../consumers/consumersApi';
import type { Consumer } from '../consumers/types';
import { sofortAktionen, SOFORT_LABEL, type SofortAktion } from '../consumers/fulfillment';
import { InfoTip } from '../components/InfoTip';
import { ErrorState, TextSkeleton } from '../components/States';
import { fmtNum } from '../format';
import { NO_DATA } from '../nodata';
import { BEFEHLE_LABEL } from '../befehle';
import { SPEICHER_BLATT_LABEL, SPEICHER_KACHEL } from '../geraetGesicht';
import { abschnittHash } from '../geraetRahmen';
import {
  aufbauHash,
  befehleHash,
  komponenteHash,
  geraetBearbeitenHash,
  geraetKomponenteBearbeitenHash,
  hashForRoute,
  komponenteBearbeitenHash,
  modellBearbeitenKomponente,
  ohneAufbauNeu,
  ohneModellBearbeiten,
  parseAufbauAn,
  parseAufbauRef,
  parseAufbauNeu,
  parseAufbauSuche,
  parseKomponente,
  standortMessstellenRoute,
  type AufbauNeu,
} from '../nav';
import { abschlussTitel, type TypId } from '../anlegenFlow';
import { gatewayAnhaengen, gatewayAnhaengenSatz, gatewayVorbelegung } from '../gatewaySeite';
import { katalogFunde, type KatalogWahl, type KatalogWeg } from '../geraeteKatalog';
import { GeraeteKatalog } from '../components/GeraeteKatalog';
import {
  AdoptDrawer,
  EntityDrawer,
  RegistryDrift,
  RollenZuordnung,
  TechnischeZeile,
  type DrawerState,
} from '../components/TechnischeKarten';
import { entitiesApi, type EntityTypeDef } from '../entitiesApi';
import { AnlegenFlowLazy as AnlegenFlow, ladeAnlegenFlow } from '../components/AnlegenFlowLazy';
import { useImLeerlaufLaden } from '../verlaufVorladen';
import { GeraetesucheDialog, type GeraetesucheBehalten, type GeraetesucheUebernahme } from '../components/GeraetesucheDialog';
import { HeizstabAnlegen } from '../components/HeizstabAnlegen';
import { geraetesucheBezug } from '../geraetesucheHerkunft';
import type { GeraetesucheFund } from '../geraetesuche';
import { vorbelegung } from '../geraetesucheAnsicht';
import { felder, istProfilGeraet, vergleichAus, VERGLEICH_NEIN_SATZ } from '../komponentenAssistent';
import { AddDeviceDrawer, DeviceDetailDrawer } from '../components/DeviceDrawers';
import { AnlageAnlegenDrawerLazy } from '../components/AnlageAnlegenDrawerLazy';
import { StandortDialog } from '../components/StandortDialog';
import { LazyBoundary } from '../components/Lazy';
import { SteuernAssistentLazy } from '../components/SteuernAssistentLazy';
import { nurMessenKey } from '../steuerung/neu';
import { replaceCurrentNavigation } from '../navigationBlocker';
import { useMessenEinstieg } from '../messenEinstieg';
import { browserSpeicher, entwurfLesen, messenEinstieg } from '../messenAssistent';
import { ablehnungText, ohneMesswertHinweis, verwaltungsHinweis } from '../komponentenAssistent';
import { aufbauSchritte, type AufbauSchritteView } from '../aufbauSchritte';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { useAnlagensteuerung } from '../useAnlagensteuerung';
import { LIST_POLL_MS } from '../pollCadence';
import type { AusstattungStand } from '../ausstattungFlaechen';
import '../components/Aufbau.css';
// Die Assistenten-Stile (`vp-assist-*`) brauchen auch Flächen dieser Seite selbst; bis zum Nachladen des
// Geräte-Assistenten (`AnlegenFlowLazy`) kamen sie nur nebenbei mit ihm. Wächter: `src/seitenBuendel.test.ts`.
import '../components/KomponenteAssistent.css';

/** UEMS EZ-15: der Anlege-Schritt „Steuerung verbinden“ - nachgeladen, erst wenn ihn jemand im Katalog wählt. */
const AnlagensteuerungAssistent = lazy(() =>
  import('../components/AnlagensteuerungAssistent').then((m) => ({ default: m.AnlagensteuerungAssistent })),
);

/**
 * Der Reiter **„Aufbau"** (Konzept „Anlage – neu gedacht", Entscheide E1–E6 = A
 * vom 25.09.2026): EIN Baum Standort → Anlagen → VoltPilot-Boxen → Geräte statt
 * der zwei Sichten Anlagenbild + Liste.
 *
 * - **Zahlen statt Sätze.** Jede Zeile trägt Name, Zustandspunkt und ihre Werte
 *   als kurze Chips; Erklärungen stehen erst im Kurzblick.
 * - **E2 · Tippen springt auf die Geräteseite**; nur ein Gerät ohne eigene Seite
 *   öffnet den Kurzblick (zentriertes `Modal`, am Telefon ein Vollbild-Blatt). Die
 *   technische Sicht springt ebenso - keine Zeilenmenüs mehr (Scheibe S2); ihr
 *   Rumpf (Strategien, Rollen & Zuordnung, Entfernen) bleibt nur für Geräte ohne
 *   eigene Seite im Kurzblick, sonst steht er im „⋯"-Menü der jeweiligen Geräteseite.
 * - **E3 · Alle Ebenen, immer.** Auch mit einer Anlage und einer Box steht der
 *   Baum gleich da - die Struktur ändert sich nicht, sobald eine zweite Box kommt.
 * - **Hinzufügen beginnt im Gerätekatalog** (Konzept „Aufbau und
 *   Gerätekatalog", Runde 2): Suche nach Marke oder Modell, die Arten als
 *   Filter, was die Box meldet obenan. Nach der Wahl öffnet die Einrichten-Seite
 *   (`AnlegenFlow`); VoltPilot-Box und Anlage stehen im Menü neben „Gerät
 *   hinzufügen". Was die Box selbst meldet, steht gestrichelt in der Tabelle.
 *
 * Die Daten sind dieselben wie vorher (`plantModel` → `zentraleListe`); die
 * Anordnung im Baum ist die reine Ableitung `aufbauBaum.ts`. Diese Datei rendert
 * nur. Die technische Sicht (Installateur) steht - wie vorher - ausschließlich
 * hinter dem EINEN Tor `showTechnicalLayer()`.
 */
export function AufbauSection({
  site,
  sites,
  devices,
  devicesFetchedAt = null,
  onReload,
  standortSicht = null,
  ausstattung = null,
  aufAnlageSeite = false,
  mehrfachGesperrt: mehrfachGesperrtProp,
}: {
  site: Site;
  /** Alle Anlagen des Kunden - für neue Anlagen am Standort. */
  sites?: Site[];
  /** Die Boxen der Schale (alle Anlagen), mit ihrer Anlage. */
  devices?: Device[];
  /** Bezugszeit der Boxenliste - die Box altert dagegen, nie gegen eine Wanduhr. */
  devicesFetchedAt?: number | null;
  /** Nach „Box hinzufügen"/„Anlage anlegen": die Schale lädt neu (optional mit Auswahl). */
  onReload?: (selectSiteId?: string) => void;
  /**
   * Review 2 zu PR #2067, Punkt 4 (§6.2): auf der echten Anlage-Seite (`AnlagenPage.tsx`,
   * `sub==='modell'`) steht "Hinzufügen" schon im Kopf - die Werkzeugleiste der Tabelle
   * (Zähler, zweiter "Gerät hinzufügen"-Knopf, "Geräte suchen") entfällt dort ganz; das Suchfeld
   * erscheint erst ab neun Geräten. Default `false`, damit bestehende Flächen (Einheitstests,
   * Standort-Aufbau) ihr bisheriges Verhalten unverändert behalten - nur der EINE echte Aufrufer
   * setzt sie.
   */
  aufAnlageSeite?: boolean;
  /**
   * Review 1 zu PR #2074 (B14-Nachbarbefund): auf der echten Anlage-Seite zählt `AnlagenPage.tsx`
   * die Rechte BEIDER Geschwister-Flächen zusammen (Baum hier, Angaben in `TechnikSection`) - EIN
   * langer Satz für die ganze Seite statt je einem pro Fläche. Ohne diese Prop (Standort-Aufbau,
   * Einheitstests) zählt diese Fläche wie bisher für sich allein UND zeigt ihren eigenen Satz.
   */
  mehrfachGesperrt?: boolean;
  /**
   * Der Aufbau im STANDORT (`#/standort/{id}/aufbau`): derselbe Baum, aber „hier“ ist der Standort — die
   * geöffnete Anlage trägt kein „Sie sind hier“, und „Öffnen ›“ an einer anderen bleibt im Standort.
   */
  standortSicht?: { wechselHref: (anlageId: string) => string } | null;
  /**
   * Konzept Anlagenarten P4: die Ausstattung der Anlage (`surface.ausstattung`). Die Aufbau-Schritte und der
   * Einstieg des Gerätekatalogs folgen ihr; ohne sie (Standort-Aufbau, Einheitstests) bleibt alles wie vorher.
   */
  ausstattung?: AusstattungStand;
}) {
  // `useRollen().standort` (aus `RechteStandort.Provider`, App.tsx) ist der STANDORT der Anlage -
  // `site.id` wäre die Anlage selbst und träfe die standortbezogene Zelle „Ei" der Matrix nie
  // (eine Unterstützung ist nie auf eine einzelne Anlage zugewiesen, nur auf ihren Standort).
  const rollenAufbau = useRollen();
  const showTechnical = showTechnicalLayer(rollenAufbau.standort);
  // Review 1 zu PR #2074 (B14-Nachbarbefund, wie AnlageTechnik.tsx `mehrfachGesperrt`): fehlen
  // derselben Person mehrere der Rechte DIESES Baums, sagt eine Stelle oben EINMAL den langen
  // Satz - jeder einzelne `<Recht>`-Hebel im Baum/den Zeilen trägt dann nur noch den kurzen Grund
  // (Prop `kurz`), statt denselben Kundenadministrator x-mal zu nennen.
  const BAUM_RECHTE = [
    'geraet.einrichten', 'standort.verwalten', 'komponente.loeschen',
    'handeingriff.setzen', 'freigabe.erteilen', 'schalttest.durchfuehren', 'betriebsweise.aendern',
  ] as const;
  const mehrfachGesperrt = mehrfachGesperrtProp ?? BAUM_RECHTE.filter((r) => !rollenAufbau.darf(r)).length >= 2;
  const [data, setData] = useState<SiteEntities | null>(null);
  const [dataSiteId, setDataSiteId] = useState<string | null>(null);
  const [topology, setTopology] = useState<SiteTopology | null>(null);
  const [sources, setSources] = useState<SiteSource[] | null>(null);
  const [charging, setCharging] = useState<SiteCharging | null>(null);
  const [components, setComponents] = useState<SiteComponents | null>(null);
  const [componentsDa, setComponentsDa] = useState(false);
  const [consumers, setConsumers] = useState<Consumer[]>([]);
  const [standorte, setStandorte] = useState<StandorteAmStichtag | null>(null);
  // Die Datenquellen der Anlagen im Baum (UEMS AP-06): WAS jede Box liest. Fail-soft — ohne sie fehlen genau
  // diese Zeilen, nie der Baum.
  const [datenquellen, setDatenquellen] = useState<UemsDatenquelle[] | null>(null);
  // Die UEMS-Geräte je Anlage: ihr `data_source_id` ist der einzige Verweis Weg → Gerät (GE-1). Ohne Antwort
  // bleibt die Zuordnung einer Anlage unbekannt (null) — dann steht dort keine Anbindung, nie eine geratene.
  const [uemsGeraete, setUemsGeraete] = useState<Record<string, UemsGeraet[] | null>>({});
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // Aufgaben-Flächen
  const [kurzblickId, setKurzblickId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  // Der Geräte-Assistent kommt nachgeladen (`AnlegenFlowLazy`); wer Geräte einrichten darf, hat ihn nach dem ersten
  // Bild schon im Leerlauf geholt - der Klick auf „Hinzufügen“ wartet dann auf kein Netz.
  useImLeerlaufLaden(() => void ladeAnlegenFlow().catch(() => undefined), rollenAufbau.darf('geraet.einrichten', rollenAufbau.standort));
  const [addBox, setAddBox] = useState<Device | null>(null);
  // GE-5: das Kennzeichen des Gateways, an dem das Gerät hinzukommt (`?neu=geraet&an=DQ-3`); null = kein Weg vorgegeben.
  const [addAn, setAddAn] = useState<string | null>(null);
  const [addTyp, setAddTyp] = useState<TypId | null>(null);
  const [addWallbox, setAddWallbox] = useState<string | null>(null);
  // „Von Hand hinzufügen" an einer unbekannten Adresse der Gerätesuche: nur die IP, derselbe Weg wie sonst.
  const [vonHandAdresse, setVonHandAdresse] = useState<string | null>(null);
  const [vorlage, setVorlage] = useState<SiteComponentTemplate | null>(null);
  // Der Katalog vor jedem Anlegen, das dort gewählte Modell und - nach dem
  // Speichern - der eine Satz, was entstanden ist.
  const [katalogOffen, setKatalogOffen] = useState(false);
  const [start, setStart] = useState<{ template: ComponentTemplate; rolle: 'grid-meter' | null } | null>(null);
  const [anlegenLauf, setAnlegenLauf] = useState(0);
  const [erfolg, setErfolg] = useState<string | null>(null);
  const [boxAnmelden, setBoxAnmelden] = useState(false);
  // Gerätesuche (Konzept „Geräte suchen“, Bericht §2): die Box, an der gesucht wird; `lauf` macht jedes Öffnen frisch.
  // Solange der Anlege-Fluss darüber liegt, bleibt das Modal im Baum (verdeckt) - danach führt der Weg zur Liste zurück.
  const [suche, setSuche] = useState<{ box: Device; suchId: string | null; start: 'suche' | 'verlauf'; lauf: number } | null>(null);
  const [sucheFund, setSucheFund] = useState<
    { art: 'vorlage'; u: GeraetesucheUebernahme } | { art: 'selbst'; fund: GeraetesucheFund; suchId: string | null } | null
  >(null);
  const [uebernommen, setUebernommen] = useState<ReadonlyMap<string, string>>(new Map());
  const [sucheZuletzt, setSucheZuletzt] = useState<{ satz: string; n: number } | null>(null);
  // Heizstab V1: „Alle Ausgänge zusammen“ aus der Gerätesuche - die Heizstab-Einrichtung über der Suche.
  const [heizstabAus, setHeizstabAus] = useState<{ u: GeraetesucheUebernahme; boxId: string } | null>(null);
  // S2-Rest (§6.2 Punkt 4): die Baum-Zeile trägt seit Review keinen „…"-Knopf mehr, der dies öffnete - ein
  // Tipp auf die Box führt jetzt zur Box-Seite. Der Dialog selbst bleibt (`onBoxVerwalten` unten), bis die
  // Box-Seite (S5) einen eigenen Einstieg dafür anbietet.
  const [boxVerwalten, setBoxVerwalten] = useState<string | null>(null);
  const [anlageAnlegen, setAnlageAnlegen] = useState(false);
  const [adresseNachtragen, setAdresseNachtragen] = useState(false);
  const [steuerungVerbinden, setSteuerungVerbinden] = useState(false);
  // S1/E7, letzter Schritt „Steuerung wählen": die eine Frage „Soll VoltPilot Ihren Speicher
  // steuern?" vor dem bestehenden Assistenten „Steuern & Optimieren" (`SteuernAssistentLazy`).
  // „Erst nur messen" ruft denselben Weg wie die Steuerung selbst (`api.setSuggestionState`); die
  // optimistische lokale Fahne hält den Schritt für den Rest dieses Besuchs erledigt, ohne einen
  // weiteren Abruf einzuführen (bewusste Vereinfachung, siehe PR-Text).
  const [steuerungWaehlen, setSteuerungWaehlen] = useState(false);
  const [steuernEinrichten, setSteuernEinrichten] = useState(false);
  const [nurMessenEntschieden, setNurMessenEntschieden] = useState(false);
  const paketSteuert = paketFlaechen(usePaket()).steuerung;
  const [einspeisung, setEinspeisung] = useState<Einspeiseverguetung | null>(null);
  const [assign, setAssign] = useState<AdoptableSource | null>(null);
  const [rename, setRename] = useState<PlantComponent | null>(null);
  const [renameEntry, setRenameEntry] = useState<string | null>(() =>
    modellBearbeitenKomponente(typeof window === 'undefined' ? '' : window.location.hash),
  );
  const [renameError, setRenameError] = useState<string | null>(null);
  /** Das Profil-Gerät, dessen mit „Nein“ beantworteter Vergleich gerade geklärt wird. */
  const [vergleichId, setVergleichId] = useState<string | null>(null);
  const [freigabe, setFreigabe] = useState<PlantComponent | null>(null);
  const [repin, setRepin] = useState<PlantComponent | null>(null);
  // Aus „Geräte suchen“ geöffnet: die Quelle an der Adresse des Fundes ist vorgewählt (nie still gespeichert).
  const [repinVorschlag, setRepinVorschlag] = useState<string | null>(null);
  const [remove, setRemove] = useState<PlantComponent | null>(null);
  // Der geschützte battery-hybrid hat keinen „Komponente löschen“-Weg (E2) - nur „Batterie am
  // Standort abmelden“ (E1, wie auf der Geräteseite). `name` ist der Gerätetitel, nicht das
  // technische Komponenten-Label - er steht in der Rückfrage und ist das Wort zum Bestätigen.
  const [batterieAbmelden, setBatterieAbmelden] = useState<{ component: PlantComponent; name: string } | null>(null);
  const [sofort, setSofort] = useState<{ consumer: Consumer; action: SofortAktion } | null>(null);
  const [sofortBusy, setSofortBusy] = useState(false);

  // Die technische Sicht - nur hinter dem EINEN Tor geholt.
  const [strategies, setStrategies] = useState<Record<string, EntityStrategy[]>>({});
  const [catalog, setCatalog] = useState<EntityTypeDef[] | null>(null);
  const [technikDrawer, setTechnikDrawer] = useState<DrawerState | null>(null);
  const [technikAdopt, setTechnikAdopt] = useState<AdoptableSource | null>(null);

  // Welche Knoten offen sind (Anlage/Box). Vorgabe: die geöffnete Anlage und
  // ihre Boxen offen, Nachbar-Anlagen zu.
  const [zu, setZu] = useState<Record<string, boolean>>({});
  // Suche und Filter der Tabelle, und die Geräte mit aufgeklappten Messwerten (K5).
  const [filter, setFilter] = useState<AufbauFilter>(LEERER_FILTER);
  const [geraetOffen, setGeraetOffen] = useState<ReadonlySet<string>>(() => new Set());
  const [nachbarKarten, setNachbarKarten] = useState<Record<string, GeraeteKarte[] | undefined>>({});
  const nachbarLaeuft = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    setData(null);
    setDataSiteId(null);
    setError(false);
    api.siteEntities(site.id).then(
      (d) => {
        if (!active) return;
        setData(d);
        setDataSiteId(site.id);
      },
      () => active && setError(true),
    );
    // Alles Weitere fail-soft: ohne es fehlt genau seine Angabe, nie der Baum.
    api.topology(site.id).then((t) => active && setTopology(t), () => active && setTopology(null));
    api.siteSources(site.id).then((s) => active && setSources(s), () => active && setSources(null));
    api.siteChargers(site.id).then((c) => active && setCharging(c), () => active && setCharging(null));
    setComponentsDa(false);
    api.siteComponents(site.id).then(
      (c) => { if (active) { setComponents(c); setComponentsDa(true); } },
      () => { if (active) { setComponents(null); setComponentsDa(true); } },
    );
    consumersApi.list(site.id).then((l) => active && setConsumers(l ?? []), () => active && setConsumers([]));
    api.standorte().then((s) => active && setStandorte(s), () => active && setStandorte(null));
    api.overview().then((o) => active && setOverview(o), () => active && setOverview(null));
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  const anlagenIdsDesStandorts = useMemo(() => {
    const st = standorte?.standorte.find((x) => x.anlagen.some((a) => a.id === site.id));
    return (st ? st.anlagen.map((a) => a.id) : [site.id]).join(',');
  }, [standorte, site.id]);
  useEffect(() => {
    let active = true;
    const ids = anlagenIdsDesStandorts.split(',').filter(Boolean);
    Promise.all(ids.map((id) => api.datenquellen(id).then((a) => a.datenquellen, () => [] as UemsDatenquelle[]))).then(
      (listen) => active && setDatenquellen(listen.flat()),
      () => active && setDatenquellen(null),
    );
    Promise.all(ids.map((id) => api.uemsGeraete(id).then((a) => a.geraete, () => null))).then(
      (listen) => active && setUemsGeraete(Object.fromEntries(ids.map((id, i) => [id, listen[i]]))),
      () => active && setUemsGeraete({}),
    );
    return () => {
      active = false;
    };
  }, [anlagenIdsDesStandorts, reloadKey]);

  useEffect(() => {
    if (!showTechnical) return;
    let active = true;
    api.entityStrategies(site.id).then((m) => active && setStrategies(m), () => active && setStrategies({}));
    entitiesApi.typeCatalog().then((c) => active && setCatalog(c.types), () => active && setCatalog(null));
    return () => {
      active = false;
    };
  }, [showTechnical, site.id, reloadKey]);

  // S1: „Einspeisung angeben" braucht den bestehenden Satz nur für den Schritt-Status - derselbe
  // Endpunkt wie die Angabe „Einspeisung" selbst, nur ein neuer Aufrufer, kein neuer Endpunkt.
  useEffect(() => {
    let active = true;
    api.einspeiseverguetung(site.id).then(
      (e) => active && setEinspeisung(e),
      () => active && setEinspeisung(null),
    );
    return () => {
      active = false;
    };
  }, [site.id, reloadKey]);

  // Die Werte altern: Live-Werte, Säulen und Zustandswörter frisch halten,
  // sonst stünde nach zehn Minuten ein alter Wert da, als wäre er aktuell.
  // `/sources` gehört dazu: aus ihm stammen die Werte der Zähler ohne eigene Topologie und das „vor … Sek." jeder
  // Zeile - einmal beim Öffnen geladen, stand dort sonst der Stand des Öffnens neben frischen Topologie-Werten.
  useFreshnessPoll(() => {
    setNow(Date.now());
    // Beide in EINEM Schritt übernehmen: die Zeilen lesen aus beiden, ein Zwischenstand mischte sonst zwei Abrufe.
    void Promise.allSettled([api.topology(site.id), api.siteSources(site.id)]).then(([t, s]) => {
      if (t.status === 'fulfilled') setTopology(t.value);
      if (s.status === 'fulfilled') setSources(s.value);
    });
    api.siteChargers(site.id).then(setCharging, () => {});
    api.overview().then(setOverview, () => {});
  }, LIST_POLL_MS);

  const reload = () => setReloadKey((k) => k + 1);

  const model = useMemo(
    () => (data && dataSiteId === site.id ? plantModel(data.entities, topology, data.localSetup, sources, ioBindungenAus(consumers)) : null),
    [data, dataSiteId, site.id, topology, sources, consumers],
  );

  const eigeneBoxen = useMemo(() => (devices ?? []).filter((d) => d.siteId === site.id), [devices, site.id]);
  const softwareJeBox = useBoxSoftware(eigeneBoxen);
  const boxRef = useMemo(() => boxRefOf(devices, site.id), [devices, site.id]);

  // S1/E7/D5: EINE Ableitung für Satz, Schritte-Liste, Platzhalter-Zeile, Aufmerksamkeits-Zähler
  // UND Anlagenkopf - nie verschiedene Sätze/Zustände zur selben Lage (Befund B1/B2). `held` ohne
  // je angewandte Fassung ist auch die ERSTE Antwort einer frisch verbundenen Box, bevor das
  // Portal je einen Stand angewandt hat.
  const everApplied = components?.appliedAt != null;

  const karten = useMemo(
    () =>
      model
        ? zentraleListe({
            siteId: site.id,
            model,
            devices: eigeneBoxen,
            devicesFetchedAt,
            boxRef,
            localSetup: data?.localSetup ?? null,
            sources,
            charging,
            abgelehnt: ablehnungenAus(components),
            everApplied,
            now,
          })
        : null,
    [model, site.id, eigeneBoxen, devicesFetchedAt, boxRef, data, sources, charging, components, everApplied, now],
  );

  // GE-3: die Erzeugungseinheiten jeder Anlagensteuerung stehen als Geräte unter ihr — mit Ist und Zustand aus den
  // jüngsten Werten der Steuerung (Takt wie die Geräteseite). Fail-soft: ohne Antwort stehen keine Einheiten da.
  const steuerungen = useAnlagensteuerung(site.id, true, false);
  const anlagensteuerungen = useMemo(
    () => ({ [site.id]: { liste: steuerungen.liste, werte: steuerungen.werte } }),
    [site.id, steuerungen.liste, steuerungen.werte],
  );

  const baum = useMemo(
    () =>
      aufbauBaum({
        siteId: site.id,
        siteName: site.name,
        standorte,
        devices: devices ?? [],
        devicesFetchedAt,
        karten,
        localSetup: data?.localSetup ?? null,
        charging,
        registryBoxId: data?.registry?.deviceId ?? null,
        overview: overview?.sites ?? null,
        nachbarKarten,
        datenquellen,
        uemsGeraete,
        anlagensteuerungen,
        profil: site.profil ?? null,
        everApplied,
        now,
      }),
    [site.id, site.name, standorte, devices, devicesFetchedAt, karten, data, charging, overview, nachbarKarten, datenquellen, uemsGeraete, anlagensteuerungen, site.profil, everApplied, now],
  );

  const satz = useMemo(() => (karten ? zentraleSatz(karten, everApplied) : null), [karten, everApplied]);

  // Der Rückweg in den Assistenten „Messen & Auswerten“: er führt für Box und Geräte hierher (EIN Ort) und
  // lässt seinen Entwurf liegen. Solange die Funktion an diesem Standort ein Entwurf ist, steht hier sein Knopf.
  const messen = useMessenEinstieg();
  const standortDesBaums = baum.wurzel?.art === 'standort' ? baum.wurzel.id : null;
  const standortDesBaumsObjekt = standorte?.standorte.find((x) => x.id === standortDesBaums) ?? null;
  const [fortsetzen, setFortsetzen] = useState<{ text: string; standortId: string } | null>(null);
  useEffect(() => {
    const entwurf = entwurfLesen(browserSpeicher());
    if (!messen || !standortDesBaums || entwurf?.standortId !== standortDesBaums) {
      setFortsetzen(null);
      return;
    }
    let aktiv = true;
    api.funktionen().then(
      (f) => {
        if (!aktiv) return;
        const fs = f.standorte.find((x) => x.id === standortDesBaums);
        const e = fs && fs.messen.zustand === 'entwurf' ? messenEinstieg(fs, entwurf) : null;
        setFortsetzen(e ? { text: e.text, standortId: standortDesBaums } : null);
      },
      () => aktiv && setFortsetzen(null),
    );
    return () => {
      aktiv = false;
    };
  }, [messen?.runde, standortDesBaums, reloadKey]);

  // Der Namens-Einstieg per Adresse (`…/modell?bearbeiten=1&komponente=…`).
  useEffect(() => {
    const onHash = () => setRenameEntry(modellBearbeitenKomponente(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (!renameEntry || !model) return;
    const target = model.components.find((c) => c.entityId === renameEntry && c.renameable) ?? null;
    setRenameEntry(null);
    replaceCurrentNavigation(ohneModellBearbeiten(window.location.hash));
    if (!target) {
      setRenameError('Diese Komponente ist nicht mehr verfügbar.');
      return;
    }
    setRenameError(null);
    setRename(target);
  }, [model, renameEntry]);

  // Der Weg ZURÜCK auf eine Komponente (`…/modell?komponente=…`): Cockpit,
  // Regel-Karte und der Anlege-Assistent fragen „wo steht das?" - die Antwort
  // ist die Zeile ihres Geräts, kurz hervorgehoben. Genau einmal je Adresse.
  const [sprungZiel, setSprungZiel] = useState<string | null>(() =>
    parseKomponente(typeof window === 'undefined' ? '' : window.location.hash),
  );
  const [gesprungen, setGesprungen] = useState<string | null>(null);
  useEffect(() => {
    const onHash = () => setSprungZiel(parseKomponente(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (!karten || karten.length === 0) return;
    const ziel = sprungZiel;
    if (!ziel || ziel === gesprungen) return;
    setGesprungen(ziel);
    const karte = karten.find((k) => k.art !== 'box' && k.komponenten.some((c) => c.id === ziel || c.entityId === ziel));
    if (!karte) return;
    const el = document.querySelector(`[data-aufbau-geraet="${CSS.escape(karte.id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('is-angesprungen');
    const t = window.setTimeout(() => el.classList.remove('is-angesprungen'), 2400);
    return () => window.clearTimeout(t);
  }, [karten, gesprungen, sprungZiel]);

  const offen = (id: string, vorgabe: boolean) => (id in zu ? !zu[id] : vorgabe);
  const umschalten = (anlage: AufbauAnlage | null, id: string, vorgabe: boolean) => {
    const jetztOffen = offen(id, vorgabe);
    setZu((z) => ({ ...z, [id]: jetztOffen }));
    // Eine Nachbar-Anlage lädt ihre Geräte erst beim ersten Aufklappen.
    if (anlage && !anlage.aktuell && !jetztOffen) ladeNachbar(anlage.id);
  };

  const zeilen = useMemo(
    () => tabellenZeilen(baum, filter, { offen: (id, vorgabe) => (id in zu ? !zu[id] : vorgabe), geraete: geraetOffen }),
    [baum, filter, zu, geraetOffen],
  );
  const optionen = useMemo(() => filterOptionen(baum), [baum]);
  const zahlen = useMemo(() => aufbauZahlen(baum, filter), [baum, filter]);

  const ladeNachbar = (id: string) => {
    if (nachbarKarten[id] || nachbarLaeuft.current.has(id)) return;
    nachbarLaeuft.current.add(id);
    Promise.all([
      api.siteEntities(id),
      api.siteChargers(id).catch(() => null),
    ]).then(
      ([d, c]) => {
        const m = plantModel(d.entities, null, d.localSetup, null);
        const boxen = (devices ?? []).filter((x) => x.siteId === id);
        setNachbarKarten((alt) => ({
          ...alt,
          [id]: zentraleListe({
            siteId: id,
            model: m,
            devices: boxen,
            devicesFetchedAt,
            boxRef: boxRefOf(devices, id),
            localSetup: d.localSetup,
            sources: null,
            charging: c,
            now: Date.now(),
          }),
        }));
      },
      () => {
        nachbarLaeuft.current.delete(id);
      },
    );
  };

  const runSofort = async (durationMinutes?: number) => {
    if (!sofort) return;
    const { consumer: c, action } = sofort;
    setSofortBusy(true);
    try {
      if (action === 'resume') await consumersApi.clearOverride(site.id, c.id);
      else await consumersApi.startOverride(site.id, c.id, { action, durationMinutes });
    } catch {
      // Eine Anzeige kippt nicht in einen Fehlerzustand - der Dialog schließt.
    } finally {
      setSofort(null);
      setSofortBusy(false);
    }
  };

  /**
   * Der Anlege-Assistent erscheint NUR auf einer portal-verwalteten Anlage: auf
   * einer box-verwalteten würde ein gespeichertes Soll nie wirken.
   */
  const portalManaged = components?.componentAuthority === 'portal';
  const ablehnung = ablehnungText(components?.refusedRevision, components?.refusedReason);
  const verwaltung = components ? verwaltungsHinweis(components.componentAuthority, components.adoptedAt) : null;
  const zeilenHinweisById = useMemo(() => {
    const out = new Map<string, { badge: string; satz: string }>();
    for (const row of components?.components ?? []) {
      // Die Box wendet das Gerät nicht an: ihr Grund steht an der Zeile (wiegt mehr als ein fehlender Kanal).
      const grund = row.rejectedReason?.trim();
      const h = grund ? { badge: BOX_LIEST_NICHT, satz: ablehnungSatz(grund) } : ohneMesswertHinweis(row.connection);
      if (h) out.set(row.id, h);
    }
    return out;
  }, [components]);

  const aktuelleAnlage = baum.anlagen[0];
  const anlagenDesBaums: Site[] = [
    site,
    ...baum.anlagen.slice(1).flatMap((a) => (sites ?? []).filter((s) => s.id === a.id)),
  ];
  const alleGeraete: { geraet: AufbauGeraet; box: AufbauBox | null }[] = [
    ...aktuelleAnlage.boxen.flatMap((b) => b.geraete.map((g) => ({ geraet: g, box: b }))),
    ...aktuelleAnlage.ohneBox.map((g) => ({ geraet: g, box: null })),
  ];
  const kurzblick = alleGeraete.find((x) => x.geraet.id === kurzblickId) ?? null;
  // Das Modal blendet aus: sein Inhalt bleibt während der Ausblendung stehen.
  const letzterKurzblick = useRef<typeof kurzblick>(null);
  if (kurzblick) letzterKurzblick.current = kurzblick;
  const kurzblickInhalt = kurzblick ?? letzterKurzblick.current;

  /** „Gerät hinzufügen" (allgemein, an einer Box oder an einem Gateway) beginnt im Katalog. */
  const oeffneAnlegen = (box: Device | null, an: string | null = null) => {
    setAddBox(box);
    setAddAn(an);
    setErfolg(null);
    setKatalogOffen(true);
  };
  /** „Geräte suchen“ an einer Box (Box-Seite, Katalog, leere Box im Aufbau, `?neu=suche`). */
  const oeffneSuche = (box: Device, opts: { suchId?: string | null; start?: 'suche' | 'verlauf' } = {}) => {
    setErfolg(null);
    setUebernommen(new Map());
    setSucheZuletzt(null);
    setSucheFund(null);
    setSuche((alt) => ({ box, suchId: opts.suchId ?? null, start: opts.start ?? 'suche', lauf: (alt?.lauf ?? 0) + 1 }));
  };
  /**
   * Ein gefundenes Gerät, dessen Komponente auf ihr Gerät wartet: sie und die vorgewählte Quelle, sonst null
   * (Live-Fall „Zuhause“, 04.11.2026 - die Suche fand den Shelly des Heizstabs und bot nichts an).
   */
  const wiederVerbindenFuer = (f: GeraetesucheFund) => {
    if (!f.komponente || !model || !data) return null;
    const ip = typeof f.verbindung.ip === 'string' ? f.verbindung.ip : null;
    const port = typeof f.verbindung.port === 'number' ? f.verbindung.port : null;
    return wiederVerbindenAusSuche(f.komponente.id, { ip, port }, model.components, data.entities, data.localSetup, sources);
  };
  /** Aus der Suche in den bestehenden Anlege-Fluss: Vorlage und Anschluss vorbelegt, der Test startet von selbst. */
  const ausSucheAnlegen = (
    f: { art: 'vorlage'; u: GeraetesucheUebernahme } | { art: 'selbst'; fund: GeraetesucheFund; suchId: string | null },
  ) => {
    if (!suche) return;
    setSucheFund(f);
    setAddBox(suche.box);
    setAddAn(null);
    setAnlegenLauf((n) => n + 1);
    if (f.art === 'vorlage') setStart({ template: f.u.template, rolle: null });
    else setAddTyp('eigenbau');
    setAddOpen(true);
  };
  // Woher die Vorbelegung des Anlege-Flusses stammt: „Aus der Gerätesuche: IP-Adresse, Port, …“.
  const sucheHerkunft = sucheFund?.art === 'vorlage'
    ? `Aus der Gerätesuche: ${felder(sucheFund.u.template)
      // Nur was die Suche selbst hergibt: vor dem Modellwechsel Getipptes steht nicht als „aus der Gerätesuche“ da.
      .filter((x) => vorbelegung(sucheFund.u.fund, sucheFund.u.template)[x.key] !== undefined && x.key !== 'channel')
      .map((x) => x.label)
      .join(', ')}${sucheFund.u.kanal !== null ? ` · Ausgang ${sucheFund.u.kanal + 1}` : ''}.`
    : null;
  const sucheVorbelegung = sucheFund?.art === 'vorlage'
    ? sucheFund.u.verbindung
    : sucheFund?.art === 'selbst'
      ? sucheFund.fund.verbindung
      // „Von Hand hinzufügen" an einer unbekannten Adresse der Suche: nur die IP, kein Port.
      : vonHandAdresse
        ? { ip: vonHandAdresse }
        : null;

  // Der Weg des Gateways, an dem das Gerät hinzukommt — aus den geladenen Wegen dieser Anlage, nie geraten.
  const addWeg = addAn
    ? (datenquellen ?? []).find((q) => q.kennzeichen === addAn && q.anlage === site.id && q.archiviert_am == null) ?? null
    : null;

  /**
   * GE-5: das neue Gerät an sein Gateway hängen — der Weg „Zu DQ-3 hinzufügen" der Vorschlagsliste (AP-06 IP-4,
   * Vertrag §3.2: dieselbe Adresse an derselben Box ist ein Gerät DIESER Quelle), kein zweiter. Zeigt der Server
   * das Gerät dort nicht, hängt nichts — der Satz sagt es.
   */
  const anGatewayHaengen = (q: UemsDatenquelle, komponenteId: string, satz: string) => {
    void api.datenquellenVorschlag(site.id)
      .then((liste) => {
        const bestaetigt = gatewayAnhaengen(liste, q.id, komponenteId);
        return bestaetigt.length > 0
          ? api.datenquellenVorschlagUebernehmen(site.id, bestaetigt).then(() => true)
          : false;
      })
      .then(
        (ok) => {
          setErfolg(`${satz} ${gatewayAnhaengenSatz(q.kennzeichen, ok)}`);
          if (ok) reload();
        },
        () => setErfolg(`${satz} ${gatewayAnhaengenSatz(q.kennzeichen, false)}`),
      );
  };

  // Was jemand im Einrichten-Schritt getippt hat, bevor er zur Modellwahl zurückging: gilt für diesen Fund.
  const [sucheBehalten, setSucheBehalten] = useState<GeraetesucheBehalten | null>(null);

  const schliesseAnlegen = () => {
    setAddOpen(false);
    setAddTyp(null);
    setAddWallbox(null);
    setStart(null);
    setVorlage(null);
    setSucheFund(null);
    setVonHandAdresse(null);
  };

  const WEG_TYP: Record<Exclude<KatalogWeg, 'anlagensteuerung'>, TypId> = {
    ocpp: 'ladesaeule', modbus: 'eigenbau',
  };

  /** Was im Katalog gewählt wurde, öffnet den passenden Weg - die Box reist mit. */
  const katalogWahl = (wahl: KatalogWahl) => {
    setKatalogOffen(false);
    setAnlegenLauf((n) => n + 1);
    switch (wahl.art) {
      case 'fund':
        setAssign(wahl.quelle);
        return;
      case 'modell':
        setStart({ template: wahl.template, rolle: wahl.rolle });
        setAddOpen(true);
        return;
      case 'weg':
        // Die Anlagensteuerung (EZ-15) hat ihren eigenen Assistenten: das Bild beschreibt die Anlage selbst.
        if (wahl.weg === 'anlagensteuerung') {
          setSteuerungVerbinden(true);
          return;
        }
        setAddTyp(WEG_TYP[wahl.weg]);
        setAddWallbox(wahl.wallboxModellId ?? null);
        setAddOpen(true);
        return;
      case 'vorlage':
        setVorlage(wahl.vorlage);
        return;
    }
  };

  // Der Satz nach dem Speichern bleibt nicht als Dauertext stehen.
  useEffect(() => {
    if (!erfolg) return;
    const t = window.setTimeout(() => setErfolg(null), 10_000);
    return () => window.clearTimeout(t);
  }, [erfolg]);

  // Der Weg aus Cockpit, Kopf und Assistent in den EINEN Ort (`…?neu=box|geraet|anlage`): die Handlung
  // öffnet hier, genau einmal je Adresse — danach verschwindet der Parameter, damit ein Neuladen sie nicht
  // wiederholt. „Gerät“ wartet, bis feststeht, ob das Portal die Geräte dieser Anlage verwaltet.
  const [neu, setNeu] = useState<AufbauNeu | null>(() =>
    typeof window === 'undefined' ? null : parseAufbauNeu(window.location.hash),
  );
  const [neuAn, setNeuAn] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : parseAufbauAn(window.location.hash),
  );
  // `?neu=box&ref=` (Direktlink vom Gehäuse, `koppelLink.ts`): die Referenz steht in „Box hinzufügen“ im Feld.
  const [neuRef, setNeuRef] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : parseAufbauRef(window.location.hash),
  );
  const [neuSuche, setNeuSuche] = useState(() =>
    typeof window === 'undefined' ? parseAufbauSuche('') : parseAufbauSuche(window.location.hash),
  );
  const [boxVorschlag, setBoxVorschlag] = useState<string | null>(null);
  const [neuHinweis, setNeuHinweis] = useState<string | null>(null);
  useEffect(() => {
    const onHash = () => {
      const n = parseAufbauNeu(window.location.hash);
      if (n) {
        setNeu(n);
        setNeuAn(parseAufbauAn(window.location.hash));
        setNeuRef(parseAufbauRef(window.location.hash));
        setNeuSuche(parseAufbauSuche(window.location.hash));
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (!neu) return;
    if ((neu === 'geraet' || neu === 'suche') && (!data || !componentsDa)) return;
    replaceCurrentNavigation(ohneAufbauNeu(window.location.hash));
    setNeu(null);
    setNeuAn(null);
    setNeuRef(null);
    if (neu === 'suche') {
      // Gesucht wird auch an einer Anlage, deren Geräte die Box pflegt - nur das Übernehmen entfällt dort.
      const b = eigeneBoxen.find((d) => d.id === neuSuche.box) ?? fuehrendeBoxOf(devices, site.id);
      if (b) oeffneSuche(b, { suchId: neuSuche.such, start: neuSuche.verlauf ? 'verlauf' : 'suche' });
      else setNeuHinweis('An dieser Anlage ist noch keine VoltPilot-Box angemeldet – gesucht wird auf der Box.');
      return;
    }
    if (neu === 'box') {
      setBoxVorschlag(neuRef);
      setBoxAnmelden(true);
    }
    else if (neu === 'anlage') setAnlageAnlegen(true);
    else if (portalManaged) {
      // „Gerät an diesem Gateway hinzufügen" (GE-5): an der Box, die das Gateway liest.
      const gwBox = neuAn ? (datenquellen ?? []).find((q) => q.kennzeichen === neuAn)?.zustaendige_box ?? null : null;
      oeffneAnlegen(eigeneBoxen.find((d) => d.id === gwBox?.id) ?? fuehrendeBoxOf(devices, site.id), neuAn);
    } else
      setNeuHinweis(
        components?.componentAuthority === 'box'
          ? 'Geräte dieser Anlage verwalten Sie an Ihrer VoltPilot-Box.'
          : 'Für diese Anlage ist keine Gerätebearbeitung im Portal freigegeben.',
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- genau einmal je `neu`, sobald die Voraussetzung feststeht
  }, [neu, data, componentsDa]);

  /** Eine Handlung aus dem Kurzblick: erst schließen, dann die Aufgabe öffnen. */
  const ausKurzblick = (tu: () => void) => {
    setKurzblickId(null);
    tu();
  };

  const vergleichZeile = components?.components.find((row) => row.id === vergleichId);
  if (vergleichZeile) {
    const boxId = data?.entities.find((e) => e.id === vergleichZeile.id)?.deviceId;
    return (
      <div className="vp-auf">
        <AnlegenFlow
          key={`vergleich:${site.id}:${vergleichZeile.id}`}
          siteId={site.id}
          box={devices?.find((d) => d.id === boxId) ?? fuehrendeBoxOf(devices, site.id) ?? undefined}
          bearbeiten={vergleichZeile}
          inlineBearbeitung
          siteName={site.name}
          geraetKennung={model?.components.find((c) => c.entityId === vergleichZeile.id)?.derivedLabel ?? ''}
          onClose={() => setVergleichId(null)}
          onSaved={(result) => {
            setVergleichId(null);
            setComponents(result);
            setErfolg('Änderungen gespeichert.');
            // Die Bestätigung steht oben auf der Anlage, der Speichern-Knopf unten im Formular.
            document.documentElement.scrollTop = 0;
            reload();
          }}
        />
      </div>
    );
  }

  if (rename) {
    return (
      <div className="vp-auf">
        <UmbenennenDialog
          key={`rename:${site.id}:${rename.entityId}`}
          inline
          siteId={site.id}
          siteName={site.name}
          geraetKennung={rename.derivedLabel}
          target={{ entityId: rename.entityId, alias: rename.alias, derivedLabel: rename.derivedLabel }}
          onClose={() => setRename(null)}
          onSaved={() => {
            setRename(null);
            setRenameError(null);
            reload();
          }}
        />
      </div>
    );
  }

  // S1 (Befund B1): die drei früheren Hinweise zur selben Lage (Soll/Ist-Zeile, Halt-Grund, Satz) sind
  // jetzt EIN Satz oben auf der Seite (`satz`, immer sichtbar, nie nur bei „warn"). Was hier bleibt,
  // sind andere Achsen: WO die Geräte gepflegt werden, und eine abgelehnte Änderung.
  const hinweise: { ton: 'warn' | 'ruhig'; text: string }[] = [];
  if (components && components.componentAuthority !== 'portal') {
    hinweise.push({
      ton: 'ruhig',
      text:
        components.componentAuthority === 'box'
          ? 'Diese Anlage wird an Ihrer VoltPilot-Box verwaltet. Änderungen nehmen Sie an der Box vor.'
          : 'Für diese Anlage ist keine Gerätebearbeitung im Portal freigegeben.',
    });
  }
  if (verwaltung && components?.componentAuthority === 'portal') hinweise.push({ ton: 'ruhig', text: verwaltung });
  if (ablehnung) hinweise.push({ ton: 'warn', text: ablehnung });

  // S1/E7: „Noch n Schritte" statt drei Hinweisen und einem Platzhalter-Gerät (§6.10). Reine
  // Ableitung aus vorhandenen Daten - kein neuer Endpunkt, siehe `aufbauSchritte.ts`.
  // Dieselbe Ausnahme wie die gestrichelte Zeile (`AufbauTabelle`, `istEinrichtung`): ein `dev:…`-Gerät
  // zählt als verbunden, sobald es NICHT mehr als Platzhalter angezeigt wird - also auch, sobald eine
  // Fassung angewandt wurde, selbst wenn die Kennung noch synthetisch ist.
  const echtesGeraetVerbunden = (karten ?? []).some(
    (k) => k.art === 'geraet' && (everApplied || !(k.id.startsWith('dev:') && k.titel === 'Wechselrichter')),
  );
  const speicherGeraet = model?.devices.find((d) => d.roles.includes('storage')) ?? null;
  const steuerungGewaehlt = nurMessenEntschieden || !speicherGeraet || speicherGeraet.nurGesteuert;
  const schritte: AufbauSchritteView | null = portalManaged
    ? aufbauSchritte({
        // Eine Box, die nicht antwortet, ist nicht „erledigt" - der Schritt bleibt offen UND der Satz/die
        // Zeile warnen bereits über dieselbe Ableitung (D5); keine zweite, widersprüchliche Aussage.
        boxVerbunden: (karten ?? []).some((k) => k.art === 'box' && k.ton === 'ok'),
        wechselrichterVerbunden: echtesGeraetVerbunden,
        strompreisAngegeben: site.tarifArt !== 'ohne',
        einspeisungAngegeben: einspeisung != null && einspeisung.zustand !== 'ohne_angabe',
        steuerungGewaehlt,
        paketSteuert,
        rolle: 'kunde',
        ausstattung,
        direktvermarktung: site.plantKind === 'direktvermarktung',
      })
    : null;
  const schritteSuchen = () => {
    const b = fuehrendeBoxOf(devices, site.id);
    if (b) oeffneSuche(b);
  };

  return (
    <div className="vp-auf">
      {/* Review 1 zu PR #2074 (B14-Nachbarbefund): fehlen dieser Person 2+ der Rechte dieses Baums,
          sagt EIN Satz hier oben, wer helfen kann - jeder Hebel darunter (`kurz`) nennt dann nur
          noch den kurzen Grund, statt denselben Kundenadministrator x-mal zu nennen. Auf der echten
          Anlage-Seite (`aufAnlageSeite`) sagt diesen EINEN Satz für die ganze Seite stattdessen
          `TechnikSection` (ihre Geschwister-Fläche) - hier stünde er sonst ein zweites Mal. */}
      {mehrfachGesperrt && !aufAnlageSeite && (
        <p className="vp-note" role="note">{rollenAufbau.grund}</p>
      )}
      {renameError && (
        <div className="vp-alert vp-alert-err" role="alert">
          {renameError}
        </div>
      )}
      {neuHinweis && (
        <div className="vp-alert vp-alert-info" role="status">
          {neuHinweis}
        </div>
      )}
      {components?.components
        .filter((row) => istProfilGeraet(row) && vergleichAus(row.connection) === 'nein')
        .map((row) => (
          <div key={`vergleich-${row.id}`} className="vp-alert vp-alert-warn" role="status">
            „{row.label}“: {VERGLEICH_NEIN_SATZ}{' '}
            {portalManaged && (
              <Recht aktion="geraet.einrichten" kurz={mehrfachGesperrt}>
                <button type="button" className="vp-linklike" onClick={() => setVergleichId(row.id)}>
                  Werte vergleichen
                </button>
              </Recht>
            )}
          </div>
        ))}
      {fortsetzen && messen && (
        <div className="vp-auf-einrichtung" role="status">
          <Icon name="list" size={16} />
          <span>„Messen &amp; Auswerten“ ist an diesem Standort noch nicht fertig eingerichtet.</span>
          <button
            type="button"
            className="vp-btn vp-btn--primary vp-btn--sm"
            onClick={() => messen.oeffnen({ standortId: fortsetzen.standortId })}
          >
            {fortsetzen.text}
          </button>
        </div>
      )}

      {erfolg && (
        <p className="vp-auf-erfolg" role="status">
          <Icon name="check" size={15} />
          <span>{erfolg}</span>
          <button type="button" aria-label="Meldung schließen" onClick={() => setErfolg(null)}>
            <Icon name="x" size={14} />
          </button>
        </p>
      )}
      {/* S1/D5 (Review-Nachbesserung): EIN Satz, aus einer Quelle (`zentraleSatz`) - ersetzt die
          früheren drei Hinweise zur selben Lage (Befund B1). Solange die Schritte-Liste steht, IST
          ihr Titel dieser eine Satz (nie beide zugleich). Eine echte Störung (D5-Ton „warn" - eine
          Box, die nicht antwortet, oder ein Gerät, das schon geliefert hatte und jetzt schweigt)
          ist kein Einrichtungsschritt: dann steht NUR der benennende Satz, die Liste tritt zurück -
          ein offener Schritt ist kein Grund zur Sorge, eine Störung schon. */}
      {schritte && !schritte.fertig && satz?.ton !== 'warn' ? (
        <div className="vp-auf-schritte" aria-label={schritte.titel}>
          <p className="vp-auf-schritte-titel is-gang">
            <span className="vp-auf-schritte-punkt" aria-hidden="true" />
            {schritte.titel}
          </p>
          <ul>
            {schritte.schritte.map((s) => (
              <li key={s.key} className={`is-${s.state}`}>
                {s.state === 'done' ? <Icon name="check" size={15} /> : <span className="vp-auf-schritt-punkt" aria-hidden="true" />}
                <span className="vp-auf-schritt-label">{s.label}</span>
                {s.state !== 'done' && s.key === 'wechselrichter' && (
                  <button type="button" className="vp-btn vp-btn--outline vp-btn--sm" onClick={schritteSuchen}>
                    {s.aktion}
                  </button>
                )}
                {s.state !== 'done' && s.key === 'strompreis' && (
                  <button
                    type="button"
                    className="vp-btn vp-btn--outline vp-btn--sm"
                    onClick={() => { window.location.hash = `#/anlage/${site.id}/modell?abschnitt=stromtarif`; }}
                  >
                    Angeben
                  </button>
                )}
                {s.state !== 'done' && s.key === 'einspeisung' && (
                  <button
                    type="button"
                    className="vp-btn vp-btn--outline vp-btn--sm"
                    onClick={() => { window.location.hash = `#/anlage/${site.id}/modell?abschnitt=einspeiseverguetung`; }}
                  >
                    Angeben
                  </button>
                )}
                {s.state !== 'done' && s.key === 'steuerung' && (
                  <button
                    type="button"
                    className="vp-btn vp-btn--outline vp-btn--sm"
                    onClick={() => setSteuerungWaehlen(true)}
                  >
                    Wählen
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        // Kein `karten.length`-Wächter: eine leere Liste (keine Box, keine Geräte) ist ein geladenes,
        // ehrliches Ergebnis - `zentraleSatz` trägt dafür schon „Noch kein Gerät verbunden" (warn).
        // `satz` selbst bleibt `null`, solange `karten` noch lädt (Review-Nachbesserung, zweite Runde:
        // sonst blieb die Seite ohne Box ganz ohne Satz stehen).
        satz && (
          <p className={`vp-auf-satz is-${satz.ton}`}>
            <span className={`vp-health-dot vp-health-${satz.ton}`} />
            <span>{satz.text}</span>
          </p>
        )
      )}
      {hinweise.length > 0 && (
        <ul className="vp-auf-hinweise">
          {hinweise.map((h) => (
            <li key={h.text} className={`is-${h.ton}`}>
              <Icon name={h.ton === 'warn' ? 'alert-triangle' : 'info'} size={15} />
              <span>{h.text}</span>
            </li>
          ))}
        </ul>
      )}
      {showTechnical && data && <RegistryDrift data={data} />}

      {!data && !error && <TextSkeleton lines={5} />}
      {error && <ErrorState message="Der Aufbau konnte nicht geladen werden." onRetry={reload} />}

      {data && (
        <AufbauTabelle
          standortSicht={standortSicht ? { ...standortSicht, anlageName: site.name } : null}
          mehrfachGesperrt={mehrfachGesperrt}
          aufAnlageSeite={aufAnlageSeite}
          softwareJeBox={softwareJeBox}
          wurzel={baum.wurzel}
          onAdresseNachtragen={standortDesBaumsObjekt ? () => setAdresseNachtragen(true) : undefined}
          anlagenZahl={baum.anlagen.length}
          boxZahl={baum.boxZahl}
          zeilen={zeilen}
          filter={filter}
          optionen={optionen}
          zahlen={zahlen}
          onFilter={setFilter}
          onAnlageUmschalten={(a) => umschalten(a, a.id, a.aktuell)}
          onGatewayUmschalten={(id) => umschalten(null, id, true)}
          onGeraetUmschalten={(id) =>
            setGeraetOffen((alt) => {
              const neu = new Set(alt);
              if (neu.has(id)) neu.delete(id);
              else neu.add(id);
              return neu;
            })
          }
          onKurzblick={setKurzblickId}
          onUebernehmen={setAssign}
          onTechnischUebernehmen={showTechnical ? setTechnikAdopt : null}
          technischeSicht={showTechnical}
          onGeraetHinzufuegen={
            portalManaged ? (b) => oeffneAnlegen(b ? eigeneBoxen.find((d) => d.id === b.id) ?? null : fuehrendeBoxOf(devices, site.id)) : null
          }
          onGeraeteSuchen={(b) => {
            const d = eigeneBoxen.find((x) => x.id === b.id);
            if (d) oeffneSuche(d);
          }}
          onGeraeteSuchenHaupt={(() => {
            const b = fuehrendeBoxOf(devices, site.id);
            return b ? () => oeffneSuche(b) : null;
          })()}
          istEinrichtung={!everApplied}
          onBatterieEntfernen={(g) => {
            const batterie = g.karte.komponenten.find((c) => !c.orphaned && c.entityType === 'battery-hybrid');
            if (batterie) setBatterieAbmelden({ component: batterie, name: g.titel });
          }}
          geraetGesperrt={
            components && !portalManaged
              ? components.componentAuthority === 'box'
                ? 'Geräte dieser Anlage verwalten Sie an Ihrer VoltPilot-Box.'
                : 'Für diese Anlage ist keine Gerätebearbeitung im Portal freigegeben.'
              : null
          }
          onBoxHinzufuegen={() => setBoxAnmelden(true)}
          onAnlageHinzufuegen={() => setAnlageAnlegen(true)}
          onBoxVerwalten={(b) => setBoxVerwalten(b.id)}
          hinweisFor={(g) => g.karte.komponenten.map((c) => zeilenHinweisById.get(c.entityId)).find(Boolean) ?? null}
          technik={null}
        />
      )}

      {/* Anlage v1 §6.8 (Scheibe S7): der gestrichelte Technik-Block - "Rollen und Zuordnung" (die
          Karte bleibt eigenständig, sie zeigt sich selbst nicht ohne Entität) und die Einstiege, die
          früher verstreut standen (der Werkzeugleisten-Knopf, der eigene Reiter "Prognosen"). "Register"
          führt auf das Messstellen-Register des Standorts (AP-04 §6.7, `messstelle.ansehen`) - das
          EINZIGE anlagenübergreifende „Register" dieser Seite; ein Modbus-Register ist je Gerät (eigene
          Seite) und hat hier keinen sinnvollen EINEN Ziel-Ort. */}
      {showTechnical && (
        <div className="vp-technik-block">
          <h3 className="vp-technik-block-titel"><Icon name="sliders" size={16} /> Technik</h3>
          <RollenZuordnung siteId={site.id} topology={topology} onChanged={setTopology} />
          <div className="vp-technik-block-links">
            <button type="button" className="vp-auf-technik-add" onClick={() => setTechnikDrawer({ mode: 'create' })}>
              <Icon name="cpu" size={14} /> Komponente technisch anlegen
            </button>
            <a className="vp-auf-technik-add" href={`#/anlage/${site.id}/prognosemodelle`}>
              <Icon name="activity" size={14} /> Prognosen
            </a>
            {standortDesBaumsObjekt && (
              <a className="vp-auf-technik-add" href={hashForRoute(standortMessstellenRoute(standortDesBaumsObjekt.id))}>
                <Icon name="list" size={14} /> Register
              </a>
            )}
          </div>
        </div>
      )}

      {/* ---------- Kurzblick (E2) ---------- */}
      <Modal
        open={kurzblick != null}
        onClose={() => setKurzblickId(null)}
        title={kurzblickInhalt?.geraet.titel ?? ''}
        icon={kurzblickInhalt ? <AufbauSymbol kategorie={kurzblickInhalt.geraet.kategorie} icon={kurzblickInhalt.geraet.icon} /> : null}
        footer={
          // Ohne Geräteseite und ohne Bearbeiten-Ort gibt es keinen Fuß - das
          // Schließen-Kreuz im Kopf reicht.
          kurzblickInhalt && (kurzblickInhalt.geraet.karte.href || bearbeitenHref(kurzblickInhalt.geraet)) ? (
            <KurzblickFuss geraet={kurzblickInhalt.geraet} editHref={bearbeitenHref(kurzblickInhalt.geraet)} />
          ) : null
        }
      >
        {kurzblickInhalt && (
          <Kurzblick
            siteId={site.id}
            geraet={kurzblickInhalt.geraet}
            box={kurzblickInhalt.box}
            actionsFor={(c) => ({
              ...componentActions(c, data?.entities.find((e) => e.id === c.entityId)),
              battery: c.entityType === 'battery-hybrid',
            })}
            renameHrefFor={(c) =>
              c.renameable
                ? boxRef && kurzblickInhalt.geraet.karte.href
                  ? geraetKomponenteBearbeitenHash(site.id, boxRef, kurzblickInhalt.geraet.id, c.entityId)
                  : komponenteBearbeitenHash(site.id, c.entityId)
                : null
            }
            sofortFor={(c) => consumers.find((x) => x.id === c.entityId && x.connection === 'connected') ?? null}
            // Die Ausnahme gilt dem Speicher: die PV-Zeile desselben Hybrids trägt sie nicht.
            ohneMesswertFor={(c) => (c.aspect === 'main' ? zeilenHinweisById.get(c.entityId) ?? null : null)}
            onSofort={(consumer, action) => ausKurzblick(() => setSofort({ consumer, action }))}
            onFreigabe={(c) => ausKurzblick(() => setFreigabe(c))}
            onRepin={(c) => ausKurzblick(() => setRepin(c))}
            onRemove={(c) => ausKurzblick(() => setRemove(c))}
            onAbmeldenBatterie={(c) => ausKurzblick(() => setBatterieAbmelden({ component: c, name: kurzblickInhalt.geraet.titel }))}
            onUebernehmen={(q) => ausKurzblick(() => setAssign(q))}
            technik={
              showTechnical
                ? {
                    entityFor: (id) => data?.entities.find((e) => e.id === id) ?? null,
                    strategiesFor: (id) => strategies[id] ?? [],
                    topology,
                    onEdit: (entity) => ausKurzblick(() => setTechnikDrawer({ mode: 'edit', entity })),
                    onAdopt: (q) => ausKurzblick(() => setTechnikAdopt(q)),
                    onChanged: reload,
                  }
                : null
            }
            mehrfachGesperrt={mehrfachGesperrt}
          />
        )}
      </Modal>

      <ConsumerOverrideDialog
        action={sofort?.action ?? null}
        consumerName={sofort?.consumer.name ?? ''}
        effectivePowerKw={sofort ? Number(sofort.consumer.ratedPowerKw) : null}
        busy={sofortBusy}
        onConfirm={(m) => void runSofort(m)}
        onCancel={() => setSofort(null)}
      />

      {assign && (
        <ZuordnenDialog
          siteId={site.id}
          source={assign}
          candidates={data ? reconnectCandidates(assign, data.entities) : []}
          onClose={() => setAssign(null)}
          onAssigned={() => {
            setAssign(null);
            reload();
          }}
        />
      )}

      <GeraeteKatalog
        open={katalogOffen}
        siteId={site.id}
        funde={katalogOffen ? katalogFunde(baum) : []}
        ausstattung={ausstattung}
        onClose={() => setKatalogOffen(false)}
        onWahl={katalogWahl}
        onSuche={(() => {
          const b = addBox ?? fuehrendeBoxOf(devices, site.id);
          return b ? () => {
            setKatalogOffen(false);
            oeffneSuche(b);
          } : null;
        })()}
        onBoxHinzufuegen={() => {
          setKatalogOffen(false);
          setBoxAnmelden(true);
        }}
        onAnlageHinzufuegen={() => {
          setKatalogOffen(false);
          setAnlageAnlegen(true);
        }}
      />

      {suche && (
        <GeraetesucheDialog
          // Eigener Präfix: der Anlege-Fluss daneben zählt seine Läufe ebenfalls ab 1.
          key={`suche-${suche.lauf}`}
          open={!addOpen && !katalogOffen && !vorlage && !heizstabAus}
          siteId={site.id}
          boxId={suche.box.id}
          boxName={aktuelleAnlage.boxen.find((b) => b.id === suche.box.id)?.name ?? suche.box.name ?? 'VoltPilot-Box'}
          zuletztGesehen={suche.box.lastSeenAt}
          portalVerwaltet={portalManaged}
          komponenten={components?.components ?? []}
          suchId={suche.suchId}
          start={suche.start}
          uebernommen={uebernommen}
          zuletzt={sucheZuletzt}
          behalten={sucheBehalten}
          onClose={() => {
            setSuche(null);
            setSucheBehalten(null);
          }}
          onUebernehmen={(u) => (u.alleAusgaenge
            ? setHeizstabAus({ u, boxId: suche.box.id })
            : ausSucheAnlegen({ art: 'vorlage', u }))}
          onSelbst={(fund, suchId) => ausSucheAnlegen({ art: 'selbst', fund, suchId })}
          onVonHand={() => {
            const b = suche.box;
            setSuche(null);
            oeffneAnlegen(b);
          }}
          onVonHandAdresse={(ip) => {
            const b = suche.box;
            setVonHandAdresse(ip);
            setSuche(null);
            oeffneAnlegen(b);
          }}
          onAdresseGespeichert={(result) => {
            setComponents(result);
            reload();
          }}
          onFundUebernommen={(schluessel, titel) => {
            setUebernommen((m) => new Map(m).set(schluessel, titel));
          }}
          onAlleUebernommen={(result, satz, alle) => {
            setComponents(result);
            reload();
            setErfolg(satz);
            // Blieb etwas offen, sagt es der Dialog selbst - ein grüner Streifen daneben widerspräche ihm.
            setSucheZuletzt((z) => (alle ? { satz, n: (z?.n ?? 0) + 1 } : null));
          }}
          wartet={(f) => wiederVerbindenFuer(f) != null}
          onWiederVerbinden={(f) => {
            const w = wiederVerbindenFuer(f);
            if (!w) return;
            setSuche(null);
            setSucheBehalten(null);
            setRepinVorschlag(w.vorschlag);
            setRepin(w.komponente);
          }}
        />
      )}

      {heizstabAus && (
        <HeizstabAnlegen
          siteId={site.id}
          boxId={heizstabAus.boxId}
          fund={heizstabAus.u.fund}
          template={heizstabAus.u.template}
          verbindung={heizstabAus.u.verbindung}
          suchId={heizstabAus.u.suchId}
          onClose={() => setHeizstabAus(null)}
          onFertig={(result, titel) => {
            const schluessel = heizstabAus.u.schluessel;
            setHeizstabAus(null);
            setComponents(result);
            reload();
            setErfolg(`${titel} ist angelegt. Automatisch heizt er, sobald Sie in der Steuerung „Mit Sonnenstrom“ wählen.`);
            // Zurück zur Liste der Suche: der Schalter ist übernommen, seine Ausgänge gehören dem Heizstab.
            setUebernommen((m) => new Map(m).set(schluessel, titel));
            setSucheZuletzt((z) => ({ satz: `„${titel}“ ist angelegt.`, n: (z?.n ?? 0) + 1 }));
          }}
        />
      )}

      {(addOpen || vorlage) && (
        <AnlegenFlow
          key={anlegenLauf}
          siteId={site.id}
          box={addBox ?? fuehrendeBoxOf(devices, site.id) ?? undefined}
          // AP-06 IP-9: eine Ladesäule bindet sich an genau EINE Box - der Fluss bietet alle Boxen der Anlage an.
          boxes={eigeneBoxen}
          vorlage={vorlage}
          wallboxModellId={addWallbox}
          ausstattung={ausstattung}
          initialTyp={vorlage || start ? null : addTyp}
          startTemplate={start?.template ?? null}
          startRolle={start?.rolle ?? null}
          startVerbindung={sucheVorbelegung ?? (addWeg ? gatewayVorbelegung(addWeg) : null)}
          startHerkunft={sucheHerkunft}
          startFund={
            sucheFund?.art === 'vorlage'
              ? geraetesucheBezug(sucheFund.u.suchId, sucheFund.u.fund.schluessel)
              : sucheFund?.art === 'selbst'
                ? geraetesucheBezug(sucheFund.suchId, sucheFund.fund.schluessel)
                : null
          }
          zurueckLabel={
            sucheFund?.art === 'vorlage' && sucheFund.u.ausModellwahl
              ? 'Zurück zur Modellwahl'
              : sucheFund
                ? 'Zurück zur Gerätesuche'
                : undefined
          }
          modellAendern={sucheFund?.art === 'vorlage' && sucheFund.u.ausModellwahl === true}
          onZurueck={(stand) => {
            const ausSuche = sucheFund !== null;
            // Zurück zur Modellwahl: die Verbindungswerte gelten je Datenlogger und reisen zum nächsten Modell mit.
            if (sucheFund?.art === 'vorlage' && sucheFund.u.ausModellwahl && stand) {
              setSucheBehalten({ schluessel: sucheFund.u.fund.schluessel, verbindung: stand.verbindung });
            }
            schliesseAnlegen();
            // Aus der Suche zurück in die Suche (Modellwahl bzw. Liste), sonst in den Katalog.
            if (!ausSuche) setKatalogOffen(true);
          }}
          onFertig={(info) => {
            const satz = [abschlussTitel(info.titel, info.uebernommen), info.hinweis].filter(Boolean).join(' ');
            setErfolg(satz);
            if (sucheFund) {
              // Zurück zur Liste der Suche (m5c): was übernommen ist, wandert nach unten - kein Sprung auf das Gerät.
              const schluessel = sucheFund.art === 'vorlage' ? sucheFund.u.schluessel : sucheFund.fund.schluessel;
              setUebernommen((m) => new Map(m).set(schluessel, info.titel));
              setSucheZuletzt((z) => ({ satz: `„${info.titel}“ ist angelegt.`, n: (z?.n ?? 0) + 1 }));
              setSucheBehalten(null);
              return;
            }
            if (addWeg && info.id) anGatewayHaengen(addWeg, info.id, satz);
            // Auf das neue Gerät springen - die Zeile leuchtet kurz auf.
            if (info.id) window.location.hash = komponenteHash(site.id, info.id);
          }}
          onClose={() => {
            schliesseAnlegen();
            setAddBox(null);
            setAddAn(null);
          }}
          onSaved={(result) => {
            setComponents(result);
            reload();
          }}
        />
      )}

      {steuerungVerbinden && (
        <LazyBoundary fallback={null}>
          <AnlagensteuerungAssistent
            site={site}
            boxen={eigeneBoxen}
            onClose={() => setSteuerungVerbinden(false)}
            onFertig={(info) => {
              setSteuerungVerbinden(false);
              setErfolg(`${info.titel} angelegt.`);
              reload();
              // Auf die Geräteseite der neuen Steuerung (EZ-10).
              window.location.hash = info.ziel;
            }}
          />
        </LazyBoundary>
      )}

      {/* S1/E7, letzter Schritt „Steuerung wählen" (§6.10): eine Frage, dann entweder der bestehende
          Assistent „Steuern & Optimieren" (vorbelegt mit dieser Anlage) oder „Erst nur messen" -
          derselbe Weg wie an der Steuerung selbst (`api.setSuggestionState`). */}
      {steuerungWaehlen && speicherGeraet && (
        <Modal
          open
          blatt
          onClose={() => setSteuerungWaehlen(false)}
          title="Steuerung wählen"
          footer={
            <>
              <button type="button" className="vp-btn vp-btn--outline" onClick={() => setSteuerungWaehlen(false)}>
                Abbrechen
              </button>
              <button
                type="button"
                className="vp-btn vp-btn--outline"
                onClick={async () => {
                  await api.setSuggestionState(site.id, nurMessenKey(speicherGeraet.id), 'nur_messen').catch(() => {});
                  setNurMessenEntschieden(true);
                  setSteuerungWaehlen(false);
                }}
              >
                Erst nur messen
              </button>
              <button
                type="button"
                className="vp-btn vp-btn--primary"
                onClick={() => {
                  setSteuerungWaehlen(false);
                  setSteuernEinrichten(true);
                }}
              >
                Ja, smart steuern
              </button>
            </>
          }
        >
          <p>Soll VoltPilot Ihren Speicher steuern?</p>
        </Modal>
      )}
      {steuernEinrichten && (
        <SteuernAssistentLazy
          standortId={standortDesBaumsObjekt?.id ?? null}
          anlageId={site.id}
          onClose={() => {
            setSteuernEinrichten(false);
            reload();
          }}
        />
      )}

      <AddDeviceDrawer
        open={boxAnmelden}
        title="VoltPilot-Box hinzufügen"
        // Eine Box gehört genau EINER Anlage; hier stehen alle Anlagen dieses Standorts zur Wahl, die offene zuerst.
        sites={anlagenDesBaums}
        vorschlag={boxVorschlag}
        onClose={() => {
          setBoxAnmelden(false);
          setBoxVorschlag(null);
        }}
        onClaimed={() => onReload?.(site.id)}
        onGeraeteSuchen={(d) => {
          setBoxAnmelden(false);
          setBoxVorschlag(null);
          // Nur eine Box DIESER Anlage sucht hier; eine Box für eine andere Anlage des Standorts sucht in deren Aufbau.
          if (d.siteId === site.id) oeffneSuche(d);
          else window.location.hash = aufbauHash(d.siteId, 'suche', { box: d.id });
        }}
      />

      {/* Die Box wohnt seit E5 hier: Name, Typ, Neu-Verbinden und Entfernen
          liegen an ihr, nicht mehr in den Einstellungen. */}
      <DeviceDetailDrawer
        device={eigeneBoxen.find((d) => d.id === boxVerwalten) ?? null}
        sites={sites ?? [site]}
        onClose={() => setBoxVerwalten(null)}
        onChanged={() => onReload?.(site.id)}
      />

      {adresseNachtragen && standortDesBaumsObjekt && standorte && (
        // F16 (Anlage-Flow a1): die Adresse eines automatisch angelegten Standorts direkt am Aufbau -
        // vorher nur versteckt unter Anlage › Einstellungen. Die Anlagen ohne Kartenpunkt übernehmen ihn.
        <StandortDialog
          open
          standort={standortDesBaumsObjekt}
          unternehmen={null}
          standorte={standorte.standorte}
          heute={standorte.stichtag}
          onClose={() => setAdresseNachtragen(false)}
          onGespeichert={() => {
            setAdresseNachtragen(false);
            reload();
            onReload?.(site.id);
          }}
        />
      )}

      <AnlageAnlegenDrawerLazy
        open={anlageAnlegen}
        onClose={() => setAnlageAnlegen(false)}
        existingSites={sites}
        standortId={baum.wurzel?.art === 'standort' ? baum.wurzel.id : null}
        onChanged={(createdSiteId) => onReload?.(createdSiteId)}
      />

      {freigabe && (
        <SchaltFreigabeDrawer
          open
          siteId={site.id}
          entityId={freigabe.entityId}
          komponentenName={freigabe.label}
          bereitsFreigegeben={freigabe.schaltbar}
          leistungJetztKw={freigabe.reading?.unit === 'kW' ? freigabe.reading.value : null}
          onClose={() => setFreigabe(null)}
          onChanged={reload}
        />
      )}

      {repin && data && (
        <ZuordnungAendernDialog
          siteId={site.id}
          component={repin}
          entities={data.entities}
          localSetup={data.localSetup}
          sources={sources}
          vorschlag={repinVorschlag}
          onClose={() => {
            setRepin(null);
            setRepinVorschlag(null);
          }}
          onSaved={() => {
            setRepin(null);
            setRepinVorschlag(null);
            reload();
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
            reload();
          }}
        />
      )}

      <GeraetGefahrenzone
        siteId={site.id}
        zustand={
          batterieAbmelden
            ? { kind: 'batterie', component: batterieAbmelden.component, folgen: batterieAbmeldenFolgen() }
            : null
        }
        name={batterieAbmelden?.name ?? ''}
        offen={batterieAbmelden != null}
        onSchliessen={() => setBatterieAbmelden(null)}
        onDone={() => {
          setBatterieAbmelden(null);
          reload();
        }}
      />

      {technikDrawer && catalog && (
        <EntityDrawer
          siteId={site.id}
          catalog={catalog}
          state={technikDrawer}
          onClose={() => setTechnikDrawer(null)}
          onSaved={() => {
            setTechnikDrawer(null);
            reload();
          }}
        />
      )}

      {technikAdopt && catalog && (
        <AdoptDrawer
          siteId={site.id}
          source={technikAdopt}
          catalog={catalog}
          onClose={() => setTechnikAdopt(null)}
          onAdopted={() => {
            setTechnikAdopt(null);
            reload();
          }}
        />
      )}
    </div>
  );

  /** Der EINE Bearbeiten-Ort eines Geräts: der Inline-Modus seiner Geräteseite. */
  function bearbeitenHref(g: AufbauGeraet): string | undefined {
    const k = g.karte;
    if (k.art === 'geraet') {
      const definition = components?.components.find(
        (row) =>
          Boolean(row.templateRef) &&
          (row.edgeSourceId === k.id || k.komponenten.some((c) => c.entityId === row.id)),
      );
      return portalManaged && boxRef && k.href && definition ? geraetBearbeitenHash(site.id, boxRef, k.id) : undefined;
    }
    if (k.art === 'ladepunkt') {
      const c = k.komponenten.find((x) => x.renameable && x.entityId);
      return boxRef && c ? geraetKomponenteBearbeitenHash(site.id, boxRef, k.id, c.entityId) : undefined;
    }
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Zustands-Punkte (Kurzblick)
// ---------------------------------------------------------------------------

const TON_PUNKT: Record<'ok' | 'warn' | 'off', string> = {
  ok: 'vp-health-ok',
  warn: 'vp-health-warn',
  off: 'vp-health-off',
};

// ---------------------------------------------------------------------------
// Kurzblick (E2)
// ---------------------------------------------------------------------------

interface TechnikSicht {
  entityFor: (entityId: string) => SiteEntity | null;
  strategiesFor: (entityId: string) => EntityStrategy[];
  topology: SiteTopology | null;
  onEdit: (entity: SiteEntity) => void;
  onAdopt: (source: AdoptableSource) => void;
  onChanged: () => void;
}

const HEALTH_TON: Record<ComponentHealth, 'ok' | 'warn' | 'off'> = {
  ok: 'ok',
  stale: 'warn',
  never: 'off',
  unknown: 'off',
};

/** Die §14a-Erklärung, einmal, dort, wo die maßgebliche Messung steht. */
const PARAGRAF_14A =
  'Am maßgeblichen Netzanschluss zählt, was Sie beziehen und einspeisen. Verlangt Ihr ' +
  'Netzbetreiber kurzzeitig weniger Bezug (§ 14a EnWG), hält VoltPilot diese Grenze ein.';

function Kurzblick({
  siteId,
  geraet,
  box,
  actionsFor,
  renameHrefFor,
  sofortFor,
  ohneMesswertFor,
  onSofort,
  onFreigabe,
  onRepin,
  onRemove,
  onAbmeldenBatterie,
  onUebernehmen,
  technik,
  mehrfachGesperrt,
}: {
  siteId: string;
  geraet: AufbauGeraet;
  box: AufbauBox | null;
  actionsFor: (c: PlantComponent) => { canRepin: boolean; canDelete: boolean; battery: boolean };
  renameHrefFor: (c: PlantComponent) => string | null;
  sofortFor: (c: PlantComponent) => Consumer | null;
  ohneMesswertFor: (c: PlantComponent) => { badge: string; satz: string } | null;
  onSofort: (consumer: Consumer, action: SofortAktion) => void;
  onFreigabe: (c: PlantComponent) => void;
  onRepin: (c: PlantComponent) => void;
  onRemove: (c: PlantComponent) => void;
  onAbmeldenBatterie: (c: PlantComponent) => void;
  onUebernehmen: (q: AdoptableSource) => void;
  technik: TechnikSicht | null;
  mehrfachGesperrt: boolean;
}) {
  const k = geraet.karte;
  const komponenten = k.komponenten;
  return (
    <div className="vp-auf-kb">
      <p className="vp-auf-kb-sub">
        {geraet.unterzeile}
        {/* GE-1: der Weg steht am Gerät — der Kurzblick nennt ihn und die Box, die ihn liest. */}
        {geraet.anbindungText ? ` · ${geraet.anbindungText}` : ''}
        {box ? ` · an ${box.name}` : ''}
      </p>
      <p className="vp-auf-kb-zustand">
        <span className={`vp-health-dot ${TON_PUNKT[geraet.ton]}`} />
        {geraet.zustand}
      </p>
      {k.zusatz && <p className="vp-auf-kb-notiz">{k.zusatz}</p>}

      {k.art === 'neu' && k.quelle && (
        <div className="vp-auf-kb-aktionen">
          <Recht aktion="geraet.einrichten" kurz={mehrfachGesperrt}><button type="button" className="vp-btn vp-btn--primary vp-btn--sm" onClick={() => onUebernehmen(k.quelle as AdoptableSource)}>
            Übernehmen
          </button></Recht>
          {technik && (
            <button type="button" className="vp-auf-technik-add" onClick={() => technik.onAdopt(k.quelle as AdoptableSource)}>
              technisch übernehmen
            </button>
          )}
        </div>
      )}

      {komponenten.length > 0 && (
        <ul className="vp-auf-kb-liste" aria-label="Was dieses Gerät misst">
          {komponenten.map((c) => (
            <KomponenteZeile
              key={c.id}
              siteId={siteId}
              component={c}
              zeigeName={komponenten.length > 1 || c.label !== geraet.titel}
              geraetHref={k.href}
              actions={actionsFor(c)}
              renameHref={renameHrefFor(c)}
              sofort={sofortFor(c)}
              ohneMesswert={ohneMesswertFor(c)}
              onSofort={onSofort}
              onFreigabe={onFreigabe}
              onRepin={onRepin}
              onRemove={onRemove}
              onAbmeldenBatterie={onAbmeldenBatterie}
              technik={technik}
              mehrfachGesperrt={mehrfachGesperrt}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function KurzblickFuss({ geraet, editHref }: { geraet: AufbauGeraet; editHref: string | undefined }) {
  const href = geraet.karte.href;
  return (
    <div className="vp-auf-kb-fuss">
      {href && !geraet.einheit ? (
        <p className="vp-auf-kb-register">Register lesen und schreiben Sie auf der Geräteseite.</p>
      ) : null}
      <div className="vp-auf-kb-knoepfe">
        {editHref && (
          <a className="vp-btn vp-btn--outline vp-btn--sm" href={editHref}>
            <Icon name="pencil" size={15} /> Bearbeiten
          </a>
        )}
        {href && (
          <a className="vp-btn vp-btn--primary vp-btn--sm" href={href}>
            Geräteseite öffnen <Icon name="chevron-right" size={15} />
          </a>
        )}
      </div>
    </div>
  );
}

function KomponenteZeile({
  siteId,
  component: c,
  zeigeName,
  geraetHref,
  actions,
  renameHref,
  sofort,
  ohneMesswert,
  onSofort,
  onFreigabe,
  onRepin,
  onRemove,
  onAbmeldenBatterie,
  technik,
  mehrfachGesperrt,
}: {
  siteId: string;
  component: PlantComponent;
  zeigeName: boolean;
  geraetHref: string | null;
  actions: { canRepin: boolean; canDelete: boolean; battery: boolean };
  renameHref: string | null;
  sofort: Consumer | null;
  ohneMesswert: { badge: string; satz: string } | null;
  onSofort: (consumer: Consumer, action: SofortAktion) => void;
  onFreigabe: (c: PlantComponent) => void;
  onRepin: (c: PlantComponent) => void;
  onRemove: (c: PlantComponent) => void;
  onAbmeldenBatterie: (c: PlantComponent) => void;
  technik: TechnikSicht | null;
  mehrfachGesperrt: boolean;
}) {
  const entity = technik && c.entityId ? technik.entityFor(c.entityId) : null;
  // Was das Paket nicht steuern darf, legt der Aufbau als „nur sehen“ an: kein Sofort-Schalter, keine Freigabe, keine Regel.
  const paket = usePaket();
  const ziel = komponentenSteuerZiel(c);
  const nurSehen = ziel != null && !darfSteuern(paket, ziel);
  const regelBruecke = !nurSehen && bietetRegelBruecke({
    entityId: c.entityId,
    label: c.label,
    channels: c.channels.map((m) => ({ channel: m.raw })),
  });
  const freigabeAnzeige =
    c.schaltbar || c.freigabeFaehig ? freigabeZustand({ schaltbar: c.schaltbar, quelle: c.freigabeQuelle }) : null;
  const hatMehr =
    (!nurSehen && sofort != null) ||
    (!nurSehen && c.freigabeFaehig) ||
    regelBruecke ||
    c.entityId != null ||
    (c.role === 'storage' && geraetHref != null) ||
    (!c.orphaned && (actions.canRepin || actions.canDelete || actions.battery)) ||
    entity != null ||
    c.channels.length > 0;
  return (
    <li className="vp-auf-kb-zeile" data-komponente={c.id}>
      <div className="vp-auf-kb-kopf">
        <span className={`vp-health-dot ${TON_PUNKT[HEALTH_TON[c.health]]}`} />
        <span className="vp-auf-kb-label">
          {zeigeName ? c.label : 'Messwert'}
          {c.primary && <InfoTip title="Maßgebliche Messung">{PARAGRAF_14A}</InfoTip>}
        </span>
        {renameHref && (
          <a className="vp-auf-stift" href={renameHref} aria-label={`„${c.label}“ umbenennen`}>
            <Icon name="pencil" size={14} />
          </a>
        )}
        <span className={`vp-auf-kb-wert${c.reading ? '' : ' is-leer'}`}>
          {c.reading ? fmtNum(c.reading.value, c.reading.unit) : NO_DATA}
          {c.reading?.caption && <small>{c.reading.caption}</small>}
        </span>
      </div>
      {(c.control || freigabeAnzeige || ohneMesswert || (c.measuredVia && c.reading == null)) && (
        <div className="vp-auf-kb-marken">
          {c.control && !nurSehen && (
            <span className="vp-auf-marke is-ok">
              <Icon name="shield" size={12} /> {CONTROL_BADGE}
            </span>
          )}
          {freigabeAnzeige && (
            <span className={`vp-auf-marke is-${freigabeAnzeige.ton}`} title={freigabeAnzeige.satz}>
              <Icon name={freigabeAnzeige.ton === 'ok' ? 'zap' : 'shield'} size={12} /> {freigabeAnzeige.wort}
            </span>
          )}
          {ohneMesswert && (
            <span className="vp-auf-marke is-warn" title={ohneMesswert.satz}>
              <Icon name="alert-triangle" size={12} /> {ohneMesswert.badge}
            </span>
          )}
          {c.measuredVia && c.reading == null && <span className="vp-auf-marke">{c.measuredVia}</span>}
        </div>
      )}
      {ohneMesswert && <p className="vp-auf-kb-notiz">{ohneMesswert.satz}</p>}
      {c.orphaned && (
        <div className="vp-auf-kb-verwaist">
          <Icon name="alert-triangle" size={14} />
          <span>nicht mehr mit einem gemeldeten Gerät verbunden</span>
          {actions.canRepin && (
            <Recht aktion="geraet.einrichten" kurz={mehrfachGesperrt}><button type="button" className="vp-btn vp-btn--outline vp-btn--sm" onClick={() => onRepin(c)}>
              wieder verbinden
            </button></Recht>
          )}
          {actions.canDelete && (
            <Recht aktion="komponente.loeschen" kurz={mehrfachGesperrt}><button type="button" className="vp-btn vp-btn--sm vp-auf-gefahr" onClick={() => onRemove(c)}>
              löschen
            </button></Recht>
          )}
        </div>
      )}
      {hatMehr && (
        <details className="vp-auf-kb-mehr">
          <summary>
            <Icon name="chevron-right" size={13} /> Mehr zu {zeigeName ? c.label : 'diesem Gerät'}
          </summary>
          {c.channels.length > 0 && (
            <span className="vp-auf-kb-kanaele">
              {c.channels.map((ch) => (
                <span key={ch.raw} title={ch.raw}>
                  {ch.label}
                </span>
              ))}
            </span>
          )}
          <span className="vp-auf-kb-aktionen">
            {sofort && !nurSehen &&
              sofortAktionen({ connected: true, hasOverride: false }).map((a) => (
                <Recht aktion="handeingriff.setzen" key={a} kurz={mehrfachGesperrt}><button key={a} type="button" className="vp-auf-aktion" onClick={() => onSofort(sofort, a)}>
                  <Icon name="zap" size={13} /> {SOFORT_LABEL[a]}
                </button></Recht>
              ))}
            {c.freigabeFaehig && !nurSehen && (
              <Recht aktion={['freigabe.erteilen', 'schalttest.durchfuehren']} kurz={mehrfachGesperrt}><button type="button" className="vp-auf-aktion" onClick={() => onFreigabe(c)}>
                <Icon name="zap" size={13} /> {c.schaltbar ? 'Steuerung dieses Geräts' : 'Steuern freigeben'}
              </button></Recht>
            )}
            {regelBruecke && (
              <Recht aktion="betriebsweise.aendern" kurz={mehrfachGesperrt}><a className="vp-auf-aktion" href={regelBrueckeHash(siteId, c.entityId)}>
                <Icon name="zap" size={13} /> {REGEL_BRUECKE_LABEL}
              </a></Recht>
            )}
            {c.entityId && (
              <a className="vp-auf-aktion" href={befehleHash(siteId, c.entityId)}>
                <Icon name="shield" size={13} /> {BEFEHLE_LABEL}
              </a>
            )}
            {c.role === 'storage' && geraetHref && (
              <a className="vp-auf-aktion" href={abschnittHash(geraetHref, 'buehne', SPEICHER_KACHEL)}>
                <Icon name="battery" size={13} /> {SPEICHER_BLATT_LABEL}
              </a>
            )}
            {!c.orphaned && actions.canRepin && (
              <Recht aktion="geraet.einrichten" kurz={mehrfachGesperrt}><button type="button" className="vp-auf-aktion" onClick={() => onRepin(c)}>
                <Icon name="link" size={13} /> Zuordnung ändern
              </button></Recht>
            )}
            {!c.orphaned && actions.canDelete && (
              <Recht aktion="komponente.loeschen" kurz={mehrfachGesperrt}><button type="button" className="vp-auf-aktion is-gefahr" onClick={() => onRemove(c)}>
                <Icon name="trash" size={13} /> Komponente löschen
              </button></Recht>
            )}
            {/* battery-hybrid: nie ein toter Knopf für die geschützte Grundausstattung - der eine Weg,
                der sie wirklich entfernt (E1), derselbe wie auf der Geräteseite. Die Rückfrage dahinter
                heißt nach dem Gerät dieses Kurzblicks (vp-wr-loeschen-2). */}
            {!c.orphaned && actions.battery && (
              <Recht aktion="komponente.loeschen" kurz={mehrfachGesperrt}><button type="button" className="vp-auf-aktion is-gefahr" onClick={() => onAbmeldenBatterie(c)}>
                <Icon name="trash" size={13} /> Gerät entfernen …
              </button></Recht>
            )}
          </span>
          {technik && entity && (
            <TechnischeZeile
              entity={entity}
              siteId={siteId}
              strategies={technik.strategiesFor(entity.id)}
              topology={technik.topology}
              onEdit={() => technik.onEdit(entity)}
              onChanged={technik.onChanged}
            />
          )}
        </details>
      )}
    </li>
  );
}
