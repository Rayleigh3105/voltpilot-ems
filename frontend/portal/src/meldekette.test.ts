import { describe, expect, it } from 'vitest';
import { fristText, vertretungRolle, vertretungSatz } from './meldekette';

describe('Meldekette in Kundenwörtern (Meldungen verlässlich: Vertretung nach 30 Minuten)', () => {
  it('nennt Frist und Vertretung', () => {
    expect(
      vertretungSatz({ vertretung: [{ person: null, rolle: 'energiemanager', name: null }], vertretungNachS: 1800 }),
    ).toBe('Nach 30 Minuten ohne „Gesehen“ an Energiemanager');
  });

  it('nimmt ohne Frist die Vorgabe von 30 Minuten und nennt eine Person bei ihrem Namen', () => {
    expect(vertretungSatz({ vertretung: [{ person: 'sub-1', rolle: null, name: 'Max Muster' }] })).toBe(
      'Nach 30 Minuten ohne „Gesehen“ an Max Muster',
    );
  });

  it('sagt „Keine Vertretung“ bei leerer oder fehlender Liste', () => {
    expect(vertretungSatz({ vertretung: [], vertretungNachS: 3600 })).toBe('Keine Vertretung');
    expect(vertretungSatz({})).toBe('Keine Vertretung');
  });

  it('schreibt Fristen aus, auch außerhalb der Auswahl', () => {
    expect(fristText(3600)).toBe('1 Stunde');
    expect(fristText(10800)).toBe('3 Stunden');
    expect(fristText(600)).toBe('10 Minuten');
  });

  it('liest die Rolle der Vertretung für die Auswahl', () => {
    expect(vertretungRolle({ vertretung: [{ person: null, rolle: 'bearbeiter', name: null }] })).toBe('bearbeiter');
    expect(vertretungRolle({ vertretung: null })).toBe('');
  });
});
