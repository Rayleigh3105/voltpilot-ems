/** Die 35.040 Viertelstunden als CSV, wie eine deutsche Tabellenkalkulation sie liest. */
import { SLOTS, SLOTS_JE_TAG, type Einzelheiten, type Fall } from "../typen";

export function viertelstundenCsv(fall: Fall, d: Einzelheiten, jahr: number): string {
  const n = (x: number) => (Math.round(x * 1000) / 1000).toString().replace(".", ",");
  const zwei = (x: number) => String(x).padStart(2, "0");
  const zeilen = ["Beginn;Verbrauch kW;Solar kW;Netz ohne Speicher kW;Netz mit Speicher kW;Speicherinhalt kWh"];
  for (let i = 0; i < SLOTS; i++) {
    const tag = new Date(Date.UTC(jahr, 0, 1 + Math.floor(i / SLOTS_JE_TAG)));
    const s = i % SLOTS_JE_TAG;
    zeilen.push([
      `${zwei(tag.getUTCDate())}.${zwei(tag.getUTCMonth() + 1)}.${jahr} ${zwei(Math.floor(s / 4))}:${zwei((s % 4) * 15)}`,
      n(fall.last[i]), n(fall.solar[i]), n(d.netzOhneKw[i]), n(d.netzKw[i]), n(d.standKwh[i]),
    ].join(";"));
  }
  // ohne BOM liest Excel die Umlaute der Kopfzeile falsch
  return `\ufeff${zeilen.join("\r\n")}\r\n`;
}
