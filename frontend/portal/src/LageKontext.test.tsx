import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, deviceLiveStatus, type Device } from './api';
import { istVerbindungsfehler, LageKontext, useLageQuelle } from './LageKontext';
import { lageBild, type LageBild } from './lage';
import { LIVE_POLL_MS } from './pollCadence';
import { HAUS, lageBeispiel, type LagenFall } from './test/lagenFixtures';
import { letzterWertBis, useVerlaufLage } from './useVerlaufLage';

describe('die eine Quelle der Lage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(HAUS.jetzt));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const takt = () => act(() => vi.advanceTimersByTimeAsync(LIVE_POLL_MS));

  it('„Keine Verbindung“ erst nach dem zweiten Fehlversuch, mit der Uhrzeit der letzten Antwort - und sofort wieder weg', async () => {
    const abruf = vi.spyOn(api, 'lage').mockResolvedValue(lageBeispiel(HAUS, 'aktuell'));
    const { result } = renderHook(() => useLageQuelle('haus'));
    await waitFor(() => expect(result.current.bild?.art).toBe('aktuell'));
    const letzte = Date.now();

    abruf.mockRejectedValue(new TypeError('Failed to fetch'));
    await takt();
    expect(result.current.bild?.art).toBe('aktuell');
    await takt();
    expect(result.current.bild?.art).toBe('keine_verbindung');
    expect(Math.abs(Date.parse(result.current.bild!.letzteAntwort!) - letzte)).toBeLessThan(1000);

    abruf.mockResolvedValue(lageBeispiel(HAUS, 'holt_auf'));
    await act(async () => result.current.neuVersuchen());
    expect(result.current.bild?.art).toBe('holt_auf');
  });

  it('ein Fehler, den der Server selbst meldet, ist keine fehlende Verbindung', () => {
    expect(istVerbindungsfehler(new ApiError(500, 'kaputt'))).toBe(false);
    expect(istVerbindungsfehler(new ApiError(404, 'weg'))).toBe(false);
    expect(istVerbindungsfehler(new ApiError(503, 'Vorposten'))).toBe(true);
    expect(istVerbindungsfehler(new TypeError('Failed to fetch'))).toBe(true);
  });

  it('die Antwort einer anderen Anlage gilt nie', async () => {
    vi.spyOn(api, 'lage').mockImplementation(async (id) => lageBeispiel(HAUS, id === 'a' ? 'holt_auf' : 'aktuell'));
    const { result, rerender } = renderHook(({ id }) => useLageQuelle(id), { initialProps: { id: 'a' } });
    await waitFor(() => expect(result.current.bild?.art).toBe('holt_auf'));
    rerender({ id: 'b' });
    expect(result.current.bild).toBeNull();
    await waitFor(() => expect(result.current.bild?.art).toBe('aktuell'));
  });

  it('während einer Störung bei VoltPilot gilt jede Box als so verbunden wie bei deren Beginn', async () => {
    const box = (lastSeenAt: string) => ({ lastSeenAt }) as Device;
    const vorher = box(HAUS.standBis);
    const laengerWeg = box('2026-11-07T05:00:00.000Z');
    expect(deviceLiveStatus(vorher)).toBe('stale');
    vi.spyOn(api, 'lage').mockResolvedValue(lageBeispiel(HAUS, 'stoerung_voltpilot'));
    const { result, unmount } = renderHook(() => useLageQuelle('haus'));
    await waitFor(() => expect(result.current.bild?.art).toBe('stoerung_voltpilot'));
    expect(deviceLiveStatus(vorher)).toBe('online');
    expect(deviceLiveStatus(laengerWeg)).toBe('stale');
    unmount();
    expect(deviceLiveStatus(vorher)).toBe('stale');
  });
});

describe('die Lage für eine Verlaufsseite', () => {
  const bild = (fall: LagenFall, standBis = HAUS.standBis): LageBild => lageBild({ ...lageBeispiel(HAUS, fall), standBis })!;
  function buehne(start: LageBild | null, werteBis: Date | null = null) {
    let lage = start;
    let antwort: object = {};
    const neuLaden = vi.fn();
    const huelle = ({ children }: { children: ReactNode }) => (
      <LageKontext.Provider value={{ bild: lage, neuVersuchen: () => {} }}>{children}</LageKontext.Provider>
    );
    const h = renderHook(() => useVerlaufLage(antwort, werteBis, neuLaden), { wrapper: huelle });
    return {
      neuLaden,
      stand: () => h.result.current,
      lage: (b: LageBild | null) => { lage = b; h.rerender(); },
      geladen: () => { antwort = {}; h.rerender(); },
    };
  }

  it('rückt der Stand vor, lädt die Seite nach - und bis dahin entsteht keine falsche Lücke', () => {
    const b = buehne(bild('holt_auf'));
    expect(b.stand().folgtAb?.toISOString()).toBe(HAUS.standBis);
    b.lage(bild('holt_auf', '2026-11-07T10:30:00.000Z'));
    expect(b.neuLaden).toHaveBeenCalledTimes(1);
    expect(b.stand().folgtAb?.toISOString()).toBe(HAUS.standBis);
    b.geladen();
    expect(b.stand().folgtAb?.toISOString()).toBe('2026-11-07T10:30:00.000Z');

    // Fertig: erst die neue Antwort räumt die Fläche weg.
    b.lage(bild('aktuell'));
    expect(b.neuLaden).toHaveBeenCalledTimes(2);
    expect(b.stand().folgtAb).not.toBeNull();
    b.geladen();
    expect(b.stand()).toMatchObject({ messBis: null, folgtAb: null });
  });

  it('innerhalb derselben Viertelstunde bleibt es beim geladenen Stand', () => {
    const b = buehne(bild('holt_auf'));
    b.lage(bild('holt_auf', '2026-11-07T08:20:00.000Z'));
    expect(b.neuLaden).not.toHaveBeenCalled();
  });

  it('der Verlauf liegt hinter der Lage: die offene Zeit beginnt hinter dem letzten gezeigten Wert', () => {
    const b = buehne(bild('holt_auf'), new Date('2026-11-07T07:00:00.000Z'));
    expect(b.stand().folgtAb?.toISOString()).toBe('2026-11-07T07:00:00.000Z');
  });

  it('ohne Lage ändert sich nichts', () => {
    const b = buehne(null);
    expect(b.stand()).toMatchObject({ messBis: null, folgtAb: null });
    expect(b.stand().rest(new Date(HAUS.jetzt), false, null)).toBeNull();
    expect(letzterWertBis([], 15)).toBeNull();
    expect(letzterWertBis([{ start: HAUS.standBis }], 15)?.toISOString()).toBe('2026-11-07T08:30:00.000Z');
  });
});
