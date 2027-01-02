import { useEffect, useState } from 'react';
import { Switch } from '../../designsystem/components/forms/Switch';
import { hochlastzeitenApi } from '../hochlastzeiten';
import './Hochlastzeiten.css';

/** Nur für die Plattform-Verwaltung: ohne Freigabe lässt sich das Betriebsmodell an der Anlage nicht einschalten. */
export function HochlastFreigabe({ siteId }: { siteId: string }) {
  const [frei, setFrei] = useState<boolean | null>(null);
  const [fehler, setFehler] = useState(false);
  useEffect(() => {
    let active = true;
    hochlastzeitenApi.freigabe(siteId).then((f) => { if (active) setFrei(f.freigegeben); }, () => { if (active) setFehler(true); });
    return () => { active = false; };
  }, [siteId]);
  const setzen = (wert: boolean) => {
    setFehler(false);
    setFrei(wert);
    hochlastzeitenApi.freigeben(siteId, wert).then(
      (f) => setFrei(f.freigegeben),
      () => { setFrei(!wert); setFehler(true); },
    );
  };
  return (
    <div className="vp-hlz-freigabe" data-testid="hochlast-freigabe">
      <h3>Freigabe, nur für VoltPilot</h3>
      <Switch
        checked={frei === true}
        disabled={frei === null}
        onChange={(e) => setzen(e.target.checked)}
        label="„Hochlastzeiten meiden“ an dieser Anlage freigeben"
      />
      <p className="vp-hlz-leise">
        Ohne Freigabe endet die Grenze mit dem nächsten Fahrplan. Eine Box ohne Verbindung behält sie bis zum letzten
        gespeicherten Fenster, höchstens 14 Tage.
      </p>
      {fehler && <p className="vp-hlz-leise" role="alert">Die Freigabe konnte nicht geladen oder gespeichert werden.</p>}
    </div>
  );
}
