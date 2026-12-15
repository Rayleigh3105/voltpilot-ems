/**
 * Von wann sind die Zahlen, die das Cockpit als „jetzt“ zeigt? (Konzept `vp-live-trotz-nachlieferung`, E2 = A.)
 *
 * „Live“ steht nur neben Werten, die höchstens {@link LIVE_MS} alt sind - nie neben der Uhr des Browsers. Sind die
 * gespeicherten Werte älter, weil sie noch unterwegs sind oder unsere Datenbank steht, springt das ein, was die Box im
 * Herzschlag meldet (`lage.jetzt`): er überholt alles, was noch in der Schlange steht. Trägt er eine Zahl nicht, bleibt
 * ihr letzter Wert mit seiner Uhrzeit stehen.
 */
import type { LageJetzt } from './api';
import type { LageBild } from './lage';
import { lageSpricht } from './lage';

/** So alt darf ein gezeigter Wert höchstens sein, damit „Live“ daneben steht. */
export const LIVE_MS = 60_000;

/** Der Moment, den das Cockpit als „jetzt“ zeigt. */
export interface LiveMoment {
  live: boolean;
  /** Messzeit der gezeigten Werte. */
  ts: string;
  /** Gesetzt, wenn die Werte aus dem Herzschlag kommen statt aus der Datenbank. */
  herzschlag: LageJetzt | null;
  /** Messzeit der gespeicherten Werte: der Stand jeder Zahl, die der Herzschlag nicht trägt. */
  gespeichert: string | null;
}

/** Ein Zeitstempel aus der Zukunft (verstellte Uhr) gilt als frisch, wie überall im Portal. */
function frisch(ts: string | null | undefined, now: Date): boolean {
  const ms = ts ? Date.parse(ts) : NaN;
  return Number.isFinite(ms) && now.getTime() - ms <= LIVE_MS;
}

function traegtWerte(j: LageJetzt): boolean {
  return [j.pvKw, j.loadKw, j.gridKw, j.battKw].some((w) => w != null);
}

/**
 * @param gespeichert Messzeit des letzten gespeicherten Werts
 * @returns `null`, solange es keinen Wert gibt
 */
export function liveMoment(
  gespeichert: string | null | undefined,
  bild: LageBild | null | undefined,
  now: Date,
): LiveMoment | null {
  const stand = gespeichert ?? null;
  // Ohne Verbindung kommt nichts mehr nach: auch ein Wert von vor zehn Sekunden ist dann „Stand …“, nicht „Live“.
  const verbunden = bild?.art !== 'keine_verbindung';
  if (verbunden && frisch(stand, now)) return { live: true, ts: stand!, herzschlag: null, gespeichert: stand };
  const j = bild?.lage?.jetzt ?? null;
  // Auch ohne Verbindung bleibt das letzte Bild aus dem Herzschlag das jüngste - dann mit seinem „Stand“.
  if (j && traegtWerte(j) && (stand == null || Date.parse(j.ts) > Date.parse(stand))) {
    return { live: verbunden && frisch(j.ts, now), ts: j.ts, herzschlag: j, gespeichert: stand };
  }
  return stand == null ? null : { live: false, ts: stand, herzschlag: null, gespeichert: stand };
}

/**
 * Was das Bild der Anlagensteuerung vom Rest der Seite wissen muss, wenn es alt ist.
 *
 * @param boxLiest die Box meldet selbst, dass die Steuerung ihr gerade antwortet
 */
export function erzeugerNachschub(
  bild: LageBild | null | undefined,
  boxLiest: boolean,
  moment: LiveMoment | null,
): { grund: 'unterwegs' | 'offen' | null; jetzt: LageJetzt | null; ohneVerbindung: boolean } {
  const unterwegs =
    bild?.art === 'holt_auf' || bild?.art === 'stoerung_voltpilot' || (!lageSpricht(bild) && boxLiest);
  return {
    grund: unterwegs ? 'unterwegs' : lageSpricht(bild) ? 'offen' : null,
    jetzt: moment?.live ? moment.herzschlag : null,
    ohneVerbindung: bild?.art === 'keine_verbindung',
  };
}
