import { describe, expect, it } from 'vitest';
import { MELDUNG_ZUORDNUNG, ueberwachungLaeuft, type Paket } from './modulKatalog';

// Quelle: VOE-167 und VOE-291 - in beiden Basen laufen vier Meldungen (plus Wallbox-Störung) ohne Einrichtung, der Rest
// gehört zu Alarme oder zum Modul.
const industrie = (...gebucht: string[]): Paket => ({ basis: 'basis-industrie', gebucht });
const zuhause = (...gebucht: string[]): Paket => ({ basis: 'basis-zuhause', gebucht });

describe('ueberwachungLaeuft', () => {
  it('lässt die vier Meldungen der Basis in beiden Basen ohne Buchung laufen', () => {
    for (const paket of [industrie(), zuhause()]) {
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'box.erreichbar')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'datenquelle.liefert_daten')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'ladepunkt.wallbox_meldet_sich_nicht')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'pv.wechselrichter_liefert_nichts')).toBe(true);
      expect(ueberwachungLaeuft(paket, 'ab_werk', 'geraet.meldet_stoerung')).toBe(true);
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

  it('kennt genau fünf Wertarten als immer', () => {
    expect(
      Object.entries(MELDUNG_ZUORDNUNG).filter(([, z]) => z === 'immer').map(([w]) => w).sort(),
    ).toEqual([
      'box.erreichbar',
      'datenquelle.liefert_daten',
      'geraet.meldet_stoerung',
      'ladepunkt.wallbox_meldet_sich_nicht',
      'pv.wechselrichter_liefert_nichts',
    ]);
  });
});
