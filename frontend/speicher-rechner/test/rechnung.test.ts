import { describe, expect, it } from "vitest";
import { basis, jahreslauf, rechne, speicherlauf } from "../src/rechnen";
import type { Aufgaben, Fall, Jahreslauf } from "../src/typen";
import { beispielBetrieb, beispielHaushalt, NETZE_BW } from "./daten/faelle";

/** Was in den Speicher und ins Netz geht, muss aus Verbrauch und Sonne aufgehen. */
function bilanz(f: Fall, j: Jahreslauf) {
  let rest = 0;
  for (let t = 0; t < f.last.length; t++) rest += (f.last[t] - f.solar[t]) * 0.25;
  const eta = Math.sqrt(f.speicher.wirkungsgrad);
  return {
    netz: rest + j.geladenKwh - j.entladenKwh + j.abgeregeltKwh - (j.bezugKwh - j.einspeisungKwh),
    speicher: j.geladenKwh * eta - j.entladenKwh / eta - (j.speicherstandEndeKwh - j.speicherstandStartKwh),
  };
}

// Anforderung: Energiebilanz ohne Differenz
describe("Energiebilanz", () => {
  const alle: Aufgaben = { solar: true, spitze: true, guenstigLaden: true };
  for (const [name, fall, buendel] of [
    ["Haushalt", beispielHaushalt(), [{ ...alle, spitze: false, guenstigLaden: false }]],
    ["Betrieb", beispielBetrieb(), [alle, { ...alle, solar: false }, { solar: false, spitze: true, guenstigLaden: false }]],
  ] as const) {
    it(`geht beim ${name} in jedem Bündel von Aufgaben auf`, () => {
      const b = basis(fall);
      expect(bilanz(fall, b.ohne).netz).toBeCloseTo(0, 3);
      for (const aufgaben of buendel) {
        for (const kwh of name === "Haushalt" ? [2, 8, 20] : [10, 40, 250]) {
          const j = speicherlauf(b, kwh, aufgaben, [0.5]).jahr;
          expect(j.geladenKwh, `${kwh} kWh`).toBeGreaterThan(0);
          expect(bilanz(fall, j).netz, `${kwh} kWh`).toBeCloseTo(0, 3);
          // die Prognosereihen sind einfach genau: Rundungsreste unter 10 Wh im Jahr
          expect(bilanz(fall, j).speicher, `${kwh} kWh`).toBeCloseTo(0, 2);
        }
      }
    });
  }
});

// Anforderung: Netzpreise mit beiden Zweigen und ein echter Fall ohne Namen
it("rechnet einen Betrieb, den das Kappen der Spitze über 2.500 Nutzungsstunden hebt", () => {
  const fall: Fall = { ...beispielBetrieb(), netz: NETZE_BW };
  const netz = (spitzeKw: number) => {
    const fluss = {
      bezugKwh: 250_000, spitzeKw, einspeisungKwh: 0, abgeregeltKwh: 0, geladenKwh: 0, entladenKwh: 0,
      netzladungKwh: 0, speicherstandStartKwh: 0, speicherstandEndeKwh: 0, kaufEur: 0, erloesEur: 0,
    };
    return jahreslauf(fall, fluss, 0, false);
  };
  const vorher = netz(112), nachher = netz(87);
  expect([vorher.oberesNetzentgelt, nachher.oberesNetzentgelt]).toEqual([false, true]);
  expect(vorher.benutzungsstunden).toBeCloseTo(2232.14, 2);
  expect(vorher.leistungspreisEur + vorher.arbeitspreisNetzEur).toBeCloseTo(19863.32, 2);
  expect(nachher.leistungspreisEur + nachher.arbeitspreisNetzEur).toBeCloseTo(17554.26, 2);
});

// Anforderung: Gewinn nach 15 Jahren, Gegenproben mit dem Gewinn genau der empfohlenen Größe,
// Aufteilung der Ersparnis ohne doppeltes Zählen
it("weist Gewinn, Gegenproben und Herkunft für genau die empfohlene Größe aus", () => {
  const fall = { ...beispielBetrieb(), groessen: [20, 40, 150] };
  const e = rechne(fall);
  const g = e.groessen.find((x) => x.kwh === e.besteKwh)!;
  expect(g.kwh).toBe(40);
  // 13.500 € für 30 kWh, 40.000 € für 100 kWh; 15 Jahre zu 4 % sind 11,118387 Jahresersparnisse
  const anschaffung = 13500 + (10 / 70) * 26500;
  expect(g.anschaffungEur).toBeCloseTo(anschaffung, 6);
  expect(g.gewinnEur).toBeCloseTo(11.118387 * (g.vorteilEur - anschaffung * 0.01) - anschaffung, 1);
  const teurer = e.gegenproben.find((p) => p.id === "speicher-teurer")!;
  expect(teurer.gewinnEur).toBeCloseTo(
    11.118387 * (g.vorteilEur - 1.25 * anschaffung * 0.01) - 1.25 * anschaffung, 1);
  expect(e.gegenproben.map((p) => p.id)).toEqual(["speicher-teurer", "andere-boersenpreise", "spitzen-nur-bis-2028"]);
  const teile = e.herkunft!.anteile;
  expect(teile.map((a) => a.aufgabe)).toEqual(["solar", "spitze", "guenstig-laden"]);
  expect(teile.reduce((s, a) => s + a.eur, 0)).toBeCloseTo(g.vorteilEur, 6);
  // einzeln gerechnet zählte jede Aufgabe denselben Speicher noch einmal
  expect(e.herkunft!.einzelnAddiertEur).toBeGreaterThan(g.vorteilEur * 1.2);
});

it("empfiehlt ohne wirksame Aufgabe nichts", () => {
  const e = rechne({ ...beispielHaushalt(), aufgaben: { solar: false, spitze: true, guenstigLaden: true } });
  expect([e.besteKwh, e.lohntSich, e.groessen.length]).toEqual([null, false, 0]);
});

it("nennt eine Größe, die ihr Geld mit Zins nicht zurückbringt, nicht lohnend", () => {
  const e = rechne({ ...beispielHaushalt(), groessen: [20] });
  expect(e.groessen[0].gewinnEur).toBeLessThan(0);
  expect(e.lohntSich).toBe(false);
});
