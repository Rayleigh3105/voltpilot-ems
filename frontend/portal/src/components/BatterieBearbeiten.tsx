import { useEffect, useRef, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { Input } from '../../designsystem/components/forms/Input';
import { VpPicker } from './VpPicker';
import { InfoTip } from './InfoTip';
import { Recht } from './Recht';
import { ApiError, type Device, type SiteAsset } from '../api';
import { api } from '../apiVoll';
import { BATTERY_NO_DEVICE_WARNING } from '../fleet';
import { fmtNum } from '../format';

/**
 * Der Speicher: alle Werte auf einen Blick - Kapazität, Leistungen,
 * Wirkungsgrad, steuerndes Gerät - und „Speicher bearbeiten". Er ist auch der
 * einzige Ort, an dem eine Anlage OHNE Marktstammdaten ihren Speicher pflegt.
 * Ohne steuerndes Gerät steht die Warnung immer oben: der Fahrplan kann dann
 * nicht wirken.
 *
 * Umgezogen von der Einstellungen-Seite auf die Gerätezeite des Speichers
 * (vp-anlage-konzept-n1 E3, Scheibe S5, Bericht §6.4): „Größe“ auf der
 * Geräteseite öffnet dieses Blatt unverändert.
 */
export function BatteryControlSection({
  siteId,
  battery,
  devices,
  onSaved,
  hideWarning = false,
  startEditing = false,
  onEditCancel,
}: {
  siteId: string;
  battery: SiteAsset | null;
  devices: Device[];
  onSaved: (assets: SiteAsset[]) => void;
  /** Die Seite zeigt die Warnung selbst schon an der Gruppe. */
  hideWarning?: boolean;
  /** Direkt im Formular beginnen („Speicher hinzufügen", „Gerät zuordnen"). */
  startEditing?: boolean;
  /** „Abbrechen" im Formular schließt die umgebende Fläche statt zur Lese-Ansicht zu wechseln. */
  onEditCancel?: () => void;
}) {
  const [editing, setEditing] = useState(startEditing);
  // Nur ein WECHSEL der Anlage beendet das Bearbeiten - nicht das erste Rendern.
  const ersteAnlage = useRef(siteId);
  useEffect(() => {
    if (ersteAnlage.current === siteId) return;
    ersteAnlage.current = siteId;
    setEditing(false);
  }, [siteId]);

  const controllingDevice = battery?.deviceId
    ? devices.find((d) => d.id === battery.deviceId)
    : null;
  const needsDevice = battery != null && battery.deviceId == null;

  if (editing) {
    return (
      <BatteryEditForm
        siteId={siteId}
        battery={battery}
        devices={devices}
        onCancel={onEditCancel ?? (() => setEditing(false))}
        onSaved={(a) => {
          setEditing(false);
          onSaved(a);
        }}
      />
    );
  }

  if (battery == null) {
    return (
      <>
        <p className="vp-muted" style={{ marginTop: 0 }}>
          Kein Speicher hinterlegt. Tragen Sie die Speicherdaten ein, damit der
          Fahrplan Ihren Speicher optimal lädt und entlädt.
        </p>
        <Recht aktion="geraet.einrichten"><Button
          variant="outline"
          iconLeft={<Icon name="battery" size={16} />}
          onClick={() => setEditing(true)}
        >
          Speicher hinzufügen
        </Button></Recht>
      </>
    );
  }

  return (
    <>
      {needsDevice && !hideWarning && (
        <div className="vp-alert vp-alert-warn" style={{ marginTop: 0 }}>
          {BATTERY_NO_DEVICE_WARNING}
        </div>
      )}
      <dl className="vp-kv">
        <div className="vp-kv-row">
          <dt className="vp-kv-k">Kapazität</dt>
          <dd className="vp-kv-v">
            {battery.capacityKwh != null ? fmtNum(battery.capacityKwh, 'kWh', 1) : '-'}
          </dd>
        </div>
        <div className="vp-kv-row">
          <dt className="vp-kv-k">Lade-/Entladeleistung</dt>
          <dd className="vp-kv-v">
            {battery.maxChargeKw != null ? fmtNum(battery.maxChargeKw, 'kW', 2) : '-'}
            {' / '}
            {battery.maxDischargeKw != null ? fmtNum(battery.maxDischargeKw, 'kW', 2) : '-'}
          </dd>
        </div>
        <div className="vp-kv-row">
          <dt className="vp-kv-k">
            Wirkungsgrad
            <InfoTip title="Wirkungsgrad">
              Round-Trip-Wirkungsgrad: der Anteil der eingespeicherten Energie, der beim Laden und
              Entladen erhalten bleibt. Der Rest geht als Verlust verloren. Standard 92 %.
            </InfoTip>
          </dt>
          <dd className="vp-kv-v">
            {battery.roundtripEfficiencyPct != null
              ? fmtNum(battery.roundtripEfficiencyPct, '%', 0)
              : 'Standard (92 %)'}
          </dd>
        </div>
        <div className="vp-kv-row">
          <dt className="vp-kv-k">Steuerndes Gerät</dt>
          <dd className="vp-kv-v">
            {controllingDevice ? (
              controllingDevice.name || controllingDevice.externalRef
            ) : (
              <span className="vp-muted">nicht zugeordnet</span>
            )}
          </dd>
        </div>
        {battery.registryUnitId && (
          <div className="vp-kv-row">
            <dt className="vp-kv-k">MaStR-Nummer Speicher</dt>
            <dd className="vp-kv-v vp-mono">{battery.registryUnitId}</dd>
          </div>
        )}
      </dl>
      <p className="vp-note">Ihr Wechselrichter steuert diesen Speicher - er führt den Fahrplan aus.</p>
      <Recht aktion="geraet.einrichten"><Button
        variant="outline"
        size="sm"
        iconLeft={<Icon name="pencil" size={16} />}
        onClick={() => setEditing(true)}
      >
        Speicher bearbeiten
      </Button></Recht>
    </>
  );
}

/**
 * Inline editor for the battery params + controlling device. Numbers accept
 * German comma decimals; the device select offers "Automatisch" (auto-link the
 * site's single device) plus every device at the site so a multi-device plant
 * can pick the inverter that controls the battery.
 */
function BatteryEditForm({
  siteId,
  battery,
  devices,
  onCancel,
  onSaved,
}: {
  siteId: string;
  battery: SiteAsset | null;
  devices: Device[];
  onCancel: () => void;
  onSaved: (assets: SiteAsset[]) => void;
}) {
  const [capacity, setCapacity] = useState(numText(battery?.capacityKwh));
  const [maxCharge, setMaxCharge] = useState(numText(battery?.maxChargeKw));
  const [maxDischarge, setMaxDischarge] = useState(numText(battery?.maxDischargeKw));
  const [efficiency, setEfficiency] = useState(numText(battery?.roundtripEfficiencyPct));
  const [deviceId, setDeviceId] = useState(battery?.deviceId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const cap = parseNum(capacity);
    const chg = parseNum(maxCharge);
    const dis = parseNum(maxDischarge);
    const eff = efficiency.trim() === '' ? null : parseNum(efficiency);
    if (cap == null || cap <= 0 || chg == null || chg <= 0 || dis == null || dis <= 0) {
      setError('Bitte geben Sie Kapazität, Lade- und Entladeleistung als positive Zahlen an.');
      return;
    }
    if (eff !== null && (eff == null || eff <= 0 || eff > 100)) {
      setError('Der Wirkungsgrad muss zwischen 1 und 100 % liegen.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const assets = await api.saveBattery(siteId, {
        capacityKwh: cap,
        maxChargeKw: chg,
        maxDischargeKw: dis,
        roundtripEfficiencyPct: eff,
        deviceId: deviceId || null,
        // Der „Umgang mit dem Speicher" hat seine eigene Zeile: ihn hier
        // wegzulassen behält den gespeicherten Wert - eine Parameter-Änderung
        // überschreibt nie die Wahl des Kunden.
      });
      onSaved(assets);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 400
          ? 'Ungültige Eingabe. Bitte prüfen Sie die Werte.'
          : 'Die Speicherdaten konnten nicht gespeichert werden. Bitte versuchen Sie es erneut.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vp-tech-editform">
      <div className="vp-form-stack">
        <Input
          label="Kapazität (kWh) *"
          placeholder="z. B. 10"
          inputMode="decimal"
          value={capacity}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCapacity(e.target.value)}
        />
        <Input
          label="Max. Ladeleistung (kW) *"
          placeholder="z. B. 5"
          inputMode="decimal"
          value={maxCharge}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxCharge(e.target.value)}
        />
        <Input
          label="Max. Entladeleistung (kW) *"
          placeholder="z. B. 5"
          inputMode="decimal"
          value={maxDischarge}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxDischarge(e.target.value)}
        />
        <Input
          label="Wirkungsgrad (%)"
          placeholder="Standard 92"
          inputMode="decimal"
          value={efficiency}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEfficiency(e.target.value)}
          hint="Round-Trip-Wirkungsgrad. Leer lassen für den Standardwert (92 %)."
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          <VpPicker
            id="battery-device"
            label="Steuerndes Gerät"
            options={[
              { value: '', label: 'Automatisch (einziges Gerät der Anlage)' },
              ...devices.map((d) => ({ value: d.id, label: d.name || d.externalRef })),
            ]}
            value={deviceId}
            onChange={setDeviceId}
          />
          <p className="vp-note" style={{ margin: 0 }}>
            Der Wechselrichter, der den Speicher steuert und den Fahrplan ausführt.
            Bei nur einem Gerät genügt „Automatisch".
          </p>
        </div>
      </div>
      {error && <div className="vp-alert vp-alert-err">{error}</div>}
      <div className="vp-tech-editactions">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
        <Recht aktion="geraet.einrichten"><Button variant="primary" size="sm" onClick={save} disabled={busy}>
          {busy ? 'Wird gespeichert…' : 'Speicher speichern'}
        </Button></Recht>
      </div>
    </div>
  );
}

/** German decimal text for a form field (empty for null). */
function numText(value: number | null | undefined): string {
  return value == null ? '' : String(value).replace('.', ',');
}

/** Parse a German-or-plain decimal; null when not a finite number. */
function parseNum(text: string): number | null {
  const normalized = text.trim().replace(/\s/g, '').replace(',', '.');
  if (normalized === '') return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}
