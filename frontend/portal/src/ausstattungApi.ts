import { request } from './api';
import type { AnlageAusstattung, AusstattungArtId } from './ausstattung';

/**
 * Der Abruf der Ausstattung (`GET/PUT /api/v1/sites/{siteId}/ausstattung`, Vertrag
 * `docs/contracts/anlage-ausstattung-v1.md` §7, openapi `AnlageAusstattung`).
 *
 * EIGENES OBJEKT wie `grundlastApi`: `api.ts` liegt im Einstiegs-Bündel, und eine Fläche, die die Ausstattung
 * braucht, gibt es erst mit P3–P7. Bühnen ersetzen den Abruf mit `Object.assign(ausstattungApi, …)`.
 */
export const ausstattungApi = {
  /** Die Ausstattung der Anlage: ohne Angabe beim Lesen abgeleitet, ohne Beleg `arten: null`. */
  ausstattung: (siteId: string) => request<AnlageAusstattung>(`/api/v1/sites/${siteId}/ausstattung`),
  /**
   * Die Angabe setzen (`arten`, normalisiert der Server) oder mit `null` zurücknehmen. Braucht `anlage.verwalten`;
   * eine ungültige Angabe ist 400 mit `grund` (`pruefeAusstattung` prüft dasselbe vorher).
   */
  angeben: (siteId: string, arten: AusstattungArtId[] | null) =>
    request<AnlageAusstattung>(`/api/v1/sites/${siteId}/ausstattung`, {
      method: 'PUT',
      body: JSON.stringify({ arten }),
    }),
};
