import { useEffect, useState } from 'react';
import { anlagenCheckApi } from './anlagenCheckApi';
import type { AnlagenCheckQuote } from './api';

export type Reihenfolge = 'standard' | 'erwartung';

/** So viele Anlagen darf ein Abruf der Quoten nennen (`AnlagenCheckService.QUOTEN_MAX_ANLAGEN`). */
export const QUOTEN_JE_ABRUF = 100;

export type QuotenStand =
  | { art: 'aus' }
  | { art: 'laedt' }
  | { art: 'fehler' }
  | { art: 'bereit'; quoten: AnlagenCheckQuote[] };

/**
 * Die Erwartungsquoten der Anlagen einer Übersicht - erst geladen, wenn die Person nach der schlechtesten Erwartung
 * sortiert (jede Quote kostet auf dem Server einen vollen Anlagen-Check). Schlägt der Abruf fehl, bleibt die bisherige
 * Reihenfolge und der Stand sagt es; ein Fehler macht aus „unbekannt" nie „schlecht".
 */
export function useErwartungsSortierung(ids: readonly string[], reihenfolge: Reihenfolge): QuotenStand {
  const schluessel = [...ids].sort().join(',');
  const [stand, setStand] = useState<{ schluessel: string; s: QuotenStand } | null>(null);
  useEffect(() => {
    if (reihenfolge !== 'erwartung' || ids.length === 0) return;
    let aktiv = true;
    const stuecke: string[][] = [];
    for (let i = 0; i < ids.length; i += QUOTEN_JE_ABRUF) stuecke.push(ids.slice(i, i + QUOTEN_JE_ABRUF) as string[]);
    Promise.all(stuecke.map((s) => anlagenCheckApi.quoten(s))).then(
      (antworten) => aktiv && setStand({ schluessel, s: { art: 'bereit', quoten: antworten.flatMap((a) => a.quoten) } }),
      () => aktiv && setStand({ schluessel, s: { art: 'fehler' } }),
    );
    return () => {
      aktiv = false;
    };
    // `ids` ist über `schluessel` abgedeckt: dieselben Anlagen in anderer Reihenfolge laden nicht neu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schluessel, reihenfolge]);
  if (reihenfolge !== 'erwartung') return { art: 'aus' };
  return stand && stand.schluessel === schluessel ? stand.s : { art: 'laedt' };
}
