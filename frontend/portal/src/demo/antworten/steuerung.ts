/** Verbraucher, Rangliste und Ladepark. Was ein Besucher umschaltet, bleibt nur bis zum Neuladen. */
import type {
  BausteinListe, ConsumerSchedule, EntityHistory, HistoryRange, LogikListe, SiteScene, SteuerlogikBlatt, SteuerwegAntwort, TelemetryPoint,
} from '../../api';
import type { ChargingConfig } from '../../ladepunkte';
import type { SteuerartErgebnis, SteuerartWunsch } from '../../steuerartDialog';
import type { RanglisteEintrag, SiteVerbraucher, Steuerart } from '../../verbraucherZone';
import { get, route } from '../netz';
import { anschlussKw, bisJetzt, erzeugungKw, ladeArt, ladeWahl, lage, phaseBremst, phasenschutz, PREISGRENZE_CT, tagesgang, speicherGesteuert, verbrauchGemessen, viertelStart, VIERTEL, type Anlage, type Wert } from '../modell';
import type { Welt } from '../welten';
import { heute, plusTage } from '../zeit';
import { boxId, meldung, teile, PROFIL_KANAELE } from './anlagen';
import type { Phasenschutz } from '../../phasenschutz';
import { tageVon } from './werte';

const raenge = new Map<string, string[]>();
const grenzen = new Map<string, Partial<ChargingConfig>>();

const wallboxId = (a: Anlage) => `${a.id}-wallbox`;
const speicherId = (a: Anlage) => `${a.id}-speicher`;
// Zuhause „Nur Sonne“, ein Betrieb lädt sofort - so, wie der Tagesgang (`modell.ts`) die Ladepunkte zieht.
const steuerart = (a: Anlage): Steuerart =>
  ladeArt.get(a.id) ?? { quelle: a.lastArt === 'haus' ? 'ueberschuss' : 'sofort', herkunft: 'policy', mindestleistungKw: 4.2 };

/** Der gemessene Tag bis jetzt; die laufende Viertelstunde trägt, was ein Besucher eben umgestellt hat. */
function bisher(a: Anlage) {
  const werte = tagesgang(a, heute()).slice(0, bisJetzt(a));
  return werte.length ? [...werte.slice(0, -1), lage(a)] : werte;
}

function rangliste(a: Anlage): RanglisteEintrag[] {
  const vorhanden = [
    ...(speicherGesteuert(a) ? [{ art: 'speicher', entityId: speicherId(a), name: 'Speicher' }] : []),
    ...(a.wallboxKw ? [{ art: 'ladepunkt', entityId: wallboxId(a), name: a.lastArt === 'haus' ? 'Wallbox Carport' : 'Ladepark Hof' }] : []),
  ];
  const folge = raenge.get(a.id);
  if (folge) vorhanden.sort((x, y) => folge.indexOf(x.art) - folge.indexOf(y.art));
  return vorhanden.map((e, i) => ({ ...e, position: i + 1 }));
}

function verbraucher(a: Anlage): SiteVerbraucher {
  const art = steuerart(a);
  const laedt = a.wallboxKw ? lage(a).ladenKw > 0 : false;
  const haus = a.lastArt === 'haus';
  return {
    verbraucher: a.wallboxKw ? [{
      entityId: wallboxId(a), name: haus ? 'Wallbox Carport' : 'Ladepark Hof', typ: 'ev_charger', typLabel: 'Ladepunkt', ladepunkt: true,
      chargePointId: `${a.id}-lp1`, steuerart: art, regeln: 0, aktiv: laedt,
      optionen: {
        schreibbar: true,
        quellen: ['sofort', 'ueberschuss', 'guenstig'].map((id) => ({ id, gesperrt: false })),
        ziele: [], vorgaben: { preisgrenzeCtKwh: PREISGRENZE_CT, mindestlaufzeitMinuten: 10, sperrzeitMinuten: 5 },
      },
    }] : [],
    ladepunkte: {
      standard: a.wallboxKw ? art : null, standardFolger: a.wallboxKw ? 1 : 0, gesamt: a.wallboxKw ? (haus ? 1 : 2) : 0,
      rahmen: a.wallboxKw ? {
        netzanschlussKw: anschlussKw(a), effektivGrenzeKw: anschlussKw(a), sicherheitsabstandPct: 10, mindestleistungKw: 4.2,
        steckerAnzahl: haus ? 1 : 2, gemeldetAm: meldung(a),
      } : null,
    },
    rangliste: rangliste(a),
  };
}

function ladegrenze(a: Anlage): ChargingConfig {
  return {
    gridLimitKw: a.wallboxKw ? anschlussKw(a) : null, priorityChargePointIds: [], surplusPolicy: 'sonne_zuerst',
    storagePriority: 'speicher_vor_auto', ...grenzen.get(a.id),
    phaseProtection: phasenschutz.get(a.id)?.an ?? false, mainFuseA: phasenschutz.get(a.id)?.sicherungA ?? null, mainFuseHint: null,
    ...(phasenschutz.has(a.id) ? { chargePoints: [{ chargePointId: `${a.id}-lp1`, ratedKw: a.wallboxKw }] } : {}),
  };
}

/** Nur das Haus mit Pro 3EM misst je Phase; alle anderen Anlagen der Demo melden keine Werte. */
function phasen(a: Anlage): Phasenschutz {
  const schutz = phasenschutz.get(a.id);
  if (!schutz) return { peak30d: { days: 0, importA: [null, null, null] }, boxes: [] };
  const bremst = phaseBremst(a);
  const auto = Math.round(lage(a).ladenKw / 0.69);
  const haus = bremst ? [24, 2, 4] : [9, 2, 4];
  return {
    peak30d: { days: 30, importA: [40, 18, 20] },
    boxes: [{
      deviceId: boxId(a), reportedAt: meldung(a),
      status: {
        state: schutz.an ? 'aktiv' : 'aus', fuseA: schutz.an ? schutz.sicherungA : null,
        gridA: haus.map((h) => h + auto), houseA: haus, carA: [auto, auto, auto],
        freeA: schutz.an && schutz.sicherungA != null ? haus.map((h) => Math.floor(schutz.sicherungA! * 0.9 - h)) : null,
        stage: schutz.an ? 'gemessen' : null, limitingPhase: bremst ? 1 : null,
        assignments: [{ key: `${a.id}-lp1#1`, phases: [1, 2, 3] }],
      },
    }],
  };
}

/** Die Messpunkte seit gestern, im Viertelstundentakt bis zur letzten Meldung. */
function messpunkte(a: Anlage): TelemetryPoint[] {
  return [plusTage(heute(), -1), heute()].flatMap((tag) =>
    (tag === heute() ? bisher(a) : tagesgang(a, tag)).map((w, i): TelemetryPoint => ({
      ts: viertelStart(tag, i), powerKw: a.bhkwKw ? null : w.gridKw, socPct: w.socPct, pvPowerKw: erzeugungKw(a, w),
      loadKw: verbrauchGemessen(a) ? w.loadKw : null, gridLimitKw: null,
    })));
}

/** Ein Zeitraum einer Komponente je Messkanal, aus demselben Tagesgang und im selben Raster wie der Verlauf. */
function komponentenVerlauf(a: Anlage, komponente: string, range: HistoryRange, at: string): EntityHistory | undefined {
  const teil = teile(a).find((t) => t.id === komponente);
  if (!teil) return undefined;
  const tage = tageVon(range, at);
  const je = range === 'day' ? 1 : range === 'week' ? 4 : VIERTEL;
  const abschnitte = tage.filter((t) => t <= heute()).flatMap((tag) => {
    const werte = tag === heute() ? bisher(a) : tagesgang(a, tag);
    return Array.from({ length: Math.ceil(werte.length / je) }, (_, i) => ({ start: viertelStart(tag, i * je), werte: werte.slice(i * je, i * je + je) }));
  });
  const wert = (kanal: string, w: Wert): number | null => {
    const bedeutung = PROFIL_KANAELE.find((k) => k.slug === kanal)?.meaning;
    if (bedeutung === 'temperature') return 21.4;
    if (bedeutung) return { solar: w.pvKw, consumption: w.loadKw, grid: w.gridKw, battery: w.battKw, soc: w.socPct }[bedeutung];
    if (kanal === 'pv_power_kw') return w.pvKw;
    if (kanal === 'load_kw') return w.loadKw;
    if (kanal === 'battery_power_kw') return w.battKw;
    if (kanal === 'soc_pct') return w.socPct;
    if (teil.entityType === 'chp') return w.genKw;
    if (teil.entityType === 'house-load') return w.loadKw;
    // Am zweiten Ladepunkt steckt nie ein Auto.
    if (teil.entityType === 'ev-charger') return teil.id === wallboxId(a) ? w.ladenKw : 0;
    return w.gridKw;
  };
  return {
    range, from: viertelStart(tage[0], 0), to: viertelStart(plusTage(tage[tage.length - 1], 1), 0), bucketMinutes: je === VIERTEL ? 1440 : je * 15,
    channels: Object.fromEntries(teil.measures.map(({ channel }) => [channel, abschnitte.map(({ start, werte }) => {
      const v = werte.map((w) => wert(channel, w)).filter((x): x is number => x != null);
      return v.length
        ? { start, avg: v.reduce((n, x) => n + x, 0) / v.length, min: Math.min(...v), max: Math.max(...v), last: v[v.length - 1], n: 60 * v.length }
        : { start, avg: null, min: null, max: null, last: null, n: 0 };
    })])),
  };
}

export function registriereSteuerung(w: Welt): void {
  const eine = (id: string) => w.anlagen.find((a) => a.id === id);
  const je = (pfad: string, antwort: (a: Anlage, suche: URLSearchParams) => unknown) =>
    get(`/sites/:site${pfad}`, ({ teile: t, suche }) => { const a = eine(t.site); return a && antwort(a, suche); });

  je('/telemetry', (a, q) => {
    const von = q.get('from');
    const bis = q.get('to');
    return messpunkte(a).filter((p) => (!von || Date.parse(p.ts) >= Date.parse(von)) && (!bis || Date.parse(p.ts) <= Date.parse(bis)));
  });
  je('/verbraucher', verbraucher);
  route('PUT', '/sites/:site/verbraucher/:entity/steuerart', ({ teile: t, koerper }): SteuerartErgebnis => {
    const neu: Steuerart = { ...(koerper as SteuerartWunsch), herkunft: 'policy' };
    const a = eine(t.site);
    if (a && t.entity === wallboxId(a)) {
      ladeArt.set(a.id, neu);
      ladeWahl.delete(a.id);
    }
    return { steuerart: neu, aktiv: true, verteilt: true };
  });
  route('PUT', '/sites/:site/rangliste', ({ teile: t, koerper }) => {
    const a = eine(t.site);
    if (!a) return undefined;
    raenge.set(a.id, (koerper as { eintraege: { art: string }[] }).eintraege.map((e) => e.art));
    return verbraucher(a);
  });
  je('/consumer-schedule', (): ConsumerSchedule => ({ planId: null, generatedAt: null, slotMinutes: 15, entities: [] }));
  je('/consumer-overrides', () => []);
  je('/consumers', () => []);
  je('/charging-config', ladegrenze);
  je('/phase-protection', phasen);
  route('PUT', '/sites/:site/charging-frame', ({ teile: t, koerper }) => {
    const a = eine(t.site);
    if (!a) return undefined;
    const b = koerper as { gridLimitKw?: number; phaseProtection?: boolean; mainFuseA?: number };
    if (b.gridLimitKw != null) grenzen.set(a.id, { ...grenzen.get(a.id), gridLimitKw: b.gridLimitKw });
    if (b.phaseProtection != null || b.mainFuseA != null) {
      const alt = phasenschutz.get(a.id) ?? { an: false, sicherungA: null };
      phasenschutz.set(a.id, { an: b.phaseProtection ?? alt.an, sicherungA: b.mainFuseA ?? alt.sicherungA });
    }
    return ladegrenze(a);
  });
  route('PUT', '/sites/:site/charging-config', ({ teile: t, koerper }) => {
    const a = eine(t.site);
    if (!a) return undefined;
    grenzen.set(a.id, { ...grenzen.get(a.id), ...(koerper as Partial<ChargingConfig>) });
    return ladegrenze(a);
  });
  je('/ocpp/transactions/economics', () => []);
  je('/fahrzeuge', () => ({ fahrzeuge: [] }));
  je('/scene', (): SiteScene => ({ scene: null, offen: [], message: null }));
  je('/steuerlogik/logiken', (): LogikListe => ({ darfBearbeiten: false, darfAnfragen: false, logiken: [] }));
  je('/steuerlogik', () => ({ logiken: [] }));
  je('/steuerlogik/bausteine', (): BausteinListe => ({ darfEinsetzen: false, darfSpeichern: false, bausteine: [] }));
  je('/steuerlogik/steuerweg', (): SteuerwegAntwort => ({
    darf: false,
    stand: {
      modus: 'alt', seit: null, boxArt: 'docker', boxKannMitlauf: false, boxKannScharf: false, regeln: [], schritte: [],
      geraeteModus: 'alt', geraeteSeit: null, boxKannSteuerarten: false, geraete: [],
    },
  }));
  get('/sites/:site/entities/:entity/history', ({ teile: t, suche }) => { const a = eine(t.site); return a && komponentenVerlauf(a, t.entity, (suche.get('range') ?? 'day') as HistoryRange, suche.get('at') ?? heute()); });
  get('/admin/sites/:site/steuerlogik', ({ teile: t }): SteuerlogikBlatt => ({ box: boxId(eine(t.site)!), boxKann: false, logiken: [] }));
}
