import { describe, expect, it } from 'vitest';
import { ausstattungFaehigkeiten, type AusstattungArtId } from './ausstattung';
import { erzeugerKnoten, erzeugerLage } from './erzeuger';
import { SONNE_WORTE, erzeugungWorte, erzeugungsSymbol } from './erzeugungsart';
import { erzeugerBeispiel } from './test/erzeugerFixtures';

const stand = (arten: AusstattungArtId[]) => ({ arten, quelle: 'angabe' as const, faehigkeiten: ausstattungFaehigkeiten(arten) });

describe('erzeugungsart · Wörter und Zeichen der Erzeugung', () => {
  it('nur PV, ohne Erzeugung und unbekannt: die Wörter von immer', () => {
    expect(erzeugungWorte(stand(['solar']))).toBe(SONNE_WORTE);
    expect(erzeugungWorte(stand(['solar', 'batteriespeicher', 'wallbox']))).toBe(SONNE_WORTE);
    expect(erzeugungWorte(stand(['waermepumpe']))).toBe(SONNE_WORTE);
    expect(erzeugungWorte({ arten: null, quelle: 'unbekannt', faehigkeiten: null })).toBe(SONNE_WORTE);
    expect(erzeugungWorte(null)).toBe(SONNE_WORTE);
    expect(SONNE_WORTE).toMatchObject({ symbol: 'sun', wort: 'Sonne', keine: 'Keine Sonne.', wohin: 'Wohin geht der Sonnenstrom?' });
  });

  it('nur BHKW / Biogas: Motor mit Flamme, auch mit Speicher oder Verbrauchern daneben', () => {
    for (const arten of [['bhkw'], ['bhkw', 'batteriespeicher', 'heizstab']] as AusstattungArtId[][]) {
      const w = erzeugungWorte(stand(arten));
      expect(w).toMatchObject({ symbol: 'flame', wort: 'Motor', keine: 'Keine Erzeugung.', wohin: 'Wohin geht der erzeugte Strom?' });
      expect(JSON.stringify(w)).not.toMatch(/Sonne|PV/);
    }
  });

  it('gemischt: neutral „Erzeugung“; ohne Solar nie die Sonne als Zeichen', () => {
    expect(erzeugungWorte(stand(['solar', 'bhkw']))).toMatchObject({ symbol: 'sun', wort: 'Erzeugung' });
    expect(erzeugungWorte(stand(['solar', 'wind']))).toMatchObject({ symbol: 'sun', wort: 'Erzeugung' });
    expect(erzeugungWorte(stand(['wasserkraft']))).toMatchObject({ symbol: 'zap', wort: 'Erzeugung' });
    expect(erzeugungWorte(stand(['bhkw', 'wasserkraft']))).toMatchObject({ symbol: 'zap', wort: 'Erzeugung' });
  });

  // Ziel „Windpark mit Windsymbol, „Windstrom“ und „Windräder““.
  it('Wind allein: Windsymbol, „Windstrom“ und „Windräder“', () => {
    expect(erzeugungWorte(stand(['wind']))).toMatchObject({
      symbol: 'wind', wort: 'Wind', liefert: 'die Windräder liefern', wohin: 'Wohin geht der Windstrom?',
    });
  });

  it('das Cockpit nimmt dasselbe Zeichen für dieselbe Anlage', () => {
    const now = new Date('2026-10-21T10:45:00Z');
    const knoten = (fall: 'engelhardt' | 'gore') => erzeugerKnoten(erzeugerLage(erzeugerBeispiel(fall, now), now)).symbol;
    expect([knoten('engelhardt'), erzeugungWorte(stand(['bhkw'])).symbol]).toEqual(['motor', 'flame']);
    expect([knoten('gore'), erzeugungWorte(stand(['solar'])).symbol]).toEqual(['sonne', 'sun']);
    expect(erzeugungsSymbol(null)).toBe('sun');
  });

  it('der Verbrauch heißt bei Biogas wie der untere Knoten des Cockpits („Hof“), gemischt „Verbrauch“, sonst wie immer', () => {
    const now = new Date('2026-10-21T10:45:00Z');
    const knoten = erzeugerKnoten(erzeugerLage(erzeugerBeispiel('engelhardt', now), now)).lastName;
    expect([knoten, erzeugungWorte(stand(['bhkw'])).verbrauch]).toEqual(['Hof', 'Hof']);
    expect(erzeugungWorte(stand(['solar', 'bhkw'])).verbrauch).toBe('Verbrauch');
    expect(SONNE_WORTE.verbrauch).toBe('Haus');
  });
});
