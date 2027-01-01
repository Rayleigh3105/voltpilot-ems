/**
 * Macht aus der Lastgang-Datei eines Kunden ein Jahr aus 35.040 Viertelstunden Leistung.
 */
import { SLOTS, SLOTS_JE_TAG, type Reihe } from "../typen";
import { leseCsv } from "./csv";
import { LeseFehler, type Tabelle, type Zelle } from "./tabelle";
import { leseXlsx } from "./xlsx";
import { leseZeit } from "./zeit";

export type Einheit = "W" | "kW" | "Wh" | "kWh" | "MWh";

export interface Leseoptionen {
  /** Spalte mit den Werten, wenn die Wahl nach Überschriften nicht passt */
  spalte?: number;
  einheit?: Einheit;
  /** Kalenderjahr der Ziel-Reihe; Wochentage werden darauf ausgerichtet */
  zielJahr?: number;
}

export interface Lastgang {
  /** kW je Viertelstunde, ein Jahr ab dem 1. Januar des Zieljahres */
  last: Reihe;
  jahresverbrauchKwh: number;
  /** höchster gemessener Wert, ohne ergänzte */
  spitzeKw: number;
  intervallMinuten: 15 | 60;
  einheit: Einheit;
  spalte: number;
  spalten: { nummer: number; name: string }[];
  /** erster und letzter gemessener Tag, JJJJ-MM-TT */
  von: string;
  bis: string;
  tageGemessen: number;
  /** fehlende Viertelstunden innerhalb des Zeitraums */
  luecken: number;
  /** Monate (1-12), die überwiegend aus anderen Wochen ergänzt sind */
  ergaenzteMonate: number[];
  negativeWerte: number;
}

const OLE = [0xd0, 0xcf, 0x11, 0xe0];
const TAG_MIN = 1440;
const MINDEST_TAGE = 28;

async function alsTabelle(bytes: Uint8Array): Promise<Tabelle> {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return leseXlsx(bytes);
  if (OLE.every((b, i) => bytes[i] === b))
    throw new LeseFehler("format", "Alte .xls-Dateien und geschützte Mappen können wir nicht lesen. Bitte speichern Sie die Datei als .xlsx oder CSV.");
  if (bytes[0] === 0x25 && bytes[1] === 0x50)
    throw new LeseFehler("format", "Aus einem PDF können wir keine Werte lesen. Bitte laden Sie CSV oder Excel hoch.");
  return leseCsv(bytes);
}

/**
 * Liest Zahlen einer Spalte. Ob "1.500" eintausendfünfhundert oder eineinhalb ist, entscheidet
 * die ganze Spalte, nicht die einzelne Zelle.
 */
function zahlenleser(werte: Zelle[]): (z: Zelle) => number | null {
  let komma = false;
  for (const w of werte) {
    if (typeof w !== "string") continue;
    const k = w.lastIndexOf(","), p = w.lastIndexOf(".");
    if (k >= 0 && p >= 0) {
      komma = k > p;
      break;
    }
    if (k >= 0) {
      komma = true;
      break;
    }
  }
  return (z) => {
    if (typeof z === "number") return Number.isFinite(z) ? z : null;
    let s = z.replace(/[\s'  ]/g, "");
    s = komma ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    return /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s) ? Number(s) : null;
  };
}

interface Aufbau {
  kopf: Tabelle;
  daten: Tabelle;
  datum: number;
  uhr: number | null;
}

/** Überschriften, Datenzeilen und die Spalten mit Datum und Uhrzeit. */
function aufbau(t: Tabelle): Aufbau {
  const istDatum = (z: Zelle) => leseZeit(z)?.datum === true;
  // Zwei Datumszeilen allein genügen nicht: "Von;01.01.2025" und "Bis;31.12.2025" sind Kopfzeilen.
  // Am Wert daneben ist es nicht zu erkennen, Excel-Werte um 40.000 sehen wie ein Datum aus.
  const erste = t.findIndex((z, i) => {
    const s = z.findIndex(istDatum);
    const danach = s < 0 ? null : leseZeit(t[i + 1]?.[s] ?? "");
    return danach?.datum === true && Math.abs(danach.minuten - leseZeit(z[s])!.minuten) <= TAG_MIN;
  });
  if (erste < 0)
    throw new LeseFehler("zeit", "Wir finden keine Spalte mit Datum und Uhrzeit. Erwartet wird zum Beispiel \"01.01.2025 00:15\".");
  const daten = t.slice(erste), probe = daten.slice(0, 200);
  const datum = probe[0].findIndex(istDatum);
  let uhr: number | null = null;
  if (probe.every((z) => leseZeit(z[datum] ?? "")?.uhr !== true)) {
    for (let s = 0; s < probe[0].length && uhr === null; s++) {
      if (s === datum) continue;
      const w = probe.map((z) => leseZeit(z[s] ?? ""));
      if (w.filter((x) => x && x.uhr && !x.datum).length >= probe.length * 0.9) uhr = s;
    }
    if (uhr === null)
      throw new LeseFehler("intervall", "Die Datei hat nur Tageswerte. Für den Speicher brauchen wir Werte je Viertelstunde oder Stunde.");
  }
  return { kopf: t.slice(0, erste), daten, datum, uhr };
}

/**
 * Die Einheit aus Zellen, die erste mit Treffer gewinnt. In Klammern ist sie sicher
 * gemeint; ein einzelnes W zählt sonst nur groß am Ende, damit "W. Meier" keine Watt sind.
 */
function einheitAus(zellen: string[]): Einheit | null {
  const namen = { mwh: "MWh", kwh: "kWh", kw: "kW", wh: "Wh", w: "W" } as const;
  for (const muster of [
    /[[(]\s*(mwh|kwh|kw|wh|w)\s*[\])]/i,
    /(?<![a-zäöü])(mwh|kwh|kw|wh)(?![a-zäöü])/i,
    /(?:^|\s)(W)$/,
  ])
    for (const z of zellen) {
      const m = muster.exec(z.trim());
      if (m) return namen[m[1].toLowerCase() as "kw"];
    }
  return null;
}

/**
 * Die Überschrift direkt über den Werten gilt, sonst die Angabe neben "Einheit". Summen weiter oben
 * stehen oft in einer anderen Einheit als die Werte; nennt der Kopf mehrere, wird gefragt.
 */
function einheitImKopf(kopf: Tabelle, spalte: number): Einheit {
  const direkt = einheitAus([String(kopf[kopf.length - 1]?.[spalte] ?? "")]);
  if (direkt) return direkt;
  for (const z of kopf) {
    const e = z.findIndex((w) => /\beinheit\b/i.test(String(w)));
    const angabe = e < 0 ? null : einheitAus([z[spalte], z[e], z[e + 1]].map((w) => String(w ?? "")));
    if (angabe) return angabe;
  }
  const alle = [...new Set(kopf.flat().flatMap((w) => einheitAus([String(w)]) ?? []))];
  if (alle.length === 1) return alle[0];
  throw new LeseFehler(
    "einheit",
    (alle.length ? `Die Datei nennt mehrere Einheiten (${alle.join(", ")}).` : "Die Datei nennt keine Einheit.") +
      " Sind die Werte Leistung in kW oder Energie in kWh?",
  );
}

/** Überschriften, deren Werte kein Verbrauch sind */
const KEIN_VERBRAUCH = /einspeis|erzeugung|lieferung|2\.29|2\.5\.0|blind|kvar|z(ä|ae)hlerstand/i;

function wertspalte(a: Aufbau, wunsch?: number) {
  const breite = Math.max(...a.daten.slice(0, 200).map((z) => z.length));
  const koepfe = (s: number) => a.kopf.map((z) => String(z[s] ?? "").trim()).filter(Boolean);
  const name = (s: number) => koepfe(s).join(" ") || `Spalte ${s + 1}`;
  const spalten: { nummer: number; name: string }[] = [];
  for (let s = 0; s < breite; s++) {
    if (s === a.datum || s === a.uhr) continue;
    const zellen = a.daten.slice(0, 200).map((z) => z[s] ?? "").filter((z) => z !== "");
    const lies = zahlenleser(zellen);
    // eine zweite Zeitspalte ("bis") ist kein Messwert; in Excel ist sie eine Zahl wie die Werte
    if (/^(von|bis|ende|datum|uhrzeit|zeit(stempel|punkt)?)$/i.test(name(s).trim())) continue;
    if (zellen.length && zellen.filter((z) => lies(z) !== null).length >= zellen.length * 0.8)
      spalten.push({ nummer: s, name: name(s) });
  }
  if (!spalten.length) throw new LeseFehler("werte", "Wir finden keine Spalte mit Messwerten.");
  const punkte = ({ nummer, name: n }: { nummer: number; name: string }) =>
    (/bezug|verbrauch|last|entnahme|wirkleistung|1\.29|1\.5\.0/i.test(n) ? 4 : 0) +
    (einheitAus(koepfe(nummer)) ? 2 : 0) +
    (/wert|menge|leistung|energie/i.test(n) ? 1 : 0) -
    (/einspeis|erzeug|liefer|2\.29|2\.5\.0|blind|kvar|status|z(ä|ae)hler|kosten|preis/i.test(n) ? 10 : 0);
  const gewuenscht = spalten.find((s) => s.nummer === wunsch);
  const gewaehlt = gewuenscht ?? spalten.reduce((b, s) => (punkte(s) > punkte(b) ? s : b));
  // nur die letzten zwei Kopfzeilen: darüber stehen oft Angaben wie "Lieferstelle"
  if (!gewuenscht && KEIN_VERBRAUCH.test(koepfe(gewaehlt.nummer).slice(-2).join(" ")))
    throw new LeseFehler(
      "werte",
      `Die Spalte "${gewaehlt.name}" sieht nicht nach Verbrauch aus. Wenn doch, wählen Sie sie bitte aus.`,
      spalten,
    );
  return { gewaehlt, gewuenscht: !!gewuenscht, spalten };
}

/**
 * Ein Zählerstand fällt fast nie und steigt fast immer; ein Verbrauch tut das nicht tagelang.
 * Wenige Rückgänge bleiben: die doppelte Stunde im Herbst steht nach Uhrzeit verschränkt, und
 * ein getauschter Zähler fängt neu an.
 */
function istZaehlerstand(zeiten: number[], werte: number[]): boolean {
  const folge = zeiten.map((_, i) => i).sort((x, y) => zeiten[x] - zeiten[y]);
  let gestiegen = 0, gefallen = 0;
  for (let i = 1; i < folge.length; i++) {
    const d = werte[folge[i]] - werte[folge[i - 1]];
    if (d < 0) gefallen++;
    if (d > 0) gestiegen++;
  }
  return folge.length >= 96 && gefallen <= folge.length / 100 && gestiegen > folge.length / 2;
}

const datumText = (tag: number) => new Date(tag * TAG_MIN * 60000).toISOString().slice(0, 10);
const wochentag = (tag: number) => (((tag + 4) % 7) + 7) % 7;
/** Der Tag, an dem es 02:00 bis 03:00 nicht gibt: letzter Sonntag im März. */
const fruehjahr = (tag: number) => {
  const d = new Date(tag * TAG_MIN * 60000);
  return d.getUTCMonth() === 2 && d.getUTCDay() === 0 && d.getUTCDate() > 24;
};

export async function liesLastgang(bytes: Uint8Array, optionen: Leseoptionen = {}): Promise<Lastgang> {
  const a = aufbau(await alsTabelle(bytes));
  const { gewaehlt, gewuenscht, spalten } = wertspalte(a, optionen.spalte);
  const einheit = optionen.einheit ?? einheitImKopf(a.kopf, gewaehlt.nummer);

  const lies = zahlenleser(a.daten.map((z) => z[gewaehlt.nummer] ?? ""));
  const zeiten: number[] = [], werte: number[] = [];
  // "23:45 - 24:00" nennt Beginn und Ende; gezählt wird der Beginn
  let tag24 = false, zeitraeume = false;
  for (const z of a.daten) {
    const d = leseZeit(z[a.datum] ?? "");
    const u = a.uhr === null ? null : leseZeit(z[a.uhr] ?? "");
    const w = lies(z[gewaehlt.nummer] ?? "");
    if (!d?.datum || w === null || (a.uhr !== null && !u)) continue;
    const minuten = d.minuten + (u ? u.minuten : 0);
    const stempel = String(z[a.uhr ?? a.datum]);
    if (/\d{1,2}:\d{2}\s*(-|–|bis)\s*\d{1,2}:\d{2}/.test(stempel)) zeitraeume = true;
    else if (stempel.includes("24:00")) tag24 = true;
    zeiten.push(minuten);
    werte.push(w);
  }
  if (zeiten.length < 2) throw new LeseFehler("werte", "Die Datei enthält keine Messwerte.");
  if (!gewuenscht && istZaehlerstand(zeiten, werte))
    throw new LeseFehler(
      "werte",
      `Die Spalte "${gewaehlt.name}" steigt fortlaufend wie ein Zählerstand. Wir brauchen den Verbrauch je Viertelstunde oder Stunde.`,
      spalten,
    );

  const abstaende = new Map<number, number>();
  const sortiert = [...zeiten].sort((x, y) => x - y);
  for (let i = 1; i < sortiert.length; i++) {
    const d = sortiert[i] - sortiert[i - 1];
    if (d > 0) abstaende.set(d, (abstaende.get(d) ?? 0) + 1);
  }
  const schritt = [...abstaende].sort((x, y) => y[1] - x[1])[0]?.[0];
  if (schritt !== 15 && schritt !== 60)
    throw new LeseFehler("intervall", `Die Werte haben einen Abstand von ${schritt ?? 0} Minuten. Wir brauchen Viertelstunden oder Stunden.`);

  // Zeitstempel am Ende des Intervalls: der erste ist 00:15 und der letzte Mitternacht
  // nur die Überschrift direkt über den Daten; Titel wie "01.01. bis 31.12." sagen nichts über Stempel
  const ueber = a.kopf[a.kopf.length - 1] ?? [];
  const ueberschrift = ueber.filter((w) => w !== "").length > 1 ? String(ueber[a.uhr ?? a.datum] ?? "") : "";
  const amEnde = !zeitraeume && (tag24 ||
    (/\b(bis|ende)\b/i.test(ueberschrift) && !/\bvon\b/i.test(ueberschrift)) ||
    (sortiert[0] % TAG_MIN === schritt && sortiert[sortiert.length - 1] % TAG_MIN === 0));

  const faktor = { W: 0.001, kW: 1, Wh: 0.001, kWh: 1, MWh: 1000 }[einheit] *
    (einheit === "kW" || einheit === "W" ? 1 : 60 / schritt);
  // Tag → Summe und Anzahl je Viertelstunde; die doppelte Stunde im Herbst wird gemittelt
  const tage = new Map<number, { summe: Float64Array; anzahl: Uint8Array; spitze: number; negativ: number }>();
  for (let i = 0; i < zeiten.length; i++) {
    let beginn = zeiten[i] - (amEnde ? schritt : 0);
    // der Stempel 03:00 nach der Umstellung beendet das Intervall, das vor 02:00 begann
    if (amEnde && zeiten[i] % TAG_MIN === 180 && fruehjahr(Math.floor(zeiten[i] / TAG_MIN))) beginn -= 60;
    const kw = Math.max(0, werte[i] * faktor);
    const tag = Math.floor(beginn / TAG_MIN);
    let e = tage.get(tag);
    if (!e)
      tage.set(tag, (e = { summe: new Float64Array(SLOTS_JE_TAG), anzahl: new Uint8Array(SLOTS_JE_TAG), spitze: 0, negativ: 0 }));
    if (kw > e.spitze) e.spitze = kw;
    if (werte[i] < 0) e.negativ++;
    const s = Math.floor((beginn - tag * TAG_MIN) / 15);
    for (let k = 0; k < schritt / 15 && s + k < SLOTS_JE_TAG; k++) {
      e.summe[s + k] += kw;
      e.anzahl[s + k]++;
    }
  }

  // Gerechnet wird mit den jüngsten zwölf Monaten; Spitze, Zeitraum und Zählungen gelten nur für sie.
  // Tage mit weniger als der Hälfte der Werte zählen nicht als gemessen.
  const juengster = [...tage].reduce(
    (x, [tag, e]) => (e.anzahl.reduce((n, a) => n + (a ? 1 : 0), 0) >= SLOTS_JE_TAG / 2 ? Math.max(x, tag) : x), 0);
  let spitzeKw = 0, negativeWerte = 0;
  const gemessen = new Map<number, Float64Array>();
  for (const [tag, e] of tage) {
    if (tag <= juengster - SLOTS / SLOTS_JE_TAG) continue;
    spitzeKw = Math.max(spitzeKw, e.spitze);
    negativeWerte += e.negativ;
    const v = new Float64Array(SLOTS_JE_TAG).fill(NaN);
    let n = 0;
    for (let s = 0; s < SLOTS_JE_TAG; s++)
      if (e.anzahl[s]) {
        v[s] = e.summe[s] / e.anzahl[s];
        n++;
      }
    if (n >= SLOTS_JE_TAG / 2) gemessen.set(tag, v);
  }
  if (gemessen.size < MINDEST_TAGE)
    throw new LeseFehler("zu-kurz", `Die Datei deckt nur ${gemessen.size} Tage ab. Wir brauchen mindestens ${MINDEST_TAGE}.`);
  const reihe = [...gemessen.keys()].sort((x, y) => x - y);
  const von = reihe[0], bis = reihe[reihe.length - 1];

  let luecken = 0;
  for (let tag = von; tag <= bis; tag++) {
    const v = gemessen.get(tag);
    const umgestellt = fruehjahr(tag);
    for (let s = 0; s < SLOTS_JE_TAG; s++) {
      if (umgestellt && s >= 8 && s < 12) continue;
      if (!v || Number.isNaN(v[s])) luecken++;
    }
  }
  // Lücken zuerst aus der Vorwoche, dann aus Nachbarwochen und Nachbartagen füllen
  for (const tag of reihe) {
    const v = gemessen.get(tag)!;
    for (let s = 0; s < SLOTS_JE_TAG; s++) {
      if (!Number.isNaN(v[s])) continue;
      for (const d of [-7, 7, -14, 14, -1, 1]) {
        const w = gemessen.get(tag + d)?.[s];
        if (w !== undefined && !Number.isNaN(w)) {
          v[s] = w;
          break;
        }
      }
      if (Number.isNaN(v[s])) v[s] = s > 0 ? v[s - 1] : 0;
    }
  }

  const zielJahr = optionen.zielJahr ?? 2025;
  const start = Date.UTC(zielJahr, 0, 1) / 86400000;
  const last = new Float64Array(SLOTS);
  const fremd = new Array<number>(12).fill(0);
  // Tage je Wochentag mit ihrer Stelle im Jahr
  const nachWochentag: { tag: number; stelle: number }[][] = [[], [], [], [], [], [], []];
  for (const tag of reihe) {
    const jahr = new Date(tag * TAG_MIN * 60000).getUTCFullYear();
    nachWochentag[wochentag(tag)].push({ tag, stelle: tag - Date.UTC(jahr, 0, 1) / 86400000 });
  }
  for (let i = 0; i < SLOTS / SLOTS_JE_TAG; i++) {
    const passend = nachWochentag[wochentag(start + i)];
    let beste = reihe[0], abstand = Infinity;
    for (const k of passend.length ? passend : reihe.map((tag) => ({ tag, stelle: tag - von }))) {
      const d = Math.abs(k.stelle - i), rund = Math.min(d, 365 - d);
      if (rund <= abstand) {
        abstand = rund;
        beste = k.tag;
      }
    }
    if (abstand > 7) fremd[new Date((start + i) * 86400000).getUTCMonth()]++;
    last.set(gemessen.get(beste)!, i * SLOTS_JE_TAG);
  }

  let jahresverbrauchKwh = 0;
  for (let i = 0; i < SLOTS; i++) jahresverbrauchKwh += last[i] * 0.25;
  return {
    last, jahresverbrauchKwh, spitzeKw, intervallMinuten: schritt, einheit,
    spalte: gewaehlt.nummer, spalten, von: datumText(von), bis: datumText(bis),
    tageGemessen: gemessen.size, luecken, negativeWerte,
    ergaenzteMonate: fremd.flatMap((n, m) => (n > 14 ? [m + 1] : [])),
  };
}
