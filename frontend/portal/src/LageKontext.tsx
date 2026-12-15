import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, merkeEmpfangsstoerung, type Lage } from './api';
import { lageBild, type LageBild } from './lage';
import { LIVE_POLL_MS } from './pollCadence';
import { useFreshnessPoll } from './useFreshnessPoll';

/** So viele Abrufe hintereinander müssen scheitern, bevor die Seite „Keine Verbindung“ sagt; einer ist ein Wackler. */
export const FEHLVERSUCHE = 2;

export interface LageZugang {
  /** `null` = keine Aussage: alles verhält sich wie ohne Lage. */
  bild: LageBild | null;
  /** Holt sofort, statt auf den nächsten Takt zu warten („Jetzt neu versuchen“). */
  neuVersuchen: () => void;
}

const OHNE: LageZugang = { bild: null, neuVersuchen: () => {} };

/** Die Lage der geöffneten Anlage, einmal geholt und von jeder Fläche gelesen. Ohne Anbieter: keine Aussage. */
export const LageKontext = createContext<LageZugang>(OHNE);

export function useLage(): LageZugang {
  return useContext(LageKontext);
}

/**
 * Sagt ein Fehler etwas über die VERBINDUNG? Eine Antwort des Servers (401, 404, 500) tut es nicht; keine Antwort, oder
 * der Vorposten meldet, dass dahinter niemand antwortet, schon.
 */
export function istVerbindungsfehler(e: unknown): boolean {
  if (e instanceof ApiError) return e.status === 502 || e.status === 503 || e.status === 504;
  return e instanceof TypeError;
}

interface Stand {
  siteId: string;
  lage: Lage | null;
  /** Wann VoltPilot zuletzt geantwortet hat (Epoch-ms). */
  antwort: number;
  fehlversuche: number;
}

/**
 * Die eine Quelle der Lage im Portal. Sie fragt im Live-Takt den Server, der die Lage aus dem Speicher beantwortet,
 * und merkt, wenn keine Antwort mehr kommt. Gehört einmal in die Schale; alle anderen lesen {@link useLage}.
 */
export function useLageQuelle(siteId: string | null): LageZugang {
  const [stand, setStand] = useState<Stand | null>(null);
  const siteRef = useRef(siteId);
  siteRef.current = siteId;

  const holen = useCallback(() => {
    const id = siteRef.current;
    if (!id) return;
    api.lage(id).then(
      (lage) => {
        if (siteRef.current === id) setStand({ siteId: id, lage, antwort: Date.now(), fehlversuche: 0 });
      },
      (e: unknown) => {
        if (siteRef.current !== id || !istVerbindungsfehler(e)) return;
        // Der Browser weiß selbst, dass er offline ist: dann braucht es keinen zweiten Versuch.
        const schritt = navigator.onLine === false ? FEHLVERSUCHE : 1;
        setStand((s) => (s?.siteId === id ? { ...s, fehlversuche: s.fehlversuche + schritt } : s));
      },
    );
  }, []);

  useEffect(() => {
    if (siteId) holen();
  }, [siteId, holen]);
  useFreshnessPoll(holen, LIVE_POLL_MS, siteId != null);

  const gestoertSeit = stand?.lage?.zustand === 'stoerung_voltpilot' ? (stand.lage.seit ?? stand.lage.standBis) : null;
  // Vor dem Zeichnen der Flächen, die den Zustand einer Box nennen; dieselbe Antwort setzt immer denselben Wert.
  merkeEmpfangsstoerung(gestoertSeit);
  useEffect(() => () => merkeEmpfangsstoerung(null), []);

  return useMemo(() => {
    const s = stand?.siteId === siteId ? stand : null;
    const ohneVerbindung = s != null && s.fehlversuche >= FEHLVERSUCHE ? new Date(s.antwort).toISOString() : null;
    return { bild: lageBild(s?.lage, ohneVerbindung), neuVersuchen: holen };
  }, [stand, siteId, holen]);
}
