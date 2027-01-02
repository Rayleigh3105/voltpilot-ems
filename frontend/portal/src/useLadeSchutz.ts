import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { ChargingConfig } from './ladepunkte';
import type { Phasenschutz } from './phasenschutz';
import { LIVE_POLL_MS } from './pollCadence';
import { useFreshnessPoll } from './useFreshnessPoll';

/** Stand und Schalter für die Kachel „Laden“; nur wo es Ladepunkte gibt, im Takt der Ladepunkte. */
export function useLadeSchutz(siteId: string, ladepunkte: boolean) {
  const [gelesen, setGelesen] = useState<{ siteId: string; stand: Phasenschutz; config: ChargingConfig } | null>(null);
  const aktuell = useRef(siteId);
  aktuell.current = siteId;
  const lies = () => {
    const id = siteId;
    Promise.all([api.phaseProtection(id), api.chargingConfig(id)]).then(
      ([stand, config]) => id === aktuell.current && setGelesen({ siteId: id, stand, config }),
      () => {},
    );
  };
  useEffect(() => {
    if (ladepunkte) lies();
  }, [siteId, ladepunkte]);
  useFreshnessPoll(lies, LIVE_POLL_MS, ladepunkte);
  return gelesen?.siteId === siteId ? gelesen : null;
}
