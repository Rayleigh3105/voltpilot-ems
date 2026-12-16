import { useEffect, useMemo, useRef, useState } from 'react';
import { Card } from '../../../designsystem/components/core/Card';
import { Icon } from '../../../designsystem/components/core/Icon';
import {
  adminApi, type AdminDeviceRow, type AdminGeraeteListeEintrag, type PendingEnrollment,
} from '../../admin/adminApi';
import { ApiError } from '../../api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { RowMenu } from '../../components/RowMenu';
import { EmptyState, ErrorState, TableSkeleton } from '../../components/States';
import { Blende } from '../../components/Lazy';
import { AdminPageHead } from './AdminPageHead';
import { freshnessLabel, type EdgeUpdates } from '../../adminEdgeUpdates';
import {
  ALT_FILTER_LABEL, ausAdresse, filterBoxenListe, filterRest, geraeteListe, GRUPPEN, kachelZahlen,
  type Gruppe, type GeraeteListe, type Kachel, type KundenZeile, type ListenFilter, type LoeschKandidat,
  type RestZeile,
} from '../../geraeteListe';
import { pendingErreichbarText } from '../../onboardingFunnel';
import type { FlottenAnlage } from '../../adminKomponentenFlotte';
import type { WerkstattBox } from '../../werkstatt';
import { useFreshnessPoll } from '../../useFreshnessPoll';
import { LIST_POLL_MS } from '../../pollCadence';
import { parseGeraeteListeFilter, parseGeraeteListeWerkzeug, type AnlageWerkzeug } from '../../nav';
import './GeraeteListe.css';

const WERKZEUG_LABEL: Record<AnlageWerkzeug, string> = { plan: 'Plan erklären (Optimizer)', flows: 'Flows' };

/**
 * Die GERÄTE-LISTE (§4.4, Scheiben S2/S3): eine Zeile je Box in jedem
 * Lebensabschnitt. Sie ersetzt die Registrierungs-Seite und die Boxenliste
 * von „Plattform › Software" - eine Zeile führt in die Geräteakte, nie in
 * ein zweites Fenster.
 *
 * Scheibe S3: `?werkzeug=plan|flows` (die Alt-Adressen `#/optimizer`/`#/flows`)
 * trägt ein Werkzeug mit - „Box wählen, dann Werkzeug"; ein Klick öffnet es
 * direkt in `…/anlage/plan` bzw. `…/anlage/flows` dieser Box. `?filter=fassung`
 * (die Alt-Adresse `#/komponenten-flotte`) markiert Boxen, deren Anlage eine
 * Komponenten-Fassung nicht angewandt hat (`/admin/component-fleet`).
 */
export function GeraeteListePage({ onOpen }: { onOpen: (ref: string, werkzeug?: AnlageWerkzeug | null) => void }) {
  const [edgeUpdates, setEdgeUpdates] = useState<EdgeUpdates | null>(null);
  const [devices, setDevices] = useState<AdminDeviceRow[] | null>(null);
  const [pending, setPending] = useState<PendingEnrollment[]>([]);
  const [werkstattBoxen, setWerkstattBoxen] = useState<WerkstattBox[]>([]);
  const [komponenten, setKomponenten] = useState<FlottenAnlage[]>([]);
  const [geraeteListeDaten, setGeraeteListeDaten] = useState<AdminGeraeteListeEintrag[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const vorwahl = useMemo(() => ausAdresse(parseGeraeteListeFilter(window.location.hash)), []);
  const [filter, setFilter] = useState<ListenFilter | null>(vorwahl.filter);
  const [suche, setSuche] = useState('');
  const [offen, setOffen] = useState<ReadonlySet<Gruppe>>(() => new Set(vorwahl.offen));
  const [geraeteListeFehlt, setGeraeteListeFehlt] = useState(false);
  const [werkstattFehlt, setWerkstattFehlt] = useState(false);
  const [aufraeumen, setAufraeumen] = useState<string[] | null>(null);
  const [aufraeumHinweis, setAufraeumHinweis] = useState<string | null>(null);
  const [werkzeug] = useState<AnlageWerkzeug | null>(() => parseGeraeteListeWerkzeug(window.location.hash));
  const [jetzt, setJetzt] = useState(() => new Date());
  // §5.2: Bezugszeit des letzten ERFOLGS, nie eine laufende Uhr über einem
  // stehenden Schnappschuss (`liveness.ts`).
  const [fetchedAt, setFetchedAt] = useState<number>(() => Date.now());
  const [tick, setTick] = useState<number>(() => Date.now());
  const [pollFehler, setPollFehler] = useState(false);
  const hatteDaten = useRef(false);
  const [loeschFrage, setLoeschFrage] = useState<LoeschKandidat | null>(null);
  const [loeschBusy, setLoeschBusy] = useState(false);
  const [loeschFehler, setLoeschFehler] = useState<string | null>(null);

  async function reload() {
    setError(null);
    const [eu, dv, pe, ws, ko, gl] = await Promise.allSettled([
      adminApi.edgeUpdates(), adminApi.listDevices(), adminApi.listPendingEnrollments(), adminApi.werkstattBoxen(),
      adminApi.componentFleet(), adminApi.geraeteListe(),
    ]);
    if (eu.status === 'fulfilled') setEdgeUpdates(eu.value);
    if (dv.status === 'fulfilled') setDevices(dv.value);
    if (pe.status === 'fulfilled') setPending(pe.value);
    if (ws.status === 'fulfilled') setWerkstattBoxen(ws.value);
    setWerkstattFehlt(ws.status !== 'fulfilled');
    setGeraeteListeFehlt(gl.status !== 'fulfilled');
    if (ko.status === 'fulfilled') setKomponenten(ko.value);
    if (gl.status === 'fulfilled') setGeraeteListeDaten(gl.value.geraete);
    const erfolg = eu.status === 'fulfilled' || dv.status === 'fulfilled';
    if (erfolg) {
      hatteDaten.current = true;
      setLoadError(null);
      setPollFehler(false);
      setFetchedAt(Date.now());
      setJetzt(new Date());
    } else if (hatteDaten.current) {
      // Ein fehlgeschlagener Abruf ist keine Datenlage (§5.2/`liveness.ts`):
      // die Liste bleibt mit ihrem alten Stand stehen, nur die Fehlerzeile
      // erscheint - nie eine leere Fehlerseite über einer schon gezeigten Liste.
      setPollFehler(true);
    } else {
      setLoadError('Das Geräte-Inventar ist gerade nicht abrufbar. Bitte erneut versuchen.');
    }
    setLoading(false);
  }

  useEffect(() => {
    void reload();
  }, []);
  useFreshnessPoll(() => void reload(), LIST_POLL_MS, !loading);
  useEffect(() => {
    const t = window.setInterval(() => setTick(Date.now()), 5_000);
    return () => window.clearInterval(t);
  }, []);

  const liste = useMemo(() => {
    const fleet = edgeUpdates?.fleet ?? [];
    // Scheibe S3: Boxen, deren Anlage eine Fassung nicht angewandt hat - für den Filter „Fassung weicht ab".
    const abweichendeAnlagen = new Set(komponenten.filter((k) => k.syncStatus === 'pending').map((k) => k.siteId));
    const fassungRefs = new Set(fleet.filter((r) => abweichendeAnlagen.has(r.siteId)).map((r) => r.externalRef));
    return geraeteListe({
      fleet, devices: devices ?? [], pending,
      werkstattBoxen: werkstattFehlt ? null : werkstattBoxen,
      eintraege: geraeteListeFehlt ? null : geraeteListeDaten,
    }, jetzt, fassungRefs);
  }, [edgeUpdates, devices, pending, werkstattBoxen, werkstattFehlt, komponenten, geraeteListeDaten, geraeteListeFehlt, jetzt]);

  async function wirklichLoeschen() {
    const k = loeschFrage;
    if (!k) return;
    setLoeschBusy(true);
    setLoeschFehler(null);
    try {
      if (k.art === 'gedruckt') await adminApi.deleteProvisionedDevice(k.ref);
      else if (k.art === 'wartet') await adminApi.deletePendingEnrollment(k.ref);
      else await adminApi.werkstattBoxLoeschen(k.ref);
      setLoeschFrage(null);
      await reload();
    } catch (e) {
      setLoeschFehler(e instanceof ApiError ? e.message : `${k.name} ließ sich nicht löschen.`);
    } finally {
      setLoeschBusy(false);
    }
  }

  async function alleLoeschen() {
    if (!aufraeumen) return;
    setLoeschBusy(true);
    setLoeschFehler(null);
    try {
      const antwort = await adminApi.anmeldungenAufraeumen(aufraeumen);
      setAufraeumHinweis(antwort.behalten.length > 0
        ? `${antwort.behalten.length} von ${aufraeumen.length} blieben, weil der Server sie nicht löschen darf (inzwischen einem Kunden, der Werkstatt oder einem Aufkleber zugeordnet, oder schon einmal verbunden): ${antwort.behalten.join(', ')}`
        : null);
      setAufraeumen(null);
      await reload();
    } catch (e) {
      setLoeschFehler(e instanceof ApiError ? e.message : 'Das Löschen ließ sich nicht abschließen.');
    } finally {
      setLoeschBusy(false);
    }
  }

  return (
    <>
      <AdminPageHead
        icon="cpu"
        category="primary"
        title="Geräte"
        actions={
          <span className="vp-muted vp-text-sm" data-testid="geraete-liste-stand">
            {loading ? 'Wird geladen …' : pollFehler ? freshnessLabel(fetchedAt, tick, true) : `${freshnessLabel(fetchedAt, tick)} · alle 30 s`}
          </span>
        }
      />

      {error && <div className="vp-alert vp-alert-err">{error}</div>}
      {aufraeumHinweis && <div className="vp-alert vp-alert-info" data-testid="geraete-aufraeumen-hinweis">{aufraeumHinweis}</div>}

      {werkzeug && (
        <div className="vp-alert vp-alert-info" data-testid="geraete-liste-werkzeug">
          Werkzeug „{WERKZEUG_LABEL[werkzeug]}" - wähl unten die Box, deren Anlage es öffnen soll.
        </div>
      )}

      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void reload()} />
      ) : (
        <Blende className="vp-gl-rahmen" laedt={loading} skelett={<Card style={{ padding: 0, overflow: 'hidden' }}><TableSkeleton rows={5} cols={6} /></Card>}>
          <GeraeteAnsicht liste={liste} filter={filter} onFilter={setFilter} suche={suche} onSuche={setSuche}
            offen={offen} onOffen={(g) => setOffen((alt) => { const neu = new Set(alt); if (neu.has(g)) neu.delete(g); else neu.add(g); return neu; })}
            onOpen={(ref) => (werkzeug ? onOpen(ref, werkzeug) : onOpen(ref))}
            onLoeschenAnfragen={(k) => { setLoeschFehler(null); setLoeschFrage(k); }}
            onAufraeumen={(refs) => { setLoeschFehler(null); setAufraeumen(refs); }} />
        </Blende>
      )}

      <ConfirmDialog
        open={aufraeumen != null}
        tone="danger"
        title={aufraeumen ? `Alle ${aufraeumen.length} unbekannten Anmeldungen löschen?` : ''}
        intro="Das lässt sich nicht rückgängig machen."
        consequences={['Gelöscht werden nur Anmeldungen ohne Kunden, ohne Werkstatt-Eintrag und ohne je ausgestelltes Zertifikat.',
          'Der Server prüft jede Kennung noch einmal; eine, die inzwischen irgendwo hingehört, bleibt.']}
        confirmLabel={loeschBusy ? 'Löscht …' : `Alle ${aufraeumen?.length ?? 0} löschen`}
        busy={loeschBusy}
        onCancel={() => { if (!loeschBusy) { setAufraeumen(null); setLoeschFehler(null); } }}
        onConfirm={() => void alleLoeschen()}
        extra={loeschFehler && <div className="vp-alert vp-alert-err">{loeschFehler}</div>}
      />

      <ConfirmDialog
        open={loeschFrage != null}
        tone="danger"
        title={loeschFrage ? `${loeschFrage.name} löschen?` : ''}
        intro="Das lässt sich nicht rückgängig machen."
        consequences={loeschFrage?.loeschtMit ?? []}
        confirmLabel={loeschBusy ? 'Löscht …' : 'Box löschen'}
        busy={loeschBusy}
        onCancel={() => { if (!loeschBusy) { setLoeschFrage(null); setLoeschFehler(null); } }}
        onConfirm={() => void wirklichLoeschen()}
        extra={loeschFehler && <div className="vp-alert vp-alert-err">{loeschFehler}</div>}
      />
    </>
  );
}

const KACHELN: { kachel: Kachel; wort: string; ton: string }[] = [
  { kachel: 'verbunden', wort: 'verbunden', ton: 'online' },
  { kachel: 'offline', wort: 'offline', ton: 'offline' },
  { kachel: 'hinweis', wort: 'mit Hinweis', ton: 'warnung' },
];

const MAX_REST = 5;

function GeraeteAnsicht({ liste, filter, onFilter, suche, onSuche, offen, onOffen, onOpen, onLoeschenAnfragen, onAufraeumen }: {
  liste: GeraeteListe;
  filter: ListenFilter | null;
  onFilter: (f: ListenFilter | null) => void;
  suche: string;
  onSuche: (s: string) => void;
  offen: ReadonlySet<Gruppe>;
  onOffen: (g: Gruppe) => void;
  onOpen: (ref: string) => void;
  onLoeschenAnfragen: (k: LoeschKandidat) => void;
  onAufraeumen: (refs: string[]) => void;
}) {
  const zahlen = useMemo(() => kachelZahlen(liste.boxen), [liste.boxen]);
  const sichtbar = useMemo(() => filterBoxenListe(liste.boxen, filter, suche), [liste.boxen, filter, suche]);
  const restAnzahl = GRUPPEN.reduce((n, g) => n + liste.rest[g.gruppe].length, 0);

  if (liste.boxen.length === 0 && restAnzahl === 0) {
    return (
      <Card padding="lg" radius="lg">
        <EmptyState icon="list" category="primary" title="Noch kein Gerät"
          description="Boxen entstehen in der Werkstatt; sobald eine beim Kunden steht, erscheint sie hier." />
      </Card>
    );
  }
  const altFilter = filter && filter in ALT_FILTER_LABEL ? ALT_FILTER_LABEL[filter as keyof typeof ALT_FILTER_LABEL] : null;
  return (
    <div className="vp-gl" data-testid="geraete-ansicht">
      <div className="vp-gl-steuer">
        <div className="vp-gl-kacheln" role="group" aria-label="Geräte filtern">
          {KACHELN.map((k) => (
            <button key={k.kachel} type="button" className="vp-gl-karte vp-gl-kachel" aria-pressed={filter === k.kachel}
              onClick={() => onFilter(filter === k.kachel ? null : k.kachel)}>
              <span className="vp-gl-zahl">{zahlen[k.kachel]}
                {k.kachel === 'verbunden' && <small> von {liste.boxen.length}</small>}</span>
              <span className="vp-gl-wort"><i className={`vp-gl-punkt ${k.ton}`} aria-hidden="true" />{k.wort}</span>
            </button>
          ))}
        </div>
        <label className="vp-gl-suche">
          <Icon name="search" size={18} />
          <span className="vp-sr-only">Geräte durchsuchen</span>
          <input type="search" value={suche} placeholder="Kunde, Benutzer, Anlage, Gerät"
            onChange={(e) => onSuche(e.target.value)} />
        </label>
      </div>
      {altFilter && (
        <button type="button" className="vp-gl-chip" onClick={() => onFilter(null)} aria-label={`Filter ${altFilter} entfernen`}>
          {altFilter} <Icon name="x" size={14} />
        </button>
      )}
      {sichtbar.length === 0 ? (
        <Card padding="lg" radius="lg">
          <EmptyState icon="list" category="primary"
            title={liste.boxen.length === 0 ? 'Noch keine Box beim Kunden' : 'Keine Box passt zu diesem Filter'} />
        </Card>
      ) : (
        <div className="vp-gl-karte">
          <table className="vp-gl-tabelle" data-testid="geraete-liste">
            <thead>
              <tr><th>Verbindung</th><th>Kunde</th><th>Benutzer</th><th>Gerät</th><th>Software</th><th aria-label="Öffnen" /></tr>
            </thead>
            <tbody>
              {sichtbar.map((z) => <KundenReihe key={z.ref} z={z} onOpen={onOpen} />)}
            </tbody>
          </table>
        </div>
      )}
      {restAnzahl > 0 && (
        <RestBereich liste={liste} suche={suche} offen={offen} onOffen={onOffen} onOpen={onOpen}
          onLoeschenAnfragen={onLoeschenAnfragen} onAufraeumen={onAufraeumen} />
      )}
    </div>
  );
}

/** „Anna + 2": der erste Name, den Rest zählt das „+ N" - es wird nie abgeschnitten. */
function BenutzerZelle({ benutzer }: { benutzer: KundenZeile['benutzer'] }) {
  if (benutzer == null) return <b className="leicht">–</b>;
  if (benutzer.length === 0) return <b className="leicht vp-gl-text">Kein Benutzer</b>;
  const rest = benutzer.length - 1;
  return (
    <span>
      <b className="leicht vp-gl-text">{benutzer[0].name}</b>
      {rest > 0 && <span className="vp-gl-mehr">+ {rest}</span>}
    </span>
  );
}

function KundenReihe({ z, onOpen }: { z: KundenZeile; onOpen: (ref: string) => void }) {
  const v = z.verbindung;
  const hinweis = z.stand?.warnt ? z.stand.text : null;
  return (
    <tr onClick={() => onOpen(z.ref)}>
      <td className="vp-gl-verb" data-label="Verbindung">
        <i className={`vp-gl-punkt ${v.zustand === 'online' ? 'online' : v.zustand === 'verzoegert' ? 'verzoegert' : 'offline'}`} aria-hidden="true" />
        <b className={v.zustand}><i className={`vp-gl-punkt ${v.zustand === 'online' ? 'online' : v.zustand === 'verzoegert' ? 'verzoegert' : 'offline'}`} aria-hidden="true" /><span className="vp-gl-ell" title={v.wort}>{v.wort}</span></b>
        {v.seit && <em className={`vp-gl-breit ${z.wlanSchwach ? 'warn' : ''}`}>{z.wlanSchwach ? 'WLAN schwach' : v.seit}</em>}
        {/* Telefon: ein Platz für Alter ODER Hinweis; die Zeile des Benutzers bleibt dem Benutzer. */}
        {(hinweis || v.seit) && <em className={`vp-gl-schmal vp-gl-ell ${hinweis || z.wlanSchwach ? 'warn' : ''}`} title={hinweis ?? undefined}>{z.wlanSchwach ? 'WLAN schwach' : hinweis ?? v.seit}</em>}
      </td>
      <td className="vp-gl-kunde" data-label="Kunde">
        <b className="vp-gl-text">{z.kunde}</b>
        <em className="vp-gl-breit">{z.anlage}</em>
      </td>
      <td className="vp-gl-benutzer" data-label="Benutzer">
        <BenutzerZelle benutzer={z.benutzer} />
        {z.benutzer && z.benutzer.length === 2 && <em className="vp-gl-breit">{z.benutzer[1].name}</em>}
      </td>
      <td className="vp-gl-geraet" data-label="Gerät">
        <b className="leicht vp-gl-text">{z.modell}<span className="vp-gl-schmal"> · {z.anlage}</span></b>
        <em className="vp-gl-mono vp-gl-text">{z.ref}</em>
      </td>
      <td className="vp-gl-software" data-label="Software">
        <b className="leicht vp-gl-text">{z.software}</b>
        {z.stand && <em className={z.stand.warnt ? 'warn' : undefined}>{z.stand.text}</em>}
      </td>
      <td className="vp-gl-pfeil">
        <button type="button" className="vp-gl-oeffnen" aria-label={`Geräteakte öffnen für ${z.ref}`}
          onClick={(e) => { e.stopPropagation(); onOpen(z.ref); }}>
          <Icon name="chevron-right" size={18} />
        </button>
      </td>
    </tr>
  );
}

function RestBereich({ liste, suche, offen, onOffen, onOpen, onLoeschenAnfragen, onAufraeumen }: {
  liste: GeraeteListe;
  suche: string;
  offen: ReadonlySet<Gruppe>;
  onOffen: (g: Gruppe) => void;
  onOpen: (ref: string) => void;
  onLoeschenAnfragen: (k: LoeschKandidat) => void;
  onAufraeumen: (refs: string[]) => void;
}) {
  const [alle, setAlle] = useState<ReadonlySet<Gruppe>>(new Set());
  return (
    <section className="vp-gl-rest" data-testid="geraete-rest">
      <h2>Nicht bei Kunden</h2>
      <div className="vp-gl-karte">
        {GRUPPEN.filter((g) => liste.rest[g.gruppe].length > 0).map((g) => {
          const zeilen = filterRest(liste.rest[g.gruppe], suche);
          const auf = offen.has(g.gruppe);
          const alleZeigen = alle.has(g.gruppe);
          const loeschbar = g.gruppe === 'unbekannt' ? zeilen.filter((z) => z.loeschen != null && !z.nurEinzeln) : [];
          return (
            <div key={g.gruppe} className="vp-gl-gruppe" data-gruppe={g.gruppe}>
              <button type="button" className="vp-gl-gruppenkopf" aria-expanded={auf} onClick={() => onOffen(g.gruppe)}>
                <span><b>{g.titel}</b><em>{g.satz}</em></span>
                <i>{liste.rest[g.gruppe].length}</i>
                <Icon name={auf ? 'chevron-down' : 'chevron-right'} size={18} />
              </button>
              {auf && (
                <>
                  {loeschbar.length > 0 && (
                    <div className="vp-gl-aufraeumen">
                      <p>Diese Einträge haben sich einmal gemeldet und hatten nie einen Zugang.</p>
                      <button type="button" className="vp-gl-loeschen"
                        onClick={() => onAufraeumen(loeschbar.map((z) => z.ref))}>
                        <Icon name="trash" size={16} />Alle {loeschbar.length} löschen
                      </button>
                    </div>
                  )}
                  <ul className="vp-gl-liste">
                    {(alleZeigen ? zeilen : zeilen.slice(0, MAX_REST)).map((z) => (
                      <RestReihe key={z.ref} z={z} onOpen={onOpen} onLoeschenAnfragen={onLoeschenAnfragen} />
                    ))}
                  </ul>
                  {!alleZeigen && zeilen.length > MAX_REST && (
                    <button type="button" className="vp-gl-weitere"
                      onClick={() => setAlle((a) => new Set(a).add(g.gruppe))}>
                      {zeilen.length - MAX_REST} weitere anzeigen
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function RestReihe({ z, onOpen, onLoeschenAnfragen }: {
  z: RestZeile; onOpen: (ref: string) => void; onLoeschenAnfragen: (k: LoeschKandidat) => void;
}) {
  return (
    <li>
      <button type="button" className="vp-gl-oeffnen" aria-label={`Geräteakte öffnen für ${z.ref}`} onClick={() => onOpen(z.ref)} />
      <span className="vp-gl-eintrag">
        <span className="vp-gl-mono vp-gl-text">{z.ref}</span>
        <em>{z.zeit ?? ''}</em>
        <em>{z.satz}</em>
        {z.erreichbar && z.erreichbar.zustand !== 'nie'
          ? <span className={z.erreichbar.zustand === 'online' ? 'online' : 'offline'} data-testid="geraete-wartet-erreichbar">
            {pendingErreichbarText(z.erreichbar)}</span>
          : <span />}
      </span>
      <span className={z.loeschen ? 'vp-gl-menue' : 'vp-gl-menue vp-gl-menue-leer'}>
        {z.loeschen ? (
          <RowMenu label={`Aktionen für ${z.ref}`} items={[
            { label: 'Box löschen', icon: 'trash', danger: true, onClick: () => onLoeschenAnfragen(z.loeschen!) },
          ]} />
        ) : (
          /* Platzhalter in der Breite der Taste (36 px, am Telefon 44 px): ohne ihn rutscht die Zeit-Spalte von Zeilen ohne Menü nach rechts. */
          <span className="vp-rowmenu-btn" aria-hidden="true" style={{ visibility: 'hidden' }} />
        )}
      </span>
    </li>
  );
}
