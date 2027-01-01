import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { installiereNetz } from '../netz';
import { welt } from '../welten';
import { registriereWerte } from './werte';

// Absicht (Bauplan der Demo: die Zahlen passen zum Portal): die vermiedene Lastspitze gilt für das Abrechnungsjahr,
// das die Seite nennt - sie kann im Lauf des Jahres nicht kleiner werden.
const urspruenglich = window.fetch;
beforeAll(() => {
  installiereNetz();
  registriereWerte(welt('betrieb'));
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterAll(() => { window.fetch = urspruenglich; vi.useRealTimers(); });

const vermieden = async (tag: string) => {
  vi.setSystemTime(new Date(`${tag}T20:00:00+01:00`));
  const antwort = await (await fetch('/api/v1/sites/demo-kupferlohe/earnings?range=day')).json();
  return antwort.peakShaving.avoidedKw as number;
};

describe('Vermiedene Lastspitze der Demo', () => {
  it('ist im Juli nicht kleiner als im Januar', async () => {
    const januar = await vermieden('2027-01-31');
    expect(januar).toBeGreaterThan(0);
    expect(await vermieden('2027-07-31')).toBeGreaterThanOrEqual(januar);
  });
});

// Absicht (ebenso): wo der Speicher abends an seiner Reserve ruht, nennt der Fahrplan die Lastspitze als Grund.
describe('Fahrplan der Demo an der Reserve', () => {
  it('hält dann Reserve für die Lastspitze', async () => {
    vi.setSystemTime(new Date('2027-01-04T20:00:00+01:00'));
    const plan = await (await fetch('/api/v1/sites/demo-kupferlohe/schedule?date=2027-01-04')).json();
    const abends = plan.slots.slice(17 * 4, 22 * 4).filter((s: { socPct: number; batteryKw: number }) => s.socPct <= 30 && s.batteryKw === 0);
    expect(abends.length).toBeGreaterThan(0);
    for (const s of abends) expect([s.slotRole, s.slotFlags]).toEqual(['reserve_halten', ['reserve_peak']]);
  });
});
