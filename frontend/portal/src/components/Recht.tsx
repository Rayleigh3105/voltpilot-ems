import type { ReactNode } from 'react';
import { useRollen } from '../rollen';
import { TEXTE } from '../rechteTexte';

/** Ein verbotener Hebel wird zum Satz. Fremde Ziele bleiben unsichtbar. */
export function Recht({ aktion, standort, rueckwirkend = false, kurz = false, still = false, children }: {
  aktion: string | readonly string[];
  standort?: string | null;
  /** Eine vergangene Gültigkeit braucht zusätzlich die eigene Matrix-Zeile. */
  rueckwirkend?: boolean;
  /**
   * Review 1 zu PR #2074 (§6.8-Nachbarbefund): fehlen derselben Person MEHRERE Rechte derselben
   * Seite, nennt eine Stelle darüber EINMAL den langen Satz (`rollen.grund`) - hier dann nur noch
   * der kurze Grund, statt ihn Zeile für Zeile zu wiederholen (dasselbe Muster wie `AnlageTechnik.tsx`
   * `kurzGrund`, hier am Hebel selbst statt an jedem Aufrufer einzeln nachgebaut).
   */
  kurz?: boolean;
  /** Ein Hebel, den schon das bloße Ansehen zeigt (Kopf des Cockpits), fehlt ohne Satz. */
  still?: boolean;
  children: ReactNode;
}) {
  const rollen = useRollen();
  const ziel = standort === undefined ? rollen.standort : standort;
  const darfAktion = (typeof aktion === 'string' ? [aktion] : aktion).some(a => rollen.darf(a, ziel));
  const darfRueckwirkend = !rueckwirkend || rollen.darf('aenderung.rueckwirkend', ziel);
  if (darfAktion && darfRueckwirkend) return <>{children}</>;
  if (still || !rollen.selbst || (ziel !== null && !rollen.selbst.standorte.some((s) => s.id === ziel))) return null;
  if (kurz) return <span className="vp-muted vp-recht-hinweis" role="note">{TEXTE.recht_fehlt}</span>;
  // Konzept Messen m1 (§8.2 Punkt 9): fehlt nur die rückwirkende Zeile, sagt der Satz das - und wer es kann.
  return <span className="vp-muted vp-recht-hinweis" role="note">{darfAktion ? rollen.rueckwirkendGrund : rollen.grund}</span>;
}
