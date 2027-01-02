import { useEffect, useState } from 'react';
import { netzentgeltApi, type Netzentgelt } from './netzentgelt';

/** Das Netzentgelt einer Anlage; null solange unbekannt oder nicht abrufbar - dann sagt die Seite nichts dazu. */
export function useNetzentgelt(siteId: string | null | undefined): Netzentgelt | null {
  const [stand, setStand] = useState<{ siteId: string; m: Netzentgelt } | null>(null);
  useEffect(() => {
    if (!siteId) return;
    let aktiv = true;
    Promise.resolve()
      .then(() => netzentgeltApi.lesen(siteId))
      .then((m) => aktiv && m && setStand({ siteId, m }))
      .catch(() => {});
    return () => {
      aktiv = false;
    };
  }, [siteId]);
  return stand && stand.siteId === siteId ? stand.m : null;
}
