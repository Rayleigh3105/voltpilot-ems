/**
 * Die Kundenwörter zu Basen und Modulen für die Verwaltung (VOE-156): je eine Zeile, die sagt, was der Kunde
 * davon hat. Die Kennungen, Abhängigkeiten und der Reifegrad stehen im Katalog (`modulKatalog.ts`); hier steht
 * nur, was ein Mensch beim Anlegen und Buchen lesen soll.
 */
import type { IconName } from '../designsystem/components/core/Icon';
import { BASEN, modul as katalogModul, MODULE, type BasisId, type Modul } from './modulKatalog';

export const BASIS_ZEILE: Record<BasisId, string> = {
  'basis-zuhause': 'Wechselrichter sehen, Heizstab und Wallbox steuern',
  'basis-industrie': 'Alle Standorte, Wechselrichter und Zähler sehen',
};

export const MODUL_ZEILE: Record<string, string> = {
  'strings-anomalien': 'Findet den String, der zu wenig liefert',
  alarme: 'Eigene Grenzwerte, Empfänger, Ruhezeiten',
  'messstellen-berichte': 'Zähler, Kennzahlen, Kostenstellen',
  energiemanagement: 'Bewertung, Ziele, Maßnahmen, Audits',
  'speicher-fahrplan': 'VoltPilot plant den Speicher',
  lastspitzen: 'Der Speicher senkt die Bezugsspitze',
  ladepark: 'Ladepunkte verwalten und begrenzen',
  'erzeuger-vermarktung': 'BHKW steuern, Strom direkt vermarkten',
  'weitere-geraete-regeln': 'Pumpen, Lüftung, Zeitpläne, Szenen',
  individuell: 'Eigene Steuerlogik nach Absprache',
};

export const MODUL_SYMBOL: Record<string, IconName> = {
  'strings-anomalien': 'sun',
  alarme: 'bell',
  'messstellen-berichte': 'file-text',
  energiemanagement: 'target',
  'speicher-fahrplan': 'battery-charging',
  lastspitzen: 'trending-down',
  ladepark: 'plug',
  'erzeuger-vermarktung': 'flame',
  'weitere-geraete-regeln': 'sliders',
  individuell: 'code',
};

/** Der Name zu einer Kennung; eine unbekannte (aus der Tabelle, nicht im Katalog) zeigt sich selbst. */
export function modulName(id: string): string {
  return katalogModul(id)?.name ?? id;
}

export function basisName(basis: BasisId | null): string {
  return basis ? BASEN[basis].name : 'Ohne Basis';
}

/** „Basis Industrie + 2 Module“ - die Zusammenfassung unter dem Formular. */
export function paketText(basis: BasisId, anzahl: number): string {
  const name = BASEN[basis].name;
  if (anzahl === 0) return name;
  return `${name} + ${anzahl} ${anzahl === 1 ? 'Modul' : 'Module'}`;
}

/**
 * Die Reihenfolge, in der die Verwaltung die Module zeigt: erst das Monitoring, dann Planen, Steuern und
 * Individuelles. Der Katalog ordnet nach Entstehung; ein neues Modul ohne Eintrag hier steht am Ende.
 */
const REIHE = [
  'strings-anomalien', 'alarme', 'messstellen-berichte', 'energiemanagement', 'speicher-fahrplan', 'lastspitzen',
  'ladepark', 'erzeuger-vermarktung', 'weitere-geraete-regeln', 'individuell',
];

export function rang(id: string): number {
  const i = REIHE.indexOf(id);
  return i < 0 ? REIHE.length : i;
}

/** Module, die für diese Basis überhaupt in Frage kommen (auch nicht fertige, die nur grau stehen). */
export function moduleFuer(basis: BasisId): Modul[] {
  return MODULE.filter((m) => m.fuer.includes(basis)).sort((a, b) => rang(a.id) - rang(b.id));
}

/** Zum Sortieren von Kennungen in derselben Reihenfolge, etwa die buchbaren im Buchen-Dialog. */
export function nachReihe(ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => rang(a) - rang(b));
}
