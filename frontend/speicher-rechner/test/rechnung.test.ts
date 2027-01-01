import { describe, expect, it } from "vitest";
import { basis, bewerte, jahreslauf, rechne, speicherlauf } from "../src/rechnen";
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

  // der Speicher dazu kostet 40.000 €: bezahlt nach 40.000 / 2.309,06 = 17,32 Jahren
  const angebot = { ...fall.speicher, preisstuetzen: [[0, 40_000], [100, 40_000]] as [number, number][], wartungAnteil: 0 };
  const g = bewerte(
    { ...basis(fall), fall: { ...fall, speicher: angebot }, ohne: vorher }, 40, { jahr: nachher, fluss: null as never, reserveAnteil: 0 });
  expect(g.bezahltNachJahren).toBeCloseTo(17.32, 2);
});

// Anforderung: Reserve für einen Stromausfall als Aufgabe des Speichers
describe("Reserve", () => {
  const fall = beispielHaushalt();
  const b = basis(fall);

  it("hält den Anteil der Kapazität aus dem Fahrplan heraus", () => {
    const j = speicherlauf(b, 16, fall.aufgaben, [0], true);
    const halb = speicherlauf({ ...b, fall: { ...fall, reserveAnteil: 0.5 } }, 16, fall.aufgaben, [0], true);
    // 16 kWh, im Mittel 85 %, davon die Hälfte: 6,8 kWh zum Fahren
    expect(Math.max(...halb.fluss.standKwh!)).toBeCloseTo(6.8, 4);
    expect(Math.max(...j.fluss.standKwh!)).toBeCloseTo(13.6, 4);
    expect(halb.jahr.geladenKwh).toBeLessThan(j.jahr.geladenKwh);
  });

  it("spart nichts, wenn alles Reserve ist", () => {
    const e = rechne({ ...fall, reserveAnteil: 1, groessen: [16] });
    expect(e.groessen[0].gewinnEur).toBeLessThan(rechne({ ...fall, groessen: [16] }).groessen[0].gewinnEur);
    expect(e.groessen[0].jahr.geladenKwh).toBe(0);
    // bleibt der Eigenverbrauch: 10 W das ganze Jahr zu 33 ct
    expect(e.groessen[0].vorteilEur).toBeCloseTo(-28.908, 6);
  });
});

// Anforderung: die richtige Größe auch für Betriebe, auch ohne Leistungspreis
it("sucht ohne Leistungspreis weiter, solange die größte Größe den höchsten Gewinn bringt", () => {
  // Betrieb mit 400 kWp und Börsenpreis: bis 20 kWh, der größten Hausgröße, steigt der Gewinn
  const betrieb = beispielBetrieb();
  const e = rechne({
    ...betrieb, netz: undefined, boerseGegenprobe: undefined, solar: betrieb.solar.map((v) => v * 4),
    verguetung: { eurJeKwh: 0.02, nichtsBeiNegativemPreis: true },
    aufgaben: { solar: true, spitze: false, guenstigLaden: true },
  });
  expect(e.besteKwh).toBeGreaterThan(20);
  const gewinne = e.groessen.map((g) => g.gewinnEur);
  expect(gewinne.at(-1)).toBeLessThan(Math.max(...gewinne));
});

// Anforderung: ab 2029 zählt keine gekappte Spitze mehr
it("rechnet die Jahre nach 2028 ohne jeden Leistungspreis", () => {
  // gemessener Haushalt mit Leistungspreis: der Speicher senkt seine Spitze auch ohne diese Aufgabe
  const haushalt = beispielHaushalt();
  // 11,118387 Jahresersparnisse sind 15 Jahre zu 4 %, 1,886095 die ersten beiden
  const spaeter = (faktor: number) => {
    const e = rechne({
      ...haushalt, zins: 0.04, groessen: [16], aufgaben: { ...haushalt.aufgaben, spitze: true },
      netz: { ...NETZE_BW, lp1: NETZE_BW.lp1 * faktor, lp2: NETZE_BW.lp2 * faktor },
    });
    const g = e.groessen[0], probe = e.gegenproben.find((p) => p.id === "spitzen-nur-bis-2028")!;
    return (probe.gewinnEur + g.anschaffungEur - 1.886095 * g.ersparnisEur) / (11.118387 - 1.886095);
  };
  // wie hoch der Leistungspreis ist, ändert an den späteren Jahren nichts
  expect(spaeter(3)).toBeCloseTo(spaeter(1), 1);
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
