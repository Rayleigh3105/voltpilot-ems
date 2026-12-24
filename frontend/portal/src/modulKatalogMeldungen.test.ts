import { describe, expect, it } from 'vitest';
import { MELDUNG_ZUORDNUNG, ueberwachungLaeuft, type Paket } from './modulKatalog';

// Quelle: VOE-167, VOE-291 und VOE-293 - in beiden Basen laufen fünf Meldungen (plus Wallbox-Störung) ohne Einrichtung, der Rest
// gehört zu Alarme oder zum Modul.
const industrie = (...gebucht: string[]): Paket => ({ basis: 'basis-industrie', gebucht });
const zuhause = (...gebucht: string[]): Paket => ({ basis: 'basis-zuhause', gebucht });

describe('ueberwachungLaeuft', () => {
  it('lässt die fünf Meldungen der Basis in beiden Basen ohne Buchung laufen', () => {
    for (const paket of [industrie(), zuhause()]) {
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'box.erreichbar')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'datenquelle.liefert_daten')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'ladepunkt.wallbox_meldet_sich_nicht')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'pv.wechselrichter_liefert_nichts')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'geraet.meldet_stoerung')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'biogas.motor_steht')).toBe(true);
    }
  });

  it('lässt die übrigen Biogas-Meldungen bei Erzeuger und Vermarktung', () => {
    for (const w of ['biogas.motor_steht_ohne_grund', 'biogas.gasspeicher_voll', 'biogas.gasspeicher_voll_motor_steht', 'biogas.gasspeicher_fast_leer', 'biogas.sammelstoerung', 'biogas.ueberdruck', 'biogas.unterdruck', 'biogas.fackel', 'biogas.gasqualitaet', 'biogas.behaelter_zu_warm', 'biogas.behaelter_zu_kalt', 'biogas.antrieb_gestoert', 'biogas.antrieb_steht_lang', 'biogas.behaelter_fast_voll']) {
      expect(ueberwachungLaeuft(zuhause(), 'ab_werk', w), w).toBe(false);
      expect(ueberwachungLaeuft(zuhause('erzeuger-vermarktung'), 'ab_werk', w), w).toBe(true);
    }
  });

  it('lässt die Einheit unter der Erwartung bei Alarme', () => {
    expect(ueberwachungLaeuft(zuhause(), 'ab_werk', 'pv.unter_erwartung')).toBe(false);
    expect(ueberwachungLaeuft(zuhause('alarme'), 'ab_werk', 'pv.unter_erwartung')).toBe(true);
  });

  it('stellt Preis jetzt und Ladeziel erst mit ihrem Modul an', () => {
    expect(ueberwachungLaeuft(zuhause(), 'ab_werk', 'anlage.preis.jetzt')).toBe(false);
    expect(ueberwachungLaeuft(zuhause('speicher-fahrplan'), 'ab_werk', 'anlage.preis.jetzt')).toBe(true);
    expect(ueberwachungLaeuft(industrie(), 'ab_werk', 'ladepunkt.ziel_wird_knapp')).toBe(false);
    expect(ueberwachungLaeuft(industrie('ladepark'), 'ab_werk', 'ladepunkt.ziel_wird_knapp')).toBe(true);
  });

  it('lässt eigene Überwachungen erst mit Alarme laufen', () => {
    expect(ueberwachungLaeuft(industrie(), 'eigen', 'netz.bezug')).toBe(false);
    expect(ueberwachungLaeuft(industrie('alarme'), 'eigen', 'netz.bezug')).toBe(true);
    expect(ueberwachungLaeuft(industrie(), 'steuerung', 'steuerlogik.stoerung')).toBe(false);
  });

  it('schränkt ohne Paket nichts ein', () => {
    expect(ueberwachungLaeuft(null, 'eigen', 'netz.bezug')).toBe(true);
  });

  it('kennt genau sechs Wertarten als immer', () => {
    expect(
      Object.entries(MELDUNG_ZUORDNUNG).filter(([, z]) => z === 'immer').map(([w]) => w).sort(),
    ).toEqual([
      'biogas.motor_steht',
      'box.erreichbar',
      'datenquelle.liefert_daten',
      'geraet.meldet_stoerung',
      'ladepunkt.wallbox_meldet_sich_nicht',
      'pv.wechselrichter_liefert_nichts',
    ]);
  });
});
