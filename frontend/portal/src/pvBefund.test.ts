import { describe, expect, it } from 'vitest';
import { befundZeile } from './pvBefund';
import type { PvBefund } from './pvBefundApi';

const NB = '\u00a0';
const SITE = '11111111-2222-3333-4444-555555555555';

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
    const z = befundZeile(SITE, [befund()]);
    expect(z).toEqual({
      marke: { text: 'WR Halle Süd liefert nichts', art: 'warn' },
      satz: `Seit 11:40 Uhr. Heute 35${NB}kWh weniger als erwartet.`,
      link: { text: 'Gerät ansehen', hash: `#/anlage/${SITE}/geraet/VP-DEMO-1` },
    });
  });

  it('nimmt „liefert nichts" vor „unter der Erwartung"', () => {
    const z = befundZeile(SITE, [befund({ art: 'unter_erwartung', einheitName: 'WR Stall' }), befund()]);
    expect(z?.marke.text).toBe('WR Halle Süd liefert nichts');
  });

  it('lässt den Verlust weg, wenn er unbekannt ist, statt 0 kWh zu sagen', () => {
    expect(befundZeile(SITE, [befund({ verlustKwh: null })])?.satz).toBe('Seit 11:40 Uhr.');
  });

  it('führt ohne eindeutige Box auf die Anlage', () => {
    expect(befundZeile(SITE, [befund({ geraet: null })])?.link.hash).toBe(`#/anlage/${SITE}`);
  });

  it('nennt bei „unter der Erwartung" den Tag statt der Uhrzeit', () => {
    const z = befundZeile(SITE, [befund({ art: 'unter_erwartung', seit: '2026-06-18T22:00:00Z', verlustKwh: 8.25 })]);
    expect(z?.marke.text).toBe('WR Halle Süd liegt unter der Erwartung');
    expect(z?.satz).toBe(`Seit dem 19.6. Zuletzt 8,3${NB}kWh weniger als erwartet.`);
  });

  it('zeigt ohne Befund nichts', () => {
    expect(befundZeile(SITE, [])).toBeNull();
    expect(befundZeile(SITE, null)).toBeNull();
  });
});
