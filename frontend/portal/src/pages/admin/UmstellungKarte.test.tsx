/**
 * Intent: Die Karte „Umstellung auf Pakete“ listet jeden heutigen Kunden mit Basis, Nutzung, dem, was ohne Buchung
 * aufhört, und dem Stand; Entscheiden öffnet die Buchung; Starten gilt erst, wenn jeder entschieden ist, fragt
 * einmal mit der Liste nach und lässt sich zurücknehmen.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const modulUmstellung = vi.fn();
const umstellungStarten = vi.fn();
const umstellungZuruecknehmen = vi.fn();
const umstellungBasisGenuegt = vi.fn();
const modulBuchen = vi.fn();

vi.mock('../../admin/adminApi', () => ({
  adminApi: {
    modulUmstellung: (...a: unknown[]) => modulUmstellung(...a),
    umstellungStarten: (...a: unknown[]) => umstellungStarten(...a),
    umstellungZuruecknehmen: (...a: unknown[]) => umstellungZuruecknehmen(...a),
    umstellungBasisGenuegt: (...a: unknown[]) => umstellungBasisGenuegt(...a),
    modulBuchen: (...a: unknown[]) => modulBuchen(...a),
  },
}));

const { UmstellungKarte } = await import('./UmstellungKarte');

const BERGER = {
  tenantId: 't-berger', name: 'Familie Berger', basis: 'basis-zuhause',
  nutzung: [{ kennung: 'speicher', modul: 'speicher-fahrplan' }], ohneBuchung: [],
  gebuchteModule: ['speicher-fahrplan'], buchbar: [], stand: 'gebucht',
};
const DEMIR = {
  tenantId: 't-demir', name: 'Familie Demir', basis: 'basis-zuhause', nutzung: [], ohneBuchung: [],
  gebuchteModule: [], buchbar: ['speicher-fahrplan'], stand: 'basis-genuegt',
};
const KUNSTSTOFF = {
  tenantId: 't-kunststoff', name: 'Beispiel Kunststoff GmbH', basis: 'basis-industrie',
  nutzung: [{ kennung: 'ueberwachungen', modul: 'alarme' }, { kennung: 'ladepunkte', modul: 'ladepark' }],
  ohneBuchung: ['ueberwachungen', 'ladepunkte'], gebuchteModule: [], buchbar: ['alarme', 'ladepark'], stand: 'entscheiden',
};

function uebersicht(kunden: unknown[], extra: Record<string, unknown> = {}) {
  const entschieden = (kunden as { stand: string }[]).filter((k) => k.stand !== 'entscheiden').length;
  return {
    durchsetzung: false, umgebung: false, boxenNeuSenden: false, gestartetAm: null, gestartetVon: null,
    zurueckgenommenAm: null, zurueckgenommenVon: null, entschieden, gesamt: kunden.length,
    startbar: entschieden === kunden.length, startSperre: null, kunden, ...extra,
  };
}

beforeEach(() => {
  for (const f of [modulUmstellung, umstellungStarten, umstellungZuruecknehmen, umstellungBasisGenuegt, modulBuchen]) f.mockReset();
});

describe('UmstellungKarte', () => {
  it('listet jeden Kunden mit Nutzung, Ende ohne Buchung und Stand; Starten bleibt gesperrt', async () => {
    modulUmstellung.mockResolvedValue(uebersicht([BERGER, DEMIR, KUNSTSTOFF]));
    render(<UmstellungKarte />);
    expect(await screen.findByText('2 von 3 Kunden entschieden. Bis zum Start ändert sich für niemanden etwas.')).toBeTruthy();
    const berger = screen.getByText('Familie Berger').closest('[role=row]') as HTMLElement;
    expect(within(berger).getByText('Zuhause')).toBeTruthy();
    expect(within(berger).getByText('Speicher-Fahrplan')).toBeTruthy();
    expect(within(berger).getByText('ändert sich nichts')).toBeTruthy();
    expect(within(berger).getByText('gebucht')).toBeTruthy();
    const demir = screen.getByText('Familie Demir').closest('[role=row]') as HTMLElement;
    expect(within(demir).getByText('nur Basis')).toBeTruthy();
    expect(within(demir).getByText('Basis genügt')).toBeTruthy();
    const kunststoff = screen.getByText('Beispiel Kunststoff GmbH').closest('[role=row]') as HTMLElement;
    expect(within(kunststoff).getByText('Alarme, Ladepark')).toBeTruthy();
    expect(within(kunststoff).getByText('Eigene Alarme enden, Laden ohne Plan, Grenze bleibt')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Umstellung starten' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Entscheiden bucht ein offenes Modul und lädt den Stand neu', async () => {
    modulUmstellung.mockResolvedValueOnce(uebersicht([KUNSTSTOFF]));
    modulBuchen.mockResolvedValue({});
    modulUmstellung.mockResolvedValueOnce(uebersicht([{ ...KUNSTSTOFF, ohneBuchung: ['ladepunkte'], gebuchteModule: ['alarme'] }]));
    render(<UmstellungKarte />);
    fireEvent.click(await screen.findByRole('button', { name: 'Entscheiden: Beispiel Kunststoff GmbH' }));
    fireEvent.click(screen.getByRole('button', { name: 'Alarme buchen' }));
    await waitFor(() => expect(modulBuchen).toHaveBeenCalledWith('t-kunststoff', 'alarme'));
    await waitFor(() => expect(modulUmstellung).toHaveBeenCalledTimes(2));
  });

  /** Quelle: Prüfung von VOE-168 (F16) - Lastspitzen braucht Speicher-Fahrplan und ist für Industrie buchbar, sobald der gebucht ist. */
  it('sagt bei einem Modul, dem nur ein anderes fehlt, was zuerst zu buchen ist', async () => {
    const spitzen = {
      ...KUNSTSTOFF, nutzung: [{ kennung: 'lastspitzen', modul: 'lastspitzen' }], ohneBuchung: ['lastspitzen'],
      buchbar: ['speicher-fahrplan'],
    };
    modulUmstellung.mockResolvedValue(uebersicht([spitzen]));
    render(<UmstellungKarte />);
    fireEvent.click(await screen.findByRole('button', { name: 'Entscheiden: Beispiel Kunststoff GmbH' }));
    expect(screen.getByText('buchbar nach Speicher-Fahrplan')).toBeTruthy();
    expect(screen.queryByText('für diese Basis nicht buchbar')).toBeNull();
  });

  it('Basis genügt nimmt das Ende hin', async () => {
    modulUmstellung.mockResolvedValue(uebersicht([KUNSTSTOFF]));
    umstellungBasisGenuegt.mockResolvedValue(uebersicht([{ ...KUNSTSTOFF, stand: 'basis-genuegt' }]));
    render(<UmstellungKarte />);
    fireEvent.click(await screen.findByRole('button', { name: 'Entscheiden: Beispiel Kunststoff GmbH' }));
    fireEvent.click(screen.getByRole('button', { name: 'Basis genügt, ohne Buchung' }));
    await waitFor(() => expect(umstellungBasisGenuegt).toHaveBeenCalledWith('t-kunststoff'));
    expect(await screen.findByText('Basis genügt')).toBeTruthy();
  });

  it('Starten fragt einmal mit der Liste dessen, was aufhört, und startet erst nach der Bestätigung', async () => {
    const entschiedener = { ...KUNSTSTOFF, stand: 'basis-genuegt' };
    modulUmstellung.mockResolvedValue(uebersicht([BERGER, entschiedener]));
    umstellungStarten.mockResolvedValue(uebersicht([BERGER, entschiedener], { durchsetzung: true, gestartetAm: '2026-12-23T08:00:00Z' }));
    render(<UmstellungKarte />);
    fireEvent.click(await screen.findByRole('button', { name: 'Umstellung starten' }));
    expect(umstellungStarten).not.toHaveBeenCalled();
    const frage = screen.getByRole('dialog');
    expect(within(frage).getByText(/Beispiel Kunststoff GmbH/)).toBeTruthy();
    expect(within(frage).queryByText(/Familie Berger/)).toBeNull();
    fireEvent.click(within(frage).getByRole('button', { name: 'Umstellung starten' }));
    await waitFor(() => expect(umstellungStarten).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Läuft seit 23.12.2026. Es gilt, was gebucht ist.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zurücknehmen' })).toBeTruthy();
  });

  it('Zurücknehmen fragt nach und ruft den Server; bei fester Umgebung ist es gesperrt', async () => {
    modulUmstellung.mockResolvedValue(uebersicht([BERGER], { durchsetzung: true }));
    umstellungZuruecknehmen.mockResolvedValue(uebersicht([BERGER], { boxenNeuSenden: true }));
    const { unmount } = render(<UmstellungKarte />);
    fireEvent.click(await screen.findByRole('button', { name: 'Zurücknehmen' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurücknehmen' }));
    await waitFor(() => expect(umstellungZuruecknehmen).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'Umstellung starten' })).toBeTruthy();
    unmount();

    modulUmstellung.mockResolvedValue(uebersicht([BERGER], { durchsetzung: true, umgebung: true }));
    render(<UmstellungKarte />);
    expect(((await screen.findByRole('button', { name: 'Zurücknehmen' })) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sagt, warum Start gesperrt ist, obwohl jeder entschieden ist', async () => {
    modulUmstellung.mockResolvedValue(uebersicht([BERGER], {
      startbar: false, startSperre: 'Die Einspeisegrenze erreicht die Box noch nur über den Plan des Speicher-Fahrplans.',
    }));
    render(<UmstellungKarte />);
    expect(await screen.findByText(/Einspeisegrenze erreicht die Box/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Umstellung starten' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('behauptet bei einer Umgebung, die die Pakete schon erzwingt, nicht, dass sich nichts ändert', async () => {
    modulUmstellung.mockResolvedValue(uebersicht([BERGER], { umgebung: true, startbar: false }));
    render(<UmstellungKarte />);
    expect(await screen.findByText('Es gilt schon, was gebucht ist: Die Umgebung erzwingt die Pakete.')).toBeTruthy();
    expect(screen.queryByText(/ändert sich für niemanden etwas/)).toBeNull();
    expect(screen.getByText(/Zurücknehmen geht nur dort/)).toBeTruthy();
  });

  it('zeigt einen Ladefehler ehrlich mit „Erneut laden“', async () => {
    modulUmstellung.mockRejectedValueOnce(new Error('aus'));
    modulUmstellung.mockResolvedValueOnce(uebersicht([BERGER]));
    render(<UmstellungKarte />);
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut laden' }));
    expect(await screen.findByText('Familie Berger')).toBeTruthy();
  });
});
