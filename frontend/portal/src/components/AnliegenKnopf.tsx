import { useEffect, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { angefragtSatz, anliegenApi, offenesAnliegen, type Anliegen, type AnliegenArt } from '../anliegen';
import { isPlatformAdmin } from '../auth';
import './AnliegenKnopf.css';

const FEHLER = 'Das hat nicht geklappt. Bitte versuchen Sie es erneut.';

/**
 * „Interesse melden“ statt „Sprechen Sie uns an“ (VOE-165): ein Klick speichert das Anliegen mit Person und Zeitpunkt und
 * meldet es VoltPilot; danach steht an derselben Stelle, wann es angefragt wurde. Ein Anliegen gilt je Art und Bezug
 * einmal: wer es schon gemeldet hat, sieht den Stand statt eines zweiten Knopfes. Die Plattform-Verwaltung meldet nie
 * im Namen eines Kunden, also zeigt sie hier nichts. Ein Ladefehler beim Lesen heißt „noch nichts gemeldet“ - der Klick
 * bleibt möglich, und der Server legt ein schon offenes Anliegen nicht doppelt an.
 */
export function AnliegenKnopf({ art, bezug = '', notiz = '', label = 'Interesse melden', gesperrt = false, haupt = false }: {
  art: AnliegenArt;
  bezug?: string;
  notiz?: string;
  label?: string;
  /** Der Wunsch ist noch unvollständig (etwa der Name des Direktvermarkters fehlt). */
  gesperrt?: boolean;
  /** Die Haupthandlung einer Fläche: gefüllt und über die ganze Breite. */
  haupt?: boolean;
}) {
  const [liste, setListe] = useState<Anliegen[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    if (isPlatformAdmin()) return;
    let aktiv = true;
    anliegenApi.offene().then((l) => aktiv && setListe(l)).catch(() => aktiv && setListe([]));
    return () => {
      aktiv = false;
    };
  }, []);

  if (isPlatformAdmin()) return null;
  const offen = liste ? offenesAnliegen(liste, art, bezug) : null;

  async function melden() {
    if (busy) return;
    setBusy(true);
    setFehler(null);
    try {
      setListe(await anliegenApi.melden(art, bezug, notiz));
    } catch {
      setFehler(FEHLER);
    } finally {
      setBusy(false);
    }
  }

  if (offen) {
    return (
      <p className="vp-anliegen vp-anliegen-stand" data-anliegen={art} role="status">
        <Icon name="check" size={14} /><span>{angefragtSatz(offen)}</span>
      </p>
    );
  }
  return (
    <div className={haupt ? 'vp-anliegen is-haupt' : 'vp-anliegen'} data-anliegen={art}>
      <Button variant={haupt ? 'primary' : 'outline'} size={haupt ? 'md' : 'sm'} fullWidth={haupt} disabled={busy || gesperrt || liste == null} onClick={() => void melden()}>
        {busy ? 'Wird gemeldet…' : label}
      </Button>
      {fehler && <span className="vp-anliegen-fehler" role="alert">{fehler}</span>}
    </div>
  );
}
