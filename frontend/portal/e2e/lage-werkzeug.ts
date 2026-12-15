/** Gemeinsames der zwei Prüfbühnen für die Lage der Anlage (`lage-haus.tsx`, `lage-erzeuger.tsx`). */
import { api } from '../src/api';
import { lageBeispiel, type ENGELHARDT, type LagenFall } from '../src/test/lagenFixtures';

const q = new URLSearchParams(location.search);
export const fall = (q.get('fall') ?? 'aktuell') as LagenFall;
/** `?herzschlag=0`: die Box meldet keine Werte im Herzschlag (mehrere Geräte, ältere Box). */
const ohneHerzschlag = q.get('herzschlag') === '0';

type Anlage = typeof ENGELHARDT;

export function lageAntwort(a: Anlage) {
  const l = lageBeispiel(a, fall);
  return ohneHerzschlag ? { ...l, jetzt: null } : l;
}

/** Was die Übersicht über die Box und ihre letzten Werte sagt. */
export function stand(a: Anlage) {
  const frisch = fall === 'aktuell' || fall === 'keine_verbindung';
  const still = fall === 'box_nicht_verbunden' || fall === 'stoerung_voltpilot';
  return {
    ts: frisch ? new Date(Date.parse(a.jetzt) - 4_000).toISOString() : a.standBis,
    lastSeenAt: still ? a.seit[fall] : new Date(Date.parse(a.jetzt) - 8_000).toISOString(),
    online: !still,
    frisch,
  };
}

/** Ab `window.__aus = true` erreicht kein Abruf mehr den Server, wie bei einem Ausfall des Internets am Bildschirm. */
export function mitAusschalter() {
  const alle = api as unknown as Record<string, unknown>;
  for (const k of Object.keys(alle)) {
    const f = alle[k];
    if (typeof f !== 'function') continue;
    alle[k] = (...a: unknown[]) =>
      (window as unknown as { __aus?: boolean }).__aus
        ? Promise.reject(new TypeError('Failed to fetch'))
        : (f as (...x: unknown[]) => unknown).apply(api, a);
  }
}
