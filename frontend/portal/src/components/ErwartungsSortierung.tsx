import './ErwartungsSortierung.css';
import { VrUmschalter } from './VerlaufRahmen';
import type { QuotenStand, Reihenfolge } from '../useErwartungsSortierung';

const OPTIONEN: readonly { id: Reihenfolge; label: string }[] = [
  { id: 'standard', label: 'Wie bisher' },
  { id: 'erwartung', label: 'Schlechteste Erwartung zuerst' },
];

/**
 * Der Schalter „Reihenfolge" über einer Anlagenliste (VOE-280 Teil grossanlage-vergleich): Standard bleibt die
 * bisherige Reihenfolge, auf Wunsch kommt die Anlage mit der schlechtesten Erwartungsquote nach oben. Anlagen ohne
 * Quote stehen am Ende; der Hinweis darunter sagt, wenn die Quoten laden oder nicht kamen.
 */
export function ErwartungsSortierung({
  wert,
  onWert,
  stand,
}: {
  wert: Reihenfolge;
  onWert: (r: Reihenfolge) => void;
  stand: QuotenStand;
}) {
  return (
    <div className="vp-erwsort">
      <VrUmschalter label="Reihenfolge der Anlagen" optionen={OPTIONEN} wert={wert} onWert={onWert} />
      {stand.art === 'laedt' && <span className="vp-erwsort-hinweis">Erwartung wird geladen …</span>}
      {stand.art === 'fehler' && (
        <span className="vp-erwsort-hinweis is-fehler" role="status">
          Die Erwartung konnte nicht geladen werden - die Reihenfolge bleibt wie bisher.
        </span>
      )}
      {stand.art === 'bereit' && (
        <span className="vp-erwsort-hinweis">Anlagen ohne Urteil (zu wenig Sonne, keine Erwartung) stehen am Ende.</span>
      )}
    </div>
  );
}
