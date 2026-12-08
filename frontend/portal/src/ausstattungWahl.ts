import {
  AUSSTATTUNG_ARTEN,
  ausstattungArt,
  ausstattungFaehigkeiten,
  BEFUND_BELEGE,
  wirksameAusstattung,
  type AnlageAusstattung,
  type AusstattungArt,
  type AusstattungArtId,
  type AusstattungGrund,
  type AusstattungKatalogWeg,
} from './ausstattung';

/**
 * „Was gehört zu Ihrer Anlage?“ - die reine Hälfte der Auswahl (Konzept vp-portal-anlagenarten-konzept, P3 im
 * Assistenten Schritt 3, P5 unter Anlage › Einstellungen; AK-1 A, AK-2 A vom 08.12.2026). Kein React, kein Abruf.
 *
 * Die Liste, ihre Wörter und die Prüfung kommen aus `ausstattung.ts` (Vertrag `anlage-ausstattung-v1`). Hier steht nur,
 * wie die Fläche sie zeigt: drei Gruppen nach der Rolle, „Nur Verbrauch“ allein darunter, die Vorwahl, der Wert der
 * Zeile in den Einstellungen und die Folgen einer Änderung (was im Portal erscheint, was verschwindet).
 *
 * Nichts ist vorgewählt, was niemand gesagt oder gemessen hat: die Vorwahl ist der Entwurf, sonst die gespeicherte
 * Angabe, sonst was die vorhandenen Daten belegen (die Route leitet ab, nicht das Portal).
 */

/** Die Frage selbst - im Assistenten (Schritt 3) und als Titel des Blatts unter Anlage › Einstellungen. */
export const AUSSTATTUNG_FRAGE = 'Was gehört zu Ihrer Anlage?';

/** Die Rollen, die eine eigene Gruppe bekommen - `keine` (nur Verbrauch) steht allein darunter. */
export type WahlRolle = 'erzeugt' | 'speichert' | 'verbraucht_steuerbar';

export interface WahlGruppe {
  rolle: WahlRolle;
  titel: string;
  arten: AusstattungArt[];
}

/**
 * Die Gruppen in der Reihenfolge der Liste. Im Modus „nur messen“ heißt die dritte nur „Verbraucht Strom“: „steuer“
 * steht auf der Wortliste `STEUER_GELD_WOERTER` (`anlegeNurMessen.ts`).
 */
export function wahlGruppen(nurMessen = false): WahlGruppe[] {
  const titel: Record<WahlRolle, string> = {
    erzeugt: 'Erzeugt Strom',
    speichert: 'Speichert Strom',
    verbraucht_steuerbar: nurMessen ? 'Verbraucht Strom' : 'Verbraucht Strom – lässt sich steuern',
  };
  return (Object.keys(titel) as WahlRolle[]).map((rolle) => ({
    rolle,
    titel: titel[rolle],
    arten: AUSSTATTUNG_ARTEN.filter((a) => a.rolle === rolle),
  }));
}

/** Die Arten, die allein stehen (heute nur „Nur Verbrauch“) - als eigener Knopf unter den Gruppen. */
export const ALLEIN_ARTEN: readonly AusstattungArt[] = AUSSTATTUNG_ARTEN.filter((a) => a.allein);

/** Was der Knopf einer allein stehenden Art sagt: „Nichts davon“ heißt hier, es wird nur verbraucht. */
export function alleinText(art: AusstattungArt): string {
  return art.id === 'nur_verbrauch' ? 'Nichts davon – hier wird nur verbraucht' : art.wort;
}

/** Eine Auswahl in der Reihenfolge der Liste, jede Art einmal. */
export function normal(arten: Iterable<AusstattungArtId>): AusstattungArtId[] {
  const menge = new Set(arten);
  return AUSSTATTUNG_ARTEN.filter((a) => menge.has(a.id)).map((a) => a.id);
}

/**
 * Eine Art an- oder abwählen. Eine Art mit `allein` nimmt jede andere weg, jede andere nimmt die mit `allein`
 * weg - so entsteht die Ablehnung `nicht_allein` (§2) gar nicht erst.
 */
export function schalteArt(auswahl: readonly AusstattungArtId[], id: AusstattungArtId): AusstattungArtId[] {
  if (auswahl.includes(id)) return auswahl.filter((a) => a !== id);
  if (ausstattungArt(id).allein) return [id];
  return normal([...auswahl.filter((a) => !ausstattungArt(a).allein), id]);
}

/** Der Satz zu einem Grund der Prüfung (§2) - am Feld, wie der Server ihn mit 400 meinte. */
export function grundSatz(grund: AusstattungGrund): string {
  switch (grund) {
    case 'leer':
      return 'Bitte wählen Sie, was zu Ihrer Anlage gehört – oder „Nichts davon“, wenn hier nur verbraucht wird.';
    case 'nicht_allein':
      return '„Nur Verbrauch“ steht allein. Wählen Sie es ab oder die anderen.';
    case 'unbekannt':
      return 'Diese Auswahl kennt VoltPilot nicht. Bitte laden Sie die Seite neu.';
  }
}

/** Der Grund einer Ablehnung der Route (400 mit `grund`, Vertrag §7) - `null` für jede andere Antwort. */
export function ausstattungGrundAus(body: unknown): AusstattungGrund | null {
  if (!body || typeof body !== 'object') return null;
  const g = (body as { grund?: unknown }).grund;
  return g === 'leer' || g === 'unbekannt' || g === 'nicht_allein' ? g : null;
}

/**
 * Die Vorwahl der Auswahl: der Entwurf (was der Kunde eben gewählt hat), sonst die gespeicherte Angabe, sonst was die
 * vorhandenen Daten belegen (`quelle: abgeleitet`, z. B. kWp aus dem Register). Ohne alles: nichts - keine Vorgabe.
 */
export function vorwahl(entwurf: readonly AusstattungArtId[] | null, stand: AnlageAusstattung | null): AusstattungArtId[] {
  if (entwurf) return normal(entwurf);
  if (stand?.angabe) return normal(stand.angabe.arten);
  if (stand?.quelle === 'abgeleitet' && stand.arten) return normal(stand.arten);
  return [];
}

/** Die Wörter einer Menge von Arten: „Solar · Batteriespeicher · Wallbox“. */
export function artenText(arten: readonly AusstattungArtId[]): string {
  return normal(arten).map((id) => ausstattungArt(id).wort).join(' · ');
}

/** Wert und Zusatz der Zeile „Ausstattung“ unter Anlage › Einstellungen. Unbekannt ist keine Null. */
export function ausstattungZeile(stand: AnlageAusstattung | null): { wert: string; sub: string | null } {
  if (!stand || !stand.arten) return { wert: 'Noch nicht angegeben', sub: null };
  const wert = artenText(stand.arten);
  if (stand.quelle === 'abgeleitet') return { wert, sub: 'Aus Ihren Geräten und Anlagen-Daten übernommen' };
  return { wert, sub: null };
}

/** Der Satz nach dem Speichern unter der Zeile (aus der Antwort der Route, nicht aus der Vorschau). */
export function ausstattungFolgeText(stand: AnlageAusstattung): string {
  if (!stand.arten) return 'Angabe zurückgenommen. Die Ausstattung ist wieder unbekannt.';
  if (stand.quelle === 'abgeleitet') return `Angabe zurückgenommen. Es gilt wieder, was Ihre Geräte und Anlagen-Daten zeigen: ${artenText(stand.arten)}.`;
  return `Gespeichert: ${artenText(stand.arten)}.`;
}

/** Die Wege des Gerätekatalogs mit dem Wort ihrer Kachel (Vertrag §1, `katalog`). */
export const KATALOG_WORT: Record<AusstattungKatalogWeg, string> = {
  wechselrichter_speicher: 'Wechselrichter und Speicher',
  anlagensteuerung: 'Anlagensteuerung',
  stromzaehler: 'Stromzähler',
  wallbox: 'Wallbox',
  waermepumpe: 'Wärmepumpe',
  heizstab: 'Heizstab',
};

/** Was das Portal aus einer Menge von Arten zeigt - je Merkmal ein Satzteil, in fester Reihenfolge. */
function merkmale(arten: readonly AusstattungArtId[]): string[] {
  const f = ausstattungFaehigkeiten(arten);
  if (!f) return [];
  const m: string[] = [];
  if (f.sonne) m.push('Sonnenprognose');
  if (f.prognosen.includes('verbrauch')) m.push('Verbrauchsprognose');
  if (f.speichert) m.push('Fahrplan für den Speicher');
  const wege = new Set(arten.flatMap((id) => ausstattungArt(id).katalog));
  for (const weg of Object.keys(KATALOG_WORT) as AusstattungKatalogWeg[]) {
    if (wege.has(weg)) m.push(`„${KATALOG_WORT[weg]}“ unter „Gerät hinzufügen“`);
  }
  return m;
}

/** Die Folgen einer Änderung der Ausstattung für das Portal (P5: „was erscheint, was verschwindet“). */
export interface AusstattungFolgen {
  /** Die wirksame Ausstattung nach der Änderung - `null` = danach unbekannt. */
  nachher: AusstattungArtId[] | null;
  /** Ist die Ausstattung heute unbekannt, gibt es keinen Vergleich - dann nennt `zeigt`, wonach sich das Portal richtet. */
  vorherBekannt: boolean;
  zeigt: string[];
  erscheint: string[];
  verschwindet: string[];
  /** Arten, die bleiben, obwohl sie nicht gewählt sind: der Befund hat Vorrang (§5). */
  bleibt: { art: AusstattungArtId; grund: string }[];
  /** Erzeuger, für die VoltPilot heute keine Prognose rechnet (AK-2 A: ehrlich ohne Prognose). */
  ohnePrognose: AusstattungArtId[];
}

const BEFUND_GRUND: Record<string, string> = {
  messung: 'Ihre Box misst es',
  registerbild: 'die Anlagensteuerung meldet es',
  geraet: 'ein Gerät der Anlage gehört dazu',
};

/**
 * Was eine noch nicht gespeicherte Angabe (`null` = zurücknehmen) im Portal ändert, gemessen an dem, was die Route
 * gerade als wirksam liefert. Die Vorschau rechnet §5 mit `wirksameAusstattung`; nach dem Speichern gilt die Antwort.
 */
export function ausstattungFolgen(stand: AnlageAusstattung | null, angabe: readonly AusstattungArtId[] | null): AusstattungFolgen {
  const abgeleitet = stand?.abgeleitet ?? [];
  const nachher = wirksameAusstattung(angabe ? normal(angabe) : null, abgeleitet).arten;
  const vorherM = merkmale(stand?.arten ?? []);
  const nachherM = merkmale(nachher ?? []);
  const bleibt = angabe
    ? abgeleitet
        .filter((a) => !angabe.includes(a.art) && (nachher ?? []).includes(a.art))
        .map((a) => {
          const beleg = a.belege.find((b) => BEFUND_BELEGE.includes(b)) ?? 'messung';
          return { art: a.art, grund: BEFUND_GRUND[beleg] };
        })
    : [];
  return {
    nachher,
    vorherBekannt: stand?.arten != null,
    zeigt: nachherM,
    erscheint: nachherM.filter((m) => !vorherM.includes(m)),
    verschwindet: vorherM.filter((m) => !nachherM.includes(m)),
    bleibt,
    ohnePrognose: (nachher ?? []).filter((id) => {
      const a = ausstattungArt(id);
      return a.rolle === 'erzeugt' && a.prognose === 'keine';
    }),
  };
}
