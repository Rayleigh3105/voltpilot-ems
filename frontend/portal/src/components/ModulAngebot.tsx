import { useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import {
  angebotFuer,
  datumAnfrage,
  modulAnfrageApi,
  type AngebotSeite,
  type KundeSicht,
  type ModulSicht,
} from '../modulAnfrage';
import { useModulSicht } from '../useModulSicht';
import './ModulAngebot.css';

const FEHLER = 'Das hat nicht geklappt. Bitte versuchen Sie es erneut.';

/**
 * Das ruhige Angebot einer Seite (VOE-156, Teil interesse): höchstens eines, nur für eine fertige Leistung, die die
 * Basis des Kunden nicht enthält. „Interesse melden“ speichert die Anfrage und meldet sie VoltPilot; danach steht hier
 * „angefragt“, bis VoltPilot bucht (dann verschwindet das Angebot) oder ablehnt. Kein Preis. Die Seite bleibt davon
 * unberührt: ohne Angebot rendert diese Komponente nichts.
 *
 * `passt` ist die Bedingung der Seite, unter der das Angebot dem Kunden hilft, etwa „die Anlage hat einen Speicher“.
 */
export function ModulAngebot({ seite, passt = true }: { seite: AngebotSeite; passt?: boolean }) {
  const { sicht, setzeSicht } = useModulSicht();
  if (!passt) return null;
  return <AngebotKarte seite={seite} sicht={sicht} setzeSicht={setzeSicht} />;
}

function AngebotKarte({ seite, sicht, setzeSicht }: {
  seite: AngebotSeite;
  sicht: ModulSicht | null;
  setzeSicht: (k: KundeSicht) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const angebot = angebotFuer(seite, sicht);
  if (!angebot) return null;

  async function los(aktion: (m: string) => Promise<KundeSicht>) {
    if (busy || !angebot) return;
    setBusy(true);
    setFehler(null);
    try {
      setzeSicht(await aktion(angebot.modul));
    } catch {
      setFehler(FEHLER);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="vp-angebot" aria-label={angebot.text.titel} data-angebot={angebot.modul}>
      <div className="vp-angebot-text">
        <strong>{angebot.text.titel}</strong>
        <span>
          {angebot.angefragt
            ? `Sie haben am ${datumAnfrage(angebot.angefragt.angefragtAm)} Interesse gemeldet. Wir melden uns bei Ihnen.`
            : angebot.text.text}
        </span>
        {fehler && <span className="vp-angebot-fehler" role="alert">{fehler}</span>}
      </div>
      <div className="vp-angebot-aktion">
        {angebot.angefragt ? (
          <span className="vp-angebot-stand"><Icon name="check" size={14} /> angefragt</span>
        ) : (
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void los(modulAnfrageApi.interesse)}>
              Interesse melden
            </Button>
            <button type="button" className="vp-angebot-aus" disabled={busy}
              onClick={() => void los(modulAnfrageApi.ausblenden)}>
              Ausblenden
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
