import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { liesLastgang } from "../src/datei/lastgang";
import { einzelheiten, rechne } from "../src/rechnen";
import { startwerte, type Angaben, type Daten, type Messung } from "../src/ui/angaben";
import { angabenliste } from "../src/ui/angabenliste";
import { bericht } from "../src/ui/bericht";
import { viertelstundenCsv } from "../src/ui/csv";
import { baueFall } from "../src/ui/fall";
import { empfohlen, gegenproben, guete, hoechsterGewinn, REGEL, regelSatz, ueberschrift, urteil } from "../src/ui/urteil";
import { angaben, reihen } from "./daten/jahresdaten";

const daten = { werte: angaben, reihen } as unknown as Daten;

const mit = (art: "haus" | "betrieb", aendern: (a: Angaben) => void = () => {}) => {
  const a = startwerte();
  a.art = art;
  aendern(a);
  return a;
};

async function messung(solarStandort: boolean): Promise<Messung> {
  const bytes = readFileSync(new URL("./daten/lastgang-viertelstunden-kw.csv", import.meta.url));
  const bezug = await liesLastgang(new Uint8Array(bytes), { zielJahr: angaben.basisjahr });
  return { name: "lastgang.csv", datei: new File([bytes], "lastgang.csv"), bezug, solarStandort, einspeisung: null, einspeiseName: null };
}

describe("Angaben werden zum Fall", () => {
  // Anforderung: Beim Hochladen fragt die Seite nach der Solaranlage, damit Solarstrom nicht doppelt zählt
  it("rechnet an einem Standort mit Solaranlage keine zweite Anlage dazu", async () => {
    const ohne = baueFall(mit("haus"), daten, await messung(false))!;
    const mitAnlage = baueFall(mit("haus"), daten, await messung(true))!;
    expect(ohne.solar.some((x) => x > 0)).toBe(true);
    expect(mitAnlage.solar.some((x) => x > 0)).toBe(false);
  });

  // Anforderung: Netzpreise, die in den Daten fehlen, kann der Besucher selbst eintragen
  it("rechnet mit eigenen Netzpreisen erst, wenn beide eingetragen sind, und liest ct als ct", () => {
    const a = mit("betrieb", (a) => Object.assign(a.betrieb, { netz: "eigen", eigenLp: "120,50" }));
    expect(baueFall(a, daten, null)).toBeNull();
    a.betrieb.eigenAp = "4,5";
    expect(baueFall(a, daten, null)!.netz).toEqual({ lp1: 120.5, ap1: 0.045, lp2: 120.5, ap2: 0.045 });
  });
});

describe("Was die Seite über ein Ergebnis sagt", () => {
  // Entscheidung: die Seite nennt die 2-%-Regel und die Größe mit dem höchsten Gewinn
  it("nennt die Regel und die Größe mit dem höchsten Gewinn", () => {
    const e = rechne(baueFall(mit("betrieb"), daten, null)!);
    const hoechste = hoechsterGewinn(e);
    // im Beispiel liegen die beiden auseinander, sonst prüfte der Satz nichts
    expect(empfohlen(e).kwh).toBeLessThan(hoechste.kwh);
    expect(regelSatz(e)).toContain(REGEL);
    expect(regelSatz(e)).toContain(`Den höchsten Gewinn bringen ${hoechste.kwh}\u00a0kWh`);
  });

  // Anforderung: Größe eines Betriebs nur mit eigenem Lastgang, sonst das gekennzeichnete Beispiel mit Region
  it("kennzeichnet das Betriebsbeispiel mit der gewählten Region", async () => {
    const a = mit("betrieb", (a) => (a.betrieb.region = "nord"));
    expect(ueberschrift(a, null, daten)).toMatch(/^Für den Beispielbetrieb sinnvoll, Region Nord/);
    expect(ueberschrift(a, await messung(false), daten)).toBe("Für Sie sinnvoll");
  });

  // Anforderung: ohne Messwerte der Hinweis auf 1 bis 2 kWh, über 8.000 kWh die Bitte um Messwerte
  it("sagt ohne Messwerte, wie genau die Größe ist", () => {
    const satz = (kwhImJahr: number) => {
      const a = mit("haus", (a) => (a.haus.kwh = kwhImJahr));
      return guete(a, null, rechne(baueFall(a, daten, null)!), daten);
    };
    expect(satz(4500)).toContain("um 1 bis 2\u00a0kWh abweichen");
    expect(satz(9000)).toContain("laden Sie vor dem Kauf Messwerte hoch");
  });

  // Anforderung: bringt die Größe in einer Gegenprobe Verlust, rät die Seite zur Prüfung vor dem Kauf
  it("rät zur Prüfung, wenn eine Gegenprobe Verlust zeigt", () => {
    const a = mit("betrieb");
    const e = rechne(baueFall(a, daten, null)!);
    const zeilen = gegenproben(e, empfohlen(e), a, daten);
    expect(zeilen.some((z) => z.gewinnEur < 0)).toBe(true);
    expect(urteil(zeilen, empfohlen(e))).toMatch(/^Vor dem Kauf genau prüfen/);
  });
});

// Anforderung: dazu der Bericht als PDF im Browser und die 15-Minuten-Werte als CSV
describe("Bericht und CSV", () => {
  const a = mit("haus");
  const fall = baueFall(a, daten, null)!;
  const ergebnis = rechne(fall);
  const groesse = empfohlen(ergebnis);
  const einzel = einzelheiten(fall, groesse);

  it("schreibt ein PDF mit Größe und Regel, dessen Verzeichnis auf die Objekte zeigt", () => {
    const pdf = Buffer.from(bericht({
      angaben: a, liste: angabenliste(a, null, daten), messung: null, daten, fall, ergebnis, groesse, einzelheiten: einzel,
    })).toString("latin1");
    expect(pdf.startsWith("%PDF-1.")).toBe(true);
    // PDF-Zeichenketten schreiben das geschützte Leerzeichen oktal
    expect(pdf).toContain(`${groesse.kwh}\\240kWh`);
    expect(pdf).toContain("Empfohlen ist die kleinste");
    const start = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)![1]);
    const verzeichnis = pdf.slice(start).split("\n");
    expect(verzeichnis[0]).toBe("xref");
    const anzahl = Number(verzeichnis[1].split(" ")[1]);
    for (let n = 1; n < anzahl; n++)
      expect(pdf.slice(Number(verzeichnis[2 + n].slice(0, 10))).startsWith(`${n} 0 obj`)).toBe(true);
  });

  it("schreibt jede Viertelstunde des Jahres mit Dezimalkomma", () => {
    const zeilen = viertelstundenCsv(fall, einzel, angaben.jahr).split("\r\n");
    expect(zeilen.length).toBe(1 + 35040 + 1);
    expect(zeilen[1].startsWith("01.01.2027 00:00;")).toBe(true);
    expect(zeilen[35040].startsWith("31.12.2027 23:45;")).toBe(true);
    expect(zeilen[1]).toMatch(/;\d+,\d+/);
  });
});
