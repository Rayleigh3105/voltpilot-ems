// Wunsch: Netzentgelt nach Uhrzeit (§ 14a Modul 3) im Portal wählen und zeigen. Die Stufen prüfen dieselben
// Vektoren wie Planer und Datenbank, mit den echten Preisblättern 2027 darin.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SiteEarnings } from './api';
import FIXTURES from './erloeseFixtures.json';
import { abrechnung } from './erloeseSeite';
import { planAnnahmen } from './fahrplanAnnahmen';
import {
  anlagenStufe, aufschlagCt, fahrplanZeile, guenstigHeute, laeuftGuenstig, wartetSatz, type Netzentgelt,
  type Quartal,
} from './netzentgelt';
import { eigenAusFormular, eigenFormular, fensterAusText } from './netzentgeltEingabe';
import { fragen } from './steuerartDialog';
import { auftragSatz, ladepunktPausenGrund, unterzeile, type Reihen } from './steuerung/bild';

type Blatt = Omit<Quartal, 'jahr' | 'status' | 'stand' | 'preisblattUrl'>;
interface Fall { fall: string; slot: string; ustPct: number; aufschlagCtKwh: number; netz?: string }
const VEKTOREN = JSON.parse(readFileSync(
  resolve(__dirname, '../../../docs/contracts/netzentgelt-modul3-vectors.json'), 'utf8',
)) as {
  netze: Record<string, { jahr: number; quartale: Blatt[] }>;
  eigen: Omit<Blatt, 'quartal' | 'aktiv'> & { quartale: number[] };
  faelle: Fall[];
};

const voll = (q: Blatt, jahr: number): Quartal => ({ ...q, jahr, status: 'endgueltig', stand: '', preisblattUrl: null });
const netz = (name: string) => VEKTOREN.netze[name].quartale.map((q) => voll(q, VEKTOREN.netze[name].jahr));
const vonHand = [1, 2, 3, 4].map((quartal) =>
  voll({ ...VEKTOREN.eigen, quartal, aktiv: VEKTOREN.eigen.quartale.includes(quartal) }, 2027));

const wahl = (name: string, over: Partial<Netzentgelt> = {}): Netzentgelt => ({
  gewaehlt: true, jeGewaehlt: true, eigen: null, netzbetreiberId: 'n', netzbetreiber: 'N', moeglich: true,
  quartale: netz(name), ersatzJahr: null, vorlaeufig: false, ustPct: 19, anschlussNetzbetreiber: null,
  vorschlagNetzbetreiberId: null, guenstigNachNetz: true, quelle: '', geplant: [], ...over,
});

/** Berliner Winterzeit. */
const um = (zeit: string) => new Date(`2027-01-15T${zeit}:00+01:00`);

describe('Stufen je Viertelstunde', () => {
  it.each(VEKTOREN.faelle.map((f) => [f.fall, f] as const))('%s', (_name, f) => {
    expect(aufschlagCt(f.netz ? netz(f.netz) : vonHand, f.ustPct, new Date(f.slot))).toBeCloseTo(f.aufschlagCtKwh, 3);
  });

  it('zahlt eine Anlage die Stufe erst ab dem Tag, ab dem die Wahl gilt', () => {
    const m = wahl('nergie', { gewaehlt: false, geplant: [{ gueltigAb: '2027-01-16', gewaehlt: true }] });
    expect(anlagenStufe(m, um('18:00'))).toBeNull();
    expect(anlagenStufe(m, new Date('2027-01-16T18:00:00+01:00'))).toBe('ht');
  });
});

describe('Der Satz im Fahrplan', () => {
  it('nennt Zeiten und Abstand mit Umsatzsteuer', () => {
    expect(fahrplanZeile(wahl('nergie'), um('12:00'))).toBe(
      'Je kWh zahlen Sie 17–21 Uhr 6,4 ct mehr, 0–6, 11–15 und 23–24 Uhr 4,0 ct weniger. Der Fahrplan rechnet damit.',
    );
    expect(planAnnahmen({
      planVon: null, slotMinutes: 15, plantKind: 'eigenverbrauch', netzentgelt: fahrplanZeile(wahl('nergie'), um('12:00')),
    }).find((z) => z.key === 'netzentgelt')?.titel).toBe('Netzentgelt nach Uhrzeit');
  });

  it('sagt bei ausgesetztem Quartal, dass der normale Preis gilt, und ohne Wahl nichts', () => {
    expect(fahrplanZeile(wahl('bayernwerk'), um('12:00'))).toBe('In diesem Quartal gilt ganztags der normale Preis.');
    expect(fahrplanZeile(wahl('nergie', { gewaehlt: false }), um('12:00'))).toBeNull();
  });
});

describe('„Günstig“ beim festen Preis folgt den günstigen Netzzeiten', () => {
  it('lädt nur in der günstigen Stufe', () => {
    const m = wahl('nergie');
    expect(laeuftGuenstig(m, um('12:00'), true)).toBe(true);
    expect(laeuftGuenstig(m, um('08:00'), true)).toBe(false);
    expect(wartetSatz(m, um('08:30'))).toBe('Netz ab 11 Uhr günstig');
    expect(wartetSatz(m, um('16:00'))).toBe('Netz ab 23 Uhr günstig');
    expect(guenstigHeute(m, um('16:00'))).toBe('Günstig sind heute 0–6, 11–15 und 23–24 Uhr');
  });

  // Entscheid zu den Geräten ohne günstige Stufe: nur ein Ladepunkt nimmt den normalen Preis.
  it.each([
    ['ausgesetztes Quartal', wahl('bayernwerk')],
    ['nach dem Ende von Modul 3', wahl('nergie', { gewaehlt: false })],
  ])('%s: der Ladepunkt lädt zum normalen Preis, jedes andere Gerät wartet', (_fall, m) => {
    expect(laeuftGuenstig(m, um('08:00'), true)).toBe(true);
    expect(laeuftGuenstig(m, um('08:00'), false)).toBe(false);
  });

  it('nennt und fragt keine Preisgrenze', () => {
    const auftrag = { quelle: 'guenstig', preisgrenzeCtKwh: 24, herkunft: 'kunde' } as const;
    expect(auftragSatz(auftrag, { form: 'leistung', ladepunkt: true, nachNetz: true })).not.toContain('ct');
    expect(auftragSatz(auftrag, { form: 'leistung', ladepunkt: true })).toContain('unter 24');
    expect(fragen('guenstig', true, true)).toEqual([]);
    expect(fragen('freigabe_guenstig', false, true)).toEqual(['mindestlaufzeit', 'sperrzeit']);
    expect(ladepunktPausenGrund('guenstig', 'kein_ueberschuss', 'Netz ab 23 Uhr günstig')).toBe('Netz ab 23 Uhr günstig');
  });
});

describe('Erlöse', () => {
  const geld = FIXTURES.fixtures[0].money as unknown as SiteEarnings;
  it.each([[7.88, '7,88 € gespart'], [-2.4, '2,40 € Mehrkosten'], [null, null]])(
    'nennt %s als %s',
    (betrag, text) => {
      expect(abrechnung({ ...geld, netzentgeltModul3Eur: betrag }).netzentgelt?.replace(/\u00a0/g, ' ') ?? null).toBe(text);
    },
  );
});

describe('Vom Preisblatt eintragen', () => {
  it('liest deutsche Zahlen und Zeiten', () => {
    expect(fensterAusText('17-21, 22:45–6 Uhr')).toBe('17:00-21:00|22:45-06:00');
    expect(eigenAusFormular({
      htCt: '10,78', stCt: '5,39', ntCt: '2,06', htFenster: '17-21', ntFenster: '0-6, 11-15', quartale: [1, 4],
    })).toEqual({ eigen: {
      htCt: 10.78, stCt: 5.39, ntCt: 2.06, htFenster: '17:00-21:00', ntFenster: '00:00-06:00|11:00-15:00', quartale: [1, 4],
    } });
  });

  it('lehnt Zeiten neben dem Viertelstundenraster und fehlende Preise mit einem Satz ab', () => {
    expect(fensterAusText('17:10-18:00')).toBeNull();
    expect(eigenAusFormular(eigenFormular(null))).toHaveProperty('fehler');
  });
});

describe('„Preis jetzt“ in der Steuerung', () => {
  const reihe = <T,>(v: T) => Array.from({ length: 192 }, () => v);
  const rh = {
    preis: reihe(7.5), bezug: reihe(38.4), temp: reihe(3), soc: reihe(95), pv: reihe(0), bat: reihe(0),
    netz: reihe(0), last: reihe(0), abgeregelt: reihe(0), morgenBekannt: false,
  } as unknown as Reihen;

  it('nennt beim festen Preis den eigenen Strompreis statt der Börse', () => {
    const guenstig = { ladepunkt: reihe(false), geraet: reihe(false) };
    expect(unterzeile({ ...rh, guenstig }, 80, false, true).replace(/\u00a0/g, ' ')).toBe('Ihr Strompreis 38,4 ct/kWh · 3 °C draußen');
    expect(unterzeile(rh, 80, false).replace(/\u00a0/g, ' ')).toBe('Börsenpreis 7,5 ct/kWh · 3 °C draußen');
  });
});
