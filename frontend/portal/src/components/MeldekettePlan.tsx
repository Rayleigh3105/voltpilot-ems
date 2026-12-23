import { useEffect, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import type { UeberwachungsRegel } from '../meldungenApi';
import {
  VERTRETUNG_FRISTEN,
  VERTRETUNG_ROLLEN,
  VERTRETUNG_VORGABE_S,
  vertretungRolle,
  vertretungSatz,
} from '../meldekette';
import { ueberwachungApi, type ExternerEmpfaenger } from '../ueberwachungApi';
import { VpPicker } from './VpPicker';

/**
 * Die Meldekette einer Überwachung unter „Das melden wir“ (Meldungen verlässlich): die Vertretung mit ihrer Frist und
 * die Installateure der Anlage als externe Empfänger. Wer nichts verwalten darf, sieht die Vertretung nur. Eine
 * Änderung gilt sofort, offene Meldungen bleiben offen.
 */
export function MeldekettePlan({
  regel,
  darfAendern,
  onRegel,
}: {
  regel: UeberwachungsRegel;
  darfAendern: boolean;
  onRegel: (r: UeberwachungsRegel) => void;
}) {
  const [bearbeiten, setBearbeiten] = useState(false);
  const [rolle, setRolle] = useState(vertretungRolle(regel));
  const [nachS, setNachS] = useState(regel.vertretungNachS ?? VERTRETUNG_VORGABE_S);
  const [fehler, setFehler] = useState('');
  const [busy, setBusy] = useState(false);

  async function speichern() {
    setBusy(true);
    setFehler('');
    try {
      onRegel(await ueberwachungApi.vertretungSetzen(regel.id, rolle ? [{ rolle }] : [], nachS));
      setBearbeiten(false);
    } catch {
      setFehler('Die Vertretung konnte nicht gespeichert werden. Bitte versuchen Sie es erneut.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vp-meldekette" data-testid="meldekette">
      <dl>
        <div>
          <dt>Vertretung</dt>
          <dd data-testid="vertretung-satz">{vertretungSatz(regel)}</dd>
        </div>
      </dl>
      {darfAendern && !bearbeiten && (
        <Button variant="outline" size="sm" onClick={() => setBearbeiten(true)}>
          Vertretung einstellen
        </Button>
      )}
      {darfAendern && bearbeiten && (
        <form
          className="vp-meldekette-form"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void speichern();
          }}
        >
          <label>
            <span>Vertretung</span>
            <VpPicker
              ariaLabel="Vertretung"
              options={[{ value: '', label: 'Keine Vertretung' }, ...VERTRETUNG_ROLLEN.map((x) => ({ value: x.wert, label: x.label }))]}
              value={rolle}
              onChange={setRolle}
            />
          </label>
          <label>
            <span>Wenn niemand die Meldung gesehen hat nach</span>
            <VpPicker
              ariaLabel="Frist bis zur Vertretung"
              options={VERTRETUNG_FRISTEN.map((x) => ({ value: String(x.wert), label: x.label }))}
              value={String(nachS)}
              onChange={(v) => setNachS(Number(v))}
            />
          </label>
          <p className="vp-note">Gilt für dringende Meldungen dieser Überwachung. Die Vertretung bekommt dieselben Wege wie sonst.</p>
          {fehler && (
            <p role="alert" className="vp-meldekette-fehler">
              {fehler}
            </p>
          )}
          <div className="vp-melden-wir-aktionen">
            <Button type="submit" size="sm" disabled={busy}>
              Speichern
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setBearbeiten(false)}>
              Abbrechen
            </Button>
          </div>
        </form>
      )}
      {darfAendern && <InstallateurWahl regelId={regel.id} />}
    </div>
  );
}

/** Die Installateure der Anlage als externe Empfänger: gewählte mit „Entfernen“, weitere über eine Auswahl. */
function InstallateurWahl({ regelId }: { regelId: string }) {
  const [wahl, setWahl] = useState<{ id: string; name: string }[] | null>(null);
  const [gewaehlt, setGewaehlt] = useState<ExternerEmpfaenger[]>([]);
  const [neu, setNeu] = useState('');
  const [fehler, setFehler] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let aktiv = true;
    Promise.all([ueberwachungApi.installateure(regelId), ueberwachungApi.externeEmpfaenger(regelId)]).then(
      ([w, e]) => {
        if (!aktiv) return;
        setWahl(w);
        setGewaehlt(e.filter((x) => x.installateur));
      },
      () => aktiv && setWahl([]),
    );
    return () => {
      aktiv = false;
    };
  }, [regelId]);

  if (wahl === null || (wahl.length === 0 && gewaehlt.length === 0)) return null;
  const frei = wahl.filter((w) => !gewaehlt.some((g) => g.bezeichnung === w.name));

  async function hinzu() {
    if (!neu) return;
    setBusy(true);
    setFehler('');
    try {
      const e = await ueberwachungApi.installateurWaehlen(regelId, neu);
      setGewaehlt((alt) => [...alt, e]);
      setNeu('');
    } catch {
      setFehler('Der Installateur konnte nicht eingetragen werden.');
    } finally {
      setBusy(false);
    }
  }

  async function weg(e: ExternerEmpfaenger) {
    setBusy(true);
    setFehler('');
    try {
      await ueberwachungApi.externerEmpfaengerEntfernen(regelId, e.id);
      setGewaehlt((alt) => alt.filter((x) => x.id !== e.id));
    } catch {
      setFehler('Der Installateur konnte nicht entfernt werden.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vp-meldekette-installateure" data-testid="installateure">
      <h4>Installateur der Anlage</h4>
      {gewaehlt.length > 0 && (
        <ul>
          {gewaehlt.map((g) => (
            <li key={g.id}>
              <span>
                <b>{g.bezeichnung ?? 'Installateur'}</b>
                <span>{g.bestaetigt ? 'bekommt diese Meldungen' : 'wartet auf Bestätigung per E-Mail'}</span>
              </span>
              <Button variant="ghost" size="sm" disabled={busy} aria-label={`${g.bezeichnung ?? 'Installateur'} entfernen`} onClick={() => void weg(g)}>
                Entfernen
              </Button>
            </li>
          ))}
        </ul>
      )}
      {frei.length > 0 && (
        <div className="vp-meldekette-form">
          <VpPicker
            ariaLabel="Installateur wählen"
            options={[{ value: '', label: 'Installateur wählen' }, ...frei.map((w) => ({ value: w.id, label: w.name }))]}
            value={neu}
            onChange={setNeu}
          />
          <Button variant="outline" size="sm" disabled={busy || !neu} onClick={() => void hinzu()}>
            Hinzufügen
          </Button>
          <p className="vp-note">Der Installateur bestätigt einmal per Link in einer E-Mail, bevor Meldungen zu ihm gehen.</p>
        </div>
      )}
      {fehler && (
        <p role="alert" className="vp-meldekette-fehler">
          {fehler}
        </p>
      )}
    </div>
  );
}
