/**
 * Anliegen aus dem Portal (VOE-165): wo das Portal früher „Sprechen Sie uns an“ sagte, meldet der Kunde mit einem Klick,
 * was er braucht. Der Server speichert es mit Person und Zeitpunkt und meldet es VoltPilot. Die Arten sind ein
 * geschlossenes Vokabular, das auch `AnliegenArt.java` und die Prüfregel der Tabelle `kunde_anliegen` kennen.
 */
import { request } from './api';
import { datumAnfrage } from './modulAnfrage';

export type AnliegenArt =
  | 'schalten-freigabe'
  | 'direktvermarkter'
  | 'geraet-uebernehmen'
  | 'anschrift-aendern'
  | 'wechselrichter-steuern'
  | 'hochlastzeiten';

export interface Anliegen {
  id: string;
  art: AnliegenArt;
  /** Die Anlage oder das Gerät, auf das sich das Anliegen bezieht; leer ohne Bezug. */
  bezug: string;
  notiz: string;
  personName: string;
  /** ISO-Zeitpunkt (UTC). */
  angefragtAm: string;
  status: 'offen' | 'erledigt';
}

export const anliegenApi = {
  offene: () => request<Anliegen[]>('/api/v1/anliegen'),
  melden: (art: AnliegenArt, bezug: string, notiz = '') =>
    request<Anliegen[]>(`/api/v1/anliegen/${art}`, { method: 'POST', body: JSON.stringify({ bezug, notiz }) }),
};

/** Das offene Anliegen dieser Art zu diesem Bezug, falls es eines gibt. */
export function offenesAnliegen(liste: readonly Anliegen[], art: AnliegenArt, bezug: string): Anliegen | null {
  return liste.find((a) => a.status === 'offen' && a.art === art && a.bezug === bezug) ?? null;
}

/** Der Satz, der nach dem Klick an die Stelle des Knopfes tritt. */
export function angefragtSatz(a: Anliegen): string {
  return `Gemeldet am ${datumAnfrage(a.angefragtAm)}. Wir melden uns bei Ihnen.`;
}
