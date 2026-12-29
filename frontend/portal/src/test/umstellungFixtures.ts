import type { Tenant, UmstellungKunde, UmstellungUebersicht } from '../admin/adminApi';
import { basisFuerSegment, buchbar } from '../modulKatalog';

/**
 * Antwort der Route `GET /api/v1/admin/modul-umstellung` (`ModulUmstellungService.uebersicht`) vor dem Start, für
 * Kunden, die nur ihre Basis nutzen: jeder gilt als entschieden, und der Start wartet noch auf die Einspeisegrenze.
 * Die Route antwortet immer mit diesem Objekt, nie mit einer Liste.
 */
export function umstellungNurBasis(tenants: readonly Pick<Tenant, 'id' | 'name' | 'segment'>[]): UmstellungUebersicht {
  const kunden = tenants.map((t): UmstellungKunde => {
    const basis = basisFuerSegment(t.segment);
    return {
      tenantId: t.id, name: t.name, basis, nutzung: [], ohneBuchung: [], gebuchteModule: [],
      buchbar: basis ? buchbar(basis, []).map((m) => m.id) : [], stand: 'basis-genuegt',
    };
  });
  return {
    durchsetzung: false, umgebung: false, boxenNeuSenden: false, gestartetAm: null, gestartetVon: null,
    zurueckgenommenAm: null, zurueckgenommenVon: null, entschieden: kunden.length, gesamt: kunden.length,
    startbar: false,
    startSperre: 'Die Einspeisegrenze erreicht die Box noch nur über den Plan des Speicher-Fahrplans. '
      + 'Start geht erst, wenn sie einen eigenen Weg hat.',
    kunden,
  };
}
