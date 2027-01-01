// Lädt den gebauten Web Worker in Chromium, liest dort eine Datei und rechnet das
// Haushaltsbeispiel; nebenher zählt die Seite, ob sie dabei bedienbar bleibt.
import { createServer } from "node:http";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const wurzel = fileURLToPath(new URL("..", import.meta.url));
const server = createServer(async (anfrage, antwort) => {
  const pfad = anfrage.url === "/" ? null : anfrage.url.slice(1);
  if (pfad === null) return antwort.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Probe</title>");
  try {
    const inhalt = await readFile(wurzel + pfad);
    antwort.writeHead(200, { "content-type": pfad.endsWith(".js") ? "text/javascript" : "application/octet-stream" }).end(inhalt);
  } catch {
    antwort.writeHead(404).end();
  }
});
// je Einstieg genau eine Datei, ohne Nachlade-Stücke
const dateien = (await readdir(`${wurzel}dist`)).sort().join(",");
if (dateien !== "speicher-rechner-worker.js,speicher-rechner.js") throw new Error(`dist: ${dateien}`);
await new Promise((bereit) => server.listen(0, "127.0.0.1", bereit));
const browser = await chromium.launch();
try {
  const seite = await browser.newPage();
  const fehler = [];
  seite.on("pageerror", (e) => fehler.push(e.message));
  await seite.goto(`http://127.0.0.1:${server.address().port}/`);
  const ergebnis = await seite.evaluate(async () => {
    const R = await import("/dist/speicher-rechner.js");
    const worker = new Worker("/dist/speicher-rechner-worker.js", { type: "module" });
    const rechner = R.verbinde(worker);
    const hole = async (name) => (await fetch(`/test/daten/${name}`)).arrayBuffer();
    const datei = await rechner.lies(new Uint8Array(await hole("lastgang-stunden-kwh.xlsx")));
    const { reihen } = R.entpacke(await hole("reihen.bin"));
    let schlaege = 0, fortschritte = 0;
    const uhr = setInterval(() => schlaege++, 100);
    const beginn = performance.now();
    const e = await rechner.rechne({
      last: R.aufJahresverbrauch(reihen.H2, 4500),
      solar: R.mische([[reihen.S, 10]]),
      boerse: reihen.p25,
      bezugspreis: { art: "fest", eurJeKwh: 0.33 },
      verguetung: { eurJeKwh: 0.07, nichtsBeiNegativemPreis: true },
      einspeisegrenzeKw: 5,
      speicher: {
        preisstuetzen: [[0, 1320], [16, 5608]], preisfaktor: 1, wartungAnteil: 0, mittlereKapazitaet: 0.85,
        leistungJeKwh: 0.5, wirkungsgrad: 0.9, verschleissEurJeKwh: 0.02, eigenverbrauchW: 10, eigenverbrauchEurJeKwh: 0.33,
      },
      zins: 0.03, jahre: 15, reserveAnteil: 0,
      aufgaben: { solar: true, spitze: false, guenstigLaden: false },
    }, () => fortschritte++);
    clearInterval(uhr);
    const ms = Math.round(performance.now() - beginn);
    rechner.beenden();
    return {
      dateiTage: datei.tageGemessen, dateiSpitzeKw: datei.spitzeKw,
      besteKwh: e.besteKwh, groessen: e.groessen.length, fortschritte, ms, seitenSchlaege: schlaege,
    };
  });
  console.log(JSON.stringify(ergebnis));
  if (fehler.length || ergebnis.dateiTage !== 42 || !ergebnis.fortschritte || ergebnis.seitenSchlaege < ergebnis.ms / 200)
    throw new Error(`Probe fehlgeschlagen ${fehler.join("; ")}`);
} finally {
  await browser.close();
  server.close();
}
