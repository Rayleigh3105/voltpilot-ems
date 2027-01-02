/** Alle Zeitreihen - Verlauf, Fahrplan, Erlöse, Wetter, Prognose, Preise - aus dem einen Tagesgang (`modell.ts`). */
import type {
  CommandHistory, ControlStatus, CurtailmentStatus, ForecastResponse, History, HistoryBucket, HistoryRange,
  PeakShaving, SchedulePlan, ForecastQuality, PriceHistory, RueckblickResponse, SiteEarnings, WeatherForecast,
} from '../../api';
import { get } from '../netz';
import {
  AUFSCHLAG_CT, SPITZEN_RESERVE_PCT, AUFSCHLAG_EUR, LEER, bezugEur, mitModul3, los, VIERTEL, VERGUETUNG_EUR, addiere, bisJetzt, hatGeld, jetztIndex, lage, preis, sonne, tagesSumme,
  tagesgang, viertelStart, wetter, erzeugungKw, erzeugungKwh, verbrauchGemessen, speicherGesteuert, type Anlage, type Summe, type Wert,
} from '../modell';
import type { Welt } from '../welten';
import { heute, mitternacht, plusTage, vorMinuten } from '../zeit';
import { boxId, meldung, still } from './anlagen';
import { ereignisse } from './erzeuger';

export const cent = (v: number) => Math.round(v * 100) / 100;

/** Die Tage eines Zeitraums, wie der Server sie schneidet (Europe/Berlin, Woche ab Montag). */
export function tageVon(range: string, at: string): string[] {
  let von = at;
  let bis: string;
  if (range === 'week') {
    von = plusTage(at, -((new Date(`${at}T12:00:00Z`).getUTCDay() + 6) % 7));
    bis = plusTage(von, 7);
  } else if (range === 'month') {
    von = `${at.slice(0, 7)}-01`;
    bis = plusTage(`${at.slice(0, 7)}-28`, 4).slice(0, 7) + '-01';
  } else if (range === 'year') {
    von = `${at.slice(0, 4)}-01-01`;
    bis = `${Number(at.slice(0, 4)) + 1}-01-01`;
  } else if (range === 'all') {
    von = plusTage(heute(), -299);
    bis = plusTage(heute(), 1);
  } else {
    bis = plusTage(at, 1);
  }
  const tage: string[] = [];
  for (let t = von; t < bis; t = plusTage(t, 1)) tage.push(t);
  return tage;
}

const summeDerTage = (a: Anlage, tage: string[]) => tage.reduce<Summe>((s, t) => addiere(s, tagesSumme(a, t)), { ...LEER });

/** Wie viele Viertelstunden eines Tages gemessen sind. */
const gemessen = (a: Anlage, tag: string) => (tag < heute() ? VIERTEL : tag === heute() ? bisJetzt(a) : 0);

function bucket(a: Anlage, start: string, w: Wert[]): HistoryBucket {
  const s = w.reduce((x, y) => ({ pv: x.pv + (erzeugungKw(a, y) ?? 0) / 4, last: x.last + y.loadKw / 4, bezug: x.bezug + Math.max(0, y.gridKw) / 4, ein: x.ein + Math.max(0, -y.gridKw) / 4, laden: x.laden + Math.max(0, y.battKw) / 4, ent: x.ent + Math.max(0, -y.battKw) / 4, preis: x.preis + y.preisEurMwh / w.length, netz: x.netz + (Math.max(0, y.gridKw) / 4) * (y.netzCt / 100) }),
    { pv: 0, last: 0, bezug: 0, ein: 0, laden: 0, ent: 0, preis: 0, netz: 0 });
  const soc = w.map((x) => x.socPct).filter((x): x is number => x != null);
  // Biogas hat keinen Netzpunkt: gemessen ist nur die Erzeugung, und die steht nicht in der Hausbilanz.
  const netz = a.bhkwKw === 0;
  return {
    start,
    pvKwh: a.pvKwp || a.bhkwKw ? s.pv : null,
    loadKwh: verbrauchGemessen(a) ? s.last : null,
    gridImportKwh: netz ? s.bezug : null,
    gridExportKwh: netz ? s.ein : null,
    batteryChargeKwh: a.akkuKwh ? s.laden : null,
    batteryDischargeKwh: a.akkuKwh ? s.ent : null,
    socMinPct: soc.length ? Math.min(...soc) : null,
    socMaxPct: soc.length ? Math.max(...soc) : null,
    socLastPct: soc.length ? soc[soc.length - 1] : null,
    priceEurMwh: s.preis,
    costEur: netz ? cent(s.bezug * (s.preis / 1000 + AUFSCHLAG_EUR) + s.netz) : null,
  };
}

function history(a: Anlage, range: HistoryRange, at: string): History {
  const tage = tageVon(range, at);
  const je = range === 'day' ? 1 : range === 'week' ? 4 : VIERTEL;
  const buckets: HistoryBucket[] = [];
  for (const tag of tage) {
    const n = gemessen(a, tag);
    const werte = tagesgang(a, tag);
    for (let i = 0; i < n; i += je) {
      buckets.push(bucket(a, viertelStart(tag, i), werte.slice(i, Math.min(n, i + je))));
    }
  }
  const s = summeDerTage(a, tage);
  const netz = a.bhkwKw === 0;
  const da = buckets.length > 0;
  const erzeugt = s.pvKwh + s.genKwh;
  const from = viertelStart(tage[0], 0);
  const to = new Date(mitternacht(plusTage(tage[tage.length - 1], 1))).toISOString();
  const erzeugerEreignisse = a.bhkwKw ? ereignisse(a, tage) : null;
  return {
    range, from, to, bucketMinutes: je === VIERTEL ? 1440 : je * 15, buckets,
    totals: {
      consumptionKwh: da && verbrauchGemessen(a) ? s.loadKwh : null,
      pvGenerationKwh: da ? erzeugungKwh(a, s) : null,
      gridImportKwh: da && netz ? s.bezugKwh : null,
      gridExportKwh: da && netz ? s.einspeisungKwh : null,
      gridCostEur: da && a.lastKw ? cent(s.stromkostenEur) : null,
      tarifArt: 'dynamisch', tarifPriced: true,
      batterySavingsPlannedEur: speicherGesteuert(a) ? cent(s.ohneSpeicherEur - (s.stromkostenEur - s.einspeiseErloesEur)) : null,
      autarkiePct: da && a.lastKw && s.loadKwh ? Math.max(0, 100 * (1 - s.bezugKwh / s.loadKwh)) : null,
      eigenverbrauchPct: da && a.lastKw && erzeugt ? Math.max(0, 100 * (1 - s.einspeisungKwh / erzeugt)) : null,
    },
    protocol: [], plan: [],
    coverage: {
      firstDataAt: '2026-03-02T09:00:00Z', lastDataAt: meldung(a), expectedFrom: from, expectedTo: to,
      expectedBuckets: buckets.length, measuredBuckets: buckets.length, gaps: 0, resolutionMinutes: je === VIERTEL ? 1440 : je * 15,
    },
    ...erzeugerEreignisse,
  };
}

function plan(a: Anlage, tag: string): SchedulePlan | undefined {
  if (!a.akkuKwh) return undefined;
  // Wie die API ohne Planlauf: ein leerer Plan, kein Fehler.
  if (!speicherGesteuert(a)) {
    return {
      planId: null, deviceId: null, generatedAt: null, slotMinutes: 15, savingsEur: null, bankedValueEur: null,
      socStartPct: null, socEndPct: null, peakTargetKw: null, effectiveFloorSocPct: null, fallback14a: false, slots: [],
    } as SchedulePlan;
  }
  const werte = tagesgang(a, tag);
  const s = tagesSumme(a, heute());
  const bis = jetztIndex();
  return {
    planId: `${a.id}-plan-${tag}`, deviceId: boxId(a), generatedAt: vorMinuten(9), slotMinutes: 15,
    savingsEur: cent(werte.reduce((n, w) => n + (w.battKw < 0 ? -w.battKw : -w.battKw * 0.55) * bezugEur(w) / 4, 0)),
    bankedValueEur: cent(s.ladenKwh * 0.07), socStartPct: werte[0].socPct, socEndPct: werte[VIERTEL - 1].socPct,
    peakTargetKw: a.zielKw, effectiveFloorSocPct: 10, fallback14a: false,
    slots: werte.map((w, i) => {
      const bezugCt = bezugEur(w) * 100;
      const ohne = w.gridKw - w.battKw;
      const kosten = (netzKw: number) => (Math.max(0, netzKw) * bezugCt / 100 - Math.max(0, -netzKw) * VERGUETUNG_EUR) / 4;
      const vorbei = tag < heute() || (tag === heute() && i <= bis);
      // Abends an der Reserve ruht der Speicher, weil er den Rest für die Lastspitze zurückhält.
      const reserve = a.zielKw != null && i >= 17 * 4 && i < 22 * 4 && Math.abs(w.battKw) <= 0.05 && (w.socPct ?? 100) <= SPITZEN_RESERVE_PCT;
      return {
        start: viertelStart(tag, i), batteryKw: w.battKw, gridKw: w.gridKw, socPct: w.socPct, priceEurMwh: w.preisEurMwh,
        costEur: cent(kosten(w.gridKw)), baselineCostEur: cent(kosten(ohne)), curtailKw: 0, pvKw: w.pvKw, loadKw: w.loadKw,
        measuredLoadKw: vorbei ? w.loadKw : null, measuredPvKw: vorbei ? w.pvKw : null,
        slotRole: w.battKw > 0.05 ? (w.gridKw > 0.05 ? 'guenstig_laden' : 'pv_speichern') : w.battKw < -0.05 ? (a.zielKw && ohne > a.zielKw * 0.9 ? 'spitze_kappen' : 'eigenverbrauch') : reserve ? 'reserve_halten' : 'warten',
        slotFlags: reserve ? ['reserve_peak'] : [], storedValueCtKwh: 14.2, gridValueCtKwh: bezugCt, peakPressureEurKw: null,
        importPriceCtKwh: bezugCt, exportValueCtKwh: VERGUETUNG_EUR * 100, importPriceSource: 'boerse',
      };
    }),
  };
}

function spitze(a: Anlage): PeakShaving | null {
  if (!a.zielKw) return null;
  let peak = 0;
  let ohne = 0;
  for (const t of tageVon('year', heute()).filter((t) => t <= heute())) {
    for (const w of tagesgang(a, t).slice(0, gemessen(a, t))) {
      peak = Math.max(peak, w.gridKw);
      ohne = Math.max(ohne, w.gridKw - w.battKw);
    }
  }
  const avoided = cent(Math.max(0, ohne - peak));
  const periodStart = `${heute().slice(0, 4)}-01-01`;
  const eintrag = { periodStart, peakKw: cent(peak), baselinePeakKw: cent(ohne), avoidedKw: avoided, avoidedEur: cent(avoided * 96) };
  return {
    leistungspreisEurKw: 96, abrechnung: 'jahr', ...eintrag, history: [eintrag],
    currentQuarterMeanKw: cent(Math.max(0, lage(a).gridKw)),
  } as PeakShaving;
}

/** Ohne Solaranlage rechnet der Server kein Geld: die Anlage steht in der Liste, jeder Betrag ist leer (`missing_channels`). */
const OHNE_BETRAG = {
  coveredSlots: 0, firstCoveredDate: null, reason: 'missing_channels' as const, einspeiseErloesEur: null, eigenverbrauchsWertEur: null,
  stromkostenEur: null, nettoErgebnisEur: null, gesamtertragEur: null, savedEur: null, arbitrageEur: null, pvShiftEur: null, baselineEur: null,
  actualEur: null, selbstverbrauchKwh: null, eingespeistKwh: null, batterieBewegtKwh: null, bezugspreisCtKwh: null, realizedExportCtKwh: null,
  marketValueSolarCtKwh: null, marketValueProvisional: null, bezogenKwh: null, netzentgeltModul3Eur: null,
};

function geld(a: Anlage, range: string, at: string) {
  const tage = tageVon(range, at);
  const s = summeDerTage(a, tage);
  const netto = s.eigenverbrauchsWertEur + s.einspeiseErloesEur - s.stromkostenEur;
  const saved = s.ohneSpeicherEur - (s.stromkostenEur - s.einspeiseErloesEur);
  const belegt = tage.reduce((n, t) => n + gemessen(a, t), 0);
  const gerechnet = {
    from: viertelStart(tage[0], 0), to: vorMinuten(0), plantKind: a.plantKind, tarifArt: 'dynamisch' as const, tarifParamCtKwh: AUFSCHLAG_CT,
    tarifPriced: true, exportVerguetungPriced: true, anzulegenderWertCtKwh: a.plantKind === 'direktvermarktung' ? 7.4 : null,
    coveredSlots: belegt, firstCoveredDate: '2026-03-02', reason: belegt ? null : ('no_data' as const),
    einspeiseErloesEur: cent(s.einspeiseErloesEur), eigenverbrauchsWertEur: cent(s.eigenverbrauchsWertEur),
    stromkostenEur: cent(s.stromkostenEur), nettoErgebnisEur: cent(netto),
    gesamtertragEur: cent(s.einspeiseErloesEur + s.eigenverbrauchsWertEur),
    savedEur: speicherGesteuert(a) ? cent(saved) : null, arbitrageEur: speicherGesteuert(a) ? cent(saved * 0.28) : null,
    pvShiftEur: speicherGesteuert(a) ? cent(saved * 0.72) : null,
    // Wie der Server: die Stromkosten nach Abzug der Einspeisung, das Portal rechnet den Netzbezug daraus zurück.
    baselineEur: cent(s.stromkostenEur - s.einspeiseErloesEur + Math.max(0, saved)), actualEur: cent(s.stromkostenEur - s.einspeiseErloesEur),
    selbstverbrauchKwh: cent(s.selbstKwh), eingespeistKwh: cent(s.einspeisungKwh),
    batterieBewegtKwh: cent(s.entladenKwh), peakShaving: spitze(a),
    marktpraemieEur: null, bezugspreisCtKwh: s.bezugKwh ? cent((100 * s.stromkostenEur) / s.bezugKwh) : null, realizedExportCtKwh: VERGUETUNG_EUR * 100, marketValueSolarCtKwh: 5.9,
    marketValueProvisional: true, bezogenKwh: cent(s.bezugKwh),
    expectedMarketValueSolarCtKwh: null, expectedMarketValueFrom: null, expectedMarketValueTo: null, expectedMarketValueSlots: 0,
    batteryCapacityKwh: a.akkuKwh || null, socPct: lage(a).socPct,
    netzentgeltModul3Eur: mitModul3(a) ? cent(-s.netzEur) : null,
  };
  return hatGeld(a) ? gerechnet : { ...gerechnet, ...OHNE_BETRAG };
}

function siteEarnings(a: Anlage, range: string, at: string): SiteEarnings {
  const tage = hatGeld(a) ? tageVon(range, at) : [];
  const fein = range === 'day';
  const series = (fein ? tage : tage.filter((t) => t <= heute())).flatMap((tag) => {
    const eintrag = (start: string, s: Summe) => ({
      start, einspeiseErloesEur: cent(s.einspeiseErloesEur), eigenverbrauchsWertEur: cent(s.eigenverbrauchsWertEur),
      stromkostenEur: cent(s.stromkostenEur), nettoEur: cent(s.einspeiseErloesEur + s.eigenverbrauchsWertEur - s.stromkostenEur),
    });
    if (!fein) return [eintrag(viertelStart(tag, 0), tagesSumme(a, tag))];
    return tagesgang(a, tag).slice(0, gemessen(a, tag)).map((w, i) => {
      const bezug = Math.max(0, w.gridKw) / 4;
      const p = bezugEur(w);
      return eintrag(viertelStart(tag, i), {
        ...LEER, einspeiseErloesEur: (Math.max(0, -w.gridKw) / 4) * VERGUETUNG_EUR,
        eigenverbrauchsWertEur: Math.max(0, w.loadKw / 4 - bezug) * p, stromkostenEur: bezug * p,
      });
    });
  });
  return { ...geld(a, range, at), from: viertelStart(tageVon(range, at)[0], 0), siteId: a.id, name: a.name, range: range as SiteEarnings['range'], series } as SiteEarnings;
}

function earnings(w: Welt, range: string, at: string) {
  const sites = w.anlagen.map((a) => {
    const g = geld(a, range, at);
    const tage = hatGeld(a) ? tageVon(range === 'day' ? 'month' : range, at).filter((t) => t <= heute()) : [];
    const jeTag = tage.map((t) => ({ day: t, s: tagesSumme(a, t) }));
    return {
      ...g, id: a.id, name: a.name,
      dailySaved: speicherGesteuert(a) ? jeTag.map(({ day, s }) => ({ day, savedEur: cent(s.ohneSpeicherEur - (s.stromkostenEur - s.einspeiseErloesEur)) })) : [],
      series: jeTag.map(({ day, s }) => ({ start: viertelStart(day, 0), gesamtertragEur: cent(s.einspeiseErloesEur + s.eigenverbrauchsWertEur) })),
      monthlyStrip: hatGeld(a) ? [{ month: heute().slice(0, 7), gesamtertragEur: g.gesamtertragEur }] : [],
    };
  });
  const feld = (k: 'baselineEur' | 'actualEur' | 'savedEur' | 'arbitrageEur' | 'pvShiftEur') => cent(sites.reduce((n, s) => n + (s[k] ?? 0), 0));
  return {
    range, from: viertelStart(tageVon(range, at)[0], 0), to: vorMinuten(0), sites,
    totals: {
      baselineEur: feld('baselineEur'), actualEur: feld('actualEur'), savedEur: feld('savedEur'), arbitrageEur: feld('arbitrageEur'),
      pvShiftEur: feld('pvShiftEur'), coveredSlots: sites.reduce((n, s) => n + s.coveredSlots, 0), firstCoveredDate: '2026-03-02',
    },
  };
}

function control(a: Anlage): ControlStatus | null {
  if (!speicherGesteuert(a)) return null;
  const kw = lage(a).battKw;
  return {
    deviceId: boxId(a), commandedKw: kw, confirmedKw: kw, allMatch: true, controlEnabled: true, certified: true,
    mismatchRoles: null, slotStart: viertelStart(heute(), jetztIndex()), checkedAt: meldung(a), controlSource: 'schedule',
    executionMode: 'plan', executionPlannedKw: kw,
  };
}

const ZONE = 'DE-LU';
const preisPunkte = (tag: string) => Array.from({ length: VIERTEL }, (_, i) => ({
  ts: viertelStart(tag, i), end: viertelStart(tag, i + 1), priceEurMwh: preis(tag, i / 4),
}));

function wetterbericht(): WeatherForecast {
  return {
    runAt: vorMinuten(40),
    points: Array.from({ length: 7 }, (_, d) => plusTage(heute(), d)).flatMap((tag) => Array.from({ length: 24 }, (_, h) => {
      const sonnig = sonne(tag, h) * wetter(tag);
      return {
        ts: viertelStart(tag, h * 4), temperatureC: Math.round(2 + 5 * sonne(tag, h) + 6 * (1 - Math.cos(((Number(tag.slice(5, 7)) - 1) / 12) * 2 * Math.PI))),
        cloudCoverPct: Math.round(100 * (1 - wetter(tag))), ghiWM2: Math.round(sonnig * 720), dniWM2: Math.round(sonnig * 560),
        dhiWM2: Math.round(sonnig * 160), dniNormalWM2: Math.round(sonnig * 610),
      };
    })),
  };
}

function prognose(a: Anlage): ForecastResponse {
  const reihe = (tage: string[], feld: 'pvKw' | 'loadKw', faktor = 1, jede = 1) => tage.flatMap((tag) =>
    tagesgang(a, tag).filter((_, i) => i % jede === 0).map((w, i) => ({ ts: viertelStart(tag, i * jede), valueKw: cent(w[feld] * faktor) })));
  const nah = [heute(), plusTage(heute(), 1)];
  const fern = [2, 3, 4, 5, 6].map((d) => plusTage(heute(), d));
  const runAt = vorMinuten(25);
  const pv = a.pvKwp > 0;
  const last = a.lastKw > 0;
  return {
    activePvModel: 'pv-physical', activeLoadModel: 'load-persistence',
    pvRunAt: pv ? runAt : null, pvKw: pv ? reihe(nah, 'pvKw', 0.96) : [],
    loadRunAt: last ? runAt : null, loadKw: last ? reihe(nah, 'loadKw', 1.03) : [],
    yesterdayExpected: {
      pvRunAt: pv ? runAt : null, pvKw: pv ? reihe([heute()], 'pvKw', 0.9) : [],
      loadRunAt: last ? runAt : null, loadKw: last ? reihe([heute()], 'loadKw', 1.08) : [],
    },
    weekly: { pvRunAt: pv ? runAt : null, pvKw: pv ? reihe(fern, 'pvKw', 0.95, 4) : [], loadRunAt: last ? runAt : null, loadKw: last ? reihe(fern, 'loadKw', 1, 4) : [] },
  };
}

function befehle(a: Anlage): CommandHistory {
  const kw = lage(a).battKw;
  const seit = viertelStart(heute(), Math.max(0, jetztIndex() - 6));
  const schreibt = speicherGesteuert(a);
  return {
    recordingSince: '2026-03-02T09:00:00Z', accuracySeconds: 15, from: viertelStart(heute(), 0), to: vorMinuten(0),
    entityId: null, entityLabel: null, deviceRef: null, deviceIsBox: null, writes: schreibt, truncated: false,
    total: schreibt ? 1 : 0, matched: schreibt ? 1 : 0, control: control(a), curtailment: null,
    entries: schreibt ? [{
      id: 1, stream: 'batterie', kind: 'periode', eventKind: null, startedAt: seit, endedAt: null, mode: 'plan', path: 'remote',
      whyKind: 'fahrplan', whyRef: null, commandedKwFirst: kw, commandedKwLast: kw, commandedKwMin: kw, commandedKwMax: kw,
      verdict: 'bestaetigt', cycles: null, cyclesConfirmed: null, cyclesNoAnswer: null, cyclesMismatch: null,
      controlEnabled: true, released: true, foreignInfluence: false, entityId: null, source: 'cloud_abgeleitet', detail: null,
    }] as CommandHistory['entries'] : [],
  };
}

function preisverlauf(range: string, at: string): PriceHistory {
  const tage = tageVon(range, at);
  const stunden = range === 'day';
  const buckets = tage.flatMap((tag) => {
    const werte = Array.from({ length: VIERTEL }, (_, i) => preis(tag, i / 4));
    return Array.from({ length: stunden ? VIERTEL : 1 }, (_, i) => {
      const teil = stunden ? [werte[i]] : werte;
      return {
        ts: viertelStart(tag, i), avgEurMwh: teil.reduce((n, x) => n + x, 0) / teil.length,
        minEurMwh: Math.min(...teil), maxEurMwh: Math.max(...teil),
      };
    });
  });
  const mittel = buckets.map((b) => b.avgEurMwh);
  return {
    biddingZone: ZONE, currency: 'EUR', bucket: stunden ? 'PT15M' : 'day', from: viertelStart(tage[0], 0),
    to: viertelStart(plusTage(tage[tage.length - 1], 1), 0), buckets,
    summary: {
      avgEurMwh: mittel.reduce((n, x) => n + x, 0) / mittel.length, minEurMwh: Math.min(...buckets.map((b) => b.minEurMwh)),
      maxEurMwh: Math.max(...buckets.map((b) => b.maxEurMwh)), cheapestTs: buckets[mittel.indexOf(Math.min(...mittel))].ts,
      mostExpensiveTs: buckets[mittel.indexOf(Math.max(...mittel))].ts, count: buckets.length,
      coverageStart: viertelStart(tage[0], 0), coverageEnd: viertelStart(tage[tage.length - 1], VIERTEL - 1),
    },
  };
}

/** Erwartet gegen gemessen der letzten Tage; ohne Solaranlage oder Verbrauch gibt es die Reihe nicht. */
function rueckblick(a: Anlage): RueckblickResponse {
  const tage = Array.from({ length: 14 }, (_, i) => plusTage(heute(), i - 14));
  const reihe = (kind: 'load' | 'pv'): RueckblickResponse['kinds'][number] => {
    const werte = tage.map((day) => {
      const gemessenKwh = kind === 'pv' ? tagesSumme(a, day).pvKwh : tagesSumme(a, day).loadKwh;
      return { day, erwartetKwh: cent(gemessenKwh * (0.9 + 0.2 * los(`${a.id}-${kind}-${day}`))), gemessenKwh: cent(gemessenKwh) };
    });
    return {
      kind, model: kind === 'pv' ? 'pv-physical' : 'load-persistence', tage: werte,
      abweichungKwh: cent(werte.reduce((n, t) => n + Math.abs(t.erwartetKwh - t.gemessenKwh), 0) / werte.length), bewerteteTage: werte.length,
    };
  };
  return { kinds: [...(a.pvKwp ? [reihe('pv')] : []), ...(a.lastKw ? [reihe('load')] : [])] };
}

export function registriereWerte(w: Welt): void {
  const eine = (id: string) => w.anlagen.find((a) => a.id === id);
  const je = (pfad: string, antwort: (a: Anlage, suche: URLSearchParams) => unknown) =>
    get(`/sites/:site${pfad}`, ({ teile, suche }) => { const a = eine(teile.site); return a && antwort(a, suche); });

  get('/earnings', ({ suche }) => earnings(w, suche.get('range') ?? 'month', suche.get('at') ?? heute()));
  je('/earnings', (a, q) => siteEarnings(a, q.get('range') ?? 'month', q.get('at') ?? heute()));
  je('/history', (a, q) => history(a, (q.get('range') ?? 'day') as HistoryRange, q.get('at') ?? heute()));
  je('/schedule', (a, q) => plan(a, q.get('date') ?? heute()));
  je('/control-status', (a) => control(a));
  je('/curtailment-status', (a): CurtailmentStatus | null => (a.pvKwp && !still(a) ? {
    deviceId: boxId(a), units: 1, certifiedUnits: 1, controlEnabled: true, active: false, appliedCapKw: null, allMatch: null,
    possibleOverride: false, checkedAt: meldung(a), exportGuard: null, deviceExportLimit: null,
  } : null));
  je('/command-history', befehle);
  je('/weather', wetterbericht);
  je('/price-history', (_a, q) => preisverlauf(q.get('range') ?? 'day', q.get('at') ?? heute()));
  je('/forecast-rueckblick', rueckblick);
  je('/forecast-quality', (): ForecastQuality => ({
    activeLoadModel: 'load-persistence', activePvModel: 'pv-physical', models: [], accuracy: [], planAccuracy: [],
  }));
  je('/forecast', prognose);
  je('/prices', () => ({ biddingZone: ZONE, currency: 'EUR', resolution: 'PT15M', points: preisPunkte(heute()), boxFeed: { aktiv: true, grund: null } }));
  get('/prices', () => ({ biddingZone: ZONE, currency: 'EUR', resolution: 'PT15M', points: preisPunkte(heute()), boxFeed: { aktiv: true, grund: null } }));
}
