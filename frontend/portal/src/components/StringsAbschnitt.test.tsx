/**
 * Strings und Anomalien (VoltPilot Industrie): die Sätze und Balken der Geräteseite. Quelle ist der Auftrag: ein Satz wie
 * „String 3 liefert 38 % weniger als die anderen“ mit Beginn und häufigen Gründen, Geräte mit nur einer Summe sagen das
 * ohne leere Balken, zwei Strings an einem Eingang heißen Eingang.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { stringsImPaket, type StringGeraet } from '../stringAnsicht';
import { StringsAbschnitt } from './StringsAbschnitt';

const JETZT = Date.parse('2027-01-18T10:15:00Z');

const geraet = (patch: Partial<StringGeraet> = {}): StringGeraet => ({
  entityId: 'e-1', geraetId: 'inverter', name: 'Wechselrichter Halle 1', wort: 'String', stand: 'eingaenge',
  gemessenAm: '2027-01-18T10:14:00Z', summeKw: 22.1, lernt: false,
  eingaenge: [6.1, 6.0, 3.8, 6.2].map((kw, i) => ({ nr: i + 1, kw, auffaellig: i === 2 })),
  befunde: [{
    eingang: 3, art: 'schwach', seit: '2027-01-12T11:00:00Z', defizitProzent: 37.6,
    verlauf: ['12', '13', '14', '15', '16', '17', '18'].map((t, i) => ({ tag: `2027-01-${t}`, prozent: i === 4 ? null : 62 })),
  }],
  ...patch,
});

describe('Strings auf der Geräteseite', () => {
  it('nennt den schwachen String mit Abstand, Beginn und Gründen und zeigt alle Balken in kW', () => {
    render(<StringsAbschnitt geraet={geraet()} jetzt={JETZT} />);
    const befund = screen.getByRole('status');
    expect(befund).toHaveTextContent('String 3 liefert 38 % weniger als die anderen');
    expect(befund).toHaveTextContent('Seit Dienstag, 12.01.2027. Häufige Gründe: Schatten, Schmutz oder eine defekte Sicherung.');
    const zeilen = within(screen.getByRole('region', { name: 'Strings jetzt' })).getAllByRole('listitem');
    expect(zeilen.map((z) => z.textContent)).toEqual([
      'String 16,1 kW', 'String 26,0 kW', 'String 3 (auffällig)3,8 kW', 'String 46,2 kW',
    ]);
    expect(screen.getByText('Zusammen 22,1 kW, gemessen vor 1 Minute')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /String 3 in den letzten 7 Tagen: .*Sa ohne Vergleich/ })).toBeInTheDocument();
  });

  it('sagt bei einem toten Eingang, dass er nichts liefert, und nennt Gründe für einen Ausfall', () => {
    const g = geraet({ wort: 'Eingang' });
    render(<StringsAbschnitt geraet={{ ...g, befunde: [{ ...g.befunde[0], art: 'tot', defizitProzent: 100 }] }} jetzt={JETZT} />);
    expect(screen.getByRole('status')).toHaveTextContent('Eingang 3 liefert nichts');
    expect(screen.getByRole('status')).toHaveTextContent('ein gelöster Stecker oder ein ausgeschalteter Trenner');
    expect(screen.getByRole('region', { name: 'Eingänge jetzt' })).toBeInTheDocument();
  });

  it('zeigt bei nur einer Summe einen Satz und keine Balken', () => {
    render(<StringsAbschnitt
      geraet={geraet({ wort: 'Eingang', stand: 'nur_summe', eingaenge: [], befunde: [], summeKw: null, gemessenAm: null })}
      jetzt={JETZT}
    />);
    expect(screen.getByTestId('strings-satz')).toHaveTextContent('nur die Summe aller Eingänge');
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('gehört bei durchgesetztem Paket nur zur Basis Industrie mit gebuchtem Modul', () => {
    expect(stringsImPaket({ basis: 'basis-industrie', gebucht: ['strings-anomalien'] })).toBe(true);
    expect(stringsImPaket({ basis: 'basis-industrie', gebucht: ['alarme'] })).toBe(false);
    expect(stringsImPaket({ basis: 'basis-zuhause', gebucht: ['strings-anomalien'] })).toBe(false);
    expect(stringsImPaket(null)).toBe(true);
  });
});
