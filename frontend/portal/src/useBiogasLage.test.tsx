import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useBiogasLage } from './useBiogasLage';
import { biogasLageApi, type BiogasLage } from './biogasLageApi';
import { biogasBefundApi, type BiogasBefund } from './biogasBefundApi';
import { LIVE_POLL_MS } from './pollCadence';
import { PaketAnbieter } from './paketKontext';
import { createElement, type ReactNode } from 'react';

/**
 * Die Biogas-Werte frieren nicht ein (VOE-293 Teil biogas-portal): im Takt der Messwerte neu abrufen, und scheitert der
 * Abruf mehrmals hintereinander, verschwinden die Zahlen, statt als aktuell stehenzubleiben.
 */
const lage = (methan: number): BiogasLage => ({
  geraetId: 'g1', vorhanden: true, stand: 'aktuell', gemessenAm: '2026-12-23T12:00:00Z', h2sGrenzePpm: null,
  gas: { methan: { wert: methan, gemessenAm: '2026-12-23T12:00:00Z', aktuell: true } } as BiogasLage['gas'],
  behaelter: [], antriebe: [], motoren: [],
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('useBiogasLage', () => {
  it('holt die Lage im Takt der Messwerte neu', async () => {
    const abruf = vi.spyOn(biogasLageApi, 'lage').mockResolvedValueOnce(lage(52)).mockResolvedValue(lage(54));
    vi.spyOn(biogasBefundApi, 'befunde').mockResolvedValue({ befunde: [] });
    const { result } = renderHook(() => useBiogasLage('s1'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current?.lage?.gas?.methan.wert).toBe(52);
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_POLL_MS); });
    expect(abruf).toHaveBeenCalledTimes(2);
    expect(result.current?.lage?.gas?.methan.wert).toBe(54);
  });

  it('zeigt nach drei gescheiterten Abrufen in Folge keine Zahlen mehr', async () => {
    vi.spyOn(biogasLageApi, 'lage').mockResolvedValueOnce(lage(52)).mockRejectedValue(new Error('offline'));
    vi.spyOn(biogasBefundApi, 'befunde').mockResolvedValue({ befunde: [] });
    const { result } = renderHook(() => useBiogasLage('s1'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_POLL_MS); });
    expect(result.current?.lage?.gas?.methan.wert, 'ein einzelner Fehler ändert die Anzeige nicht').toBe(52);
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_POLL_MS); });
    expect(result.current?.lage).toBeNull();
  });

  // Plan-Antwort „Basis bekommt Motor steht“: die Lage verweigert der Server ohne Erzeuger und Vermarktung (403); ein dauernd
  // abgelehnter Abruf darf nicht als Ausfall zählen und „Motor steht“ nach einem einzigen Befund-Fehler löschen.
  it('fragt ohne das Modul die Lage nicht ab und behält „Motor steht“ nach einem einzelnen Befund-Fehler', async () => {
    const abruf = vi.spyOn(biogasLageApi, 'lage').mockRejectedValue(new Error('modul_nicht_gebucht'));
    const motorSteht = { art: 'motor_steht', einheitName: 'Motor 1' } as unknown as BiogasBefund;
    vi.spyOn(biogasBefundApi, 'befunde').mockResolvedValueOnce({ befunde: [motorSteht] }).mockResolvedValueOnce({ befunde: [motorSteht] })
      .mockResolvedValueOnce({ befunde: [motorSteht] }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ befunde: [motorSteht] });
    const paket = { basis: 'basis-industrie', gebucht: [] } as const;
    const wrapper = ({ children }: { children: ReactNode }) => createElement(PaketAnbieter, { value: paket }, children);
    const { result } = renderHook(() => useBiogasLage('s1'), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    for (let i = 0; i < 3; i++) await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_POLL_MS); });
    expect(abruf).not.toHaveBeenCalled();
    expect(result.current?.lage).toBeNull();
    expect(result.current?.befunde.map((b) => b.art), 'ein einzelner Fehler der Befunde lässt den Befund stehen').toEqual(['motor_steht']);
  });
});
