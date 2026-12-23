import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../../../designsystem/components/core/Badge';
import { Button } from '../../../designsystem/components/core/Button';
import { Card } from '../../../designsystem/components/core/Card';
import { Modal } from '../../../designsystem/components/shell/Modal';
import { ApiError } from '../../api';
import { adminApi, type UmstellungKunde, type UmstellungUebersicht } from '../../admin/adminApi';
import { basisName, modulName, nachReihe } from '../../modulTexte';
import { modul as katalogModul } from '../../modulKatalog';
import { ohneBuchungText } from '../../umstellungTexte';

function tag(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
}

/** Warum ein Modul nicht zu buchen ist: fehlt nur ein anderes, sagt der Satz, welches zuerst. */
function nichtBuchbarText(id: string, basis: string | null, gebucht: readonly string[]): string {
  const m = katalogModul(id);
  if (m && m.fertig && basis !== null && (m.fuer as string[]).includes(basis)) {
    const fehlt = m.braucht.filter((b) => !gebucht.includes(b));
    if (fehlt.length > 0) return `buchbar nach ${fehlt.map(modulName).join(', ')}`;
  }
  return 'für diese Basis nicht buchbar';
}

/** Die Module, die ein Kunde heute nutzt: die Namen in der Reihenfolge der Verwaltung, ohne Dopplung. */
function nutztText(k: UmstellungKunde): string {
  if (k.nutzung.length === 0) return 'nur Basis';
  return nachReihe([...new Set(k.nutzung.map((n) => n.modul))]).map(modulName).join(', ');
}

function ohneText(k: UmstellungKunde): string {
  if (k.ohneBuchung.length === 0) return 'ändert sich nichts';
  return k.ohneBuchung.map(ohneBuchungText).join(', ');
}

function fehlerText(e: unknown): string {
  if (e instanceof ApiError && e.status === 409) {
    return 'Das geht gerade nicht: Der Stand hat sich geändert. Die Karte ist neu geladen.';
  }
  return 'Das ließ sich nicht speichern. Bitte versuch es erneut.';
}

function StandAnzeige({ k, onEntscheiden }: { k: UmstellungKunde; onEntscheiden: () => void }) {
  if (k.stand === 'gebucht') return <Badge variant="ok">gebucht</Badge>;
  if (k.stand === 'basis-genuegt') return <Badge variant="ok">Basis genügt</Badge>;
  return (
    <Button variant="primary" size="sm" onClick={onEntscheiden} aria-label={`Entscheiden: ${k.name}`}>
      Entscheiden
    </Button>
  );
}

/**
 * Die Karte „Umstellung auf Pakete“ der Seite Benutzer: jeder heutige Kunde mit Basis, dem, was er nutzt, dem, was
 * ohne Buchung aufhört, und seinem Stand. „Umstellung starten“ gilt erst, wenn jeder entschieden ist; vorher ändert
 * sich für niemanden etwas. Nach dem Start lässt sich der Schritt zurücknehmen.
 */
export function UmstellungKarte() {
  const [daten, setDaten] = useState<UmstellungUebersicht | null | 'fehler'>(null);
  const [entscheiden, setEntscheiden] = useState<string | null>(null);
  const [startFrage, setStartFrage] = useState(false);
  const [zurueckFrage, setZurueckFrage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const laden = useCallback(async () => {
    try {
      setDaten(await adminApi.modulUmstellung());
    } catch {
      setDaten((alt) => alt ?? 'fehler');
    }
  }, []);

  useEffect(() => { void laden(); }, [laden]);

  async function aktion(lauf: () => Promise<UmstellungUebersicht>, danach: () => void) {
    if (busy) return;
    setBusy(true);
    setFehler(null);
    try {
      setDaten(await lauf());
      danach();
    } catch (e) {
      setFehler(fehlerText(e));
      if (e instanceof ApiError && e.status === 409) await laden();
    } finally {
      setBusy(false);
    }
  }

  if (daten === null) {
    return <Card padding="lg" radius="lg" className="vp-umstellung"><p className="vp-note" style={{ margin: 0 }}>Umstellung wird geladen …</p></Card>;
  }
  if (daten === 'fehler') {
    return (
      <Card padding="lg" radius="lg" className="vp-umstellung">
        <div className="vp-alert vp-alert-err" role="alert">Die Umstellung ließ sich gerade nicht laden.</div>
        <Button variant="ghost" size="sm" onClick={() => void laden()}>Erneut laden</Button>
      </Card>
    );
  }

  const gewaehlt = daten.kunden.find((k) => k.tenantId === entscheiden) ?? null;
  const endende = daten.kunden.filter((k) => k.ohneBuchung.length > 0);
  // Die Umgebung kann die Durchsetzung schon erzwingen: dann gilt sie, auch wenn der Start im Portal noch nicht lief.
  const gilt = daten.durchsetzung || daten.umgebung;
  const untertitel = daten.durchsetzung
    ? `Läuft${daten.gestartetAm ? ` seit ${tag(daten.gestartetAm)}` : ''}. Es gilt, was gebucht ist.`
    : daten.umgebung
      ? 'Es gilt schon, was gebucht ist: Die Umgebung erzwingt die Pakete.'
      : `${daten.entschieden} von ${daten.gesamt} Kunden entschieden. Bis zum Start ändert sich für niemanden etwas.`;

  return (
    <Card padding="lg" radius="lg" className="vp-umstellung">
      <div className="vp-umstellung-kopf">
        <div className="vp-umstellung-titel">
          <h2 className="vp-card-title">Umstellung auf Pakete</h2>
          <p className="vp-note" style={{ margin: 0 }}>{untertitel}</p>
        </div>
        {daten.durchsetzung ? (
          <Button variant="outline" size="sm" onClick={() => setZurueckFrage(true)} disabled={daten.umgebung}>
            Zurücknehmen
          </Button>
        ) : (
          <Button variant="primary" size="sm" onClick={() => setStartFrage(true)} disabled={!daten.startbar}>
            Umstellung starten
          </Button>
        )}
      </div>
      {gilt && daten.umgebung && (
        <p className="vp-note">Die Umgebung schaltet die Umstellung fest ein. Zurücknehmen geht nur dort.</p>
      )}
      {!gilt && daten.startSperre && <p className="vp-note">{daten.startSperre}</p>}
      {!daten.durchsetzung && daten.boxenNeuSenden && (
        <p className="vp-note">Zurückgenommen{daten.zurueckgenommenAm ? ` am ${tag(daten.zurueckgenommenAm)}` : ''}. Die Boxen bekommen ihren alten Stand in wenigen Minuten wieder.</p>
      )}
      {fehler && <div className="vp-alert vp-alert-err" role="alert">{fehler}</div>}

      {daten.kunden.length === 0 ? (
        <p className="vp-note">Es gibt keine Kunden.</p>
      ) : (
        <div className="vp-umstellung-liste" role="table" aria-label="Kunden der Umstellung">
          <div className="vp-umstellung-zeile is-kopf" role="row">
            <span role="columnheader">Kunde</span>
            <span role="columnheader">Nutzt heute</span>
            <span role="columnheader">Ohne Buchung</span>
            <span role="columnheader">Stand</span>
          </div>
          {daten.kunden.map((k) => (
            <div key={k.tenantId} className="vp-umstellung-zeile" role="row">
              <span role="cell" className="vp-umstellung-kunde">
                <strong>{k.name}</strong>
                <Badge variant="tint">{basisName(k.basis).replace(/^Basis /, '')}</Badge>
              </span>
              <span role="cell" data-label="Nutzt heute">{nutztText(k)}</span>
              <span role="cell" data-label="Ohne Buchung">{ohneText(k)}</span>
              <span role="cell" className="vp-umstellung-stand">
                <StandAnzeige k={k} onEntscheiden={() => { setFehler(null); setEntscheiden(k.tenantId); }} />
              </span>
            </div>
          ))}
        </div>
      )}

      {gewaehlt && (
        <Modal open onClose={() => setEntscheiden(null)} title={`Entscheiden: ${gewaehlt.name}`} blatt>
          <p className="vp-note" style={{ marginTop: 0 }}>
            Ohne Buchung endet: {ohneText(gewaehlt)}. Buche, was der Kunde behalten soll, oder lass es bei der Basis.
          </p>
          <ul className="vp-modul-liste">
            {nachReihe([...new Set(gewaehlt.nutzung.filter((n) => gewaehlt.ohneBuchung.includes(n.kennung)).map((n) => n.modul))]).map((id) => (
              <li key={id} className="vp-modul-zeile">
                <span className="vp-modul-text"><strong>{modulName(id)}</strong></span>
                <span className="vp-modul-rechts">
                  {gewaehlt.buchbar.includes(id) ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy}
                      aria-label={`${modulName(id)} buchen`}
                      onClick={() => void aktion(async () => { await adminApi.modulBuchen(gewaehlt.tenantId, id); return adminApi.modulUmstellung(); }, () => undefined)}
                    >
                      Buchen
                    </Button>
                  ) : (
                    <span className="vp-note">{nichtBuchbarText(id, gewaehlt.basis, gewaehlt.gebuchteModule)}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {fehler && <div className="vp-alert vp-alert-err" role="alert">{fehler}</div>}
          <div className="vp-modul-dialog-fuss">
            <Button variant="ghost" size="sm" onClick={() => setEntscheiden(null)} disabled={busy}>Schließen</Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => void aktion(() => adminApi.umstellungBasisGenuegt(gewaehlt.tenantId), () => setEntscheiden(null))}
            >
              Basis genügt, ohne Buchung
            </Button>
          </div>
        </Modal>
      )}

      {startFrage && (
        <Modal open onClose={() => setStartFrage(false)} title="Umstellung starten?" blatt>
          <p className="vp-note" style={{ marginTop: 0 }}>
            Ab dann gilt für jeden Kunden nur, was gebucht ist. Das hört ohne Buchung auf:
          </p>
          {endende.length === 0 ? (
            <p>Bei keinem Kunden endet etwas.</p>
          ) : (
            <ul className="vp-umstellung-ende">
              {endende.map((k) => (
                <li key={k.tenantId}><strong>{k.name}</strong>: {ohneText(k)}</li>
              ))}
            </ul>
          )}
          <p className="vp-note">Du kannst die Umstellung danach zurücknehmen.</p>
          {fehler && <div className="vp-alert vp-alert-err" role="alert">{fehler}</div>}
          <div className="vp-modul-dialog-fuss">
            <Button variant="ghost" size="sm" onClick={() => setStartFrage(false)} disabled={busy}>Abbrechen</Button>
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void aktion(() => adminApi.umstellungStarten(), () => setStartFrage(false))}>
              {busy ? 'Wird gestartet…' : 'Umstellung starten'}
            </Button>
          </div>
        </Modal>
      )}

      {zurueckFrage && (
        <Modal open onClose={() => setZurueckFrage(false)} title="Umstellung zurücknehmen?" blatt>
          <p className="vp-note" style={{ marginTop: 0 }}>
            Danach gilt wieder der alte Stand. Die Boxen bekommen ihn innerhalb weniger Minuten neu.
          </p>
          {fehler && <div className="vp-alert vp-alert-err" role="alert">{fehler}</div>}
          <div className="vp-modul-dialog-fuss">
            <Button variant="ghost" size="sm" onClick={() => setZurueckFrage(false)} disabled={busy}>Abbrechen</Button>
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void aktion(() => adminApi.umstellungZuruecknehmen(), () => setZurueckFrage(false))}>
              {busy ? 'Wird zurückgenommen…' : 'Zurücknehmen'}
            </Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}
