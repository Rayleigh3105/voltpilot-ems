import { request } from './api';
import type { MeldungsTextEingabe } from './meldungsText';

/**
 * Der Zugang zum Meldungs-Center (Alerting Scheibe 1) - bewusst sein EIGENES, winziges Modul.
 *
 * Die Glocke im Kopf (`shell/GlockeButton.tsx`) und die Zustands-Anzeige (`shell/AppShell.tsx`)
 * liegen im EINSTIEGS-Bündel (sie sind auf jeder Ebene sichtbar, nicht hinter einem Klick); alles
 * Weitere des Meldungs-Centers (Sätze, Sortierung, Wörter, die Seite selbst) gehört dagegen in das
 * Lazy-Stück `pages/MeldungenPage.tsx` (`meldungen.ts`) - zwei Module, damit der Einstieg nicht
 * das ganze Center mitträgt (`test/bundle-smoke.sh`, Grenze 256 kB gz).
 *
 * Die Aufrufe zum Anlegen einer Überwachung (`werte`, `anlegen`, `probelauf`, …) stehen bewusst
 * NICHT hier, sondern in `ueberwachungApi.ts`: dieses Modul hier ist entry-gebündelt
 * (`AnlagenPage.tsx`, `GlockeButton.tsx`), jedes neue Byte hier kostet also jeden Besuch mit.
 * `ueberwachungApi.ts` brauchen nur die Lazy-Stücke Meldungs-Center (`+ Überwachung`) und
 * Steuerung (Umwandeln einer Regel) - der Bündel-Wächter (`test/bundle-smoke.sh`) hält das fest.
 */
export type Schwere = 'hinweis' | 'warnung' | 'dringend';
export type MeldungZustand = 'aktiv' | 'gesehen' | 'erledigt';

export interface Meldung {
  id: string;
  kennzeichen: string;
  wertart: string;
  schwere: Schwere;
  anlageId: string | null;
  anlageName: string | null;
  standortId: string | null;
  ausgeloestAm: string;
  zustand: MeldungZustand;
  wiederNormalAm: string | null;
  gesehenVon: string | null;
  gesehenAm: string | null;
  erledigtAm: string | null;
  /** Derselbe rohe Bezug wie am Alarm (Alerting Scheibe 5, §6.4 Nr. 7), z. B. `"kennzahl:<uuid>"`. */
  bezugKennung: string | null;
  /**
   * Die Eingabe des Meldungstexts (Kunden-Alarmierung P1) - dieselbe, aus der Mail und Push entstehen; gerendert mit
   * `meldungsText.ts`. `null` nur bei einer Antwort ohne das Feld (ältere API).
   */
  text?: MeldungsTextEingabe | null;
  /** Die Regel der Meldung (Kunden-Alarmierung P3) - „Stumm“ an der Karte schaltet sie stumm. */
  ueberwachungId?: string | null;
}

/**
 * Eine Regel im Reiter "Überwachungen" (§6.8) - auch die Antwort von `ueberwachungAnlegen` und
 * `scharfSchalten` (§6.8 Scheibe 2, Nachbesserung 3/3).
 *
 * `probelaufBis` ist `null`, sobald die Regel scharf ist (eine ab-Werk-Regel kennt nie einen
 * Probelauf, eine eigene endet damit nach 30 Tagen oder per Tipper auf "jetzt scharf schalten").
 * `bezugJson` ist derselbe rohe Bezug wie im Anfragekörper (§6.3) - eine Fläche braucht ihn, um
 * "schon überwacht" an einem KONKRETEN Wertverweis zu erkennen: bei der Familie `geraet.messwert`
 * identifiziert die Wertart allein keinen Wert, erst Wertart+Bezug (Komponente+Kanal).
 */
export interface UeberwachungsRegel {
  id: string;
  name: string | null;
  wertart: string;
  schwere: Schwere;
  herkunft: string;
  aktiv: boolean;
  probelaufBis: string | null;
  bezugJson: string | null;
  /** Kunden-Alarmierung P3 (nur in der Liste `regeln()` und nach Ändern/Schalten): Standort der Regel. */
  standortId?: string | null;
  /** Die gespeicherte Bedingung (roh, Form je Bedingungsart) - für Wartezeit und „Ändern“. */
  bedingung?: Record<string, unknown> | null;
  /** Die Empfänger, Personen mit Anzeigenamen (`name` ist `null` bei einer Rolle oder ohne Namen). */
  empfaenger?: { person: string | null; rolle: string | null; name: string | null }[] | null;
  /** Die Fassung der Regel; jede Änderung zählt hoch. */
  fassung?: number | null;
  /** Wer die dringende Meldung bekommt, wenn niemand sie sah (leer: niemand). */
  vertretung?: { person: string | null; rolle: string | null; name: string | null }[] | null;
  /** Nach wie vielen Sekunden ohne „Gesehen“ die Vertretung gefragt wird (300 bis 86400). */
  vertretungNachS?: number | null;
  /** Nur in `regeln()`: warum diese Regel nie melden kann (ihre Prüfung läuft nicht), sonst `null`. */
  nichtVerfuegbar?: string | null;
  /** Nur in `regeln()` für Zähler und Ziele ab Werk: das Ereignis in Alltagsworten und wessen es ist. */
  ereignisName?: string | null;
  dingName?: string | null;
}

/**
 * `regeln()` bleibt bewusst hier (Scheibe 1, entry-gebündelt): die Glocke prüft nichts darüber,
 * aber die Liste braucht derselbe `request`-Zugang. "Jetzt scharf schalten" ist dagegen NEU
 * (Scheibe 2, Nachbesserung 3/3) und steht deshalb bewusst NICHT hier, sondern in
 * `ueberwachungApi.ts` (dieselbe Begründung wie `werte`/`anlegen`/`probelauf` dort: jedes neue
 * Byte hier kostet jeden Besuch mit, auch ohne "Überwachungen" je zu öffnen).
 */
/**
 * Was als offene Meldung zählt (Kunden-Alarmierung P4, B9: eine Aussage) - an der Glocke, in der Übersicht und am
 * Cockpit dieselbe Regel: nicht erledigt und kein Hinweis (Hinweise sind leise, KA-4 B). Die Zahl an der Glocke zählt
 * davon die ungesehenen (`GET /meldungen/zahl`, `UeberwachungRepository#ungeseheneZahl`), Übersicht und Cockpit alle
 * offenen - beide lesen dieselben Meldungen.
 */
export function zaehltAlsOffen(m: Pick<Meldung, 'zustand' | 'schwere'>): boolean {
  return m.zustand !== 'erledigt' && m.schwere !== 'hinweis';
}

export const meldungenApi = {
  jetzt: () => request<{ meldungen: Meldung[] }>('/api/v1/meldungen?status=jetzt').then((r) => r.meldungen),
  verlauf: () => request<{ meldungen: Meldung[] }>('/api/v1/meldungen?status=verlauf').then((r) => r.meldungen),
  zahl: () => request<{ ungesehen: number; dringend: boolean }>('/api/v1/meldungen/zahl'),
  gesehen: (id: string) => request<Meldung>(`/api/v1/meldungen/${encodeURIComponent(id)}/gesehen`, { method: 'POST' }),
  regeln: () =>
    request<{ ueberwachungen: UeberwachungsRegel[] }>('/api/v1/meldungen/regeln').then((r) => r.ueberwachungen),
};
