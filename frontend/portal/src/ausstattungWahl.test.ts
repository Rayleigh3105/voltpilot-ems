import { describe, expect, it } from 'vitest';
import { AUSSTATTUNG_ARTEN } from './ausstattung';
import {
  alleinText,
  ALLEIN_ARTEN,
  artenText,
  ausstattungFolgen,
  ausstattungFolgeText,
  ausstattungGrundAus,
  ausstattungZeile,
  grundSatz,
  schalteArt,
  vorwahl,
  wahlGruppen,
} from './ausstattungWahl';
import { entwurfArten } from './anlageEntwurf';
import { steuerGeldWoerter } from './anlegeNurMessen';
import { ausstattungStand } from './test/ausstattungFixtures';

describe('Ausstattung: die Auswahl (Konzept Anlagenarten P3/P5)', () => {
  it('alle neun Arten stehen genau einmal da: drei Gruppen nach der Rolle, „Nur Verbrauch“ allein darunter (AK-2 A)', () => {
    const gezeigt = [...wahlGruppen().flatMap((g) => g.arten), ...ALLEIN_ARTEN].map((a) => a.id);
    expect([...gezeigt].sort()).toEqual(AUSSTATTUNG_ARTEN.map((a) => a.id).sort());
    expect(wahlGruppen().map((g) => g.titel)).toEqual(['Erzeugt Strom', 'Speichert Strom', 'Verbraucht Strom – lässt sich steuern']);
    expect(alleinText(ALLEIN_ARTEN[0])).toBe('Nichts davon – hier wird nur verbraucht');
  });

  it('im Modus „nur messen“ spricht keine Gruppe vom Steuern (Wortliste)', () => {
    const texte = [...wahlGruppen(true).flatMap((g) => [g.titel, ...g.arten.map((a) => a.wort)]), ...ALLEIN_ARTEN.map(alleinText)];
    expect(steuerGeldWoerter(texte.join('\n'))).toEqual([]);
    expect(steuerGeldWoerter(wahlGruppen(false).map((g) => g.titel).join('\n'))).toEqual(['steuer']);
  });

  it('„Nur Verbrauch“ steht allein: es nimmt jede andere Art weg und jede andere nimmt es weg', () => {
    expect(schalteArt(['wallbox', 'solar'], 'nur_verbrauch')).toEqual(['nur_verbrauch']);
    expect(schalteArt(['nur_verbrauch'], 'waermepumpe')).toEqual(['waermepumpe']);
    // Reihenfolge der Liste, jede Art einmal; ein zweiter Klick wählt ab.
    expect(schalteArt(['wallbox'], 'solar')).toEqual(['solar', 'wallbox']);
    expect(schalteArt(['solar', 'wallbox'], 'solar')).toEqual(['wallbox']);
  });

  it('die Gründe des Vertrags (§2) haben je einen Satz; die Route nennt sie im 400', () => {
    expect(grundSatz('leer')).toMatch(/Bitte wählen Sie/);
    expect(grundSatz('nicht_allein')).toMatch(/steht allein/);
    expect(grundSatz('unbekannt')).toMatch(/kennt VoltPilot nicht/);
    expect(ausstattungGrundAus({ grund: 'leer', message: '…' })).toBe('leer');
    expect(ausstattungGrundAus({ code: 'anfrage_ungueltig', message: '…' })).toBeNull();
    expect(ausstattungGrundAus(null)).toBeNull();
  });

  it('Vorwahl: Entwurf, sonst Angabe, sonst was die Daten belegen - sonst nichts (keine Solar-Vorgabe)', () => {
    const abgeleitet = ausstattungStand(null, [{ art: 'solar', belege: ['asset'] }]);
    expect(vorwahl(null, null)).toEqual([]);
    expect(vorwahl(null, ausstattungStand(null))).toEqual([]);
    expect(vorwahl(null, abgeleitet)).toEqual(['solar']);
    expect(vorwahl(null, ausstattungStand(['bhkw'], [{ art: 'solar', belege: ['messung'] }]))).toEqual(['bhkw']);
    expect(vorwahl(['wallbox'], abgeleitet)).toEqual(['wallbox']);
  });

  it('ein Entwurf von vor P3 (`solarAn`/`speicherAn`) wird als Wahl gelesen; ohne Wahl gilt die Vorwahl der Route', () => {
    expect(entwurfArten({ solarAn: true, speicherAn: false, kwp: '6,05', kwh: '', kw: '' })).toEqual(['solar']);
    expect(entwurfArten({ solarAn: true, speicherAn: true, kwp: '', kwh: '', kw: '' })).toEqual(['solar', 'batteriespeicher']);
    expect(entwurfArten({ solarAn: false, speicherAn: false, kwp: '', kwh: '', kw: '' })).toBeNull();
    expect(entwurfArten({ arten: ['bhkw'], kwp: '', kwh: '', kw: '' })).toEqual(['bhkw']);
    expect(entwurfArten({ arten: [], kwp: '', kwh: '', kw: '' })).toEqual([]);
    expect(entwurfArten(null)).toBeNull();
  });

  it('die Zeile unter Anlage › Einstellungen: unbekannt ist keine Null, abgeleitet sagt woher', () => {
    expect(ausstattungZeile(ausstattungStand(null))).toEqual({ wert: 'Noch nicht angegeben', sub: null });
    expect(ausstattungZeile(null)).toEqual({ wert: 'Noch nicht angegeben', sub: null });
    expect(ausstattungZeile(ausstattungStand(null, [{ art: 'batteriespeicher', belege: ['asset'] }, { art: 'solar', belege: ['messung'] }])))
      .toEqual({ wert: 'Solar · Batteriespeicher', sub: 'Aus Ihren Geräten und Anlagen-Daten übernommen' });
    expect(ausstattungZeile(ausstattungStand(['nur_verbrauch']))).toEqual({ wert: 'Nur Verbrauch', sub: null });
    expect(artenText(['wallbox', 'solar'])).toBe('Solar · Wallbox');
  });
});

describe('Ausstattung ändern: die Folgen (P5, was erscheint, was verschwindet)', () => {
  it('Prüffall Engelhardt: aus abgeleitetem Solar wird BHKW - Sonne und Wechselrichter fallen weg, ehrlich ohne Prognose', () => {
    // Heute leitet die Route Solar aus dem Registerbild ab (`gemischt` wäre Solar und BHKW) - hier nur Stammdaten.
    const stand = ausstattungStand(null, [{ art: 'solar', belege: ['asset'] }]);
    const f = ausstattungFolgen(stand, ['bhkw']);
    expect(f.nachher).toEqual(['bhkw']);
    expect(f.erscheint).toEqual(['„Anlagensteuerung“ unter „Gerät hinzufügen“']);
    expect(f.verschwindet).toEqual(['Sonnenprognose', '„Wechselrichter und Speicher“ unter „Gerät hinzufügen“']);
    expect(f.ohnePrognose).toEqual(['bhkw']);
    expect(f.bleibt).toEqual([]);
  });

  it('Gegenprobe PV-Haushalt: Wallbox dazu - Verbrauchsprognose und Wallbox-Kachel erscheinen, Sonne und Fahrplan bleiben', () => {
    const stand = ausstattungStand(['solar', 'batteriespeicher']);
    const f = ausstattungFolgen(stand, ['solar', 'batteriespeicher', 'wallbox']);
    expect(f.erscheint).toEqual(['Verbrauchsprognose', '„Wallbox“ unter „Gerät hinzufügen“']);
    expect(f.verschwindet).toEqual([]);
    expect(f.ohnePrognose).toEqual([]);
  });

  it('Gegenprobe Haushalt ohne PV: bisher unbekannt - die Folgen nennen, wonach sich das Portal richtet, ohne Sonne', () => {
    const f = ausstattungFolgen(ausstattungStand(null), ['waermepumpe', 'wallbox']);
    expect(f.vorherBekannt).toBe(false);
    expect(f.zeigt).toEqual(['Verbrauchsprognose', '„Wallbox“ unter „Gerät hinzufügen“', '„Wärmepumpe“ unter „Gerät hinzufügen“']);
    expect(f.zeigt.join()).not.toMatch(/Sonne/);
  });

  it('der Befund hat Vorrang: eine gemessene PV bleibt Solar, auch bei „Nur Verbrauch“ (W7)', () => {
    const stand = ausstattungStand(['solar'], [{ art: 'solar', belege: ['asset', 'messung'] }]);
    const f = ausstattungFolgen(stand, ['nur_verbrauch']);
    expect(f.nachher).toEqual(['solar']);
    expect(f.bleibt).toEqual([{ art: 'solar', grund: 'Ihre Box misst es' }]);
    expect(f.verschwindet).toEqual([]);
  });

  it('Zurücknehmen (`arten: null`): danach gilt die Ableitung - oder die Ausstattung ist wieder unbekannt', () => {
    const mitBeleg = ausstattungStand(['bhkw'], [{ art: 'solar', belege: ['asset'] }]);
    expect(ausstattungFolgen(mitBeleg, null).nachher).toEqual(['solar']);
    expect(ausstattungFolgen(ausstattungStand(['bhkw']), null).nachher).toBeNull();
  });

  it('der Satz nach dem Speichern liest die Antwort der Route', () => {
    expect(ausstattungFolgeText(ausstattungStand(['bhkw']))).toBe('Gespeichert: BHKW / Biogas.');
    expect(ausstattungFolgeText(ausstattungStand(null))).toBe('Angabe zurückgenommen. Die Ausstattung ist wieder unbekannt.');
    expect(ausstattungFolgeText(ausstattungStand(null, [{ art: 'solar', belege: ['asset'] }]))).toBe(
      'Angabe zurückgenommen. Es gilt wieder, was Ihre Geräte und Anlagen-Daten zeigen: Solar.',
    );
  });
});
