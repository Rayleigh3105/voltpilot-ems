/**
 * Strings und Anomalien (VoltPilot Industrie): die Karte der Geräteseite. Quelle ist der Auftrag zur String-Karte: je String Strom,
 * Spannung und Leistung wie im Vorschaubild, Geräte mit nur einer Summe sagen das ohne leere Balken, zwei Strings an
 * einem Eingang heißen Eingang.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ausfallMarke, stringsImPaket, type StringArt, type StringEingang, type StringGeraet } from '../stringAnsicht';
import { StringsAbschnitt } from './StringsAbschnitt';

const JETZT = Date.parse('2027-01-18T10:15:00Z');

const eingang = (nr: number, a: number, v: number, art: StringArt | null = null): StringEingang => ({
  nr, a, v, kw: (a * v) / 1000, auffaellig: art != null, art,
});
const befund = (eingangNr: number, art: StringArt, seit: string, defizitProzent: number) => ({
  eingang: eingangNr, art, seit, defizitProzent,
  verlauf: ['12', '13', '14', '15', '16', '17', '18'].map((t, i) => ({ tag: `2027-01-${t}`, prozent: i === 4 ? null : 94 })),
});

/** Die Werte des abgenommenen Vorschaubilds: String 3 offen, String 5 mit weniger Spannung. */
const geraet = (patch: Partial<StringGeraet> = {}): StringGeraet => ({
  entityId: 'e-1', geraetId: 'inverter', name: 'Wechselrichter Halle 1', wort: 'String', stand: 'eingaenge',
  gemessenAm: '2027-01-18T10:14:00Z', summeKw: 21.0, lernt: false,
  eingaenge: [eingang(1, 8.7, 612), eingang(2, 8.6, 610), eingang(3, 0, 618, 'offen'), eingang(4, 8.8, 611),
    eingang(5, 8.7, 574, 'spannung')],
  befunde: [befund(3, 'offen', '2027-01-18T06:40:00Z', 100), befund(5, 'spannung', '2027-01-12T11:00:00Z', 6.1)],
  ...patch,
});

describe('Strings auf der Geräteseite', () => {
  it('zeigt je String Strom, Spannung und Leistung und nennt Ausfall und Hinweis darunter', () => {
    render(<StringsAbschnitt geraet={geraet()} jetzt={JETZT} />);
    const karte = screen.getByRole('region', { name: 'Strings · jetzt' });
    const zeilen = within(karte.querySelector('ul') as HTMLElement).getAllByRole('listitem');
    expect(zeilen.map((z) => z.textContent?.replace(/\u00a0/g, ' '))).toEqual([
      'String 18,7 A · 612 V · 5,3 kW', 'String 28,6 A · 610 V · 5,2 kW', 'String 3 (auffällig)0,0 A · 618 V · 0,0 kW',
      'String 48,8 A · 611 V · 5,4 kW', 'String 5 (auffällig)8,7 A · 574 V · 5,0 kW',
    ]);
    const [ausfall, hinweis] = screen.getAllByRole('status');
    expect(ausfall).toHaveTextContent('String 3 hat Spannung, aber keinen Strom.');
    expect(ausfall).toHaveTextContent('Seit 07:40 Uhr. Meist ist eine Sicherung oder ein Stecker offen.');
    expect(ausfall).toHaveTextContent('Rufen Sie Ihren Fachbetrieb und nennen Sie Wechselrichter und String 3.');
    expect(hinweis).toHaveTextContent('String 5 hat 6 % weniger Spannung als im Vergleich mit den anderen üblich.');
    expect(hinweis).toHaveTextContent('Das passt zu einem überbrückten Modul - bei der nächsten Wartung prüfen.');
    expect(karte).toHaveTextContent('Stand 11:14 Uhr · neu jede Minute');
  });

  it('öffnet über „7 Tage“ den Verlauf jedes Befunds in seiner Größe', () => {
    render(<StringsAbschnitt geraet={geraet()} jetzt={JETZT} />);
    expect(screen.queryByTestId('strings-verlauf')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '7 Tage' }));
    expect(screen.getByRole('group', { name: 'Die letzten 7 Tage' })).toHaveFocus();
    expect(screen.getByRole('img', { name: /String 3 in den letzten 7 Tagen: .*Sa ohne Vergleich/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'String 5 in den letzten 7 Tagen' }))
      .toHaveTextContent('Spannung in Prozent dessen, was nach den anderen üblich wäre');
  });

  it('markiert im Seitenkopf nur Ausfälle und nennt zwei Strings an einem Eingang Eingang', () => {
    expect(ausfallMarke(geraet())).toBe('String 3 ohne Strom');
    expect(ausfallMarke(geraet({ befunde: [befund(5, 'spannung', '2027-01-12T11:00:00Z', 6)] }))).toBeNull();
    render(<StringsAbschnitt
      geraet={geraet({ wort: 'Eingang', befunde: [befund(2, 'kurzschluss', '2027-01-15T11:00:00Z', 100)] })}
      jetzt={JETZT}
    />);
    expect(screen.getByRole('status')).toHaveTextContent('Eingang 2 hat keine Spannung.');
    expect(screen.getByRole('status')).toHaveTextContent('Seit Fr., 15.01., 12:00 Uhr.');
    expect(screen.getByRole('region', { name: 'Eingänge · jetzt' })).toBeInTheDocument();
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
