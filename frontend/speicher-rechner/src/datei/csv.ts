import type { Tabelle } from "./tabelle";

function dekodiere(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Exporte aus Windows-Programmen sind oft nicht UTF-8
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Das Trennzeichen, das in den meisten Zeilen gleich oft vorkommt. */
function trennzeichen(zeilen: string[]): string {
  let bestes = ";", guete = 0;
  // Semikolon und Tabulator zuerst: ein Komma ist in deutschen Dateien meist das Dezimalzeichen
  for (const z of [";", "\t", ","]) {
    const haeufigkeit = new Map<number, number>();
    for (const zeile of zeilen) {
      const n = zeile.split(z).length - 1;
      if (n > 0) haeufigkeit.set(n, (haeufigkeit.get(n) ?? 0) + 1);
    }
    const g = Math.max(0, ...haeufigkeit.values());
    if (g > guete) {
      bestes = z;
      guete = g;
      if (z !== "," && g >= zeilen.length * 0.5) break;
    }
  }
  return bestes;
}

export function leseCsv(bytes: Uint8Array): Tabelle {
  const text = dekodiere(bytes);
  const z = trennzeichen(text.split(/\r\n|\n|\r/, 200).filter((s) => s.trim() !== ""));
  const tabelle: Tabelle = [];
  let zeile: string[] = [], zelle = "", inAnfuehrung = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inAnfuehrung) {
      if (c !== '"') zelle += c;
      else if (text[i + 1] === '"') zelle += text[++i];
      else inAnfuehrung = false;
    } else if (c === '"' && zelle.trim() === "") {
      inAnfuehrung = true;
      zelle = "";
    } else if (c === z) {
      zeile.push(zelle.trim());
      zelle = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      zeile.push(zelle.trim());
      if (zeile.some((s) => s !== "")) tabelle.push(zeile);
      zeile = [];
      zelle = "";
    } else zelle += c;
  }
  zeile.push(zelle.trim());
  if (zeile.some((s) => s !== "")) tabelle.push(zeile);
  return tabelle;
}
