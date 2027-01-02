import { describe, expect, it } from 'vitest';
import type { SiteComponentTemplate } from './api';
import { keineVorlageHinweis } from './anlegenFlow';
import type { AufbauBaum } from './aufbauBaum';
import { ausstattungFaehigkeiten, type AnlageAusstattung, type AusstattungArtId } from './ausstattung';
import {
  SCHALTER_HINWEIS,
  WALLBOX_MARKE_PRAEFIX,
  WALLBOX_MODELL_HINWEIS,
  WEGE,
  alsModellAngeboten,
  einrichtenUnterzeile,
  katalogAnsicht,
  katalogFunde,
  katalogChips,
  katalogEinstieg,
  KATALOG_EINSTIEG,
  kategorieVon,
  markenEintraege,
  modellTitel,
  wahlFuer,
  type KatalogAnsicht,
  type KatalogEingabe,
  type KatalogFund,
} from './geraeteKatalog';
import type { ComponentTemplate } from './komponentenAssistent';

const tpl = (o: Partial<ComponentTemplate> & Pick<ComponentTemplate, 'templateRef' | 'brand' | 'brandLabel' | 'modelLabel'>): ComponentTemplate => ({
  kind: 'builtin',
  version: 1,
  model: o.modelLabel.toLowerCase(),
  communication: 'solarman_v5',
  communicationLabel: 'Solarman-V5 (WiFi-Datenlogger, TCP 8899)',
  deviceType: 'inverter',
  ...o,
});

const DEYE = ['SUN-5K-SG04LP3-EU', 'SUN-8K-SG04LP3-EU', 'SUN-12K-SG04LP3-EU'].map((m) =>
  tpl({ templateRef: `builtin:deye:${m}`, brand: 'deye', brandLabel: 'Deye', modelLabel: m }),
);
const KACO = [
  tpl({ templateRef: 'builtin:kaco:bp10', brand: 'kaco', brandLabel: 'KACO', modelLabel: 'blueplanet 10.0 TL3', communication: 'sunspec_tcp', communicationLabel: 'SunSpec Modbus TCP (TCP 502)' }),
  tpl({ templateRef: 'builtin:kaco:hy10', brand: 'kaco', brandLabel: 'KACO', modelLabel: 'blueplanet hybrid 10.0 NH3 M3', communication: 'kaco_http', communicationLabel: 'App-Schnittstelle der Kommunikationseinheit (HTTP 8484)' }),
];
const GOE = tpl({ templateRef: 'builtin:goe:charger', brand: 'go-e', brandLabel: 'go-e', modelLabel: 'go-e Charger', deviceType: 'wallbox', communication: 'goe_http_api', communicationLabel: 'go-e HTTP API v2 (HTTP/JSON)' });
const SHELLY = tpl({ templateRef: 'builtin:shelly:relais', brand: 'shelly', brandLabel: 'Shelly', modelLabel: 'Shelly Relais / Schaltaktor', deviceType: 'switch', communication: 'shelly_http', communicationLabel: 'Shelly HTTP API (lokal)' });
const EBYTE = tpl({ templateRef: 'builtin:ebyte:m31', brand: 'ebyte', brandLabel: 'Ebyte', modelLabel: 'M31-AXAX8080G-U (8 Eingänge, 8 Relais)', deviceType: 'io_module', communication: 'ebyte_modbus_tcp', communicationLabel: 'Modbus TCP (lokal)' });
const OHNE_TYP = tpl({ templateRef: 'certified:x', brand: 'acme', brandLabel: 'ACME', modelLabel: 'Messgerät X', deviceType: null });

const ALLE = [...DEYE, ...KACO, GOE, SHELLY, EBYTE];

const VORLAGE: SiteComponentTemplate = {
  templateRef: 'site:wp',
  version: 1,
  label: 'Wärmepumpe Keller',
  communication: 'modbus_baukasten',
  channels: [{}, {}, {}],
};

const FUND: KatalogFund = {
  quelle: {
    id: 'src-7',
    role: 'pv-generation',
    brand: 'fronius',
    model: null,
    label: null,
    roleLabel: 'Erzeuger',
    summary: 'Erzeuger · 192.0.2.31',
    suggestedType: 'producer',
  },
  titel: 'Fronius gefunden',
  unterzeile: 'Erzeuger · 192.0.2.31',
  boxName: 'Box Scheune',
};

const ansicht = (o: Partial<KatalogEingabe> = {}): KatalogAnsicht =>
  katalogAnsicht({ templates: ALLE, vorlagen: [VORLAGE], funde: [FUND], q: '', chip: 'alle', marke: null, ...o });
const gruppen = (a: KatalogAnsicht) => a.gruppen.map((g) => `${g.titel}: ${g.eintraege.map((x) => x.titel).join(', ')}`);

describe('kategorieVon', () => {
  it('ordnet nach der Gerätetyp-Dimension - ohne Typ nie geraten', () => {
    expect(kategorieVon(DEYE[0])).toBe('wr');
    expect(kategorieVon(GOE)).toBe('laden');
    expect(kategorieVon(SHELLY)).toBe('schalten');
    expect(kategorieVon(EBYTE)).toBe('schalten');
    expect(kategorieVon(tpl({ ...GOE, deviceType: 'meter' }))).toBe('zaehler');
    expect(kategorieVon(OHNE_TYP)).toBe('weitere');
  });

  it('nennt die Marke nur, wenn das Modell sie nicht schon trägt', () => {
    expect(modellTitel(DEYE[2])).toBe('Deye SUN-12K-SG04LP3-EU');
    expect(modellTitel(GOE)).toBe('go-e Charger');
    expect(modellTitel(SHELLY)).toBe('Shelly Relais / Schaltaktor');
  });
});

describe('katalogChips', () => {
  it('zählt je Art - die Wege ohne Vorlage zählen mit, die Batterie ohne Modell trägt keine Zahl', () => {
    const chips = katalogChips(ALLE, [VORLAGE]);
    expect(chips.map((c) => `${c.label} ${c.anzahl ?? '-'}`)).toEqual([
      'Alle -',
      'Wechselrichter 5',
      // Zwölf Marken und „Andere Wallbox“.
      'Laden 13',
      // Der Shelly-Schalter zählt nicht: als Modell steht er nicht im Katalog (VoltPilotGATE, 02.11.2026).
      'Schalten 1',
      'Batterie -',
      'Zähler -',
      // Modbus, die Anlagensteuerung (S3) und die eine eigene Vorlage.
      'Selbst beschreiben 3',
    ]);
  });

  it('zeigt „Weitere Geräte" nur, wenn es Vorlagen ohne Typ gibt', () => {
    expect(katalogChips([...ALLE, OHNE_TYP], []).map((c) => c.id)).toContain('weitere');
    expect(katalogChips(ALLE, []).map((c) => c.id)).not.toContain('weitere');
  });
});

describe('katalogAnsicht — blättern', () => {
  it('zeigt unter „Alle" zuerst das Gemeldete, dann die Arten - Wechselrichter nach Marke (K1)', () => {
    const a = ansicht();
    expect(gruppen(a)).toEqual([
      'Von Ihrer Box gemeldet: Fronius gefunden',
      'Wechselrichter: Deye, KACO',
      'Wallbox nach Marke: ABL, Alfen, Alpitronic, Ambibox, Bender, go-e, Hardy Barth, Heidelberg, Amperfied, KEBA, Mennekes, Spelsberg, Webasto, Andere Wallbox',
      'Schalten: Ebyte M31-AXAX8080G-U (8 Eingänge, 8 Relais)',
      'Selbst beschreiben: Modbus-TCP-Gerät, Wärmepumpe Keller',
      'Weitere Geräte: Anlagensteuerung (SPS mit VoltPilot-Bild)',
    ]);
    expect(a.gruppen[1].rechts).toBe('5 Modelle');
    // Kein Hinweis-Kasten über allem - das Ehrliche zum Zähler steht unter „Zähler".
    expect(a.hinweis).toBeNull();
  });

  it('beschreibt eine Marke mit Zahl und Anbindung in Kundenworten', () => {
    const [deye, kaco] = markenEintraege([...DEYE, ...KACO]);
    expect(deye.zusatz).toBe('3 Modelle · Solarman-Logger (WLAN-Stick)');
    expect(kaco.zusatz).toBe('2 Modelle · verschiedene Anschlüsse');
  });

  it('klappt eine Marke zu ihren Modellen auf - mit Rückweg', () => {
    const a = ansicht({ chip: 'wr', marke: 'deye' });
    expect(gruppen(a)).toEqual(['Deye: Deye SUN-12K-SG04LP3-EU, Deye SUN-5K-SG04LP3-EU, Deye SUN-8K-SG04LP3-EU']);
    expect(a.zurueck).toBe('Wechselrichter');
  });

  it('sagt beim Zähler ehrlich, dass es keine Vorlage gibt, und bietet das messende Gerät an (K2)', () => {
    const a = ansicht({ chip: 'zaehler' });
    expect(a.hinweis).toBe(keineVorlageHinweis('zaehler'));
    expect(a.gruppen[0].titel).toBe('Gerät wählen, über das gemessen wird');
    expect(a.gruppen[0].eintraege.map((e) => e.titel)).toEqual(['Deye', 'Ebyte', 'KACO', 'Shelly']);
  });

  it('erklärt Laden, das I/O-Modul und die fehlenden Batterie-Modelle', () => {
    expect(ansicht({ chip: 'laden' }).hinweis).toBeNull();
    expect(ansicht({ chip: 'schalten' }).hinweis).toMatch(/jeden Ausgang einem Verbraucher/);
    expect(ansicht({ chip: 'batterie' }).hinweis).toMatch(/Fertige Batterie-Modelle gibt es im Katalog noch nicht/);
    expect(ansicht({ chip: 'batterie' }).gruppen).toEqual([]);
  });

  // Ein einzelner Schaltausgang als eigenes Gerät wäre ein Messgerät ohne Rolle, das die Box nicht anwendet
  // (VoltPilotGATE, 02.11.2026: „Heizstab“, „Phase 2“, „Phase 3“). Der Katalog bietet den Schalter deshalb nicht als
  // Modell an und sagt, wo er stattdessen entsteht - über „Zähler" bleibt er das Gerät, über das gemessen wird.
  it('bietet einen Schalter nicht als Modell an und nennt den Weg über „Geräte suchen“', () => {
    const schalten = ansicht({ chip: 'schalten' });
    expect(gruppen(schalten)).toEqual(['Schalten: Ebyte M31-AXAX8080G-U (8 Eingänge, 8 Relais)']);
    expect(schalten.hinweis).toContain(SCHALTER_HINWEIS);
    expect(schalten.hinweis).toMatch(/jeden Ausgang einem Verbraucher/);
    expect(ansicht({ chip: 'schalten', templates: [SHELLY] }).hinweis).toBe(SCHALTER_HINWEIS);

    const suche = ansicht({ q: 'Shelly' });
    expect(suche.gruppen.flatMap((g) => g.eintraege.map((e) => e.titel))).not.toContain('Shelly Relais / Schaltaktor');
    expect(suche.hinweis).toBe(SCHALTER_HINWEIS);
    expect(ansicht({ chip: 'alle', marke: 'shelly' }).gruppen.flatMap((g) => g.eintraege)).toHaveLength(0);

    expect(alsModellAngeboten(SHELLY, 'alle')).toBe(false);
    expect(alsModellAngeboten(SHELLY, 'zaehler')).toBe(true);
    expect(alsModellAngeboten(EBYTE, 'schalten')).toBe(true);
  });

  it('zeigt unter „Selbst beschreiben" den Modbus-Weg, die Anlagensteuerung (S3) und die Verwaltung eigener Vorlagen (K4)', () => {
    const a = ansicht({ chip: 'selbst' });
    // Konzept Anlagenarten S3: die Anlagensteuerung (BHKW, PV mit SPS) steht hinter „Anderes Gerät“, nicht nur in der Suche.
    expect(gruppen(a)).toEqual(['Selbst beschreiben: Modbus-TCP-Gerät, Anlagensteuerung (SPS mit VoltPilot-Bild)']);
    expect(a.vorlagenVerwalten).toBe(true);
    expect(wahlFuer(a.gruppen[0].eintraege[1], 'selbst')).toEqual({ art: 'weg', weg: 'anlagensteuerung' });
  });

  it('sagt beim OCPP-Weg, dass sich die Säule selbst meldet', () => {
    expect(WEGE.ocpp.zusatz).toMatch(/meldet sich selbst bei Ihrer Box/);
    expect(WEGE.ocpp.zusatz).not.toMatch(/wählt/);
  });
});

describe('katalogAnsicht — Suche', () => {
  it('findet ein Modell in jeder Schreibweise', () => {
    expect(gruppen(ansicht({ q: 'sun12k' }))).toEqual(['Wechselrichter: Deye SUN-12K-SG04LP3-EU']);
    expect(gruppen(ansicht({ q: 'SUN-12K' }))).toEqual(['Wechselrichter: Deye SUN-12K-SG04LP3-EU']);
  });

  it('findet die Wege über ihre Stichwörter', () => {
    expect(gruppen(ansicht({ q: 'ocpp' }))).toEqual(['Laden: Ladesäule mit OCPP 1.6']);
    // Eine Batterie ohne Hybrid-Wechselrichter bietet der Katalog nicht an: kein Eintrag in der Art „Batterie".
    expect(gruppen(ansicht({ q: 'batterie' })).filter((g) => g.startsWith('Batterie:'))).toEqual([]);
  });

  it('findet eigene Vorlagen und was die Box meldet', () => {
    expect(gruppen(ansicht({ q: 'wärmepumpe' }))).toEqual(['Eigene Vorlagen: Wärmepumpe Keller']);
    expect(gruppen(ansicht({ q: 'fronius' }))).toEqual(['Von Ihrer Box gemeldet: Fronius gefunden']);
  });

  it('schlägt ohne Treffer die Wege vor - nie ein stiller leerer Bereich', () => {
    const a = ansicht({ q: 'gibtsnicht' });
    expect(a.leer).toMatch(/Kein Eintrag passt zu „gibtsnicht"/);
    expect(gruppen(a)).toEqual(['Passende Wege: Ladesäule mit OCPP 1.6, Modbus-TCP-Gerät, Anlagensteuerung (SPS mit VoltPilot-Bild)']);
  });

  it('bleibt in der gewählten Art', () => {
    expect(gruppen(ansicht({ q: 'go-e', chip: 'wr' }))).toEqual(['Passende Wege: Ladesäule mit OCPP 1.6, Modbus-TCP-Gerät, Anlagensteuerung (SPS mit VoltPilot-Bild)']);
    // Die HTTP-Schnittstelle der go-e steht nicht als Modell da (nur lesend, die Box ordnet ihr keine Rolle zu);
    // wer sie sucht, bekommt die Marke und damit den Weg über OCPP.
    const laden = ansicht({ q: 'go-e', chip: 'laden' });
    expect(gruppen(laden)).toEqual(['Laden: go-e']);
    expect(alsModellAngeboten(GOE, 'alle')).toBe(false);
    expect(alsModellAngeboten(GOE, 'laden')).toBe(false);
  });

  it('verschweigt den Deckel nie', () => {
    const viele = Array.from({ length: 20 }, (_, i) =>
      tpl({ templateRef: `builtin:deye:x${i}`, brand: 'deye', brandLabel: 'Deye', modelLabel: `SUN-${i + 1}K` }),
    );
    const a = katalogAnsicht({ templates: viele, vorlagen: [], funde: [], q: 'sun', chip: 'alle', marke: null });
    expect(a.zaehler).toBe('12 von 20 Treffern - Suche verfeinern zeigt die übrigen.');
  });
});

// Auftrag „Wallbox nach Marke“: erst die Marke, dann das Modell; OCPP-Modelle führen in den Anbinde-Assistenten,
// Modelle ohne OCPP sind nicht wählbar und sagen es.
describe('Wallbox nach Marke', () => {
  const keba = () => ansicht({ chip: 'laden', marke: `${WALLBOX_MARKE_PRAEFIX}keba` });

  it('zeigt nach der Marke ihre Modelle mit Rückweg zu „Laden“', () => {
    const a = keba();
    expect(a.zurueck).toBe('Laden');
    expect(a.hinweis).toBe(WALLBOX_MODELL_HINWEIS);
    expect(a.gruppen[0].eintraege.map((e) => `${e.titel} - ${e.zusatz}`)).toEqual([
      'KEBA P40, P40 Pro - Meldet sich selbst bei Ihrer Box',
      'KEBA P30 x-series - Meldet sich selbst bei Ihrer Box',
      'KEBA P30 c-series - Ohne OCPP: geht noch nicht',
      'KEBA P20 - Ohne OCPP: geht noch nicht',
    ]);
  });

  it('führt nur ein OCPP-Modell in den Anbinde-Assistenten', () => {
    const [p40, , c] = keba().gruppen[0].eintraege;
    expect(wahlFuer(p40, 'laden')).toEqual({ art: 'weg', weg: 'ocpp', wallboxModellId: 'keba-p40' });
    expect(wahlFuer(c, 'laden')).toBeNull();
  });

  // VOE-620: ein Modell mit Datenblatt wird ohne OCPP wählbar.
  it('macht ein Modell ohne OCPP wählbar, sobald es für das Modell ein Datenblatt gibt', () => {
    const p30c = tpl({ templateRef: 'certified:keba:kecontact-p30-c-series', brand: 'keba', brandLabel: 'KEBA', modelLabel: 'P30 c-series', deviceType: 'wallbox', communication: 'modbus_profil' });
    const a = katalogAnsicht({ templates: [p30c], vorlagen: [], funde: [], q: '', chip: 'laden', marke: `${WALLBOX_MARKE_PRAEFIX}keba` });
    const c = a.gruppen[0].eintraege.find((e) => e.titel === 'KEBA P30 c-series')!;
    expect(c.zusatz).toBe('Ihre Box fragt sie ab, Netzwerkkabel nötig');
    expect(wahlFuer(c, 'laden')).toMatchObject({ art: 'modell' });
  });

  it('findet ein Modell über seinen Namen', () => {
    expect(gruppen(ansicht({ q: 'eve double' }))).toEqual(['Laden: Alfen Eve Double']);
  });
});

describe('wahlFuer', () => {
  it('macht über „Zähler" aus dem Gerät den Netz-Zähler - sonst entscheidet die Vorlage', () => {
    const eintrag = ansicht({ q: 'sun12k' }).gruppen[0].eintraege[0];
    expect(wahlFuer(eintrag, 'zaehler')).toMatchObject({ art: 'modell', rolle: 'grid-meter' });
    expect(wahlFuer(eintrag, 'alle')).toMatchObject({ art: 'modell', rolle: null });
  });

  it('klappt eine Marke nur auf und öffnet die Wege, Vorlagen und Funde', () => {
    const a = ansicht();
    const marke = a.gruppen[1].eintraege[0];
    expect(wahlFuer(marke, 'alle')).toBeNull();
    expect(wahlFuer(a.gruppen[0].eintraege[0], 'alle')).toMatchObject({ art: 'fund' });
    expect(wahlFuer(a.gruppen[2].eintraege.at(-1)!, 'alle')).toEqual({ art: 'weg', weg: 'ocpp' });
    expect(wahlFuer(a.gruppen[4].eintraege[1], 'alle')).toMatchObject({ art: 'vorlage' });
  });
});

describe('Anlagensteuerung (UEMS EZ-15)', () => {
  it('steht als letzter Weg unter „Weitere Geräte“ und öffnet den eigenen Assistenten', () => {
    const a = ansicht();
    const weitere = a.gruppen.find((g) => g.key === 'weitere');
    expect(weitere?.eintraege.map((e) => e.titel)).toEqual(['Anlagensteuerung (SPS mit VoltPilot-Bild)']);
    expect(wahlFuer(weitere!.eintraege[0], 'alle')).toEqual({ art: 'weg', weg: 'anlagensteuerung' });
    expect(WEGE.anlagensteuerung.zusatz).toBe('BHKW oder PV mit WAGO oder anderem Controller');
  });

  it('findet sich über BHKW, SPS oder WAGO', () => {
    for (const q of ['bhkw', 'SPS', 'pfc200', 'Anlagensteuerung']) {
      expect(gruppen(ansicht({ q }))).toContain('Weitere Geräte: Anlagensteuerung (SPS mit VoltPilot-Bild)');
    }
  });
});

describe('einrichtenUnterzeile', () => {
  it('nennt Leistung, Bauart und Anbindung in Kundenworten - fehlt etwas, fehlt es', () => {
    const t = tpl({
      templateRef: 'builtin:deye:12k',
      brand: 'deye',
      brandLabel: 'Deye',
      modelLabel: 'SUN-12K-SG04LP3-EU',
      ratedKw: 12,
      familyLabel: 'Hybrid, 3-phasig',
    });
    expect(einrichtenUnterzeile(t)).toBe('12 kW · Hybrid, 3-phasig · Solarman-Logger (WLAN-Stick)');
    expect(einrichtenUnterzeile({ ...t, ratedKw: null, familyLabel: null, communication: 'neu', communicationLabel: 'Eigenes Protokoll' })).toBe(
      'Eigenes Protokoll',
    );
  });
});

describe('katalogFunde', () => {
  const geraet = (id: string, art: string, boxName?: string) => ({
    id,
    art,
    titel: `${id} gefunden`,
    unterzeile: 'Erzeuger · 192.0.2.31',
    karte: { quelle: art === 'neu' ? { ...FUND.quelle, id } : undefined },
    boxName,
  });
  const baum = {
    wurzel: null,
    boxZahl: 1,
    anlagen: [
      {
        id: 'a1',
        aktuell: true,
        boxen: [{ id: 'b1', name: 'Box Scheune', geraete: [geraet('src-1', 'neu'), geraet('inv', 'geraet')] }],
        ohneBox: [geraet('src-2', 'neu')],
      },
      { id: 'a2', aktuell: false, boxen: [{ id: 'b2', name: 'Box Hof', geraete: [geraet('src-9', 'neu')] }], ohneBox: [] },
    ],
  } as unknown as AufbauBaum;

  it('nimmt nur, was die Box der geöffneten Anlage meldet - mit der meldenden Box', () => {
    expect(katalogFunde(baum).map((f) => [f.quelle.id, f.boxName])).toEqual([
      ['src-1', 'Box Scheune'],
      ['src-2', null],
    ]);
  });
});

/**
 * Die erste Zähler-Vorlage (Shelly Pro 3EM, 06.11.2026): unter „Zähler" stehen erst die Zähler, dann - wie zuvor -
 * das Gerät, über das gemessen wird. Ein Zähler bestimmt seine Rolle im Fluss (Netz-Zähler oder Unterzähler).
 */
describe('Zähler mit eigener Vorlage', () => {
  const METER = tpl({ templateRef: 'builtin:shelly:shelly-pro-3em', brand: 'shelly', brandLabel: 'Shelly',
    modelLabel: 'Shelly Pro 3EM / Pro 3EM-400 (Zähler)', deviceType: 'meter', communication: 'shelly_em_http',
    communicationLabel: 'Shelly-Zähler über die lokale HTTP-Schnittstelle' });
  const MIT = [...ALLE, METER];

  it('zeigt erst die Zähler, dann das messende Gerät - ohne den Satz „keine Vorlage"', () => {
    const a = katalogAnsicht({ templates: MIT, vorlagen: [], funde: [], q: '', chip: 'zaehler', marke: null });
    expect(a.hinweis).not.toBe(keineVorlageHinweis('zaehler'));
    expect(a.gruppen.map((g) => g.titel)).toEqual(['Zähler', 'Oder das Gerät, über das gemessen wird']);
    expect(a.gruppen[0].eintraege.map((e) => e.titel)).toContain('Shelly Pro 3EM / Pro 3EM-400 (Zähler)');
    expect(a.gruppen[1].eintraege.map((e) => e.titel)).toEqual(['Deye', 'Ebyte', 'KACO', 'Shelly']);
  });

  it('findet über „Zähler" den Zähler und das messende Gerät', () => {
    const zaehler = katalogAnsicht({ templates: MIT, vorlagen: [], funde: [], q: '3em', chip: 'zaehler', marke: null });
    expect(zaehler.gruppen.flatMap((g) => g.eintraege.map((e) => e.titel))).toContain('Shelly Pro 3EM / Pro 3EM-400 (Zähler)');
    const deye = katalogAnsicht({ templates: MIT, vorlagen: [], funde: [], q: 'sun12k', chip: 'zaehler', marke: null });
    expect(deye.gruppen.flatMap((g) => g.eintraege.map((e) => e.titel)).some((t) => t.includes('SUN-12K'))).toBe(true);
  });

  it('lässt den Zähler seine Rolle selbst finden - das messende Gerät wird Netz-Zähler', () => {
    const zaehler = katalogAnsicht({ templates: MIT, vorlagen: [], funde: [], q: '3em', chip: 'zaehler', marke: null });
    const eintrag = zaehler.gruppen.flatMap((g) => g.eintraege).find((e) => e.titel.includes('Pro 3EM'));
    expect(eintrag && wahlFuer(eintrag, 'zaehler')).toMatchObject({ art: 'modell', rolle: null });
    const deye = ansicht({ q: 'sun12k' }).gruppen[0].eintraege[0];
    expect(wahlFuer(deye, 'zaehler')).toMatchObject({ art: 'modell', rolle: 'grid-meter' });
  });
});

describe('katalogEinstieg — Kacheln aus der Ausstattung (Konzept Anlagenarten P4, AK-5 A)', () => {
  const angabe = (arten: AusstattungArtId[]): AnlageAusstattung => ({
    arten,
    quelle: 'angabe',
    angabe: { arten, angegebenAm: '2026-12-08T13:00:00Z' },
    abgeleitet: [],
    faehigkeiten: ausstattungFaehigkeiten(arten),
  });
  const labels = (k: readonly { label: string }[]) => k.map((x) => x.label);

  it('ohne ausdrückliche Angabe bleiben die fünf Kacheln von heute - auch bei abgeleitetem Bestand', () => {
    const heute = KATALOG_EINSTIEG.map((k) => k.label);
    expect(labels(katalogEinstieg(null))).toEqual(heute);
    expect(labels(katalogEinstieg(undefined))).toEqual(heute);
    const abgeleitet: AnlageAusstattung = { ...angabe(['solar']), quelle: 'abgeleitet', angabe: null };
    expect(labels(katalogEinstieg(abgeleitet))).toEqual(heute);
  });
  it('Engelhardt (BHKW): Anlagensteuerung als Weg ohne Vorlage, kein Wechselrichter', () => {
    const k = katalogEinstieg(angabe(['bhkw']));
    expect(labels(k)).toEqual(['Anlagensteuerung (SPS)', 'Stromzähler', 'Anderes Gerät']);
    expect(k[0]).toMatchObject({ weg: 'anlagensteuerung', icon: 'flame' });
  });
  it('PV-Haushalt: Wechselrichter und Speicher einmal, Wallbox, Stromzähler', () => {
    expect(labels(katalogEinstieg(angabe(['solar', 'batteriespeicher', 'wallbox'])))).toEqual([
      'Wechselrichter und Speicher',
      'Wallbox',
      'Stromzähler',
      'Anderes Gerät',
    ]);
  });
  it('Haushalt ohne PV: Wallbox und Wärmepumpe (über den Schalt-Weg), kein Wechselrichter', () => {
    const k = katalogEinstieg(angabe(['wallbox', 'waermepumpe']));
    expect(labels(k)).toEqual(['Wallbox', 'Wärmepumpe', 'Stromzähler', 'Anderes Gerät']);
    expect(k[1]).toMatchObject({ chip: 'schalten' });
  });
  it('höchstens fünf Kacheln, „Anderes Gerät“ immer zuletzt', () => {
    const k = katalogEinstieg(angabe(['solar', 'wind', 'batteriespeicher', 'wallbox', 'waermepumpe', 'heizstab']));
    expect(k).toHaveLength(5);
    expect(k[4].label).toBe('Anderes Gerät');
    expect(new Set(k.map((x) => x.key)).size).toBe(5);
  });
});
