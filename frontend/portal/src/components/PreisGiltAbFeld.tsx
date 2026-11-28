import { useState } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import {
  heuteBerlin,
  LABEL_SCHON_IMMER,
  preisGiltAbKurz,
  preisGiltAbSatz,
  type PreisGiltAb,
} from '../preisGiltAb';
import { VpDatePicker } from './VpDatePicker';
import { isoTag } from '../picker/datum';

/** Der Tag nach `heute` (ISO) - die Vorbelegung, sobald „Ab einem Tag“ gewählt wird. */
function naechsterTag(heute: string): string {
  const [j, m, t] = heute.split('-').map(Number);
  const d = new Date(j, m - 1, t + 1);
  return isoTag(d);
}

/**
 * Das Feld „Ab wann?“ unter einer Preisänderung (Stromtarif, Preisblatt,
 * Einspeisevergütung; vp-tarif-ab-tag, Zeile seit vp-anlage-s4, Bericht
 * vp-anlage-konzept-n1 §6.6): eine Zeile „Gilt ab heute · ändern“, vorbelegt
 * mit heute; ein Tipp auf „ändern“ öffnet drei Antworten - Ab heute, Ab einem
 * Tag (auch in der Zukunft), Schon immer (Berichtigung). Der Satz darunter
 * sagt, was die Wahl mit den Erlösen macht.
 */
export function PreisGiltAbFeld({
  idPrefix,
  wert,
  onChange,
  fehler,
}: {
  idPrefix: string;
  wert: PreisGiltAb;
  onChange: (w: PreisGiltAb) => void;
  fehler?: string | null;
}) {
  const [offen, setOffen] = useState(false);
  const wahlId = `${idPrefix}-giltab-wahl`;
  const heute = heuteBerlin();
  const istHeute = !wert.schonImmer && (!wert.tag || wert.tag === heute);
  const istTag = !wert.schonImmer && !istHeute;

  return (
    <div className="vp-tarif-field vp-preis-giltab" data-testid="preis-gilt-ab">
      <div className="vp-giltab-zeile">
        <Icon name="calendar" size={16} />
        <span>
          Gilt ab <b>{preisGiltAbKurz(wert)}</b>
        </span>
        <button
          type="button"
          className="vp-linklike"
          aria-expanded={offen}
          aria-controls={wahlId}
          onClick={() => setOffen((o) => !o)}
        >
          ändern
        </button>
      </div>
      {offen && (
        <fieldset className="vp-giltab-wahl" id={wahlId}>
          <label className="vp-giltab-option">
            <input
              type="radio"
              name={`${idPrefix}-giltab`}
              checked={istHeute}
              onChange={() => onChange({ tag: heute, schonImmer: false })}
            />
            <span>Ab heute</span>
          </label>
          <label className="vp-giltab-option">
            <input
              type="radio"
              name={`${idPrefix}-giltab`}
              checked={istTag}
              onChange={() =>
                onChange({ tag: istTag ? wert.tag : naechsterTag(heute), schonImmer: false })
              }
            />
            <span>Ab einem Tag{istTag && wert.tag ? `: ${preisGiltAbKurz(wert)}` : ''}</span>
          </label>
          {istTag && (
            <VpDatePicker
              id={`${idPrefix}-gilt-ab`}
              ariaLabel="Ab welchem Tag gilt die Änderung?"
              value={wert.tag || null}
              placeholder="Datum wählen"
              onChange={(tag) => onChange({ tag, schonImmer: false })}
              error={fehler ?? undefined}
            />
          )}
          <label className="vp-giltab-option">
            <input
              type="radio"
              name={`${idPrefix}-giltab`}
              checked={wert.schonImmer}
              onChange={() => onChange({ ...wert, schonImmer: true })}
            />
            <span>{LABEL_SCHON_IMMER}</span>
          </label>
        </fieldset>
      )}
      <p className="vp-note" style={{ margin: 0 }} aria-live="polite">
        {preisGiltAbSatz(wert)}
      </p>
    </div>
  );
}
