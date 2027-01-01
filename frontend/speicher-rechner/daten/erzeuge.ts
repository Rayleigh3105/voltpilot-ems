/**
 * Baut speicher-rechner-daten.bin aus werte.json und den offenen Quellen.
 * Aufruf: npm run daten [-- <Ordner für die heruntergeladenen Quellen>]
 */
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { packe } from "../src/datenpaket";
import { energieKwh, mische } from "../src/reihen";
import { SLOTS } from "../src/typen";
import { aufZieljahr, jahresreihe } from "./kalender";
import { ertrag, type Flaeche, type Stunde } from "./solar";
import werte from "./werte.json";

const HIER = fileURLToPath(new URL(".", import.meta.url));
const ABLAGE = process.argv.slice(2).filter((a) => a !== "--")[0] ?? join(tmpdir(), `speicher-rechner-${werte.jahr}`);
mkdirSync(ABLAGE, { recursive: true });

/** Börsenjahr und Wetterjahr, auf dessen Wochentage auch die Lastgänge gelegt werden. */
const BASIS = werte.jahr - 2;
const GEGENPROBE = werte.jahr - 1;

async function hole(url: string, name: string): Promise<string> {
  const ziel = join(ABLAGE, name);
  if (!existsSync(ziel)) {
    const antwort = await fetch(url, { headers: { "user-agent": "speicher-rechner-daten" } });
    if (!antwort.ok) throw new Error(`${url}: ${antwort.status}`);
    writeFileSync(`${ziel}.teil`, new Uint8Array(await antwort.arrayBuffer()));
    renameSync(`${ziel}.teil`, ziel);
  }
  return ziel;
}

const reihen: Record<string, Float32Array> = {};
const herkunft: Record<string, unknown> = {};

// ---------------------------------------------------------------- Börsenpreise
const SMARD = "https://www.smard.de/app/chart_data/4169/DE-LU";

async function boerse() {
  const verzeichnis = JSON.parse(readFileSync(await hole(`${SMARD}/index_quarterhour.json`, "smard-index.json"), "utf8"));
  const preise = new Map<number, number>();
  for (const t of verzeichnis.timestamps as number[]) {
    if (t < Date.UTC(BASIS - 1, 11, 20)) continue;
    const woche = JSON.parse(readFileSync(await hole(`${SMARD}/4169_DE-LU_quarterhour_${t}.json`, `smard-${t}.json`), "utf8"));
    for (const [zeit, preis] of woche.series as [number, number | null][]) if (preis !== null) preise.set(zeit, preis);
  }
  for (const jahr of [BASIS, GEGENPROBE]) {
    reihen[`boerse${jahr}`] = jahresreihe(preise, jahr);
    herkunft[`boerse${jahr}`] = {
      inhalt: `Day-Ahead-Preise DE/LU ${jahr} in €/MWh`,
      quelle: { titel: "Bundesnetzagentur | SMARD.de", url: "https://www.smard.de/home/datennutzung" },
      recht: "cc-by",
      anmerkung: "Die Bundesnetzagentur prüft die Lizenzierung der Großhandelspreise im Verfahren HEDWIG (Hinweis auf der Quellenseite).",
      stand: werte.stand,
    };
  }
}

// ---------------------------------------------------------------- Solarertrag
const DWD = "https://opendata.dwd.de/climate_environment/CDC/observations_germany/climate/hourly";

const REGIONEN = [
  { id: "nord", name: "Nord (Hamburg)", station: "01975", luft: "01975", breite: 53.633, laenge: 9.988 },
  { id: "ost", name: "Ost (Potsdam)", station: "03987", luft: "03987", breite: 52.381, laenge: 13.062 },
  // Bochum misst keine Lufttemperatur; Essen-Bredeney liegt 20 km weiter
  { id: "west", name: "West (Bochum)", station: "07365", luft: "01303", breite: 51.446, laenge: 7.263 },
  { id: "mitte", name: "Mitte (Würzburg)", station: "05705", luft: "05705", breite: 49.77, laenge: 9.958 },
  { id: "sued", name: "Süd (Weihenstephan)", station: "05404", luft: "05404", breite: 48.402, laenge: 11.695 },
];

const RICHTUNGEN: Record<string, { name: string; flaechen: Flaeche[] }> = {
  s: { name: "Süd, 35°", flaechen: [{ neigung: 35, azimut: 0 }] },
  o: { name: "Ost, 35°", flaechen: [{ neigung: 35, azimut: -90 }] },
  w: { name: "West, 35°", flaechen: [{ neigung: 35, azimut: 90 }] },
  "flach-ow": { name: "Flachdach Ost-West, 10°", flaechen: [{ neigung: 10, azimut: -90 }, { neigung: 10, azimut: 90 }] },
};

/** Zeilen der Produktdatei in einem DWD-Archiv, nach Spaltennamen. */
function* dwd(zip: string): Generator<Record<string, string>> {
  const datei = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).split("\n").find((n) => n.startsWith("produkt_"))!;
  const zeilen = execFileSync("unzip", ["-p", zip, datei], { encoding: "latin1", maxBuffer: 1 << 28 }).split("\n");
  const spalten = zeilen[0].split(";").map((s) => s.trim());
  for (let i = 1; i < zeilen.length; i++) {
    const z = zeilen[i].split(";");
    if (z.length >= spalten.length - 1) yield Object.fromEntries(spalten.map((s, k) => [s, (z[k] ?? "").trim()]));
  }
}

const dwdZeit = (s: string) =>
  Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +(s.slice(11, 13) || 0));

async function luftdatei(station: string) {
  const liste = await (await fetch(`${DWD}/air_temperature/historical/`)).text();
  const name = liste.match(new RegExp(`stundenwerte_TU_${station}_\\d+_\\d+_hist\\.zip`))?.[0];
  if (!name) throw new Error(`keine Temperatur für Station ${station}`);
  return hole(`${DWD}/air_temperature/historical/${name}`, name);
}

async function solar() {
  const regionen = [];
  for (const r of REGIONEN) {
    const temperatur = new Map<number, number>();
    for (const z of dwd(await luftdatei(r.luft))) {
      if (+z.TT_TU > -100) temperatur.set(dwdZeit(z.MESS_DATUM), +z.TT_TU);
    }
    const stunden: Stunde[] = [];
    const global = new Map<number, { summe: number; anzahl: number }>();
    const zip = await hole(`${DWD}/solar/stundenwerte_ST_${r.station}_row.zip`, `stundenwerte_ST_${r.station}_row.zip`);
    for (const z of dwd(zip)) {
      const ende = dwdZeit(z.MESS_DATUM);
      const jahr = new Date(ende).getUTCFullYear();
      // J/cm² je Stunde; -999 heißt nicht gemessen
      const g = +z.FG_LBERG, d = +z.FD_LBERG;
      if (g < 0) continue;
      if (jahr >= BASIS - 9 && jahr <= BASIS) {
        const j = global.get(jahr) ?? { summe: 0, anzahl: 0 };
        global.set(jahr, { summe: j.summe + g / 360, anzahl: j.anzahl + 1 });
      }
      // ein Tag Rand, damit die Ortszeit am 1. Januar und 31. Dezember vollständig ist
      if (ende < Date.UTC(BASIS - 1, 11, 31) || ende > Date.UTC(BASIS + 1, 0, 2)) continue;
      const voll = Math.round(ende / 3_600_000) * 3_600_000;
      stunden.push({
        ende, global: g / 0.36, diffus: d < 0 ? (g / 0.36) * 0.6 : d / 0.36,
        temperatur: temperatur.get(voll) ?? temperatur.get(voll - 3_600_000) ?? 10,
      });
    }
    // nur Jahre mit mindestens 97 % der Stunden bilden den Mittelwert
    const jahre = [...global].filter(([, j]) => j.anzahl >= 0.97 * 8760);
    const mittel = jahre.reduce((s, [, j]) => s + j.summe, 0) / jahre.length;
    const basisjahr = global.get(BASIS)!;
    const faktor = mittel / ((basisjahr.summe * 8760) / basisjahr.anzahl);

    const ertraege: Record<string, number> = {};
    for (const [id, richtung] of Object.entries(RICHTUNGEN)) {
      const teile = richtung.flaechen.map((f) =>
        [jahresreihe(ertrag(stunden, r.breite, r.laenge, f), BASIS), faktor / richtung.flaechen.length] as const);
      const reihe = mische(teile);
      reihen[`solar-${r.id}-${id}`] = reihe;
      ertraege[id] = Math.round(energieKwh(reihe));
    }
    regionen.push({
      id: r.id, name: r.name, station: r.station, jahreImMittel: jahre.map(([j]) => j).sort(),
      strahlungKwhJeM2: Math.round(mittel), ertragKwhJeKwp: ertraege,
    });
    console.log(r.id, "Faktor", faktor.toFixed(3), JSON.stringify(ertraege), jahre.length, "Jahre");
  }
  herkunft.solar = {
    inhalt: `kW je kWp und Viertelstunde, Verlauf aus ${BASIS}, Jahressumme der Strahlung auf das Mittel der vollständigen Jahre ${BASIS - 9} bis ${BASIS} gebracht`,
    quelle: { titel: "Deutscher Wetterdienst, Climate Data Center: Stundenwerte Solarstrahlung und Lufttemperatur", url: `${DWD}/solar/` },
    recht: "cc-by",
    stand: werte.stand,
    regionen,
    richtungen: Object.fromEntries(Object.entries(RICHTUNGEN).map(([id, r]) => [id, r.name])),
  };
}

// ---------------------------------------------------------------- Lastgänge
const OPSD = "https://data.open-power-system-data.org/household_data/2020-04-15/household_data_15min_singleindex.csv";

/**
 * Nur Gebäude, deren Verbrauch sich aus den Zählern ganz ergibt. Nicht dabei: industrial2
 * (Handwerk, Solaranlage ohne Einspeisezähler) und public1/public2 (Schulen, höchstens ein halbes Jahr).
 */
const LASTGAENGE = [
  { id: "haushalt-tags", name: "Haushalt, auch tagsüber", gruppe: "haushalt", gebaeude: "residential2", jahr: 2016 },
  { id: "haushalt-abends", name: "Haushalt, morgens und abends", gruppe: "haushalt", gebaeude: "residential5", jahr: 2016 },
  { id: "waermepumpe", name: "Wärmepumpe", gruppe: "zusatz", gebaeude: "residential4", jahr: 2016, spalte: "heat_pump" },
  { id: "eauto", name: "E-Auto", gruppe: "zusatz", gebaeude: "residential4", jahr: 2016, spalte: "ev" },
  { id: "lager", name: "Lagerhalle", gruppe: "branche", gebaeude: "industrial1", jahr: 2016 },
  { id: "institut", name: "Forschungsinstitut (Büro und Labor)", gruppe: "branche", gebaeude: "industrial3", jahr: 2016 },
];

async function opsd() {
  const datei = await hole(OPSD, "household_data_15min.csv");
  let spalten: string[] = [];
  const stand = new Map<string, [number, number][]>(LASTGAENGE.map((l) => [l.id, []]));
  let vorher: number[] = [];
  for await (const zeile of createInterface({ input: createReadStream(datei) })) {
    const z = zeile.split(",");
    if (!spalten.length) { spalten = z; continue; }
    const utc = Date.parse(z[0]);
    // Zählerstände: die Differenz ist die Energie der Viertelstunde davor
    const jetzt = z.map((v) => (v === "" ? NaN : +v));
    for (const l of LASTGAENGE) {
      const praefix = `DE_KN_${l.gebaeude}_`;
      let kw = 0;
      spalten.forEach((s, k) => {
        if (!s.startsWith(praefix)) return;
        const art = s.slice(praefix.length);
        // Verbrauch = Bezug + Erzeugung - Einspeisung - Ladung + Entladung
        const vorzeichen = l.spalte ? (art === l.spalte ? 1 : 0)
          : art === "grid_import" || art.startsWith("pv") || art === "storage_decharge" ? 1
          : art === "grid_export" || art === "storage_charge" ? -1 : 0;
        if (vorzeichen) kw += vorzeichen * (jetzt[k] - vorher[k]) * 4;
      });
      if (Number.isFinite(kw)) stand.get(l.id)!.push([utc - 900_000, Math.max(0, kw)]);
    }
    vorher = jetzt;
  }
  for (const l of LASTGAENGE) {
    const messung = stand.get(l.id)!;
    const gemessen = messung.filter(([utc]) => new Date(utc).getUTCFullYear() === l.jahr).length / SLOTS;
    if (gemessen < 0.85) throw new Error(`${l.id}: ${l.jahr} nur zu ${Math.round(gemessen * 100)} % gemessen`);
    reihen[l.id] = aufZieljahr(messung, l.jahr, BASIS);
    herkunft[l.id] = {
      name: l.name, gruppe: l.gruppe,
      inhalt: `gemessen ${l.jahr} in Konstanz (${l.gebaeude}${l.spalte ? `, ${l.spalte}` : ""}), ${Math.round(gemessen * 100)} % des Jahres, kW`,
      quelle: { titel: "Open Power System Data, Household Data, Version 2020-04-15", url: "https://data.open-power-system-data.org/household_data/2020-04-15/" },
      recht: "cc-by",
      stand: "2020-04-15",
    };
  }
}

const ZENODO = "https://zenodo.org/api/records/3899018/files/LoadProfile_30IPs_2017.csv/content";

async function industrie() {
  const zeilen = readFileSync(await hole(ZENODO, "LoadProfile_30IPs_2017.csv"), "latin1").split("\n");
  const spalte = zeilen[1].split(";").map((s) => s.trim()).indexOf("LG 29");
  const werteKw: [number, number][] = [];
  for (const zeile of zeilen.slice(2)) {
    const z = zeile.split(";");
    const t = z[0].match(/^(\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d)/);
    if (!t) continue;
    // Zeitstempel ist das Ende der Viertelstunde in Ortszeit ohne Sommerzeit
    const utc = Date.UTC(+t[3], +t[2] - 1, +t[1], +t[4], +t[5]) - 900_000 - 3_600_000;
    werteKw.push([utc, Number(z[spalte].replace(",", "."))]);
  }
  reihen.industrie = aufZieljahr(werteKw, 2017, BASIS);
  herkunft.industrie = {
    name: "Industriebetrieb", gruppe: "branche",
    inhalt: "gemessen 2017, Betrieb LG 29 von 30, Branche nicht angegeben, kW",
    quelle: { titel: "Braeuer, Fritz: Load profile data of 50 industrial plants in Germany for one year (Zenodo 3899018)", url: "https://zenodo.org/records/3899018" },
    recht: "cc-by",
    stand: "2020-06-18",
  };
}

await boerse();
await solar();
await opsd();
await industrie();

for (const [name, r] of Object.entries(reihen)) {
  if (name.startsWith("solar")) continue;
  console.log(name, Math.round(energieKwh(r)), "Spitze", r.reduce((a, b) => Math.max(a, b), 0).toFixed(1));
}
const ziel = join(HIER, "speicher-rechner-daten.bin");
writeFileSync(ziel, packe({ ...werte, basisjahr: BASIS, gegenprobejahr: GEGENPROBE, reihen: herkunft }, reihen));
console.log(ziel);
