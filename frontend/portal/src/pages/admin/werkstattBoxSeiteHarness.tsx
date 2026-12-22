/**
 * Test-Hilfe: die Seite einer Box so geladen, wie die Geräteakte sie im Reiter Einrichtung lädt (Register, Dienst,
 * Freigaben), ohne die Akte darum. Die Stände kommen aus `adminApi`, das die Tests ersetzen.
 */
import { useEffect, useState } from 'react';
import { adminApi } from '../../admin/adminApi';
import type { WerkstattBox } from '../../werkstatt';
import { liesDienst, uebersicht, type WerkstattDienst, type WerkstattFreigabe, type WerkstattFreigabePfc200 } from '../../werkstattBank';
import { WerkstattBoxSeite } from './WerkstattBoxSeite';

export function BoxSeite({ box }: { box: string }) {
  const [daten, setDaten] = useState<{ boxen: WerkstattBox[]; dienst: WerkstattDienst; freigaben: WerkstattFreigabe[]; pfc: WerkstattFreigabePfc200[] } | null>(null);
  const [geloescht, setGeloescht] = useState(false);
  useEffect(() => {
    void (async () => {
      const [b, d, f] = await Promise.all([adminApi.werkstattBoxen(), adminApi.werkstattDienst(), adminApi.werkstattFreigaben()]);
      const pfc = await Promise.resolve(adminApi.werkstattFreigabenPfc200?.()).catch(() => []);
      setDaten({ boxen: b, dienst: liesDienst(d), freigaben: f, pfc: pfc ?? [] });
    })();
  }, []);
  if (geloescht) return <p data-testid="box-geloescht">{box} ist gelöscht.</p>;
  if (!daten) return null;
  const zeile = uebersicht(daten.boxen, daten.dienst.laeufe).find((z) => z.box === box);
  if (!zeile) return <p data-testid="box-unbekannt">{box} steht nicht im Register.</p>;
  return (
    <WerkstattBoxSeite zeile={zeile} boxen={daten.boxen} freigaben={daten.freigaben} freigabenPfc200={daten.pfc} jetzt={new Date()}
      gehaeuseAuftraege={daten.dienst.ansicht?.gehaeuse} onGeloescht={() => setGeloescht(true)} />
  );
}
