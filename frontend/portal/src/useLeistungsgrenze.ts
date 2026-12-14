import { useCallback, useEffect, useRef, useState } from 'react';
import { leistungBegrenzenApi, type Leistungsgrenze } from './leistungBegrenzenApi';
import { LIVE_POLL_MS } from './pollCadence';
import { useFreshnessPoll } from './useFreshnessPoll';

/**
 * „Leistung begrenzen“ an EINER Anlagensteuerung, im Takt der Ist-Werte: so erscheint und verschwindet die Sperre ohne
 * Neuladen. `null` = lädt noch, älteres Backend oder nicht lesbar - dann gibt es den Regler nicht.
 */
export function useLeistungsgrenze(siteId: string | null, geraetId: string | null): {
  lg: Leistungsgrenze | null;
  neuLaden: () => void;
  setze: (lg: Leistungsgrenze) => void;
} {
  const [stand, setStand] = useState<{ ziel: string; lg: Leistungsgrenze } | null>(null);
  const ziel = siteId && geraetId ? `${siteId}|${geraetId}` : null;
  const zielRef = useRef(ziel);
  zielRef.current = ziel;
  // Eine Antwort, die vor der letzten Änderung losging, darf sie nicht wieder zudecken.
  const folge = useRef(0);
  const neuLaden = useCallback(() => {
    if (!siteId || !geraetId) return;
    const z = `${siteId}|${geraetId}`;
    const nr = ++folge.current;
    leistungBegrenzenApi.lesen(siteId, geraetId).then(
      (lg) => {
        if (zielRef.current === z && folge.current === nr) setStand({ ziel: z, lg });
      },
      () => undefined,
    );
  }, [siteId, geraetId]);
  const setze = useCallback((lg: Leistungsgrenze) => {
    folge.current += 1;
    if (zielRef.current) setStand({ ziel: zielRef.current, lg });
  }, []);
  useEffect(() => neuLaden(), [neuLaden]);
  useFreshnessPoll(neuLaden, LIVE_POLL_MS, ziel != null);
  return { lg: stand != null && stand.ziel === ziel ? stand.lg : null, neuLaden, setze };
}
