import { describe, expect, it } from 'vitest';
import { biogasBefundZeile } from './biogasBefund';
import type { BiogasBefund } from './biogasBefundApi';

/**
 * Die Wörter der Kachel „Motoren“ (VOE-293 Teil bhkw-befunde): Der wichtigste Befund geht vor, unbekannte Zahlen
 * werden nicht als 0 gesagt, und kein Satz verspricht eine Sicherheitsfunktion.
 */
const basis: BiogasBefund = { art: 'motor_steht', einheitName: 'BHKW 1', seit: '2026-12-23T10:40:00Z', sollKw: 400, fuellstandPct: 62, vollInMin: null, motorSteht: false, verlustKwh: 133.3 };

describe('biogasBefundZeile', () => {
  it('ohne Befund keine Zeile', () => {
    expect(biogasBefundZeile([])).toBeNull();
    expect(biogasBefundZeile(null)).toBeNull();
  });

  it('Motor steht: Uhrzeit (Berlin, 10:40 UTC = 11:40) und Verlust in kWh, Link in die Meldungen', () => {
    const z = biogasBefundZeile([basis])!;
    expect(z.marke).toEqual({ text: 'BHKW 1 steht, obwohl Gas da ist', art: 'danger' });
    expect(z.satz).toBe('Seit 11:40 Uhr. Bisher fehlen etwa 133\u00a0kWh Strom.');
    expect(z.link).toEqual({ text: 'Meldung ansehen', hash: '#/meldungen' });
  });

  it('unbekannter Verlust wird nicht als 0 kWh gesagt', () => {
    expect(biogasBefundZeile([{ ...basis, verlustKwh: null }])!.satz).toBe('Seit 11:40 Uhr.');
  });

  it('ohne Gasspeicher-Signal: Motor steht ohne erkannten Grund', () => {
    const z = biogasBefundZeile([{ ...basis, art: 'motor_steht_ohne_grund', fuellstandPct: null }])!;
    expect(z.marke.text).toBe('BHKW 1 steht ohne erkannten Grund');
    expect(z.satz).toBe('Seit 11:40 Uhr. Es liegt kein Gasspeicher-Signal vor.');
  });

  it('Gasspeicher läuft voll: Füllstand und „voll in etwa“; 150 Minuten sind 2,5 Stunden', () => {
    const voll: BiogasBefund = { ...basis, art: 'gasspeicher_voll', einheitName: null, fuellstandPct: 93, vollInMin: 150, motorSteht: true };
    const z = biogasBefundZeile([voll])!;
    expect(z.marke).toEqual({ text: 'Gasspeicher läuft voll bei 93\u00a0%', art: 'danger' });
    expect(z.satz).toBe('Seit 11:40 Uhr. Voll in etwa 2,5 Stunden. Ein Motor steht.');
  });

  it('Gasspeicher voll ohne stehenden Motor ist eine Warnung, nicht Dringend', () => {
    const z = biogasBefundZeile([{ ...basis, art: 'gasspeicher_voll', einheitName: null, fuellstandPct: 93, vollInMin: null, motorSteht: false }])!;
    expect(z.marke.art).toBe('warn');
  });

  it('Motor steht geht vor Gasspeicher voll', () => {
    const voll: BiogasBefund = { ...basis, art: 'gasspeicher_voll', einheitName: null };
    expect(biogasBefundZeile([voll, basis])!.marke.text).toContain('steht');
  });

  it('kein Satz verspricht eine Sicherheitsfunktion', () => {
    const arten: BiogasBefund['art'][] = ['motor_steht', 'motor_steht_ohne_grund', 'gasspeicher_voll', 'gasspeicher_fast_leer', 'sammelstoerung'];
    for (const art of arten) {
      const z = biogasBefundZeile([{ ...basis, art, vollInMin: 40, motorSteht: true }])!;
      expect(`${z.marke.text} ${z.satz}`.toLowerCase()).not.toMatch(/sicher|schütz|schutz|garant|verhind|abschalt/);
    }
  });
});
