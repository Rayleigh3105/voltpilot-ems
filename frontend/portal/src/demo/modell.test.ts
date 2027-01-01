import { describe, expect, it } from 'vitest';
import { tagesgang } from './modell';
import { ALLE_ANLAGEN } from './welten';

// Absicht (Bauplan der Demo: die erfundenen Zahlen passen zum Portal): ein Betrieb mit Lastspitzenziel hält es, und
// sein Speicher lädt nicht in den teuren Abendstunden aus dem Netz. Behobene Fehler der Demo-Daten.
describe('Tagesgang der Demo mit Lastspitzenziel', () => {
  const betriebe = ALLE_ANLAGEN.filter((a) => a.zielKw != null);
  const winter = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);

  it('bleibt beim Netzbezug unter dem Ziel und lädt abends nicht aus dem Netz', () => {
    expect(betriebe.length).toBeGreaterThan(0);
    for (const a of betriebe) {
      for (const tag of winter) {
        tagesgang(a, tag).forEach((w, viertel) => {
          expect(w.gridKw).toBeLessThanOrEqual(a.zielKw!);
          const stunde = viertel / 4;
          if (stunde >= 17 && stunde < 22) expect(w.battKw > 0 && w.battKw > w.pvKw).toBe(false);
        });
      }
    }
  });
});
