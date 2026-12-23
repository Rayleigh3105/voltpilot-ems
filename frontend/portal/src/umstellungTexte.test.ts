/**
 * Intent: Die Kennungen der Nutzung sind der Vertrag zwischen Server (`ModulNutzung.ARTEN`) und Portal
 * (`umstellungTexte.ts`); eine Kennung ohne Satz zeigte dem Admin das rohe Wort.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OHNE_BUCHUNG } from './umstellungTexte';
import { modul } from './modulKatalog';

const JAVA = resolve(process.cwd(), '../../services/api/src/main/java/com/voltpilot/api/modul/ModulNutzung.java');

describe('umstellungTexte', () => {
  it.skipIf(!existsSync(JAVA))('hat zu jeder Nutzung des Servers einen Satz und kennt jedes Modul', () => {
    const quelle = readFileSync(JAVA, 'utf8');
    const arten = [...quelle.matchAll(/new Nutzung\("([a-z]+)", "([a-z-]+)"\)/g)].map((m) => [m[1], m[2]]);
    expect(arten.map((a) => a[0])).toEqual([
      'speicher', 'lastspitzen', 'ueberwachungen', 'ladepunkte', 'erzeuger', 'messstellen', 'regeln', 'steuerlogik',
    ]);
    expect(Object.keys(OHNE_BUCHUNG).sort()).toEqual(arten.map((a) => a[0]).sort());
    for (const [, modulId] of arten) expect(modul(modulId)).toBeDefined();
  });
});
