import { useEffect, useState } from 'react';
import { api } from '../api';
import { usePaket } from '../paketKontext';
import { stringsImPaket, type StringGeraet, type StringHinweis } from '../stringAnsicht';

const NACHLADEN_MS = 60_000;

/** Lädt nur, wo das Paket das Modul hat. Ohne Antwort steht nichts da - die Seite ist dann die ohne Modul. */
function useStringAbfrage<T>(key: string | null, lade: () => Promise<T>): T | null {
  const [stand, setStand] = useState<{ key: string; wert: T } | null>(null);
  useEffect(() => {
    if (!key) return;
    let aktiv = true;
    const hole = () =>
      lade()
        .then((wert) => aktiv && setStand({ key, wert }))
        .catch(() => undefined);
    void hole();
    const uhr = window.setInterval(hole, NACHLADEN_MS);
    return () => {
      aktiv = false;
      window.clearInterval(uhr);
    };
    // `lade` hängt nur am Schlüssel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return stand && stand.key === key ? stand.wert : null;
}

export function useStringGeraet(siteId: string, entityIds: readonly string[]): StringGeraet | null {
  const an = stringsImPaket(usePaket()) && entityIds.length > 0;
  const antwort = useStringAbfrage(an ? siteId : null, () => api.strings(siteId));
  return antwort?.geraete?.find((g) => entityIds.includes(g.entityId)) ?? null;
}

export function useStringHinweise(): StringHinweis[] {
  const an = stringsImPaket(usePaket());
  return useStringAbfrage(an ? 'alle' : null, () => api.stringBefunde())?.befunde ?? [];
}
