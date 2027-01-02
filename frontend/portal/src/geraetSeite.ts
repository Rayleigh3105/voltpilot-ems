/**
 * Die GERÄTE-DETAILSEITE der Anlagen-Zentrale als reine Ableitung (Konzept
 * `data/vp-anlagen-zentrale-konzept-h6` §7, Stufe 1 PR 1a).
 *
 * Der belegte Schmerz ist der ORT, nicht die Daten: ein Gerät lag über vier
 * Teilwahrheiten verstreut (Anlagen-Modell: eine Kachel ohne Klick · die
 * Plattform-Geräteseite: nur die Box · Befehle: nur je Komponente ·
 * Installateur-Ansicht: nur Admin), und die Funktionen auf GERÄTE-Ebene
 * (Register lesen/schreiben, Befehle, Software, Freigabe) hingen an der ROLLE
 * statt am Gerät. Diese Datei komponiert die Sektionen A–J aus genau den
 * Lesepfaden, die es längst gibt - **es entsteht kein Backend und keine zweite
 * Wahrheit:** die Komponenten-Zeilen kommen aus `plantModel`
 * (`komponenten.ts`), die Namen aus `entityLabel.deviceName`, die Frische aus
 * `liveness.ts`/`/sources`.
 *
 * Vier Regeln tragen die Fläche - alle sind Haus-Regeln:
 *
 * 1. **Der Seitentitel ist der TECHNISCHE Gerätename** (Marke + Modell). Der
 *    Kundenname lebt an der Komponente, nie am Gerät (w7 R6, PR 432) - ein
 *    Gerät wird nie umbenannt, nur seine Komponenten. Es entsteht damit kein
 *    viertes Namenssystem.
 * 2. **Unbekannt ist nie „nein".** Ein fehlender Block heißt „nicht gemeldet"
 *    und trägt seinen Grund; ein fehlender Wert ist `—`, nie eine 0.
 * 3. **Jede leere Sektion nennt ihren Grund** („Dieses Gerät meldet keine
 *    Verbindungsdaten"), nie ein leerer Kasten.
 * 4. **Zwei Frische-Anker, beide benannt.** Die BOX altert gegen ihren
 *    Status-Herzschlag (`Device.lastSeenAt`, die `liveness.ts`-Bezugszeit), ein GERÄT
 *    dahinter gegen `sources.readAt`. Die Seite sagt, worauf sich „vor 12 s"
 *    bezieht - sie mischt die beiden nie.
 *
 * Rein + framework-frei (der `komponenten.ts`/`rollen.ts`-Präzedenzfall): die
 * Seite rendert nur, was hier entschieden wird.
 */
import type {
  Anlagensteuerung,
  AnlagensteuerungWerte,
  ControlStatus,
  CurtailmentStatus,
  CurtailmentStatus as Curtailment,
  Device,
  EntityLocalSetup,
  EntityStrategy,
  SiteComponentRow,
  SiteComponents,
  SiteEntity,
  SiteSource,
} from './api';
import { deviceLiveStatus } from './api';
import { deviceName, technicalDeviceName } from './entityLabel';
import { fmtNum, fmtRelative, NBSP } from './format';
import { WAECHTER_LABEL } from './curtailment';
import { chargerName, type SiteCharging } from './ladepunkte';
import { NO_DATA } from './nodata';
import type { ComponentHealth, PlantComponent, PlantModel } from './komponenten';
import { deviceState } from './komponenten';
import { isPrivateHost } from './selbstbau';
import { adresseText, istInDiesemGeraet } from './steuerungOrt';
import { anlagensteuerungIdOf, chargePointIdOf, ioVerbraucherIdOf,
  profilEntityIdOf,
} from './geraetAdresse';
import { juengsteLesung, werteJe } from './anlagensteuerung';
import { AUFBAU_REITER } from './ebenenNav';
import { steuerbarJetzt } from './control';
import { boxMitName } from './glossar';

/** Welche ART von Gerät die Seite zeigt. */
/**
 * Welche ART von Gerät die Seite zeigt.
 *
 * ⚠ Die BOX steht hier bewusst NICHT mehr (Geräteseiten Stufe 1, Gattung A):
 * sie ist ein TOR, kein Gerät, und lief bis dahin als vierte Art durch dieselbe
 * Sektions-Schablone - inklusive dreier Sektionen, die nur dastanden, um ihre
 * Nicht-Zuständigkeit zu erklären. Ihre Fläche ist `boxSeite.ts`.
 */
export type GeraetArt = 'hauptgeraet' | 'quelle' | 'ladepunkt';

/** Ton einer Zeile/eines Zustands - dieselben drei Töne wie überall. */
export type GeraetTon = 'ok' | 'warn' | 'off';

/** Eine Zeile einer Sektion: Beschriftung, Wert, optional ein Untersatz. */
export interface Zeile {
  label: string;
  wert: string;
  /** Der ehrliche Zusatz („so, wie Ihre Box sie gespeichert hat"). */
  detail?: string | null;
  ton?: GeraetTon | null;
  /** Monospace-Darstellung (Adressen, Kennungen). */
  mono?: boolean;
}

/** Eine Live-Kachel der Sektion B. */
export interface LiveKachel {
  /** „Solarstrom", „Ladestand", … */
  label: string;
  /** Der formatierte Wert, oder `—`. */
  wert: string;
  /** Das Wort darunter („lädt", „Einspeisung", „abgeleitet"), oder null. */
  wort: string | null;
}

/** Der Kopf der Seite. */
export interface GeraetKopf {
  /** Der TECHNISCHE Gerätename - nie ein Kundenalias (Regel 1). */
  titel: string;
  /** „Hybrid-Wechselrichter · Hauptgerät an Ihrer VoltPilot-Box „Pilsting"". */
  unterzeile: string;
  /** Die Kennung, wie sie auf der Box heißt (mono). */
  kennung: string;
  /** Zustands-Pill mit Zeitbezug. */
  zustand: { wort: string; ton: GeraetTon; detail: string | null };
  /** „⚡ VoltPilot steuert den Speicher"; null wenn nichts gesteuert wird. */
  steuerAbzeichen: string | null;
  /**
   * Hersteller und Modell („Deye SUN-12K-SG04LP3-EU") - die zweite Hälfte der
   * Kopf-Unterzeile („Typ · Hersteller Modell"). `null`, wenn der Titel schon
   * genau das ist: derselbe Name zweimal wäre Lärm.
   */
  modell: string | null;
  /**
   * K4: WO ein Verbraucher am Relais eines Moduls hängt („Ausgang DO1 ·
   * I/O-Modul Keller") - er hat kein eigenes Modell, und genau diese Angabe
   * beantwortet im Kopf „welches Gerät ist das?". Null für jedes andere Gerät.
   */
  anschluss: string | null;
  /** Der Name der VoltPilot-Box, über die dieses Gerät gelesen wird. */
  boxName: string;
}

/** Das Ergebnis: was die Seite rendert. */
export interface GeraetSeiteView {
  /** false = die Adresse nennt kein Gerät dieser Anlage (mit Grund). */
  gefunden: boolean;
  /** Der Grund, wenn nichts gefunden wurde. */
  grund: string | null;
  art: GeraetArt;
  kopf: GeraetKopf;
  /** A · Verbindung & Gesundheit. */
  verbindung: Zeile[];
  verbindungLeer: string | null;
  /** B · Live-Werte des Geräts. */
  live: LiveKachel[];
  liveStand: string | null;
  liveLeer: string | null;
  /**
   * Meldet dieses Gerät ERZEUGUNG (ein PV-Leistungswert aus dem `/sources`-
   * Echo)? Das ist der ehrliche Beleg dafür, dass das Gerät erzeugungsfähige
   * Register trägt - unabhängig davon, ob die komponierte Entität schon einen
   * `pv`-Aspekt bildet. Der Einstieg in den Summenwert-Assistenten hängt daran
   * (vp-agg-konzept3-r8: „nie ein toter Knopf" - aber auch nie „gar kein Knopf"
   * für genau ein erzeugendes Gerät ohne vorhandene PV-Komponente).
   */
  meldetErzeugung: boolean;
  /** C · Misst & steuert. */
  komponenten: PlantComponent[];
  komponentenLeer: string | null;
  /**
   * „BMS" - was dieses Gerät über eine per CAN GEKOPPELTE Batterie meldet (P4).
   *
   * **Leer, wenn keine gekoppelt ist** - und das ist heute jede Anlage. Der
   * Block bleibt dann WEG (kein leerer Kasten, keine erfundene 0 %): ein Deye
   * im Spannungsmodus antwortet auf die BMS-Register mit lauter Nullen, und die
   * Box veröffentlicht dafür ausdrücklich keinen einzigen Kanal.
   */
  bms: Zeile[];
  /** G · Steuerungs-Bezüge. */
  steuerung: Zeile[];
  /**
   * H · Software - nur, was das Gerät WIRKLICH über sich meldet (die Firmware
   * einer Säule). S3: „liest Ihre Box nicht aus" war ein Satz über Nichts.
   */
  software: Zeile[];
  /** Technik › Einrichtung: wo gepflegt wird und in welcher Fassung (V2). */
  einrichtung: Zeile[];
  /** Technik › Rohdaten. */
  diagnose: Zeile[];
}

/**
 * Die Lesepfade, aus denen die Seite entsteht - **jeder EINZELN optional**,
 * weil jeder einzeln ausfallen darf. Ein fehlgeschlagener Nebenabruf macht die
 * Seite nicht unbenutzbar; er macht seine Sektion ehrlich leer.
 */
export interface GeraetSeiteInput {
  /** Die Referenz der VoltPilot-Box aus der Adresse. */
  ref: string;
  /** `inverter` · `src-…` · `cp-…`; null = die Box selbst. */
  geraetId: string | null;
  siteName: string;
  /** Die Geräteliste der Schale (`GET /devices`), auf diese Anlage gefiltert. */
  devices: Device[] | null;
  /** Bezugszeit der Geräteliste - die Box altert dagegen (`liveness.ts`). */
  devicesFetchedAt?: number | null;
  entities: SiteEntity[] | null;
  localSetup: EntityLocalSetup[] | null;
  sources: SiteSource[] | null;
  components: SiteComponents | null;
  control: ControlStatus | null;
  curtailment: CurtailmentStatus | null;
  charging: SiteCharging | null;
  /** `GET /entity-strategies` - welche Regeln eine Komponente anfassen. */
  strategies: Record<string, EntityStrategy[]> | null;
  /** Das SCHON berechnete Anlagen-Modell (eine Wahrheit, keine zweite). */
  model: PlantModel | null;
  /**
   * UEMS EZ-10: an der Seite `as-<Entität>` die Anlagensteuerung (Gerät, Datenquelle) und ihre jüngsten Werte -
   * sie trägt die Verbindung und den Zustand, die eine Box-Quelle sonst meldet. `null` = (noch) nicht geladen.
   */
  anlagensteuerung?: Anlagensteuerung | null;
  anlagensteuerungWerte?: AnlagensteuerungWerte | null;
  now?: number;
}

/** Der Satz, den eine Box ohne gemeldete LAN-Adresse trägt. */
export const LAN_UNBEKANNT = 'meldet Ihre Box noch nicht';

/**
 * Nur ein syntaktisch vollständiger, belegbar privater Kundennetz-Endpunkt
 * darf in Text oder Link der Box-Seite gelangen. Der Heartbeat-Listener ist
 * absichtlich additiv/kompatibel und speichert auch alte Host-Belege; diese
 * letzte Kundengrenze verhindert WAN, Loopback, Pfade und kaputte Ports.
 */
export function privateLanAddress(raw: string | null | undefined): string | null {
  const address = (raw ?? '').trim();
  if (!address || address.length > 255 || /[\s/@?#]/.test(address)) return null;

  let host = address;
  const bracketed = /^\[([^\]]+)](?::(\d{1,5}))?$/.exec(address);
  if (bracketed) {
    host = bracketed[1];
    if (bracketed[2] && !gueltigerPort(bracketed[2])) return null;
  } else {
    const colonCount = (address.match(/:/g) ?? []).length;
    if (colonCount === 1) {
      const withPort = /^(.+):(\d{1,5})$/.exec(address);
      if (!withPort || !gueltigerPort(withPort[2])) return null;
      host = withPort[1];
    }
  }
  if (istLoopbackHost(host)) return null;
  return isPrivateHost(host) ? address : null;
}

/**
 * Der tatsächliche Link zur lokalen Box-Oberfläche. Neue Boxen melden den
 * veröffentlichten Port bereits mit; für alte reine IP-Belege ergänzen wir den
 * festen Box-Webport 8484. Ein nacktes IPv6-Literal braucht URL-Klammern.
 */
export function lokaleBoxUrl(raw: string | null | undefined): string | null {
  const address = privateLanAddress(raw);
  if (!address) return null;
  if (/^\[[^\]]+]:\d{1,5}$/.test(address) || /^[^:]+:\d{1,5}$/.test(address)) {
    return `http://${address}`;
  }
  if (address.startsWith('[') && address.endsWith(']')) {
    return `http://${address}:8484`;
  }
  if ((address.match(/:/g) ?? []).length > 1) {
    return `http://[${address}]:8484`;
  }
  return `http://${address}:8484`;
}

function gueltigerPort(raw: string): boolean {
  const port = Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65_535;
}

function istLoopbackHost(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (normalized === '::1') return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(normalized);
  const ipv4 = mapped?.[1] ?? normalized;
  return ipv4.startsWith('127.');
}

/**
 * Die eigene Erreichbarkeit der Box als ZEILE (Anlagen-Zentrale Stufe 2, D5).
 *
 * **⚠ Die zwei Belege dürfen nie unter einem Wort verschwinden:**
 * `schnittstelle` ist der vom Box-Host erkannte/konfigurierte Endpunkt im
 * Kundennetz. `erreicht` ist der Bestands-Fallback aus einem Browser-Aufruf;
 * dieser kann auch über das VoltPilot-Service-VPN erfolgt sein.
 *
 * Ohne gemeldete Adresse bleibt es beim ehrlichen {@link LAN_UNBEKANNT} - eine
 * erfundene Adresse schickte einen Menschen auf eine Seite, die nicht antwortet.
 */
export function lanZeile(device: Device | undefined, now: number): Zeile {
  const host = privateLanAddress(device?.lanHost);
  if (!host) {
    return {
      label: 'Eigene Adresse im Netzwerk',
      wert: LAN_UNBEKANNT,
      detail: 'Der Weg zur lokalen Oberfläche steht in Ihrer Einrichtungs-Anleitung.',
      ton: 'off',
    };
  }
  const rel = alter(device?.lanSeenAt, now);
  const erreicht = device?.lanSource === 'erreicht';
  return {
    label: 'Eigene Adresse im Netzwerk',
    wert: host,
    mono: true,
    detail: erreicht
      ? `So wurde Ihre Box zuletzt erreicht${rel ? ` (${rel})` : ''} — dort erreichen Sie ihre Oberfläche.`
      : `Das ist die Adresse Ihrer Box im Kundennetz${rel ? ` (${rel})` : ''}. Der Aufruf funktioniert, wenn Sie mit diesem Netz verbunden sind.`,
    ton: erreicht ? 'ok' : null,
  };
}

/** Der Not-Aus der Box - er wird nur genannt, wenn er AN ist (K3). */
export const NOT_AUS_LABEL = 'Not-Aus an der Box';
export const NOT_AUS_AN = 'an — VoltPilot steuert nicht';

const HEALTH_TON: Record<ComponentHealth, GeraetTon> = {
  ok: 'ok',
  stale: 'warn',
  never: 'off',
  unknown: 'off',
};

/**
 * Die Art in Kundenworten - was oben unter dem Titel steht.
 *
 * Die BOX steht hier als eigener Schlüssel, obwohl sie keine {@link GeraetArt}
 * mehr ist: die Zentrale-Liste und das Schaltbild benennen sie weiterhin (die
 * Rolle des Tors ist auch dort dieselbe), ihre SEITE hat aber eine eigene
 * Gattung. Der Satz lebt deshalb einmal - `boxSeite.BOX_ROLLE` liest ihn.
 */
export const ART_WORT: Record<GeraetArt | 'box', string> = {
  box: 'Ihre Verbindung zu VoltPilot',
  hauptgeraet: 'Wechselrichter',
  quelle: 'Gerät an Ihrer Box',
  ladepunkt: 'Ladesäule',
};

/** Die Kommunikation eines I/O-Moduls (Ebyte M31). */
export const IO_MODUL_KOMMUNIKATION = 'ebyte_modbus_tcp';

/**
 * Ist dieses Gerät ein I/O-Modul? EINE Regel für Box-Liste und Geräteseite -
 * seine gemeldete Rolle ist „consumer", es ist aber selbst kein Verbraucher.
 */
export function istIoModul(communication: string | null | undefined): boolean {
  return (communication ?? '').trim() === IO_MODUL_KOMMUNIKATION;
}

/** Die Rollen-Wörter der gemeldeten Quellen (`localSetup.role`). */
export const ROLLEN_WORT: Record<string, string> = {
  'pv-generation': 'PV-Wechselrichter',
  'grid-meter': 'Zähler',
  consumer: 'Verbraucher',
};

/** Die drei Kommunikationsarten in Kundenworten. */
const COMM_WORT: Record<string, string> = {
  solarman_v5: 'Solarman-Logger (WLAN-Stick)',
  deye_modbus_tcp: 'Modbus TCP über den Datenlogger (WLAN-Stick)',
  modbus_tcp: 'Modbus über das Netzwerk',
  fronius_sunspec: 'SunSpec über das Netzwerk',
  sunspec_tcp: 'SunSpec über das Netzwerk',
  kaco_http: 'App-Schnittstelle über das Netzwerk',
  kaco_modbus: 'Modbus über das Netzwerk',
  kaco_serial: 'Seriell über einen RS485-zu-Ethernet-Wandler',
  kostal_modbus: 'Modbus über das Netzwerk',
  fronius_solar_api: 'Solar-API über das Netzwerk',
  goe_http_api: 'go-e über das Netzwerk',
  shelly_http: 'Shelly über das Netzwerk',
  shelly_em_http: 'Shelly-Zähler über das Netzwerk',
  sma_emeter: 'Messwerte, die der Zähler selbst ins Netzwerk sendet',
  ebyte_modbus_tcp: 'Modbus über das Netzwerk',
  kostal_dxs: 'Web-API über das Netzwerk',
  kostal_piko_rtu: 'Modbus RTU über einen RS485-zu-Ethernet-Wandler',
  ocpp: 'OCPP 1.6J — die Säule wählt VoltPilot an',
  self_build: 'Modbus über das Netzwerk (selbst eingerichtet)',
  modbus_profil: 'Modbus über das Netzwerk',
};

/**
 * Die Anbindung einer Vorlage in Kundenworten („Solarman-Logger (WLAN-Stick)");
 * null = kein Kundenwort bekannt - dann steht die technische Bezeichnung da.
 * Der Gerätekatalog liest dieselben Wörter wie die Geräteseite.
 */
export function kommunikationsWort(communication: string | null | undefined): string | null {
  return communication ? COMM_WORT[communication] ?? null : null;
}

function text(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t ? t : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Box- und Säulen-Adressen wohnen in `geraetAdresse.ts` (Einstiegs-Bündel). */
export {
  boxRefOf, chargePointIdOf, chargerGeraetId, fuehrendeBoxOf, ioVerbraucherGeraetId, ioVerbraucherIdOf,
} from './geraetAdresse';

/**
 * Hat dieses Gerät des Anlagen-Modells eine eigene Seite?
 *
 * `plantModel` bildet als LETZTE Regel ein SYNTHETISCHES Gerät (`dev:<uuid>`)
 * für Komponenten, die zwar an einer Box hängen, aber von keiner gemeldeten
 * Quelle stammen - dahinter steckt kein Eintrag im gemeldeten Bestand, die
 * Seite fände also nichts. Ein Weg ins Leere wird deshalb gar nicht erst
 * angeboten (die `applyView`-Regel des Hauses).
 */
export function geraetAdressierbar(deviceId: string): boolean {
  return !deviceId.startsWith('dev:');
}

/**
 * Die ART eines Geräts in Kundenworten - „Hybrid-Wechselrichter · Hauptgerät",
 * „PV-Wechselrichter", „Ladesäule".
 *
 * Sie lebt hier und wird von der Geräte-KARTE der Zentrale mitbenutzt: die
 * Karte und die Seite, auf die sie führt, dürfen dasselbe Gerät nie
 * verschieden benennen.
 */
export function geraeteArtWort(
  art: GeraetArt,
  rolle: string | null,
  komponenten: PlantComponent[],
): string {
  if (art === 'hauptgeraet') {
    const hatSpeicher = komponenten.some((c) => c.role === 'storage');
    return `${hatSpeicher ? 'Hybrid-Wechselrichter' : ART_WORT.hauptgeraet} · Hauptgerät`;
  }
  // Ein Shelly in einer Unterverteilung ist ein Unterzähler, kein Verbraucher - dasselbe Wort wie seine Seite (UV-3 A).
  if (komponenten.some((c) => c.entityType === 'sub-meter')) return 'Unterzähler';
  if (art === 'quelle') return ROLLEN_WORT[rolle ?? ''] ?? ART_WORT.quelle;
  return ART_WORT[art];
}

/**
 * Wie alt ein Zeitpunkt ist („vor 12 Sek."); null wenn unbekannt. Bewusst die
 * EINE Haus-Formatierung {@link fmtRelative} - eine zweite Alters-Schreibweise
 * neben der des Cockpits wäre genau die Doppeldeutigkeit, gegen die die
 * Frische-Anker-Regel gebaut ist.
 */
function alter(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return fmtRelative(iso, new Date(now));
}

/** Die Uhrzeit eines Zeitpunkts („13:24:12"); null wenn unbekannt. */
function uhrzeit(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return t.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/**
 * Die Zustands-Pill eines GERÄTS hinter der Box (Anker: `sources.readAt`).
 *
 * Exportiert, weil die BOX-Seite ihre Geräte-Liste damit beschriftet - zwei
 * Ableitungen desselben Zustands wären zwei Wahrheiten über dasselbe Gerät.
 */
export function quellenZustand(
  src: SiteSource | undefined,
  now: number,
): { wort: string; ton: GeraetTon; detail: string | null } {
  if (!src) {
    return { wort: 'noch keine Rückmeldung', ton: 'off', detail: null };
  }
  const rel = alter(src.readAt, now);
  if (src.health === 'ok') {
    return { wort: 'liefert Daten', ton: 'ok', detail: rel };
  }
  if (src.health === 'stale') {
    return { wort: 'meldet sich gerade nicht', ton: 'warn', detail: rel ? `zuletzt ${rel}` : null };
  }
  return { wort: 'noch keine Daten', ton: 'off', detail: null };
}

/**
 * Die Zustands-Pill der BOX (Anker: Status-Herzschlag in `lastSeenAt`).
 *
 * Exportiert, weil die BOX-Seite (`boxSeite.ts`) sie teilt - zwei Ableitungen
 * desselben Zustands wären zwei Wahrheiten über dieselbe Box.
 */
export function boxZustand(
  device: Device | undefined,
  fetchedAt: number | null | undefined,
  now: number,
): { wort: string; ton: GeraetTon; detail: string | null } {
  if (!device) return { wort: 'nicht verbunden', ton: 'off', detail: null };
  const at = fetchedAt == null ? new Date(now) : new Date(Math.min(fetchedAt, now));
  const status = deviceLiveStatus(device, at);
  const rel = alter(device.lastSeenAt, now);
  if (status === 'online') return { wort: 'verbunden', ton: 'ok', detail: rel };
  if (status === 'stale') {
    return { wort: 'meldet sich gerade nicht', ton: 'warn', detail: rel ? `zuletzt ${rel}` : null };
  }
  return { wort: 'wartet auf die ersten Daten', ton: 'off', detail: null };
}

/** Die gespeicherte Verbindung einer Komponente dieses Geräts, sonst null. */
function componentRowOf(
  components: SiteComponents | null,
  entityIds: Set<string>,
  edgeSourceId: string | null,
): SiteComponentRow | null {
  const rows = components?.components ?? [];
  if (edgeSourceId) {
    const byPin = rows.find((r) => r.edgeSourceId === edgeSourceId);
    if (byPin) return byPin;
  }
  return rows.find((r) => entityIds.has(r.id)) ?? null;
}

/**
 * „192.168.254.210 : 8899" aus dem gespeicherten Verbindungs-Block - eine Steuerung im Gerät selbst (WAGO PFC200 mit
 * VoltPilot, 127.0.0.1) heißt „in diesem Gerät" (`steuerungOrt.ts`).
 */
function adresse(connection: Record<string, unknown> | null | undefined): string | null {
  if (!connection) return null;
  const transport = (connection.transport as Record<string, unknown> | undefined) ?? connection;
  const host = str(transport.host) ?? str(transport.ip);
  if (!host) return null;
  const port = num(transport.port);
  if (istInDiesemGeraet(host)) return adresseText(port == null ? host : `${host}:${port}`);
  return port == null ? host : `${host} : ${port}`;
}

/** Eine Seriennummer gehört beim SMA-Zähler zum Zähler selbst, sonst zum Datenlogger davor. */
function seriennummerText(serial: string, communication: string | null | undefined): string {
  return communication === 'sma_emeter' ? `Seriennummer ${serial}` : `Logger-Nr. ${serial}`;
}

/** Der Zusatz hinter der Adresse: Seriennummer bzw. Modbus-Adresse. */
function adressZusatz(
  connection: Record<string, unknown> | null | undefined,
  communication: string | null | undefined,
): string | null {
  if (!connection) return null;
  const transport = (connection.transport as Record<string, unknown> | undefined) ?? connection;
  const serial = str(transport.serial);
  if (serial) return seriennummerText(serial, communication);
  const unit = num(transport.unit_id) ?? num(transport.mb_slave_id);
  return unit == null ? null : `Modbus-Adresse ${unit}`;
}

/** Der Lesetakt aus dem gespeicherten Verbindungs-Block. */
function lesetakt(connection: Record<string, unknown> | null | undefined): string | null {
  const transport =
    ((connection?.transport as Record<string, unknown> | undefined) ?? connection) ?? null;
  const s = num(connection?.interval_s) ?? num(transport?.interval_s);
  // Zahl und Einheit brechen nie auseinander - die Zeile steht jetzt auch im
  // schmalen Kurztext von „Gerät & Verbindung".
  // B5: eine gespeicherte 0 ist kein Takt, sondern „nicht erfasst" - keine Zeile statt „alle 0 s".
  return s == null || s <= 0 ? null : `alle ${s}${NBSP}s`;
}

/**
 * WIE dieses Gerät erreicht wird - aus dem gespeicherten SOLL, sonst aus dem
 * gemeldeten IST (Anlagen-Zentrale Stufe 2, PR 2b).
 *
 * Bis zu dieser Stufe kannte die Seite nur das Soll (`/components`), das es auf
 * einer BOX-verwalteten Bestandsanlage gar nicht gibt: dort stand darum immer
 * „Dieses Gerät meldet keine Verbindungsdaten", obwohl die Box ihre Adresse
 * längst in jedem Herzschlag meldet. Sie reist jetzt additiv auf
 * `/entities.localSetup` mit - **derselbe Lesepfad, aus dem auch das
 * Struktur-Schaltbild seine Kanten beschriftet**, damit die beiden dieselbe
 * Adresse nie verschieden nennen können.
 *
 * Das Soll führt, wo es vorliegt: auf einer portal-verwalteten Anlage ist es
 * das, was gepflegt wurde, und die Seite soll die gepflegte Wahrheit zeigen.
 * Fehlt es, wird das Gemeldete genommen - und fehlt beides, wird nichts
 * behauptet (die Regel „unbekannt ist nie nein").
 */
function verbindungsWeg(
  row: SiteComponentRow | null,
  setup: EntityLocalSetup | undefined,
): { anbindung: string | null; adresse: string | null; zusatz: string | null; takt: string | null } {
  const sollAdresse = adresse(row?.connection);
  if (row?.communication || sollAdresse) {
    return {
      anbindung: COMM_WORT[row?.communication ?? ''] ?? null,
      adresse: sollAdresse,
      zusatz: adressZusatz(row?.connection, row?.communication),
      takt: lesetakt(row?.connection),
    };
  }
  const host = str(setup?.host);
  const port = num(setup?.port);
  const serial = str(setup?.serial);
  const unit = num(setup?.unitId);
  const takt = num(setup?.intervalS);
  return {
    anbindung: COMM_WORT[setup?.communication ?? ''] ?? null,
    adresse: host == null ? null : port == null ? host : `${host} : ${port}`,
    zusatz: serial
      ? seriennummerText(serial, setup?.communication)
      : unit == null
        ? null
        : `Modbus-Adresse ${unit}`,
    // B5: eine gemeldete 0 ist kein Takt, sondern „nicht erfasst".
    takt: takt == null || takt <= 0 ? null : `alle ${takt}${NBSP}s`,
  };
}

/**
 * Die Modell-Zeile des Kopfs: Hersteller und Modell, wie die Box sie meldet -
 * sonst der technische Name, wenn der Titel ein eigener ist. Null, wenn sie
 * nur den Titel wiederholte.
 *
 * ⚠ Der technische Name ist zuerst der Box-Name des Geräts; trägt der Titel
 * genau ihn, verschwieg der Kopf bisher „Deye SUN-12K". Hersteller und Modell
 * sind eine eigene Auskunft und stehen deshalb vor dem Namen.
 */
function kopfModell(
  titel: string,
  technicalTitle: string,
  setup: { brand?: string | null; model?: string | null } | null,
): string | null {
  const markeModell = setup
    ? technicalDeviceName({ edgeLabel: null, brand: setup.brand ?? null, model: setup.model ?? null })
    : null;
  if (markeModell && markeModell !== titel) return markeModell;
  return titel !== technicalTitle ? technicalTitle : null;
}

/** Die Zeile „Einrichtung" - WO gepflegt wird (Einheitsmodell Stufe 1/2). */
function pflegeOrtWort(authority: string | null | undefined): string | null {
  if (authority === 'portal') return 'Einrichtung: im Portal';
  if (authority === 'box') return 'Einrichtung: an Ihrer Box';
  return null;
}

/**
 * Der Zustand einer Anlagensteuerung im Kopf (EZ-10): ob ihre Box Werte liefert - aus der jüngsten Lesung,
 * mit derselben Frist wie `werte` (120 s). Ohne Wert „noch keine Daten“, nie „verbunden“.
 */
function anlagensteuerungZustand(
  werte: AnlagensteuerungWerte | null,
  now: number,
): { wort: string; ton: GeraetTon; detail: string | null } {
  const juengst = werte ? juengsteLesung(werteJe(werte)) : null;
  if (!juengst) return { wort: 'noch keine Daten', ton: 'off', detail: null };
  const rel = alter(juengst, now);
  return Date.parse(juengst) >= now - 120_000
    ? { wort: 'liefert Daten', ton: 'ok', detail: rel }
    : { wort: 'meldet sich gerade nicht', ton: 'warn', detail: rel ? `zuletzt ${rel}` : null };
}

/** Das Wort eines Profil-Geräts: was es misst, sagt seine Komponente. */
function profilArtWort(komponenten: PlantComponent[]): string {
  const haupt = komponenten.find((c) => c.aspect === 'main')?.role;
  if (haupt === 'storage') return 'Hybrid-Wechselrichter';
  if (haupt === 'pv') return 'Wechselrichter';
  return ROLLEN_WORT[haupt === 'grid' ? 'grid-meter' : 'consumer'];
}

/** Der Zustand ohne eigene Quelle: die Lesung seiner Komponente und ihr Alter. */
function komponentenZustand(
  c: PlantComponent,
  now: number,
): { wort: string; ton: GeraetTon; detail: string | null } {
  const rel = alter(c.lastTelemetryAt, now);
  if (c.health === 'ok') return { wort: 'liefert Daten', ton: 'ok', detail: rel };
  if (c.health === 'stale') {
    return { wort: 'meldet sich gerade nicht', ton: 'warn', detail: rel ? `zuletzt ${rel}` : null };
  }
  return c.health === 'never'
    ? { wort: 'noch keine Daten', ton: 'off', detail: null }
    : { wort: 'noch keine Rückmeldung', ton: 'off', detail: null };
}

/**
 * Die Geräteseite - EIN Aufruf, EIN Ergebnis. Alles Fehlende wird BENANNT,
 * nie weggelassen und nie erfunden.
 */
export function geraetSeite(input: GeraetSeiteInput): GeraetSeiteView {
  const now = input.now ?? Date.now();
  const devices = input.devices ?? [];
  const box = devices.find((d) => d.externalRef === input.ref);
  const localSetup = input.localSetup ?? [];
  const sources = input.sources ?? [];
  const chargers = input.charging?.chargers ?? [];
  const model = input.model;

  const leer = (grund: string, art: GeraetArt = 'quelle'): GeraetSeiteView => ({
    gefunden: false,
    grund,
    art,
    kopf: {
      titel: 'Unbekanntes Gerät',
      unterzeile: '',
      kennung: input.geraetId ?? input.ref,
      zustand: { wort: 'unbekannt', ton: 'off', detail: null },
      steuerAbzeichen: null,
      modell: null,
      anschluss: null,
      boxName: input.ref,
    },
    verbindung: [],
    verbindungLeer: null,
    live: [],
    liveStand: null,
    liveLeer: null,
    meldetErzeugung: false,
    komponenten: [],
    komponentenLeer: null,
    bms: [],
    steuerung: [],
    software: [],
    einrichtung: [],
    diagnose: [],
  });

  // ------------------------------------------------------------------
  // Identität: WELCHES Gerät nennt die Adresse?
  // ------------------------------------------------------------------
  const chargePointId = chargePointIdOf(input.geraetId);
  const charger = chargePointId
    ? chargers.find((c) => c.chargePointId === chargePointId)
    : undefined;
  const setup = input.geraetId ? localSetup.find((l) => l.id === input.geraetId) : undefined;

  // ⚠ Ohne Gerät hinter der Box ist diese Fläche nicht zuständig: die BOX hat
  // seit Geräteseiten Stufe 1 ihre EIGENE Gattung und Adresse (`boxSeite.ts`,
  // `#/anlage/{id}/box`). Die Adresse leitet dorthin um, dieser Zweig ist also
  // die defensive Antwort - und er nennt den Weg, statt ins Leere zu zeigen.
  if (input.geraetId == null) {
    return leer(
      'Diese Adresse nennt kein Gerät an Ihrer Box. Ihre Box selbst hat eine eigene Seite.',
    );
  }
  // K4: ein Verbraucher am Relais-AUSGANG eines I/O-Moduls hat keine eigene
  // Quelle an der Box - er wird über das Modul geschaltet und hat trotzdem
  // seine eigene Seite. Erkannt wird er nur über `plantModel` (die Bindung aus
  // seinem Profil), nie geraten.
  const ioEntity = !setup && !charger ? ioVerbraucherIdOf(input.geraetId) : null;
  const ioKomponenten = ioEntity
    ? (model?.components.filter((c) => c.entityId === ioEntity && c.io) ?? [])
    : [];
  const ioAusgang = ioKomponenten[0]?.io ?? null;
  // EZ-10: eine Anlagensteuerung liest die Box über eine Datenquelle - erkannt über `plantModel`, nie geraten.
  const asEntity = !setup && !charger && !ioAusgang ? anlagensteuerungIdOf(input.geraetId) : null;
  const asKomponenten = asEntity ? (model?.components.filter((c) => c.entityId === asEntity) ?? []) : [];
  const anlagensteuerung = asKomponenten.length > 0 ? input.anlagensteuerung ?? null : null;
  // Ein Profil-Gerät meldet die Box nicht als Quelle - erkannt über `plantModel` (seine Anbindung), nie geraten.
  const gpEntity = !setup && !charger && !ioAusgang ? profilEntityIdOf(input.geraetId) : null;
  const gpKomponenten = gpEntity && model?.devices.some((d) => d.id === input.geraetId)
    ? model.components.filter((c) => c.entityId === gpEntity)
    : [];
  if (!setup && !charger && !ioAusgang && asKomponenten.length === 0 && gpKomponenten.length === 0) {
    return leer(
      asEntity
        ? 'Diese Anlagensteuerung ist an dieser Anlage nicht mehr eingebaut.'
        : ioEntity
        ? 'Dieser Verbraucher hängt an keinem Ausgang eines I/O-Moduls mehr.'
        : 'Dieses Gerät meldet sich an Ihrer Box gerade nicht. Sobald es wieder Daten liefert, erscheint hier seine Seite.',
    );
  }
  // Das Modul, über dessen Relais geschaltet wird - sein Zustand ist der des
  // Ausgangs, seine Anbindung die des Verbrauchers.
  const modulSetup = ioAusgang ? localSetup.find((l) => l.id === ioAusgang.modulGeraetId) : undefined;
  const modulName = ioAusgang
    ? model?.devices.find((d) => d.id === ioAusgang.modulGeraetId)?.label ?? 'I/O-Modul'
    : null;

  const art: GeraetArt = charger
    ? 'ladepunkt'
    : setup?.kind === 'inverter'
      ? 'hauptgeraet'
      : 'quelle';

  // ------------------------------------------------------------------
  // Die Komponenten DIESES Geräts - aus `plantModel`, nie neu abgeleitet.
  // ------------------------------------------------------------------
  // ⚠ EINE SÄULE HAT GENAU IHRE EIGENE KOMPONENTE - nie die des Geräts, an
  // dessen Box sie hängt. Die Ladepunkt-Komponente wird an der BOX komponiert,
  // also trägt deren Modell-Gerät auch Speicher/Netz/Haus; über den Umweg „ein
  // Gerät, das irgendeine Komponente dieser Entität hält" landete die Säule
  // damit bei der ganzen Grundausstattung des Wechselrichters (im Browser
  // aufgefallen: „Misst & steuert: Speicher · Solarmodule · Hausverbrauch").
  const komponenten: PlantComponent[] = charger
    ? (charger.entityId
        ? (model?.components.filter((c) => c.entityId === charger.entityId) ?? [])
        : [])
    : ioAusgang
      ? ioKomponenten
      : asKomponenten.length > 0
      ? asKomponenten
      : gpKomponenten.length > 0
      ? gpKomponenten
      : (input.geraetId
        ? (model?.devices.find((d) => d.id === input.geraetId)?.componentIds
            .map((cid) => model?.components.find((c) => c.id === cid))
            .filter((c): c is PlantComponent => c != null) ?? [])
        : []);
  const entityIds = new Set(komponenten.map((c) => c.entityId));
  const componentRow = componentRowOf(input.components, entityIds, input.geraetId);

  // Der gemeldete Ist-Zustand dieses Geräts (`/sources`) - am Ausgang eines
  // Moduls der des MODULS: es meldet, was sein Relais tut (K4).
  const src = ioAusgang
    ? sources.find((s) => s.sourceId === ioAusgang.modulGeraetId)
    : input.geraetId
      ? sources.find((s) => s.sourceId === input.geraetId)
      : undefined;

  // ------------------------------------------------------------------
  // Kopf
  // ------------------------------------------------------------------
  const boxLabel = box ? deviceName({ storedLabel: box.name }) || box.externalRef : input.ref;
  const technicalTitle = charger
    ? chargerName(charger)
    : ioAusgang
      // Am Ausgang eines Moduls ist der Verbraucher selbst das Gerät - sein
      // Name ist der seiner Komponente, nie der des Moduls.
      ? komponenten[0].label
      : asKomponenten.length > 0
      ? (anlagensteuerung?.bezeichnung ?? komponenten[0].label)
      : gpKomponenten.length > 0
      ? (technicalDeviceName({ edgeLabel: null, brand: componentRow?.brand ?? null, model: componentRow?.model ?? null })
        ?? komponenten[0].label)
      : (technicalDeviceName({
          edgeLabel: setup?.label ?? null,
          brand: setup?.brand ?? null,
          model: setup?.model ?? null,
        }) ?? 'Gerät');
  const titel = charger || ioAusgang
    ? technicalTitle
    : (componentRow?.label?.trim() || technicalTitle);

  const artWort = ioAusgang
    ? ROLLEN_WORT.consumer
    : asKomponenten.length > 0
    ? 'Anlagensteuerung'
    : gpKomponenten.length > 0
    ? profilArtWort(gpKomponenten)
    : geraeteArtWort(art, setup?.role ?? null, komponenten);
  const unterzeile = ioAusgang
    ? `${artWort} am Ausgang DO${ioAusgang.kanal} von ${modulName} an Ihrer ${boxMitName(boxLabel)}`
    : `${titel !== technicalTitle ? `${technicalTitle} · ` : ''}${artWort} an Ihrer ${boxMitName(boxLabel)}`;

  const zustand = charger
    ? {
        wort: charger.connected ? 'verbunden' : 'getrennt',
        ton: (charger.connected ? 'ok' : 'warn') as GeraetTon,
        detail: alter(charger.lastSeen, now),
      }
    : asKomponenten.length > 0
    ? anlagensteuerungZustand(input.anlagensteuerungWerte ?? null, now)
    : gpKomponenten.length > 0
    ? komponentenZustand(gpKomponenten[0], now)
    : quellenZustand(src, now);

  // K4: die Verbraucher an den Relais eines Moduls werden gesteuert, das
  // MODUL selbst bekommt keinen Befehl - auf seiner Seite zählen sie nicht
  // (die Bühne nennt sie). Auf der Seite des Verbrauchers ist er es selbst.
  const gesteuert = komponenten.filter((c) => c.control && (ioAusgang != null || !c.io));
  // B7: der Speicher-Chip liest dieselbe EINE Ableitung wie die Steuerungs-Karte darunter
  // (`steuerungJetzt.speicherZeile` → `controlStrip` → `steuerbarJetzt`, `control.ts`) - sonst
  // behauptete der Chip „steuert den Speicher" (nur geprüft an `ControlStatus.certified`, einer
  // Freigabe, die auch ein schweigendes oder veraltetes Gerät behält), während die Karte direkt
  // daneben aus demselben `ControlStatus` ehrlich „steuert diesen Speicher noch nicht - ein
  // Eingriff käme nicht an" sagte: zwei Antworten auf dieselbe Frage.
  const eigenerControlBeleg = input.control && box?.id && input.control.deviceId === box.id ? input.control : null;
  const speicherSteuerbar = steuerbarJetzt(eigenerControlBeleg, new Date(now), gesteuert.some((c) => c.role === 'storage'));
  const steuerAbzeichen =
    gesteuert.length === 0
      ? null
      : gesteuert.length === 1 && gesteuert[0].role === 'storage'
        ? (speicherSteuerbar ? 'VoltPilot steuert den Speicher' : null)
        : `VoltPilot steuert ${gesteuert.map((c) => c.label).join(', ')}`;

  const kopf: GeraetKopf = {
    titel,
    unterzeile,
    // ⚠ Ein Ladepunkt nennt seine OCPP-Kennung, nicht unser `cp-`-Präfix: die
    // steht am Gerät und im Anbinden-Dialog, das Präfix ist ein reiner
    // Adress-Schlüssel dieser Seite.
    kennung: charger ? charger.chargePointId : gpEntity ?? input.geraetId,
    zustand,
    steuerAbzeichen,
    modell: asKomponenten.length > 0
      ? ([anlagensteuerung?.hersteller, anlagensteuerung?.typ].filter(Boolean).join(' ') || null)
      : kopfModell(titel, technicalTitle, charger || ioAusgang ? null : setup ?? null),
    anschluss: ioAusgang ? `Ausgang DO${ioAusgang.kanal} · ${modulName}` : null,
    boxName: boxLabel,
  };

  // ------------------------------------------------------------------
  // A · Verbindung & Gesundheit
  // ------------------------------------------------------------------
  const verbindung: Zeile[] = [];
  let verbindungLeer: string | null = null;

  if (charger) {
    verbindung.push({
      label: 'Anbindung',
      wert: COMM_WORT.ocpp,
      detail: 'Die Säule baut die Verbindung auf; VoltPilot verteilt nur die Leistung.',
    });
    // S6/V1: Zustand, letzte Meldung und Kennung stehen NICHT mehr hier - der
    // Live-Punkt im Kopf trägt Zustand und Datenalter, die Kennung wohnt in
    // Technik › Rohdaten. Dieselbe Aussage dreimal war der Befund.
  } else if (asKomponenten.length > 0) {
    // EZ-10: der Weg steht an der Datenquelle der Steuerung (Modbus TCP, Geräte-ID), nicht an einer Box-Quelle.
    const dq = anlagensteuerung?.datenquelle ?? null;
    if (dq) {
      verbindung.push({ label: 'Anbindung', wert: 'Modbus TCP · Registerbild Erzeuger' });
      verbindung.push({
        label: 'Adresse',
        wert: dq.adresse ?? NO_DATA,
        detail: [dq.unit_id != null ? `Geräte-ID ${dq.unit_id}` : null, `Datenquelle ${dq.kennzeichen}`]
          .filter(Boolean).join(' · '),
        mono: true,
      });
    } else {
      verbindungLeer = anlagensteuerung
        ? 'Dieser Steuerung ist keine Datenquelle zugeordnet.'
        : 'Die Verbindung dieser Steuerung wird geladen …';
    }
  } else {
    if (ioAusgang) {
      verbindung.push({ label: 'Geschaltet über', wert: `${modulName} · Ausgang DO${ioAusgang.kanal}` });
    }
    // K4: am Ausgang eines Moduls ist die Anbindung die des MODULS.
    const weg = ioAusgang ? verbindungsWeg(null, modulSetup) : verbindungsWeg(componentRow, setup);
    if (weg.anbindung || weg.adresse) {
      if (weg.anbindung) verbindung.push({ label: 'Anbindung', wert: weg.anbindung });
      if (weg.adresse) {
        verbindung.push({
          label: 'Adresse',
          wert: weg.adresse,
          detail: weg.zusatz,
          mono: true,
        });
      }
      if (weg.takt) verbindung.push({ label: 'Lesetakt', wert: weg.takt });
    } else {
      verbindungLeer =
        'Dieses Gerät meldet keine Verbindungsdaten — dafür braucht Ihre Box einen neueren Stand.';
    }
  }
  verbindung.push({ label: 'Gelesen über', wert: boxMitName(boxLabel) });

  // V2: WO gepflegt wird und in welcher Fassung - für Installateur und
  // Support, nicht für den Blick des Kunden (Technik › Einrichtung).
  const einrichtung: Zeile[] = [];
  if (!charger) {
    const stand = fassungsSatz(input.components, componentRow);
    if (stand) einrichtung.push({ label: 'Einrichtung', wert: stand });
  }

  // ------------------------------------------------------------------
  // B · Live-Werte des Geräts
  // ------------------------------------------------------------------
  const live: LiveKachel[] = [];
  let liveLeer: string | null = null;

  if (charger) {
    for (const k of charger.connectors ?? []) {
      const p = num(k.powerKw);
      live.push({
        label: `Stecker ${k.connectorId}`,
        wert: p == null ? NO_DATA : fmtNum(p, 'kW'),
        wort: k.charging ? 'lädt' : (text(k.status) ?? 'bereit'),
      });
    }
    if (live.length === 0) liveLeer = 'Diese Säule meldet noch keine Stecker.';
  } else if (gpKomponenten.length === 0) {
    const pv = num(src?.pvKw);
    const grid = num(src?.powerKw);
    const load = num(src?.loadKw);
    if (pv != null) live.push({ label: 'Solarstrom', wert: fmtNum(pv, 'kW'), wort: null });
    for (const c of komponenten) {
      if (c.role === 'storage' && c.reading) {
        live.push({
          label: 'Ladestand',
          wert: fmtNum(c.reading.value, c.reading.unit),
          wort: c.reading.caption,
        });
      }
    }
    if (grid != null) {
      live.push({
        label: 'Netz',
        wert: fmtNum(Math.abs(grid), 'kW'),
        wort: grid < 0 ? 'Einspeisung' : grid > 0 ? 'Bezug' : 'ausgeglichen',
      });
    }
    if (load != null) live.push({ label: 'Haus', wert: fmtNum(load, 'kW'), wort: 'abgeleitet' });
    if (live.length === 0) {
      liveLeer = 'Dieses Gerät hat noch keine Messwerte geliefert.';
    }
  }
  const liveStand = uhrzeit(charger ? charger.reportedAt : src?.readAt) ?? null;

  // ------------------------------------------------------------------
  // C · Misst & steuert
  // ------------------------------------------------------------------
  const komponentenLeer =
    komponenten.length === 0
      ? `Dieses Gerät misst noch nichts — übernehmen Sie es unter „${AUFBAU_REITER}".`
      : null;

  // ------------------------------------------------------------------
  // G · Steuerungs-Bezüge
  // ------------------------------------------------------------------
  const steuerung: Zeile[] = [];
  {
    // ⚠ „VoltPilot steuert …" steht hier NICHT mehr: der Kopf trägt es als
    // Abzeichen, und derselbe Satz viermal auf einer Seite war der Befund.
    if (gesteuert.length > 0) {
      // K3: Freigabe und Rücklesen gelten der SPEICHER-Steuerung des
      // Wechselrichters. Auf einem Verbraucher behaupteten sie „das Gerät
      // bestätigt die Sollwerte" über einen Heizstab, der keine Sollwerte kennt.
      const freigabe = art === 'hauptgeraet'
        ? freigabeSatz(input.control, box?.id ?? null)
        : null;
      if (freigabe) steuerung.push({ label: 'Freigabe', wert: freigabe.wert, detail: freigabe.detail });
      // K3: der Not-Aus der Box steht auf jeder steuerbaren Seite - aber nur,
      // wenn er AN ist. „aus — Steuerung läuft" war eine Zeile über Nichts.
      if (input.control && input.control.deviceId === box?.id && !input.control.controlEnabled) {
        steuerung.push({
          label: NOT_AUS_LABEL,
          wert: NOT_AUS_AN,
          ton: 'warn',
        });
      }
    }
    const regeln = regelNamen(input.strategies, entityIds);
    if (regeln.length > 0) {
      steuerung.push({ label: 'Regeln, die dieses Gerät nutzen', wert: regeln.join(', ') });
    }
    const waechter = waechterSatz(input.curtailment, komponenten);
    if (waechter) steuerung.push({ label: WAECHTER_LABEL, wert: waechter });
  }

  // ------------------------------------------------------------------
  // H · Software
  // ------------------------------------------------------------------
  const software: Zeile[] = [];
  if (charger) {
    const firmware = text(charger.firmware);
    if (firmware) software.push({ label: 'Firmware der Säule', wert: firmware });
    const hersteller = [text(charger.vendor), text(charger.model)].filter(Boolean).join(' ');
    if (hersteller) software.push({ label: 'Hersteller', wert: hersteller });
  }
  // S3: ein Gerät hinter der Box meldet über die Messverbindung keine Firmware -
  // der Satz darüber half niemandem, und die Software der Box steht auf IHRER
  // Seite. Was fehlt, fehlt.

  // ------------------------------------------------------------------
  // I · Diagnose
  // ------------------------------------------------------------------
  const diagnose: Zeile[] = [];
  const kanaele = Array.from(
    new Set(komponenten.flatMap((c) => c.channels.map((m) => m.raw))),
  );
  if (kanaele.length > 0) {
    diagnose.push({ label: 'Rohkanäle', wert: kanaele.join(' · '), mono: true });
  }
  diagnose.push(ioAusgang
    ? { label: 'Modul auf der Box', wert: `${ioAusgang.modulGeraetId} · DO${ioAusgang.kanal}`, mono: true }
    : { label: 'Kennung auf der Box', wert: gpEntity ?? input.geraetId, mono: true });
  if (!charger) {
    const row = componentRowOf(input.components, entityIds, input.geraetId);
    const familie = text(row?.family);
    if (familie) diagnose.push({ label: 'Familie', wert: familie, mono: true });
    const sync = text(row?.syncStatus);
    if (sync) {
      diagnose.push({
        label: 'Einrichtung Soll/Ist',
        wert: sync,
        detail: text(input.components?.appliedRevision)
          ? `angewandte Fassung ${input.components?.appliedRevision}`
          : null,
        mono: true,
      });
    }
  }

  return {
    gefunden: true,
    grund: null,
    art,
    kopf,
    verbindung,
    verbindungLeer,
    live,
    liveStand,
    liveLeer,
    // Ein gemeldeter PV-Leistungswert (auch 0) beweist ein erzeugungsfähiges
    // Register; `num` fällt bei fehlendem Feld auf null zurück. Kein Wert =
    // keine Erzeugung, nie eine erfundene 0.
    meldetErzeugung: !charger
      && (num(src?.pvKw) != null || gpKomponenten.some((c) => c.role === 'pv' && c.reading != null)),
    komponenten,
    komponentenLeer,
    bms: bmsZeilen(src ?? null),
    steuerung,
    software,
    einrichtung,
    diagnose,
  };
}

/**
 * PV-Träger für die Gefahrenzonen-Folge einer bestehenden Zuordnung.
 * Mit WELCHER Entität startet der bisherige Summenwert-Assistent „PV-Produktion dieses
 * Geräts"? (vp-agg-konzept3-r8, Fix (b))
 *
 * <p>Erste Wahl ist der komponierte PV-Aspekt: trägt das Gerät ihn schon, wird
 * die Karte wie bisher angeboten - unabhängig davon, ob gerade ein Live-Wert
 * fließt. Fehlt er (z. B. ein Hybrid, dessen `battery-hybrid`-Entität ihren
 * `pv_power_kw`-Kanal verloren hat), aber MELDET das Gerät nachweislich
 * Erzeugung, dann fällt der Einstieg auf die Träger-Entität zurück: den
 * Speicher des Hybriden, sonst die eindeutige Haupt-Komponente. Die Rollen-API
 * ist entitäts-skopiert und verlangt keine PV-Entität, also darf der Assistent
 * mit dieser Entität starten und ordnet den gebildeten Gesamtwert der Rolle
 * PV-Produktion zu.
 *
 * <p>Ehrliche Grenze: das entsperrt den Assistenten und setzt die kanonische
 * PV-Rolle (die das Cockpit liest). Der Anlagenbild-PV-Knoten selbst heilt erst,
 * wenn der fehlende `pv_power_kw`-Kanal nachgezogen ist (Fix (a), Backfill).
 *
 * @returns die Entitäts-Kennung für den Einstieg, oder `null` (kein Knopf).
 */
/** Geräte-Einstieg unabhängig von der Live-Rolle; der Assistent prüft das volle Inventar. */
export function summenwertEinstieg(view: GeraetSeiteView): string | null {
  if (!view.gefunden) return null;
  return view.komponenten.find(c => c.aspect === 'main')?.entityId
    ?? view.komponenten[0]?.entityId ?? null;
}

export function pvEinstiegEntityId(view: GeraetSeiteView): string | null {
  if (!view.gefunden) return null;
  const pv = view.komponenten.find((c) => c.role === 'pv');
  if (pv) return pv.entityId;
  // Nur für ein Gerät, das nachweislich erzeugt - sonst wäre es „gar kein
  // Knopf" richtig; hier soll es NICHT „gar kein Knopf" für den Zielfall sein.
  if (!view.meldetErzeugung) return null;
  const speicher = view.komponenten.find((c) => c.aspect === 'main' && c.role === 'storage');
  if (speicher) return speicher.entityId;
  const mains = view.komponenten.filter((c) => c.aspect === 'main');
  return mains.length === 1 ? mains[0].entityId : null;
}

/**
 * Die BMS-Kanäle als Zeilen, in einer festen, lesbaren Ordnung (P4).
 *
 * <p>Vier Regeln, alle aus dem Haus:
 *
 * 1. **Keine Kopplung, kein Block.** Ohne `bms` gibt es keine Zeile - nie ein
 *    leerer Kasten und nie eine 0, die als Messung gelesen würde.
 * 2. **Nur was da ist.** Jede Zeile entsteht aus genau einem gemeldeten Kanal;
 *    ein fehlender Kanal fehlt, er wird nicht mit `—` aufgefüllt.
 * 3. **Codes bleiben Codes.** Alarm/Fehler sind Bitfelder und der BMS-Typ eine
 *    Kennung des Protokolls; sie werden GEZEIGT, nicht gedeutet. Eine Fläche,
 *    die eine URSACHE behauptet, bräuchte einen Fakt, der genau sie trägt - den
 *    hat hier niemand, also sagt sie die BEOBACHTUNG.
 * 4. **Die Grenzen sind zwei Paare, und sie heißen verschieden.** Was das BMS
 *    GERADE erlaubt, ist nicht das statische Maximum des Packs; beides
 *    zusammenzuziehen behauptete Spielraum, den niemand gewährt.
 */
export function bmsZeilen(src: SiteSource | null): Zeile[] {
  const bms = src?.bms;
  if (!bms) return [];
  const out: Zeile[] = [];
  const zahl = (key: string, label: string, einheit: string, stellen = 1) => {
    const v = bms[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) return;
    out.push({ label, wert: fmtNum(v, einheit, stellen) });
  };
  const paar = (a: string, b: string, label: string) => {
    const laden = bms[a];
    const abgeben = bms[b];
    const f = (v: number | undefined) =>
      typeof v === 'number' && Number.isFinite(v) ? fmtNum(v, 'A', 0) : NO_DATA;
    if (typeof laden !== 'number' && typeof abgeben !== 'number') return;
    out.push({ label, wert: `${f(laden)} laden · ${f(abgeben)} abgeben` });
  };
  zahl('bms_soc_pct', 'Ladestand laut BMS', '%', 0);
  zahl('bms_voltage_v', 'Spannung', 'V');
  zahl('bms_current_a', 'Strom', 'A');
  paar('bms_charge_limit_a', 'bms_discharge_limit_a', 'Erlaubt gerade');
  paar('bms_max_charge_limit_a', 'bms_max_discharge_limit_a', 'Maximum des Speichers');
  const von = bms.bms_discharge_voltage_v;
  const bis = bms.bms_charge_voltage_v;
  if (typeof von === 'number' || typeof bis === 'number') {
    const f = (v: number | undefined) =>
      typeof v === 'number' && Number.isFinite(v) ? fmtNum(v, 'V', 1) : NO_DATA;
    out.push({ label: 'Spannungsfenster', wert: `${f(von)} bis ${f(bis)}` });
  }
  // ⚠ Ein Bitfeld wird GEZEIGT, nie gedeutet: 0 heißt „das BMS meldet keine",
  // alles andere ist ein Code, den der Hersteller auflöst - VoltPilot erfindet
  // dafür keinen Satz.
  for (const [key, label] of [['bms_alarm', 'Alarm'], ['bms_fault', 'Fehler']] as const) {
    const v = bms[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    out.push({
      label,
      wert: v === 0 ? 'keiner gemeldet' : `Code ${v}`,
      ton: v === 0 ? 'ok' : 'warn',
      mono: v !== 0,
    });
  }
  const typ = bms.bms_type;
  if (typeof typ === 'number' && Number.isFinite(typ)) {
    out.push({
      label: 'BMS-Protokoll',
      wert: BMS_TYP_NAMEN[typ] ?? `Kennung ${typ}`,
      detail: 'die Batterie ist per CAN an diesem Gerät angemeldet',
      mono: BMS_TYP_NAMEN[typ] == null,
    });
  }
  return out;
}

/**
 * Die Protokoll-Namen des BMS-Typ-Registers, wörtlich aus der Registerkarte des
 * Herstellers (`catalog/measurement-points/sources/deye/deye_p3.yaml`,
 * „Battery BMS Type"). Eine unbekannte Kennung wird als KENNUNG gezeigt, nie
 * auf einen Vorgabewert aufgelöst - ein Wort außerhalb eines geschlossenen
 * Vokabulars wird nie geraten.
 */
const BMS_TYP_NAMEN: Record<number, string> = {
  0: 'PYLON',
  1: 'Tianbangda',
  2: 'KOK',
  3: 'Keith',
  4: 'Toppai',
  5: 'Peneng 485',
  6: 'Jeris 485',
  7: 'Sunwoda 485',
  8: 'Xinrui 485',
  9: 'Tianbangda 485',
  10: 'Shenggao Electric CAN',
};

/** „wird im Portal gepflegt (Fassung 3)" - null, solange nichts bekannt ist. */
function fassungsSatz(
  components: SiteComponents | null,
  row: SiteComponentRow | null,
): string | null {
  const ort = pflegeOrtWort(components?.componentAuthority);
  if (!ort) return null;
  const wo = components?.componentAuthority === 'portal' ? 'wird im Portal gepflegt' : 'wird an Ihrer Box gepflegt';
  const fassung = row?.definitionVersion;
  return fassung && fassung > 0 ? `${wo} (Fassung ${fassung})` : wo;
}

/**
 * Der Freigabe-Satz aus dem Steuerungs-Beleg - **nur wenn der Beleg diesem
 * Gerät gehört** (die `eigenerBeleg`-Regel: eine Anlage kann mehrere Geräte
 * haben, der Beleg kommt von genau einem).
 */
function freigabeSatz(
  control: ControlStatus | null,
  boxDeviceId: string | null,
): { wert: string; detail: string | null } | null {
  if (!control || !boxDeviceId || control.deviceId !== boxDeviceId) return null;
  if (control.certified) {
    return {
      wert: 'freigegeben',
      detail: control.allMatch ? 'das Gerät bestätigt die Sollwerte' : null,
    };
  }
  return {
    wert: 'noch nicht freigegeben',
    detail: 'VoltPilot prüft dieses Modell zuerst am Prüfstand.',
  };
}

/** Die Namen der Regeln, die eine der Komponenten dieses Geräts anfassen. */
function regelNamen(
  strategies: Record<string, EntityStrategy[]> | null,
  entityIds: Set<string>,
): string[] {
  if (!strategies) return [];
  const out = new Set<string>();
  for (const id of entityIds) {
    for (const s of strategies[id] ?? []) {
      if (s.flowName?.trim()) out.add(s.flowName.trim());
    }
  }
  return Array.from(out);
}

/** Was der Einspeise-Wächter über dieses Gerät sagt; null wenn nichts bekannt. */
function waechterSatz(
  curtailment: Curtailment | null,
  komponenten: PlantComponent[],
): string | null {
  const guard = curtailment?.exportGuard;
  if (!guard) return null;
  // Nur dort nennen, wo eine ERZEUGENDE Komponente hängt - an einem Zähler
  // wäre der Satz eine Aussage über ein fremdes Gerät.
  if (!komponenten.some((c) => c.role === 'pv')) return null;
  const grenze = fmtNum(guard.limitKw, 'kW');
  if (!guard.effective) {
    return `${grenze} am Netzanschluss — ${guard.reach ?? 'die Begrenzung erreicht gerade kein Gerät'}`;
  }
  return guard.limiting
    ? `begrenzt gerade auf ${grenze} am Netzanschluss`
    : `überwacht ${grenze} am Netzanschluss`;
}

/** Der Zustands-Ton einer Komponenten-Gesundheit (für die Fläche). */
export function komponentenTon(health: ComponentHealth): GeraetTon {
  return HEALTH_TON[health];
}

/** Das Zustandswort eines Geräts - dieselbe Ableitung wie im Anlagen-Modell. */
export { deviceState };
