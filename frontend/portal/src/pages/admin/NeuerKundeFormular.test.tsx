import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createTenant = vi.fn();
vi.mock('../../admin/adminApi', () => ({
  adminApi: { createTenant: (...a: unknown[]) => createTenant(...a) },
}));

const { NeuerKundeFormular } = await import('./NeuerKundeFormular');
const { MODULE } = await import('../../modulKatalog');

const NEU = { id: 't-neu', name: 'Werk A', segment: 'CI', plan: 'basic', betriebsart: null, betriebsartEffective: null, createdAt: '2027-01-12T09:00:00Z' };

/** Die Zusammenfassung unten; „Basis Industrie“ steht auch als Name der Wahlkarte. */
function paket(text: string) {
  return screen.getByText(text, { selector: '.vp-kunde-neu-paket' });
}

function haken(name: string): HTMLInputElement {
  return screen.getByRole('checkbox', { name: new RegExp(`^${name}`) });
}

beforeEach(() => {
  createTenant.mockReset().mockResolvedValue(NEU);
});

function formular(onAngelegt = vi.fn()) {
  render(<NeuerKundeFormular tenants={[]} onAbbrechen={vi.fn()} onAngelegt={onAngelegt} />);
  return onAngelegt;
}

/** Quelle: Auftrag VOE-156, Teil kunde-anlegen - zehn Module als Häkchen, Voraussetzungen grau, unfertige nicht wählbar. */
describe('NeuerKundeFormular', () => {
  it('fragt Name, Basis und zehn Module; Industrie ist vorgewählt', () => {
    formular();
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Basis Industrie/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Basis Zuhause/ })).not.toBeChecked();
    expect(screen.getAllByRole('checkbox')).toHaveLength(10);
    expect(paket('Basis Industrie')).toBeInTheDocument();
  });

  it('macht Energiemanagement und Lastspitzen grau, bis ihre Voraussetzung gewählt ist', () => {
    formular();
    expect(haken('Energiemanagement')).toBeDisabled();
    expect(screen.getByText('Braucht „Messstellen und Berichte“')).toBeInTheDocument();
    expect(haken('Lastspitzen')).toBeDisabled();
    expect(screen.getByText('Braucht „Speicher-Fahrplan“')).toBeInTheDocument();

    fireEvent.click(haken('Messstellen und Berichte'));
    expect(haken('Energiemanagement')).toBeEnabled();
    expect(haken('Lastspitzen')).toBeDisabled();
    fireEvent.click(haken('Speicher-Fahrplan'));
    expect(haken('Lastspitzen')).toBeEnabled();
  });

  it('lässt ein nicht fertiges Modul nicht wählen und sagt warum', () => {
    const strings = MODULE.find((m) => m.id === 'strings-anomalien')!;
    strings.fertig = false;
    try {
      formular();
      expect(haken('Strings und Anomalien')).toBeDisabled();
      expect(screen.getByText('Noch nicht fertig')).toBeInTheDocument();
    } finally {
      strings.fertig = true;
    }
  });

  it('zählt unten mit: „Basis Industrie + 2 Module“ und schickt Basis und Module mit', async () => {
    const onAngelegt = formular();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Werk A' } });
    expect(paket('Basis Industrie')).toBeInTheDocument();
    fireEvent.click(haken('Alarme'));
    expect(paket('Basis Industrie + 1 Modul')).toBeInTheDocument();
    fireEvent.click(haken('Messstellen und Berichte'));
    expect(paket('Basis Industrie + 2 Module')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(onAngelegt).toHaveBeenCalledWith(NEU));
    expect(createTenant.mock.calls[0][0]).toEqual({ name: 'Werk A', basis: 'basis-industrie', module: ['alarme', 'messstellen-berichte'] });
  });

  it('nimmt mit einem Modul auch die weg, die es braucht', () => {
    formular();
    fireEvent.click(haken('Messstellen und Berichte'));
    fireEvent.click(haken('Energiemanagement'));
    expect(paket('Basis Industrie + 2 Module')).toBeInTheDocument();
    fireEvent.click(haken('Messstellen und Berichte'));
    expect(haken('Energiemanagement')).not.toBeChecked();
    expect(paket('Basis Industrie')).toBeInTheDocument();
  });

  it('bietet Zuhause nur seine drei Module und nimmt dort ungültige Häkchen weg', () => {
    formular();
    fireEvent.click(haken('Alarme'));
    fireEvent.click(haken('Speicher-Fahrplan'));
    fireEvent.click(screen.getByRole('radio', { name: /Basis Zuhause/ }));
    expect(screen.getAllByRole('checkbox').map((c) => (c as HTMLInputElement).value))
      .toEqual(['speicher-fahrplan', 'weitere-geraete-regeln', 'individuell']);
    expect(haken('Speicher-Fahrplan')).toBeChecked();
    expect(paket('Basis Zuhause + 1 Modul')).toBeInTheDocument();
  });

  it('zeigt bei leerem Namen den Fehler, fokussiert das Feld und legt nichts an', () => {
    formular();
    fireEvent.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    expect(screen.getByText('Bitte gib einen Namen ein.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(createTenant).not.toHaveBeenCalled();
  });

  it('erklärt ein 409 des Servers statt „Name vergeben“', async () => {
    const { ApiError } = await import('../../api');
    createTenant.mockReset().mockRejectedValue(new ApiError(409, 'braucht'));
    formular();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Werk A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    expect(await screen.findByText(/Ein Modul lässt sich so nicht buchen/)).toBeInTheDocument();
  });
});
