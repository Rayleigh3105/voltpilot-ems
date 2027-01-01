/** Messwerte mit Zeitstempel in ein Jahr aus 365 Tagen zu je 96 Viertelstunden Ortszeit bringen. */
import { SLOTS, SLOTS_JE_TAG } from "../src/typen";

const STUNDE = 3_600_000;
const TAG = 24 * STUNDE;

/** Letzter Sonntag im Monat, 01:00 UTC: so wechselt Europa die Zeit. */
function umstellung(jahr: number, monat: number): number {
  const ende = new Date(Date.UTC(jahr, monat + 1, 0, 1));
  return ende.getTime() - ende.getUTCDay() * TAG;
}

/** UTC in deutsche Ortszeit; das Ergebnis wird mit den getUTC-Methoden gelesen. */
export function ortszeit(utc: number): number {
  const jahr = new Date(utc).getUTCFullYear();
  const sommer = utc >= umstellung(jahr, 2) && utc < umstellung(jahr, 9);
  return utc + (sommer ? 2 : 1) * STUNDE;
}

/** [Beginn der Viertelstunde in UTC (ms), Wert] je Ortszeit-Tag; Lücken bleiben NaN. */
export function tage(werte: Iterable<readonly [number, number]>, jahr: number): Map<number, Float64Array> {
  const summe = new Map<number, Float64Array>();
  const anzahl = new Map<number, Uint8Array>();
  const neujahr = Date.UTC(jahr, 0, 1);
  for (const [utc, wert] of werte) {
    const lokal = ortszeit(utc);
    if (new Date(lokal).getUTCFullYear() !== jahr || !Number.isFinite(wert)) continue;
    const tag = Math.floor((lokal - neujahr) / TAG);
    const slot = Math.floor(((lokal - neujahr) % TAG) / (STUNDE / 4));
    let s = summe.get(tag), n = anzahl.get(tag);
    if (!s) summe.set(tag, (s = new Float64Array(SLOTS_JE_TAG)));
    if (!n) anzahl.set(tag, (n = new Uint8Array(SLOTS_JE_TAG)));
    // die doppelte Stunde im Herbst wird gemittelt
    s[slot] += wert;
    n[slot]++;
  }
  for (const [tag, s] of summe) {
    const n = anzahl.get(tag)!;
    for (let i = 0; i < SLOTS_JE_TAG; i++) s[i] = n[i] ? s[i] / n[i] : NaN;
  }
  return summe;
}

/** Fehlende Viertelstunden aus dem gleichen Wochentag davor oder danach, sonst aus dem Nachbarn. */
function fuelle(alle: Map<number, Float64Array>) {
  for (const [tag, v] of alle) {
    for (const d of [-7, 7, -14, 14, -1, 1]) {
      const w = alle.get(tag + d);
      if (w) for (let i = 0; i < SLOTS_JE_TAG; i++) if (Number.isNaN(v[i])) v[i] = w[i];
    }
    for (let i = 0; i < SLOTS_JE_TAG; i++) if (Number.isNaN(v[i]) && i > 0) v[i] = v[i - 1];
    for (let i = SLOTS_JE_TAG - 2; i >= 0; i--) if (Number.isNaN(v[i])) v[i] = v[i + 1];
  }
}

/** Das Kalenderjahr der Messung selbst, etwa für Börsenpreise. */
export function jahresreihe(werte: Iterable<readonly [number, number]>, jahr: number): Float32Array {
  const alle = tage(werte, jahr);
  fuelle(alle);
  const aus = new Float32Array(SLOTS);
  for (let tag = 0; tag < 365; tag++) {
    const v = alle.get(tag);
    if (!v || v.some(Number.isNaN)) throw new Error(`${jahr}: Tag ${tag + 1} fehlt`);
    aus.set(v, tag * SLOTS_JE_TAG);
  }
  return aus;
}

/**
 * Ein gemessenes Jahr auf die Wochentage eines anderen legen: je Zieltag der nächstgelegene
 * Messtag mit gleichem Wochentag. So bleiben Werktag und Wochenende zu den Börsenpreisen passend.
 */
export function aufZieljahr(
  werte: Iterable<readonly [number, number]>, jahr: number, ziel: number,
): Float32Array {
  const alle = tage(werte, jahr);
  for (const [tag, v] of alle) if (v.filter((x) => !Number.isNaN(x)).length < SLOTS_JE_TAG / 2) alle.delete(tag);
  fuelle(alle);
  const wochentag = (j: number, tag: number) => new Date(Date.UTC(j, 0, 1 + tag)).getUTCDay();
  const aus = new Float32Array(SLOTS);
  for (let i = 0; i < 365; i++) {
    let bester = -1, abstand = Infinity;
    for (const tag of [...alle.keys()].sort((a, b) => a - b)) {
      if (wochentag(jahr, tag) !== wochentag(ziel, i)) continue;
      const a = Math.min(Math.abs(tag - i), 365 - Math.abs(tag - i));
      if (a < abstand) [bester, abstand] = [tag, a];
    }
    if (bester < 0) throw new Error(`${jahr}: kein Messtag für Tag ${i + 1}`);
    aus.set(alle.get(bester)!, i * SLOTS_JE_TAG);
  }
  return aus;
}
