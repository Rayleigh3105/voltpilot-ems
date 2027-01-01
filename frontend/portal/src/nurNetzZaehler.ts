/**
 * Erzeuger, an denen nur der Zähler am Netzanschluss misst: die EINE Regel, wann eine Karte die Einspeisung statt der
 * Erzeugung zeigt, und die Tagesreihe dazu. Übersicht „Meine Anlagen“ (`kundenUebersicht.ts`) und die Anlagen-Karten
 * von Unternehmen und Standort (`anlageEnergie.ts`) lesen beide hier.
 */
import type { History, OverviewSite } from './api';
import type { AusstattungAbgeleitet } from './ausstattung';
import type { AusstattungStand } from './ausstattungFlaechen';

export type AusstattungKarte = NonNullable<AusstattungStand> & { abgeleitet?: readonly AusstattungAbgeleitet[] };

/** Die Viertelstunde des Tages (0..95) in der Zeit des Browsers; `null` bei unlesbarem Zeitstempel. */
export function viertelstunde(iso: string): number | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.getHours() * 4 + Math.floor(d.getMinutes() / 15);
}

function zahl(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Erzeugt die Anlage, ohne dass irgendwo die Erzeugung gemessen wird (nur der Zähler am Netz)? Dann ist die
 * Einspeisung das Einzige, was ihre Karte zeigen kann. Sie ist nicht die Erzeugung: der Eigenverbrauch fehlt darin.
 *
 * Der Beleg `messung` für Solar zählt mit: fällt ein Wechselrichter einen ganzen Tag aus, bleibt die Karte, wie sie
 * ist, statt die Messgröße zu wechseln. Unbekannte Ausstattung: wie vorher. Ohne Historie entscheiden die Werte der
 * Übersicht allein.
 */
export function ohneErzeugungsMesswert(s: OverviewSite, a: AusstattungKarte | null, h: History | null): boolean {
  if (!a?.faehigkeiten?.erzeugt) return false;
  if (a.abgeleitet?.some((x) => x.art === 'solar' && x.belege.includes('messung'))) return false;
  return (
    zahl(s.live?.pvKw) == null &&
    zahl(s.energyToday?.pvKwh) == null &&
    (h?.buckets.every((b) => zahl(b.pvKwh) == null) ?? true)
  );
}

/** Die Einspeisung eines Tages: kW je Viertelstunde (`null` = Lücke) und die Energie in kWh. */
export interface EinspeisungTag {
  reihe: (number | null)[];
  kwh: number;
}

/** `null`, wenn der ganze Tag keinen Netzwert trägt; eine gemessene 0 ist ein Wert. */
export function einspeisungTag(h: History): EinspeisungTag | null {
  const reihe: (number | null)[] = Array(96).fill(null);
  const faktor = 60 / (h.bucketMinutes || 15);
  let summe: number | null = null;
  for (const b of h.buckets) {
    const i = viertelstunde(b.start);
    const kwh = zahl(b.gridExportKwh);
    if (i == null || i < 0 || i > 95 || kwh == null) continue;
    reihe[i] = kwh * faktor;
    summe = (summe ?? 0) + kwh;
  }
  return summe == null ? null : { reihe, kwh: summe };
}
