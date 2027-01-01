/** Eine hochgeladene Datei lesen und die Rückfragen dazu führen. */
import type { Rechner } from "../client";
import type { Einheit, Lastgang } from "../datei/lastgang";
import { LeseFehler } from "../datei/tabelle";
import type { Messung } from "./angaben";

const EINSPEISUNG = /einspeis|2\.29|2\.8/i;

export interface Upload {
  datei: File;
  laedt: boolean;
  bezug: Lastgang | null;
  fehler: LeseFehler | Error | null;
  /** vom Besucher gewählt; ohne Angabe erkennt der Leser selbst */
  einheit?: Einheit;
  spalte?: number;
  solarStandort: boolean | null;
  /** "" noch offen, "keine", "datei" oder die Spaltennummer in der Bezugsdatei */
  einspeiseWahl: string;
  einspeiseDatei: File | null;
  einspeisung: Lastgang | null;
  einspeiseFehler: string | null;
}

export const neuerUpload = (datei: File): Upload => ({
  datei, laedt: false, bezug: null, fehler: null, solarStandort: null,
  einspeiseWahl: "", einspeiseDatei: null, einspeisung: null, einspeiseFehler: null,
});

const bytes = async (d: File) => new Uint8Array(await d.arrayBuffer());

export async function liesBezug(u: Upload, rechner: Rechner, zielJahr: number) {
  u.fehler = null;
  u.bezug = null;
  try {
    u.bezug = await rechner.lies(await bytes(u.datei), { zielJahr, einheit: u.einheit, spalte: u.spalte });
  } catch (e) {
    u.fehler = e as Error;
  }
}

/** Die Einspeisewerte aus der Bezugsdatei oder aus einer eigenen. */
export async function liesEinspeisung(u: Upload, rechner: Rechner, zielJahr: number) {
  u.einspeisung = null;
  u.einspeiseFehler = null;
  if (!u.bezug || u.einspeiseWahl === "" || u.einspeiseWahl === "keine") return;
  const eigene = u.einspeiseWahl === "datei";
  const datei = eigene ? u.einspeiseDatei : u.datei;
  if (!datei) return;
  try {
    const inhalt = await bytes(datei);
    const lies = (spalte?: number, einheit?: Einheit) => rechner.lies(inhalt.slice(), { zielJahr, einheit, spalte });
    if (!eigene) {
      u.einspeisung = await lies(Number(u.einspeiseWahl), u.bezug.einheit);
      return;
    }
    const passende = (s: { nummer: number; name: string }[]) => s.find((x) => EINSPEISUNG.test(x.name))?.nummer;
    let spalte: number | undefined, einheit: Einheit | undefined;
    for (let versuch = 0; ; versuch++) {
      try {
        const l = await lies(spalte, einheit);
        const andere = passende(l.spalten);
        u.einspeisung = andere === undefined || andere === l.spalte ? l : await lies(andere, einheit);
        return;
      } catch (e) {
        if (versuch > 1 || !(e instanceof LeseFehler)) throw e;
        // die eigene Datei nennt keine Einheit: dann gilt die der Bezugswerte
        if (e.grund === "einheit" && !einheit) einheit = u.bezug.einheit;
        else if (e.spalten && spalte === undefined) spalte = passende(e.spalten) ?? e.spalten[0].nummer;
        else throw e;
      }
    }
  } catch (e) {
    u.einspeiseFehler = (e as Error).message;
  }
}

export async function setzeSolarStandort(u: Upload, ja: boolean, rechner: Rechner, zielJahr: number) {
  u.solarStandort = ja;
  if (!ja || u.einspeiseWahl !== "" || !u.bezug) return;
  const s = u.bezug.spalten.find((x) => x.nummer !== u.bezug!.spalte && EINSPEISUNG.test(x.name));
  if (!s) return;
  u.einspeiseWahl = String(s.nummer);
  await liesEinspeisung(u, rechner, zielJahr);
}

/** Die Rückfragen sind beantwortet, mit der Datei kann gerechnet werden. */
export const vollstaendig = (u: Upload) =>
  !u.laedt && !!u.bezug && u.solarStandort !== null &&
  (!u.solarStandort || u.einspeiseWahl === "keine" || !!u.einspeisung);

export function messungAus(u: Upload | null): Messung | null {
  if (!u?.bezug) return null;
  const solar = u.solarStandort === true;
  return {
    name: u.datei.name,
    datei: u.datei,
    bezug: u.bezug,
    solarStandort: u.solarStandort,
    einspeisung: solar ? u.einspeisung : null,
    einspeiseName: !solar || !u.einspeisung ? null : u.einspeiseWahl === "datei" ? u.einspeiseDatei!.name : u.datei.name,
  };
}
