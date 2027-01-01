import { afterEach, describe, expect, it, vi } from 'vitest';
import { keycloak } from './auth';
import { benachrichtigungenApi } from './benachrichtigungenApi';

Object.assign(keycloak, { token: 'test-token', authenticated: true, updateToken: async () => false });

const antwortet = (fehler: string) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ erfolgreich: false, fehler })));

// Audit-Fund 3 (VOE-487): die API nennt nur feste Codes, die Person liest einen Satz.
describe('Push-Probe', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('übersetzt den Code der API in einen Satz', async () => {
    antwortet('push_abo_abgelaufen');
    expect((await benachrichtigungenApi.pushProbe('p-1')).fehler).toBe(
      'Der Browser hat diese Push-Anmeldung beendet. Bitte schalten Sie Push auf dem Gerät neu ein.',
    );
  });

  it('zeigt einen unbekannten Code nicht an', async () => {
    antwortet('push_neu');
    expect((await benachrichtigungenApi.pushProbe('p-1')).fehler).toBeNull();
  });
});
