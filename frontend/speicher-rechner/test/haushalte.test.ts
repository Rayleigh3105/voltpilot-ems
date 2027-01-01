import { describe, expect, it } from "vitest";
import { basis, bewerte, rechne, speicherlauf } from "../src/rechnen";
import { aufJahresverbrauch, energieKwh, mische } from "../src/reihen";
import { haushalt, lade, reihen } from "./daten/faelle";

const jahre = lade("haushaltsjahre.bin");

// Anforderung: Größe aus Messjahr 1 an Messjahr 2 geprüft, höchstens 2 kWh daneben,
// vier Haushalte; jedes aufeinanderfolgende Jahrespaar, das die Messungen hergeben
describe("zweites Messjahr", () => {
  it.each([
    ["A2016", "A2017"], ["B2016", "B2017"], ["B2017", "B2018"], ["C2016", "C2017"],
    ["D2007", "D2008"], ["D2008", "D2009"],
  ])("%s und %s", (erstes, zweites) => {
    const beste = (n: string) => rechne(haushalt(jahre[n])).besteKwh!;
    expect(Math.abs(beste(erstes) - beste(zweites))).toBeLessThanOrEqual(2);
  });
});

// Anforderung: eigene Versorgung in der Spanne der HTW-Vergleichswerte,
// über fünf Haushalte (H5 und B2016 sind dieselbe Messung).
// HTW Berlin, Unabhängigkeitsrechner: Anteil in % bei 0, 5 und 10 kWh; 1.024 kWh je kWp,
// 83,9 % Wirkungsgrad, 90 % nutzbar, 1 kW je kWh
describe("eigene Versorgung gegen die HTW-Werte", () => {
  const haushalte = [reihen.H2, reihen.H5, jahre.A2016, jahre.C2016, jahre.D2008];

  it.each([
    [4000, 10, [37.4, 70, 80.9]],
    [5000, 10, [35.9, 63.3, 76.3]],
    [5000, 5, [30.4, 55.5]],
    [8000, 10, [32.3, undefined, 62.8]],
  ] as const)("%d kWh mit %d kWp", (kwh, kwp, htw) => {
    const anteile = haushalte.map((last) => {
      const f = haushalt(aufJahresverbrauch(last, kwh), kwp);
      f.solar = mische([[reihen.S, (kwp * 1024) / energieKwh(reihen.S)]]);
      f.einspeisegrenzeKw = undefined;
      f.speicher = {
        ...f.speicher, wirkungsgrad: 0.839, mittlereKapazitaet: 0.9, leistungJeKwh: 1 / 0.9,
        verschleissEurJeKwh: 0, eigenverbrauchW: 0,
      };
      const b = basis(f);
      return [0, 5, 10].map((E) =>
        100 * (E ? bewerte(b, E, speicherlauf(b, E, f.aufgaben, [0])).eigeneVersorgung : 1 - b.ohne.bezugKwh / kwh));
    });
    htw.forEach((wert, i) => {
      if (wert === undefined) return;
      const spalte = anteile.map((a) => a[i]);
      expect(Math.min(...spalte), `${[0, 5, 10][i]} kWh`).toBeLessThanOrEqual(wert);
      expect(Math.max(...spalte), `${[0, 5, 10][i]} kWh`).toBeGreaterThanOrEqual(wert);
    });
    // der Zugewinn durch den Speicher liegt in der Mitte nicht über dem der HTW
    const mitte = (x: number[]) => [...x].sort((a, b) => a - b)[2];
    htw.forEach((wert, i) => {
      if (wert !== undefined && i > 0) expect(mitte(anteile.map((a) => a[i] - a[0]))).toBeLessThanOrEqual(wert - htw[0]);
    });
  });
});
