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
  ueberdruck: 1,
  unterdruck: 2,
  motor_steht_ohne_grund: 3,
  gasspeicher_voll: 4,
  gasqualitaet: 5,
  sammelstoerung: 6,
  fackel: 7,
  gasspeicher_fast_leer: 8,
};

const GRUND_WORT: Record<string, string> = { h2s: 'Schwefelwasserstoff', methan: 'Methan', sauerstoff: 'Sauerstoff' };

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
    case 'ueberdruck':
    case 'unterdruck': {
      const druck = b.druckMbar == null ? '' : ` Druck im Gasspeicher ${fmtNum(b.druckMbar, 'mbar', 0)}.`;
      const wort = b.art === 'ueberdruck' ? 'Überdruck' : 'Unterdruck';
      return { marke: { text: `Anlage meldet ${wort}`, art: 'danger' }, satz: `${seit}${druck}`, link };
    }
    case 'fackel': {
      const h = b.fackelStunden == null ? '' : ` Zählerstand ${fmtNum(b.fackelStunden, 'Fackelstunden', 1)}.`;
      return { marke: { text: 'Fackel brennt', art: 'warn' }, satz: `${seit}${h}`, link };
    }
    case 'gasqualitaet': {
      const werte = (b.gruende ?? '').split(',').map((g) => GRUND_WORT[g]).filter(Boolean);
      return { marke: { text: 'Gas nicht in Ordnung', art: 'warn' }, satz: `${seit}${werte.length ? ` Außerhalb: ${werte.join(', ')}.` : ''}`, link };
    }
    default:
      return { marke: { text: 'Sammelstörung der Anlage', art: 'warn' }, satz: seit, link };
  }
}

export interface BiogasStatus {
  /** „Dringend“ für den Befund, bei dem Strom fehlt oder der Druck die Anlage betrifft, sonst „Hinweis“. */
  wort: 'Dringend' | 'Hinweis';
  /** „Motor 1 steht seit 12:58.“ - der eine Satz der Statuskarte im Cockpit. */
  text: string;
  hash: string;
}

/** Der wichtigste offene Befund als Zeile der Statuskarte; ohne Befund `null` (dann bleibt es bei „Alles in Ordnung“). */
export function biogasStatus(befunde: readonly BiogasBefund[] | null | undefined): BiogasStatus | null {
  const b = befunde && [...befunde].sort((x, y) => VORRANG[x.art] - VORRANG[y.art])[0];
  const z = biogasBefundZeile(b ? [b] : null);
  if (!b || !z) return null;
  const uhr = `seit ${UHR.format(new Date(b.seit))}`;
  const name = b.einheitName ?? 'Ein Motor';
  const text =
    b.art === 'motor_steht' ? `${name} steht ${uhr}.`
    : b.art === 'motor_steht_ohne_grund' ? `${name} steht ${uhr} ohne erkannten Grund.`
    : `${z.marke.text} ${uhr}.`;
  return { wort: z.marke.art === 'danger' ? 'Dringend' : 'Hinweis', text, hash: z.link.hash };
}
