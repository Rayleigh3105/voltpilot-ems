/** Eine gelesene Datei als Zeilen und Zellen; Excel liefert Zahlen schon als Zahlen. */
export type Zelle = string | number;
export type Tabelle = Zelle[][];

/** Fehler, dessen Text dem Kunden gezeigt werden kann. */
export class LeseFehler extends Error {
  constructor(
    readonly grund: "format" | "zeit" | "werte" | "einheit" | "intervall" | "zu-kurz",
    meldung: string,
  ) {
    super(meldung);
    this.name = "LeseFehler";
  }
}
