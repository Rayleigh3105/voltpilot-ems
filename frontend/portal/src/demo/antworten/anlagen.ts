/** Stammdaten, Geräte und die Lage der Anlagen - alles, was nicht eine Zeitreihe ist. */
import type {
  Device, EdgeVersion, Funktionen, Lage, Overview, OverviewSite, Selbstauskunft, SichtbareListe, Site, SiteAsset, SiteEntities,
  SiteEntity, SiteTopology, SiteUsageProfile, StandorteAmStichtag, TenantContext, Unternehmen,
} from '../../api';
import { ausstattungFaehigkeiten } from '../../ausstattung';
import { FAEHIGKEIT_PHASENSCHUTZ } from '../../phasenschutz';
import { derive } from '../../topology';
import { get } from '../netz';
import {
  AUFSCHLAG_CT, SPITZEN_RESERVE_PCT, bisJetzt, erzeugungKw, erzeugungKwh, hatGeld, lage as werte, speicherGesteuert, summe, tagesSumme, verbrauchGemessen, type Anlage,
} from '../modell';
import { LESER_RECHTE, VERWALTER_RECHTE } from '../rechte';
import { standorte as demoStandorte, type DemoStandort, type Welt } from '../welten';
import { heute, iso, mitternacht, plusTage, vorMinuten } from '../zeit';
import type { Netzspannung } from '../../netzspannung';

export const boxId = (a: Anlage) => `${a.id}-box`;
export const STANDORT_ID = 'demo-standort';
export const BEREICH_ID = 'demo-bereich';
const START = '2026-03-02T09:00:00Z';

/** Wann sich die Anlage zuletzt gemeldet hat. */
export const meldung = (a: Anlage) => vorMinuten(a.stillSeitMin ?? 0.4);
export const still = (a: Anlage) => a.stillSeitMin != null;

export function site(a: Anlage): Site {
  return {
    id: a.id, name: a.name, biddingZone: 'DE-LU', latitude: a.ort.breite, longitude: a.ort.laenge, plantKind: a.plantKind,
    anzulegenderWertCtKwh: a.plantKind === 'direktvermarktung' ? 7.4 : null,
    tarifArt: 'dynamisch', tarifParamCtKwh: AUFSCHLAG_CT, netzladenErlaubt: a.zielKw != null,
    maxFeedInKw: a.pvKwp ? Math.round(a.pvKwp * 0.7) : a.bhkwKw || a.windKw || null,
    leistungspreisEurKw: a.zielKw ? 96 : null, abrechnungLeistung: a.zielKw ? 'jahr' : null,
    peakReserveSocPct: a.zielKw ? SPITZEN_RESERVE_PCT : null, inbetriebnahme: '2025-05-14',
  };
}

function device(a: Anlage): Device {
  return {
    id: boxId(a), siteId: a.id, externalRef: `VP-DEMO-${a.id.slice(5).toUpperCase()}`, kind: 'inverter', name: 'VoltPilot Box',
    status: 'active', lastSeenAt: meldung(a), createdAt: START, fuehrtAnlage: true, linkKind: 'kabel',
  };
}

const liste = <T>(w: Welt, eintraege: T[]): SichtbareListe<T> => ({
  eintraege, teilansicht: { sichtbar: w.anlagen.length, gesamt: w.anlagen.length },
});

interface Messung { channel: string; unit: string; role: string; primary: boolean; value: number | null }
interface Teil { id: string; entityType: string; typeLabel: string; role: string; category: string; label: string; control: boolean; measures: Messung[] }

/**
 * Das Geräteprofil der Demo: die Kanäle, die die Box vom Speicher selbst liest. Leistungen mit Bedeutung liefert
 * sie in kW, auch wo das Profil W nennt.
 */
export const PROFIL_KANAELE = [
  { slug: 'solarleistung', label: 'Solarleistung', unit: 'W', meaning: 'solar' },
  { slug: 'verbrauch', label: 'Verbrauch', unit: 'W', meaning: 'consumption' },
  { slug: 'netzleistung', label: 'Netzleistung', unit: 'W', meaning: 'grid' },
  { slug: 'batterieleistung', label: 'Batterieleistung', unit: 'W', meaning: 'battery' },
  { slug: 'ladestand', label: 'Ladestand', unit: '%', meaning: 'soc' },
  { slug: 'batterietemperatur', label: 'Batterietemperatur', unit: '°C', meaning: 'temperature' },
] as const;

/** Die Komponenten einer Anlage, wie die Box sie melden würde. Beim Windpark gibt es nur den Netzanschluss. */
export function teile(a: Anlage): Teil[] {
  const w = werte(a);
  const messung = (channel: string, unit: string, role: string, value: number | null): Messung =>
    ({ channel, unit, role, primary: true, value: still(a) ? null : value });
  const teil = (rest: string, entityType: string, typeLabel: string, role: string, category: string, label: string, control: boolean, measures: Messung[]): Teil =>
    ({ id: `${a.id}-${rest}`, entityType, typeLabel, role, category, label, control, measures });
  const out: Teil[] = [];
  if (a.akkuKwh) {
    const eigene = { solar: w.pvKw, consumption: w.loadKw, grid: w.gridKw, battery: w.battKw, soc: w.socPct, temperature: 21.4 };
    out.push(teil('speicher', 'battery-hybrid', 'Hybridspeicher', 'storage', 'storage', a.profil ? 'Sungrow SH10RT' : 'Speicher', !a.profil, [
      ...(a.pvKwp ? [messung('pv_power_kw', 'kW', 'pv', w.pvKw)] : []),
      messung('battery_power_kw', 'kW', 'storage', w.battKw),
      messung('soc_pct', '%', 'storage', w.socPct),
      ...(a.profil
        ? PROFIL_KANAELE.map((k) => messung(k.slug, k.unit === 'W' ? 'kW' : k.unit, '', eigene[k.meaning]))
        : []),
    ]));
  } else if (a.pvKwp) {
    out.push(teil('pv', 'pv-inverter', 'Wechselrichter', 'pv', 'producer', 'Wechselrichter', false, [
      messung('pv_power_kw', 'kW', 'pv', w.pvKw),
    ]));
  }
  if (a.lastKw) {
    // Wie bei einer echten Anlage: alles hinter dem Anschluss, die Ladepunkte darin.
    out.push(teil('haus', 'house-load', 'Hausverbrauch', 'consumer', 'consumer', 'Hausverbrauch', false, [messung('power_kw', 'kW', 'consumer', w.loadKw)]));
  }
  // Biogas misst keinen Netzpunkt (so sagt es das Cockpit), gemessen sind die Motoren.
  out.push(a.bhkwKw
    ? teil('motoren', 'chp', 'Blockheizkraftwerk', 'producer', 'producer', 'Motoren', false, [messung('power_kw', 'kW', 'pv', w.genKw)])
    : teil('netz', 'grid-meter', 'Netzanschluss', 'grid', 'meter', 'Netzanschluss', false, [messung('power_kw', 'kW', 'grid', w.gridKw)]));
  if (a.wallboxKw) {
    out.push(teil('wallbox', 'ev-charger', 'Ladepunkt', 'consumer', 'consumer', a.lastArt === 'haus' ? 'Wallbox Carport' : 'Ladepark Hof', true, [
      messung('power_kw', 'kW', 'consumer', w.ladenKw),
    ]));
    // Ein Betrieb hat zwei Ladepunkte; jeder ist seine eigene Komponente, sonst zählt eine Leistung doppelt.
    if (a.lastArt !== 'haus') {
      out.push(teil('wallbox-2', 'ev-charger', 'Ladepunkt', 'consumer', 'consumer', 'Ladepunkt Hof 2', true, [messung('power_kw', 'kW', 'consumer', 0)]));
    }
  }
  return out;
}

function entities(a: Anlage): SiteEntities {
  const gemeldet = meldung(a);
  return {
    registry: { revision: '1', composedAt: START, deviceId: boxId(a), reportedRevision: '1', reportedAt: gemeldet },
    entities: teile(a).map((t): SiteEntity => ({
      id: t.id, entityType: t.entityType, typeLabel: t.typeLabel, role: t.role, label: t.label, control: t.control, deviceId: boxId(a),
      capabilities: {
        measure: t.measures.map(({ channel, unit }) => ({ channel, unit })),
        ...(t.control ? { actuate: [{ command: 'set_power', min: -a.akkuKw || 0, max: a.akkuKw || a.wallboxKw }] } : {}),
      },
      guards: t.entityType === 'battery-hybrid'
        ? { limits: { soc_min_pct: 10, soc_max_pct: 95 }, failsafe: { behavior: 'self-consumption' } }
        : null,
      syncStatus: 'in_sync',
      ...(a.profil && t.entityType === 'battery-hybrid' ? { communication: 'modbus_profil', nurGelesen: true } : {}),
      observed: { health: still(a) ? 'stale' : 'ok', lastTelemetryAt: gemeldet, channels: t.measures.map((m) => m.channel), appliedType: t.entityType, reportedAt: gemeldet },
      edgeSourceId: null,
    })),
    // Haus Ulmenrain hat den Zähler, der jede Phase misst.
    localSetup: a.id === 'demo-ulmenrain' ? [{
      id: `${a.id}-zaehler`, kind: 'source', role: 'grid-meter', brand: 'Shelly', model: 'shelly-pro-3em', label: null,
      reportedAt: gemeldet, adoptedEntityId: `${a.id}-netz`,
    }] : [],
    staleOnDevice: [],
  };
}

function topology(a: Anlage): SiteTopology {
  const health = still(a) ? 'stale' : 'ok';
  const e = teile(a).map((t) => ({
    id: t.id, entityType: t.entityType, type: t.entityType, typeLabel: t.typeLabel, label: t.label, category: t.category, health,
    capabilities: t.measures,
  }));
  return { schemaVersion: '1.0', entities: e, topology: derive({ entities: e }) };
}

function assets(a: Anlage): SiteAsset[] {
  const leer = {
    deviceId: boxId(a), capacityKwh: null, maxChargeKw: null, maxDischargeKw: null, roundtripEfficiencyPct: null,
    speicherschonung: null, pvCapacityKwp: null, moduleCount: null, azimuthDeg: null, tiltDeg: null, bhkwCapacityKw: null,
    commissionedOn: '2025-05-14', registry: null, registryUnitId: null, registryFetchedAt: null,
  };
  return [
    ...(a.akkuKwh ? [{ ...leer, id: `${a.id}-a-speicher`, type: 'battery', capacityKwh: a.akkuKwh, maxChargeKw: a.akkuKw, maxDischargeKw: a.akkuKw, roundtripEfficiencyPct: 92, speicherschonung: 'ausgewogen' }] : []),
    ...(a.pvKwp ? [{ ...leer, id: `${a.id}-a-pv`, type: 'pv', pvCapacityKwp: a.pvKwp, moduleCount: Math.round(a.pvKwp / 0.43), azimuthDeg: 180, tiltDeg: 30 }] : []),
    ...(a.bhkwKw ? [{ ...leer, id: `${a.id}-a-bhkw`, type: 'bhkw', bhkwCapacityKw: a.bhkwKw }] : []),
  ];
}

const adresse = (a: Anlage) => ({ strasse: a.ort.strasse, plz: a.ort.plz, ort: a.ort.ort, land: 'DE' as const });

export const standortVon = (w: Welt, a: Anlage): DemoStandort => demoStandorte(w).find((s) => s.anlagen.includes(a))!;

function lageVon(a: Anlage): Lage {
  const w = werte(a);
  return {
    zustand: still(a) ? 'box_nicht_verbunden' : 'aktuell',
    standBis: meldung(a), von: still(a) ? meldung(a) : null, seit: still(a) ? meldung(a) : null,
    ursache: still(a) ? 'verbindung' : null, restMinuten: null, quelle: null, verlaufBis: meldung(a),
    jetzt: still(a) ? null : {
      ts: meldung(a), pvKw: erzeugungKw(a, w), loadKw: verbrauchGemessen(a) ? w.loadKw : null, gridKw: a.bhkwKw ? null : w.gridKw,
      battKw: a.akkuKwh ? w.battKw : null, socPct: w.socPct,
    },
  };
}

function overviewSite(w: Welt, a: Anlage): OverviewSite {
  const s = summe(a, heute(), bisJetzt(a));
  const jetzt = lageVon(a).jetzt;
  const t = teile(a);
  return {
    id: a.id, name: a.name, plantKind: a.plantKind, netzladenErlaubt: a.zielKw != null, batteryWithoutDevice: false,
    deviceCount: 1, onlineCount: still(a) ? 0 : 1, waitingCount: 0, worstStatus: still(a) ? 'stale' : 'online', lastSeenAt: meldung(a),
    // Die freigegebene Anlagenliste zeigt auch bei Biogas die Einspeisung, das Cockpit dort „ohne Messung“.
    live: jetzt && { ts: jetzt.ts, pvKw: jetzt.pvKw, loadKw: jetzt.loadKw, gridKw: werte(a).gridKw, socPct: jetzt.socPct },
    plannedSavingsTodayEur: speicherGesteuert(a) ? Math.round((s.ohneSpeicherEur - (s.stromkostenEur - s.einspeiseErloesEur)) * 100) / 100 : null,
    roleCounts: {
      pv: a.pvKwp ? 1 : 0, storage: a.akkuKwh ? 1 : 0, consumer: t.filter((x) => x.role === 'consumer').length, grid: a.bhkwKw ? 0 : 1,
    },
    energyToday: {
      pvKwh: erzeugungKwh(a, s), loadKwh: verbrauchGemessen(a) ? s.loadKwh : null,
      gridImportKwh: s.bezugKwh, gridExportKwh: s.einspeisungKwh,
    },
    storageCapacityKwh: a.akkuKwh || null,
    chargePointCount: a.wallboxKw ? (a.lastArt === 'haus' ? 1 : 2) : 0,
    anwendungen: speicherGesteuert(a) ? ['speicher_fahrplan', 'monitoring', 'marktoptimierung'] : ['monitoring'],
    standort: w.betriebsart === 'betreiber' ? null : (({ id, kurzzeichen, name }) => ({ id, kurzzeichen, name, gueltigAb: '2026-03-02' }))(standortVon(w, a)),
    lage: lageVon(a),
  };
}

function overview(w: Welt): Overview {
  const sites = w.anlagen.map((a) => overviewSite(w, a));
  const mitPlan = sites.filter((s) => s.plannedSavingsTodayEur != null);
  return {
    sites,
    totals: {
      sites: sites.length, devices: sites.length, online: sites.filter((s) => s.onlineCount > 0).length,
      liveSitesCovered: sites.filter((s) => s.live).length,
      plannedSavingsTodayEur: mitPlan.length ? mitPlan.reduce((n, s) => n + s.plannedSavingsTodayEur!, 0) : null,
      storageCapacityKwh: w.anlagen.reduce((n, a) => n + a.akkuKwh, 0) || null,
      storagePowerKw: w.anlagen.reduce((n, a) => n + a.akkuKw, 0) || null,
    },
    dailySavings: Array.from({ length: 14 }, (_, i) => {
      const day = plusTage(heute(), i - 13);
      return {
        day,
        savingsEur: w.anlagen.filter((a) => speicherGesteuert(a) && hatGeld(a)).reduce((n, a) => {
          const s = tagesSumme(a, day);
          return n + s.ohneSpeicherEur - (s.stromkostenEur - s.einspeiseErloesEur);
        }, 0),
      };
    }),
  };
}

function me(w: Welt): Selbstauskunft {
  const verwalter = w.rolle === 'kundenadministrator';
  const rechte = [...(verwalter ? VERWALTER_RECHTE : LESER_RECHTE)];
  return {
    kennung: 'demo', name: verwalter ? 'Demo' : 'Kundensicht', konto: 'benutzer', zustand: 'aktiv',
    kundenbereich: { id: BEREICH_ID, name: w.bereich },
    zugang: 'konto', rollen: [w.rolle], unternehmensweit: verwalter,
    standorte: demoStandorte(w).map((s) => ({
      id: s.id, kennzeichen: s.kurzzeichen, name: s.name, rollen: [w.rolle], umfang: null,
      ocpp_stufe: verwalter ? 'SITE_ADMIN' : 'keine', rechte,
    })),
    unternehmen_rechte: verwalter ? rechte : ['konto.eigenes'], kuenftig: [], text: null,
    teilansicht: {
      sichtbar: demoStandorte(w).length, gesamt: demoStandorte(w).length, unternehmensebene: verwalter, teilansicht: false, kopfzeile: null, export_kopfzeile: null,
      unternehmensweite_objekte: verwalter,
    },
    unterstuetzungen: { eigene: [], gewaehrte: [] },
    // Die Kundensicht verwaltet der Installateur: ihn nennt das Portal, wo das Recht fehlt.
    kundenadministratoren: verwalter ? [] : [{ kennung: 'demo-installateur', name: 'Elektro Falkenried' }],
  } as Selbstauskunft;
}

function standorte(w: Welt): StandorteAmStichtag {
  return {
    stichtag: heute(), nichtGezeigt: [], nochNichtZugeordnet: null,
    standorte: demoStandorte(w).map((s, i) => ({
      id: s.id, kurzzeichen: s.kurzzeichen, name: s.name, adresse: adresse(s.anlagen[0]), zeitzone: 'Europe/Berlin', zustand: 'aktiv',
      esFehlt: [], bestand: 'vorhanden', bestandText: null,
      anlagen: s.anlagen.map((x) => ({ id: x.id, name: x.name, gueltigAb: '2026-03-02', gueltigBis: null })),
      anlagenZahl: s.anlagen.length, gebaeudeZahl: 0, bereichZahl: 0, flaecheM2: w.misst ? (i === 0 ? 6400 : 1800) : null,
      flaecheQuelle: w.misst ? 'eingetragen' as never : null,
    })),
  };
}

const steuerbar = (a: Anlage) => speicherGesteuert(a) || a.wallboxKw > 0;
/** Die Sätze, wie der Server sie schreibt (`FunktionService`, `FunktionZustandAbleitung`). */
const GESTARTET = `Gestartet am ${START.slice(0, 10).split('-').reverse().join('.')}`;
const NICHT_EINGERICHTET = '\u2014 noch nicht eingerichtet';
const aufzaehlung = (namen: string[]) => (namen.length > 1 ? `${namen.slice(0, -1).join(', ')} und ${namen[namen.length - 1]}` : namen[0] ?? '');

function funktionen(w: Welt): Funktionen {
  const an = (wort: string, laeuft: number, gesamt: number) => ({ laeuft_an: laeuft, standorte: gesamt, text: `${wort} läuft an ${laeuft} von ${gesamt} Standorten` });
  const liste = demoStandorte(w).map((s) => ({ ...s, steuert: s.anlagen.some(steuerbar) }));
  return {
    unternehmen: {
      messen: an('Messen & Auswerten', w.misst ? liste.length : 0, liste.length),
      steuern: an('Steuern & Optimieren', liste.filter((s) => s.steuert).length, liste.length),
    },
    standorte: liste.map((s) => ({
      id: s.id, kurzzeichen: s.kurzzeichen, name: s.name, zeitzone: 'Europe/Berlin',
      messen: { zustand: (w.misst ? 'aktiv' : 'kein_objekt') as never, seit: w.misst ? START : null, text: w.misst ? GESTARTET : `Messen & Auswerten ${NICHT_EINGERICHTET}`, fehlt: [], datenlage: null },
      steuern: {
        zustand: (s.steuert ? 'aktiv' : 'kein_objekt') as never, seit: s.steuert ? START : null,
        text: s.steuert ? `Läuft mit ${aufzaehlung(s.anlagen.filter(steuerbar).map((a) => a.name))}` : `Steuern & Optimieren ${NICHT_EINGERICHTET}`,
        fehlt: [], aktionen: [],
        anlagen: s.anlagen.filter(steuerbar).map((a) => ({
          id: a.id, name: a.name,
          teilnahme: { zustand: 'aktiv' as never, seit: START, text: GESTARTET, uebernommen: false, pruefliste: [], fehlt: [], wege: [], aktionen: [] },
        })),
      },
    })),
  };
}

const ARBEITSWEISEN: readonly [string, string][] = [
  ['marktvermarktung', 'Marktoptimierung'], ['lastspitzenkappung', 'Lastspitzenkappung'],
  ['atypische-netznutzung', 'Hochlastzeiten meiden'], ['lastmanagement', 'Ladepark-Lastmanagement'],
];

/** Solarstrom hebt mittags die Spannung; L2 liegt am höchsten und wird dann „hoch“. */
function netzspannung(a: Anlage): Netzspannung {
  if (!a.pvKwp) return { quelle: null, phasen: [], tag: [] };
  const beginn = mitternacht(heute());
  const ende = Date.now() - (a.stillSeitMin ?? 0.4) * 60_000;
  const volt = (ms: number, phase: number) => {
    const stunde = (ms - beginn) / 3_600_000;
    const sonne = Math.max(0, Math.sin(((stunde - 6) / 14) * Math.PI));
    return Math.round((231 + 10 * sonne + [0, 6, 1][phase] + Math.sin(stunde * 2.7 + phase) * 0.8) * 10) / 10;
  };
  const tag: Netzspannung['tag'] = [];
  for (let ms = beginn; ms <= ende; ms += 15 * 60_000) tag.push({ zeit: iso(ms), volt: Math.max(volt(ms, 0), volt(ms, 1), volt(ms, 2)) });
  return {
    quelle: a.lastKw && (a.wallboxKw || a.lastArt === 'gewerbe') ? 'netzzaehler' : a.akkuKwh ? 'hybrid' : 'solar',
    phasen: (['L1', 'L2', 'L3'] as const).map((phase, i) => {
      const v = volt(ende, i);
      const ganz = Math.round(v);
      return { phase, volt: v, zeit: iso(ende), stufe: ganz > 253 ? 'sehr_hoch' : ganz > 242 ? 'hoch' : 'normal' };
    }),
    tag,
  };
}

export function registriereAnlagen(w: Welt): void {
  const eine = (id: string) => w.anlagen.find((a) => a.id === id);
  const je = (pfad: string, antwort: (a: Anlage) => unknown) =>
    get(`/sites/:site${pfad}`, ({ teile: t }) => { const a = eine(t.site); return a && antwort(a); });

  get('/me', () => me(w));
  get('/tenant-context', (): TenantContext => ({
    tenantId: BEREICH_ID, name: w.bereich, segment: w.kachel === 'zuhause' ? 'privat' : 'gewerbe', betriebsart: w.betriebsart,
    basis: w.kachel === 'zuhause' ? 'basis-zuhause' : 'basis-industrie', durchsetzung: false, gebuchteModule: [], buchbareModule: [],
  }));
  get('/overview', () => overview(w));
  get('/sites', () => liste(w, w.anlagen.map(site)));
  get('/devices', () => liste(w, w.anlagen.map(device)));
  get('/edge-versions', () => liste(w, w.anlagen.map((a): EdgeVersion => ({
    deviceId: boxId(a), siteId: a.id, coreVersion: null, paletteVersion: null, reportedAt: meldung(a),
    capabilities: ['data_sources', 'geraetesuche', FAEHIGKEIT_PHASENSCHUTZ],
  }))));
  get('/unternehmen', (): Unternehmen => ({
    zustand: w.misst ? 'angelegt' : 'nicht_angelegt', id: w.misst ? BEREICH_ID : null, name: w.misst ? w.bereich : null,
    kurzname: w.misst ? w.bereich : null, zeitzone: w.misst ? 'Europe/Berlin' : null, standortZahl: w.misst ? demoStandorte(w).length : 0,
    anlagenZahl: w.misst ? w.anlagen.length : 0, nochNichtZugeordnetZahl: 0,
  }));
  get('/funktionen', () => funktionen(w));
  get('/standorte', () => standorte(w));

  je('/entities', entities);
  je('/topology', topology);
  je('/assets', assets);
  je('/v2-entities', () => []);
  je('/ausstattung', (a) => ({
    arten: a.arten, quelle: 'angabe', angabe: { arten: a.arten, angegebenAm: START }, abgeleitet: [],
    faehigkeiten: ausstattungFaehigkeiten(a.arten),
  }));
  je('/netzspannung', netzspannung);
  je('/profile', (a): SiteUsageProfile => {
    const art = a.lastArt === 'haus' && a.lastKw ? 'private' : a.lastKw ? 'commercial' : 'producer';
    return {
      usageProfile: art, derivedProfile: art, override: null,
      emphasis: { money: 'prominent', peak: a.zielKw ? 'prominent' : 'visible', flow: 'prominent', devices: 'prominent' },
      signals: {
        hasStorage: a.akkuKwh > 0, hasPv: a.pvKwp > 0, hasControllableConsumer: a.wallboxKw > 0, hasEvCharger: a.wallboxKw > 0,
        activeStrategyNodeTypes: a.zielKw ? ['strategy_peak_shaving'] : [], plantKind: a.plantKind, hasLeistungspreis: a.zielKw != null,
      } as SiteUsageProfile['signals'],
    };
  });
  je('/profiles', (a) => ({
    profiles: ARBEITSWEISEN.map(([id, label]) => {
      const active = id === 'marktvermarktung' ? speicherGesteuert(a) && !a.zielKw : id === 'lastspitzenkappung' ? a.zielKw != null : id === 'lastmanagement' && a.wallboxKw > 22;
      return {
        id, label, active, state: active ? 'an' : 'aus', derivedActive: active, unlocks: { views: [], widgets: [], moneyStream: null },
        requirements: [], blockedReason: null, origin: 'masterdata', flowRef: null, gatedNodeTypes: [], gatedNodesEnabled: true,
        exklusivGruppe: id === 'lastmanagement' ? null : 'speicher', seit: START,
      };
    }),
    weitere: [],
  }));
  je('/sources', () => []);
  je('/lage', lageVon);
}

