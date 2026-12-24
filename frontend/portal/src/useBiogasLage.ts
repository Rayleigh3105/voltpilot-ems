import { useEffect, useState } from 'react';
import { biogasBefundApi, type BiogasBefund } from './biogasBefundApi';
import { biogasLageApi, type BiogasLage } from './biogasLageApi';

export interface BiogasStand {
  siteId: string;
  lage: BiogasLage | null;
  befunde: BiogasBefund[];
}

/**
 * Lage und offene Befunde des Biogas-Bilds einer Anlage für Anlagensteuerung und Motorseite. Ohne Anlage (`null`) kein
 * Abruf; ein Fehler heißt „nichts zu zeigen“ (`lage: null`), nie ein erfundener Zustand. Die Lage der gewählten Anlage
 * erneuert sich mit `neuLaden`; ein Ergebnis einer früheren Anlage wird verworfen.
 */
export function useBiogasLage(siteId: string | null, neuLaden = 0): BiogasStand | null {
  const [stand, setStand] = useState<BiogasStand | null>(null);
  useEffect(() => {
    if (!siteId) return;
    let aktiv = true;
    Promise.allSettled([biogasLageApi.lage(siteId), biogasBefundApi.befunde(siteId)]).then(([l, b]) => {
      if (!aktiv) return;
      setStand({
        siteId,
        lage: l.status === 'fulfilled' ? l.value : null,
        befunde: b.status === 'fulfilled' ? b.value.befunde : [],
      });
    });
    return () => {
      aktiv = false;
    };
  }, [siteId, neuLaden]);
  return siteId && stand?.siteId === siteId ? stand : null;
}
