import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge } from '../../../designsystem/components/core/Badge';
import { Button } from '../../../designsystem/components/core/Button';
import { Card } from '../../../designsystem/components/core/Card';
import { Icon } from '../../../designsystem/components/core/Icon';
import { Modal } from '../../../designsystem/components/shell/Modal';
import { ApiError } from '../../api';
import { adminApi } from '../../admin/adminApi';
import { EmptyState, ErrorState, TableSkeleton } from '../../components/States';
import { useFreshnessPoll } from '../../useFreshnessPoll';
import { geraeteAkteRoute, pageRoute, type Route } from '../../nav';
import './BoxVersions.css';
import { AdminPageHead } from './AdminPageHead';
import { ReleaseSeite } from './ReleaseSeite';
import { BrauchtDich, LinienKarten, UpdatesLage } from './GeraeteUpdates';
import { SoftwareListe } from './SoftwareListe';
import { VerteilDialog, type VerteilStart } from './VerteilDialog';
import { ListenGruppen, ListenGruppenKopf } from '../../components/ListenBausteine';
import './GeraeteListe.css';
import { ErstverbindungSchalter } from './ErstverbindungSchalter';
import { OhneKundenkontoKarte } from './OhneKundenkontoKarte';
import {
  bereitZumAufspielen, type AlleAufspielenStand, type FernlaufStand, type NachtlaufSchalter,
} from '../../werkstattFernlauf';
import {
  BOX_ART_LABELS,
  actorLabel,
  crossoverHint,
  crossoverState,
  eventLabel,
  freshnessLabel,
  releaseBoxArt,
  signatureLabel,
  visibleJournal,
  type BoxArt,
  type EdgeReleaseSeite,
  type EdgeUpdates,
  type EdgeUpdatesRelease,
  type UpdateTone,
} from '../../adminEdgeUpdates';
import { aufgaben, lage, linienKarten, type LageZiel } from '../../geraeteUpdates';
// LIST: eine Verwaltungs-Übersicht bewegt sich nicht sekündlich; LIVE: während „Alle aufspielen" läuft.
import { LIST_POLL_MS, LIVE_POLL_MS } from '../../pollCadence';

function warten(ms: number): Promise<void> {
  return new Promise((resolve) => { window.setTimeout(resolve, ms); });
}

const toneVariant = (tone: UpdateTone): 'ok' | 'warn' | 'off' =>
  tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : 'off';

const fmtWhen = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–';

/** Das neueste Edge-Light-Release: seine Release-Seite sagt, welche Programme fertig im Portal liegen. */
function neuestesLightRelease(data: EdgeUpdates): number | null {
  const line = data.lines?.find((l) => l.boxArt === 'light');
  if (line) return line.newestReleaseSeq;
  const light = data.releases.filter((r) => releaseBoxArt(r) === 'light').sort((a, b) => b.releaseSeq - a.releaseSeq);
  return light[0]?.releaseSeq ?? null;
}

/**
 * Eine eingeklappte Gruppe unter der Liste (Zeile mit Titel, Satz und Zähler wie in den anderen Listen); ihr Inhalt
 * wird erst beim Aufklappen eingehängt. `id` hängt an `data-gruppe`.
 */
function Gruppe({ id, titel, satz, anzahl, children }: { id: string; titel: string; satz: string; anzahl?: number; children: ReactNode }) {
  const [offen, setOffen] = useState(false);
  return (
    <div className="vp-gl-gruppe" data-gruppe={id}>
      <ListenGruppenKopf titel={titel} satz={satz} anzahl={anzahl} offen={offen} onToggle={() => setOffen((o) => !o)} />
      {offen && <div className="vp-gl-gruppe-inhalt">{children}</div>}
    </div>
  );
}

/** Zu einem Abschnitt der Seite springen - ohne Bewegung, die Seite rückt nur. */
function zeige(id: string) {
  window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: 'start' }));
}

/**
 * Plattform → **Geräte & Updates** (Geräte & Updates G5, Konzept vom 05.11.2026).
 *
 * Oben ein Satz zur Lage, darunter die Liste „Boxen und ihre Version" (eine
 * Zeile je Box, sie führt in die Geräteakte), dann „Braucht dich" mit Grund und
 * nächstem Schritt, zuletzt eingeklappte Gruppen: je Software-Linie eine Karte
 * (Edge Light und Edge Industrie, jede mit ihrem neuesten Release), Ohne
 * Kundenkonto, Automatik beim ersten Verbinden und Verlauf. Die
 * Docker-Box bekommt seit 23.11.2026 keine Karte mehr, ihre Boxen bleiben in
 * „Braucht dich" und der Liste erreichbar). Drei Wörter,
 * nie vermischt: angefragt (Portal) · angenommen (Box) · bestätigt (Box).
 *
 * <b>Verteilen bleibt EIN Schritt:</b> Release wählen, Geräte ankreuzen,
 * „Aktualisieren". Danach holen die Geräte ihre Images und tauschen sich
 * selbst aus - es gibt keinen zweiten Knopf, keine Welle, keine Freigabe und
 * keinen Handgriff am Gerät.
 *
 * <b>Diese Seite entscheidet NICHTS.</b> Was ein Gerät gerade tut, sagt der
 * Server (`RolloutStates`, `LinienStand`, `UpdateFakten`) - hier wird es
 * gerendert. „Unbekannt" ist nie „veraltet", „offline" ist nie
 * „fehlgeschlagen", Stufe 1 ist „nur von Hand" und kein Fehler, und jede
 * nicht-grüne Zeile trägt ihren Grund.
 */
export function EdgeUpdatesPage({
  onNavigate,
  tabs,
}: {
  /** Auch für den Sprung in die Geräteakte einer Box (`geraeteAkteRoute`, Scheibe S2). */
  onNavigate?: (target: Route) => void;
  /** Die Tab-Leiste des Geräte-Bereichs - sie kommt vom Wirt und wird hier nur PLATZIERT. */
  tabs?: ReactNode;
} = {}) {
  const [data, setData] = useState<EdgeUpdates | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verteilen, setVerteilen] = useState<VerteilStart | null>(null);
  const [releasesFor, setReleasesFor] = useState<BoxArt | null>(null);
  const [releaseFor, setReleaseFor] = useState<number | null>(null);
  // Zustand UND Bezugszeit werden ZUSAMMEN gesetzt - ein Alter, das gegen eine
  // Uhr über einem stehenden Schnappschuss rechnet, verfällt von selbst.
  const [fetchedAt, setFetchedAt] = useState<number>(() => Date.now());
  const [tick, setTick] = useState<number>(() => Date.now());
  // Die Release-Seiten der neuesten Edge-Light-Releases (welche Programme fertig
  // im Portal liegen). Nachgeladen, bis jedes Programm fertig ist; ein
  // Fehlschlag lässt die Chips weg, statt etwas zu behaupten.
  const [seiten, setSeiten] = useState<Map<number, EdgeReleaseSeite>>(() => new Map());
  const seitenRef = useRef(seiten);
  seitenRef.current = seiten;
  // Karte „Ohne Kundenkonto" (S2): eigene, kleine Liste neben den Linien-Karten - `null` nur vor dem ersten Laden.
  const [ohneKonto, setOhneKonto] = useState<FernlaufStand[] | null>(null);
  // S4: der Schalter „Nachts von selbst"; `null` vor dem ersten Laden oder nach einem Fehlschlag (dann keine Zeile).
  const [nachtlauf, setNachtlauf] = useState<NachtlaufSchalter | null>(null);
  const [reihe, setReihe] = useState<AlleAufspielenStand | null>(null);
  const [reiheAktiv, setReiheAktiv] = useState(false);
  // Bricht die laufende Reihe sofort ab (Unmount oder eine neue Reihe startet nicht über eine alte hinweg).
  const reiheLaufendRef = useRef(false);

  async function ladeOhneKundenkonto() {
    const [liste, schalter] = await Promise.allSettled([adminApi.geraeteOhneKundenkonto(), adminApi.nachtlaufSchalter()]);
    // Dieselbe Regel wie `load()`: ein Fehlschlag lässt das zuletzt Gezeigte stehen.
    if (liste.status === 'fulfilled') setOhneKonto(liste.value);
    if (schalter.status === 'fulfilled') setNachtlauf(schalter.value);
  }

  /** „Anhalten" / „Einschalten": danach Liste und Schalter neu, denn „heute Nacht" hängt am Schalter. */
  async function nachtlaufSchalten(an: boolean) {
    setActionError(null);
    setBusy(true);
    try {
      setNachtlauf(await adminApi.nachtlaufSchalten(an));
      await ladeOhneKundenkonto();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : 'Der Schalter konnte nicht umgelegt werden.');
    } finally {
      setBusy(false);
    }
  }

  function ladeReleaseSeite(d: EdgeUpdates) {
    const seq = neuestesLightRelease(d);
    if (seq == null) return;
    const alt = seitenRef.current.get(seq);
    if (alt && alt.programme.every((p) => p.fertig)) return;
    adminApi.edgeRelease(seq)
      .then((s) => setSeiten((m) => new Map(m).set(seq, s)))
      .catch(() => { /* ohne Release-Seite keine Plattform-Chips - keine Behauptung */ });
  }

  async function load() {
    try {
      const d = await adminApi.edgeUpdates();
      setData(d);
      setFetchedAt(Date.now());
      setTick(Date.now());
      setLoadError(null);
      ladeReleaseSeite(d);
    } catch (e) {
      // Ein Fehlschlag ist keine Datenlage: steht schon eine Seite, bleibt sie
      // mit ihrer ALTEN Bezugszeit stehen - der stille Takt darf den Zustand
      // nie kippen.
      setLoadError(
        e instanceof ApiError ? e.message : 'Die Edge-Updates konnten nicht geladen werden.',
      );
    }
  }

  useEffect(() => {
    void load();
    void ladeOhneKundenkonto();
    return () => { reiheLaufendRef.current = false; };
  }, []);

  // Ein Beobachtungs-Werkzeug, das man von Hand aktualisieren muss, erzeugt
  // genau das „hängt es?"-Gefühl. 30 s still, beim Zurückkehren in den Tab
  // sofort (der Hook pausiert im Hintergrund).
  useFreshnessPoll(() => void load(), LIST_POLL_MS, true);
  // Still, solange keine Reihe läuft: die Karte „Ohne Kundenkonto" teilt sich den Verwaltungs-Takt.
  useFreshnessPoll(() => void ladeOhneKundenkonto(), LIST_POLL_MS, reihe == null);
  // Der zweite, billige Takt lässt NUR die Bezugszeit-Zeile weiterzählen.
  useEffect(() => {
    const t = window.setInterval(() => setTick(Date.now()), 5_000);
    return () => window.clearInterval(t);
  }, []);

  /**
   * Eine Schreib-Handlung samt Neuladen. Gibt zurück, OB sie geklappt hat -
   * die Aufrufer schließen ihren Drawer nur dann. Ein Fehlschlag lässt die
   * Auswahl stehen, statt sie mit dem Grund zusammen wegzuräumen: der
   * Betreiber soll den Satz lesen und es erneut versuchen können.
   */
  async function act(fn: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      // Der Server liefert seinen deutschen Grund mit - er wird gezeigt, nicht
      // durch eine allgemeine Floskel ersetzt.
      setActionError(e instanceof ApiError ? e.message : 'Die Aktion ist fehlgeschlagen.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Eine einzelne Box aus der Karte „Ohne Kundenkonto" aufspielen - derselbe Auftrag wie in ihrer Akte (S1). */
  async function aufspielenOhneKundenkonto(stand: FernlaufStand) {
    if (!stand.neueste) return;
    setActionError(null);
    setBusy(true);
    try {
      await adminApi.geraeteFernlaufAufspielen(stand.edgeRef, stand.neueste);
      await ladeOhneKundenkonto();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : 'Die Aktion ist fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  /** Wartet, bis der letzte Auftrag dieser Box ein Ende hat (nicht mehr `erteilt`/`laeuft`); `null` bei Abbruch. */
  async function wartetAufEnde(edgeRef: string): Promise<FernlaufStand | null> {
    while (reiheLaufendRef.current) {
      let stand: FernlaufStand;
      try {
        stand = await adminApi.geraeteFernlauf(edgeRef);
      } catch {
        return null;
      }
      const f = stand.verlauf[0];
      if (!f || (f.zustand !== 'erteilt' && f.zustand !== 'laeuft')) return stand;
      await warten(LIVE_POLL_MS);
    }
    return null;
  }

  /**
   * „Alle n aufspielen" (§4.1 S2): legt die Aufträge NACHEINANDER an, genau wie der Werkstatt-Dienst ohnehin nur
   * einen Fernlauf zur Zeit fährt - keine zweite Logik, jeder Auftrag ist derselbe wie in der Akte (S1). Ein
   * zurückgenommener Lauf bricht die restlichen Boxen DIESER Reihe ab, mit Hinweis; die Karte zeigt den Fortschritt.
   */
  async function alleAufspielen() {
    const ziel = bereitZumAufspielen(ohneKonto ?? []);
    if (ziel.length === 0 || reiheLaufendRef.current) return;
    reiheLaufendRef.current = true;
    setReiheAktiv(true);
    setActionError(null);
    setReihe({ gesamt: ziel.length, erledigt: 0, aktuellRef: ziel[0].edgeRef, abgebrochen: null });
    for (const box of ziel) {
      if (!reiheLaufendRef.current) break;
      setReihe((r) => (r ? { ...r, aktuellRef: box.edgeRef } : r));
      try {
        await adminApi.geraeteFernlaufAufspielen(box.edgeRef, box.neueste!);
      } catch (e) {
        setReihe((r) => (r ? { ...r, abgebrochen: {
          edgeRef: box.edgeRef, grund: e instanceof ApiError ? e.message : 'Der Auftrag ist fehlgeschlagen.',
        } } : r));
        break;
      }
      const nach = await wartetAufEnde(box.edgeRef);
      setReihe((r) => (r ? { ...r, erledigt: r.erledigt + 1 } : r));
      if (nach?.verlauf[0]?.zustand === 'zurueck') {
        setReihe((r) => (r ? { ...r, abgebrochen: {
          edgeRef: box.edgeRef, grund: 'Der Lauf wurde zurückgenommen.',
        } } : r));
        break;
      }
    }
    reiheLaufendRef.current = false;
    setReiheAktiv(false);
    await ladeOhneKundenkonto();
    // Glattes Ende: die Zeile räumt sich weg - der Hinweis einer Rücknahme bleibt stehen.
    setReihe((r) => (r && r.abgebrochen ? r : null));
  }

  // Alles Abgeleitete rechnet gegen die Bezugszeit der Daten, nie gegen eine
  // laufende Uhr über einem stehenden Schnappschuss.
  const jetzt = useMemo(() => new Date(fetchedAt), [fetchedAt]);
  const ohneKontoJetzt = useMemo(() => new Date(tick), [tick]);
  const karten = useMemo(() => (data ? linienKarten(data, jetzt, seiten) : []), [data, jetzt, seiten]);
  const brauchtDich = useMemo(() => (data ? aufgaben(data, jetzt) : []), [data, jetzt]);
  const lageSatz = useMemo(() => (data ? lage(data, jetzt) : null), [data, jetzt]);
  const journal = useMemo(() => visibleJournal(data?.journal ?? []), [data]);
  const crossover = useMemo(() => crossoverHint((data?.fleet ?? [])
    .filter((r) => crossoverState(r.trust, r.boxArt, r.loader).state !== 'von_hand')), [data]);

  /**
   * Jede Zeile der Liste „Boxen und ihre Version" führt in die Geräteakte
   * der Box (`geraeteAkteRoute`), nie in ein Fenster.
   */
  const oeffneBox = (deviceId: string) => {
    setActionError(null);
    const ref = data?.fleet.find((r) => r.deviceId === deviceId)?.externalRef;
    if (ref && onNavigate) onNavigate(geraeteAkteRoute(ref, 'software', null, 'software'));
  };
  /** Karte „Ohne Kundenkonto" (S2): die Box dort kennt der Admin schon an ihrer edge-Referenz, kein Umweg über eine Geräte-Kennung. */
  const oeffneOhneKonto = (edgeRef: string) => {
    setActionError(null);
    if (onNavigate) onNavigate(geraeteAkteRoute(edgeRef, 'software', null, 'software'));
  };
  // „Fortschritt" und „Älter" führen in die Geräte-Liste, deren Chips „Update läuft"/„Älter" die Boxen filtern; die Liste dieser Seite steht darüber, über den Linien-Karten.
  const fortschritt = (_art?: BoxArt | null) => onNavigate?.({ page: 'geraete-registry', siteId: null, sub: null });
  const zuZiel = (ziel: LageZiel) => {
    if (ziel === 'braucht') zeige('vp-gu-braucht');
    else fortschritt();
  };

  return (
    <div className="vp-edge-updates">
      {tabs}
      <AdminPageHead
        icon="refresh-cw"
        category="primary"
        // N5 (Scheibe S1, Abschnitt 9): EIN Name für die Seite - vorher fünf
        // („Geräte", „Updates", „Geräte & Updates", „Edge-Updates", die Route
        // `edge-updates`). Die Route bleibt (Lesezeichen), der Name ist „Software".
        title="Software"
        actions={
          <div className="vp-row-gap" style={{ alignItems: 'center' }}>
            {/* Die Bezugszeit der gezeigten Daten - ohne sie ist „nichts
                bewegt sich" von „niemand hat nachgesehen" nicht zu trennen. */}
            <span className="vp-muted vp-text-sm" data-testid="freshness">
              {data ? freshnessLabel(fetchedAt, tick) : 'Versionsstände werden geladen …'} · alle 30 s
            </span>
            <Button
              variant="outline"
              size="sm"
              iconLeft={<Icon name="refresh-cw" size={18} />}
              onClick={() => void load()}
            >
              Neu laden
            </Button>
          </div>
        }
      />

      {actionError && !verteilen && <div className="vp-alert vp-alert-warn" role="alert">{actionError}</div>}
      {loadError && data && <div className="vp-alert vp-alert-warn" role="alert">
        Die Aktualisierung ist fehlgeschlagen. Die zuletzt geladenen Versionsstände bleiben sichtbar.
      </div>}

      {loadError && data == null ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : data == null ? (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <TableSkeleton rows={5} cols={6} />
        </Card>
      ) : (
        <div className="vp-gu">
          {lageSatz && <UpdatesLage lage={lageSatz} onZiel={zuZiel} />}

          {/* Je Box eine Zeile mit der Version, die sie meldet; eine Zeile öffnet ihre Akte, Reiter Software. */}
          <SoftwareListe daten={data} jetzt={jetzt}
            onOeffne={(ref) => { setActionError(null); onNavigate?.(geraeteAkteRoute(ref, 'software', null, 'software')); }} />

          {/* Warn-first, unter der Liste: was Aufmerksamkeit braucht, NENNT die
              Box, den Grund und den nächsten Schritt. Ein Hinweis, keine
              Sperre - nichts hält deswegen an. */}
          <BrauchtDich
            aufgaben={brauchtDich}
            busy={busy}
            onBox={oeffneBox}
            onNochmal={(deviceId, releaseSeq) => void act(() => adminApi.setUpdateTarget(deviceId, { releaseSeq }))}
            onZurueckziehen={(ids) => void act(async () => {
              // Nacheinander: ein Fehlschlag hält an und nennt seinen Grund.
              for (const id of ids) await adminApi.revertUpdateTarget(id);
            })}
            onFernwartung={onNavigate ? () => onNavigate(pageRoute('fernwartung')) : undefined}
            onNachruesten={oeffneBox}
          />

          {/* Der ruhige TOFU-Hinweis: zählt nur BELEGT offene Crossover; Stufe 1
              steht schon in „Braucht dich". Ein Gerät, das nichts meldet, wird
              getrennt genannt - aus „unbekannt" lässt sich keine Aufgabe ableiten. */}
          {crossover && <p className="vp-muted vp-text-sm" data-testid="fleet-pointer" style={{ margin: 0 }}>{crossover}</p>}

          <ListenGruppen titel="Weitere Bereiche" testId="sw-gruppen">
            <Gruppe id="linien" titel="Software-Linien" satz="Releases je Linie ansehen und verteilen">
              <LinienKarten
                karten={karten}
                busy={busy || data.fleet.length === 0}
                onVerteilen={(release) => { setActionError(null); setVerteilen({ art: releaseBoxArt(release), releaseSeq: release.releaseSeq }); }}
                onReleases={setReleasesFor}
                onFortschritt={fortschritt}
                onNachruesten={oeffneBox}
                onRelease={(seq) => setReleaseFor(seq)}
                onWeiter={(art, releaseSeq, uebrige) => {
                  setActionError(null);
                  setVerteilen({ art, releaseSeq, nur: uebrige, reihenfolge: 'alle' });
                }}
              />
            </Gruppe>
            {ohneKonto && ohneKonto.length > 0 && (
              <Gruppe id="ohne-konto" titel="Ohne Kundenkonto" satz="Boxen mit Tunnel-Zugang, die noch keinem Kunden gehören" anzahl={ohneKonto.length}>
                <OhneKundenkontoKarte
                  liste={ohneKonto}
                  jetzt={ohneKontoJetzt}
                  nachtlauf={nachtlauf}
                  onNachtlauf={(an) => void nachtlaufSchalten(an)}
                  busy={busy}
                  laeuft={reiheAktiv}
                  reihe={reihe}
                  onBox={oeffneOhneKonto}
                  onAufspielen={(stand) => void aufspielenOhneKundenkonto(stand)}
                  onAlleAufspielen={() => void alleAufspielen()}
                />
              </Gruppe>
            )}
            <Gruppe id="automatik" titel="Automatik beim ersten Verbinden" satz="Ob eine neue Box beim ersten Verbinden von allein aktualisiert">
              <ErstverbindungSchalter onGeaendert={() => void load()} />
            </Gruppe>
            <Gruppe id="verlauf" titel="Verlauf" satz="Was zuletzt mit den Boxen passiert ist" anzahl={journal.length}>
              {journal.length === 0 ? (
                <EmptyState title="Noch nichts passiert" description="" />
              ) : (
                <ul className="vp-plain-list" data-testid="journal">
                  {journal.slice(0, 50).map((e) => (
                    <li key={e.id}>
                      <span className="vp-muted">{fmtWhen(e.at)}</span> ·{' '}
                      <strong>{actorLabel(e.actor)}</strong> · {eventLabel(e.event)}
                      {e.detail ? ` – ${e.detail}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </Gruppe>
          </ListenGruppen>
        </div>
      )}

      {releaseFor != null && data && (
        <ReleaseSeite
          releaseSeq={releaseFor}
          releases={data.releases}
          fleet={data.fleet}
          ladeSeite={(seq) => adminApi.edgeRelease(seq)}
          onClose={() => setReleaseFor(null)}
          onVerteilen={(release) => {
            setReleaseFor(null);
            setActionError(null);
            setVerteilen({ art: releaseBoxArt(release), releaseSeq: release.releaseSeq });
          }}
          onBox={(id) => { setReleaseFor(null); oeffneBox(id); }}
        />
      )}

      {releasesFor && data && (
        <LinienReleases
          art={releasesFor}
          releases={data.releases}
          busy={busy || data.fleet.length === 0}
          onClose={() => setReleasesFor(null)}
          onRelease={(seq) => { setReleasesFor(null); setReleaseFor(seq); }}
          onVerteilen={(release) => {
            setReleasesFor(null);
            setActionError(null);
            setVerteilen({ art: releaseBoxArt(release), releaseSeq: release.releaseSeq });
          }}
        />
      )}

      {verteilen && data && (
        <VerteilDialog
          start={verteilen}
          releases={data.releases}
          fleet={data.fleet}
          boxenDerLinie={karten.find((k) => k.boxArt === verteilen.art)?.gesamt ?? 0}
          ladeEignung={(seq) => adminApi.edgeEignung(seq)}
          busy={busy}
          error={actionError}
          onClose={() => { setVerteilen(null); setActionError(null); }}
          onStart={async (releaseSeq, devices) => {
            if (await act(() => adminApi.createRollout({ releaseSeq, devices }))) setVerteilen(null);
          }}
          onNachruesten={(deviceId) => { setVerteilen(null); oeffneBox(deviceId); }}
        />
      )}
    </div>
  );
}

/**
 * Die Releases EINER Linie, neueste zuerst: je Release ein Knopf, der die
 * Geräte-Auswahl öffnet. Nur ein SIGNIERTES Release ist verteilbar - ohne
 * Manifest-Bytes hat ein Gerät nichts, was es gegen seine eingebackene Wurzel
 * prüfen könnte. Das ist das EINZIGE Tor am Release, nie am Zustand eines Geräts.
 */
function LinienReleases({
  art, releases, busy, onClose, onRelease, onVerteilen,
}: {
  art: BoxArt;
  releases: EdgeUpdatesRelease[];
  busy: boolean;
  onClose: () => void;
  /** Die Release-Seite öffnen (G7). */
  onRelease: (releaseSeq: number) => void;
  onVerteilen: (release: EdgeUpdatesRelease) => void;
}) {
  const liste = releases.filter((r) => releaseBoxArt(r) === art).sort((a, b) => b.releaseSeq - a.releaseSeq);
  return (
    <Modal open breit title={`Releases · ${BOX_ART_LABELS[art]}`} onClose={onClose}>
      {liste.length === 0 ? (
        <EmptyState
          title="Noch kein Release registriert"
          description="Ohne Register ist „veraltet“ keine Aussage. Ein Release trägt sich beim Bau selbst ein (CI signiert und registriert es)."
        />
      ) : (
        // Am Telefon (`vp-zeilen`): Version und Signatur oben, darunter Beschreibung, Commit, „Läuft auf“
        // und „Verteilen ▸“ - vorher Etikett/Wert-Karten, die Beschreibung ragte rechts aus dem Blatt.
        <table className="vp-table responsive vp-zeilen vp-releases-tabelle" data-testid="releases">
          <thead>
            <tr>
              <th>Version</th>
              <th>Commit</th>
              <th>Signatur</th>
              <th>Läuft auf</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {liste.map((r) => {
              const sig = signatureLabel(r);
              return (
                <tr key={r.releaseSeq}>
                  <td data-label="Version" data-zeile="haupt">
                    <button type="button" className="vp-gu-link" onClick={() => onRelease(r.releaseSeq)}>
                      <strong>{r.version}</strong>
                    </button>
                    {r.notes && <div className="vp-muted vp-text-sm">{r.notes}</div>}
                  </td>
                  <td data-label="Commit" data-zeile="neben" className="vp-muted vp-zeilen-etikett">{r.targetCommit ?? '–'}</td>
                  <td data-label="Signatur" data-zeile="marke">
                    <Badge variant={toneVariant(sig.tone)} dot>{sig.label}</Badge>
                  </td>
                  <td data-label="Läuft auf" data-zeile="neben" className="vp-zeilen-etikett">
                    {r.runningOnDevices === 0
                      ? '–'
                      : `${r.runningOnDevices} Gerät${r.runningOnDevices === 1 ? '' : 'e'}`}
                  </td>
                  <td data-zeile="fuss">
                    {r.signed ? (
                      <Button variant="primary" size="sm" disabled={busy} onClick={() => onVerteilen(r)}>
                        Verteilen ▸
                      </Button>
                    ) : (
                      <span className="vp-muted vp-text-sm">Nicht signiert – nicht verteilbar</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
