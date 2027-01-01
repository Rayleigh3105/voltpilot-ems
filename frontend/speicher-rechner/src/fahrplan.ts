/**
 * Fahrplan eines Speichers über ein Jahr: je Viertelstunde die Leistung mit den kleinsten
 * Kosten jetzt plus Restwert des Speicherinhalts. Der Restwert kommt aus einer dynamischen
 * Programmierung über die nächsten 30 Stunden, jede Nacht neu.
 */
import { SLOTS_JE_TAG, STUNDEN_JE_SLOT, type Reihe } from "./typen";

// lokale Kopien: die Testumgebung macht aus importierten Konstanten Zugriffe in der innersten Schleife
const DT = STUNDEN_JE_SLOT;
const TAG = SLOTS_JE_TAG;

/** Zustandsstufen des Speicherinhalts. */
const STUFEN = 16;
/**
 * Aufschlag je Viertelstunde auf gespeicherten Strom, €/kWh, nur ohne Netzladen und ohne
 * Blick in die Zukunft: bleibt die erwartete Sonne aus, lässt sich der Speicher nicht anders
 * füllen, also nicht ohne Grund auf später warten.
 */
const VORSICHT = 0.0001;
/** Planungshorizont in Viertelstunden. */
const HORIZONT = 120;
/** Strafe je kWh über dem Spitzenziel; liegt über jedem Strompreis. */
const STRAFE_SPITZE = 50;
/** Strafe je kWh unter der Spitzenreserve. */
const STRAFE_RESERVE = 0.05;
/** Wert der kWh, die am Ende des Horizonts im Speicher bleibt, €/kWh. */
const RESTWERT = 0.08;

export interface Marktreihen {
  last: Reihe;
  solar: Reihe;
  /** Bezug, €/kWh */
  kauf: Reihe;
  /** Einspeisung, €/kWh */
  erloes: Reihe;
}

export interface Geraet {
  kapazitaetKwh: number;
  leistungKw: number;
  /** Wirkungsgrad je Richtung */
  eta: number;
  verschleissEurJeKwh: number;
  einspeisegrenzeKw: number;
  netzladen: boolean;
  /** Bezugsleistung, die nicht überschritten werden soll; Infinity ohne Ziel */
  zielKw: number;
  /** Speicherinhalt, der für Lastspitzen gefüllt bleiben soll */
  reserveKwh: number;
}

export interface Fluss {
  bezugKwh: number;
  einspeisungKwh: number;
  abgeregeltKwh: number;
  geladenKwh: number;
  entladenKwh: number;
  netzladungKwh: number;
  speicherstandStartKwh: number;
  speicherstandEndeKwh: number;
  spitzeKw: number;
  kaufEur: number;
  erloesEur: number;
  /** je Viertelstunde, nur mit `spur` */
  netzKw?: Float32Array;
  standKwh?: Float32Array;
}

export interface Lauf {
  /**
   * "bekannt": der Fahrplan kennt das Jahr im Voraus (Maßstab für die Prüfungen).
   * "vergangenheit": er kennt Last der Vorwoche, Solarertrag des Vortags und die Preise
   * des laufenden Tages.
   */
  wissen: "bekannt" | "vergangenheit";
  spur?: boolean;
  /**
   * Solarüberschuss, den der Speicher nicht laden darf; er geht unverändert ins Netz.
   */
  vorbei?: Reihe;
}

function neuerFluss(standStart: number, n: number, spur: boolean): Fluss {
  return {
    bezugKwh: 0, einspeisungKwh: 0, abgeregeltKwh: 0, geladenKwh: 0, entladenKwh: 0,
    netzladungKwh: 0, speicherstandStartKwh: standStart, speicherstandEndeKwh: standStart,
    spitzeKw: 0, kaufEur: 0, erloesEur: 0,
    netzKw: spur ? new Float32Array(n) : undefined,
    standKwh: spur ? new Float32Array(n) : undefined,
  };
}

/** Bucht eine Viertelstunde mit Last minus Solar `x` und Batterieleistung `b` (+ lädt). */
function buche(m: Marktreihen, g: Geraet, o: Fluss, t: number, x: number, b: number, vorbei: number) {
  let netz = x + b - vorbei;
  if (netz < -g.einspeisegrenzeKw) {
    o.abgeregeltKwh += (-netz - g.einspeisegrenzeKw) * DT;
    netz = -g.einspeisegrenzeKw;
  }
  if (netz > 0) {
    o.kaufEur += netz * DT * m.kauf[t];
    o.bezugKwh += netz * DT;
    if (netz > o.spitzeKw) o.spitzeKw = netz;
  } else {
    o.erloesEur -= netz * DT * m.erloes[t];
    o.einspeisungKwh -= netz * DT;
  }
  let s = o.speicherstandEndeKwh;
  if (b > 0) {
    o.geladenKwh += b * DT;
    s += b * DT * g.eta;
    if (netz > 0) o.netzladungKwh += Math.min(b, netz) * DT;
  } else if (b < 0) {
    o.entladenKwh -= b * DT;
    s += (b * DT) / g.eta;
  }
  // nur Rundungsreste: die Wahl der Leistung hält den Stand in seinen Grenzen
  o.speicherstandEndeKwh = s < 0 ? 0 : s > g.kapazitaetKwh ? g.kapazitaetKwh : s;
  if (o.netzKw) o.netzKw[t] = netz;
  if (o.standKwh) o.standKwh[t] = o.speicherstandEndeKwh;
}

const kandidaten = new Float64Array(7);
const wahlErgebnis = new Float64Array(2); // [Kosten, Leistung]

/** Beste Leistung für Stand `s`, wenn der Restwert danach `wert` ist. */
function waehle(
  x: number, s: number, kauf: number, erloes: number, g: Geraet,
  wert: Float64Array, ab: number, reserve: number, vorsicht: number,
) {
  const E = g.kapazitaetKwh, h = E / STUFEN, eta = g.eta, T = g.zielKw, lim = g.einspeisegrenzeKw;
  let bmax = Math.min(g.leistungKw, (E - s) / (DT * eta));
  let bmin = -Math.min(g.leistungKw, (s * eta) / DT);
  if (reserve > 0) {
    // unter der Reserve nur noch entladen, was das Spitzenziel verlangt, und wieder auffüllen
    const frei = (-Math.max(0, s - reserve) * eta) / DT;
    const noetig = x > T ? -Math.min(x - T, -bmin) : 0;
    if (bmin < frei) bmin = Math.min(frei, noetig);
    if (s < reserve - 1e-6 && x < T && g.netzladen) {
      const nachladen = Math.min(bmax, T - x, (reserve - s) / (DT * eta));
      if (nachladen > 0) bmin = nachladen;
    }
  }
  if (!g.netzladen) bmax = Math.min(bmax, x < 0 ? -x : 0);
  // nie aus dem Speicher ins Netz: VoltPilot verkauft keinen gespeicherten Strom
  const bedarf = x > 0 ? x : 0;
  if (bmin < -bedarf) bmin = -bedarf;
  if (x < T && x + bmax > T) bmax = T - x;
  if (bmax < 0) bmax = 0;
  if (bmin > bmax) bmin = bmax;
  kandidaten[0] = 0;
  kandidaten[1] = -x;
  kandidaten[2] = bmax;
  kandidaten[3] = bmin;
  kandidaten[4] = T - x;
  kandidaten[5] = -x - lim;
  kandidaten[6] = bmax * 0.5;
  let beste = 1e18, leistung = 0;
  for (let k = 0; k < 7; k++) {
    let b = kandidaten[k];
    if (!(b > bmin)) b = bmin;
    if (b > bmax) b = bmax;
    let netz = x + b;
    if (netz < -lim) netz = -lim;
    let kosten = netz > 0 ? netz * DT * kauf : netz * DT * erloes;
    if (netz > T + 1e-9) kosten += (netz - T) * DT * STRAFE_SPITZE;
    let s2: number;
    if (b > 0) s2 = s + b * DT * eta;
    else {
      s2 = s + (b * DT) / eta;
      kosten -= b * DT * g.verschleissEurJeKwh;
    }
    if (s2 < 0) s2 = 0;
    if (s2 > E) s2 = E;
    kosten -= vorsicht * s2;
    if (s2 < reserve) kosten += (reserve - s2) * STRAFE_RESERVE;
    const q = s2 / h;
    let i = q | 0;
    if (i >= STUFEN) i = STUFEN - 1;
    kosten += wert[ab + i] + (wert[ab + i + 1] - wert[ab + i]) * (q - i);
    if (kosten < beste - 1e-12) {
      beste = kosten;
      leistung = b;
    }
  }
  wahlErgebnis[0] = beste;
  wahlErgebnis[1] = leistung;
}

/** Ein Jahr ohne Speicher. */
export function ohneSpeicher(m: Marktreihen, einspeisegrenzeKw: number, spur = false): Fluss {
  const g: Geraet = {
    kapazitaetKwh: 0, leistungKw: 0, eta: 1, verschleissEurJeKwh: 0, einspeisegrenzeKw,
    netzladen: false, zielKw: Infinity, reserveKwh: 0,
  };
  const o = neuerFluss(0, m.last.length, spur);
  for (let t = 0; t < m.last.length; t++) buche(m, g, o, t, m.last[t] - m.solar[t], 0, 0);
  return o;
}

/** Ein Jahr mit Speicher. Er beginnt halb voll. */
export function fahre(m: Marktreihen, g: Geraet, lauf: Lauf): Fluss {
  const n = m.last.length, breite = STUFEN + 1, h = g.kapazitaetKwh / STUFEN;
  const o = neuerFluss(g.kapazitaetKwh * 0.5, n, !!lauf.spur);
  const vorbei = lauf.vorbei;
  const bekannt = lauf.wissen === "bekannt";
  const vorsicht = bekannt || g.netzladen ? 0 : VORSICHT;
  const schritte = bekannt ? n : HORIZONT;
  const wert = new Float64Array((schritte + 1) * breite);
  const block = bekannt ? n : TAG;
  for (let tag = 0; tag < n; tag += block) {
    const laenge = Math.min(schritte, n - tag);
    for (let i = 0; i < breite; i++) wert[laenge * breite + i] = -(i * h) * g.eta * RESTWERT;
    for (let j = laenge - 1; j >= 0; j--) {
      const t = tag + j;
      let x: number, tp = t;
      if (bekannt) x = m.last[t] - m.solar[t];
      else {
        // Vorwoche und Vortag; am allerersten Tag gibt es noch keine Vergangenheit
        const vortag = tag - TAG + (j % TAG);
        const vorwoche = t - 7 * TAG;
        const last = vorwoche >= 0 ? m.last[vorwoche] : vortag >= 0 ? m.last[vortag] : 0;
        const solar = vortag >= 0 ? m.solar[vortag] : 0;
        x = last - solar;
        // die Preise des Folgetags sind bei Planbeginn noch nicht veröffentlicht
        if (j >= TAG) tp = t - TAG;
      }
      for (let i = 0; i < breite; i++) {
        waehle(x, i * h, m.kauf[tp], m.erloes[tp], g, wert, (j + 1) * breite, g.reserveKwh, vorsicht);
        wert[j * breite + i] = wahlErgebnis[0];
      }
    }
    // gefahren wird mit den gemessenen Werten der laufenden Viertelstunde
    for (let k = 0; k < block && tag + k < n; k++) {
      const t = tag + k;
      const x = m.last[t] - m.solar[t];
      waehle(x, o.speicherstandEndeKwh, m.kauf[t], m.erloes[t], g, wert, (k + 1) * breite, g.reserveKwh, vorsicht);
      buche(m, g, o, t, x, wahlErgebnis[1], vorbei ? vorbei[t] : 0);
    }
  }
  return o;
}
