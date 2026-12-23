/**
 * Die Meldekette einer Überwachung in Kundenwörtern (Meldungen verlässlich): wer als Vertretung gefragt wird, wenn eine
 * dringende Meldung nach der Frist niemand als gesehen markiert hat - rein, ohne Netz. Nur die Lazy-Seite
 * `pages/MeldungenPage.tsx` und `components/MeldekettePlan.tsx` importieren dieses Modul.
 */
import type { UeberwachungsRegel } from './meldungenApi';

/** Die Vorgabe, wenn die API noch keine Frist nennt (`ueberwachung.vertretung_nach_s`). */
export const VERTRETUNG_VORGABE_S = 1800;

/** Die wählbaren Fristen; die API erlaubt 5 Minuten bis 24 Stunden. */
export const VERTRETUNG_FRISTEN: { wert: number; label: string }[] = [
  { wert: 300, label: '5 Minuten' },
  { wert: 900, label: '15 Minuten' },
  { wert: 1800, label: '30 Minuten' },
  { wert: 3600, label: '1 Stunde' },
  { wert: 7200, label: '2 Stunden' },
  { wert: 14400, label: '4 Stunden' },
  { wert: 86400, label: '24 Stunden' },
];

/** Wer als Vertretung wählbar ist: die Rollen, die die API kennt, in Kundenwörtern. */
export const VERTRETUNG_ROLLEN: { wert: string; label: string }[] = [
  { wert: 'kundenadministrator', label: 'Kundenadministratoren' },
  { wert: 'energiemanager', label: 'Energiemanager' },
  { wert: 'bearbeiter', label: 'Bearbeiter am Standort' },
];

export function fristText(nachS: number): string {
  const f = VERTRETUNG_FRISTEN.find((x) => x.wert === nachS);
  if (f) return f.label;
  return nachS % 3600 === 0 ? `${nachS / 3600} Stunden` : `${Math.round(nachS / 60)} Minuten`;
}

/**
 * Der Satz zur Vertretung: „Nach 30 Minuten ohne ‚Gesehen‘ an Energiemanager“ oder „Keine Vertretung“. Eine Person
 * als Vertretung (die API kann sie) heißt bei ihrem Anzeigenamen.
 */
export function vertretungSatz(r: Pick<UeberwachungsRegel, 'vertretung' | 'vertretungNachS'>): string {
  const liste = r.vertretung ?? [];
  if (liste.length === 0) return 'Keine Vertretung';
  const namen = liste.map((e) =>
    e.person ? (e.name ?? 'eine Person') : (VERTRETUNG_ROLLEN.find((x) => x.wert === e.rolle)?.label ?? e.rolle ?? ''),
  );
  const an = namen.length === 1 ? namen[0] : `${namen.slice(0, -1).join(', ')} und ${namen[namen.length - 1]}`;
  return `Nach ${fristText(r.vertretungNachS ?? VERTRETUNG_VORGABE_S)} ohne „Gesehen“ an ${an}`;
}

/** Die Rolle der ersten Vertretung (für die Auswahl); `''` ohne Rolle. */
export function vertretungRolle(r: Pick<UeberwachungsRegel, 'vertretung'>): string {
  return (r.vertretung ?? []).find((e) => e.rolle)?.rolle ?? '';
}
