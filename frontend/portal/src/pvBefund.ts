/**
 * Die Wörter der Befund-Zeile in der Kachel „Solaranlage" (VOE-280, Teil pv-befunde). Rein - das Urteil bildet der
 * Server (`PvBefundDienst`), hier wird es nur gesagt. „Liefert nichts" geht vor „unter der Erwartung".
 */
import { fmtNum } from './format';
import { geraetSeiteHash } from './nav';
import type { PvBefund } from './pvBefundApi';

export interface BefundZeile {
  marke: { text: string; art: 'warn' };
  /**
   * „Seit 11:40 Uhr. Heute 35 kWh weniger als erwartet."; begann der Ausfall vor heute: „Seit gestern, 14:00 Uhr.
   * Bisher 19 kWh weniger als erwartet."
   */
  satz: string;
  /** „Gerät ansehen" führt auf die Geräteseite der Box; ohne eindeutige Box auf die Anlage. */
  link: { text: string; hash: string };
}

const ZONE = 'Europe/Berlin';
const UHR = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: ZONE });
const TAG = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'numeric', timeZone: ZONE });
/** Der Berliner Kalendertag als `2026-06-21`; so vergleicht er sich als Text. */
const KALENDERTAG = new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE });

function vortag(kalendertag: string): string {
  const [y, m, d] = kalendertag.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** „11:40 Uhr" am selben Tag, „gestern, 14:00 Uhr", sonst „dem 6.11., 14:00 Uhr", in einem anderen Jahr mit Jahr. */
function beginn(seit: Date, tagSeit: string, heute: string): string {
  const uhr = `${UHR.format(seit)} Uhr`;
  if (tagSeit >= heute) return uhr;
  if (tagSeit === vortag(heute)) return `gestern, ${uhr}`;
  return `dem ${TAG.format(seit)}${tagSeit.slice(0, 4) === heute.slice(0, 4) ? '' : tagSeit.slice(0, 4)}, ${uhr}`;
}

/**
 * Bei „liefert nichts" ist `verlustKwh` der Verlust seit Beginn über alle Tage (`PvBefundDienst`): „Heute" heißt er
 * nur, solange der Ausfall heute begann.
 */
export function befundZeile(siteId: string, befunde: readonly PvBefund[] | null | undefined, jetzt: Date): BefundZeile | null {
  const b = befunde?.find((x) => x.art === 'liefert_nichts') ?? befunde?.[0];
  if (!b) return null;
  const nichts = b.art === 'liefert_nichts';
  const seit = new Date(b.seit);
  const tagSeit = KALENDERTAG.format(seit);
  const heute = KALENDERTAG.format(jetzt);
  const seitText = nichts ? `Seit ${beginn(seit, tagSeit, heute)}.` : `Seit dem ${TAG.format(seit)}`;
  const wort = !nichts ? 'Zuletzt' : tagSeit < heute ? 'Bisher' : 'Heute';
  const verlust = b.verlustKwh == null ? '' : ` ${wort} ${fmtNum(b.verlustKwh, 'kWh', b.verlustKwh < 10 ? 1 : 0)} weniger als erwartet.`;
  return {
    marke: { text: nichts ? `${b.einheitName} liefert nichts` : `${b.einheitName} liegt unter der Erwartung`, art: 'warn' },
    satz: `${seitText}${verlust}`,
    link: { text: 'Gerät ansehen', hash: b.geraet ? geraetSeiteHash(siteId, b.geraet.boxRef) : `#/anlage/${siteId}` },
  };
}
