import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { liesLastgang } from "../src/datei/lastgang";
import { reihen } from "./daten/faelle";

// Anforderung: eine Größe, die auch mit hochgeladenen Daten des Kunden gerechnet wird
const datei = (name: string) => new Uint8Array(readFileSync(new URL(`./daten/${name}`, import.meta.url)));
const text = (zeilen: string[]) => new TextEncoder().encode(zeilen.join("\n"));
/** Tag des Zieljahres 2025, 0 = 1. Januar */
const tag = (monat: number, t: number) => (Date.UTC(2025, monat - 1, t) - Date.UTC(2025, 0, 1)) / 86400000;

describe("Lastgang-Dateien", () => {
  it("liest eine deutsche CSV mit Zeitstempeln am Ende des Intervalls, Lücke und Zeitumstellung", async () => {
    const l = await liesLastgang(datei("lastgang-viertelstunden-kw.csv"));
    expect(l).toMatchObject({
      einheit: "kW", intervallMinuten: 15, von: "2016-03-01", bis: "2016-04-11",
      // der 14. März fehlt in der Datei
      tageGemessen: 41, luecken: 96, negativeWerte: 0,
    });
    expect(l.spitzeKw).toBeCloseTo(3.82, 6);
    expect(l.ergaenzteMonate).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // Dienstag, 1. März 2016, steht am Dienstag, 4. März 2025: die ersten drei Zeilen der Datei
    const beginn = tag(3, 4) * 96;
    expect([...l.last.slice(beginn, beginn + 3)]).toEqual([0.14, 0.14, 0.04]);
  });

  it("liest Stundenwerte in kWh aus Excel und nimmt den Verbrauch, nicht die Einspeisung", async () => {
    const l = await liesLastgang(datei("lastgang-stunden-kwh.xlsx"));
    expect(l).toMatchObject({
      einheit: "kWh", intervallMinuten: 60, spalte: 2, von: "2016-05-02", bis: "2016-06-12",
      tageGemessen: 42, luecken: 0,
    });
    expect(l.spalten.map((s) => s.name)).toEqual(["Einspeisung [kWh]", "Verbrauch [kWh]"]);
    // eine Stunde mit 1,69 kWh sind vier Viertelstunden mit 1,69 kW
    expect(l.spitzeKw).toBeCloseTo(1.69, 6);
  });

  // gemessene Viertelstunden eines Haushalts (reihen.H2), als Export eines Messdienstes geschrieben
  const export30 = (stempel: (utc: Date) => string, zahl: (kwh: number) => string, z: string) => {
    const zeilen = [["Timestamp", "Consumption (kWh)"].join(z)];
    for (let i = 0; i < 40 * 96; i++)
      zeilen.push([stempel(new Date(Date.UTC(2025, 0, 5, 23) + i * 900000)), zahl(reihen.H2[i] / 4)].join(z));
    return text(zeilen);
  };

  it("rechnet Zeitstempel in UTC in deutsche Uhrzeit um und liest Zahlen mit Punkt", async () => {
    const l = await liesLastgang(export30((d) => d.toISOString(), (v) => v.toFixed(5), ","));
    expect([l.von, l.tageGemessen, l.luecken]).toEqual(["2025-01-06", 40, 0]);
    for (const i of [0, 37, 95, 500]) expect(l.last[tag(1, 6) * 96 + i]).toBeCloseTo(reihen.H2[i], 3);
  });

  it("liest Semikolon, Dezimalkomma und eine eigene Uhrzeit-Spalte mit Zeitraum", async () => {
    const zeilen = ["Datum;Zeit;Verbrauch [Wh]"];
    for (let i = 0; i < 35 * 96; i++) {
      const d = new Date(Date.UTC(2025, 0, 6) + i * 900000).toISOString();
      const uhr = (ms: number) => new Date(Date.UTC(2025, 0, 6) + ms).toISOString().slice(11, 16);
      zeilen.push(`${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)};${uhr(i * 900000)} - ${uhr((i + 1) * 900000)};` +
        (reihen.H2[i] * 250).toFixed(1).replace(".", ","));
    }
    const l = await liesLastgang(text(zeilen));
    expect([l.einheit, l.von, l.tageGemessen]).toEqual(["Wh", "2025-01-06", 35]);
    for (const i of [0, 96, 1000]) expect(l.last[tag(1, 6) * 96 + i]).toBeCloseTo(reihen.H2[i], 3);
  });

  it("nimmt die vom Kunden gewählte Einheit, wenn die Datei keine nennt", async () => {
    const zeilen = ["Zeit;Wert"];
    for (let i = 0; i < 30 * 24; i++) {
      const d = new Date(Date.UTC(2025, 0, 6) + i * 3600000).toISOString();
      zeilen.push(`${d.slice(0, 10)} ${d.slice(11, 16)};2`);
    }
    await expect(liesLastgang(text(zeilen))).rejects.toMatchObject({ grund: "einheit" });
    expect((await liesLastgang(text(zeilen), { einheit: "kW" })).jahresverbrauchKwh).toBeCloseTo(2 * 8760, 6);
  });

  it.each([
    ["ein PDF", text(["%PDF-1.7"]), "format"],
    ["eine alte .xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0]), "format"],
    ["Tageswerte", text(["Datum;kWh", "01.01.2025;12", "02.01.2025;13"]), "intervall"],
    ["Minutenwerte", text(["Zeit;kW", "01.01.2025 00:00;1", "01.01.2025 00:01;1", "01.01.2025 00:02;1"]), "intervall"],
    ["drei Werte", text(["Zeit;kW", "01.01.2025 00:00;1", "01.01.2025 00:15;1", "01.01.2025 00:30;1"]), "zu-kurz"],
    ["keine Zeitspalte", text(["a;b", "1;2"]), "zeit"],
  ])("sagt bei %s, was fehlt", async (_, bytes, grund) => {
    await expect(liesLastgang(bytes)).rejects.toMatchObject({ grund });
  });
});
