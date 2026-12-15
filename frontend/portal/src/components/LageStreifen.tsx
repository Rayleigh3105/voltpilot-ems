import { useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon, type IconName } from '../../designsystem/components/core/Icon';
import { lageErklaerung, lageStreifen, type LageBild, type LageStreifen as Streifen } from '../lage';
import { NwBlatt } from './nachweisen/NwBlatt';
import './LageStreifen.css';

const SYMBOL: Record<Streifen['art'], IconName> = {
  holt_auf: 'history',
  werte_fehlen: 'unplug',
  box_nicht_verbunden: 'wifi-off',
  stoerung_voltpilot: 'alert-triangle',
  keine_verbindung: 'wifi-off',
};

/**
 * Der Streifen unter dem Titel (E1 = A): sagt in einem Satz, was mit der Anlage los ist, solange etwas los ist.
 * Er rechnet nichts; Wörter und Balken kommen aus `lage.ts`. Dahinter liegt das Blatt mit der Erklärung.
 */
export function LageStreifen({
  bild,
  now,
  isPhone,
  onNeuVersuchen,
}: {
  bild: LageBild | null;
  now: Date;
  isPhone: boolean;
  onNeuVersuchen: () => void;
}) {
  const [offen, setOffen] = useState(false);
  const s = lageStreifen(bild, now);
  if (!s) return null;
  const blatt = lageErklaerung(bild, now);
  return (
    <section
      className={`vp-lage${s.ton === 'warn' ? ' is-warn' : ''}`}
      aria-label="Lage Ihrer Anlage"
      data-testid="lage-streifen"
      data-lage={s.art}
    >
      <span className="vp-lage-symbol" aria-hidden="true">
        <Icon name={SYMBOL[s.art]} size={18} />
      </span>
      <div className="vp-lage-text">
        {/* Nur der Titel wird angesagt: Restzeit und Balken wandern im Takt und störten jede Minute. */}
        <h2 role="status">{s.titel}</h2>
        <p>{isPhone ? s.textKurz ?? s.text : s.text}</p>
        {s.fortschritt && (
          <div className="vp-lage-fortschritt">
            <span aria-hidden="true">{s.fortschritt.von}</span>
            <span
              className="vp-lage-spur"
              role="progressbar"
              aria-label={`Nachgeliefert, von ${s.fortschritt.von} bis ${s.fortschritt.bis} Uhr`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={s.fortschritt.prozent}
            >
              <i style={{ width: `${s.fortschritt.prozent}%` }} />
            </span>
            <span aria-hidden="true">{s.fortschritt.bis}</span>
          </div>
        )}
        <button
          type="button"
          className="vp-lage-mehr"
          onClick={s.aktion.art === 'neu_versuchen' ? onNeuVersuchen : () => setOffen(true)}
        >
          {s.aktion.wort}
          <Icon name="chevron-right" size={14} />
        </button>
      </div>
      {blatt && (
        <NwBlatt
          open={offen}
          titel={blatt.titel}
          onClose={() => setOffen(false)}
          testId="lage-blatt"
          fuss={<Button onClick={() => setOffen(false)}>Verstanden</Button>}
        >
          <p className="vp-lage-satz">{blatt.satz}</p>
          <ol className={`vp-lage-zeilen${blatt.zeilen.some((z) => z.zeit) ? '' : ' ohne-zeit'}`}>
            {blatt.zeilen.map((z) => (
              <li key={z.text} className={`is-${z.ton}`}>
                {z.zeit && <span className="vp-lage-zeit">{z.zeit}</span>}
                <i aria-hidden="true" />
                <span>{z.text}</span>
              </li>
            ))}
          </ol>
          {blatt.fuss && <p className="vp-lage-fuss">{blatt.fuss}</p>}
        </NwBlatt>
      )}
    </section>
  );
}
