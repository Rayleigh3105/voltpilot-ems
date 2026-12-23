/**
 * Die Kunden-Anbindung der Flow-Routen als eigenes Modul: das Cockpit im Einstieg (`useAnlageSurface.ts`,
 * `seitenVorab.ts`) braucht aus `flowsApi.ts` nur sie. Dort zöge der eine Aufruf den Admin-Client samt
 * Optimierer-Anbindung mit ins erste Bild (Bündel-Wächter `test/bundle-smoke.sh`). `flowsApi.ts` reicht sie
 * unverändert weiter.
 */
import { api, request } from '../api';
import type {
  BoundFlowApi,
  FlowActivationResult,
  FlowDeactivationResult,
  FlowLayoutResponse,
  FlowLiveStatus,
  FlowNodeGovernance,
  FlowSimulationStatus,
  FlowSummary,
  FlowValidationResult,
  FlowVersion,
} from './flowsApi';

/**
 * The CUSTOMER bound API (tenant from the JWT, no X-Tenant-Id header): the
 * /api/v1/sites/** flow routes (E3b). Governance is READ-ONLY here (the customer
 * cannot enable a gated node); the guard bar's SoC band is not readable on the
 * customer surface, so guardChips renders those chips honestly absent.
 */
export function customerFlowApi(siteId: string): BoundFlowApi {
  const base = `/api/v1/sites/${siteId}/flows`;
  return {
    list: () => request<FlowSummary[]>(base),
    create: (name, document) =>
      request<FlowVersion>(base, { method: 'POST', body: JSON.stringify({ name, document }) }),
    get: (flowId, version) => request<FlowVersion>(`${base}/${flowId}/versions/${version}`),
    save: (flowId, version, name, document) =>
      request<FlowVersion>(`${base}/${flowId}/versions/${version}`, {
        method: 'PUT',
        body: JSON.stringify({ name, document }),
      }),
    remove: (flowId) => request<void>(`${base}/${flowId}`, { method: 'DELETE' }),
    validate: (flowId, version) =>
      request<FlowValidationResult>(`${base}/${flowId}/versions/${version}/validate`,
        { method: 'POST' }),
    simulate: (flowId, version) =>
      request<{ simulationId: string; flowScenario: string }>(
        `${base}/${flowId}/versions/${version}/simulate`, { method: 'POST' }),
    simulationStatus: (flowId, version, simulationId) =>
      request<FlowSimulationStatus>(
        `${base}/${flowId}/versions/${version}/simulation/${simulationId}`),
    activate: (flowId, version) =>
      request<FlowActivationResult>(`${base}/${flowId}/versions/${version}/activate`,
        { method: 'POST' }),
    deactivate: (flowId) =>
      request<FlowDeactivationResult>(`${base}/${flowId}/deactivate`, { method: 'POST' }),
    entities: async () => {
      const surface = await api.siteEntities(siteId);
      return surface.entities.map((row) => ({
        id: row.id,
        entityType: row.entityType,
        label: row.label && row.label.trim() ? row.label : row.id,
        measure: row.capabilities?.measure?.map((m) => m.channel) ?? [],
        actuate: row.capabilities?.actuate?.map((a) => a.command) ?? [],
      }));
    },
    layout: (flowId) => request<FlowLayoutResponse>(`${base}/${flowId}/layout`),
    saveLayout: (flowId, positions) =>
      request<FlowLayoutResponse>(`${base}/${flowId}/layout`, {
        method: 'PUT',
        body: JSON.stringify({ positions }),
      }).then(() => undefined),
    liveStatus: () => request<FlowLiveStatus>(`/api/v1/sites/${siteId}/flow-node-status`),
    governance: () =>
      request<FlowNodeGovernance>(`/api/v1/sites/${siteId}/flow-node-governance`),
    // The customer surface has no optimizer-config read; the guard bar renders
    // the site-derived chips (netzladen/max-feed-in/Leistungspreis) and omits the
    // SoC band honestly (guardbar handles null).
    socBands: () => Promise.resolve(null),
  };
}
