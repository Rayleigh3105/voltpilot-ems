import { describe, expect, it } from 'vitest';
import { aufbauSchritte } from './aufbauSchritte';
import { ausstattungFaehigkeiten, type AusstattungArtId } from './ausstattung';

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

describe('aufbauSchritte · Wörter aus der Ausstattung (Konzept Anlagenarten P4)', () => {
  const stand = (arten: AusstattungArtId[] | null) => ({
    arten,
    quelle: arten ? ('angabe' as const) : ('unbekannt' as const),
    faehigkeiten: ausstattungFaehigkeiten(arten),
  });
  const labels = (v: ReturnType<typeof aufbauSchritte>) => v.schritte.map((s) => [s.key, s.label]);

  it('Engelhardt (BHKW, Direktvermarktung): Anlagensteuerung verbinden, Vermarktung angeben - Schlüssel bleiben', () => {
    const v = aufbauSchritte({ ...ALLE_OFFEN, ausstattung: stand(['bhkw']), direktvermarktung: true });
    expect(labels(v)).toEqual([
      ['box', expect.any(String)],
      ['wechselrichter', 'Anlagensteuerung verbinden'],
      ['strompreis', expect.any(String)],
      ['einspeisung', 'Vermarktung angeben'],
      ['steuerung', expect.any(String)],
    ]);
  });
  it('Haushalt ohne PV: Erstes Gerät verbinden, ohne Erzeugung kein Einspeise-Schritt', () => {
    const v = aufbauSchritte({ ...ALLE_OFFEN, ausstattung: stand(['wallbox', 'waermepumpe']) });
    expect(v.schritte.map((s) => s.key)).toEqual(['box', 'wechselrichter', 'strompreis', 'steuerung']);
    expect(v.schritte[1].label).toBe('Erstes Gerät verbinden');
    expect(v.titel).toBe('Noch 3 Schritte');
  });
  it('PV-Haushalt und unbekannte Ausstattung: alles wie vorher', () => {
    const vorher = labels(aufbauSchritte(ALLE_OFFEN));
    for (const a of [stand(['solar', 'batteriespeicher']), stand(null), null]) {
      expect(labels(aufbauSchritte({ ...ALLE_OFFEN, ausstattung: a }))).toEqual(vorher);
    }
  });

  // Absicht (Auftrag Hybridwechselrichter): ein Paket, das nur misst, bekommt auch mit gelesenem Speicher keine Zeile zur Steuerung.
  it('Messpaket mit gelesenem Speicher: kein Steuerungs-Schritt, auch nicht als erledigt', () => {
    const mitSpeicher = { ...ALLE_OFFEN, wechselrichterVerbunden: true };
    const v = aufbauSchritte({ ...mitSpeicher, paketSteuert: false });
    expect(v.titel).toBe('Noch 2 Schritte');
    expect(v.schritte.map((s) => s.label).join(' · ')).not.toContain('Steuerung');
    expect(aufbauSchritte({ ...mitSpeicher, paketSteuert: false, steuerungGewaehlt: true }).schritte.map((s) => s.key))
      .toEqual(['box', 'wechselrichter', 'strompreis', 'einspeisung']);
    expect(aufbauSchritte(mitSpeicher).schritte.map((s) => s.key)).toContain('steuerung');
  });
});
