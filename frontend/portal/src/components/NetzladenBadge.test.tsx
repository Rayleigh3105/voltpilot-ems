import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PaketAnbieter } from '../paketKontext';
import { NetzladenBadge } from './NetzladenBadge';

// Absicht (Auftrag Hybridwechselrichter): ein Paket, das nur misst, bekommt auch mit gelesenem Speicher keine Zeile zur
// Steuerung - die Lade-Regel des Speichers ist eine.
describe('NetzladenBadge · Paket', () => {
  it('schweigt im Messpaket und bleibt in einem Paket, das steuert', () => {
    const { container, rerender } = render(
      <PaketAnbieter value={{ basis: 'basis-industrie', gebucht: [] }}><NetzladenBadge erlaubt={false} /></PaketAnbieter>,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<PaketAnbieter value={{ basis: 'basis-zuhause', gebucht: [] }}><NetzladenBadge erlaubt={false} /></PaketAnbieter>);
    expect(screen.getByText('Nur Solarladen (EEG)')).toBeInTheDocument();
  });
});
