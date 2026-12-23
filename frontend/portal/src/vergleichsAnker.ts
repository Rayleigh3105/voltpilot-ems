/**
 * Der Anker der Vergleichsperiode als eigenes Modul: die Anlagen-Seite im Einstieg (`useSiteEarnings.ts`) braucht aus
 * `historieVergleich.ts` nur ihn. Dort zöge der eine Aufruf Δ-Zeile, Wertung und Überlagerung der Historie mit ins
 * erste Bild (Bündel-Wächter `test/bundle-smoke.sh`). `historieVergleich.ts` reicht alles unverändert weiter.
 */
import type { HistoryRange } from './api';
import { shiftAnchor } from './periodNav';

/**
 * Wohin der Vergleich schaut — der Anker der Vorperiode. Bewusst genau die
 * bestehende Blätter-Geste (`shiftAnchor(-1)`), damit „Vergleich" und
 * „ein Zeitraum zurück" nie auseinanderlaufen können.
 */
export function vergleichsAnker(anchor: Date, range: HistoryRange): Date {
  return shiftAnchor(anchor, range, -1);
}

/**
 * **F8 · welche Periode überlagert wird.** `'aus'` blendet die Überlagerung ab,
 * lässt das Δ (F3) aber unverändert gegen die Vorperiode laufen — es ist die
 * Einordnung, die es immer gibt. `'vorjahr'` ist die zweite Wahl beim Monat
 * (Juli 2026 gegen Juli 2025 ist die Frage, die ein Betreiber wirklich stellt;
 * Juni ist ein anderer Sonnenstand).
 */
export type VergleichsModus = 'aus' | 'vorperiode' | 'vorjahr';

/**
 * Gegen WAS gerechnet wird. `'aus'` schaltet nur die Überlagerung ab, nicht den
 * Vergleich — sonst könnten Δ-Zeile und Überlagerung sich widersprechen, weil
 * jede ihre eigene Vorperiode wählte. Es gibt genau diese eine Quelle.
 */
export function wirksamerModus(modus: VergleichsModus): 'vorperiode' | 'vorjahr' {
  return modus === 'vorjahr' ? 'vorjahr' : 'vorperiode';
}

/**
 * Der Anker der Vergleichsperiode. Vorperiode = die bestehende Blätter-Geste;
 * Vorjahr = derselbe Zeitraum ein Jahr früher (beim Monat der 1., damit keine
 * Monatslänge den Anker in den Nachbarmonat kippt).
 */
export function vergleichsAnkerFor(
  anchor: Date,
  range: HistoryRange,
  modus: VergleichsModus,
): Date {
  if (wirksamerModus(modus) === 'vorperiode') return vergleichsAnker(anchor, range);
  const d = new Date(anchor);
  if (range === 'month') {
    d.setFullYear(d.getFullYear() - 1, d.getMonth(), 1);
    return d;
  }
  d.setFullYear(d.getFullYear() - 1);
  return d;
}
