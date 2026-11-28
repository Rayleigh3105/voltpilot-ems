import { describe, expect, it } from 'vitest';
import { gueltigAbWert, heuteBerlin, preisGiltAbKurz, preisGiltAbSatz, preisGiltAbStart } from './preisGiltAb';

// 26.11.2026 00:30 in Berlin ist in UTC noch der 25.11. - der Tag der Anlage zählt.
const JETZT = new Date('2026-11-25T23:30:00Z');

describe('preisGiltAb (vp-tarif-ab-tag, künftig seit vp-anlage-s4)', () => {
  it('beginnt ab heute in Berlin, nicht am UTC-Tag', () => {
    expect(heuteBerlin(JETZT)).toBe('2026-11-26');
    expect(preisGiltAbStart(JETZT)).toEqual({ tag: '2026-11-26', schonImmer: false });
  });

  it('schickt einen Tag - Vergangenheit, heute oder Zukunft -, „beginn“ für schon immer', () => {
    expect(gueltigAbWert({ tag: '2026-11-26', schonImmer: false })).toBe('2026-11-26');
    expect(gueltigAbWert({ tag: '2026-10-01', schonImmer: false })).toBe('2026-10-01');
    expect(gueltigAbWert({ tag: '2028-01-01', schonImmer: false })).toBe('2028-01-01');
    expect(gueltigAbWert({ tag: '', schonImmer: false })).toBeNull();
    expect(gueltigAbWert({ tag: '', schonImmer: true })).toBe('beginn');
  });

  it('sagt, was die Wahl mit den Erlösen macht - auch für einen künftigen Tag', () => {
    expect(preisGiltAbSatz({ tag: '2026-11-26', schonImmer: false }, JETZT)).toBe(
      'Ab heute. Die Erlöse der Tage davor bleiben, wie sie waren.',
    );
    expect(preisGiltAbSatz({ tag: '2026-10-01', schonImmer: false }, JETZT)).toBe(
      'Ab dem 01.10.2026. Die Erlöse ab diesem Tag werden neu berechnet, die davor bleiben.',
    );
    expect(preisGiltAbSatz({ tag: '2028-01-01', schonImmer: false }, JETZT)).toBe(
      'Ab dem 01.01.2028. Bis dahin gilt der bisherige Wert.',
    );
    expect(preisGiltAbSatz({ tag: '2026-10-01', schonImmer: true }, JETZT)).toBe(
      'Alle bisherigen Erlöse werden mit dem neuen Wert neu berechnet.',
    );
  });

  it('kürzt die Zusammenfassungs-Zeile „Gilt ab …“', () => {
    expect(preisGiltAbKurz({ tag: '2026-11-26', schonImmer: false }, JETZT)).toBe('heute');
    expect(preisGiltAbKurz({ tag: '2028-01-01', schonImmer: false }, JETZT)).toBe('1. Januar 2028');
    expect(preisGiltAbKurz({ tag: '', schonImmer: true }, JETZT)).toBe('Anfang an');
  });
});
