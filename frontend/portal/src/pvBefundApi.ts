/**
 * Der Abruf der aktuellen PV-Befunde einer Anlage (`GET /sites/{id}/pv-befunde`) für die Kachel „Solaranlage". Ein
 * eigenes Modul wie `anlagenCheckApi.ts`, damit es nicht im Einstiegs-Bündel liegt; Bühnen patchen dieses Objekt
 * (`e2e/anlagen-check-fixtures.ts`). Mandantenbezogen wie jede `/sites/**`-Route - fremde Anlage 404.
 */
import { request } from './api';

export type PvBefundArt = 'liefert_nichts' | 'unter_erwartung';

export interface PvBefund {
  art: PvBefundArt;
  einheitName: string;
  /** Beginn (ISO-Zeitpunkt); bei `unter_erwartung` der erste Tag der Abweichung. */
  seit: string;
  erwartetKw: number | null;
  /** Fehlende Energie seit Beginn, bei `liefert_nichts` über alle Tage; `null` heißt unbekannt, nicht null kWh. */
  verlustKwh: number | null;
  verlustEur: number | null;
  ursachen: string[];
  /** Die Box der Anlage, wenn sie eindeutig ist. */
  geraet: { boxRef: string } | null;
}

export const pvBefundApi = {
  befunde: (siteId: string) => request<{ befunde: PvBefund[] }>(`/api/v1/sites/${siteId}/pv-befunde`),
};
