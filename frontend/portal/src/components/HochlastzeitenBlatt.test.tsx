import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pruefung } from '../hochlastzeiten';
import { HochlastzeitenBlatt } from './HochlastzeitenBlatt';

const rolle = vi.hoisted(() => ({ plattform: false }));
vi.mock('../auth', async (echt) => ({ ...(await echt<object>()), isPlatformAdmin: () => rolle.plattform }));
vi.mock('../anliegen', async (echt) => ({
  ...(await echt<object>()), anliegenApi: { offene: async () => [], melden: async () => [] },
}));

afterEach(() => {
  cleanup();
  rolle.plattform = false;
});

// Quelle: Auftrag. Kunden sehen kW, nie Euro, und kein Wort über Steuern oder Steuerung, nur „Mit VoltPilot
// besprechen“; Euro sieht nur VoltPilot, als Rechnung gekennzeichnet. Zahlen aus dem Entwurfsbild; die Rechnung
// ist 100 kW × 120 €/kW.
const KNAPP: Pruefung = {
  zutreffend: true, zustand: 'knapp_verfehlt', fehlt: null, netzbetreiber: 'Netz Ellerbrück', netzebene: 'ms_ns',
  hochlastJahr: 2027, messJahr: 2026, jahresspitzeKw: 244.596, hochlastspitzeKw: 159.331, abstandKw: 85.265,
  noetigKw: 100, prozent: 30, hoechstensKw: 144.596, fehlenKw: 14.735,
  messwerte: { fehlendeTage: 3, fehlendeJahreszeiten: [] },
  hochlastzeiten: {
    netzebene: 'ms_ns', jahr: 2027, zeiten: [{ jahreszeit: 'winter', von: '17:30', bis: '20:00' }],
    quelleUrl: 'https://netz.example/hochlast.pdf', veroeffentlichtAm: '2026-10-27', geprueftAm: '2026-11-05',
  },
  voltpilot: null,
};

const blatt = (p: Pruefung) =>
  render(<HochlastzeitenBlatt siteId="a1" anlage="Werk Kupferlohe" pruefung={p} onClose={() => {}} />);

describe('HochlastzeitenBlatt', () => {
  it('zeigt dem Kunden das Ergebnis in kW, die Lücke und die eine Handlung', async () => {
    blatt(KNAPP);
    const text = screen.getByRole('dialog').textContent!;

    expect(text).toContain('Es fehlen 15 kW');
    expect(text).toContain('245 kW');
    expect(text).toContain('höchstens 145 kW');
    expect(text).toContain('2026 fehlen an 3 Tagen alle Messwerte.');
    expect(text).toContain('bis 30.09.');
    expect(text).not.toMatch(/€|Euro|Steuer/);
    expect(await screen.findByRole('button', { name: 'Mit VoltPilot besprechen' })).toBeTruthy();
  });

  it('zeigt VoltPilot die gekennzeichnete Rechnung', () => {
    rolle.plattform = true;
    blatt({ ...KNAPP, voltpilot: { abstandKw: 100, leistungspreisEurKw: 120, eurImJahr: 12000 } });

    const text = screen.getByRole('dialog').textContent!;
    expect(text).toContain('Rechnung, nur für VoltPilot');
    expect(text).toContain('12.000 € im Jahr');
  });
});
