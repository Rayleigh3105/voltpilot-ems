/**
 * „Mindestlast und Abstellen“ eines Motors (E3 = A): ohne Mindestlast gibt es keinen Regler, und „Motor aus“ erst,
 * wenn der Installateur bestätigt hat, dass der Motor bei 0 kW sauber abstellt. Steht im Technik-Bereich der
 * Anlagensteuerung; Recht `freigabe.erteilen` wie die Freigabe selbst.
 */
import { useId, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Input } from '../../designsystem/components/forms/Input';
import { ApiError } from '../api';
import { grenzeKw } from '../leistungBegrenzen';
import { leistungBegrenzenApi, type Leistungsgrenze, type LeistungsRegler } from '../leistungBegrenzenApi';
import { Recht } from './Recht';
import './LeistungBegrenzen.css';

/** „40“, „40,5“ → kW; `null` = leer, `undefined` = keine gültige Zahl zwischen 0 und voll. */
export function mindestlastLesen(text: string, vollKw: number): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+([.,]\d)?$/.test(t)) return undefined;
  const kw = Number(t.replace(',', '.'));
  return kw > 0 && kw < vollKw ? kw : undefined;
}

export function Betriebsgrenzen({ geraetId, regler: r, offen = false, setze }: {
  geraetId: string;
  regler: LeistungsRegler;
  /** Gleich zum Eintragen offen (Knopf „Mindestlast eintragen“). */
  offen?: boolean;
  setze: (lg: Leistungsgrenze) => void;
}) {
  const id = useId();
  const [aendern, setAendern] = useState(offen);
  const [text, setText] = useState(r.mindestlast_kw == null ? '' : String(r.mindestlast_kw).replace('.', ','));
  const [bestaetigt, setBestaetigt] = useState(r.abstellen_bestaetigt);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function speichern() {
    const kw = mindestlastLesen(text, r.voll_kw);
    if (kw === undefined) {
      setFehler(`Bitte eine Zahl zwischen 0 und ${grenzeKw(r.voll_kw)} eintragen, zum Beispiel 40.`);
      return;
    }
    setBusy(true);
    setFehler(null);
    try {
      setze(await leistungBegrenzenApi.betriebsgrenzen(geraetId, { mindestlast_kw: kw, abstellen_bestaetigt: bestaetigt }));
      setAendern(false);
    } catch (e) {
      setFehler(e instanceof ApiError ? e.message : 'Das ließ sich nicht speichern. Bitte versuchen Sie es noch einmal.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lgr-betrieb" aria-labelledby={`${id}-h`} data-testid="betriebsgrenzen">
      <h3 id={`${id}-h`}>Mindestlast und Abstellen</h3>
      {aendern ? (
        <>
          <div className="feld">
            <label htmlFor={`${id}-kw`}>Mindestlast in kW</label>
            <Input
              id={`${id}-kw`}
              inputMode="decimal"
              value={text}
              aria-invalid={fehler ? true : undefined}
              aria-describedby={`${id}-hilfe${fehler ? ` ${id}-fehler` : ''}`}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                setText(e.target.value);
                setFehler(null);
              }}
            />
            <p id={`${id}-hilfe`}>Die kleinste Leistung, mit der der Motor dauerhaft laufen darf. Darunter lässt sich keine Grenze setzen.</p>
          </div>
          <label className="haken">
            <input type="checkbox" checked={bestaetigt} onChange={(e) => setBestaetigt(e.target.checked)} />
            <span>
              Der Motor stellt bei 0 kW sauber ab
              <small>Nur ankreuzen, wenn das am laufenden Motor ausprobiert ist. Erst dann gibt es „Motor aus“.</small>
            </span>
          </label>
          {fehler && <p className="lgr-fehler" id={`${id}-fehler`} role="alert">{fehler}</p>}
          <div className="lgr-knoepfe">
            <Button variant="outline" disabled={busy} onClick={() => setAendern(false)}>Abbrechen</Button>
            <Button disabled={busy} onClick={() => void speichern()}>{busy ? 'Wird gespeichert …' : 'Speichern'}</Button>
          </div>
        </>
      ) : (
        <>
          <dl>
            <div>
              <dt>Mindestlast</dt>
              <dd>{r.mindestlast_kw == null ? 'nicht eingetragen' : grenzeKw(r.mindestlast_kw)}</dd>
            </div>
            <div>
              <dt>Abstellen bei 0&nbsp;kW</dt>
              <dd>{r.abstellen_bestaetigt ? 'bestätigt' : 'nicht bestätigt, „Motor aus“ fehlt deshalb'}</dd>
            </div>
          </dl>
          <Recht aktion="freigabe.erteilen">
            <div className="lgr-knoepfe">
              <Button variant="outline" size="sm" onClick={() => setAendern(true)}>
                {r.mindestlast_kw == null ? 'Mindestlast eintragen' : 'Ändern'}
              </Button>
            </div>
          </Recht>
        </>
      )}
    </section>
  );
}
