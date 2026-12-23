/**
 * **Wechselrichter im Vergleich · 14 Tage** (VOE-280 Teil grossanlage-vergleich): Zeilen je Wechselrichter, Spalten
 * je Tag, die Farbe sagt gemessen gegen erwartet. Rein - das Urteil und die Zahlen bildet der Server
 * (`AnlagenCheckService.vergleich`), hier werden sie nur gestuft, benannt und gerundet.
 *
 * Eine Zelle ohne Messung oder Erwartung ist leer, nie 0 (unbekannt ist keine Null); ein abgeregelter Tag wird nie
 * eingefärbt, denn er wird auch vom Urteil nicht gewertet.
 */
import type { AnlagenCheck, AnlagenCheckQuote, AnlagenCheckVergleich, AnlagenCheckVergleichEinheit } from './api';
import { fmtNum } from './format';
import { komponenteHash } from './nav';

const NBSP = '\u00a0';
const WOCHENTAG_KURZ = ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'];

/** Die Stufen der Farbe: Anteil gemessen ÷ erwartet eines Tages. Dieselben Grenzen stehen in der Legende. */
export type Stufe = 'ab95' | 'von88' | 'von75' | 'unter75';
export const STUFEN: readonly { stufe: Stufe; text: string }[] = [
  { stufe: 'ab95', text: 'ab 95 %' },
  { stufe: 'von88', text: '88-95 %' },
  { stufe: 'von75', text: '75-88 %' },
  { stufe: 'unter75', text: 'unter 75 %' },
];

export function stufeVon(anteil: number): Stufe {
  if (anteil >= 0.95) return 'ab95';
  if (anteil >= 0.88) return 'von88';
  if (anteil >= 0.75) return 'von75';
  return 'unter75';
}

/** Der Vergleich gibt es nur ab drei Einheiten; sonst bleibt die Karte weg. */
export const VERGLEICH_AB_EINHEITEN = 3;

export interface VergleichZelle {
  tag: string;
  /** `null` = leer (Lücke) oder schraffiert (abgeregelt). */
  stufe: Stufe | null;
  art: 'wert' | 'abgeregelt' | 'luecke';
  /** Der Satz zum Antippen: Tag, gemessen und erwartet. */
  text: string;
}

export interface VergleichZeile {
  id: string;
  name: string;
  /** „99 %" oder `null` ohne Urteil. */
  quote: string | null;
  auffaellig: boolean;
  zellen: VergleichZelle[];
}

export interface VergleichAuffaellig {
  satz: string;
  /** Der Name des Wechselrichters, der im Satz verlinkt ist. */
  name: string;
  href: string;
}

export interface VergleichModell {
  zeilen: VergleichZeile[];
  /** Die Tage der Spalten: ISO-Tag und die Achsenmarke (Tag im Monat) - nur jede zweite Spalte trägt eine. */
  achse: { tag: string; marke: string | null }[];
  /** `null`: nichts fällt auf. */
  auffaellig: VergleichAuffaellig | null;
  /** Der Satz, wenn nichts auffällt. */
  ruhig: string;
}

function tagVon(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function datumKurz(iso: string): string {
  const d = tagVon(iso);
  return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.`;
}

function kwh(v: number | null): string {
  return v == null ? 'unbekannt' : fmtNum(v, 'kWh', 0);
}

export function zellenText(name: string, tag: string, z: AnlagenCheckVergleichEinheit['tage'][number]): string {
  const kopf = `${name} · ${WOCHENTAG_KURZ[tagVon(tag).getUTCDay()]} ${datumKurz(tag)}`;
  if (z.art === 'abgeregelt') {
    return `${kopf} · abgeregelt, nicht bewertet · gemessen ${kwh(z.gemessenKwh)}, erwartet ${kwh(z.erwartetKwh)}`;
  }
  if (z.art === 'luecke') {
    const fehlt = z.gemessenKwh == null ? 'keine Messwerte' : 'keine Erwartung';
    return `${kopf} · ${fehlt}, kein Vergleich · gemessen ${kwh(z.gemessenKwh)}, erwartet ${kwh(z.erwartetKwh)}`;
  }
  const anteil = z.gemessenKwh != null && z.erwartetKwh != null && z.erwartetKwh > 0 ? z.gemessenKwh / z.erwartetKwh : null;
  const pct = anteil == null ? '' : ` (${Math.round(anteil * 100)}${NBSP}%)`;
  return `${kopf} · gemessen ${kwh(z.gemessenKwh)}, erwartet ${kwh(z.erwartetKwh)}${pct}`;
}

/** Wie lange die Reihe am Ende schon keine Messwerte hat: der erste Tag der letzten Folge ohne Messung. */
function schweigtSeit(e: AnlagenCheckVergleichEinheit): string | null {
  let seit: string | null = null;
  for (let i = e.tage.length - 1; i >= 0; i--) {
    if (e.tage[i].gemessenKwh != null) break;
    seit = e.tage[i].tag;
  }
  return seit;
}

function ziel(siteId: string, e: AnlagenCheckVergleichEinheit): string {
  return e.komponente ? komponenteHash(siteId, e.komponente) : `#/anlage/${siteId}/modell`;
}

/**
 * Der auffälligste Wechselrichter: ein schweigender vor einem, der weniger liefert (der niedrigste Anteil zuerst).
 * „Auffällig" ist nur, was der Server als `fehlt` oder `weniger` urteilt - die Farbe der Zellen allein reicht nicht.
 */
export function auffaelligster(v: AnlagenCheckVergleich, siteId: string): VergleichAuffaellig | null {
  const schweigend = v.einheiten.filter((e) => e.zustand === 'fehlt');
  if (schweigend.length > 0) {
    const e = schweigend[0];
    const seit = schweigKurz(e);
    return { name: e.name, href: ziel(siteId, e), satz: `${e.name} meldet ${seit ? `${seit} ` : ''}keine Werte.` };
  }
  const weniger = v.einheiten
    .filter((e) => e.zustand === 'weniger')
    .sort((a, b) => (a.verhaeltnis ?? 1) - (b.verhaeltnis ?? 1));
  if (weniger.length === 0) return null;
  const e = weniger[0];
  return {
    name: e.name,
    href: ziel(siteId, e),
    satz: `${e.name} liefert ${e.wenigerSeit ? `seit ${datumKurz(e.wenigerSeit)} ` : ''}weniger als die anderen.`,
  };
}

function schweigKurz(e: AnlagenCheckVergleichEinheit): string | null {
  const seit = schweigtSeit(e);
  return seit ? `seit ${datumKurz(seit)}` : null;
}

export function vergleichModell(c: AnlagenCheck | null, siteId: string): VergleichModell | null {
  const v = c?.vergleich;
  if (!c || !c.pv || !v || v.einheiten.length < VERGLEICH_AB_EINHEITEN) return null;
  const auf = auffaelligster(v, siteId);
  const zeilen: VergleichZeile[] = v.einheiten.map((e) => ({
    id: e.id,
    name: e.name,
    quote: e.verhaeltnis == null ? null : `${Math.round(e.verhaeltnis * 100)}${NBSP}%`,
    auffaellig: e.zustand === 'weniger' || e.zustand === 'fehlt',
    zellen: e.tage.map((z) => ({
      tag: z.tag,
      art: z.art,
      stufe:
        z.art === 'wert' && z.gemessenKwh != null && z.erwartetKwh != null && z.erwartetKwh > 0
          ? stufeVon(z.gemessenKwh / z.erwartetKwh)
          : null,
      text: zellenText(e.name, z.tag, z),
    })),
  }));
  const tage = v.einheiten[0].tage.map((z) => z.tag);
  const achse = tage.map((tag, i) => ({
    tag,
    // Jede zweite Spalte, von hinten gezählt: der letzte Tag trägt immer eine Marke.
    marke: (tage.length - 1 - i) % 2 === 0 ? String(tagVon(tag).getUTCDate()).padStart(2, '0') : null,
  }));
  return {
    zeilen,
    achse,
    auffaellig: auf,
    ruhig: 'Alle Wechselrichter liefern wie erwartet.',
  };
}

// ---- Übersicht: nach der Erwartungsquote sortieren -----------------------------------------------------------

export interface Sortierbar {
  id: string;
  name: string;
}

/**
 * Die schlechteste Erwartungsquote zuerst. Anlagen ohne Quote (zu wenig Sonne, keine Erwartung, keine PV) stehen am
 * Ende in ihrer bisherigen Reihenfolge: unbekannt ist nicht schlechter als bekannt und nicht besser.
 */
export function nachSchlechtesterQuote<T extends Sortierbar>(anlagen: readonly T[], quoten: readonly AnlagenCheckQuote[]): T[] {
  const q = new Map(quoten.filter((x) => x.quote != null).map((x) => [x.siteId, x.quote as number] as const));
  const mit = anlagen.filter((a) => q.has(a.id));
  const ohne = anlagen.filter((a) => !q.has(a.id));
  mit.sort((a, b) => (q.get(a.id) as number) - (q.get(b.id) as number) || a.name.localeCompare(b.name, 'de'));
  return [...mit, ...ohne];
}

export function quoteText(quote: number | null | undefined): string | null {
  return quote == null ? null : `${Math.round(quote * 100)}${NBSP}%`;
}
