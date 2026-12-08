import { afterEach, describe, expect, it, vi } from 'vitest';
import { ausstattungFaehigkeiten, type AnlageAusstattung, type AusstattungArtId } from './ausstattung';
import { ausstattungApi } from './ausstattungApi';
import { angabeAusRegister, angabeMitRegister } from './ausstattungRegister';

function antwort(arten: AusstattungArtId[] | null, angabe: AusstattungArtId[] | null): AnlageAusstattung {
  return {
    arten,
    quelle: angabe ? 'angabe' : arten ? 'abgeleitet' : 'unbekannt',
    angabe: angabe ? { arten: angabe, angegebenAm: '2026-12-08T13:00:00Z' } : null,
    abgeleitet: [],
    faehigkeiten: ausstattungFaehigkeiten(arten),
  };
}

describe('angabeMitRegister (Anlagenarten P6, Vertrag §8)', () => {
  it('Engelhardt ohne Angabe: die Biomasse-Einheit wird „BHKW / Biogas“', () => {
    expect(angabeMitRegister(antwort(null, null), ['bhkw'])).toEqual(['bhkw']);
  });
  it('ohne Angabe bleibt die abgeleitete Ausstattung erhalten (Stammdaten ergänzen eine Angabe nicht)', () => {
    expect(angabeMitRegister(antwort(['solar', 'wallbox'], null), ['wind'])).toEqual(['solar', 'wind', 'wallbox']);
  });
  it('mit Angabe: Angabe ∪ Register, normalisiert; der Befund wird nicht in die Angabe kopiert', () => {
    expect(angabeMitRegister(antwort(['waermepumpe', 'wallbox'], ['waermepumpe']), ['solar', 'batteriespeicher']))
      .toEqual(['solar', 'batteriespeicher', 'waermepumpe']);
  });
  it('„Nur Verbrauch“ fällt weg, sobald eine Einheit aus dem Register dazukommt', () => {
    expect(angabeMitRegister(antwort(['nur_verbrauch'], ['nur_verbrauch']), ['solar'])).toEqual(['solar']);
  });
  it('nichts zu schreiben: keine Einheit mit Art, oder die Angabe bliebe gleich', () => {
    expect(angabeMitRegister(antwort(null, null), [null, undefined])).toBeNull();
    expect(angabeMitRegister(antwort(['solar'], ['solar']), ['solar'])).toBeNull();
  });
});

describe('angabeAusRegister', () => {
  const lesen = ausstattungApi.ausstattung;
  const schreiben = ausstattungApi.angeben;
  afterEach(() => {
    Object.assign(ausstattungApi, { ausstattung: lesen, angeben: schreiben });
  });

  it('schreibt die neue Angabe über die Route', async () => {
    const angeben = vi.fn(async (_id: string, arten: AusstattungArtId[] | null) => antwort(arten, arten));
    Object.assign(ausstattungApi, { ausstattung: async () => antwort(null, null), angeben });
    const neu = await angabeAusRegister('s-1', [{ art: 'bhkw' }]);
    expect(angeben).toHaveBeenCalledWith('s-1', ['bhkw']);
    expect(neu?.arten).toEqual(['bhkw']);
  });
  it('schreibt nichts ohne Art und nichts, wenn die Ausstattung nicht lesbar ist', async () => {
    const angeben = vi.fn();
    const ausstattung = vi.fn(async () => {
      throw new Error('503');
    });
    Object.assign(ausstattungApi, { ausstattung, angeben });
    expect(await angabeAusRegister('s-1', [{ art: null }, {}])).toBeNull();
    expect(ausstattung).not.toHaveBeenCalled();
    expect(await angabeAusRegister('s-1', [{ art: 'wind' }])).toBeNull();
    expect(angeben).not.toHaveBeenCalled();
  });
});
