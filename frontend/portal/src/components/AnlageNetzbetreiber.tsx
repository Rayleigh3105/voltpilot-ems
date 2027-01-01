import { useEffect, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { type Netzanschluss } from '../api';
import { hochlastzeitenApi, type AnlageWahl } from '../hochlastzeiten';
import { netzebeneName } from '../netzebene';
import { NetzbetreiberDialog } from './NetzbetreiberDialog';
import { Recht } from './Recht';

/** Die Zeile einer gebundenen Anlage am Netzanschluss: Netzbetreiber und Netzebene, und wo man sie wählt. */
export function AnlageNetzbetreiber({ siteId, anlage, anschluss, standortId, mehrere, onAnschluss }: {
  siteId: string;
  anlage: string;
  anschluss: Netzanschluss;
  standortId: string;
  /** Am Anschluss hängen mehrere Anlagen: dann steht ihr Name dabei. */
  mehrere: boolean;
  onAnschluss: (n: Netzanschluss) => void;
}) {
  const [wahl, setWahl] = useState<AnlageWahl | null>(null);
  const [offen, setOffen] = useState(false);
  useEffect(() => {
    let aktiv = true;
    hochlastzeitenApi.wahl(siteId).then((w) => aktiv && setWahl(w), () => {});
    return () => {
      aktiv = false;
    };
  }, [siteId]);
  if (!wahl) return null;
  const stand = [wahl.netzbetreiber, netzebeneName(wahl.netzebene)].filter(Boolean).join(' · ');
  return (
    <div className="vp-na-netzbetreiber">
      <p className="vp-na-meta">
        {mehrere ? `${anlage}: ` : ''}
        {stand || 'Netzbetreiber und Netzebene noch nicht gewählt'}
      </p>
      <Recht aktion="netzanschluss.verwalten" standort={standortId}>
        <Button variant="outline" onClick={() => setOffen(true)}>
          {stand ? 'Netzbetreiber ändern' : 'Netzbetreiber wählen'}
        </Button>
      </Recht>
      {offen && (
        <NetzbetreiberDialog
          siteId={siteId}
          anlage={anlage}
          anschluss={anschluss}
          standortId={standortId}
          wahl={wahl}
          onClose={() => setOffen(false)}
          onGespeichert={(w, n) => {
            setWahl(w);
            setOffen(false);
            if (n) onAnschluss(n);
          }}
        />
      )}
    </div>
  );
}
