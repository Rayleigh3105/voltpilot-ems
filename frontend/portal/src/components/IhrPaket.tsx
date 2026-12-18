import { useState } from 'react';
import { Badge } from '../../designsystem/components/core/Badge';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { modulAnfrageApi, paketZeilen, type KundeSicht, type PaketZeile } from '../modulAnfrage';
import { MODUL_SYMBOL } from '../modulTexte';
import type { useModulSicht } from '../useModulSicht';
import './IhrPaket.css';

const FEHLER = 'Das hat nicht geklappt. Bitte versuchen Sie es erneut.';

/**
 * „Ihr Paket“ in den Einstellungen (VOE-156, Teil interesse): jede Leistung des Kunden mit ihrem Stand - aktiv,
 * „Interesse melden“ oder angefragt. Kein Preis. Ohne durchgesetztes Paket (Schalter aus) und für die
 * Plattform-Verwaltung steht hier nichts: dann hat der Kunde ohnehin alles oder bucht nicht selbst.
 */
export function IhrPaket({ sicht, setzeSicht }: ReturnType<typeof useModulSicht>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const zeilen = paketZeilen(sicht);
  if (!zeilen) return null;

  async function interesse(id: string) {
    if (busy) return;
    setBusy(id);
    setFehler(null);
    try {
      const k: KundeSicht = await modulAnfrageApi.interesse(id);
      setzeSicht(k);
    } catch {
      setFehler(FEHLER);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id="einst-paket" className="vp-einst-grp" aria-labelledby="einst-paket-h">
      <h3 id="einst-paket-h">Ihr Paket</h3>
      <ul className="vp-einst-liste">
        {zeilen.map((z) => (
          <PaketEintrag key={z.id} z={z} busy={busy === z.id} sperre={busy != null} onInteresse={() => void interesse(z.id)} />
        ))}
      </ul>
      {fehler && (
        <div className="vp-einst-folge is-fehler" role="alert">
          <Icon name="alert-triangle" size={15} />
          <span>{fehler}</span>
        </div>
      )}
    </section>
  );
}

function PaketEintrag({ z, busy, sperre, onInteresse }: {
  z: PaketZeile;
  busy: boolean;
  sperre: boolean;
  onInteresse: () => void;
}) {
  const basis = z.id.startsWith('basis-');
  return (
    <li className="vp-einst-zeile is-statisch vp-paket-zeile" data-paket={z.id} data-zustand={z.zustand}>
      <span className={`vp-paket-kachel${z.zustand === 'aktiv' ? ' is-aktiv' : ''}`} aria-hidden="true">
        <Icon name={basis ? 'layers' : MODUL_SYMBOL[z.id] ?? 'layers'} size={16} />
      </span>
      <span className="vp-einst-lab">
        <b>{z.name}</b>
        <small>
          {z.zustand === 'angefragt'
            ? `Sie haben am ${z.angefragtAm} Interesse gemeldet. Wir melden uns bei Ihnen.`
            : z.zeile}
        </small>
      </span>
      <span className="vp-einst-ende vp-paket-ende">
        {z.zustand === 'aktiv' && <Badge variant="ok">aktiv</Badge>}
        {z.zustand === 'angefragt' && <Badge variant="warn">angefragt</Badge>}
        {z.zustand === 'interesse' && (
          <Button variant="outline" size="sm" disabled={sperre} onClick={onInteresse}
            aria-label={`Interesse an ${z.name} melden`}>
            {busy ? 'Wird gemeldet…' : 'Interesse melden'}
          </Button>
        )}
      </span>
    </li>
  );
}
