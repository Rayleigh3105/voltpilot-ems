/**
 * Datendatei des Rechners: 4 Byte Länge (little endian), JSON-Kopf, auf 4 Byte aufgefüllt,
 * dann je Reihe 35.040 Werte als Int16. Wert = Int16 * faktor der Reihe.
 */
import { SLOTS, type Reihe } from "./typen";

export interface Datenpaket {
  /** Angaben zur Herkunft, Stand und was sonst der Ersteller braucht */
  angaben: Record<string, unknown>;
  reihen: Record<string, Float32Array>;
}

export function packe(angaben: Record<string, unknown>, reihen: Record<string, Reihe>): Uint8Array {
  const namen = Object.keys(reihen);
  const faktoren = namen.map((n) => {
    let max = 0;
    for (const v of reihen[n]) max = Math.max(max, Math.abs(v));
    return max ? max / 32000 : 1;
  });
  let kopf = new TextEncoder().encode(
    JSON.stringify({ angaben, reihen: namen.map((n, i) => [n, faktoren[i]]) }),
  );
  const luecke = (4 - ((4 + kopf.length) % 4)) % 4;
  kopf = new Uint8Array([...kopf, ...new Array<number>(luecke).fill(32)]);
  const aus = new Uint8Array(4 + kopf.length + namen.length * SLOTS * 2);
  const sicht = new DataView(aus.buffer);
  sicht.setUint32(0, kopf.length, true);
  aus.set(kopf, 4);
  let o = 4 + kopf.length;
  namen.forEach((n, i) => {
    const r = reihen[n];
    if (r.length !== SLOTS) throw new Error(`Reihe ${n}: ${r.length} statt ${SLOTS} Werte`);
    for (let j = 0; j < SLOTS; j++, o += 2) sicht.setInt16(o, Math.round(r[j] / faktoren[i]), true);
  });
  return aus;
}

export function entpacke(datei: ArrayBuffer): Datenpaket {
  const sicht = new DataView(datei);
  const laenge = sicht.getUint32(0, true);
  const kopf = JSON.parse(new TextDecoder().decode(new Uint8Array(datei, 4, laenge))) as {
    angaben: Record<string, unknown>;
    reihen: [string, number][];
  };
  let o = 4 + laenge;
  if (datei.byteLength !== o + kopf.reihen.length * SLOTS * 2) {
    throw new Error("Datendatei ist unvollständig");
  }
  const reihen: Record<string, Float32Array> = {};
  for (const [name, faktor] of kopf.reihen) {
    const r = new Float32Array(SLOTS);
    for (let j = 0; j < SLOTS; j++, o += 2) r[j] = sicht.getInt16(o, true) * faktor;
    reihen[name] = r;
  }
  return { angaben: kopf.angaben, reihen };
}
