import { useEffect, useState } from 'react';
import { spannungsbild, type Netzspannung, type Spannungsbild } from './netzspannung';
import { netzspannungApi } from './netzspannungApi';

/** Die Box liefert je Minute einen Wert. */
const TAKT_MS = 60_000;

/**
 * Stand der Anlage, je Minute neu geholt; das Alter rechnet auch ohne neue Antwort weiter. Scheitert der erste Abruf,
 * gibt es keine Zeile; scheitert ein späterer, bleibt der Stand stehen und altert.
 */
export function useNetzspannung(siteId: string): { stand: Netzspannung; bild: Spannungsbild } | null {
  const [geladen, setGeladen] = useState<{ siteId: string; stand: Netzspannung } | null>(null);
  const [jetzt, setJetzt] = useState(() => new Date());
  useEffect(() => {
    let cancelled = false;
    const holen = () => {
      netzspannungApi.netzspannung(siteId).then(
        (stand) => {
          if (cancelled) return;
          setGeladen({ siteId, stand });
          setJetzt(new Date());
        },
        () => !cancelled && setJetzt(new Date()),
      );
    };
    holen();
    const takt = window.setInterval(holen, TAKT_MS);
    return () => {
      cancelled = true;
      window.clearInterval(takt);
    };
  }, [siteId]);
  if (geladen?.siteId !== siteId) return null;
  const bild = spannungsbild(geladen.stand, jetzt);
  return bild && { stand: geladen.stand, bild };
}
