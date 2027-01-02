/** Das Speicher-Ziel in der Demo: Vorschau aus dem Tagesgang der Anlage, das Ziel bleibt bis zum Neuladen. */
import type { Intervention, InterventionOutcome, SteuerungVorschau, ZielSlot } from '../../api';
import { route } from '../netz';
import { lage, speicherGesteuert, tagesgang, type Anlage, type Wert } from '../modell';
import { heute, mitternacht, plusTage } from '../zeit';

const VIERTEL_MS = 15 * 60_000;
const HOECHSTSTAND_PCT = 95;
const ziele = new Map<string, { socPct: number; endsAt: string; erreichbar: number }>();

export function zielBand(a: Anlage) {
  return speicherGesteuert(a) && a.stillSeitMin == null ? { minSocPct: 15, maxSocPct: HOECHSTSTAND_PCT } : null;
}

/** Wie im Kundenbereich: ohne Netzladen (kein Lastspitzenziel) lädt nur Sonnenstrom. */
const grund = (a: Anlage) => (a.zielKw == null ? 'nur_sonnenstrom' : 'leistung');

export function laufendeZiele(a: Anlage): Intervention[] {
  const z = ziele.get(a.id);
  if (!z || Date.parse(z.endsAt) <= Date.now()) return [];
  return [{
    kind: 'speicher_ziel', entityId: `${a.id}-speicher`, targetValueKw: null, endsAt: z.endsAt, createdBy: 'Demo',
    createdAt: new Date().toISOString(), ziel: { socPct: z.socPct, erreichbarSocPct: z.erreichbar, begrenztDurch: z.erreichbar < z.socPct ? grund(a) : null },
  }];
}

interface Schritt { ms: number; w: Wert; battKw: number; socPct: number }

/**
 * Der Tagesgang der Anlage ab jetzt unter einem Ziel: bis zur Uhrzeit gibt der Speicher nur ab, was über dem Ziel
 * liegt; reicht das nicht und darf die Anlage aus dem Netz laden, kommen die günstigsten Viertelstunden dazu.
 */
function reihe(a: Anlage, socPct: number, ende: number): { schritte: Schritt[]; netz: number[]; amEnde: number } {
  const jetzt = Date.now();
  const slots = [heute(), plusTage(heute(), 1)]
    .flatMap((tag) => tagesgang(a, tag).map((w, i) => ({ ms: mitternacht(tag) + i * VIERTEL_MS, w })))
    .filter((s) => s.ms + VIERTEL_MS > jetzt);
  const jeSlot = (a.akkuKw / 4 / a.akkuKwh) * 100;
  const start = lage(a).socPct ?? 50;
  const rechne = (netz: Set<number>) => {
    let soc = start;
    let vorher = slots[0]?.w.socPct ?? start;
    let amEnde = start;
    const schritte = slots.map((s): Schritt => {
      const kurve = s.w.socPct ?? vorher;
      const delta = kurve - vorher;
      vorher = kurve;
      const davor = s.ms + VIERTEL_MS <= ende;
      let neu = soc + delta;
      if (davor && delta < 0) neu = Math.max(neu, Math.min(soc, socPct));
      if (davor && netz.has(s.ms)) neu = Math.max(neu, Math.min(socPct, soc + Math.max(0, delta) + jeSlot));
      neu = Math.min(HOECHSTSTAND_PCT, Math.max(0, neu));
      const schritt = { ms: s.ms, w: s.w, battKw: ((neu - soc) / 100) * a.akkuKwh * 4, socPct: Math.round(neu * 10) / 10 };
      soc = neu;
      if (davor) amEnde = neu;
      return schritt;
    });
    return { schritte, amEnde };
  };
  const netz = new Set<number>();
  let stand = rechne(netz);
  if (a.zielKw != null) {
    const guenstig = slots.filter((s) => s.ms >= jetzt && s.ms + VIERTEL_MS <= ende).sort((x, y) => x.w.preisEurMwh - y.w.preisEurMwh);
    for (const s of guenstig) {
      if (stand.amEnde >= socPct - 0.5) break;
      netz.add(s.ms);
      stand = rechne(netz);
    }
  }
  return { ...stand, netz: [...netz].sort((x, y) => x - y) };
}

/** Der Fahrplan der Demo folgt einem laufenden Ziel. */
export function mitZiel(a: Anlage, tag: string, werte: Wert[]): Wert[] {
  const z = ziele.get(a.id);
  if (!z || Date.parse(z.endsAt) <= Date.now()) return werte;
  const plan = new Map(reihe(a, z.socPct, Date.parse(z.endsAt)).schritte.map((s) => [s.ms, s]));
  return werte.map((w, i) => {
    const s = plan.get(mitternacht(tag) + i * VIERTEL_MS);
    return s ? { ...w, battKw: s.battKw, socPct: s.socPct, gridKw: w.gridKw - w.battKw + s.battKw } : w;
  });
}

export function zielVorschau(a: Anlage, socPct: number, endsAt: string): SteuerungVorschau {
  const jetzt = Date.now();
  const ende = Date.parse(endsAt);
  const { schritte, netz, amEnde } = reihe(a, socPct, ende);
  const erreichbar = amEnde >= socPct - 0.5 ? socPct : Math.round(amEnde);
  const offen = schritte.filter((s) => s.ms >= jetzt && s.ms + VIERTEL_MS <= ende);
  const mittel = offen.reduce((n, s) => n + s.w.preisEurMwh, 0) / Math.max(1, offen.length);
  const aufpreis = offen.filter((s) => netz.includes(s.ms))
    .reduce((n, s) => n + (Math.max(0, mittel - s.w.preisEurMwh) + 20) * (a.akkuKw / 4) / 1000, 0);
  return {
    deltaEur: -Math.round(aufpreis * 100) / 100, basisEur: null, varianteEur: null, horizonSlots: offen.length, naeherung: true, grund: null,
    speicherZiel: {
      reachableSocPct: erreichbar, limitedBy: erreichbar < socPct ? grund(a) : null,
      chargeFrom: netz.length ? new Date(netz[0]).toISOString() : null,
      chargeTo: netz.length ? new Date(netz[netz.length - 1] + VIERTEL_MS).toISOString() : null,
      slots: schritte.map((s): ZielSlot => ({
        time: new Date(s.ms).toISOString(), batteryKw: s.battKw, socPct: s.socPct, priceEurMwh: s.w.preisEurMwh, pvKw: s.w.pvKw,
      })),
    },
  };
}

const antwort = (kind: string, endsAt: string | null): InterventionOutcome => ({
  applied: true, pushed: true, pushReason: null, kind, endsAt, effectivePowerKw: null, ttlRenewed: false, message: '',
});

export function registriereSpeicherZiel(eine: (id: string) => Anlage | undefined): void {
  route('POST', '/sites/:site/steuerung-vorschau', ({ teile, koerper }) => {
    const a = eine(teile.site);
    const z = (koerper as { speicherZiel?: { socPct: number; endsAt: string } }).speicherZiel;
    return a && z && zielVorschau(a, z.socPct, z.endsAt);
  });
  route('POST', '/sites/:site/battery-override', ({ teile, koerper }) => {
    const a = eine(teile.site);
    const k = koerper as { kind: string; socPct?: number; endsAt?: string };
    if (!a) return undefined;
    if (k.kind !== 'speicher_ziel' || k.socPct == null || !k.endsAt) return undefined;
    const erreichbar = zielVorschau(a, k.socPct, k.endsAt).speicherZiel?.reachableSocPct ?? k.socPct;
    ziele.set(a.id, { socPct: k.socPct, endsAt: k.endsAt, erreichbar });
    return antwort(k.kind, k.endsAt);
  });
  route('DELETE', '/sites/:site/battery-override', ({ teile }) => {
    ziele.delete(teile.site);
    return antwort('speicher_ziel', null);
  });
}
