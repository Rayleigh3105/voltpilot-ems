/**
 * Drift-Wächter: `src/modul-katalog.json` ist die BYTE-GLEICHE Kopie des Vertrags
 * `docs/contracts/v2/modul-katalog.json` (und der Server-Ressource). Das Portal-Image hat kein `docs/`,
 * darum liest der Produktionscode die Kopie. Dazu: Rechte und Anwendungen stehen genau einmal im Katalog.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import rechteMatrix from './rechte-matrix.json';
import anwendungen from './anwendungen/catalog.json';
import { ANWENDUNG_ZUORDNUNG, MODULE, RECHT_ZUORDNUNG, basisFuerSegment, buchbar } from './modulKatalog';
import katalog from './modul-katalog.json';

const VERTRAG = resolve(process.cwd(), '../../docs/contracts/v2/modul-katalog.json');
const KOPIE = resolve(process.cwd(), 'src/modul-katalog.json');

function ohneDoppelte(listen: string[][]): { alle: string[]; doppelt: string[] } {
  const alle = listen.flat();
  return { alle, doppelt: alle.filter((k, i) => alle.indexOf(k) !== i) };
}

describe('modul-katalog sync', () => {
  it.skipIf(!existsSync(VERTRAG))('die Portal-Kopie ist BYTE-gleich zum Vertrag', () => {
    expect(readFileSync(KOPIE, 'utf8')).toEqual(readFileSync(VERTRAG, 'utf8'));
  });

  it('jedes der 87 Rechte der Matrix steht genau einmal im Katalog', () => {
    const matrix = rechteMatrix.aktionen.map((a) => a.kennung);
    expect(matrix).toHaveLength(87);
    const { alle, doppelt } = ohneDoppelte(Object.values(katalog.zuordnung.rechte));
    expect(doppelt).toEqual([]);
    expect([...alle].sort()).toEqual([...matrix].sort());
  });

  it('jede der 11 Anwendungen steht genau einmal im Katalog', () => {
    const ids = anwendungen.anwendungen.map((a) => a.id);
    expect(ids).toHaveLength(11);
    expect(Object.keys(katalog.zuordnung.anwendungen).sort()).toEqual([...ids].sort());
  });

  it('jede Zuordnung ist ein Schlüssel, den es gibt', () => {
    const erlaubt = new Set(['basis', 'immer', 'nach-ziel', 'plattform', 'nicht-angeboten', ...MODULE.map((m) => m.id)]);
    expect(Object.keys(katalog.zuordnung.rechte).filter((k) => !erlaubt.has(k))).toEqual([]);
    expect(Object.values(ANWENDUNG_ZUORDNUNG).filter((z) => !erlaubt.has(z))).toEqual([]);
    expect(Object.keys(RECHT_ZUORDNUNG)).toHaveLength(87);
  });

  it('die Basis folgt aus dem Segment, buchbar ist nur Fertiges mit erfülltem braucht', () => {
    expect(basisFuerSegment('B2C')).toBe('basis-zuhause');
    expect(basisFuerSegment('CI')).toBe('basis-industrie');
    expect(basisFuerSegment('ZZ')).toBeNull();
    expect(buchbar('basis-industrie', []).map((m) => m.id)).toEqual([
      'speicher-fahrplan', 'weitere-geraete-regeln', 'individuell', 'strings-anomalien', 'alarme',
      'messstellen-berichte', 'ladepark', 'erzeuger-vermarktung',
    ]);
    expect(buchbar('basis-industrie', ['messstellen-berichte']).map((m) => m.id)).toContain('energiemanagement');
    expect(buchbar('basis-zuhause', []).map((m) => m.id)).toEqual([
      'speicher-fahrplan', 'weitere-geraete-regeln', 'individuell',
    ]);
  });
});
