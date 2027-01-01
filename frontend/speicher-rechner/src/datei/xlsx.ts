/**
 * Liest das größte Blatt einer .xlsx-Datei. Eine .xlsx ist ein ZIP mit XML darin; entpackt wird
 * mit dem `DecompressionStream` der Laufzeit. Ein Web Worker hat keinen `DOMParser`, daher
 * werden die wenigen gebrauchten Elemente mit Mustern gelesen.
 */
import { LeseFehler, type Tabelle, type Zelle } from "./tabelle";

/** Entpackt größer als das ist kein Lastgang, sondern ein Versehen oder eine ZIP-Bombe. */
const HOECHSTENS_BYTES = 200 * 1024 * 1024;

const kaputt = () =>
  new LeseFehler("format", "Die Excel-Datei ist beschädigt. Bitte speichern Sie sie neu oder als CSV.");

async function entpacke(bytes: Uint8Array, gesamt: { bytes: number }): Promise<string> {
  const strom = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const teile: Uint8Array[] = [];
  const leser = strom.getReader();
  let laenge = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    laenge += value.length;
    gesamt.bytes += value.length;
    if (gesamt.bytes > HOECHSTENS_BYTES) throw new LeseFehler("format", "Die Excel-Datei ist zu groß.");
    teile.push(value);
  }
  const alles = new Uint8Array(laenge);
  let p = 0;
  for (const t of teile) {
    alles.set(t, p);
    p += t.length;
  }
  return new TextDecoder().decode(alles);
}

/** Dateiname → Inhalt, nach dem Verzeichnis am Ende des Archivs. */
function verzeichnis(b: Uint8Array) {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let ende = b.length - 22;
  while (ende >= 0 && d.getUint32(ende, true) !== 0x06054b50) ende--;
  if (ende < 0) throw kaputt();
  const anzahl = d.getUint16(ende + 10, true);
  let p = d.getUint32(ende + 16, true);
  const dateien = new Map<string, { art: number; daten: Uint8Array }>();
  for (let i = 0; i < anzahl; i++) {
    if (d.getUint32(p, true) !== 0x02014b50) throw kaputt();
    const art = d.getUint16(p + 10, true), groesse = d.getUint32(p + 20, true);
    const n = d.getUint16(p + 28, true), extra = d.getUint16(p + 30, true), kommentar = d.getUint16(p + 32, true);
    const lokal = d.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + n));
    const start = lokal + 30 + d.getUint16(lokal + 26, true) + d.getUint16(lokal + 28, true);
    dateien.set(name, { art, daten: b.subarray(start, start + groesse) });
    p += 46 + n + extra + kommentar;
  }
  return dateien;
}

const ENTITAETEN: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const text = (s: string) =>
  s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (ganz, e: string) =>
    e[0] === "#"
      ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : (ENTITAETEN[e] ?? ganz));

/** Alle `<t>` eines Abschnitts hintereinander; formatierter Text liegt in Stücken. */
const inhalt = (xml: string) => {
  let s = "";
  for (const m of xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?t>/g)) s += m[1];
  return text(s);
};

function spalte(bezug: string): number {
  let n = 0;
  for (const c of bezug) {
    const w = c.charCodeAt(0) - 64;
    if (w < 1 || w > 26) break;
    n = n * 26 + w;
  }
  return n - 1;
}

function blatt(xml: string, texte: string[]): Tabelle {
  const tabelle: Tabelle = [];
  for (const z of xml.matchAll(/<(?:\w+:)?row(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const zeile: Zelle[] = [];
    for (const m of (z[1] ?? "").matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const attribute = m[1] ?? "", innen = m[2] ?? "";
      const bezug = /\sr="([A-Z]+)/.exec(attribute)?.[1];
      const art = /\st="(\w+)"/.exec(attribute)?.[1];
      const v = /<(?:\w+:)?v>([^<]*)<\//.exec(innen)?.[1];
      let wert: Zelle = "";
      if (art === "inlineStr") wert = inhalt(innen);
      else if (v !== undefined) {
        if (art === "s") wert = texte[Number(v)] ?? "";
        else if (art === "str" || art === "d") wert = text(v);
        else if (art === "e" || art === "b") wert = "";
        else wert = Number(v);
      }
      const i = bezug ? spalte(bezug) : zeile.length;
      while (zeile.length < i) zeile.push("");
      zeile[i] = wert;
    }
    if (zeile.some((w) => w !== "")) tabelle.push(zeile);
  }
  return tabelle;
}

export async function leseXlsx(bytes: Uint8Array): Promise<Tabelle> {
  const dateien = verzeichnis(bytes);
  const gesamt = { bytes: 0 };
  const lies = async (name: string) => {
    const d = dateien.get(name);
    if (!d) return "";
    if (d.art === 0) return new TextDecoder().decode(d.daten);
    if (d.art !== 8) throw kaputt();
    try {
      return await entpacke(d.daten, gesamt);
    } catch (e) {
      throw e instanceof LeseFehler ? e : kaputt();
    }
  };
  const texte: string[] = [];
  for (const m of (await lies("xl/sharedStrings.xml")).matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g))
    texte.push(inhalt(m[1]));
  let groesstes: Tabelle = [];
  for (const name of dateien.keys()) {
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(name)) continue;
    const t = blatt(await lies(name), texte);
    if (t.length > groesstes.length) groesstes = t;
  }
  if (!groesstes.length) throw kaputt();
  return groesstes;
}
