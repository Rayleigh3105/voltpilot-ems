/** Der Web Worker als gewöhnliche Funktionen mit Versprechen. */
import type { Lastgang, Leseoptionen } from "./datei/lastgang";
import { LeseFehler } from "./datei/tabelle";
import type { Antwort, Auftrag } from "./protokoll";
import type { Einzelheiten, Ergebnis, Fall, Groessenergebnis } from "./typen";

/** Eine neuere Rechnung hat diese ersetzt. */
export class Abgebrochen extends Error {
  constructor() {
    super("abgebrochen");
    this.name = "Abgebrochen";
  }
}

export interface Rechner {
  lies(bytes: Uint8Array, optionen?: Leseoptionen): Promise<Lastgang>;
  rechne(fall: Fall, fortschritt?: (anteil: number, groessen: Groessenergebnis[]) => void): Promise<Ergebnis>;
  einzelheiten(fall: Fall, groesse: Groessenergebnis): Promise<Einzelheiten>;
  beenden(): void;
}

interface Offen {
  erfuellt: (wert: never) => void;
  abgelehnt: (e: Error) => void;
  fortschritt?: (anteil: number, groessen: Groessenergebnis[]) => void;
}

export function verbinde(worker: Worker): Rechner {
  const offen = new Map<number, Offen>();
  let letzte = 0;
  // nach einem Ladefehler oder `beenden` antwortet niemand mehr
  let tot: Error | null = null;
  const ende = (e: Error) => {
    tot = e;
    for (const o of offen.values()) o.abgelehnt(e);
    offen.clear();
  };
  worker.onmessage = (e: MessageEvent<Antwort>) => {
    const a = e.data, o = offen.get(a.id);
    if (!o) return;
    if (a.typ === "fortschritt") return o.fortschritt?.(a.anteil, a.groessen);
    offen.delete(a.id);
    if (a.typ === "lastgang") o.erfuellt(a.lastgang as never);
    else if (a.typ === "ergebnis") o.erfuellt(a.ergebnis as never);
    else if (a.typ === "einzelheiten") o.erfuellt(a.einzelheiten as never);
    else if (a.typ === "abgebrochen") o.abgelehnt(new Abgebrochen());
    else o.abgelehnt(a.grund ? new LeseFehler(a.grund, a.meldung, a.spalten) : new Error(a.meldung));
  };
  // ein Worker, der nicht lädt oder abstürzt, antwortet nie
  worker.onerror = (e) => ende(new Error(e.message || "Der Rechenkern ist abgebrochen."));
  const schicke = <T>(auftrag: Auftrag, fortschritt?: Offen["fortschritt"]) =>
    new Promise<T>((erfuellt, abgelehnt) => {
      if (tot) return abgelehnt(tot);
      offen.set(auftrag.id, { erfuellt, abgelehnt, fortschritt });
      worker.postMessage(auftrag);
    });
  return {
    lies: (bytes, optionen) => schicke({ typ: "datei", id: ++letzte, bytes, optionen }),
    rechne: (fall, fortschritt) => schicke({ typ: "rechne", id: ++letzte, fall }, fortschritt),
    einzelheiten: (fall, groesse) => schicke({ typ: "einzelheiten", id: ++letzte, fall, groesse }),
    beenden: () => {
      worker.terminate();
      ende(new Abgebrochen());
    },
  };
}
