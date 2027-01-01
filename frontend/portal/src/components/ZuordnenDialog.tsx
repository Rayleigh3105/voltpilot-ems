import { Recht } from './Recht';
import { useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon, type IconName } from '../../designsystem/components/core/Icon';
import { Modal } from '../../designsystem/components/shell/Modal';
import { Input } from '../../designsystem/components/forms/Input';
import { VpPicker } from './VpPicker';
import { ApiError, type TopologyRoleAssignment } from '../api';
import { api } from '../apiVoll';
import { entitiesApi } from '../entitiesApi';
import { deviceName } from '../entityLabel';
import type { ReconnectCandidate } from '../komponenten';
import { suggestEntityType, type AdoptableSource } from '../rollen';
import { AdoptKnopf } from './AdoptKnopf';
import { AnliegenKnopf } from './AnliegenKnopf';
import { ADOPT_FORBIDDEN_MSG } from '../setupPath';
import './ZuordnenDialog.css';

/**
 * Portal v3 · M6 — the ONE-MOVE assignment dialog ("Zuordnen ist ein Zug, kein
 * Formular", concept tab 7). A newly reported Gerät ("Neues Gerät gefunden") is
 * turned into a Komponente in a single submit: it derives the guided type from
 * the reported role+brand (never a free type picker — F6/D3), asks only what
 * ONLY the customer knows (a producer's kWp/MaStR, a Verbraucher's rated
 * power), and then performs the existing adoption + role assignment together.
 *
 * The role is PRESENTATION only and never widens control — the dialog says so,
 * in customer words, right under the role it shows.
 *
 * Layout (vp-geraet-zuordnen-dialog): one card says WHAT the box reported and
 * WHAT it will be shown as (a read-only pair — the guided type is derived,
 * never picked), then the fields only the customer knows. The primary button
 * names the move („Zuordnen" / „Wieder verbinden"), never a bare „Fertig".
 */

/** The honesty line under the shown role — what the assignment does NOT touch. */
export const ZUORDNEN_HONESTY =
  'Die Zuordnung legt nur fest, wie das Gerät im Portal erscheint. An der Steuerung ändert sie nichts.';

/** The guided type → its role + measure channel + what the customer must add. */
interface Guided {
  entityType: string;
  /** The customer name the device is shown as („Wird angezeigt als"). */
  what: string;
  role: string;
  channel: string;
  /** 'producer' asks kWp (+ MaStR), 'consumer' a rated power, 'meter' nothing. */
  ask: 'producer' | 'consumer' | 'meter';
}

/** Resolve the guided component from a reported source (via the rollen.ts truth). */
export function guidedFor(source: AdoptableSource): Guided | null {
  const type = source.suggestedType ?? suggestEntityType(source.role, source.brand);
  switch (type) {
    case 'producer':
      return { entityType: 'producer', what: 'PV-Erzeugung', role: 'pv', channel: 'pv_power_kw', ask: 'producer' };
    case 'grid-meter':
      return { entityType: 'grid-meter', what: 'Netzanschluss', role: 'grid', channel: 'power_kw', ask: 'meter' };
    case 'wallbox':
      return { entityType: 'wallbox', what: 'Wallbox', role: 'consumer', channel: 'power_kw', ask: 'consumer' };
    case 'generic-load':
      return { entityType: 'generic-load', what: 'Verbraucher', role: 'consumer', channel: 'power_kw', ask: 'consumer' };
    default:
      return null;
  }
}

/** Symbol + colour of the reported device's card, by its guided type. */
function symbolFor(guided: Guided | null): { icon: IconName; tone: string } {
  switch (guided?.entityType) {
    case 'producer':
      return { icon: 'sun', tone: 'rolle-pv' };
    case 'grid-meter':
      return { icon: 'pole', tone: 'rolle-netz' };
    case 'wallbox':
      return { icon: 'car', tone: 'rolle-last' };
    case 'generic-load':
      return { icon: 'plug', tone: 'rolle-last' };
    default:
      return { icon: 'cpu', tone: 'rolle-offen' };
  }
}

export function ZuordnenDialog({
  siteId,
  source,
  candidates = [],
  onClose,
  onAssigned,
}: {
  siteId: string;
  source: AdoptableSource;
  /** Orphaned same-type components this source most likely IS (re-pin first). */
  candidates?: ReconnectCandidate[];
  onClose: () => void;
  onAssigned: () => void;
}) {
  const guided = guidedFor(source);
  const symbol = symbolFor(guided);
  // Identity churn (vp-vier-erzeuger-p9): when an orphaned same-type component
  // exists, the safe default is RECONNECTING it - adopting again would mint a
  // duplicate (the Pilsting ghost). "Als neue Komponente anlegen" stays one
  // click away.
  const [mode, setMode] = useState<'reconnect' | 'new'>(
    candidates.length > 0 ? 'reconnect' : 'new',
  );
  const [candidateId, setCandidateId] = useState(candidates[0]?.entityId ?? '');
  // The name suggestion goes through the ONE deviceName chain (operator name >
  // brand + short model) - NEVER a raw stored string, which is how the Pilsting
  // "fronius_sunspec · …" ghost got its persisted name (vp-vier-erzeuger-p9).
  const [label, setLabel] = useState(
    deviceName({ edgeLabel: source.label, brand: source.brand, model: source.model }) ?? '',
  );
  // The shown role belongs to a NEW component; reconnecting keeps the old one's.
  const showRole = mode === 'new' && guided !== null;
  const [kwp, setKwp] = useState('');
  const [see, setSee] = useState('');
  const [maxPowerKw, setMaxPowerKw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (mode === 'reconnect') {
      setBusy(true);
      setError(null);
      try {
        await entitiesApi.repin(siteId, candidateId, source.id);
        onAssigned();
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0;
        if (status === 401 || status === 403 || status === 404) {
          setError(ADOPT_FORBIDDEN_MSG);
        } else {
          setError(
            e instanceof ApiError ? e.message : 'Das Gerät konnte nicht verbunden werden.',
          );
        }
        setBusy(false);
      }
      return;
    }
    if (!guided) return;
    setBusy(true);
    setError(null);
    const power =
      guided.ask === 'consumer' && maxPowerKw.trim() !== ''
        ? Number(maxPowerKw.replace(',', '.'))
        : undefined;
    const capacity =
      guided.ask === 'producer' && kwp.trim() !== '' ? Number(kwp.replace(',', '.')) : undefined;
    if (power !== undefined && (Number.isNaN(power) || power < 0)) {
      setError('Bitte geben Sie eine gültige Leistung in kW an.');
      setBusy(false);
      return;
    }
    if (capacity !== undefined && (Number.isNaN(capacity) || capacity < 0)) {
      setError('Bitte geben Sie eine gültige Leistung in kWp an.');
      setBusy(false);
      return;
    }
    try {
      // 1) Adoption composes the entity AND its default role in one call.
      const adopted = await entitiesApi.adopt(siteId, {
        sourceId: source.id,
        entityType: guided.entityType,
        label: label.trim() || undefined,
        maxPowerKw: power,
        capacityKwp: capacity,
        registryUnitId: guided.ask === 'producer' ? see.trim() || undefined : undefined,
      });
      // 2) Confirm the role assignment (the guided default already matches, so
      //    this is a presentation-level confirmation). Best-effort: adoption is
      //    the source of truth, so a topology hiccup must not fail a completed
      //    assignment — the honest failure message belongs to the adopt call.
      const assignment: TopologyRoleAssignment = {
        entityId: adopted.id,
        channel: guided.channel,
        role: guided.role,
        primary: false,
      };
      await api.setTopologyRoles(siteId, [assignment]).catch(() => undefined);
      onAssigned();
    } catch (e) {
      // The customer adopt twin may be absent (older backend) — then the call
      // is 401/403/404 and the honest "VoltPilot richtet das ein" hint applies,
      // never a raw status.
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 401 || status === 403 || status === 404) {
        setError(ADOPT_FORBIDDEN_MSG);
      } else {
        setError(e instanceof ApiError ? e.message : 'Das Gerät konnte nicht zugeordnet werden.');
      }
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Gerät zuordnen"
      icon={<Icon name="plus" size={20} />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Recht aktion="geraet.einrichten"><Button onClick={submit} disabled={busy || (mode === 'new' && !guided)}>
            {mode === 'reconnect' ? 'Wieder verbinden' : 'Zuordnen'}
          </Button></Recht>
        </>
      }
    >
      <div className="vp-form-stack vp-zuordnen-dialog">
        <section className="vp-zuordnen-geraet" aria-label="Gemeldetes Gerät">
          <span className={`vp-zuordnen-symbol ${symbol.tone}`} aria-hidden="true">
            <Icon name={symbol.icon} size={20} />
          </span>
          <div className="vp-zuordnen-text">
            <dl className="vp-zuordnen-daten">
              <div>
                <dt>Von Ihrer Box gemeldet</dt>
                <dd>{source.summary}</dd>
              </div>
              {showRole && guided && (
                <div>
                  <dt>Wird angezeigt als</dt>
                  <dd>{guided.what}</dd>
                </div>
              )}
            </dl>
            {showRole && <p className="vp-note">{ZUORDNEN_HONESTY}</p>}
          </div>
        </section>

        {candidates.length > 0 && (
          <div className="vp-reconnect" role="radiogroup" aria-label="Zuordnung">
            <label className="vp-reconnect-opt">
              <input
                type="radio"
                name="vp-zuordnen-mode"
                checked={mode === 'reconnect'}
                onChange={() => setMode('reconnect')}
              />
              <span>
                <strong>
                  Wieder verbinden
                  {candidates.length === 1 ? ` mit „${candidates[0].label}“` : ''}
                </strong>
                <span className="vp-note vp-reconnect-hint">
                  Dieses Gerät gab es vermutlich schon (z. B. nach einem Umbenennen am
                  Gerät) — die vorhandene Komponente wird wieder verbunden, nichts wird
                  doppelt angelegt.
                </span>
              </span>
            </label>
            {mode === 'reconnect' && candidates.length > 1 && (
              <VpPicker
                className="vp-reconnect-select"
                ariaLabel="Komponente wählen"
                options={candidates.map((c) => ({ value: c.entityId, label: c.label }))}
                value={candidateId}
                onChange={setCandidateId}
              />
            )}
            <label className="vp-reconnect-opt">
              <input
                type="radio"
                name="vp-zuordnen-mode"
                checked={mode === 'new'}
                onChange={() => setMode('new')}
              />
              <span>Als neue Komponente anlegen</span>
            </label>
          </div>
        )}

        {mode === 'new' && guided ? (
          <>
            <Input
              label="Name der Komponente"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={guided.what}
            />
            {guided.ask === 'producer' && (
              <>
                <Input
                  label="Anlagenleistung (kWp)"
                  value={kwp}
                  onChange={(e) => setKwp(e.target.value)}
                  placeholder="z. B. 27"
                  inputMode="decimal"
                />
                <Input
                  label="MaStR-Nummer (optional)"
                  value={see}
                  onChange={(e) => setSee(e.target.value)}
                  placeholder="SEE…"
                />
              </>
            )}
            {guided.ask === 'consumer' && (
              <Input
                label="Anschlussleistung (kW, optional)"
                value={maxPowerKw}
                onChange={(e) => setMaxPowerKw(e.target.value)}
                placeholder="z. B. 11"
                inputMode="decimal"
              />
            )}
          </>
        ) : mode === 'new' ? (
          <>
            <p className="vp-note" style={{ margin: 0 }}>
              Dieses Gerät kann VoltPilot für Sie einrichten.
            </p>
            <AnliegenKnopf art="geraet-uebernehmen" bezug={siteId} label="Einrichtung anfragen" />
          </>
        ) : null}

        {error && (
          <div className="vp-alert vp-alert-err" role="alert">
            {error}
          </div>
        )}
        <AdoptKnopf fehler={error} bezug={siteId} />
      </div>
    </Modal>
  );
}
