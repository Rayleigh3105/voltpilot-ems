import { describe, expect, it } from 'vitest';
import { ersteAnlageName, NAME_VORGABE } from './anlageOrt';

describe('ersteAnlageName (Konzept Anlagenarten P4)', () => {
  it('„Zuhause“ nur im Haushalt und ohne Antwort (Bestand wie vorher)', () => {
    expect(ersteAnlageName('privat')).toBe(NAME_VORGABE);
    expect(ersteAnlageName(null)).toBe('Zuhause');
  });
  it('ein Betrieb (Gewerbe, Hof, Erzeugeranlage) heißt nicht „Zuhause“', () => {
    expect(ersteAnlageName('unternehmen')).toBe('Betrieb');
  });
});
