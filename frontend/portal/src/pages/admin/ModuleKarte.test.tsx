import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const modulBuchen = vi.fn();
const modulKuendigen = vi.fn();
vi.mock('../../admin/adminApi', () => ({
  adminApi: {
    modulBuchen: (...a: unknown[]) => modulBuchen(...a),
    modulKuendigen: (...a: unknown[]) => modulKuendigen(...a),
  },
}));

const { ModuleKarte, moduleZahl } = await import('./ModuleKarte');
const { ApiError } = await import('../../api');

const HEUTE = '2027-01-12';
const STAND = {
  basis: 'basis-industrie' as const,
  heute: HEUTE,
  buchungen: [
    { id: 'b1', modul: 'strings-anomalien', gebuchtAb: '2027-01-04', endetAm: null, gebuchtVon: 'Lena Voss', angelegtAt: '2027-01-04T08:00:00Z' },
    { id: 'b2', modul: 'alarme', gebuchtAb: '2027-01-04', endetAm: '2027-01-31', gebuchtVon: 'Lena Voss', angelegtAt: '2027-01-04T08:00:00Z' },
    { id: 'b3', modul: 'ladepark', gebuchtAb: '2026-06-01', endetAm: '2026-12-31', gebuchtVon: 'Alex Beispiel', angelegtAt: '2026-06-01T08:00:00Z' },
  ],
  buchbar: ['messstellen-berichte', 'speicher-fahrplan'],
};

beforeEach(() => {
  modulBuchen.mockReset();
  modulKuendigen.mockReset();
});

function karte(stand: typeof STAND | null | 'fehler' = STAND, extra: Partial<{ schreibbar: boolean }> = {}) {
  const onStand = vi.fn();
  render(<ModuleKarte tenantId="t-1" tenantName="Werk A" seit="2026-11-03" stand={stand} onStand={onStand}
    schreibbar={extra.schreibbar ?? true} onNeuLaden={vi.fn()} />);
  return onStand;
}

/** Quelle: Auftrag VOE-156, Teil kunde-anlegen - Karte „Paket und Module“ der Kundenakte. */
describe('ModuleKarte', () => {
  it('zeigt Basis, gebucht seit wann und von wem, gekündigt mit Enddatum, und beendete als Verlauf', () => {
    karte();
    expect(screen.getByRole('heading', { name: 'Paket und Module' })).toBeInTheDocument();
    expect(screen.getByText('Basis Industrie')).toBeInTheDocument();
    expect(screen.getByText('seit 03.11.2026')).toBeInTheDocument();
    const strings = document.querySelector('[data-modul="strings-anomalien"]') as HTMLElement;
    expect(strings).toHaveTextContent('seit 04.01.2027, gebucht von Lena Voss');
    expect(within(strings).getByText('gebucht')).toBeInTheDocument();
    const alarme = document.querySelector('[data-modul="alarme"]') as HTMLElement;
    expect(alarme).toHaveTextContent('endet am 31.01.2027');
    expect(within(alarme).getByText('gekündigt')).toBeInTheDocument();
    const ladepark = document.querySelector('[data-modul="ladepark"]') as HTMLElement;
    expect(ladepark).toHaveTextContent('01.06.2026 bis 31.12.2026, gebucht von Alex Beispiel');
    expect(within(ladepark).getByText('beendet')).toBeInTheDocument();
    expect(within(ladepark).queryByRole('button')).toBeNull();
  });

  it('zählt Module wie die Kopfzeile: laufende, auch gekündigte bis zu ihrem Enddatum, nicht beendete', () => {
    expect(moduleZahl(STAND)).toBe(2);
  });

  it('bucht ein Modul aus der Liste des Servers und gibt den neuen Stand weiter', async () => {
    const neu = { ...STAND, buchbar: ['speicher-fahrplan'] };
    modulBuchen.mockResolvedValue(neu);
    const onStand = karte();
    fireEvent.click(screen.getByRole('button', { name: 'Modul buchen' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('radio')).toHaveLength(2);
    expect(within(dialog).getByRole('button', { name: 'Buchen' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('radio', { name: /Messstellen und Berichte/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Buchen' }));
    await waitFor(() => expect(onStand).toHaveBeenCalledWith(neu));
    expect(modulBuchen).toHaveBeenCalledWith('t-1', 'messstellen-berichte');
  });

  it('sagt, wenn nichts mehr zu buchen ist, statt einen leeren Dialog zu zeigen', () => {
    karte({ ...STAND, buchbar: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Modul buchen' }));
    expect(screen.getByText(/Es gibt nichts mehr zu buchen/)).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Buchen' })).toBeDisabled();
  });

  it('kündigt zu einem Tag: Vorgabe ist das Monatsende, der letzte Tag geht an den Server', async () => {
    modulKuendigen.mockResolvedValue(STAND);
    const onStand = karte();
    fireEvent.click(screen.getByRole('button', { name: 'Strings und Anomalien kündigen' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zum 31.01.2027 kündigen' }));
    await waitFor(() => expect(onStand).toHaveBeenCalledWith(STAND));
    expect(modulKuendigen).toHaveBeenCalledWith('t-1', 'strings-anomalien', '2027-01-31');
  });

  it('erklärt, wenn ein anderes Modul das zu kündigende noch braucht (409)', async () => {
    modulKuendigen.mockRejectedValue(new ApiError(409, 'x'));
    karte();
    fireEvent.click(screen.getByRole('button', { name: 'Strings und Anomalien kündigen' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zum 31.01.2027 kündigen' }));
    expect(await screen.findByText(/Ein anderes gebuchtes Modul braucht dieses/)).toBeInTheDocument();
  });

  it('ändert bei einem gekündigten Modul das Enddatum, ohne es wieder zu „gebucht“ zu machen', () => {
    karte();
    fireEvent.click(screen.getByRole('button', { name: 'Alarme Enddatum ändern' }));
    expect(screen.getByRole('button', { name: 'Zum 31.01.2027 kündigen' })).toBeInTheDocument();
  });

  it('bei beendetem Vertrag bucht und kündigt niemand mehr', () => {
    karte(STAND, { schreibbar: false });
    expect(screen.queryByRole('button', { name: 'Modul buchen' })).toBeNull();
    expect(screen.queryByRole('button', { name: /kündigen/ })).toBeNull();
  });

  it('zeigt einen Ladefehler mit „Erneut laden“ statt einer leeren Karte', () => {
    karte('fehler');
    expect(screen.getByRole('button', { name: 'Erneut laden' })).toBeInTheDocument();
  });
});
