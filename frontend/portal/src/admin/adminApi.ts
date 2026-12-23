import type { Fernlauf, FernlaufStand, NachtlaufSchalter } from '../werkstattFernlauf';
import type { FernNeustartAuftrag, FernNeustartStand, FernNeustartStufe } from '../fernNeustart';
import type { BenutzerAngelegt, BenutzerAnlage } from '../benutzer';
import type { ModulAnfrage } from '../modulAnfrage';
import {
  ANFRAGE_KENNUNG_KOPF,
  request,
  type CertSource,
  type CreateSiteInput,
  type PlatformCertVerdict,
  type Site,
} from '../api';
import type { BoxVerlauf, DeviceTrust, EdgeEignung, EdgeReleaseSeite, EdgeUpdates } from '../adminEdgeUpdates';
import type { AdminVorlage } from '../adminVorlagen';
import type { FlottenAnlage } from '../adminKomponentenFlotte';
import type { PlattformModellWahlZustand } from '../prognose';
import type {
  FernwartungBox,
  FernwartungFenster,
  FernwartungProtokollEintrag,
  FernwartungSchluesselAntwort,
  FernwartungTechniker,
  FernwartungTechnikerAntwort,
  FernwartungUebersicht,
  TunnelGesundheit,
} from '../adminFernwartung';
import type { WerkstattBox } from '../werkstatt';
import type { ErstesVerbinden } from '../werkstattEinrichtung';
import { liesFreigabenPfc200, type WerkstattDienst, type WerkstattFreigabe, type WerkstattRegel, type ZurSeite } from '../werkstattBank';
import { liesRegelPfc200 } from '../werkstattPfc200';

export type { CreateSiteInput, Site } from '../api';

/**
 * Platform-admin API client (tenants + customer users). Every call goes to
 * /api/v1/admin/** which the backend gates with hasRole('platform-admin'), so a
 * customer token gets 403 - the UI only reveals this surface to Portal-Admins,
 * but the backend is the real boundary.
 */

export interface Tenant {
  id: string;
  name: string;
  segment: string;
  plan: string;
  /** U0 shell-frame override; null = automatic (derived from the site count). */
  betriebsart: 'endkunde' | 'betreiber' | null;
  /** The resolved frame the shell keys on: the override, else null = unknown. */
  betriebsartEffective: 'endkunde' | 'betreiber' | null;
  createdAt: string;
}

export interface AdminUser {
  id: string;
  username: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  enabled: boolean;
  tenantId: string | null;
}

export interface CreateTenantInput {
  name: string;
  segment?: string;
  /** VOE-156: die Basis des Kunden (folgt dem Segment) und die Module, die er von Anfang an gebucht hat. */
  basis?: 'basis-zuhause' | 'basis-industrie';
  module?: string[];
}

/** Ein Buchungszeitraum eines Moduls: `endetAm` ist der LETZTE Tag, an dem es gilt (null = läuft weiter). */
export interface ModulBuchung {
  id: string;
  modul: string;
  gebuchtAb: string;
  endetAm: string | null;
  gebuchtVon: string;
  angelegtAt: string;
}

/** Was die Kundenakte zu Paket und Modulen braucht: Basis, jeder Zeitraum und was sich zubuchen lässt. */
export interface ModulStand {
  basis: 'basis-zuhause' | 'basis-industrie' | null;
  /** Der heutige Betriebstag (Europe/Berlin), nach dem der Server „läuft noch" rechnet. */
  heute: string;
  buchungen: ModulBuchung[];
  buchbar: string[];
  /** Interesse, das der Kunde gemeldet hat: offene zuerst, dann der Verlauf. */
  anfragen: ModulAnfrage[];
}

/** Eine Nutzung, die der Server aus den Daten eines Kunden ermittelt; `kennung` steht in `umstellungTexte.ts`. */
export interface UmstellungNutzung {
  kennung: string;
  modul: string;
}

export interface UmstellungKunde {
  tenantId: string;
  name: string;
  basis: 'basis-zuhause' | 'basis-industrie' | null;
  nutzung: UmstellungNutzung[];
  /** Kennungen der Nutzung, die ohne Buchung aufhört. */
  ohneBuchung: string[];
  gebuchteModule: string[];
  /** Module, die der Kunde heute zubuchen kann. */
  buchbar: string[];
  stand: 'gebucht' | 'basis-genuegt' | 'entscheiden';
}

/** Die Karte „Umstellung auf Pakete“: jeder heutige Kunde und der Schalter der Durchsetzung. */
export interface UmstellungUebersicht {
  durchsetzung: boolean;
  /** true = die Umgebung schaltet die Durchsetzung fest an; aus dem Portal lässt sie sich nicht zurücknehmen. */
  umgebung: boolean;
  boxenNeuSenden: boolean;
  gestartetAm: string | null;
  gestartetVon: string | null;
  zurueckgenommenAm: string | null;
  zurueckgenommenVon: string | null;
  entschieden: number;
  gesamt: number;
  startbar: boolean;
  kunden: UmstellungKunde[];
}

export interface CreateUserInput {
  username: string;
  email: string;
  firstName?: string;
  lastName?: string;
}

export interface ProvisionedDevice {
  externalRef: string;
  kind: string;
  note: string | null;
  provisionedAt: string;
  claimed: boolean;
  claimedByTenant: string | null;
}

/**
 * Ein Gerät, das sich gemeldet hat (CSR hochgeladen) und auf keinen Claim
 * trifft — das Gerät „hat seinen Teil getan", aber kein Kundenkonto passt
 * dazu, und bis hierher war dieser Zustand auf BEIDEN Seiten unsichtbar. Dass
 * ein Kunde dabei etwas falsch getippt hat, ist NICHT die einzige Erklärung —
 * die Box kann sich auch ohne jeden Kunden-Tastendruck selbst gemeldet haben
 * (vp-geraete-herkunft); `werkstattAbnahmeAm` sagt, ob wenigstens die
 * Werkstatt sie abgenommen hat.
 *
 * `everIssued` unterscheidet „nie beansprucht" von „war beansprucht und wurde
 * getrennt" (ein Zertifikat wurde schon einmal ausgestellt).
 *
 * Mandantenlos per Konstruktion — ein Enrollment kennt keinen Mandanten.
 */
export interface PendingEnrollment {
  externalRef: string;
  deviceInfo: string | null;
  csrUpdatedAt: string;
  everIssued: boolean;
  issuedAt: string | null;
  /** Herkunft (vp-geraete-herkunft): die Werkstatt-Abnahme dieser Referenz; `null` = selbst angemeldet. */
  werkstattAbnahmeAm: string | null;
  /**
   * Letzte Zertifikats-Abfrage dieser Kennung (D3 = A, höchstens eine je Minute notiert);
   * `null` = nie abgefragt. Fehlt bei einer älteren API (vor V20261117154700).
   */
  zuletztAbgefragtAm?: string | null;
}

/**
 * Ein steuerbarer Gerätetyp mit seinem plattformweiten Freigabe-Stand
 * (Inkrement 5 / D11). `certificationStatus` ist ein Katalog-Fakt
 * (`certified` | `in_certification` | `simulator_only` | `not_certified`);
 * `certifiedAt`/`certificationNotes` sind optional, `connectedCount` die
 * flottenweite Zahl der verbundenen Geräte dieses Typs.
 */
export interface ConsumerDeviceType {
  type: string;
  label: string;
  certificationStatus: string;
  certifiedAt: string | null;
  certificationNotes: string | null;
  connectedCount: number;
}

/**
 * Eine Zeile des Geräte-Inventars: die VEREINIGUNG von Aufkleber-Registry und
 * echter Flotte, verbunden über die Referenz.
 *
 * Genau eine der beiden Hälften darf fehlen, und welche, sagt die Zeile:
 * `deviceId === null` ist eine gedruckte, noch nicht verbundene ID;
 * `provisioned === false` ist ein verbundenes Gerät, dessen Referenz nie aus
 * der Aufkleber-Registry kam (der Normalfall der Bestandsflotte).
 *
 * `state` ist `null`, solange die Zeile noch kein Gerät IST - über eine ID, die
 * sich nie gemeldet hat, ist nichts abzuleiten.
 */
export interface AdminDeviceRow {
  deviceId: string | null;
  externalRef: string;
  label: string | null;
  siteId: string | null;
  siteName: string | null;
  tenantId: string | null;
  tenantName: string | null;
  kind: string | null;
  ist: string | null;
  soll: string | null;
  sollSeq: number | null;
  state: string | null;
  reason: string | null;
  blocker: string | null;
  lastSeenAt: string | null;
  reportedAt: string | null;
  provisioned: boolean;
  note: string | null;
  provisionedAt: string | null;
  trust?: DeviceTrust | null;
  /** Box-Art aus der API (`ota.BoxArt`); `null` = unbekannt oder noch kein Gerät. */
  boxArt?: string | null;
  /** Das gemeldete Gerät (Geräte & Updates G8, `update.geraet`); `null` = nicht gemeldet. */
  geraetModell?: string | null;
  geraetArch?: string | null;
  /** Nur der Go-Kern (Edge Light, Edge Industrie): `update` (Stufe 2) oder `flash` (Stufe 1). */
  loader?: string | null;
  /** Nur Edge Light (Mango): die `LOADER_STAND`-Marke des Loaders im Flash; `null` = nicht gemeldet. */
  loaderStand?: number | null;
  /** Herkunft (vp-geraete-herkunft): die Werkstatt-Abnahme dieser Referenz; `null` = selbst angemeldet. */
  werkstattAbnahmeAm: string | null;
}

export interface ProvisionDeviceInput {
  externalRef: string;
  kind?: string;
  note?: string;
}

export interface UpdateTenantInput {
  name: string;
  segment?: string;
  /**
   * U0 shell-frame override, full representation: 'endkunde'/'betreiber' set
   * it, null/omitted clears it back to the automatic segment-derived default.
   */
  betriebsart?: 'endkunde' | 'betreiber' | null;
}

export interface UpdateUserInput {
  /** P3: fehlt oder unverändert lässt den Anmeldenamen stehen. */
  username?: string | null;
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

/**
 * vp-admin-rollen-plattform: Rolle und Standorte ändern - derselbe atomare Wechsel wie
 * `benutzerApi.wechseln` (Kundenadministrator), nur über die Admin-Route.
 */
export interface UpdateUserAccessInput {
  bisher: string[];
  rolle: string;
  standorte: string[];
}

/** Eingabe von `POST …/beenden` (§5.6: Auftrag, Begründung, Name eintippen, Frist in Tagen). */
export interface BeendenMandantInput {
  auftrag: string;
  begruendung: string;
  confirmName: string;
  fristTage?: number | null;
}

export interface WiederaufnehmenMandantInput {
  auftrag: string;
  begruendung: string;
}

/** Die Antwort von `POST …/beenden` bzw. `…/wiederaufnehmen` - die neuen Vertragsdaten. */
export interface VertragsendeUebergang {
  zustand: 'beendet' | 'aktiv';
  beendet_am?: string;
  frist_tage?: number;
}

/**
 * Der Löschzug als serverseitiger Auftrag (vp-kunde-loeschen-504): `POST …/delete` startet ihn nur
 * noch (202) - in Produktion brauchte der Zug ~60 s und der Ingress (60-s-Grenze) antwortete 504,
 * obwohl serverseitig gelöscht wurde. Das Portal fragt `GET …/loeschlauf`, bis `stand` nicht mehr
 * `laeuft` ist. `fertig` heißt: die Abbau-Transaktion hat committet; `gescheitert` trägt in
 * `fehler` den ehrlichen Satz (bei einem Rollback ausdrücklich „es wurde nichts gelöscht").
 * `bericht` ist `null`, solange der Lauf läuft, nach einem Scheitern - oder wenn er bei einem
 * Absturz nach dem Commit verloren ging (fertig bleibt fertig).
 */
export interface KundeLoeschlauf {
  laufId: string;
  tenantId: string;
  name: string;
  stand: 'laeuft' | 'fertig' | 'gescheitert';
  gestartetAm: string;
  beendetAm: string | null;
  fehler: string | null;
  bericht: TenantOffboardingReport | null;
}

/** Report of what the tenant offboarding removed (DB transactional, Keycloak best-effort). */
export interface TenantOffboardingReport {
  tenantId: string;
  tenantName: string;
  deletedSites: number;
  deletedDevices: number;
  deletedTelemetryRows: number;
  deletedUsers: string[];
  /** Keycloak logins that could not be deleted - need manual cleanup. */
  failedUsers: string[];
  /** vp-kunde-sofort-loeschen-mit-daten: ob der Kunde beim Löschen Daten hatte. */
  anlass: 'sofort_keine_daten' | 'sofort_mit_daten';
  /** Die Kennungen der nie gemeldeten Boxen, die der Sofort-Weg freigegeben hat (wieder anmeldbar). */
  freigegebeneBoxen: string[];
}

/**
 * Was das sofortige Löschen eines Kunden umfasst (vp-kunde-sofort-loeschen-mit-daten): jeder Kunde
 * ist sofort löschbar, mit oder ohne Daten. `daten` nennt die gefundenen Datenarten (Sätze:
 * `kundeLoeschen.ts`); `folgen` trägt nur die Einzel-Route, die Liste lässt sie weg.
 */
export interface KundeLoeschbarkeit {
  tenantId: string;
  daten: string[];
  /** Kalendertag (ISO, Europe/Berlin) oder `null` für einen aktiven Kunden. */
  beendetAm: string | null;
  folgen: { anlagen: number; boxen: string[]; personen: number } | null;
}

/**
 * Ein Eintrag im PLATTFORM-Register der steuerungs-zertifizierten
 * Wechselrichter-Modelle. Geschlüsselt auf `brand`+`model`, nicht auf die
 * Registerfamilie: eine Familie deckt mehrere Baureihen ab, ein
 * Prüfstandslauf genau eine.
 */
export interface ControlCertification {
  brand: string;
  model: string;
  family: string;
  /** Die Steuerfläche, auf der der Lauf lief - null = keine Aussage. */
  controlPath: 'remote' | 'tou' | null;
  /**
   * Die belegte SCHREIB-Vorzeichenkonvention. ⚠ null und false sind
   * verschieden: null heißt „der Prüfstand hat die Frage nicht beantwortet"
   * (das Gerät prüft dann nichts), false heißt „er hat sie beantwortet".
   */
  invertControlSign: boolean | null;
  certifiedAt: string;
  /**
   * Die Firmware als KLARTEXT - ausdrücklich kein Maschinen-Tor: die Box liest
   * keine Firmware-Version aus dem Wechselrichter, ein Firmware-Fenster wäre
   * eine Zusage, die niemand prüfen kann.
   */
  firmwareNote: string | null;
  note: string | null;
  createdAt: string;
  createdBy: string;
}

export interface CertifyControlModelInput {
  brand: string;
  model: string;
  family: string;
  controlPath?: 'remote' | 'tou' | null;
  invertControlSign?: boolean | null;
  certifiedAt?: string | null;
  firmwareNote?: string | null;
  note?: string | null;
}

/**
 * Eine Anlage als Kandidat für die Scharfschaltung, mit der GEMELDETEN Wahrheit
 * ihres Geräts. `platformCertVerdict === null` heißt „das Gerät hat nichts
 * gemeldet" (ältere Version, oder es hat das Cloud-Dokument nie gesehen) - nie
 * „nicht zertifiziert".
 */
export interface ControlCandidate {
  deviceId: string;
  tenantId: string;
  siteId: string;
  siteName: string;
  tenantName: string;
  externalRef: string;
  activated: boolean;
  platformCertVerdict: PlatformCertVerdict | null;
  platformCertModel: string | null;
  certSource: CertSource | null;
  activatedAt: string | null;
  activatedBy: string | null;
}

/** Eine Anlage, deren Batterie-Steuerung bewusst scharfgeschaltet wurde. */
export interface ControlActivation {
  deviceId: string;
  tenantId: string;
  siteId: string;
  siteName: string;
  tenantName: string;
  externalRef: string;
  activatedAt: string;
  activatedBy: string;
  note: string | null;
}

/**
 * Die Eingabe einer geprüften Vorlagen-Fassung. KEIN `templateRef` - der
 * Schlüssel wird serverseitig aus Marke + Modell abgeleitet und ist opak.
 */
export interface SaveComponentTemplateInput {
  brand: string;
  brandLabel: string;
  model: string;
  modelLabel: string;
  family?: string | null;
  familyLabel?: string | null;
  communication: string;
  communicationLabel?: string | null;
  transportSchema: unknown[];
  /** ABSENT lassen, wenn die Vorlage es nicht erklärt - `[]` lehnt der Server ab. */
  channels?: unknown[];
  writes?: unknown[];
  ratedKw?: number | null;
  controlTier?: number;
  certificationStatus: string;
  certificationNote?: string | null;
  note?: string | null;
}

// ── S6 Lesemodelle (Adminview-Konzept Abschnitt 3.4) ───────────────────────

/** L1 Plattform-Dienste: dieselben Werte, die die API längst für Prometheus rechnet. */
export interface AdminPlattformDienst {
  name: 'optimierer' | 'preise' | 'messwerte' | 'tunnel-dienst' | 'werkstatt-dienst';
  zuletztAm: string | null;
}
export interface AdminPlattformDienste {
  dienste: AdminPlattformDienst[];
}

/** „Braucht dich" einzeln auf erledigt setzen (Plattform-Übersicht, Scheibe S4). */
export interface AdminBrauchtDichErledigt {
  schluessel: string;
  stand: string;
  erledigtAm: string;
  erledigtVon: string;
}
export interface AdminBrauchtDichErledigtListe {
  erledigt: AdminBrauchtDichErledigt[];
}

/** L5 Meldungen plattformweit - dieselben Felder wie `MeldungDto`, plus Mandant. */
export interface AdminMeldung {
  id: string;
  kennzeichen: string;
  tenantId: string;
  tenantName: string;
  standortId: string | null;
  bezugKennung: string;
  wertart: string;
  schwere: string;
  ausgeloestAm: string;
  zustand: string;
  wiederNormalAm: string | null;
  gesehenVon: string | null;
  gesehenAm: string | null;
  erledigtAm: string | null;
}
export interface AdminMeldungenListe {
  meldungen: AdminMeldung[];
}

/** L6 Personensuche über alle Kunden. */
export type AdminPerson = AdminUser;

/** L7 Geräte-Liste über alle Lebensabschnitte. */
export interface AdminGeraeteListeEintrag {
  externalRef: string;
  lebensabschnitt: 'gedruckt' | 'meldet_sich' | 'werkstatt' | 'kunde' | 'ausgebaut';
  seit: string | null;
  deviceId: string | null;
  siteId: string | null;
  tenantId: string | null;
  tenantName: string | null;
  name: string | null;
  // Additiv; fehlen bei einem älteren Server - dann unbekannt, nie „nein" oder „niemand".
  /** Die Kennung steht im Werkstatt-Register. */
  ausWerkstatt?: boolean;
  /** Nur bei `kunde` gefüllt: wer beim Kunden heute auf die Box zugreift. */
  benutzer?: { name: string; email: string | null }[];
  linkKind?: 'kabel' | 'wlan' | null;
  signalDbm?: number | null;
  linkWeakSince?: string | null;
}
export interface AdminGeraeteListeAntwort {
  geraete: AdminGeraeteListeEintrag[];
}

/** L3 Geräteakte in einer Antwort. */
export interface AdminGeraeteAkte {
  externalRef: string;
  lebensabschnitt: AdminGeraeteListeEintrag['lebensabschnitt'];
  lebensabschnittSeit: string | null;
  kopf: {
    deviceId: string;
    name: string | null;
    siteId: string;
    siteName: string;
    tenantId: string;
    tenantName: string;
    herzschlagAm: string | null;
    messwertAm: string | null;
    lastSeenAt: string | null;
    ausgebautAm: string | null;
  } | null;
  software: {
    edge: { coreVersion: string | null; paletteVersion: string | null; reportedAt: string } | null;
    update: {
      version: string | null;
      backend: string | null;
      currentVersion: string | null;
      targetVersion: string | null;
      state: string | null;
      reason: string | null;
      lastKnownGood: string | null;
      reportedAt: string;
    } | null;
    supports: string[] | null;
    boxArt: string | null;
  } | null;
  verbindung: {
    lanHost: string | null;
    lanSeenAt: string | null;
    /** true nur bei aktivem Zugang UND nicht gestörtem Wartungszugang (`wartung`). */
    tunnelAktiv: boolean | null;
    tunnelAdresse: string | null;
    /** Fehlend = eine API vor der Tunnel-Gesundheit; null = kein Tunnel-Zugang. */
    wartung?: TunnelGesundheit | null;
  } | null;
  einrichtung: {
    zertifikatAusgestelltAm: string | null;
    zertifikatGueltigBis: string | null;
    werkstattAngelegtAm: string | null;
  } | null;
}

/** Eine Zeile der Plattform-Liste (Konzept vp-direktvermarktung-konzept d2 §7.7). */
export interface AdminDirektvermarktungZeile {
  siteId: string;
  siteName: string;
  tenantId: string;
  tenantName: string;
  partner: string;
  zustand: string;
  startdatum: string | null;
  ende: string | null;
  aktualisiertAm: string;
  letzteAbfrageAm: string | null;
  lebenszeichenAm: string | null;
  zugangGueltigBis: string | null;
  leadDeviceRef: string | null;
  /** Abgleich mit dem älteren, hardwaregestützten Feld der Anlagensteuerung (EZ-8) - kein Datenbezug, keine Sperre. */
  ez8Direktvermarkter: string | null;
}

/** Geräteakte › Anlage, Block „Direktvermarkter" - nie Chiffrat/Nonce/Passwort (§7.7 „Nie sichtbar"). */
export interface AdminDirektvermarktungDetail {
  siteId: string;
  tenantId: string;
  partner: string;
  zustand: string;
  zustimmungAm: string | null;
  startdatum: string | null;
  ende: string | null;
  aktualisiertAm: string;
  tunnelObenSeit: string | null;
  handshakeAm: string | null;
  gegenstelle: string | null;
  abfragenJeMinute: number | null;
  letzteSchreibungAm: string | null;
  lebenszeichenAm: string | null;
  vorgabePct: number | null;
  einspeisungW: number | null;
  erzeugungW: number | null;
  netzbetreiberPct: number | null;
  referenzW: number | null;
  zugangHochgeladenVon: string | null;
  zugangGueltigBis: string | null;
  zugangFingerabdruck: string | null;
  zugangZurueckgezogenAm: string | null;
  /** Abgleich mit dem älteren, hardwaregestützten Feld der Anlagensteuerung (EZ-8) - kein Datenbezug, keine Sperre. */
  ez8Direktvermarkter: string | null;
}

export interface AdminDirektvermarktungProtokollZeile {
  id: number;
  ereignis: string;
  von: string | null;
  rolle: string | null;
  am: string;
}

/** „Vom Kunden lösen" (L1, Konzept vp-plattform-admin-box-benutzer-konzept): Feldnamen wie Box verbinden E2. */
export interface BoxLoesenBefund {
  loesbar: boolean;
  /** Reihenfolge: verbund, herzschlag, messwerte, meldungen, zustaendigkeit, angemeldet. */
  gruende: string[];
  fakten: {
    verbundenAm: string;
    herzschlagAm: string | null;
    messwertAm: string | null;
    meldungAm: string | null;
    anmeldung: { zuletztAngefragtAm: string | null; schluesselAbgeholtAm: string | null };
  };
}

export type BoxLoesenAnlass = 'falsche_kennung' | 'fremder_kunde' | 'doppelt_verbunden' | 'anderer_anlass';

/** "Box ausbauen" ohne Mandantensprung (vp-admin-box-ausbauen): derselbe Anlass wie `BoxLoesenAnlass`. */
export interface BoxAusbauenErgebnis {
  externalRef: string;
  deviceId: string;
  ausgebautAm: string;
  anlass: string;
  bereitsAusgebaut: boolean;
}

/**
 * „Endgültig löschen" einer AUSGEBAUTEN Box (vierter Löschweg, vp-box-endgueltig-loeschen): der
 * Befund nennt die Datenarten, an denen das Urteil hängt - nie nur ein Ja/Nein (Sätze: `boxEndgueltig.ts`).
 */
export interface BoxEndgueltigBefund {
  deviceId: string;
  loeschbar: boolean;
  /** Reihenfolge der 409-Liste: herzschlag, messwerte, messauswahl, meldungen, befehle, ocpp, …, berichtsstaende. */
  daten: string[];
  fakten: { verbundenAm: string; ausgebautAm: string; tenantName: string; siteName: string };
}

export interface BoxEndgueltigErgebnis {
  externalRef: string;
  deviceId: string;
  geloeschtAm: string;
  bereitsGeloescht: boolean;
}

/** Der Schalter der Automatik beim ersten Verbinden (`GET /api/v1/admin/edge-updates/erstverbindung`). */
export interface ErstverbindungSchalterStand {
  alle: boolean;
  docker: boolean;
  light: boolean;
  industrie: boolean;
  eintraege: { bereich: string; an: boolean; geaendertVon: string; geaendertAm: string }[];
}

export const adminApi = {
  listTenants: () => request<Tenant[]>('/api/v1/admin/tenants'),

  /**
   * `kennung` ist die Anfrage-Kennung des Formulars (B3-Mechanik wie beim Anlegen einer Anlage):
   * ein Doppelklick oder das Wiederholen nach einem Netzfehler legt denselben Kunden nie zweimal an
   * (Befund vp-kundenakte-fremde-personen, Punkt 5 - die Kundenliste zeigte einen Kunden doppelt).
   */
  createTenant: (input: CreateTenantInput, kennung?: string) =>
    request<Tenant>('/api/v1/admin/tenants', {
      method: 'POST',
      body: JSON.stringify(input),
      ...(kennung ? { headers: { [ANFRAGE_KENNUNG_KOPF]: kennung } } : {}),
    }),

  modulUmstellung: () => request<UmstellungUebersicht>('/api/v1/admin/modul-umstellung'),

  umstellungStarten: () => request<UmstellungUebersicht>('/api/v1/admin/modul-umstellung/start', { method: 'POST' }),

  umstellungZuruecknehmen: () =>
    request<UmstellungUebersicht>('/api/v1/admin/modul-umstellung/zuruecknehmen', { method: 'POST' }),

  /** „Basis genügt“: der Kunde nimmt hin, dass die offene Nutzung ohne Buchung aufhört. */
  umstellungBasisGenuegt: (tenantId: string) =>
    request<UmstellungUebersicht>(`/api/v1/admin/modul-umstellung/kunden/${tenantId}/basis-genuegt`, { method: 'POST' }),

  umstellungEntscheidungZurueck: (tenantId: string) =>
    request<UmstellungUebersicht>(`/api/v1/admin/modul-umstellung/kunden/${tenantId}/basis-genuegt`, { method: 'DELETE' }),

  modulStand: (tenantId: string) => request<ModulStand>(`/api/v1/admin/tenants/${tenantId}/module`),

  modulBuchen: (tenantId: string, modul: string) =>
    request<ModulStand>(`/api/v1/admin/tenants/${tenantId}/module`, {
      method: 'POST',
      body: JSON.stringify({ modul }),
    }),

  /** `endetAm` (JJJJ-MM-TT) ist der letzte Tag, an dem das Modul noch gilt. */
  modulKuendigen: (tenantId: string, modul: string, endetAm: string) =>
    request<ModulStand>(`/api/v1/admin/tenants/${tenantId}/module/${encodeURIComponent(modul)}/kuendigen`, {
      method: 'POST',
      body: JSON.stringify({ endetAm }),
    }),

  /** Lehnt die offene Anfrage des Kunden zu einem Modul ab. */
  modulAblehnen: (tenantId: string, modul: string) =>
    request<ModulStand>(`/api/v1/admin/tenants/${tenantId}/module/${encodeURIComponent(modul)}/ablehnen`, {
      method: 'POST',
    }),

  updateTenant: (tenantId: string, input: UpdateTenantInput) =>
    request<Tenant>(`/api/v1/admin/tenants/${tenantId}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  // Type-to-confirm offboarding: confirmName must equal the tenant's exact
  // name or the backend refuses (400) before touching anything. Startet den
  // serverseitigen Löschzug (202); das Ergebnis kommt über kundeLoeschlauf.
  deleteTenant: (tenantId: string, confirmName: string) =>
    request<KundeLoeschlauf>(`/api/v1/admin/tenants/${tenantId}/delete`, {
      method: 'POST',
      body: JSON.stringify({ confirmName }),
    }),

  // Der Stand des jüngsten Löschzugs - nach dem Löschen weiter beantwortbar; 404, wenn nie einer lief.
  kundeLoeschlauf: (tenantId: string) =>
    request<KundeLoeschlauf>(`/api/v1/admin/tenants/${tenantId}/loeschlauf`),

  // vp-kunde-sofort-loeschen-mit-daten: was das sofortige Löschen umfasst (Datenarten, Folgen) -
  // nur lesend, der Löschweg bleibt deleteTenant; jeder Kunde ist sofort löschbar.
  kundeLoeschbarkeit: (tenantId: string) =>
    request<KundeLoeschbarkeit>(`/api/v1/admin/tenants/${tenantId}/loeschbarkeit`),

  // Vertragsende I (N1, UEMS AP-20 IP-16): beenden mit Frist, wiederaufnehmen -
  // derselbe Kundenbereich, kein neuer. Der Löschweg (deleteTenant) bleibt
  // der einzige Löschweg; diese zwei sind nur der Übergang davor.
  beendenMandant: (tenantId: string, input: BeendenMandantInput) =>
    request<VertragsendeUebergang>(`/api/v1/admin/tenants/${tenantId}/beenden`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  wiederaufnehmenMandant: (tenantId: string, input: WiederaufnehmenMandantInput) =>
    request<VertragsendeUebergang>(`/api/v1/admin/tenants/${tenantId}/wiederaufnehmen`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listUsers: (tenantId: string) =>
    request<AdminUser[]>(`/api/v1/admin/tenants/${tenantId}/users`),

  createUser: (tenantId: string, input: CreateUserInput) =>
    request<BenutzerAngelegt>(`/api/v1/admin/tenants/${tenantId}/users`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateUser: (tenantId: string, userId: string, input: UpdateUserInput) =>
    request<AdminUser>(`/api/v1/admin/tenants/${tenantId}/users/${userId}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  /** vp-admin-rollen-plattform: Rolle und Standorte im selben Bearbeiten-Dialog ändern. */
  changeUserAccess: (tenantId: string, userId: string, input: UpdateUserAccessInput) =>
    request<void>(`/api/v1/admin/tenants/${tenantId}/users/${userId}/zugriff`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  disableUser: (tenantId: string, userId: string) =>
    request<AdminUser>(`/api/v1/admin/tenants/${tenantId}/users/${userId}/disable`, {
      method: 'POST',
    }),

  enableUser: (tenantId: string, userId: string) =>
    request<AdminUser>(`/api/v1/admin/tenants/${tenantId}/users/${userId}/enable`, {
      method: 'POST',
    }),

  deleteUser: (tenantId: string, userId: string) =>
    request<void>(`/api/v1/admin/tenants/${tenantId}/users/${userId}`, {
      method: 'DELETE',
    }),

  /**
   * N6: Support lever - no SMTP means no self-service reset, so the admin sets a new
   * (temporary) password here; any brute-force lockout is lifted too.
   */
  resetPassword: (tenantId: string, userId: string) =>
    request<BenutzerAngelegt>(`/api/v1/admin/tenants/${tenantId}/users/${userId}/reset-password`, {
      method: 'POST',
    }),

  /** P2: „Person hinzufügen" - eine WEITERE Person, mit Rolle und Standorten wie der Kundenadministrator. */
  createPerson: (tenantId: string, input: BenutzerAnlage) =>
    request<BenutzerAngelegt>(`/api/v1/admin/tenants/${tenantId}/personen`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listSites: (tenantId: string) =>
    request<Site[]>(`/api/v1/admin/tenants/${tenantId}/sites`),

  createSite: (tenantId: string, input: CreateSiteInput) =>
    request<Site>(`/api/v1/admin/tenants/${tenantId}/sites`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listProvisionedDevices: () =>
    request<ProvisionedDevice[]>('/api/v1/admin/provisioned-devices'),

  /**
   * Geräte, die sich gemeldet haben, aber auf keinen Claim treffen. Cross-tenant
   * per Konstruktion (ein Enrollment kennt keinen Mandanten), deshalb ohne
   * Mandanten-Argument.
   */
  listPendingEnrollments: () =>
    request<PendingEnrollment[]>('/api/v1/admin/enrollments/pending'),

  // 404 wenn unbekannt oder inzwischen von einem Kunden beansprucht.
  deletePendingEnrollment: (externalRef: string) =>
    request<void>(`/api/v1/admin/enrollments/pending/${encodeURIComponent(externalRef)}`, {
      method: 'DELETE',
    }),

  /**
   * Die steuerbaren Gerätetypen mit ihrem plattformweiten Freigabe-Stand
   * (Inkrement 5 / D11). Wahrheitsquelle ist der entitytypes-Katalog; die Liste
   * ist read-only (kein Schalter) und cross-tenant (Zertifizierung gilt je Typ,
   * nicht je Mandant).
   */
  consumerDeviceTypes: () =>
    request<ConsumerDeviceType[]>('/api/v1/admin/consumer-device-types'),

  // ── Steuerungs-Freigabe: das Plattform-Register + die Scharfschaltung ──
  //
  // Cross-tenant und mandantenlos (eine Modell-Freigabe gilt je PRODUKT, eine
  // Scharfschaltung je Anlage) - deshalb ohne den X-Tenant-Id-Umschalter.

  controlCertifications: () =>
    request<ControlCertification[]>('/api/v1/admin/control-certifications'),

  certifyControlModel: (input: CertifyControlModelInput) =>
    request<ControlCertification>('/api/v1/admin/control-certifications', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  revokeControlModel: (brand: string, model: string) =>
    request<void>(
      `/api/v1/admin/control-certifications?brand=${encodeURIComponent(brand)}&model=${encodeURIComponent(model)}`,
      { method: 'DELETE' },
    ),

  controlActivations: () =>
    request<ControlActivation[]>('/api/v1/admin/control-activations'),

  /**
   * Jede Anlage als Kandidat für den EINEN Klick - samt dem, was ihr GERÄT über
   * sein Modell gemeldet hat (`platformCertVerdict`). Null dort heißt „sie hat
   * nichts gemeldet", nie „nicht zertifiziert".
   */
  controlCandidates: () =>
    request<ControlCandidate[]>('/api/v1/admin/control-candidates'),

  /** „Steuerung aktivieren" - der EINE bewusste Klick je Anlage. */
  activateControl: (deviceId: string, note?: string) =>
    request<ControlActivation>(`/api/v1/admin/devices/${deviceId}/control-activation`, {
      method: 'POST',
      body: JSON.stringify({ note: note ?? null }),
    }),

  deactivateControl: (deviceId: string) =>
    request<void>(`/api/v1/admin/devices/${deviceId}/control-activation`, { method: 'DELETE' }),

  provisionDevice: (input: ProvisionDeviceInput) =>
    request<ProvisionedDevice>('/api/v1/admin/provisioned-devices', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // 409 while a customer's claim references the ID (unclaim the device first).
  deleteProvisionedDevice: (externalRef: string) =>
    request<void>(`/api/v1/admin/provisioned-devices/${encodeURIComponent(externalRef)}`, {
      method: 'DELETE',
    }),

  // ── Edge-Releases verteilen ─────────────────────────────────────────────
  //
  // Alle Schreibwege sind platform-admin-gefenced; die Ehrlichkeits-REGELN
  // stehen server-seitig (`RolloutStates`) - das Portal rendert sie, es
  // entscheidet nichts nach. Seit dem Ein-Schritt-Umbau gibt es genau EINEN
  // Schreibweg für den Normalfall (`createRollout`) und die zwei
  // Einzelgeräte-Hebel; Wellen-Freigabe, Pause, Not-Aus und die
  // Anwenden-Freigabe sind ERSATZLOS entfallen, weil das Gerät selbst anwendet.

  /** Alles, was die Seite „Edge-Updates" zeigt, in EINEM Aufruf. */
  edgeUpdates: () => request<EdgeUpdates>('/api/v1/admin/edge-updates'),

  /** Der Verlauf EINER Box, neueste zuerst: was das Portal tat und was die Box meldete (G3). */
  boxVerlauf: (deviceId: string, limit = 100) =>
    request<BoxVerlauf>(`/api/v1/admin/devices/${deviceId}/verlauf?limit=${limit}`),

  /** Wer EIN Release bekommen kann, je Box mit Grund (Geräte & Updates G1, der Verteil-Dialog). */
  edgeEignung: (releaseSeq: number) =>
    request<EdgeEignung>(`/api/v1/admin/edge-updates/eignung?releaseSeq=${releaseSeq}`),

  /** Die Release-Seite: Inhalt je Plattform, Programme im Portal, „Was ist neu" (Geräte & Updates G4). */
  edgeRelease: (releaseSeq: number) =>
    request<EdgeReleaseSeite>(`/api/v1/admin/edge-updates/releases/${releaseSeq}`),

  /**
   * Das INVENTAR aller Geräte über den ganzen Lebenszyklus (Seite „Geräte") -
   * die Vereinigung von Aufkleber-Registry und echter Flotte.
   */
  listDevices: () =>
    request<{ devices: AdminDeviceRow[] }>('/api/v1/admin/devices')
      .then((r) => r.devices),

  /**
   * Release wählen, Geräte wählen, fertig: EIN Aufruf weist allen gewählten
   * Geräten das Release zu. Ein UNSIGNIERTES Release wird abgelehnt (409) -
   * ohne Manifest-Bytes hätte ein Gerät nichts, was es gegen seine
   * eingebackene Wurzel prüfen könnte.
   */
  createRollout: (input: { releaseSeq: number; devices: string[] }) =>
    request<{ rolloutId: string }>('/api/v1/admin/rollouts', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  /** Einzelgerät: Release zuweisen. */
  setUpdateTarget: (deviceId: string, input: { releaseSeq: number }) =>
    request<void>(`/api/v1/admin/devices/${deviceId}/update-target`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  /** Zuweisung zurücknehmen (Zeile UND retained Nachricht). */
  revertUpdateTarget: (deviceId: string) =>
    request<void>(`/api/v1/admin/devices/${deviceId}/update-target/revert`, {
      method: 'POST',
    }),

  // ── Einheitsmodell Stufe 6: Vorlagen-Verwaltung + Komponenten-Flotte ──────
  // Bewusst mandantenlos: das Vorlagen-Register ist global (eine Aussage über
  // ein PRODUKT), und die Flotten-Sicht spannt über alle Mandanten. Der
  // X-Tenant-Id-Umschalter gilt hier also nicht - der Zaun ist die Rolle.

  /** ALLE Fassungen aller Vorlagen, inklusive der zurückgezogenen. */
  listComponentTemplates: () =>
    request<AdminVorlage[]>('/api/v1/admin/component-templates'),

  /** Eine NEUE geprüfte Vorlage (Fassung 1). Der Schlüssel wird abgeleitet. */
  createComponentTemplate: (input: SaveComponentTemplateInput) =>
    request<AdminVorlage>('/api/v1/admin/component-templates', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  /** Eine neue FASSUNG - die alte bleibt abrufbar. */
  addComponentTemplateVersion: (templateRef: string, input: SaveComponentTemplateInput) =>
    request<AdminVorlage>(
      `/api/v1/admin/component-templates/${encodeURIComponent(templateRef)}/versions`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  /** Aus der Auswahl nehmen bzw. wieder freigeben - nie ein Löschen. */
  setComponentTemplateWithdrawn: (templateRef: string, version: number, withdrawn: boolean) =>
    request<AdminVorlage>(
      `/api/v1/admin/component-templates/${encodeURIComponent(templateRef)}/versions/${version}/` +
        (withdrawn ? 'withdraw' : 'restore'),
      { method: 'POST' },
    ),

  /** Die Komponenten-Welt der ganzen Flotte, read-only. */
  componentFleet: () =>
    request<{ sites: FlottenAnlage[] }>('/api/v1/admin/component-fleet').then((r) => r.sites),

  /**
   * Die PLATTFORM-VORGABE des Prognosemodells: was für jede Anlage gilt, die
   * keine eigene Wahl getroffen hat. Sie ist NICHT die Antwort auf „was plant
   * Anlage X" - dafür ist `api.siteForecastModels(siteId)` da (Captain-Auftrag
   * 19.08.2026).
   */
  forecastModels: () => request<PlattformModellWahlZustand>('/api/v1/admin/forecast-models'),

  /**
   * Setzt die Plattform-Vorgabe. Eine Anlage mit EIGENER Wahl bleibt davon
   * unberührt - die Präzedenz ist Anlage > Plattform > Umgebung.
   */
  promoteForecastModel: (kind: 'load' | 'pv', model: string) =>
    request<PlattformModellWahlZustand>('/api/v1/admin/forecast-models', {
      method: 'POST',
      body: JSON.stringify({ kind, model }),
    }),

  // ── Fernwartung (Entscheid E5): der Soll-Zustand des Wartungstunnels ──────
  // Nur platform-admin; der Kunde sieht davon nichts (O3). Umgesetzt wird
  // nichts von hier aus - das tut der Tunnel-Dienst auf der Wartungs-VM.

  fernwartung: () => request<FernwartungUebersicht>('/api/v1/admin/fernwartung'),

  fernwartungBoxen: () => request<FernwartungBox[]>('/api/v1/admin/fernwartung/boxen'),

  /** 404 = für diese Box ist noch kein Tunnel-Schlüssel hinterlegt. */
  fernwartungBox: (ref: string) =>
    request<FernwartungBox>(`/api/v1/admin/fernwartung/boxen/${encodeURIComponent(ref)}`),

  /** Übergang bis zur Werkstatt-Registrierung: öffentlichen Schlüssel hinterlegen. */
  fernwartungSchluessel: (
    ref: string,
    input: { publicKey: string; schluesselTausch?: boolean; notiz?: string | null },
  ) =>
    request<FernwartungSchluesselAntwort>(
      `/api/v1/admin/fernwartung/boxen/${encodeURIComponent(ref)}/schluessel`,
      { method: 'PUT', body: JSON.stringify(input) },
    ),

  fernwartungBoxSperren: (ref: string, grund?: string | null) =>
    request<FernwartungBox>(`/api/v1/admin/fernwartung/boxen/${encodeURIComponent(ref)}/sperren`, {
      method: 'POST',
      body: JSON.stringify({ grund: grund ?? null }),
    }),

  fernwartungBoxEntsperren: (ref: string) =>
    request<FernwartungBox>(`/api/v1/admin/fernwartung/boxen/${encodeURIComponent(ref)}/entsperren`, {
      method: 'POST',
    }),

  // ── Direktvermarktung (Konzept vp-direktvermarktung-konzept d2 §7.7) ──────

  /** Plattform-Liste: jede Anlage mit einem nicht beendeten Anschluss. */
  direktvermarktungListe: () => request<AdminDirektvermarktungZeile[]>('/api/v1/admin/direktvermarktung'),

  /** Geräteakte › Anlage. 404 = diese Anlage hat nie einen Anschluss gehabt. */
  direktvermarktungAkte: (siteId: string) =>
    request<AdminDirektvermarktungDetail>(`/api/v1/admin/direktvermarktung/${encodeURIComponent(siteId)}`),

  direktvermarktungProtokoll: (siteId: string) =>
    request<AdminDirektvermarktungProtokollZeile[]>(
      `/api/v1/admin/direktvermarktung/${encodeURIComponent(siteId)}/protokoll`,
    ),

  fernwartungTechniker: () => request<FernwartungTechniker[]>('/api/v1/admin/fernwartung/techniker'),

  /** `sshPublicKey` ist freiwillig: ohne ihn öffnet ein Fenster für den Zugang nur den Netzweg. */
  fernwartungTechnikerAnlegen: (input: {
    name: string;
    publicKey: string;
    notiz?: string | null;
    sshPublicKey?: string | null;
  }) =>
    request<FernwartungTechnikerAntwort>('/api/v1/admin/fernwartung/techniker', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  /**
   * Den öffentlichen SSH-Schlüssel eines Zugangs setzen oder ersetzen. 400 mit
   * Grund, wenn die API ihn nicht annimmt (nur RSA, 2048 bis 4096 Bit).
   */
  fernwartungTechnikerSshSetzen: (id: string, sshPublicKey: string) =>
    request<FernwartungTechniker>(`/api/v1/admin/fernwartung/techniker/${id}/ssh-schluessel`, {
      method: 'PUT',
      body: JSON.stringify({ sshPublicKey }),
    }),

  fernwartungTechnikerSshEntfernen: (id: string) =>
    request<FernwartungTechniker>(`/api/v1/admin/fernwartung/techniker/${id}/ssh-schluessel`, {
      method: 'DELETE',
    }),

  fernwartungTechnikerSperren: (id: string, grund?: string | null) =>
    request<FernwartungTechniker>(`/api/v1/admin/fernwartung/techniker/${id}/sperren`, {
      method: 'POST',
      body: JSON.stringify({ grund: grund ?? null }),
    }),

  fernwartungTechnikerEntsperren: (id: string) =>
    request<FernwartungTechniker>(`/api/v1/admin/fernwartung/techniker/${id}/entsperren`, {
      method: 'POST',
    }),

  /**
   * Endgültig, nur aus dem Zustand gesperrt (409 sonst). Der Zugang fehlt
   * danach in jeder Liste; Adresse und Schlüssel bleiben vergeben.
   */
  fernwartungTechnikerLoeschen: (id: string) =>
    request<void>(`/api/v1/admin/fernwartung/techniker/${id}`, { method: 'DELETE' }),

  fernwartungFensterOeffnen: (input: {
    edgeRef: string;
    technikerId: string;
    grund: string;
    dauerMinuten: number;
    beginn?: string | null;
  }) =>
    request<FernwartungFenster>('/api/v1/admin/fernwartung/fenster', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  fernwartungFensterSchliessen: (id: string) =>
    request<FernwartungFenster>(`/api/v1/admin/fernwartung/fenster/${id}/schliessen`, {
      method: 'POST',
    }),

  fernwartungProtokoll: (filter: { box?: string | null; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (filter.box) q.set('box', filter.box);
    if (filter.limit) q.set('limit', String(filter.limit));
    const qs = q.toString();
    return request<FernwartungProtokollEintrag[]>(
      `/api/v1/admin/fernwartung/protokoll${qs ? `?${qs}` : ''}`,
    );
  },

  /** Die Fenster einer Box, neueste zuerst - auch geschlossene (die Werkstatt sucht darin ihre Probe). */
  fernwartungFenster: (box: string, limit = 50) =>
    request<FernwartungFenster[]>(
      `/api/v1/admin/fernwartung/fenster?box=${encodeURIComponent(box)}&limit=${limit}`,
    ),

  // ── Werkstatt (Entscheid vom 26.10.2026): Boxen vor dem Versand ──────────
  // Das Register, die Schritte, das LAN-Netz und die Abnahme. Tunnel-Schlüssel
  // und Fenster laufen über die Routen der Fernwartung. Kein Aufruf trägt ein
  // Passwort: das Root-Passwort einer Box bleibt im Browser.

  werkstattBoxen: () => request<WerkstattBox[]>('/api/v1/admin/werkstatt/boxen'),

  /** Erstverbindung: der Schalter der Automatik beim ersten Verbinden (ab Werk an). */
  erstverbindungSchalter: () => request<ErstverbindungSchalterStand>('/api/v1/admin/edge-updates/erstverbindung'),
  /** Je Linie (`light`, `docker`) oder für `alle` an- oder abschalten; die Änderung steht im Journal. */
  erstverbindungSchalten: (bereich: 'alle' | 'light' | 'industrie' | 'docker', an: boolean) =>
    request<ErstverbindungSchalterStand>(`/api/v1/admin/edge-updates/erstverbindung/${bereich}`, {
      method: 'POST',
      body: JSON.stringify({ an }),
    }),

  /** Erstverbindung S3: die Zeile „Beim ersten Verbinden“ / „Beim Kunden“; `undefined` (204) = keine Aussage. */
  werkstattErstesVerbinden: (ref: string) =>
    request<ErstesVerbinden | undefined>(`/api/v1/admin/werkstatt/boxen/${encodeURIComponent(ref)}/erstes-verbinden`),

  /** Fernlauf S3 (§4.6): die Zeile „Nach der Werkstatt" dieser Box; 204 ohne einen. */
  werkstattFernlaufZeile: (ref: string) =>
    request<Fernlauf | undefined>(`/api/v1/admin/werkstatt/boxen/${encodeURIComponent(ref)}/fernlauf`),

  /**
   * Eine Box löschen (etwa einen Fehlversuch) samt Tunnel-Schlüssel, Codes und Geräteschlüssel: 204;
   * 409 mit Grund, wenn sie abgenommen oder gekoppelt ist.
   */
  werkstattBoxLoeschen: (ref: string) =>
    request<void>(`/api/v1/admin/werkstatt/boxen/${encodeURIComponent(ref)}`, { method: 'DELETE' }),

  /** Was der Werkstatt-Dienst gerade tut (Ansicht mit Alter, Läufe), für die Werkstatt-Bildschirme. */
  werkstattDienst: () => request<WerkstattDienst>('/api/v1/admin/werkstatt/dienst'),

  /**
   * „Erneut erstellen" für die Box-Druckdatei (Gehäuse, P10): ein Auftrag an den Werkstatt-Dienst,
   * ihren Bau noch einmal einzureihen - auch einen schon fertigen (Nachdruck). 201/200; 422 Referenz.
   */
  werkstattGehaeuseErneut: (ref: string) =>
    request<{ id: string; art: string; lauf: string; erteiltAm: string }>(
      `/api/v1/admin/werkstatt/boxen/${encodeURIComponent(ref)}/gehaeuse/neu`,
      { method: 'POST' },
    ),

  // ── S6 Lesemodelle (Adminview-Konzept Abschnitt 3.4) ─────────────────────

  /** L1: die Dienste-Zeile der Übersicht. */
  plattformDienste: () => request<AdminPlattformDienste>('/api/v1/admin/plattform/dienste'),

  /** „Braucht dich" einzeln auf erledigt setzen - serverseitig, plattformweit. */
  brauchtDichErledigt: () =>
    request<AdminBrauchtDichErledigtListe>('/api/v1/admin/plattform/braucht-dich/erledigt'),

  /** Eine oder mehrere Zeilen erledigen (z. B. „alle dieser Art"). */
  brauchtDichErledigen: (eintraege: { schluessel: string; stand: string }[]) =>
    request<void>('/api/v1/admin/plattform/braucht-dich/erledigen', {
      method: 'POST',
      body: JSON.stringify({ eintraege }),
    }),

  /** Einen erledigten Eintrag zurückholen. */
  brauchtDichWiederherstellen: (schluessel: string) =>
    request<void>(`/api/v1/admin/plattform/braucht-dich/${encodeURIComponent(schluessel)}`, {
      method: 'DELETE',
    }),

  /** L3: die Geräteakte in einer Antwort. */
  geraeteAkte: (ref: string) =>
    request<AdminGeraeteAkte>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}`),

  /** Fern-Neustart (mqtt-fern-neustart §5): welche Stufen gehen, und die letzten Aufträge mit Lesezustand. */
  geraeteFernNeustart: (ref: string) =>
    request<FernNeustartStand>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/fern-neustart`),

  /**
   * Fern-Neustart auslösen: nur das Wort der Stufe und die im Dialog bestätigte Kennung - kein Befehl.
   * 202 mit dem Auftrag; 400/404/409/429/503 mit `code`.
   */
  geraeteFernNeustartAusloesen: (ref: string, stufe: FernNeustartStufe) =>
    request<FernNeustartAuftrag>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/fern-neustart`, {
      method: 'POST',
      body: JSON.stringify({ stufe, bestaetigtFuer: ref }),
    }),

  /** Fernlauf (vp-update-vor-zuordnung S1): Stand, Vorprüfung und letzte Aufträge einer Box ohne Kundenkonto. */
  geraeteFernlauf: (ref: string) =>
    request<FernlaufStand>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/fernlauf`),

  /** „Auf … bringen": der Werkstatt-Dienst spielt `fassung` durch den Tunnel auf (409 mit Grund). */
  geraeteFernlaufAufspielen: (ref: string, fassung: string) =>
    request<Fernlauf>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/fernlauf`, {
      method: 'POST',
      body: JSON.stringify({ fassung }),
    }),

  /**
   * Die Karte „Ohne Kundenkonto" (vp-update-vor-zuordnung S2): derselbe Stand wie `geraeteFernlauf`, für jede
   * Edge-Light-Box mit Tunnel-Zugang ohne Kundenkonto - einmal für alle, Grund steht an jeder Box.
   */
  geraeteOhneKundenkonto: () =>
    request<FernlaufStand[]>('/api/v1/admin/geraete/ohne-kundenkonto'),

  /** S4: der Schalter „Nachts von selbst" (ab Werk an) mit der Nacht und den Läufen darin. */
  nachtlaufSchalter: () =>
    request<NachtlaufSchalter>('/api/v1/admin/geraete/ohne-kundenkonto/nachtlauf'),

  /** „Anhalten" (`false`) oder „Einschalten" (`true`); dieselbe Stellung ändert nichts. */
  nachtlaufSchalten: (an: boolean) =>
    request<NachtlaufSchalter>('/api/v1/admin/geraete/ohne-kundenkonto/nachtlauf', {
      method: 'POST',
      body: JSON.stringify({ an }),
    }),

  /** L1 (B1-B4): der Befund „Vom Kunden lösen" - informativ, prüft nichts unter Sperre. */
  geraeteLoesenBefund: (ref: string) =>
    request<BoxLoesenBefund>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/loesen`),

  /** L1: löst die Verknüpfung, als wäre sie nie gewesen (409 mit Gründen, wenn die Regel es nicht erlaubt). */
  geraeteLoesen: (ref: string, anlass: BoxLoesenAnlass, anlassText: string | null) =>
    request<{ externalRef: string; anlass: string }>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/loesen`, {
      method: 'POST',
      body: JSON.stringify({ anlass, anlassText }),
    }),

  /**
   * Box ausbauen ohne Mandantensprung (vp-admin-box-ausbauen): dieselbe Umsetzung wie "Gerät
   * entfernen" des Kunden - die Messdaten bleiben. Idempotent (409 `box_hat_zustaendigkeiten`,
   * solange die Box noch eine Datenquelle liest).
   */
  geraeteAusbauen: (ref: string, anlass: BoxLoesenAnlass, anlassText: string | null) =>
    request<BoxAusbauenErgebnis>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/ausbauen`, {
      method: 'POST',
      body: JSON.stringify({ anlass, anlassText }),
    }),

  /** Endgültig löschen: der Befund einer AUSGEBAUTEN Box - informativ, prüft nichts unter Sperre. */
  geraeteEndgueltigBefund: (ref: string) =>
    request<BoxEndgueltigBefund>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/endgueltig-loeschen`),

  /** Endgültig löschen: GENAU die Box aus dem Befund (idempotent; 409 mit der Liste, wenn doch Daten da sind). */
  geraeteEndgueltigLoeschen: (ref: string, deviceId: string) =>
    request<BoxEndgueltigErgebnis>(`/api/v1/admin/geraete/${encodeURIComponent(ref)}/endgueltig-loeschen`, {
      method: 'POST',
      body: JSON.stringify({ deviceId }),
    }),

  /** L5: Meldungen plattformweit (`status=verlauf` für erledigte). */
  adminMeldungen: (status?: 'verlauf') =>
    request<AdminMeldungenListe>(
      `/api/v1/admin/meldungen${status ? `?status=${status}` : ''}`,
    ),

  /** L6: Personensuche über alle Kunden; eine leere Suche liefert nichts. */
  personensuche: (suche: string) =>
    suche.trim() === ''
      ? Promise.resolve<AdminPerson[]>([])
      : request<AdminPerson[]>(`/api/v1/admin/personen?suche=${encodeURIComponent(suche)}`),

  /** L7: die eine Geräte-Liste über alle Lebensabschnitte. */
  geraeteListe: () => request<AdminGeraeteListeAntwort>('/api/v1/admin/geraeteliste'),

  /** „Alle löschen" der unbekannten Anmeldungen; der Server prüft jede Kennung einzeln. */
  anmeldungenAufraeumen: (externalRefs: string[]) =>
    request<{ geloescht: string[]; behalten: string[] }>('/api/v1/admin/enrollments/pending/aufraeumen', {
      method: 'POST',
      body: JSON.stringify({ externalRefs }),
    }),

  werkstattFreigaben: () => request<WerkstattFreigabe[]>('/api/v1/admin/werkstatt/freigaben'),

  /**
   * Die Freigaben für den WAGO PFC200 (eigene Zeilen der Regel, ohne OpenWrt). Eine API vor dem Gerät `pfc200`
   * übergeht `?geraet=` und liefert die der Mango: Die bleiben draußen, die Liste ist dann leer.
   */
  werkstattFreigabenPfc200: () => request<unknown>('/api/v1/admin/werkstatt/freigaben?geraet=pfc200').then(liesFreigabenPfc200),

  /**
   * „Nochmal versuchen“ (Lauf-Seite E1 A): ein Auftrag an den Werkstatt-Dienst, den angehaltenen Lauf neu
   * anzustoßen; er holt ihn mit seiner nächsten Meldung ab. 201/200; 409 mit Grund (kein Nochmal für diesen Fall).
   */
  werkstattNochmal: (lauf: string) =>
    request<{ id: string; art: string; lauf: string; erteiltAm: string }>('/api/v1/admin/werkstatt/dienst/nochmal', {
      method: 'POST', body: JSON.stringify({ lauf }),
    }),

  /** „Box zur Seite legen“ (E2 A): mit Fall, Lösung und Zeit festhalten. 201/200; 404/409 mit Grund. */
  werkstattZurSeite: (lauf: string) =>
    request<ZurSeite>('/api/v1/admin/werkstatt/zur-seite', { method: 'POST', body: JSON.stringify({ lauf }) }),

  /** Der Stand der Werkstatt: läuft sie, was spielt sie auf (die neueste Fassung), wie viele Boxen heute. */
  werkstattRegel: () => request<WerkstattRegel>('/api/v1/admin/werkstatt/regel'),

  /**
   * Der Stand der Werkstatt für den WAGO PFC200: die neueste Edge-Industrie-Fassung, oder worauf sie wartet.
   * `null`, wenn die API das Gerät noch nicht kennt (sie antwortete dann mit dem Stand der Mango).
   */
  werkstattRegelPfc200: () => request<unknown>('/api/v1/admin/werkstatt/regel?geraet=pfc200').then(liesRegelPfc200),

  /** Werkstatt anhalten (Notfall): ab jetzt kein neuer Lauf, keine Anmeldung einer Box. Steht mit dir im Protokoll. */
  werkstattAnhalten: (grund: string | null) =>
    request<WerkstattRegel>('/api/v1/admin/werkstatt/anhalten', { method: 'POST', body: JSON.stringify({ grund }) }),

  werkstattFortsetzen: () => request<WerkstattRegel>('/api/v1/admin/werkstatt/fortsetzen', { method: 'POST' }),
};
