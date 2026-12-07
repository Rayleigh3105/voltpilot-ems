/**
 * Die GERÄTE-LISTE (Konzept `vp-adminview-konzept-k1` §4.4, Scheibe S2): eine
 * Zeile je Box in JEDEM Lebensabschnitt - gedruckt, meldet sich (wartet auf
 * Zuordnung), Werkstatt, beim Kunden. Sie ersetzt die Registrierung und die
 * Boxenliste von „Plattform › Software".
 *
 * Reine Ableitung: eine verbundene Box bekommt ihre Zeile unverändert aus
 * `geraeteUpdates.boxZeile` (dieselbe Wahrheit wie die Software-Seite - kein
 * zweites Urteil über denselben Fakt). Die anderen drei Lebensabschnitte
 * haben kein Fakten-Urteil (noch keine Box, die etwas melden könnte) und
 * bekommen nur einen einordnenden Satz.
 *
 * „Ausgebaut" kommt additiv aus dem S6-Lesemodell (Lücke L7,
 * `GET /admin/geraeteliste`, `AdminGeraeteListeEintrag`) - ohne dieses Signal
 * ließe sich die Stufe nicht von „noch nie verbunden" unterscheiden (eine
 * ausgebaute Box mit Aufkleber-Eintrag erschien davor fälschlich als
 * „gedruckt"). Die Stufe „verzögert" (E6, Scheibe S7) hat seither ihren
 * eigenen Chip - reine Anzeige, löst nie „Braucht dich" aus.
 */
import type { AdminDeviceRow, AdminGeraeteListeEintrag, PendingEnrollment } from './admin/adminApi';
import type { BoxArt, FleetRow } from './adminEdgeUpdates';
import { BOX_ART_LABELS, BOX_ART_UNBEKANNT, deviceBoxArt, werkstattBoxArt } from './adminEdgeUpdates';
import type { BoxVerbindung } from './adminFleet';
import { boxZeile, LINIEN, type BoxZeile } from './geraeteUpdates';
import { pendingRows } from './onboardingFunnel';
import { fmtRelative } from './format';
import { geraetName, loeschbar, type WerkstattBox } from './werkstatt';

export type Lebensabschnitt = 'gedruckt' | 'wartet' | 'werkstatt' | 'verbunden' | 'ausgebaut';

/** Eine Zeile ohne eigene Box-Meldung (gedruckt/wartet/werkstatt/ausgebaut) - kein Urteil, nur ein Satz. */
export interface RohZeile {
  lebensabschnitt: 'gedruckt' | 'wartet' | 'werkstatt' | 'ausgebaut';
  ref: string;
  name: string;
  hinweis: string;
  seit: string | null;
  suspect: boolean;
  suchtext: string;
  /** Nur bei `wartet`: Erreichbarkeit der Box (`boxVerbindung`), sonst null - kein Fakt zu diesem Lebensabschnitt. */
  erreichbar: BoxVerbindung | null;
  /**
   * Herkunft (vp-geraete-herkunft): nur bei `wartet` und `verbunden` gefüllt (`null` = selbst
   * angemeldet); bei `werkstatt` ist die Herkunft schon der Lebensabschnitt selbst, bei
   * `gedruckt`/`ausgebaut` unbeteiligt - diese Zeilen tragen hier `null`.
   */
  werkstattAbnahmeAm: string | null;
  /**
   * Nur bei `wartet`: war für diese Kennung schon einmal ein Zertifikat ausgestellt (N3,
   * vp-box-rueckkehr-diagnose). `false` bei den anderen Lebensabschnitten - keine Aussage.
   */
  everIssued: boolean;
  /**
   * Die Bauart der Box für den Chip unter Kennung und Herkunft (vp-portal-edge-industrie-chip):
   * bei `wartet` die Werkstatt-Box-Art (`WerkstattBox.boxArt`, `edge-industrie` → `industrie`),
   * sonst `null`. Geraten wird nichts - ohne Werkstatt-Eintrag bleibt sie unbekannt.
   */
  boxArt: BoxArt | null;
}

export type GeraeteListeZeile =
  | {
    lebensabschnitt: 'verbunden'; zeile: BoxZeile; fassungAbweichung: boolean; werkstattAbnahmeAm: string | null;
    /**
     * Die Bauart für den Chip: was die Box gemeldet hat (`ota.BoxArt`, `row.boxArt`), solange sie
     * noch nichts gemeldet hat die Werkstatt-Box-Art - wie der Kopf der Geräteakte. Die Linie
     * (`zeile.linie`, Filter und Release-Spalte) bleibt davon unberührt.
     */
    boxArt: BoxArt | null;
  }
  | (RohZeile & { fassungAbweichung: boolean });

const key = (z: GeraeteListeZeile): string => (z.lebensabschnitt === 'verbunden' ? z.zeile.ref : z.ref);

/**
 * Alle Zeilen, aus dem, was die Seite ohnehin lädt (`/admin/edge-updates`,
 * `/admin/devices`, `/admin/enrollments/pending`, `/admin/werkstatt/boxen`).
 * Jede Referenz steht GENAU EINMAL - die Rangfolge löst eine Überschneidung
 * auf (verbunden vor wartet vor Werkstatt vor gedruckt).
 *
 * Vor dieser Rangfolge steht noch eine gröbere Gruppierung (`istJetztVerbunden`):
 * jede Zeile, die GERADE JETZT verbunden ist, steht über allen anderen - auch
 * über einer verbundenen Box, die „Braucht dich" auslöst, aber nicht meldet,
 * oder einer wartenden Box, die gerade nicht erreichbar ist. Innerhalb der
 * beiden Gruppen gilt unverändert die bisherige Rangfolge/Reihenfolge. Filter
 * und Suche (`filterGeraeteListe`) wirken NACH dieser Sortierung, verändern sie
 * also nicht.
 *
 * `fassungRefs` (Scheibe S3, Umzugstabelle §4.7): Box-Referenzen, deren
 * Anlage eine Komponenten-Fassung noch nicht angewandt hat
 * (`/admin/component-fleet`, `syncStatus === 'pending'`) - der Chip „Fassung
 * weicht ab" der stillgelegten Komponenten-Flotte.
 *
 * `geraeteListe` (Lücke L7, `GET /admin/geraeteliste`): die Refs, die das
 * Lesemodell als {@code ausgebaut} einstuft - sie gewinnen gegenüber einem
 * etwaigen „gedruckt"-Eintrag aus `devices` (derselbe Aufkleber, aber
 * korrekt als Endstufe statt als „noch nie verbunden" gezeigt).
 */
export function geraeteListeZeilen(args: {
  fleet: readonly FleetRow[];
  devices: readonly AdminDeviceRow[];
  pending: readonly PendingEnrollment[];
  werkstattBoxen: readonly WerkstattBox[];
  geraeteListe?: readonly AdminGeraeteListeEintrag[];
}, now: Date, fassungRefs: ReadonlySet<string> = new Set()): GeraeteListeZeile[] {
  const { fleet, devices, pending, werkstattBoxen, geraeteListe = [] } = args;
  const verbunden = new Set(fleet.map((r) => r.externalRef));
  const werkstattAbnahmeJeRef = new Map(devices.map((d) => [d.externalRef, d.werkstattAbnahmeAm]));
  const werkstattArtJeRef = new Map(werkstattBoxen.map((b) => [b.edgeRef, werkstattBoxArt(b.boxArt)]));
  const rows: GeraeteListeZeile[] = fleet.map((r) => ({
    lebensabschnitt: 'verbunden', zeile: boxZeile(r, now), fassungAbweichung: fassungRefs.has(r.externalRef),
    werkstattAbnahmeAm: werkstattAbnahmeJeRef.get(r.externalRef) ?? null,
    boxArt: deviceBoxArt(r.boxArt) ?? werkstattArtJeRef.get(r.externalRef) ?? null,
  }));

  const ausgebautRefs = new Set(
    geraeteListe.filter((g) => g.lebensabschnitt === 'ausgebaut').map((g) => g.externalRef),
  );

  const wartend = new Set<string>();
  for (const p of pendingRows(pending.filter((p) => !verbunden.has(p.externalRef)), now)) {
    wartend.add(p.externalRef);
    rows.push({
      lebensabschnitt: 'wartet',
      ref: p.externalRef,
      name: p.externalRef,
      hinweis: p.hint,
      seit: p.csrUpdatedAt,
      suspect: p.suspect,
      suchtext: [p.externalRef, p.deviceInfo].filter(Boolean).join(' ').toLocaleLowerCase('de'),
      fassungAbweichung: false,
      erreichbar: p.erreichbar,
      werkstattAbnahmeAm: p.werkstattAbnahmeAm,
      everIssued: p.everIssued,
      boxArt: werkstattArtJeRef.get(p.externalRef) ?? null,
    });
  }

  const werkstattRef = new Set<string>();
  for (const b of werkstattBoxen) {
    if (verbunden.has(b.edgeRef) || wartend.has(b.edgeRef)) continue;
    werkstattRef.add(b.edgeRef);
    const geraet = geraetName(b.boxArt);
    rows.push({
      lebensabschnitt: 'werkstatt',
      ref: b.edgeRef,
      name: `${geraet} · ${b.edgeRef}`,
      hinweis: b.abnahmen[0] ? 'Abgenommen, wartet auf Kopplung' : 'In Einrichtung',
      seit: b.angelegtAm,
      suspect: false,
      suchtext: [b.edgeRef, geraet, b.notiz].filter(Boolean).join(' ').toLocaleLowerCase('de'),
      fassungAbweichung: false,
      erreichbar: null,
      werkstattAbnahmeAm: null,
      everIssued: false,
      boxArt: null,
    });
  }

  const gedrucktRef = new Set<string>();
  for (const d of devices) {
    if (d.deviceId != null) continue; // schon als „verbunden" erfasst
    if (verbunden.has(d.externalRef) || wartend.has(d.externalRef) || werkstattRef.has(d.externalRef)) continue;
    if (ausgebautRefs.has(d.externalRef)) continue; // Endstufe, nicht „noch nie verbunden"
    gedrucktRef.add(d.externalRef);
    rows.push({
      lebensabschnitt: 'gedruckt',
      ref: d.externalRef,
      name: d.label ?? d.externalRef,
      hinweis: 'Gedruckt, noch nicht verbunden',
      seit: d.provisionedAt,
      suspect: false,
      suchtext: [d.externalRef, d.label, d.note].filter(Boolean).join(' ').toLocaleLowerCase('de'),
      fassungAbweichung: false,
      erreichbar: null,
      werkstattAbnahmeAm: null,
      everIssued: false,
      boxArt: null,
    });
  }

  for (const g of geraeteListe) {
    if (g.lebensabschnitt !== 'ausgebaut') continue;
    if (verbunden.has(g.externalRef) || wartend.has(g.externalRef) || werkstattRef.has(g.externalRef)
        || gedrucktRef.has(g.externalRef)) continue;
    rows.push({
      lebensabschnitt: 'ausgebaut',
      ref: g.externalRef,
      name: g.name ?? g.externalRef,
      hinweis: 'Ausgebaut',
      seit: g.seit,
      suspect: false,
      suchtext: [g.externalRef, g.name].filter(Boolean).join(' ').toLocaleLowerCase('de'),
      fassungAbweichung: false,
      erreichbar: null,
      werkstattAbnahmeAm: null,
      everIssued: false,
      boxArt: null,
    });
  }

  return rows.sort((a, b) => {
    const ca = istJetztVerbunden(a) ? 0 : 1;
    const cb = istJetztVerbunden(b) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    const ra = RANG[a.lebensabschnitt];
    const rb = RANG[b.lebensabschnitt];
    if (ra !== rb) return ra - rb;
    if (a.lebensabschnitt === 'verbunden' && b.lebensabschnitt === 'verbunden') {
      if (a.zeile.brauchtDich !== b.zeile.brauchtDich) return a.zeile.brauchtDich ? -1 : 1;
      return a.zeile.name.localeCompare(b.zeile.name, 'de');
    }
    return key(a).localeCompare(key(b), 'de');
  });
}

/**
 * Ob eine Zeile GERADE JETZT verbunden ist (Spalte „Verbindung" zeigt „Verbunden",
 * `zustand === 'online'`) - unabhängig vom Lebensabschnitt. Nur `verbunden` (eigene
 * Meldung) und `wartet` (`erreichbar`, eine noch nicht zugeordnete Box) tragen
 * überhaupt einen Verbindungs-Fakt; die anderen Lebensabschnitte haben keinen und
 * gelten hier als nicht verbunden. „Verzögert" zählt absichtlich NICHT als verbunden -
 * die Box meldet sich schon spürbar langsamer, auch wenn sie noch nicht offline ist.
 */
const istJetztVerbunden = (z: GeraeteListeZeile): boolean => {
  if (z.lebensabschnitt === 'verbunden') return z.zeile.verbindung.zustand === 'online';
  if (z.lebensabschnitt === 'wartet') return z.erreichbar?.zustand === 'online';
  return false;
};

const RANG: Record<Lebensabschnitt, number> = { verbunden: 0, wartet: 1, werkstatt: 2, gedruckt: 3, ausgebaut: 4 };

/**
 * Der Zeitpunkt in der Spalte „Verbindung" einer Box, die (noch) nicht beim Kunden meldet.
 * Admin-Durchgang F3: dort stand nur „vor 6 Min." - bei einer gedruckten Box die DRUCKZEIT,
 * gelesen als letzte Meldung. Das Wort davor sagt, welches Ereignis die Zeit trägt.
 */
const SEIT_WORT: Record<RohZeile['lebensabschnitt'], string> = {
  gedruckt: 'gedruckt', wartet: 'angemeldet', werkstatt: 'angelegt', ausgebaut: 'ausgebaut',
};

export function seitText(z: RohZeile, jetzt: Date): string {
  return z.seit ? `${SEIT_WORT[z.lebensabschnitt]} ${fmtRelative(z.seit, jetzt)}` : '–';
}

// ── Filter ──────────────────────────────────────────────────────────────────

export type ListeChip =
  | 'braucht' | 'offline' | 'verzoegert' | 'lauf' | 'aelter'
  | 'gedruckt' | 'ohne_kunde' | 'werkstatt' | 'fassung' | 'ausgebaut';

export interface ListeFilter {
  chip: ListeChip | null;
  linie: BoxArt | 'alle' | 'unbekannt';
  suche: string;
}

export const LEERER_LISTE_FILTER: ListeFilter = { chip: null, linie: 'alle', suche: '' };

const chipPasst = (z: GeraeteListeZeile, chip: ListeChip): boolean => {
  switch (chip) {
    case 'braucht': return z.lebensabschnitt === 'verbunden' && z.zeile.brauchtDich;
    case 'offline': return z.lebensabschnitt === 'verbunden' && z.zeile.offline;
    case 'verzoegert': return z.lebensabschnitt === 'verbunden' && z.zeile.verbindung.zustand === 'verzoegert';
    case 'lauf': return z.lebensabschnitt === 'verbunden' && z.zeile.laeuftUpdate;
    case 'aelter': return z.lebensabschnitt === 'verbunden' && z.zeile.aelter;
    case 'gedruckt': return z.lebensabschnitt === 'gedruckt';
    case 'werkstatt': return z.lebensabschnitt === 'werkstatt';
    case 'ohne_kunde': return z.lebensabschnitt === 'gedruckt' || z.lebensabschnitt === 'wartet';
    case 'fassung': return z.fassungAbweichung;
    case 'ausgebaut': return z.lebensabschnitt === 'ausgebaut';
    default: return false;
  }
};

const linieVon = (z: GeraeteListeZeile): BoxArt | null => (z.lebensabschnitt === 'verbunden' ? z.zeile.linie : null);
const suchtextVon = (z: GeraeteListeZeile): string => (z.lebensabschnitt === 'verbunden' ? z.zeile.suchtext : z.suchtext);

export interface ListeChipZahl { chip: ListeChip; label: string; n: number }

/** Die Zähl-Chips der Filterleiste, nur mit Zahl > 0 (ein leerer Chip wäre eine Sackgasse). */
export function listeChipZahlen(zeilen: GeraeteListeZeile[]): ListeChipZahl[] {
  const LABEL: Record<ListeChip, string> = {
    braucht: 'Braucht dich', offline: 'Offline', verzoegert: 'Verzögert', lauf: 'Update läuft', aelter: 'Älter',
    gedruckt: 'Gedruckt', ohne_kunde: 'Ohne Kunde', werkstatt: 'Werkstatt', fassung: 'Fassung weicht ab',
    ausgebaut: 'Ausgebaut',
  };
  return (Object.keys(LABEL) as ListeChip[])
    .map((chip) => ({ chip, label: LABEL[chip], n: zeilen.filter((z) => chipPasst(z, chip)).length }))
    .filter((c) => c.n > 0);
}

export function geraeteListeLinien(zeilen: GeraeteListeZeile[]): { wert: BoxArt | 'alle' | 'unbekannt'; label: string; n: number }[] {
  const verbunden = zeilen.filter((z) => z.lebensabschnitt === 'verbunden');
  const out: { wert: BoxArt | 'alle' | 'unbekannt'; label: string; n: number }[] = [
    { wert: 'alle', label: 'Alle', n: zeilen.length },
    ...LINIEN.map((l) => ({ wert: l, label: BOX_ART_LABELS[l], n: verbunden.filter((z) => linieVon(z) === l).length })),
  ];
  const unbekannt = zeilen.length - verbunden.filter((z) => linieVon(z) != null).length;
  if (unbekannt > 0) out.push({ wert: 'unbekannt', label: BOX_ART_UNBEKANNT, n: unbekannt });
  return out;
}

export function filterGeraeteListe(zeilen: GeraeteListeZeile[], f: ListeFilter): GeraeteListeZeile[] {
  const q = f.suche.trim().toLocaleLowerCase('de');
  return zeilen.filter((z) =>
    (f.linie === 'alle' || (f.linie === 'unbekannt' ? linieVon(z) == null : linieVon(z) === f.linie))
    && (f.chip == null || chipPasst(z, f.chip))
    && (!q || suchtextVon(z).includes(q)));
}

// ── Löschen ohne aktive Kunden-/Anlagen-Bindung ─────────────────────────────

export type LoeschArt = 'gedruckt' | 'wartet' | 'werkstatt';

export interface LoeschKandidat {
  ref: string;
  name: string;
  art: LoeschArt;
  /** Was beim Löschen mitgeht, in Worten - für den Bestätigungs-Dialog. */
  loeschtMit: string[];
}

/**
 * Ob eine Zeile eine Lösch-Handlung bekommt: nur Boxen OHNE aktive Kunden-/
 * Anlagen-Bindung (gedruckt, wartet, werkstatt - und dort nur, wenn die
 * Werkstatt-Regel sie freigibt). `verbunden` (aktive Bindung) und `ausgebaut`
 * (ein für immer eingefrorener `device`-Datensatz, siehe
 * `V20260913150000__uems_loeschwege.sql`) bekommen absichtlich keine.
 *
 * N3 (vp-box-rueckkehr-diagnose, Abschnitt 6): eine `wartet`-Zeile mit
 * `everIssued` bekommt ebenfalls keine - das Löschen ihrer Anmeldung macht
 * die Box für immer unerreichbar (sie schickt nach einem Zertifikat nie
 * wieder eine neue Anfrage, und ein Reset unter derselben Kennung scheitert
 * am festgehaltenen Schlüssel). Die API lehnt es zusätzlich ab (409).
 */
export function loeschKandidat(z: GeraeteListeZeile, werkstattBoxen: readonly WerkstattBox[]): LoeschKandidat | null {
  if (z.lebensabschnitt === 'gedruckt') {
    return { ref: z.ref, name: z.name, art: 'gedruckt', loeschtMit: ['Der Registrierungs-Eintrag dieser Aufkleber-ID.'] };
  }
  if (z.lebensabschnitt === 'wartet') {
    if (z.everIssued) return null;
    return { ref: z.ref, name: z.name, art: 'wartet', loeschtMit: ['Die Zertifikatsanfrage dieser Box im Register.'] };
  }
  if (z.lebensabschnitt === 'werkstatt') {
    const box = werkstattBoxen.find((b) => b.edgeRef === z.ref);
    if (!box || !loeschbar(box)) return null;
    return {
      ref: z.ref, name: z.name, art: 'werkstatt',
      loeschtMit: box.loeschtMit?.length ? box.loeschtMit : ['Nur der Eintrag im Register.'],
    };
  }
  return null;
}
