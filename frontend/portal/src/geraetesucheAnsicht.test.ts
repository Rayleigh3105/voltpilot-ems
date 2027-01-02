import { describe, expect, it } from 'vitest';
import { GERAETESUCHE_GRUPPEN, type GeraetesucheFund } from './geraetesuche';
import { initialeVerbindung, type ComponentTemplate } from './komponentenAssistent';
import {
  GRUPPEN_TITEL,
  DEYE_LOGGER_OHNE_ZUGANG,
  DEYE_MODBUS_TCP_HINWEIS,
  bauart,
  dauerText,
  endHinweis,
  ergebnisTitel,
  erkennungWort,
  fortschritt,
  fundAktion,
  fundAdresse,
  fundHinweis,
  WALLBOX_OCPP_HINWEIS,
  fundTitel,
  fundZeile,
  istUebernommen,
  klopftAnZeile,
  knopfLage,
  laeuftNoch,
  letzteSucheSatz,
  merkmalText,
  nichtGesucht,
  nichtsGefunden,
  nichtsGefundenFragen,
  offeneAusgaenge,
  restText,
  sammelUebernahme,
  startFehlerSatz,
  uebernahmeSchluessel,
  uebernahmeWeg,
  verlaufErgebnis,
  verlaufZeile,
  vorbelegung,
  wann,
  weitere,
  weitereTitel,
  wer,
} from './geraetesucheAnsicht';
import {
  GS_DEYE_HV,
  GS_GOE,
  GS_POWADOR_20,
  GS_SHELLY,
  GS_SHELLY_ZAEHLER,
  GS_TEMPLATES,
  geraetesucheFaelle,
  gsDeye,
  gsGoe,
  gsKaco20,
  gsShelly,
  gsShellyPro3em,
  gsVerlauf,
} from './test/geraetesucheFixtures';

// 2. November 2026, 10:12 Uhr in Berlin.
const JETZT = Date.parse('2026-11-02T09:12:40Z');
const F = geraetesucheFaelle(JETZT);
const fund = (over: Partial<GeraetesucheFund>): GeraetesucheFund => ({ ...gsGoe, ...over });

describe('Gerätesuche · Gruppen und Zustände', () => {
  it('jede Gruppe der Antwort hat eine Überschrift, in der festen Reihenfolge von Bericht §4', () => {
    expect(Object.keys(GRUPPEN_TITEL)).toEqual([...GERAETESUCHE_GRUPPEN]);
    expect(GRUPPEN_TITEL.nicht_anbindbar).toBe('Erkannt, mit dieser Box noch nicht anbindbar');
  });

  it('fragt nur ab, solange die Box noch nicht fertig gemeldet hat', () => {
    expect(laeuftNoch('wartet')).toBe(true);
    expect(laeuftNoch('laeuft')).toBe(true);
    for (const z of ['fertig', 'abgebrochen', 'fehlgeschlagen', 'abgelehnt', 'keine_antwort'] as const) {
      expect(laeuftNoch(z), z).toBe(false);
    }
  });

  it('Erkennung steht immer als Wort neben dem Ton', () => {
    expect(erkennungWort('sicher')).toEqual({ wort: 'sicher erkannt', ton: 'ok' });
    expect(erkennungWort('wahrscheinlich')).toEqual({ wort: 'wahrscheinlich', ton: 'warn' });
    expect(erkennungWort('unbekannt')).toEqual({ wort: 'nur erreichbar', ton: 'off' });
  });
});

describe('Gerätesuche · Fortschritt', () => {
  it('drei Schritte im Klartext, Restzeit als Text, Anteil über alle Schritte', () => {
    const f = fortschritt(F.laeuft);
    expect(f.schritt).toBe(1);
    expect(f.schritte.map((s) => s.zustand)).toEqual(['fertig', 'aktiv', 'offen']);
    expect(f.schritte[0].zeile).toBe('Heimnetz 192.168.178.0/24 · Netz der Box 192.168.2.0/24');
    expect(f.schritte[1].zeile).toBe('3 von 4 Adressen geprüft');
    expect(f.rest).toBe('Noch etwa 15 Sekunden');
    expect(f.schrittSatz).toBe('Schritt 2 von 3 · Geräte ansprechen');
    expect(f.anteil).toBeCloseTo((1 + 0.75) / 3);
  });

  it('solange die Box nichts gemeldet hat, ist der Anteil unbekannt - nie 0 %', () => {
    const f = fortschritt(F.wartet);
    expect(f.anteil).toBeNull();
    expect(f.rest).toBe('Ihre Box beginnt gleich');
    expect(f.schritte.map((s) => s.zustand)).toEqual(['aktiv', 'offen', 'offen']);
  });

  it('„nachbarn_finden" gehört zu „Heimnetz ansehen"', () => {
    expect(fortschritt(F.fremd).schrittSatz).toBe('Schritt 1 von 3 · Heimnetz ansehen');
  });

  it('die Restzeit rundet und sagt ohne Schätzung kein Zahlwort', () => {
    expect(restText(null)).toBe('Restzeit wird noch geschätzt');
    expect(restText(3)).toBe('Gleich fertig');
    expect(restText(17)).toBe('Noch etwa 15 Sekunden');
    expect(restText(150)).toBe('Noch etwa 3 Minuten');
  });
});

describe('Gerätesuche · ein Fund in Worten', () => {
  it('erfindet keinen Modellnamen: belegter Produktname, sonst Hersteller und Bauart oder das Modell der Box', () => {
    expect(fundTitel(gsDeye)).toBe('Deye Hybrid-Wechselrichter');
    expect(fundTitel(gsShelly)).toBe('Shelly Pro 3');
    // VOE-639: der Fund einer Profil-Baureihe nennt die Marke, nicht ihren Schlüssel.
    expect(fundTitel(fund({ art: 'wechselrichter', hersteller: 'fox_ess', modell: 'H3-10.0-Smart' }))).toBe('FOX ESS H3-10.0-Smart');
    // Ein Code ohne belegten Namen bleibt der Code der Box.
    expect(fundTitel(fund({ ...gsShelly, modell: 'SXXX-999ZZ', modellName: null }))).toBe('Shelly SXXX-999ZZ');
    expect(fundTitel(gsGoe)).toBe('go-e Wallbox');
    expect(fundTitel(fund({ hersteller: null, modell: null, art: 'modbus_geraet' }))).toBe('Modbus-Gerät');
    expect(fundTitel(fund({ hersteller: 'Unbekannt AG', modell: null, art: 'zaehler' }))).toBe('Unbekannt AG Zähler');
  });

  it('die graue Zeile: Art und Adresse am Telefon, Art und Bauart in der Tabelle', () => {
    expect(fundZeile(gsShelly, true)).toBe('3 Schaltausgänge · 192.168.178.43');
    expect(fundZeile(gsDeye, false)).toBe('Wechselrichter · Hybrid, 3-phasig, Hochvolt');
    expect(bauart(gsGoe)).toBeNull();
    expect(fundAdresse(gsDeye)).toBe('192.168.178.34');
    expect(fundAdresse(gsDeye, true)).toBe('192.168.178.34:8899');
    expect(fundAdresse(fund({ verbindung: {} }))).toBeNull();
  });

  it('Woran erkannt: bekannte Merkmale in Worten, unbekannte bleiben als Wort der Box sichtbar', () => {
    expect(merkmalText('v5_kopf_seriennummer').roh).toBe(false);
    expect(merkmalText('deye_typ_0x0006').text).toBe('Typregister 0x0000 meldet 0x0006.');
    expect(merkmalText('kostal_neu_123')).toEqual({ text: 'kostal_neu_123', roh: true });
  });
});

// Ziel: bei ausgeschaltetem Modbus steht am Fund in einem Satz, wo SMA bzw. SolarEdge es einschalten.
describe('Gerätesuche · SMA und SolarEdge mit ausgeschaltetem Modbus', () => {
  const aus = (hersteller: string): GeraetesucheFund => fund({
    art: 'wechselrichter', hersteller, erkennung: 'wahrscheinlich', hindernis: 'lokale_api_aus',
    anbindung: hersteller === 'sma' ? 'kein_leseweg' : 'uebernehmen',
    merkmale: [`netzkarte_${hersteller}`, 'modbus_ports_zu'],
  });

  it.each([['sma', 'SMA', '„Netzwerkkonfiguration“'], ['solaredge', 'SolarEdge', '„Site Communication“']])('%s', (hersteller, name, ort) => {
    expect(fundTitel(aus(hersteller))).toBe(`${name} Wechselrichter`);
    expect(fundHinweis(aus(hersteller))).toContain(ort);
    expect(fundAktion(aus(hersteller), 'braucht_hilfe', true)).toEqual({ art: 'keine' });
    for (const m of aus(hersteller).merkmale) expect(merkmalText(m).roh).toBe(false);
  });
});

describe('Gerätesuche · Deye-Logger ohne Solarman V5 (Feld 25.11.2026)', () => {
  const stick = (over: Partial<GeraetesucheFund>): GeraetesucheFund => fund({
    schluessel: 'deye_logger:192.168.178.62:502', erkenner: 'deye_logger', art: 'wechselrichter', hersteller: 'deye',
    modell: null, modellName: null, seriennummer: null, familie: null, spannung: null, erkennung: 'wahrscheinlich',
    anbindung: 'uebernehmen', hindernis: 'lokale_api_aus',
    merkmale: ['deye_logger_seite', 'deye_logger_pcs_local_web', 'solarman_port_zu', 'modbus_port_zu', 'funkmodul_mxchip'],
    verbindung: { communication: 'deye_modbus_tcp', ip: '192.168.178.62', port: 502, unit_id: 1 },
    ...over,
  });

  it('Modbus TCP aus: „Deye-Logger ohne lokalen Zugang", der Weg zum Einschalten und RS485 als Alternative', () => {
    expect(fundTitel(stick({}))).toBe(DEYE_LOGGER_OHNE_ZUGANG);
    expect(fundZeile(stick({}), true)).toBe('Datenlogger · 192.168.178.62');
    expect(fundHinweis(stick({}))).toBe(DEYE_MODBUS_TCP_HINWEIS);
    expect(DEYE_MODBUS_TCP_HINWEIS).toContain('Modbus TCP im Logger ein');
    expect(DEYE_MODBUS_TCP_HINWEIS).toContain('„Modbus Tcp“');
    expect(DEYE_MODBUS_TCP_HINWEIS).toContain('erneut');
    expect(DEYE_MODBUS_TCP_HINWEIS).toContain('RS485');
    // Ein Hindernis bietet keinen Knopf; erst nach dem Einschalten und erneutem Suchen.
    expect(fundAktion(stick({}), 'braucht_hilfe', true)).toEqual({ art: 'keine' });
    for (const m of stick({}).merkmale) expect(merkmalText(m).roh).toBe(false);
  });

  it('die Docker-Box liest den Weg nicht: kein Einschalt-Hinweis, der dort nichts änderte', () => {
    expect(fundHinweis(stick({ anbindung: 'nicht_mit_dieser_box' }))).toBe('Diese Box liest es noch nicht; andere VoltPilot-Boxen schon.');
  });

  it('Modbus TCP an: ein Deye wie über Solarman - kein Logger-Titel, kein Hindernis-Satz', () => {
    const an = stick({ hindernis: null, erkennung: 'sicher', familie: 'hybrid_3p', spannung: 'lv', seriennummer: 'AB12345678',
      merkmale: ['deye_logger_seite', 'deye_logger_pcs_local_web', 'solarman_port_zu', 'deye_typ_0x0005', 'deye_seriennummer_0x0003'] });
    expect(fundTitel(an)).toBe('Deye Hybrid-Wechselrichter');
    expect(fundZeile(an, false)).toBe('Wechselrichter · Hybrid, 3-phasig, Niedervolt');
    expect(fundHinweis(an)).toBeNull();
    expect(fundAktion(an, 'bereit', true)).toEqual({ art: 'uebernehmen', bestaetigen: false });
    expect(fundAktion(stick({ hindernis: null, merkmale: ['deye_logger_seite', 'modbus_port_offen'] }), 'bereit', true))
      .toEqual({ art: 'uebernehmen', bestaetigen: true });
  });

  it('Übernahme über die Vorlage des Wegs: Adresse, Port und Geräteadresse aus der Suche, der Weg aus der Vorlage', () => {
    const vorlage = {
      ...GS_DEYE_HV[0],
      templateRef: 'builtin:deye:sun-25k-sg02hp3:deye_modbus_tcp',
      communication: 'deye_modbus_tcp',
      transportSchema: [
        { key: 'transport', label: 'Verbindungsweg', type: 'select', default: 'deye_modbus_tcp',
          options: [{ value: 'deye_modbus_tcp', label: 'Modbus TCP (Datenlogger mit Modbus TCP, Port 502)' }] },
        { key: 'ip', label: 'IP-Adresse des Datenloggers', type: 'text', required: true },
        { key: 'port', label: 'Port', type: 'number', default: 502 },
        { key: 'unit_id', label: 'Geräteadresse (Modbus-Unit-ID)', type: 'number', default: 1 },
      ],
    } as (typeof GS_DEYE_HV)[number];
    const an = stick({ hindernis: null, erkennung: 'sicher', verbindung: { communication: 'deye_modbus_tcp', ip: '192.168.178.62', port: 502, unit_id: 1 } });
    const vor = vorbelegung(an, vorlage);
    expect(vor).toEqual({ ip: '192.168.178.62', port: 502, unit_id: 1 });
    expect(initialeVerbindung(vorlage, vor)).toEqual({ transport: 'deye_modbus_tcp', ip: '192.168.178.62', port: 502, unit_id: 1 });
  });

  it('die go-e behält ihren Satz', () => {
    expect(fundHinweis(fund({ hindernis: 'lokale_api_aus' }))).toContain('HTTP API v2');
  });
});

describe('Gerätesuche · was ein Fund anbietet', () => {
  it('übernehmbar nur sicher oder wahrscheinlich (mit Bestätigung) und mit Vorlage', () => {
    expect(fundAktion(gsGoe, 'bereit', true)).toEqual({ art: 'uebernehmen', bestaetigen: false });
    expect(fundAktion(fund({ erkennung: 'wahrscheinlich' }), 'bereit', true)).toEqual({ art: 'uebernehmen', bestaetigen: true });
    expect(fundAktion(fund({ vorlagen: [] }), 'bereit', true)).toEqual({ art: 'keine' });
    expect(fundAktion(fund({ erkennung: 'unbekannt' }), 'bereit', true)).toEqual({ art: 'keine' });
  });

  it('Geräte, die die Box pflegt: suchen ja, übernehmen nein', () => {
    expect(fundAktion(gsGoe, 'bereit', false)).toEqual({ art: 'keine' });
  });

  it('DP-7 A: eine neue Adresse ist ein Vorschlag an derselben Komponente, nie eine neue', () => {
    const k = { id: 'k-1', name: 'Wallbox Garage' };
    const a = fundAktion(fund({ abgleich: 'adresse_geaendert', komponente: k, bekannteAdresse: '192.168.178.51:80' }), 'braucht_hilfe', true);
    expect(a).toEqual({ art: 'adresse', komponente: k, neu: '192.168.178.52:80', bisher: '192.168.178.51:80' });
    expect(fundHinweis(fund({ abgleich: 'adresse_geaendert', bekannteAdresse: '192.168.178.51:80' })))
      .toBe('Bisher 192.168.178.51:80. Gleiche Seriennummer – es ist dasselbe Gerät. Tipp: feste IP im Router.');
  });

  it('ein Hindernis braucht Hilfe statt eines Knopfs; nicht anbindbar und schon eingerichtet bieten nichts an', () => {
    expect(fundAktion(fund({ hindernis: 'geschuetzt' }), 'braucht_hilfe', true)).toEqual({ art: 'keine' });
    expect(fundHinweis(fund({ hindernis: 'geschuetzt' }))).toContain('VoltPilot meldet sich nie an');
    expect(fundHinweis(fund({ hindernis: 'lokale_api_aus' }))).toContain('HTTP API v2');
    expect(fundAktion(fund({ anbindung: 'nicht_mit_dieser_box' }), 'nicht_anbindbar', true)).toEqual({ art: 'keine' });
    expect(fundHinweis(fund({ art: 'zaehler', anbindung: 'kein_leseweg' }))).toBe('Erkannt, aber VoltPilot kann es noch nicht lesen.');
    // Die go-e: die Cloud meldet sie als „kein_leseweg“; der Hinweis nennt den Weg über OCPP - auch dann, wenn die lokale
    // Schnittstelle aus ist (sie anzuschalten würde nichts ändern).
    expect(fundHinweis(fund({ art: 'wallbox', anbindung: 'kein_leseweg' }))).toBe(WALLBOX_OCPP_HINWEIS);
    expect(fundHinweis(fund({ art: 'wallbox', anbindung: 'kein_leseweg', hindernis: 'lokale_api_aus' }))).toBe(WALLBOX_OCPP_HINWEIS);
    expect(fundAktion(gsGoe, 'schon_eingerichtet', true)).toEqual({ art: 'keine' });
    // Live-Fall „Zuhause“ (04.11.2026): wartet die Komponente auf ihr Gerät, führt der Fund ins Zuordnen.
    const k = { id: 'stab', name: 'Heizstab' };
    expect(fundAktion(fund({ abgleich: 'adresse_bekannt_kennung_offen', komponente: k }), 'schon_eingerichtet', true, true))
      .toEqual({ art: 'wiederverbinden', komponente: k });
    expect(fundAktion(fund({ abgleich: 'adresse_bekannt_kennung_offen', komponente: k }), 'schon_eingerichtet', false, true))
      .toEqual({ art: 'keine' });
    expect(fundAktion(fund({ abgleich: 'adresse_bekannt_kennung_offen', komponente: k }), 'schon_eingerichtet', true, false))
      .toEqual({ art: 'keine' });
    expect(fundAktion(fund({ anbindung: 'selbst_beschreiben', erkennung: 'unbekannt' }), 'vielleicht', true)).toEqual({ art: 'selbst' });
  });

  it('an einer bekannten Adresse ein anderes Gerät: das sagt der Satz, nie „dasselbe"', () => {
    const satz = fundHinweis(fund({ abgleich: 'anderes_geraet_an_bekannter_adresse', komponente: { id: 'k', name: 'Wallbox Garage' } }));
    expect(satz).toBe('An dieser Adresse antwortet ein anderes Gerät als „Wallbox Garage“. Wurde das Gerät getauscht?');
  });
});

describe('Gerätesuche · Übernehmen', () => {
  it('Deye: acht Hochvolt-Modelle zur Wahl, nach Leistung - die Suche kennt die Leistung nicht', () => {
    const w = uebernahmeWeg(gsDeye, GS_TEMPLATES);
    expect(w.art).toBe('modell');
    if (w.art !== 'modell') return;
    expect(w.templates).toHaveLength(8);
    expect(w.templates.map((t) => t.ratedKw)).toEqual([25, 29.9, 29.9, 30, 30, 35, 40, 50]);
  });

  it('Shelly: immer die Ausgangswahl (nur als Heizstab), auch mit einem Ausgang; go-e direkt; ohne Vorlage „unbekannt"', () => {
    expect(uebernahmeWeg(gsShelly, GS_TEMPLATES)).toEqual({ art: 'ausgang', template: GS_SHELLY, kanaele: 3 });
    // Ein Ausgang als eigenes Gerät wäre ein Messgerät ohne Rolle (VoltPilotGATE, 02.11.2026) - nie mehr „direkt".
    expect(uebernahmeWeg({ ...gsShelly, kanaele: 1 }, GS_TEMPLATES)).toEqual({ art: 'ausgang', template: GS_SHELLY, kanaele: 1 });
    expect(uebernahmeWeg({ ...gsShelly, kanaele: null }, GS_TEMPLATES)).toEqual({ art: 'ausgang', template: GS_SHELLY, kanaele: 1 });
    expect(uebernahmeWeg(gsGoe, GS_TEMPLATES)).toEqual({ art: 'direkt', template: GS_GOE });
    expect(uebernahmeWeg(gsGoe, [])).toEqual({ art: 'unbekannt' });
  });

  it('Shelly-Zähler (Pro 3EM, 06.11.2026): direkt in den Fluss - der fragt Netz-Zähler oder Unterzähler, nie die Ausgänge', () => {
    expect(uebernahmeWeg(gsShellyPro3em, GS_TEMPLATES)).toEqual({ art: 'direkt', template: GS_SHELLY_ZAEHLER });
  });

  it('die Vorbelegung spricht die Schlüssel der Vorlage: unit_id → mb_slave_id, Seriennummer als Text, Kanal', () => {
    expect(vorbelegung(gsDeye, GS_DEYE_HV[0])).toEqual({
      ip: '192.168.178.34', port: 8899, serial: '3115580613', unit_id: 1, mb_slave_id: 1,
    });
    expect(vorbelegung(gsShelly, GS_SHELLY, 2)).toEqual({ ip: '192.168.178.43', port: 80, channel: 2 });
    expect(vorbelegung(gsGoe, GS_GOE)).toEqual({ ip: '192.168.178.52', port: 80 });
  });

  // „Alle übernehmen“ nimmt nur mit, was es ohne Rückfrage speichern kann; gesperrte Baureihen bleiben außen vor.
  describe('was „Alle N übernehmen“ mitnimmt', () => {
    const mit = (over: Partial<ComponentTemplate>) => [{ ...GS_POWADOR_20, ...over }];

    it('ein sicher erkannter Wechselrichter mit seiner Vorlage, die Vorgaben der Vorlage eingesetzt', () => {
      expect(sammelUebernahme(gsKaco20, GS_TEMPLATES)).toEqual({
        template: GS_POWADOR_20,
        verbindung: { ip: '192.168.178.62', port: 502, unit_id: 1, model_type: 'auto', curtail_write_fc: 0 },
      });
    });

    it('eine gesperrte Baureihe nicht, auch wenn das Plattform-Team sie angeboten bekommt', () => {
      expect(sammelUebernahme(gsKaco20, mit({ customerSelectable: false }))).toBeNull();
      expect(sammelUebernahme(gsKaco20, mit({ customerSelectable: null }))).not.toBeNull();
    });

    it('nichts, wozu es eine Frage gibt: Modell, Ausgang, Zähler-Rolle, unsichere Erkennung, fehlende Angabe', () => {
      expect(sammelUebernahme(gsDeye, GS_TEMPLATES)).toBeNull();
      expect(sammelUebernahme(gsShelly, GS_TEMPLATES)).toBeNull();
      expect(sammelUebernahme(gsShellyPro3em, GS_TEMPLATES)).toBeNull();
      expect(sammelUebernahme({ ...gsKaco20, erkennung: 'wahrscheinlich' }, GS_TEMPLATES)).toBeNull();
      const passwort = { key: 'password', label: 'Passwort', type: 'password', required: true };
      expect(sammelUebernahme(gsKaco20, mit({ transportSchema: [...GS_POWADOR_20.transportSchema!, passwort] }))).toBeNull();
    });
  });

  it('ein Schalter gilt erst als übernommen, wenn jeder Ausgang übernommen ist', () => {
    const u = new Set([uebernahmeSchluessel(gsShelly, 0), uebernahmeSchluessel(gsShelly, 2)]);
    expect(offeneAusgaenge(gsShelly, u)).toEqual([1]);
    expect(istUebernommen(gsShelly, u)).toBe(false);
    u.add(uebernahmeSchluessel(gsShelly, 1));
    expect(istUebernommen(gsShelly, u)).toBe(true);
    expect(istUebernommen(gsGoe, new Set([gsGoe.schluessel]))).toBe(true);
  });

  it('„Alle Ausgänge zusammen“ (ein Heizstab) nimmt jeden Ausgang mit: keiner bleibt offen', () => {
    // Der Fund steht unter seinem Schlüssel, nicht jeder Ausgang unter `#k` - sonst bliebe der Dialog nach der
    // Übernahme auf „Was schaltet der Schalter?“ stehen (Live-Fall „Zuhause“, 05.11.2026).
    const u = new Set([gsShelly.schluessel]);
    expect(offeneAusgaenge(gsShelly, u)).toEqual([]);
    expect(istUebernommen(gsShelly, u)).toBe(true);
  });
});

describe('Gerätesuche · Ergebnis', () => {
  it('Überschriften wie auf der Konzeptseite (m3, m5c, m9)', () => {
    expect(ergebnisTitel(F.fertig, new Set())).toBe('2 Geräte gefunden');
    expect(ergebnisTitel(F.hinweis, new Set())).toBe('1 neues Gerät, 1 Hinweis');
    const nachDeye = new Set([gsDeye.schluessel]);
    expect(ergebnisTitel(F.fertig, nachDeye)).toBe('Noch 1 Gerät');
    expect(ergebnisTitel(F.nichts, new Set())).toBe('Keine Energie-Geräte gefunden');
  });

  it('nichts gefunden heißt: kein Energie-Gerät und keine Ladesäule, die anklopft', () => {
    expect(nichtsGefunden(F.nichts)).toBe(true);
    expect(nichtsGefunden(F.fertig)).toBe(false);
    expect(nichtsGefunden(F.laeuft)).toBe(false);
    expect(nichtsGefunden({ ...F.nichts, ladesaeulenKlopfenAn: F.breit.ladesaeulenKlopfenAn })).toBe(false);
  });

  it('DP-3 A: Telefone und Rechner nur als Zahl, Netz-Technik nur mit Art; ohne Zählung kein Zahlwort', () => {
    expect(weitere(F.fertig)).toEqual({ anzahl: 4, zeile: 'Router, WLAN-Zugangspunkt, 1 Telefon oder Tablet, 1 unbekanntes Gerät' });
    expect(weitere(F.wartet)).toEqual({ anzahl: null, zeile: null });
    expect(weitereTitel(3)).toBe('3 weitere Geräte');
    expect(weitereTitel(null)).toBe('Weitere Geräte nicht gezählt');
  });

  it('die Prüffragen nennen die Netze, und was die Box nicht gesucht hat', () => {
    const fragen = nichtsGefundenFragen(F.nichts);
    expect(fragen.map((q) => q.frage)).toEqual(['Gerät aus?', 'Anderes Netz?', 'Schnittstelle aus?', 'Nicht gesucht?']);
    expect(fragen[1].antwort).toContain('192.168.178.0/24 und 192.168.2.0/24');
    expect(nichtGesucht(F.nichts)).toContain('Fronius');
    expect(nichtGesucht(F.fertig)).toEqual([]);
    expect(nichtGesucht(F.laeuft)).toEqual([]);
  });

  it('jede beendete Suche, die nicht fertig ist, hat einen Satz', () => {
    expect(endHinweis(F.fertig)).toBeNull();
    expect(endHinweis(F.laeuft)).toBeNull();
    expect(endHinweis(F.abgebrochen)?.satz).toBe('Die Suche wurde abgebrochen. Was bis dahin gefunden war, steht unten.');
    expect(endHinweis(F.keineAntwort)?.satz).toBe('Ihre Box hat die Suche nicht zu Ende gemeldet. Was bis dahin gefunden war, steht unten.');
    expect(endHinweis(F.abgelehnt)?.satz).toContain('Ihre Box weiß nicht, in welchem Heimnetz sie steht');
    expect(endHinweis(F.fehlgeschlagen)?.ton).toBe('fehler');
  });

  it('Ablehnungen beim Start in Worten (409/429)', () => {
    const f = (code: string, extra: object = {}) =>
      ({ code, message: '', suchId: null, zuletztGesehen: null, wiederAb: null, ...extra }) as never;
    expect(startFehlerSatz(f('box_offline', { zuletztGesehen: '2026-11-02T07:40:00Z' })))
      .toBe('Ihre Box meldet sich gerade nicht (zuletzt 08:40). Gesucht wird auf der Box selbst – sobald sie wieder verbunden ist, geht es.');
    expect(startFehlerSatz(f('nicht_unterstuetzt'))).toBe('Update nötig für: Gerätesuche');
    expect(startFehlerSatz(f('zu_oft', { wiederAb: '2026-11-02T09:30:00Z' })))
      .toBe('Bitte einen Moment warten. Je Box sind 6 Suchen pro Stunde möglich. Ab 10:30 geht es wieder.');
  });
});

describe('Gerätesuche · der Knopf (m8)', () => {
  const basis = { lastSeenAt: new Date(JETZT - 20_000).toISOString(), faehigkeiten: ['geraetesuche'], laufend: null, ichName: 'Jonas Wendlinger', jetzt: JETZT };

  it('geht, wenn die Box frisch ist und die Fähigkeit meldet - oder ihre Fähigkeiten unbekannt sind', () => {
    expect(knopfLage(basis)).toEqual({ art: 'bereit' });
    expect(knopfLage({ ...basis, faehigkeiten: null })).toEqual({ art: 'bereit' });
  });

  it('erklärt, warum er nicht geht: offline, Update nötig, läuft schon (mit Person)', () => {
    expect(knopfLage({ ...basis, lastSeenAt: new Date(JETZT - 6 * 60_000).toISOString() }).art).toBe('offline');
    expect(knopfLage({ ...basis, lastSeenAt: null })).toEqual({
      art: 'offline',
      satz: 'Ihre Box meldet sich gerade nicht. Gesucht wird auf der Box selbst – sobald sie wieder verbunden ist, geht es.',
    });
    expect(knopfLage({ ...basis, faehigkeiten: ['data_sources'] })).toEqual({ art: 'update', satz: 'Update nötig für: Gerätesuche' });
    const laufend = { ...gsVerlauf(JETZT)[1], zustand: 'laeuft' as const, gestartetAm: new Date(JETZT - 12_000).toISOString() };
    expect(knopfLage({ ...basis, laufend })).toEqual({
      art: 'laeuft',
      satz: 'Suche läuft · seit 12 s · gestartet von Anna Weber (VoltPilot-Service)',
      suchId: laufend.suchId,
    });
  });
});

describe('Gerätesuche · Verlauf (m10) und Zeiten', () => {
  const jetzt = new Date(JETZT);

  it('„Sie" für die eigene Person, sonst Name und Art der Unterstützung', () => {
    expect(wer({ name: 'Jonas Wendlinger', rolle: null, art: 'kunde' }, 'Jonas Wendlinger')).toBe('Sie');
    expect(wer({ name: 'Anna Weber', rolle: null, art: 'voltpilot' }, 'Jonas Wendlinger')).toBe('Anna Weber (VoltPilot-Service)');
  });

  it('Zeilen der letzten Suchen: Zeit, Person, Ergebnis, Dauer', () => {
    const [heute, abgebrochen, leer] = gsVerlauf(JETZT).map((e) => verlaufZeile(e, 'Jonas Wendlinger', jetzt));
    expect(heute).toEqual({ titel: 'Heute, 10:11', zeile: 'Sie · 2 neue Geräte', rechts: '38 s' });
    expect(abgebrochen.zeile).toBe('Anna Weber (VoltPilot-Service) · abgebrochen');
    expect(abgebrochen.titel).toBe('31.10., 09:12');
    expect(leer.zeile).toBe('Sie · keine Energie-Geräte');
    expect(verlaufErgebnis({ ...gsVerlauf(JETZT)[0], zustand: 'keine_antwort' })).toBe('nicht zu Ende gemeldet');
  });

  it('die letzte Suche als ein Satz auf der Box-Karte (d1)', () => {
    expect(letzteSucheSatz(gsVerlauf(JETZT)[0], jetzt)).toBe('Letzte Suche heute 10:11 · 2 Energie-Geräte, 2 davon noch nicht übernommen');
  });

  it('Tage in Berliner Zeit, Dauern ohne erfundene Null', () => {
    expect(wann('2026-11-01T22:30:00Z', jetzt)).toBe('Gestern, 23:30');
    expect(dauerText(null)).toBeNull();
    expect(dauerText(38_120)).toBe('38 s');
    expect(dauerText(72_000)).toBe('1 min 12 s');
  });

  it('OCPP „klopft an": Adresse, Versuche, zuletzt', () => {
    const [l] = F.breit.ladesaeulenKlopfenAn ?? [];
    expect(klopftAnZeile(l, jetzt)).toBe('192.168.178.81 · 14 Versuche · zuletzt 10:10');
  });
});
