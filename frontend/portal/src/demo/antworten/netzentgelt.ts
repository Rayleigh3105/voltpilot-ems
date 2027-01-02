import type { Netzentgelt } from '../../netzentgelt';
import { DEMO_UST_PCT, mitModul3, netzQuartale } from '../modell';
import { get } from '../netz';
import type { Welt } from '../welten';
import { heute } from '../zeit';
import { NETZ } from './hochlast';

const QUELLE = 'Par14a-Database (the78mole), CC BY 4.0';
const quartale = () => netzQuartale(Number(heute().slice(0, 4)));

// Gespeichert wird in der Demo nichts: ohne Route lehnt sie das Speichern wie bei den anderen Blättern ab.
export function registriereNetzentgelt(w: Welt): void {
  get('/netzbetreiber/:id/netzentgelt-modul3', () => ({
    quartale: quartale(), ersatzJahr: null, vorlaeufig: false, quelle: QUELLE,
  }));
  get('/sites/:site/netzentgelt-modul3', ({ teile }): Netzentgelt | undefined => {
    const a = w.anlagen.find((x) => x.id === teile.site);
    if (!a) return undefined;
    const gewaehlt = mitModul3(a);
    return {
      gewaehlt, jeGewaehlt: gewaehlt, eigen: null, netzbetreiberId: gewaehlt ? NETZ.id : null,
      netzbetreiber: gewaehlt ? NETZ.name : null, moeglich: a.zielKw == null, quartale: gewaehlt ? quartale() : [],
      ersatzJahr: null, vorlaeufig: false, ustPct: DEMO_UST_PCT, anschlussNetzbetreiber: null,
      vorschlagNetzbetreiberId: null, guenstigNachNetz: false, quelle: QUELLE, geplant: [],
    };
  });
}
