import { describe, expect, it } from 'vitest';
import { ausstattungFaehigkeiten, type AnlageAusstattung, type AusstattungArtId, type AusstattungQuelle } from './ausstattung';
import {
  ausdruecklichAngegeben,
  autarkieSatz,
  eigenerStrom,
  ersterGeraetSchritt,
  nurErzeugungOhnePrognose,
  nurMessen,
  ohnePrognoseArten,
  ohnePrognoseSatz,
  portfolioErsteZahl,
  prognoseMitSonne,
  prognoseSymbol,
  reihenfolgeTitel,
  speistEin,
  type AusstattungStand,
} from './ausstattungFlaechen';

/** Eine Antwort der Route, wie sie der Server rechnet (Fähigkeiten aus den Arten, Vertrag §3). */
function stand(arten: AusstattungArtId[] | null, quelle: AusstattungQuelle = 'angabe'): AnlageAusstattung {
  return {
    arten,
    quelle: arten == null ? 'unbekannt' : quelle,
    angabe: quelle === 'angabe' && arten ? { arten, angegebenAm: '2026-12-08T13:00:00Z' } : null,
    abgeleitet: [],
    faehigkeiten: ausstattungFaehigkeiten(arten),
  };
}

// Die drei Prüffälle des Konzepts (Bericht „Prüffälle“) und der Bestand ohne Angabe.
const ENGELHARDT = stand(['bhkw']);
const PV_HAUSHALT = stand(['solar', 'batteriespeicher', 'wallbox']);
const OHNE_PV = stand(['wallbox', 'waermepumpe']);
const UNBEKANNT = stand(null);
const BESTAND_ABGELEITET = stand(['solar', 'batteriespeicher'], 'abgeleitet');

describe('ausstattungFlaechen · Prüffall Engelhardt (Biogas-BHKW, Direktvermarktung)', () => {
  it('Bereich „Prognose“ entfällt (AK-3 A), das Zeichen ist keine Sonne', () => {
    expect(nurErzeugungOhnePrognose(ENGELHARDT)).toBe(true);
    expect(prognoseSymbol(ENGELHARDT)).toBe('chart');
    expect(prognoseMitSonne(ENGELHARDT)).toBe(false);
  });
  it('sagt ehrlich, dass es für ein BHKW keine Prognose gibt', () => {
    expect(ohnePrognoseArten(ENGELHARDT)).toEqual(['BHKW / Biogas']);
    expect(ohnePrognoseSatz(ENGELHARDT)).toBe('Für BHKW / Biogas rechnet VoltPilot noch keine Prognose.');
  });
  it('Aufbau: „Anlagensteuerung verbinden“, Einspeisung bleibt (die Anlage erzeugt)', () => {
    expect(ersterGeraetSchritt(ENGELHARDT)).toBe('Anlagensteuerung verbinden');
    expect(speistEin(ENGELHARDT)).toBe(true);
  });
  it('Wörter: eigener Strom statt Sonne, Einspeisung im Portfolio', () => {
    expect(eigenerStrom(ENGELHARDT)).toBe('erzeugung');
    expect(autarkieSatz(ENGELHARDT)).toBe('Ihres Stroms kam heute aus eigener Erzeugung');
    expect(reihenfolgeTitel(ENGELHARDT)).toBe('Wer bekommt den eigenen Strom zuerst?');
    expect(portfolioErsteZahl(ENGELHARDT)).toBe('einspeisung');
  });
});

describe('ausstattungFlaechen · Gegenprobe PV-Haushalt (Solar, Speicher, Wallbox)', () => {
  it('alles wie bisher: Sonne, Prognose mit Sonne, Wechselrichter', () => {
    expect(nurErzeugungOhnePrognose(PV_HAUSHALT)).toBe(false);
    expect(prognoseSymbol(PV_HAUSHALT)).toBe('sun');
    expect(prognoseMitSonne(PV_HAUSHALT)).toBe(true);
    expect(ohnePrognoseSatz(PV_HAUSHALT)).toBeNull();
    expect(ersterGeraetSchritt(PV_HAUSHALT)).toBeNull();
    expect(speistEin(PV_HAUSHALT)).toBe(true);
    expect(autarkieSatz(PV_HAUSHALT)).toBe('Ihres Stroms kam heute aus eigener Sonne');
    expect(reihenfolgeTitel(PV_HAUSHALT)).toBe('Wer bekommt Sonnenstrom zuerst?');
    expect(portfolioErsteZahl(PV_HAUSHALT)).toBe('sonne');
  });
});

describe('ausstattungFlaechen · Gegenprobe Haushalt ohne PV (Wärmepumpe, Wallbox)', () => {
  it('Prognose bleibt (Verbrauch), aber ohne Sonne', () => {
    expect(nurErzeugungOhnePrognose(OHNE_PV)).toBe(false);
    expect(prognoseSymbol(OHNE_PV)).toBe('chart');
    expect(prognoseMitSonne(OHNE_PV)).toBe(false);
    expect(ohnePrognoseSatz(OHNE_PV)).toBeNull();
  });
  it('Aufbau: „Erstes Gerät verbinden“, keine Einspeisung', () => {
    expect(ersterGeraetSchritt(OHNE_PV)).toBe('Erstes Gerät verbinden');
    expect(speistEin(OHNE_PV)).toBe(false);
  });
  it('ohne eigene Erzeugung: kein „eigener Strom“ - die Wörter sagen, was die Zahl ist', () => {
    expect(eigenerStrom(OHNE_PV)).toBe('keiner');
    expect(autarkieSatz(OHNE_PV)).toBe('Ihres Stroms kam heute nicht aus dem Netz');
    expect(reihenfolgeTitel(OHNE_PV)).toBe('Wer bekommt Strom zuerst?');
  });
  it('Portfolio zeigt den Verbrauch', () => {
    expect(portfolioErsteZahl(OHNE_PV)).toBe('verbrauch');
  });
});

describe('ausstattungFlaechen · Bestand: nichts verschlechtert sich', () => {
  it('unbekannt (kein Beleg) und nicht geladen: jede Ableitung wie vorher', () => {
    for (const a of [UNBEKANNT, null, undefined] as AusstattungStand[]) {
      expect(nurErzeugungOhnePrognose(a)).toBe(false);
      expect(prognoseSymbol(a)).toBe('sun');
      expect(prognoseMitSonne(a)).toBe(true);
      expect(ohnePrognoseSatz(a)).toBeNull();
      expect(ersterGeraetSchritt(a)).toBeNull();
      expect(speistEin(a)).toBe(true);
      expect(eigenerStrom(a)).toBe('sonne');
      expect(reihenfolgeTitel(a)).toBe('Wer bekommt Sonnenstrom zuerst?');
      expect(portfolioErsteZahl(a)).toBe('sonne');
      expect(ausdruecklichAngegeben(a)).toBe(false);
    }
  });
  it('abgeleitet ist keine ausdrückliche Angabe: die Katalog-Kacheln bleiben wie heute (AK-5 A)', () => {
    expect(ausdruecklichAngegeben(BESTAND_ABGELEITET)).toBe(false);
    expect(ausdruecklichAngegeben(PV_HAUSHALT)).toBe(true);
    // Die übrigen Ableitungen lesen auch den abgeleiteten Bestand (AK-8 A) - hier unverändert PV.
    expect(prognoseSymbol(BESTAND_ABGELEITET)).toBe('sun');
    expect(reihenfolgeTitel(BESTAND_ABGELEITET)).toBe('Wer bekommt Sonnenstrom zuerst?');
  });
});

describe('ausstattungFlaechen · Wind und Wasserkraft ehrlich ohne Prognose (AK-2 A)', () => {
  it('Wind mit Heizstab: Prognose bleibt (Verbrauch), Satz nennt Wind', () => {
    const a = stand(['wind', 'heizstab']);
    expect(nurErzeugungOhnePrognose(a)).toBe(false);
    expect(ohnePrognoseSatz(a)).toBe('Für Wind rechnet VoltPilot noch keine Prognose.');
    expect(ersterGeraetSchritt(a)).toBe('Anlagensteuerung verbinden');
  });
  it('nur Wind und Wasserkraft: Bereich entfällt, Satz zählt beide auf', () => {
    const a = stand(['wind', 'wasserkraft']);
    expect(nurErzeugungOhnePrognose(a)).toBe(true);
    expect(ohnePrognoseSatz(a)).toBe('Für Wind und Wasserkraft rechnet VoltPilot noch keine Prognose.');
  });
  it('Solar und BHKW gemischt: Sonne bleibt, das BHKW wird ehrlich genannt, eigener Strom statt Sonnenstrom', () => {
    const a = stand(['solar', 'bhkw']);
    expect(nurErzeugungOhnePrognose(a)).toBe(false);
    expect(prognoseSymbol(a)).toBe('sun');
    expect(ohnePrognoseSatz(a)).toBe('Für BHKW / Biogas rechnet VoltPilot noch keine Prognose.');
    expect(eigenerStrom(a)).toBe('erzeugung');
    expect(ersterGeraetSchritt(a)).toBeNull();
  });
  it('BHKW mit Speicher erzeugt nicht „nur“: der Bereich bleibt', () => {
    expect(nurErzeugungOhnePrognose(stand(['bhkw', 'batteriespeicher']))).toBe(false);
  });
});

describe('ausstattungFlaechen · nurMessen (Steuerung entfällt)', () => {
  it('nur Verbrauch misst nur; Wallbox, Speicher, BHKW und Unbekannt nicht', () => {
    expect(nurMessen(stand(['nur_verbrauch']))).toBe(true);
    expect(nurMessen(stand(['solar']))).toBe(true);
    for (const a of [OHNE_PV, ENGELHARDT, PV_HAUSHALT, UNBEKANNT, BESTAND_ABGELEITET, null, undefined]) {
      expect(nurMessen(a)).toBe(false);
    }
  });
});
