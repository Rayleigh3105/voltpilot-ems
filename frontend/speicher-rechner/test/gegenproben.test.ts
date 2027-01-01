import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fahre } from "../src/fahrplan";
import { basis, bewerte, empfohleneGroesse, rechne, speicherlauf } from "../src/rechnen";
import { beispielBetrieb, beispielHaushalt } from "./daten/faelle";

const referenz = (name: string) => JSON.parse(readFileSync(new URL(`./referenzen/${name}`, import.meta.url), "utf8"));
const beispiel = (art: string) => (art === "haus" ? beispielHaushalt() : beispielBetrieb());

// Anforderung: auf denselben Wochen mit bekannter Zukunft höchstens 3 % unter einem
// unabhängigen Löser und höchstens 5 % Abweichung zum Planer in services/optimization
describe("Wochen mit bekannter Zukunft", () => {
  const wochen: { fall: string; kwh: number; tag: number; loeserEur: number; emsEur: number }[] =
    referenz("bekannte-zukunft.json");

  it.each(wochen)("$fall ab Tag $tag", ({ fall: art, kwh, tag, loeserEur, emsEur }) => {
    const fall = beispiel(art), b = basis(fall), sp = fall.speicher;
    const woche = (r: ArrayLike<number>) => Float64Array.from({ length: 672 }, (_, i) => r[tag * 96 + i]);
    const m = { last: woche(b.markt.last), solar: woche(b.markt.solar), kauf: woche(b.markt.kauf), erloes: woche(b.markt.erloes) };
    const kapazitaet = kwh * sp.mittlereKapazitaet, eta = Math.sqrt(sp.wirkungsgrad);
    const grenze = fall.einspeisegrenzeKw ?? Infinity;
    const o = fahre(m, {
      kapazitaetKwh: kapazitaet, leistungKw: kapazitaet * sp.leistungJeKwh, eta,
      verschleissEurJeKwh: sp.verschleissEurJeKwh, einspeisegrenzeKw: grenze,
      netzladen: art === "betrieb", zielKw: Infinity, reserveKwh: 0,
    }, { wissen: "bekannt" });
    let ohne = 0;
    for (let i = 0; i < 672; i++) {
      const netz = Math.max(m.last[i] - m.solar[i], -grenze);
      ohne += 0.25 * netz * (netz > 0 ? m.kauf[i] : m.erloes[i]);
    }
    // Restinhalt wie in pruefung/referenz.py: 8 ct je kWh
    const vorteil = ohne - (o.kaufEur - o.erloesEur + o.entladenKwh * sp.verschleissEurJeKwh) +
      (o.speicherstandEndeKwh - o.speicherstandStartKwh) * 0.08 * eta;
    expect(vorteil).toBeGreaterThanOrEqual(loeserEur * 0.97);
    expect(Math.abs(vorteil / emsEur - 1)).toBeLessThanOrEqual(0.05);
  });
});

// Anforderung: über ein ganzes Jahr dieselbe beste Größe wie ein unabhängiger Planer ohne
// Blick in die Zukunft, höchstens 3 % weniger Ersparnis
describe("ein Jahr gegen den Planer ohne Vorausblick", () => {
  const jahr: Record<string, { kwh: number; vorteilEur: number }[]> = referenz("jahr-ohne-vorausblick.json");

  // Anforderung: liegen zwei Größen höchstens 2 % auseinander, wird die kleinere empfohlen
  it.each([["haus", 7], ["betrieb", 30]] as const)("%s", (art, empfohlen) => {
    const fall = beispiel(art), b = basis(fall);
    const groessen = jahr[art].map((r) => bewerte(b, r.kwh, speicherlauf(b, r.kwh, fall.aufgaben, [0, 0.25, 0.5, 1])));
    const andere = jahr[art].map((r, i) => bewerte(b, r.kwh, {
      fluss: null as never, reserveAnteil: 0,
      jahr: { ...groessen[i].jahr, kostenEur: b.ohne.kostenEur - r.vorteilEur },
    }));
    groessen.forEach((g, i) => expect(g.vorteilEur, `${g.kwh} kWh`).toBeGreaterThanOrEqual(jahr[art][i].vorteilEur * 0.97));
    expect(empfohleneGroesse(andere).kwh).toBe(empfohlen);
    expect(rechne(fall).besteKwh).toBe(empfohlen);
  });
});
