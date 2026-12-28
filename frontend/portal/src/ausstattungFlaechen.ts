/**
 * Was aus der **Ausstattung** einer Anlage im Portal folgt (Konzept vp-portal-anlagenarten-konzept, P4; AK-2 A,
 * AK-3 A, AK-4 A, AK-5 A vom 08.12.2026). Rein, ohne React und ohne Abruf.
 *
 * Gelesen werden nur `faehigkeiten`, `arten` und `quelle` der Route (`ausstattungApi.ts`, Vertrag
 * `docs/contracts/anlage-ausstattung-v1.md` §3/§5): ob eine Anlage Solar hat, erzeugt oder speichert, rechnet der
 * Server - auch für den Bestand ohne Angabe (Ableitung beim Lesen, AK-8 A). Hier wird nichts ein zweites Mal aus
 * Geräten oder Messungen hergeleitet.
 *
 * **Unbekannt heißt überall: wie vorher.** Ohne Antwort der Route (älteres Backend, Fehler) oder ohne jeden Beleg
 * (`faehigkeiten: null`) bleibt jede Fläche zeichengleich zu vorher - Bestandsanlagen verlieren nichts.
 *
 * Nicht zu verwechseln mit `ausstattungWahl.ausstattungFolgen` (P5): die Vorschau einer noch NICHT gespeicherten
 * Angabe in den Einstellungen. Hier steht, was das Portal aus der gespeicherten Ausstattung zeigt.
 */
import {
  AUSSTATTUNG_ARTEN,
  type AnlageAusstattung,
  type AusstattungArtId,
  type AusstattungFaehigkeiten,
} from './ausstattung';

/** Was eine Fläche von der Route braucht; `null`/`undefined` = nicht geladen oder unbekannt. */
export type AusstattungStand = Pick<AnlageAusstattung, 'arten' | 'quelle' | 'faehigkeiten'> | null | undefined;

const faehig = (a: AusstattungStand): AusstattungFaehigkeiten | null => a?.faehigkeiten ?? null;

/**
 * AK-3 A: die Anlage **erzeugt nur**, ohne Sonne und ohne Speicher (BHKW, Wind, Wasserkraft) und hat keine Art mit
 * Verbrauchsprognose - für sie rechnet VoltPilot heute keine Prognose. Dann entfällt der Bereich „Prognose“.
 */
export function nurErzeugungOhnePrognose(a: AusstattungStand): boolean {
  const f = faehig(a);
  return f != null && f.erzeugt && !f.speichert && f.prognosen.length === 0;
}

/**
 * Die Anlage misst nur: kein Speicher, kein steuerbarer Verbraucher, kein Erzeuger ohne Sonne (BHKW). Dann gibt es in
 * der Steuerung nichts zu schalten - der Bereich entfällt, statt leere Karten zu zeigen. Unbekannt: wie vorher.
 */
export function nurMessen(a: AusstattungStand): boolean {
  const f = faehig(a);
  return f != null && !f.speichert && !f.steuerbareVerbraucher && !f.erzeugtOhneSonne;
}

/** Das Zeichen des Bereichs „Prognose“: die Sonne nur, wo es Solar gibt (unbekannt: wie vorher). */
export function prognoseSymbol(a: AusstattungStand): 'sun' | 'chart' {
  const f = faehig(a);
  return f == null || f.sonne ? 'sun' : 'chart';
}

/** Die Wörter der wirksamen Arten, die erzeugen und für die es heute keine Prognose gibt (AK-2 A: ehrlich). */
export function ohnePrognoseArten(a: AusstattungStand): string[] {
  const arten = a?.arten ?? [];
  return AUSSTATTUNG_ARTEN.filter((x) => arten.includes(x.id) && x.rolle === 'erzeugt' && x.prognose === 'keine').map(
    (x) => x.wort,
  );
}

/** „BHKW / Biogas und Wind“ - eine Aufzählung mit „und“ vor dem letzten Wort. */
function aufzaehlung(woerter: readonly string[]): string {
  if (woerter.length <= 1) return woerter[0] ?? '';
  return `${woerter.slice(0, -1).join(', ')} und ${woerter[woerter.length - 1]}`;
}

/**
 * Der ehrliche Satz auf der Prognose-Seite (AK-2 A): „Für Wind rechnet VoltPilot noch keine Prognose.“ - `null`, wo
 * es keine solche Art gibt oder die Ausstattung unbekannt ist.
 */
export function ohnePrognoseSatz(a: AusstattungStand): string | null {
  const woerter = ohnePrognoseArten(a);
  if (woerter.length === 0) return null;
  return `Für ${aufzaehlung(woerter)} rechnet VoltPilot noch keine Prognose.`;
}

/** Der Verlauf der Prognose zeigt die Sonne nur, wo es Solar gibt (unbekannt: wie vorher). */
export function prognoseMitSonne(a: AusstattungStand): boolean {
  const f = faehig(a);
  return f == null || f.sonne;
}

/**
 * Der Aufbau-Schritt mit dem Schlüssel `wechselrichter` (der Schlüssel bleibt, nur das Wort folgt der Ausstattung):
 * ohne Solar und ohne Speicher gibt es keinen Wechselrichter zu verbinden. `null` = das Wort von heute.
 */
export function ersterGeraetSchritt(a: AusstattungStand): string | null {
  const f = faehig(a);
  if (f == null || f.sonne || f.speichert) return null;
  return f.erzeugtOhneSonne ? 'Anlagensteuerung verbinden' : 'Erstes Gerät verbinden';
}

/**
 * Gibt es an dieser Anlage etwas einzuspeisen? Ohne Erzeugung (Wärmepumpe und Wallbox, nur Verbrauch) entfällt der
 * Aufbau-Schritt „Einspeisung angeben“. Unbekannt: ja, wie vorher.
 */
export function speistEin(a: AusstattungStand): boolean {
  const f = faehig(a);
  return f == null || f.erzeugt;
}

/**
 * Woher der eigene Strom kommt, in einem Wort: `sonne` nur, wo Solar die einzige Erzeugung ist (und unbekannt, wie
 * vorher), `erzeugung` mit einem anderen Erzeuger - an einem BHKW kommt er nicht „aus eigener Sonne“ -, `keiner`
 * ohne jede Erzeugung.
 */
export function eigenerStrom(a: AusstattungStand): 'sonne' | 'erzeugung' | 'keiner' {
  const f = faehig(a);
  if (f == null || (f.sonne && !f.erzeugtOhneSonne)) return 'sonne';
  return f.erzeugt ? 'erzeugung' : 'keiner';
}

/**
 * Der Satz unter der Autarkie in der Kachel „Heute“. Ohne eigene Erzeugung sagt er, was die Zahl ist (der Anteil, der
 * nicht aus dem Netz kam) - eine Anlage ohne Erzeuger hat keine „eigene Sonne“ und keine „eigene Erzeugung“.
 */
export function autarkieSatz(a: AusstattungStand): string {
  switch (eigenerStrom(a)) {
    case 'sonne':
      return 'Ihres Stroms kam heute aus eigener Sonne';
    case 'erzeugung':
      return 'Ihres Stroms kam heute aus eigener Erzeugung';
    default:
      return 'Ihres Stroms kam heute nicht aus dem Netz';
  }
}

/** Der Titel der Reihenfolge in der Steuerung; ohne eigene Erzeugung geht es um den Strom überhaupt. */
export function reihenfolgeTitel(a: AusstattungStand): string {
  switch (eigenerStrom(a)) {
    case 'sonne':
      return 'Wer bekommt Sonnenstrom zuerst?';
    case 'erzeugung':
      return 'Wer bekommt den eigenen Strom zuerst?';
    default:
      return 'Wer bekommt Strom zuerst?';
  }
}

/**
 * Die erste Zahl einer Anlagen-Karte im Portfolio: Sonne, wo es Solar gibt (und unbekannt, wie vorher); an einer
 * Erzeugeranlage ohne Sonne die Einspeisung (die Box misst am Netzpunkt, eine BHKW-Leistung kennt die Übersicht
 * nicht); an einer Anlage ohne Erzeugung der Verbrauch.
 */
export function portfolioErsteZahl(a: AusstattungStand): 'sonne' | 'einspeisung' | 'verbrauch' {
  const f = faehig(a);
  if (f == null || f.sonne) return 'sonne';
  return f.erzeugt ? 'einspeisung' : 'verbrauch';
}

/** Hat die Anlage eine ausdrückliche Angabe? Nur dann folgen die Katalog-Kacheln der Ausstattung (AK-5 A). */
export function ausdruecklichAngegeben(a: AusstattungStand): a is NonNullable<AusstattungStand> & {
  arten: AusstattungArtId[];
} {
  return a?.quelle === 'angabe' && a.arten != null;
}
