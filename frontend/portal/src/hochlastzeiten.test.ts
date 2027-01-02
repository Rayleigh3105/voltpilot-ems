import { describe, expect, it } from 'vitest';
import { ergebnis, fensterAus, fensterText, modellHinweis, zeitZeilen, type Betrieb, type Fenster, type Pruefung } from './hochlastzeiten';
import { uebersichtBrauchtDich } from './plattformUebersicht';

// Quelle: freigegebenes Konzept zur atypischen Netznutzung (Zahlen des Entwurfsbilds) und der Auftrag.
const DUESSELDORF: Fenster[] = [
  { jahreszeit: 'winter', von: '17:30', bis: '20:00' },
  { jahreszeit: 'herbst', von: '18:30', bis: '18:45' },
];

const pruefung = (teil: Partial<Pruefung>): Pruefung => ({
  zutreffend: true, zustand: 'knapp_verfehlt', fehlt: null, netzbetreiber: 'Netz Ellerbrück', netzebene: 'ms_ns',
  hochlastJahr: 2027, messJahr: 2026, jahresspitzeKw: 244.596, hochlastspitzeKw: 159.331, abstandKw: 85.265,
  noetigKw: 100, prozent: 30, hoechstensKw: 144.596, fehlenKw: 14.735,
  messwerte: { fehlendeTage: 0, fehlendeJahreszeiten: [] }, hochlastzeiten: null, voltpilot: null, ...teil,
});

describe('Hochlastzeiten: was der Betrieb liest', () => {
  it('nennt aufgerundet, wie viel kW fehlen', () => {
    expect(ergebnis(pruefung({}))).toEqual({
      titel: 'Es fehlen 15 kW',
      satz: 'Ihr Abstand ist 85 kW. Für das günstigere Netzentgelt sind 100 kW und 30 % nötig.',
    });
  });

  it('nennt die fehlenden Jahreszeiten und gibt dann weder Ja noch Nein', () => {
    const e = ergebnis(pruefung({
      zustand: 'zu_wenig_messwerte', messwerte: { fehlendeTage: 151, fehlendeJahreszeiten: ['winter', 'fruehling'] },
    }));
    expect(e).toEqual({ titel: 'Noch kein Ergebnis', satz: 'Für 2026 fehlen Messwerte: Winter und Frühling.' });
  });

  it('fasst die Jahreszeiten ohne Hochlastzeit in einer Zeile zusammen', () => {
    expect(zeitZeilen(DUESSELDORF)).toEqual([
      { jahreszeiten: 'Winter', zeit: '17:30 bis 20:00' },
      { jahreszeiten: 'Herbst', zeit: '18:30 bis 18:45' },
      { jahreszeiten: 'Frühling und Sommer', zeit: null },
    ]);
  });

  it('liest die Eingabe der Pflege so zurück, wie sie angezeigt wird, und lehnt anderes ab', () => {
    expect(fensterAus(fensterText(DUESSELDORF))).toEqual(DUESSELDORF);
    const leer = { winter: '', fruehling: '', sommer: '', herbst: '' };
    expect(fensterAus({ ...leer, sommer: '8:00 bis 9:15 Uhr, 11:00-13:00' })).toEqual([
      { jahreszeit: 'sommer', von: '08:00', bis: '09:15' },
      { jahreszeit: 'sommer', von: '11:00', bis: '13:00' },
    ]);
    expect(fensterAus({ ...leer, winter: 'abends' })).toBeNull();
  });
});

describe('Hochlastzeiten: Meldung an VoltPilot', () => {
  it('stellt ein fehlendes Jahr unter „Braucht dich“ und führt in den Katalog', () => {
    const [zeile] = uebersichtBrauchtDich({
      edgeFleet: [], fernwartungBoxen: [], werkstatt: null, pending: [],
      hochlastFehlt: [{ netzbetreiberId: 'n1', netzbetreiber: 'Netz Ellerbrück', netzebene: 'ms_ns', jahr: 2028 }],
    }, new Date('2027-11-01T08:00:00Z'));

    expect(zeile.box).toBe('Netz Ellerbrück');
    expect(zeile.grund).toBe('Hochlastzeiten 2028 fehlen · Umspannung Mittel-/Niederspannung');
    expect(zeile.route).toMatchObject({ page: 'katalog', katalogSektion: 'hochlast' });
  });
});

describe('Hochlastzeiten: Satz im Speicher-Blatt', () => {
  // VOE-616: das Blatt sagt nur, was zur Uhrzeit noch stimmt.
  const betrieb = { naechstes: { beginn: '2027-01-18T16:00:00Z', ende: '2027-01-18T18:00:00Z' } } as Betrieb;

  it('kündigt die Vorsorge nur vor dem Fenster an', () => {
    expect(modellHinweis(betrieb, new Date('2027-01-18T15:59:00Z'))).toContain('Für 17:00 hält er genug Strom bereit.');
    expect(modellHinweis(betrieb, new Date('2027-01-18T17:10:00Z'))).toBe(
      'Außerhalb der Hochlastzeiten arbeitet der Speicher für Ihren Eigenverbrauch.',
    );
  });
});
