import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EnergieBuehne } from './EnergieBuehne';
import { tagAus } from '../tagesleiste';

/**
 * Quelle: Auftrag „Hochlastzeiten meiden“. Dass der Speicher den Bezug hält, steht nur da, solange er dabei abgibt
 * und der Bezug nicht über der Grenze liegt; sonst spricht der gemessene Satz.
 */
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;

const NOW = new Date(2027, 0, 4, 18, 0);
const HALTEN = 'Hochlastzeit bis 20:00. Der Speicher hält den Netzbezug bei 135 kW.';
const GRENZE = { satz: HALTEN, von: new Date(2027, 0, 4, 17, 30).getTime(), bis: new Date(2027, 0, 4, 20, 0).getTime() };

function satz(batt: number, grid: number): string {
  const jetzt = { werte: { pv: 0, load: grid - batt, batt, grid }, socPct: 60, hat: { pv: false, batt: true } };
  const { container } = render(
    <EnergieBuehne jetzt={jetzt} betrieb="spitze" tag={tagAus(null, null, NOW)} zielKw={135} grenze={GRENZE} isPhone={false} now={NOW} />,
  );
  return (container.querySelector('.vp-eb-satz')?.textContent ?? '').replace(/\s/g, ' ');
}

describe('EnergieBuehne · Hochlastzeit', () => {
  it('der Speicher gibt ab und der Bezug bleibt an der Grenze', () => {
    expect(satz(-36, 135)).toBe(HALTEN);
  });

  it('der Bezug liegt über der Grenze', () => {
    expect(satz(0, 158)).toBe('Netzbezug 158,0 kW, über der Grenze 135,0 kW. Der Speicher wartet.');
  });

  it('unter der Grenze, ohne dass der Speicher etwas abgibt', () => {
    expect(satz(0, 90)).toBe('Netzbezug 90,0 kW, Grenze 135,0 kW. Der Speicher wartet.');
  });
});
