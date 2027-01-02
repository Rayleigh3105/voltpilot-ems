/** Das Speicher-Ziel in der Demo: Vorschau aus dem Tagesgang der Anlage, das Ziel bleibt bis zum Neuladen. */
import type { Intervention, InterventionOutcome, SteuerungVorschau, ZielSlot } from '../../api';
import { route } from '../netz';
import { lage, tagesgang, type Anlage } from '../modell';
import { heute, mitternacht, plusTage } from '../zeit';

const VIERTEL_MS = 15 * 60_000;
const ziele = new Map<string, { socPct: number; endsAt: string; erreichbar: number }>();

export function zielBand(a: Anlage) {
  return a.akkuKwh > 0 && a.stillSeitMin == null ? { minSocPct: 15, maxSocPct: 95 } : null;
}

export function laufendeZiele(a: Anlage): Intervention[] {
  const z = ziele.get(a.id);
  if (!z || Date.parse(z.endsAt) <= Date.now()) return [];
  return [{
    kind: 'speicher_ziel', entityId: `${a.id}-speicher`, targetValueKw: null, endsAt: z.endsAt, createdBy: 'Demo',
    createdAt: new Date().toISOString(), ziel: { socPct: z.socPct, erreichbarSocPct: z.erreichbar, begrenztDurch: z.erreichbar < z.socPct ? 'leistung' : null },
  }];
}

/** Lädt in den günstigsten Viertelstunden bis zur Uhrzeit; bis dahin gibt der Speicher nichts ab. */
export function zielVorschau(a: Anlage, socPct: number, endsAt: string): SteuerungVorschau {
  const jetzt = Date.now();
  const ende = Date.parse(endsAt);
  const slots = [heute(), plusTage(heute(), 1)].flatMap((tag) =>
    tagesgang(a, tag).map((w, i) => ({ ms: mitternacht(tag) + i * VIERTEL_MS, w })));
  const start = lage(a).socPct ?? 50;
  const jeSlot = (a.akkuKw / 4 / a.akkuKwh) * 100;
  const noetig = Math.max(0, socPct - start);
  const offen = slots.filter((s) => s.ms >= jetzt && s.ms + VIERTEL_MS <= ende);
  const guenstig = [...offen].sort((x, y) => x.w.preisEurMwh - y.w.preisEurMwh).slice(0, Math.ceil(noetig / jeSlot));
  const laden = new Set(guenstig.map((s) => s.ms));
  let soc = start;
  const plan: ZielSlot[] = slots.filter((s) => s.ms >= jetzt - VIERTEL_MS && s.ms <= ende + 8 * VIERTEL_MS).map((s) => {
    const plus = laden.has(s.ms) ? Math.min(jeSlot, socPct - soc) : 0;
    soc += plus;
    return {
      time: new Date(s.ms).toISOString(), batteryKw: (plus / 100) * a.akkuKwh * 4, socPct: Math.round(soc * 10) / 10,
      priceEurMwh: s.w.preisEurMwh, pvKw: s.w.pvKw,
    };
  });
  const erreichbar = Math.round(Math.min(Math.max(start, socPct), start + laden.size * jeSlot));
  const zeiten = [...laden].sort((x, y) => x - y);
  const mittel = offen.reduce((n, s) => n + s.w.preisEurMwh, 0) / Math.max(1, offen.length);
  const aufpreis = guenstig.reduce((n, s) => n + (Math.max(0, mittel - s.w.preisEurMwh) + 20) * (a.akkuKw / 4) / 1000, 0);
  return {
    deltaEur: -Math.round(aufpreis * 100) / 100, basisEur: null, varianteEur: null, horizonSlots: offen.length, naeherung: true, grund: null,
    speicherZiel: {
      reachableSocPct: erreichbar, limitedBy: erreichbar < socPct ? 'leistung' : null,
      chargeFrom: zeiten.length ? new Date(zeiten[0]).toISOString() : null,
      chargeTo: zeiten.length ? new Date(zeiten[zeiten.length - 1] + VIERTEL_MS).toISOString() : null,
      slots: plan,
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
