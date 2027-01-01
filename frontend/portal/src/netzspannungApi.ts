import { request } from './api';
import type { Netzspannung } from './netzspannung';

/** Eigenes Objekt wie `ausstattungApi`: `api.ts` liegt im Einstiegs-Bündel, Bühnen ersetzen den Abruf. */
export const netzspannungApi = {
  netzspannung: (siteId: string) => request<Netzspannung>(`/api/v1/sites/${siteId}/netzspannung`),
};
