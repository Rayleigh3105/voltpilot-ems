import { rechteSeed, sichtbareListe } from '../src/test/rollenFixtures';
/**
 * Fictional, frozen teaching data. Imported ONLY by /e2e/help.tsx.
 * No production API/auth fallback: the application bundle never imports this.
 */
import { ausstattungFaehigkeiten, type AusstattungArtId } from '../src/ausstattung';
import { biogasBefundApi } from '../src/biogasBefundApi';
import { biogasLageApi, type BiogasLage, type BiogasWert } from '../src/biogasLageApi';
import { api, type ErzeugerJetzt, type Funktionen, type Unternehmen } from '../src/api';
import { einheitPunkt, ERZEUGER_PUNKT } from '../src/erzeuger';
import { entitiesApi } from '../src/entitiesApi';
import { consumersApi } from '../src/consumers/consumersApi';
import { keycloak } from '../src/auth';
import { derive } from '../src/topology';
import { zustellwegeFixture } from './zustellwege-fixture';
import { modulKunde } from './modul-fixture';
import {
  ENGELHARDT_LAGEN,
  ERZEUGER_FAELLE,
  erzeugerBeispiel,
  vorgabeDetailBeispiel,
  vorgabenHeuteBeispiel,
  vorgabenVerlaufBeispiel,
  type EngelhardtLage,
  type ErzeugerFall,
} from '../src/test/erzeugerFixtures';
import type { HistoryRange } from '../src/api';
import type { GeraetMeldetAntwort } from '../src/geraetMeldet';
import { GRENZE_LAGEN, grenzeErzeuger, grenzeHeute, grenzeVorgaben, leistungsgrenzeBeispiel, type GrenzeLage } from '../src/test/leistungsgrenzeFixtures';

/** Stellt Motor 1 im Registerbild still: Zustand bereit, 0 kW; die Anlage erzeugt nur noch, was Motor 2 liefert. */
function motorStehtWennGewuenscht(j: ErzeugerJetzt, an: boolean): ErzeugerJetzt {
  if (!an) return j;
  const setze = (key: string, wert: number) => { j.werte[key] = { ...j.werte[key], wert }; };
  setze(einheitPunkt(1, 'zustand'), 1);
  setze(einheitPunkt(1, 'bits'), 0b0011);
  setze(einheitPunkt(1, 'p_ist_w'), 0);
  setze(einheitPunkt(1, 'p_soll_w'), 66_000);
  setze(ERZEUGER_PUNKT.pErzeugungW, 19_300);
  return j;
}

export const NOW = '2026-09-10T10:00:00.000Z';
const DAY = '2026-09-09T22:00:00.000Z';
const ts = (i: number) => new Date(new Date(DAY).getTime() + i * 900_000).toISOString();
export const site = {
  id: 'help-site', name: 'Sonnenhof', biddingZone: 'DE-LU', latitude: 48.137, longitude: 11.575,
  plantKind: 'eigenverbrauch', tarifArt: 'dynamisch', tarifParamCtKwh: 4.5, anzulegenderWertCtKwh: null,
  netzladenErlaubt: true, maxFeedInKw: 10, bezugspreisCtKwh: 29, einspeiseverguetungCtKwh: 8,
  leistungspreisEurKw: 80, abrechnung: 'jahr', socMinPct: 10, socMaxPct: 95,
};
// Scheibe S3 (Konzept `vp-fahrplan-eigenverbrauch-konzept`, Layout-Wächter
// 375 × 812): Festtarif + feste Vergütung + Netzladen aus klassiert `preisRolle`
// ausschließlich über den Stammdaten-Rückfall (dieser Lauf trägt noch keine
// importPriceCtKwh/exportValueCtKwh-Felder, §5.3 „ältere Läufe") als die
// Sonnen-Erzählung - ohne den geteilten Lauf/Plan zu verändern, den andere
// Spezifikationen (z. B. die Reiterleiste `fahrplan`/`marktpreise`/`wetter`)
// an `help-site`s dynamischem Tarif messen.
export const siteSonne = {
  ...site,
  id: 'help-site-2',
  name: 'Werkstatt am Bach',
  tarifArt: 'fest' as const,
  // `site.tarifParamCtKwh` (4,5) ist der Aufschlag des DYNAMISCHEN Tarifs von
  // `help-site` - für einen festen Tarif ist dasselbe Feld der volle Preis
  // (`fahrplanAnnahmen.planAnnahmen`), 30 ct trifft die Konzept-Beispiele.
  tarifParamCtKwh: 30,
  netzladenErlaubt: false,
};
export const sites = [site, siteSonne];
export const devices = sites.map((s, i) => ({
  id: i ? 'help-box-2' : 'help-box', siteId: s.id, externalRef: i ? 'VP-DEMO-0002' : 'VP-DEMO-0001',
  kind: 'inverter', name: 'VoltPilot Box', status: 'active', lastSeenAt: NOW, createdAt: '2026-08-01T10:00:00Z',
}));

const measures = [
  { channel: 'pv_power_kw', unit: 'kW', role: 'pv', primary: true, value: 6.2 },
  { channel: 'battery_power_kw', unit: 'kW', role: 'storage', primary: true, value: 2.2 },
  { channel: 'soc_pct', unit: '%', role: 'storage', primary: true, value: 64 },
  { channel: 'load_kw', unit: 'kW', role: 'consumer', primary: true, value: 4 },
];
const definitions = [
  { id: 'help-battery', entityType: 'battery-hybrid', typeLabel: 'Hybridspeicher', role: 'storage', category: 'storage', label: 'Speicher Scheune', control: true, measures },
  { id: 'help-grid', entityType: 'grid-meter', typeLabel: 'Netzanschluss', role: 'grid', category: 'meter', label: 'Netzanschluss', control: false,
    measures: [{ channel: 'power_kw', unit: 'kW', role: 'grid', primary: true, value: 0 }] },
];
export const entities = definitions.map((d) => ({
  ...d, deviceId: 'help-box', capabilities: { measure: d.measures.map(({ channel, unit }) => ({ channel, unit })),
    ...(d.control ? { actuate: [{ command: 'set_power', min: -10, max: 10 }] } : {}) },
  guards: { limits: { soc_min_pct: 10, soc_max_pct: 95 }, failsafe: { behavior: 'self-consumption' } },
  syncStatus: 'in_sync', observed: { health: 'ok', lastTelemetryAt: NOW, reportedAt: NOW,
    channels: d.measures.map((m) => m.channel), appliedType: d.entityType }, edgeSourceId: null,
}));
const wallboxEntity = { ...entities[1], id: 'help-wallbox', entityType: 'ev-charger', typeLabel: 'Ladepunkt', role: 'consumer',
  category: 'consumer', label: 'Wallbox Garage', control: true };
const localSetup = [{ id: 'inverter', kind: 'inverter', role: 'storage', brand: 'deye', model: 'SUN-12K-SG04LP3-EU',
  family: 'deye-sg04lp3', label: 'Speicher Scheune', reportedAt: NOW, adoptedEntityId: 'help-battery',
  communication: 'solarman_v5', host: '192.0.2.10', port: 8899, serial: '1234567890' }];
const topology = {
  schemaVersion: '1.0', entities: definitions.map((d) => ({ ...d, health: 'ok', capabilities: d.measures })),
  topology: derive({ entities: definitions.map((d) => ({ ...d, type: d.entityType, health: 'ok', capabilities: d.measures })) }),
};
const asset = { id: 'help-asset', type: 'battery', deviceId: 'help-box', capacityKwh: 20,
  maxChargeKw: 10, maxDischargeKw: 10, roundtripEfficiencyPct: 92, speicherschonung: 'ausgewogen',
  pvCapacityKwp: null, moduleCount: null, azimuthDeg: null, tiltDeg: null, commissionedOn: null, registry: null, registryUnitId: null, registryFetchedAt: null };

const slots = Array.from({ length: 96 }, (_, i) => {
  const hour = i / 4;
  const pvKw = Math.max(0, Math.sin((hour - 6) * Math.PI / 12)) * 8;
  const loadKw = 1.2 + (hour > 17 && hour < 22 ? 2.2 : 0.8);
  const batteryKw = hour >= 10 && hour < 15 ? 2.2 : hour >= 18 && hour < 22 ? -2.2 : 0;
  const priceEurMwh = 65 + 35 * Math.cos((hour - 19) * Math.PI / 12);
  return { start: ts(i), batteryKw, pvKw, loadKw, gridKw: loadKw + batteryKw - pvKw,
    socPct: Math.min(92, Math.max(24, 28 + (hour >= 10 ? Math.min(hour - 10, 5) * 12 : 0) - Math.max(0, hour - 18) * 10)),
    priceEurMwh, costEur: 0.08, baselineCostEur: 0.11, curtailKw: 0, slotRole: batteryKw > 0 ? 'pv_speichern' : batteryKw < 0 ? 'eigenverbrauch' : 'warten',
    measuredLoadKw: i <= 48 ? loadKw : null, measuredPvKw: i <= 48 ? pvKw : null };
});
const plan = { planId: 'help-plan', deviceId: 'help-box', generatedAt: NOW, slotMinutes: 15,
  savingsEur: 2.88, bankedValueEur: 0.6, socStartPct: 28, socEndPct: 28, peakTargetKw: 8,
  effectiveFloorSocPct: 10, fallback14a: false, slots };
// Die Prognose (Konzept vp-prognosen-konzept): dieselbe Tageskurve wie `slots`
// (Sonne 6-18 Uhr, Grundlast + Abendspitze 17-22 Uhr), nur über mehrere Tage
// fortgesetzt - heute/morgen viertelstündlich, danach als Ausblick stündlich.
const pvKwAt = (hour: number) => Math.max(0, Math.sin(((hour - 6) * Math.PI) / 12)) * 8;
const loadKwAt = (hour: number) => 1.2 + (hour > 17 && hour < 22 ? 2.2 : 0.8);
const forecastViertel = (vonI: number, bisI: number, fn: (h: number) => number) =>
  Array.from({ length: bisI - vonI }, (_, k) => {
    const i = vonI + k;
    return { ts: ts(i), valueKw: Math.round(fn((i / 4) % 24) * 1000) / 1000 };
  });
const forecastStunden = (vonTag: number, bisTag: number, fn: (h: number) => number) => {
  const out: { ts: string; valueKw: number }[] = [];
  for (let tag = vonTag; tag < bisTag; tag++) {
    for (let h = 0; h < 24; h++) {
      out.push({ ts: new Date(new Date(DAY).getTime() + (tag * 24 + h) * 3600_000).toISOString(), valueKw: Math.round(fn(h) * 1000) / 1000 });
    }
  }
  return out;
};
const buckets = slots.slice(0, 49).map((s) => ({
  start: s.start, pvKwh: s.pvKw / 4, loadKwh: s.loadKw / 4,
  gridImportKwh: Math.max(0, s.gridKw) / 4, gridExportKwh: Math.max(0, -s.gridKw) / 4,
  batteryChargeKwh: Math.max(0, s.batteryKw) / 4, batteryDischargeKwh: Math.max(0, -s.batteryKw) / 4,
  socMinPct: s.socPct, socMaxPct: s.socPct, socLastPct: s.socPct, priceEurMwh: s.priceEurMwh, costEur: s.costEur,
}));
const history = { range: 'day', from: DAY, to: '2026-09-10T22:00:00Z', bucketMinutes: 15, buckets,
  totals: { consumptionKwh: 25, pvGenerationKwh: 30.5, gridImportKwh: 8.7, gridExportKwh: 5.2,
    gridCostEur: 2.52, tarifArt: 'dynamisch', batterySavingsPlannedEur: 2.88, autarkiePct: 65.2, eigenverbrauchPct: 82.9 },
  protocol: [], plan: [],
  coverage: { firstDataAt: '2026-08-01T10:00:00Z', lastDataAt: NOW, expectedFrom: DAY, expectedTo: NOW,
    expectedBuckets: 49, measuredBuckets: 49, gaps: 0, resolutionMinutes: 15 },
};
const peak = { leistungspreisEurKw: 80, abrechnung: 'jahr', periodStart: '2026-01-01', peakKw: 8,
  baselinePeakKw: 11.5, avoidedKw: 3.5, avoidedEur: 280,
  history: [{ periodStart: '2026-01-01', peakKw: 8, baselinePeakKw: 11.5, avoidedKw: 3.5, avoidedEur: 280 }] };
// The chart and ledger use the same fictional totals.
const moneySeries = buckets.map((b) => {
  const einspeiseErloesEur = .42 * b.gridExportKwh / buckets.reduce((sum, row) => sum + row.gridExportKwh, 0);
  const eigenverbrauchsWertEur = 4.73 * b.loadKwh / buckets.reduce((sum, row) => sum + row.loadKwh, 0);
  const stromkostenEur = 2.52 * b.gridImportKwh / buckets.reduce((sum, row) => sum + row.gridImportKwh, 0);
  return { start: b.start, einspeiseErloesEur, eigenverbrauchsWertEur, stromkostenEur,
    nettoEur: einspeiseErloesEur + eigenverbrauchsWertEur - stromkostenEur };
});
const money = { siteId: site.id, id: site.id, name: site.name, range: 'day', from: DAY, to: NOW,
  plantKind: site.plantKind, tarifArt: site.tarifArt, tarifParamCtKwh: 4.5, tarifPriced: true,
  coveredSlots: 49, firstCoveredDate: '2026-08-01', reason: null, einspeiseErloesEur: 0.42,
  eigenverbrauchsWertEur: 4.73, stromkostenEur: 2.52, nettoErgebnisEur: 2.63, savedEur: 2.88,
  baselineEur: 5.4, actualEur: 2.52, arbitrageEur: 0.7, pvShiftEur: 2.18,
  marktpraemieEur: null, bezugspreisCtKwh: 29, realizedExportCtKwh: 8, marketValueSolarCtKwh: 6,
  marketValueProvisional: true, bezogenKwh: 8.7, eingespeistKwh: 5.2, selbstverbrauchKwh: 16.3, batterieBewegtKwh: 4.4,
  gesamtertragEur: 5.15, peakShaving: peak, batteryCapacityKwh: 20, socPct: 64,
  series: moneySeries,
  daily: [], dailySaved: [{ day: '2026-09-10', savedEur: 2.88 }], months: [], batteryInvestmentEur: null, paybackYears: null };
const overview = { sites: sites.map((s) => ({ ...s, deviceCount: 1, onlineCount: 1, waitingCount: 0,
  worstStatus: 'online', lastSeenAt: NOW, batteryWithoutDevice: false,
  live: { ts: NOW, pvKw: 6.2, loadKw: 4, gridKw: 0, socPct: 64 }, plannedSavingsTodayEur: 2.88,
  roleCounts: { pv: 1, storage: 1, consumer: 1, grid: 1 }, energyToday: { pvKwh: 30.5, loadKwh: 25, gridImportKwh: 8.7, gridExportKwh: 5.2 },
  anwendungen: ['speicher_fahrplan', 'monitoring', 'marktoptimierung'] })),
  totals: { sites: 2, devices: 2, online: 2, liveSitesCovered: 2, plannedSavingsTodayEur: 5.76, storageCapacityKwh: 40, storagePowerKw: 20 }, dailySavings: [] };
const charging = { budget: { deviceId: 'help-box', enabled: true, controlEnabled: true, connectorCount: 2,
  gridLimitKw: 22, effLimitKw: 22, marginPct: 10, minPowerKw: 1.4, budgetKw: 17.2, allocatedKw: 1.4,
  measuredKw: 1.4, reservedKw: 0, siteLoadKw: 2.6, siteGridKw: 0, budgetMode: 'metered',
  budgetNote: 'Die verfügbare Anschlussleistung wird auf die Ladepunkte verteilt.', safeDefaultKw: 3.7,
  safeDefaultHolds: true, safeWorstCaseKw: 10, maxHouseLoadKw: 2.6, surplusPolicy: 'sonne_zuerst',
  surplusKw: 1.4, surplusTotalKw: 3.6, surplusBatteryKw: 2.2, surplusActive: true, storagePriority: 'speicher_vor_auto', reportedAt: NOW },
  chargers: ['Carport', 'Werkstatt'].map((name, i) => ({
    deviceId: 'help-box', chargePointId: 'CP-' + name.toUpperCase(), label: 'Wallbox ' + name, priority: i === 0,
    connected: true, ready: true, vendor: 'KEBA', model: 'P30', lastSeen: NOW, reportedAt: NOW,
    connectors: [{ connectorId: 1, status: i ? 'Available' : 'Charging', charging: i === 0,
      allocatedKw: i ? 0 : 1.4, powerKw: i ? 0 : 1.4, energyKwh: 123.4, sessionKwh: i ? null : 1.05,
      meteredAt: NOW, sessionSince: i ? null : '2026-09-10T09:15:00Z', readback: 'confirmed', commandStatus: 'accepted',
      reasonText: i ? 'Kein Fahrzeug angeschlossen.' : 'Ladevorgang läuft.' }],
  })),
};

/**
 * Ein kleiner Gerätekatalog für die Hilfe-Aufnahmen des „Gerät hinzufügen"-Wegs.
 * Marken, Modelle und Felder wie im echten Katalog; die Adressen der Anlage
 * bleiben fiktiv (192.0.2.x).
 */
const feld = (key: string, label: string, help: string) => ({ key, label, type: 'text', required: true, help });
const port = (n: number) => ({ key: 'port', label: 'Port', type: 'number', default: n });
const solarman = {
  communication: 'solarman_v5', communicationLabel: 'Solarman-V5 (WiFi-Datenlogger, TCP 8899)',
  transportSchema: [
    feld('ip', 'IP-Adresse des Datenloggers', 'Die IP des WiFi-Sticks (LSW3) im lokalen Netz, z. B. 192.168.0.28.'),
    feld('serial', 'Datenlogger-Seriennummer', 'Die Seriennummer des Datenloggers (nicht des Wechselrichters!) - z. B. aus dem WLAN-Namen AP_<Seriennummer> oder der Logger-Statusseite.'),
    port(8899), { key: 'unit_id', label: 'Modbus-Slave-ID', type: 'number', default: 1 },
  ],
};
const kaco = {
  communication: 'kaco_http', communicationLabel: 'App-Schnittstelle der Kommunikationseinheit (HTTP 8484)',
  transportSchema: [feld('ip', 'IP-Adresse der Kommunikationseinheit', 'Die IP des WLAN-/LAN-Sticks am Wechselrichter (nicht die des Wechselrichters selbst).'), port(8484)],
};
const vorlage = (o: Record<string, unknown>) => ({ kind: 'builtin', version: 1, deviceType: 'inverter', ...o });
const katalog = [
  ...['SUN-5K-SG04LP3-EU', 'SUN-8K-SG04LP3-EU', 'SUN-12K-SG04LP3-EU'].map((m) => vorlage({ templateRef: `builtin:deye:${m.toLowerCase()}`, brand: 'deye', brandLabel: 'Deye',
    model: m.toLowerCase(), modelLabel: m, family: 'deye-sg04lp3', familyLabel: 'Hybrid, 3-phasig', ratedKw: Number(m.split('-')[1].replace('K', '')), ...solarman })),
  ...['blueplanet hybrid 10.0 NH3 M3', 'blueplanet 15.0 NX3 M2'].map((m) => vorlage({ templateRef: `builtin:kaco:${m.toLowerCase().replace(/ /g, '-')}`, brand: 'kaco', brandLabel: 'KACO',
    model: m.toLowerCase(), modelLabel: m, ...kaco })),
  vorlage({ templateRef: 'builtin:fronius:gen24', brand: 'fronius', brandLabel: 'Fronius', model: 'gen24', modelLabel: 'Fronius GEN24 / Symo / Primo',
    communication: 'fronius_solar_api', communicationLabel: 'Solar API (HTTP)',
    transportSchema: [feld('ip', 'IP-Adresse des Wechselrichters', 'Die IP des Fronius-Wechselrichters im lokalen Netz. Die Solar API muss in der Weboberfläche des Wechselrichters aktiviert sein.'), port(80)] }),
  vorlage({ templateRef: 'builtin:go-e:charger', brand: 'go-e', brandLabel: 'go-e', model: 'charger', modelLabel: 'go-e Charger', deviceType: 'wallbox',
    communication: 'goe_http_api', communicationLabel: 'go-e HTTP API v2 (HTTP/JSON)',
    transportSchema: [feld('ip', 'IP-Adresse der Wallbox', 'Die IP der go-e-Wallbox im lokalen Netz. Die lokale HTTP-API (v2) muss in der go-e-App aktiviert sein.'), port(80)] }),
  vorlage({ templateRef: 'builtin:shelly:relais', brand: 'shelly', brandLabel: 'Shelly', model: 'relais', modelLabel: 'Shelly Relais / Schaltaktor', deviceType: 'switch',
    communication: 'shelly_http', communicationLabel: 'Shelly HTTP API (lokal)',
    transportSchema: [feld('ip', 'IP-Adresse des Shelly', 'Die IP des Shelly im lokalen Netz; der Passwortschutz der Shelly-Weboberfläche muss AUS sein.'), port(80)] }),
];

export function installHelpFixtures() {
  const params = new URLSearchParams(location.search);
  const empty = params.get('state') === 'empty';
  const error = params.get('state') === 'error';
  const single = params.get('state') === 'single';
  const admin = params.get('state') === 'admin';
  // Captain-Befund (vp-aufbau-hinweise): eine frisch verbundene Box, bevor das Portal je einen Stand
  // angewandt hat - `held` ohne `appliedAt` statt der sonst eingespielten `in_sync`-Fassung.
  const haltNeu = params.get('halt') === 'neu';
  // Plattform-Sicht MIT Anlagen (technische Ebene des Aufbaus: Rollen & Zuordnung, „Komponente anlegen“).
  const technik = params.get('technik') === '1';
  // Ein Privatkunde, dessen Standort so heißt wie seine Adresse, mit langen Gerätenamen (Layout-Wächter).
  if (technik) sessionStorage.setItem('vp-tenant-override', 'help-tenant');
  // Die Geld-Kachel des Fahrplans („Heute geplant") mit Vorzeichen: `geld=minus` plant −3,25 €, `geld=plus` +3,25 €.
  const geldFall = params.get('geld');
  const geld = geldFall === 'minus' || geldFall === 'plus'
    ? { savedEur: geldFall === 'minus' ? -0.4 : 0.4, savedSteuerungEur: geldFall === 'minus' ? -0.4 : 0.4, savedSpeicherEur: 0, steuerungSplitReason: null, steuerungPlannedEur: geldFall === 'minus' ? -3.25 : 3.25 }
    : {};
  const lang = params.get('lang') === '1';
  // Eine Wallbox an der Anlage (`ev-charger`): schaltet in der Fahrplan-Seite die Wallbox-Hinweiszeile frei.
  const wallbox = params.get('wallbox') === '1';
  if (lang) {
    Object.assign(sites[0], { name: 'Sandgrabener Straße 10a' });
    // Das lange Kundenwort aus dem Betrieb: ein einziges Wort breiter als eine Rollen-Karte.
    for (const e of [definitions[1], entities[1], topology.entities[1]]) e.label = 'Netzanschlusszähler';
  }
  // Die Eigenverbrauchs-Fassung des Cockpits (ohne Marktoptimierung) für Browserprüfungen.
  const eigen = params.get('betrieb') === 'eigen';
  // Die Steuerzeile mit Abweichung (Konzept b1, `cockpit-steuerzeile.spec.ts`): der Speicher gibt laut
  // Auftrag 0,3 kW ab (Folge-Modus, nach Solar verbleibender Verbrauch 0,8 kW), die Einspeisegrenze ist
  // 75 kW, im Wechselrichter stehen 70 kW - dieselbe Lage wie im Screenshot des Captains vom 20.10.2026.
  const abweichung = params.get('steuerung') === 'abweichung';
  // Eine Erzeugeranlage an einer Anlagensteuerung (EZ-8, `cockpit-erzeuger.spec.ts`): `buettner` =
  // Biogas mit zwei Motoren, Netzbetreiber 60 %, Direktvermarkter ruft ab, kein Netzpunkt (EW-16 C);
  // `gore` = PV mit drei Wechselrichtern, Nulleinspeisung, Leitstelle getrennt. Ohne Speicher und Plan.
  // `engelhardt&lage=nb|dv|dv-unter-nb|not-aus` = Biogas mit einem MAN, luox über die VoltPilot-Box (Konzept Engelhardt).
  const erzParam = params.get('erzeuger');
  const erzFall: ErzeugerFall | null = ERZEUGER_FAELLE.find((f) => f === erzParam) ?? null;
  const erzLage: EngelhardtLage = ENGELHARDT_LAGEN.find((l) => l === params.get('lage')) ?? 'nb';
  // `engelhardt&grenze=<Lage>` („Leistung begrenzen“, `src/test/leistungsgrenzeFixtures.ts`): derselbe Motor mit dem
  // Regler; `window.__grenze('gesperrt')` wechselt die Lage, der nächste Takt zeigt sie.
  let grenzeLage: GrenzeLage | null = erzFall === 'engelhardt' ? GRENZE_LAGEN.find((l) => l === params.get('grenze')) ?? null : null;
  Object.assign(window, { __grenze: (l: GrenzeLage) => { grenzeLage = l; } });
  // `&biogas=steht` (Cockpit-Kachel „Motoren“, `cockpit-erzeuger.spec.ts`): Motor 1 steht im Registerbild (Zustand
  // „bereit“, 0 kW bei 66 kW Soll) und der Biogas-Dienst meldet den Befund dazu - nur ein Zustand, den es gibt.
  const biogasBefund = params.get('biogas');
  // Ohne Biogas-Fall meldet die Bühne weder Biogas-Bild noch Befund (kein Netz: ein ungesetzter Aufruf wäre ein Verbindungsfehler).
  (biogasLageApi as unknown as Record<string, unknown>).lage = async () => ({ geraetId: null, vorhanden: false, stand: 'keine_daten', gemessenAm: null, h2sGrenzePpm: null, gas: null, behaelter: [], antriebe: [], motoren: [] } satisfies BiogasLage);
  (biogasBefundApi as unknown as Record<string, unknown>).befunde = async () => ({ befunde: [] });
  if (erzFall === 'buettner' && biogasBefund === 'steht') {
    const seit = new Date(Date.now() - 40 * 60_000).toISOString();
    (biogasBefundApi as unknown as Record<string, unknown>).befunde = async () => ({
      befunde: [
        // 66 kW x 40 Minuten / 60 = 44 kWh
        { art: 'motor_steht', einheitName: 'Motor 1', einheitNr: 1, seit, sollKw: 66, fuellstandPct: 62, vollInMin: null, motorSteht: false, verlustKwh: 44,
          druckMbar: null, fackelStunden: null, methanPct: null, sauerstoffPct: null, h2sPpm: null, h2sGrenzePpm: null, gruende: null },
      ],
    });
  }
  // `&biogas=steht` zeigt auch „Gas und Behälter“ (VOE-293 Teil biogas-portal): Zahlen der Vorschau, Fermenter im üblichen Bereich.
  if (erzFall === 'buettner' && biogasBefund === 'steht') {
    const w = (wert: number | null, vorS = 30): BiogasWert => ({ wert, gemessenAm: wert == null ? null : new Date(Date.now() - vorS * 1000).toISOString(), aktuell: wert != null });
    const lage: BiogasLage = {
      geraetId: null, vorhanden: true, stand: 'aktuell', gemessenAm: new Date(Date.now() - 30_000).toISOString(), h2sGrenzePpm: 200,
      gas: { methan: w(52, 540), co2: w(46), sauerstoff: w(0.4), schwefelwasserstoff: w(120), analyseAlterS: w(0, 540), fackel: w(0),
        fackelStunden: w(null), fackelStarts: w(null), gasBits: w(null), speicherdruck: w(null), gasspeicher: w(62) },
      behaelter: [
        { nr: 1, art: 1, name: null, temperatur: w(41.8), sollTemperatur: w(null), fuellstand: w(82), volumen: w(2000), bits: w(null), ueblich: { von: 41.5, bis: 42.2 } },
        { nr: 2, art: 2, name: null, temperatur: w(39.6), sollTemperatur: w(null), fuellstand: w(75), volumen: w(null), bits: w(null), ueblich: { von: 39.2, bis: 40 } },
      ],
      antriebe: [], motoren: [],
    };
    (biogasLageApi as unknown as Record<string, unknown>).lage = async () => lage;
  }
  // `&biogas=gas` / `&biogas=druck`: die Befunde aus dem Biogas-Bild (VOE-293 Teil biogas-befunde) auf der Kachel „Motoren“ -
  // Gas mit allen drei Werten außerhalb (der längste Satz) und Überdruck mit Druckwert (die Marke „Gefahr“).
  if (erzFall === 'buettner' && (biogasBefund === 'gas' || biogasBefund === 'druck')) {
    const seit = new Date(Date.now() - 75 * 60_000).toISOString();
    const leer = { einheitName: null, seit, sollKw: null, fuellstandPct: null, vollInMin: null, motorSteht: false, verlustKwh: null,
      druckMbar: null, fackelStunden: null, methanPct: null, sauerstoffPct: null, h2sPpm: null, h2sGrenzePpm: null, gruende: null };
    (biogasBefundApi as unknown as Record<string, unknown>).befunde = async () => ({
      befunde: [biogasBefund === 'gas'
        ? { ...leer, art: 'gasqualitaet', methanPct: 44.2, sauerstoffPct: 1.04, h2sPpm: 250, h2sGrenzePpm: 200, gruende: 'h2s,methan,sauerstoff' }
        : { ...leer, art: 'ueberdruck', druckMbar: 8 }],
    });
  }
  if (erzFall) {
    Object.assign(site, erzFall === 'buettner'
      ? { name: 'Biogas Lindenhof', plantKind: 'direktvermarktung', maxFeedInKw: 99, netzladenErlaubt: false }
      : erzFall === 'engelhardt'
        ? { name: 'Biogas Engelhardt', plantKind: 'direktvermarktung', maxFeedInKw: 100, netzladenErlaubt: false }
        : { name: 'Solarpark Talweg', plantKind: 'eigenverbrauch', maxFeedInKw: null, netzladenErlaubt: false });
    if (grenzeLage) site.name = 'Biogasanlage';
    Object.assign(sites[0], site);
  }
  // Konzept Anlagenarten P4/P7: die Ausstattung der Anlage (`ausstattung=bhkw` oder `solar,batteriespeicher,wallbox`
  // = eine Angabe); ohne Parameter unbekannt - die Bühne bleibt dann zeichengleich zu vorher.
  const ausstattungArten = (params.get('ausstattung') ?? '').split(',').filter(Boolean) as AusstattungArtId[];
  // Keine Pflicht-PV (P7): Solar und Speicher stehen nur an Anlagen, die sie haben. Eine Angabe entscheidet;
  // ohne sie hat die Hausanlage beides, die Erzeugeranlage keinen Speicher und PV nur im Solarpark (`gore`).
  const mitSolar = ausstattungArten.length > 0 ? ausstattungArten.includes('solar') : erzFall == null || erzFall === 'gore';
  const mitSpeicher = ausstattungArten.length > 0 ? ausstattungArten.includes('batteriespeicher') : erzFall == null;
  const helpAssets = [
    ...(mitSpeicher ? [asset] : []),
    ...(mitSolar ? [{ ...asset, id: 'help-pv', type: 'pv', capacityKwh: null, pvCapacityKwp: 10, moduleCount: 25 }] : []),
  ];
  const ohneBilanz = <T extends object>(b: T) => ({ ...b, pvKwh: null, loadKwh: null, gridImportKwh: null, gridExportKwh: null,
    batteryChargeKwh: null, batteryDischargeKwh: null, socMinPct: null, socMaxPct: null, socLastPct: null });
  Object.assign(keycloak, { token: 'help-fixture-token', authenticated: true, updateToken: async () => false,
    tokenParsed: { name: 'Alex Beispiel', email: 'alex@example.test', tenant_id: 'help-tenant', realm_access: { roles: [admin || technik ? 'platform-admin' : 'operator'] } } });
  // All API methods are isolated, including mutation buttons in captured screens.
  for (const key of Object.keys(api)) (api as Record<string, unknown>)[key] = async () => { throw new Error('Missing help fixture: ' + key); };
  const result = (value: unknown) => async () => structuredClone(value);
  Object.assign(api, {
    selbstauskunft: result({ ...rechteSeed().me, standorte: [] }),
    funktionen: result({
      unternehmen: {
        messen: { laeuft_an: 0, standorte: 0, text: null },
        steuern: { laeuft_an: 0, standorte: 0, text: null },
      },
      standorte: [],
    } satisfies Funktionen),
    unternehmen: result({
      zustand: 'nicht_angelegt',
      id: null,
      name: null,
      kurzname: null,
      zeitzone: null,
      standortZahl: 0,
      anlagenZahl: 0,
      nochNichtZugeordnetZahl: 0,
    } satisfies Unternehmen),
    listSites: error ? async () => { throw new Error('Demo data unavailable'); } : result(sichtbareListe(empty || admin ? [] : single ? [site] : sites)),
    listDevices: result(sichtbareListe(empty || admin ? [] : single ? [devices[0]] : devices)),
    tenantContext: result({ tenantId: 'help-tenant', name: 'Beispielbetrieb', betriebsart: single || empty ? 'endkunde' : 'betreiber' }),
    overview: result(erzFall ? { ...overview, sites: overview.sites.map((o, i) => (i === 0 ? { ...o, ...site, batteryWithoutDevice: false, anwendungen: ['monitoring'],
      live: { ts: NOW, pvKw: null, loadKw: null, gridKw: null, socPct: null } } : o)) } : overview), earnings: result({ range: 'month', from: DAY, to: NOW, sites: sites.map((s) => ({ ...money, id: s.id, siteId: s.id, name: s.name })), totals: { ...money, coveredSlots: 98 } }),
    // Erzeugeranlagen haben in der ersten Fassung keine Erlöse (EW-7 A); Biogas zeigt „—“ bis EZ-12.
    siteEarnings: erzFall ? async () => { throw new Error('Noch keine Erlöse für diese Anlage'); } : result({ ...money, ...geld }),
    // Die Werte der Erzeugeranlage gehen nicht in die Hausbilanz (Konzept §4.2): der Tag trägt nur Preise -
    // dafür die Vorgaben als Ereignisse und ihre Zählung (EZ-9).
    history: erzFall
      ? async (_siteId: string, range: HistoryRange) => structuredClone({ ...history, range, buckets: history.buckets.map(ohneBilanz),
        coverage: null, ...vorgabenVerlaufBeispiel(erzFall, range, new Date()) })
      : result(history),
    schedule: erzFall ? async () => { throw new Error('Diese Anlage hat keinen Fahrplan'); } : result(plan),
    // Jeder Abruf eine frische Lesung (sonst altert die Bühne nach zwei Minuten in „veraltet“).
    erzeugerJetzt: async () => (grenzeLage ? grenzeErzeuger(grenzeLage, new Date()) : erzFall ? motorStehtWennGewuenscht(erzeugerBeispiel(erzFall, new Date(), erzLage), erzFall === 'buettner' && biogasBefund === 'steht') : null), siteAssets: result(helpAssets),
    siteEntities: result({ registry: { revision: '1', composedAt: NOW, deviceId: 'help-box', reportedRevision: '1', reportedAt: NOW }, entities: erzFall ? entities.filter((e) => e.id === 'help-grid') : wallbox ? [...entities, wallboxEntity] : entities, localSetup, staleOnDevice: [] }),
    topology: result(topology), usageProfile: result({ usageProfile: 'private', derivedProfile: 'private', override: null,
      emphasis: { money: 'prominent', peak: 'visible', flow: 'prominent', devices: 'prominent' },
      signals: erzFall
        ? { hasStorage: false, hasPv: erzFall === 'gore', hasControllableConsumer: false, hasEvCharger: false, activeStrategyNodeTypes: [], plantKind: site.plantKind, hasLeistungspreis: false }
        : { hasStorage: true, hasPv: true, hasControllableConsumer: true, hasEvCharger: true, activeStrategyNodeTypes: ['strategy_peak_shaving'], plantKind: site.plantKind, hasLeistungspreis: true } }),
    entityStrategies: result({}), cockpitLayout: result({ vorgabe: null, eigen: null }), tenantCockpitLayout: result({ vorgabe: null, eigen: null }),
    siteInterventions: result({ batteryOverride: null, automationPaused: false, interventions: [] }), suggestionStates: result({ states: {} }),
    siteRuleEvents: result([]),
    // Der Verlauf ist GERÄTEBEZOGEN wie am Server: Box und Hybrid tragen den laufenden Speicher-Befehl,
    // jedes andere Gerät wird nur gelesen.
    commandHistory: async (_siteId: string, opts: { device?: string | null; entity?: string | null } = {}) => {
      const device = opts.device ?? null;
      const speicher = (device == null && !opts.entity) || device === 'VP-DEMO-0001' || device === 'inverter';
      return structuredClone({ recordingSince: '2026-08-01T00:00:00Z', accuracySeconds: 15, from: DAY, to: NOW, entityId: null, entityLabel: null,
        deviceRef: device, deviceIsBox: device == null ? null : device === 'VP-DEMO-0001', writes: speicher, truncated: false,
        total: speicher ? 1 : 0, matched: speicher ? 1 : 0, control: null, curtailment: null, commands: [], entries: speicher ? [{
          id: 1, stream: 'batterie', kind: 'periode', eventKind: null, startedAt: '2026-09-10T08:00:00Z', endedAt: null, mode: 'plan', path: 'remote',
          whyKind: 'fahrplan', whyRef: null, commandedKwFirst: 2.2, commandedKwLast: 2.2, commandedKwMin: 2.2, commandedKwMax: 2.2, verdict: 'bestaetigt',
          cycles: null, cyclesConfirmed: null, cyclesNoAnswer: null, cyclesMismatch: null, controlEnabled: true, released: true, foreignInfluence: false,
          entityId: null, source: 'cloud_abgeleitet', detail: null }] : [] });
    }, measurementPoints: result([]), componentTemplates: result(katalog), siteComponentTemplates: result([]),
    // Der Verbindungstest der Einrichten-Seite: die Box liest echte Werte (fiktiv).
    testComponentConnection: result({ results: [{ id: 'verbindung', ok: true, reading: { pvKw: 3.1, socPct: 58, gridKw: 1.2 } }] }),
    matchComponent: result(null),
    siteComponents: result(haltNeu
      ? { componentAuthority: 'portal', sollRevision: '1', appliedRevision: null, appliedAt: null, components: [{ id: 'help-battery', role: 'battery-hybrid', entityType: 'battery-hybrid', label: 'Speicher Scheune', brand: 'deye', model: 'sun-12k', family: 'deye-sg04lp3',
          communication: 'solarman_v5', connection: { ip: '192.0.2.10', port: 8899, serial: '1234567890' }, sourceKind: 'builtin', templateRef: 'builtin:deye:sun-12k', templateVersion: 1, definitionVersion: 1, syncStatus: 'held' }] }
      : { componentAuthority: 'portal', sollRevision: '1', appliedRevision: '1', appliedAt: NOW, components: [{ id: 'help-battery', role: 'battery-hybrid', entityType: 'battery-hybrid', label: 'Speicher Scheune', brand: 'deye', model: 'sun-12k', family: 'deye-sg04lp3',
          communication: 'solarman_v5', connection: { ip: '192.0.2.10', port: 8899, serial: '1234567890' }, sourceKind: 'builtin', templateRef: 'builtin:deye:sun-12k', templateVersion: 1, definitionVersion: 1, syncStatus: 'in_sync' }] }),
    siteSources: result([]), edgeVersions: result(sichtbareListe([])), registerWriteHistory: result([]), registerKnowledge: result([]), registerWriteTargets: result([]),
    controlStatus: result(erzFall ? null : abweichung
      ? { deviceId: 'help-box', commandedKw: -0.3, confirmedKw: -0.3, allMatch: true, controlEnabled: true, certified: true, mismatchRoles: null, slotStart: NOW, checkedAt: NOW, controlSource: 'schedule', executionMode: 'deficit_cover', executionPlannedKw: 0, executionTargetKw: 0.8 }
      : { deviceId: 'help-box', commandedKw: 2.2, confirmedKw: 2.2, allMatch: true, controlEnabled: true, certified: true, mismatchRoles: null, slotStart: NOW, checkedAt: NOW, controlSource: 'schedule', executionMode: 'plan', executionPlannedKw: 2.2 }),
    curtailmentStatus: result(erzFall ? null : abweichung
      ? { deviceId: 'help-box', units: 1, certifiedUnits: 1, controlEnabled: true, active: false, appliedCapKw: null, allMatch: null, possibleOverride: false, checkedAt: NOW,
        exportGuard: { limitKw: 75, state: 'ueberwacht', reason: 'Die Einspeisung liegt bei 0,0 kW von 75,0 kW.', capKw: null, limiting: false, blind: false, effective: true, reach: null },
        deviceExportLimit: { limitKw: 70, register: '0x00e7', readAt: NOW } }
      : null), eigeneAuswertung: result(null), autoStart: result(null),
    siteChargers: erzFall ? async () => { throw new Error('Keine Ladepunkte an dieser Anlage'); } : result(charging), chargingConfig: result({ siteId: site.id, gridLimitKw: 22, marginPct: 10, surplusPolicy: 'sonne_zuerst', storagePriority: 'speicher_vor_auto', priorityChargePointIds: ['CP-CARPORT'], chargePoints: [] }),
    siteVerbraucher: result({
      verbraucher: charging.chargers.map((c) => ({ entityId: c.chargePointId, name: c.label, typ: 'ev-charger', typLabel: 'Ladepunkt',
        ladepunkt: true, chargePointId: c.chargePointId, steuerart: { quelle: 'ueberschuss', herkunft: 'standard', ueberschussModus: 'pausieren' }, regeln: 0 })),
      ladepunkte: { standard: { quelle: 'ueberschuss', herkunft: 'standard', ueberschussModus: 'pausieren' }, standardFolger: 2, gesamt: 2,
        rahmen: { netzanschlussKw: 22, gepflegteGrenzeKw: 22, effektivGrenzeKw: 22, hausLastKw: 2.6, hoechsteHausLastKw: 2.6,
          verteiltKw: 1.4, budgetKw: 17.2, sicherheitsabstandPct: 10, mindestleistungKw: 1.4, modus: 'measured', blind: false, steckerAnzahl: 2, gemeldetAm: NOW } },
      rangliste: [{ position: 1, art: 'speicher', entityId: null, name: 'Speicher Scheune' },
        ...charging.chargers.map((c, i) => ({ position: i + 2, art: 'ladepunkt', entityId: c.chargePointId, name: c.label,
          mitglieder: [{ entityId: c.chargePointId, name: c.label }] }))],
    }),
    telemetry: result(slots.slice(0, 49).map((s) => ({ ts: s.start, powerKw: s.gridKw, pvPowerKw: s.pvKw, loadKw: s.loadKw, socPct: s.socPct, gridLimitKw: 22 }))),
    entityHistory: result({ range: 'day', from: DAY, to: NOW, bucketMinutes: 15, channels: Object.fromEntries(['pv_power_kw','battery_power_kw','soc_pct','load_kw','power_kw'].map((key) => [key, slots.slice(0, 49).map((s) => {
      const v = key === 'soc_pct' ? s.socPct : key === 'pv_power_kw' ? s.pvKw : key === 'battery_power_kw' ? s.batteryKw : key === 'load_kw' ? s.loadKw : s.gridKw;
      return { start: s.start, avg: v, min: v, max: v, last: v, n: 15 };
    })])) }),
    prices: result({ biddingZone: 'DE-LU', currency: 'EUR', resolution: 'PT15M', points: slots.map((s, i) => ({ ts: s.start, end: ts(i + 1), priceEurMwh: s.priceEurMwh })) }),
    priceHistory: result({ biddingZone: 'DE-LU', currency: 'EUR', bucket: 'PT15M', from: DAY, to: '2026-09-10T22:00:00Z',
      buckets: slots.map((s) => ({ ts: s.start, avgEurMwh: s.priceEurMwh, minEurMwh: s.priceEurMwh, maxEurMwh: s.priceEurMwh })), summary: { count: 96, coverageStart: DAY, coverageEnd: ts(96), cheapestTs: ts(28), mostExpensiveTs: ts(76), avgEurMwh: 65, minEurMwh: 30, maxEurMwh: 100 } }),
    weather: result({ runAt: NOW, points: slots.map((s, i) => ({ ts: s.start, temperatureC: 18 + 7 * Math.sin(i / 96 * Math.PI), cloudCoverPct: 15, ghiWM2: s.pvKw * 100, dniWM2: s.pvKw * 80, dhiWM2: s.pvKw * 20, dniNormalWM2: s.pvKw * 80 })) }),
    // Der Sonnen-Teppich (Konzept vp-prognosen-konzept): unabhängig vom Fahrplan,
    // darum nicht an `erzFall` gebunden - sie führt auch ohne Speicher.
    forecast: result({
      activePvModel: 'pv-physical', activeLoadModel: 'load-persistence',
      pvRunAt: NOW, pvKw: forecastViertel(48, 192, pvKwAt),
      loadRunAt: NOW, loadKw: forecastViertel(48, 192, loadKwAt),
      yesterdayExpected: {
        pvRunAt: NOW, pvKw: forecastViertel(0, 48, (h) => pvKwAt(h) * 0.85),
        loadRunAt: NOW, loadKw: forecastViertel(0, 48, (h) => loadKwAt(h) * 1.1),
      },
      weekly: {
        pvRunAt: NOW, pvKw: forecastStunden(2, 7, pvKwAt),
        loadRunAt: NOW, loadKw: forecastStunden(2, 7, loadKwAt),
      },
    }),
    forecastQuality: result({ activeLoadModel: 'load-persistence', activePvModel: 'pv-physical', models: [
      ['load-persistence', 'load', true], ['pv-physical', 'pv', true], ['load-xgb', 'load', false], ['pv-residual-xgb', 'pv', false],
    ].map(([model, kind, active]) => ({ model, kind, active, status: 'ready', daysCollected: 35, daysRequired: 14, trainedAt: NOW, trainRows: 3360, featureImportance: [], updatedAt: NOW })),
    accuracy: Array.from({ length: 7 }, (_, i) => ['load-persistence','pv-physical','load-xgb','pv-residual-xgb'].map((model, j) => ({
      day: '2026-09-0' + (i + 1), model, kind: j % 2 ? 'pv' : 'load', maeKw: .3 + .04 * i - (j > 1 ? .08 : 0), nmaePct: 10, biasKw: 0, skillVsBaseline: j > 1 ? .2 : null, nSlots: 96,
    }))).flat(), planAccuracy: [] }),
    siteForecastModels: result({ kinds: [], history: [] }), supplyPrice: result({ tarifArt: 'dynamisch', fixedPriceCtKwh: null, spotMarkupCtKwh: 4.5, gridFeeCtKwh: 8, taxesCtKwh: 2, vatPct: 19, source: 'manual' }),
    // Die Karte „Einspeisevergütung" folgt dem Netzladen DER ANGEFRAGTEN Anlage
    // (an: Börsenpreis, die Herleitung ruht) - `help-site-2` (Sonnen-Erzählung,
    // Scheibe S3) hat Netzladen aus und trägt deshalb ihren eigenen EEG-Satz.
    einspeiseverguetung: async (siteId: string) => {
      const netzladenErlaubt = siteId === siteSonne.id ? siteSonne.netzladenErlaubt : site.netzladenErlaubt;
      return structuredClone({
        zustand: netzladenErlaubt ? 'netzladen' : 'eeg', wirksamCtKwh: netzladenErlaubt ? null : 7.86,
        angegebenCtKwh: null, inbetriebnahmeAbSolarspitzengesetz: null, hergeleitetCtKwh: 7.86, hergeleitetGenaehert: false,
        inbetriebnahme: '2025-09-01', leistungKwp: 10, eegEndeAm: '2045-12-31', ohneVerguetungBeiNegativpreis: true,
        anzulegenderWertCtKwh: null,
        // S4 (vp-mastr-mehrere-einheiten-konzept §5.2): der Server liefert `einheiten` immer als Liste, nie `null`
        // (EinspeiseverguetungStand.von gibt `List.of()` zurück) - unter einer Einheit kein Rechenweg.
        einheiten: [],
      });
    },
    consumerSchedule: result({ planId: null, generatedAt: null, slotMinutes: 15, entities: [] }),
    siteProfiles: result({ profiles: [
      ['marktvermarktung','Marktoptimierung',!eigen && !erzFall && !location.hash.includes('lastspitzen')], ['lastspitzenkappung','Lastspitzenkappung',location.hash.includes('lastspitzen')],
      ['atypische-netznutzung','Atypische Netznutzung',false], ['lastmanagement','Ladepark-Lastmanagement',!erzFall],
    ].map(([id,label,active]) => ({ id,label,active, state: active ? 'an' : 'aus', derivedActive: active,
      unlocks: { views: [], widgets: [], moneyStream: null }, requirements: [], blockedReason: null, origin: 'masterdata',
      flowRef: null, gatedNodeTypes: [], gatedNodesEnabled: true, exklusivGruppe: id === 'lastmanagement' ? null : 'speicher', seit: '2026-08-01T10:00:00Z' })), weitere: [] }),
    // UEMS-Ortsstruktur: beide fiktiven Anlagen liegen am selben Standort (main 41ed67c26, Wurzel des Aufbau-Baums;
    // die leere uems-Fassung derselben Route stand doppelt im Objekt und galt nie — die spätere gewinnt).
    standorte: result({ stichtag: '2026-09-10', nichtGezeigt: [], nochNichtZugeordnet: null, standorte: [{
      id: 'help-standort', kurzzeichen: 'ST-1', name: lang ? 'Sandgrabener Str. 10A' : 'Sonnenhof', zeitzone: 'Europe/Berlin', zustand: 'aktiv', esFehlt: [],
      adresse: lang ? { strasse: 'Sandgrabener Str. 10A', plz: '86989', ort: 'Steingaden', land: 'DE' } : { strasse: 'Sonnenweg 1', plz: '80331', ort: 'München', land: 'DE' }, bestand: 'vorhanden', bestandText: null,
      anlagen: sites.map((s) => ({ id: s.id, name: s.name, gueltigAb: '2026-08-01', gueltigBis: null })),
      anlagenZahl: 2, gebaeudeZahl: 0, bereichZahl: 0, flaecheM2: null, flaecheQuelle: null }] }),
    createSite: async (input: object) => ({ ...site, ...input }), claimDevice: result(devices[0]),
  });
  // `&paket=basis`: der Kunde der Basis ohne Erzeuger und Vermarktung (VOE-293, Teil basis-motor-steht).
  if (params.get('paket') === 'basis') modulKunde('basis-industrie', ['erzeuger-vermarktung'], []);
  // Der Server verweigert dem Kunden ohne das Modul die Biogas-Lage (403 modul_nicht_gebucht); die Bühne lehnt sie ab und
  // zählt jeden Versuch, damit die Spec belegt, dass das Portal sie gar nicht erst abruft.
  if (params.get('paket') === 'basis') {
    Object.assign(window, { __biogasLageAufrufe: 0 });
    (biogasLageApi as unknown as Record<string, unknown>).lage = async () => {
      (window as unknown as { __biogasLageAufrufe: number }).__biogasLageAufrufe += 1;
      throw new Error('modul_nicht_gebucht');
    };
  }
  Object.assign(entitiesApi, { typeCatalog: result({ catalog_version: '1.0', types: definitions.map((d) => ({ type: d.entityType, label: d.typeLabel, category: d.category, controllable: d.control, composed: false, default_failsafe: 'release' })) }) });
  Object.assign(consumersApi, { options: result({ types: [], signals: [], intents: [], hasStorage: true, reportedSources: [] }), list: result([]), status: result([]), overrides: result([]), fulfillment: result([]) });
  const ausstattungAntwort = ausstattungArten.length > 0
    ? { arten: ausstattungArten, quelle: 'angabe', angabe: { arten: ausstattungArten, angegebenAm: NOW }, abgeleitet: [], faehigkeiten: ausstattungFaehigkeiten(ausstattungArten) }
    : { arten: null, quelle: 'unbekannt', angabe: null, abgeleitet: [], faehigkeiten: null };
  const realFetch = window.fetch.bind(window);
  // `#/einstellungen`: die Benachrichtigungs-Routen sprechen dieselbe Antwort wie die Einstellungs-Bühne
  // (`zustellwege=voll|leer|unbestaetigt|ohne-telegram`, Standard `voll`; `ruhezeitAktiv=1` meldet eine laufende Ruhezeit).
  const zustellwege = zustellwegeFixture({ fall: params.get('zustellwege') ?? 'voll', ruhezeitAktiv: params.get('ruhezeitAktiv') === '1' });
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
    if (!url.pathname.startsWith('/api/')) return realFetch(input, init);
    const einstellung = await zustellwege(input, init);
    if (einstellung) return einstellung;
    let data: unknown = [];
    if (url.pathname.endsWith('/flow-node-governance')) data = { gatedNodes: [] };
    if (url.pathname.endsWith('/flow-node-status')) data = { nodes: [], reportedAt: NOW };
    if (url.pathname.endsWith('/v2-entities')) data = [];
    // Die Ausstattung der Anlage (s. `ausstattungArten` oben).
    if (url.pathname.endsWith('/ausstattung')) data = ausstattungAntwort;
    // „Das Gerät meldet“ (docs/contracts/v2/geraete-stoerung.md): die fiktive Box liest kein Stör- oder Zustandswort,
    // also die Server-Antwort für diesen Fall - die Geräteseite bleibt ohne Karte wie in den Hilfe-Bildern. Das
    // allgemeine `[]` hätte nicht die Form des Vertrags, `geraetMeldetSicht` würfe auf einer leeren Zeile.
    if (url.pathname.endsWith('/geraet-meldet')) {
      data = { status: 'nicht_gelesen', gelesenAm: null, aktuell: [], verlauf: [] } satisfies GeraetMeldetAntwort;
    }
    // Die Vorgaben einer Erzeugeranlage (EZ-7/EZ-9) kommen aus einem eigenen Stück über `request`.
    const vorgabe = /\/erzeuger\/vorgaben\/([^/]+)$/.exec(url.pathname)?.[1];
    // Ohne `grenze=` antwortet die Route wie ein älteres Backend: kein Regler.
    if (url.pathname.endsWith('/leistungsgrenze')) {
      if (!grenzeLage) return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
      if (init?.method === 'DELETE') grenzeLage = grenzeLage === 'wartet' || grenzeLage === 'strenger' ? 'gesperrt' : 'frei';
      if (init?.method === 'PUT') grenzeLage = 'gesendet';
      data = leistungsgrenzeBeispiel(grenzeLage, new Date());
    }
    if (grenzeLage && url.pathname.endsWith('/erzeuger/vorgaben')) {
      data = { site_id: site.id, von: '', bis: '', verarbeitet_bis: null, luecken: [], vorgaben: grenzeVorgaben(grenzeLage, new Date()) };
    }
    if (grenzeLage && vorgabe === 'heute') data = grenzeHeute(grenzeLage, new Date());
    else if (erzFall && vorgabe === 'heute') data = vorgabenHeuteBeispiel(erzFall, new Date());
    else if (erzFall && vorgabe) data = vorgabeDetailBeispiel(vorgabe, new Date());
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}
