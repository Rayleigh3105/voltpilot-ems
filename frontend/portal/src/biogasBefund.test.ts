import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { biogasBefundZeile, biogasStatus } from './biogasBefund';
import type { BiogasBefund } from './biogasBefundApi';

/**
 * Die Wörter der Kachel „Motoren“ (VOE-293 Teil bhkw-befunde): Der wichtigste Befund geht vor, unbekannte Zahlen
 * werden nicht als 0 gesagt, und kein Satz verspricht eine Sicherheitsfunktion.
 */
const basis: BiogasBefund = { art: 'motor_steht', einheitName: 'BHKW 1', seit: '2026-12-23T10:40:00Z', sollKw: 400, fuellstandPct: 62, vollInMin: null, motorSteht: false, verlustKwh: 133.3,
  druckMbar: null, fackelStunden: null, methanPct: null, sauerstoffPct: null, h2sPpm: null, h2sGrenzePpm: null, gruende: null };

// Die Zeilen nennen nur die Uhrzeit, solange der Beginn am selben Tag liegt.
beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-23T12:00:00Z')); });
afterAll(() => { vi.useRealTimers(); });

describe('biogasBefundZeile', () => {
  // Befund der Prüfung zu VOE-598: ein Bestandszustand kann Tage alt sein und nennt dann seinen Tag.
  it('ein Beginn vor Tagen nennt den Tag, nach dem Jahreswechsel mit Jahr', () => {
    const spaeter = new Date('2026-12-26T08:00:00Z');
    expect(biogasBefundZeile([basis], spaeter)!.satz).toBe('Seit dem 23.12., 11:40 Uhr. Bisher fehlen etwa 133\u00a0kWh Strom.');
    expect(biogasStatus([basis], spaeter)!.text).toBe('BHKW 1 steht seit dem 23.12., 11:40.');
    expect(biogasStatus([basis], new Date('2027-01-02T08:00:00Z'))!.text).toBe('BHKW 1 steht seit dem 23.12.2026, 11:40.');
  });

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

  it('Über- und Unterdruck sind Dringend und nennen den Druck, den die Anlage meldet', () => {
    const ueber: BiogasBefund = { ...basis, art: 'ueberdruck', einheitName: null, druckMbar: 8 };
    expect(biogasBefundZeile([ueber])!.marke).toEqual({ text: 'Anlage meldet Überdruck', art: 'danger' });
    expect(biogasBefundZeile([ueber])!.satz).toBe('Seit 11:40 Uhr. Druck im Gasspeicher 8\u00a0mbar.');
    const unter: BiogasBefund = { ...ueber, art: 'unterdruck', druckMbar: null };
    expect(biogasBefundZeile([unter])!.marke.text).toBe('Anlage meldet Unterdruck');
    expect(biogasBefundZeile([unter])!.satz).toBe('Seit 11:40 Uhr.');
  });

  it('Fackel brennt: Warnung mit dem Zählerstand der Fackelstunden', () => {
    const z = biogasBefundZeile([{ ...basis, art: 'fackel', einheitName: null, fackelStunden: 1873.4 }])!;
    expect(z.marke).toEqual({ text: 'Fackel brennt', art: 'warn' });
    expect(z.satz).toBe('Seit 11:40 Uhr. Zählerstand 1.873,4\u00a0Fackelstunden.');
  });

  it('Gas nicht in Ordnung nennt nur die Werte, die außerhalb stehen', () => {
    const z = biogasBefundZeile([{ ...basis, art: 'gasqualitaet', einheitName: null, gruende: 'h2s,methan' }])!;
    expect(z.marke).toEqual({ text: 'Gas nicht in Ordnung', art: 'warn' });
    expect(z.satz).toBe('Seit 11:40 Uhr. Außerhalb: Schwefelwasserstoff, Methan.');
  });

  it('Druck geht vor Gasspeicher voll, Gasqualität vor Fackel', () => {
    const voll: BiogasBefund = { ...basis, art: 'gasspeicher_voll', einheitName: null };
    const druck: BiogasBefund = { ...basis, art: 'ueberdruck', einheitName: null };
    expect(biogasBefundZeile([voll, druck])!.marke.text).toBe('Anlage meldet Überdruck');
    const fackel: BiogasBefund = { ...basis, art: 'fackel', einheitName: null };
    const gas: BiogasBefund = { ...basis, art: 'gasqualitaet', einheitName: null };
    expect(biogasBefundZeile([fackel, gas])!.marke.text).toBe('Gas nicht in Ordnung');
  });

  it('kein Satz verspricht eine Sicherheitsfunktion', () => {
    const arten: BiogasBefund['art'][] = ['motor_steht', 'motor_steht_ohne_grund', 'gasspeicher_voll', 'gasspeicher_fast_leer', 'sammelstoerung', 'ueberdruck', 'unterdruck', 'fackel', 'gasqualitaet', 'behaelter_zu_warm', 'behaelter_zu_kalt', 'behaelter_fast_voll', 'antrieb_gestoert', 'antrieb_steht_lang'];
    for (const art of arten) {
      const z = biogasBefundZeile([{ ...basis, art, vollInMin: 40, motorSteht: true }])!;
      expect(`${z.marke.text} ${z.satz}`.toLowerCase()).not.toMatch(/sicher|schütz|schutz|garant|verhind|abschalt/);
    }
  });
});

describe('Behälter und Antriebe (VOE-293 Teil behaelter-antriebe)', () => {
  const behaelter: BiogasBefund = { ...basis, art: 'behaelter_zu_warm', einheitName: 'Fermenter', einheitNr: 1, verlustKwh: null, temperaturC: 44.1, ueblichVonC: 41.5, ueblichBisC: 42.2 };

  it('zu warm: Name, Temperatur und der übliche Bereich der letzten 7 Tage', () => {
    const z = biogasBefundZeile([behaelter])!;
    expect(z.marke).toEqual({ text: 'Fermenter ist zu warm', art: 'warn' });
    expect(z.satz).toBe('Seit 11:40 Uhr. Jetzt 44,1\u00a0°C, üblich 41,5 bis 42,2\u00a0°C.');
  });

  it('eine unbekannte Temperatur wird nicht als 0 °C gesagt', () => {
    expect(biogasBefundZeile([{ ...behaelter, temperaturC: null }])!.satz).toBe('Seit 11:40 Uhr. Üblich 41,5 bis 42,2\u00a0°C.');
  });

  it('Rührwerk steht länger als sonst nennt, wie lange; gestört ist eine Zeile ohne Zahlen', () => {
    const lang: BiogasBefund = { ...behaelter, art: 'antrieb_steht_lang', einheitName: 'Rührwerk 1', dauerMin: 100, ueblichMaxMin: 20 };
    expect(biogasBefundZeile([lang])!.marke.text).toBe('Rührwerk 1 steht länger als sonst');
    expect(biogasBefundZeile([lang])!.satz).toBe('Seit 11:40 Uhr. Steht seit 1,5 Stunden.');
    expect(biogasBefundZeile([{ ...behaelter, art: 'antrieb_gestoert', einheitName: 'Rührwerk 1' }])!.satz).toBe('Seit 11:40 Uhr.');
  });

  it('fast voll: Füllstand und „voll in etwa“; Störung des Rührwerks geht vor zu warm', () => {
    const voll: BiogasBefund = { ...behaelter, art: 'behaelter_fast_voll', fuellstandPct: 96, vollInMin: 3 * 1440 };
    expect(biogasBefundZeile([voll])!.satz).toBe('Seit 11:40 Uhr. Füllstand 96\u00a0%. Voll in etwa 3 Tagen.');
    const stoert: BiogasBefund = { ...behaelter, art: 'antrieb_gestoert', einheitName: 'Rührwerk 1' };
    expect(biogasBefundZeile([behaelter, stoert])!.marke.text).toBe('Rührwerk 1 meldet eine Störung');
  });
});

describe('Name eines Befunds ohne einheitName (Prüfbefund: der Rückfall nennt nach der Art)', () => {
  it('ein Antrieb heißt nie Behälter, auch wenn sein Behälter gesetzt ist', () => {
    const z = biogasBefundZeile([{ ...basis, art: 'antrieb_gestoert', einheitName: null, einheitNr: 2, behaelterNr: 1 }])!;
    expect(z.marke.text).toBe('Antrieb 2 meldet eine Störung');
  });
});

describe('biogasStatus (Statuskarte im Cockpit, Wunsch: „Dringend - Motor 1 steht seit 12:58.“ statt „Alles in Ordnung“)', () => {
  it('Motor steht: Dringend, Uhrzeit in Berlin, Link in die Meldungen', () => {
    expect(biogasStatus([{ ...basis, einheitName: 'Motor 1', seit: '2026-12-23T11:58:00Z' }])).toEqual({
      wort: 'Dringend', text: 'Motor 1 steht seit 12:58.', hash: '#/meldungen',
    });
  });
  it('der Motor geht vor dem Gasspeicher; ein Befund ohne Strom-Verlust ist nur ein Hinweis', () => {
    const voll: BiogasBefund = { ...basis, art: 'gasspeicher_fast_leer', einheitName: null };
    expect(biogasStatus([voll, basis])!.wort).toBe('Dringend');
    expect(biogasStatus([voll])).toMatchObject({ wort: 'Hinweis', text: 'Gasspeicher fast leer seit 11:40.' });
  });
  it('ohne Befund keine Zeile', () => {
    expect(biogasStatus([])).toBeNull();
    expect(biogasStatus(null)).toBeNull();
  });
});
