import { useCallback, useEffect, useRef, useState } from 'react';
import { biogasBefundApi, type BiogasBefund } from './biogasBefundApi';
import { biogasLageApi, type BiogasLage } from './biogasLageApi';
import { paketFlaechen } from './ebenenNav';
import { usePaket } from './paketKontext';
import { LIVE_POLL_MS } from './pollCadence';
import { useFreshnessPoll } from './useFreshnessPoll';

export interface BiogasStand {
  siteId: string;
  lage: BiogasLage | null;
  befunde: BiogasBefund[];
}

/** So viele Abrufe in Folge dürfen scheitern, bevor die letzten Zahlen nicht mehr als Stand gezeigt werden. */
const FEHLER_BIS_LEER = 3;

/**
 * Lage und offene Befunde des Biogas-Bilds einer Anlage für Cockpit, Anlagensteuerung und Motorseite, im Takt der
 * Messwerte (`LIVE_POLL_MS`). Ohne Anlage (`null`) kein Abruf; ein Fehler heißt „nichts zu zeigen“ (`lage: null`), nie
 * ein erfundener Zustand: scheitert der Abruf mehrmals in Folge, verschwinden die letzten Zahlen, statt als aktuell
 * stehenzubleiben. Ein Ergebnis einer früheren Anlage wird verworfen.
 *
 * Die Lage (Gas, Behälter, Motorwerte) gehört zum Modul Erzeuger und Vermarktung; der Server antwortet ohne es mit 403.
 * Ohne das Modul fragt der Hook sie nicht ab (`lage: null`) und zählt nur Fehler der Befunde, die zur Basis gehören:
 * ein dauernd abgelehnter Abruf würde sonst als Ausfall zählen und „Motor steht“ nach einem einzigen Befund-Fehler löschen.
 */
export function useBiogasLage(siteId: string | null, neuLaden = 0): BiogasStand | null {
  const [stand, setStand] = useState<BiogasStand | null>(null);
  const mitLage = paketFlaechen(usePaket()).vermarktung;
  const fehler = useRef(0);
  const aktuelleAnlage = useRef(siteId);
  aktuelleAnlage.current = siteId;

  const holen = useCallback(() => {
    if (!siteId) return;
    Promise.allSettled([mitLage ? biogasLageApi.lage(siteId) : Promise.resolve(null), biogasBefundApi.befunde(siteId)]).then(([l, b]) => {
      if (aktuelleAnlage.current !== siteId) return;
      const ok = l.status === 'fulfilled' && b.status === 'fulfilled';
      fehler.current = ok ? 0 : fehler.current + 1;
      setStand((alt) => {
        if (!ok && alt?.siteId === siteId && fehler.current < FEHLER_BIS_LEER) return alt;
        return {
          siteId,
          lage: l.status === 'fulfilled' ? l.value : null,
          befunde: b.status === 'fulfilled' ? b.value.befunde : [],
        };
      });
    });
  }, [siteId, mitLage]);

  useEffect(() => {
    fehler.current = 0;
    holen();
  }, [holen, neuLaden]);
  useFreshnessPoll(holen, LIVE_POLL_MS, siteId != null);
  return siteId && stand?.siteId === siteId ? stand : null;
}
