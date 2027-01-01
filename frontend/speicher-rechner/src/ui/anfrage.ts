/**
 * Die einzige Stelle, an der etwas den Browser verlässt: die Website setzt `sende` und nimmt die
 * Anfrage entgegen. Ohne sie bietet die Seite kein Absenden an.
 */
export interface Anfrage {
  art: "anfrage" | "bericht";
  email: string;
  /** nur mit ausdrücklichem Häkchen */
  werbung: boolean;
  name?: string;
  telefon?: string;
  wechselrichter?: string;
  nachricht?: string;
  groesseKwh: number | null;
  /** die Angaben in Worten, wie auf der Seite gewählt */
  angaben: [string, string][];
  /** der Bericht als PDF */
  bericht: Blob;
  /** nur mit ausdrücklichem Häkchen */
  messwerte: File[];
}

export interface Einbau {
  sende?: (anfrage: Anfrage) => Promise<void>;
  /** Seite mit den Datenschutzhinweisen; ohne Angabe kein Link */
  datenschutzUrl?: string;
}

declare global {
  interface Window {
    VoltPilotSpeicherRechner?: Einbau;
  }
}
