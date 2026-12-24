import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useBiogasLage } from './useBiogasLage';
import { biogasLageApi, type BiogasLage } from './biogasLageApi';
import { biogasBefundApi } from './biogasBefundApi';
import { LIVE_POLL_MS } from './pollCadence';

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
});
