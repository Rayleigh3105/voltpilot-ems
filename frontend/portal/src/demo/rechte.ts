/**
 * Die Rechte der beiden Demo-Anmeldungen. Wer einen Bereich führt, hat die Spalte „kundenadministrator“ des
 * Vertrags `docs/contracts/v2/rechte-matrix.json`; die Kundensicht eines Installateur-Kunden die Spalte „leser“ an
 * seinem Standort. Abgeschrieben, weil der Bau des Images die Vertragsdatei nicht sieht - `rechte.test.ts` hält
 * beide gleich.
 */
export const LESER_RECHTE: readonly string[] = [
  'aenderungsprotokoll.lesen', 'messwerte.ansehen', 'bericht.standort_abrufen', 'bezugsbasis.ansehen',
  'verbesserung.ansehen', 'verbesserung.eigene_massnahme', 'energiemanagement.ansehen', 'export.standort', 'konto.eigenes',
  'messstelle.ansehen', 'ereignisse.ansehen', 'datenquelle.ansehen', 'energieeinsatz.ansehen', 'ueberwachung.eigene',
];

export const VERWALTER_RECHTE: readonly string[] = (
  'unternehmen.bearbeiten standort.verwalten anlage.ort_berichtigen gebaeude.pflegen anlage.zuordnen aenderung.rueckwirkend ' +
  'aenderungsprotokoll.lesen anlage.verwalten geraet.einrichten komponente.loeschen aufzeichnungen.loeschen ' +
  'mess_selektion.bearbeiten messstelle.bearbeiten messstelle.quelle korrektur.erfassen bezugsgroesse.eingeben ' +
  'bezugsgroesse.importieren messwerte.ansehen kennzahl.standort_definieren kennzahl.unternehmen_definieren ' +
  'bericht.standort_abrufen bericht.standort_freigeben bericht.unternehmen bericht.unternehmen_abrufen bewertung.abrufen ' +
  'bewertung.ansehen bezugsbasis.verwalten bezugsbasis.freigeben bezugsbasis.ansehen verbesserung.verwalten ' +
  'verbesserung.abschliessen verbesserung.ansehen verbesserung.eigene_massnahme energiemanagement.verwalten ' +
  'energiemanagement.freigeben energiemanagement.ansehen export.standort export.unternehmen cockpit.anpassen ' +
  'auswertung.anlegen funktion.messen_einrichten funktion.steuern_einrichten steuerung.starten_beenden ' +
  'steuerung.anhalten_fortsetzen handeingriff.setzen betriebsweise.aendern ladepunkt.betrieb schalttest.durchfuehren ' +
  'freigabe.erteilen grenze.eintragen register.schreiben ladepunkt.anbinden prognose.befoerdern benutzer.verwalten ' +
  'zuweisung.verwalten unterstuetzung.verwalten zugriffsprotokoll.lesen konto.eigenes messstelle.ansehen ereignisse.ansehen ' +
  'datenquelle.bearbeiten datenquelle.zustaendigkeit datenquelle.ansehen messstelle.formel messstelle.verteilung ' +
  'kostenstelle.verwalten prozess.verwalten energieeinsatz.verwalten bewertung.kriterien energieeinsatz.einstufen ' +
  'energieeinsatz.ansehen messmittel.angaben netzanschluss.verwalten bezugsgroesse.verwalten ersatzwert.erfassen ' +
  'korrektur.freigeben korrektur.zuruecknehmen vieraugen.einstellen ablesung.erfassen ueberwachung.eigene ' +
  'ueberwachung.verwalten logik.bearbeiten'
).split(' ');
