import { sichtbareListe } from '../src/test/rollenFixtures';
import meldungsTabelle from '../../../services/api/src/main/resources/geraetemeldungen/tabelle.json';
import { werkAhrenberg } from '../src/test/standorteFixtures';
import './rollen-fixture';
import React from 'react';
import ReactDOM from 'react-dom/client';
import {
  api,
  ApiError,
  type AnlagensteuerungVerlauf,
  type Device,
  type Netzanschluss,
  type NetzanschlussAnfrage,
  type NetzanschlussBinden,
  type Site,
  type SiteEntity,
  type UemsDatenquelle,
  type UemsGeraet,
} from '../src/api';
import { keycloak } from '../src/auth';
import { consumersApi } from '../src/consumers/consumersApi';
import { erzeugerVorgabenApi } from '../src/erzeugerVorgabenApi';
import { biogasLageApi, type BiogasLage, type BiogasWert } from '../src/biogasLageApi';
import { biogasBefundApi, type BiogasBefund } from '../src/biogasBefundApi';
import { anlagensteuerungGeraetId, behaelterGeraetId, einheitGeraetId } from '../src/geraetAdresse';
import { anbindungApi } from '../src/geraetAnbindung';
import { anlagensteuerungApi } from '../src/anlagensteuerungApi';
import { leistungBegrenzenApi, type Leistungsgrenze, type LeistungsgrenzeSetzen } from '../src/leistungBegrenzenApi';
import { ausstattungApi } from '../src/ausstattungApi';
import type { GeraetMeldetAntwort, GeraetMeldungZeile } from '../src/geraetMeldet';
import { entitiesApi } from '../src/entitiesApi';
import { meldungenApi } from '../src/meldungenApi';
import { AufbauSection } from '../src/pages/AufbauSection';
import { BoxSeiteSection } from '../src/pages/BoxSeiteSection';
import { GatewaySeiteSection } from '../src/pages/GatewaySeiteSection';
import { GeraetSeiteSection } from '../src/pages/GeraetSeiteSection';
import { TechnikSection } from '../src/pages/AnlageTechnik';
import { AnlagensteuerungKarten } from '../src/steuerung/AnlagensteuerungKarte';
import { VerlaufExplorer } from '../src/components/VerlaufExplorer';
import {
  buettner,
  buettnerNv,
  buettnerWerte,
  ENTITY_BUETTNER,
  ENTITY_ENGELHARDT,
  ENTITY_GORE,
  ENGELHARDT_LAGEN,
  engelhardt,
  engelhardtNv,
  engelhardtWerte,
  koppelbildEngelhardt,
  type EngelhardtLage,
  gore,
  goreGeraet,
  goreNv,
  goreVerlauf,
  goreWerte,
  JETZT,
  koppelbildBuettner,
} from '../src/test/anlagensteuerungFixtures';
import {
  GRENZE_LAGEN, grenzeKoppelbild, grenzeNv, grenzeSteuerung, grenzeVorgaben, grenzeWerte, leistungsgrenzeBeispiel, type GrenzeLage,
} from '../src/test/leistungsgrenzeFixtures';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';
import '../src/steuerung/steuerung.css';

(keycloak as unknown as { token: string; updateToken: () => Promise<boolean> }).token = 'e2e-token';
(keycloak as unknown as { updateToken: () => Promise<boolean> }).updateToken = async () => false;
// `&admin=1`: die technische Sicht (Plattform-Admin) für den Zeilenklick im Aufbau.
if (new URLSearchParams(window.location.search).get('admin') === '1') {
  (keycloak as unknown as { tokenParsed: unknown }).tokenParsed = { realm_access: { roles: ['platform-admin'] } };
}

/**
 * E2E-Bühne UEMS EZ-10 „Steuerung, Anlage, Messwerte“: die vier Flächen einer Erzeugeranlage mit
 * Anlagensteuerung, belegt mit den fiktiven Anlagen Gore (PV) und Büttner (BHKW) aus
 * `src/test/anlagensteuerungFixtures.ts`. `?fall=gore|buettner`, `&flaeche=steuerung|geraet|einstellungen|verlauf|aufbau|box|einheit|gateway`.
 * `flaeche=aufbau` (GE-1 „je Kasten ein Eintrag“): der Aufbau mit der Steuerung und ihrem Weg DQ-1 — seit GE-3 mit
 * ihren Wechselrichtern darunter; `&form=gateway` stellt eine zweite Steuerung (Unit 2) an denselben Weg und einen
 * angefangenen Anschluss DQ-2 dazu. `flaeche=box` (GE-4) ist die Box-Seite mit denselben Daten: „Geräte an dieser Box"
 * aus derselben Zuordnung wie der Aufbau. `flaeche=einheit&te=2` (GE-3): die Seite einer Einheit, mit Tageskurven von heute.
 * `flaeche=gateway` (GE-5): die Seite des Wegs DQ-1 — mit `&form=gateway` ein Gateway mit zwei Steuerungen, ohne die
 * Gegenprobe (1 : 1, keine Gateway-Seite).
 * `&update=laedt` (Erstverbindung S2): die Box ist eben verbunden und holt sich die neueste Software.
 * `&koppel=1` (PFC200 Stufe 4): die Steuerung hat ein Koppelbild mit drei Stellplätzen; ohne es antwortet die Route
 * wie ein älteres Backend (keine Stellplätze).
 * `?fall=engelhardt&lage=nb|dv|dv-unter-nb|not-aus` (Konzept Engelhardt): ein MAN, luox über die VoltPilot-Box
 * (`d_kanal` 3) - mit dem Block „Vorrang an dieser Anlage“; `&koppel=1` gibt ihm den einen Stellplatz.
 * `&grenze=<Lage>` („Leistung begrenzen“, `src/test/leistungsgrenzeFixtures.ts`): derselbe Motor mit dem Regler, ohne
 * Direktvermarkter; `window.__grenze('gesperrt')` wechselt die Lage, der nächste Takt zeigt sie.
 * `&meldet=motor|fremd|ohne-einheit` („Das Gerät meldet“, Teil bhkw-stoerungen): die Box meldet an der Steuerung die Fehlercode 3325 des
 * Motors 1 (`motor`), nur Motor 2 (`fremd`) oder einen Code ohne frische Einheit (`ohne-einheit`); Titel, Ursache, Rat und
 * Herstellertext lesen aus der Tabelle des Servers, nicht aus einem Muster.
 * Belegt ist, was die Flächen fragen; alles Übrige antwortet „nichts da“ - die Bühne ruft nie eine Cloud.
 */
const frage = new URLSearchParams(window.location.search);
const fallParam = frage.get('fall');
const grenzeParam = GRENZE_LAGEN.find((l) => l === frage.get('grenze')) ?? null;
const fall = grenzeParam ? 'engelhardt' : fallParam === 'buettner' || fallParam === 'engelhardt' ? fallParam : 'gore';
const lage: EngelhardtLage = ENGELHARDT_LAGEN.find((l) => l === frage.get('lage')) ?? 'nb';
const flaeche = frage.get('flaeche') ?? 'steuerung';
const gatewayForm = frage.get('form') === 'gateway';
const teNr = Number(frage.get('te') ?? '2');
const updatePhase = frage.get('update');
const mitKoppel = frage.get('koppel') === '1';
// Konzept Anlagenarten S1: `&standort=1` stellt die Anlage an einen Standort ohne Netzanschluss - das Blatt
// „Netzbetreiber“ legt ihn dann an und bindet die Anlage. Ohne den Schalter bleibt die Bühne wie bisher.
const mitStandort = frage.get('standort') === '1';

let grenzeLage: GrenzeLage | null = grenzeParam;

const F = grenzeParam
  ? { s: grenzeSteuerung(), w: engelhardtWerte('frei'), nv: grenzeNv(), entity: ENTITY_ENGELHARDT, name: 'Biogasanlage' }
  : fall === 'gore'
  ? { s: gore(), w: goreWerte(), nv: goreNv(), entity: ENTITY_GORE, name: 'Gore' }
  : fall === 'engelhardt'
    ? { s: engelhardt(), w: engelhardtWerte(lage), nv: engelhardtNv(), entity: ENTITY_ENGELHARDT, name: 'Biogas Engelhardt' }
    : { s: buettner(), w: buettnerWerte(), nv: buettnerNv(), entity: ENTITY_BUETTNER, name: 'Büttner/Engelhard' };
// `&einheitname=BHKW Nord`: die erste Einheit trägt eine Bezeichnung, wie nach „Bearbeiten“ auf der Seite des Motors.
const einheitname = frage.get('einheitname');
if (einheitname) F.s.einheiten[0] = { ...F.s.einheiten[0], bezeichnung: einheitname };
// Die Werte altern nicht: die Bühne stellt ihre Lesungen auf „jetzt“.
const jetzt = Date.now();
const versatz = jetzt - Date.parse(JETZT);
// `&biogas=1`: Motor 1 steht (bereit, 0 kW bei 80 kW Soll), obwohl Gas da ist - der Befund unten sagt dasselbe wie die Motorzeile.
const motorSteht: Record<string, number> = {
  'erzeuger.a.p_erzeugung_w': 0, 'erzeuger.a.anlage_zustand': 1, 'erzeuger.te[1].t_zustand': 1, 'erzeuger.te[1].t_bits': 0b0011,
  'erzeuger.te[1].t_p_ist_w': 0, 'erzeuger.te[1].t_p_soll_w': 80_000,
};
const mitBiogasBild = frage.get('biogas') === '1' && fall === 'engelhardt' && !grenzeParam;
const werte = {
  ...F.w,
  werte: F.w.werte.map((x) => ({ ...x, ...(mitBiogasBild && x.point_key in motorSteht ? { wert: motorSteht[x.point_key] } : {}), gemessen_am: x.gemessen_am ? new Date(Date.parse(x.gemessen_am) + versatz).toISOString() : null })),
};

// „Das Gerät meldet“ am Motor: die Zeile ist ein Eintrag der Tabelle des Servers, mit dem Wortlaut, den Kunden lesen.
const meldetParam = frage.get('meldet');
const motorEintrag = (code: string, einheit: number | null): GeraetMeldungZeile => {
  const fam = meldungsTabelle.familien.easygen;
  const e = (fam.woerter.fehler.codes as Record<string, { hersteller: string; titel: string; ursache: string; schritt: string; lage: string }>)[code];
  return {
    entityId: F.entity, familie: 'easygen', wort: 'fehler1', wortAnzeige: fam.woerter.fehler.anzeige, code: Number(code),
    titel: e.titel, ursache: e.ursache, schritt: e.schritt, lage: e.lage as GeraetMeldungZeile['lage'],
    herstellertext: e.hersteller, herkunft: 'Woodward easYgen', von: new Date(jetzt - 20 * 60_000).toISOString(), bis: null,
    block: 1, einheit,
  };
};
const geraetMeldetAntwort = (): GeraetMeldetAntwort | null =>
  meldetParam === 'motor'
    ? { status: 'meldet', gelesenAm: new Date(jetzt - 30_000).toISOString(), aktuell: [motorEintrag('3325', 1)],
        verlauf: [{ ...motorEintrag('15126', 1), von: new Date(jetzt - 3 * 3600_000).toISOString(), bis: new Date(jetzt - 2 * 3600_000).toISOString() }] }
    : meldetParam === 'fremd'
      ? { status: 'meldet', gelesenAm: new Date(jetzt - 30_000).toISOString(), aktuell: [motorEintrag('3325', 2)], verlauf: [] }
      : meldetParam === 'ohne-einheit'
        ? { status: 'meldet', gelesenAm: new Date(jetzt - 30_000).toISOString(), aktuell: [motorEintrag('3325', null)], verlauf: [] }
        : null;

const site = {
  id: `site-${fall}`,
  name: F.name,
  biddingZone: 'DE-LU',
  latitude: null,
  longitude: null,
  plantKind: 'direktvermarktung',
  anzulegenderWertCtKwh: null,
  tarifArt: 'ohne',
  tarifParamCtKwh: null,
  netzladenErlaubt: false,
  maxFeedInKw: null,
} as unknown as Site;

const box: Device = {
  id: `box-${fall}`,
  siteId: site.id,
  externalRef: `edge-${fall}`,
  kind: 'inverter',
  name: `Box ${F.name}`,
  status: 'active',
  lastSeenAt: new Date(jetzt).toISOString(),
  createdAt: updatePhase ? new Date(jetzt - 3 * 60_000).toISOString() : null,
};

const steuerungEntity = {
  id: F.entity,
  entityType: 'anlagensteuerung',
  typeLabel: 'Anlagensteuerung',
  role: null,
  label: F.s.bezeichnung ?? 'Anlagensteuerung',
  control: false,
  deviceId: null,
  capabilities: { measure: [] },
  guards: null,
  syncStatus: 'in_sync',
  observed: null,
  edgeSourceId: null,
} as unknown as SiteEntity;

const geraet = fall === 'gore'
  ? goreGeraet()
  : {
      ...goreGeraet(),
      id: F.s.geraet_id,
      kennzeichen: F.s.kennzeichen,
      einbau_kennzeichen: F.s.einbau_kennzeichen,
      bezeichnung: F.s.bezeichnung,
      typ: F.s.typ,
      komponenten: [{ entity_id: F.entity, gueltig_ab: F.s.eingebaut_am, gueltig_bis: null }],
      teile: F.s.einheiten.map((e) => ({
        id: e.teil_id, teilart: 'erzeugungseinheit', steckplatz: null, bezeichnung: e.bezeichnung, typ: e.typ,
        seriennummer: null, eingebaut_am: e.eingebaut_am, ausgebaut_am: null, te_nr: e.te_nr, einheit_art: e.einheit_art,
        nennleistung_kw: e.nennleistung_kw, registry_unit_id: e.registry_unit_id, typ_bild: e.typ_bild,
      })),
    };

// GE-1: der Weg der Steuerung, gelesen von der Box der Bühne; am Gateway trägt er zwei Steuerungen (Unit 1 und 2).
const liefert = {
  zustand: 'liefert', fehlerklasse: null, seit: null, gelesen_am: new Date(jetzt - 5_000).toISOString(),
  anfragen_pro_minute: 12, messwerte_pro_minute: 305, gemeldet_am: new Date(jetzt).toISOString(), text: 'Liefert Daten',
} as const;
const weg = (id: string, kennzeichen: string, o: Partial<UemsDatenquelle> = {}): UemsDatenquelle => ({
  id, kennzeichen, name: 'Anlagensteuerung', anlage: site.id, protokoll: 'modbus_tcp', adresse: F.s.datenquelle.adresse,
  geraete_ids: gatewayForm ? [1, 2] : [1], netz: null, mehrere_leser: false, steuerquelle: false, vergleichsquelle: false,
  kadenz_s: 5, archiviert_am: null, zustaendige_box: { id: box.id, name: box.name, heimat_anlage: site.id },
  zeitraeume: [], rueckmeldung: liefert, ...o,
});
const ZWEITE = `${F.entity}-unit2`;
const zweiteSteuerung = { ...steuerungEntity, id: ZWEITE, label: 'Anlagensteuerung Unit 2' } as SiteEntity;
const datenquellen = gatewayForm
  ? [weg(F.s.datenquelle.id, 'DQ-1', { name: 'Steuerungen Halle' }), weg('dq-entwurf', 'DQ-2', { name: null, adresse: '192.168.1.60:502', rueckmeldung: null })]
  : [weg(F.s.datenquelle.id, 'DQ-1')];
const uemsGeraete: UemsGeraet[] = gatewayForm
  ? [
      { ...geraet, geraete_id: 1 },
      { ...geraet, id: `${geraet.id}-2`, kennzeichen: 'G-8', einbau_kennzeichen: 'G-8', geraete_id: 2, teile: [],
        komponenten: [{ entity_id: ZWEITE, gueltig_ab: geraet.komponenten[0].gueltig_ab, gueltig_bis: null }] },
    ]
  : [geraet];
const lebendig = (id: string) => ({ id, entityType: 'anlagensteuerung', typeLabel: 'Anlagensteuerung', label: null, category: 'meter', health: 'ok', capabilities: [] });

/**
 * GE-3: die Kurven von HEUTE für die Seite einer Einheit — Ist und Soll je Viertelstunde bis jetzt (PV mit der Sonne,
 * BHKW gleichmäßig) und der Zählerstand Erzeugung `t_e`, der mit dem Ist wächst. Alle Zahlen sind Beispiele.
 */
function heuteVerlauf(): AnlagensteuerungVerlauf {
  const von = new Date(jetzt);
  von.setHours(0, 0, 0, 0);
  const viertel = Math.floor((jetzt - von.getTime()) / 900_000);
  const kurven: AnlagensteuerungVerlauf['kurven'] = [];
  for (const e of F.s.einheiten) {
    const ist: number[] = [];
    for (let q = 0; q <= viertel; q += 1) {
      const h = q / 4;
      ist.push(fall === 'gore' ? Math.max(0, Math.round(Math.sin(((h - 6.5) / 12.5) * Math.PI) * (40_000 + e.te_nr * 500))) : grenzeParam ? (h < 8 ? 82_000 : h < 10 ? 0 : 80_200) : 60_000 + e.te_nr * 2_000);
    }
    const eimer = (werte: number[]) =>
      werte.map((w, q) => ({ start: new Date(von.getTime() + q * 900_000).toISOString(), avg: w, min: w - 300, max: w + 300, last: w, n: 180 }));
    let zaehler = 471_500 + e.te_nr * 1_000;
    const stand = ist.map((w) => {
      const vorher = zaehler;
      zaehler += w / 4000;
      return { vorher, nachher: zaehler };
    });
    const kurve = (feld: string, einheit: 'W' | 'kWh', b: ReturnType<typeof eimer>) => ({
      point_key: `erzeuger.te[${e.te_nr}].${feld}`, abschnitt: 'te[*]', feld, te_nr: e.te_nr, einheit, eimer: b,
    });
    kurven.push(kurve('t_p_ist_w', 'W', eimer(ist)));
    kurven.push(kurve('t_p_soll_w', 'W', eimer(ist.map((w) => (w > 0 ? 53_000 : 0)))));
    kurven.push(kurve('t_e', 'kWh', stand.map((x, q) => ({
      start: new Date(von.getTime() + q * 900_000).toISOString(), avg: x.nachher, min: x.vorher, max: x.nachher, last: x.nachher, n: 15,
    }))));
  }
  return {
    geraet_id: F.s.geraet_id, entity_id: F.entity, range: 'day', from: von.toISOString(),
    to: new Date(von.getTime() + 86_400_000).toISOString(), bucket_minutes: 15, kurven,
  };
}

const ok = <T,>(wert: T) => () => Promise.resolve(structuredClone(wert));
// PFC200 Stufe 4: das Koppelbild lebt mit - ein angenommener Schalt-Test macht den Stellplatz freigabebereit.
const koppel = grenzeParam ? grenzeKoppelbild(grenzeParam, new Date()) : !mitKoppel ? null : fall === 'engelhardt' ? koppelbildEngelhardt(lage) : koppelbildBuettner();
let nv = F.nv;
const belegt: Record<string, (...args: never[]) => Promise<unknown>> = {
  anlagensteuerungen: ok({ einrichtung: { moeglich: true, grund: null, boxen: [] }, steuerungen: [F.s] }),
  anlagensteuerungWerte: (async () => (grenzeLage ? grenzeWerte(grenzeLage, new Date()) : structuredClone(werte))) as never,
  anlagensteuerungVerlauf: ok(flaeche === 'einheit' ? heuteVerlauf() : goreVerlauf()),
  anlagensteuerungKoppelbild: (async () => structuredClone(grenzeLage && grenzeLage !== grenzeParam ? grenzeKoppelbild(grenzeLage, new Date()) : koppel)) as never,
  // GE-3: Steuerung › Geräte und Verlauf verweisen auf die Seiten der Einheiten — unter der Box der Anlage.
  listDevices: ok(sichtbareListe([box])),
  geraetMeldet: (async () => structuredClone(geraetMeldetAntwort())) as never,
  boxSoftwareUpdate: ok(updatePhase
    ? { phase: updatePhase, release: 'edge-light-2026.11.13', seit: new Date(jetzt - 130_000).toISOString(), fertigAm: null, updateLaeuft: true }
    : { phase: 'keins', release: null, seit: null, fertigAm: null, updateLaeuft: false }),
  netzVermarktung: (async () => structuredClone(nv)) as never,
  netzVermarktungAendern: (async (_s: string, b: Record<string, unknown>) =>
    structuredClone((nv = { ...nv, ...b, revision: nv.revision + 1 } as typeof nv))) as never,
  erzeugungseinheitAendern: (async (_g: string, n: number, b: Record<string, unknown>) =>
    ({ ...F.s.einheiten.find((e) => e.te_nr === n), ...b })) as never,
  siteEntities: ok({
    registry: null, entities: gatewayForm ? [steuerungEntity, zweiteSteuerung] : [steuerungEntity], localSetup: [], staleOnDevice: [],
  }),
  // Der Aufbau liest die Lebendigkeit der Steuerung aus der Topologie (EZ-22); die übrigen Flächen brauchen sie nicht.
  topology: ok({
    schemaVersion: '1.0',
    entities: flaeche === 'aufbau' || flaeche === 'box' || flaeche === 'gateway' ? [lebendig(F.entity), ...(gatewayForm ? [lebendig(ZWEITE)] : [])] : [],
    topology: { schema_version: '1.0', nodes: [] },
  }),
  datenquellen: ok({ datenquellen }),
  siteSources: ok([]),
  siteComponents: ok({ componentAuthority: 'portal', components: [] }),
  controlStatus: ok(null),
  curtailmentStatus: ok(null),
  edgeVersions: ok(sichtbareListe([])),
  siteChargers: ok({ budget: null, chargers: [] }),
  entityStrategies: ok({}),
  siteInterventions: ok({ automationPaused: false, pausedUntil: null, interventions: [] }),
  schedule: ok({ slots: [], generatedAt: null }),
  registerWriteTargets: ok([]),
  registerWriteHistory: ok([]),
  registerKnowledge: ok([]),
  uemsGeraete: ok({ geraete: uemsGeraete }),
  komponenteMesskanaele: ok({ messkanaele: [] }),
  geraetEinstellungen: ok({ gueltig: [], historie: [] }),
  geraetAenderungen: ok({ eintraege: [], achse: 'wirkung', von: null, bis: null, weiter: null }),
  entityHistory: ok({ range: 'day', from: '', to: '', bucketMinutes: 15, channels: {} }),
  siteAssets: ok([]),
  history: ok({ range: 'day', from: '', to: '', bucketMinutes: 15, buckets: [] }),
  // Wie der Server: `as-…` ist ihm kein Gerät (`DeviceScopes`), die Seite fragt über die Komponente.
  commandHistory: (async (_s: string, q: { device?: string | null }) => {
    if (q.device?.startsWith('as-')) throw new ApiError(404, 'Gerät nicht gefunden.');
    // Wie der Server: mit einer Freigabe im Koppelbild schickt die Box dieser Steuerung etwas.
    const freigegeben = koppel?.stellplaetze.some((p) => p.freigabe.status === 'freigegeben') ?? false;
    return {
      recordingSince: freigegeben ? new Date(jetzt - 30 * 86_400_000).toISOString() : null, accuracySeconds: 60, from: new Date(jetzt - 86_400_000).toISOString(), to: new Date(jetzt).toISOString(),
      entityId: F.entity, entityLabel: F.s.bezeichnung, writes: freigegeben, truncated: false, total: 0, entries: [],
    };
  }) as never,
};
// S1: ein Standort mit dieser Anlage und (noch) ohne Netzanschluss; was das Blatt schreibt, steht in `window.__netz`.
if (mitStandort) {
  const st = werkAhrenberg({
    anlagen: [{ id: site.id, name: site.name, gueltigAb: '2024-03-12', gueltigBis: null }],
    anlagenZahl: 1,
  });
  const kopf = { id: st.id, kurzzeichen: st.kurzzeichen };
  let anschluesse: Netzanschluss[] = [];
  const netz: { art: string; body: unknown }[] = [];
  (window as unknown as { __netz: typeof netz }).__netz = netz;
  Object.assign(belegt, {
    standorte: (async () => ({ stichtag: null, standorte: [st], nichtGezeigt: [], nochNichtZugeordnet: null })) as never,
    netzanschluesse: (async () => ({
      standort: kopf, stichtag: null, kennzeichen_vorschlag: 'NA-1', netzanschluesse: structuredClone(anschluesse),
    })) as never,
    netzanschlussAnlegen: (async (_st: string, body: NetzanschlussAnfrage) => {
      netz.push({ art: 'anlegen', body });
      const n: Netzanschluss = {
        ...body, id: 'na-1', kennzeichen: 'NA-1', standort: kopf, hinweise: [], anlagen: [], angelegt_am: new Date(jetzt).toISOString(),
      };
      anschluesse = [n];
      return structuredClone(n);
    }) as never,
    netzanschlussBinden: (async (_st: string, id: string, body: NetzanschlussBinden) => {
      netz.push({ art: 'binden', body });
      anschluesse = anschluesse.map((n) => n.id !== id ? n : {
        ...n, anlagen: [{ id: `b-${body.anlage_id}`, anlage: { id: body.anlage_id, name: site.name }, gueltig_ab: body.gueltig_ab, gueltig_bis: null }],
      });
      // Der Netzbetreiber der Anlage ist der ihres Anschlusses (wie `AnlagensteuerungRepository.netzbetreiber`).
      nv = { ...nv, netzbetreiber: anschluesse[0]?.netzbetreiber ?? null };
      return structuredClone(anschluesse[0]);
    }) as never,
  });
}
// `&langsam=1`: jeder Abruf der Geräteseite nach dem ersten braucht 1,5 s, wie im echten Netz - ein Neuladen der Seite zeigt dann seinen Ladezustand.
if (frage.get('langsam') === '1') {
  const seite = belegt.siteEntities;
  let abrufe = 0;
  belegt.siteEntities = ((...a: never[]) => (abrufe++ === 0 ? seite(...a) : new Promise((r) => setTimeout(r, 1500)).then(() => seite(...a)))) as never;
}
const offen = api as unknown as Record<string, unknown>;
for (const [name, wert] of Object.entries(offen)) {
  if (typeof wert !== 'function') continue;
  offen[name] = belegt[name] ?? (() => Promise.reject(new Error(`E2E-Bühne: ${name} ist nicht belegt`)));
}
Object.assign(consumersApi, { list: ok([]), overrides: ok([]), status: ok([]) });
// Anlage v1 §6.8 (Scheibe S7): mit `admin=1` holt „Komponente technisch anlegen" den Typkatalog
// beim Einblenden - ohne diese Belegung ein echter, scheiternder Netzzugriff (admin-only-Route).
Object.assign(entitiesApi, { typeCatalog: ok({ catalog_version: '1', types: [] }) });
// GE-2: Technik › „Verlauf der Anbindung“ liest das Protokoll des Wegs DQ-1.
const urheber = { name: 'Ines Kaltenbach', rolle: 'kundenadministrator', art: 'kunde' };
Object.assign(anbindungApi, {
  verlauf: ok({
    eintraege: [
      { id: 2, art: 'zustaendigkeit_begonnen', text: 'Zuständigkeit begonnen', box: { id: box.id, name: box.name, heimat_anlage: site.id },
        ergebnis: null, gilt_ab: new Date(jetzt - 3_600_000).toISOString(), urheber, zeitpunkt: new Date(jetzt - 3_600_000).toISOString() },
      { id: 1, art: 'angelegt', text: 'Datenquelle angelegt: Anlagensteuerung', box: null, ergebnis: null,
        gilt_ab: new Date(jetzt - 7_200_000).toISOString(), urheber, zeitpunkt: new Date(jetzt - 7_200_000).toISOString() },
    ],
  }),
});
// GE-3: die Aktivität einer Einheit — die Vorgabe der ganzen Anlage seit heute 10:58, keine Meldung.
const heute1058 = new Date(jetzt);
heute1058.setHours(10, 58, 0, 0);
Object.assign(erzeugerVorgabenApi, {
  chronik: ok({
    site_id: site.id, von: '', bis: '', verarbeitet_bis: null, luecken: [],
    vorgaben: heute1058.getTime() < jetzt
      ? [{
          id: 'v-nb', geraet_id: F.s.geraet_id, te_nr: null, einheit_name: null, urheber: 'netzbetreiber', art: 'p_begrenzung',
          beginn: heute1058.toISOString(), beginn_genau: true, ende: null, ende_genau: false, gesehen_bis: new Date(jetzt).toISOString(),
          dauer_s: Math.round((jetzt - heute1058.getTime()) / 1000), vorgabe_prozent: 60, vorgabe_w: null, ist_mittel_w: null,
          verfuegbar_mittel_w: null, energie_kwh: null, methode: null, wert_eur: null, kanal: 'fernwirktechnik', bindung: 'bindend',
          unvollstaendig: false, neustart: false, zaehler_beginn: null, zaehler_ende: null, gruende: [],
        }]
      : [],
  }),
});
Object.assign(meldungenApi, { jetzt: ok([]), verlauf: ok([]) });
// Konzept Anlagenarten (P4/P5): die Ausstattung liest die Zeile in den Einstellungen und die Anlage selbst über
// `request` - ohne Belegung ein echter Abruf zum toten Port (Konsolenfehler). Hier: unbekannt, wie vorher.
Object.assign(ausstattungApi, {
  ausstattung: ok({ arten: null, quelle: 'unbekannt', angabe: null, abgeleitet: [], faehigkeiten: null }),
  angeben: () => Promise.reject(new Error('E2E-Bühne: ausstattungApi.angeben ist nicht belegt')),
});
// PFC200 Stufe 4: der Schalt-Test eines Stellplatzes - die Steuerung nimmt den Testwert an und wendet ihn an.
Object.assign(anlagensteuerungApi, {
  koppelTest: async (_g: string, platz: number, wert: number) => {
    const sp = koppel?.stellplaetze.find((p) => p.platz === platz);
    if (sp) {
      // Eine erteilte Freigabe bleibt beim nächsten Test bestehen (KoppelbildService).
      const frei = sp.freigabe.status === 'freigegeben';
      sp.freigabe = { ...sp.freigabe, status: frei ? 'freigegeben' : 'getestet', test: { wert, urteil: 'angenommen', wirksam: wert, at: new Date().toISOString() } };
      sp.freigabe_moeglich = !frei;
      sp.freigabe_grund = null;
    }
    return {
      ok: true, satz: '', error_code: null, beleg_gespeichert: true,
      koppel_test: { lage: 'bereit', geschrieben: true, folge: 3, urteil: 'angenommen', wirksam: wert },
    };
  },
  // Freigabe und Rücknahme antworten wie die Route mit dem frischen Koppelbild.
  koppelFreigeben: async (_g: string, platz: number) => {
    const sp = koppel?.stellplaetze.find((p) => p.platz === platz);
    if (sp) {
      sp.freigabe = { ...sp.freigabe, status: 'freigegeben', freigegeben_at: new Date().toISOString() };
      sp.freigabe_moeglich = false;
    }
    return structuredClone(koppel);
  },
  koppelFreigabeZuruecknehmen: async (_g: string, platz: number) => {
    const sp = koppel?.stellplaetze.find((p) => p.platz === platz);
    if (sp) sp.freigabe = { ...sp.freigabe, status: 'offen', freigegeben_at: null, test: null };
    return structuredClone(koppel);
  },
});

// „Leistung begrenzen“: ohne `&grenze=` antwortet die Route wie ein älteres Backend - dann gibt es den Regler nicht.
let gesetzt: Leistungsgrenze | null = null;
const grenzeStand = async () => {
  if (!grenzeLage) throw new ApiError(404, 'Nicht gefunden.');
  return structuredClone(gesetzt ?? leistungsgrenzeBeispiel(grenzeLage, new Date()));
};
const grenzeRufe: { art: string; body?: unknown }[] = [];
Object.assign(window, {
  __grenzeRufe: grenzeRufe,
  __grenze: (l: GrenzeLage) => { grenzeLage = l; gesetzt = null; },
});
Object.assign(leistungBegrenzenApi, {
  lesen: grenzeStand,
  setzen: async (_s: string, _g: string, body: LeistungsgrenzeSetzen) => {
    grenzeRufe.push({ art: 'setzen', body });
    if (grenzeLage === 'gesperrt') throw new ApiError(409, 'Der Netzbetreiber begrenzt gerade. Setzen geht erst wieder, wenn er freigibt.');
    const neu = leistungsgrenzeBeispiel('gesendet', new Date());
    gesetzt = { ...neu, grenze: { ...neu.grenze!, wert_kw: body.wert_kw, gilt_bis: body.ohne_ende ? null
      : body.endet_at ?? new Date(Date.now() + (body.dauer_min ?? 0) * 60_000).toISOString() } };
    return structuredClone(gesetzt);
  },
  aufheben: async () => {
    grenzeRufe.push({ art: 'aufheben' });
    grenzeLage = grenzeLage === 'wartet' || grenzeLage === 'strenger' ? 'gesperrt' : 'frei';
    gesetzt = null;
    return grenzeStand();
  },
  betriebsgrenzen: async (_g: string, body: { mindestlast_kw: number | null; abstellen_bestaetigt: boolean }) => {
    grenzeRufe.push({ art: 'betriebsgrenzen', body });
    const lg = leistungsgrenzeBeispiel('frei', new Date());
    grenzeLage = 'frei';
    gesetzt = { ...lg, regler: { ...lg.regler!, mindestlast_kw: body.mindestlast_kw, abstellen_bestaetigt: body.abstellen_bestaetigt, aus_erlaubt: body.abstellen_bestaetigt } };
    return structuredClone(gesetzt);
  },
});
// `&biogas=1`: das Biogas-Bild der Anlage Engelhardt (Zahlen der Vorschau): Motor 1 steht, der Gasspeicher läuft voll.
// Ohne `&biogas=1` meldet die Bühne kein Biogas-Bild (kein Netz: ein ungesetzter Aufruf wäre ein Verbindungsfehler).
const keinBiogas: BiogasLage = { geraetId: null, vorhanden: false, stand: 'keine_daten', gemessenAm: null, h2sGrenzePpm: null, gas: null, behaelter: [], antriebe: [], motoren: [] };
Object.assign(biogasLageApi, { lage: async () => keinBiogas });
Object.assign(biogasBefundApi, { befunde: async () => ({ befunde: [] }) });
if (frage.get('biogas') === '1') {
  const w = (wert: number | null, vorS = 30): BiogasWert => ({ wert, gemessenAm: wert == null ? null : new Date(jetzt - vorS * 1000).toISOString(), aktuell: wert != null });
  const lageBiogas = (): BiogasLage => ({
    geraetId: F.s.geraet_id, vorhanden: true, stand: 'aktuell', gemessenAm: new Date(jetzt - 30_000).toISOString(), h2sGrenzePpm: 200,
    gas: {
      methan: w(52, 540), co2: w(46), sauerstoff: w(0.4), schwefelwasserstoff: w(120), analyseAlterS: w(0, 540), fackel: w(0),
      fackelStunden: w(null), fackelStarts: w(null), gasBits: w(null), speicherdruck: w(null), gasspeicher: w(90),
    },
    behaelter: [
      { nr: 1, art: 1, name: null, temperatur: w(frage.get('warm') === '1' ? 44.1 : 41.8), sollTemperatur: w(42), fuellstand: w(82), volumen: w(2000), bits: w(null), ueblich: { von: 41.5, bis: 42.2 } },
      { nr: 2, art: 2, name: null, temperatur: w(39.6), sollTemperatur: w(null), fuellstand: w(75), volumen: w(null), bits: w(null), ueblich: { von: 39.2, bis: 40 } },
      { nr: 3, art: 3, name: 'Gärrestlager', temperatur: w(null), sollTemperatur: w(null), fuellstand: w(64), volumen: w(null), bits: w(null), ueblich: null },
    ],
    antriebe: [
      { nr: 1, art: 1, name: 'Rührwerk Fermenter 1', behaelter: 1, zustand: w(1), strom: w(11.2), laufzeitHeute: w(370) },
      { nr: 2, art: 1, name: 'Rührwerk Fermenter 2', behaelter: 1, zustand: w(2), strom: w(null), laufzeitHeute: w(null) },
      { nr: 3, art: 2, name: 'Zentralpumpe', behaelter: null, zustand: w(0), strom: w(null), laufzeitHeute: w(null) },
    ],
    // Der Server nennt den Motor wie seine Einheit (Bezeichnung, sonst „Motor“ und TE-Nummer).
    motoren: [{ nr: 1, einheit: 1, name: F.s.einheiten.find((e) => e.te_nr === 1)?.bezeichnung ?? 'Motor 1', kuehlwasser: w(98), abgas: w(185), oeldruck: w(0), betriebsstunden: w(61240), starts: w(2), energie: w(null), wartung: w(312), fehler: [3325] }],
  });
  const seit = new Date(jetzt - 22 * 60_000).toISOString();
  const befund = (art: BiogasBefund['art'], ueber: Partial<BiogasBefund>): BiogasBefund => ({
    art, einheitName: null, seit, sollKw: null, fuellstandPct: null, vollInMin: null, motorSteht: false, verlustKwh: null,
    druckMbar: null, fackelStunden: null, methanPct: null, sauerstoffPct: null, h2sPpm: null, h2sGrenzePpm: null, gruende: null, ...ueber,
  });
  // Die Tageskurve des Fermenters (mit warm=1 die letzten gut zwei Stunden bei 44,1 °C, wie der Befund sagt): eine Temperatur um 41,8 °C seit Mitternacht (Berliner Zeit) in Viertelstunden, der Füllstand steigt von 81 auf 82 %.
  Object.assign(biogasLageApi, {
    behaelterHeute: async (_s: string, nr: number) => {
      // Mitternacht in Berlin: Datum und Uhrzeit dort lesen, die Verschiebung zur UTC-Zeit abziehen.
      const teile = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(jetzt)).map((t) => [t.type, Number(t.value)]));
      const seitMitternacht = (teile.hour * 3600 + teile.minute * 60 + teile.second) * 1000;
      const start = Math.floor((jetzt - seitMitternacht) / 900_000) * 900_000;
      const n = Math.max(1, Math.floor((jetzt - start) / 900_000));
      const punkte = (f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ zeit: new Date(start + i * 900_000).toISOString(), wert: f(i) }));
      return { nr, von: new Date(start).toISOString(), bis: new Date(jetzt).toISOString(), temperatur: punkte((i) => (frage.get('warm') === '1' && i >= n - 9 ? 44.1 : 41.8 + Math.sin(i / 5) * 0.3)), fuellstand: punkte((i) => 81 + Math.min(1, i / 40)) };
    },
  });
  // Der Server hält, was gespeichert wurde: spätere Antworten der Lage tragen die gesendeten Namen und die Grenze.
  // Motoren haben keinen eigenen Eintrag: ein Motor heißt wie seine Einheit.
  let gesendet: { h2sGrenzePpm: number | null; namen: Record<string, Record<string, string>> } | null = null;
  const lageGesetzt = (): BiogasLage => {
    const l = lageBiogas();
    if (!gesendet) return l;
    const name = (abschnitt: string, nr: number, alt: string | null) => gesendet!.namen[abschnitt]?.[String(nr)] ?? alt;
    return {
      ...l, h2sGrenzePpm: gesendet.h2sGrenzePpm,
      behaelter: l.behaelter.map((b) => ({ ...b, name: name('b', b.nr, b.name) })),
      antriebe: l.antriebe.map((a) => ({ ...a, name: name('a', a.nr, a.name) })),
    };
  };
  Object.assign(biogasLageApi, {
    lage: async () => lageGesetzt(),
    einrichten: async (_g: string, body: NonNullable<typeof gesendet>) => {
      gesendet = body;
      return lageGesetzt();
    },
  });
  Object.assign(biogasBefundApi, {
    befunde: async () => ({ befunde: [
      // Der Server nennt den Motor wie seine Zeile: die Bezeichnung, ohne sie „Motor 1“, nie nach dem Typ aus dem Bild.
      befund('motor_steht', { einheitName: F.s.einheiten[0].bezeichnung ?? 'Motor 1', einheitNr: 1, sollKw: 80, fuellstandPct: 90, verlustKwh: 29 }),
      befund('gasspeicher_voll', { fuellstandPct: 90, vollInMin: 40, motorSteht: true }),
      ...(frage.get('warm') === '1' ? [befund('behaelter_zu_warm', { einheitName: 'Fermenter', einheitNr: 1, temperaturC: 44.1, ueblichVonC: 41.5, ueblichBisC: 42.2 })] : []),
    ] }),
  });
}

if (grenzeParam) {
  Object.assign(erzeugerVorgabenApi, {
    chronik: async () => ({ site_id: site.id, von: '', bis: '', verarbeitet_bis: null, luecken: [], vorgaben: grenzeVorgaben(grenzeLage ?? 'frei', new Date()) }),
  });
}

function Flaeche() {
  if (flaeche === 'aufbau') {
    return <AufbauSection site={site} sites={[site]} devices={[box]} devicesFetchedAt={jetzt} />;
  }
  if (flaeche === 'box') {
    return <BoxSeiteSection site={site} boxRef={box.externalRef} devices={[box]} devicesFetchedAt={jetzt} />;
  }
  if (flaeche === 'gateway') {
    return <GatewaySeiteSection site={site} boxRef={box.externalRef} kennzeichen="DQ-1" devices={[box]} devicesFetchedAt={jetzt} />;
  }
  if (flaeche === 'einheit') {
    return <GeraetSeiteSection site={site} boxRef={box.externalRef} geraetId={einheitGeraetId(F.entity, teNr)} devices={[box]} />;
  }
  if (flaeche === 'behaelter') {
    return <GeraetSeiteSection site={site} boxRef={box.externalRef} geraetId={behaelterGeraetId(F.entity, Number(frage.get('bh') ?? '1'))} devices={[box]} />;
  }
  if (flaeche === 'geraet') {
    return <GeraetSeiteSection site={site} boxRef={box.externalRef} geraetId={anlagensteuerungGeraetId(F.entity)} devices={[box]} />;
  }
  if (flaeche === 'einstellungen') {
    return <TechnikSection site={site} devices={[box]} sites={[site]} onReload={() => {}} onSiteSaved={() => {}} onSiteDeleted={() => {}} />;
  }
  if (flaeche === 'verlauf') {
    return (
      <VerlaufExplorer
        site={site}
        range="day"
        anchor={new Date()}
        initialTargets={[{ entityId: `erzeuger-${F.s.geraet_id}`, channel: 'erzeuger.te[1].t_p_ist_w' }]}
      />
    );
  }
  return (
    <div className="stn">
      <div className="stn-main">
        <AnlagensteuerungKarten siteId={site.id} />
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="vp-content">
      <header className="vp-topbar">
        <div className="crumbs">{site.name}</div>
      </header>
      <main className="vp-main">
        <Flaeche />
      </main>
    </div>
  </React.StrictMode>,
);
