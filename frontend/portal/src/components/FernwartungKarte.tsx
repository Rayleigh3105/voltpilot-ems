/**
 * Die Karte „Fernwartung" auf der Box-Seite - NUR in der Plattform-Schicht
 * („Technik & Diagnose › plattform"), nie für den Kunden (O3).
 *
 * Sie zeigt den Tunnel dieser Box, ob sie laut Tunnel-Dienst verbunden ist,
 * laufende Fenster mit dem Stand der Anmeldung und ob der Tunnel-Dienst
 * abholt; sie öffnet und schließt Fenster. Zugänge und das volle Protokoll
 * wohnen auf „Geräte › Fernwartung" (Link); Fenster öffnen und schließen, Befehle und Sperre dieser Box stehen hier.
 */
import { useEffect, useState } from 'react';
import { Badge } from '../../designsystem/components/core/Badge';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { ApiError } from '../api';
import { adminApi } from '../admin/adminApi';
import {
  abrufLage,
  boxAnmeldung,
  boxVerbindung,
  fensterTeile,
  fensterTon,
  oeffnenSperre,
  RUECKMELDUNG_TAKT_MS,
  wartungGestoert,
  type FernwartungBox,
  type FernwartungTechniker,
  type FernwartungUebersicht,
} from '../adminFernwartung';
import { fernwartungHash } from '../nav';
import { ConfirmDialog } from './ConfirmDialog';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { FensterDialog, LageZeile, SchluesselDialog } from './FernwartungDialoge';
import { BoxAnmeldungBlock } from './FernwartungSsh';
import '../pages/admin/Fernwartung.css';

export function FernwartungKarte({ edgeRef, mitSperre = false }: {
  edgeRef: string;
  /** In der Geräteakte: „Tunnel sperren" und „Entsperren" gehören hierher, nicht mehr in die Zeile der Fernwartungs-Liste. */
  mitSperre?: boolean;
}) {
  // `undefined` = lädt, `null` = kein Tunnel-Schlüssel hinterlegt (404).
  const [box, setBox] = useState<FernwartungBox | null | undefined>(undefined);
  const [uebersicht, setUebersicht] = useState<FernwartungUebersicht | null>(null);
  const [techniker, setTechniker] = useState<FernwartungTechniker[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fensterOffen, setFensterOffen] = useState(false);
  const [schluesselOffen, setSchluesselOffen] = useState(false);
  const [sperrFrage, setSperrFrage] = useState(false);
  const [schliessFrage, setSchliessFrage] = useState<{ id: string; geplant: boolean; grund: string } | null>(null);
  const [jetzt, setJetzt] = useState(() => new Date());

  async function laden() {
    setFehler(null);
    const [b, u, t] = await Promise.allSettled([
      adminApi.fernwartungBox(edgeRef),
      adminApi.fernwartung(),
      adminApi.fernwartungTechniker(),
    ]);
    if (b.status === 'fulfilled') setBox(b.value);
    else if (b.reason instanceof ApiError && b.reason.status === 404) setBox(null);
    else setFehler('Die Fernwartung dieser Box ließ sich nicht laden.');
    if (u.status === 'fulfilled') setUebersicht(u.value);
    if (t.status === 'fulfilled') setTechniker(t.value);
    setJetzt(new Date());
  }

  useEffect(() => {
    void laden();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edgeRef]);

  // Still nachladen: Verbindung und abgeholter Schlüssel ändern sich ohne Zutun im Portal.
  useFreshnessPoll(() => void laden(), RUECKMELDUNG_TAKT_MS);

  async function schliessen(id: string) {
    setBusy(true);
    setFehler(null);
    try {
      await adminApi.fernwartungFensterSchliessen(id);
      await laden();
    } catch (e) {
      setFehler(e instanceof ApiError ? e.message : 'Schließen fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  async function sperren(art: 'sperren' | 'entsperren') {
    setBusy(true);
    setFehler(null);
    try {
      await (art === 'sperren' ? adminApi.fernwartungBoxSperren(edgeRef) : adminApi.fernwartungBoxEntsperren(edgeRef));
      await laden();
    } catch (e) {
      setFehler(e instanceof ApiError ? e.message : art === 'sperren' ? 'Sperren fehlgeschlagen.' : 'Entsperren fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  const sperre = box ? oeffnenSperre(box, techniker) : null;
  // Ein Tunnel, durch den die Box nicht fragt, ist nicht „aktiv" in Grün (Tunnel-Gesundheit).
  const gestoert = box ? wartungGestoert(box, jetzt) !== null : false;
  const anmeldung = box ? boxAnmeldung(box, techniker, uebersicht, jetzt) : null;

  return (
    <section className="vp-fw-karte" data-testid="fw-karte" aria-labelledby="fw-karte-titel">
      <h3 id="fw-karte-titel">
        Fernwartung{' '}
        {box && (
          <Badge variant={box.status !== 'aktiv' ? 'off' : gestoert ? 'warn' : 'ok'} dot>
            {box.status !== 'aktiv' ? 'gesperrt' : gestoert ? `Tunnel ${box.adresse} gestört` : `Tunnel ${box.adresse}`}
          </Badge>
        )}
      </h3>
      {box === undefined && !fehler && <p className="vp-muted">Lädt…</p>}
      {box === null && (
        <>
          <p className="vp-muted" style={{ margin: 0 }}>
            Für diese Box ist kein Tunnel-Schlüssel hinterlegt. Ohne ihn hat sie keinen Wartungstunnel.
          </p>
          <div>
            <Button variant="outline" size="sm" onClick={() => setSchluesselOffen(true)}>
              Tunnel-Schlüssel hinterlegen
            </Button>
          </div>
        </>
      )}
      {box && (
        <>
          <LageZeile lage={boxVerbindung(box, uebersicht, jetzt)} testId="fw-karte-verbindung" />
          {box.laufendeFenster.length === 0 ? (
            <p className="vp-muted" style={{ margin: 0 }}>
              Kein Fenster offen - Techniker erreichen die Box nicht.
            </p>
          ) : (
            <ul className="vp-fw-fenster">
              {box.laufendeFenster.map((f) => (
                <li key={f.id}>
                  <Badge variant={fensterTon(f.zustand)} dot>
                    {fensterTeile(f, jetzt).zustand}
                  </Badge>
                  <span>{fensterTeile(f, jetzt).text}</span>
                  <span className="vp-cell-sub">{f.grund}</span>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => setSchliessFrage({ id: f.id, geplant: f.zustand === 'geplant', grund: f.grund })}>
                    {f.zustand === 'geplant' ? 'Absagen' : 'Schließen'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {anmeldung && <BoxAnmeldungBlock anmeldung={anmeldung} boxRef={box.edgeRef} />}
          <div className="vp-fw-aktionen" style={{ justifyContent: 'flex-start' }}>
            <Button
              variant="primary"
              size="sm"
              disabled={busy || sperre != null}
              title={sperre ?? undefined}
              onClick={() => setFensterOffen(true)}
            >
              Fenster öffnen
            </Button>
            {sperre && <span className="vp-cell-sub">{sperre}</span>}
            {mitSperre && (
              <Button variant="ghost" size="sm" disabled={busy}
                onClick={() => (box.status === 'gesperrt' ? void sperren('entsperren') : setSperrFrage(true))}>
                {box.status === 'gesperrt' ? 'Tunnel entsperren' : 'Tunnel sperren'}
              </Button>
            )}
          </div>
        </>
      )}
      {uebersicht && box !== undefined && <LageZeile lage={abrufLage(uebersicht, jetzt)} testId="fw-karte-dienst" />}
      {fehler && <p className="vp-alert vp-alert-err">{fehler}</p>}
      <p style={{ margin: 0 }}>
        <a href={fernwartungHash(null)} className="vp-box-oberflaeche">
          Zugänge aller Techniker <Icon name="chevron-right" size={14} />
        </a>
      </p>

      <FensterDialog
        box={fensterOffen ? (box ?? null) : null}
        techniker={techniker}
        maxMinuten={uebersicht?.maxFensterMinuten ?? 60}
        onClose={() => setFensterOffen(false)}
        onGeoeffnet={() => {
          setFensterOffen(false);
          void laden();
        }}
      />
      <ConfirmDialog
        open={sperrFrage}
        title={`Box ${edgeRef} für die Fernwartung sperren?`}
        intro="Die Sperre gilt, bis sie aufgehoben wird. Die Tunnel-Adresse bleibt reserviert."
        consequences={[
          'Der Tunnel-Dienst entfernt den Zugang beim nächsten Abruf vom Wartungsserver.',
          'Offene und geplante Fenster werden sofort geschlossen und protokolliert.',
          'Der Betrieb der Box hängt nicht am Tunnel und läuft weiter.',
        ]}
        confirmLabel="Sperren"
        tone="danger"
        busy={busy}
        onCancel={() => setSperrFrage(false)}
        onConfirm={() => { setSperrFrage(false); void sperren('sperren'); }}
      />
      <ConfirmDialog
        open={schliessFrage != null}
        title={schliessFrage?.geplant ? 'Geplantes Fenster absagen?' : 'Fenster jetzt schließen?'}
        intro={schliessFrage ? `${edgeRef} · ${schliessFrage.grund}` : ''}
        consequences={[
          'Der Tunnel-Dienst schließt den Weg beim nächsten Abruf, auch eine laufende Sitzung.',
          'Das Schließen steht im Protokoll.',
        ]}
        confirmLabel={schliessFrage?.geplant ? 'Absagen' : 'Schließen'}
        busy={busy}
        onCancel={() => setSchliessFrage(null)}
        onConfirm={() => { const f = schliessFrage; setSchliessFrage(null); if (f) void schliessen(f.id); }}
      />
      <SchluesselDialog
        offen={schluesselOffen}
        vorbelegt={edgeRef}
        onClose={() => setSchluesselOffen(false)}
        onFertig={() => void laden()}
      />
    </section>
  );
}
