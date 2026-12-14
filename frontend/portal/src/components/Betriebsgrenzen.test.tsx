import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeistungsRegler } from '../leistungBegrenzenApi';
import { Betriebsgrenzen, mindestlastLesen } from './Betriebsgrenzen';

const { api } = vi.hoisted(() => ({ api: { betriebsgrenzen: vi.fn() } }));
vi.mock('../leistungBegrenzenApi', () => ({ leistungBegrenzenApi: api }));
vi.mock('../rollen', async (echt) => ({
  ...(await echt<typeof import('../rollen')>()),
  useRollen: () => ({ selbst: { standorte: [] }, standort: null, darf: () => true, grund: '' }),
}));

const REGLER: LeistungsRegler = {
  voll_kw: 100, unten_kw: 0, aus_erlaubt: false, motor: true, mindestlast_kw: null, abstellen_bestaetigt: false,
};
beforeEach(() => vi.clearAllMocks());

describe('Mindestlast und Abstellen', () => {
  it('liest nur Zahlen über 0 und unter der vollen Leistung', () => {
    expect(['40', '40,5', '40.5', '', ' 7 '].map((t) => mindestlastLesen(t, 100))).toEqual([40, 40.5, 40.5, null, 7]);
    expect(['0', '100', 'abc', '-5', '40,55'].map((t) => mindestlastLesen(t, 100))).toEqual(Array(5).fill(undefined));
  });

  it('trägt die Mindestlast ein, ohne das Abstellen zu bestätigen', async () => {
    const setze = vi.fn();
    const neu = { moeglich: true };
    api.betriebsgrenzen.mockResolvedValue(neu);
    render(<Betriebsgrenzen geraetId="g" regler={REGLER} setze={setze} />);
    expect(screen.getByText('nicht eingetragen')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mindestlast eintragen' }));
    fireEvent.change(screen.getByLabelText('Mindestlast in kW'), { target: { value: '140' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(screen.getByRole('alert')).toHaveTextContent('zwischen 0 und 100');
    fireEvent.change(screen.getByLabelText('Mindestlast in kW'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(setze).toHaveBeenCalledWith(neu));
    expect(api.betriebsgrenzen).toHaveBeenCalledWith('g', { mindestlast_kw: 40, abstellen_bestaetigt: false });
  });
});
