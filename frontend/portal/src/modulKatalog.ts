/**
 * Der Modul-Katalog (VOE-156): zwei Basen, zehn Module, und je Recht und je Anwendung, wohin sie gehören.
 * `src/modul-katalog.json` ist die BYTE-GLEICHE Kopie des Vertrags `docs/contracts/v2/modul-katalog.json`
 * (das Portal-Image wird ohne `docs/` gebaut) und der Zwilling von `services/api/.../modul/ModulKatalog.java`;
 * `modulKatalog.sync.test.ts` pinnt sie. Von Hand nur zusammen mit den beiden anderen Dateien ändern.
 *
 * Er sagt, was ein Kunde mit seiner Basis bekommt und was er zubuchen kann. Die Basis und die gebuchten
 * Module eines Kunden kommen vom Server (`GET /tenant-context`); dieses Modul rechnet sie nicht aus.
 */
import katalog from './modul-katalog.json';

export type BasisId = 'basis-zuhause' | 'basis-industrie';

export interface Modul {
  id: string;
  name: string;
  inhalt: string;
  fuer: BasisId[];
  braucht: string[];
  fertig: boolean;
}

export interface Basis {
  name: string;
  segment: string;
}

export const BASEN = katalog.basen as Record<BasisId, Basis>;
export const MODULE = katalog.module as Modul[];

/** Recht -> Zuordnung (`basis`, `immer`, `nach-ziel`, `plattform` oder eine Modul-Kennung). */
export const RECHT_ZUORDNUNG: Readonly<Record<string, string>> = zuordnungen(katalog.zuordnung.rechte);

/** Anwendung -> Zuordnung, wie bei den Rechten; zusätzlich `nicht-angeboten`. */
export const ANWENDUNG_ZUORDNUNG: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(katalog.zuordnung.anwendungen).map(([id, a]) => [id, a.zuordnung]),
);

function zuordnungen(nachZuordnung: Record<string, string[]>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(nachZuordnung).flatMap(([zuordnung, kennungen]) => kennungen.map((k) => [k, zuordnung])),
  );
}

export function modul(id: string): Modul | undefined {
  return MODULE.find((m) => m.id === id);
}

/** Die Basis zu `tenant.segment` (B2C = Zuhause, CI = Industrie); ein unbekannter Wert hat keine. */
export function basisFuerSegment(segment: string | null | undefined): BasisId | null {
  const treffer = Object.entries(BASEN).find(([, b]) => b.segment === segment);
  return treffer ? (treffer[0] as BasisId) : null;
}

/** Fertig, für die Basis gedacht, noch nicht gebucht, alle `braucht` gebucht - wie der Server es rechnet. */
export function buchbar(basis: BasisId, gebucht: readonly string[]): Modul[] {
  return MODULE.filter(
    (m) => m.fertig && m.fuer.includes(basis) && !gebucht.includes(m.id) && m.braucht.every((b) => gebucht.includes(b)),
  );
}
