import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { api } from '../apiVoll';
import { leistungBegrenzenApi } from '../leistungBegrenzenApi';
import { LIVE_POLL_MS } from '../pollCadence';
import {
  grenzeKoppelbild, grenzeNv, grenzeSteuerung, grenzeWerte, leistungsgrenzeBeispiel, type GrenzeLage,
} from '../test/leistungsgrenzeFixtures';
import { AnlagensteuerungKarte } from './AnlagensteuerungKarte';

/** „Leistung begrenzen“ an der Karte der Anlagensteuerung (Entscheid vom 14.12.2026): Regler, Technik, ältere Box. */
const jetzt = new Date('2026-12-14T12:10:00Z');
const glatt = (t: string | null | undefined) => (t ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

beforeEach(() => {
  vi.useFakeTimers({ now: jetzt, shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function zeige(lage: GrenzeLage) {
  vi.spyOn(api, 'anlagensteuerungKoppelbild').mockResolvedValue(grenzeKoppelbild(lage, jetzt));
  const lesen = vi.spyOn(leistungBegrenzenApi, 'lesen').mockResolvedValue(leistungsgrenzeBeispiel(lage, jetzt));
  const s = grenzeSteuerung();
  render(<AnlagensteuerungKarte steuerung={s} werte={grenzeWerte(lage, jetzt)} nv={grenzeNv()} now={jetzt} siteId="s-1" einheitHref={(n) => `#/te-${n}`} />);
  await screen.findByTestId('grenze-marke').catch(() => undefined);
  return { lesen, s };
}

describe('AnlagensteuerungKarte mit „Leistung begrenzen“', () => {
  it('ohne Grenze: ein Satz, eine Leistung, ein Knopf - die Einzelheiten liegen hinter „Technik“', async () => {
    await zeige('frei');
    expect(await screen.findByText('Der Motor läuft ohne Grenze.')).toBeInTheDocument();
    const motor = screen.getByTestId('erz-einheit');
    expect(glatt(motor.textContent)).toContain('MAN Gasmotor · läuftLeistung 80,5 kW');
    expect(motor.textContent).not.toMatch(/Soll|Ist /);
    expect(screen.getByTestId('erz-einheit-link')).toHaveAttribute('href', '#/te-1');
    expect(screen.getByRole('button', { name: 'Leistung begrenzen' })).toBeEnabled();
    expect(screen.queryByText('Was VoltPilot hier steuern darf')).not.toBeInTheDocument();

    const technik = screen.getByRole('button', { name: /Leistungsgrenze freigegeben.*Technik/ });
    expect(technik).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(technik);
    expect(technik).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('Was VoltPilot hier steuern darf')).toBeInTheDocument();
    expect(screen.getByText(/^Steuern dürfen diese Anlage der Netzbetreiber .* und VoltPilot\.$/)).toBeInTheDocument();
    expect(screen.getByTestId('betriebsgrenzen')).toBeInTheDocument();
    fireEvent.click(technik);
    expect(screen.queryByText('Was VoltPilot hier steuern darf')).not.toBeInTheDocument();
  });

  it('„folgt“ erst, wenn der Motor gemessen unter der Grenze liegt', async () => {
    await zeige('faehrt');
    expect(await screen.findByText(/^Von Hand auf 60.kW begrenzt\.$/)).toBeInTheDocument();
    expect(within(screen.getByTestId('erz-einheit')).queryByText('folgt')).not.toBeInTheDocument();
    expect(screen.getByText('Motor fährt herunter')).toBeInTheDocument();
  });

  it('die Sperre erscheint und verschwindet mit dem nächsten Takt, ohne Neuladen', async () => {
    const { lesen } = await zeige('frei');
    expect(await screen.findByRole('button', { name: 'Leistung begrenzen' })).toBeEnabled();
    lesen.mockResolvedValue(leistungsgrenzeBeispiel('gesperrt', jetzt));
    await act(() => vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 50));
    expect(screen.getByRole('button', { name: 'Leistung begrenzen' })).toBeDisabled();
    expect(screen.getByText('Gesperrt. Von Hand drosseln geht wieder, sobald er freigibt.')).toBeInTheDocument();
    lesen.mockResolvedValue(leistungsgrenzeBeispiel('frei', jetzt));
    await act(() => vi.advanceTimersByTimeAsync(LIVE_POLL_MS + 50));
    expect(screen.getByRole('button', { name: 'Leistung begrenzen' })).toBeEnabled();
  });

  it('„fährt hoch“, solange die Leistung von Messung zu Messung steigt', async () => {
    vi.spyOn(api, 'anlagensteuerungKoppelbild').mockResolvedValue(grenzeKoppelbild('frei', jetzt));
    vi.spyOn(leistungBegrenzenApi, 'lesen').mockResolvedValue(leistungsgrenzeBeispiel('frei', jetzt));
    const spaeter = new Date(jetzt.getTime() + 10_000);
    const danach = new Date(jetzt.getTime() + 20_000);
    const karte = (lage: GrenzeLage, d: Date) => (
      <AnlagensteuerungKarte steuerung={grenzeSteuerung()} werte={grenzeWerte(lage, d)} nv={grenzeNv()} now={d} siteId="s-1" />
    );
    const { rerender } = render(karte('faehrt', jetzt));
    const motor = await screen.findByTestId('erz-einheit');
    await screen.findByRole('button', { name: 'Leistung begrenzen' });
    expect(motor.textContent).not.toContain('fährt hoch');
    rerender(karte('frei', spaeter));
    expect(screen.getByTestId('erz-einheit').textContent).toContain('MAN Gasmotor · fährt hoch');
    rerender(karte('frei', danach));
    expect(screen.getByTestId('erz-einheit').textContent).toContain('MAN Gasmotor · läuft');
  });

  it('noch nicht freigegeben: der Knopf führt in den vorhandenen Dialog für Schalt-Test und Freigabe', async () => {
    await zeige('schalt-test');
    const knopf = await screen.findByRole('button', { name: 'Schalt-Test und Freigabe' });
    expect(screen.queryByRole('button', { name: 'Leistung begrenzen' })).not.toBeInTheDocument();
    fireEvent.click(knopf);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('ohne Mindestlast: der Knopf klappt die Technik auf und setzt die Eingabe ins Feld', async () => {
    await zeige('mindestlast');
    fireEvent.click(await screen.findByRole('button', { name: 'Mindestlast eintragen' }));
    expect(screen.getByRole('button', { name: /Technik/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Mindestlast in kW')).toHaveFocus();
  });

  it('mehrere Einheiten: die Grenze gilt für alle zusammen, je Einheit bleiben Soll und Ist', async () => {
    vi.spyOn(api, 'anlagensteuerungKoppelbild').mockResolvedValue(grenzeKoppelbild('folgt', jetzt));
    vi.spyOn(leistungBegrenzenApi, 'lesen').mockResolvedValue(leistungsgrenzeBeispiel('folgt', jetzt));
    const s = grenzeSteuerung();
    const zwei = { ...s, einheiten: [...s.einheiten, { ...s.einheiten[0], te_nr: 2, bezeichnung: 'Zweiter Motor' }] };
    render(<AnlagensteuerungKarte steuerung={zwei} werte={grenzeWerte('folgt', jetzt)} nv={grenzeNv()} now={jetzt} siteId="s-1" />);
    expect(await screen.findByText(/^Von Hand auf 60.kW begrenzt\.$/)).toBeInTheDocument();
    const [m1, m2] = screen.getAllByTestId('erz-einheit');
    expect(m1.textContent).toContain('Soll');
    expect(m2.textContent).toContain('Zweiter Motor');
  });

  it.each([
    ['die Box kann es noch nicht', 'box_kann_nicht'],
    ['die Steuerung bietet keine Leistungsgrenze an', 'kein_angebot'],
  ] as const)('%s: kein Knopf, die Karte bleibt wie zuvor', async (_was, grund) => {
    vi.spyOn(api, 'anlagensteuerungKoppelbild').mockResolvedValue(grenzeKoppelbild('frei', jetzt));
    const lesen = vi.spyOn(leistungBegrenzenApi, 'lesen')
      .mockResolvedValue({ ...leistungsgrenzeBeispiel('schalt-test', jetzt), grund });
    render(<AnlagensteuerungKarte steuerung={grenzeSteuerung()} werte={grenzeWerte('frei', jetzt)} nv={grenzeNv()} now={jetzt} siteId="s-1" />);
    expect(await screen.findByText('Was VoltPilot hier steuern darf')).toBeInTheDocument();
    expect(lesen).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Leistung begrenzen' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Technik/ })).not.toBeInTheDocument();
  });

  it('ein älteres Backend ohne die Route: die Karte bleibt wie zuvor', async () => {
    vi.spyOn(api, 'anlagensteuerungKoppelbild').mockResolvedValue(grenzeKoppelbild('frei', jetzt));
    vi.spyOn(leistungBegrenzenApi, 'lesen').mockRejectedValue(new ApiError(404, 'Nicht gefunden.'));
    render(<AnlagensteuerungKarte steuerung={grenzeSteuerung()} werte={grenzeWerte('frei', jetzt)} nv={grenzeNv()} now={jetzt} siteId="s-1" />);
    expect(await screen.findByText('Was VoltPilot hier steuern darf')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leistung begrenzen' })).not.toBeInTheDocument();
  });
});
