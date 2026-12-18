import { describe, expect, it } from 'vitest';
import {
  anlageBereiche,
  darfSteuern,
  ebenenBereiche,
  misst,
  paketAus,
  paketFlaechen,
  paketLandung,
  steuerungSchlank,
  surfaceImPaket,
  tabsFor,
  anlageSidebar,
  type EbenenLesemodell,
} from './ebenenNav';
import type { Paket } from './modulKatalog';
import { anlageSurface } from './surface';
import { ahrenbergFunktionen } from './test/funktionenFixtures';
import { werkAhrenberg, werkLindach } from './test/standorteFixtures';

/**
 * Quelle: VOE-156, Teil „Portal zeigt nur, was zum Paket gehört" - Basis Zuhause: Cockpit, Verlauf, Steuerung, Anlage;
 * Basis Industrie: kein Messen, Auswerten, Nachweisen, keine Steuerung; Direktlink außerhalb des Pakets landet auf der
 * nächsten sinnvollen Seite.
 */
const ZUHAUSE: Paket = { basis: 'basis-zuhause', gebucht: [] };
const INDUSTRIE: Paket = { basis: 'basis-industrie', gebucht: [] };

/** Ein Haus mit Speicher, Wallbox und PV - die Anlage, die ohne Paket Fahrplan, Laden, Regeln und Prognose zeigt. */
const HAUS = anlageSurface({
  entities: [
    { id: 'sp', entityType: 'battery-hybrid', capabilities: { measure: [{ channel: 'soc_pct' }] } },
    { id: 'cp', entityType: 'ev-charger', capabilities: { measure: [{ channel: 'power_kw' }] } },
  ],
  signals: { hasStorage: true, hasPv: true, activeStrategyNodeTypes: [] },
  config: { plantKind: 'eigenverbrauch', tarifArt: 'dynamisch', leistungspreisEurKw: 120 },
});

const schluessel = (s: Parameters<typeof anlageBereiche>[0]) => anlageBereiche(s, 0, null, false, 'endkunde', 1).map((b) => b.key);

describe('paketAus', () => {
  it('schränkt nichts ein, solange die Durchsetzung aus ist oder die Basis fehlt', () => {
    expect(paketAus({ basis: 'basis-zuhause', durchsetzung: false, gebuchteModule: [] })).toBeNull();
    expect(paketAus({ basis: null, durchsetzung: true, gebuchteModule: [] })).toBeNull();
    expect(paketAus(null)).toBeNull();
  });
  it('nimmt Basis und gebuchte Leistungen mit, wenn sie gilt', () => {
    expect(paketAus({ basis: 'basis-industrie', durchsetzung: true, gebuchteModule: ['alarme'] })).toEqual({
      basis: 'basis-industrie',
      gebucht: ['alarme'],
    });
  });
});

describe('darfSteuern - die Regel folgt dem Ziel des Befehls', () => {
  it('Zuhause steuert Wallbox und Heizstab, sonst nichts', () => {
    expect(darfSteuern(ZUHAUSE, 'wallbox')).toBe(true);
    expect(darfSteuern(ZUHAUSE, 'heizstab')).toBe(true);
    expect(darfSteuern(ZUHAUSE, 'speicher')).toBe(false);
    expect(darfSteuern(ZUHAUSE, 'anderes')).toBe(false);
    expect(darfSteuern(ZUHAUSE, 'erzeuger')).toBe(false);
  });
  it('Industrie steuert in der Basis nichts', () => {
    for (const ziel of ['wallbox', 'heizstab', 'speicher', 'erzeuger', 'anderes'] as const) {
      expect(darfSteuern(INDUSTRIE, ziel)).toBe(false);
    }
  });
  it('ein gebuchtes Paket öffnet genau sein Ziel', () => {
    expect(darfSteuern({ ...INDUSTRIE, gebucht: ['ladepark'] }, 'wallbox')).toBe(true);
    expect(darfSteuern({ ...INDUSTRIE, gebucht: ['ladepark'] }, 'heizstab')).toBe(false);
    expect(darfSteuern({ ...ZUHAUSE, gebucht: ['speicher-fahrplan'] }, 'speicher')).toBe(true);
  });
  it('ohne Paket darf alles', () => {
    expect(darfSteuern(null, 'anderes')).toBe(true);
  });
});

describe('Basis Zuhause: Cockpit, Verlauf, Steuerung, Anlage', () => {
  it('ohne Paket zeigt dasselbe Haus Fahrplan, Laden und Regeln (Bestand unverändert)', () => {
    const bereiche = anlageBereiche(HAUS, 0, null, false, 'endkunde', 1);
    expect(bereiche.map((b) => b.key)).toContain('fahrplan');
    expect(bereiche.find((b) => b.key === 'steuerung')?.tabs.map((t) => t.key)).toEqual(['steuerung', 'laden', 'regeln']);
  });
  it('im Paket bleiben vier Bereiche, die Steuerung ohne Reiter', () => {
    const s = surfaceImPaket(HAUS, ZUHAUSE);
    expect(schluessel(s)).toEqual(['cockpit', 'verlauf', 'steuerung', 'anlage']);
    expect(tabsFor(anlageSidebar(s, 0, null, false, 'endkunde', 1), 'steuerung')).toEqual([]);
  });
  it('mit gebuchtem Fahrplan kommt der Fahrplan wieder', () => {
    const s = surfaceImPaket(HAUS, { ...ZUHAUSE, gebucht: ['speicher-fahrplan'] });
    expect(schluessel(s)).toContain('fahrplan');
  });
  it('die Steuerung ist schlank, bis Fahrplan oder Regeln gebucht sind', () => {
    expect(steuerungSchlank(ZUHAUSE)).toBe(true);
    expect(steuerungSchlank({ ...ZUHAUSE, gebucht: ['weitere-geraete-regeln'] })).toBe(false);
    expect(steuerungSchlank({ ...ZUHAUSE, gebucht: ['speicher-fahrplan'] })).toBe(false);
    expect(steuerungSchlank(null)).toBe(false);
  });
  it('der Zuschnitt nimmt Ansichten und Cockpit-Blöcke ohne Seite mit, nicht nur den Reiter', () => {
    const s = surfaceImPaket(HAUS, ZUHAUSE);
    expect(s.deepViews).not.toContain('fahrplan');
    expect(s.deepViews).not.toContain('ladevorgaenge');
    expect(s.deepViews).not.toContain('prognosequalitaet');
    expect(s.deepViews).toContain('telemetrie-historie');
  });
});

describe('Basis Industrie: Übersicht, Cockpit, Verlauf, Anlage', () => {
  it('die Anlage hat keinen Bereich Steuerung und keine Erlöse', () => {
    const s = surfaceImPaket(HAUS, INDUSTRIE);
    expect(schluessel(s)).toEqual(['cockpit', 'verlauf', 'anlage']);
    expect(s.deepViews).not.toContain('erloes-historie');
  });
  it('kein Standort misst ohne gebuchte Messstellen: nur Übersicht und Standorte, nichts zum Messen oder Auswerten', () => {
    const lm: EbenenLesemodell = {
      standorte: [werkAhrenberg(), werkLindach()],
      funktionen: ahrenbergFunktionen(),
      kennzahlen: [],
      bewertung: true,
      verbesserung: true,
      energiemanagement: true,
    };
    expect(misst(lm, werkAhrenberg().id)).toBe(true);
    const keys = (l: EbenenLesemodell) => ebenenBereiche({ art: 'unternehmen' }, l).map((b) => b.key);
    expect(keys({ ...lm, paket: INDUSTRIE })).toEqual(['uebersicht', 'standorte']);
    expect(misst({ ...lm, paket: INDUSTRIE }, werkAhrenberg().id)).toBe(false);
    expect(keys({ ...lm, paket: { ...INDUSTRIE, gebucht: ['messstellen-berichte'] } })).toContain('berichte');
  });
});

describe('Direktlink außerhalb des Pakets', () => {
  it('landet in Zuhause auf der Steuerung, mit einem Satz ohne das Wort Modul', () => {
    const l = paketLandung('fahrplan', ZUHAUSE);
    expect(l?.sub).toBe('steuerung');
    expect(l?.hinweis).toMatch(/gehört nicht zu Ihrem Angebot/);
    expect(l?.hinweis).not.toMatch(/modul/i);
  });
  it('landet in Industrie auf dem Verlauf, weil es dort keine Steuerung gibt', () => {
    expect(paketLandung('regeln', INDUSTRIE)?.sub).toBe('messwerte');
    expect(paketLandung('laden', INDUSTRIE)?.sub).toBe('messwerte');
  });
  it('lässt Seiten im Paket und jede Seite ohne Paket stehen', () => {
    expect(paketLandung('steuerung', ZUHAUSE)).toBeNull();
    expect(paketLandung('messwerte', INDUSTRIE)).toBeNull();
    expect(paketLandung('fahrplan', null)).toBeNull();
    expect(paketLandung('fahrplan', { ...ZUHAUSE, gebucht: ['speicher-fahrplan'] })).toBeNull();
  });
  it('jede Seite, die das Paket sperrt, hat eine Fläche im Katalog der Flächen', () => {
    expect(Object.keys(paketFlaechen(ZUHAUSE)).sort()).toEqual(Object.keys(paketFlaechen(null)).sort());
  });
});
