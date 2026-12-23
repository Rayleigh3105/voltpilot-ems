import { describe, expect, it } from 'vitest';
import { catalog } from './model';
import { STRATEGIE_TYPEN } from './strategieTypen';

// Die Liste ersetzt im ersten Bild den Katalog (Bündel-Wächter); ein neuer Strategie-Knoten im Katalog muss auch hier
// stehen, sonst zählte das Cockpit seinen Flow als Automation.
describe('Strategie-Knotentypen', () => {
  it('nennen genau die Katalog-Typen der Gruppe „strategie“', () => {
    const ausKatalog = catalog.types.filter((t) => t.group === 'strategie').map((t) => t.type);
    expect([...STRATEGIE_TYPEN].sort()).toEqual(ausKatalog.sort());
  });
});
