/**
 * Die Wörter der Befund-Zeile in der Kachel „Solaranlage" (VOE-280, Teil pv-befunde). Rein - das Urteil bildet der
 * Server (`PvBefundDienst`), hier wird es nur gesagt. „Liefert nichts" geht vor „unter der Erwartung".
 */
import { fmtNum } from './format';
import { geraetSeiteHash } from './nav';
import type { PvBefund } from './pvBefundApi';

export interface BefundZeile {
  marke: { text: string; art: 'warn' };
  /** „Seit 11:40 Uhr. Heute 35 kWh weniger als erwartet." */
  satz: string;
  /** „Gerät ansehen" führt auf die Geräteseite der Box; ohne eindeutige Box auf die Anlage. */
  link: { text: string; hash: string };
}

const UHR = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const TAG = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Berlin' });

export function befundZeile(siteId: string, befunde: readonly PvBefund[] | null | undefined): BefundZeile | null {
  const b = befunde?.find((x) => x.art === 'liefert_nichts') ?? befunde?.[0];
  if (!b) return null;
  const nichts = b.art === 'liefert_nichts';
  const seit = new Date(b.seit);
  const seitText = nichts ? `Seit ${UHR.format(seit)} Uhr.` : `Seit dem ${TAG.format(seit)}`;
  const verlust = b.verlustKwh == null ? '' : ` ${nichts ? 'Heute' : 'Zuletzt'} ${fmtNum(b.verlustKwh, 'kWh', b.verlustKwh < 10 ? 1 : 0)} weniger als erwartet.`;
  return {
    marke: { text: nichts ? `${b.einheitName} liefert nichts` : `${b.einheitName} liegt unter der Erwartung`, art: 'warn' },
    satz: `${seitText}${verlust}`,
    link: { text: 'Gerät ansehen', hash: b.geraet ? geraetSeiteHash(siteId, b.geraet.boxRef) : `#/anlage/${siteId}` },
  };
}
