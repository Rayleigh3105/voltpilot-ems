import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api';
import type { FernNeustartStand } from '../../fernNeustart';

const geraeteFernNeustart = vi.fn();
const geraeteFernNeustartAusloesen = vi.fn();

vi.mock('../../admin/adminApi', () => ({
  adminApi: {
    geraeteFernNeustart: (ref: string) => geraeteFernNeustart(ref),
    geraeteFernNeustartAusloesen: (ref: string, stufe: string) => geraeteFernNeustartAusloesen(ref, stufe),
  },
}));

const { FernNeustartKarte } = await import('./FernNeustartKarte');

const REF = 'edge-7k3m-q9x2';

function stand(teil: Partial<FernNeustartStand> = {}): FernNeustartStand {
  return {
    edgeRef: REF,
    boxName: 'Keller Werk 2',
    unterstuetzt: true,
    herzschlagAm: '2026-12-08T10:00:00Z',
    stufen: [
      { stufe: 'programm', moeglich: true, code: null, text: null, wiederAb: null },
      { stufe: 'tunnel', moeglich: true, code: null, text: null, wiederAb: null },
      { stufe: 'box', moeglich: true, code: null, text: null, wiederAb: null },
    ],
    verlauf: [],
    stand: '2026-12-08T10:00:30Z',
    ...teil,
  };
}

beforeEach(() => {
  geraeteFernNeustart.mockReset();
  geraeteFernNeustartAusloesen.mockReset();
});

describe('FernNeustartKarte', () => {
  it('zeigt die drei festen Stufen und sendet erst nach dem Dialog, der Box und Stufe nennt', async () => {
    geraeteFernNeustart.mockResolvedValue(stand());
    geraeteFernNeustartAusloesen.mockResolvedValue({});
    render(<FernNeustartKarte boxRef={REF} />);

    const knopf = await screen.findByTestId('fern-neustart-box');
    expect(screen.getByTestId('fern-neustart-programm')).toHaveTextContent('Programm neu starten');
    expect(screen.getByTestId('fern-neustart-tunnel')).toHaveTextContent('Tunnel neu aufbauen');
    expect(screen.queryByRole('textbox')).toBeNull(); // kein freies Befehlsfeld

    fireEvent.click(knopf);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Keller Werk 2 (edge-7k3m-q9x2)');
    expect(dialog).toHaveTextContent('Box neu starten');
    expect(within(dialog).getByTestId('confirm-consequences')).toHaveTextContent('Höchstens ein Box-Neustart je 15 Minuten.');
    expect(geraeteFernNeustartAusloesen).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Box jetzt neu starten' }));
    await waitFor(() => expect(geraeteFernNeustartAusloesen).toHaveBeenCalledWith(REF, 'box'));
    await waitFor(() => expect(geraeteFernNeustart).toHaveBeenCalledTimes(2));
  });

  it('Abbrechen sendet nichts', async () => {
    geraeteFernNeustart.mockResolvedValue(stand());
    render(<FernNeustartKarte boxRef={REF} />);
    fireEvent.click(await screen.findByTestId('fern-neustart-tunnel'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(geraeteFernNeustartAusloesen).not.toHaveBeenCalled();
  });

  it('sperrt eine Stufe mit Grund und nennt einen gemeinsamen Grund nur einmal', async () => {
    geraeteFernNeustart.mockResolvedValueOnce(stand({
      stufen: [
        { stufe: 'programm', moeglich: true, code: null, text: null, wiederAb: null },
        { stufe: 'tunnel', moeglich: true, code: null, text: null, wiederAb: null },
        { stufe: 'box', moeglich: false, code: 'zu_oft', text: 'Diese Stufe ging an diese Box vor weniger als 15 Minuten.',
          wiederAb: '2026-12-08T10:15:00Z' },
      ],
    }));
    const { unmount } = render(<FernNeustartKarte boxRef={REF} />);
    expect(await screen.findByTestId('fern-neustart-box')).toBeDisabled();
    expect(screen.getByText(/vor weniger als 15 Minuten\. Wieder ab \d\d:\d\d Uhr\./)).toBeInTheDocument();
    expect(screen.getByTestId('fern-neustart-programm')).not.toBeDisabled();
    unmount();

    const offline = { moeglich: false, code: 'box_offline', text: 'Die Box hat sich seit mehr als 5 Minuten nicht gemeldet.', wiederAb: null };
    geraeteFernNeustart.mockResolvedValueOnce(stand({
      stufen: [{ stufe: 'programm', ...offline }, { stufe: 'tunnel', ...offline }, { stufe: 'box', ...offline }],
    }));
    render(<FernNeustartKarte boxRef={REF} />);
    expect(await screen.findByTestId('fern-neustart-grund')).toHaveTextContent('seit mehr als 5 Minuten');
    expect(screen.getAllByText(/seit mehr als 5 Minuten/)).toHaveLength(1);
    for (const s of ['programm', 'tunnel', 'box']) expect(screen.getByTestId(`fern-neustart-${s}`)).toBeDisabled();
  });

  it('zeigt die letzten Aufträge mit dem, was die Box quittiert hat', async () => {
    geraeteFernNeustart.mockResolvedValue(stand({
      verlauf: [
        { id: '1', stufe: 'tunnel', zustand: 'fehlgeschlagen', grund: 'befehl_fehlgeschlagen', akteurName: 'admin',
          ausgeloestAm: '2026-12-08T09:40:00Z', angenommenAm: '2026-12-08T09:40:02Z', beendetAm: '2026-12-08T09:40:30Z', laeuftSeit: null },
        { id: '2', stufe: 'box', zustand: 'ausgefuehrt', grund: null, akteurName: 'admin',
          ausgeloestAm: '2026-12-08T09:00:00Z', angenommenAm: '2026-12-08T09:00:02Z', beendetAm: '2026-12-08T09:02:00Z', laeuftSeit: '2026-12-08T09:00:40Z' },
      ],
    }));
    render(<FernNeustartKarte boxRef={REF} />);
    const liste = await screen.findByTestId('fern-neustart-verlauf');
    expect(liste).toHaveTextContent('Fehlgeschlagen');
    expect(liste).toHaveTextContent('Der Befehl auf der Box ist fehlgeschlagen.');
    expect(liste).toHaveTextContent('Ausgeführt');
    expect(liste).toHaveTextContent('von admin');
  });

  it('nennt eine Ablehnung der Route und lädt neu', async () => {
    geraeteFernNeustart.mockResolvedValue(stand());
    geraeteFernNeustartAusloesen.mockRejectedValue(new ApiError(409, 'Ein Neustart dieser Box läuft noch.', { code: 'laeuft_schon' }));
    render(<FernNeustartKarte boxRef={REF} />);
    fireEvent.click(await screen.findByTestId('fern-neustart-programm'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Programm neu starten' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ein Neustart dieser Box läuft noch.');
  });

  it('zeigt für eine nie verbundene Box nichts', async () => {
    geraeteFernNeustart.mockRejectedValue(new ApiError(404, 'Keine verbundene Box.'));
    const { container } = render(<FernNeustartKarte boxRef={REF} />);
    await waitFor(() => expect(geraeteFernNeustart).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
