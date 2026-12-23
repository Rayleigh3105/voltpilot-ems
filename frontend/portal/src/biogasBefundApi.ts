/**
 * Der Abruf der aktuellen Biogas-Befunde einer Anlage (`GET /sites/{id}/biogas-befunde`) für die Kachel „Motoren“.
 * Ein eigenes Modul wie `pvBefundApi.ts`; Bühnen patchen dieses Objekt (`e2e/anlagen-check-fixtures.ts`).
 * Mandantenbezogen wie jede `/sites/**`-Route - fremde Anlage 404.
 */
import { request } from './api';

export type BiogasBefundArt =
  | 'motor_steht'
  | 'motor_steht_ohne_grund'
  | 'gasspeicher_voll'
  | 'gasspeicher_fast_leer'
  | 'sammelstoerung';

export interface BiogasBefund {
  art: BiogasBefundArt;
  /** Der Motor; bei den Befunden der ganzen Anlage leer. */
  einheitName: string | null;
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
}

export const biogasBefundApi = {
  befunde: (siteId: string) => request<{ befunde: BiogasBefund[] }>(`/api/v1/sites/${siteId}/biogas-befunde`),
};
