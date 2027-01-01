/**
 * Kleinster PDF-Schreiber für den Bericht: A4, Helvetica aus dem Lesegerät (nichts wird
 * eingebettet), Text, Linien und Flächen.
 */
const BREITE = 595, HOEHE = 842, RAND = 48;
export const NUTZBREITE = BREITE - 2 * RAND;

/** Zeichenbreiten der Helvetica in 1/1000 für die Zeichen 32 bis 126 (Adobe AFM). */
const NORMAL = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584".split(" ").map(Number);
const FETT = "278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584".split(" ").map(Number);

/** Zeichen außerhalb von Latin-1, die WinAnsi an anderer Stelle kennt. */
const WINANSI: Record<string, number> = { "€": 128, "‚": 130, "„": 132, "…": 133, "’": 146, "“": 147, "”": 148, "•": 149, "–": 150, "−": 150 };
const ALS: Record<string, string> = { ä: "a", ö: "o", ü: "u", Ä: "A", Ö: "O", Ü: "U", ß: "b" };

function byte(c: string): number {
  const w = WINANSI[c];
  if (w) return w;
  const n = c.charCodeAt(0);
  return n < 256 && (n >= 32 || n === 10) ? n : 63;
}

export function textbreite(text: string, groesse: number, fett = false): number {
  const t = fett ? FETT : NORMAL;
  let b = 0;
  for (const c of text) b += t[(ALS[c] ?? c).charCodeAt(0) - 32] ?? 556;
  return (b * groesse) / 1000;
}

function umbrich(text: string, groesse: number, fett: boolean, breite: number): string[] {
  const zeilen: string[] = [];
  let zeile = "";
  // geschützte Leerzeichen trennen nicht
  for (const wort of text.split(" ")) {
    const mit = zeile ? `${zeile} ${wort}` : wort;
    if (zeile && textbreite(mit, groesse, fett) > breite) {
      zeilen.push(zeile);
      zeile = wort;
    } else zeile = mit;
  }
  if (zeile) zeilen.push(zeile);
  return zeilen;
}

const roh = (text: string) => [...text].map((c) => {
  const b = byte(c);
  return b === 40 || b === 41 || b === 92 ? `\\${c}` : b < 127 ? String.fromCharCode(b) : `\\${b.toString(8).padStart(3, "0")}`;
}).join("");

export interface Stil {
  groesse?: number;
  fett?: boolean;
  grau?: boolean;
  abstand?: number;
}

export class Pdf {
  private seiten: string[] = [""];
  private y = HOEHE - RAND;

  private schreibe(befehl: string) {
    this.seiten[this.seiten.length - 1] += befehl + "\n";
  }

  /** Beginnt eine neue Seite, wenn `hoehe` nicht mehr passt. */
  platz(hoehe: number) {
    if (this.y - hoehe >= RAND) return;
    this.seiten.push("");
    this.y = HOEHE - RAND;
  }

  luecke(hoehe: number) {
    this.y -= hoehe;
  }

  private setze(text: string, x: number, y: number, groesse: number, fett: boolean, grau: boolean) {
    this.schreibe(`BT /F${fett ? 2 : 1} ${groesse} Tf ${grau ? "0.28 0.33 0.41" : "0.12 0.16 0.23"} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${roh(text)}) Tj ET`);
  }

  /** Absatz über die ganze Breite, mit Umbruch. */
  text(text: string, { groesse = 10, fett = false, grau = false, abstand = 4 }: Stil = {}) {
    for (const zeile of umbrich(text, groesse, fett, NUTZBREITE)) {
      this.platz(groesse * 1.4);
      this.y -= groesse * 1.4;
      this.setze(zeile, RAND, this.y + groesse * 0.3, groesse, fett, grau);
    }
    this.y -= abstand;
  }

  ueberschrift(text: string) {
    // eine Überschrift steht nie allein am Seitenende
    this.platz(70);
    this.luecke(10);
    this.text(text, { groesse: 13, fett: true, abstand: 4 });
  }

  /** Tabellenzeile: erste Spalte links mit Umbruch, die übrigen rechtsbündig in `spalten` Punkten Breite. */
  zeile(zellen: string[], spalten: number[], { groesse = 9.5, fett = false, grau = false }: Stil = {}) {
    const erste = NUTZBREITE - spalten.reduce((a, b) => a + b, 0);
    const links = umbrich(zellen[0], groesse, fett, erste - 6);
    const hoehe = links.length * groesse * 1.35 + 5;
    this.platz(hoehe);
    links.forEach((l, i) => this.setze(l, RAND, this.y - (i + 1) * groesse * 1.35 + 2, groesse, fett, grau));
    let x = RAND + erste;
    spalten.forEach((b, i) => {
      x += b;
      const t = zellen[i + 1] ?? "";
      this.setze(t, x - textbreite(t, groesse, fett), this.y - groesse * 1.35 + 2, groesse, fett, grau);
    });
    this.y -= hoehe;
    this.schreibe(`0.85 0.88 0.92 RG 0.5 w ${RAND} ${(this.y + 1).toFixed(2)} m ${BREITE - RAND} ${(this.y + 1).toFixed(2)} l S`);
  }

  /** Waagerechter Balken von 0 bis `anteil` der halben Breite, für Werte zu beiden Seiten von null. */
  balken(name: string, wert: string, anteil: number, hervor: boolean) {
    this.platz(13);
    this.y -= 13;
    const null0 = RAND + 150, halb = (NUTZBREITE - 150) / 2;
    this.setze(name, RAND, this.y + 3, 9, hervor, false);
    this.setze(wert, null0 - 55 - textbreite(wert, 9, hervor), this.y + 3, 9, hervor, false);
    const b = anteil * halb;
    this.schreibe(`${hervor ? "0.12 0.23 0.37" : b < 0 ? "0.84 0.87 0.91" : "0.48 0.64 0.97"} rg ${(null0 + halb + Math.min(0, b)).toFixed(2)} ${(this.y + 1).toFixed(2)} ${Math.abs(b).toFixed(2)} 9 re f`);
  }

  bytes(): Uint8Array {
    const n = this.seiten.length;
    const objekte = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Count ${n} /Kids [${this.seiten.map((_, i) => `${5 + 2 * i} 0 R`).join(" ")}] >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    ];
    this.seiten.forEach((inhalt, i) => {
      const fuss = `BT /F1 8 Tf 0.28 0.33 0.41 rg ${BREITE - RAND - 40} 24 Td (Seite ${i + 1} von ${n}) Tj ET\n`;
      objekte.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${BREITE} ${HOEHE}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`,
        `<< /Length ${inhalt.length + fuss.length} >>\nstream\n${inhalt}${fuss}endstream`,
      );
    });
    // alle Zeichen oberhalb von ASCII sind als \ooo maskiert, darum zählt ein Zeichen ein Byte
    let aus = "%PDF-1.4\n";
    const stellen = objekte.map((o, i) => {
      const s = aus.length;
      aus += `${i + 1} 0 obj\n${o}\nendobj\n`;
      return s;
    });
    const xref = aus.length;
    aus += `xref\n0 ${objekte.length + 1}\n0000000000 65535 f \n${stellen.map((s) => `${String(s).padStart(10, "0")} 00000 n \n`).join("")}` +
      `trailer\n<< /Size ${objekte.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new TextEncoder().encode(aus);
  }
}
