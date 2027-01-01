import { describe, expect, it } from 'vitest';
import matrix from '../../../../docs/contracts/v2/rechte-matrix.json';
import { LESER_RECHTE, VERWALTER_RECHTE } from './rechte';

// Absicht (freigegebener Bauplan der Demo): die Demo zeigt das echte Portal - auch, was eine Rolle dort darf.
const spalte = (rolle: 'kundenadministrator' | 'leser') =>
  matrix.aktionen.filter((a) => a.zellen[rolle] !== '-').map((a) => a.kennung).sort();

describe('Rechte der Demo-Anmeldungen', () => {
  it('Wer den Bereich führt, darf, was die Matrix dem Kundenadministrator gibt', () => {
    expect([...VERWALTER_RECHTE].sort()).toEqual(spalte('kundenadministrator'));
  });

  it('Die Kundensicht darf nicht mehr als ein Leser', () => {
    expect([...LESER_RECHTE].sort()).toEqual(spalte('leser'));
  });
});
