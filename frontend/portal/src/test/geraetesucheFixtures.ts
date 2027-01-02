import type { CommandEntry, Device, SiteComponentRow, SiteComponents, Site } from '../api';
import type {
  Geraetesuche,
  GeraetesucheFund,
  GeraetesucheGruppeWort,
  GeraetesucheVerlaufEintrag,
} from '../geraetesuche';
import type { ComponentTemplate } from '../komponentenAssistent';

/**
 * Fiktive Gerätesuchen für Vitest und die E2E-Bühne `e2e/geraetesuche.tsx` - ein Fall je Zustand des Such-Modals
 * (Konzept vp-portal-geraetesuche-konzept m2–m10, d1–d4). Hof Seewiesen und seine Box sind erfunden; Seriennummern und
 * Adressen ebenso. Zeiten hängen an `jetzt`, damit „Heute, 09:12" in jedem Lauf stimmt. Nur `import type` aus `api`:
 * die Datei darf nie ins Produktionsbündel.
 */

export const GS_SITE_ID = '7c0e4c1a-5d1b-4a8e-9a43-2f5e1b6c9d01';
export const GS_BOX_ID = '3f9a2b7e-1c4d-4e5f-8a6b-7c8d9e0f1a2b';
export const GS_SUCH_ID = '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d';

export const gsAnlage: Site = {
  id: GS_SITE_ID,
  name: 'Hof Seewiesen',
  biddingZone: 'DE-LU',
  latitude: null,
  longitude: null,
  plantKind: 'eigenverbrauch',
  anzulegenderWertCtKwh: null,
  tarifArt: 'ohne',
  tarifParamCtKwh: null,
  netzladenErlaubt: false,
  maxFeedInKw: null,
};

export function gsBox(jetzt: number, over: Partial<Device> = {}): Device {
  return {
    id: GS_BOX_ID,
    siteId: GS_SITE_ID,
    externalRef: 'edge-seewiesen',
    kind: 'edge',
    name: 'Seewiesen',
    status: 'active',
    lastSeenAt: new Date(jetzt - 20_000).toISOString(),
    createdAt: '2026-10-28T08:15:30Z',
    ...over,
  };
}

const feld = (key: string, label: string, type: string, extra: Record<string, unknown> = {}) => ({ key, label, type, ...extra });

const deyeFelder = [
  feld('ip', 'IP-Adresse des Datenloggers', 'text', { required: true }),
  feld('port', 'Port', 'number', { default: 8899 }),
  feld('serial', 'Datenlogger-Seriennummer', 'text', { required: true }),
  feld('mb_slave_id', 'Modbus-Slave-ID', 'number', { default: 1 }),
];

const deye = (ref: string, label: string, kw: number): ComponentTemplate => ({
  templateRef: `builtin:deye:${ref}`,
  kind: 'builtin',
  version: 1,
  brand: 'deye',
  brandLabel: 'Deye',
  model: ref,
  modelLabel: label,
  deviceType: 'inverter',
  family: 'hybrid_3p',
  familyLabel: 'Hybrid, 3-phasig',
  communication: 'solarman_v5',
  communicationLabel: 'Solarman-V5 (WiFi-Datenlogger, TCP 8899)',
  transportSchema: deyeFelder as ComponentTemplate['transportSchema'],
  ratedKw: kw,
  certificationStatus: 'builtin',
});

/** Die acht Deye-Hochvolt-Hybride des Katalogs (`HP3`) - die Suche kennt die Bauart, nie die Leistung. */
export const GS_DEYE_HV: ComponentTemplate[] = [
  deye('sun-25k-sg02hp3', 'SUN-25K-SG02HP3-EU-AM3', 25),
  deye('sun-29.9k-sg01hp3', 'SUN-29.9K-SG01HP3-EU', 29.9),
  deye('sun-29.9k-sg02hp3', 'SUN-29.9K-SG02HP3-EU-AM3', 29.9),
  deye('sun-30k-sg01hp3', 'SUN-30K-SG01HP3-EU', 30),
  deye('sun-30k-sg02hp3', 'SUN-30K-SG02HP3-EU-AM3', 30),
  deye('sun-35k-sg01hp3', 'SUN-35K-SG01HP3-EU', 35),
  deye('sun-40k-sg01hp3', 'SUN-40K-SG01HP3-EU', 40),
  deye('sun-50k-sg01hp3', 'SUN-50K-SG01HP3-EU', 50),
];

export const GS_SHELLY: ComponentTemplate = {
  templateRef: 'builtin:shelly:shelly_http',
  kind: 'builtin',
  version: 1,
  brand: 'shelly',
  brandLabel: 'Shelly',
  model: 'shelly_http',
  modelLabel: 'Shelly Relais / Schaltaktor',
  deviceType: 'switch',
  family: 'shelly_http',
  familyLabel: 'Shelly HTTP API',
  communication: 'shelly_http',
  communicationLabel: 'Shelly HTTP API (lokal)',
  transportSchema: [
    feld('ip', 'IP-Adresse des Shelly', 'text', { required: true }),
    feld('port', 'Port', 'number', { default: 80 }),
    feld('channel', 'Schaltkanal', 'number', { default: 0 }),
  ] as ComponentTemplate['transportSchema'],
  ratedKw: null,
  certificationStatus: 'builtin',
};

export const GS_GOE: ComponentTemplate = {
  templateRef: 'builtin:go-e:goe_http_api',
  kind: 'builtin',
  version: 1,
  brand: 'go-e',
  brandLabel: 'go-e',
  model: 'goe_http_api',
  modelLabel: 'go-e Charger',
  deviceType: 'wallbox',
  family: 'goe_http_api',
  familyLabel: 'go-e HTTP API (v2)',
  communication: 'goe_http_api',
  communicationLabel: 'go-e HTTP API v2 (HTTP/JSON)',
  transportSchema: [
    feld('ip', 'IP-Adresse der Wallbox', 'text', { required: true }),
    feld('port', 'Port', 'number', { default: 80 }),
  ] as ComponentTemplate['transportSchema'],
  ratedKw: null,
  certificationStatus: 'builtin',
};

/** Die Powador-TL3-Vorlagen des Katalogs: sie fragen mehr, als die Suche meldet (Modelltyp, Schreib-Funktionscode). */
const powador = (kva: string, kw: number): ComponentTemplate => ({
  templateRef: `builtin:kaco:powador-${kva}-tl3`,
  kind: 'builtin',
  version: 1,
  brand: 'kaco',
  brandLabel: 'KACO',
  model: `powador-${kva}-tl3`,
  modelLabel: `Powador ${kva} TL3`,
  deviceType: 'inverter',
  family: 'sunspec_live',
  familyLabel: 'SunSpec über Modbus',
  communication: 'sunspec_tcp',
  communicationLabel: 'SunSpec Modbus TCP (TCP 502)',
  transportSchema: [
    feld('ip', 'IP-Adresse des Wechselrichters', 'text', { required: true }),
    feld('port', 'Port', 'number', { default: 502 }),
    feld('unit_id', 'Modbus-Unit-ID', 'number', { default: 1 }),
    feld('model_type', 'SunSpec-Modelltyp', 'select', {
      default: 'auto', options: [{ value: 'auto', label: 'Automatisch (empfohlen)' }, { value: 'float', label: 'Float (111/112/113)' }],
    }),
    feld('invert_grid_sign', 'Netz-Vorzeichen invertieren', 'checkbox'),
    feld('curtail_write_fc', 'Schreib-Funktionscode (Abregelung)', 'select', {
      default: 0, options: [{ value: 0, label: 'Automatisch (FC16, empfohlen)' }, { value: 6, label: 'FC6 – einzelne Register (0x06)' }],
    }),
  ] as ComponentTemplate['transportSchema'],
  ratedKw: kw,
  certificationStatus: 'builtin',
});

export const GS_POWADOR_14 = powador('14.0', 12);
export const GS_POWADOR_20 = powador('20.0', 17);

export const GS_SHELLY_ZAEHLER: ComponentTemplate = {
  ...GS_SHELLY,
  templateRef: 'builtin:shelly:shelly-pro-3em',
  model: 'shelly-pro-3em',
  modelLabel: 'Shelly Pro 3EM / Pro 3EM-400 (Zähler)',
  deviceType: 'meter',
  family: 'shelly_em_triphase',
  familyLabel: 'Shelly-Zähler (dreiphasig)',
  communication: 'shelly_em_http',
  communicationLabel: 'Shelly-Zähler über die lokale HTTP-Schnittstelle',
  transportSchema: [
    feld('ip', 'IP-Adresse des Shelly-Zählers', 'text', { required: true }),
    feld('port', 'Port', 'number', { default: 80 }),
    feld('invert_grid_sign', 'Vorzeichen umkehren', 'checkbox'),
  ] as ComponentTemplate['transportSchema'],
};

export const GS_TEMPLATES: ComponentTemplate[] = [
  ...GS_DEYE_HV, GS_SHELLY, GS_GOE, GS_POWADOR_14, GS_POWADOR_20, GS_SHELLY_ZAEHLER,
];

function fund(over: Partial<GeraetesucheFund> & Pick<GeraetesucheFund, 'schluessel' | 'erkenner' | 'art'>): GeraetesucheFund {
  return {
    hersteller: null,
    modell: null,
    modellName: null,
    seriennummer: null,
    firmware: null,
    familie: null,
    spannung: null,
    kanaele: null,
    erkennung: 'sicher',
    merkmale: [],
    anbindung: 'uebernehmen',
    hindernis: null,
    verbindung: {},
    liestBoxSchon: false,
    abgleich: 'neu',
    komponente: null,
    bekannteAdresse: null,
    vorlagen: [],
    ...over,
  };
}

export const gsDeye = fund({
  schluessel: 'solarman:3115580613',
  erkenner: 'solarman',
  art: 'wechselrichter',
  hersteller: 'deye',
  familie: 'hybrid_3p',
  spannung: 'hv',
  seriennummer: '2409066698',
  merkmale: ['v5_kopf_seriennummer', 'deye_typ_0x0006', 'deye_seriennummer_0x0003'],
  verbindung: { communication: 'solarman_v5', ip: '192.168.178.34', port: 8899, serial: 3115580613, unit_id: 1 },
  vorlagen: GS_DEYE_HV.map((t) => t.templateRef),
});

export const gsShelly = fund({
  schluessel: 'shelly:192.168.178.43:80',
  erkenner: 'shelly',
  art: 'schaltaktor',
  hersteller: 'shelly',
  modell: 'SPSW-003XE16EU',
  modellName: 'Shelly Pro 3',
  firmware: '1.4.4',
  kanaele: 3,
  merkmale: ['shelly_gen2_antwort'],
  verbindung: { communication: 'shelly_http', ip: '192.168.178.43', port: 80 },
  vorlagen: [GS_SHELLY.templateRef],
});

export const gsGoe = fund({
  schluessel: 'goe:204117',
  erkenner: 'goe',
  art: 'wallbox',
  hersteller: 'go-e',
  seriennummer: '204117',
  firmware: '56.1',
  merkmale: ['goe_api_v2_sse'],
  verbindung: { communication: 'goe_http_api', ip: '192.168.178.52', port: 80 },
  vorlagen: [GS_GOE.templateRef],
});

/**
 * Wie die Cloud die go-e dem Portal meldet: die Box sagt „uebernehmen“, die Cloud macht „kein_leseweg“ daraus (nur über
 * OCPP). `gsGoe` bleibt die Meldung der Box; die Tests der Übernahme-Mechanik nutzen sie als gewöhnlich übernehmbares Gerät.
 */
export const gsGoeNurOcpp = fund({ ...gsGoe, anbindung: 'kein_leseweg' });

const gsKaco = (kva: string, seriennummer: string, ip: string) => fund({
  schluessel: `sunspec:${seriennummer}`,
  erkenner: 'sunspec',
  art: 'wechselrichter',
  hersteller: 'kaco',
  modell: `Powador ${kva} TL3`,
  seriennummer,
  firmware: 'V2.30',
  merkmale: ['sunspec_40000', 'sunspec_common_model_1'],
  verbindung: { communication: 'sunspec_tcp', ip, port: 502, unit_id: 1 },
  vorlagen: [`builtin:kaco:powador-${kva}-tl3`],
});

/** Drei KACO Powador TL3 in einer Anlage, zwei davon baugleich: gleicher Name, nur Seriennummer und Adresse trennen sie. */
export const gsKaco14 = gsKaco('14.0', '14.0TL00000001', '192.168.178.61');
export const gsKaco20 = gsKaco('20.0', '20.0TL00000002', '192.168.178.62');
export const gsKaco20Zwei = gsKaco('20.0', '20.0TL00000003', '192.168.178.63');

export const gsShellyPro3em = fund({
  schluessel: 'shelly:192.168.178.46:80',
  erkenner: 'shelly',
  art: 'zaehler',
  hersteller: 'shelly',
  modell: 'SPEM-003CEBEU400',
  modellName: 'Shelly Pro 3EM-400',
  firmware: '1.4.4',
  merkmale: ['shelly_gen2_antwort', 'shelly_status'],
  verbindung: { communication: 'shelly_em_http', ip: '192.168.178.46', port: 80 },
  vorlagen: [GS_SHELLY_ZAEHLER.templateRef],
});

const gsRouter = fund({
  schluessel: 'netztechnik:192.168.178.1:80',
  erkenner: 'netztechnik',
  art: 'router',
  hersteller: 'avm',
  modell: 'FRITZ!Box 7590',
  erkennung: 'wahrscheinlich',
  merkmale: ['seitentitel'],
  anbindung: 'nur_anzeige',
  verbindung: { ip: '192.168.178.1', port: 80 },
});

const gsZugangspunkt = fund({
  schluessel: 'netztechnik:192.168.178.2:80',
  erkenner: 'netztechnik',
  art: 'zugangspunkt',
  hersteller: 'tp-link',
  erkennung: 'wahrscheinlich',
  merkmale: ['seitentitel'],
  anbindung: 'nur_anzeige',
  verbindung: { ip: '192.168.178.2', port: 80 },
});

const gsFronius = fund({
  schluessel: 'fronius_solar_api:31254789',
  erkenner: 'fronius_solar_api',
  art: 'wechselrichter',
  hersteller: 'fronius',
  modell: 'Symo GEN24 10.0',
  seriennummer: '31254789',
  merkmale: ['solar_api_version', 'solar_api_inverter_info'],
  anbindung: 'nicht_mit_dieser_box',
  verbindung: { communication: 'fronius_solar_api', ip: '192.168.178.60', port: 80 },
});

const gsShellyZaehler = fund({
  schluessel: 'shelly:192.168.178.47:80',
  erkenner: 'shelly',
  art: 'zaehler',
  hersteller: 'shelly',
  modell: 'SPEM-003CEBEU',
  modellName: 'Shelly Pro 3EM',
  merkmale: ['shelly_gen2_antwort'],
  anbindung: 'kein_leseweg',
  verbindung: { ip: '192.168.178.47', port: 80 },
});

const gsModbus = fund({
  schluessel: 'modbus_offen:192.168.178.70:502',
  erkenner: 'modbus_offen',
  art: 'modbus_geraet',
  erkennung: 'unbekannt',
  merkmale: ['modbus_port_offen'],
  anbindung: 'selbst_beschreiben',
  verbindung: { communication: 'modbus_tcp', ip: '192.168.178.70', port: 502 },
});

const gsShellyGeschuetzt = fund({
  ...gsShelly,
  schluessel: 'shelly:192.168.178.44:80',
  modell: 'SNSW-001P16EU',
  modellName: 'Shelly Plus 1PM',
  kanaele: 1,
  merkmale: ['shelly_gen2_antwort', 'auth_en'],
  hindernis: 'geschuetzt',
  verbindung: { communication: 'shelly_http', ip: '192.168.178.44', port: 80 },
});

const gsWallboxNeueAdresse = fund({
  ...gsGoe,
  abgleich: 'adresse_geaendert',
  komponente: { id: '8d7c6b5a-4f3e-4d2c-9b1a-0f9e8d7c6b5a', name: 'Wallbox Garage' },
  bekannteAdresse: '192.168.178.51:80',
});

const gsDeyeEingerichtet = fund({
  ...gsDeye,
  abgleich: 'schon_eingerichtet',
  liestBoxSchon: true,
  komponente: { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', name: 'Wechselrichter' },
});

const gruppen = (g: Partial<Record<GeraetesucheGruppeWort, GeraetesucheFund[]>>) =>
  (['braucht_hilfe', 'bereit', 'nicht_anbindbar', 'vielleicht', 'schon_eingerichtet', 'weitere'] as const).map((w) => ({
    gruppe: w,
    funde: g[w] ?? [],
  }));

const netze = [
  { rolle: 'kundennetz' as const, netz: '192.168.178.0/24', boxAdresse: '192.168.178.20', ausschnitt: false, erreichbar: true, aktiv: 9 },
  { rolle: 'box_netz' as const, netz: '192.168.2.0/24', boxAdresse: '192.168.2.1', ausschnitt: false, erreichbar: true, aktiv: 0 },
];

const VON_IHNEN = { name: 'Jonas Wendlinger', rolle: 'kundenadministrator', art: 'kunde' as const };
const VON_SERVICE = { name: 'Anna Weber', rolle: 'voltpilot_betrieb', art: 'voltpilot' as const };

/** Ein Zustand der Suche; `gestartet` liegt `vorS` Sekunden vor `jetzt`. */
function suche(jetzt: number, vorS: number, over: Partial<Geraetesuche>): Geraetesuche {
  const gestartet = jetzt - vorS * 1000;
  return {
    suchId: GS_SUCH_ID,
    deviceId: GS_BOX_ID,
    zustand: 'fertig',
    grund: null,
    gestartetAm: new Date(gestartet).toISOString(),
    gestartetVon: VON_IHNEN,
    beendetAm: new Date(gestartet + 38_120).toISOString(),
    dauerMs: 38_120,
    schritt: null,
    erledigt: null,
    gesamt: null,
    restSekunden: null,
    netze,
    erkenner: ['solarman', 'shelly', 'goe', 'netztechnik', 'modbus_offen', 'sunspec', 'fronius_solar_api', 'kaco_aiswei',
      'kostal', 'huawei', 'sma', 'victron', 'opendtu_ahoy', 'ebyte', 'wago', 'mdns', 'ssdp', 'funkmodul'],
    gruppen: gruppen({}),
    weitere: { telefonTablet: 2, rechner: 1, unbekannt: 0, unbekannteGeraete: [] },
    ladesaeulenKlopfenAn: [],
    ...over,
  };
}

/** Alle Fälle, die das Modal kennt - die Bühne wählt einen über `?fall=`. */
export function geraetesucheFaelle(jetzt: number) {
  const laufend = (over: Partial<Geraetesuche> = {}) =>
    suche(jetzt, 12, { zustand: 'laeuft', beendetAm: null, dauerMs: null, erkenner: null, ...over });
  return {
    wartet: laufend({ zustand: 'wartet', netze: [], weitere: { telefonTablet: null, rechner: null, unbekannt: null, unbekannteGeraete: [] } }),
    laeuft: laufend({
      schritt: 'geraete_ansprechen', erledigt: 3, gesamt: 4, restSekunden: 15,
      gruppen: gruppen({ bereit: [gsShelly] }),
      weitere: { telefonTablet: null, rechner: null, unbekannt: null, unbekannteGeraete: [] },
    }),
    fertig: suche(jetzt, 60, {
      gruppen: gruppen({ bereit: [gsDeye, gsShelly], weitere: [gsRouter, gsZugangspunkt] }),
      // Eine Go-Kern-Box meldet zum unbekannt-Zähler auch die Adresse (DP-3 A, geändert); das Telefon bleibt Zahl.
      weitere: { telefonTablet: 1, rechner: null, unbekannt: 1, unbekannteGeraete: [{ ip: '192.168.178.80', ports: [80] }] },
    }),
    /** Stufe 2 (V2): jede Gruppe belegt, dazu eine Ladesäule, die anklopft. */
    breit: suche(jetzt, 60, {
      gruppen: gruppen({
        braucht_hilfe: [gsShellyGeschuetzt],
        bereit: [gsDeye, gsShelly, gsGoe],
        nicht_anbindbar: [gsFronius, gsShellyZaehler],
        vielleicht: [gsModbus],
        weitere: [gsRouter],
      }),
      ladesaeulenKlopfenAn: [{
        chargePointId: 'CP-HOF-1', ip: '192.168.178.81',
        zuerst: new Date(jetzt - 3_600_000).toISOString(), zuletzt: new Date(jetzt - 120_000).toISOString(), versuche: 14,
      }],
    }),
    hinweis: suche(jetzt, 30, {
      gruppen: gruppen({ braucht_hilfe: [gsWallboxNeueAdresse], bereit: [gsShelly], schon_eingerichtet: [gsDeyeEingerichtet] }),
    }),
    nichts: suche(jetzt, 45, {
      gruppen: gruppen({}),
      weitere: { telefonTablet: 2, rechner: 1, unbekannt: null, unbekannteGeraete: [] },
      erkenner: ['solarman', 'shelly', 'goe', 'netztechnik', 'modbus_offen'],
    }),
    abgebrochen: suche(jetzt, 20, {
      zustand: 'abgebrochen', grund: 'auf_wunsch', dauerMs: 12_400,
      gruppen: gruppen({ bereit: [gsShelly] }),
    }),
    keineAntwort: suche(jetzt, 90, {
      zustand: 'keine_antwort', dauerMs: null, beendetAm: null, erkenner: null,
      gruppen: gruppen({ bereit: [gsShelly] }),
    }),
    abgelehnt: suche(jetzt, 5, {
      zustand: 'abgelehnt', grund: 'lan_host_fehlt', dauerMs: 0, netze: [], erkenner: null,
      weitere: { telefonTablet: null, rechner: null, unbekannt: null, unbekannteGeraete: [] },
    }),
    fehlgeschlagen: suche(jetzt, 15, {
      zustand: 'fehlgeschlagen', grund: 'interner_fehler', dauerMs: 4_200,
      weitere: { telefonTablet: null, rechner: null, unbekannt: null, unbekannteGeraete: [] },
    }),
    /** „Alle 3 übernehmen“: drei Wechselrichter ohne offene Frage; der Zähler bleibt einzeln (Netzanschluss oder dahinter?). */
    sammel: suche(jetzt, 40, {
      gruppen: gruppen({ bereit: [gsKaco14, gsKaco20, gsKaco20Zwei, gsShellyPro3em] }),
    }),
    /** Mitansehen: gestartet vom VoltPilot-Service. */
    fremd: laufend({
      gestartetVon: VON_SERVICE, schritt: 'nachbarn_finden', erledigt: 120, gesamt: 254, restSekunden: 30,
      weitere: { telefonTablet: null, rechner: null, unbekannt: null, unbekannteGeraete: [] },
    }),
  };
}

type Anbindung = { templateRef: string; templateVersion?: number; connection: Record<string, unknown> };

/**
 * Die Verbindungstest-Pflicht der API (`ComponentService.requireTestedConnection`) für Stellvertreter von
 * `createComponent`: ohne bestandenen Test GENAU dieser Vorlage, Fassung und Verbindung antwortet sie 422.
 */
export function gsTestpflicht() {
  const beleg = (a: Anbindung) => JSON.stringify([a.templateRef, a.templateVersion, Object.entries(a.connection).sort()]);
  const belege = new Set<string>();
  return {
    bestanden: (a: Anbindung) => void belege.add(beleg(a)),
    /** Der Satz der Ablehnung; null = die API nimmt die Anbindung an. */
    ablehnung: (a: Anbindung) => (belege.has(beleg(a))
      ? null
      : 'Bitte prüfen Sie zuerst die Verbindung zu diesem Gerät - erst danach lässt sie sich speichern.'),
  };
}

export type GeraetesucheFall = keyof ReturnType<typeof geraetesucheFaelle>;

const zaehler = (z: Partial<Record<GeraetesucheGruppeWort, number>>) => ({
  braucht_hilfe: 0, bereit: 0, nicht_anbindbar: 0, vielleicht: 0, schon_eingerichtet: 0, weitere: 0, ...z,
});

/** „Letzte Suchen" (m10): heute, vorgestern abgebrochen vom Service, vor drei Tagen ohne Energie-Geräte. */
export function gsVerlauf(jetzt: number): GeraetesucheVerlaufEintrag[] {
  const vor = (s: number) => new Date(jetzt - s * 1000).toISOString();
  return [
    { suchId: GS_SUCH_ID, deviceId: GS_BOX_ID, zustand: 'fertig', grund: null, gestartetAm: vor(60), gestartetVon: VON_IHNEN,
      dauerMs: 38_120, zaehler: zaehler({ bereit: 2, weitere: 2 }) },
    { suchId: '6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e', deviceId: GS_BOX_ID, zustand: 'abgebrochen', grund: 'auf_wunsch',
      gestartetAm: vor(2 * 86_400 + 3_600), gestartetVon: VON_SERVICE, dauerMs: 12_000, zaehler: zaehler({ bereit: 1 }) },
    { suchId: '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f', deviceId: GS_BOX_ID, zustand: 'fertig', grund: null,
      gestartetAm: vor(3 * 86_400), gestartetVon: VON_IHNEN, dauerMs: 41_500, zaehler: zaehler({ weitere: 3 }) },
  ];
}

/** Die Komponenten der Anlage: die Wallbox an ihrer alten Adresse (DP-7 A), sonst leer. */
export const gsWallboxZeile: SiteComponentRow = {
  id: '8d7c6b5a-4f3e-4d2c-9b1a-0f9e8d7c6b5a',
  role: 'consumer',
  label: 'Wallbox Garage',
  brand: 'go-e',
  model: 'goe_http_api',
  communication: 'goe_http_api',
  connection: { ip: '192.168.178.51', port: 80 },
  templateRef: GS_GOE.templateRef,
  templateVersion: 1,
  definitionVersion: 3,
  syncStatus: 'in_sync',
};

export const gsKomponenten: SiteComponents = { componentAuthority: 'portal', components: [gsWallboxZeile] };

/**
 * Die Aktivität der Box nach Bild d1 (Folgepaket vp-gs-folge-herkunft): eine Suche vor 3 min (38 s, nur gelesen) und
 * eine Übernahme aus ihr vor 1 min - die Zeilen des fünften Stroms `geraetesuche` im Kommando-Verlauf.
 */
export function gsAktivitaet(jetzt: number): CommandEntry[] {
  const vor = (s: number) => new Date(jetzt - s * 1000).toISOString();
  const leer = {
    kind: 'ereignis' as const, mode: null, path: null, whyKind: null, whyRef: null, commandedKwFirst: null,
    commandedKwLast: null, commandedKwMin: null, commandedKwMax: null, verdict: null, cycles: null,
    cyclesConfirmed: null, cyclesNoAnswer: null, cyclesMismatch: null, controlEnabled: null, released: null,
    foreignInfluence: null, source: 'portal', detail: null, stream: 'geraetesuche', urheber: VON_IHNEN,
  };
  return [
    {
      ...leer, id: -(2 ** 50 + 41), eventKind: 'geraetesuche', startedAt: vor(180), endedAt: vor(142), entityId: null,
      geraetesuche: {
        suchId: GS_SUCH_ID, zustand: 'fertig', grund: null, dauerMs: 38_120, zaehler: zaehler({ bereit: 2, weitere: 2 }),
        abgebrochenVon: null, komponente: null, fund: null, gesuchtAm: null,
      },
    },
    {
      ...leer, id: -(2 ** 50 + 44), eventKind: 'geraet_uebernommen', startedAt: vor(60), endedAt: null,
      entityId: 'e-wr',
      geraetesuche: {
        suchId: GS_SUCH_ID, zustand: null, grund: null, dauerMs: null, zaehler: null, abgebrochenVon: null,
        komponente: 'Wechselrichter', fund: 'solarman:3115580613', gesuchtAm: vor(180),
      },
    },
  ];
}
