/**
 * VOE-156, Teil klick-probe: „Ein Modul gilt im Katalog nur als fertig, wenn der Test es abdeckt.“ Die Fälle des
 * Klicktests (`e2e/klick-probe.spec.ts`) kommen aus dem Modulkatalog; hier steht, dass jedes fertige Modul und jede
 * Basis an beiden Breiten einen Fall hat und dass kein unfertiges Modul gebucht wird.
 */
import { describe, expect, it } from 'vitest';
import { klickFaelle, mitVoraussetzungen } from '../e2e/klick-probe-faelle';
import { BASEN, MODULE } from './modulKatalog';

describe('klickFaelle', () => {
  const faelle = klickFaelle();

  it('jedes fertige Modul hat an jeder Basis, für die es gilt, einen Fall bei 375 und bei 1280 px', () => {
    for (const m of MODULE.filter((x) => x.fertig)) {
      for (const basis of m.fuer) {
        for (const breite of [375, 1280]) {
          expect(faelle.some((f) => f.basis === basis && f.breite === breite && f.module.includes(m.id)), `${m.id} / ${basis} / ${breite}`).toBe(true);
        }
      }
    }
  });

  it('jede Basis hat Fälle ohne Module, mit leerer und mit voller Anlage, an beiden Breiten', () => {
    for (const basis of Object.keys(BASEN)) {
      const ohne = faelle.filter((f) => f.basis === basis && f.module.length === 0);
      expect(ohne.map((f) => `${f.anlage}-${f.breite}`).sort()).toEqual(['leer-1280', 'leer-375', 'voll-1280', 'voll-375']);
    }
  });

  it('ein unfertiges Modul wird nie gebucht', () => {
    const unfertig = MODULE.filter((m) => !m.fertig).map((m) => m.id);
    for (const f of faelle) for (const u of unfertig) expect(f.module).not.toContain(u);
  });

  it('Voraussetzungen werden zuerst gebucht: Energiemanagement nach Messstellen und Berichte', () => {
    const energie = MODULE.find((m) => m.id === 'energiemanagement')!;
    expect(mitVoraussetzungen(energie)).toEqual(['messstellen-berichte', 'energiemanagement']);
  });
});
