/**
 * Phasenschutz am Hausanschluss: die Sätze, die das Portal aus
 * `GET /sites/{id}/phase-protection` ableitet (Vertrag
 * `docs/contracts/status-phase-protection.md`). Alle Listen sind L1, L2, L3 in A;
 * ein fehlender Wert ist unbekannt und nie 0.
 */
import { ONLINE_WINDOW_MS } from './api';
import { ladeZustand, type ChargeConnector, type ChargePoint, type SiteCharging } from './ladepunkte';

export type Phasen = (number | null)[];

export interface PhasenschutzStatus {
  state: 'aus' | 'aktiv' | 'wird_geprueft' | 'nur_summe' | 'wallbox_ohne_phasenwerte' | 'klemme_verkehrt';
  fuseA?: number | null;
  reversedPhases?: number[] | null;
  gridA?: Phasen | null;
  houseA?: Phasen | null;
  carA?: Phasen | null;
  freeA?: Phasen | null;
  stage?: 'gemessen' | 'haelt' | 'zieht_zusammen' | 'sicherheitswert' | null;
  limitingPhase?: number | null;
  assignments?: { key: string; phases: number[] }[] | null;
}

export interface PhasenschutzBox {
  deviceId: string;
  reportedAt: string;
  status: PhasenschutzStatus;
}

export interface Phasenschutz {
  peak30d: { days: number; importA: Phasen };
  boxes: PhasenschutzBox[];
}

/** Was vom Lade-Rahmen über den Schutz gespeichert ist. */
export interface PhasenschutzEinstellung {
  phaseProtection?: boolean;
  mainFuseA?: number | null;
}

export const NUR_SUMME_SATZ = 'Ihr Zähler misst nur die Summe. Einzelne Phasen schützt VoltPilot nicht.';

export const BOX_ZU_ALT_SATZ = 'Der Schutz je Phase ist erst mit einer neuen Box-Version möglich.';

/** Mit diesem Wort meldet eine Box, dass sie den Strom je Phase liest und danach kürzt (edge-supports.md). */
export const FAEHIGKEIT_PHASENSCHUTZ = 'phasenschutz';

const zahl = (v: number) => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(v);

const phasenWort = (phasen: number[]) => {
  const w = phasen.map((p) => `L${p}`);
  return w.length > 1 ? `${w.slice(0, -1).join(', ')} und ${w[w.length - 1]}` : w[0] ?? '';
};

/** Eine Meldung, die älter ist als der Herzschlag der Box erlaubt, sagt nichts über jetzt. */
function frisch(ps: Phasenschutz | null | undefined, now: Date): PhasenschutzBox[] {
  return (ps?.boxes ?? []).filter((b) => now.getTime() - new Date(b.reportedAt).getTime() <= ONLINE_WINDOW_MS);
}

/** Die Meldung für die Balken: die der Box, die gerade bremst, sonst die erste frische mit Netzstrom. */
export function balkenBox(ps: Phasenschutz | null | undefined, now: Date = new Date()): PhasenschutzBox | null {
  const boxen = frisch(ps, now).filter((b) => b.status.gridA);
  return boxen.find((b) => b.status.limitingPhase != null) ?? boxen[0] ?? null;
}

export interface Kuerzung {
  satz: string;
  phase: number;
  box: PhasenschutzBox;
}

/** Ein Auto, das laden soll: `kw` gemessen, 0 solange es wartet, `null` unbekannt. */
export interface AutoAmSchutz {
  kw: number | null;
  ratedKw: number | null;
}

/** `null`: an diesem Stecker gibt es nichts zu kürzen (frei, voll, vom Kunden pausiert, nicht verbunden). */
export function autoAmSchutz(
  cp: ChargePoint,
  con: ChargeConnector,
  ratedKw: number | null,
  nowMs: number = Date.now(),
): AutoAmSchutz | null {
  const z = ladeZustand(con, cp, nowMs);
  if (z.kind === 'laedt') return { kw: con.powerKw ?? null, ratedKw };
  if (z.kind === 'laedt_ohne_messung') return { kw: null, ratedKw };
  if (z.handeingriff) return null;
  return z.kind === 'saeule_pausiert' || z.kind === 'wartet' || z.kind === 'startet' ? { kw: 0, ratedKw } : null;
}

export function autosAmSchutz(
  charging: SiteCharging | null | undefined,
  ratedKw: (chargePointId: string) => number | null,
  nowMs: number = Date.now(),
): AutoAmSchutz[] {
  return (charging?.chargers ?? []).flatMap((cp) =>
    (cp.connectors ?? []).flatMap((con) => autoAmSchutz(cp, con, ratedKw(cp.chargePointId), nowMs) ?? []),
  );
}

/**
 * Der Satz für „gerade wird gekürzt“, sonst `null`. `autos` sind die angesteckten
 * Autos, die laden sollen; ohne sie bremst der Schutz nichts, was jemand merkt.
 * Bei ausgefallener Messung (`zieht_zusammen`, `sicherheitswert`) ist keine Phase
 * belegt „fast voll“.
 */
export function kuerzung(
  ps: Phasenschutz | null | undefined,
  einstellung: PhasenschutzEinstellung | null | undefined,
  autos: AutoAmSchutz[],
  now: Date = new Date(),
): Kuerzung | null {
  if (!einstellung?.phaseProtection || !autos.length) return null;
  const box = frisch(ps, now).find(
    ({ status: s }) =>
      s.state === 'aktiv' && s.limitingPhase != null && (s.stage === 'gemessen' || s.stage === 'haelt'),
  );
  if (!box) return null;
  const phase = box.status.limitingPhase as number;
  const kw = autos.every((a) => a.kw != null) ? autos.reduce((n, a) => n + (a.kw as number), 0) : null;
  const rated = autos.every((a) => a.ratedKw != null) ? autos.reduce((n, a) => n + (a.ratedKw as number), 0) : null;
  const wer = autos.length === 1 ? 'Ihr Auto' : 'Ihre Autos';
  let folge: string;
  if (kw == null) folge = `${wer} ${autos.length === 1 ? 'lädt' : 'laden'} langsamer.`;
  else if (kw < 0.05) folge = `${wer} ${autos.length === 1 ? 'wartet' : 'warten'}, bis wieder Strom frei ist.`;
  else {
    const statt = rated != null && rated - kw >= 0.1 ? ` statt ${zahl(rated)}` : '';
    folge = `${wer} ${autos.length === 1 ? 'lädt' : 'laden'} mit ${zahl(kw)}${statt} kW.`;
  }
  return { satz: `Phase L${phase} ist fast voll. ${folge}`, phase, box };
}

/** Die Hauptsicherung, nach der gerade wirklich gekürzt wird; sonst `null`. */
export function aktiveSicherung(
  ps: Phasenschutz | null | undefined,
  einstellung: PhasenschutzEinstellung | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!einstellung?.phaseProtection || einstellung.mainFuseA == null) return null;
  return frisch(ps, now).some((b) => b.status.state === 'aktiv') ? einstellung.mainFuseA : null;
}

/** Die Zeile „Was immer gilt“ und das Blatt dazu: nur was gerade wirklich gilt. */
export function netzanschlussSatz(
  sicherungA: number | null,
  netzanschlussKw: number,
): { titel: string; satz: string } {
  if (sicherungA != null)
    return {
      titel: `Hauptsicherung ${sicherungA} A je Phase`,
      satz: 'Laden wird gekürzt, bevor eine Phase voll ist',
    };
  const kw = netzanschlussKw > 0 ? `${zahl(netzanschlussKw)} kW` : null;
  return {
    titel: kw ? `Netzanschluss ${kw}` : 'Netzanschluss',
    satz: kw
      ? `Laden wird gekürzt, bevor ${kw} überschritten sind`
      : 'Laden wird gekürzt, bevor Ihr Netzanschluss überschritten ist',
  };
}

/** Der höchste je Phase gemessene Strom: die Kopfzeile, die beim Entscheiden hilft. */
export function spitze(ps: Phasenschutz | null | undefined): { davor: string; wert: string } | null {
  if (!ps || ps.peak30d.days < 1) return null;
  let phase = -1;
  ps.peak30d.importA.forEach((a, i) => {
    if (a != null && (phase < 0 || a > (ps.peak30d.importA[phase] as number))) phase = i;
  });
  if (phase < 0) return null;
  const tage = ps.peak30d.days;
  return {
    davor:
      tage >= 30
        ? 'Höchster Strom der letzten 30 Tage'
        : tage === 1
          ? 'Höchster Strom am gemessenen Tag'
          : `Höchster Strom an ${tage} gemessenen Tagen`,
    wert: `L${phase + 1} mit ${Math.round(ps.peak30d.importA[phase] as number)} A`,
  };
}

/**
 * Ob am Anschluss nur die Summe gemessen wird. Ohne Block und ohne Tageswert hat
 * die Box nie einen Wert je Phase gemeldet.
 */
export function nurSumme(ps: Phasenschutz): boolean {
  return ps.boxes.some((b) => b.status.state === 'nur_summe') || (!ps.boxes.length && ps.peak30d.days < 1);
}

/**
 * Ob der Schutz an der Box scheitert statt am Zähler. Auch eine neue Box meldet ohne Werte je Phase nichts,
 * solange der Schalter aus ist; dann unterscheidet nur ihre Fähigkeit beide Fälle. Ein `nur_summe` von einer
 * Box ohne die Fähigkeit sagt nichts über den Zähler: sie liest keine Phasen. `boxKann === null`: unbekannt.
 */
export function boxZuAlt(ps: Phasenschutz, boxKann: boolean | null): boolean {
  if (ps.boxes.some((b) => b.status.state !== 'nur_summe')) return false;
  return boxKann === false || (boxKann === null && !ps.boxes.length && ps.peak30d.days < 1);
}

export interface Zustand {
  ton: 'ok' | 'wartet' | 'warn';
  text: string;
}

/** Der eine Zustand unter der gespeicherten Hauptsicherung; was Abhilfe braucht, geht vor. */
export function zustand(ps: Phasenschutz, zaehler: string, now: Date = new Date()): Zustand {
  const boxen = frisch(ps, now).map((b) => b.status);
  const verkehrt = boxen.find((s) => s.state === 'klemme_verkehrt');
  if (verkehrt) {
    const p = verkehrt.reversedPhases ?? [];
    return {
      ton: 'warn',
      text: p.length > 1
        ? `Die Klemmen an ${phasenWort(p)} sitzen verkehrt herum.`
        : p.length
          ? `Klemme an ${phasenWort(p)} sitzt verkehrt herum.`
          : 'Eine Klemme am Zähler sitzt verkehrt herum.',
    };
  }
  if (boxen.some((s) => s.state === 'nur_summe')) return { ton: 'warn', text: NUR_SUMME_SATZ };
  if (boxen.some((s) => s.state === 'wallbox_ohne_phasenwerte'))
    return { ton: 'warn', text: 'Ihre Wallbox meldet keinen Strom je Phase. Es gilt nur die Summe.' };
  if (boxen.some((s) => s.state === 'aktiv'))
    return { ton: 'ok', text: `Der Schutz ist aktiv. ${zaehler} misst jede Phase.` };
  return { ton: 'wartet', text: 'Wird beim nächsten Laden geprüft.' };
}

/** Die Nennleistung, die der Betreiber zu einer Wallbox eingetragen hat. */
export const nennKwVon = (
  chargePoints: { chargePointId: string; ratedKw?: number | null }[] | null | undefined,
) => (chargePointId: string): number | null =>
  chargePoints?.find((c) => c.chargePointId === chargePointId)?.ratedKw ?? null;

/** „Am Haus auf L1, L2 und L3“ für einen Ladepunkt (`<Kennung>#<Anschluss>`), sonst `null`. */
export function zuordnung(
  ps: Phasenschutz | null | undefined,
  schluessel: string,
  now: Date = new Date(),
): string | null {
  const a = frisch(ps, now)
    .flatMap((b) => b.status.assignments ?? [])
    .find((x) => x.key === schluessel && x.phases.length > 0);
  return a ? `Am Haus auf ${phasenWort(a.phases)}` : null;
}
