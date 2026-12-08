import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./auth', () => ({
  freshToken: () => Promise.resolve('tok'),
  AuthRedirectError: class AuthRedirectError extends Error {},
}));

import { ausstattungFaehigkeiten } from './ausstattung';
import { AUSSTATTUNG_GEAENDERT, ausstattungApi } from './ausstattungApi';

afterEach(() => vi.restoreAllMocks());

describe('ausstattungApi.angeben meldet die neue Ausstattung (Konzept Anlagenarten P4)', () => {
  it('feuert das Ereignis mit Anlage und Antwort, damit die offene Anlage sie ohne Neuladen übernimmt', async () => {
    const neu = { arten: ['bhkw'], quelle: 'angabe', angabe: { arten: ['bhkw'], angegebenAm: '2026-12-08T13:00:00Z' }, abgeleitet: [], faehigkeiten: ausstattungFaehigkeiten(['bhkw']) };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(neu), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const gehoert = vi.fn();
    window.addEventListener(AUSSTATTUNG_GEAENDERT, gehoert);
    try {
      await ausstattungApi.angeben('s-1', ['bhkw']);
    } finally {
      window.removeEventListener(AUSSTATTUNG_GEAENDERT, gehoert);
    }
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/api/v1/sites/s-1/ausstattung');
    expect(fetchSpy.mock.calls[0][1]?.method).toBe('PUT');
    expect(gehoert).toHaveBeenCalledTimes(1);
    expect((gehoert.mock.calls[0][0] as CustomEvent).detail).toEqual({ siteId: 's-1', ausstattung: neu });
  });

  it('meldet nichts, wenn der Server ablehnt', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'ungültig', grund: 'nur_verbrauch_allein' }), { status: 400, headers: { 'Content-Type': 'application/json' } }),
    );
    const gehoert = vi.fn();
    window.addEventListener(AUSSTATTUNG_GEAENDERT, gehoert);
    try {
      await expect(ausstattungApi.angeben('s-1', ['nur_verbrauch', 'solar'])).rejects.toBeTruthy();
    } finally {
      window.removeEventListener(AUSSTATTUNG_GEAENDERT, gehoert);
    }
    expect(gehoert).not.toHaveBeenCalled();
  });
});
