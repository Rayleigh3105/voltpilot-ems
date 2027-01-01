import { Recht } from './Recht';
import { UEMS_GERAETE_SUCHEN } from '../glossar';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '../../designsystem/components/core/Badge';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { IconTile } from '../../designsystem/components/core/IconTile';
import { Input } from '../../designsystem/components/forms/Input';
import { Modal } from '../../designsystem/components/shell/Modal';
import {
  ApiError,
  deviceLiveStatus,
  deviceWaitedTooLong,
  type Device,
  type BoxTauschAntwort,
  type BoxTauschOcpp,
  type DevicePurgeResult,
  type Site,
  type UemsDatenquelle,
} from '../api';
import { api } from '../apiVoll';
import { fmtRelative } from '../format';
import { DangerZone } from './DangerZone';
import { VpPicker } from './VpPicker';
import { HelpLink } from '../help/HelpProvider';
import { DEVICE_ID_FIELD, DEVICE_ID_LIMIT_MSG, DEVICE_ID_TAKEN_MSG, DEVICE_ID_UNKNOWN_MSG } from '../anlageFlow';
import { BoxFremdKonto } from './BoxVerbunden';
import { BoxWeg } from '../boxweg/BoxWeg';
import { KoppelBand } from './KoppelBand';
import { kennungWieGedruckt, vergissKoppelRef } from '../koppelLink';
import { BLATT } from '../koppelTexte';
import { isPlatformAdmin } from '../auth';
import { kennungSendbar, pruefeKennung } from '../edgeRef';
import { KennungFeld } from './KennungFeld';
import { ocppSchritt, tauschFehler, tauschFolgen } from '../boxDialoge';

/** Status badge for a device row/detail (zero-touch onboarding states). */
export function DeviceStatusBadge({ device }: { device: Device }) {
  const status = deviceLiveStatus(device);
  if (status === 'online') {
    return (
      <Badge variant="ok" dot>
        online
      </Badge>
    );
  }
  if (status === 'waiting') {
    return (
      <Badge variant="warn" dot>
        wartet auf erste Daten
      </Badge>
    );
  }
  return (
    <Badge variant="off" dot>
      offline
    </Badge>
  );
}

/**
 * ZERO-TOUCH "VoltPilot-Box hinzufügen" drawer: the customer enters ONLY the
 * Edge-Referenz and picks the Anlage - no IDs, no commands, no connection
 * panel. The cloud provisions the physical device over the MQTT handshake
 * (docs/contracts/mqtt-provisioning.schema.json); the row flips to online as
 * soon as the first telemetry arrives.
 */
export function AddDeviceDrawer({
  open,
  onClose,
  sites,
  onClaimed,
  nachfolgerVon = null,
  vorschlag = null,
  datenquellen = [],
  wallboxen = [],
  // EIN Name je Handlung: eine Box anmelden heißt überall „VoltPilot-Box hinzufügen“ — „Gerät hinzufügen“
  // ist der Gerätekatalog (Zähler, Wechselrichter, Ladesäule hinter der Box).
  title = 'VoltPilot-Box hinzufügen',
  onGeraeteSuchen = null,
}: {
  open: boolean;
  onClose: () => void;
  sites: Site[];
  onClaimed: (device: Device) => void;
  /** Auf der Box-Seite: dieselbe Claim-Strecke, danach eine getrennte Bestätigung des Tauschs. */
  nachfolgerVon?: Device | null;
  /** Die Referenz aus dem Direktlink vom Gehäuse (`koppelLink.ts`): steht beim Öffnen im Feld. */
  vorschlag?: string | null;
  datenquellen?: UemsDatenquelle[];
  /** Die Namen der Wallboxen, die an der bisherigen Box hängen; sie wechseln mit der Box. */
  wallboxen?: readonly string[];
  /** Titel und Knopf; der Aufbau nennt die Box beim Namen („VoltPilot-Box hinzufügen"). */
  title?: string;
  /**
   * Gerätesuche (Bericht §4 „Einstiege"): nach dem Anmelden ist „Geräte suchen" der nächste Schritt; null = der Wirt
   * bietet ihn hier nicht an (Box-Tausch, Flotte).
   */
  onGeraeteSuchen?: ((device: Device) => void) | null;
}) {
  const [externalRef, setExternalRef] = useState('');
  const [siteId, setSiteId] = useState('');
  const [abgeschickt, setAbgeschickt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<Device | null>(null);
  const [tausch, setTausch] = useState<BoxTauschAntwort | null>(null);
  // M11 (Konzept vp-qr-einstieg, QE-5 A): die Kennung ist nicht verbindbar - eigene Ansicht statt roter Zeile.
  const [fremd, setFremd] = useState<string | null>(null);
  const refInput = useRef<HTMLInputElement>(null);
  // Die Plattform verbindet auch freie Kennungen (der Server erlaubt sie nur ihr, B4).
  const frei = isPlatformAdmin();

  useEffect(() => {
    if (!siteId && sites[0]) setSiteId(sites[0].id);
  }, [sites, siteId]);

  useEffect(() => {
    if (open && vorschlag) setExternalRef(vorschlag);
  }, [open, vorschlag]);

  const siteName = (id: string) => sites.find((s) => s.id === id)?.name ?? id.slice(0, 8);

  async function claim() {
    if (busy || !siteId) return;
    const pruefung = pruefeKennung(externalRef);
    const kennung = frei ? externalRef.trim() : pruefung.kennung;
    if (frei ? !kennung : !kennungSendbar(pruefung)) {
      // Mirror RegisterForm: keep the button live, point at the field (m6).
      setAbgeschickt(true);
      refInput.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const device = await api.claimDevice(siteId, kennung);
      // Verbunden: die Box aus dem QR-Code ist erledigt, Tab und Browser vergessen sie (QE-3 B).
      if (vorschlag && kennung === vorschlag) vergissKoppelRef();
      setClaimed(device);
      setExternalRef('');
      setAbgeschickt(false);
      onClaimed(device);
      // N3: stößt den Kopf an, seine eigene (sonst bis zu 30 s alte) Geräteliste neu zu fragen.
      window.dispatchEvent(new Event('vp-geraet-verbunden'));
    } catch (e) {
      if (!nachfolgerVon && e instanceof ApiError && e.status === 409) {
        setFremd(kennung);
        return;
      }
      setError(
        e instanceof ApiError && e.status === 422
          ? DEVICE_ID_UNKNOWN_MSG
          : e instanceof ApiError && e.status === 409
            ? DEVICE_ID_TAKEN_MSG
            : e instanceof ApiError && e.status === 429
              ? DEVICE_ID_LIMIT_MSG
            : e instanceof ApiError && e.status === 404
              ? 'Die gewählte Anlage wurde nicht gefunden. Bitte laden Sie die Seite neu.'
              : 'Die Box konnte nicht hinzugefügt werden. Bitte versuchen Sie es erneut.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function nachfolgerBestaetigen() {
    if (!claimed || !nachfolgerVon || busy) return;
    setBusy(true);
    setError(null);
    try {
      setTausch(await api.boxTauschen(claimed.id, nachfolgerVon.id));
    } catch (e) {
      setError(tauschFehler(e));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    // Abbruch ohne Verbinden: die Box aus dem QR-Code ist damit erledigt (QE-2 A, QE-3 B).
    if (vorschlag && !claimed) vergissKoppelRef();
    setClaimed(null);
    setTausch(null);
    setError(null);
    setFremd(null);
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={nachfolgerVon ? 'Box tauschen' : title}
      icon={
        <IconTile category="battery" size={40}>
          <Icon name="zap" size={20} />
        </IconTile>
      }
      footer={
        claimed && nachfolgerVon && !tausch ? (
          <>
            <Button variant="ghost" onClick={close} disabled={busy}>Später fortsetzen</Button>
            <Recht aktion="datenquelle.zustaendigkeit"><Button variant="primary" onClick={() => void nachfolgerBestaetigen()} disabled={busy}>
              {busy ? 'Wird vorbereitet …' : 'Box-Tausch bestätigen'}
            </Button></Recht>
          </>
        ) : claimed && onGeraeteSuchen ? (
          <>
            <Button variant="ghost" onClick={close}>Fertig</Button>
            <Recht aktion="geraet.einrichten"><Button variant="primary" onClick={() => onGeraeteSuchen(claimed)} data-testid="box-angemeldet-suchen">
              {UEMS_GERAETE_SUCHEN}
            </Button></Recht>
          </>
        ) : claimed ? (
          <Button variant="primary" onClick={close}>
            Fertig
          </Button>
        ) : fremd ? (
          <Button variant="ghost" onClick={close}>
            Abbrechen
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={close}>
              Abbrechen
            </Button>
            <Recht aktion="geraet.einrichten"><Button variant="primary" onClick={claim} disabled={busy || !siteId}>
              {busy ? 'Wird hinzugefügt…' : title}
            </Button></Recht>
          </>
        )
      }
    >
      {claimed ? (
        <>
          {nachfolgerVon && <div className={`vp-alert ${tausch?.zugestellt ? 'vp-alert-ok' : 'vp-alert-info'}`} style={{ marginTop: 0 }} role="status">
            {nachfolgerVon
              ? tausch
                ? tausch.zugestellt
                  ? 'Box-Tausch abgeschlossen. Die neue Box übernimmt die Aufgaben.'
                  : 'Box-Tausch vorbereitet. Die Änderung wird zugestellt, sobald die Box erreichbar ist.'
                : <>Neue Box <b>{claimed.externalRef}</b> verbunden. Der Tausch ist noch nicht bestätigt.</>
              : null}
          </div>}
          {nachfolgerVon && !tausch ? (
            <section className="vp-dqa-folgen" aria-label="Folgen des Box-Tauschs">
              <h3>Was danach gilt</h3>
              <ul>{tauschFolgen(
                nachfolgerVon,
                claimed,
                datenquellen.filter((q) => q.zustaendige_box?.id === nachfolgerVon.id),
                nachfolgerVon.fuehrtAnlage === true,
                wallboxen,
              ).map((satz) => <li key={satz}>{satz}</li>)}</ul>
              <p>Bestätigen Sie erst nach dieser Prüfung. Bis dahin bleibt die bisherige Box zuständig.</p>
            </section>
          ) : null}
          {tausch?.tausch.ocpp ? <OcppSchrittKarte ocpp={tausch.tausch.ocpp} /> : null}
          {error && <div className="vp-alert vp-alert-err">{error}</div>}
          {/* M8/M9 (QE-4 A): ehrlich, ob sich die Box schon meldet - die Knöpfe trägt der Fuß des Blatts. */}
          {!nachfolgerVon && (
            <>
              <BoxWeg box={claimed} anlageName={siteName(claimed.siteId)} />
              {onGeraeteSuchen && (
                <p className="vp-note">Danach findet „Geräte suchen“ Wechselrichter, Zähler, Wallboxen und Schalter in Ihrem Heimnetz – es wird nur gelesen.</p>
              )}
            </>
          )}
        </>
      ) : fremd ? (
        <BoxFremdKonto
          kennung={fremd}
          onAndere={() => {
            if (vorschlag && fremd === vorschlag) vergissKoppelRef();
            setFremd(null);
            setExternalRef('');
            setAbgeschickt(false);
            requestAnimationFrame(() => refInput.current?.focus());
          }}
        />
      ) : (
        <>
          {/* M7: die Kennung kam aus dem QR-Code - woher, sagt das Band. */}
          {vorschlag && !nachfolgerVon && (
            <KoppelBand zeile={BLATT.bandZeile}>{BLATT.band(kennungWieGedruckt(vorschlag))}</KoppelBand>
          )}
          <p className="vp-note" style={{ marginTop: 0 }}>
            {nachfolgerVon
              ? `Verbinden Sie die neue Box mit ihrer Kennung als Nachfolger von ${nachfolgerVon.name || nachfolgerVon.externalRef}. Die bisherige Box bleibt bis zur zweiten Bestätigung unverändert.`
              : DEVICE_ID_FIELD.help}
          </p>
          <HelpLink article="box-verbinden">Hilfe beim Verbinden</HelpLink>
          <div className="vp-form-stack">
            <KennungFeld
              ref={refInput}
              id="claim-kennung"
              pflicht
              wert={externalRef}
              onWert={setExternalRef}
              abgeschickt={abgeschickt}
              frei={frei}
              onEnter={() => void claim()}
            />
            <VpPicker
              id="claim-site"
              label="Anlage"
              options={sites.map((s) => ({ value: s.id, label: s.name }))}
              value={siteId}
              onChange={setSiteId}
              searchPlaceholder="Anlage suchen …"
              disabled={Boolean(nachfolgerVon)}
            />
            {vorschlag && !nachfolgerVon && sites.length > 1 && (
              <p className="vp-note" style={{ margin: 0 }}>{BLATT.mehrereAnlagen(sites.length)}</p>
            )}
          </div>
          {sites.length === 0 && (
            <div className="vp-alert vp-alert-info">
              Sie haben noch keine Anlage - legen Sie zuerst eine Anlage an; die Box gehört immer zu einer Anlage.
            </div>
          )}
          {error && <div className="vp-alert vp-alert-err">{error}</div>}
        </>
      )}
    </Modal>
  );
}

/** Pflichtschritt nach dem Tausch einer Box mit Wallbox: die neue Adresse in die Wallbox eintragen. */
function OcppSchrittKarte({ ocpp }: { ocpp: BoxTauschOcpp }) {
  const sicht = ocppSchritt(ocpp);
  return (
    <section className="vp-dqa-folgen" aria-label="Neue Adresse in der Wallbox eintragen" data-testid="tausch-ocpp-schritt"
      style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
      <h3>Noch nötig: neue Adresse in der Wallbox eintragen</h3>
      <p>{sicht.satz}</p>
      {sicht.adresse ? <p><code>{sicht.adresse}/{ocpp.wallboxen[0] ?? 'Kennung'}</code></p> : null}
      <p>Wallbox{ocpp.wallboxen.length > 1 ? 'en' : ''}: {ocpp.wallboxen.join(', ')}. Bis dahin steuert VoltPilot sie nicht.</p>
    </section>
  );
}

/**
 * What removing a device actually takes away - ONE list, used by BOTH unclaim
 * entry points (the danger zone at the foot of the drawer AND the shortcut in
 * the "waiting too long" alert). The E3 Nebenwirkungs-Regel: an action that
 * devalues something else names the consequence BEFORE it runs, so the two
 * paths must never be able to promise different things.
 */
export function unclaimConsequences(device: Device): string[] {
  const name = device.name || device.externalRef;
  return [
    `Das Gerät „${name}" wird von Ihrem Konto getrennt`,
    'Die aufgezeichneten Messdaten bleiben erhalten – das Gerät wird als ausgebaut geführt',
    'Das physische Gerät verliert seinen Fahrplan und fällt in den sicheren Standardbetrieb zurück',
  ];
}

/**
 * Device detail drawer (row click): reference, site, status, last data - plus
 * "Bearbeiten" (type + label; the reference is the immutable identity) and the
 * unclaim delete with an explicit consequence list.
 */
export function DeviceDetailDrawer({
  device,
  sites,
  onClose,
  onChanged,
}: {
  device: Device | null;
  sites: Site[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [purgeDone, setPurgeDone] = useState<DevicePurgeResult | null>(null);

  useEffect(() => {
    setEditing(false);
    setDeleteError(null);
    setPurgeError(null);
    setPurgeDone(null);
  }, [device?.id]);

  if (!device) return null;
  const site = sites.find((s) => s.id === device.siteId);
  const status = deviceLiveStatus(device);
  const waitedTooLong = deviceWaitedTooLong(device);

  async function unclaim(d: Device) {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await api.deleteDevice(d.id);
      onClose();
      onChanged();
    } catch {
      setDeleteError('Das Gerät konnte nicht entfernt werden. Bitte versuchen Sie es erneut.');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function purgeData(d: Device) {
    setPurgeBusy(true);
    setPurgeError(null);
    try {
      const result = await api.purgeDeviceData(d.id);
      setPurgeDone(result);
      onChanged();
    } catch {
      setPurgeError(
        'Die Datenaufzeichnungen konnten nicht gelöscht werden. Bitte versuchen Sie es erneut.'
      );
    } finally {
      setPurgeBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={device.name || device.externalRef}
      icon={
        <IconTile category="battery" size={40}>
          <Icon name="zap" size={20} />
        </IconTile>
      }
      footer={
        <Button variant="ghost" onClick={onClose}>
          Schließen
        </Button>
      }
    >
      <div style={{ display: 'flex', gap: 'var(--vp-space-2)', flexWrap: 'wrap', marginBottom: 'var(--vp-space-5)' }}>
        <DeviceStatusBadge device={device} />
        {/* B4: dieses Blatt zeigt immer eine VoltPilot-Box (`GET /api/v1/devices`), nie ein
            Gerät der Anlage - `device.kind` ist hier ein Datenbank-Erbwert ohne Bedeutung und
            zeigte bisher fälschlich „Wechselrichter". */}
        <Badge variant="tint">VoltPilot-Box</Badge>
        {site && <Badge variant="tint">{site.name}</Badge>}
        {!editing && (
          <Recht aktion="geraet.einrichten"><Button
            variant="ghost"
            size="sm"
            iconLeft={<Icon name="pencil" size={16} />}
            onClick={() => setEditing(true)}
            style={{ marginLeft: 'auto' }}
          >
            Bearbeiten
          </Button></Recht>
        )}
      </div>

      {editing ? (
        <DeviceEditForm
          device={device}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      ) : (
        <>
          <table className="vp-table">
            <tbody>
              <tr>
                <th scope="row">Referenz</th>
                <td className="vp-mono">{device.externalRef}</td>
              </tr>
              <tr>
                <th scope="row">Bezeichnung</th>
                <td>{device.name ?? <span className="vp-muted">-</span>}</td>
              </tr>
              <tr>
                <th scope="row">Typ</th>
                <td>VoltPilot-Box</td>
              </tr>
              <tr>
                <th scope="row">Anlage</th>
                <td>{site?.name ?? device.siteId.slice(0, 8)}</td>
              </tr>
              <tr>
                <th scope="row">Zuletzt gesehen</th>
                <td>{fmtRelative(device.lastSeenAt)}</td>
              </tr>
            </tbody>
          </table>

          {status === 'waiting' && !waitedTooLong && (
            <div className="vp-alert vp-alert-info">
              Das Gerät ist mit Ihrem Konto verbunden, hat aber noch keine Daten gesendet. Schalten
              Sie es ein - es konfiguriert sich automatisch über seine Referenz und der
              Status wechselt auf <b>online</b>, sobald Messwerte eintreffen.
            </div>
          )}
          {status === 'waiting' && waitedTooLong && (
            <div className="vp-alert vp-alert-warn">
              <b>Seit der Verbindung ({fmtRelative(device.createdAt)}) sind noch keine
              Daten eingetroffen.</b> Das ist ungewöhnlich lange. Häufige Ursachen:
              <ul style={{ margin: '8px 0 12px', paddingLeft: '1.2em' }}>
                <li>
                  Die Geräte-ID wurde vertippt - vergleichen Sie{' '}
                  <span className="vp-mono">{device.externalRef}</span> Zeichen für Zeichen
                  mit der ID, die Ihr Gerät anzeigt.
                </li>
                <li>Das Gerät ist nicht mit Strom oder Internet verbunden.</li>
                <li>Der Wechselrichter ist am Gerät noch nicht eingerichtet.</li>
              </ul>
              Bei einer vertippten ID entfernen Sie das Gerät und verbinden es mit der
              korrekten ID neu.
              {/*
                This shortcut removes the device just like the danger zone below,
                so it goes through the SAME consequence list and confirm step -
                before it used to unclaim on a single click, which silently
                deleted every recorded measurement of that device.
              */}
              <DangerZone
                variant="inline"
                recht="komponente.loeschen"
          actionLabel="Gerät entfernen und neu verbinden"
                consequences={unclaimConsequences(device)}
                confirmLabel="Gerät endgültig entfernen"
                busy={deleteBusy}
                error={deleteError}
                onConfirm={() => void unclaim(device)}
              />
            </div>
          )}
          {status === 'stale' && (
            <div className="vp-alert vp-alert-info">
              Seit über 5 Minuten keine Daten. Prüfen Sie Stromversorgung und
              Netzwerk des Geräts; nach dem Neustart konfiguriert es sich automatisch neu.
            </div>
          )}

          {purgeDone ? (
            <div className="vp-alert vp-alert-ok" style={{ marginTop: 'var(--vp-space-5)' }}>
              <b>Datenaufzeichnungen gelöscht.</b> Alle bisherigen Messdaten dieses
              Geräts wurden unwiderruflich entfernt
              {purgeDone.purgedRows > 0 ? ` (${purgeDone.purgedRows.toLocaleString('de-DE')} Datenpunkte)` : ''}.
              {' '}
              {purgeDone.deviceNotified
                ? 'Das Gerät leert seinen lokalen Zwischenspeicher automatisch - sofort, oder sobald es das nächste Mal online ist.'
                : 'Das Gerät wird benachrichtigt, sobald die Verbindung zur Geräte-Cloud wieder steht; ältere Messwerte werden bis dahin nicht mehr angenommen.'}
              {' '}Neue Messwerte werden ab jetzt wieder normal aufgezeichnet.
            </div>
          ) : (
            <DangerZone
              recht="aufzeichnungen.loeschen"
          actionLabel="Datenaufzeichnungen löschen"
              description="Löscht alle bisher aufgezeichneten Messdaten dieses Geräts unwiderruflich. Das Gerät bleibt verbunden und zeichnet ab sofort wieder neu auf."
              consequences={[
                `Alle Messdaten von „${device.name || device.externalRef}" werden endgültig gelöscht - auch aus Verlauf, Historie und Statistiken`,
                'Auch der lokale Zwischenspeicher auf dem Gerät wird geleert; ist das Gerät gerade offline, passiert das automatisch beim nächsten Verbinden',
                'Das Gerät selbst bleibt verbunden und funktioniert unverändert weiter - neue Messwerte laufen normal ein',
              ]}
              confirmLabel="Datenaufzeichnungen endgültig löschen"
              typeToConfirm={device.name || device.externalRef}
              busy={purgeBusy}
              error={purgeError}
              onConfirm={() => void purgeData(device)}
            />
          )}

          <DangerZone
            recht="komponente.loeschen"
          actionLabel="Gerät entfernen"
            description="Falsches Gerät verbunden? Entfernen macht die Geräte-ID wieder frei - sie kann danach erneut (auch von einem anderen Konto) verbunden werden."
            consequences={unclaimConsequences(device)}
            confirmLabel="Gerät endgültig entfernen"
            busy={deleteBusy}
            error={deleteError}
            onConfirm={() => void unclaim(device)}
          />
        </>
      )}
    </Modal>
  );
}

/**
 * Inline edit form: type + Bezeichnung only. The Referenz is deliberately not
 * editable - it is the device's identity (sticker/topics); a wrong reference
 * is fixed by removing the device and connecting the right one.
 */
function DeviceEditForm({
  device,
  onCancel,
  onSaved,
}: {
  device: Device;
  onCancel: () => void;
  onSaved: (updated: Device) => void;
}) {
  const [kind, setKind] = useState(device.kind);
  const [name, setName] = useState(device.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateDevice(device.id, { kind, name: name.trim() || null });
      onSaved(updated);
    } catch {
      setError('Die Änderungen konnten nicht gespeichert werden. Bitte versuchen Sie es erneut.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginBottom: 'var(--vp-space-4)' }}>
      <div className="vp-form-stack">
        <Input label="Referenz" value={device.externalRef} disabled readOnly
          hint="Die Referenz ist die Identität des Geräts und kann nicht geändert werden. Falsche Referenz? Entfernen Sie das Gerät und verbinden Sie das richtige." />
        <Input
          label="Bezeichnung"
          placeholder="z. B. Wechselrichter Garage"
          value={name}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
        />
        <VpPicker
          id="edit-device-kind"
          label="Typ"
          options={[
            { value: 'inverter', label: 'Wechselrichter' },
            { value: 'battery', label: 'Batteriespeicher' },
            { value: 'meter', label: 'Zähler' },
          ]}
          value={kind}
          onChange={setKind}
        />
      </div>
      {error && <div className="vp-alert vp-alert-err">{error}</div>}
      <div style={{ display: 'flex', gap: 'var(--vp-space-2)', justifyContent: 'flex-end', marginTop: 'var(--vp-space-4)' }}>
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
        <Recht aktion="geraet.einrichten"><Button variant="primary" size="sm" onClick={save} disabled={busy}>
          {busy ? 'Wird gespeichert…' : 'Änderungen speichern'}
        </Button></Recht>
      </div>
    </div>
  );
}
