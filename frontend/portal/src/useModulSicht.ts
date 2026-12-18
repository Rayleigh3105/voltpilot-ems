import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { isPlatformAdmin } from './auth';
import { paketAus } from './ebenenNav';
import { modulAnfrageApi, type KundeSicht, type ModulSicht } from './modulAnfrage';

/**
 * Kontext und Anfragen des Kunden für Angebote und „Ihr Paket“. Die Plattform-Verwaltung bekommt nie etwas: sie meldet
 * kein Interesse, sie bucht. Ein Ladefehler heißt „nichts anbieten“ - ein Angebot ist nie wichtig genug, eine Seite
 * mit einer Fehlermeldung zu stören.
 */
export function useModulSicht(): {
  sicht: ModulSicht | null;
  setzeSicht: (s: KundeSicht) => void;
} {
  const [sicht, setSicht] = useState<ModulSicht | null>(null);

  useEffect(() => {
    if (isPlatformAdmin()) return;
    let aktiv = true;
    api.tenantContext()
      .then(async (ctx) => {
        // Ohne durchgesetztes Paket gibt es nichts anzubieten - dann auch die Anfragen nicht erst lesen.
        if (paketAus(ctx) == null) return;
        const k = await modulAnfrageApi.sicht();
        if (aktiv) setSicht({ ctx, angefragt: k.angefragt, ausgeblendet: k.ausgeblendet });
      })
      .catch(() => {
        /* nichts anbieten */
      });
    return () => {
      aktiv = false;
    };
  }, []);

  const setzeSicht = useCallback((k: KundeSicht) => {
    setSicht((alt) => (alt ? { ...alt, angefragt: k.angefragt, ausgeblendet: k.ausgeblendet } : alt));
  }, []);

  return { sicht, setzeSicht };
}
