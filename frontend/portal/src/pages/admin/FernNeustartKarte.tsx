import { useEffect, useState } from 'react';
import { Badge } from '../../../designsystem/components/core/Badge';
import { Button } from '../../../designsystem/components/core/Button';
import { Icon } from '../../../designsystem/components/core/Icon';
import { ApiError } from '../../api';
import { adminApi } from '../../admin/adminApi';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useFreshnessPoll } from '../../useFreshnessPoll';
import {
  GRUND, STUFE, ZUSTAND, boxBezeichnung, offen, sperrSatz,
  type FernNeustartStand, type FernNeustartStufe,
} from '../../fernNeustart';
import './Fernwartung.css';

/** Solange ein Auftrag offen ist, fragt die Karte so oft nach (die Quittung kommt ohne Zutun). */
const NACHFRAGE_MS = 5000;

/**
 * Fern-Neustart in der Geräteakte (Reiter „Verbindung"), nur für Plattform-Admins - die Akte selbst ist nur
 * ihnen offen, und die Route prüft die Rolle noch einmal (mqtt-fern-neustart.md §5). Drei feste Stufen, jede erst
 * nach einem Dialog, der Box und Stufe nennt und die Folgen aufzählt; darunter die letzten Aufträge mit dem, was
 * die Box quittiert hat.
 */
export function FernNeustartKarte({ boxRef }: { boxRef: string }) {
  const [stand, setStand] = useState<FernNeustartStand | null | undefined>(undefined);
  const [fehler, setFehler] = useState<string | null>(null);
  const [frage, setFrage] = useState<FernNeustartStufe | null>(null);
  const [busy, setBusy] = useState(false);

  async function laden() {
    try {
      setStand(await adminApi.geraeteFernNeustart(boxRef));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setStand(null);
      else setFehler('Der Fern-Neustart dieser Box ließ sich nicht laden.');
    }
  }

  useEffect(() => {
    setStand(undefined);
    setFehler(null);
    void laden();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxRef]);

  useFreshnessPoll(() => void laden(), NACHFRAGE_MS, !!stand && offen(stand.verlauf));

  async function ausloesen() {
    if (!frage) return;
    setBusy(true);
    setFehler(null);
    try {
      await adminApi.geraeteFernNeustartAusloesen(boxRef, frage);
      setFrage(null);
    } catch (e) {
      setFrage(null);
      setFehler(e instanceof ApiError ? e.message : 'Der Auftrag ging nicht hinaus.');
    } finally {
      setBusy(false);
      await laden();
    }
  }

  if (stand === undefined && !fehler) return null;
  if (stand === null) return null; // nie verbundene Box: nichts neu zu starten

  // Ein gemeinsamer Grund (offline, läuft schon, kann es nicht) steht einmal da, nicht unter jedem Knopf.
  const gemeinsam = stand && stand.stufen.every((s) => !s.moeglich && s.code === stand.stufen[0]?.code)
    ? sperrSatz(stand.stufen[0]) : null;

  return (
    <section className="vp-fw-sektion" data-testid="akte-fern-neustart" aria-labelledby="akte-fern-neustart-titel">
      <div className="vp-fw-sektion-kopf">
        <h2 id="akte-fern-neustart-titel"><Icon name="refresh-cw" size={18} /> Fern-Neustart</h2>
      </div>
      <p className="vp-muted">
        Über die Cloud-Verbindung der Box, nur diese drei Stufen - kein freier Befehl. Die Box quittiert Empfang
        und Ausführung.
      </p>
      {fehler && <p className="vp-alert vp-alert-err" role="alert">{fehler}</p>}
      {stand && (
        <>
          {gemeinsam && <p data-testid="fern-neustart-grund">{gemeinsam}</p>}
          <div className="vp-fn-stufen">
            {stand.stufen.map((s) => {
              const satz = gemeinsam ? null : sperrSatz(s);
              return (
                <div key={s.stufe} className="vp-fn-stufe">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!s.moeglich || busy}
                    onClick={() => setFrage(s.stufe)}
                    data-testid={`fern-neustart-${s.stufe}`}
                  >
                    {STUFE[s.stufe].knopf}
                  </Button>
                  {satz && <span className="vp-cell-sub">{satz}</span>}
                </div>
              );
            })}
          </div>
          {stand.verlauf.length > 0 && (
            <ul className="vp-fw-fenster vp-fn-verlauf" aria-label="Letzte Neustarts" data-testid="fern-neustart-verlauf">
              {stand.verlauf.slice(0, 5).map((a) => (
                <li key={a.id}>
                  <span className="vp-cell-sub">
                    {new Date(a.ausgeloestAm).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
                  </span>
                  <span>{STUFE[a.stufe].titel}</span>
                  <Badge variant={ZUSTAND[a.zustand].badge} dot>{ZUSTAND[a.zustand].text}</Badge>
                  {a.grund && <span className="vp-cell-sub">{GRUND[a.grund] ?? a.grund}</span>}
                  {a.akteurName && <span className="vp-cell-sub">von {a.akteurName}</span>}
                </li>
              ))}
            </ul>
          )}
          <ConfirmDialog
            open={frage !== null}
            title={frage ? `${STUFE[frage].titel}?` : ''}
            intro={frage ? `Box ${boxBezeichnung(stand)} - ${STUFE[frage].titel}.` : ''}
            consequences={frage ? STUFE[frage].folgen : []}
            confirmLabel={frage ? STUFE[frage].bestaetigen : ''}
            tone={frage === 'box' ? 'danger' : 'neutral'}
            busy={busy}
            onConfirm={() => void ausloesen()}
            onCancel={() => setFrage(null)}
          />
        </>
      )}
    </section>
  );
}
