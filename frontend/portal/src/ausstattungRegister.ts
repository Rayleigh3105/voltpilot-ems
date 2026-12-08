import { ausstattungArt, pruefeAusstattung, type AnlageAusstattung, type AusstattungArtId } from './ausstattung';
import { ausstattungApi } from './ausstattungApi';

/**
 * „Aus dem Register holen“ füllt die Angabe (Konzept Anlagenarten P6, Vertrag `anlage-ausstattung-v1.md` §8).
 *
 * Die Art einer Register-Einheit bildet nur der Server ab (Feld `art` der Vorschau aus dem Energieträger); hier
 * wird sie nur in die Angabe der Anlage übernommen - über dieselbe Route wie jede Angabe (`PUT …/ausstattung`).
 */

/**
 * Die neue Angabe nach einer Übernahme aus dem Register: die bisherige Angabe - ohne eine, die wirksame Ausstattung,
 * damit eine aus Stammdaten abgeleitete Art nicht verloren geht (Vertrag §5: Stammdaten ergänzen eine Angabe nicht) -
 * vereinigt mit den Arten der übernommenen Einheiten, normalisiert. „Nur Verbrauch“ fällt weg, weil eine Einheit aus
 * dem Register etwas erzeugt oder speichert. `null` = nichts zu schreiben: keine Einheit mit Art, oder die Angabe
 * bliebe gleich.
 */
export function angabeMitRegister(
  aktuell: Pick<AnlageAusstattung, 'arten' | 'angabe'> | null,
  registerArten: readonly (AusstattungArtId | null | undefined)[],
): AusstattungArtId[] | null {
  const neu = registerArten.filter((a): a is AusstattungArtId => a != null);
  if (neu.length === 0) return null;
  const bisher = aktuell?.angabe?.arten ?? null;
  const basis = (bisher ?? aktuell?.arten ?? []).filter((id) => !ausstattungArt(id).allein);
  const pruefung = pruefeAusstattung([...basis, ...neu]);
  if (!pruefung.gueltig) return null;
  const gleich = bisher != null && bisher.length === pruefung.normal.length && bisher.every((a, i) => a === pruefung.normal[i]);
  return gleich ? null : pruefung.normal;
}

/**
 * Schreibt die Arten übernommener Register-Einheiten in die Angabe der Anlage und gibt die neue Ausstattung zurück.
 * Ohne Art in der Übernahme oder bei gleicher Angabe wird nichts geschrieben. Ist die Ausstattung nicht lesbar, wird
 * ebenfalls nichts geschrieben (sonst ginge eine abgeleitete Art verloren) - dann `null`. Ein Fehler beim Schreiben
 * geht an den Aufrufer.
 */
export async function angabeAusRegister(
  siteId: string,
  einheiten: readonly { art?: AusstattungArtId | null }[],
): Promise<AnlageAusstattung | null> {
  const arten = einheiten.map((e) => e.art ?? null);
  if (!arten.some((a) => a != null)) return null;
  const aktuell = await ausstattungApi.ausstattung(siteId).catch(() => null);
  if (aktuell == null) return null;
  const neu = angabeMitRegister(aktuell, arten);
  return neu == null ? aktuell : ausstattungApi.angeben(siteId, neu);
}
