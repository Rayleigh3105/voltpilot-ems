/**
 * Die Wörter der Befund-Zeile in der Kachel „Motoren“ (VOE-293, Teil bhkw-befunde). Rein - das Urteil bildet der
 * Server (`BiogasBefundDienst`), hier wird es nur gesagt. Der wichtigste Befund geht vor: Motor steht, dann
 * Gasspeicher läuft voll, Sammelstörung, Gasspeicher fast leer. Die Wörter versprechen keine Sicherheitsfunktion.
 */
import { fmtNum } from './format';
import type { BiogasBefund } from './biogasBefundApi';

export interface BiogasBefundZeile {
  marke: { text: string; art: 'warn' | 'danger' };
  /** „Seit 11:40 Uhr. Bisher fehlen etwa 133 kWh Strom.“ */
  satz: string;
  /** „Meldung ansehen“ führt in die Meldungen. */
  link: { text: string; hash: string };
}

const UHR = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

const VORRANG: Record<BiogasBefund['art'], number> = {
  motor_steht: 0,
  motor_steht_ohne_grund: 1,
  gasspeicher_voll: 2,
  sammelstoerung: 3,
  gasspeicher_fast_leer: 4,
};

function dauerText(min: number): string {
  if (min < 60) return `${min} Minuten`;
  const h = Math.round(min / 30) / 2;
  return `${fmtNum(h, '', 1).trim()} ${h === 1 ? 'Stunde' : 'Stunden'}`;
}

export function biogasBefundZeile(befunde: readonly BiogasBefund[] | null | undefined): BiogasBefundZeile | null {
  const b = befunde && [...befunde].sort((x, y) => VORRANG[x.art] - VORRANG[y.art])[0];
  if (!b) return null;
  const seit = `Seit ${UHR.format(new Date(b.seit))} Uhr.`;
  const link = { text: 'Meldung ansehen', hash: '#/meldungen' };
  const name = b.einheitName ?? 'Ein Motor';
  switch (b.art) {
    case 'motor_steht': {
      const verlust = b.verlustKwh == null ? '' : ` Bisher fehlen etwa ${fmtNum(b.verlustKwh, 'kWh', 0)} Strom.`;
      return { marke: { text: `${name} steht, obwohl Gas da ist`, art: 'danger' }, satz: `${seit}${verlust}`, link };
    }
    case 'motor_steht_ohne_grund':
      return { marke: { text: `${name} steht ohne erkannten Grund`, art: 'warn' }, satz: `${seit} Es liegt kein Gasspeicher-Signal vor.`, link };
    case 'gasspeicher_voll': {
      const pct = b.fuellstandPct == null ? '' : ` bei ${fmtNum(b.fuellstandPct, '%', 0)}`;
      const voll = b.vollInMin == null ? '' : ` Voll in etwa ${dauerText(b.vollInMin)}.`;
      return { marke: { text: `Gasspeicher läuft voll${pct}`, art: b.motorSteht ? 'danger' : 'warn' }, satz: `${seit}${voll}${b.motorSteht ? ' Ein Motor steht.' : ''}`, link };
    }
    case 'gasspeicher_fast_leer':
      return { marke: { text: 'Gasspeicher fast leer', art: 'warn' }, satz: seit, link };
    default:
      return { marke: { text: 'Sammelstörung der Anlage', art: 'warn' }, satz: seit, link };
  }
}
