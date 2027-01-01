/** Die beiden Beispiele des Konzepts, nur aus der Datendatei des Rechners zusammengesetzt. */
import { readFileSync } from "node:fs";
import type werte from "../../daten/werte.json";
import { entpacke } from "../../src/datenpaket";
import { aufJahresverbrauch, mische } from "../../src/reihen";
import type { Fall, Speicherangebot } from "../../src/typen";

const b = readFileSync(new URL("../../daten/speicher-rechner-daten.bin", import.meta.url));
const paket = entpacke(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
export const angaben = paket.angaben as unknown as typeof werte & {
  basisjahr: number;
  gegenprobejahr: number;
  reihen: Record<string, { quelle: { url: string }; recht: string; stand: string }>;
};
export const reihen = paket.reihen;

const { abgaben, eeg, strompreis, speicher, annahmen, netze } = angaben;
const boerse = reihen[`boerse${angaben.basisjahr}`];

function angebot(art: "haushalt" | "gewerbe"): Speicherangebot {
  const { zins: _zins, jahre: _jahre, ...technik } = annahmen[art];
  return { ...technik, preisfaktor: 1, preisstuetzen: speicher[art].preisstuetzen as [number, number][] };
}

/** 4.500 kWh, 10 kWp Süd, fester Preis. */
export function haushalt(region = "mitte"): Fall {
  return {
    last: aufJahresverbrauch(reihen["haushalt-abends"], 4500),
    solar: mische([[reihen[`solar-${region}-s`], 10]]),
    boerse,
    bezugspreis: { art: "fest", eurJeKwh: strompreis.haushaltFest.wert },
    verguetung: {
      eurJeKwh: eeg.einspeiseverguetungUnter20Kw.wert,
      nichtsBeiNegativemPreis: eeg.nichtsBeiNegativemPreis.wert,
    },
    einspeisegrenzeKw: eeg.einspeisegrenzeAnteilUnter100Kw.wert * 10,
    speicher: angebot("haushalt"),
    zins: annahmen.haushalt.zins,
    jahre: annahmen.haushalt.jahre,
    aufgaben: { solar: true, spitze: false, guenstigLaden: false },
    reserveAnteil: 0,
  };
}

/** 389 MWh Industriebetrieb, 100 kWp Ost-West auf dem Flachdach, Börsenpreis, Netze BW Niederspannung. */
export function betrieb(region = "mitte"): Fall {
  const aufschlag = abgaben.kwkg.wert + abgaben.offshore.wert + abgaben.besondereNetznutzung.wert +
    abgaben.stromsteuerProduzierendesGewerbe.wert + abgaben.konzessionSondervertrag.wert + strompreis.gewerbeVertrieb.wert;
  return {
    last: aufJahresverbrauch(reihen.industrie, 389_000),
    solar: mische([[reihen[`solar-${region}-flach-ow`], 100]]),
    boerse,
    boerseGegenprobe: reihen[`boerse${angaben.gegenprobejahr}`],
    bezugspreis: { art: "boerse", aufschlagEurJeKwh: aufschlag, umsatzsteuer: 0 },
    netz: netze.betreiber.find((n) => n.id === "netze-bw")!.niederspannung,
    verguetung: { eurJeKwh: eeg.anzulegenderWertGewerbe.wert, nichtsBeiNegativemPreis: eeg.nichtsBeiNegativemPreis.wert },
    speicher: angebot("gewerbe"),
    zins: annahmen.gewerbe.zins,
    jahre: annahmen.gewerbe.jahre,
    aufgaben: { solar: true, spitze: true, guenstigLaden: true },
    reserveAnteil: 0,
  };
}
