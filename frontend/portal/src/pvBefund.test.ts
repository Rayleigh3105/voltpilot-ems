import { describe, expect, it } from 'vitest';
import { befundZeile } from './pvBefund';
import type { PvBefund } from './pvBefundApi';

const NB = '\u00a0';
const SITE = '11111111-2222-3333-4444-555555555555';
/** Derselbe Tag wie der Beginn im Standard-Befund: 16:00 Uhr Sommerzeit. */
const AM_TAG = new Date('2026-06-21T14:00:00Z');

function befund(extra: Partial<PvBefund> = {}): PvBefund {
  return {
    art: 'liefert_nichts',
    einheitName: 'WR Halle Süd',
    // 11:40 Uhr Sommerzeit
    seit: '2026-06-21T09:40:00Z',
    erwartetKw: 14.2,
    verlustKwh: 35.4,
    verlustEur: 6.2,
    ursachen: ['netz_oder_sicherung'],
    geraet: { boxRef: 'VP-DEMO-1' },
    ...extra,
  };
}

describe('befundZeile (Kachel Solaranlage, Teil pv-befunde)', () => {
  it('sagt Beginn, Verlust und den Weg zur Box wie das Vorschaubild', () => {
    const z = befundZeile(SITE, [befund()], AM_TAG);
    expect(z).toEqual({
      marke: { text: 'WR Halle Süd liefert nichts', art: 'warn' },
      satz: `Seit 11:40 Uhr. Heute 35${NB}kWh weniger als erwartet.`,
      link: { text: 'Gerät ansehen', hash: `#/anlage/${SITE}/geraet/VP-DEMO-1` },
    });
  });

  it('nimmt „liefert nichts" vor „unter der Erwartung"', () => {
    const z = befundZeile(SITE, [befund({ art: 'unter_erwartung', einheitName: 'WR Stall' }), befund()], AM_TAG);
    expect(z?.marke.text).toBe('WR Halle Süd liefert nichts');
  });

  it('lässt den Verlust weg, wenn er unbekannt ist, statt 0 kWh zu sagen', () => {
    expect(befundZeile(SITE, [befund({ verlustKwh: null })], AM_TAG)?.satz).toBe('Seit 11:40 Uhr.');
  });

  it('führt ohne eindeutige Box auf die Anlage', () => {
    expect(befundZeile(SITE, [befund({ geraet: null })], AM_TAG)?.link.hash).toBe(`#/anlage/${SITE}`);
  });

  it('nennt bei „unter der Erwartung" den Tag statt der Uhrzeit', () => {
    const z = befundZeile(SITE, [befund({ art: 'unter_erwartung', seit: '2026-06-18T22:00:00Z', verlustKwh: 8.25 })], AM_TAG);
    expect(z?.marke.text).toBe('WR Halle Süd liegt unter der Erwartung');
    expect(z?.satz).toBe(`Seit dem 19.6. Zuletzt 8,3${NB}kWh weniger als erwartet.`);
  });

  it('zeigt ohne Befund nichts', () => {
    expect(befundZeile(SITE, [], AM_TAG)).toBeNull();
    expect(befundZeile(SITE, null, AM_TAG)).toBeNull();
  });
});

/**
 * Absicht (Folgeauftrag „Kachel nennt bei mehrtägigem Ausfall das Datum", Entscheid: Verlust als Summe seit Beginn):
 * begann der Ausfall vor heute, nennt die Zeile den Tag, und der Verlust - beim Server die Summe seit Beginn - heißt
 * „Bisher", nie „Heute".
 */
describe('befundZeile bei einem Ausfall, der vor heute begann', () => {
  // 14:00 Uhr Sommerzeit am 21.6.; die Summe seit Beginn liefert der Server.
  const gestern = befund({ seit: '2026-06-21T12:00:00Z', verlustKwh: 18.9 });

  it('nennt „gestern" mit Uhrzeit und den Verlust seit Beginn', () => {
    expect(befundZeile(SITE, [gestern], new Date('2026-06-22T10:30:00Z'))?.satz)
      .toBe(`Seit gestern, 14:00 Uhr. Bisher 19${NB}kWh weniger als erwartet.`);
  });

  it('nennt ältere Tage mit Datum', () => {
    expect(befundZeile(SITE, [gestern], new Date('2026-06-24T10:30:00Z'))?.satz)
      .toBe(`Seit dem 21.6., 14:00 Uhr. Bisher 19${NB}kWh weniger als erwartet.`);
  });

  it('nennt nach dem Jahreswechsel das Jahr', () => {
    // 30.12.2026, 14:00 Uhr Winterzeit, gelesen am 2.1.2027.
    const z = befundZeile(SITE, [befund({ seit: '2026-12-30T13:00:00Z', verlustKwh: 41 })], new Date('2027-01-02T10:00:00Z'));
    expect(z?.satz).toBe(`Seit dem 30.12.2026, 14:00 Uhr. Bisher 41${NB}kWh weniger als erwartet.`);
  });

  it('zählt Tage nach Berliner Zeit, nicht nach UTC', () => {
    // 19:30 Uhr am 21.6. in Berlin, gelesen um 01:00 Uhr am 22.6. - in UTC beides der 21.6.
    const z = befundZeile(SITE, [befund({ seit: '2026-06-21T17:30:00Z', verlustKwh: 2.4 })], new Date('2026-06-21T23:00:00Z'));
    expect(z?.satz).toBe(`Seit gestern, 19:30 Uhr. Bisher 2,4${NB}kWh weniger als erwartet.`);
  });
});
