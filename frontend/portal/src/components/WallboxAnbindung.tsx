/**
 * Die Seite einer Wallbox, die nicht verbunden ist (VOE-261): die Ursache in einem Satz, die anklopfende
 * Kennung mit „Ja, übernehmen“, und der Block „Anbindung" mit Adresse zum Kopieren, Kennung und letztem Kontakt.
 * Er ersetzt die allgemeine Prüfliste - die Ursachen stammen aus `wallboxAnbindung` (`ladepunkte.ts`).
 */
import { useState } from 'react';
import { ApiError, type Device } from '../api';
import { api } from '../apiVoll';
import { endpunkt } from '../ladesaeuleAnbinden';
import { wallboxAnbindung, zeitpunktKurz, type ChargePoint, type SiteCharging } from '../ladepunkte';
import { Recht } from './Recht';
import { AdresseKopieren, boxSchweigt } from '../steuerung/WallboxZustand';
import '../steuerung/WallboxZustand.css';

export function WallboxAnbindung({
  siteId, charger, charging, box, now, onGeaendert,
}: {
  siteId: string;
  charger: ChargePoint;
  charging: SiteCharging | null;
  box: Device | null;
  now: number;
  onGeaendert: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const boxOffline = boxSchweigt(box, now);
  const a = wallboxAnbindung(charger, boxOffline, now);
  const adresse = endpunkt(box ?? undefined, charging, charger.chargePointId);
  const kontakt = a.seit ? zeitpunktKurz(a.seit, now) : null;
  const anAlterBox = charger.lastContactDeviceId != null && charger.lastContactDeviceId !== charger.deviceId;
  const uebernehmen = async (kennung: string) => {
    setBusy(kennung);
    setFehler(null);
    try {
      await api.takeOverChargePoint(siteId, charger.chargePointId, kennung);
      onGeaendert();
    } catch (e) {
      setFehler(e instanceof ApiError || e instanceof Error ? e.message || 'Die Kennung konnte nicht übernommen werden.' : 'Die Kennung konnte nicht übernommen werden.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="wz-flaeche" data-testid="wallbox-anbindung">
      <p className="wg-satz">
        {a.satz}
        <small>Was sie seitdem tut, weiß VoltPilot nicht. Oben steht nur der zuletzt bekannte Zustand.</small>
      </p>
      {(charger.rejected ?? []).map((k) => (
        <div className="wg-klopf" role="status" key={k.id}>
          <b>{k.id}</b>
          <small>
            Unter dieser Kennung meldet sich seit {zeitpunktKurz(k.firstSeen, now)} eine Wallbox ({k.attempts} {k.attempts === 1 ? 'Versuch' : 'Versuche'}). Ist es diese?
          </small>
          <Recht aktion="ladepunkt.anbinden">
            <button type="button" className="btn" disabled={busy != null} onClick={() => void uebernehmen(k.id)}>
              Ja, übernehmen
            </button>
          </Recht>
        </div>
      ))}
      {fehler && <p className="wg-ohne" role="alert">{fehler}</p>}
      <section className="wg-block" aria-label="Anbindung">
        <h3>Anbindung</h3>
        <dl>
          <dt>Server-Adresse</dt>
          <dd>{adresse.url ? <AdresseKopieren adresse={adresse.url} /> : adresse.satz}</dd>
          <dt>Kennung</dt>
          <dd><code className="wz-kennung">{charger.chargePointId}</code></dd>
          {(charger.formerIds ?? []).length > 0 && (
            <>
              <dt>Frühere Kennungen</dt>
              <dd>{(charger.formerIds ?? []).map((id) => <code className="wz-kennung" key={id}>{id}</code>)}</dd>
            </>
          )}
          <dt>Zuletzt gemeldet</dt>
          <dd>{kontakt ? `${kontakt}${anAlterBox ? ' an der früheren Box' : ' an dieser Box'}` : 'noch nie'}</dd>
        </dl>
        <ol className="wg-tipps">
          <li>Hat die Wallbox Strom?</li>
          <li>Ist sie im selben Netz wie die Box (Kabel oder WLAN)?</li>
        </ol>
      </section>
      <p className="wg-ohne">Soll die Wallbox ohne VoltPilot laufen? Dann ganz unten „Wallbox entfernen“; damit endet auch die Meldung.</p>
    </div>
  );
}
