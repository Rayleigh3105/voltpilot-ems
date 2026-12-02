import { useRef, useState } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import { Modal } from '../../designsystem/components/shell/Modal';
import { Switch } from '../../designsystem/components/forms/Switch';
import { Recht } from './Recht';
import { BatteryControlSection } from './BatterieBearbeiten';
import type { Device, Site, SiteAsset } from '../api';
import { api } from '../apiVoll';
import { buildSitePayload } from '../anlage';
import { fmtNum } from '../format';
import { presetOf, SPEICHERSCHONUNG_OPTIONS, type SpeicherschonungPreset } from '../speicherschonung';
import { protectionItems } from '../steuerungArea';
import { useRollen } from '../rollen';
import { TEXTE } from '../rechteTexte';
import './GeraetSpeicherKarte.css';

const NETZLADEN_FOLGE = {
  an: 'Ab dem nächsten Fahrplan darf der Speicher aus dem Netz laden.',
  aus: 'Ab dem nächsten Fahrplan lädt der Speicher nur aus Sonnenstrom.',
};
const SCHALT_FEHLER = 'Die Änderung wurde nicht gespeichert. Bitte versuchen Sie es erneut.';

type FolgeKey = 'netzladen' | 'schonung';
interface Folge { key: FolgeKey; text: string; zurueck: (() => void) | null }

/**
 * Der Baustein „Speicher" auf der Geräteseite des Wechselrichters mit Speicher
 * (vp-anlage-konzept-n1 §6.4, E3, Scheibe S5): „Größe", „So nutzt VoltPilot ihn"
 * (bisher „Umgang mit dem Speicher") und „Aus dem Netz laden" (bisher
 * „Netzladen") ziehen von den Einstellungen hierher - dieselben Rechte, dieselben
 * API-Wege, nur der Ort ist neu.
 */
export function GeraetSpeicherKarte({
  site,
  battery,
  devices,
  onSiteGeaendert,
  onBatteryGeaendert,
}: {
  site: Site;
  battery: SiteAsset | null;
  devices: Device[];
  /** Nach einer gespeicherten Änderung an `site` (Netzladen) - lädt die Anlage neu. */
  onSiteGeaendert: () => void;
  onBatteryGeaendert: (assets: SiteAsset[]) => void;
}) {
  const siteRef = useRef(site);
  siteRef.current = site;
  const batteryRef = useRef(battery);
  batteryRef.current = battery;
  const [busy, setBusy] = useState<FolgeKey | null>(null);
  const [fehler, setFehler] = useState<{ key: FolgeKey; text: string } | null>(null);
  const [folge, setFolge] = useState<Folge | null>(null);
  const [bearbeitenOffen, setBearbeitenOffen] = useState(false);

  async function netzladenSetzen(erlaubt: boolean, mitRueckweg: boolean) {
    setBusy('netzladen');
    setFehler(null);
    try {
      await api.updateSite(site.id, buildSitePayload(siteRef.current, { netzladenErlaubt: erlaubt }));
      onSiteGeaendert();
      setFolge({
        key: 'netzladen',
        text: erlaubt ? NETZLADEN_FOLGE.an : NETZLADEN_FOLGE.aus,
        zurueck: mitRueckweg ? () => void netzladenSetzen(!erlaubt, false) : null,
      });
    } catch {
      setFehler({ key: 'netzladen', text: SCHALT_FEHLER });
    } finally {
      setBusy(null);
    }
  }

  async function schonungSetzen(wahl: SpeicherschonungPreset, mitRueckweg: boolean) {
    const b = batteryRef.current;
    if (!b || b.capacityKwh == null || b.maxChargeKw == null || b.maxDischargeKw == null) return;
    const vorher = presetOf(b.speicherschonung);
    setBusy('schonung');
    setFehler(null);
    try {
      const neu = await api.saveBattery(site.id, {
        capacityKwh: b.capacityKwh,
        maxChargeKw: b.maxChargeKw,
        maxDischargeKw: b.maxDischargeKw,
        roundtripEfficiencyPct: b.roundtripEfficiencyPct,
        deviceId: b.deviceId,
        speicherschonung: wahl,
      });
      onBatteryGeaendert(neu);
      setFolge({
        key: 'schonung',
        text: SPEICHERSCHONUNG_OPTIONS.find((o) => o.value === wahl)?.sentence ?? '',
        zurueck: mitRueckweg && vorher ? () => void schonungSetzen(vorher, false) : null,
      });
    } catch {
      setFehler({ key: 'schonung', text: SCHALT_FEHLER });
    } finally {
      setBusy(null);
    }
  }

  const folgeZeile = (key: FolgeKey) =>
    folge?.key === key || fehler?.key === key ? (
      <div
        className={`vp-speicherkarte-folge${fehler?.key === key ? ' is-fehler' : ''}`}
        role={fehler?.key === key ? 'alert' : 'status'}
      >
        <Icon name={fehler?.key === key ? 'alert-triangle' : 'info'} size={15} />
        <span>{fehler?.key === key ? fehler.text : folge?.text}</span>
        {folge?.key === key && folge.zurueck && fehler?.key !== key && (
          <button type="button" className="vp-linklike" onClick={folge.zurueck} disabled={busy != null}>
            Rückgängig
          </button>
        )}
      </div>
    ) : null;

  const wahl = battery ? presetOf(battery.speicherschonung) : null;
  const schonungBereit = battery != null
    && battery.capacityKwh != null && battery.maxChargeKw != null && battery.maxDischargeKw != null;
  // vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 6): „EEG: nur Solarladen" wirkt am
  // Netzladen-Schalter, derselbe Satz wie auf der Steuerung (`protectionItems`) - nur hier, wo er
  // auch gilt (erscheint nur, wenn Netzladen tatsächlich gesperrt ist, nie als Behauptung).
  const eegSchutz = protectionItems(site).find((p) => p.key === 'eeg') ?? null;

  // B14 (Scheibe S5 zog „Umgang mit dem Speicher"/„Netzladen" von den Einstellungen hierher, wo
  // derselbe Befund wieder möglich wurde): fehlen derselben Person BEIDE Rechte dieser Karte, sagt
  // EIN Satz oben, wer helfen kann - die beiden `<Recht>`-Stellen unten nennen dann nur noch den
  // kurzen Grund, statt denselben Kundenadministrator zweimal zu nennen.
  const rollen = useRollen();
  const beideGesperrt = !rollen.darf('geraet.einrichten') && !rollen.darf('anlage.verwalten');

  return (
    <div className="vp-speicherkarte" data-testid="geraet-speicher">
      {beideGesperrt && <p className="vp-note" role="note">{rollen.grund}</p>}
      <ul className="vp-speicherkarte-liste">
        <li>
          <button
            type="button"
            className="vp-speicherkarte-zeile"
            onClick={() => setBearbeitenOffen(true)}
          >
            <span className="vp-speicherkarte-lab">Größe</span>
            <span className="vp-speicherkarte-wert">
              {battery?.capacityKwh != null ? fmtNum(battery.capacityKwh, 'kWh', 1) : 'nicht hinterlegt'}
            </span>
            <Icon name="chevron-right" size={16} />
          </button>
        </li>
        {battery && (
          <li>
            <div className="vp-speicherkarte-zeile is-statisch">
              <span className="vp-speicherkarte-lab">
                <b id="speicherkarte-umgang-l">So nutzt VoltPilot ihn</b>
                <small>{schonungBereit ? 'Wirkt ab dem nächsten Fahrplan' : 'Erst Größe eintragen'}</small>
              </span>
            </div>
            {beideGesperrt ? (
              <small className="vp-muted vp-recht-hinweis" role="note">{TEXTE.recht_fehlt}</small>
            ) : (
              <Recht aktion="geraet.einrichten">
                <div
                  className="vp-speicherkarte-seg"
                  role="radiogroup"
                  aria-labelledby="speicherkarte-umgang-l"
                >
                  {SPEICHERSCHONUNG_OPTIONS.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={wahl === o.value}
                      title={o.sentence}
                      disabled={!schonungBereit || busy != null}
                      className={wahl === o.value ? 'is-aktiv' : undefined}
                      onClick={() => wahl !== o.value && void schonungSetzen(o.value, true)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </Recht>
            )}
            {folgeZeile('schonung')}
          </li>
        )}
        <li>
          <div className="vp-speicherkarte-zeile is-statisch">
            <span className="vp-speicherkarte-lab">
              <b id="speicherkarte-netzladen-l">Aus dem Netz laden</b>
              <small>nur ohne EEG-Vergütung</small>
            </span>
            {beideGesperrt ? (
              <small className="vp-muted vp-recht-hinweis" role="note">{TEXTE.recht_fehlt}</small>
            ) : (
              <Recht aktion="anlage.verwalten">
                <Switch
                  aria-labelledby="speicherkarte-netzladen-l"
                  checked={site.netzladenErlaubt}
                  disabled={busy != null}
                  onChange={() => void netzladenSetzen(!site.netzladenErlaubt, true)}
                />
              </Recht>
            )}
          </div>
          {folgeZeile('netzladen')}
          {/* Review 2 (S3 merged, 01.12.2026): derselbe Satz wie zuvor in den Einstellungen, jetzt
              sauber mit Innenabstand in dieser Karte statt ohne Abstand am Kartenrand. */}
          {eegSchutz && <p className="vp-speicherkarte-note">{eegSchutz.tip}</p>}
        </li>
      </ul>
      {bearbeitenOffen && (
        <Modal open onClose={() => setBearbeitenOffen(false)} title="Speicher" blatt>
          <BatteryControlSection
            siteId={site.id}
            battery={battery}
            devices={devices}
            startEditing={battery == null}
            onSaved={(assets) => {
              onBatteryGeaendert(assets);
              // Direkt im Formular begonnen (kein Speicher): Speichern schließt das Blatt -
              // sonst bleibt die Lese-Ansicht offen, wie „Speicher bearbeiten" es tat.
              if (battery == null) setBearbeitenOffen(false);
            }}
            onEditCancel={battery == null ? () => setBearbeitenOffen(false) : undefined}
          />
        </Modal>
      )}
    </div>
  );
}
