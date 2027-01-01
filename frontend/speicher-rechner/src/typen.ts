/**
 * Datenformat des Rechenkerns. Alle Reihen haben 35.040 Viertelstunden eines Jahres
 * (365 Tage, Ortszeit) und enthalten Mittelwerte der Viertelstunde.
 */
export const SLOTS_JE_TAG = 96;
export const SLOTS = 365 * SLOTS_JE_TAG;
export const STUNDEN_JE_SLOT = 0.25;

export type Reihe = Float32Array | Float64Array;

/** Netzentgelt eines Netzbetreibers: Leistungspreis €/kW im Jahr, Arbeitspreis €/kWh. */
export interface Netzentgelt {
  /** unter 2.500 Benutzungsstunden */
  lp1: number;
  ap1: number;
  /** ab 2.500 Benutzungsstunden */
  lp2: number;
  ap2: number;
}

/** Strompreis ohne Netzentgelt aus {@link Netzentgelt}; €/kWh. */
export type Bezugspreis =
  | { art: "fest"; eurJeKwh: number }
  | { art: "boerse"; aufschlagEurJeKwh: number; umsatzsteuer: number };

export interface Verguetung {
  eurJeKwh: number;
  /** EEG 2027: in Viertelstunden mit negativem Börsenpreis gibt es nichts. */
  nichtsBeiNegativemPreis: boolean;
}

export interface Speicherangebot {
  /** Stützpunkte [nutzbare kWh, €], aufsteigend; dazwischen linear, darüber Steigung des letzten Stücks. */
  preisstuetzen: ReadonlyArray<readonly [number, number]>;
  /** Faktor auf alle Preise (Regler der Oberfläche). */
  preisfaktor: number;
  /** Wartung im Jahr als Anteil der Anschaffung. */
  wartungAnteil: number;
  /** Mittlere nutzbare Kapazität über die Nutzungsdauer als Anteil (Alterung). */
  mittlereKapazitaet: number;
  /** Lade- und Entladeleistung in kW je kWh. */
  leistungJeKwh: number;
  /** Wirkungsgrad Laden und Entladen zusammen. */
  wirkungsgrad: number;
  /** Mindestvorteil, ab dem der Fahrplan eine kWh entlädt; €/kWh. */
  verschleissEurJeKwh: number;
  /** Eigenverbrauch des Geräts in Watt, dauerhaft. */
  eigenverbrauchW: number;
  eigenverbrauchEurJeKwh: number;
}

export interface Aufgaben {
  solar: boolean;
  spitze: boolean;
  guenstigLaden: boolean;
}

/** Ein durchzurechnender Fall, fertig aufgelöst: keine Annahme mehr außerhalb dieser Felder. */
export interface Fall {
  /** Verbrauch in kW */
  last: Reihe;
  /** Solarerzeugung in kW */
  solar: Reihe;
  /** Börsenpreis in €/MWh */
  boerse: Reihe;
  /** Börsenpreise eines anderen Jahres für die Gegenprobe */
  boerseGegenprobe?: Reihe;
  bezugspreis: Bezugspreis;
  netz?: Netzentgelt;
  verguetung: Verguetung;
  /** Höchstens eingespeiste Leistung in kW; ohne Angabe unbegrenzt. */
  einspeisegrenzeKw?: number;
  speicher: Speicherangebot;
  zins: number;
  jahre: number;
  aufgaben: Aufgaben;
  /** Anteil der Kapazität, der für einen Stromausfall gefüllt bleibt und nichts spart. */
  reserveAnteil: number;
  /** Zu vergleichende nutzbare Größen in kWh; ohne Angabe passend zum Fall. */
  groessen?: number[];
}

/** Ein Jahr Stromfluss und seine Kosten. Energie in kWh, Geld in €. */
export interface Jahreslauf {
  bezugKwh: number;
  einspeisungKwh: number;
  abgeregeltKwh: number;
  geladenKwh: number;
  entladenKwh: number;
  netzladungKwh: number;
  speicherstandStartKwh: number;
  speicherstandEndeKwh: number;
  spitzeKw: number;
  /** Gekaufter Strom ohne Leistungspreis, €, mit dem Arbeitspreis des geltenden Netzentgelt-Asts. */
  einkaufEur: number;
  /** davon Arbeitspreis Netz */
  arbeitspreisNetzEur: number;
  leistungspreisEur: number;
  verguetungEur: number;
  eigenverbrauchEur: number;
  /** einkauf + leistungspreis + eigenverbrauch - verguetung */
  kostenEur: number;
  benutzungsstunden: number;
  /** true: Leistungspreis und Arbeitspreis des Asts ab 2.500 Benutzungsstunden */
  oberesNetzentgelt: boolean;
}

export interface Groessenergebnis {
  kwh: number;
  anschaffungEur: number;
  /** Ersparnis im Jahr vor Wartung */
  vorteilEur: number;
  /** Ersparnis im Jahr nach Wartung */
  ersparnisEur: number;
  /** Ersparnis über die Nutzungsdauer mit Zins, minus Anschaffung */
  gewinnEur: number;
  /** Jahre bis bezahlt; Infinity, wenn nie */
  bezahltNachJahren: number;
  eigeneVersorgung: number;
  vollzyklen: number;
  jahr: Jahreslauf;
  /** Ziel für die höchste Bezugsleistung; nur mit der Aufgabe Lastspitzen */
  spitzenzielKw?: number;
  /** Anteil der Kapazität, der für Lastspitzen zurückgehalten wird */
  spitzenreserveAnteil: number;
}

export type GegenprobeId =
  | "speicher-teurer"
  | "strom-billiger"
  | "andere-boersenpreise"
  | "spitzen-nur-bis-2028";

export interface Gegenprobe {
  id: GegenprobeId;
  /** Gewinn genau der empfohlenen Größe unter der geänderten Annahme */
  gewinnEur: number;
  /** dann empfohlene Größe; null, wenn keine Gewinn bringt */
  besteKwh: number | null;
  /** Gewinn jeder gerechneten Größe unter der geänderten Annahme */
  gewinne: { kwh: number; gewinnEur: number }[];
}

/** Was zu einer angesehenen Größe erst auf Nachfrage gerechnet wird. */
export interface Einzelheiten {
  kwh: number;
  herkunft: Herkunft;
  /** Bezug (+) oder Einspeisung (-) am Netzanschluss je Viertelstunde, kW */
  netzKw: Float32Array;
  netzOhneKw: Float32Array;
  /** Speicherinhalt am Ende der Viertelstunde */
  standKwh: Float32Array;
}

export interface Anteil {
  aufgabe: "solar" | "spitze" | "guenstig-laden";
  /** Zuwachs der Ersparnis vor Wartung durch diese Aufgabe, nacheinander gerechnet */
  eur: number;
}

export interface Herkunft {
  /** Summiert sich zum Vorteil der Größe */
  anteile: Anteil[];
  /** Summe, wenn man jede Aufgabe für sich rechnet; so viel geht nicht */
  einzelnAddiertEur: number;
}

export interface Ergebnis {
  ohneSpeicher: Jahreslauf;
  verbrauchKwh: number;
  solarKwh: number;
  groessen: Groessenergebnis[];
  /** empfohlene Größe, siehe `empfohleneGroesse`; null, wenn der Fall keine Aufgabe hat */
  besteKwh: number | null;
  /** false: selbst die empfohlene Größe verdient ihre Anschaffung nicht zurück */
  lohntSich: boolean;
  /** Größen mit mindestens 90 % des besten Gewinns */
  fastGleichGutKwh: number[];
  herkunft: Herkunft | null;
  gegenproben: Gegenprobe[];
}
