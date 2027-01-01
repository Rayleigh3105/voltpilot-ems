import { useRollen } from '../rollen';
import { Recht } from '../components/Recht';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Card } from '../../designsystem/components/core/Card';
import { Icon } from '../../designsystem/components/core/Icon';
import {
  type OcppAction,
  type OcppActionAudit,
  type OcppDataGap,
  type OcppActionIntent,
  type OcppActionPermissions,
  type OcppConfiguration,
  type OcppConnectorState,
  type OcppMeterSample,
  type OcppProtocolEvent,
  type OcppStation,
  type OcppTransaction,
  type Device,
} from '../api';
import { api } from '../apiVoll';
import { fokussierbare } from '../components/VpPanel';
import { VpPicker } from '../components/VpPicker';
import { OcppControlPanel } from '../components/OcppControlPanel';
import {
  GRENZE_NICHT_GEHALTEN,
  haeltGrenzeNicht,
  ladepunktSperre,
  letzterKontakt,
  zeitpunktKurz,
  type ChargePoint,
  type ChargingBudget,
  type SiteCharging,
} from '../ladepunkte';
import { WallboxAnbindung } from '../components/WallboxAnbindung';
import {
  ACTION_GROUP_LABEL,
  OCPP_ACTIONS,
  actionNeedsIntent,
  actionNeedsPolling,
  actionFingerprint,
  actionHandoffCode,
  actionRequest,
  actionState,
  maskReference,
  parseActionHandoff,
  redactSensitiveText,
  safeActionError,
  safeJson,
  stationConnection,
  wallboxConnectorSnapshot,
  wallboxHero,
  wallboxState,
  type OcppActionHandoff,
  type OcppActionDefinition,
  type OcppActionGroup,
} from '../ocppWallbox';
import './GeraetSeite.css';
import { GeraetBrotkrume } from '../components/GeraetBrotkrume';
import {
  ENTFERNEN_FARBE,
  GeraetRahmen,
  type BausteinInhalt,
  type MenueEintrag,
  type TechnikTeil,
} from '../components/GeraetRahmen';
import { GeraetBuehne } from '../components/GeraetBuehne';
import { GeraetVerbindungPruefen } from '../components/GeraetVerbindungPruefen';
import { LadesaeuleEntfernenDialog } from '../components/LadesaeuleEntfernenDialog';
import { ladepunktZeilen } from '../steuerungJetzt';
import type { Zeile } from '../geraetSeite';
import './OcppWallboxPage.css';
// Uhr: nie seltener als der Live-Takt (sonst behauptet sie ein altes Alter).
import { LIST_POLL_MS, LIVE_POLL_MS } from '../pollCadence';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { fokusAusloeser, sperreSeitenScroll } from '../../designsystem/components/shell/ueberlagerung';

const DATA_AREAS = [
  'Verbindung', 'Ereignisse', 'Datenlücken', 'Ladevorgänge', 'Messwerte',
  'Konfiguration', 'Berechtigungen', 'Aktionsjournal',
] as const;

interface OcppData {
  stations: OcppStation[];
  events: OcppProtocolEvent[];
  gaps: OcppDataGap[];
  transactions: OcppTransaction[];
  meter: OcppMeterSample[];
  configuration: OcppConfiguration[];
  permissions: OcppActionPermissions;
  actions: OcppAction[];
}

const EMPTY_PERMISSIONS: OcppActionPermissions = { actions: {} };

export function OcppWallboxPage({
  siteId,
  chargePointId,
  fallbackTitle,
  backHref,
  siteHref = backHref,
  settingsHref,
  charger = null,
  budget = null,
  charging = null,
  box = null,
  onRename,
  messwerte = null,
  heute = null,
  ladeparkZeilen = [],
  onDatenGeaendert,
}: {
  siteId: string;
  chargePointId: string;
  fallbackTitle: string;
  backHref: string;
  siteHref?: string;
  settingsHref?: string;
  charger?: ChargePoint | null;
  /** A charge point has no portal driver config; its one editable field is its alias. */
  onRename?: () => void;
  /** Das Lade-Budget der Anlage - es entscheidet, ob „Sofort laden" etwas bewirken kann. */
  budget?: ChargingBudget | null;
  /** Die Anlage und ihre Box: Adresse und Anklopfer der Anbindung kommen von dort. */
  charging?: SiteCharging | null;
  box?: Device | null;
  /**
   * Die Messbibliothek DIESER Säule - sie hängt am Transport der Box, gehört
   * aber zu den Messwerten in Technik › Messwerte. Der Wirt reicht sie durch,
   * damit es nur EINE Montage gibt.
   */
  messwerte?: ReactNode;
  /** Der Baustein „Heute" - der Wirt kennt die Komponente dieser Säule. */
  heute?: BausteinInhalt | null;
  /** „Diese Säule im Ladepark" und der Ausfall-Schutz - für „Gerät & Verbindung". */
  ladeparkZeilen?: Zeile[];
  /** Nach einem Eingriff (Sofort laden, Pausieren) - der Wirt lädt neu. */
  onDatenGeaendert?: () => void;
}) {
  const [data, setData] = useState<OcppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Alle Abrufe sind fehlgeschlagen: was die Wallbox meldet, ist dann UNBEKANNT - nicht „noch nichts eingetroffen".
  const [allesFehlt, setAllesFehlt] = useState(false);
  // Die Ladevorgänge selbst kamen nicht an: „noch keine Sitzung" wäre dann eine Behauptung.
  const [vorgaengeFehlen, setVorgaengeFehlen] = useState(false);
  const rollen = useRollen();
  // Plattformbefehle behalten die bestehende serverseitige OCPP-Freigabe.
  const darfOcpp = (d: OcppActionDefinition) => d.role === 'platform-admin'
    ? true : rollen.darf(d.role === 'operator' ? 'handeingriff.setzen' : 'ladepunkt.betrieb');
  const [reload, setReload] = useState(0);
  const [actionOpen, setActionOpen] = useState<OcppActionDefinition | null>(null);
  const [meterSearch, setMeterSearch] = useState('');
  const [configSearch, setConfigSearch] = useState('');
  const [eventFilter, setEventFilter] = useState('alle');
  const [pollError, setPollError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [entfernenOffen, setEntfernenOffen] = useState(false);

  /**
   * Die Zeile dieser Säule in der Jetzt-Zone der Steuerung - Zustand, Quelle,
   * Grund und die Eingriffe WÖRTLICH aus `steuerungJetzt.ladepunktZeilen`.
   */
  // Je Anschluss EINE Zeile der Jetzt-Zone - welche davon gilt, entscheidet
  // weiter unten derselbe Beleg wie für Freigabe und Grund.
  const ladeZeilen = useMemo(
    () => (charger ? ladepunktZeilen({ chargers: [charger], budget }, undefined, now).zeilen : []),
    [charger, budget, now],
  );

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), LIVE_POLL_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setError(null);
    setAllesFehlt(false);
    setVorgaengeFehlen(false);
    Promise.allSettled([
      api.ocppStations(siteId, controller.signal), api.ocppEvents(siteId, 200, controller.signal),
      api.ocppGaps(siteId, 200, controller.signal), api.ocppTransactions(siteId, 200, controller.signal),
      api.ocppMeterValues(siteId, 1000, controller.signal), api.ocppConfiguration(siteId, chargePointId, controller.signal),
      api.ocppActionPermissions(siteId, controller.signal), api.ocppActions(siteId, chargePointId, 100, controller.signal),
    ]).then((result) => {
      if (!active) return;
      const value = <T,>(index: number, fallback: T): T => result[index].status === 'fulfilled'
        ? (result[index] as PromiseFulfilledResult<T>).value : fallback;
      setData({
        stations: value(0, []), events: value(1, []), gaps: value(2, []), transactions: value(3, []),
        meter: value(4, []), configuration: value(5, []), permissions: value(6, EMPTY_PERMISSIONS),
        actions: value(7, []),
      });
      const failed = result.filter((item) => item.status === 'rejected').length;
      setVorgaengeFehlen(result[3].status === 'rejected');
      if (failed === result.length) {
        setError('Die OCPP-Gerätedaten konnten nicht geladen werden.');
        setAllesFehlt(true);
      }
      else if (failed) {
        const names = result.flatMap((item, index) => item.status === 'rejected' ? [DATA_AREAS[index]] : []);
        setError(`${names.join(', ')} ${names.length === 1 ? 'ist' : 'sind'} gerade nicht erreichbar. Die übrigen Daten bleiben sichtbar.`);
      }
    });
    return () => { active = false; controller.abort(); };
  }, [siteId, chargePointId, reload]);

  // ⚠ Die Gerätedaten altern sichtbar (Frischefenster 5 min): ohne neuen Abruf
  // meldete eine offene Seite nach fünf Minuten „keine Leistung" und ließ die
  // Knöpfe verschwinden, obwohl die Wallbox weiter lädt (Audit W-13).
  useFreshnessPoll(() => setReload((n) => n + 1), LIST_POLL_MS);

  const shouldPoll = data?.actions.some((action) => actionNeedsPolling(action)) ?? false;

  // Response and observed effect are separate. A bounded timeout-afterrun keeps
  // late evidence visible; cleanup aborts the active request before a target switch.
  useEffect(() => {
    if (!shouldPoll) return;
    let active = true;
    let controller: AbortController | null = null;
    let timer = 0;
    const poll = async () => {
      controller = new AbortController();
      try {
        const actions = await api.ocppActions(siteId, chargePointId, 100, controller.signal);
        if (!active) return;
        setPollError(false);
        setData((old) => old ? { ...old, actions } : old);
      } catch (cause) {
        if (active && !(cause instanceof DOMException && cause.name === 'AbortError')) setPollError(true);
      } finally {
        if (active) timer = window.setTimeout(() => { void poll(); }, 3_000);
      }
    };
    timer = window.setTimeout(() => { void poll(); }, 3_000);
    return () => { active = false; window.clearTimeout(timer); controller?.abort(); };
  }, [shouldPoll, siteId, chargePointId]);

  if (!data) {
    return (
      <div className="vp-ocpp" data-testid="ocpp-wallbox-page">
        <GeraetBrotkrume anlageHref={siteHref} />
        <Card padding="lg" radius="lg" className="vp-geraet-kopf vp-ocpp-loading">
          <p role="status">Wallbox-Daten werden geladen …</p>
        </Card>
      </div>
    );
  }
  const station = data.stations.find((item) => item.chargePointId === chargePointId) ?? null;
  const events = data.events.filter((item) => item.chargePointId === chargePointId);
  const gaps = data.gaps.filter((item) => item.deviceId === (station?.deviceId ?? charger?.deviceId));
  const transactions = data.transactions.filter((item) => item.chargePointId === chargePointId || (charger?.formerIds ?? []).includes(item.chargePointId));
  const meter = data.meter.filter((item) => item.chargePointId === chargePointId);
  const configuration = data.configuration.find((item) => item.chargePointId === chargePointId) ?? null;
  const hero = wallboxHero(transactions, meter, data.actions, now);
  const connection = stationConnection(station, now, charger);
  const connectorSnapshot = wallboxConnectorSnapshot(station, hero.transaction, now);
  const connectorCurrent = connection.sendable && connectorSnapshot.fresh;
  const stateRoh = wallboxState(station, hero, now, charger);
  // Ohne einen einzigen geladenen Bereich behauptete der Leerzustand „Noch keine aktuellen Gerätedaten -
  // sobald die erste OCPP-Nachricht eintrifft …" unter der Fehlermeldung. Er sagt dann, was stimmt.
  const state = allesFehlt && stateRoh.kind === 'unknown'
    ? { ...stateRoh, badge: 'Zustand unbekannt', sentence: 'Der Zustand ist gerade nicht abrufbar.', detail: '' }
    : stateRoh;
  const connectorEvidenceCurrent = connectorCurrent || (connection.source === 'edge' && connection.online);
  const chargerConnector = connectorEvidenceCurrent
    ? charger?.connectors?.find((item) => item.connectorId === state.connectorId) ?? null
    : null;
  // ⚠ DIESELBE Beleg-Regel wie Freigabe und Grund: der Box-Herzschlag eines
  // Anschlusses gilt nur, solange sein Zustand aktuell ist und es DERSELBE
  // Anschluss ist, über den die Seite spricht. Sonst behauptete die Steuerung
  // „lädt 11 kW" über einen Stecker, dessen Stand niemand kennt.
  const ladeZeile = chargerConnector
    ? ladeZeilen.find((z) => z.ladepunkt?.connectorId === chargerConnector.connectorId) ?? null
    : null;
  const edgeConnectors: OcppConnectorState[] = (charger?.connectors ?? []).map((item) => ({
    connectorId: item.connectorId,
    status: item.status ?? (item.charging ? 'Charging' : 'Unknown'),
    errorCode: null,
    info: null,
    vendorId: null,
    vendorErrorCode: null,
    stationTimestamp: null,
    reportedAt: charger?.reportedAt ?? charger?.lastSeen ?? '',
  }));
  const displayConnectors = connection.source === 'edge' && edgeConnectors.length
    ? edgeConnectors
    : station?.connectors.length ? station.connectors : edgeConnectors;
  const completedTransactions = transactions
    .filter((transaction) => transaction.stoppedAt != null)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, 3);
  const technicalName = [station?.chargePointVendor ?? charger?.vendor, station?.chargePointModel ?? charger?.model]
    .filter(Boolean).join(' · ');
  const remoteAction = state.action === 'RemoteStartTransaction' || state.action === 'RemoteStopTransaction'
    || state.action === 'UnlockConnector'
    ? state.action
    : null;
  const actionAllowed = remoteAction ? data.permissions.actions[remoteAction] === true && darfOcpp(findAction(remoteAction)) : true;
  const allowedActions = OCPP_ACTIONS.filter((definition) => data.permissions.actions[definition.action] === true && darfOcpp(definition));
  const showCommandCenter = allowedActions.some((definition) => definition.role !== 'operator');

  const searchedMeter = meter.filter((row) => contains(row, meterSearch));
  const searchedConfig = (configuration?.keys ?? []).filter((row) => contains(row, configSearch));
  const shownEvents = events.filter((row) => eventFilter === 'alle'
    || (eventFilter === 'fehler' ? row.messageType === 'CallError' || Boolean(row.errorCode) : row.action === eventFilter));

  // --- Kopf ------------------------------------------------------------------
  const modell = technicalName ? redactSensitiveText(technicalName) : null;
  const anschlussSatz = state.connectorId != null && state.connectorStatus
    ? `Stecker ${state.connectorId}${connectorCurrent || connection.source === 'edge' ? '' : ' · zuletzt bekannt'}: ${connectorStatus(state.connectorStatus)}`
    : state.connectorId == null
      ? 'Steckerzustand nicht gemeldet'
      : `Stecker ${state.connectorId}: kein aktueller Zustand`;
  const anschlussVorbehalt = state.connectorId == null || !state.connectorStatus
    || !(connectorCurrent || connection.source === 'edge');
  const menue: MenueEintrag[] = [];
  if (onRename) {
    menue.push({ key: 'umbenennen', label: 'Anzeigename ändern', icon: 'pencil', onClick: onRename, recht: 'geraet.einrichten' });
  }
  // vp-anlage-konzept-n1 E6 (Leitsatz 4): "Entfernen" ist ein Textlink ganz unten auf der
  // Geräteseite, kein Menüeintrag mehr - dasselbe Recht wie der Server-Endpunkt
  // (`DELETE …/charge-points/{id}`, vp-ladesaeule-entfernen).
  const entfernenLink = (
    <Recht aktion="ladepunkt.anbinden">
      <button
        type="button"
        className="vp-linklike"
        style={{ color: ENTFERNEN_FARBE }}
        onClick={() => setEntfernenOffen(true)}
      >
        Wallbox entfernen
      </button>
    </Recht>
  );

  // --- Jetzt: EIN Zustand, EINE Hauptaktion --------------------------------
  const laedt = state.kind === 'charging';
  const leistungKw = hero.power ? Number(hero.power.replace(/[^\d,.-]/g, '').replace(',', '.')) : null;
  const hauptaktion = remoteAction && state.actionLabel ? (
    <div className="vp-ocpp-primary-action">
      {actionAllowed && <button
        type="button"
        className={`vp-btn ${remoteAction === 'RemoteStopTransaction' ? 'vp-btn--outline' : 'vp-btn--primary'} vp-btn--md`}
        disabled={!connection.sendable || !actionAllowed}
        aria-describedby={!actionAllowed ? 'ocpp-primary-action-help' : undefined}
        onClick={() => setActionOpen(findAction(remoteAction))}
      >
        {state.actionLabel}
      </button>}
      {!actionAllowed && (
        <small id="ocpp-primary-action-help">{rollen.grund}</small>
      )}
    </div>
  ) : null;
  const detailSatz = connectorEvidenceCurrent
    ? chargerConnector?.reasonText?.trim() || state.detail
    : state.detail;
  // Regelt VoltPilot diese Wallbox gerade gar nicht? Die stumme Wallbox sagt
  // es schon ihr Zustand („Wallbox nicht erreichbar"); hier stehen die Fälle,
  // in denen sie verbunden ist und trotzdem nichts wirkt (Audit W-01/W-05).
  const sperreRoh = charger ? ladepunktSperre(charger, budget, now) : null;
  const sperre = sperreRoh && sperreRoh.kind !== 'getrennt' && sperreRoh.kind !== 'nie_gemeldet' ? sperreRoh : null;
  const grenze = charger && haeltGrenzeNicht(charger) ? GRENZE_NICHT_GEHALTEN : null;
  // vp-anlage-konzept-n1 §6.4, Scheibe S5: NUR `state.kind === 'offline'` ist ein echter
  // Gerätebefund („Wallbox nicht erreichbar.", `wallboxState` in `ocppWallbox.ts`). „stale"
  // (verbunden gemeldet, nur die Daten alt) und „unknown" (eigener Abruf ohne Stand) sind KEINE
  // Verbindungsstörung DIESES Geräts - „Was Sie prüfen können" behauptete dort etwas, das das
  // Portal nicht weiß.
  const istStoerung = state.kind === 'offline';
  const buehne: BausteinInhalt = {
    inhalt: istStoerung && charger ? (
      <WallboxAnbindung siteId={siteId} charger={charger} charging={charging} box={box} now={now} onGeaendert={() => onDatenGeaendert?.()} />
    ) : istStoerung ? (
      <GeraetVerbindungPruefen
        siteId={siteId}
        geraetName={fallbackTitle}
        boxOffline={false}
        komponente={null}
        communication="ocpp"
        onErneutGeladen={() => onDatenGeaendert?.()}
      />
    ) : (
      <div className="vp-ocpp-jetzt" aria-live="polite" data-state={state.kind}>
        <GeraetBuehne
          zahl={laedt && hero.power
            ? { zahl: hero.power.replace(/\s*kW$/, ''), einheit: 'kW', wort: 'lädt', ton: 'ok', key: 'leistung' }
            : { zahl: state.badge, einheit: null, wort: null, ton: null, key: 'zustand' }}
          satz={state.sentence}
          satzTon={state.tone === 'error' || state.tone === 'warn' ? 'warn' : state.tone === 'off' ? 'off' : 'ok'}
          grafik={{ art: 'wallbox', kw: Number.isFinite(leistungKw) ? leistungKw : null, laedt }}
          chips={[
            ...(laedt && hero.energy
              ? [{ key: 'geladen', label: 'Geladen', wert: hero.energy, wort: 'seit Start' }]
              : []),
            ...(laedt && hero.transaction
              ? [{ key: 'beginn', label: 'Beginn', wert: shortTime(hero.transaction.startedAt), wort: null }]
              : []),
          ]}
          zeilen={laedt && !hero.power ? [hero.transaction
            ? 'Die Wallbox liefert aktuell keinen Leistungswert.'
            : 'Ladeleistung und Sitzungsdaten werden noch nicht übertragen.'] : []}
          // ⚠ Den Grund sagt die Steuerung darunter - derselbe Satz zweimal
          // auf einem Bildschirm war der Befund („Ladevorgang läuft.").
          hinweis={detailSatz && detailSatz !== ladeZeile?.grund ? detailSatz : null}
          // ⚠ Satz UND Folge zusammen (dieselbe Regel wie `SperreHinweis` auf
          // „Laden"): die Folge stand früher im entfallenden Schalter-Baustein -
          // ohne ihn wäre sie sonst verschwunden, nicht nur umgezogen.
          // ⚠ Satz UND Folge als ZWEI eigene Textknoten (dieselbe Form wie
          // `SperreHinweis` auf „Laden") - zusammengesetzt in EINER Zeichenkette
          // wäre keiner der beiden Sätze mehr für sich findbar/zitierbar.
          warnung={sperre ? <><b>{sperre.satz}.</b> {sperre.folge}</> : grenze ? <><b>{grenze.satz}.</b> {grenze.folge}</> : null}
          // Konzept „Ein Ort fürs Laden" e1, §4.2: alle Türen führen zu
          // „Laden" - hier, prominent, oben auf der Geräteseite.
          // §4.3 (Scheibe 3): die Haupt-OCPP-Aktion (Laden starten/stoppen)
          // zieht in „Technik und Diagnose" - die Bühne nennt nur noch den
          // einen Weg zur Schaltstelle.
          // B8: „Laden steuern" bleibt ein Versprechen, das diese Wallbox nicht einlösen kann,
          // solange sie gar keine Ladegrenzen annimmt - der Satz direkt daneben sagt bereits
          // „VoltPilot kann sie nicht steuern". Andere Sperren bleiben unverändert verlinkt:
          // die Ladewahl lässt sich dort vorab wählen, auch wenn sie noch nicht wirkt.
          aktion={settingsHref && sperre?.kind !== 'keine_grenzen' ? (
            <a className="vp-btn vp-btn--outline vp-btn--md" href={settingsHref}>
              <Icon name="car" size={16} />
              Laden steuern
            </a>
          ) : null}
        />
      </div>
    ),
  };

  // ⚠ Scheibe 3 (§4.3): der Schalter-Baustein „Automatik · Sofort laden ·
  // Pausieren" entfällt - er duplizierte Aus · Smart · Schnell, die seit
  // Scheibe 1 NUR NOCH auf „Laden" schalten. „Laden steuern" (Bühne) führt
  // hin; die rohe OCPP-Aktion „Laden stoppen" wohnt jetzt in „Technik und
  // Diagnose" (oben, `hauptaktion`).

  // --- Aktivität: die letzten Ladevorgänge ----------------------------------
  const aktivitaet: BausteinInhalt = {
    titel: 'Letzte Ladevorgänge',
    inhalt: (
      <>
        {hero.transaction && (
          <ol className="vp-ocpp-session-list">
            <li>
              <span>{`seit ${shortTime(hero.transaction.startedAt)} · Stecker ${hero.transaction.connectorId}`}</span>
              <strong>{hero.energy ?? 'läuft'}</strong>
            </li>
          </ol>
        )}
        {completedTransactions.length ? (
          <ol className="vp-ocpp-session-list">
            {completedTransactions.map((transaction) => (
              <li key={transaction.transactionId}>
                <span>{shortDateTime(transaction.startedAt)}</span>
                <strong>{completedEnergy(transaction) ?? 'Energie nicht verfügbar'}</strong>
              </li>
            ))}
          </ol>
        ) : (
          <p className="vp-note">
            {vorgaengeFehlen ? 'Die Ladevorgänge sind gerade nicht abrufbar.' : 'Noch keine abgeschlossene Sitzung aufgezeichnet.'}
          </p>
        )}
      </>
    ),
  };

  // --- Gerät & Verbindung ---------------------------------------------------
  const details = {
    kurz: [
      'OCPP 1.6J',
      station?.firmwareVersion || charger?.firmware
        ? `Firmware ${redactSensitiveText((station?.firmwareVersion || charger?.firmware) as string)}`
        : null,
    ].filter(Boolean).join(' · ') || null,
    // ⚠ DIESELBE Liste wie auf jeder anderen Geräteseite - eine eigene
    // Kachel-Optik nur für die Wallbox wäre ein zweites Muster für dieselbe Frage.
    inhalt: (
      <dl className="vp-geraet-kv" data-testid="ocpp-geraet-fakten">
        {[
          ...(modell ? [{ label: 'Modell', wert: modell }] : []),
          ...(station?.firmwareVersion || charger?.firmware
            ? [{ label: 'Firmware', wert: (station?.firmwareVersion ?? charger?.firmware) as string, detail: 'von der Wallbox gemeldet' }]
            : []),
          { label: 'Anbindung', wert: 'OCPP 1.6J — die Wallbox wählt Ihre Box an', detail: connection.detail },
          {
            label: istStoerung ? 'Stecker, zuletzt bekannt' : 'Stecker',
            wert: displayConnectors.length
              ? displayConnectors.map((c) => `Stecker ${c.connectorId}: ${connectorStatus(c.status)}`).join(' · ')
              : null,
          },
          ...(charger
            ? [{
              label: 'Aktuelle Freigabe',
              wert: chargerConnector?.allocatedKw != null
                ? `${chargerConnector.allocatedKw.toLocaleString('de-DE', { maximumFractionDigits: 1 })} kW`
                : null,
            }]
            : []),
          ...(charger && chargerConnector?.nextTurn
            ? [{ label: 'Nächster Start', wert: shortTime(chargerConnector.nextTurn) }]
            : []),
          // Ohne Steuerungs-Karte (kein aktueller Beleg) sagt diese Zeile, dass
          // „Sofort laden" gerade nicht geht - mit Karte zeigt es ihr Schalter.
          ...(charger && !ladeZeile
            ? [{
              label: 'Sofort laden',
              wert: chargerConnector == null ? 'nicht verfügbar' : chargerConnector.boost ? 'aktiv' : 'nicht aktiv',
            }]
            : []),
        ].map((z: { label: string; wert: string | null; detail?: string | null }) => (
          <div key={z.label}>
            <dt>{z.label}</dt>
            <dd>
              <span>{z.wert ? redactSensitiveText(z.wert) : 'nicht gemeldet'}</span>
              {z.detail && <small>{redactSensitiveText(z.detail)}</small>}
            </dd>
          </div>
        ))}
        {ladeparkZeilen.map((z) => (
          <div key={z.label}>
            <dt>{z.label}</dt>
            <dd><span>{z.wert}</span>{z.detail && <small>{z.detail}</small>}</dd>
          </div>
        ))}
      </dl>
    ),
  };

  // --- Technik & Diagnose: OCPP für Support und Installateur (V6) ------------
  const technik: TechnikTeil[] = [
    {
      id: 'ocpp',
      hinweis: gaps.length > 0 ? `${gaps.length} ${gaps.length === 1 ? 'Lücke' : 'Lücken'}` : null,
      inhalt: (
        <div className="vp-ocpp-technik">
          {/* ⚠ „Laden stoppen" (RemoteStop/-StartTransaction) wandert hierher
              (Konzept „Ein Ort fürs Laden" e1, Scheibe 3 §4.3) - bewusst NICHT
              hinter `showCommandCenter`: der Haushalt eines Kundenadministrators
              sieht sonst gar keine Technik, obwohl ihm genau diese EINE Aktion
              erlaubt ist (der Command-Center-Vorhang gilt nur den weiteren
              Support-/Admin-Aktionen). */}
          {hauptaktion && (
            <OcppSection id="laden" label="Laden" title="Diese Ladung beenden oder starten">
              {hauptaktion}
            </OcppSection>
          )}
          {showCommandCenter && (
            <OcppSection id="aktionen" label="Support & Administration" title="Für dieses Konto freigegebene OCPP-Aktionen">
              <p className="vp-ocpp-intro">Hier erscheinen ausschließlich Aktionen, die serverseitig für dieses Support- oder Administrationskonto freigegeben sind.</p>
              {hero.transaction && (
                <div className="vp-ocpp-current-control">
                  <h3>Aktiver OCPP-Ladestand</h3>
                  <dl className="vp-ocpp-facts">
                    <Fact label="Gewünschte Freigabe" value={hero.release} />
                    <Fact label="Von der Wallbox zurückgelesen" value={hero.applied} />
                    <Fact label="Bisherige Laufzeit" value={hero.duration} />
                  </dl>
                </div>
              )}
              <div className="vp-ocpp-action-groups">
                {(['alltag', 'betrieb', 'protokoll'] as OcppActionGroup[]).filter((group) => (
                  allowedActions.some((item) => item.group === group)
                )).map((group) => (
                  <details key={group} className="vp-ocpp-action-group" open={group === 'alltag'}>
                    <summary><span>{ACTION_GROUP_LABEL[group]}</span><small>{allowedActions.filter((item) => item.group === group).length} Aktionen</small></summary>
                    <div className="vp-ocpp-action-list">
                      {allowedActions.filter((item) => item.group === group).map((definition) => {
                        const capabilityUnknown = definition.capability && !station?.supportedFeatureProfiles?.includes(definition.capability);
                        return (
                          <button key={definition.action} type="button" className="vp-ocpp-action"
                            onClick={() => setActionOpen(definition)}
                            aria-describedby={`action-help-${definition.action}`}>
                            <span className="vp-ocpp-action-name">{definition.label}</span>
                            <span id={`action-help-${definition.action}`} className="vp-ocpp-action-help">
                              {definition.impact}
                            </span>
                            {capabilityUnknown && <span className="vp-ocpp-capability">Fähigkeit nicht gemeldet · NotSupported möglich</span>}
                          </button>
                        );
                      })}
                    </div>
                  </details>
                ))}
              </div>
              <ActionJournal siteId={siteId} actions={data.actions} onChanged={(changed) => {
                setData((old) => old ? { ...old, actions: old.actions.map((row) => row.id === changed.id ? changed : row) } : old);
              }} />
            </OcppSection>
          )}
          <OcppSection id="einrichtung" label="Einrichtung" title="Einrichtung, Grenzen und Regelprüfung">
            <OcppControlPanel siteId={siteId} stationId={chargePointId} deviceId={station?.deviceId}
              canEdit={data.permissions.actions.ChangeConfiguration === true && rollen.darf('ladepunkt.betrieb')} />
          </OcppSection>
          <OcppSection id="stecker" label="Stecker" title="Jeder Anschluss für sich">
            {displayConnectors.length ? (
              <div className="vp-ocpp-connectors">
                {displayConnectors.map((connector) => (
                  <article key={connector.connectorId} className="vp-ocpp-connector">
                    <div><span>Stecker {connector.connectorId}</span><strong>{connectorStatus(connector.status)}</strong></div>
                    <StatusPill ok={connector.status === 'Available' || connector.status === 'Charging'}>{redactSensitiveText(connector.status)}</StatusPill>
                    <dl>
                      <div><dt>Fehlercode</dt><dd>{connector.errorCode ? redactSensitiveText(connector.errorCode) : 'Kein Fehler gemeldet'}</dd></div>
                      <div><dt>Letzte Nachricht</dt><dd>{time(connector.reportedAt)}</dd></div>
                      {/* ⚠ Das ist das Recht des Kontos auf Fernbefehle - nicht, ob die
                          Wallbox Ladegrenzen annimmt (Audit W-05). */}
                      <div><dt>Fernbefehle</dt><dd>{data.permissions.actions.RemoteStartTransaction ? 'erlaubt' : 'nur lesen'}</dd></div>
                    </dl>
                    {(connector.info || connector.vendorId || connector.vendorErrorCode) && (
                      <details><summary>Herstellerangaben</summary><p>{connector.vendorId ? redactSensitiveText(connector.vendorId) : 'Vendor unbekannt'} · {connector.vendorErrorCode ? redactSensitiveText(connector.vendorErrorCode) : 'kein Vendor-Fehler'} · {connector.info ? redactSensitiveText(connector.info) : 'keine Zusatzinfo'}</p></details>
                    )}
                  </article>
                ))}
              </div>
            ) : <Empty text="Die Station hat noch keine Anschlusszustände gemeldet." />}
          </OcppSection>
          <OcppSection id="konfiguration" label="Konfiguration" title="Gemeldet, änderbar und unbekannt">
            <Search value={configSearch} onChange={setConfigSearch} label="Konfiguration durchsuchen" placeholder="Schlüssel oder Wert" />
            {searchedConfig.length ? (
              <div className="vp-ocpp-config-list">
                {searchedConfig.map((key) => (
                  <article key={key.key} className="vp-ocpp-config-row">
                    <div><strong>{redactSensitiveText(key.key)}</strong><span>{key.standardKey ? 'OCPP-Standard' : 'Herstellerfeld'} · {key.meaningKnown ? 'Bedeutung bekannt' : 'Bedeutung unbekannt'}</span></div>
                    <code>{key.secret || key.redacted ? '••••••••' : key.value === '' ? '(leer)' : key.value == null ? '—' : redactSensitiveText(key.value)}</code>
                    <span>{key.readonly ? 'nur gelesen' : 'änderbar'} · bestätigt {time(key.reportedAt)}</span>
                  </article>
                ))}
              </div>
            ) : <Empty text={configuration ? 'Kein Schlüssel passt zur Suche.' : 'Die Konfiguration wurde noch nicht gelesen.'} />}
            {(configuration?.unknownKeys ?? []).length > 0 && (
              <details className="vp-ocpp-unknown"><summary>unknownKey ({configuration!.unknownKeys.length})</summary>
                <ul>{configuration!.unknownKeys.map((key) => <li key={key}><code>{redactSensitiveText(key)}</code> · von der Station ausdrücklich als unbekannt gemeldet</li>)}</ul>
              </details>
            )}
          </OcppSection>
          <OcppSection id="ereignisse" label="Ereignisse" title="OCPP-Journal mit Rohbeleg">
            <GapEvidence gaps={gaps} />
            <div className="vp-ocpp-filters" role="group" aria-label="Ereignisse filtern">
              {['alle', 'fehler', 'StatusNotification', 'BootNotification', 'FirmwareStatusNotification', 'DiagnosticsStatusNotification'].map((filter) => (
                <button key={filter} type="button" aria-pressed={eventFilter === filter} onClick={() => setEventFilter(filter)}>{filter === 'alle' ? 'Alle' : filter === 'fehler' ? 'Fehler' : filter}</button>
              ))}
            </div>
            {shownEvents.length ? <EventList rows={shownEvents} /> : <Empty text={events.length ? 'Kein Ereignis passt zum Filter.' : 'Noch keine OCPP-Ereignisse aufgezeichnet.'} />}
          </OcppSection>
          <OcppSection id="ladevorgaenge" label="Ladevorgänge" title="Transaktionen ohne Identitätsleck">
            {transactions.length ? <TransactionList rows={transactions} /> : <Empty text="Noch keine Ladevorgänge aufgezeichnet." />}
          </OcppSection>
          <OcppSection id="software" label="Software & Diagnose" title="Was die Station über sich meldet">
            <dl className="vp-ocpp-facts">
              <Fact label="Hersteller" value={station?.chargePointVendor} /> <Fact label="Modell" value={station?.chargePointModel} />
              <Fact label="Stations-Serial" value={station?.chargePointSerialNumber} mono /> <Fact label="Box-Serial" value={station?.chargeBoxSerialNumber} mono />
              <Fact label="Firmware" value={station?.firmwareVersion} /> <Fact label="Letzter Boot" value={station?.bootedAt ? time(station.bootedAt) : null} />
              <Fact label="Diagnose" value={station?.diagnosticsStatus} detail={station?.diagnosticsStatusAt ? time(station.diagnosticsStatusAt) : null} />
              <Fact label="Firmware-Choreografie" value={station?.firmwareStatus} detail={station?.firmwareStatusAt ? time(station.firmwareStatusAt) : null} />
              <Fact label="Zähler" value={[station?.meterType, station?.meterSerialNumber].filter(Boolean).join(' · ') || null} />
              <Fact label="Mobilfunk" value={[maskReference(station?.iccid ?? null), maskReference(station?.imsi ?? null)].filter((v) => v !== '—').join(' · ') || null} mono />
            </dl>
            <details className="vp-ocpp-unknown" open><summary>Gemeldete Fähigkeiten</summary>
              {(station?.supportedFeatureProfiles ?? []).length ? <ul>{station!.supportedFeatureProfiles.map((profile) => <li key={profile}>{redactSensitiveText(profile)}</li>)}</ul> : <p>Die Station hat keine Feature Profiles gemeldet. Das ist nicht gleichbedeutend mit „nicht unterstützt“.</p>}
            </details>
          </OcppSection>
        </div>
      ),
    },
    {
      id: 'register',
      // D3: eine Säule hat keine Modbus-„Register", ihre Messwerte sehr wohl.
      titel: 'Messwerte',
      inhalt: (
        <>
          <OcppSection id="messwerte" label="Messwerte" title="Gemeldete Messwerte">
            <Search value={meterSearch} onChange={setMeterSearch} label="Messwerte durchsuchen" placeholder="Measurand, Phase, Einheit oder Rohwert" />
            {searchedMeter.length ? <MeterTable rows={searchedMeter} /> : <Empty text={meter.length ? 'Kein Messwert passt zur Suche.' : 'Diese Station hat noch keine Messwerte geliefert.'} />}
          </OcppSection>
          {messwerte}
        </>
      ),
    },
    {
      id: 'rohdaten',
      inhalt: (
        <dl className="vp-ocpp-device-facts">
          <Fact label="OCPP-Kennung" value={chargePointId} mono />
          <Fact label="Seriennummer" value={station?.chargePointSerialNumber} mono />
          <Fact label="Letzter Kontakt" value={connection.lastSeen ? shortTime(connection.lastSeen) : null} />
        </dl>
      ),
    },
  ];

  return (
    <div className="vp-ocpp" data-testid="ocpp-wallbox-page">
      <GeraetRahmen
        testId="ocpp-rahmen"
        geraetKey={`${siteId}:cp-${chargePointId}`}
        brotkrume={{ anlageHref: siteHref }}
        kopf={{
          titel: fallbackTitle,
          typ: 'Wallbox',
          modell,
          symbol: { icon: 'zap', farbe: 'ev' },
          zustand: {
            // ⚠ Ein Wort für „keine Verbindung“ (Wallbox nicht verbunden); der letzte Kontakt gilt über alle Boxen der Anlage.
            wort: !connection.online && charger && !charger.connected ? 'Nicht verbunden' : connection.label,
            ton: connection.online ? 'ok' : state.tone === 'error' ? 'warn' : state.tone,
            detail: !connection.online && charger && !charger.connected
              ? (letzterKontakt(charger) ? `seit ${zeitpunktKurz(letzterKontakt(charger) as string, now)}` : 'noch nie gemeldet')
              : connection.lastSeen ? `zuletzt gesehen ${shortTime(connection.lastSeen)}` : 'noch nicht gesehen',
          },
          frische: connection.lastSeen,
          // Der AKTUELLE Anschluss-Zustand ist der Satz der Bühne - das
          // Abzeichen steht nur, wenn es einen Vorbehalt trägt („zuletzt",
          // „nicht gemeldet"), nie als Wiederholung.
          abzeichen: anschlussVorbehalt
            ? <span className="vp-kern-abzeichen vp-ocpp-connector-note">{anschlussSatz}</span>
            : null,
        }}
        menue={menue}
        kopfAktion={onRename ? (
          <Recht aktion="geraet.einrichten"><button type="button" className="vp-btn vp-btn--outline vp-btn--md" onClick={onRename}>
            <Icon name="pencil" size={15} /> Anzeigename ändern
          </button></Recht>
        ) : null}
        unterKopf={(
          <>
            {error && (
              <div className={`vp-alert ${station == null && transactions.length === 0 ? 'vp-alert-err' : 'vp-alert-warn'}`} role="status">
                {error} <button type="button" className="vp-linkbtn" onClick={() => setReload((value) => value + 1)}>Erneut laden</button>
              </div>
            )}
            {pollError && <div className="vp-alert vp-alert-warn" role="status">Der Aktionsstatus konnte gerade nicht aktualisiert werden. Der letzte belegte Stand bleibt sichtbar; VoltPilot versucht es erneut.</div>}
          </>
        )}
        veraltet={!connection.online}
        bausteine={{ buehne, heute, aktivitaet }}
        details={details}
        technik={technik}
        entfernen={entfernenLink}
      />

      {actionOpen && (
        <ActionDialog definition={actionOpen} siteId={siteId} chargePointId={chargePointId}
          connected={connection.sendable} connectionDetail={connection.detail} transaction={hero.transaction}
          connectorId={state.connectorId}
          onClose={() => setActionOpen(null)} onCreated={(action) => {
            setData((old) => old ? { ...old, actions: [action, ...old.actions.filter((row) => row.id !== action.id)] } : old);
            // „Laden stoppen"/„Laden starten" wohnt seit Scheibe 3 hier (Technik
            // und Diagnose) - der Host lädt danach wie früher nach dem
            // Lastmanagement-Eingriff neu, statt stumm auf den nächsten Poll zu warten.
            if (action.action === 'RemoteStartTransaction' || action.action === 'RemoteStopTransaction') {
              onDatenGeaendert?.();
            }
          }} />
      )}

      {entfernenOffen && (
        <LadesaeuleEntfernenDialog
          siteId={siteId}
          kennung={chargePointId}
          name={fallbackTitle}
          onClose={() => setEntfernenOffen(false)}
          onEntfernt={() => {
            // Zurück zur Anlage - die Kennung meldet sich nicht mehr an, die Seite dieser Säule hat sonst nichts mehr zu zeigen.
            setEntfernenOffen(false);
            window.location.hash = siteHref;
          }}
        />
      )}
    </div>
  );
}

function OcppSection({ id, label, title, children }: { id: string; label: string; title: string; children: React.ReactNode }) {
  return <section id={id} className="vp-ocpp-section" tabIndex={-1}><div className="vp-ocpp-section-title"><div><span>{label}</span><h2>{title}</h2></div></div>{children}</section>;
}
function Fact({ label, value, detail, mono }: { label: string; value?: string | null; detail?: string | null; mono?: boolean }) {
  return <div><dt>{label}</dt><dd className={mono ? 'vp-mono' : undefined}>{value ? redactSensitiveText(value) : 'nicht gemeldet'}{detail && <small>{redactSensitiveText(detail)}</small>}</dd></div>;
}
function Empty({ text }: { text: string }) { return <div className="vp-ocpp-empty"><Icon name="activity" size={18} /><p>{text}</p></div>; }
function Search({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder: string }) {
  return <label className="vp-ocpp-search"><span className="vp-sr-only">{label}</span><Icon name="search" size={16} /><input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /></label>;
}
function StatusPill({ ok, children }: { ok: boolean; children: React.ReactNode }) { return <span className={`vp-ocpp-pill ${ok ? 'is-ok' : 'is-off'}`}><i />{children}</span>; }
function findAction(action: string): OcppActionDefinition { return OCPP_ACTIONS.find((item) => item.action === action)!; }
function time(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? redactSensitiveText(value) : date.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' }); }
function shortTime(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? redactSensitiveText(value) : `${date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`; }
function shortDateTime(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? redactSensitiveText(value) : date.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }); }
function completedEnergy(transaction: OcppTransaction): string | null {
  if (transaction.meterStop == null || !Number.isFinite(transaction.meterStart)) return null;
  const delta = transaction.meterStop - transaction.meterStart;
  return Number.isFinite(delta) && delta >= 0
    ? `${(delta / 1000).toLocaleString('de-DE', { maximumFractionDigits: 2 })} kWh`
    : null;
}
function contains(value: unknown, query: string): boolean { return !query.trim() || JSON.stringify(value).toLowerCase().includes(query.trim().toLowerCase()); }
function connectorStatus(status: string): string { return ({ Available: 'Frei', Preparing: 'Fahrzeug erkannt', Charging: 'Lädt', SuspendedEV: 'Auto pausiert', SuspendedEVSE: 'Station pausiert', Finishing: 'Wird beendet', Reserved: 'Reserviert', Unavailable: 'Außer Betrieb', Faulted: 'Störung' } as Record<string, string>)[status] ?? `Unbekannter Zustand · ${redactSensitiveText(status)}`; }

function MeterTable({ rows }: { rows: OcppMeterSample[] }) {
  return <div className="vp-ocpp-table-wrap"><table className="vp-ocpp-table"><thead><tr><th>Zeit / Stecker</th><th>Measurand</th><th>Wert</th><th>Einordnung</th><th>Quelle / Rohbeleg</th></tr></thead><tbody>
    {rows.map((row) => <tr key={`${row.eventId}-${row.meterValueIndex}-${row.sampledValueIndex}`}>
      <td data-label="Zeit / Stecker">{time(row.sampledAt)}<small>Stecker {row.connectorId}{row.transactionId != null ? ` · Tx #${row.transactionId}` : ''}</small></td>
      <td data-label="Measurand"><strong>{row.measurand ? redactSensitiveText(row.measurand) : 'Unbekanntes Measurand'}</strong><small>{redactSensitiveText(row.pointKey)}</small></td>
      <td data-label="Wert"><strong>{row.numericValue ?? redactSensitiveText(row.value)} {row.unit ? redactSensitiveText(row.unit) : ''}</strong><small>roh: {redactSensitiveText(row.value)} · Format {row.format ? redactSensitiveText(row.format) : 'unbekannt'}</small></td>
      <td data-label="Einordnung">{redactSensitiveText([row.context, row.phase, row.location].filter(Boolean).join(' · ')) || 'keine Semantik gemeldet'}</td>
      <td data-label="Quelle / Rohbeleg">{redactSensitiveText(row.source)}<small>Event {redactSensitiveText(row.eventId)}</small></td>
    </tr>)}
  </tbody></table></div>;
}

function EventList({ rows }: { rows: OcppProtocolEvent[] }) {
  return <ol className="vp-ocpp-events">{rows.map((row) => <li key={row.eventId} className={row.messageType === 'CallError' || row.errorCode ? 'is-error' : ''}>
    <time>{time(row.occurredAt)}</time><div><strong>{redactSensitiveText(row.action || row.messageType)}</strong><span>{redactSensitiveText(`${row.direction} · ${row.messageType}${row.correlationId ? ` · ${row.correlationId}` : ''}`)}</span>
      {(row.errorCode || row.errorDescription) && <p>{redactSensitiveText(row.errorCode || 'OCPP-Fehler')} · {row.errorDescription ? redactSensitiveText(row.errorDescription) : 'keine Beschreibung geliefert'}</p>}
      <details><summary>Technische Details und Rohbeleg</summary><pre>{safeJson({ errorDetails: row.errorDetails, payload: row.payload, eventId: row.eventId })}</pre></details>
    </div></li>)}</ol>;
}

function GapEvidence({ gaps }: { gaps: OcppDataGap[] }) {
  if (!gaps.length) return <p className="vp-ocpp-gap-ok">Keine unvollständige Journalspanne gemeldet.</p>;
  return <div className="vp-ocpp-gaps" role="status"><strong>{gaps.length} belegte Datenlücke{gaps.length === 1 ? '' : 'n'}</strong>
    <p>In diesen Zeiträumen ist das Protokoll nachweislich unvollständig; fehlende Ereignisse werden nicht als „nicht passiert“ gewertet.</p>
    <details><summary>Lückennachweise anzeigen</summary><ul>{gaps.map((gap) => <li key={gap.eventId}>
      <span>{time(gap.reportedAt)} · {gap.droppedCount.toLocaleString('de-DE')} verworfene Ereignisse</span>
      <small>{gap.firstOccurredAt ? time(gap.firstOccurredAt) : 'Beginn unbekannt'} bis {gap.lastOccurredAt ? time(gap.lastOccurredAt) : 'Ende unbekannt'} · Gründe {safeJson(gap.reasons)}</small>
    </li>)}</ul></details>
  </div>;
}

function TransactionList({ rows }: { rows: OcppTransaction[] }) {
  return <div className="vp-ocpp-transactions">{rows.map((row) => <article key={`${row.chargePointId}-${row.transactionId}`}>
    <div className="vp-ocpp-transaction-head"><div><span>Transaktion #{row.transactionId} · Stecker {row.connectorId}</span><strong>{row.stoppedAt ? 'Abgeschlossen' : 'Läuft'}</strong></div><StatusPill ok={!row.stoppedAt}>{row.stoppedAt ? redactSensitiveText(row.stopReason || 'beendet') : 'aktiv'}</StatusPill></div>
    <dl><Fact label="Beginn" value={time(row.startedAt)} /><Fact label="Ende" value={row.stoppedAt ? time(row.stoppedAt) : null} />
      <Fact label="Zähler" value={`${row.meterStart}${row.meterStop != null ? ` → ${row.meterStop}` : ' → läuft'}`} />
      <Fact label="Energie" value={completedEnergy(row) ?? 'Energie nicht verfügbar'} />
      <Fact label="Autorisierung" value={`${maskReference(row.startIdTagRef)}${row.stopIdTagRef ? ` → ${maskReference(row.stopIdTagRef)}` : ''}`} mono />
      <Fact label="Reservierung / Profil" value={[row.reservationId != null && `#${row.reservationId}`, row.chargingProfileId != null && `Profil #${row.chargingProfileId}`, row.chargingProfilePurpose].filter(Boolean).join(' · ') || null} />
    </dl>
    {Boolean(row.transactionData) && <details><summary>TransactionData (maskiert)</summary><pre>{safeJson(row.transactionData)}</pre></details>}
  </article>)}</div>;
}

function ActionJournal({ siteId, actions, onChanged }: { siteId: string; actions: OcppAction[]; onChanged: (action: OcppAction) => void }) {
  if (!actions.length) return <div className="vp-ocpp-journal"><h3>Letzte Aktionen</h3><Empty text="Noch keine OCPP-Aktion ausgeführt." /></div>;
  return <div className="vp-ocpp-journal"><h3>Letzte Aktionen</h3><ol>{actions.slice(0, 12).map((action) =>
    <ActionJournalItem key={action.id} siteId={siteId} action={action} onChanged={onChanged} />)}</ol></div>;
}

function ActionJournalItem({ siteId, action, onChanged }: { siteId: string; action: OcppAction; onChanged: (action: OcppAction) => void }) {
  const [audit, setAudit] = useState<OcppActionAudit[] | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);
  const state = actionState(action.state);
  const deadline = Date.parse(action.deadlineAt);
  const lateResponse = Boolean(action.responseAt && Number.isFinite(deadline) && Date.parse(action.responseAt) > deadline);
  const lateEffect = Boolean(action.effectAt && Number.isFinite(deadline) && Date.parse(action.effectAt) > deadline);

  async function loadAudit() {
    if (auditBusy) return;
    setAuditBusy(true); setRowError(null);
    try { setAudit(await api.ocppActionAudit(siteId, action.id)); }
    catch (cause) { setRowError(safeActionError(cause)); }
    finally { setAuditBusy(false); }
  }

  async function cancel() {
    if (cancelBusy) return;
    setCancelBusy(true); setRowError(null);
    try {
      await api.cancelOcppAction(siteId, action.id);
      onChanged(await api.ocppAction(siteId, action.id));
      setAudit(null);
    } catch (cause) { setRowError(safeActionError(cause)); }
    finally { setCancelBusy(false); }
  }

  return <li className={`is-${state.tone}`}><div className="vp-ocpp-action-result-head"><strong>{redactSensitiveText(OCPP_ACTIONS.find((item) => item.action === action.action)?.label ?? action.action)}</strong><time>{time(action.updatedAt)}</time></div>
    <div className="vp-ocpp-two-results"><span><small>OCPP-Antwort</small>{redactSensitiveText(lateResponse ? 'Antwort verspätet eingetroffen' : state.response)}{action.responseStatus ? ` · ${redactSensitiveText(action.responseStatus)}` : ''}</span><span><small>Wirkungsstatus</small>{redactSensitiveText(lateEffect ? 'Wirkung verspätet beobachtet' : state.effect)}</span></div>
    {action.reason && <p>{redactSensitiveText(action.reason)}</p>}
    {rowError && <div className="vp-alert vp-alert-err" role="alert">{rowError}</div>}
    <div className="vp-ocpp-journal-actions">
      {action.state === 'prepared' && <button type="button" className="vp-btn vp-btn--outline vp-btn--md" disabled={cancelBusy} onClick={() => { void cancel(); }}>{cancelBusy ? 'Wird abgebrochen …' : 'Vor Versand abbrechen'}</button>}
      <button type="button" className="vp-linkbtn" disabled={auditBusy} onClick={() => { void loadAudit(); }}>{auditBusy ? 'Auditspur wird geladen …' : audit ? 'Auditspur aktualisieren' : 'Unveränderliche Auditspur laden'}</button>
    </div>
    {audit && <ol className="vp-ocpp-audit" aria-label="Unveränderliche Auditspur">{audit.map((entry) => <li key={entry.id}>
      <time>{time(entry.occurredAt)}</time><strong>{redactSensitiveText(actionState(entry.state).response)}</strong><span>{redactSensitiveText(entry.actor)}{entry.reason ? ` · ${redactSensitiveText(entry.reason)}` : ''}</span>
    </li>)}</ol>}
    <details><summary>Anforderung und technische Belege</summary><pre>{safeJson({ correlationId: action.correlationId, request: action.request, response: action.response, effect: action.effect })}</pre></details>
  </li>;
}

function ActionDialog({ definition, siteId, chargePointId, connected, connectionDetail, transaction, connectorId, onClose, onCreated }: {
  definition: OcppActionDefinition; siteId: string; chargePointId: string; connected: boolean;
  connectionDetail: string; transaction: OcppTransaction | null; connectorId: number | null;
  onClose: () => void; onCreated: (action: OcppAction) => void;
}) {
  const initial = Object.fromEntries(definition.fields.map((field) => [field.key, field.defaultValue ?? ''])) as Record<string, string>;
  if (connectorId != null) initial.connectorId = String(connectorId);
  if (transaction) { initial.transactionId ||= String(transaction.transactionId); initial.connectorId ||= String(transaction.connectorId); }
  const [values, setValues] = useState(initial);
  const [intent, setIntent] = useState<OcppActionIntent | null>(null);
  const [phrase, setPhrase] = useState('');
  const [handoffInput, setHandoffInput] = useState('');
  const [handoff, setHandoff] = useState<OcppActionHandoff | null>(null);
  const [handoffCode, setHandoffCode] = useState('');
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<OcppAction | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  const attemptRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const requestSeedRef = useRef(crypto.randomUUID());
  closeRef.current = onClose;
  useEffect(() => {
    const previousFocus = fokusAusloeser();
    // The house's single counted scroll lock (`ueberlagerung.js`), never a per-dialog "previous" value.
    const releaseScroll = sperreSeitenScroll();
    dialogRef.current?.focus();
    return () => {
      releaseScroll();
      previousFocus?.focus();
    };
  }, []);
  const missing = handoff ? undefined : definition.fields.find((field) => field.required && !values[field.key]?.trim());
  const hard = Boolean(handoff) || actionNeedsIntent(definition.action, values);
  const waitingForSecondOperator = Boolean(intent?.fourEyes && !handoff);

  function requestClose() { if (!busy) closeRef.current(); }

  function onDialogKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      if (!busy) { event.preventDefault(); event.stopPropagation(); requestClose(); }
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = fokussierbare(dialogRef.current);
    if (!focusable.length) return;
    const current = document.activeElement as HTMLElement | null;
    const index = current ? focusable.indexOf(current) : -1;
    const target = event.shiftKey
      ? focusable[(index <= 0 ? focusable.length : index) - 1]
      : focusable[(index + 1) % focusable.length];
    event.preventDefault();
    target?.focus();
  }

  function updateValue(key: string, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    requestSeedRef.current = crypto.randomUUID();
    setIntent(null); setPhrase(''); setHandoff(null); setHandoffCode(''); setCopied(false);
  }

  function importHandoff() {
    try {
      const parsed = parseActionHandoff(handoffInput, { siteId, chargePointId, action: definition.action });
      setHandoff(parsed); setIntent(parsed.intent); setPhrase(''); setHandoffError(null); setError(null);
    } catch (cause) {
      const kind = cause instanceof Error ? cause.message : 'format';
      setHandoffError(kind === 'expired' ? 'Diese Übergabe ist abgelaufen. Der erste Operator muss eine neue erzeugen.'
        : kind === 'binding' ? 'Die Übergabe gehört nicht zu dieser Station oder Aktion.'
          : 'Der Übergabecode ist unvollständig oder beschädigt.');
    }
  }

  async function submit() {
    if (missing || !connected || busy || waitingForSecondOperator) return;
    setBusy(true); setError(null);
    try {
      const request = handoff?.request ?? actionRequest(definition.action, values, requestSeedRef.current);
      const connectorId = handoff?.connectorId ?? (values.connectorId ? Number(values.connectorId) : undefined);
      const transactionId = handoff?.transactionId ?? (values.transactionId ? Number(values.transactionId) : undefined);
      if (hard && !intent) {
        const next = await api.createOcppActionIntent(siteId, chargePointId, { action: definition.action, connectorId, transactionId, request });
        setIntent(next);
        if (next.fourEyes) setHandoffCode(actionHandoffCode({
          version: 1, siteId, chargePointId, action: definition.action,
          connectorId, transactionId, request, intent: next,
        }));
        return;
      }
      const fingerprint = actionFingerprint(definition.action, connectorId, transactionId, request);
      if (attemptRef.current?.fingerprint !== fingerprint) {
        attemptRef.current = { fingerprint, key: crypto.randomUUID() };
      }
      const action = await api.createOcppAction(siteId, chargePointId, {
        action: definition.action, connectorId, transactionId, request,
        ...(intent ? { intentId: intent.id, confirmationPhrase: phrase } : {}),
      }, attemptRef.current.key);
      setCreated(action); onCreated(action);
    } catch (cause) {
      setError(safeActionError(cause));
    } finally { setBusy(false); }
  }

  return <div className="vp-ocpp-dialog-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && requestClose()}>
    <section ref={dialogRef} tabIndex={-1} className={`vp-ocpp-dialog${hard ? ' is-hard' : ''}`} role="dialog" aria-modal="true"
      aria-labelledby="ocpp-action-title" aria-describedby="ocpp-action-description" onKeyDown={onDialogKeyDown}>
      <header><div><p>OCPP 1.6 · {ACTION_GROUP_LABEL[definition.group]}</p><h2 id="ocpp-action-title">{definition.label}</h2></div><button type="button" onClick={requestClose} disabled={busy} aria-label="Dialog schließen">×</button></header>
      {created ? <div className="vp-ocpp-created"><StatusPill ok={actionState(created.state).tone === 'ok'}>{redactSensitiveText(actionState(created.state).response)}</StatusPill>
        <h3>Befehl ist erfasst</h3><p>{redactSensitiveText(actionState(created.state).effect)}. Diese zweite Aussage aktualisiert sich im Aktionsjournal.</p>
        <button type="button" className="vp-btn vp-btn--primary vp-btn--md" onClick={requestClose}>Zum Journal</button></div> : <>
        <div id="ocpp-action-description" className="vp-ocpp-impact"><strong>Auswirkung</strong><p>{definition.impact}</p><strong>Bestätigung</strong><p>{definition.confirmation}</p></div>
        {!connected && <div className="vp-alert vp-alert-warn" role="alert">Nicht sendbar: {connectionDetail} Eingaben bleiben sichtbar, Senden ist gesperrt.</div>}
        <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          {definition.action === 'UpdateFirmware' && !intent && <details className="vp-ocpp-handoff-import"><summary>Vier-Augen-Übergabe eines anderen Operators übernehmen</summary>
            <label><span>Übergabecode</span><textarea value={handoffInput} onChange={(event) => setHandoffInput(event.target.value)} /></label>
            {handoffError && <p className="vp-ocpp-validation" role="alert">{handoffError}</p>}
            <button type="button" className="vp-btn vp-btn--outline vp-btn--md" onClick={importHandoff} disabled={!handoffInput.trim()}>Übergabe prüfen</button>
          </details>}
          {handoff ? <div className="vp-ocpp-handoff-bound"><strong>Gebundene Übergabe übernommen</strong><p>Station, Aktion, Nutzlast und Ablauf sind serverseitig gebunden. Änderungen sind nicht möglich.</p><pre>{safeJson({ action: handoff.action, connectorId: handoff.connectorId, transactionId: handoff.transactionId, request: handoff.request, expiresAt: handoff.intent.expiresAt })}</pre></div>
            : <div className="vp-ocpp-form-grid">{definition.fields.map((field) => field.kind === 'select'
              ? <VpPicker key={field.key} label={`${field.label}${field.required ? ' *' : ''}`} hint={field.help} value={values[field.key] ?? ''} options={field.options ?? []} onChange={(value) => updateValue(field.key, value)} />
              : <label key={field.key}><span>{field.label}{field.required ? ' *' : ''}</span>
                {field.kind === 'textarea' ? <textarea value={values[field.key] ?? ''} placeholder={field.placeholder} onChange={(event) => updateValue(field.key, event.target.value)} />
                  : <input type={field.kind} value={values[field.key] ?? ''} placeholder={field.placeholder} onChange={(event) => updateValue(field.key, event.target.value)} />}
                {field.help && <small>{field.help}</small>}</label>)}</div>}
          {intent?.fourEyes && !handoff && <div className="vp-ocpp-strong-confirm"><strong>Übergabe an zweiten Plattformoperator</strong><p>Dieser Intent darf nicht vom vorbereitenden Konto ausgeführt werden. Übergeben Sie den Code vor {time(intent.expiresAt)} an einen anderen Plattformoperator. Er öffnet dieselbe Aktion und übernimmt den Code.</p>
            <label><span>Gebundener Übergabecode</span><textarea readOnly value={handoffCode} /></label>
            <button type="button" className="vp-btn vp-btn--outline vp-btn--md" onClick={() => { void navigator.clipboard?.writeText(handoffCode).then(() => setCopied(true)); }}>{copied ? 'Übergabecode kopiert' : 'Übergabecode kopieren'}</button>
          </div>}
          {intent && (!intent.fourEyes || handoff) && <div className="vp-ocpp-strong-confirm"><strong>Starke Bestätigung</strong><p>Geben Sie die einmalige Phrase exakt ein. Sie läuft {time(intent.expiresAt)} ab.{handoff ? ' Sie bestätigen als zweiter Plattformoperator die unverändert gebundene Übergabe.' : ''}</p><code>{intent.phrase}</code><label><span>Bestätigungsphrase</span><input value={phrase} onChange={(event) => setPhrase(event.target.value)} autoComplete="off" /></label></div>}
          {error && <div className="vp-alert vp-alert-err" role="alert">{error}</div>}
          {missing && <p className="vp-ocpp-validation" role="status">Pflichtfeld fehlt: {missing.label}</p>}
          <footer><button type="button" className="vp-btn vp-btn--outline vp-btn--md" onClick={requestClose} disabled={busy}>Abbrechen</button><button type="submit" className={`vp-btn vp-btn--md ${hard ? 'vp-ocpp-danger' : 'vp-btn--primary'}`} disabled={Boolean(missing) || !connected || busy || waitingForSecondOperator || Boolean(intent && (!intent.fourEyes || handoff) && phrase !== intent.phrase)}>{busy ? 'Wird geprüft …' : waitingForSecondOperator ? 'Übergabe durch zweiten Operator erforderlich' : hard && !intent ? 'Starke Bestätigung vorbereiten' : 'Prüfen und senden'}</button></footer>
        </form>
      </>}
    </section>
  </div>;
}
