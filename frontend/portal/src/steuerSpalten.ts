/**
 * Die Steuerzeile am Fuß der Bühne als eigenes Modul: das Cockpit im Einstieg braucht aus `kacheln.ts` nur sie. Läge
 * sie dort, zöge der eine Aufruf alle Kacheln unter der Bühne mit ins erste Bild (Bündel-Wächter
 * `test/bundle-smoke.sh`). `kacheln.ts` reicht sie unverändert weiter.
 */
import { kw, TOTBAND_KW } from './flussHerkunft';
import { uhrzeit } from './tagesleiste';

export interface SteuerSpalte {
  titel: 'Auftrag' | 'Gerät' | 'Wirkung';
  text: string;
  ton: 'ok' | 'warn' | 'ruhig';
}

/**
 * Die **Steuerzeile** am Fuß der Bühne: Auftrag, Geräteantwort und gemessene
 * Wirkung getrennt (Arbeitsregel „Plan, angenommener Auftrag, Registerantwort
 * und gemessene Wirkung getrennt halten“). Die gemessene Leistung steht am
 * Speicher-Knoten; die Wirkung nennt sie hier nur, wenn sie vom Auftrag
 * abweicht - sonst „wie beauftragt“.
 */
export function steuerSpalten(input: {
  commandedKw: number | null;
  confirmedKw: number | null;
  allMatch: boolean;
  checkedAt: string;
  stale: boolean;
  automatik: boolean;
  gemessenKw: number | null;
}): SteuerSpalte[] {
  const wort = (x: number | null) =>
    x == null ? '—' : x > TOTBAND_KW ? `laden ${kw(x)}` : x < -TOTBAND_KW ? `abgeben ${kw(x)}` : 'pausieren';
  const auftrag = input.automatik ? 'Wechselrichter regelt selbst' : `Speicher ${wort(input.commandedKw)}`;
  const zeit = uhrzeit(Date.parse(input.checkedAt));
  const geraet: SteuerSpalte = input.stale
    ? { titel: 'Gerät', text: `zuletzt bestätigt ${zeit}`, ton: 'ruhig' }
    : input.allMatch
      ? { titel: 'Gerät', text: `bestätigt ${zeit}`, ton: 'ok' }
      : { titel: 'Gerät', text: input.confirmedKw == null ? 'weicht ab' : `meldet ${wort(input.confirmedKw)}`, ton: 'warn' };
  let wirkung: SteuerSpalte;
  const g = input.gemessenKw;
  if (g == null) wirkung = { titel: 'Wirkung', text: 'nicht gemessen', ton: 'ruhig' };
  else if (input.automatik || input.commandedKw == null) wirkung = { titel: 'Wirkung', text: `${g > TOTBAND_KW ? 'lädt' : g < -TOTBAND_KW ? 'entlädt' : 'ruht'}${Math.abs(g) > TOTBAND_KW ? ` ${kw(g)}` : ''} gemessen`, ton: 'ruhig' };
  else {
    const soll = input.commandedKw;
    const abw = Math.abs(g - soll);
    const passt = abw <= Math.max(0.2, Math.abs(soll) * 0.1);
    wirkung = passt
      ? { titel: 'Wirkung', text: 'wie beauftragt gemessen', ton: 'ok' }
      : { titel: 'Wirkung', text: `${g > TOTBAND_KW ? 'lädt' : g < -TOTBAND_KW ? 'entlädt' : 'ruht'}${Math.abs(g) > TOTBAND_KW ? ` ${kw(g)}` : ''} gemessen`, ton: 'warn' };
  }
  return [{ titel: 'Auftrag', text: auftrag, ton: 'ruhig' }, geraet, wirkung];
}
