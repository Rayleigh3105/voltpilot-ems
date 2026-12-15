import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { lageBild } from '../lage';
import { HAUS, LAGEN, lageBeispiel, type LagenFall } from '../test/lagenFixtures';
import { LageStreifen } from './LageStreifen';

const JETZT = new Date(HAUS.jetzt);
const bild = (fall: LagenFall) => lageBild(lageBeispiel(HAUS, fall), fall === 'keine_verbindung' ? HAUS.jetzt : null);
const zeige = (fall: LagenFall, isPhone = false) => {
  const neu = vi.fn();
  const r = render(<LageStreifen bild={bild(fall)} now={JETZT} isPhone={isPhone} onNeuVersuchen={neu} />);
  return { ...r, neu };
};

describe('der Streifen unter dem Titel (E1 = A)', () => {
  for (const fall of LAGEN) {
    it(`${fall}: genau ein Satz als Meldung`, () => {
      zeige(fall);
      const meldungen = screen.queryAllByRole('status');
      expect(meldungen).toHaveLength(fall === 'aktuell' ? 0 : 1);
      if (fall !== 'aktuell') expect(screen.getByTestId('lage-streifen')).toHaveAttribute('data-lage', fall);
    });
  }

  it('holt auf: der Balken sagt, wie weit es ist', () => {
    zeige('holt_auf');
    const balken = screen.getByRole('progressbar', { name: 'Nachgeliefert, von 07:10 bis 12:30 Uhr' });
    expect(balken).toHaveAttribute('aria-valuenow', '39');
  });

  it('am Telefon steht derselbe Inhalt in einem Satz', () => {
    zeige('holt_auf', true);
    expect(screen.getByText(/Live-Werte sind aktuell, Verlauf und Summen in etwa/)).toBeInTheDocument();
  });

  it('die Erklärung öffnet sich und schließt wieder', () => {
    zeige('holt_auf');
    fireEvent.click(screen.getByRole('button', { name: /Was ist passiert\?/ }));
    const blatt = screen.getByTestId('lage-blatt');
    expect(blatt).toHaveTextContent('Ihre Box hat weiter gemessen und die Werte aufgehoben.');
    fireEvent.click(screen.getByRole('button', { name: 'Verstanden' }));
    expect(screen.queryByTestId('lage-blatt')).toBeNull();
  });

  it('ohne Verbindung holt der Link sofort, statt etwas zu erklären', () => {
    const { neu } = zeige('keine_verbindung');
    fireEvent.click(screen.getByRole('button', { name: /Jetzt neu versuchen/ }));
    expect(neu).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('lage-blatt')).toBeNull();
  });
});
