import { describe, expect, it } from "vitest";
import werte from "../daten/werte.json";
import { rechne } from "../src/rechnen";
import { mische } from "../src/reihen";
import { reihen as konzept } from "./daten/faelle";
import { angaben, betrieb, haushalt, reihen } from "./daten/jahresdaten";

// Anforderung: die Datei wird aus den Werten neu erzeugt und jeder Wert führt auf seine Quelle zurück
describe("Datendatei", () => {
  it("enthält die Werte aus werte.json", () => {
    const { basisjahr: _b, gegenprobejahr: _g, reihen: _r, ...inDerDatei } = angaben;
    expect(inDerDatei).toEqual(werte);
  });

  it("nennt zu jeder Zahl eine Quelle und ein Nutzungsrecht", () => {
    const ohne: string[] = [];
    const gehe = (x: unknown, pfad: string, quelle: boolean, recht: boolean) => {
      if (typeof x === "number" && !(quelle && recht)) ohne.push(pfad);
      if (!x || typeof x !== "object") return;
      const o = x as { quelle?: { titel?: string }; recht?: string };
      const q = quelle || !!o.quelle?.titel, r = recht || (o.recht ?? "") in werte.rechte;
      for (const [k, v] of Object.entries(x)) gehe(v, `${pfad}.${k}`, q, r);
    };
    const { jahr: _jahr, ...rest } = werte;
    gehe(rest, "werte", false, false);
    expect(ohne).toEqual([]);
  });

  it("nennt zu jeder Reihe Quelle, Nutzungsrecht und Stand", () => {
    const ohne = Object.keys(reihen).filter((name) => {
      const h = angaben.reihen[name.startsWith("solar-") ? "solar" : name];
      return !(h?.quelle.url && h.recht in werte.rechte && h.stand);
    });
    expect(ohne).toEqual([]);
  });
});

// Anforderung: „Auch tagsüber“ und „Morgens und abends“ meinen den Verlauf, den sie nennen
describe("Haushaltsprofile", () => {
  it("auch tagsüber verbraucht zwischen 9 und 16 Uhr mehr als morgens und abends", () => {
    const mittags = (r: Float32Array) => {
      let teil = 0, alles = 0;
      for (let i = 0; i < r.length; i++) {
        alles += r[i];
        if (i % 96 >= 36 && i % 96 < 64) teil += r[i];
      }
      return teil / alles;
    };
    expect(mittags(reihen["haushalt-tags"])).toBeGreaterThan(mittags(reihen["haushalt-abends"]));
  });
});

// Anforderung: der Rechenkern rechnet die Beispiele des Konzepts (Haushalt 7 kWh, Betrieb 30 kWh)
// aus der Datendatei nach, oder die Abweichung ist erklärt (daten/README.md)
describe("Beispiele des Konzepts", () => {
  it("Haushalt: 7 kWh", () => {
    expect(rechne(haushalt()).besteKwh).toBe(7);
  });

  it("Betrieb: 50 statt 30 kWh, allein wegen der neuen Solarreihe", () => {
    expect(rechne(betrieb()).besteKwh).toBe(50);
    const mitSonneDesKonzepts = { ...betrieb(), solar: mische([[konzept.OW, 90]]) };
    expect(rechne(mitSonneDesKonzepts).besteKwh).toBe(30);
  });
});
