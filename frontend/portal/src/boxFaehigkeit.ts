/** Was eine Box der Anlage über sich meldet (`supports[]`, docs/contracts/v2/edge-supports.md). */
import type { EdgeVersion } from './api';

/**
 * Ob eine Box der Anlage die Fähigkeit meldet: true/false, null = unbekannt (noch nicht geladen oder kein
 * Stand gemeldet).
 */
export function boxFaehig(
  versionen: readonly Pick<EdgeVersion, 'siteId' | 'capabilities' | 'supports'>[] | null,
  siteId: string,
  faehigkeit: string,
): boolean | null {
  const boxen = versionen?.filter((v) => v.siteId === siteId) ?? [];
  if (boxen.length === 0) return null;
  return boxen.some((v) => (v.capabilities ?? v.supports ?? []).includes(faehigkeit));
}
