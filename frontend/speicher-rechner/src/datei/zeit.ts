/**
 * Zeitstempel als Minuten seit 1970 in deutscher Wanduhrzeit. Die Wanduhr und nicht UTC, weil
 * Lastprofile dem Tagesablauf folgen; die Zeitumstellung gleicht `lastgang.ts` aus.
 */
import type { Zelle } from "./tabelle";

export interface Zeitwert {
  /** Minuten seit 1970-01-01, Wanduhr; bei reiner Uhrzeit Minuten seit Mitternacht */
  minuten: number;
  datum: boolean;
  uhr: boolean;
}

const TAG_MIN = 1440;

const tagMinuten = (j: number, m: number, t: number) => {
  const d = new Date(Date.UTC(j, m - 1, t));
  return d.getUTCMonth() === m - 1 && d.getUTCDate() === t ? d.getTime() / 60000 : null;
};

/** Letzter Sonntag im Monat, 01:00 UTC: dann stellt die EU die Uhren um. */
const umstellung = (jahr: number, monat: number) => {
  const d = new Date(Date.UTC(jahr, monat, 0, 1));
  return (d.getTime() - d.getUTCDay() * 86400000) / 60000;
};

function berlinAusUtc(utc: number): number {
  const jahr = new Date(utc * 60000).getUTCFullYear();
  return utc + (utc >= umstellung(jahr, 3) && utc < umstellung(jahr, 10) ? 120 : 60);
}

const DATUM = /^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2}))/;
// auch "00:00 - 00:15": es zählt der Beginn
const UHR = /^(\d{1,2}):(\d{2})(?::\d{2}(?:[.,]\d+)?)?(?:\s*Uhr)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?(?:\s*(?:-|–|bis)\s*\d{1,2}:\d{2}.*)?$/;

export function leseZeit(z: Zelle): Zeitwert | null {
  if (typeof z === "number") {
    // Excel zählt Tage seit dem 30.12.1899, die Uhrzeit ist der Bruchteil
    if (z >= 0 && z < 1) return { minuten: Math.round(z * TAG_MIN), datum: false, uhr: true };
    if (z < 32874 || z > 73051) return null;
    return { minuten: Math.round((z - 25569) * TAG_MIN), datum: true, uhr: z % 1 !== 0 };
  }
  let s = z.trim().replace(/^(Mo|Di|Mi|Do|Fr|Sa|So)\.?,?\s+/, "");
  let tag: number | null = null;
  const d = DATUM.exec(s);
  if (d) {
    const jahr = d[1] ? +d[1] : d[6].length === 2 ? 2000 + +d[6] : +d[6];
    tag = tagMinuten(jahr, +(d[2] ?? d[5]), +(d[3] ?? d[4]));
    if (tag === null) return null;
    s = s.slice(d[0].length).replace(/^[T,]?\s*/, "");
    if (s === "") return { minuten: tag, datum: true, uhr: false };
  }
  const u = UHR.exec(s);
  if (!u || +u[1] > 24 || +u[2] > 59) return null;
  let minuten = (tag ?? 0) + +u[1] * 60 + +u[2];
  if (u[3] && tag !== null) {
    const v = u[3] === "Z" ? 0 : (u[3][0] === "-" ? -1 : 1) * (+u[3].slice(1, 3) * 60 + +u[3].slice(-2));
    minuten = berlinAusUtc(minuten - v);
  }
  return { minuten, datum: tag !== null, uhr: true };
}
