/** Was der Besucher eingestellt hat, und die Datendatei, aus der gerechnet wird. */
import type werte from "../../daten/werte.json";
import type { Lastgang } from "../datei/lastgang";

export type Art = "haus" | "betrieb";
export type Vertrag = "fest" | "dyn";

interface Gemeinsam {
  region: string;
  pv: number;
  anlage: "neu" | "alt";
  /** Vergütung einer laufenden Anlage, ct/kWh */
  verguetungCt: number;
  vertrag: Vertrag;
  solarNutzen: boolean;
  guenstigLaden: boolean;
  reserve: boolean;
  /** Strompreis bei festem Vertrag, ct/kWh; beim Haushalt brutto, beim Betrieb ohne Netz und Abgaben */
  ct: number;
  /** Speicherpreis in Prozent des Marktpreises */
  faktor: number;
  boersenjahr: "basis" | "gegenprobe";
}

export interface Haus extends Gemeinsam {
  kwh: number;
  waermepumpe: boolean;
  eauto: boolean;
  zeit: "tags" | "abends";
  dach: "s" | "ost-west";
}

export interface Betrieb extends Gemeinsam {
  mwh: number;
  muster: "industrie" | "lager" | "institut";
  dach: "flach-ow" | "s";
  /** id aus der Datendatei, oder "eigen" */
  netz: string;
  ebene: "niederspannung" | "umspannung";
  /** eigene Netzpreise als eingegebener Text: Leistungspreis €/kW, Arbeitspreis ct/kWh */
  eigenLp: string;
  eigenAp: string;
  lastspitzen: boolean;
  produzierend: boolean;
  /** höchste Leistung laut Rechnung, kW, nur für die Frage, ob sich eine genaue Rechnung lohnt */
  spitzeKw: string;
}

export interface Angaben {
  art: Art;
  haus: Haus;
  betrieb: Betrieb;
}

/** Die Werte, die im Konzept eingestellt waren. */
export function startwerte(): Angaben {
  const gemeinsam = {
    region: "mitte", anlage: "neu" as const, verguetungCt: 7.8, solarNutzen: true, reserve: false,
    faktor: 100, boersenjahr: "basis" as const,
  };
  return {
    art: "haus",
    haus: {
      ...gemeinsam, kwh: 4500, waermepumpe: false, eauto: false, zeit: "tags", pv: 10, dach: "s",
      vertrag: "fest", guenstigLaden: false, ct: 33,
    },
    betrieb: {
      ...gemeinsam, mwh: 389, muster: "industrie", pv: 100, dach: "flach-ow", vertrag: "dyn",
      netz: "netze-bw", ebene: "niederspannung", eigenLp: "", eigenAp: "", lastspitzen: true,
      guenstigLaden: true, produzierend: true, ct: 12, spitzeKw: "",
    },
  };
}

/** Eine hochgeladene Datei mit den Antworten, die zu ihr gehören. */
export interface Messung {
  name: string;
  datei: File;
  bezug: Lastgang;
  /** null: noch nicht beantwortet */
  solarStandort: boolean | null;
  /** nur an einem Standort mit Solaranlage; null: die Datei hat keine Einspeisewerte */
  einspeisung: Lastgang | null;
  einspeiseName: string | null;
}

export type Werte = typeof werte & {
  basisjahr: number;
  gegenprobejahr: number;
  reihen: Record<string, { name?: string; inhalt: string; quelle: { titel: string; url: string }; recht: string; stand: string }>;
};

export interface Daten {
  werte: Werte;
  reihen: Record<string, Float32Array>;
}

/** Liest eine Zahl, wie sie auf einer deutschen Rechnung steht; null, wenn es keine ist. */
export function zahl(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,3}(\.\d{3})*(,\d+)?$|^\d+([.,]\d+)?$/.test(s)) return null;
  const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s);
  return Number.isFinite(n) ? n : null;
}
