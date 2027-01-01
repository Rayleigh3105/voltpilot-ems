/**
 * Die eine Naht der Demo nach draußen: `window.fetch`. Alles, was das Portal an seinen Server schickt, beantwortet
 * hier eine Route im Browser - kein Abruf verlässt die Seite. Nach draußen dürfen nur die eigenen statischen
 * Dateien und der Zähler. Alles andere wird abgelehnt und als Lücke vermerkt (`window.__demoLuecken`), damit die
 * Prüfung im Browser anschlägt, sobald eine Portalseite etwas fragt, das die Demo nicht kennt.
 */
export interface Anfrage {
  methode: string;
  pfad: string;
  suche: URLSearchParams;
  /** Die benannten Teile des Musters. */
  teile: Record<string, string>;
  koerper: unknown;
}

/** `undefined` = dazu gibt es nichts (404), wie beim echten Server ohne diesen Datensatz. */
export type Handler = (a: Anfrage) => unknown;

interface Route {
  methode: string;
  muster: RegExp;
  handler: Handler;
}

const routen: Route[] = [];

/** `pfad` ohne `/api/v1`, Platzhalter als `:name`. */
export function route(methode: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', pfad: string, handler: Handler): void {
  const muster = new RegExp(`^/api/v1${pfad.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`);
  routen.push({ methode, muster, handler });
}

export const get = (pfad: string, handler: Handler) => route('GET', pfad, handler);

export const ZAEHLER_PFAD = '/zaehlen';

declare global {
  interface Window {
    __demoLuecken: string[];
  }
}

const json = (daten: unknown, status = 200) =>
  new Response(JSON.stringify(daten), { status, headers: { 'Content-Type': 'application/json' } });

export function installiereNetz(): void {
  window.__demoLuecken = [];
  const echt = window.fetch.bind(window);
  const vermerke = (text: string) => {
    if (!window.__demoLuecken.includes(text)) window.__demoLuecken.push(text);
  };
  window.fetch = async (input, init) => {
    const anfrage = input instanceof Request ? input : null;
    const url = new URL(anfrage ? anfrage.url : String(input), location.href);
    const methode = (init?.method ?? anfrage?.method ?? 'GET').toUpperCase();
    if (url.origin === location.origin && !url.pathname.startsWith('/api/')) return echt(input, init);
    if (url.origin !== location.origin) {
      vermerke(`fremd ${methode} ${url.origin}`);
      throw new TypeError('Die Demo ruft keine fremden Dienste.');
    }
    for (const r of routen) {
      const treffer = r.methode === methode ? r.muster.exec(url.pathname) : null;
      if (!treffer) continue;
      let koerper: unknown;
      if (typeof init?.body === 'string') koerper = JSON.parse(init.body);
      const daten = r.handler({ methode, pfad: url.pathname, suche: url.searchParams, teile: { ...treffer.groups }, koerper });
      if (daten === undefined) return json({ code: 'nicht_gefunden', message: 'In der Demo nicht vorhanden.' }, 404);
      return daten === null ? new Response(null, { status: 204 }) : json(daten);
    }
    vermerke(`${methode} ${url.pathname}`);
    // Lesen ohne Route ist ein Fehler der Demo; Speichern ohne Route beantwortet sie wie ein Server, der ablehnt.
    return json({ code: 'demo', message: 'In der Demo nicht möglich.' }, methode === 'GET' ? 404 : 409);
  };
}
