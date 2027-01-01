import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { installiereNetz, route } from './netz';
import { anfrageAdresse, oeffne, setzeZurueck } from './sitzung';

// Absicht (Auftrag zur Demo): keine Anfrage an API oder fremde Dienste; Schalter wirken nur im Browser; die Anfrage
// öffnet das Formular auf voltpilot.de mit den angesehenen Kacheln; der Zähler erfährt nur die Kachel.

const echt = vi.fn(async (_ziel: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }));
const urspruenglich = window.fetch;

beforeAll(() => {
  window.fetch = echt;
  installiereNetz();
  route('PUT', '/sites/:site/rangliste', ({ teile, koerper }) => ({ site: teile.site, ...(koerper as object) }));
});
afterAll(() => { window.fetch = urspruenglich; });

describe('Netz der Demo', () => {
  it('Aufrufe an die API verlassen den Browser nicht', async () => {
    const antwort = await fetch('/api/v1/sites/demo-ulmenrain/rangliste', { method: 'PUT', body: '{"eintraege":[]}' });
    expect(await antwort.json()).toEqual({ site: 'demo-ulmenrain', eintraege: [] });
    expect((await fetch('/api/v1/sites/demo-ulmenrain', { method: 'DELETE' })).status).toBe(409);
    expect((await fetch('/api/v1/nirgends')).status).toBe(404);
    expect(window.__demoLuecken).toEqual(['DELETE /api/v1/sites/demo-ulmenrain', 'GET /api/v1/nirgends']);
    expect(echt).not.toHaveBeenCalled();
  });

  it('Fremde Dienste werden nicht gerufen', async () => {
    await expect(fetch('https://a.tile.openstreetmap.org/1/1/1.png')).rejects.toThrow(TypeError);
    expect(window.__demoLuecken).toContain('fremd GET https://a.tile.openstreetmap.org');
    expect(echt).not.toHaveBeenCalled();
  });

  it('Gezählt wird jede Kachel einmal je Tab, und die Anfrage nennt sie', () => {
    setzeZurueck();
    sessionStorage.clear();
    oeffne('viele');
    oeffne('zuhause');
    setzeZurueck();
    oeffne('viele');
    expect(echt.mock.calls.map(([ziel, init]) => [ziel, init?.body, init?.credentials])).toEqual([
      ['/zaehlen', 'viele', 'omit'],
      ['/zaehlen', 'zuhause', 'omit'],
    ]);
    expect(anfrageAdresse()).toBe('https://voltpilot.de/kontakt?demo=zuhause,viele');
  });
});
