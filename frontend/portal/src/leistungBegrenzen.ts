/**
 * „Leistung begrenzen“ (Entscheid vom 14.12.2026): was Karte, Blatt, Cockpit und Motorseite sagen. Rein - die Uhr kommt
 * herein, gerendert wird woanders.
 *
 * Drei Aussagen bleiben getrennt: was jemand GESETZT hat (`grenze`), was die Steuerung dazu ANTWORTET (`antwort`) und
 * was der Motor TUT (gemessen). „folgt“ steht erst da, wenn die gemessene Leistung nicht über der Grenze liegt.
 * Ob gerade gesperrt ist, sagt der Server (`sperre`); die Werte liefern dazu nur die Zahl und das „seit“.
 */
import { bitVon, PUNKT, wertVon, type WerteJe } from './anlagensteuerung';
import { NBSP } from './format';
import type { GrenzeVonHand, Leistungsgrenze, LeistungsgrenzeSetzen, LeistungsRegler } from './leistungBegrenzenApi';

const P_INSTALLIERT = 'erzeuger.a.p_installiert_kw';
const P_NB_SEIT = 'erzeuger.nb.n_seit_s';

// ---------------------------------------------------------------------------
// Zahlen, Zeiten, Wörter
// ---------------------------------------------------------------------------

const NF = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const NF1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const runde1 = (v: number) => Math.round(v * 10) / 10;

/** Eine Grenze: „60 kW“, „62,5 kW“. */
export const grenzeKw = (kw: number) => `${NF.format(kw)}${NBSP}kW`;
/** Eine Messung, immer mit einer Stelle: „59,7 kW“. */
export const istText = (kw: number) => `${NF1.format(kw)}${NBSP}kW`;

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function tage(d: Date, now: Date): number {
  const t = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  return Math.round((t(d) - t(now)) / 86_400_000);
}

/** Nach „bis“ und „um“: „17:10 Uhr“, „morgen, 06:00 Uhr“, „16.12., 06:00 Uhr“. */
export function zeitpunkt(zeit: string | Date, now: Date): string {
  const d = new Date(zeit);
  const n = tage(d, now);
  const tag = n === 0 ? '' : n === 1 ? 'morgen, ' : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}., `;
  return `${tag}${hhmm(d)}${NBSP}Uhr`;
}

/** „heute 10:05 Uhr“, „gestern 22:10 Uhr“, „12.12. 10:05 Uhr“. */
export function wann(iso: string, now: Date): string {
  const d = new Date(iso);
  const n = tage(d, now);
  const tag = n === 0 ? 'heute' : n === -1 ? 'gestern' : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`;
  return `${tag} ${hhmm(d)}${NBSP}Uhr`;
}

/** Was begrenzt wird: ein Motor beim Wort genannt, sonst die Anlage. */
export interface Subjekt {
  Der: string;
  der: string;
  den: string;
  er: string;
  Er: string;
  ihn: string;
  /** Das Wort allein, für „Motor aus“, „Motor freigeben“. */
  wort: string;
}

const MOTOR: Subjekt = { Der: 'Der Motor', der: 'der Motor', den: 'den Motor', er: 'er', Er: 'Er', ihn: 'ihn', wort: 'Motor' };
const ANLAGE: Subjekt = { Der: 'Die Anlage', der: 'die Anlage', den: 'die Anlage', er: 'sie', Er: 'Sie', ihn: 'sie', wort: 'Anlage' };

/** Ein einzelner Gasmotor heißt „der Motor“; mehrere Einheiten oder PV sind „die Anlage“. */
export function subjekt(motor: boolean, einheiten: number): Subjekt {
  return motor && einheiten === 1 ? MOTOR : ANLAGE;
}

// ---------------------------------------------------------------------------
// Was gemessen ist
// ---------------------------------------------------------------------------

export interface Messung {
  /** Die Erzeugung der ganzen Steuerung; `null` = nicht gelesen. */
  istKw: number | null;
  /** Die Grenze des Netzbetreibers in kW; `null` = keine oder unbekannt. */
  netzKw: number | null;
  /** Seit wann er begrenzt (ISO). */
  netzSeit: string | null;
  /** `quelle_p`: 0 keine · 1 Netzbetreiber · 2 Direktvermarkter · 3 bis 6 die Steuerung vor Ort. */
  quelle: number | null;
  /** Die wirksame Grenze der Steuerung in kW. */
  wirksamKw: number | null;
  /** Die installierte Leistung: die Skala des Balkens, solange es noch keinen Regler gibt. */
  installiertKw?: number | null;
}

export function messung(je: WerteJe, vollKw: number | null): Messung {
  const ist = bitVon(je, PUNKT.aGueltig, 3) === false ? null : wertVon(je, PUNKT.erzeugung);
  const prozent = bitVon(je, 'erzeuger.nb.n_bits', 0) === false ? null : wertVon(je, PUNKT.nbProzent);
  const basis = wertVon(je, P_INSTALLIERT) ?? vollKw;
  const begrenzt = bitVon(je, 'erzeuger.nb.n_bits', 2) === true || (prozent != null && prozent < 100);
  const seit = wertVon(je, P_NB_SEIT);
  const gelesen = je.get(P_NB_SEIT)?.gemessen_am;
  const grenze = bitVon(je, PUNKT.sBits, 0) === false ? null : wertVon(je, PUNKT.grenze);
  return {
    istKw: ist == null ? null : runde1(Math.max(0, ist / 1000)),
    netzKw: !begrenzt || prozent == null || basis == null ? null : runde1((prozent / 100) * basis),
    netzSeit: seit == null || !gelesen ? null : new Date(Date.parse(gelesen) - seit * 1000).toISOString(),
    quelle: wertVon(je, PUNKT.quelleP),
    wirksamKw: grenze == null ? null : grenze / 1000,
    installiertKw: wertVon(je, P_INSTALLIERT),
  };
}

/** Eine Lesung der Leistung; `am` ist der Zeitpunkt der Messung (ISO). */
export interface Lesung {
  am: string | null;
  kw: number | null;
}

/**
 * „fährt hoch“: seit der Messung davor um mindestens 2 % der vollen Leistung gestiegen. Darunter schwankt ein laufender
 * Motor von selbst; liegen mehr als zwei Minuten dazwischen, sagt der Unterschied nichts über den Moment.
 */
export function steigt(davor: Lesung, jetzt: Lesung, vollKw: number | null): boolean {
  if (davor.kw == null || jetzt.kw == null || !davor.am || !jetzt.am || !vollKw) return false;
  const ms = Date.parse(jetzt.am) - Date.parse(davor.am);
  return ms > 0 && ms <= 120_000 && jetzt.kw - davor.kw >= vollKw * 0.02;
}

// ---------------------------------------------------------------------------
// Die Karte
// ---------------------------------------------------------------------------

export type Lage =
  | 'ohne_grenze' | 'steht' | 'vor_ort' | 'gesendet' | 'von_hand' | 'abgestellt' | 'abgelehnt' | 'ueberstimmt'
  | 'wird_aufgehoben' | 'gesperrt' | 'grenze_wartet' | 'eigene_strenger' | 'not_aus' | 'unbekannt' | 'pausiert'
  | 'box_weg' | 'nicht_freigegeben' | 'mindestlast_fehlt';

export interface Knopf {
  key: 'begrenzen' | 'aendern' | 'aufheben' | 'test' | 'mindestlast';
  text: string;
  art: 'haupt' | 'sek' | 'grau';
}

export interface Schritt {
  key: 'gesendet' | 'steuerung' | 'motor';
  stand: 'fertig' | 'laeuft' | 'wartet';
  titel: string;
  unter: string;
}

export interface Marker {
  art: 'hand' | 'netz';
  kw: number;
  /** 0 bis 100. */
  prozent: number;
  text: string;
}

export interface GrenzeBild {
  lage: Lage;
  /** Oben rechts. */
  marke: { art: 'zeit' | 'hand' | 'netz' | 'notaus'; text: string };
  satz: string;
  unter: string;
  hinweis: { ton: 'netz' | 'warn'; text: string } | null;
  knoepfe: Knopf[];
  schritte: Schritt[];
  /** Unter den Knöpfen. */
  fuss: string | null;
  /** Am Motor. */
  pille: 'folgt' | 'alt' | null;
  balken: { vollKw: number; istProzent: number | null; marker: Marker[] } | null;
  freigabe: string;
  /** Eine Grenze von Hand ist gesetzt und nichts Strengeres geht vor: das Symbol des Motors trägt ihre Farbe. */
  vonHand: boolean;
}

/** Nach so langer Zeit „dauert etwa eine Minute“ nicht mehr: dann sagt die Karte, dass die Leistung darüber liegt. */
const ANLAUF_MS = 10 * 60_000;

const BEGRENZEN: Knopf = { key: 'begrenzen', text: 'Leistung begrenzen', art: 'haupt' };
const BEGRENZEN_GRAU: Knopf = { ...BEGRENZEN, art: 'grau' };

const prozentVon = (kw: number, voll: number) => Math.max(0, Math.min(100, (kw / voll) * 100));

/** Der Balken des Motors mit den Marken der Grenzen; ohne Regler trägt er die installierte Leistung. */
function balken(m: Messung, g: GrenzeVonHand | null, voll: number | null): GrenzeBild['balken'] {
  if (voll == null || voll <= 0) return null;
  const marker: Marker[] = [];
  // Beim Not-Aus sagt es der Satz; eine Marke bei 0 hieße „begrenzt auf 0“.
  if (m.netzKw != null && m.netzKw > 0) {
    marker.push({ art: 'netz', kw: m.netzKw, prozent: prozentVon(m.netzKw, voll), text: `Netz ${grenzeKw(m.netzKw)}` });
  }
  // Eine Grenze, die die Steuerung nicht bestätigt hat, steht noch nicht auf dem Balken.
  if (g && g.antwort !== 'offen' && g.antwort !== 'abgelehnt') {
    marker.push({ art: 'hand', kw: g.wert_kw, prozent: prozentVon(g.wert_kw, voll), text: g.wert_kw === 0 ? 'Aus' : grenzeKw(g.wert_kw) });
  }
  return { vollKw: voll, istProzent: m.istKw == null ? null : prozentVon(m.istKw, voll), marker: marker.sort((a, b) => a.kw - b.kw) };
}

/** „Ihre 60 kW bleiben bis 16:10 Uhr gesetzt. Sie gelten wieder, sobald …“ */
function wartetSatz(g: GrenzeVonHand, s: Subjekt, sobald: string, now: Date): string {
  const bis = g.gilt_bis ? `bis ${zeitpunkt(g.gilt_bis, now)} ` : '';
  return g.wert_kw === 0
    ? `Ihr „${s.wort} aus“ bleibt ${bis}gesetzt. Das gilt wieder, sobald ${sobald}.`
    : `Ihre ${grenzeKw(g.wert_kw)} bleiben ${bis}gesetzt. Sie gelten wieder, sobald ${sobald}.`;
}

function schritte(g: GrenzeVonHand, m: Messung, s: Subjekt): Schritt[] {
  const an = g.antwort === 'angenommen';
  const gerade = m.istKw == null ? 'Leistung gerade nicht bekannt' : `gerade ${istText(m.istKw)}`;
  return [
    g.gesendet_at
      ? { key: 'gesendet', stand: 'fertig', titel: 'Gesendet', unter: `${hhmm(new Date(g.gesetzt_at))}${NBSP}Uhr · ${g.gesetzt_von}` }
      : { key: 'gesendet', stand: 'laeuft', titel: 'Wird gesendet', unter: 'VoltPilot versucht es jede Minute neu' },
    an
      ? { key: 'steuerung', stand: 'fertig', titel: 'Steuerung hat angenommen', unter: g.wert_kw === 0 ? `${s.wort} aus` : `Grenze ${grenzeKw(g.wert_kw)}` }
      : { key: 'steuerung', stand: g.gesendet_at ? 'laeuft' : 'wartet', titel: 'Steuerung hat noch nicht geantwortet', unter: 'meist wenige Sekunden' },
    an
      ? { key: 'motor', stand: 'laeuft', titel: `${s.wort} fährt herunter`, unter: `${gerade}, dauert etwa eine Minute` }
      : { key: 'motor', stand: 'wartet', titel: `${s.wort} noch unverändert`, unter: gerade },
  ];
}

/**
 * Das Bild der Karte. `alter` ist der Datenstand der Werte („vor 5 Sek.“); er steht oben rechts, solange niemand
 * eingreift.
 */
/** Solange eine Grenze gilt: aufheben geht immer, ändern nur ohne Sperre und mit erreichbarer Box. */
export function knoepfeVonHand(lg: Leistungsgrenze, s: Subjekt): Knopf[] {
  if (!lg.grenze) return [];
  if (!lg.moeglich || lg.sperre.gesperrt || !lg.box.erreichbar) return [{ key: 'aufheben', text: 'Grenze aufheben', art: 'sek' }];
  return [
    { key: 'aendern', text: 'Ändern', art: 'sek' },
    { key: 'aufheben', text: lg.grenze.wert_kw === 0 ? `${s.wort} freigeben` : 'Grenze aufheben', art: 'haupt' },
  ];
}

export function grenzeBild(lg: Leistungsgrenze, m: Messung, s: Subjekt, alter: string, now: Date): GrenzeBild {
  const b = bildOhneFarbe(lg, m, s, alter, now);
  return { ...b, vonHand: lg.grenze != null && (b.marke.art === 'hand' || b.lage === 'box_weg') };
}

function bildOhneFarbe(lg: Leistungsgrenze, m: Messung, s: Subjekt, alter: string, now: Date): Omit<GrenzeBild, 'vonHand'> {
  const g = lg.grenze;
  const voll = lg.regler?.voll_kw ?? m.installiertKw ?? null;
  const aus = g?.wert_kw === 0;
  const nurAufheben: Knopf[] = [{ key: 'aufheben', text: 'Grenze aufheben', art: 'sek' }];
  const gesetztVon = g ? `Gesetzt von ${g.gesetzt_von}, ${wann(g.gesetzt_at, now)}` : null;
  const strengste = Math.min(g?.wert_kw ?? Infinity, m.netzKw ?? Infinity);
  const folgt = m.istKw != null && m.istKw <= strengste && strengste !== Infinity;
  const basis = {
    marke: { art: 'zeit' as const, text: alter },
    hinweis: null,
    schritte: [] as Schritt[],
    fuss: gesetztVon,
    pille: folgt ? ('folgt' as const) : null,
    balken: balken(m, g, voll),
    freigabe: lg.freigegeben ? 'Leistungsgrenze freigegeben' : 'Leistungsgrenze noch nicht freigegeben',
  };
  const hand = { art: 'hand' as const, text: 'von Hand' };
  const netz = { art: 'netz' as const, text: 'Netzbetreiber' };
  const aendernSpaeter = { ton: 'netz' as const, text: 'Ändern geht wieder, sobald der Netzbetreiber freigibt.' };

  if (!lg.box.erreichbar && (g || lg.moeglich)) {
    return { ...basis, ...boxWeg(lg, s, now), lage: 'box_weg', pille: 'alt', knoepfe: g ? nurAufheben : [BEGRENZEN_GRAU],
      marke: { art: 'zeit', text: lg.box.zuletzt ? `zuletzt ${hhmm(new Date(lg.box.zuletzt))}` : alter },
      fuss: g ? 'Wirkt erst, wenn die Box wieder verbunden ist.' : null };
  }

  if (lg.sperre.grund === 'not_aus') {
    return { ...basis, lage: 'not_aus', marke: { art: 'notaus', text: 'Not-Aus' },
      satz: `Not-Aus vom Netzbetreiber. ${s.Der} steht.`,
      unter: g ? wartetSatz(g, s, `er ${s.den} freigibt`, now) : `${s.Er} startet wieder, sobald der Netzbetreiber ${s.ihn} freigibt.`,
      hinweis: g ? aendernSpaeter : null, knoepfe: g ? nurAufheben : lg.moeglich ? [BEGRENZEN_GRAU] : [], pille: null };
  }
  if (lg.sperre.grund === 'netzbetreiber') {
    const auf = m.netzKw == null ? '' : ` auf ${grenzeKw(m.netzKw)}`;
    if (!g) {
      return { ...basis, lage: 'gesperrt', marke: netz, satz: `Der Netzbetreiber begrenzt${auf}.`,
        unter: `${m.netzSeit ? `Seit ${zeitpunkt(m.netzSeit, now)}. ` : ''}Solange er begrenzt, geht seine Grenze vor.`,
        hinweis: lg.moeglich ? { ton: 'netz', text: 'Gesperrt. Von Hand drosseln geht wieder, sobald er freigibt.' } : null,
        knoepfe: lg.moeglich ? [BEGRENZEN_GRAU] : [] };
    }
    if (m.netzKw != null && g.wert_kw < m.netzKw) {
      const bis = g.gilt_bis ? `Noch bis ${zeitpunkt(g.gilt_bis, now)}. ` : '';
      return { ...basis, lage: 'eigene_strenger', marke: hand,
        satz: aus ? 'Von Hand abgestellt.' : `Von Hand auf ${grenzeKw(g.wert_kw)} begrenzt.`,
        unter: `${bis}Der Netzbetreiber erlaubt gerade höchstens ${grenzeKw(m.netzKw)}, Ihre Grenze ist strenger.`,
        hinweis: aendernSpaeter, knoepfe: nurAufheben };
    }
    return { ...basis, lage: 'grenze_wartet', marke: netz,
      satz: m.netzKw == null ? 'Gerade gilt der Netzbetreiber.' : `Gerade gilt der Netzbetreiber: ${grenzeKw(m.netzKw)}.`,
      unter: wartetSatz(g, s, 'er mehr zulässt', now), hinweis: aendernSpaeter, knoepfe: nurAufheben };
  }

  if (!g && lg.grund === 'nicht_freigegeben') {
    return { ...basis, ...ohne(m, s), lage: 'nicht_freigegeben',
      hinweis: { ton: 'warn', text: `Vor der ersten Grenze braucht es einmal einen Schalt-Test ${s === MOTOR ? 'am laufenden Motor' : 'an der laufenden Anlage'} und die Freigabe.` },
      knoepfe: [{ key: 'test', text: 'Schalt-Test und Freigabe', art: 'sek' }] };
  }
  if (!g && lg.grund === 'mindestlast_fehlt') {
    return { ...basis, ...ohne(m, s), lage: 'mindestlast_fehlt',
      hinweis: { ton: 'warn', text: 'Vor der ersten Grenze fehlt noch die Mindestlast: die kleinste Leistung, mit der der Motor laufen darf.' },
      knoepfe: [{ key: 'mindestlast', text: 'Mindestlast eintragen', art: 'sek' }] };
  }
  if (lg.sperre.grund === 'unbekannt' || lg.sperre.grund === 'pausiert') {
    const pausiert = lg.sperre.grund === 'pausiert';
    const gesperrt = pausiert ? 'Gesperrt, solange die Steuerung angehalten ist.'
      : `Gesperrt. ${g ? 'Ändern' : 'Begrenzen'} geht wieder, sobald die Steuerung aktuelle Werte meldet.`;
    return { ...basis, lage: lg.sperre.grund, marke: g ? hand : basis.marke,
      satz: pausiert ? 'VoltPilot steuert hier gerade nicht.' : 'Ob der Netzbetreiber gerade begrenzt, ist nicht bekannt.',
      unter: g ? wartetSatz(g, s, pausiert ? 'die Steuerung weiterläuft' : 'die Steuerung sie wieder meldet', now)
        : pausiert ? 'Die Steuerung ist angehalten.' : 'Die Steuerung meldet gerade keine aktuellen Werte.',
      hinweis: lg.moeglich || g ? { ton: 'warn', text: gesperrt } : null,
      knoepfe: g ? nurAufheben : lg.moeglich ? [BEGRENZEN_GRAU] : [], pille: null };
  }

  if (!g) {
    const knoepfe = lg.moeglich ? [BEGRENZEN] : [];
    if (lg.wird_aufgehoben) {
      return { ...basis, lage: 'wird_aufgehoben', satz: 'Grenze wird aufgehoben.',
        unter: 'Die Steuerung meldet sie noch. Das dauert meist wenige Sekunden.', knoepfe, pille: null };
    }
    return { ...basis, ...ohne(m, s), knoepfe, pille: null };
  }

  const knoepfe = knoepfeVonHand(lg, s);
  const bis = g.gilt_bis ? zeitpunkt(g.gilt_bis, now) : null;
  const eigen = { ...basis, marke: hand, knoepfe };
  if (g.antwort === 'abgelehnt') {
    return { ...eigen, lage: 'abgelehnt', satz: `Die Steuerung hat ${aus ? `„${s.wort} aus“` : `die Grenze ${grenzeKw(g.wert_kw)}`} nicht angenommen.`,
      unter: `${s.Der} läuft weiter wie zuvor. VoltPilot sendet die Grenze weiter, bis Sie sie aufheben${bis ? ` oder sie um ${bis} endet` : ''}.`,
      hinweis: { ton: 'warn', text: 'Hält das an, sagen Sie Ihrem Installateur Bescheid.' }, pille: null };
  }
  if (g.antwort === 'ueberstimmt') {
    return { ...eigen, lage: 'ueberstimmt',
      satz: m.wirksamKw == null ? 'Gerade gilt eine strengere Vorgabe vor Ort.' : `Gerade gilt eine strengere Vorgabe vor Ort: ${grenzeKw(runde1(m.wirksamKw))}.`,
      unter: wartetSatz(g, s, 'sie mehr zulässt', now), pille: null };
  }
  const neu = now.getTime() - Date.parse(g.gesetzt_at) < ANLAUF_MS;
  const unterwegs = !folgt && (neu || g.antwort === 'offen') ? schritte(g, m, s) : [];
  // Solange die Schritte laufen, steht der Name schon im ersten; unter den Knöpfen kommt er danach.
  const lauf = { ...eigen, schritte: unterwegs, fuss: unterwegs.length ? null : gesetztVon,
    hinweis: !folgt && !unterwegs.length && m.istKw != null
      ? { ton: 'warn' as const, text: `${s.Der} liegt über der Grenze: gerade ${istText(m.istKw)}.` } : null };
  if (g.antwort === 'offen') {
    return { ...lauf, lage: 'gesendet', satz: aus ? `„${s.wort} aus“ wird gesetzt.` : `Grenze ${grenzeKw(g.wert_kw)} wird gesetzt.`,
      unter: bis ? `Gilt bis ${bis}.` : `Gilt, bis Sie ${aus ? `${s.den} wieder freigeben` : 'sie aufheben'}.` };
  }
  if (aus) {
    return { ...lauf, lage: 'abgestellt', satz: 'Von Hand abgestellt.',
      unter: bis ? `Noch bis ${bis}, dann startet ${s.der} von selbst wieder.` : `Gilt, bis Sie ${s.den} wieder freigeben. VoltPilot erinnert Sie jeden Tag.` };
  }
  return { ...lauf, lage: 'von_hand', satz: `Von Hand auf ${grenzeKw(g.wert_kw)} begrenzt.`,
    unter: bis ? `Noch bis ${bis}, dann wieder ohne Grenze.` : 'Gilt, bis Sie sie aufheben. VoltPilot erinnert Sie jeden Tag.' };
}

/** Niemand hat im Portal begrenzt. Begrenzt die Steuerung aus einem anderen Grund, sagt der Satz das. */
function ohne(m: Messung, s: Subjekt): { lage: Lage; satz: string; unter: string } {
  const auf = m.wirksamKw == null ? '' : ` auf ${grenzeKw(runde1(m.wirksamKw))}`;
  const frei = 'Der Netzbetreiber begrenzt gerade nicht.';
  if (m.quelle === 2) return { lage: 'vor_ort', satz: `Der Direktvermarkter begrenzt${auf}.`, unter: frei };
  if (m.quelle != null && m.quelle >= 3) {
    return { lage: 'vor_ort', satz: `Die Steuerung vor Ort begrenzt${auf}.`, unter: frei };
  }
  if (m.istKw === 0) return { lage: 'steht', satz: `${s.Der} steht.`, unter: `Eine Grenze ist nicht gesetzt. ${frei}` };
  return { lage: 'ohne_grenze', satz: `${s.Der} läuft ohne Grenze.`, unter: frei };
}

function boxWeg(lg: Leistungsgrenze, s: Subjekt, now: Date): Pick<GrenzeBild, 'satz' | 'unter' | 'hinweis'> {
  const g = lg.grenze;
  const satz = `Die VoltPilot-Box ist ${lg.box.zuletzt ? `seit ${zeitpunkt(lg.box.zuletzt, now)} ` : ''}nicht erreichbar.`;
  if (!g) {
    return { satz, unter: `Was ${s.der} gerade macht, sehen wir nicht.`,
      hinweis: { ton: 'warn', text: 'Gesperrt. Die VoltPilot-Box ist nicht erreichbar.' } };
  }
  const was = g.wert_kw === 0 ? `Ihr „${s.wort} aus“ noch gilt` : `Ihre ${grenzeKw(g.wert_kw)} noch gelten`;
  const haelt = g.box_haelt_bis != null && Date.parse(g.box_haelt_bis) > now.getTime();
  if (!haelt) {
    return { satz, hinweis: null,
      unter: `Ohne Verbindung hält sie eine Grenze höchstens 4 Stunden. ${s.Der} läuft jetzt ohne Grenze, bis die Box wieder da ist.` };
  }
  return { satz, hinweis: null,
    unter: `Ob ${was}, sehen wir gerade nicht. Läuft die Box, hält sie die Grenze bis ${zeitpunkt(g.box_haelt_bis!, now)}. Ist sie aus, läuft ${s.der} nach einer Minute ohne Grenze.` };
}

// ---------------------------------------------------------------------------
// Das Blatt „Leistung begrenzen“
// ---------------------------------------------------------------------------

export type DauerWahl = '1h' | '4h' | '6uhr' | 'zeit' | 'offen';
export const DAUERN: { key: DauerWahl; text: string }[] = [
  { key: '1h', text: '1 Std' },
  { key: '4h', text: '4 Std' },
  { key: '6uhr', text: 'Bis 6 Uhr' },
  { key: 'zeit', text: 'Uhrzeit' },
];
const MIN_MS = 15 * 60_000;

/** Ein Schritt des Schiebers: ein Prozent, auf 0,5, 1, 2, 5 … gerundet. */
export function schrittKw(vollKw: number): number {
  const ziel = vollKw / 100;
  const zehner = 10 ** Math.floor(Math.log10(ziel));
  const faktor = [1, 2, 5, 10].find((f) => f * zehner >= ziel * 0.999) ?? 10;
  return Math.max(0.1, runde1(faktor * zehner));
}

/** Ein gewählter Wert auf das, was geht: zwischen 0 und der Mindestlast gibt es nichts. */
export function einrasten(kw: number, r: LeistungsRegler): number {
  if (kw >= r.voll_kw) return r.voll_kw;
  if (kw >= r.unten_kw) return runde1(kw);
  return r.aus_erlaubt && kw < r.unten_kw / 2 ? 0 : runde1(r.unten_kw);
}

/** Minus und Plus; über die Lücke unter der Mindestlast springt es auf „aus“ und zurück. */
export function tippen(kw: number, richtung: -1 | 1, r: LeistungsRegler): number {
  const schritt = schrittKw(r.voll_kw);
  if (richtung < 0) return kw - schritt >= r.unten_kw - 0.05 ? runde1(kw - schritt) : kw > r.unten_kw ? runde1(r.unten_kw) : r.aus_erlaubt ? 0 : runde1(r.unten_kw);
  return kw < r.unten_kw ? runde1(r.unten_kw) : Math.min(r.voll_kw, runde1(kw + schritt));
}

export function stufen(r: LeistungsRegler): { text: string; kw: number }[] {
  const aus = r.aus_erlaubt ? [{ text: 'Aus', kw: 0 }] : [];
  return [...aus, ...[25, 50, 75, 100].map((p) => ({ text: `${p}${NBSP}%`, kw: runde1((p / 100) * r.voll_kw) }))
    .filter((x) => x.kw >= r.unten_kw)];
}

/** Womit das Blatt aufgeht: die laufende Grenze, sonst drei Viertel. */
export function vorwahl(lg: Leistungsgrenze): number {
  const r = lg.regler!;
  return einrasten(lg.grenze?.wert_kw ?? r.voll_kw * 0.75, r);
}

/** Das gewählte Ende; `null` = bis jemand sie aufhebt, `undefined` = keine gültige Uhrzeit (oder zu bald). */
export function ende(dauer: DauerWahl, uhrzeit: string, now: Date): Date | null | undefined {
  if (dauer === 'offen') return null;
  if (dauer === '1h') return new Date(now.getTime() + 3_600_000);
  if (dauer === '4h') return new Date(now.getTime() + 4 * 3_600_000);
  const m = /^(\d{1,2}):(\d{2})$/.exec(dauer === '6uhr' ? '06:00' : uhrzeit);
  if (!m) return undefined;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(m[1]), Number(m[2]));
  if (d <= now) return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, d.getHours(), d.getMinutes());
  return dauer === 'zeit' && d.getTime() - now.getTime() < MIN_MS ? undefined : d;
}

export interface BlattBild {
  gross: string;
  klein: string;
  passiert: { icon: 'down' | 'up' | 'gauge' | 'clock' | 'shield' | 'flame'; text: string }[];
  knopf: string;
  /** 0 kW: erst das Blatt „Motor abstellen?“. */
  abstellen: boolean;
  /** Ab 100 %: es wird keine Grenze gesetzt, eine laufende aufgehoben. */
  ohneGrenze: boolean;
}

export function blattBild(kw: number, bis: Date | null | undefined, istKw: number | null, r: LeistungsRegler, s: Subjekt, now: Date): BlattBild {
  const ohneGrenze = kw >= r.voll_kw;
  const abstellen = kw === 0;
  const zeit = bis ? zeitpunkt(bis, now) : null;
  const passiert: BlattBild['passiert'] = [];
  if (ohneGrenze) {
    passiert.push({ icon: 'up', text: `Keine Grenze: ${s.Der} läuft, wie es die Steuerung vor Ort vorgibt.` });
  } else if (abstellen) {
    passiert.push({ icon: 'down', text: `${s.Der} fährt herunter und stellt ab, bis ${zeit ?? `Sie ${s.ihn} wieder freigeben`}.` });
  } else {
    const faehrt = istKw != null && istKw > kw;
    passiert.push({ icon: faehrt ? 'down' : 'gauge', text: faehrt
      ? `${s.Der} fährt in etwa einer Minute von ${NF1.format(istKw)} auf ${grenzeKw(kw)} herunter.`
      : `${s.Der} läuft weiter wie jetzt und geht nicht über ${grenzeKw(kw)}.` });
    passiert.push({ icon: 'clock', text: zeit
      ? `Die Grenze gilt bis ${zeit}${faehrt ? `, danach läuft ${s.er} wieder ohne` : ''}.`
      : 'Die Grenze gilt, bis Sie sie aufheben.' });
  }
  if (!ohneGrenze) {
    passiert.push({ icon: 'shield', text: 'Begrenzt der Netzbetreiber, geht er vor. Ihre Grenze wartet so lange.' });
    if (r.motor) passiert.push({ icon: 'flame', text: 'Den Gasspeicher misst VoltPilot hier nicht. Behalten Sie den Füllstand im Blick.' });
  }
  return {
    gross: grenzeKw(kw),
    klein: ohneGrenze ? 'ohne Grenze' : abstellen ? `${s.wort} aus` : `${Math.round((kw / r.voll_kw) * 100)}${NBSP}% von ${grenzeKw(r.voll_kw)}`,
    passiert,
    knopf: ohneGrenze ? 'Ohne Grenze laufen' : abstellen ? 'Weiter' : `Auf ${grenzeKw(kw)} begrenzen`,
    abstellen,
    ohneGrenze,
  };
}

/** Was das Absenden schickt; feste Dauern als Dauer, damit die Uhr des Servers zählt. */
export function anfrage(kw: number, dauer: DauerWahl, bis: Date | null | undefined): LeistungsgrenzeSetzen {
  if (dauer === 'offen') return { wert_kw: kw, ohne_ende: true };
  if (dauer === '1h' || dauer === '4h') return { wert_kw: kw, dauer_min: dauer === '1h' ? 60 : 240 };
  return { wert_kw: kw, endet_at: bis!.toISOString() };
}

/** Der Satz im offenen Blatt, wenn inzwischen gesperrt ist; `null` = frei. */
export function blattGesperrt(lg: Leistungsgrenze): string | null {
  if (!lg.box.erreichbar) return 'Die VoltPilot-Box ist nicht erreichbar. Setzen geht erst wieder, wenn sie verbunden ist.';
  switch (lg.sperre.grund) {
    case 'netzbetreiber': return 'Der Netzbetreiber begrenzt gerade. Setzen geht erst wieder, wenn er freigibt.';
    case 'not_aus': return 'Not-Aus vom Netzbetreiber. Setzen geht erst wieder, wenn er freigibt.';
    case 'pausiert': return 'VoltPilot steuert diese Anlage gerade nicht. Setzen geht erst wieder, wenn die Steuerung läuft.';
    case 'unbekannt': return 'Ob der Netzbetreiber gerade begrenzt, ist nicht bekannt. Setzen geht erst wieder, wenn die Steuerung aktuelle Werte meldet.';
    default: return null;
  }
}

/** Das Blatt „Motor abstellen?“. */
export function abstellenBild(bis: Date | null, istKw: number | null, s: Subjekt, now: Date) {
  const zeit = bis ? zeitpunkt(bis, now) : null;
  return {
    titel: `${s.wort} abstellen?`,
    bis: zeit ? `bis ${zeit}` : `bis Sie ${s.ihn} wieder freigeben`,
    warnung: {
      fett: `${s.Der} startet von selbst wieder.`,
      text: `${zeit ? `Um ${zeit}` : `Sobald Sie ${s.ihn} freigeben`} oder früher, wenn die VoltPilot-Box ausfällt. Für Arbeiten ${s === MOTOR ? 'am Motor' : 'an der Anlage'} schalten Sie ${s.ihn} vor Ort ab und sichern ${s.ihn}.`,
    },
    passiert: [
      { icon: 'down', text: `${s.Der} fährt${istKw ? ` von ${istText(istKw)}` : ''} herunter und stellt ab.` },
      ...(s === MOTOR ? [{ icon: 'flame', text: 'Das Gas bleibt im Speicher. Den Füllstand misst VoltPilot hier nicht: Behalten Sie ihn im Blick.' }] : []),
      { icon: 'history', text: 'Im Verlauf steht, wer abgestellt hat und wann.' },
    ],
    knopf: `${s.wort} abstellen`,
  };
}
