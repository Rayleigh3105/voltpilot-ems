/**
 * Die Techniker-Zugänge als Liste im Stil der Geräteliste. Eine Zeile öffnet den Zugang in einem Fenster mit seinen
 * Handlungen (Konfiguration, SSH-Schlüssel, Sperren, Löschen); die Dialoge dazu gehören der Seite.
 */
import { useState } from 'react';
import { Button } from '../../../designsystem/components/core/Button';
import { Modal } from '../../../designsystem/components/shell/Modal';
import {
  loeschbar,
  technikerHandshake,
  type FernwartungTechniker,
  type FernwartungUebersicht,
  type TechnikerHandshake,
} from '../../adminFernwartung';
import { ListenRahmen, ListenTabelle, ListenZeile } from '../../components/ListenBausteine';
import './GeraeteListe.css';

export function FernwartungTechnikerListe({ techniker, uebersicht, jetzt, busy, onKonfig, onSsh, onSperren, onEntsperren, onLoeschen }: {
  techniker: readonly FernwartungTechniker[];
  uebersicht: FernwartungUebersicht;
  jetzt: Date;
  busy: boolean;
  onKonfig: (t: FernwartungTechniker) => void;
  onSsh: (t: FernwartungTechniker) => void;
  onSperren: (t: FernwartungTechniker) => void;
  onEntsperren: (t: FernwartungTechniker) => void;
  onLoeschen: (t: FernwartungTechniker) => void;
}) {
  // Die Id, nicht der Zugang selbst: nach einem Neuladen zeigt das Fenster den frischen Stand oder schließt, wenn der Zugang weg ist.
  const [offenId, setOffenId] = useState<string | null>(null);
  const offen = techniker.find((t) => t.id === offenId) ?? null;
  const dann = (f: (t: FernwartungTechniker) => void) => () => { if (offen) { setOffenId(null); f(offen); } };
  const sortiert = [...techniker].sort((a, b) => a.name.localeCompare(b.name, 'de'));

  return (
    <>
      {/* Ohne den Rahmen greifen die Breitenregeln der Listen nicht: am Desktop stünde die Tabelle in der Telefonform. */}
      <ListenRahmen>
        <ListenTabelle kopf={['Zugang', 'Name', 'Tunnel', 'SSH-Schlüssel', 'Letzter Handshake']}
          spalten="130px minmax(0,1.4fr) minmax(0,1.2fr) minmax(0,1.4fr) minmax(0,1fr)" testId="fw-techniker">
          {sortiert.map((t) => {
            const h = technikerHandshake(t, uebersicht, jetzt);
            return (
              <ListenZeile key={t.id} onOpen={() => setOffenId(t.id)} ariaLabel={`Zugang ${t.name} öffnen`}
                status={{ ton: t.status === 'aktiv' ? 'online' : 'neutral', wort: t.status }}
                haupt={{ titel: t.name, sub: t.notiz }}
                zweite={{ titel: t.adresse, sub: t.publicKeyKurz }}
                dritte={t.sshFingerabdruck
                  ? { titel: t.sshFingerabdruck, sub: t.sshBits ? `RSA ${t.sshBits}` : undefined }
                  : { titel: 'keiner', sub: 'Fenster öffnen nur den Netzweg' }}
                vierte={{ titel: h.text, hinweis: h.titel,
                  sub: h.fall === 'noch_nie' ? 'Schlüssel prüfen' : undefined,
                  warnt: h.fall === 'noch_nie' }}
                daten={{ 'data-zugang': t.id, 'data-fall': h.fall }} />
            );
          })}
        </ListenTabelle>
      </ListenRahmen>
      {offen && (
        <Modal open onClose={() => setOffenId(null)} title={`Zugang · ${offen.name}`}>
          <div className="vp-fw-zugang" data-testid="fw-zugang">
            <p style={{ margin: '0 0 12px' }}>{offen.adresse} · {offen.status}{offen.notiz ? ` · ${offen.notiz}` : ''}</p>
            <ZugangHandshake handshake={technikerHandshake(offen, uebersicht, jetzt)} />
            {/* In der Zeile kürzt die Spalte den Fingerabdruck am Telefon; hier steht er ganz. */}
            {offen.sshFingerabdruck && (
              <p className="vp-fw-fingerabdruck" style={{ margin: '0 0 12px', overflowWrap: 'anywhere' }}>{offen.sshFingerabdruck}{offen.sshBits ? ` (RSA ${offen.sshBits})` : ''}</p>
            )}
            <div className="vp-fw-aktionen vp-fw-aktionen-raster">
              <Button variant="outline" size="sm" onClick={dann(onKonfig)}>Konfiguration</Button>
              <Button variant="outline" size="sm" onClick={dann(onSsh)}>SSH-Schlüssel</Button>
              <Button variant="outline" size="sm" disabled={busy}
                onClick={offen.status === 'gesperrt' ? dann(onEntsperren) : dann(onSperren)}>
                {offen.status === 'gesperrt' ? 'Entsperren' : 'Sperren'}
              </Button>
              {loeschbar(offen) && (
                <Button variant="outline" size="sm" className="vp-btn-danger" disabled={busy} onClick={dann(onLoeschen)}>Löschen</Button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Der Titel des gemeldeten Falls beginnt schon mit „Letzter Handshake: "; die anderen Fälle erklären nur, warum der Wert fehlt. */
function ZugangHandshake({ handshake }: { handshake: TechnikerHandshake }) {
  return (
    <p data-testid="fw-zugang-handshake" data-fall={handshake.fall} style={{ margin: '0 0 12px' }}>
      {handshake.fall === 'gemeldet' ? handshake.titel : `Letzter Handshake: ${handshake.text}. ${handshake.titel}`}
    </p>
  );
}
