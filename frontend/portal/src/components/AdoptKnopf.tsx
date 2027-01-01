import { ADOPT_FORBIDDEN_MSG } from '../setupPath';
import { AnliegenKnopf } from './AnliegenKnopf';

/**
 * Unter der Meldung „Dieses Gerät kann VoltPilot für Sie übernehmen“: der Weg, es anzumelden. Sonst nichts.
 *
 * Eigenes Modul, weil `AnliegenKnopf.tsx` im Einstiegs-Bündel liegt (die Steuerzeile des Cockpits zeigt den Knopf):
 * dort zöge diese eine Meldung den ganzen Einrichtungspfad ins erste Bild (Wächter `einstiegLuft.test.ts`).
 */
export function AdoptKnopf({ fehler, bezug }: { fehler: string | null; bezug: string }) {
  if (fehler !== ADOPT_FORBIDDEN_MSG) return null;
  return <AnliegenKnopf art="geraet-uebernehmen" bezug={bezug} label="Übernahme anfragen" />;
}
