import { describe, expect, it } from 'vitest';
import { MODULE } from './modulKatalog';
import {
  ANGEBOT_SEITEN,
  ANGEBOT_TEXT,
  BASIS_KUNDE,
  MODUL_KUNDE,
  angebotFuer,
  datumAnfrage,
  paketZeilen,
  type ModulAnfrage,
  type ModulSicht,
} from './modulAnfrage';

/**
 * VOE-156, Teil interesse: ein Angebot zeigt nur Fertiges, das die Basis des Kunden nicht enthält; „Ihr Paket“ zählt
 * aktiv, Interesse melden und angefragt; Kundentexte tragen weder das Wort Modul noch einen Preis.
 */
const industrie = (patch: Partial<ModulSicht['ctx']> = {}, rest: Partial<ModulSicht> = {}): ModulSicht => ({
  ctx: {
    basis: 'basis-industrie',
    durchsetzung: true,
    gebuchteModule: [],
    buchbareModule: ['alarme', 'ladepark', 'messstellen-berichte', 'speicher-fahrplan'],
    ...patch,
  },
  angefragt: [],
  ausgeblendet: [],
  ...rest,
});

const anfrage = (modul: string): ModulAnfrage => ({
  id: 'a1', modul, personName: 'Jana Ahrens', angefragtAm: '2027-01-12T09:30:00Z', status: 'angefragt',
  mailStatus: 'gesendet', mailFehler: null, entschiedenAm: null, entschiedenVon: null,
});

/** Seit alle Leistungen fertig sind, wird die Regel an einer auf „nicht fertig“ gestellten geprüft. */
function unfertig(id: string, pruefe: () => void) {
  const m = MODULE.find((x) => x.id === id)!;
  m.fertig = false;
  try {
    pruefe();
  } finally {
    m.fertig = true;
  }
}

describe('Angebot je Seite', () => {
  it('zeigt am Speicher „Ihr Speicher kann mehr“, solange der Fahrplan buchbar ist', () => {
    const a = angebotFuer('steuerung', industrie());
    expect(a?.modul).toBe('speicher-fahrplan');
    expect(a?.text.titel).toBe('Ihr Speicher kann mehr');
    expect(a?.angefragt).toBeNull();
  });

  it('zeigt nichts, wenn die Module nicht durchgesetzt werden: der Kunde hat dann ohnehin alles', () => {
    expect(angebotFuer('steuerung', industrie({ durchsetzung: false }))).toBeNull();
  });

  it('zeigt nichts, was schon gebucht, nicht für die Basis oder nicht buchbar ist', () => {
    expect(angebotFuer('steuerung', industrie({ buchbareModule: ['alarme'] }))).toBeNull();
  });

  it('zeigt nie etwas, das noch nicht fertig ist, auch wenn der Server es nennt', () => unfertig('strings-anomalien', () => {
    expect(angebotFuer('uebersicht', industrie({ buchbareModule: ['strings-anomalien'] }))).toBeNull();
    expect(angebotFuer('uebersicht', industrie({ buchbareModule: ['strings-anomalien', 'messstellen-berichte'] }))?.modul)
      .toBe('messstellen-berichte');
  }));

  it('blendet ein ausgeblendetes Angebot aus, lässt ein angefragtes aber stehen und sagt „angefragt“', () => {
    expect(angebotFuer('steuerung', industrie({}, { ausgeblendet: ['speicher-fahrplan'] }))).toBeNull();
    const a = angebotFuer('steuerung', industrie({}, { ausgeblendet: ['speicher-fahrplan'], angefragt: [anfrage('speicher-fahrplan')] }));
    expect(a?.angefragt?.personName).toBe('Jana Ahrens');
  });

  it('hat je Seite höchstens ein Angebot und kennt zu jeder Leistung einer Seite einen Text', () => {
    for (const ids of Object.values(ANGEBOT_SEITEN)) for (const id of ids) expect(ANGEBOT_TEXT[id]).toBeDefined();
    const alle = industrie({ buchbareModule: ['messstellen-berichte', 'strings-anomalien', 'alarme', 'speicher-fahrplan'] });
    expect(angebotFuer('uebersicht', alle)?.modul).toBe('strings-anomalien');
  });
});

describe('Ihr Paket', () => {
  it('führt die Basis und gebuchte Leistungen als aktiv, den Rest als Interesse melden oder angefragt', () => {
    const z = paketZeilen(industrie(
      { gebuchteModule: ['messstellen-berichte'], buchbareModule: ['alarme', 'ladepark', 'energiemanagement'] },
      { angefragt: [anfrage('ladepark')] },
    ));
    expect(z?.map((x) => [x.name, x.zustand])).toEqual([
      ['Basis Industrie', 'aktiv'],
      ['Messstellen und Berichte', 'aktiv'],
      ['Alarme', 'interesse'],
      ['Ladepark', 'angefragt'],
      ['Energiemanagement', 'interesse'],
    ]);
    expect(z?.find((x) => x.id === 'ladepark')?.angefragtAm).toBe('12.01.2027');
  });

  it('bleibt ohne durchgesetztes Paket leer und lässt Ausgeblendetes in der Liste stehen', () => {
    expect(paketZeilen(industrie({ durchsetzung: false }))).toBeNull();
    expect(paketZeilen(null)).toBeNull();
    const z = paketZeilen(industrie({}, { ausgeblendet: ['alarme'] }));
    expect(z?.map((x) => x.id)).toContain('alarme');
  });

  it('zeigt Nicht-Fertiges nicht, auch wenn der Server es als buchbar nennt', () => unfertig('strings-anomalien', () => {
    const z = paketZeilen(industrie({ buchbareModule: ['strings-anomalien'] }));
    expect(z?.map((x) => x.id)).toEqual(['basis-industrie']);
  }));
});

describe('Datum und Wörter', () => {
  it('rechnet den Zeitpunkt auf den Berliner Tag: 23:30 UTC im Januar ist schon der nächste Tag', () => {
    expect(datumAnfrage('2027-01-12T23:30:00Z')).toBe('13.01.2027');
    expect(datumAnfrage('2027-01-12T09:30:00Z')).toBe('12.01.2027');
  });

  it('kein Wort Modul und kein Preis in den Kundentexten', () => {
    const texte = [
      ...Object.values(BASIS_KUNDE), ...Object.values(MODUL_KUNDE),
      ...Object.values(ANGEBOT_TEXT).flatMap((t) => [t.titel, t.text]),
      ...MODULE.map((m) => m.name),
    ].join(' ');
    expect(texte).not.toMatch(/Modul|€|Euro|kostet|\d\s*(ct|Cent)\b/i);
  });
});
