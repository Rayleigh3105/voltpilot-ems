/** Solarertrag je kWp aus Stundenwerten der Globalstrahlung, Diffusstrahlung und Temperatur. */
const RAD = Math.PI / 180;
const VIERTEL = 900_000;

export interface Stunde {
  /** Ende der Stunde, UTC in ms */
  ende: number;
  /** W/m² auf die Waagerechte, Mittel der Stunde */
  global: number;
  diffus: number;
  temperatur: number;
}

export interface Flaeche {
  /** Neigung in Grad */
  neigung: number;
  /** 0 = Süd, -90 = Ost, 90 = West */
  azimut: number;
}

/** Richtung zur Sonne (Ost, Süd, oben), Näherung nach Spencer (1971); auf etwa ein halbes Grad genau. */
export function sonnenstand(utc: number, breite: number, laenge: number) {
  const d = new Date(utc);
  const tag = (utc - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000;
  const g = (2 * Math.PI * tag) / 365;
  const deklination = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const zeitgleichung = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) -
    0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const minuten = d.getUTCHours() * 60 + d.getUTCMinutes() + zeitgleichung + 4 * laenge;
  const w = (minuten / 4 - 180) * RAD;
  const phi = breite * RAD;
  return {
    ost: -Math.cos(deklination) * Math.sin(w),
    sued: Math.sin(phi) * Math.cos(deklination) * Math.cos(w) - Math.cos(phi) * Math.sin(deklination),
    oben: Math.sin(phi) * Math.sin(deklination) + Math.cos(phi) * Math.cos(deklination) * Math.cos(w),
  };
}

/** Anteil der Strahlung auf der Modulfläche, der am Zähler ankommt: Wechselrichter, Kabel, Schmutz. */
const SYSTEM = 0.86;

/**
 * Leistung in kW je kWp für jede Viertelstunde, als [Beginn UTC, kW]. Die Stunde wird nach dem
 * Sonnenstand verteilt; Himmelsmodell isotrop nach Liu und Jordan, Bodenreflexion 0,2,
 * Modultemperatur Luft + 0,03 K je W/m², -0,4 % je K über 25 °C.
 */
export function* ertrag(
  stunden: Iterable<Stunde>, breite: number, laenge: number, flaeche: Flaeche,
): Generator<[number, number]> {
  const b = flaeche.neigung * RAD, a = flaeche.azimut * RAD;
  const normal = { ost: -Math.sin(b) * Math.sin(a), sued: Math.sin(b) * Math.cos(a), oben: Math.cos(b) };
  for (const s of stunden) {
    // DWD stempelt die Stunde nach wahrer Ortszeit; gerechnet wird auf den vier Viertelstunden
    // des UTC-Rasters, deren Mitte in diese Stunde fällt
    const beginn = Math.ceil((s.ende - 4.5 * VIERTEL) / VIERTEL) * VIERTEL;
    const lagen = [0, 1, 2, 3].map((q) => sonnenstand(beginn + (q + 0.5) * VIERTEL, breite, laenge));
    const hoehe = lagen.map((l) => Math.max(0, l.oben));
    const mittel = (hoehe[0] + hoehe[1] + hoehe[2] + hoehe[3]) / 4;
    for (let q = 0; q < 4; q++) {
      const anteil = mittel > 0 ? hoehe[q] / mittel : 0;
      const global = s.global * anteil, diffus = Math.min(s.diffus, s.global) * anteil;
      const l = lagen[q];
      const einfall = Math.max(0, l.ost * normal.ost + l.sued * normal.sued + l.oben * normal.oben);
      // bei tiefer Sonne würde die Umrechnung auf die Fläche Messfehler vervielfachen
      const direkt = ((global - diffus) * einfall) / Math.max(l.oben, 0.087);
      const flaecheW = direkt + (diffus * (1 + Math.cos(b))) / 2 + (global * 0.2 * (1 - Math.cos(b))) / 2;
      const verlust = 1 - 0.004 * (s.temperatur + 0.03 * flaecheW - 25);
      yield [beginn + q * VIERTEL, (flaecheW / 1000) * verlust * SYSTEM];
    }
  }
}
