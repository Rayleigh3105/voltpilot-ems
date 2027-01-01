/** Nachrichten zwischen Seite und Web Worker. */
import type { Lastgang, Leseoptionen } from "./datei/lastgang";
import type { LeseFehler } from "./datei/tabelle";
import type { Ergebnis, Fall, Groessenergebnis } from "./typen";

export type Auftrag =
  | { typ: "datei"; id: number; bytes: Uint8Array; optionen?: Leseoptionen }
  | { typ: "rechne"; id: number; fall: Fall };

export type Antwort =
  | { typ: "lastgang"; id: number; lastgang: Lastgang }
  | { typ: "fortschritt"; id: number; anteil: number; groessen: Groessenergebnis[] }
  | { typ: "ergebnis"; id: number; ergebnis: Ergebnis }
  | { typ: "abgebrochen"; id: number }
  /** `grund` nur bei Fehlern, die der Kunde an seiner Datei beheben kann */
  | { typ: "fehler"; id: number; meldung: string; grund?: LeseFehler["grund"]; spalten?: LeseFehler["spalten"] };
