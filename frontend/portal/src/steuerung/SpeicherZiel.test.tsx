/**
 * Intent (VOE-591, Karte konzept-speicher-ladestand): vor dem Absenden steht, was der Server für die Auswahl
 * rechnet; ein laufendes Ziel zeigt Stand und Grund; ändern beginnt beim laufenden Ziel.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SteuerungVorschau } from '../api';
import { ZielAuswahl, ZielLaufBlock } from './SpeicherZiel';

const um = (h: number, m = 0) => new Date(2026, 11, 15, h, m).getTime();
const JETZT = um(10);
const slot = (h: number, socPct: number, batteryKw: number) =>
  ({ time: new Date(um(h)).toISOString(), batteryKw, socPct, priceEurMwh: 90, pvKw: 1 });
const ANTWORT: SteuerungVorschau = {
  deltaEur: -0.04, basisEur: 1, varianteEur: 0.96, horizonSlots: 56, naeherung: true, grund: null,
  speicherZiel: {
    reachableSocPct: 50, limitedBy: 'nur_sonnenstrom', chargeFrom: null, chargeTo: null,
    slots: [slot(10, 37, 1), slot(12, 45, 1), slot(17, 50, 0), slot(23, 50, 0)],
  },
};

afterEach(() => vi.useRealTimers());

describe('Auswahl mit Vorschau', () => {
  it('beginnt beim laufenden Ziel, nennt Zahl und Grund und sendet genau diese Werte', async () => {
    vi.useFakeTimers({ now: JETZT });
    const vorschau = vi.fn().mockResolvedValue(ANTWORT);
    const onSetzen = vi.fn();
    render(
      <ZielAuswahl band={{ minSocPct: 15, maxSocPct: 95 }} nowMs={JETZT} socJetzt={37}
        start={{ socPct: 65, endsMs: um(16, 30) }} busy={false} vorschau={vorschau} onSetzen={onSetzen} />,
    );
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(vorschau).toHaveBeenCalledWith(65, um(16, 30));
    expect(screen.getByText(/sind etwa 50\s%\smöglich\. Ihr Speicher lädt nur mit Sonnenstrom/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'So weit wie möglich laden' }));
    expect(onSetzen).toHaveBeenCalledWith(65, um(16, 30));
  });
});

describe('Laufendes Ziel', () => {
  it('zeigt die erreichbare Zahl, den Grund und dass die Ladezeit noch folgt', () => {
    render(
      <ZielLaufBlock nowMs={JETZT} socJetzt={37} punkte={[]}
        lauf={{ socPct: 80, endsMs: um(17), stand: 'knapp', erreichbarSocPct: 65, grund: '§ 14a begrenzt den Bezug aus dem Netz.', ladezeitFolgt: true, nurSonne: false }} />,
    );
    const block = screen.getByTestId('speicher-ziel');
    expect(block.textContent).toMatch(/etwa 65\s%/);
    expect(block.textContent).toContain('§ 14a begrenzt den Bezug aus dem Netz.');
    expect(block.textContent).toContain('Die Ladezeit folgt mit den Preisen für morgen.');
  });
});
