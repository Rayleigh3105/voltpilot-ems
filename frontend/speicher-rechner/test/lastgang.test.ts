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

  it("liest eine Excel-Datei, deren Texte in der gemeinsamen Textliste stehen", async () => {
    const l = await liesLastgang(datei("lastgang-excel-textliste.xlsx"));
    expect(l).toMatchObject({ einheit: "kWh", intervallMinuten: 60, von: "2025-01-06", bis: "2025-02-02" });
    expect(l.spitzeKw).toBeCloseTo(2.01, 6);
    expect([...l.last.slice(tag(1, 6) * 96, tag(1, 6) * 96 + 12).filter((_, i) => i % 4 === 0)]).toEqual([0.09, 0.14, 0.065]);
  });

  /** 30 Tage Viertelstunden aus reihen.H2; `stempel` bekommt Beginn und Ende des Intervalls */
  const monat = (kopf: string[], stempel: (von: string, bis: string) => string, wert = (i: number) => reihen.H2[i].toFixed(5)) => {
    const zeit = (i: number) => {
      const d = new Date(Date.UTC(2025, 0, 6) + i * 900000).toISOString();
      return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)} ${d.slice(11, 16)}`;
    };
    return text([...kopf, ...Array.from({ length: 30 * 96 }, (_, i) => `${stempel(zeit(i), zeit(i + 1))};${wert(i)}`)]);
  };
  const beginn = async (bytes: Uint8Array) => {
    const l = await liesLastgang(bytes);
    const a = tag(1, 6) * 96;
    return { ...l, erste: [l.last[a], l.last[a + 40], l.last[a + 95]] };
  };
  const gemessen = [reihen.H2[0], reihen.H2[40], reihen.H2[95]].map((v) => expect.closeTo(v, 4));

  it.each([
    ["eine Überschrift von-bis über dem Beginn", ["Zeit (von-bis);Verbrauch (kW)"], (von: string) => von],
    ["einen Titel mit \"bis\" über der Zeitspalte", ["Lastgang 06.01.2025 bis 04.02.2025", "Zeit;kW"], (von: string) => von],
    ["Zeiträume, deren letzter auf 24:00 endet", ["Zeit;kW"], (von: string, bis: string) =>
      `${von} - ${bis.endsWith("00:00") ? "24:00" : bis.slice(11)}`],
    ["eine Spalte mit dem Ende des Intervalls", ["Bis;kW"], (_: string, bis: string) => bis],
    ["den Zeitraum in zwei Kopfzeilen", ["Von;06.01.2025", "Bis;04.02.2025", "Zeit;kW"], (von: string) => von],
  ])("liest %s ohne Versatz", async (_, kopf, stempel) => {
    const l = await beginn(monat(kopf, stempel));
    expect([l.von, l.bis, l.erste]).toEqual(["2025-01-06", "2025-02-04", gemessen]);
  });

  it("hält einen Anfangsbuchstaben in der Kopfzeile nicht für Watt", async () => {
    const l = await liesLastgang(monat(["Kunde;W. Meier", "Zeit;Verbrauch (kWh)"], (von) => von));
    expect(l.einheit).toBe("kWh");
  });

  it("entscheidet das Dezimalzeichen an der ganzen Spalte", async () => {
    // drei Wochen ganze Zahlen, erst danach das erste Komma
    const l = await liesLastgang(monat(["Zeit;kW"], (von) => von, (i) => (i < 2100 ? "1" : "0,5")));
    expect(l.spitzeKw).toBe(1);
  });

  it.each([
    ["Einspeisung", ["Zeit;Einspeisung (kWh)"], (i: number) => reihen.H2[i].toFixed(5)],
    ["Blindleistung", ["Zeit;Blindleistung (kvar)"], (i: number) => reihen.H2[i].toFixed(5)],
    ["einen Zählerstand", ["Zeit;Wert (kWh)"], (i: number) => (5000 + i * 0.1 + reihen.H2[i] / 40).toFixed(3)],
  ])("nimmt %s nur als Verbrauch, wenn der Kunde die Spalte wählt", async (_, kopf, wert) => {
    const bytes = monat(kopf, (von) => von, wert);
    await expect(liesLastgang(bytes)).rejects.toMatchObject({ grund: "werte", spalten: [{ nummer: 1 }] });
    await expect(liesLastgang(bytes, { spalte: 1, einheit: "kWh" })).resolves.toMatchObject({ spalte: 1 });
  });

  it("erkennt einen Zählerstand auch über die Zeitumstellung im Herbst", async () => {
    // 5. Oktober bis 4. November 2025 in deutscher Uhrzeit: am 26. Oktober gibt es 02:00 bis 03:00 zweimal
    const zeilen = ["Zeit;1.8.0 (kWh)"];
    let stand = 5000;
    for (let i = 0; i < 30 * 96; i++) {
      const utc = Date.UTC(2025, 9, 4, 22) + i * 900000;
      const d = new Date(utc + (utc < Date.UTC(2025, 9, 26, 1) ? 2 : 1) * 3600000).toISOString();
      zeilen.push(`${d.slice(0, 10)} ${d.slice(11, 16)};${(stand += reihen.H2[i] / 4).toFixed(3)}`);
    }
    await expect(liesLastgang(text(zeilen))).rejects.toMatchObject({ grund: "werte" });
  });

  it("nimmt die Einheit neben \"Einheit\", nicht die einer Jahressumme darüber", async () => {
    const kopf = (angabe: string[]) => [...angabe, "Jahresverbrauch (kWh);389.123", "Zeit;Wert"];
    const lies = (k: string[]) => liesLastgang(monat(k, (von) => von));
    expect((await lies(kopf(["Einheit;kW"]))).einheit).toBe("kW");
    // ohne diese Angabe sagt der Kopf nicht, welche Einheit die Werte haben
    await expect(lies(kopf(["Höchstleistung;12 kW"]))).rejects.toMatchObject({ grund: "einheit" });
  });

  it("liest Watt-Werte um 40.000 aus Excel nicht als Datum", async () => {
    const l = await liesLastgang(datei("lastgang-excel-watt.xlsx"));
    expect(l).toMatchObject({ einheit: "W", von: "2025-01-06", bis: "2025-02-02", tageGemessen: 28, luecken: 24 });
    // die Datei beginnt um 06:00 mit 47.208 W
    expect(l.last[tag(1, 6) * 96 + 24]).toBeCloseTo(47.208, 6);
  });

  it("rechnet bei mehreren Jahren nur mit den jüngsten zwölf Monaten", async () => {
    const zeilen = ["Zeit;kW"];
    for (const [jahr, kw] of [[2025, 7], [2026, 2]])
      for (let i = 0; i < 365 * 96; i++) {
        const d = new Date(Date.UTC(jahr, 0, 1) + i * 900000).toISOString();
        zeilen.push(`${d.slice(0, 10)} ${d.slice(11, 16)};${kw}`);
      }
    const l = await liesLastgang(text(zeilen));
    expect(l).toMatchObject({ von: "2026-01-01", bis: "2026-12-31", tageGemessen: 365, spitzeKw: 2 });
    expect(l.jahresverbrauchKwh).toBeCloseTo(2 * 8760, 6);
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
