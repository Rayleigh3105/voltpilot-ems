/**
 * Fiktive Beispielanlage für die STEUERUNG - derselbe Tag wie im Prototyp
 * (`docs/konzepte/steuerung/prototyp.html`, Dienstag 29.09.2026, 13:10 Uhr).
 *
 * Die Reihen (Sonne, Preis, Netz, Speicher, je Gerät Leistung und Grund)
 * stammen aus der Simulation des Prototyps (`steuerung-daten.json`), damit
 * Prototyp und Portal Bild für Bild vergleichbar sind. Nur von
 * `e2e/steuerung.tsx` importiert; nie im Produktionsbündel.
 */
import { api } from '../src/apiVoll';
import { keycloak } from '../src/auth';
import { consumersApi } from '../src/consumers/consumersApi';
import { buildGuidedFlow } from '../src/flows/guidedBuilder';
import { devices as hilfeGeraete, installHelpFixtures, site } from './help-fixtures';
import { ahrenbergFunktionen } from '../src/test/funktionenFixtures';
import { engelhardt, engelhardtNv, engelhardtWerte, JETZT as SPS_JETZT, koppelbildEngelhardt } from '../src/test/anlagensteuerungFixtures';
import { ENGELHARDT_LAGEN } from '../src/test/erzeugerFixtures';
import { GRENZE_LAGEN, grenzeIstKw, grenzeKoppelbild, grenzeNv, grenzeSteuerung, grenzeWerte } from '../src/test/leistungsgrenzeFixtures';
import { rechteSeed, sichtbareListe, SPRUNG_FALL } from '../src/test/rollenFixtures';
import D from './steuerung-daten.json';
import { modulKunde } from './modul-fixture';

/** Die Uhr der Aufnahmen: 13:10 Uhr in Berlin. */
export const JETZT = '2026-09-29T11:10:00.000Z';
const TAG0 = Date.parse('2026-09-28T22:00:00.000Z');
const ts = (i: number) => new Date(TAG0 + i * 900_000).toISOString();
const J = 52;
const SITE = 'help-site';

type Id = 'wb' | 'lp' | 'hs' | 'wp' | 'pool' | 'poolwp' | 'klima' | 'wama' | 'tr' | 'ir';
const KW = D.kw as Record<Id, number[]>;
const WHY = D.why as Record<Id, (string | null)[]>;

interface Def {
  id: Id | 'spuel' | 'lueft' | 'sauna';
  typ: string;
  typLabel: string;
  name: string;
  nenn: number | null;
  gemessen: boolean;
  steuerart: Record<string, unknown>;
  quellen: string[];
  ziele: string[];
  levels?: number[];
  schreibbar?: boolean;
  grund?: string;
  hilft?: boolean;
}

const Q_LAST = ['ueberschuss', 'guenstig', 'feste_zeiten', 'sofort'];
const DEFS: Def[] = [
  { id: 'wb', typ: 'ev-charger', typLabel: 'Ladepunkt', name: 'Wallbox Werkstatt', nenn: 11, gemessen: true, steuerart: { quelle: 'ueberschuss', herkunft: 'saeule', ueberschussModus: 'pausieren' }, quellen: ['ueberschuss', 'ueberschuss_speicher', 'guenstig', 'sofort'], ziele: ['bis_uhrzeit'] },
  { id: 'lp', typ: 'ev-charger', typLabel: 'Ladepunkt', name: 'Ladepunkt Carport', nenn: 11, gemessen: true, steuerart: { quelle: 'guenstig', herkunft: 'saeule', preisgrenzeCtKwh: 28, ziel: 'bis_uhrzeit', zielEnergieKwh: 30, zielFenster: { tage: 'daily', von: '', bis: '07:00' } }, quellen: ['ueberschuss', 'guenstig', 'sofort'], ziele: ['bis_uhrzeit'] },
  { id: 'hs', typ: 'heating-rod', typLabel: 'Heizstab', name: 'Heizstab Warmwasser', nenn: 3, gemessen: true, steuerart: { quelle: 'ueberschuss', herkunft: 'policy', schwelleKw: 1 }, quellen: Q_LAST, ziele: ['laufzeit_bis'], levels: [1, 2, 3], hilft: false },
  { id: 'wp', typ: 'heat-pump-sgready', typLabel: 'Wärmepumpe (SG-Ready)', name: 'Wärmepumpe', nenn: 1.5, gemessen: false, steuerart: { quelle: 'freigabe_ueberschuss', herkunft: 'policy', schwelleKw: 2 }, quellen: ['freigabe_ueberschuss', 'freigabe_guenstig', 'sofort'], ziele: [] },
  { id: 'pool', typ: 'pump', typLabel: 'Pumpe', name: 'Poolpumpe', nenn: 0.75, gemessen: true, steuerart: { quelle: 'ueberschuss', herkunft: 'policy', schwelleKw: 0.75, ziel: 'laufzeit_bis', zielLaufzeitMinuten: 360, zielFenster: { tage: 'daily', von: '', bis: '20:00' } }, quellen: Q_LAST, ziele: ['laufzeit_bis'], hilft: true },
  { id: 'poolwp', typ: 'generic-load', typLabel: 'Steuerbare Last', name: 'Pool-Wärmepumpe', nenn: 1.2, gemessen: true, steuerart: { quelle: 'ueberschuss', herkunft: 'policy', schwelleKw: 1.2 }, quellen: Q_LAST, ziele: ['laufzeit_bis'], hilft: false },
  { id: 'klima', typ: 'generic-load', typLabel: 'Steuerbare Last', name: 'Klimagerät Büro', nenn: 1.1, gemessen: true, steuerart: { quelle: 'ueberschuss', herkunft: 'policy', schwelleKw: 1.1 }, quellen: Q_LAST, ziele: ['laufzeit_bis'], hilft: true },
  { id: 'wama', typ: 'generic-load', typLabel: 'Steuerbare Last', name: 'Waschmaschine', nenn: 2.1, gemessen: true, steuerart: { quelle: 'ueberschuss', herkunft: 'policy', schwelleKw: 2, ziel: 'laufzeit_bis', zielLaufzeitMinuten: 120, zielAmStueck: true, zielFenster: { tage: 'daily', von: '', bis: '17:00' } }, quellen: Q_LAST, ziele: ['laufzeit_bis'], hilft: true },
  { id: 'tr', typ: 'generic-load', typLabel: 'Steuerbare Last', name: 'Wäschetrockner', nenn: 2.2, gemessen: true, steuerart: { quelle: 'ueberschuss', herkunft: 'policy', schwelleKw: 2, ziel: 'laufzeit_bis', zielLaufzeitMinuten: 120, zielAmStueck: true, zielFenster: { tage: 'daily', von: '', bis: '19:30' } }, quellen: Q_LAST, ziele: ['laufzeit_bis'], hilft: true },
  { id: 'ir', typ: 'modbus-load', typLabel: 'Eigenes Schaltgerät (Modbus)', name: 'Infrarotheizung Werkstatt', nenn: 2, gemessen: false, steuerart: { quelle: 'feste_zeiten', herkunft: 'policy', fenster: { tage: 'weekdays', von: '06:30', bis: '08:30' } }, quellen: Q_LAST, ziele: ['laufzeit_bis'], hilft: false },
  { id: 'spuel', typ: 'generic-load', typLabel: 'Steuerbare Last', name: 'Spülmaschine', nenn: 1.9, gemessen: true, steuerart: { quelle: 'eigene_regel', herkunft: 'ohne' }, quellen: Q_LAST, ziele: ['laufzeit_bis'], hilft: true },
  { id: 'lueft', typ: 'modbus-load', typLabel: 'Eigenes Schaltgerät (Modbus)', name: 'Lüftung Werkstatt', nenn: null, gemessen: true, steuerart: { quelle: 'eigene_regel', herkunft: 'ohne' }, quellen: [], ziele: [], schreibbar: false, grund: 'Misst nur. Schalten ist noch nicht freigegeben.' },
  { id: 'sauna', typ: 'generic-load', typLabel: 'Steuerbare Last', name: 'Sauna', nenn: 6, gemessen: false, steuerart: { quelle: 'eigene_regel', herkunft: 'ohne' }, quellen: [], ziele: [], schreibbar: false, grund: 'Angelegt, aber nicht verbunden: Die Box findet den Shelly nicht.' },
];
const eid = (id: string) => `e-${id}`;
const LADE: Id[] = ['wb', 'lp'];
const GESTEUERT = DEFS.filter((d) => d.id in KW) as (Def & { id: Id })[];

const summe = (t: number) => GESTEUERT.reduce((s, d) => s + (KW[d.id][t] ?? 0), 0);
const gesamtLast = (t: number) => (D.last[t] ?? 0) + summe(t);
/** Die Last des Fahrplans: ohne die Ladepunkte - die plant er selbst (Ko-Optimierer, `base_load_kw`). */
const planLast = (t: number) => gesamtLast(t) - LADE.reduce((s, id) => s + (KW[id][t] ?? 0), 0);
/** Bezugspreis des Beispiels: Börse + Netzentgelte/Abgaben, mit MwSt. (Konzept k1, Abschnitt 2). */
const bezugspreis = (spotCt: number) => Math.round((spotCt + 17) * 1.19 * 100) / 100;

/**
 * `?erstnutzer=1`: beide Ladepunkte stehen auf dem Anlagen-Standard `sofort` - der erste Besuch
 * (Konzept k1, E5=A). `?speicher=beobachtet` siehe unten.
 */
const ERSTNUTZER = new URLSearchParams(location.search).get('erstnutzer') === '1';
if (ERSTNUTZER) {
  for (const d of DEFS) if (d.id === 'wb' || d.id === 'lp') d.steuerart = { quelle: 'sofort', herkunft: 'standard' };
}

/** Die Bahn, die die Box für eine Steuerart fährt (`SteuerartProjektion.bahnAus`, seit #1569 Günstig = nur_sonne). */
function bahn(st: Record<string, unknown>): { source: string; minKw: number | null; storageRelease: boolean } {
  if (st.quelle === 'ueberschuss') {
    if (st.ueberschussModus === 'mindestleistung') return { source: 'sonne_zuerst', minKw: (st.mindestleistungKw as number) ?? null, storageRelease: false };
    return { source: 'nur_sonne', minKw: null, storageRelease: st.ueberschussModus === 'speicher' };
  }
  return { source: st.quelle === 'guenstig' ? 'nur_sonne' : 'schnell', minKw: null, storageRelease: false };
}

/**
 * `?box=light`: eine Edge Light, die `verbraucherregeln` noch nicht meldet - der Server sperrt dort nur
 * „Solar-Überschuss“, wo er eine reaktive Regel wäre (`SteuerartSatz.GRUND_BOX_OHNE_REGELN`, wörtlich):
 * Schaltlast, Pumpe, SG-Ready. Ladepunkt (Bahn der Box) und Heizstab mit Stufen (Regler der Box) fahren
 * ihn im Core; Zeit, Preis und „Fertig bis“ laufen über den Fahrplan und bleiben frei.
 */
const EDGE_LIGHT = new URLSearchParams(location.search).get('box') === 'light';
const GRUND_BOX_OHNE_REGELN = 'Ihre VoltPilot-Box führt Regeln nach dem Solar-Überschuss erst nach einem Update aus.';

function optionen(d: Def) {
  // Die Vorgabe der Preisgrenze ist das billigste Viertel des BEZUGSPREISES (`SteuerartPreisVorgabe`).
  const v: Record<string, unknown> = { schwelleKw: d.nenn, preisgrenzeCtKwh: 30, mindestlaufzeitMinuten: 10 };
  if (d.typ === 'heat-pump-sgready') Object.assign(v, { mindestlaufzeitMinuten: 30, sperrzeitMinuten: 20 });
  const ueberschussImCore = d.typ === 'ev-charger' || (d.typ === 'heating-rod' && d.levels !== undefined);
  const light = EDGE_LIGHT && !ueberschussImCore;
  const sperre = (id: string) => (light && (id === 'ueberschuss' || id === 'freigabe_ueberschuss')
    ? { id, gesperrt: true, grund: GRUND_BOX_OHNE_REGELN }
    : { id, gesperrt: false });
  return {
    schreibbar: d.schreibbar !== false,
    nichtSchreibbarGrund: d.grund ?? null,
    quellen: d.quellen.map(sperre),
    ziele: d.ziele.map(sperre),
    vorgaben: v,
  };
}

const STATUS: Record<string, [string, string | null]> = {
  sonne: ['running_optimized', 'consumer_first'],
  'sonne-min': ['running_optimized', 'consumer_first'],
  freigabe: ['running_optimized', 'consumer_first'],
  frist: ['running_optimized', 'flex_deadline'],
  guenstig: ['running_optimized', 'price_below_threshold'],
  zeiten: ['running_forced', 'fixed_window'],
  'regel-an': ['running_forced', 'price_below_threshold'],
  'wartet-sonne': ['waiting', 'storage_first'],
  'frist-wartet': ['waiting', 'optimizer_selected_low_cost'],
  teuer: ['waiting', null],
  bedingung: ['waiting', null],
  danach: ['waiting', null],
  fertig: ['fulfilled', null],
  ziel: ['fulfilled', null],
};

/**
 * `?wallbox=werk|abweichend|offline|voll|einspeisung`: die Haushalts-Fälle des Audits
 * `vp-ocpp-haushalt` an der Wallbox Werkstatt - was die Box in diesem Zustand meldet.
 *
 * - `werk` (W-01): Box mit Werkseinstellung, die Steuerung ist nicht freigegeben; das Auto zieht 11 kW.
 * - `abweichend` (W-05): die Säule hält die Grenze nicht (Rücklesung `abweichend`), lädt 11 kW bei „Nur Sonne".
 * - `offline` (W-12): die Wallbox seit 2 h getrennt, ihr letzter Stand „Charging 7,4 kW".
 * - `voll` (W-21): das Auto ist voll (SuspendedEV, 0 kW).
 * - `einspeisung` (W-14): sonniger Mittag, der Rest der Box (`Netz − Laden`) ist negativ.
 * - `smart-ohne-sonne` / `smart-ohne-sonne-neu`: „Nur Sonne“ ohne Sonne, Box im Feld bzw. nach dem Fix (siehe unten).
 * - `ohne-ladevorgang` / `ohne-ladevorgang-neu`: dieselbe Lage, aber die Box kennt KEINEN Ladevorgang
 *   (`charging: false`, keine Sitzung) - Box im Feld bzw. mit dem Grund `kein_ladevorgang` (siehe unten).
 */
const WALLBOX_FALL = new URLSearchParams(location.search).get('wallbox');

function wallboxFall(
  charging: { budget: Record<string, unknown>; chargers: Record<string, unknown>[] },
  rahmen: Record<string, unknown>,
) {
  const wb = charging.chargers.find((c) => c.chargePointId === 'CP-WERKSTATT')!;
  const con = (wb.connectors as Record<string, unknown>[])[0];
  const vor = (min: number) => new Date(Date.parse(JETZT) - min * 60_000).toISOString();
  const laedt = (kw: number) => {
    Object.assign(charging.budget, { measuredKw: kw, allocatedKw: kw });
    Object.assign(rahmen, { verteiltKw: kw });
    Object.assign(con, { status: 'Charging', charging: true, powerKw: kw, allocatedKw: kw, reason: 'laedt', reasonText: 'lädt' });
  };
  switch (WALLBOX_FALL) {
    case 'werk':
      Object.assign(charging.budget, { controlEnabled: false,
        controlNote: 'Die Verbrauchersteuerung ist an dieser Box noch nicht freigegeben. Die Ladesäulen halten ihr hinterlegtes Sicherheitsprofil.' });
      laedt(11);
      Object.assign(con, { allocatedKw: null, readback: null, commandStatus: null });
      break;
    case 'abweichend':
      laedt(11);
      Object.assign(con, { allocatedKw: 0, readback: 'abweichend', readbackNote: 'Die Säule hält 0 kW nicht ein.',
        reason: 'kein_ueberschuss', reasonText: 'wartet auf Sonnenstrom' });
      break;
    case 'offline':
      laedt(7.4);
      Object.assign(wb, { connected: false, lastSeen: vor(120) });
      Object.assign(con, { meteredAt: vor(120) });
      break;
    case 'voll':
      // Die Box hält `charging` für SuspendedEV mit Sitzung WAHR (`csms.ChargingStatus`): die Ladung läuft, das Auto nimmt nichts.
      Object.assign(con, { status: 'SuspendedEV', charging: true, powerKw: 0, allocatedKw: 11, sessionKwh: 18.2,
        sessionSince: vor(240), reason: null, reasonText: null });
      break;
    // Befund `voltpilot-lademodus-schnellzugriff` (06.11.2026): „Smart · Nur Sonne“ an der Säule, die Anlage ohne
    // eigene Vorgabe (das Portal schreibt seit P5 keine), keine Sonne. Die Box im Feld hält das Auto mit
    // `kein_ueberschuss` auf 0 kW und meldet `surplusActive=false` - nur das Echo der Säule nennt die Bahn.
    // `-neu`: dieselbe Lage mit einer Box nach dem Fix, die die Bahn der Säule meldet.
    case 'smart-ohne-sonne':
    case 'smart-ohne-sonne-neu': {
      const neu = WALLBOX_FALL === 'smart-ohne-sonne-neu';
      Object.assign(charging.budget, { surplusPolicy: 'schnell', surplusActive: neu, surplusKw: neu ? 0 : undefined,
        measuredKw: 0, allocatedKw: 0 });
      Object.assign(rahmen, { verteiltKw: 0 });
      Object.assign(con, { status: 'SuspendedEVSE', charging: true, powerKw: 0, allocatedKw: 0, sessionKwh: 4.0,
        reason: 'kein_ueberschuss', reasonText: 'wartet — kein Überschuss (Ihre Priorität: Nur Sonnenstrom)' });
      break;
    }
    // Pilotanlage 07.11.2026: die Wallbox verband sich neu, als die Ladung begann; die Box lehnte den Start im
    // Einrichtungsfenster ab, die Wallbox gab ihn auf. Seitdem: SuspendedEVSE, `charging: false`, keine Sitzung -
    // Server und Box lehnen „Schnell“, „Aus“ und „bis Abstecken“ ab. Dieselbe Lage wie `smart-ohne-sonne`, nur
    // ohne Ladevorgang. `-neu`: eine Box, die den Grund `kein_ladevorgang` mit Satz meldet.
    case 'ohne-ladevorgang':
    case 'ohne-ladevorgang-neu': {
      const neu = WALLBOX_FALL === 'ohne-ladevorgang-neu';
      Object.assign(charging.budget, { surplusPolicy: 'schnell', surplusActive: neu, surplusKw: neu ? 0 : undefined,
        measuredKw: 0, allocatedKw: 0 });
      Object.assign(rahmen, { verteiltKw: 0 });
      Object.assign(con, { status: 'SuspendedEVSE', charging: false, powerKw: null, allocatedKw: null, sessionKwh: null,
        sessionSince: null, tagRef: null, meteredAt: null,
        reason: neu ? 'kein_ladevorgang' : null,
        reasonText: neu ? 'Die Wallbox hat für dieses Auto keinen Ladevorgang begonnen. Stecker kurz ziehen und wieder einstecken.' : null });
      break;
    }
    // VOE-261: nach dem Box-Tausch - die Wallbox ist eingetragen, hat sich an der NEUEN Box nie gemeldet;
    // an der alten sprach sie zuletzt am 27.09. Unter einer zweiten Kennung klopft eine Wallbox an.
    case 'tausch':
      Object.assign(wb, { connected: false, ready: false, lastSeen: null, vendor: null, model: null,
        note: 'Diese Wallbox hat sich noch nicht gemeldet.', connectors: [],
        lastContactAt: '2026-09-27T16:40:00Z', boxSwapAt: '2026-09-30T08:00:00Z',
        rejected: [{ id: 'CP-WERKSTATT-2', firstSeen: vor(50), lastSeen: vor(2), attempts: 31 }], formerIds: [] });
      Object.assign(charging.budget, { measuredKw: null, allocatedKw: 0, connectorCount: 1 });
      break;
    // VOE-261: verbunden, aber der Anschluss (Phasen, Ampere) fehlt - die Box nimmt keine Grenze an; das Auto zieht 11 kW.
    case 'ampere':
      laedt(11);
      Object.assign(wb, { ready: false, note: 'Ampere-Steuerung braucht die Verdrahtung aller Stecker', noteCode: 'verdrahtung_fehlt' });
      Object.assign(con, { allocatedKw: 0, readback: null, reason: 'kein_ueberschuss', reasonText: 'wartet — kein Überschuss (Ihre Priorität: Nur Sonnenstrom)',
        commandStatus: 'Ladegrenze nicht gesendet: Sicherheitsprofile fehlen oder die Grenze ist ungültig' });
      break;
    // VOE-261: Auto gerade eingesteckt, „Nur Sonne“, 1,2 kW Überschuss - die Wallbox braucht 4,1 kW.
    case 'sonne-fehlt':
      Object.assign(charging.budget, { measuredKw: 0, allocatedKw: 0, surplusActive: true, surplusKw: 0, surplusTotalKw: 1.2 });
      Object.assign(rahmen, { verteiltKw: 0 });
      Object.assign(con, { status: 'Preparing', charging: false, powerKw: 0, allocatedKw: 0, sessionKwh: null, sessionSince: vor(1),
        reason: 'kein_ueberschuss', needKw: 4.1, reasonText: 'wartet — für die Wallbox reicht die Sonne gerade nicht (braucht 4,1 kW)' });
      break;
    case 'einspeisung':
      laedt(2.5);
      Object.assign(charging.budget, { siteLoadKw: -4, siteGridKw: -1.5 });
      Object.assign(rahmen, { hausLastKw: -4 });
      break;
    default:
      break;
  }
}

export function installSteuerungFixtures() {
  installHelpFixtures();
  const result = (value: unknown) => async () => structuredClone(value);
  const pv = D.pv as number[];
  const netz = D.netz as number[];
  const sp = D.spKw as number[];
  const soc = D.soc as number[];
  const preis = D.preis as number[];

  const untergrenze = (i: number) => {
    const h = (i % 96) / 4;
    if (h >= 7 && h < 16) return 15;
    if (h >= 16) return Math.round(15 + (h - 16) * 6);
    return Math.max(15, Math.round(51 - h * 5));
  };
  const slots = Array.from({ length: 192 - J }, (_, k) => {
    const i = J + k;
    return {
      start: ts(i), pvKw: pv[i], loadKw: planLast(i), gridKw: netz[i], batteryKw: sp[i], socPct: soc[i],
      priceEurMwh: preis[i] * 10, curtailKw: D.abgeregelt[i] ?? 0, costEur: 0, baselineCostEur: 0,
      slotRole: null, slotFlags: null, storedValueCtKwh: null, gridValueCtKwh: null, peakPressureEurKw: null,
      importPriceCtKwh: bezugspreis(preis[i]), exportValueCtKwh: 7.9, importPriceSource: 'sammelaufschlag',
      // „Sonne + Speicher“: die Untergrenze je Viertelstunde - keine, wo der
      // Plan Netzstrom bezieht (dort handelt er); abends steigt sie für die Nacht.
      evReleaseFloorSocPct: netz[i] > 0.05 ? null : untergrenze(i),
    };
  });
  const plan = { planId: 'st-plan', deviceId: 'help-box', generatedAt: JETZT, slotMinutes: 15, savingsEur: 2.1,
    bankedValueEur: null, socStartPct: soc[J], socEndPct: soc[191], peakTargetKw: null, effectiveFloorSocPct: 10,
    fallback14a: false, slots };
  const buckets = Array.from({ length: J }, (_, i) => ({
    start: ts(i), pvKwh: pv[i] / 4, loadKwh: gesamtLast(i) / 4,
    gridImportKwh: Math.max(0, netz[i]) / 4, gridExportKwh: Math.max(0, -netz[i]) / 4,
    batteryChargeKwh: Math.max(0, sp[i]) / 4, batteryDischargeKwh: Math.max(0, -sp[i]) / 4,
    socMinPct: soc[i], socMaxPct: soc[i], socLastPct: soc[i], priceEurMwh: preis[i] * 10, costEur: 0,
  }));
  const verlauf = { range: 'day', from: ts(0), to: ts(96), bucketMinutes: 15, buckets,
    totals: { consumptionKwh: 20, pvGenerationKwh: 30, gridImportKwh: 3, gridExportKwh: 6, gridCostEur: 1,
      tarifArt: 'dynamisch', batterySavingsPlannedEur: 2, autarkiePct: 80, eigenverbrauchPct: 70 },
    protocol: [], plan: [], events: [] };

  const verbraucher = DEFS.map((d) => ({
    entityId: eid(d.id), name: d.name, typ: d.typ, typLabel: d.typLabel, ladepunkt: LADE.includes(d.id as Id),
    chargePointId: d.id === 'wb' ? 'CP-WERKSTATT' : d.id === 'lp' ? 'CP-CARPORT' : null,
    steuerart: d.steuerart, regeln: d.id === 'hs' ? 1 : 0, optionen: optionen(d),
  }));
  const rangliste = ['sp', 'wb', 'hs', 'wp', 'pool', 'poolwp', 'klima', 'lp', 'wama', 'tr', 'ir'].map((id, i) =>
    id === 'sp'
      ? { position: i + 1, art: 'speicher', entityId: null, name: 'Speicher Scheune' }
      : { position: i + 1, art: LADE.includes(id as Id) ? 'ladepunkt' : 'verbraucher', entityId: eid(id), name: DEFS.find((d) => d.id === id)?.name ?? id },
  );
  const rahmen = { netzanschlussKw: 22, gepflegteGrenzeKw: 22, effektivGrenzeKw: 22, hausLastKw: 0.6, hoechsteHausLastKw: 5.2,
    verteiltKw: KW.wb[J], budgetKw: 17.2, sicherheitsabstandPct: 10, mindestleistungKw: 1.4, modus: 'measured', blind: false, steckerAnzahl: 2, gemeldetAm: JETZT };

  // `?regeln=ohne`: kein Gerät, das eine Regel schalten kann, keine Regel, keine Szene - der Reiter „Regeln“ fällt weg.
  const OHNE_REGELN = new URLSearchParams(location.search).get('regeln') === 'ohne';
  const consumers = GESTEUERT.filter((d) => !LADE.includes(d.id)).concat(DEFS.filter((d) => ['spuel', 'lueft', 'sauna'].includes(d.id)) as never[])
    .map((d) => ({
      id: eid(d.id), type: d.typ, typeLabel: d.typLabel, name: d.name,
      controlKind: d.levels ? 'stepped' : 'on_off', ratedPowerKw: d.nenn ?? 0, minPowerKw: null, levelsKw: d.levels ?? null,
      resolutionKw: null, powerRangesKw: null, storageRelation: 'storage_first', defaultGridEnergyPolicy: 'avoid',
      allowStorageDischarge: d.hilft ?? false, failsafe: 'off', enabled: true, version: 1,
      connection: d.id === 'sauna' ? 'disconnected' : 'connected', edgeSourceId: `src-${d.id}`,
      controlActivation: OHNE_REGELN || ['spuel', 'lueft', 'sauna'].includes(d.id) ? 'not_activated' : 'active', hasDraftPolicy: false, draftPolicyVersion: null,
      confirmationChannel: d.gemessen ? 'power_kw' : 'relay_state',
      ioEntityId: d.id === 'hs' || d.id === 'wp' ? 'e-io' : null, ioChannel: d.id === 'hs' ? 1 : d.id === 'wp' ? 4 : null,
    }));
  const status = GESTEUERT.filter((d) => !LADE.includes(d.id)).map((d) => {
    const w = WHY[d.id][J] ?? 'aus';
    const [state, reasonCode] = STATUS[w] ?? ['ready', null];
    const kw = KW[d.id][J] ?? 0;
    return { entityId: eid(d.id), state: kw > 0 ? (state.startsWith('running') ? state : 'running_optimized') : state,
      reasonCode, actualKw: d.gemessen ? kw : null, confirmed: true, reportedAt: JETZT };
  });
  const connector = (id: Id, angesteckt: boolean) => ({
    connectorId: 1, status: angesteckt ? (KW[id][J] > 0 ? 'Charging' : 'SuspendedEVSE') : 'Available',
    // `charging` ist die SITZUNG, nicht der Stromfluss: die Box meldet es für jeden angesteckten Stecker mit
    // Ladevorgang wahr, auch bei 0 kW (`csms.ChargingStatus`) - dieselbe Regel, nach der der Server Eingriffe annimmt.
    charging: angesteckt, allocatedKw: KW[id][J], powerKw: angesteckt ? KW[id][J] : 0, energyKwh: 812,
    sessionKwh: angesteckt ? 4.6 : null, meteredAt: JETZT, sessionSince: angesteckt ? ts(32) : null,
    readback: 'confirmed', commandStatus: 'accepted', tagRef: angesteckt ? 'tagref_07cd1234' : null,
    reason: angesteckt ? 'ueberschuss' : null, reasonText: angesteckt ? 'Sonnenstrom' : 'Kein Fahrzeug angeschlossen.',
  });
  const charging = { budget: { deviceId: 'help-box', enabled: true, controlEnabled: true, connectorCount: 2, gridLimitKw: 22,
    effLimitKw: 22, marginPct: 10, minPowerKw: 1.4, budgetKw: 17.2, allocatedKw: KW.wb[J], measuredKw: KW.wb[J], reservedKw: 0,
    siteLoadKw: 0.6, siteGridKw: netz[J], budgetMode: 'metered', surplusPolicy: 'nur_sonne', storagePriority: 'speicher_vor_auto', reportedAt: JETZT,
    // Die Werkstatt-Säule lädt gerade mit Sonnenstrom (`connector('wb', true)`, reason „ueberschuss“) -
    // die Quellen-Bahn meldet das also auch als aktiv.
    surplusActive: true, surplusKw: KW.wb[J],
    // `?speicher=beobachtet`: dieselbe Freigabe aus einem Speicher, den VoltPilot nicht steuert (07.10.2026).
    storageRelease: { active: true, kw: 2.4, floorSocPct: 15, socPct: soc[J],
      mode: new URLSearchParams(location.search).get('speicher') === 'beobachtet' ? 'frei_beobachtet' : 'frei',
      note: 'Der Speicher gibt bis 2,4 kW für das Auto frei und darf bis 15 % entladen.' } },
  chargers: [
    // Das Echo der Bahn (Konzept k1 Regel 4): die Box fährt, was gewählt ist.
    { deviceId: 'help-box', chargePointId: 'CP-WERKSTATT', entityId: eid('wb'), label: 'Wallbox Werkstatt', priority: true, connected: true, ready: true, vendor: 'go-e', model: 'Charger', lastSeen: JETZT, reportedAt: JETZT,
      quelle: bahn(DEFS[0].steuerart), quelleUebernommen: true as boolean | null, connectors: [connector('wb', true)] },
    { deviceId: 'help-box', chargePointId: 'CP-CARPORT', entityId: eid('lp'), label: 'Ladepunkt Carport', priority: false, connected: true, ready: true, vendor: 'KEBA', model: 'P30', lastSeen: JETZT, reportedAt: JETZT,
      quelle: bahn(DEFS[1].steuerart), quelleUebernommen: true as boolean | null, connectors: [connector('lp', false)] },
  ] };
  wallboxFall(charging, rahmen);
  const consumerPlan = { planId: 'st-plan', generatedAt: JETZT, slotMinutes: 15,
    entities: GESTEUERT.map((d) => ({ entityId: eid(d.id), name: d.name,
      slots: Array.from({ length: 192 - J - 1 }, (_, k) => ({ time: ts(J + 1 + k), command: 'setpoint_kw', targetValue: KW[d.id][J + 1 + k] ?? 0, reasonCode: null, requirementId: null })) })) };

  // Die Komponenten der Anlage, wie der freie Editor sie liest (Netzanschluss, Speicher, schaltbare Geräte).
  const komponente = (id: string, entityType: string, label: string, measure: string[], actuate: string[]) => ({
    id, entityType, typeLabel: label, role: entityType === 'grid-meter' ? 'grid' : entityType === 'battery-hybrid' ? 'storage' : 'consumer',
    label, control: actuate.length > 0, deviceId: 'help-box',
    capabilities: { measure: measure.map((channel) => ({ channel })), actuate: actuate.map((command) => ({ command })) },
    guards: null, syncStatus: 'in_sync', observed: { health: 'ok', lastTelemetryAt: JETZT, channels: measure, appliedType: entityType, reportedAt: JETZT }, edgeSourceId: null,
  });
  const entities = [
    komponente('help-battery', 'battery-hybrid', 'Speicher Scheune', ['soc_pct', 'battery_power_kw'], ['set_power']),
    komponente('help-grid', 'grid-meter', 'Netzanschluss', ['power_kw'], []),
    ...DEFS.map((d) => komponente(eid(d.id), d.typ, d.name, d.gemessen ? ['power_kw'] : [], d.schreibbar === false || OHNE_REGELN ? [] : LADE.includes(d.id as Id) ? ['limit_kw'] : ['on_off', ...(d.levels ? ['setpoint_kw'] : [])])),
    komponente('e-io', 'io-module', 'I/O-Modul Technikraum', [], []),
  ];

  // Eine aktive Regel: Negativpreise mitnehmen (Heizstab voll).
  const regelDoc = buildGuidedFlow({ conditions: [{ kind: 'price', direction: 'below', threshold: 0, hysteresis: 0.5 }], combinator: 'and',
    action: { kind: 'setpoint', entityId: eid('hs'), value: 3, ttlS: 300 } }, 'Negativpreise mitnehmen', SITE);
  const regelAus = buildGuidedFlow({ conditions: [{ kind: 'entity', entityId: 'help-battery', channel: 'soc_pct', direction: 'above', threshold: 90, hysteresis: 2 }], combinator: 'and',
    action: { kind: 'onoff', entityId: eid('klima'), ttlS: 300 } }, 'Speicher voll? Weiter', SITE);
  const flows = OHNE_REGELN ? [] : [
    { flowId: 'f-neg', name: 'Negativpreise mitnehmen', runtime: 'edge', latestVersion: 2, latestLifecycle: 'active', activeVersion: 2, updatedAt: JETZT, simulation: null, latestDocument: regelDoc, versions: [1, 2], preisBausteinAktiv: true },
    { flowId: 'f-voll', name: 'Speicher voll? Weiter', runtime: 'edge', latestVersion: 1, latestLifecycle: 'draft', activeVersion: null, updatedAt: JETZT, simulation: null, latestDocument: regelAus, versions: [1], preisBausteinAktiv: null },
  ];
  const ruleEvents = { recordingSince: '2026-09-01T00:00:00Z', countsToday: true, accuracySeconds: 15,
    rules: [{ ruleKind: 'flow', ruleRef: 'f-neg', switchedToday: 1, lastSwitchedAt: ts(52) }],
    events: [
      { id: 1, ruleKind: 'flow', ruleRef: 'f-neg', entityId: eid('hs'), kind: 'gestartet', state: null, previousState: null, reasonCode: 'price_below_threshold', actualKw: 3, detail: null, occurredAt: ts(52) },
    ] };

  // VOE-261 (`?wallbox=tausch`): die Box selbst spricht - nur die Wallbox hat sich an ihr nie gemeldet.
  if (WALLBOX_FALL === 'tausch') {
    Object.assign(api, { listDevices: result(sichtbareListe(hilfeGeraete.map((d) => ({ ...d, lastSeenAt: JETZT })))) });
  }
  let szene: { key: string; since: string; pausedEntityIds: string[] } | null = null;
  const vorSzene = new Map<string, (typeof status)[number]>();
  Object.assign(api, {
    schedule: result(plan),
    history: result(verlauf),
    telemetry: result([{ ts: JETZT, powerKw: netz[J], socPct: soc[J], pvPowerKw: pv[J], loadKw: gesamtLast(J), gridLimitKw: 22 }]),
    // Die Bühne ist eine Anlage MIT Preis-Zuleitung (ihre Preis-Regel hat heute
    // geschaltet, siehe ruleEvents): der Preis-Baustein ist entsperrt.
    prices: result({ biddingZone: 'DE-LU', currency: 'EUR', resolution: 'PT15M', points: preis.map((p, i) => ({ ts: ts(i), end: ts(i + 1), priceEurMwh: p * 10 })), boxFeed: { aktiv: true, grund: null } }),
    weather: result({ runAt: JETZT, points: (D.temp as number[]).map((t, i) => ({ ts: ts(i), temperatureC: t, cloudCoverPct: 10, ghiWM2: 0, dniWM2: 0, dhiWM2: 0, dniNormalWM2: 0 })) }),
    siteVerbraucher: result({ verbraucher, ladepunkte: { standard: { quelle: 'ueberschuss', herkunft: 'standard', ueberschussModus: 'pausieren' }, standardFolger: 0, gesamt: 2, rahmen }, rangliste }),
    saveRangliste: async (_s: string, eintraege: { art: string; entityId?: string }[]) => ({
      verbraucher, ladepunkte: { standard: null, standardFolger: 0, gesamt: 2, rahmen },
      rangliste: eintraege.map((e, i) => ({ position: i + 1, art: e.art, entityId: e.entityId ?? null, name: e.art === 'speicher' ? 'Speicher Scheune' : DEFS.find((d) => eid(d.id) === e.entityId)?.name ?? '' })),
    }),
    siteChargers: result(charging),
    chargingConfig: result({ gridLimitKw: 22, priorityChargePointIds: ['CP-WERKSTATT'], surplusPolicy: 'nur_sonne', storagePriority: 'speicher_vor_auto', frame: { rotationMinutes: 15 },
      storageReleaseReserveKwh: null, storageReleaseReserveStandardKwh: 1,
      // VOE-261: die Nennleistung (11 kW) bestimmt den Vorschlag für die Frage nach dem Anschluss.
      chargePoints: [{ chargePointId: 'CP-WERKSTATT', label: 'Wallbox Werkstatt', ratedKw: 11 }] }),
    // Das Rahmen-Blatt prüft die Grenze gegen den heute gebundenen Netzanschluss (AP-01 IP-13); das Haus hat keinen Standort.
    siteDetail: result({ ...site, standort: null }),
    saveCustomerChargingFrame: async (_s: string, body: { gridLimitKw: number }) => ({ gridLimitKw: body.gridLimitKw, priorityChargePointIds: ['CP-WERKSTATT'], surplusPolicy: 'nur_sonne', storagePriority: 'speicher_vor_auto', frame: { rotationMinutes: 15 } }),
    saveStorageReleaseReserve: async (_s: string, reserveKwh: number | null) => ({ gridLimitKw: 22, priorityChargePointIds: ['CP-WERKSTATT'], surplusPolicy: 'nur_sonne',
      storagePriority: 'speicher_vor_auto', frame: { rotationMinutes: 15 }, storageReleaseReserveKwh: reserveKwh, storageReleaseReserveStandardKwh: 1 }),
    consumerSchedule: result(consumerPlan),
    siteInterventions: result({ automationPaused: false, pausedUntil: null, interventions: [] }),
    siteAssets: result([{ id: 'st-batt', type: 'battery', deviceId: 'help-box', capacityKwh: 10, maxChargeKw: 5, maxDischargeKw: 5, roundtripEfficiencyPct: 92, speicherschonung: 'ausgewogen', pvCapacityKwp: null, moduleCount: null, azimuthDeg: null, tiltDeg: null, commissionedOn: null, registry: null, registryUnitId: null, registryFetchedAt: null }]),
    siteFahrzeuge: result({ fahrzeuge: [
      { tagRef: 'tagref_07cd1234', name: 'Kleinwagen', steuerart: { quelle: 'ueberschuss', herkunft: 'policy', ueberschussModus: 'pausieren' }, laedt: true, letzterLadepunkt: 'CP-WERKSTATT', letzteSichtungAm: JETZT },
      { tagRef: 'tagref_41ab5678', name: 'Familienauto', steuerart: { quelle: 'ueberschuss', herkunft: 'policy', ueberschussModus: 'mindestleistung', mindestleistungKw: 4.2 }, laedt: false, letzterLadepunkt: 'CP-CARPORT', letzteSichtungAm: ts(28) },
      { tagRef: 'tagref_99ff0000', name: null, steuerart: null, laedt: false, letzterLadepunkt: 'CP-CARPORT', letzteSichtungAm: '2026-09-20T15:00:00Z' },
    ] }),
    siteRuleEvents: result(ruleEvents),
    suggestionStates: result({ states: [] }),
    siteProfiles: result({ profiles: [
      ['marktvermarktung', 'Marktoptimierung', true], ['lastspitzenkappung', 'Lastspitzenkappung', false], ['atypische-netznutzung', 'Atypische Netznutzung', false],
    ].map(([id, label, moeglich]) => ({ id, label, active: false, state: 'aus', derivedActive: false, unlocks: { views: [], widgets: [], moneyStream: null },
      requirements: moeglich ? [] : [{ label: id === 'lastspitzenkappung' ? 'Leistungspreis' : 'Leistungsmessung', met: false }], blockedReason: null, origin: 'masterdata', flowRef: null,
      gatedNodeTypes: [], gatedNodesEnabled: true, exklusivGruppe: 'speicher', seit: null })), weitere: [] }),
    siteEntities: result({ registry: { revision: '1', composedAt: JETZT, deviceId: 'help-box', reportedRevision: '1', reportedAt: JETZT }, entities, localSetup: [], staleOnDevice: [] }),
    entityHistory: async (_s: string, entityId: string) => {
      const d = GESTEUERT.find((x) => eid(x.id) === entityId);
      const reihe = d && d.gemessen ? KW[d.id] : null;
      return { range: 'day', from: ts(0), to: ts(96), bucketMinutes: 15,
        channels: reihe ? { power_kw: Array.from({ length: J }, (_, i) => ({ start: ts(i), avg: reihe[i], min: reihe[i], max: reihe[i], last: reihe[i], n: 15 })) } : {} };
    },
    setzeSteuerart: async (_s: string, entityId: string, w: Record<string, unknown>) => {
      // Wie der Server: die Steuerart gilt danach (die Seite liest die Liste neu).
      const e = verbraucher.find((v) => v.entityId === entityId);
      if (e) e.steuerart = { ...w, herkunft: e.ladepunkt ? 'saeule' : 'policy' } as typeof e.steuerart;
      // Die Box: der nächste Herzschlag (eine Sekunde später) meldet noch die alte Bahn, der danach
      // die neue - mit neuer Meldezeit und frischer Messung des Steckers (gesendet › übernommen › gemessen).
      const cp = charging.chargers.find((c) => c.entityId === entityId);
      if (cp) {
        cp.quelleUebernommen = false;
        cp.reportedAt = '2026-09-29T11:10:05.000Z';
        window.setTimeout(() => {
          cp.quelle = bahn(w);
          cp.quelleUebernommen = true;
          cp.reportedAt = '2026-09-29T11:10:20.000Z';
          for (const con of cp.connectors) con.meteredAt = '2026-09-29T11:10:30.000Z';
        }, 1000);
      }
      return { steuerart: { ...w, herkunft: 'policy' }, aktiv: true, entityId };
    },
    setSuggestionState: async (_s: string, key: string, state: string) => ({ key, state, mutedUntil: state === 'nur_messen' ? null : '2099-01-01T00:00:00Z', updatedAt: JETZT }),
    clearSuggestionState: async () => undefined,
    // Die Szene (E6): pausiert die gewählten Geräte, bis sie endet - wie `SzenenService`.
    scene: async () => ({ scene: szene, offen: [], message: null }),
    startScene: async (_s: string, key: string, ids: string[]) => {
      for (const c of consumers) if (ids.includes(c.id)) { c.controlActivation = 'paused'; c.enabled = false; }
      // Die Box meldet ein pausiertes Gerät im sicheren Zustand: aus.
      for (const st of status) if (ids.includes(st.entityId)) { vorSzene.set(st.entityId, { ...st }); Object.assign(st, { state: 'ready', reasonCode: null, actualKw: st.actualKw == null ? null : 0 }); }
      szene = { key, since: JETZT, pausedEntityIds: ids };
      return { scene: szene, offen: [], message: `Szene ist an. ${ids.length} Geräte pausiert; der sichere Zustand des Geräts gilt.` };
    },
    endScene: async () => {
      for (const c of consumers) if (szene?.pausedEntityIds.includes(c.id)) { c.controlActivation = 'active'; c.enabled = true; }
      for (const st of status) { const vor = vorSzene.get(st.entityId); if (vor) Object.assign(st, vor); }
      vorSzene.clear();
      szene = null;
      return { scene: null, offen: [], message: 'Szene beendet. Alles wieder wie vorher.' };
    },
    chargingBoost: async () => ({ chargePointId: 'CP-WERKSTATT', connectorId: 1, active: true, note: 'ok' }),
    pauseAutomation: async () => ({ applied: true, pushed: true, kind: 'pause', endsAt: null, effectivePowerKw: null, ttlRenewed: false, message: 'ok' }),
    startBatteryOverride: async () => ({ applied: true, pushed: true, kind: 'speicher_laden', endsAt: null, effectivePowerKw: 5, ttlRenewed: false, message: 'ok' }),
  });
  // `?heizstab=shelly`: der Heizstab hängt an einem Shelly Pro 3 (drei Ausgänge als EIN Gerät) statt an einem
  // Ausgang des I/O-Moduls - sein Blatt zeigt dann dieselbe Steuerung wie seine Geräteseite (Smart zuerst, ein
  // Schalter je Phase, Einstellungen zum Aufklappen). Die Box meldet `heizstab_phasen`.
  if (new URLSearchParams(location.search).get('heizstab') === 'shelly') {
    const hs = consumers.find((c) => c.id === 'e-hs');
    if (hs) Object.assign(hs, { ioEntityId: null, ioChannel: null, controlKind: 'stepped', ratedPowerKw: 4.5, levelsKw: [0, 1.5, 3, 4.5] });
    const st = status.find((x) => x.entityId === 'e-hs');
    if (st) {
      Object.assign(st, {
        stufe: { commanded: 2, commanded_kw: 3, confirmed: 2, confirmed_kw: 3, outputs_on: [0, 1], mismatch_since: null, at: JETZT },
        heizstab: { stufe: 2, code: 'ueberschuss', grund: 'Heizt mit Überschuss.' },
      });
    }
    const basis = api.siteComponents.bind(api);
    Object.assign(api, {
      siteComponents: async (siteId: string) => {
        const b = await basis(siteId);
        return { ...b, components: [...b.components, {
          id: 'e-hs', role: 'consumer', entityType: 'heating-rod', label: 'Heizstab Warmwasser', brand: 'shelly',
          model: 'shelly_http', family: 'shelly_http', communication: 'shelly_http', sourceKind: 'builtin',
          templateRef: 'builtin:shelly:shelly_http', templateVersion: 1, definitionVersion: 1, edgeSourceId: 'src-hs',
          syncStatus: 'in_sync',
          connection: { ip: '192.168.178.43', port: 80, channels: [0, 1, 2], output_kw: [1.5, 1.5, 1.5], stages: [1, 2, 3], rotation: 'daily', anschluss: 'stern_mit_n' },
        }] };
      },
      edgeVersions: result(sichtbareListe([{ deviceId: 'help-box', siteId: SITE, coreVersion: 'edge-2026.11.05', paletteVersion: null,
        reportedAt: JETZT, capabilities: ['data_sources', 'heizstab_regler', 'heizstab_phasen'] }])),
    });
  }

  // `?erzeuger=engelhardt&ausstattung=bhkw`: eine Biogas-Anlage - ein Motor an der Anlagensteuerung, kein Speicher, kein
  // gesteuertes Gerät, kein Netzpunkt, kein Fahrplan. Ihre Erzeugung kommt im selben Feld wie PV (`pvPowerKw`); nur die
  // Ausstattung sagt, was sie ist. `ausstattung=solar,bhkw` ist dieselbe Anlage mit Solar dazu.
  const BIOGAS = new URLSearchParams(location.search).get('erzeuger') === 'engelhardt';
  if (BIOGAS) {
    consumers.length = 0;
    status.length = 0;
    const frage = new URLSearchParams(location.search);
    // Dieselbe Leistung wie in den Werten der Anlagensteuerung (`engelhardtWerte`).
    const grenze = GRENZE_LAGEN.find((l) => l === frage.get('grenze'));
    const kw = grenze ? grenzeIstKw(grenze) : frage.get('lage') === 'wunsch' ? 59.8 : 80.2;
    const leer = { pvKwh: null, loadKwh: null, gridImportKwh: null, gridExportKwh: null, batteryChargeKwh: null,
      batteryDischargeKwh: null, socMinPct: null, socMaxPct: null, socLastPct: null };
    Object.assign(api, {
      schedule: result(null),
      consumerSchedule: result(null),
      history: result({ ...verlauf, buckets: buckets.map((b, i) => ({ ...b, ...leer, pvKwh: (i < 40 ? 82 : i < 44 ? 0 : kw) / 4 })) }),
      telemetry: result([{ ts: JETZT, powerKw: null, socPct: null, pvPowerKw: kw, loadKw: null, gridLimitKw: null }]),
      siteVerbraucher: result({ verbraucher: [], ladepunkte: { standard: null, standardFolger: 0, gesamt: 0, rahmen: null }, rangliste: [] }),
      siteChargers: result({ budget: null, chargers: [] }),
      siteAssets: result([]),
      siteEntities: result({ registry: null, entities: [], localSetup: [], staleOnDevice: [] }),
      siteRuleEvents: result({ ...ruleEvents, rules: [], events: [] }),
    });
    // `&sps=1[&lage=frei|wunsch|nb|…]`: dazu die Anlagensteuerung (PFC200) mit freigegebenem Koppelbild - die Karte, die
    // bis 12/2026 nur in der Ansicht „nur messen“ stand. Ihre Lesungen stehen auf der Uhr der Aufnahmen.
    if (frage.get('sps') === '1') {
      const lage = ENGELHARDT_LAGEN.find((l) => l === frage.get('lage')) ?? 'frei';
      const um = Date.parse(JETZT) - Date.parse(SPS_JETZT);
      const zeitgleich = <T,>(w: T): T => JSON.parse(JSON.stringify(w), (_k, v) =>
        typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(Date.parse(v) + um).toISOString() : v) as T;
      Object.assign(api, {
        anlagensteuerungen: result({ einrichtung: { moeglich: true, grund: null, boxen: [] }, steuerungen: [engelhardt()] }),
        anlagensteuerungWerte: result(zeitgleich(engelhardtWerte(lage))),
        anlagensteuerungKoppelbild: result(zeitgleich(koppelbildEngelhardt(lage))),
        netzVermarktung: result({ ...engelhardtNv(), site_id: SITE }),
      });
      // `&grenze=<Lage>`: mit dem Regler „Leistung begrenzen“ (die Route dazu belegt `help-fixtures.ts`).
      if (grenze) {
        Object.assign(api, {
          anlagensteuerungen: result({ einrichtung: { moeglich: true, grund: null, boxen: [] }, steuerungen: [grenzeSteuerung()] }),
          anlagensteuerungWerte: async () => grenzeWerte(grenze, new Date()),
          anlagensteuerungKoppelbild: async () => grenzeKoppelbild(grenze, new Date()),
          netzVermarktung: result({ ...grenzeNv(), site_id: SITE }),
        });
      }
    }
  }

  Object.assign(consumersApi, {
    list: result(consumers),
    status: result(status),
    overrides: result([]),
    startOverride: async () => ({ applied: true, pushed: true, kind: 'start', endsAt: null, effectivePowerKw: 3, gridImportPossible: true, ttlCapped: false, message: 'ok' }),
    clearOverride: async () => ({ applied: true, pushed: true, kind: 'clear', endsAt: null, effectivePowerKw: null, gridImportPossible: false, ttlCapped: false, message: 'ok' }),
    patch: async (_s: string, id: string) => consumers.find((c) => c.id === id),
  });

  // UEMS (SZ-1/SZ-2 A): `?funktion=kein_objekt|aktiv|angehalten` stellt „Steuern & Optimieren“ dieser
  // Anlage. Ohne den Parameter bleibt `/funktionen` ungestellt - die Seite behauptet dann nichts.
  const funktion = new URLSearchParams(location.search).get('funktion');
  if (funktion === 'kein_objekt' || funktion === 'aktiv' || funktion === 'angehalten') {
    const f = ahrenbergFunktionen();
    const anlage = f.standorte[0].steuern.anlagen[0];
    anlage.id = SITE;
    Object.assign(anlage.teilnahme, funktion === 'kein_objekt'
      ? { zustand: 'kein_objekt', seit: null, text: 'Nimmt noch nicht an Steuern & Optimieren teil', aktionen: ['aufnehmen'], ruhe_hinweis: { jetzt: false, beim_anhalten: false } }
      : funktion === 'angehalten'
        ? { zustand: 'angehalten', seit: '2026-09-29T08:00:00+02:00', text: 'Angehalten seit 29.09.2026 08:00', aktionen: ['fortsetzen', 'beenden'], ruhe_hinweis: { jetzt: false, beim_anhalten: false } }
        : { zustand: 'aktiv', aktionen: ['anhalten', 'beenden'], ruhe_hinweis: { jetzt: false, beim_anhalten: false } });
    Object.assign(api, {
      // Die Rechte der Funktion gelten am Standort: dieselbe Person mit ihren Standorten (die Hilfe-Daten haben keine).
      selbstauskunft: result(rechteSeed().me),
      funktionen: result(f),
      funktionSteuern: async (_s: string, aktion: string) => ({ aktion, betroffen: [], standort: f.standorte[0] }),
    });
  }

  // Mandantensprung (Auftrag vom 29.10.2026): `?sprung=1` zeigt dieselbe Anlage der Plattform-Administration, die ohne
  // Unterstützung in den Kundenbereich gesprungen ist - Plattform-Token, gemerkter Mandant und `/me` aus dem
  // Vertragsfall `sprung-*` (Kundenadministrator, unternehmensweit, Zugang „umschalter“), wie die API ihn liefert.
  const sprung = new URLSearchParams(location.search).get('sprung') === '1';
  const MANDANT = { id: 'help-tenant', name: 'Beispielbetrieb', segment: 'B2C', plan: 'mvp', betriebsart: null,
    betriebsartEffective: null, createdAt: '2026-03-12T08:00:00Z' };
  if (sprung) {
    Object.assign(keycloak, { tokenParsed: { name: 'Lena Voss', email: 'support-voss@voltpilot.local',
      realm_access: { roles: ['platform-admin'] } } });
    sessionStorage.setItem('vp-tenant-override', MANDANT.id);
    Object.assign(api, {
      selbstauskunft: result({ ...rechteSeed('LV', SPRUNG_FALL).me, kundenbereich: { id: MANDANT.id, name: MANDANT.name, beendet: null } }),
    });
  }

  // `?paket=zuhause`: der Kunde hat nur seine Basis (Durchsetzung an, nichts zugebucht) - VOE-156 „Portal zeigt nur, was zum Paket gehört“.
  if (new URLSearchParams(location.search).get('paket') === 'zuhause') {
    const vorherCtx = api.tenantContext;
    Object.assign(api, {
      tenantContext: async () => ({
        ...(await vorherCtx()), segment: 'B2C', basis: 'basis-zuhause', durchsetzung: true, gebuchteModule: [], buchbareModule: [],
      }),
    });
    modulKunde('basis-zuhause', ['speicher-fahrplan', 'weitere-geraete-regeln', 'individuell']);
  }

  // Die Regeln (`/flows`) laufen über fetch - dieselbe Abkürzung wie in den Hilfe-Beispieldaten.
  const vorher = window.fetch;
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (sprung && url.pathname === '/api/v1/admin/tenants') return json([MANDANT]);
    if (url.pathname.endsWith(`/sites/${SITE}/flows`) && (!init?.method || init.method === 'GET')) return json(BIOGAS ? [] : flows);
    if (/\/flows\/[^/]+\/versions\/\d+\/activate$/.test(url.pathname)) return json({ activated: true, message: 'aktiv', published: true, lifecycle: 'active' });
    if (url.pathname.endsWith(`/sites/${SITE}/flows`) && init?.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}'));
      return json({ flowId: 'f-neu', flowVersion: 1, siteId: SITE, name: body.name, runtime: 'edge', lifecycle: 'draft', document: body.document, simulation: null, createdAt: JETZT, updatedAt: JETZT, simulatedAt: null, activatedAt: null });
    }
    return vorher(input, init);
  };
}
