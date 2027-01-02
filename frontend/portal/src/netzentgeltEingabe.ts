/** Die Handeingabe vom Preisblatt: deutsche Zahlen und Zeiten in die Schreibweise der API (`Modul3Eigen`). */
import type { Eigen } from './netzentgelt';

export interface EigenFormular {
  htCt: string;
  stCt: string;
  ntCt: string;
  htFenster: string;
  ntFenster: string;
  quartale: number[];
}

const zahlText = (v: number) => String(v).replace('.', ',');

export function eigenFormular(e: Eigen | null): EigenFormular {
  if (!e) return { htCt: '', stCt: '', ntCt: '', htFenster: '', ntFenster: '', quartale: [1, 2, 3, 4] };
  return {
    htCt: zahlText(e.htCt), stCt: zahlText(e.stCt), ntCt: zahlText(e.ntCt),
    htFenster: e.htFenster.split('|').join(', '), ntFenster: e.ntFenster.split('|').join(', '),
    quartale: [...e.quartale],
  };
}

function zahl(text: string): number | null {
  const t = text.trim().replace(',', '.');
  return /^\d{1,3}(\.\d{1,3})?$/.test(t) ? Number(t) : null;
}

/** „17-21, 22:45–6“ → „17:00-21:00|22:45-06:00“; null, wenn nicht lesbar. */
export function fensterAusText(text: string): string | null {
  const roh = text.replace(/\bUhr\b/g, '').trim();
  if (!roh) return '';
  const teile: string[] = [];
  for (const teil of roh.split(/[,;|]|\bund\b/)) {
    const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?\s*$/.exec(teil);
    if (!m) return null;
    const [vh, vm, bh, bm] = [Number(m[1]), Number(m[2] ?? 0), Number(m[3]), Number(m[4] ?? 0)];
    if (vh > 23 || bh > 24 || (bh === 24 && bm !== 0) || vm % 15 !== 0 || bm % 15 !== 0 || vm > 45 || bm > 45) {
      return null;
    }
    const uhr = (h: number, min: number) => `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    teile.push(`${uhr(vh, vm)}-${uhr(bh, bm)}`);
  }
  return teile.join('|');
}

export function eigenAusFormular(f: EigenFormular): { eigen: Eigen } | { fehler: string } {
  const [htCt, stCt, ntCt] = [zahl(f.htCt), zahl(f.stCt), zahl(f.ntCt)];
  if (htCt == null || stCt == null || ntCt == null) {
    return { fehler: 'Bitte tragen Sie alle drei Netzentgelt-Preise vom Preisblatt ein, z. B. 5,39.' };
  }
  const htFenster = fensterAusText(f.htFenster);
  const ntFenster = fensterAusText(f.ntFenster);
  if (htFenster == null || ntFenster == null) {
    return { fehler: 'Bitte geben Sie die Zeiten so an: 17:00-21:00, in Viertelstunden.' };
  }
  if (!htFenster && !ntFenster) return { fehler: 'Bitte geben Sie mindestens eine teure oder günstige Zeit an.' };
  if (f.quartale.length === 0) return { fehler: 'Bitte wählen Sie mindestens ein Quartal.' };
  return { eigen: { htCt, stCt, ntCt, htFenster, ntFenster, quartale: [...f.quartale] } };
}
