import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { wallboxModell } from '../wallboxMarken';
import { WallboxAnleitungKarte } from './WallboxAnleitungKarte';

// Auftrag „Wallbox nach Marke“: eine Nachweisliste je Modell, am Anfang leer; reine Messkunden lesen nichts über Steuern.
describe('WallboxAnleitungKarte', () => {
  const ambibox = wallboxModell('ambibox-ambicharge-home')!;
  const karte = (messtNur: boolean) =>
    render(<WallboxAnleitungKarte modellId={ambibox.id} anleitung={ambibox.anleitung!} messtNur={messtNur} />);

  it('sagt ehrlich, dass noch nichts belegt ist, und bei Ambibox: nur Laden', () => {
    karte(false);
    expect(screen.getByText('Ob dieses Modell Ladegrenzen einhält, ist noch an keinem Gerät belegt.')).toBeInTheDocument();
    expect(screen.getByText(/nur zum Laden, nicht zum Zurückspeisen/)).toBeInTheDocument();
  });

  it('zeigt Messkunden weder Ladegrenzen noch Steuern, aber die Anleitung mit Quelle', () => {
    const { container } = karte(true);
    expect(container.textContent).not.toMatch(/Ladegrenze|VoltPilot nutzt|Zurückspeisen/);
    expect(screen.getByRole('link', { name: 'ambibox Supportartikel' })).toHaveAttribute('target', '_blank');
  });
});
