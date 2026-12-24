import { useEffect, useState } from 'react';
import { api } from '../apiVoll';
import {
  geraetMeldetSicht,
  herstellerZeile,
  meldungTitel,
  nichtZugeordnet,
  zeitraumText,
  type GeraetMeldetAntwort,
  type GeraetMeldetSicht,
  type GeraetMeldungZeile,
  type MotorAnsicht,
} from '../geraetMeldet';
import './GeraetMeldet.css';

/**
 * Lädt „Das Gerät meldet“ für die Komponenten einer Geräteseite. `undefined` solange geladen wird, `null`, wenn die
 * Box keines der Wörter liest (dann steht auf der Seite keine Karte) - ein Fehler beim Laden zeigt ebenfalls keine
 * Karte, nie ein „in Ordnung“.
 */
export function useGeraetMeldet(deviceId: string | null | undefined, entityIds: readonly string[], jetzt?: Date, motor?: MotorAnsicht):
  GeraetMeldetSicht | null | undefined {
  const [sicht, setSicht] = useState<GeraetMeldetSicht | null | undefined>(undefined);
  // Haupt- und PV-Aspekt eines Hybrid-Wechselrichters teilen eine entityId: eine Abfrage je Komponente, nicht je Aspekt.
  const schluessel = [...new Set(entityIds)].join(',');
  const motorEinheit = motor?.einheit ?? null;
  useEffect(() => {
    let aktiv = true;
    setSicht(undefined);
    if (!deviceId || !schluessel) {
      setSicht(null);
      return () => undefined;
    }
    void Promise.all(
      schluessel.split(',').map((id) => api.geraetMeldet(deviceId, id).catch(() => null)),
    ).then((antworten) => {
      if (!aktiv) return;
      const ok = antworten.filter((a): a is GeraetMeldetAntwort => a !== null);
      setSicht(ok.length === 0 ? null : geraetMeldetSicht(ok, jetzt ?? new Date(), motorEinheit == null ? undefined : { einheit: motorEinheit }));
    });
    return () => {
      aktiv = false;
    };
  }, [deviceId, schluessel, jetzt, motorEinheit]);
  return sicht;
}

function Meldung({ zeile }: { zeile: GeraetMeldungZeile }) {
  return (
    <li className={`vp-gm-meldung is-${zeile.lage}`}>
      <p className="vp-gm-zeit">{zeitraumText(zeile)}</p>
      <h3 className="vp-gm-titel">{meldungTitel(zeile)}</h3>
      {zeile.ursache && <p className="vp-gm-text">{zeile.ursache}</p>}
      {zeile.schritt && <p className="vp-gm-text">{zeile.schritt}</p>}
      {nichtZugeordnet(zeile) && (
        <p className="vp-gm-text">Das Biogas-Bild nennt gerade nicht, zu welchem Motor die Meldung gehört. Sie steht darum an jedem Motor.</p>
      )}
      <p className="vp-gm-hersteller">{herstellerZeile(zeile)}</p>
    </li>
  );
}

/** Der Inhalt der Karte „Das Gerät meldet“; den Titel trägt der Rahmen. */
export function GeraetMeldetInhalt({ sicht }: { sicht: GeraetMeldetSicht }) {
  const letzte = sicht.verlauf.slice(0, 3);
  const mehr = sicht.verlauf.slice(3);
  return (
    <div className="vp-gm" data-testid="geraet-meldet">
      <p className={`vp-gm-status is-${sicht.ton}`}>
        <span className="vp-gm-punkt" aria-hidden="true" />
        {sicht.status}
      </p>
      <p className="vp-gm-text">{sicht.satz}</p>
      {sicht.aktuell.length > 0 && (
        <ul className="vp-gm-liste" aria-label="Das Gerät meldet jetzt">
          {sicht.aktuell.map((z) => (
            <Meldung key={`${z.entityId}:${z.wort}:${z.code}:${z.von}`} zeile={z} />
          ))}
        </ul>
      )}
      {letzte.length > 0 && (
        <>
          <h3 className="vp-gm-unter">Zuletzt gemeldet</h3>
          <ul className="vp-gm-liste" aria-label="Zuletzt gemeldet">
            {letzte.map((z) => (
              <Meldung key={`${z.entityId}:${z.wort}:${z.code}:${z.von}`} zeile={z} />
            ))}
          </ul>
          {mehr.length > 0 && (
            <details className="vp-gm-mehr">
              <summary>{`${mehr.length} ältere Meldungen`}</summary>
              <ul className="vp-gm-liste">
                {mehr.map((z) => (
                  <Meldung key={`${z.entityId}:${z.wort}:${z.code}:${z.von}`} zeile={z} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
