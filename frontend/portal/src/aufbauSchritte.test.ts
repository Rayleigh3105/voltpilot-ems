import { describe, expect, it } from 'vitest';
import { aufbauSchritte } from './aufbauSchritte';

const ALLE_OFFEN = {
  boxVerbunden: true,
  wechselrichterVerbunden: false,
  strompreisAngegeben: false,
  einspeisungAngegeben: false,
  steuerungGewaehlt: false,
  rolle: 'kunde' as const,
};

describe('aufbauSchritte · „Noch n Schritte" (E7, S1)', () => {
  it('zeigt alle fünf Schritte frisch, Box erledigt, Wechselrichter als nächstes dran', () => {
    const v = aufbauSchritte(ALLE_OFFEN);
    expect(v.titel).toBe('Noch 4 Schritte');
    expect(v.fertig).toBe(false);
    expect(v.schritte.map((s) => [s.key, s.state])).toEqual([
      ['box', 'done'],
      ['wechselrichter', 'current'],
      ['strompreis', 'todo'],
      ['einspeisung', 'todo'],
      ['steuerung', 'todo'],
    ]);
    expect(v.schritte.find((s) => s.key === 'wechselrichter')?.aktion).toBe('Suchen');
    expect(v.schritte.find((s) => s.key === 'box')?.aktion).toBeNull();
  });

  it('rückt den nächsten offenen Schritt nach, sobald der Wechselrichter verbunden ist', () => {
    const v = aufbauSchritte({ ...ALLE_OFFEN, wechselrichterVerbunden: true });
    expect(v.titel).toBe('Noch 3 Schritte');
    expect(v.schritte.map((s) => [s.key, s.state])).toEqual([
      ['box', 'done'],
      ['wechselrichter', 'done'],
      ['strompreis', 'current'],
      ['einspeisung', 'todo'],
      ['steuerung', 'todo'],
    ]);
  });

  it('ist fertig - erst wenn ALLE Schritte erledigt sind, nie einzeln', () => {
    const fastFertig = aufbauSchritte({
      ...ALLE_OFFEN,
      wechselrichterVerbunden: true,
      strompreisAngegeben: true,
      einspeisungAngegeben: true,
      steuerungGewaehlt: false,
    });
    expect(fastFertig.fertig).toBe(false);
    expect(fastFertig.titel).toBe('Noch 1 Schritt');

    const fertig = aufbauSchritte({
      ...ALLE_OFFEN,
      wechselrichterVerbunden: true,
      strompreisAngegeben: true,
      einspeisungAngegeben: true,
      steuerungGewaehlt: true,
    });
    expect(fertig.fertig).toBe(true);
    expect(fertig.schritte.every((s) => s.state === 'done')).toBe(true);
  });

  it('heißt für Installateure „Inbetriebnahme" und trägt „Netzanschluss eintragen" nur bei geplanter Wallbox', () => {
    const ohneWallbox = aufbauSchritte({ ...ALLE_OFFEN, rolle: 'installateur' });
    expect(ohneWallbox.titel).toBe('Inbetriebnahme');
    expect(ohneWallbox.schritte.map((s) => s.key)).not.toContain('netzanschluss');

    const mitWallbox = aufbauSchritte({
      ...ALLE_OFFEN,
      rolle: 'installateur',
      netzanschlussEintragenNoetig: true,
    });
    expect(mitWallbox.schritte.map((s) => s.key)).toContain('netzanschluss');
    expect(mitWallbox.schritte.at(-1)).toMatchObject({ key: 'netzanschluss', state: 'todo' });
  });
});
