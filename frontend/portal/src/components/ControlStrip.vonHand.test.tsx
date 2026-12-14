import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { erzeugerBlatt, erzeugerKette, erzeugerLage } from '../erzeuger';
import { handBlatt, handKette, handRegler, handSubjekt } from '../erzeugerVonHand';
import { leistungBegrenzenApi, type Leistungsgrenze } from '../leistungBegrenzenApi';
import { erzeugerBeispiel } from '../test/erzeugerFixtures';
import { ControlStrip, type ErzeugerZeile } from './ControlStrip';

vi.mock('./Recht', () => ({ Recht: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

const NOW = new Date(2026, 9, 21, 15, 44, 0);
const um = (h: number, m = 0) => new Date(2026, 9, 21, h, m).toISOString();
const sp = (s: string | null | undefined) => (s ?? '').replaceAll(String.fromCharCode(160), ' ');
const LG: Leistungsgrenze = {
  moeglich: true, grund: null, freigegeben: true,
  regler: { voll_kw: 100, unten_kw: 30, aus_erlaubt: true, motor: true, mindestlast_kw: 30, abstellen_bestaetigt: true },
  sperre: { gesperrt: false, grund: null },
  grenze: {
    id: 'g', wert_kw: 60, gesetzt_at: um(10, 5), gesetzt_von: 'Alex Beispiel', gilt_bis: um(18), gesendet_at: um(15),
    box_haelt_bis: um(19), antwort: 'angenommen', urteil: 'angenommen',
  },
  wird_aufgehoben: false, box: { erreichbar: true, zuletzt: um(15, 44) },
};

function zeile(lg: Leistungsgrenze, setze = vi.fn()): ErzeugerZeile {
  const l = erzeugerLage(erzeugerBeispiel('buettner', NOW), NOW);
  return {
    kette: handKette(erzeugerKette(l, NOW), l, lg.grenze!),
    blatt: handBlatt(erzeugerBlatt(l, NOW, null), l, lg.grenze!, handSubjekt(l), NOW),
    grenze: handRegler(l, lg, { siteId: 's', geraetId: 'g', standort: null, setze, neuLaden: vi.fn(), now: NOW }),
  };
}

beforeAll(async () => {
  await import('./SteuerWarum');
  await import('./LeistungBegrenzenBlatt');
});
beforeEach(() => vi.restoreAllMocks());

describe('ControlStrip · Grenze von Hand', () => {
  it('„Warum?“ nennt Person und Ende; „Ändern“ schließt das Blatt und öffnet den Regler', async () => {
    render(<ControlStrip view={null} variant="zeile" erzeuger={zeile(LG)} />);
    fireEvent.click(screen.getByRole('button', { name: /Warum\?/ }));
    const blatt = await screen.findByRole('dialog', { name: 'Steuerung jetzt' });
    expect(sp(blatt.textContent)).toContain('Alex Beispiel · seit 10:05 · bis 18:00');
    expect(sp(blatt.textContent)).toContain('Hand 60,0');
    fireEvent.click(within(blatt).getByRole('button', { name: 'Ändern' }));
    expect(await screen.findByRole('dialog', { name: /Leistung begrenzen/ })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Steuerung jetzt' })).toBeNull());
  });

  it('„Grenze aufheben“ wirkt sofort und reicht den neuen Stand weiter', async () => {
    const frei = { ...LG, grenze: null };
    const aufheben = vi.spyOn(leistungBegrenzenApi, 'aufheben').mockResolvedValue(frei);
    const setze = vi.fn();
    render(<ControlStrip view={null} variant="zeile" erzeuger={zeile(LG, setze)} />);
    fireEvent.click(screen.getByRole('button', { name: /Warum\?/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Grenze aufheben' }));
    await waitFor(() => expect(setze).toHaveBeenCalledWith(frei));
    expect(aufheben).toHaveBeenCalledWith('s', 'g');
  });

  it('solange der Netzbetreiber begrenzt, bleibt nur „Grenze aufheben“', async () => {
    render(<ControlStrip view={null} variant="zeile" erzeuger={zeile({ ...LG, sperre: { gesperrt: true, grund: 'netzbetreiber' } })} />);
    fireEvent.click(screen.getByRole('button', { name: /Warum\?/ }));
    expect(await screen.findByRole('button', { name: 'Grenze aufheben' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ändern' })).toBeNull();
  });
});
