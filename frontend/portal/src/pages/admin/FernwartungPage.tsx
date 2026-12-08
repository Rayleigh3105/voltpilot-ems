/**
 * Plattform → Geräte → **Fernwartung** (Entscheid E5 des Kapitäns, 07.10.2026).
 *
 * Der Wartungstunnel der Boxen: welche Box welchen Tunnel hat, welche
 * Techniker-Zugänge es gibt, welche Fenster offen sind - und das Protokoll.
 * Das Portal führt den Soll-Zustand; der Tunnel-Dienst auf der Wartungs-VM
 * setzt ihn um und meldet, welche Box verbunden ist und welches Fenster seinen
 * Schlüssel abgeholt hat. Die Seite sagt getrennt, was im Portal steht, wann
 * der Dienst zuletzt abgeholt hat, was er zuletzt gemeldet hat (mit dem Alter
 * der Angabe) und was niemand weiß.
 *
 * Nur Plattform-Admins (O3: der Kunde sieht die Fenster nicht). Alle
 * Ableitungen stehen im reinen `adminFernwartung.ts`.
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Badge } from '../../../designsystem/components/core/Badge';
import { Button } from '../../../designsystem/components/core/Button';
import { Card } from '../../../designsystem/components/core/Card';
import { Icon } from '../../../designsystem/components/core/Icon';
import { ApiError } from '../../api';
import { adminApi } from '../../admin/adminApi';
import {
  abrufLage,
  aktionLabel,
  boxOrt,
  boxAnmeldung,
  boxVerbindung,
  wartungLage,
  fensterTeile,
  fensterTon,
  loeschbar,
  loeschenRueckfrage,
  oeffnenSperre,
  protokollDetail,
  RUECKMELDUNG_TAKT_MS,
  rueckmeldungLage,
  serverLage,
  SSH_STAND_SATZ,
  technikerHandshake,
  ZUSTIMMUNG_SATZ,
  zeitpunkt,
  type FernwartungBox,
  type FernwartungFenster,
  type FernwartungProtokollEintrag,
  type FernwartungTechniker,
  type FernwartungUebersicht,
  type TechnikerHandshake,
} from '../../adminFernwartung';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  FensterDialog,
  LageZeile,
  SchluesselDialog,
  TechnikerDialog,
  TechnikerKonfigAnzeige,
} from '../../components/FernwartungDialoge';
import { BoxAnmeldungBlock, SshSchluesselDialog } from '../../components/FernwartungSsh';
import { EmptyState, ErrorState, TableSkeleton } from '../../components/States';
import { Modal } from '../../../designsystem/components/shell/Modal';
import { fernwartungHash, parseFernwartungBox } from '../../nav';
import { useFreshnessPoll } from '../../useFreshnessPoll';
import { replaceCurrentNavigation } from '../../navigationBlocker';
import { AdminPageHead } from './AdminPageHead';
import './Fernwartung.css';

type Sperrziel =
  | { art: 'box'; box: FernwartungBox }
  | { art: 'techniker'; techniker: FernwartungTechniker };

/** Der Satz zum SSH-Stand in zwei Teilen: was passiert (immer sichtbar) und wann es klappt (aufklappbar). */
const SSH_STAND_TEILUNG = SSH_STAND_SATZ.indexOf('. ') + 1;
const SSH_STAND_KURZ = SSH_STAND_SATZ.slice(0, SSH_STAND_TEILUNG);
const SSH_STAND_REST = SSH_STAND_SATZ.slice(SSH_STAND_TEILUNG).trim();

function gestoert(b: FernwartungBox): boolean {
  return b.status === 'aktiv' && b.wartung?.zustand === 'gestoert';
}

export function FernwartungPage({ tabs }: { tabs?: ReactNode } = {}) {
  const [uebersicht, setUebersicht] = useState<FernwartungUebersicht | null>(null);
  const [boxen, setBoxen] = useState<FernwartungBox[] | null>(null);
  const [techniker, setTechniker] = useState<FernwartungTechniker[] | null>(null);
  const [protokoll, setProtokoll] = useState<FernwartungProtokollEintrag[] | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [aktionsFehler, setAktionsFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [boxFilter, setBoxFilter] = useState<string | null>(() =>
    parseFernwartungBox(window.location.hash),
  );
  const [fensterFuer, setFensterFuer] = useState<FernwartungBox | null>(null);
  const [schluesselOffen, setSchluesselOffen] = useState(false);
  const [technikerOffen, setTechnikerOffen] = useState(false);
  const [konfigFuer, setKonfigFuer] = useState<FernwartungTechniker | null>(null);
  const [sshFuer, setSshFuer] = useState<FernwartungTechniker | null>(null);
  const [sperrziel, setSperrziel] = useState<Sperrziel | null>(null);
  const [loeschziel, setLoeschziel] = useState<FernwartungTechniker | null>(null);
  const [schliessen, setSchliessen] = useState<FernwartungFenster | null>(null);
  const [jetzt, setJetzt] = useState(() => new Date());

  async function laden(filter: string | null = boxFilter) {
    setLadeFehler(null);
    const [u, b, t, p] = await Promise.allSettled([
      adminApi.fernwartung(),
      adminApi.fernwartungBoxen(),
      adminApi.fernwartungTechniker(),
      adminApi.fernwartungProtokoll({ box: filter, limit: 100 }),
    ]);
    if (u.status === 'fulfilled') setUebersicht(u.value);
    if (b.status === 'fulfilled') setBoxen(b.value);
    if (t.status === 'fulfilled') setTechniker(t.value);
    if (p.status === 'fulfilled') setProtokoll(p.value);
    const erster = [u, b, t, p].find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
    if (erster) {
      setLadeFehler(
        erster.reason instanceof ApiError
          ? erster.reason.message
          : 'Die Fernwartung ließ sich nicht laden. Bitte erneut versuchen.',
      );
    }
    setJetzt(new Date());
  }

  useEffect(() => {
    void laden();
    const onHash = () => {
      const f = parseFernwartungBox(window.location.hash);
      setBoxFilter(f);
      void laden(f);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Was der Tunnel-Dienst meldet, ändert sich ohne Zutun im Portal: still nachladen,
  // damit Verbindung, abgeholter Schlüssel und das Alter der Angabe stimmen.
  useFreshnessPoll(() => void laden(), RUECKMELDUNG_TAKT_MS);

  function filtern(ref: string | null) {
    setBoxFilter(ref);
    replaceCurrentNavigation(fernwartungHash(ref));
    void laden(ref);
  }

  async function aktion(was: () => Promise<unknown>, sonst: string) {
    setBusy(true);
    setAktionsFehler(null);
    try {
      await was();
      await laden();
    } catch (e) {
      setAktionsFehler(e instanceof ApiError ? e.message : sonst);
    } finally {
      setBusy(false);
    }
  }

  const sortierteBoxen = useMemo(
    () =>
      boxen
        ? [...boxen].sort((a, b) =>
            a.edgeRef === boxFilter
              ? -1
              : b.edgeRef === boxFilter
                ? 1
                : // Boxen mit gestörtem Wartungszugang zuerst: die Warnung steht oben, nicht irgendwo in der Liste.
                  Number(gestoert(b)) - Number(gestoert(a)) || a.adresse.localeCompare(b.adresse),
          )
        : null,
    [boxen, boxFilter],
  );

  const geladen = uebersicht && sortierteBoxen && techniker;
  const wartung = sortierteBoxen ? wartungLage(sortierteBoxen, jetzt) : null;

  return (
    <div className="vp-admin-page vp-fw">
      {/* Die Reiter stehen auf allen Geräte-Seiten über dem Kopf - sonst springt die Leiste beim Wechsel. */}
      {tabs}
      <AdminPageHead icon="lock" title="Fernwartung" description={ZUSTIMMUNG_SATZ} />

      {ladeFehler && !geladen ? (
        <ErrorState message={ladeFehler} onRetry={() => void laden()} />
      ) : !geladen ? (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <TableSkeleton rows={4} cols={5} />
        </Card>
      ) : (
        <>
          <Card padding="md" radius="lg" className="vp-fw-lagen" data-testid="fw-lagen">
            <LageZeile lage={serverLage(uebersicht.server)} testId="fw-server" />
            <LageZeile lage={abrufLage(uebersicht, jetzt)} testId="fw-dienst" />
            <LageZeile lage={rueckmeldungLage(uebersicht, jetzt)} testId="fw-rueckmeldung" />
            {wartung && <LageZeile lage={wartung} testId="fw-wartung-gestoert" />}
          </Card>
          {ladeFehler && <p className="vp-alert vp-alert-warn">{ladeFehler}</p>}
          {aktionsFehler && <p className="vp-alert vp-alert-err">{aktionsFehler}</p>}

          {/* ── Boxen ─────────────────────────────────────────────── */}
          <section className="vp-fw-sektion" aria-labelledby="fw-sektion-boxen">
            <div className="vp-fw-sektion-kopf">
              <h2 id="fw-sektion-boxen">Boxen mit Tunnel</h2>
              <Button
                variant="outline"
                size="sm"
                iconLeft={<Icon name="plus" size={16} />}
                onClick={() => setSchluesselOffen(true)}
              >
                Tunnel-Schlüssel hinterlegen
              </Button>
            </div>
            {sortierteBoxen.length === 0 ? (
              <Card padding="lg" radius="lg">
                <EmptyState
                  icon="lock"
                  title="Noch keine Box mit Tunnel-Schlüssel"
                  description="Die Box erzeugt ihren Schlüssel selbst (service-tunnel.sh <box> key). Den öffentlichen Teil hier hinterlegen; die Box bekommt dann ihre Tunnel-Adresse."
                />
              </Card>
            ) : (
              <Card style={{ padding: 0, overflow: 'hidden' }}>
                <div className="vp-table-scroll">
                  <table className="vp-table responsive vp-zeilen vp-fw-tabelle-breit" data-testid="fw-boxen">
                    <thead>
                      <tr>
                        <th>Box</th>
                        <th>Tunnel</th>
                        <th>Verbindung</th>
                        <th>Fernwartung</th>
                        <th aria-label="Aktionen" />
                      </tr>
                    </thead>
                    <tbody>
                      {sortierteBoxen.map((b) => {
                        const sperre = oeffnenSperre(b, techniker);
                        const anmeldung = boxAnmeldung(b, techniker, uebersicht, jetzt);
                        const verbindung = boxVerbindung(b, uebersicht, jetzt);
                        const gewaehlt = b.edgeRef === boxFilter ? ' vp-fw-gewaehlt' : '';
                        return (
                          <Fragment key={b.id}>
                          <tr className={`${anmeldung ? 'vp-fw-hat-unterzeile' : ''}${gewaehlt}` || undefined}>
                            <td data-label="Box" data-zeile="haupt">
                              <span className="vp-cell-main">
                                <span className="vp-fw-name">
                                  {b.edgeRef}{' '}
                                  {b.status === 'gesperrt' && <Badge variant="off">gesperrt</Badge>}
                                </span>
                                <span className="vp-cell-sub">{boxOrt(b)}</span>
                              </span>
                            </td>
                            <td data-label="Tunnel" data-zeile="neben" className="vp-zeilen-etikett">
                              <span className="vp-cell-main">
                                <span>{b.adresse}</span>
                                <span className="vp-cell-sub vp-fw-schluessel" title={b.publicKey}>
                                  {b.publicKeyKurz}
                                </span>
                              </span>
                            </td>
                            <td
                              data-label="Verbindung"
                              data-zeile="neben"
                              className="vp-fw-zelle-verbindung"
                              data-testid="fw-verbindung"
                              data-fall={verbindung.fall}
                            >
                              <span className="vp-cell-main">
                                <span>
                                  <Badge variant={verbindung.ton} dot>
                                    {verbindung.titel}
                                  </Badge>
                                </span>
                                <span className="vp-cell-sub vp-fw-umbruch">{verbindung.text}</span>
                              </span>
                            </td>
                            <td data-label="Fernwartung" data-zeile="neben">
                              {b.laufendeFenster.length === 0 ? (
                                <span className="vp-muted">kein Fenster</span>
                              ) : (
                                <ul className="vp-fw-fenster">
                                  {b.laufendeFenster.map((f) => (
                                    <li key={f.id}>
                                      <Badge variant={fensterTon(f.zustand)} dot>
                                        {fensterTeile(f, jetzt).zustand}
                                      </Badge>
                                      <span>{fensterTeile(f, jetzt).text}</span>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => setSchliessen(f)}
                                      >
                                        {f.zustand === 'geplant' ? 'Absagen' : 'Schließen'}
                                      </Button>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </td>
                            <td data-label="Aktionen" data-zeile="fuss">
                              <div className="vp-fw-aktionen vp-fw-aktionen-box">
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={busy || sperre != null}
                                  title={sperre ?? undefined}
                                  onClick={() => setFensterFuer(b)}
                                >
                                  Fenster öffnen
                                </Button>
                                {sperre && <span className="vp-cell-sub vp-fw-sperre">{sperre}</span>}
                                <span className="vp-fw-aktionen-neben">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    b.status === 'gesperrt'
                                      ? void aktion(
                                          () => adminApi.fernwartungBoxEntsperren(b.edgeRef),
                                          'Entsperren fehlgeschlagen.',
                                        )
                                      : setSperrziel({ art: 'box', box: b })
                                  }
                                >
                                  {b.status === 'gesperrt' ? 'Entsperren' : 'Sperren'}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => filtern(b.edgeRef === boxFilter ? null : b.edgeRef)}
                                >
                                  {b.edgeRef === boxFilter ? 'Alle Einträge' : 'Protokoll'}
                                </Button>
                                </span>
                              </div>
                            </td>
                          </tr>
                          {anmeldung && (
                            // Gehört zur Box-Zeile darüber: die Befehle brauchen die ganze Breite.
                            <tr className={`vp-fw-unterzeile${gewaehlt}`}>
                              <td colSpan={5}>
                                <BoxAnmeldungBlock anmeldung={anmeldung} boxRef={b.edgeRef} />
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </section>

          {/* ── Techniker ─────────────────────────────────────────── */}
          <section className="vp-fw-sektion" aria-labelledby="fw-sektion-techniker">
            <div className="vp-fw-sektion-kopf">
              <h2 id="fw-sektion-techniker">Techniker-Zugänge</h2>
              <Button
                variant="outline"
                size="sm"
                iconLeft={<Icon name="plus" size={16} />}
                onClick={() => setTechnikerOffen(true)}
              >
                Zugang anlegen
              </Button>
            </div>
            {/* Der erste Satz sagt, was passiert; die Bedingungen stehen aufklappbar darunter. */}
            <div className="vp-note vp-fw-ssh-stand" data-testid="fw-ssh-stand">
              <p style={{ margin: 0 }}>{SSH_STAND_KURZ}</p>
              <details>
                <summary>Wann eine Box den Schlüssel bekommt</summary>
                <p style={{ margin: '4px 0 0' }}>{SSH_STAND_REST}</p>
              </details>
            </div>
            {techniker.length === 0 ? (
              <Card padding="lg" radius="lg">
                <EmptyState
                  icon="users"
                  title="Noch kein Techniker-Zugang"
                  description="Jedes Techniker-Gerät bekommt einen eigenen Zugang auf dem Wartungsserver. Ohne Zugang lässt sich kein Fenster öffnen."
                />
              </Card>
            ) : (
              <Card style={{ padding: 0, overflow: 'hidden' }}>
                <div className="vp-table-scroll">
                  <table className="vp-table responsive vp-zeilen vp-fw-tabelle-breit" data-testid="fw-techniker">
                    <thead>
                      <tr>
                        <th>Zugang</th>
                        <th>Tunnel</th>
                        <th>SSH-Schlüssel</th>
                        <th>Letzter Handshake</th>
                        <th>Status</th>
                        <th aria-label="Aktionen" />
                      </tr>
                    </thead>
                    <tbody>
                      {[...techniker]
                        .sort((a, b) => a.name.localeCompare(b.name, 'de'))
                        .map((t) => (
                          <tr key={t.id}>
                            <td data-label="Zugang" data-zeile="haupt">
                              <span className="vp-cell-main">
                                <span className="vp-fw-name">{t.name}</span>
                                {t.notiz && <span className="vp-cell-sub">{t.notiz}</span>}
                              </span>
                            </td>
                            <td data-label="Tunnel" data-zeile="neben" className="vp-zeilen-etikett">
                              <span className="vp-cell-main">
                                <span>{t.adresse}</span>
                                <span className="vp-cell-sub vp-fw-schluessel" title={t.publicKey}>
                                  {t.publicKeyKurz}
                                </span>
                              </span>
                            </td>
                            <td data-label="SSH-Schlüssel" data-zeile="neben" className="vp-fw-zelle-ssh vp-zeilen-etikett">
                              {t.sshFingerabdruck ? (
                                <span className="vp-cell-main">
                                  <span className="vp-fw-fingerabdruck">{t.sshFingerabdruck}</span>
                                  {t.sshBits && <span className="vp-cell-sub">RSA {t.sshBits}</span>}
                                </span>
                              ) : (
                                <span className="vp-cell-main">
                                  <span className="vp-muted">keiner</span>
                                  <span className="vp-cell-sub">Fenster öffnen nur den Netzweg</span>
                                </span>
                              )}
                            </td>
                            <HandshakeZelle handshake={technikerHandshake(t, uebersicht, jetzt)} />
                            <td data-label="Status" data-zeile="marke">
                              <Badge variant={t.status === 'aktiv' ? 'ok' : 'off'} dot>
                                {t.status}
                              </Badge>
                            </td>
                            <td data-label="Aktionen" data-zeile="fuss">
                              <div className="vp-fw-aktionen vp-fw-aktionen-raster">
                                <Button variant="ghost" size="sm" onClick={() => setKonfigFuer(t)}>
                                  Konfiguration
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => setSshFuer(t)}>
                                  SSH-Schlüssel
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    t.status === 'gesperrt'
                                      ? void aktion(
                                          () => adminApi.fernwartungTechnikerEntsperren(t.id),
                                          'Entsperren fehlgeschlagen.',
                                        )
                                      : setSperrziel({ art: 'techniker', techniker: t })
                                  }
                                >
                                  {t.status === 'gesperrt' ? 'Entsperren' : 'Sperren'}
                                </Button>
                                {loeschbar(t) && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="vp-btn-danger"
                                    disabled={busy}
                                    onClick={() => setLoeschziel(t)}
                                  >
                                    Löschen
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </section>

          {/* ── Protokoll ─────────────────────────────────────────── */}
          <section className="vp-fw-sektion" aria-labelledby="fw-sektion-protokoll">
            <div className="vp-fw-sektion-kopf">
              <h2 id="fw-sektion-protokoll">
                Protokoll{boxFilter ? ` · ${boxFilter}` : ''}
              </h2>
              {boxFilter && (
                <Button variant="ghost" size="sm" onClick={() => filtern(null)}>
                  Alle Boxen zeigen
                </Button>
              )}
            </div>
            {/* Geschichte statt Zugang - wie „Verlauf" andernorts (EdgeUpdatesPage) zu, mit der
                Anzahl als Beleg (`vp-adminview-mobile-rework`: weniger Scrollen bis zu den
                Zugängen, die diese Seite eigentlich verwaltet). */}
            <details className="vp-fw-protokoll-aufklapp" data-testid="fw-protokoll-aufklapp">
              <summary className="vp-sec-summary">
                {(protokoll ?? []).length} Einträge
              </summary>
              <ProtokollListe eintraege={protokoll ?? []} jetzt={jetzt} />
            </details>
          </section>
        </>
      )}

      <FensterDialog
        box={fensterFuer}
        techniker={techniker ?? []}
        maxMinuten={uebersicht?.maxFensterMinuten ?? 60}
        onClose={() => setFensterFuer(null)}
        onGeoeffnet={() => {
          setFensterFuer(null);
          void laden();
        }}
      />
      <SchluesselDialog
        offen={schluesselOffen}
        onClose={() => setSchluesselOffen(false)}
        onFertig={() => void laden()}
      />
      <TechnikerDialog
        offen={technikerOffen}
        onClose={() => setTechnikerOffen(false)}
        onFertig={() => void laden()}
      />
      {konfigFuer && uebersicht && (
        <Modal open onClose={() => setKonfigFuer(null)} title={`Konfiguration · ${konfigFuer.name}`}>
          <TechnikerKonfigAnzeige techniker={konfigFuer} server={uebersicht.server} />
        </Modal>
      )}
      <SshSchluesselDialog
        techniker={sshFuer}
        onClose={() => setSshFuer(null)}
        onFertig={() => void laden()}
      />
      <ConfirmDialog
        open={sperrziel != null}
        title={
          sperrziel?.art === 'box'
            ? `Box ${sperrziel.box.edgeRef} für die Fernwartung sperren?`
            : `Zugang „${sperrziel?.art === 'techniker' ? sperrziel.techniker.name : ''}“ sperren?`
        }
        intro="Die Sperre gilt, bis sie aufgehoben wird. Die Tunnel-Adresse bleibt reserviert."
        consequences={[
          'Der Tunnel-Dienst entfernt den Zugang beim nächsten Abruf vom Wartungsserver.',
          'Offene und geplante Fenster werden sofort geschlossen und protokolliert.',
          sperrziel?.art === 'box'
            ? 'Der Betrieb der Box hängt nicht am Tunnel und läuft weiter.'
            : 'Ein verlorenes Gerät bleibt damit ohne Weg zu den Boxen.',
        ]}
        confirmLabel="Sperren"
        tone="danger"
        busy={busy}
        onCancel={() => setSperrziel(null)}
        onConfirm={() => {
          const ziel = sperrziel;
          setSperrziel(null);
          if (!ziel) return;
          void aktion(
            () =>
              ziel.art === 'box'
                ? adminApi.fernwartungBoxSperren(ziel.box.edgeRef)
                : adminApi.fernwartungTechnikerSperren(ziel.techniker.id),
            'Sperren fehlgeschlagen.',
          );
        }}
      />
      <ConfirmDialog
        open={loeschziel != null}
        title={loeschziel ? loeschenRueckfrage(loeschziel).titel : ''}
        intro={loeschziel ? loeschenRueckfrage(loeschziel).satz : ''}
        consequences={loeschziel ? loeschenRueckfrage(loeschziel).folgen : []}
        confirmLabel="Endgültig löschen"
        tone="danger"
        busy={busy}
        onCancel={() => setLoeschziel(null)}
        onConfirm={() => {
          const ziel = loeschziel;
          setLoeschziel(null);
          if (!ziel) return;
          void aktion(() => adminApi.fernwartungTechnikerLoeschen(ziel.id), 'Löschen fehlgeschlagen.');
        }}
      />
      <ConfirmDialog
        open={schliessen != null}
        title={schliessen?.zustand === 'geplant' ? 'Geplantes Fenster absagen?' : 'Fenster jetzt schließen?'}
        intro={schliessen ? `${schliessen.edgeRef} · ${schliessen.technikerName} · ${schliessen.grund}` : ''}
        consequences={[
          'Der Tunnel-Dienst schließt den Weg beim nächsten Abruf, auch eine laufende Sitzung.',
          'Das Schließen steht im Protokoll.',
        ]}
        confirmLabel={schliessen?.zustand === 'geplant' ? 'Absagen' : 'Schließen'}
        busy={busy}
        onCancel={() => setSchliessen(null)}
        onConfirm={() => {
          const f = schliessen;
          setSchliessen(null);
          if (!f) return;
          void aktion(() => adminApi.fernwartungFensterSchliessen(f.id), 'Schließen fehlgeschlagen.');
        }}
      />
    </div>
  );
}

export function ProtokollListe({
  eintraege,
  jetzt,
}: {
  eintraege: FernwartungProtokollEintrag[];
  jetzt: Date;
}) {
  if (eintraege.length === 0) {
    return <p className="vp-muted">Noch keine Einträge.</p>;
  }
  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <div className="vp-table-scroll">
        <table className="vp-table responsive" data-testid="fw-protokoll">
          <thead>
            <tr>
              <th>Zeit</th>
              <th>Wer</th>
              <th>Was</th>
              <th>Box · Techniker</th>
              <th>Einzelheiten</th>
            </tr>
          </thead>
          <tbody>
            {eintraege.map((e) => (
              <tr key={e.id}>
                <td data-label="Zeit">{zeitpunkt(e.zeit, jetzt)}</td>
                <td data-label="Wer">{e.akteur}</td>
                <td data-label="Was">{aktionLabel(e.aktion)}</td>
                <td data-label="Box · Techniker">
                  {[e.edgeRef, e.technikerName].filter(Boolean).join(' · ') || '—'}
                </td>
                <td data-label="Einzelheiten">{protokollDetail(e, jetzt) || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/**
 * „Letzter Handshake" eines Techniker-Zugangs: relativ in der Zelle, die genaue
 * Zeit (oder warum es unbekannt ist) beim Darüberfahren.
 */
function HandshakeZelle({ handshake }: { handshake: TechnikerHandshake }) {
  return (
    <td
      data-label="Letzter Handshake"
      data-zeile="neben"
      className="vp-zeilen-etikett"
      data-testid="fw-handshake"
      data-fall={handshake.fall}
      title={handshake.titel}
    >
      <Badge variant={handshake.ton} dot>
        {handshake.text}
      </Badge>
    </td>
  );
}
