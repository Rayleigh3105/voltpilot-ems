/**
 * Steuerung, Meldungen und Befunde. Was ein Besucher umstellt, merkt sich nur dieser Aufruf - neu laden setzt
 * alles zurück.
 */
import type { Grundlast, SiteCharging, SiteInterventions } from '../../api';
import type { ChargingBoostResult } from '../../ladepunkte';
import type { CockpitLayoutResponse, CockpitLayoutDocument } from '../../cockpitLayout';
import type { Meldung } from '../../meldungenApi';
import { get, route } from '../netz';
import { lage, summe, tagesgang, type Anlage } from '../modell';
import type { Welt } from '../welten';
import { heute, plusTage, vorMinuten } from '../zeit';
import { STANDORT_ID, boxId, meldung, standortVon, still } from './anlagen';

const layouts = new Map<string, CockpitLayoutResponse>();

function layout(schluessel: string, surface: string): CockpitLayoutResponse {
  let l = layouts.get(schluessel);
  if (!l) {
    l = { surface, profil: null, presetLayout: null, tenantVorgabe: null, siteVorgabe: null, eigen: null, bausteine: [], darfVorgabe: false };
    layouts.set(schluessel, l);
  }
  return l;
}

function schicht(schluessel: string, surface: string, ebene: string | null, document: CockpitLayoutDocument | null): CockpitLayoutResponse {
  const l = layout(schluessel, surface);
  const wert = document && { document, updatedBy: 'Demo', updatedAt: vorMinuten(0) };
  if (ebene === 'eigen') l.eigen = wert;
  else if (surface === 'portfolio') l.tenantVorgabe = wert;
  else l.siteVorgabe = wert;
  return { ...l };
}

/** Was im Browser von Hand gewählt wurde, je Ladepunkt. */
const handeingriffe = new Map<string, 'voll' | 'pause'>();

function ladepunkte(a: Anlage): SiteCharging {
  if (!a.wallboxKw) return { budget: null, chargers: [] };
  const l = lage(a);
  const haus = a.lastArt === 'haus';
  const namen = haus ? ['Wallbox Carport'] : ['Ladepunkt Hof 1', 'Ladepunkt Hof 2'];
  const kw = l.ladenKw;
  const grenze = haus ? 22 : 100;
  return {
    budget: {
      deviceId: boxId(a), enabled: true, controlEnabled: true, connectorCount: namen.length, gridLimitKw: grenze, effLimitKw: grenze,
      marginPct: 10, minPowerKw: 4.2, budgetKw: grenze * 0.8, allocatedKw: kw, measuredKw: kw, reservedKw: 0,
      siteLoadKw: Math.max(0, l.loadKw - kw), siteGridKw: l.gridKw, budgetMode: 'metered',
      budgetNote: 'Die verfügbare Anschlussleistung wird auf die Ladepunkte verteilt.', safeDefaultKw: 4.2, safeDefaultHolds: true,
      safeWorstCaseKw: 12, maxHouseLoadKw: a.lastKw, surplusPolicy: 'sonne_zuerst', surplusActive: true, storagePriority: 'speicher_vor_auto', reportedAt: meldung(a),
    },
    chargers: namen.map((name, i) => {
      const id = `${a.id}-lp${i + 1}`;
      const wahl = i === 0 ? handeingriffe.get(id) : undefined;
      // Am ersten Punkt steckt immer ein Auto: außerhalb der Ladezeiten wartet es auf die Sonne, und „Schnell“ hat
      // zu jeder Uhrzeit etwas zu übersteuern.
      const laedt = i === 0 && wahl !== 'pause' && (wahl === 'voll' || kw > 0);
      const leistung = wahl === 'voll' ? a.wallboxKw : kw;
      return {
        deviceId: boxId(a), chargePointId: id, label: name, priority: i === 0, connected: true, ready: true,
        vendor: 'Wallbox', model: '11 kW', lastSeen: meldung(a), reportedAt: meldung(a), entityId: `${a.id}-wallbox`,
        connectors: [{
          connectorId: 1, status: laedt ? 'Charging' : i === 0 ? 'SuspendedEVSE' : 'Available', charging: i === 0, boost: wahl === 'voll',
          allocatedKw: laedt ? leistung : 0, powerKw: laedt ? leistung : 0,
          energyKwh: 1240 + i * 310, sessionKwh: i === 0 ? 6.8 : null, meteredAt: meldung(a), sessionSince: i === 0 ? vorMinuten(34) : null,
          readback: 'confirmed', commandStatus: 'accepted',
          reason: wahl === 'pause' ? 'handeingriff' : i === 0 && !laedt ? 'kein_ueberschuss' : null,
          reasonText: laedt ? 'Ladevorgang läuft.' : i === 0 ? 'Wartet auf Sonne' : 'Kein Fahrzeug angeschlossen.',
        }],
      };
    }),
  };
}

function meldungen(w: Welt, status: string | null): Meldung[] {
  if (status !== 'jetzt') return [];
  return w.anlagen.filter(still).map((a): Meldung => ({
    id: `${a.id}-m1`, kennzeichen: 'M-1', wertart: 'verbindung', schwere: 'stoerung' as Meldung['schwere'], anlageId: a.id, anlageName: a.name,
    standortId: standortVon(w, a).id, ausgeloestAm: meldung(a), zustand: 'offen' as Meldung['zustand'], wiederNormalAm: null,
    gesehenVon: null, gesehenAm: null, erledigtAm: null, bezugKennung: null,
  }));
}

/** Der Verbrauch zwischen 2 und 4 Uhr der letzten Nächte. */
function grundlast(a: Anlage, z: string): Grundlast | undefined {
  if (!a.lastKw) return undefined;
  const tage = z === 'monat' ? 30 : z === 'jahr' ? 90 : 7;
  const naechte = Array.from({ length: tage }, (_, i) => {
    const datum = plusTage(heute(), i - tage + 1);
    const w = tagesgang(a, datum).slice(8, 16);
    return { datum, status: 'gewertet' as const, w: Math.round((w.reduce((n, x) => n + x.loadKw - x.ladenKw, 0) / w.length) * 1000) };
  });
  const sortiert = naechte.map((n) => n.w).sort((x, y) => x - y);
  const typisch = sortiert[Math.floor(sortiert.length / 2)];
  const gestern = summe(a, plusTage(heute(), -1)).loadKwh;
  return {
    z: (z as Grundlast['z']), von: naechte[0].datum, bis: heute(), hausverbrauchGemessen: true, typischW: typisch,
    gewertet: naechte.length, mindestens: 4, luecken: 0, naechte, monate: [], kwhAmTag: (typisch * 24) / 1000,
    anteil: gestern ? Math.min(1, (typisch * 24) / 1000 / gestern) : null, vorperiodeW: Math.round(typisch * 1.04), stufe: null,
    teile: [], rest: null,
  };
}

export function registriereBedienung(w: Welt): void {
  const eine = (id: string) => w.anlagen.find((a) => a.id === id);
  const je = (pfad: string, antwort: (a: Anlage, suche: URLSearchParams) => unknown) =>
    get(`/sites/:site${pfad}`, ({ teile: t, suche }) => { const a = eine(t.site); return a && antwort(a, suche); });

  je('/chargers', ladepunkte);
  je('/interventions', (): SiteInterventions => ({ automationPaused: false, pausedUntil: null, interventions: [] }));
  je('/entity-strategies', () => ({}));
  je('/consumer-status', () => []);
  je('/flows', () => []);
  je('/rule-events', () => ({ recordingSince: '2026-03-02T09:00:00Z', countsToday: true, accuracySeconds: 15, rules: [], events: [] }));
  je('/suggestion-states', () => ({ states: [] }));
  je('/rollen/:rolle', () => ({ geraete: [] }));
  je('/anlagen-check', () => undefined);
  je('/pv-befunde', () => ({ befunde: [] }));
  je('/grundlast', (a, q) => grundlast(a, q.get('z') ?? 'woche'));
  je('/direktvermarktung', () => ({
    aktuell: null, geplant: null, partner: null, geplanterPartner: null, stand: null, verlaufKurz: [], katalog: [], darf: false, referenzFehlt: false,
  }));
  get('/strings/befunde', () => ({ befunde: [] }));
  get('/meldungen/zahl', () => {
    const offen = meldungen(w, 'jetzt').length;
    return { ungesehen: offen, dringend: offen > 0 };
  });
  get('/meldungen', ({ suche }) => ({ meldungen: meldungen(w, suche.get('status')) }));
  get('/standorte/:standort/ausfall', () => {
    const aus = w.anlagen.filter(still);
    return {
      standort_id: STANDORT_ID, boxen_gesamt: w.anlagen.length, boxen_ausgefallen: aus.length, messstellen_unvollstaendig: 0,
      boxen: aus.map((a) => ({ id: boxId(a), name: 'VoltPilot Box', seit: meldung(a), anlagen: [a.name] })), messstellen: [],
    };
  });

  je('/cockpit-layout', (a) => layout(a.id, 'anlage'));
  route('POST', '/sites/:site/charging-boost', ({ koerper }): ChargingBoostResult => {
    const { chargePointId, connectorId, action, cancel } = koerper as { chargePointId: string; connectorId: number; action?: 'voll' | 'pause'; cancel?: boolean };
    if (cancel) handeingriffe.delete(chargePointId);
    else handeingriffe.set(chargePointId, action ?? 'voll');
    return { chargePointId, connectorId, active: !cancel, requestedAt: new Date().toISOString(), note: 'Nur in der Demo.' };
  });
  route('PUT', '/sites/:site/cockpit-layout', ({ teile: t, suche, koerper }) => schicht(t.site, 'anlage', suche.get('layer'), koerper as CockpitLayoutDocument));
  route('DELETE', '/sites/:site/cockpit-layout', ({ teile: t, suche }) => schicht(t.site, 'anlage', suche.get('layer'), null));
  get('/tenant/cockpit-layout', ({ suche }) => layout('tenant', suche.get('surface') ?? 'portfolio'));
  route('PUT', '/tenant/cockpit-layout', ({ suche, koerper }) => schicht('tenant', suche.get('surface') ?? 'portfolio', suche.get('layer'), koerper as CockpitLayoutDocument));
  route('DELETE', '/tenant/cockpit-layout', ({ suche }) => schicht('tenant', suche.get('surface') ?? 'portfolio', suche.get('layer'), null));
}
