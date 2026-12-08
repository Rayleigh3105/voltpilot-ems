import { useEffect, useState } from 'react';
import type { AnlageAusstattung } from './ausstattung';
import { ausstattungApi } from './ausstattungApi';

/**
 * Die Ausstattung MEHRERER Anlagen (Konzept Anlagenarten P4) - für das Portfolio, dessen Karten je Anlage die erste
 * Zahl nach ihr wählen (`ausstattungFlaechen.portfolioErsteZahl`). Ein Abruf je Anlage über dieselbe Route wie die
 * Anlagen-Seite (`GET /api/v1/sites/{siteId}/ausstattung`), wie die Tageskurven je Anlage (`usePortfolioHistorie`).
 *
 * Fail-soft: eine Anlage ohne Antwort fehlt in der Karte - dort bleibt die Karte wie vorher („Sonne“). Der Effekt
 * hängt an den Ids, nicht am Array.
 */
export function useAusstattungen(siteIds: readonly string[]): ReadonlyMap<string, AnlageAusstattung> {
  const ids = siteIds.join(',');
  const [stand, setStand] = useState<{ ids: string; karte: ReadonlyMap<string, AnlageAusstattung> }>({
    ids: '',
    karte: new Map(),
  });
  useEffect(() => {
    const liste = ids ? ids.split(',') : [];
    if (liste.length === 0) return undefined;
    let aktiv = true;
    Promise.all(liste.map((id) => ausstattungApi.ausstattung(id).then((a) => [id, a] as const, () => null))).then(
      (paare) => {
        if (!aktiv) return;
        const karte = new Map<string, AnlageAusstattung>();
        for (const p of paare) if (p) karte.set(p[0], p[1]);
        setStand({ ids, karte });
      },
    );
    return () => {
      aktiv = false;
    };
  }, [ids]);
  return stand.ids === ids ? stand.karte : LEER;
}

const LEER: ReadonlyMap<string, AnlageAusstattung> = new Map();
