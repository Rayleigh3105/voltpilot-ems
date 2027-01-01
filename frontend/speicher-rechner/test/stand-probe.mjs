// Schlägt an, wenn die Datendatei älter als ein Jahr ist. Nicht Teil von `npm test`: das Ergebnis hängt
// am Datum, und ein veralteter Stand soll kein Deployment der anderen Dienste sperren.
// Aufruf: node test/stand-probe.mjs [heute als JJJJ-MM-TT]
import { readFileSync } from "node:fs";

const datei = readFileSync(new URL("../daten/speicher-rechner-daten.bin", import.meta.url));
const { angaben } = JSON.parse(datei.subarray(4, 4 + datei.readUInt32LE(0)).toString("utf8"));
const grenze = process.argv[2] ? new Date(process.argv[2]) : new Date();
grenze.setUTCFullYear(grenze.getUTCFullYear() - 1);

const staende = [["stand", angaben.stand]];
for (const [name, block] of Object.entries(angaben)) {
  if (block?.geprueft) staende.push([`${name}.geprueft`, block.geprueft]);
}
const alt = staende.filter(([, tag]) => !(Date.parse(tag) >= grenze.getTime()));
if (alt.length) {
  console.error("Daten des Speicher-Rechners sind älter als ein Jahr, siehe daten/README.md:");
  for (const [name, tag] of alt) console.error(`  ${name}: ${tag}`);
  process.exit(1);
}
console.log(`Stand ${angaben.stand}: in Ordnung`);
