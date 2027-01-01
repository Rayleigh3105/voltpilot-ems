/// <reference lib="webworker" />
/**
 * Rechnet außerhalb der Seite. Eine neue Rechnung ersetzt die laufende: wer an einem Regler
 * zieht, will nur das Ergebnis zum letzten Stand.
 */
import { liesLastgang } from "./datei/lastgang";
import { LeseFehler } from "./datei/tabelle";
import type { Antwort, Auftrag } from "./protokoll";
import { einzelheiten, rechneSchrittweise } from "./rechnen";

const selbst = self as unknown as DedicatedWorkerGlobalScope;
const sende = (a: Antwort) => selbst.postMessage(a);
let neueste = 0;

async function bearbeite(a: Auftrag) {
  try {
    if (a.typ === "datei") {
      sende({ typ: "lastgang", id: a.id, lastgang: await liesLastgang(a.bytes, a.optionen) });
      return;
    }
    if (a.typ === "einzelheiten") {
      sende({ typ: "einzelheiten", id: a.id, einzelheiten: einzelheiten(a.fall, a.groesse) });
      return;
    }
    neueste = a.id;
    const lauf = rechneSchrittweise(a.fall);
    for (;;) {
      const schritt = lauf.next();
      if (schritt.done) {
        sende({ typ: "ergebnis", id: a.id, ergebnis: schritt.value });
        return;
      }
      sende({ typ: "fortschritt", id: a.id, ...schritt.value });
      // Platz für neue Nachrichten zwischen zwei Größen
      await new Promise((weiter) => setTimeout(weiter, 0));
      if (neueste !== a.id) {
        sende({ typ: "abgebrochen", id: a.id });
        return;
      }
    }
  } catch (e) {
    sende({
      typ: "fehler",
      id: a.id,
      meldung: e instanceof Error ? e.message : String(e),
      grund: e instanceof LeseFehler ? e.grund : undefined,
      spalten: e instanceof LeseFehler ? e.spalten : undefined,
    });
  }
}

selbst.onmessage = (e: MessageEvent<Auftrag>) => void bearbeite(e.data);
