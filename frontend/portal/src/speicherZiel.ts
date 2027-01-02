/**
 * Das Speicher-Ziel „Ladestand bis Uhrzeit“ im Wort des Kunden (reine Ableitungen).
 * Ladestand und Erreichbarkeit rechnet nur der Server; hier wird nichts nachgerechnet.
 */
import type { Intervention, SteuerungVorschau, ZielBand, ZielGrund } from './api';

export const ZIEL_ART = 'speicher_ziel';
export const ZIEL_STUFE_PCT = 5;
const RASTER_MS = 30 * 60_000;
// Der Server verlangt 30 Minuten Vorlauf; die Reserve deckt die Zeit bis zum Absenden.
const FRUEHESTENS_MS = 35 * 60_000;
const SPAETESTENS_MS = 24 * 3_600_000;
const STANDARD_UHR = 17;
const STANDARD_SOC_PCT = 80;

const ZEIT = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const PCT = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const EUR = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const pct = (v: number) => `${PCT.format(v)}\u00a0%`;

/** „17:00“ oder „morgen 07:30“. */
export function zielUhr(ms: number, nowMs: number): string {
  const morgen = new Date(ms).toDateString() !== new Date(nowMs).toDateString();
  return `${morgen ? 'morgen ' : ''}${ZEIT.format(ms)}`;
}

export function zielZeitGrenzen(nowMs: number): { min: number; max: number } {
  return {
    min: Math.ceil((nowMs + FRUEHESTENS_MS) / RASTER_MS) * RASTER_MS,
    max: Math.floor((nowMs + SPAETESTENS_MS) / RASTER_MS) * RASTER_MS,
  };
}

/** 17:00 heute oder morgen, wenn bis dahin mindestens zwei Stunden bleiben; sonst in sechs Stunden. */
export function zielZeitStandard(nowMs: number): number {
  const { min, max } = zielZeitGrenzen(nowMs);
  for (const tage of [0, 1]) {
    const d = new Date(nowMs);
    d.setDate(d.getDate() + tage);
    d.setHours(STANDARD_UHR, 0, 0, 0);
    const ms = d.getTime();
    if (ms - nowMs >= 2 * 3_600_000 && ms <= max) return ms;
  }
  return Math.min(max, Math.max(min, Math.ceil((nowMs + 6 * 3_600_000) / RASTER_MS) * RASTER_MS));
}

export function zielZeitSchritt(ms: number, richtung: 1 | -1, nowMs: number): number {
  const { min, max } = zielZeitGrenzen(nowMs);
  return Math.min(max, Math.max(min, ms + richtung * RASTER_MS));
}

export function zielSocStandard(band: ZielBand): number {
  return Math.min(band.maxSocPct, Math.max(band.minSocPct, STANDARD_SOC_PCT));
}

export function zielSocSchritt(soc: number, richtung: 1 | -1, band: ZielBand): number {
  return Math.min(band.maxSocPct, Math.max(band.minSocPct, soc + richtung * ZIEL_STUFE_PCT));
}

const GRUND: Record<ZielGrund, string> = {
  nur_sonnenstrom: 'Ihr Speicher lädt nur mit Sonnenstrom, und bis dahin reicht die Sonne nicht.',
  grenze_14a: '§\u00a014a begrenzt den Bezug aus dem Netz.',
  lastspitze: 'Mehr Netzstrom würde Ihre Grenze für Lastspitzen oder Hochlastzeiten überschreiten.',
  leistung: 'Dafür reicht die Zeit nicht: der Speicher lädt nicht schneller.',
};

export function zielGrundSatz(grund: string | null | undefined): string | null {
  return grund != null && grund in GRUND ? GRUND[grund as ZielGrund] : null;
}

const erreicht = (ziel: number, erreichbar: number) => erreichbar >= ziel - 0.5;

export const LADEZEIT_FOLGT = 'Die Ladezeit folgt mit den Preisen für morgen.';
/** Nur Sonnenstrom: die Ladezeit hängt an keinem Preis, der Plan rechnet nur die Sonne bis zu seinem Ende. */
const SONNE_OFFEN = 'Ihr Speicher lädt nur mit Sonnenstrom, und die Sonne von morgen ist noch nicht mitgerechnet.';
const SLOT_MS = 15 * 60_000;

/** Endet der Plan vor der Uhrzeit, kennt er die Preise bis dahin nicht. */
const planEndetVorher = (slots: { time: string }[], endsMs: number) =>
  slots.length > 0 && Date.parse(slots[slots.length - 1].time) + SLOT_MS < endsMs;

/** Liegt das Ziel nicht über dem Stand von jetzt, lädt es nichts: es hält nur mindestens diesen Stand. */
const schonErreicht = (socPct: number, socJetzt: number | null | undefined) => socJetzt != null && socPct <= socJetzt;

export function zielKnopf(socPct: number, endsMs: number, nowMs: number, socJetzt: number | null | undefined): string {
  const uhr = zielUhr(endsMs, nowMs);
  return schonErreicht(socPct, socJetzt)
    ? `Bis ${uhr} mindestens ${pct(socPct)} halten`
    : `Bis ${uhr} auf ${pct(socPct)} laden`;
}

export interface ZielLauf {
  socPct: number;
  endsMs: number;
  /** `offen`: der nächste Fahrplan steht noch aus. */
  stand: 'offen' | 'im_plan' | 'knapp';
  erreichbarSocPct: number | null;
  grund: string | null;
  /** Der Plan endet vor der Uhrzeit und unter dem Ziel; er lädt den Rest mit den nächsten Preisen. */
  ladezeitFolgt: boolean;
  nurSonne: boolean;
}

export function laufendesZiel(
  interventions: Intervention[] | null | undefined,
  nowMs: number,
): ZielLauf | null {
  const iv = (interventions ?? []).find((x) => x.kind === ZIEL_ART && Date.parse(x.endsAt) > nowMs);
  if (!iv?.ziel) return null;
  const { socPct, erreichbarSocPct, begrenztDurch } = iv.ziel;
  const stand = erreichbarSocPct == null ? 'offen' : erreicht(socPct, erreichbarSocPct) ? 'im_plan' : 'knapp';
  const folgt = iv.ziel.ladezeitFolgt === true;
  const nurSonne = stand === 'knapp' && begrenztDurch === 'nur_sonnenstrom';
  return {
    socPct,
    endsMs: Date.parse(iv.endsAt),
    stand,
    erreichbarSocPct,
    grund: nurSonne && folgt ? SONNE_OFFEN : stand === 'knapp' ? zielGrundSatz(begrenztDurch) : null,
    ladezeitFolgt: folgt && !nurSonne,
    nurSonne,
  };
}

/** „80 % bis 17:00“. */
export function zielKurz(l: ZielLauf, nowMs: number): string {
  return `${pct(l.socPct)} bis ${zielUhr(l.endsMs, nowMs)}`;
}

export function zielStandWort(l: ZielLauf): string {
  if (l.stand === 'offen') return 'wird geplant';
  if (l.stand === 'im_plan') return 'im Plan';
  return `etwa ${pct(l.erreichbarSocPct ?? 0)}`;
}

export function zielSatz(l: ZielLauf, nowMs: number): string {
  const kopf = `Ihr Ziel: ${zielKurz(l, nowMs)}`;
  const folgt = l.ladezeitFolgt ? ` ${LADEZEIT_FOLGT}` : '';
  if (l.stand !== 'knapp') return `${kopf}, ${zielStandWort(l)}.${folgt}`;
  return `${kopf}, erreichbar sind ${zielStandWort(l)}.${l.grund ? ` ${l.grund}` : ''}${folgt}`;
}

export interface ZielFolge {
  /** Der Hinweis „nicht erreichbar“ mit Zahl und Grund; `null`, wenn das Ziel erreichbar ist. */
  hinweis: string | null;
  satz: string;
  knopf: string;
}

/** Was vor dem Absenden unter der Auswahl steht - nur aus der Vorschau des Servers. */
export function zielFolge(
  v: SteuerungVorschau,
  socPct: number,
  endsMs: number,
  nowMs: number,
  socJetzt?: number | null,
): ZielFolge | null {
  const z = v.speicherZiel;
  if (!z || z.reachableSocPct == null) return null;
  const uhr = zielUhr(endsMs, nowMs);
  const ganz = erreicht(socPct, z.reachableSocPct);
  const drueber = schonErreicht(socPct, socJetzt);
  const endetVorher = planEndetVorher(z.slots, endsMs);
  const nurSonne = z.limitedBy === 'nur_sonnenstrom';
  // Steht der Plan an seinem Ende schon beim Ziel, kommt keine Ladezeit mehr.
  const offen = endetVorher && !erreicht(socPct, z.slots[z.slots.length - 1].socPct ?? 0);
  const ladezeitFolgt = offen && !nurSonne && !drueber;
  const satz: string[] = [];
  if (drueber) {
    satz.push(`Um ${uhr} hat der Speicher mindestens ${pct(socPct)}.`, 'Extra laden muss er dafür nicht.');
  } else if (ganz) {
    satz.push(`Um ${uhr} hat der Speicher ${pct(socPct)}.`);
    if (ladezeitFolgt) {
      // Ladezeit und Betrag fehlen beide: der eine Satz unten nennt sie.
    } else if (z.chargeFrom && z.chargeTo) {
      const von = Date.parse(z.chargeFrom);
      const tag = new Date(von).toDateString() === new Date(nowMs).toDateString() ? 'heute ' : '';
      satz.push(`Er lädt zur günstigsten Zeit, ${tag}${zielUhr(von, nowMs)} bis ${ZEIT.format(Date.parse(z.chargeTo))}.`);
    } else {
      satz.push('Extra laden muss er dafür nicht.');
    }
  } else {
    satz.push('Bis dahin hält er, was er hat. Das Haus nimmt so lange Netzstrom.');
  }
  // Ohne die Preise bis zur Uhrzeit wäre ein Betrag nur der halbe Aufpreis.
  if (endetVorher) {
    satz.push(`${ladezeitFolgt ? 'Ladezeit und Kosten' : 'Die Kosten'} folgen mit den Preisen für morgen.`);
  } else {
    // Unter 2 Cent nennt der Server keinen Betrag, wohl aber beide Rechnungen.
    const d = v.deltaEur ?? (v.basisEur != null && v.varianteEur != null ? 0 : null);
    if (d != null) {
      if (d <= -0.005) satz.push(`Das kostet rund ${EUR.format(-d)}\u00a0€ mehr als Smart.`);
      else if (d >= 0.005) satz.push(`Das bringt rund ${EUR.format(d)}\u00a0€ mehr als Smart.`);
      else satz.push('Das kostet etwa so viel wie Smart.');
    }
  }
  satz.push(ganz ? 'Danach wieder Smart. Schutzgrenzen gelten weiter.' : 'Danach wieder Smart.');
  const grund = nurSonne && offen ? SONNE_OFFEN : zielGrundSatz(z.limitedBy);
  return {
    hinweis: ganz ? null : `Bis ${uhr} sind etwa ${pct(z.reachableSocPct)} möglich.${grund ? ` ${grund}` : ''}`,
    satz: satz.join(' '),
    knopf: ganz || drueber ? zielKnopf(socPct, endsMs, nowMs, socJetzt) : 'So weit wie möglich laden',
  };
}
