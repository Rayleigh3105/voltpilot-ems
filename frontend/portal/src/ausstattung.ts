/**
 * **Ausstattung** einer Anlage – „Was gehört zu Ihrer Anlage?“ (Konzept vp-portal-anlagenarten-konzept, P1/P2;
 * AK-2 A vom 08.12.2026). Rein, ohne React und ohne Abruf: die geschlossene Liste der Arten mit ihren
 * Eigenschaften, die Prüfung einer Angabe und die Fähigkeiten.
 *
 * Zwilling von `AusstattungRegel.java`; Vertrag `docs/contracts/anlage-ausstattung-v1.md`, Vektoren
 * `docs/contracts/anlage-ausstattung-vectors.json` (`ausstattung.test.ts` liest sie). Die Ableitung für den Bestand
 * rechnet nur der Server; das Portal liest sie aus der Route (`ausstattungApi.ts`). Die wirksame Ausstattung (§5)
 * gibt es hier nur als Vorschau einer noch nicht gespeicherten Änderung (`wirksameAusstattung`, gegen die Vektoren
 * `wirksam`) - angezeigt wird sonst immer, was die Route liefert. Wort im Glossar: `AUSSTATTUNG` (`glossar.ts`).
 *
 * Unbekannt ist keine Null: eine Anlage ohne Angabe und ohne Beleg hat `arten: null` und `faehigkeiten: null`.
 */

export type AusstattungArtId =
  | 'solar'
  | 'bhkw'
  | 'wind'
  | 'wasserkraft'
  | 'batteriespeicher'
  | 'wallbox'
  | 'waermepumpe'
  | 'heizstab'
  | 'nur_verbrauch';

export type AusstattungRolle = 'erzeugt' | 'speichert' | 'verbraucht_steuerbar' | 'keine';
export type AusstattungPrognose = 'sonne' | 'verbrauch' | 'keine';
export type AusstattungKatalogWeg =
  | 'wechselrichter_speicher'
  | 'anlagensteuerung'
  | 'stromzaehler'
  | 'wallbox'
  | 'waermepumpe'
  | 'heizstab';
export type AusstattungGrund = 'leer' | 'unbekannt' | 'nicht_allein';
export type AusstattungQuelle = 'angabe' | 'abgeleitet' | 'unbekannt';
export type AusstattungBeleg = 'asset' | 'registerbild' | 'messung' | 'geraet';

/** Eine Art der Liste und ihre Eigenschaften (Vertrag §1). */
export interface AusstattungArt {
  id: AusstattungArtId;
  wort: string;
  rolle: AusstattungRolle;
  groessen: readonly string[];
  prognose: AusstattungPrognose;
  katalog: readonly AusstattungKatalogWeg[];
  allein: boolean;
}

/** Die Liste – ihre Reihenfolge ist die Reihenfolge jeder Antwort. Eine neue Art ist eine Zeile mehr. */
export const AUSSTATTUNG_ARTEN: readonly AusstattungArt[] = [
  { id: 'solar', wort: 'Solar', rolle: 'erzeugt', groessen: ['kWp'], prognose: 'sonne', katalog: ['wechselrichter_speicher'], allein: false },
  { id: 'bhkw', wort: 'BHKW / Biogas', rolle: 'erzeugt', groessen: ['kW elektrisch'], prognose: 'keine', katalog: ['anlagensteuerung'], allein: false },
  { id: 'wind', wort: 'Wind', rolle: 'erzeugt', groessen: ['kW'], prognose: 'keine', katalog: ['anlagensteuerung', 'stromzaehler'], allein: false },
  { id: 'wasserkraft', wort: 'Wasserkraft', rolle: 'erzeugt', groessen: ['kW'], prognose: 'keine', katalog: ['anlagensteuerung', 'stromzaehler'], allein: false },
  { id: 'batteriespeicher', wort: 'Batteriespeicher', rolle: 'speichert', groessen: ['kWh', 'kW'], prognose: 'keine', katalog: ['wechselrichter_speicher'], allein: false },
  { id: 'wallbox', wort: 'Wallbox', rolle: 'verbraucht_steuerbar', groessen: ['kW'], prognose: 'verbrauch', katalog: ['wallbox'], allein: false },
  { id: 'waermepumpe', wort: 'Wärmepumpe', rolle: 'verbraucht_steuerbar', groessen: ['kW'], prognose: 'verbrauch', katalog: ['waermepumpe'], allein: false },
  { id: 'heizstab', wort: 'Heizstab', rolle: 'verbraucht_steuerbar', groessen: ['kW'], prognose: 'verbrauch', katalog: ['heizstab'], allein: false },
  { id: 'nur_verbrauch', wort: 'Nur Verbrauch', rolle: 'keine', groessen: [], prognose: 'verbrauch', katalog: ['stromzaehler'], allein: true },
];

const IDS: readonly string[] = AUSSTATTUNG_ARTEN.map((a) => a.id);

/** Die Prognosen der Fähigkeiten in ihrer Reihenfolge (§3); `keine` zählt nicht. */
const PROGNOSEN: readonly Exclude<AusstattungPrognose, 'keine'>[] = ['sonne', 'verbrauch'];

export function istAusstattungArt(id: string): id is AusstattungArtId {
  return IDS.includes(id);
}

export function ausstattungArt(id: AusstattungArtId): AusstattungArt {
  const art = AUSSTATTUNG_ARTEN.find((a) => a.id === id);
  if (!art) throw new Error(`Unbekannte Art: ${id}`);
  return art;
}

/** Das Ergebnis der Prüfung einer Angabe (§2): entweder normalisiert oder ein Grund. */
export type AusstattungPruefung =
  | { gueltig: true; normal: AusstattungArtId[] }
  | { gueltig: false; grund: AusstattungGrund };

/** Prüft eine Angabe in der Reihenfolge leer → unbekannt → nicht allein, wie der Server vor dem Speichern. */
export function pruefeAusstattung(eingabe: readonly string[]): AusstattungPruefung {
  if (eingabe.length === 0) return { gueltig: false, grund: 'leer' };
  if (!eingabe.every(istAusstattungArt)) return { gueltig: false, grund: 'unbekannt' };
  const normal = AUSSTATTUNG_ARTEN.filter((a) => eingabe.includes(a.id)).map((a) => a.id);
  if (normal.length > 1 && normal.some((id) => ausstattungArt(id).allein)) {
    return { gueltig: false, grund: 'nicht_allein' };
  }
  return { gueltig: true, normal };
}

/** Was aus einer Menge von Arten folgt (§3) – dieselben Felder wie `faehigkeiten` in der Antwort der Route. */
export interface AusstattungFaehigkeiten {
  erzeugt: boolean;
  sonne: boolean;
  erzeugtOhneSonne: boolean;
  speichert: boolean;
  steuerbareVerbraucher: boolean;
  prognosen: Exclude<AusstattungPrognose, 'keine'>[];
}

/** Die Fähigkeiten einer Menge von Arten; `null` für eine unbekannte Ausstattung (nie „alles falsch“). */
export function ausstattungFaehigkeiten(arten: readonly AusstattungArtId[] | null): AusstattungFaehigkeiten | null {
  if (arten == null) return null;
  const liste = arten.map(ausstattungArt);
  return {
    erzeugt: liste.some((a) => a.rolle === 'erzeugt'),
    sonne: liste.some((a) => a.prognose === 'sonne'),
    erzeugtOhneSonne: liste.some((a) => a.rolle === 'erzeugt' && a.prognose === 'keine'),
    speichert: liste.some((a) => a.rolle === 'speichert'),
    steuerbareVerbraucher: liste.some((a) => a.rolle === 'verbraucht_steuerbar'),
    prognosen: PROGNOSEN.filter((p) => liste.some((a) => a.prognose === p)),
  };
}

/** Die Belege eines Befunds (§5): was die Box misst oder die Anlage meldet - `asset` (Stammdaten) zählt nicht dazu. */
export const BEFUND_BELEGE: readonly AusstattungBeleg[] = ['registerbild', 'messung', 'geraet'];

/** Eine abgeleitete Art mit ihren Belegen, wie die Route sie in `abgeleitet` liefert (§4). */
export interface AusstattungAbgeleitet {
  art: AusstattungArtId;
  belege: AusstattungBeleg[];
}

/**
 * Die wirksame Ausstattung (§5) - im Portal NUR als Vorschau, was eine noch nicht gespeicherte Angabe bewirken
 * würde (Anlage › Einstellungen); nach dem Speichern gilt die Antwort der Route. Ohne Angabe gilt die Ableitung
 * (oder unbekannt); mit Angabe gilt sie, ergänzt um jede Art mit einem Befund-Beleg, und eine Art mit `allein`
 * fällt weg, sobald eine andere dabei ist. Zwilling von `AusstattungRegel.wirksam`.
 */
export function wirksameAusstattung(
  angabe: readonly AusstattungArtId[] | null,
  abgeleitet: readonly AusstattungAbgeleitet[],
): { arten: AusstattungArtId[] | null; quelle: AusstattungQuelle } {
  if (angabe == null) {
    if (abgeleitet.length === 0) return { arten: null, quelle: 'unbekannt' };
    return { arten: abgeleitet.map((a) => a.art), quelle: 'abgeleitet' };
  }
  const menge = new Set<AusstattungArtId>(angabe);
  for (const a of abgeleitet) {
    if (a.belege.some((b) => BEFUND_BELEGE.includes(b))) menge.add(a.art);
  }
  let arten = AUSSTATTUNG_ARTEN.filter((a) => menge.has(a.id)).map((a) => a.id);
  if (arten.length > 1) arten = arten.filter((id) => !ausstattungArt(id).allein);
  return { arten, quelle: 'angabe' };
}

/** Die Antwort von `GET/PUT /api/v1/sites/{siteId}/ausstattung` (openapi `AnlageAusstattung`, Vertrag §7). */
export interface AnlageAusstattung {
  /** Die wirksame Ausstattung; `null` = unbekannt (keine Angabe, kein Beleg). */
  arten: AusstattungArtId[] | null;
  quelle: AusstattungQuelle;
  /** Die gespeicherte Angabe; `null` = keine. */
  angabe: { arten: AusstattungArtId[]; angegebenAm: string } | null;
  /** Was die vorhandenen Daten belegen – auch neben einer Angabe. */
  abgeleitet: AusstattungAbgeleitet[];
  /** Aus `arten`; `null`, solange die Ausstattung unbekannt ist. */
  faehigkeiten: AusstattungFaehigkeiten | null;
}
