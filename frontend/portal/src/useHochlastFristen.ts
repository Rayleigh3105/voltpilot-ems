import { useEffect, useState } from 'react';
import { hochlastzeitenApi, type Frist } from './hochlastzeiten';

/** Die offenen Anzeigen und Nachweise; ein Ladefehler zeigt keine, statt die Übersicht zu stören. */
export function useHochlastFristen(siteId?: string): Frist[] {
  const [fristen, setFristen] = useState<Frist[]>([]);
  useEffect(() => {
    let active = true;
    hochlastzeitenApi.fristen().then(
      (f) => { if (active) setFristen(f ?? []); },
      () => {},
    );
    return () => { active = false; };
  }, [siteId]);
  return siteId ? fristen.filter((f) => f.siteId === siteId) : fristen;
}
