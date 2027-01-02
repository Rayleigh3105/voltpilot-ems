/**
 * Die erfundenen Anlagen der Demo und die vier Kacheln der ersten Seite. Jeder Name ist neu erfunden und gegen
 * echte Firmen geprüft (`NAMEN.md` im selben Ordner); nichts stammt aus Testdaten.
 */
import type { AusstattungArtId } from '../ausstattung';
import type { Anlage } from './modell';

export type KachelId = 'zuhause' | 'betrieb' | 'erzeuger' | 'viele';
export const KACHELN: readonly KachelId[] = ['zuhause', 'betrieb', 'erzeuger', 'viele'];

/** Bei „Viele Anlagen“: der Bereich des Installateurs oder die Sicht eines seiner Kunden. */
export type Sicht = 'alle' | 'kunde';

const ORT = { plz: '00000', ort: 'Ellerbrück' };

function anlage(
  id: string, name: string, arten: AusstattungArtId[], strasse: string, breite: number, laenge: number,
  werte: Partial<Omit<Anlage, 'id' | 'name' | 'arten' | 'ort'>> = {},
): Anlage {
  return {
    id: `demo-${id}`, name, arten, plantKind: 'eigenverbrauch', pvKwp: 0, akkuKwh: 0, akkuKw: 0, lastKw: 0, lastArt: 'haus',
    wallboxKw: 0, bhkwKw: 0, windKw: 0, zielKw: null, stillSeitMin: null,
    ort: { strasse, ...ORT, breite, laenge }, ...werte,
  };
}

const haus = (id: string, name: string, strasse: string, breite: number, laenge: number, pvKwp: number, akkuKwh: number, wallbox = false) =>
  anlage(id, name, ['solar', ...(akkuKwh ? ['batteriespeicher' as const] : []), ...(wallbox ? ['wallbox' as const] : [])], strasse, breite, laenge,
    { pvKwp, akkuKwh, akkuKw: akkuKwh / 2, lastKw: 3.4, wallboxKw: wallbox ? 11 : 0 });

const gewerbe = (id: string, name: string, strasse: string, breite: number, laenge: number, pvKwp: number, lastKw: number, akkuKwh: number, extra: Partial<Anlage> = {}) =>
  anlage(id, name, ['solar', ...(akkuKwh ? ['batteriespeicher' as const] : []), ...(extra.wallboxKw ? ['wallbox' as const] : [])], strasse, breite, laenge,
    { pvKwp, akkuKwh, akkuKw: Math.round(akkuKwh / 2), lastKw, lastArt: 'gewerbe', ...extra });

const biogas = (id: string, name: string, strasse: string, breite: number, laenge: number, bhkwKw: number) =>
  anlage(id, name, ['bhkw'], strasse, breite, laenge, { bhkwKw, plantKind: 'direktvermarktung' });
const solarpark = (id: string, name: string, strasse: string, breite: number, laenge: number, pvKwp: number) =>
  anlage(id, name, ['solar'], strasse, breite, laenge, { pvKwp, plantKind: 'direktvermarktung' });
const windpark = (id: string, name: string, strasse: string, breite: number, laenge: number, windKw: number) =>
  anlage(id, name, ['wind'], strasse, breite, laenge, { windKw, plantKind: 'direktvermarktung' });

const ZUHAUSE = [haus('ulmenrain', 'Haus Ulmenrain', 'Ulmenrain 4', 51.302, 9.47, 9.8, 10, true)];

// Zwei Standorte: erst damit hat ein Betrieb die Unternehmensebene mit ihren Bereichen.
const BETRIEB = [
  gewerbe('kupferlohe', 'Werk Kupferlohe', 'Kupferlohe 2', 51.318, 9.515, 180, 165, 215, { wallboxKw: 44, zielKw: 125 }),
  gewerbe('erlengrund', 'Lager Erlengrund', 'Erlengrund 11', 51.301, 9.488, 60, 22, 0, { standort: 'Lager Erlengrund' }),
];

/** Anlagen an eigenen Orten: jede ist ihr eigener Standort. */
const jeEigenerStandort = (anlagen: Anlage[]): Anlage[] => anlagen.map((a) => ({ ...a, standort: a.name }));

const ERZEUGER = jeEigenerStandort([
  biogas('amselhof', 'Biogas Amselhof', 'Amselhof 1', 51.27, 9.41, 499),
  solarpark('distelfeld', 'Solarpark Distelfeld', 'Distelfeld 7', 51.34, 9.39, 2400),
  windpark('eulenkamm', 'Windpark Eulenkamm', 'Eulenkamm 3', 51.36, 9.56, 3600),
]);

/** Die Anlage, die ein Kunde des Installateurs als seine einzige sieht. */
export const KUNDEN_ANLAGE = 'demo-kiebitzgrund';

const VIELE = jeEigenerStandort([
  haus('kiebitzgrund', 'Haus Kiebitzgrund', 'Kiebitzgrund 12', 51.291, 9.493, 11.4, 10, true),
  gewerbe('morgenrot', 'Bäckerei Morgenrot', 'Backgasse 3', 51.309, 9.452, 60, 48, 60),
  biogas('reiherwiese', 'Biogas Reiherwiese', 'Reiherwiese 2', 51.252, 9.503, 250),
  windpark('habichtskuppe', 'Windpark Habichtskuppe', 'Habichtskuppe 1', 51.381, 9.47, 900),
  { ...haus('quellenhang', 'Haus Quellenhang', 'Quellenhang 8', 51.327, 9.558, 8.2, 7.7), profil: true },
  haus('muehlenfurt', 'Haus Mühlenfurt', 'Mühlenfurt 5', 51.264, 9.445, 14.6, 15, true),
  gewerbe('spanholz', 'Schreinerei Spanholz', 'Werkweg 9', 51.296, 9.388, 99, 72, 0),
  gewerbe('weidenbach', 'Hofladen Weidenbach', 'Weidenbach 1', 51.351, 9.43, 45, 22, 30),
  gewerbe('lerchenau', 'Hof Lerchenau', 'Lerchenau 6', 51.243, 9.552, 135, 38, 100),
  { ...gewerbe('dohlenhorst', 'Scheune Dohlenhorst', 'Dohlenhorst 4', 51.37, 9.51, 75, 0, 0), stillSeitMin: 190 },
  solarpark('heidelerche', 'Solarpark Heidelerche', 'Heideweg 2', 51.282, 9.59, 750),
  haus('sonnleite', 'Haus Sonnleite', 'Sonnleite 11', 51.334, 9.485, 7.4, 0, true),
]);

export interface Welt {
  kachel: KachelId;
  sicht: Sicht;
  /** Name in der Leiste oben. */
  titel: string;
  bereich: string;
  standort: string;
  betriebsart: 'endkunde' | 'betreiber';
  /** Wer angemeldet ist - bestimmt die Rechte (`rechte.ts`). */
  rolle: 'kundenadministrator' | 'leser';
  /** Nur im Betrieb sind die Seiten des Energiemanagements (Messen bis Nachweisen) gefüllt. */
  misst: boolean;
  anlagen: Anlage[];
}

export function welt(kachel: KachelId, sicht: Sicht = 'alle'): Welt {
  const basis = { kachel, sicht: 'alle' as Sicht, betriebsart: 'endkunde' as const, rolle: 'kundenadministrator' as const, misst: false };
  if (kachel === 'zuhause') return { ...basis, titel: 'Haus Ulmenrain', bereich: 'Haus Ulmenrain', standort: 'Ulmenrain', anlagen: ZUHAUSE };
  if (kachel === 'betrieb') return { ...basis, titel: 'Werk Kupferlohe', bereich: 'Kupferlohe Metallbau', standort: 'Werk Kupferlohe', misst: true, anlagen: BETRIEB };
  if (kachel === 'erzeuger') return { ...basis, titel: 'Amselhof Energie', bereich: 'Amselhof Energie', standort: 'Ellerbrück', betriebsart: 'betreiber', anlagen: ERZEUGER };
  if (sicht === 'kunde') {
    const eine = VIELE.filter((a) => a.id === KUNDEN_ANLAGE);
    return { ...basis, sicht, titel: eine[0].name, bereich: eine[0].name, standort: eine[0].name, rolle: 'leser', anlagen: eine };
  }
  return { ...basis, titel: 'Elektro Falkenried', bereich: 'Elektro Falkenried', standort: 'Kundenanlagen', betriebsart: 'betreiber', anlagen: VIELE };
}

export const ALLE_ANLAGEN: Anlage[] = [...ZUHAUSE, ...BETRIEB, ...ERZEUGER, ...VIELE];

export interface DemoStandort {
  id: string;
  kurzzeichen: string;
  name: string;
  anlagen: Anlage[];
}

/** Die Standorte einer Welt, in der Reihenfolge ihrer Anlagen. */
export function standorte(w: Welt): DemoStandort[] {
  const namen = [...new Set(w.anlagen.map((a) => a.standort ?? w.standort))];
  return namen.map((name, i) => ({
    id: i === 0 ? 'demo-standort' : `demo-standort-${i + 1}`, kurzzeichen: `ST-${i + 1}`, name,
    anlagen: w.anlagen.filter((a) => (a.standort ?? w.standort) === name),
  }));
}
