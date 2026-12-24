/**
 * Der Abruf der aktuellen Biogas-Befunde einer Anlage (`GET /sites/{id}/biogas-befunde`) für die Kachel „Motoren“.
 * Ein eigenes Modul wie `pvBefundApi.ts`; Bühnen patchen dieses Objekt (`e2e/help-fixtures.ts`).
 * Mandantenbezogen wie jede `/sites/**`-Route - fremde Anlage 404.
 */
import { request } from './api';

export type BiogasBefundArt =
  | 'motor_steht'
  | 'motor_steht_ohne_grund'
  | 'gasspeicher_voll'
  | 'gasspeicher_fast_leer'
  | 'sammelstoerung'
  | 'ueberdruck'
  | 'unterdruck'
  | 'fackel'
  | 'gasqualitaet'
  | 'behaelter_zu_warm'
  | 'behaelter_zu_kalt'
  | 'behaelter_fast_voll'
  | 'antrieb_gestoert'
  | 'antrieb_steht_lang';

export interface BiogasBefund {
  art: BiogasBefundArt;
  /** Der Motor, so genannt wie seine Zeile (`einheitName`): die Bezeichnung, sonst „Motor 1“; bei den Befunden der ganzen Anlage leer. */
  einheitName: string | null;
  /** Die TE-Nummer des Motors (so heißt er in Anlagensteuerung und Motorseite); fehlt bei Befunden der ganzen Anlage. */
  einheitNr?: number | null;
  /** Beginn (ISO-Zeitpunkt). */
  seit: string;
  sollKw: number | null;
  /** Füllstand des Gasspeichers in %; `null` heißt unbekannt, nicht 0 %. */
  fuellstandPct: number | null;
  vollInMin: number | null;
  /** Bei „Gasspeicher läuft voll“: ein Motor steht. */
  motorSteht: boolean;
  /** Fehlende Energie seit Beginn; `null` heißt unbekannt, nicht null kWh. */
  verlustKwh: number | null;
  /** Druck im Gasspeicher in mbar bei Über- und Unterdruck; `null` heißt unbekannt. */
  druckMbar: number | null;
  /** Zählerstand der Fackelstunden bei „Fackel brennt“. */
  fackelStunden: number | null;
  /** Werte der Analyse bei „Gas nicht in Ordnung“; `null` heißt unbekannt. */
  methanPct: number | null;
  sauerstoffPct: number | null;
  h2sPpm: number | null;
  /** Die eingetragene Motorgrenze für Schwefelwasserstoff. */
  h2sGrenzePpm: number | null;
  /** Welche Werte außerhalb stehen, kommagetrennt aus `h2s`, `methan`, `sauerstoff`. */
  gruende: string | null;
  /** Behälter und Antriebe: Nummer ab 1 (so heißt sie im Biogas-Bild); sonst leer. */
  behaelterNr?: number | null;
  /** Temperatur des Behälters in °C bei „zu warm/zu kalt“; `null` heißt unbekannt, nicht 0 °C. */
  temperaturC?: number | null;
  /** Der übliche Bereich in °C, an dem der Befund gemessen wird: höchstens 7 Tage der vom Öffnen, danach der gleitende Bereich. */
  ueblichVonC?: number | null;
  ueblichBisC?: number | null;
  /** Wie lange der Antrieb schon steht (Minuten, ab dem Stillstand, nicht ab dem Befund), und sein längster Stillstand der letzten 7 Tage bei „steht länger“. */
  dauerMin?: number | null;
  ueblichMaxMin?: number | null;
}

export const biogasBefundApi = {
  befunde: (siteId: string) => request<{ befunde: BiogasBefund[] }>(`/api/v1/sites/${siteId}/biogas-befunde`),
};
