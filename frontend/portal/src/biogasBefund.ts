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

const TAG = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Europe/Berlin' });

/** Der Beginn: heute die Uhrzeit, sonst „23.12., 11:40“, aus einem anderen Jahr „23.12.2026, 11:40“. */
export function beginnText(seit: string, jetzt: Date): string {
  const d = new Date(seit);
  const [tag, heute] = [TAG.format(d), TAG.format(jetzt)];
  if (tag === heute) return UHR.format(d);
  const jahr = String(d.getFullYear());
  return `${tag.endsWith(jahr) && heute.endsWith(jahr) ? tag.slice(0, -jahr.length) : tag}, ${UHR.format(d)}`;
}

/** „seit 11:40“ am selben Tag, sonst „seit dem 23.12., 11:40“. */
const seitWorte = (seit: string, jetzt: Date) => {
  const t = beginnText(seit, jetzt);
  return `${t.includes(',') ? 'seit dem' : 'seit'} ${t}`;
};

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
  antrieb_gestoert: 9,
  behaelter_zu_warm: 10,
  behaelter_zu_kalt: 11,
  antrieb_steht_lang: 12,
  behaelter_fast_voll: 13,
};

const GRUND_WORT: Record<string, string> = { h2s: 'Schwefelwasserstoff', methan: 'Methan', sauerstoff: 'Sauerstoff' };

function dauerText(min: number): string {
  if (min >= 2 * 1440) return `${Math.round(min / 1440)} Tagen`;
  if (min < 60) return `${min} Minuten`;
  const h = Math.round(min / 30) / 2;
  return `${fmtNum(h, '', 1).trim()} ${h === 1 ? 'Stunde' : 'Stunden'}`;
}

/** Der Name, wenn der Befund keinen trägt: nach der Art des Befunds, nicht nach dem Feld, das zufällig gesetzt ist. */
function fallbackName(b: BiogasBefund): string {
  if (b.art === 'antrieb_gestoert' || b.art === 'antrieb_steht_lang') return b.einheitNr != null ? `Antrieb ${b.einheitNr}` : 'Ein Antrieb';
  if (b.art === 'behaelter_zu_warm' || b.art === 'behaelter_zu_kalt' || b.art === 'behaelter_fast_voll') {
    return b.einheitNr != null ? `Behälter ${b.einheitNr}` : 'Ein Behälter';
  }
  return 'Ein Motor';
}

export function biogasBefundZeile(befunde: readonly BiogasBefund[] | null | undefined, jetzt = new Date()): BiogasBefundZeile | null {
  const b = befunde && [...befunde].sort((x, y) => VORRANG[x.art] - VORRANG[y.art])[0];
  if (!b) return null;
  const seit = `S${seitWorte(b.seit, jetzt).slice(1)} Uhr.`;
  const link = { text: 'Meldung ansehen', hash: '#/meldungen' };
  const name = b.einheitName ?? fallbackName(b);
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
    case 'behaelter_zu_warm':
    case 'behaelter_zu_kalt': {
      const warm = b.art === 'behaelter_zu_warm';
      const teile = [
        b.temperaturC == null ? null : `Jetzt ${fmtNum(b.temperaturC, '°C', 1)}`,
        b.ueblichVonC == null || b.ueblichBisC == null ? null : `${b.temperaturC == null ? 'Üblich' : 'üblich'} ${fmtNum(b.ueblichVonC, '', 1).trim()} bis ${fmtNum(b.ueblichBisC, '°C', 1)}`,
      ].filter(Boolean);
      return { marke: { text: `${name} ist ${warm ? 'zu warm' : 'zu kalt'}`, art: 'warn' }, satz: `${seit}${teile.length ? ` ${teile.join(', ')}.` : ''}`, link };
    }
    case 'antrieb_gestoert':
      return { marke: { text: `${name} meldet eine Störung`, art: 'warn' }, satz: seit, link };
    case 'antrieb_steht_lang': {
      const dauer = b.dauerMin == null ? '' : ` Steht seit ${dauerText(b.dauerMin)}.`;
      return { marke: { text: `${name} steht länger als sonst`, art: 'warn' }, satz: `${seit}${dauer}`, link };
    }
    case 'behaelter_fast_voll': {
      const pct = b.fuellstandPct == null ? '' : ` Füllstand ${fmtNum(b.fuellstandPct, '%', 0)}.`;
      const voll = b.vollInMin == null ? '' : ` Voll in etwa ${dauerText(b.vollInMin)}.`;
      return { marke: { text: `${name} ist fast voll`, art: 'warn' }, satz: `${seit}${pct}${voll}`, link };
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
export function biogasStatus(befunde: readonly BiogasBefund[] | null | undefined, jetzt = new Date()): BiogasStatus | null {
  const b = befunde && [...befunde].sort((x, y) => VORRANG[x.art] - VORRANG[y.art])[0];
  const z = biogasBefundZeile(b ? [b] : null, jetzt);
  if (!b || !z) return null;
  const uhr = seitWorte(b.seit, jetzt);
  const name = b.einheitName ?? 'Ein Motor';
  const text =
    b.art === 'motor_steht' ? `${name} steht ${uhr}.`
    : b.art === 'motor_steht_ohne_grund' ? `${name} steht ${uhr} ohne erkannten Grund.`
    : `${z.marke.text} ${uhr}.`;
  return { wort: z.marke.art === 'danger' ? 'Dringend' : 'Hinweis', text, hash: z.link.hash };
}
