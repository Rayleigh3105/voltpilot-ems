/**
 * Der Werte-Katalog, TS-Zwilling (Alerting Scheibe 2, Konzept vp-alerting-konzept-m1 §6.3).
 *
 * Die EINE Wahrheit ist die Server-Ressource
 * `services/api/src/main/resources/wertekatalog/katalog.json`; dieser Zwilling spiegelt ihre
 * `eintraege` inhaltlich (nicht byte-gleich - andere JSON-Formatierung ist erlaubt), geprüft von
 * `werteKatalog.sync.test.ts`. Muster: `ConsumerSignalCatalog.java` + `consumers/signals.ts`
 * ("the ONE truth" mit TS-Zwilling) und der Flow-Katalog (`flows/catalog.sync.test.ts`).
 *
 * `leser.art` ist eine der festen Leserarten aus §6.3 (acht insgesamt; Scheibe 1/2 bauten `zustand`,
 * `ereignis`, `anlagenfluss`, `messreihe`, Scheibe 4 fügt `menge` und `geld` additiv hinzu - periodisch
 * ausgewertet, NIE im Minutentakt; Scheibe 5 fügt `kennzahl` (Kennzahl gegen Bezugsbasis,
 * Energieziel-Kurs) und `zaehlung` (Messstelle: Menge je Monat, Beobachtung, Monat unvollständig)
 * hinzu - keiner ihrer Einträge trägt einen Vorschlag ab Werk, Entscheid 9A). Ein neuer Eintrag
 * derselben Leserart ist ein weiterer Katalog-Eintrag, kein neuer Code (§6.3 Nr. 2); `geraet.messwert`
 * ist eine FAMILIE (Bezug `komponente` + Parameter `kanal`), kein Eintrag je Kanal.
 *
 * UEMS EZ-11 fügt die Leserart `erzeuger` mit fünf Alarm-Vorlagen hinzu (`vorlage` statt `vorschlag`: nie
 * gesät, je Anlage mit Anlagensteuerung wählbar; die Wertart ist die stabile Kennung der Vorlage).
 *
 * „Ein Ort fürs Laden" Scheibe 4 (E6 = A) fügt die Leserart `ladepunkt` hinzu: zwei Einträge mit
 * `vorschlag` ab Werk (`wallbox_meldet_sich_nicht`, `ziel_wird_knapp`), zwei mit `vorlage` wählbar
 * (`auto_angesteckt`, `ladung_fertig`).
 *
 * Steuerlogik Stufe 3 fügt die Leserart `steuerlogik` hinzu: ein Eintrag mit `vorschlag` ab Werk
 * (`steuerlogik.stoerung`, gesät an Anlagen mit scharfer Logik).
 */

export type LeserArt =
  | 'anlagenfluss'
  | 'messreihe'
  | 'menge'
  | 'kennzahl'
  | 'geld'
  | 'zustand'
  | 'ereignis'
  | 'zaehlung'
  | 'erzeuger'
  | 'ladepunkt'
  | 'steuerlogik'
  | 'direktvermarktung'
  | 'geraet_meldet'
  | 'pv_befund'
  | 'string_befund'
  | 'biogas_befund';

/** Geschlossenes Vokabular der Bedingungsarten (§6.4). `periode` und `aenderung` (Scheibe 4) gelten
 * nur für periodische Einträge (an ihren `bedingungen`, nicht an der Leserart zu erkennen - Scheibe 5
 * fügt `messstelle.menge` hinzu, Leserart `zaehlung`). */
export type Bedingungsart =
  | 'zustand'
  | 'ereignis'
  | 'ueber'
  | 'unter'
  | 'ausserhalb'
  | 'keine_daten'
  | 'periode'
  | 'aenderung';

/** Geschlossenes Vokabular der Perioden (§6.3/§6.4) - nie "im Minutentakt". */
export type Periode = 'tag' | 'woche' | 'monat' | 'abrechnungszeitraum';

export type Schwere = 'hinweis' | 'warnung' | 'dringend';

export interface WerteKatalogLeser {
  art: LeserArt;
  feld?: string;
  arten?: string[];
  /** Erst so viele Ereignisse im Rückschau-Fenster sind die Meldung. */
  mindestens?: number;
  bezugsfeld?: string;
}

export interface WerteKatalogVorschlag {
  dauer_s?: number;
  erholen_s?: number;
  schwere?: Schwere;
  ziel?: string[];
}

/** Eine Alarm-Vorlage (EZ-11): Vorbelegung des Blatts „Überwachen“, `schwellen` sind je Anlage änderbar. */
export interface WerteKatalogVorlage {
  dauer_s: number;
  erholen_s: number;
  schwere: Schwere;
  ziel: string[];
  schwellen?: Record<string, number>;
  nur_mit_anlagensteuerung?: boolean;
}

export interface WerteKatalogEintrag {
  wertart: string;
  name: string;
  satzname: string;
  bezug: string;
  form: string;
  leser: WerteKatalogLeser;
  recht: string;
  /** Warum diese Wertart nicht als Meldung angeboten wird; bestehende Regeln laufen weiter. */
  nicht_angeboten?: string;
  bedingungen: Bedingungsart[];
  zustaende?: string[];
  vorschlag?: WerteKatalogVorschlag;
  vorlage?: WerteKatalogVorlage;
}

/**
 * Die Einträge, inhaltlich identisch zu `services/api/.../wertekatalog/katalog.json`
 * (`werteKatalog.sync.test.ts` hält das fest). Reihenfolge ist wie in der JSON-Datei, aber nicht
 * bedeutungstragend - Wertart ist der Schlüssel.
 */
export const WERTE_KATALOG: WerteKatalogEintrag[] = [
  {
    wertart: 'box.erreichbar',
    name: 'Box erreichbar',
    satzname: 'die Box',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'zustand', feld: 'box_erreichbar' },
    recht: 'messwerte.ansehen',
    zustaende: ['erreichbar', 'nicht_erreichbar'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 900, erholen_s: 300, schwere: 'warnung', ziel: ['nicht_erreichbar'] },
  },
  {
    wertart: 'geraet.meldet_stoerung',
    name: 'Gerät meldet Störung',
    satzname: 'das Gerät',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'geraet_meldet', feld: 'stoerung' },
    recht: 'messwerte.ansehen',
    zustaende: ['in_ordnung', 'stoerung'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 900, erholen_s: 600, schwere: 'warnung', ziel: ['stoerung'] },
  },
  {
    wertart: 'geraet.motorsteuerung_meldet_stoerung',
    name: 'Motorsteuerung meldet Störung',
    satzname: 'die Motorsteuerung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'geraet_meldet', feld: 'motor_stoerung' },
    recht: 'messwerte.ansehen',
    zustaende: ['in_ordnung', 'stoerung'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 900, erholen_s: 600, schwere: 'warnung', ziel: ['stoerung'] },
  },
  {
    wertart: 'datenquelle.liefert_daten',
    name: 'Datenquelle liefert Daten',
    satzname: 'die Datenquelle',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'zustand', feld: 'datenquelle_status' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'stale', 'never'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 3600, erholen_s: 300, schwere: 'warnung', ziel: ['stale', 'never'] },
  },
  {
    wertart: 'box.luecke',
    name: 'Datenlücke der Box',
    satzname: 'die Box',
    bezug: 'anlage',
    form: 'ereignis',
    leser: { art: 'ereignis', arten: ['data_gap'], bezugsfeld: 'box' },
    nicht_angeboten: 'Die Box puffert und liefert nach; einen Ausfall meldet schon „Meldet sich nicht“.',
    recht: 'messwerte.ansehen',
    bedingungen: ['ereignis'],
  },
  {
    wertart: 'box.neustarts',
    name: 'Neustarts der Box',
    satzname: 'die Box',
    bezug: 'anlage',
    form: 'ereignis',
    leser: { art: 'ereignis', arten: ['box_restart'], bezugsfeld: 'box', mindestens: 3 },
    recht: 'messwerte.ansehen',
    zustaende: ['keine_haeufung', 'box_restart'],
    bedingungen: ['zustand'],
  },
  {
    wertart: 'anlage.netz.leistung',
    name: 'Netzbezug',
    satzname: 'der Netzbezug',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'anlagenfluss', feld: 'netz' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'ausserhalb', 'keine_daten'],
  },
  {
    wertart: 'anlage.pv.leistung',
    name: 'PV-Leistung',
    satzname: 'die PV-Leistung',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'anlagenfluss', feld: 'pv' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'keine_daten'],
  },
  {
    wertart: 'anlage.speicher.leistung',
    name: 'Speicher-Leistung',
    satzname: 'die Speicher-Leistung',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'anlagenfluss', feld: 'speicher_leistung' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'ausserhalb', 'keine_daten'],
  },
  {
    wertart: 'anlage.speicher.ladestand',
    name: 'Speicher-Ladestand',
    satzname: 'der Speicher-Ladestand',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'anlagenfluss', feld: 'speicher_ladestand' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'ausserhalb', 'keine_daten'],
  },
  {
    wertart: 'anlage.verbrauch.leistung',
    name: 'Verbrauch',
    satzname: 'der Verbrauch',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'anlagenfluss', feld: 'verbrauch' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'keine_daten'],
  },
  {
    wertart: 'anlage.ladepunkte.leistung',
    name: 'Ladepunkte-Leistung',
    satzname: 'die Ladepunkte-Leistung',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'anlagenfluss', feld: 'ladepunkte' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'keine_daten'],
  },
  {
    wertart: 'anlage.preis.jetzt',
    name: 'Börsenpreis',
    satzname: 'der Börsenpreis',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'anlagenfluss', feld: 'preis' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'keine_daten'],
  },
  {
    wertart: 'geraet.messwert',
    name: 'Messwert der Komponente',
    satzname: 'der Messwert',
    bezug: 'komponente',
    form: 'zahl',
    leser: { art: 'messreihe' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'ausserhalb', 'keine_daten'],
  },
  {
    wertart: 'anlage.netz.lastspitze_laufend',
    name: 'Laufendes Viertelstunden-Mittel',
    satzname: 'das laufende Viertelstunden-Mittel des Netzbezugs',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'anlagenfluss', feld: 'netz_lastspitze_laufend' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'keine_daten'],
  },
  {
    wertart: 'anlage.lastspitze.periode',
    name: 'Lastspitze im Abrechnungszeitraum',
    satzname: 'die Lastspitze',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'menge', feld: 'lastspitze_periode' },
    nicht_angeboten: '„Neue Lastspitze droht“ meldet, solange sie sich noch vermeiden lässt; danach ist nichts mehr zu tun.',
    recht: 'messwerte.ansehen',
    bedingungen: ['periode'],
  },
  {
    wertart: 'anlage.verbrauch.menge',
    name: 'Verbrauch im Zeitraum',
    satzname: 'der Verbrauch im Zeitraum',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'menge', feld: 'verbrauch_kwh' },
    nicht_angeboten: 'Ungewöhnlichen Verbrauch meldet der Zähler („Verbrauch ungewöhnlich hoch“).',
    recht: 'messwerte.ansehen',
    bedingungen: ['periode', 'aenderung'],
  },
  {
    wertart: 'anlage.geld.erloes',
    name: 'Erlös im Zeitraum',
    satzname: 'der Erlös im Zeitraum',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'geld', feld: 'erloes' },
    nicht_angeboten: 'Eine Auswertung, kein Zustand, auf den jemand handeln kann.',
    recht: 'messwerte.ansehen',
    bedingungen: ['periode', 'aenderung'],
  },
  {
    wertart: 'anlage.geld.kosten',
    name: 'Netzkosten im Zeitraum',
    satzname: 'die Netzkosten im Zeitraum',
    bezug: 'anlage',
    form: 'zahl',
    leser: { art: 'geld', feld: 'kosten' },
    nicht_angeboten: 'Eine Auswertung, kein Zustand, auf den jemand handeln kann.',
    recht: 'messwerte.ansehen',
    bedingungen: ['periode', 'aenderung'],
  },
  {
    wertart: 'kennzahl.bezugsbasis',
    name: 'Kennzahl gegen Bezugsbasis',
    satzname: 'die Abweichung von der Bezugsbasis',
    bezug: 'kennzahl',
    form: 'zahl',
    leser: { art: 'kennzahl', feld: 'bezugsbasis_abweichung_prozent' },
    recht: 'messwerte.ansehen',
    bedingungen: ['ueber', 'unter', 'ausserhalb', 'keine_daten'],
  },
  {
    wertart: 'energieziel.kurs',
    name: 'Energieziel-Kurs',
    satzname: 'der Kurs zum Energieziel',
    bezug: 'energieziel',
    form: 'zustand',
    leser: { art: 'kennzahl', feld: 'kurs_lage' },
    recht: 'messwerte.ansehen',
    zustaende: ['noch_keine_aussage', 'auf_kurs', 'knapp_dahinter', 'nicht_auf_kurs'],
    bedingungen: ['zustand'],
  },
  {
    wertart: 'messstelle.menge',
    name: 'Menge je Monat',
    satzname: 'die Menge im Monat',
    bezug: 'messstelle',
    form: 'zahl',
    leser: { art: 'zaehlung', feld: 'menge_monat' },
    recht: 'messwerte.ansehen',
    bedingungen: ['periode', 'aenderung'],
  },
  {
    wertart: 'messstelle.beobachtung',
    name: 'Beobachtung der Messstelle',
    satzname: 'die Beobachtung der Messstelle',
    bezug: 'messstelle',
    form: 'zustand',
    leser: { art: 'zaehlung', feld: 'beobachtung' },
    recht: 'messwerte.ansehen',
    zustaende: ['liefert', 'liefert_nicht_seit', 'wartet_auf_erste_daten', 'keine_datenquelle'],
    bedingungen: ['zustand'],
  },
  {
    wertart: 'messstelle.monat_unvollstaendig',
    name: 'Monat unvollständig',
    satzname: 'die Vollständigkeit des Monats',
    bezug: 'messstelle',
    form: 'zustand',
    leser: { art: 'zaehlung', feld: 'monat_vollstaendigkeit' },
    recht: 'messwerte.ansehen',
    zustaende: ['vollstaendig', 'unvollstaendig'],
    bedingungen: ['zustand'],
  },
  {
    wertart: 'erzeuger.fernsteuerung_nicht_bereit',
    name: 'Fernsteuerung nicht bereit',
    satzname: 'eine Erzeugungseinheit',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'fernsteuerung' },
    recht: 'messwerte.ansehen',
    zustaende: ['bereit', 'nicht_bereit', 'kein_direktvermarkter'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 300, erholen_s: 300, schwere: 'warnung', ziel: ['nicht_bereit'], nur_mit_anlagensteuerung: true },
  },
  {
    wertart: 'erzeuger.daten_veraltet',
    name: 'Daten veraltet',
    satzname: 'das Bild der Anlagensteuerung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'datenlage' },
    recht: 'messwerte.ansehen',
    zustaende: ['aktuell', 'veraltet'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 300, erholen_s: 300, schwere: 'warnung', ziel: ['veraltet'], nur_mit_anlagensteuerung: true },
  },
  {
    wertart: 'erzeuger.anlage_folgt_nicht',
    name: 'Anlage folgt nicht',
    satzname: 'die Anlage',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'folgen' },
    recht: 'messwerte.ansehen',
    zustaende: ['folgt', 'folgt_nicht', 'nicht_begrenzt'],
    bedingungen: ['zustand'],
    vorlage: {
      dauer_s: 300,
      erholen_s: 300,
      schwere: 'warnung',
      ziel: ['folgt_nicht'],
      schwellen: { toleranz_prozent: 5, toleranz_kw: 5 },
      nur_mit_anlagensteuerung: true,
    },
  },
  {
    wertart: 'erzeuger.grenze_von_hand',
    name: 'Grenze von Hand wird nicht eingehalten',
    satzname: 'die Grenze von Hand',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'hand_folgen' },
    recht: 'messwerte.ansehen',
    zustaende: ['folgt', 'folgt_nicht', 'ohne_grenze'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 300, erholen_s: 300, schwere: 'warnung', ziel: ['folgt_nicht'] },
  },
  {
    wertart: 'erzeuger.netzbetreiber_abgeschaltet',
    name: 'Netzbetreiber hat abgeschaltet',
    satzname: 'die Anlage',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'abschaltung' },
    recht: 'messwerte.ansehen',
    zustaende: ['abgeschaltet', 'nicht_abgeschaltet'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 0, erholen_s: 300, schwere: 'warnung', ziel: ['abgeschaltet'], nur_mit_anlagensteuerung: true },
  },
  {
    wertart: 'erzeuger.fernwirk_verbindung_weg',
    name: 'Fernwirk-Verbindung weg',
    satzname: 'die Fernwirk-Verbindung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'fernwirk' },
    recht: 'messwerte.ansehen',
    zustaende: ['verbunden', 'getrennt', 'keine_fernwirktechnik'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 600, erholen_s: 300, schwere: 'warnung', ziel: ['getrennt'], nur_mit_anlagensteuerung: true },
  },
  {
    wertart: 'erzeuger.programmstand_veraltet',
    name: 'Programmstand veraltet',
    satzname: 'der Programmstand der Anlagensteuerung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'programmstand' },
    recht: 'messwerte.ansehen',
    zustaende: ['aktuell', 'aelter'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 86400, erholen_s: 300, schwere: 'warnung', ziel: ['aelter'], nur_mit_anlagensteuerung: true },
  },
  {
    wertart: 'erzeuger.koppel_nimmt_nicht_an',
    name: 'Steuerung nimmt Wünsche nicht an',
    satzname: 'die Steuerung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'koppel_annahme' },
    recht: 'messwerte.ansehen',
    zustaende: ['nimmt_an', 'nimmt_nicht_an', 'keine_freigabe'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 300, erholen_s: 300, schwere: 'warnung', ziel: ['nimmt_nicht_an'], nur_mit_anlagensteuerung: true },
  },
  {
    wertart: 'erzeuger.bibliothek_veraltet',
    name: 'Bibliothek veraltet',
    satzname: 'die VoltPilot-Bibliothek der Steuerung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'koppel_bibliothek' },
    recht: 'messwerte.ansehen',
    zustaende: ['aktuell', 'aelter'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 86400, erholen_s: 300, schwere: 'warnung', ziel: ['aelter'], nur_mit_anlagensteuerung: true },
  },
  {
    wertart: 'erzeuger.zweiter_schreiber',
    name: 'Zweiter Schreiber',
    satzname: 'die Wünsche an die Steuerung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'erzeuger', feld: 'koppel_schreiber' },
    recht: 'messwerte.ansehen',
    zustaende: ['einer', 'zweiter_schreiber'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 60, erholen_s: 300, schwere: 'warnung', ziel: ['zweiter_schreiber'], nur_mit_anlagensteuerung: true },
  },
  {
    wertart: 'ladepunkt.wallbox_meldet_sich_nicht',
    name: 'Wallbox meldet sich nicht',
    satzname: 'die Wallbox',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'ladepunkt', feld: 'wallbox_meldet_sich_nicht' },
    recht: 'messwerte.ansehen',
    zustaende: ['erreichbar', 'nicht_erreichbar'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 900, erholen_s: 300, schwere: 'warnung', ziel: ['nicht_erreichbar'] },
  },
  {
    wertart: 'ladepunkt.ziel_wird_knapp',
    name: 'Ladeziel wird knapp',
    satzname: 'das Ladeziel',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'ladepunkt', feld: 'ziel_wird_knapp' },
    recht: 'messwerte.ansehen',
    zustaende: ['reicht', 'knapp'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'warnung', ziel: ['knapp'] },
  },
  {
    wertart: 'ladepunkt.auto_angesteckt',
    name: 'Auto angesteckt',
    satzname: 'ein Auto',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'ladepunkt', feld: 'auto_angesteckt' },
    recht: 'messwerte.ansehen',
    zustaende: ['angesteckt', 'nicht_angesteckt'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 0, erholen_s: 300, schwere: 'hinweis', ziel: ['angesteckt'], nur_mit_anlagensteuerung: false },
  },
  {
    wertart: 'ladepunkt.ladung_fertig',
    name: 'Ladung fertig',
    satzname: 'die Ladung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'ladepunkt', feld: 'ladung_fertig' },
    recht: 'messwerte.ansehen',
    zustaende: ['laedt', 'fertig', 'nicht_angesteckt'],
    bedingungen: ['zustand'],
    vorlage: { dauer_s: 0, erholen_s: 300, schwere: 'hinweis', ziel: ['fertig'], nur_mit_anlagensteuerung: false },
  },
  {
    wertart: 'steuerlogik.stoerung',
    name: 'Störung einer Logik',
    satzname: 'die Logik',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'steuerlogik', feld: 'stoerung' },
    recht: 'messwerte.ansehen',
    zustaende: ['in_ordnung', 'stoerung'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 120, erholen_s: 300, schwere: 'warnung', ziel: ['stoerung'] },
  },
  // Direktvermarktung-Zustellung (Konzept d2 §5.7 "Alarme"): fünf Meldungen ab Werk, gesät an Anlagen
  // mit einem Anschluss über den Entwurf hinaus; "Unbekannt hält" wie beim Erzeuger-Leser.
  {
    wertart: 'direktvermarktung.verbindung_weg',
    name: 'Verbindung zum Direktvermarkter',
    satzname: 'die Verbindung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'direktvermarktung', feld: 'verbindung' },
    recht: 'messwerte.ansehen',
    zustaende: ['verbunden', 'getrennt'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 720, erholen_s: 300, schwere: 'warnung', ziel: ['getrennt'] },
  },
  {
    wertart: 'direktvermarktung.partner_liest_nicht',
    name: 'Direktvermarkter fragt nicht ab',
    satzname: 'die Abfrage',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'direktvermarktung', feld: 'partner_abfrage' },
    recht: 'messwerte.ansehen',
    zustaende: ['liest', 'liest_nicht'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 2700, erholen_s: 300, schwere: 'warnung', ziel: ['liest_nicht'] },
  },
  {
    wertart: 'direktvermarktung.anlage_folgt_nicht',
    name: 'Anlage folgt dem Direktvermarkter nicht',
    satzname: 'die Einspeisegrenze',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'direktvermarktung', feld: 'einspeisegrenze' },
    recht: 'messwerte.ansehen',
    zustaende: ['folgt', 'folgt_nicht'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 300, erholen_s: 300, schwere: 'warnung', ziel: ['folgt_nicht'] },
  },
  {
    wertart: 'direktvermarktung.zugang_laeuft_ab',
    name: 'Zugang zum Direktvermarkter läuft ab',
    satzname: 'der Zugang',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'direktvermarktung', feld: 'zugang_frist_30' },
    recht: 'messwerte.ansehen',
    zustaende: ['gueltig', 'laeuft_ab'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'hinweis', ziel: ['laeuft_ab'] },
  },
  {
    wertart: 'direktvermarktung.zugang_laeuft_gleich_ab',
    name: 'Zugang zum Direktvermarkter läuft gleich ab',
    satzname: 'der Zugang',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'direktvermarktung', feld: 'zugang_frist_7' },
    recht: 'messwerte.ansehen',
    zustaende: ['gueltig', 'laeuft_ab'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'warnung', ziel: ['laeuft_ab'] },
  },
  {
    wertart: 'pv.wechselrichter_liefert_nichts',
    name: 'Wechselrichter liefert nichts',
    satzname: 'der Wechselrichter',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'pv_befund', feld: 'liefert_nichts' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'liefert_nichts'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 600, schwere: 'dringend', ziel: ['liefert_nichts'] },
  },
  {
    wertart: 'pv.unter_erwartung',
    name: 'PV-Einheit unter der Erwartung',
    satzname: 'die Einheit',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'pv_befund', feld: 'unter_erwartung' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'unter_erwartung'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 3600, schwere: 'warnung', ziel: ['unter_erwartung'] },
  },
  {
    wertart: 'pv.string_auffaellig',
    name: 'String ohne Strom oder Spannung',
    satzname: 'der Wechselrichter',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'string_befund', feld: 'string_auffaellig' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'auffaellig'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 3600, schwere: 'warnung', ziel: ['auffaellig'] },
  },
  {
    wertart: 'pv.string_hinweis',
    name: 'String schwächer als üblich',
    satzname: 'der Wechselrichter',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'string_befund', feld: 'string_hinweis' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'auffaellig'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 3600, schwere: 'hinweis', ziel: ['auffaellig'] },
  },
  {
    wertart: 'biogas.motor_steht',
    name: 'Motor steht, obwohl Gas da ist',
    satzname: 'der Motor',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'motor_steht' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'steht'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'dringend', ziel: ['steht'] },
  },
  {
    wertart: 'biogas.motor_steht_ohne_grund',
    name: 'Motor steht ohne erkannten Grund',
    satzname: 'der Motor',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'motor_steht_ohne_grund' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'steht_ohne_grund'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'warnung', ziel: ['steht_ohne_grund'] },
  },
  {
    wertart: 'biogas.gasspeicher_voll',
    name: 'Gasspeicher läuft voll',
    satzname: 'der Gasspeicher',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'gasspeicher_voll' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'voll'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 600, schwere: 'warnung', ziel: ['voll'] },
  },
  {
    wertart: 'biogas.gasspeicher_voll_motor_steht',
    name: 'Gasspeicher läuft voll, ein Motor steht',
    satzname: 'der Gasspeicher',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'gasspeicher_voll_motor_steht' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'voll_motor_steht'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 600, schwere: 'dringend', ziel: ['voll_motor_steht'] },
  },
  {
    wertart: 'biogas.gasspeicher_fast_leer',
    name: 'Gasspeicher fast leer',
    satzname: 'der Gasspeicher',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'gasspeicher_fast_leer' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'fast_leer'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 600, schwere: 'hinweis', ziel: ['fast_leer'] },
  },
  {
    wertart: 'biogas.sammelstoerung',
    name: 'Sammelstörung der Anlage',
    satzname: 'die Anlagensteuerung',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'sammelstoerung' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'sammelstoerung'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'warnung', ziel: ['sammelstoerung'] },
  },
  {
    wertart: 'biogas.ueberdruck',
    name: 'Anlage meldet Überdruck',
    satzname: 'die Anlage',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'ueberdruck' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'ueberdruck'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'dringend', ziel: ['ueberdruck'] },
  },
  {
    wertart: 'biogas.unterdruck',
    name: 'Anlage meldet Unterdruck',
    satzname: 'die Anlage',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'unterdruck' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'unterdruck'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'dringend', ziel: ['unterdruck'] },
  },
  {
    wertart: 'biogas.fackel',
    name: 'Fackel brennt',
    satzname: 'die Fackel',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'fackel' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'brennt'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 600, schwere: 'warnung', ziel: ['brennt'] },
  },
  {
    wertart: 'biogas.gasqualitaet',
    name: 'Gas nicht in Ordnung',
    satzname: 'das Biogas',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'gasqualitaet' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'nicht_in_ordnung'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 900, schwere: 'warnung', ziel: ['nicht_in_ordnung'] },
  },
  {
    wertart: 'biogas.behaelter_zu_warm',
    name: 'Behälter zu warm',
    satzname: 'der Behälter',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'behaelter_zu_warm' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'zu_warm'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 900, schwere: 'warnung', ziel: ['zu_warm'] },
  },
  {
    wertart: 'biogas.behaelter_zu_kalt',
    name: 'Behälter zu kalt',
    satzname: 'der Behälter',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'behaelter_zu_kalt' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'zu_kalt'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 900, schwere: 'warnung', ziel: ['zu_kalt'] },
  },
  {
    wertart: 'biogas.antrieb_gestoert',
    name: 'Rührwerk oder Pumpe gestört',
    satzname: 'das Rührwerk oder die Pumpe',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'antrieb_gestoert' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'gestoert'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 300, schwere: 'warnung', ziel: ['gestoert'] },
  },
  {
    wertart: 'biogas.antrieb_steht_lang',
    name: 'Rührwerk oder Pumpe steht länger als sonst',
    satzname: 'das Rührwerk oder die Pumpe',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'antrieb_steht_lang' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'steht_lang'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 900, schwere: 'hinweis', ziel: ['steht_lang'] },
  },
  {
    wertart: 'biogas.behaelter_fast_voll',
    name: 'Behälter fast voll',
    satzname: 'der Behälter',
    bezug: 'anlage',
    form: 'zustand',
    leser: { art: 'biogas_befund', feld: 'behaelter_fast_voll' },
    recht: 'messwerte.ansehen',
    zustaende: ['ok', 'fast_voll'],
    bedingungen: ['zustand'],
    vorschlag: { dauer_s: 0, erholen_s: 900, schwere: 'hinweis', ziel: ['fast_voll'] },
  },
];

const WERTART_ZU_EINTRAG: Record<string, WerteKatalogEintrag> = Object.fromEntries(
  WERTE_KATALOG.map((e) => [e.wertart, e]),
);

/** Der Katalog-Eintrag einer Wertart, oder `undefined` für eine (noch) unbekannte. */
export function katalogEintrag(wertart: string): WerteKatalogEintrag | undefined {
  return WERTART_ZU_EINTRAG[wertart];
}
