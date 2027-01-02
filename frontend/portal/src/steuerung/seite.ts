/**
 * Das Bild der ganzen Seite aus den geladenen Daten - EIN Aufruf, rein.
 * Die Reiter lesen nur daraus; keiner leitet etwas zweites Mal ab.
 */
import { SONNE_WORTE, type ErzeugungWorte } from '../erzeugungsart';
import { laufendesZiel, type ZielLauf } from '../speicherZiel';
import type { ZielBand } from '../api';
import { liste } from './liste';
import type { SiteProfile } from '../profiles';
import {
  ANGEHALTEN_ZUSTAND,
  SPEICHER,
  geraete,
  jetztWerte,
  ordnen,
  reihen,
  reihenfolgeAus,
  speicherBild,
  type GeraetBild,
  type JetztWerte,
  type Reihen,
  type SpeicherBild,
} from './bild';
import { funktionsLage, type FunktionsLage } from './funktion';
import { einordnen, type Einordnung } from './neu';
import { bezugAus, greift, regelKarten } from './regeln';
import type { SteuerungDaten } from './useSteuerungDaten';
import { szenenStand, type SzenenStand } from './szenen';
import { raster, type Raster } from './zeit';

export interface SeitenBild {
  raster: Raster;
  reihen: Reihen;
  /** Wie die Erzeugung dieser Anlage heißt (Sonne, Motor, Erzeugung) - aus der Ausstattung. */
  erzeugung: ErzeugungWorte;
  geraete: GeraetBild[];
  speicher: SpeicherBild | null;
  /** Hat die Anlage einen Speicher? `null` = die Stammdaten sind noch nicht geladen. */
  mitSpeicher: boolean | null;
  /** Die Reihenfolge, wie der Server sie liest (`sp` = Speicher). */
  reihenfolge: string[];
  /** Die Plätze für Sonnenstrom (mit Speicher) und die übrigen gesteuerten Geräte. */
  rang: string[];
  rest: string[];
  einordnung: Einordnung;
  pausiertBisMs: number | null;
  /** Ein laufender Speicher-Eingriff: Laden (an) oder Halten (aus). */
  speicherEingriff: { art: 'aus' | 'an'; bisMs: number | null } | null;
  /** Das laufende Speicher-Ziel; `zielBand` steht nur, wo die Anlage eines anbieten kann. */
  speicherZiel: ZielLauf | null;
  zielBand: ZielBand | null;
  /** Das laufende Betriebsmodell des Speichers (Name), sonst Eigenverbrauch. */
  betriebsmodell: string;
  ladepunkte: GeraetBild[];
  /** Die laufende Szene (E6), sonst `null`. */
  szene: SzenenStand | null;
  /** „Steuern & Optimieren“ dieser Anlage: Ruhe, Teilnahme, Bänder, Sperre. */
  funktion: FunktionsLage;
  /** Die jüngste Telemetrie, nur gemessen (≤ 20 Minuten) - die Quelle der Messen-Ansicht. */
  jetztGemessen: JetztWerte | null;
}

/** Das Betriebsmodell, das den Speicher gerade fährt (die exklusive Gruppe). */
export function laufendesModell(profiles: SiteProfile[] | null | undefined): SiteProfile | null {
  return liste(profiles).find((p) => p.exklusivGruppe === 'speicher' && p.active) ?? null;
}

export function seitenBild(d: SteuerungDaten, now: Date, siteId = '', erzeugung: ErzeugungWorte = SONNE_WORTE): SeitenBild {
  const r = raster(now);
  const funktion = funktionsLage(d.funktionen, siteId);
  const rh = reihen({ raster: r, verlauf: d.verlauf, plan: d.plan, preise: d.preise, wetter: d.wetter, live: d.live });
  // Welche aktive Regel greift gerade? (Die Bedingung gilt jetzt.)
  const regelJetzt: Record<string, string> = {};
  const rhJetzt = rh;
  for (const k of regelKarten(d.flows, bezugAus(d.editorEntities, d.preise?.boxFeed ?? null), {})) {
    if (!k.an || !k.entwurf) continue;
    if (greift(k.entwurf, rhJetzt, r.jetzt, r.jetzt + 1)[0]) regelJetzt[k.entwurf.dann.g] = k.name;
  }
  const szene = szenenStand(d.szene);
  const gs = geraete({
    raster: r,
    reihen: rh,
    verbraucher: d.verbraucher,
    consumers: d.consumers,
    status: d.status,
    overrides: d.overrides,
    charging: d.charging,
    interventions: d.interventions,
    consumerPlan: d.consumerPlan,
    gemessen: d.gemessen,
    regelJetzt,
    szene: szene ? { name: szene.def.name, ids: szene.ids } : null,
    angehalten: funktion.angehalten,
  });
  const reihenfolge = reihenfolgeAus(d.verbraucher?.rangliste);
  const batterie = liste(d.assets).find((a) => a.type === 'battery') ?? null;
  const hatSpeicher = reihenfolge.includes(SPEICHER) || batterie != null;
  const { rang, rest } = ordnen(reihenfolge, gs, hatSpeicher);
  const speicherName = liste(d.verbraucher?.rangliste).find((e) => e.art === 'speicher')?.name ?? null;
  const sp = hatSpeicher
    ? speicherBild({
        raster: r,
        reihen: rh,
        name: speicherName,
        kwh: batterie?.capacityKwh ?? null,
        kw: batterie?.maxChargeKw ?? null,
        reservePct: d.plan?.effectiveFloorSocPct ?? null,
      })
    : null;
  // Angehalten (SZ-2 A): das Betriebsmodell wirkt nicht - der Speicher sagt es wie jedes Gerät.
  const speicher = sp && funktion.angehalten ? { ...sp, pill: ANGEHALTEN_ZUSTAND.pill, warum: ANGEHALTEN_ZUSTAND.kurz } : sp;
  const bis = d.interventions?.automationPaused ? Date.parse(d.interventions.pausedUntil ?? '') : NaN;
  const modell = laufendesModell(d.profiles?.profiles);
  const einordnung = einordnen(gs, d.vorschlaege, r.nowMs);
  if (funktion.ohneTeilnahme) {
    // Steuern-Regel #779: wer nicht teilnimmt, bekommt keinen Vorschlag.
    einordnung.still = einordnung.neu;
    einordnung.neu = [];
  }
  const iv = liste(d.interventions?.interventions).find(
    (x) => /^speicher_/.test(x.kind) && Date.parse(x.endsAt) > r.nowMs,
  );
  return {
    raster: r,
    reihen: rh,
    erzeugung,
    geraete: gs,
    speicher,
    mitSpeicher: hatSpeicher ? true : d.assets == null ? null : false,
    reihenfolge: [...rang, ...rest],
    rang,
    rest,
    einordnung,
    pausiertBisMs: d.interventions?.automationPaused ? (Number.isFinite(bis) ? bis : r.nowMs) : null,
    speicherEingriff: iv ? { art: iv.kind === 'speicher_halten' ? 'aus' : 'an', bisMs: Date.parse(iv.endsAt) } : null,
    speicherZiel: laufendesZiel(d.interventions?.interventions, r.nowMs),
    zielBand: d.interventions?.zielBand ?? null,
    betriebsmodell: modell?.label ?? 'Eigenverbrauch',
    ladepunkte: gs.filter((g) => g.eintrag.ladepunkt),
    szene,
    funktion,
    jetztGemessen: jetztWerte(d.live, r.nowMs),
  };
}

/** Wo die Zielmarke im Tagesband sitzt. */
export function zielMarke(bild: SeitenBild): { t: number; socPct: number } | null {
  const z = bild.speicherZiel;
  return z ? { t: (z.endsMs - bild.raster.start) / (15 * 60_000), socPct: z.socPct } : null;
}

/** Welches Blatt gerade offen ist. */
export type BlattZustand =
  | { art: 'geraet'; id: string; modus?: 'aus' | 'an'; einstellungen?: boolean }
  | { art: 'speicher' }
  /** „Steuerung anhalten“: die Dauern der Pause und „Bis ich fortsetze“ (SZ-2 A). */
  | { art: 'pause' }
  | { art: 'fortsetzen' }
  | { art: 'vorrang' }
  | { art: 'p14a' }
  | { art: 'negativ' }
  /**
   * „Stunden ohne Vergütung" (§ 51a EEG, Konzept
   * `vp-fahrplan-eigenverbrauch-konzept` §4.7, Scheibe S4): die Sonnen-
   * Erzählung-Fassung von {@link negativ} - keine Kostenvermeidung, sondern
   * eine ausbleibende Vergütung bei sonst fester Einspeisung.
   */
  | { art: 'nullstunden' }
  | { art: 'anbinden' }
  | { art: 'neu'; id: string }
  /**
   * Die Anschlussgrenze SELBST stellt man seit „Ein Ort fürs Laden" Scheibe 4
   * (E5 = A) in den Einstellungen ein - dieses Blatt ist nur noch der Hinweis
   * auf der Geräte-Seite („Was immer gilt"), kein Formular mehr.
   */
  | { art: 'netzanschluss' }
  | { art: 'phasen' }
  | { art: 'ziel'; id: string }
  /** „Womit laden?“ - das Vorschau-Blatt eines Ladepunkts (Konzept k1, E1=B). */
  | { art: 'womit'; id: string }
  | { art: 'fahrzeug'; tagRef: string }
  /** „Ladungen · Alle" (§4.1 Punkt 5, Scheibe 2): Monat, Auto-Filter, CSV. */
  | { art: 'ladungen'; id: string }
  | { art: 'regel'; flowId?: string; geraet?: string; vorlage?: string }
  | { art: 'szene'; id: string };
