/**
 * Die GERÄTE-LISTE der Verwaltung: oben die Boxen beim Kunden, darunter eingeklappt „Nicht bei
 * Kunden". Reine Ableitung aus dem, was die Seite lädt.
 *
 * Oben stehen nur Boxen mit Werkstatt-Eintrag (Kapitän, Dezember 2026). Eine Kundenbox ohne Eintrag
 * wird nicht versteckt, sondern steht unter „Nicht bei Kunden" in einer eigenen, gezählten Gruppe.
 * Ist das Register nicht abrufbar, bleibt jede Kundenbox oben: unbekannt ist nicht „ohne Eintrag".
 *
 * Verbindung, Software und Update-Stand einer Kundenbox kommen aus `geraeteUpdates.boxZeile` -
 * dieselbe Wahrheit wie die Software-Seite, kein zweites Urteil.
 */
import type { AdminDeviceRow, AdminGeraeteListeEintrag, PendingEnrollment } from './admin/adminApi';
import type { BoxArt, FleetRow } from './adminEdgeUpdates';
import { BOX_ART_LABELS, BOX_ART_UNBEKANNT, deviceBoxArt, werkstattBoxArt } from './adminEdgeUpdates';
import type { BoxVerbindung } from './adminFleet';
import { verbindungsStand } from './boxVerbindung';
import { fmtRelative } from './format';
import { boxZeile, istText, type BoxZeile } from './geraeteUpdates';
import { wartendeVerbindung } from './onboardingFunnel';
import { geraetName, loeschbar, type WerkstattBox } from './werkstatt';

export interface Benutzer { name: string; email: string | null }

export interface KundenZeile {
  ref: string;
  kunde: string;
  anlage: string;
  /** `null` = nicht geladen; eine leere Liste heißt „niemand hat Zugriff". */
  benutzer: Benutzer[] | null;
  modell: string;
  software: string;
  /** Zweite Zeile der Spalte „Software"; `warnt` macht sie zum Hinweis. */
  stand: { text: string; warnt: boolean } | null;
  verbindung: { zustand: BoxZeile['verbindung']['zustand']; wort: string; seit: string | null };
  wlanSchwach: boolean;
  hatHinweis: boolean;
  brauchtDich: boolean;
  laeuftUpdate: boolean;
  aelter: boolean;
  fassungAbweichung: boolean;
  suchtext: string;
}

export type Gruppe = 'ohne_eintrag' | 'werkstatt' | 'ausgebaut' | 'unbekannt' | 'vorab';

export const GRUPPEN: { gruppe: Gruppe; titel: string; satz: string }[] = [
  { gruppe: 'ohne_eintrag', titel: 'Beim Kunden, ohne Werkstatt-Eintrag', satz: 'Fehlt im Register der Werkstatt' },
  { gruppe: 'werkstatt', titel: 'In der Werkstatt', satz: 'Noch keinem Kunden zugeordnet' },
  { gruppe: 'ausgebaut', titel: 'Ausgebaut', satz: 'Nicht mehr im Einsatz' },
  { gruppe: 'vorab', titel: 'Vorab registriert', satz: 'Aufkleber-ID, noch nie gemeldet' },
  { gruppe: 'unbekannt', titel: 'Unbekannte Anmeldungen', satz: 'Nicht aus der Werkstatt, kein Kunde' },
];

export type LoeschArt = 'gedruckt' | 'wartet' | 'werkstatt';

export interface LoeschKandidat {
  ref: string;
  name: string;
  art: LoeschArt;
  /** Was beim Löschen mitgeht, in Worten - für den Bestätigungs-Dialog. */
  loeschtMit: string[];
}

export interface RestZeile {
  ref: string;
  /** Was das für eine Box ist, in einem Satz. */
  satz: string;
  /** Wann zuletzt etwas geschah, mit dem Wort für das Ereignis; `null` = kein Zeitpunkt. */
  zeit: string | null;
  /** Nur bei einer Box, die auf ihre Zuordnung wartet. */
  erreichbar: BoxVerbindung | null;
  suchtext: string;
  /**
   * Nur Boxen ohne Bindung an einen Kunden sind löschbar. Eine wartende Anmeldung mit einem je
   * ausgestellten Zertifikat nicht: sie schickt nie wieder eine neue Anfrage und käme nie zurück.
   */
  loeschen: LoeschKandidat | null;
  /** Löschbar nur einzeln: der Server nimmt sie im Sammelgang „Alle löschen" nicht mit. */
  nurEinzeln?: true;
}

export interface GeraeteListe {
  boxen: KundenZeile[];
  rest: Record<Gruppe, RestZeile[]>;
  /** Ob das Werkstatt-Register überhaupt gelesen werden konnte. */
  registerBekannt: boolean;
}

const MODELLE: Record<string, string> = { 'GL-MT300N-V2': 'Mango', 'WAGO 750-8212': 'WAGO PFC200' };

/** Der Name des Geräts, wie man es in die Hand nimmt; ohne gemeldetes Modell spricht die Bauart. */
export function modellName(modell: string | null | undefined, art: BoxArt | null): string {
  const bekannt = modell ? MODELLE[modell.trim()] : undefined;
  if (bekannt) return bekannt;
  if (art === 'industrie') return 'WAGO PFC200';
  return art ? BOX_ART_LABELS[art] : BOX_ART_UNBEKANNT;
}

const SOFTWARE_NAME: Record<BoxArt, string> = { docker: 'Edge', light: 'Edge Light', industrie: 'Edge Industrie' };

function softwareText(z: BoxZeile): string {
  const laeuft = istText(z.row);
  if (!laeuft) return 'Software unbekannt';
  const fassung = laeuft.replace(/^edge(-light|-industrie)?-/, '');
  return z.linie ? `${SOFTWARE_NAME[z.linie]} ${fassung}` : laeuft;
}

function softwareStand(z: BoxZeile): KundenZeile['stand'] {
  if (z.segment === 'fehler') {
    const zurueck = z.row.fakten?.bestaetigt.stand === 'zurueckgenommen';
    return { text: zurueck ? 'Update zurückgenommen' : 'Update fehlgeschlagen', warnt: true };
  }
  if (z.segment === 'halt') return { text: 'Update angehalten', warnt: true };
  if (z.aelter) return { text: 'ältere Software', warnt: true };
  if (z.segment === 'lauf') return { text: 'Update läuft', warnt: false };
  if (z.segment === 'hand') return { text: 'Updates nur von Hand', warnt: false };
  if (z.row.istRelease && z.row.releasesDahinter === 0) return { text: 'aktuell', warnt: false };
  if (z.row.istRelease === null && z.row.ist) return { text: 'nicht im Register', warnt: false };
  return null;
}

/** „8 Min.", „3 Std.", „15 Tagen" - die Dauer, die nach „seit" oder „vor" steht. */
function dauer(ms: number): string {
  const s = Math.max(0, ms / 1000);
  if (s < 60) return 'wenigen Sekunden';
  if (s < 3600) return `${Math.floor(s / 60)} Min.`;
  if (s < 86400) return `${Math.floor(s / 3600)} Std.`;
  const tage = Math.floor(s / 86400);
  return tage === 1 ? '1 Tag' : `${tage} Tagen`;
}

const vorText = (wort: string, iso: string | null, now: Date): string | null =>
  (iso ? `${wort} vor ${dauer(now.getTime() - Date.parse(iso))}` : null);

const klein = (...teile: (string | null | undefined)[]) => teile.filter(Boolean).join(' ').toLocaleLowerCase('de');

const istVerbunden = (z: Pick<KundenZeile, 'verbindung'>): boolean =>
  z.verbindung.zustand === 'online' || z.verbindung.zustand === 'verzoegert';

const istOffline = (z: Pick<KundenZeile, 'verbindung'>): boolean =>
  z.verbindung.zustand === 'offline' || z.verbindung.zustand === 'nie';

function kundenZeile(
  row: FleetRow, eintrag: AdminGeraeteListeEintrag | undefined, werkstattArt: BoxArt | null, now: Date,
  fassungAbweichung: boolean,
): KundenZeile {
  const z = boxZeile(row, now);
  const art = z.linie ?? deviceBoxArt(row.boxArt) ?? werkstattArt;
  const zustand = z.verbindung.zustand;
  const gesehen = row.lastSeenAt ?? null;
  const seit = zustand === 'online' || zustand === 'verzoegert'
    ? fmtRelative(gesehen, now)
    : zustand === 'offline' && gesehen ? `seit ${dauer(now.getTime() - Date.parse(gesehen))}` : null;
  const verbunden = zustand === 'online' || zustand === 'verzoegert';
  // Ein altes „schwach" einer Box, die gar nicht mehr meldet, sagt nichts über jetzt.
  const wlanSchwach = verbunden && eintrag != null && verbindungsStand({
    linkKind: eintrag.linkKind ?? null, signalDbm: eintrag.signalDbm ?? null,
    linkWeakSince: eintrag.linkWeakSince ?? null,
  }, now).schwach;
  const stand = softwareStand(z);
  const benutzer = eintrag?.lebensabschnitt === 'kunde' ? eintrag.benutzer ?? null : null;
  const modell = modellName(row.geraetModell, art);
  const software = softwareText(z);
  return {
    ref: row.externalRef,
    kunde: row.tenantName,
    anlage: row.siteName,
    benutzer,
    modell,
    software,
    stand,
    verbindung: {
      zustand,
      wort: verbunden ? (zustand === 'online' ? 'Verbunden' : 'Verzögert')
        : zustand === 'offline' ? 'Offline' : z.verbindung.text,
      seit,
    },
    wlanSchwach,
    hatHinweis: wlanSchwach || stand?.warnt === true || zustand === 'verzoegert',
    brauchtDich: z.brauchtDich,
    laeuftUpdate: z.laeuftUpdate,
    aelter: z.aelter,
    fassungAbweichung,
    suchtext: klein(row.tenantName, row.siteName, row.externalRef, row.label, modell, row.geraetModell,
      art ? BOX_ART_LABELS[art] : BOX_ART_UNBEKANNT, software,
      ...(benutzer ?? []).flatMap((b) => [b.name, b.email])),
  };
}

export function geraeteListe(args: {
  fleet: readonly FleetRow[];
  devices: readonly AdminDeviceRow[];
  pending: readonly PendingEnrollment[];
  /** `null` = nicht abrufbar. */
  werkstattBoxen: readonly WerkstattBox[] | null;
  /** `null` = nicht abrufbar. */
  eintraege: readonly AdminGeraeteListeEintrag[] | null;
}, now: Date, fassungRefs: ReadonlySet<string> = new Set()): GeraeteListe {
  const { fleet, devices, pending, werkstattBoxen, eintraege } = args;
  const eintragJeRef = new Map((eintraege ?? []).map((e) => [e.externalRef, e]));
  const boxJeRef = new Map((werkstattBoxen ?? []).map((b) => [b.edgeRef, b]));
  const register = new Set(boxJeRef.keys());
  for (const e of eintraege ?? []) if (e.ausWerkstatt) register.add(e.externalRef);
  const registerBekannt = werkstattBoxen != null || (eintraege ?? []).some((e) => e.ausWerkstatt != null);

  const rest: Record<Gruppe, RestZeile[]> = {
    ohne_eintrag: [], werkstatt: [], ausgebaut: [], unbekannt: [], vorab: [],
  };
  const boxen: KundenZeile[] = [];
  const vergeben = new Set<string>();
  const wartendJeRef = new Map(pending.map((p) => [p.externalRef, p]));
  const gedruckt = new Set(devices.filter((d) => d.deviceId == null).map((d) => d.externalRef));

  for (const row of fleet) {
    vergeben.add(row.externalRef);
    const werkstattBox = boxJeRef.get(row.externalRef);
    const z = kundenZeile(row, eintragJeRef.get(row.externalRef),
      werkstattBox ? werkstattBoxArt(werkstattBox.boxArt) : null, now, fassungRefs.has(row.externalRef));
    if (!registerBekannt || register.has(row.externalRef)) {
      boxen.push(z);
      continue;
    }
    rest.ohne_eintrag.push({
      ref: z.ref,
      satz: `${z.kunde} · ${z.anlage}`,
      zeit: [z.verbindung.wort, z.verbindung.seit].filter(Boolean).join(' · '),
      erreichbar: null, suchtext: z.suchtext, loeschen: null,
    });
  }
  boxen.sort((a, b) => Number(istVerbunden(b)) - Number(istVerbunden(a))
    || a.kunde.localeCompare(b.kunde, 'de') || a.anlage.localeCompare(b.anlage, 'de') || a.ref.localeCompare(b.ref, 'de'));

  const wartendZeile = (p: PendingEnrollment, satz: string, loeschbarHier: boolean): RestZeile => {
    const zuletzt = [p.csrUpdatedAt, p.zuletztAbgefragtAm ?? null]
      .filter((t): t is string => !!t).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
    return {
      ref: p.externalRef,
      satz,
      zeit: vorText('zuletzt gehört', zuletzt, now),
      erreichbar: wartendeVerbindung(p, now),
      suchtext: klein(p.externalRef, p.deviceInfo, satz),
      loeschen: !loeschbarHier || p.everIssued ? null : {
        ref: p.externalRef, name: p.externalRef, art: 'wartet',
        loeschtMit: ['Die Zertifikatsanfrage dieser Box im Register.'],
      },
    };
  };

  // Ausgebaut zuerst: auch mit Werkstatt-Eintrag oder neuer Anfrage bleibt die Box „ausgebaut".
  for (const e of eintraege ?? []) {
    if (e.lebensabschnitt !== 'ausgebaut' || vergeben.has(e.externalRef)) continue;
    vergeben.add(e.externalRef);
    const p = wartendJeRef.get(e.externalRef);
    const satz = e.name && e.name !== e.externalRef ? e.name : 'Ausgebaut';
    rest.ausgebaut.push({
      ref: e.externalRef,
      satz,
      zeit: vorText('ausgebaut', e.seit, now),
      erreichbar: p ? wartendeVerbindung(p, now) : null,
      suchtext: klein(e.externalRef, e.name),
      loeschen: null,
    });
  }

  for (const b of werkstattBoxen ?? []) {
    if (vergeben.has(b.edgeRef)) continue;
    vergeben.add(b.edgeRef);
    const geraet = geraetName(b.boxArt);
    const satz = `${geraet} · ${b.abnahmen[0] ? 'abgenommen, wartet auf Kopplung' : 'in Einrichtung'}`;
    const p = wartendJeRef.get(b.edgeRef);
    const zeile: RestZeile = p ? wartendZeile(p, satz, true) : {
      ref: b.edgeRef, satz, zeit: vorText('angelegt', b.angelegtAm, now), erreichbar: null, suchtext: '',
      loeschen: !loeschbar(b) ? null : {
        ref: b.edgeRef, name: `${geraet} · ${b.edgeRef}`, art: 'werkstatt',
        loeschtMit: b.loeschtMit?.length ? b.loeschtMit : ['Nur der Eintrag im Register.'],
      },
    };
    rest.werkstatt.push({ ...zeile, suchtext: klein(b.edgeRef, geraet, b.notiz) });
  }

  const wartend = [...pending].sort((a, b) => Date.parse(b.csrUpdatedAt) - Date.parse(a.csrUpdatedAt));
  for (const p of wartend) {
    if (vergeben.has(p.externalRef)) continue;
    vergeben.add(p.externalRef);
    const info = p.deviceInfo?.trim();
    const satz = p.everIssued ? 'War schon einmal verbunden' : info || 'Meldet sich ohne Kunden';
    // Im Register, aber ohne gelesenes Register-Detail (nur das Kennzeichen der Liste).
    const zeile = wartendZeile(p, satz, true);
    // Der Server löscht im Sammelgang keine Kennung, die als Aufkleber vorab registriert ist; die Liste
    // zählt sie deshalb nicht in „Alle N löschen" (einzeln bleibt sie löschbar).
    if (gedruckt.has(p.externalRef)) zeile.nurEinzeln = true;
    (register.has(p.externalRef) ? rest.werkstatt : rest.unbekannt).push(zeile);
  }

  for (const d of devices) {
    if (d.deviceId != null || vergeben.has(d.externalRef)) continue;
    vergeben.add(d.externalRef);
    rest.vorab.push({
      ref: d.externalRef,
      satz: d.label ?? 'Gedruckt, noch nicht verbunden',
      zeit: vorText('gedruckt', d.provisionedAt, now),
      erreichbar: null,
      suchtext: klein(d.externalRef, d.label, d.note),
      loeschen: {
        ref: d.externalRef, name: d.label ?? d.externalRef, art: 'gedruckt',
        loeschtMit: ['Der Registrierungs-Eintrag dieser Aufkleber-ID.'],
      },
    });
  }

  return { boxen, rest, registerBekannt };
}

// ── Filter ──────────────────────────────────────────────────────────────────

/** Die drei Zähl-Felder über der Liste. */
export type Kachel = 'verbunden' | 'offline' | 'hinweis';

/** Werte alter Adressen (`?filter=`), die kein Zähl-Feld sind. */
export type AltFilter = 'braucht' | 'verzoegert' | 'lauf' | 'aelter' | 'fassung';

export type ListenFilter = Kachel | AltFilter;

export const ALT_FILTER_LABEL: Record<AltFilter, string> = {
  braucht: 'Braucht dich', verzoegert: 'Verzögert', lauf: 'Update läuft', aelter: 'Älter',
  fassung: 'Fassung weicht ab',
};

/** Was eine alte oder neue Adresse vorwählt: ein Filter der Liste oder aufgeklappte Gruppen. */
export function ausAdresse(wert: string | null): { filter: ListenFilter | null; offen: Gruppe[] } {
  switch (wert) {
    case 'verbunden': case 'offline': case 'hinweis':
    case 'braucht': case 'verzoegert': case 'lauf': case 'aelter': case 'fassung':
      return { filter: wert, offen: [] };
    case 'werkstatt': return { filter: null, offen: ['werkstatt'] };
    case 'ausgebaut': return { filter: null, offen: ['ausgebaut'] };
    case 'gedruckt': return { filter: null, offen: ['vorab'] };
    case 'ohne_kunde': return { filter: null, offen: ['unbekannt', 'vorab'] };
    default: return { filter: null, offen: [] };
  }
}

const PASST: Record<ListenFilter, (z: KundenZeile) => boolean> = {
  verbunden: istVerbunden,
  offline: istOffline,
  hinweis: (z) => z.hatHinweis,
  braucht: (z) => z.brauchtDich,
  verzoegert: (z) => z.verbindung.zustand === 'verzoegert',
  lauf: (z) => z.laeuftUpdate,
  aelter: (z) => z.aelter,
  fassung: (z) => z.fassungAbweichung,
};

export function kachelZahlen(boxen: readonly KundenZeile[]): Record<Kachel, number> {
  return {
    verbunden: boxen.filter(PASST.verbunden).length,
    offline: boxen.filter(PASST.offline).length,
    hinweis: boxen.filter(PASST.hinweis).length,
  };
}

const sucht = (suche: string) => suche.trim().toLocaleLowerCase('de');

export function filterBoxenListe(boxen: readonly KundenZeile[], filter: ListenFilter | null, suche: string): KundenZeile[] {
  const q = sucht(suche);
  return boxen.filter((z) => (filter == null || PASST[filter](z)) && (!q || z.suchtext.includes(q)));
}

export function filterRest(zeilen: readonly RestZeile[], suche: string): RestZeile[] {
  const q = sucht(suche);
  return q ? zeilen.filter((z) => z.suchtext.includes(q)) : [...zeilen];
}
