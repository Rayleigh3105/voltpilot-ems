import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Der Katalog wird als Datei gelesen: Playwright lädt JSON-Importe nicht ohne Importattribut, und `modulKatalog.ts` importiert ihn.
// Es ist dieselbe Datei, die das Portal liefert (`modulKatalog.sync.test.ts` pinnt sie gegen den Vertrag).
const katalog = JSON.parse(readFileSync(resolve(process.cwd(), 'src/modul-katalog.json'), 'utf8')) as {
  basen: Record<string, { name: string }>; module: Modul[];
};
export type BasisId = 'basis-zuhause' | 'basis-industrie';
interface Modul { id: string; name: string; fuer: string[]; braucht: string[]; fertig: boolean }
const BASEN = katalog.basen;
const MODULE = katalog.module;

/** Eine Anmeldung des Klicktests: die Basis, die gebuchten Module, die Anlage und die Breite. */
export interface KlickFall {
  name: string;
  basis: BasisId;
  /** Gebuchte Module in der Reihenfolge, in der der Server sie annähme (zuerst, was ein Modul braucht). */
  module: string[];
  anlage: 'leer' | 'voll';
  breite: 375 | 1280;
}

/**
 * Die Adresse der Bühne, auf der dieser Fall beginnt. Zuhause: die Anlage Sonnenhof der Steuerung, leer (nichts angeschlossen)
 * oder voll (Solar, Speicher, Wallbox, Heizstab). Industrie: das Referenzunternehmen Ahrenberg - voll mit allen Werken, leer als
 * Messkunde, der nur Werk Lindach sieht (keine steuerbare Komponente).
 */
export function startAdresse(fall: KlickFall): string {
  const module = fall.module.join(',');
  if (fall.basis === 'basis-industrie') {
    const q = new URLSearchParams({ bild: fall.anlage === 'leer' ? 'messkunde' : 'unternehmen', rechte: '1', person: fall.anlage === 'leer' ? 'PH' : 'JW', paket: 'industrie', module });
    q.set('haus', 'industrie');
    return `/e2e/klick-probe.html?${q}`;
  }
  const q = new URLSearchParams({ basis: 'zuhause', module, anlage: fall.anlage, ...(fall.anlage === 'voll' ? { ausstattung: 'solar,batteriespeicher,wallbox,heizstab' } : {}) });
  return `/e2e/klick-probe.html?${q}`;
}

/** Die Uhr der Bühne: Das Referenzunternehmen lebt am 20.10.2026, die Anlage Sonnenhof am 29.09.2026. */
export const fallUhr = (fall: KlickFall): string => (fall.basis === 'basis-industrie' ? '2026-10-20T08:15:00Z' : '2026-09-29T11:10:00Z');

const BREITEN = [375, 1280] as const;

/** Das Modul und alles, was es braucht - zuerst die Voraussetzungen. */
export function mitVoraussetzungen(modul: Modul): string[] {
  const aus: string[] = [];
  const nimm = (m: Modul) => {
    for (const b of m.braucht) nimm(MODULE.find((x) => x.id === b)!);
    if (!aus.includes(m.id)) aus.push(m.id);
  };
  nimm(modul);
  return aus;
}

/**
 * Die Fälle kommen aus dem Modulkatalog: je Basis ohne Module (Anlage leer und voll) und je fertiges Modul der Basis mit
 * diesem Modul (Anlage voll). Ein neues Modul im Katalog ist von selbst dabei; ein Modul mit `fertig: false` ist nicht
 * buchbar und darum kein Fall.
 */
export function klickFaelle(): KlickFall[] {
  const faelle: KlickFall[] = [];
  for (const basis of Object.keys(BASEN) as BasisId[]) {
    for (const breite of BREITEN) {
      for (const anlage of ['leer', 'voll'] as const) {
        faelle.push({ name: `${BASEN[basis].name}, nur Basis, Anlage ${anlage}, ${breite} px`, basis, module: [], anlage, breite });
      }
      for (const modul of MODULE.filter((m) => m.fertig && m.fuer.includes(basis))) {
        faelle.push({ name: `${BASEN[basis].name} + ${modul.name}, ${breite} px`, basis, module: mitVoraussetzungen(modul), anlage: 'voll', breite });
      }
    }
  }
  return faelle;
}
