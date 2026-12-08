import { vi } from 'vitest';
import {
  ausstattungFaehigkeiten,
  pruefeAusstattung,
  wirksameAusstattung,
  type AnlageAusstattung,
  type AusstattungAbgeleitet,
  type AusstattungArtId,
} from '../ausstattung';
import { ausstattungApi } from '../ausstattungApi';

/**
 * Antworten der Route `GET/PUT /api/v1/sites/{siteId}/ausstattung` (Vertrag `anlage-ausstattung-v1` §7) für Tests:
 * die wirksame Ausstattung und die Fähigkeiten rechnen die TS-Zwillinge, wie der Server es täte. Nur für Tests.
 */
export function ausstattungStand(
  angabe: AusstattungArtId[] | null,
  abgeleitet: AusstattungAbgeleitet[] = [],
  angegebenAm = '2026-12-08T13:00:00Z',
): AnlageAusstattung {
  const normal = angabe ? (pruefeAusstattung(angabe) as { normal: AusstattungArtId[] }).normal : null;
  const w = wirksameAusstattung(normal, abgeleitet);
  return {
    arten: w.arten,
    quelle: w.quelle,
    angabe: normal ? { arten: normal, angegebenAm } : null,
    abgeleitet,
    faehigkeiten: ausstattungFaehigkeiten(w.arten),
  };
}

/** Eine Anlage ohne Angabe und ohne Beleg: unbekannt, keine Null. */
export const ausstattungUnbekannt = (): AnlageAusstattung => ausstattungStand(null);

/** GET liefert `start`; PUT antwortet mit der neuen Angabe über denselben Belegen. */
export function mockAusstattung(start: AnlageAusstattung = ausstattungUnbekannt()) {
  let stand = start;
  const ausstattung = vi.spyOn(ausstattungApi, 'ausstattung').mockImplementation(async () => stand);
  const angeben = vi.spyOn(ausstattungApi, 'angeben').mockImplementation(async (_siteId, arten) => {
    stand = ausstattungStand(arten, stand.abgeleitet);
    return stand;
  });
  return { ausstattung, angeben };
}
