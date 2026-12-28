import { anliegenApi, type Anliegen, type AnliegenArt } from '../src/anliegen';

/**
 * Die Anliegen-Routen der Kunden-API als zustandsbehafteter Stummel mit den Regeln des Servers: je Art und Bezug höchstens
 * ein offenes Anliegen, die Antwort ist die Liste der offenen. `fehlschlag=anliegen` lässt das Melden scheitern.
 */
export function anliegenStummel() {
  const fehlschlag = new URLSearchParams(location.search).get('fehlschlag') === 'anliegen';
  let liste: Anliegen[] = [];
  Object.assign(anliegenApi, {
    offene: async () => structuredClone(liste),
    melden: async (art: AnliegenArt, bezug: string, notiz = '') => {
      if (fehlschlag) throw new Error('offline');
      if (!liste.some((a) => a.art === art && a.bezug === bezug && a.status === 'offen')) {
        liste = [...liste, {
          id: `l-${liste.length + 1}`, art, bezug, notiz, personName: 'Alex Beispiel',
          angefragtAm: '2027-01-12T09:30:00Z', status: 'offen',
        }];
      }
      return structuredClone(liste);
    },
  });
}
