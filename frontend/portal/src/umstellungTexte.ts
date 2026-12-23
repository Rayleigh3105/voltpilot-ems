/**
 * Die Kundenwörter zur Karte „Umstellung auf Pakete“: je Nutzung, die der Server aus den Daten ermittelt, ein Satz
 * dazu, was ohne Buchung passiert. Die Kennungen sind der Vertrag mit `ModulNutzung.ARTEN` im Server; ein Test
 * hält beide gleich.
 */
export const OHNE_BUCHUNG: Record<string, string> = {
  speicher: 'Speicher regelt sich selbst',
  lastspitzen: 'Speicher senkt die Bezugsspitze nicht mehr',
  ueberwachungen: 'Eigene Alarme enden',
  ladepunkte: 'Laden ohne Plan, Grenze bleibt',
  erzeuger: 'Vermarktung endet, Erzeuger laufen weiter',
  messstellen: 'Messstellen und Berichte enden',
  regeln: 'Regeln für weitere Geräte enden',
  steuerlogik: 'Eigene Steuerlogik endet',
};

/** Der Satz zu einer Kennung; eine unbekannte (neu im Server) zeigt sich selbst. */
export function ohneBuchungText(kennung: string): string {
  return OHNE_BUCHUNG[kennung] ?? kennung;
}
