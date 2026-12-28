import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Card } from '../../designsystem/components/core/Card';
import { Icon } from '../../designsystem/components/core/Icon';
import { paketLandung } from '../ebenenNav';
import { usePaket } from '../paketKontext';
import { Modal } from '../../designsystem/components/shell/Modal';
import {
  ApiError,
  type BoxSoftwareUpdate,
  type ControlStatus,
  type CurtailmentStatus,
  type Device,
  type EdgeVersion,
  type Site,
  type SiteEntities,
  type SiteSource,
  type SiteTopology,
  type StandorteAmStichtag,
  type UemsDatenquelle,
  type UemsGemeinsameSteuerungZustand,
  type UemsGeraet,
} from '../api';
import { api } from '../apiVoll';
import { gemeinsameSteuerungAendern, wegDesWechsels } from '../uemsDatenquelle';
import { chargerName, type SiteCharging } from '../ladepunkte';
import {
  BOX_ROLLE,
  boxSeite,
  GERAETE_HINWEIS,
  SOFTWARE_LAEUFT_SATZ,
  type BoxSeiteView,
} from '../boxSeite';
import { aufbauDerAnlage, type BoxEintrag, type BoxGateway } from '../boxGeraete';
import { consumersApi } from '../consumers/consumersApi';
import type { Consumer } from '../consumers/types';
import type { Zeile } from '../geraetSeite';
import { GeraetBrotkrume } from '../components/GeraetBrotkrume';
import {
  ENTFERNEN_FARBE,
  GeraetRahmen,
  type BausteinInhalt,
  type TechnikTeil,
} from '../components/GeraetRahmen';
import { GeraetBuehne } from '../components/GeraetBuehne';
import { verbindungsStand } from '../boxVerbindung';
import { VERBINDUNG, WLAN_EINRICHTEN } from '../koppelTexte';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { AddDeviceDrawer, unclaimConsequences } from '../components/DeviceDrawers';
import { DatenquelleWechselDialogLazy as DatenquelleWechselDialog } from '../components/DatenquelleWechselDialogLazy';
import { DatenquelleAnlegen } from '../components/DatenquelleAnlegen';
import { Recht } from '../components/Recht';
import {
  GeraeteSuchenKnopf,
  GeraetesucheGrund,
  GeraetesucheLeer,
  LetzteSuche,
  useGeraetesucheLage,
  useGeraetesucheVerlauf,
} from '../components/GeraetesucheEinstieg';
import { EmptyState, ErrorState, TextSkeleton } from '../components/States';
import { anlageRoute, aufbauHash, boxSeiteHash, geraeteAkteHash, hashForRoute, pageRoute } from '../nav';
import { einstellungenHash } from '../settingsNav';
import { UEMS_GATEWAY_ANBINDEN, UEMS_GERAETE_SUCHEN } from '../glossar';
import {
  aufzeichnungSeit,
  genauigkeitsSatz,
  GERAETE_BEFEHLE,
} from '../befehle';
import { BefehleVerlauf, useBefehleVerlauf } from '../components/BefehleVerlauf';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { useAnlagensteuerung } from '../useAnlagensteuerung';
// LIVE: die Box-Seite zeigt gemessene Ist-Werte und Steuer-Rückmeldungen.
import { LIVE_POLL_MS } from '../pollCadence';
import { showTechnicalLayer, useRollen } from '../rollen';
import './GeraetSeite.css';
import './BoxSeite.css';
// Die nummerierten Handgriffe teilt die Box-Seite mit der Geräteseite (vp-anlage-konzept-n1 §6.4/6.5).
import '../components/GeraetVerbindungPruefen.css';
import { isPlatformAdmin } from '../auth';

/**
 * Die BOX-Seite (`#/anlage/{siteId}/box[/{ref}]`, Scout
 * `vp-geraeteseite-rev-b8` §4.1 Gattung A · E3).
 *
 * <p>Die Box ist ein TOR, kein Gerät - und seit den Geräteseiten „Ein Blick,
 * eine Antwort" steht sie auf DEMSELBEN Kern wie jedes Gerät: ihre Bühne ist
 * die Kette Geräte → Box → VoltPilot, ihr Zusatz die GERÄTE als
 * Absprungliste, ihre Aktivität das, was sie überbringt. Software, Adresse im
 * Netzwerk und „Schutz &amp; Grenzen" stehen unter „Gerät &amp; Verbindung",
 * die Technik in ihrer eigenen Ansicht, das Entfernen als leiser Text-Knopf
 * am Ende von „Details" (S5) - kein eigenes Box-Menü mehr (§6.2/§6.5); „Weitere Aktionen"
 * bleibt, trägt aber nur noch die geteilte „Technik-Ansicht" wie jede Geräteseite.
 *
 * <p><b>Was hier bewusst FEHLT</b>, weil es die Box nie betraf: „Gelesene
 * Register" (ein Rechner hat keine), „Register schreiben" (der Auftrag ginge an
 * den Wechselrichter - sein Knopf wohnt auf SEINER Seite), Live-Werte und
 * „Misst &amp; steuert". Wer dorthin will, klickt das Gerät an - die Liste
 * steht direkt darüber.
 *
 * <p>Diese Datei RENDERT nur; jede Regel und jeder Satz liegt in der reinen
 * `src/boxSeite.ts`. Jeder Nebenabruf ist fail-soft.
 */
export function BoxSeiteSection({
  site,
  boxRef,
  devices,
  devicesFetchedAt = null,
  onDeviceRemoved,
}: {
  site: Site;
  /** Die Referenz aus der Adresse; null = die eine Box der Anlage. */
  boxRef: string | null;
  devices?: Device[];
  /** Bezugszeit der Geräteliste - die Box altert dagegen (`liveness.ts`). */
  devicesFetchedAt?: number | null;
  onDeviceRemoved?: () => void;
}) {
  const befehleImPaket = !paketLandung('befehle', usePaket());
  const eigene = (devices ?? []).filter((d) => d.siteId === site.id);
  const boxDevice = boxRef
    ? eigene.find((d) => d.externalRef === boxRef)
    : eigene.length === 1
      ? eigene[0]
      : undefined;
  // `rollen.standort` (Standort, aus `RechteStandort.Provider`) - NIE `site.id` (die Anlage):
  // eine Unterstützung ist nie auf eine einzelne Anlage zugewiesen, nur auf ihren Standort.
  const rollen = useRollen();

  const [data, setData] = useState<SiteEntities | null>(null);
  const [sources, setSources] = useState<SiteSource[] | null>(null);
  // Dieselben Abrufe wie Anlage › Aufbau (GE-4): die Geräte an der Box kommen aus DERSELBEN Zuordnung.
  const [topology, setTopology] = useState<SiteTopology | null>(null);
  const [consumers, setConsumers] = useState<Consumer[] | null>(null);
  // Die UEMS-Geräte: ihr `data_source_id` ist der einzige Verweis Weg → Gerät (GE-1); undefined = lädt, null = unbekannt.
  const [uemsGeraete, setUemsGeraete] = useState<UemsGeraet[] | null | undefined>(undefined);
  const [control, setControl] = useState<ControlStatus | null>(null);
  const [curtailment, setCurtailment] = useState<CurtailmentStatus | null>(null);
  const [edgeVersions, setEdgeVersions] = useState<EdgeVersion[] | null>(null);
  // Erstverbindung S2: das Update der Box beim ersten Verbinden (läuft gerade, oder wann es eingespielt wurde).
  const [software, setSoftware] = useState<BoxSoftwareUpdate | null>(null);
  const [charging, setCharging] = useState<SiteCharging | null>(null);
  const [datenquellen, setDatenquellen] = useState<UemsDatenquelle[] | null>(null);
  const [gemeinsameSteuerung, setGemeinsameSteuerung] = useState<UemsGemeinsameSteuerungZustand | null>(null);
  // Wohin der Wechsel einer Steuerquelle zu einem Mitglied führt (T6) — ohne Gemeinsame Steuerung der Bestand.
  const steuerquelleWeg = wegDesWechsels(true, gemeinsameSteuerung?.zustand ?? null, false, true);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [loeschen, setLoeschen] = useState<'purge' | 'entfernen' | null>(null);
  const [wechselQuelle, setWechselQuelle] = useState<UemsDatenquelle | null>(null);
  // „Datenquelle anlegen“ braucht den Standort der Anlage (Box-Wahl und Netzlage gelten je Standort).
  const [standorte, setStandorte] = useState<StandorteAmStichtag | null>(null);
  const [quelleAnlegen, setQuelleAnlegen] = useState(false);
  const [tauschOffen, setTauschOffen] = useState(false);
  // vp-anlage-konzept-n1 §6.5 (Scheibe S5): „WLAN neu einrichten" im Störfall - derselbe Weg wie
  // bei der Erstverbindung (`WLAN_EINRICHTEN`), nur als Erinnerung statt als Assistent.
  const [wlanOffen, setWlanOffen] = useState(false);

  useEffect(() => {
    let active = true;
    setData(null);
    setError(false);
    // Der EINE tragende Abruf - er trägt die Geräte-Liste, also die Seite.
    api.siteEntities(site.id).then(
      (d) => active && setData(d),
      () => active && setError(true),
    );
    const soft = <T,>(p: Promise<T | null>, set: (v: T | null) => void) => {
      void p.then(
        (v) => {
          if (active) set(v ?? null);
        },
        () => {
          if (active) set(null);
        },
      );
    };
    soft(api.siteSources(site.id), setSources);
    soft(api.topology(site.id), setTopology);
    soft(consumersApi.list(site.id), setConsumers);
    setUemsGeraete(undefined);
    void api.uemsGeraete(site.id).then(
      (a) => active && setUemsGeraete(a.geraete),
      () => active && setUemsGeraete(null),
    );
    soft(api.controlStatus(site.id), setControl);
    soft(api.curtailmentStatus(site.id), setCurtailment);
    soft(api.edgeVersions().then((antwort) => antwort.eintraege), setEdgeVersions);
    soft(api.siteChargers(site.id), setCharging);
    soft(api.gemeinsameSteuerung(site.id), setGemeinsameSteuerung);
    soft(api.standorte(), setStandorte);
    setNow(Date.now());
    return () => {
      active = false;
    };
  }, [site.id, boxDevice?.id, boxDevice?.externalRef, reloadKey]);

  useEffect(() => {
    if (!boxDevice?.id) return;
    let active = true;
    api.boxSoftwareUpdate(boxDevice.id).then(
      (u) => active && setSoftware(u),
      () => active && setSoftware(null),
    );
    return () => {
      active = false;
    };
  }, [boxDevice?.id, reloadKey]);

  // Die Wege aller Anlagen am Standort (wie im Aufbau): die Last einer Box zählt alles, was sie liest — auch für eine
  // Nachbaranlage. Bis die Standorte da sind, nur die eigene Anlage.
  // Gerätesuche (Bericht §4 „Einstiege", d1/m1/m8): Knopf, Grund und letzte Suche dieser Box.
  const sucheVerlauf = useGeraetesucheVerlauf(site.id, boxDevice?.id ?? null);
  const sucheLage = useGeraetesucheLage(
    boxDevice?.lastSeenAt ?? null,
    edgeVersions?.find((e) => e.deviceId === boxDevice?.id) ?? null,
    sucheVerlauf,
    now,
  );
  const standortDerAnlage = standorte?.standorte.find((st) => st.anlagen.some((a) => a.id === site.id)) ?? null;
  const anlagenIds = (standortDerAnlage ? standortDerAnlage.anlagen.map((a) => a.id) : [site.id]).join(',');
  useEffect(() => {
    let active = true;
    // Wie im Aufbau: fehlt die Antwort einer Anlage, fehlen genau ihre Wege, nie die der anderen.
    Promise.all(anlagenIds.split(',').map((id) => api.datenquellen(id).then((a) => a.datenquellen, () => [] as UemsDatenquelle[])))
      .then((listen) => active && setDatenquellen(listen.flat()));
    return () => {
      active = false;
    };
  }, [anlagenIds, reloadKey]);

  // Zustand UND Bezugszeit ZUSAMMEN (die `liveness.ts`-Lehre); ein Fehlschlag
  // lässt beides unberührt.
  useFreshnessPoll(() => {
    Promise.all([
      api.siteSources(site.id).catch(() => null),
      api.controlStatus(site.id).catch(() => null),
      api.curtailmentStatus(site.id).catch(() => null),
      api.siteChargers(site.id).catch(() => null),
      api.topology(site.id).catch(() => null),
    ]).then(([s, c, cu, ch, t]) => {
      if (s !== null) setSources(s);
      if (t !== null) setTopology(t);
      setControl(c);
      setCurtailment(cu);
      if (ch !== null) setCharging(ch);
      setNow(Date.now());
    });
  }, LIVE_POLL_MS);

  const anlagenNamen = useMemo(
    () => new Map((standortDerAnlage?.anlagen ?? []).map((a) => [a.id, a.name])),
    [standortDerAnlage],
  );
  // GE-3: die Wechselrichter hinter einer Anlagensteuerung zählen hier wie im Aufbau (dieselbe Zählweise).
  const steuerungen = useAnlagensteuerung(site.id, true, false);
  const view: BoxSeiteView | null = useMemo(() => {
    if (!data) return null;
    const anlage = aufbauDerAnlage({
      siteId: site.id,
      siteName: site.name,
      entities: data,
      topology,
      sources,
      charging,
      consumers,
      devices: devices ?? [],
      devicesFetchedAt,
      datenquellen,
      uemsGeraete,
      anlagensteuerungen: { liste: steuerungen.liste, werte: steuerungen.werte },
      now,
    });
    return boxSeite({
      ref: boxRef,
      siteName: site.name,
      siteId: site.id,
      devices: devices ?? [],
      devicesFetchedAt,
      edgeVersions,
      software,
      control,
      curtailment,
      anlage,
      zuordnung: uemsGeraete != null,
      localSetup: data.localSetup,
      datenquellen,
      anlagenNamen,
      now,
    });
  }, [
    data, boxRef, site.name, site.id, devices, devicesFetchedAt, edgeVersions, software, control,
    curtailment, topology, sources, charging, consumers, datenquellen, uemsGeraete, anlagenNamen, now,
    steuerungen.liste, steuerungen.werte,
  ]);

  // DERSELBE Verlauf wie überall - der Server entscheidet weiterhin, was der
  // Box gehört (`?device=`); die Fläche schneidet nichts selbst zurecht.
  const verlauf = useBefehleVerlauf({ siteId: site.id, geraetRef: boxDevice?.externalRef ?? null });

  const anlageHref = hashForRoute(anlageRoute(site.id));

  return (
    <div className="vp-geraet vp-box">
      {/* GENAU EIN Rückweg. Im GEFUNDENEN Fall trägt ihn der Kern selbst -
          hier steht die Brotkrume nur über den Lade-/Fehler-/Leer-Zuständen,
          damit auch die einen Rückweg haben. */}
      {!(view && view.gefunden) && (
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
            message="Diese Box konnte nicht geladen werden."
            onRetry={() => setReloadKey((k) => k + 1)}
          />
        </Card>
      )}

      {view && !view.gefunden && (
        <Card padding="lg" radius="lg">
          <EmptyState
            icon="cpu"
            category="primary"
            title="Diese Box ist hier nicht (mehr) zu finden"
            description={view.grund ?? ''}
          />
          {view.auswahl.length > 0 && (
            <div className="vp-box-auswahl" aria-label="VoltPilot-Box wählen">
              {view.auswahl.map((b) => (
                <a key={b.ref} href={boxSeiteHash(site.id, b.ref)}>
                  {b.name}<Icon name="chevron-right" size={14} />
                </a>
              ))}
            </div>
          )}
        </Card>
      )}

      {view && view.gefunden && view.geraete && (() => {
        const verbunden = view.zustand.ton === 'ok';
        const block = view.geraete;
        const software = view.kacheln.find((k) => k.key === 'software');
        const notAus = view.grenzen.find((z) => z.label === 'Not-Aus' && z.ton === 'warn') ?? null;

        // --- Jetzt: die Kette Geräte → Box → VoltPilot -----------------------
        // vp-anlage-konzept-n1 §6.5 (Scheibe S5): „Ihre Box wählt VoltPilot selbst an …" ist Fachwort-Satz, der
        // zweimal auf der Seite stand (B. heute); er bleibt unter „Details" (`detailZeilen`), die Bühne trägt
        // nur noch IHREN einen Satz. Offline tritt „Die Box erreicht das Internet nicht." an seine Stelle.
        const buehne: BausteinInhalt = {
          inhalt: verbunden ? (
            <GeraetBuehne
              zahl={{
                zahl: view.zustand.wort.charAt(0).toUpperCase() + view.zustand.wort.slice(1),
                einheit: null,
                wort: null,
                ton: view.zustand.ton,
                key: 'verbindung',
              }}
              satz={view.buehneSatz}
              satzTon={view.zustand.ton}
              grafik={{ art: 'box', verbunden, geraete: block.anzahl ?? 0 }}
              // Die Software-Version steht in „Gerät & Verbindung" (auch im
              // Kurztext) - nur eine WARNUNG zu ihr gehört auf die Bühne.
              chips={software && software.ton === 'warn' ? [{
                key: 'software', label: 'Software', wert: software.wert, wort: null, ton: 'warn',
              }] : []}
              zeilen={notAus ? [`${notAus.label}: ${notAus.wert}`] : []}
            />
          ) : (
            <div className="vp-box-offline" data-testid="box-offline">
              {/* vp-anlage-konzept-n1 §6.5 (Scheibe S5, Review 1): keine zweite Überschrift „Meldet sich
                  gerade nicht" - der Kopf trägt das schon als Live-Punkt; hier sagt EIN Satz, was fehlt. */}
              <GeraetBuehne
                zahl={null}
                satz={null}
                grafik={{ art: 'box', verbunden: false, geraete: block.anzahl ?? 0 }}
              />
              <p className="vp-box-offline-titel">Die Box erreicht das Internet nicht.</p>
              <ol className="vp-verbindung-tipps">
                {['Leuchtet die Box?', 'Neuer Router oder neues WLAN-Passwort?', 'Stecker ziehen, 10 Sek. warten, wieder einstecken.']
                  .map((t, i) => (
                    <li key={i}><span className="n">{i + 1}</span><span>{t}</span></li>
                  ))}
              </ol>
              <button type="button" className="vp-btn vp-btn--primary vp-btn--md" onClick={() => setWlanOffen(true)}>
                <Icon name="wifi" size={16} /> WLAN neu einrichten
              </button>
            </div>
          ),
        };

        // --- Status: Internet · Software · Geräte suchen (vp-anlage-konzept-n1 §6.5) ------------------------
        const internet = boxDevice ? verbindungsStand(boxDevice, new Date(now)) : { art: null, schwach: false };
        // vp-anlage-konzept-n1 §6.5 (Review 1 e): „noch nicht" statt „nicht" - dieselbe Ehrlichkeits-Regel wie
        // „Ein Soll-Stand ist noch nicht hinterlegt" (boxSeite.ts): unbekannt ist nie eine endgültige Null.
        const internetWert = internet.art === 'kabel'
          ? VERBINDUNG.kabel
          : internet.art === 'wlan'
            ? (internet.schwach ? VERBINDUNG.wlanSchwach : VERBINDUNG.wlanGut)
            : 'noch nicht gemeldet';
        // „wird aktualisiert" nur, wenn die Box das WIRKLICH gerade tut (Erstverbindung S2,
        // SOFTWARE_LAEUFT_SATZ); ein `ton === 'off'` ohne diesen Satz heißt „nicht bewertbar" (kein
        // Soll-Stand oder kein Register-Eintrag) - nie „wird geprüft", das behauptete eine laufende Prüfung.
        const softwareWert = software?.ton === 'ok'
          ? 'aktuell'
          : software?.ton === 'warn'
            ? 'Update verfügbar'
            : software?.satz === SOFTWARE_LAEUFT_SATZ ? 'wird aktualisiert' : 'nicht bewertbar';
        const status: BausteinInhalt = {
          titel: 'Box',
          inhalt: (
            <ul className="vp-box-status-liste" data-testid="box-status">
              <li className="vp-box-status-zeile">
                <span className="vp-box-status-lab">Internet</span>
                <span className={`vp-box-status-wert${internet.schwach ? ' is-warn' : ''}`}>{internetWert}</span>
              </li>
              <li className="vp-box-status-zeile">
                <span className="vp-box-status-lab">Software</span>
                <span className={`vp-box-status-wert${software?.ton === 'warn' ? ' is-warn' : ''}`}>{softwareWert}</span>
              </li>
              <li className="vp-box-status-zeile">
                <span className="vp-box-status-lab">
                  {UEMS_GERAETE_SUCHEN}
                  {/* Review 2, dritte Runde auf PR #2069 (Punkt 2): läuft eine Suche schon, zeigt die
                      Zeile selbst den kurzen Zustand - der lange Satz (seit wann, von wem) steht unter
                      „Details", nicht mehr in der Karte „Box". */}
                  {sucheLage.art === 'laeuft' && <small> · läuft</small>}
                </span>
                {boxDevice
                  ? <GeraeteSuchenKnopf siteId={site.id} boxId={boxDevice.id} lage={sucheLage} grundId="box-geraetesuche-grund" />
                  : <span className="vp-box-status-wert">—</span>}
              </li>
              {/* Leitsatz 6 (kein toter Knopf ohne Grund): ist „Geräte suchen" gesperrt, steht der Grund
                  direkt daneben - nicht erst unter „Details" (Review 1 c betraf Liste/Verlauf, nicht dies).
                  Läuft die Suche schon, ist der Knopf nicht gesperrt (er führt zum Mitansehen) - der lange
                  Satz braucht hier keinen Platz mehr (Review 2, dritte Runde, Punkt 2). Offline sagt der
                  Kopf-Chip „meldet sich gerade nicht" schon - hier steht nur noch der Rest, derselbe
                  Platzhalter `id`, damit `aria-describedby` am gesperrten Knopf gültig bleibt (Punkt 3). */}
              {boxDevice && !view.geraeteLeer && sucheLage.art !== 'laeuft' && (
                <li className="vp-box-status-grund">
                  {sucheLage.art === 'offline' ? (
                    <p className="vp-gs-einstieg-grund is-offline" id="box-geraetesuche-grund">
                      <span className="vp-health-dot vp-health-off" aria-hidden="true" />
                      <span>Gesucht wird auf der Box selbst – sobald sie wieder verbunden ist, geht es.</span>
                    </p>
                  ) : (
                    <GeraetesucheGrund lage={sucheLage} id="box-geraetesuche-grund" />
                  )}
                </li>
              )}
              {/* Keine Geräte an dieser Box: der große Einstieg „Geräte suchen" (m1) ist die einzige
                  Handlung, die jetzt zählt - er bleibt sichtbar, nicht unter „Details" (Review 1 c nannte
                  nur Liste, Suchverlauf und den Satz „Messwerte, Register …", nie den Leerzustand selbst). */}
              {view.geraeteLeer && (
                <li className="vp-box-status-leer">
                  {boxDevice
                    ? <GeraetesucheLeer siteId={site.id} boxId={boxDevice.id} satz={view.geraeteLeer} lage={sucheLage} />
                    : <p className="vp-note">{view.geraeteLeer}</p>}
                </li>
              )}
            </ul>
          ),
        };

        // --- Zusatz: „Geräte an dieser Box" (GE-4) — dieselben Kästen wie im Aufbau unter dieser Box ---------
        // Der Weg (AP-06-Datenquelle) ist keine eigene Zeile mehr: er steht am Gerät (Anbindung und Last), als
        // Gateway mit den Geräten dahinter oder als „Anschluss ohne Gerät". Den Box-Wechsel trägt die Zeile, deren
        // Weg es ist — beim Gateway gilt er für alle Geräte dahinter.
        const wegAktion = (quelleId: string | null, name: string) => {
          const q = quelleId ? datenquellen?.find((d) => d.id === quelleId) : undefined;
          if (!q) return null;
          // AP-15 IP-26: der Weg zu einem Mitglied — vor dem Scharfschalten bleibt der Knopf, der Server urteilt je
          // Ziel-Box; scharf oder angehalten nur „Gemeinsame Steuerung ändern“.
          if (q.steuerquelle && steuerquelleWeg !== 'innerhalb_der_gemeinsamen_steuerung') {
            return steuerquelleWeg === 'gemeinsame_steuerung_aendern'
              ? <small data-testid="steuerquelle-weg">
                <a href={einstellungenHash(site.id, 'gemeinsam')}>{gemeinsameSteuerungAendern(q.kennzeichen)}</a>
              </small>
              : <small>Diese Quelle steuert — ihre Box kann erst mit der gemeinsamen Optimierung mehrerer Boxen wechseln.</small>;
          }
          return (
            <Recht aktion="datenquelle.zustaendigkeit"><button type="button" className="vp-box-quellen-aktion"
              aria-label={`Zuständige Box wechseln für ${name}`} onClick={() => setWechselQuelle(q)}>
              Zuständige Box wechseln
            </button></Recht>
          );
        };
        const liste = block.eintraege.length + block.gateways.length + block.offen.length > 0;
        // vp-anlage-konzept-n1 §6.5 (Scheibe S5, Review 1): die Geräte an dieser Box stehen nicht mehr im
        // ersten Blick - der Baum auf der Anlage-Seite zeigt sie schon, je nach Box. Hier bleibt nur die
        // Zeile „Geräte suchen" (Baustein „Box", oben); Liste, Suchgrund und Suchverlauf ziehen unter
        // „Details". Der Auslöser, sein Grund und der große Leerzustand-Einstieg stehen nur noch im
        // Baustein „Box" (zwei gleiche Knöpfe/Gründe wären einer zu viel; beide bleiben sichtbar,
        // Leitsatz 6 bzw. m1).
        const geraeteBlock = (
            <div className="vp-box-geraete-block" data-testid="box-geraete-block">
              {block.summe && <p className="vp-box-last" data-testid="box-last">{block.summe}</p>}
              {block.summeLeer && <p className="vp-note">{block.summeLeer}</p>}
              {liste && (
                <ul className="vp-geraet-liste vp-box-liste" data-testid="box-geraete">
                  {block.eintraege.map((e) => (
                    <BoxEintragZeile key={e.id} eintrag={e} aktion={wegAktion(e.quelleId, e.titel)} />
                  ))}
                  {block.gateways.map((w) => (
                    <li key={w.id} className="vp-box-weg is-gateway" data-box-weg={w.kennzeichen}>
                      <BoxGatewayZeile gateway={w} />
                      <div className="vp-box-zeile-aktion">{wegAktion(w.id, w.titel)}</div>
                      <ul className="vp-box-gateway-geraete" aria-label={`Geräte hinter ${w.titel}`}>
                        {w.geraete.map((e) => <BoxEintragZeile key={e.id} eintrag={e} aktion={null} />)}
                      </ul>
                    </li>
                  ))}
                  {block.offen.map((w) => (
                    <li key={w.id} className="vp-box-weg is-offen" data-box-weg={w.kennzeichen}>
                      <div className="vp-geraet-zeile vp-box-geraet">
                        <span className={`vp-health-dot vp-health-${w.ton}`} />
                        <span className="tx">
                          <span className="nm">{w.titel}</span>
                          <span className="an">{w.weg}</span>
                          <span className="st">{w.zustand}</span>
                        </span>
                      </div>
                      <div className="vp-box-zeile-aktion">
                        {/* Ein Ort zum Anlegen: das Gerät entsteht im Aufbau (`?neu=geraet`). */}
                        <Recht aktion="geraet.einrichten">
                          <a className="vp-box-quellen-aktion" href={aufbauHash(site.id, 'geraet')}
                            aria-label={`Gerät an Anschluss ${w.kennzeichen} hinzufügen`}>
                            Gerät hinzufügen
                          </a>
                        </Recht>
                        {wegAktion(w.id, `Anschluss ${w.kennzeichen}`)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {block.gemeldet > 0 && (
                <p className="vp-note">
                  {block.gemeldet === 1
                    ? 'Die Box meldet ein weiteres Gerät, das noch nicht übernommen ist.'
                    : `Die Box meldet ${block.gemeldet} weitere Geräte, die noch nicht übernommen sind.`}{' '}
                  <a href={aufbauHash(site.id)}>Im Aufbau übernehmen</a>
                </p>
              )}
              {block.zuordnungUnbekannt && (
                <p className="vp-note">
                  Welches Gerät hinter den Anschlüssen dieser Box steht, ist gerade nicht bekannt — ihre Last zählt oben mit.
                </p>
              )}
              {block.fremd && <p className="vp-note">{block.fremd}</p>}
              {liste && <p className="vp-note">{GERAETE_HINWEIS}</p>}
              {boxDevice && <LetzteSuche siteId={site.id} boxId={boxDevice.id} verlauf={sucheVerlauf} jetzt={now} />}
              {/* Datenquellen entstehen hier, an der Box, die sie liest — nicht mehr nur im Messen-Assistenten.
                  GE-6 (GD-5): von Hand ist das ein Gateway oder Logger; ein einzelnes Gerät kommt über „Gerät hinzufügen“. */}
              {standortDerAnlage && (
                <Recht aktion="datenquelle.bearbeiten"><button type="button" className="vp-box-quellen-aktion" onClick={() => setQuelleAnlegen(true)}>
                  <Icon name="plus" size={14} /> {UEMS_GATEWAY_ANBINDEN}
                </button></Recht>
              )}
            </div>
        );

        // --- Aktivität: was die Box ÜBERBRINGT --------------------------------
        // vp-anlage-konzept-n1 §6.5 (Scheibe S5): „Aktivität" zieht unter „Details" - kein
        // eigener Baustein mehr, Internet und Software stehen jetzt sichtbar oben (Baustein „Box").
        const history = verlauf.history;

        // --- Gerät & Verbindung ------------------------------------------------
        // vp-anlage-konzept-n1 §6.5 (Scheibe S5, Review 1): die Kennung ist keine Angabe für den
        // ersten Blick (sie steht auf dem Aufkleber der Box) - sie zieht in "Details", wie bei
        // jedem anderen Gerät auch (GeraetRahmen.kennung bleibt deshalb leer).
        const netzwerk = view.kacheln.find((k) => k.key === 'netzwerk');
        const detailZeilen: Zeile[] = [
          { label: 'Kennung', wert: view.kennung, mono: true },
          ...(netzwerk ? [{
            label: netzwerk.label,
            wert: netzwerk.wert,
            detail: [netzwerk.satz, ...netzwerk.zeilen].filter(Boolean).join(' ') || null,
            ton: netzwerk.ton === 'warn' ? 'warn' as const : null,
            mono: netzwerk.mono,
          }] : []),
        ];
        const details = {
          kurz: netzwerk && netzwerk.ton !== 'off' ? netzwerk.wert : null,
          inhalt: (
            <>
              <ZeilenListe zeilen={detailZeilen} />
              {view.faehigkeiten && (
                <div className="vp-box-faehigkeiten" data-testid="box-faehigkeiten">
                  <b>{view.faehigkeiten}</b>
                  {/* Die Software-Seite ist eine Plattform-Seite: einen Kunden leitete der Link still zur Übersicht. */}
                  {view.updateNoetig && isPlatformAdmin() && (
                    <a href={hashForRoute(pageRoute('edge-updates'))}>
                      Update planen <Icon name="chevron-right" size={14} />
                    </a>
                  )}
                </div>
              )}
              {netzwerk?.url && (
                <p className="vp-geraet-sec-sub">
                  <a className="vp-box-oberflaeche" href={netzwerk.url} target="_blank" rel="noreferrer">
                    Lokale Oberfläche öffnen <Icon name="chevron-right" size={14} />
                  </a>
                </p>
              )}
              <h3 className="vp-box-zwischen">Geräte an dieser Box</h3>
              {sucheLage.art === 'laeuft' && (
                <p className="vp-gs-einstieg-grund is-laeuft">
                  <span className="vp-health-dot vp-health-ok" aria-hidden="true" />
                  <span>{sucheLage.satz}</span>
                </p>
              )}
              {geraeteBlock}
              <h3 className="vp-box-zwischen">Aktivität</h3>
              <p className="vp-note">
                {GERAETE_BEFEHLE}{' '}
                {aufzeichnungSeit(history?.recordingSince ?? null)}
                {' · '}
                {genauigkeitsSatz(history?.accuracySeconds ?? 15)}
              </p>
              <BefehleVerlauf state={verlauf} max={3} />
              {befehleImPaket && (
                <p className="vp-geraet-sec-sub">
                  <a href={hashForRoute(anlageRoute(site.id, 'befehle'))}>
                    Alle Befehle ansehen <Icon name="chevron-right" size={14} />
                  </a>
                </p>
              )}
              <h3 className="vp-box-zwischen">Schutz &amp; Grenzen der ganzen Anlage</h3>
              {view.grenzenLeer && <p className="vp-note">{view.grenzenLeer}</p>}
              <ZeilenListe zeilen={view.grenzen} />
              {/* vp-anlage-konzept-n1 §6.5 (Scheibe S5): kein eigenes Box-Menü mehr (§6.2) -
                  das UNUMKEHRBARE steht ganz am Ende von „Details", bewusst nicht neben
                  „Box tauschen"/„Box entfernen" im ersten Blick (selten, zerstörend). */}
              {boxDevice && (
                <p className="vp-box-loeschen-zeile">
                  <Recht aktion="aufzeichnungen.loeschen">
                    <button
                      type="button"
                      className="vp-linklike"
                      style={{ color: ENTFERNEN_FARBE }}
                      onClick={() => setLoeschen('purge')}
                    >
                      Datenaufzeichnungen löschen …
                    </button>
                  </Recht>
                </p>
              )}
            </>
          ),
        };

        // --- Technik & Diagnose -------------------------------------------------
        const technik: TechnikTeil[] = [{ id: 'rohdaten', inhalt: <ZeilenListe zeilen={view.technik} /> }];
        {/* E4 = A (Konzept `vp-adminview-konzept-k1` §4.6, Scheibe S2): die
            Admin-Karten und die Fernwartungs-Karte entfallen hier - jeder
            Box-Fakt hat seither genau EINEN Ort, die Geräteakte. */}
        if (showTechnicalLayer(rollen.standort) && boxDevice) {
          technik.push({
            id: 'plattform',
            inhalt: (
              <div data-testid="box-admin">
                <a className="vp-box-oberflaeche" href={geraeteAkteHash(boxDevice.externalRef)}>
                  In der Geräteakte öffnen <Icon name="chevron-right" size={14} />
                </a>
              </div>
            ),
          });
        }

        // vp-anlage-konzept-n1 §6.5 (Scheibe S5): „Box tauschen" und „Box entfernen" stehen als
        // leise Text-Knöpfe ganz unten (derselbe Weg wie „Entfernen" auf der Geräteseite, E6) -
        // kein eigenes Box-Menü mehr (§6.2); „Datenaufzeichnungen löschen" steht am Ende von
        // „Details". „Weitere Aktionen" bleibt nur für die geteilte „Technik-Ansicht".
        const entfernenLink = boxDevice ? (
          <span className="vp-kern-entfernen-gruppe">
            <Recht aktion="datenquelle.zustaendigkeit">
              <button type="button" className="vp-linklike" onClick={() => setTauschOffen(true)}>
                Box tauschen
              </button>
            </Recht>
            <Recht aktion="komponente.loeschen">
              <button
                type="button"
                className="vp-linklike"
                style={{ color: ENTFERNEN_FARBE }}
                onClick={() => setLoeschen('entfernen')}
              >
                Box entfernen
              </button>
            </Recht>
          </span>
        ) : null;

        return (
          <GeraetRahmen
            testId="box-rahmen"
            geraetKey={`${site.id}:box:${view.kennung}`}
            brotkrume={{ anlageHref }}
            kopf={{
              titel: view.titel,
              typ: BOX_ROLLE,
              symbol: { icon: 'cpu', farbe: 'box' },
              zustand: view.zustand,
              frische: boxDevice?.lastSeenAt ?? null,
            }}
            veraltet={view.zustand.ton !== 'ok'}
            bausteine={{ buehne, status }}
            details={details}
            technik={technik}
            entfernen={entfernenLink}
          />
        );
      })()}

      {boxDevice && (
        <BoxLoeschen
          device={boxDevice}
          was={loeschen}
          onSchliessen={() => setLoeschen(null)}
          onRemoved={onDeviceRemoved}
        />
      )}
      {wechselQuelle && <DatenquelleWechselDialog quelle={wechselQuelle} devices={devices ?? []}
        onClose={() => setWechselQuelle(null)} onChanged={(neu) => {
          setDatenquellen((alt) => alt?.map((q) => q.id === neu.id ? neu : q) ?? [neu]);
          setWechselQuelle(neu);
        }} />}
      {quelleAnlegen && standortDerAnlage && (
        <DatenquelleAnlegen
          anlage={{ id: site.id, name: site.name }}
          standortId={standortDerAnlage.id}
          anlagenAmStandort={standortDerAnlage.anlagen.map((a) => a.id)}
          onClose={() => {
            setQuelleAnlegen(false);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
      {tauschOffen && boxDevice && <AddDeviceDrawer open onClose={() => setTauschOffen(false)}
        sites={[site]} onClaimed={() => {}} nachfolgerVon={boxDevice} datenquellen={datenquellen ?? []}
        wallboxen={(charging?.chargers ?? []).filter((c) => c.deviceId === boxDevice.id).map(chargerName)} />}
      {wlanOffen && (
        <Modal open onClose={() => setWlanOffen(false)} title="WLAN neu einrichten" blatt>
          <ol className="vp-verbindung-tipps">
            {WLAN_EINRICHTEN.schritte.map((schritt, i) => (
              <li key={i}><span className="n">{i + 1}</span><span>{schritt}</span></li>
            ))}
          </ol>
          <p className="vp-note">{WLAN_EINRICHTEN.kennungZeile}</p>
        </Modal>
      )}
    </div>
  );
}

/**
 * Ein Gerät AN der Box - eine Zeile mit dem Weg auf seine eigene Seite, darunter Anbindung und Last (GE-4). Ein
 * Gerät ohne eigene Seite (Ersatzgerät) steht ohne Pfeil da; die Handlung zu seinem Weg steht neben der Zeile, nie
 * im Link.
 */
/** Die Zeile eines Gateways (GE-4) — GE-5: ein Kasten mit eigener Seite, die Zeile führt dorthin. */
function BoxGatewayZeile({ gateway: w }: { gateway: BoxGateway }) {
  const inhalt = (
    <>
      <span className={`vp-health-dot vp-health-${w.ton}`} />
      <span className="tx">
        <span className="nm">{w.titel}</span>
        <span className="ty">Gateway</span>
        <span className="an">{w.weg}</span>
        <span className="an">{w.zeile}</span>
        <span className="st">{w.zustand}</span>
      </span>
    </>
  );
  return w.href ? (
    <a className="vp-geraet-zeile vp-box-geraet" href={w.href}>
      {inhalt}
      <Icon name="chevron-right" size={16} />
    </a>
  ) : (
    <div className="vp-geraet-zeile vp-box-geraet">{inhalt}</div>
  );
}

function BoxEintragZeile({ eintrag, aktion }: { eintrag: BoxEintrag; aktion: ReactNode }) {
  const inhalt = (
    <>
      <span className={`vp-health-dot vp-health-${eintrag.ton}`} />
      <span className="tx">
        <span className="nm">{eintrag.titel}</span>
        <span className="ty">{eintrag.typ}</span>
        {eintrag.anbindung && <span className="an">{eintrag.anbindung}</span>}
        <span className="st">{eintrag.zustand}</span>
      </span>
    </>
  );
  return (
    <li>
      {eintrag.href ? (
        <a className="vp-geraet-zeile vp-box-geraet" href={eintrag.href}>
          {inhalt}
          <Icon name="chevron-right" size={16} />
        </a>
      ) : (
        <div className="vp-geraet-zeile vp-box-geraet">{inhalt}</div>
      )}
      {aktion && <div className="vp-box-zeile-aktion">{aktion}</div>}
    </li>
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

/**
 * Das UNUMKEHRBARE der Box - seit S5 über einen leisen Text-Knopf am Ende von
 * „Details" geöffnet (zuvor im Menü „⋯", V7), mit denselben Folgen wie der
 * frühere rote Kasten am Seitenende. Es gibt es AUSSCHLIESSLICH auf der Box
 * (sie ist die eine Kiste, die beansprucht wird; ein Gerät dahinter wird
 * nicht „entfernt", es meldet sich schlicht nicht mehr).
 */
function BoxLoeschen({
  device,
  was,
  onSchliessen,
  onRemoved,
}: {
  device: Device;
  was: 'purge' | 'entfernen' | null;
  onSchliessen: () => void;
  onRemoved?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [purgeDone, setPurgeDone] = useState(false);
  const name = device.name || device.externalRef;

  const schliessen = () => {
    if (busy) return;
    setFehler(null);
    onSchliessen();
  };

  async function purge() {
    setBusy(true);
    setFehler(null);
    try {
      await api.purgeDeviceData(device.id);
      setPurgeDone(true);
      onSchliessen();
    } catch (e) {
      setFehler(e instanceof ApiError ? e.message : 'Die Aufzeichnungen konnten nicht gelöscht werden.');
    } finally {
      setBusy(false);
    }
  }

  async function entfernen() {
    setBusy(true);
    setFehler(null);
    try {
      await api.deleteDevice(device.id);
      onSchliessen();
      onRemoved?.();
    } catch (e) {
      setFehler(e instanceof ApiError ? e.message : 'Das Gerät konnte nicht entfernt werden.');
    } finally {
      setBusy(false);
    }
  }

  const fehlerZeile = fehler ? <div className="vp-alert vp-alert-err" role="alert">{fehler}</div> : null;
  return (
    <>
      {purgeDone && (
        <div className="vp-alert vp-alert-ok" role="status">
          <b>Datenaufzeichnungen gelöscht.</b> Neue Messwerte werden ab jetzt wieder normal
          aufgezeichnet.
        </div>
      )}
      <ConfirmDialog
        open={was === 'purge'}
        tone="danger"
        title="Datenaufzeichnungen löschen"
        intro="Löscht alle bisher aufgezeichneten Messdaten dieses Geräts unwiderruflich. Das Gerät bleibt verbunden und zeichnet ab sofort wieder neu auf."
        consequences={[
          `Alle Messdaten von „${name}" werden endgültig gelöscht - auch aus Verlauf, Historie und Statistiken`,
          'Auch der lokale Zwischenspeicher auf dem Gerät wird geleert; ist das Gerät gerade offline, passiert das automatisch beim nächsten Verbinden',
          'Das Gerät selbst bleibt verbunden und funktioniert unverändert weiter - neue Messwerte laufen normal ein',
        ]}
        confirmLabel={busy ? 'Wird gelöscht …' : 'Datenaufzeichnungen endgültig löschen'}
        busy={busy}
        extra={fehlerZeile}
        onConfirm={() => void purge()}
        onCancel={schliessen}
      />
      <ConfirmDialog
        open={was === 'entfernen'}
        tone="danger"
        title="Gerät entfernen"
        intro="Entfernt dieses Gerät aus Ihrer Anlage."
        consequences={unclaimConsequences(device)}
        confirmLabel={busy ? 'Wird entfernt …' : 'Gerät endgültig entfernen'}
        busy={busy}
        extra={fehlerZeile}
        onConfirm={() => void entfernen()}
        onCancel={schliessen}
      />
    </>
  );
}
