/** Die Beispiel-Fälle der Prüfungen: gemessene Reihen (Quellen in README.md) und feste Annahmen. */
import { readFileSync } from "node:fs";
import { entpacke } from "../../src/datenpaket";
import { aufJahresverbrauch, mische } from "../../src/reihen";
import type { Fall, Netzentgelt } from "../../src/typen";

export function lade(name: string) {
  const b = readFileSync(new URL(`./${name}`, import.meta.url));
  return entpacke(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).reihen;
}

export const reihen = lade("reihen.bin");

/** Preisblätter Niederspannung 2027 */
export const NETZE_BW: Netzentgelt = { lp1: 16.86, ap1: 0.0719, lp2: 162.98, ap2: 0.0135 };

/** Haushalt: 10 kWp Süd, fester Preis 33 ct, Anlage ab 2027 (halbe Einspeisung, 7 ct). */
export function haushalt(last: Fall["last"], kwp = 10): Fall {
  return {
    last,
    solar: mische([[reihen.S, kwp]]),
    boerse: reihen.p25,
    bezugspreis: { art: "fest", eurJeKwh: 0.33 },
    verguetung: { eurJeKwh: 0.07, nichtsBeiNegativemPreis: true },
    einspeisegrenzeKw: 0.5 * kwp,
    speicher: {
      preisstuetzen: [[0, 1320], [16, 5608]], preisfaktor: 1, wartungAnteil: 0, mittlereKapazitaet: 0.85,
      leistungJeKwh: 0.5, wirkungsgrad: 0.9, verschleissEurJeKwh: 0.02, eigenverbrauchW: 10, eigenverbrauchEurJeKwh: 0.33,
    },
    zins: 0.03,
    jahre: 15,
    aufgaben: { solar: true, spitze: false, guenstigLaden: false },
    reserveAnteil: 0,
  };
}

export const beispielHaushalt = () => haushalt(aufJahresverbrauch(reihen.H2, 4500));

/** Betrieb: 389 MWh, 100 kWp Ost-West, Börsenpreis, Netze BW Niederspannung. */
export function beispielBetrieb(): Fall {
  return {
    last: aufJahresverbrauch(reihen.LG29, 389_000),
    solar: mische([[reihen.OW, 100 * 0.9]]),
    boerse: reihen.p25,
    boerseGegenprobe: reihen.p26,
    bezugspreis: { art: "boerse", aufschlagEurJeKwh: 0.0483, umsatzsteuer: 0 },
    netz: NETZE_BW,
    verguetung: { eurJeKwh: 0.062, nichtsBeiNegativemPreis: true },
    speicher: {
      preisstuetzen: [[0, 2150], [30, 13500], [100, 40000], [500, 150000]], preisfaktor: 1, wartungAnteil: 0.01,
      mittlereKapazitaet: 0.92, leistungJeKwh: 0.5, wirkungsgrad: 0.88, verschleissEurJeKwh: 0.02,
      eigenverbrauchW: 60, eigenverbrauchEurJeKwh: 0.2,
    },
    zins: 0.04,
    jahre: 15,
    aufgaben: { solar: true, spitze: true, guenstigLaden: true },
    reserveAnteil: 0,
  };
}
