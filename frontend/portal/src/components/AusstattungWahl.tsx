import { forwardRef } from 'react';
import { Icon, type IconName } from '../../designsystem/components/core/Icon';
import type { AusstattungArt, AusstattungArtId } from '../ausstattung';
import { ALLEIN_ARTEN, alleinText, wahlGruppen } from '../ausstattungWahl';
import './AusstattungWahl.css';

/** Das Zeichen je Art - die Liste ist geschlossen, eine neue Art braucht hier eine Zeile. */
const SYMBOL: Record<AusstattungArtId, IconName> = {
  solar: 'sun',
  bhkw: 'flame',
  wind: 'wind',
  wasserkraft: 'waves',
  batteriespeicher: 'battery',
  wallbox: 'car',
  waermepumpe: 'heatpump',
  heizstab: 'thermometer',
  nur_verbrauch: 'home',
};

/** Die Farbe je Rolle: die Flussfarben des Cockpits (Erzeugung, Speicher, Verbrauch). */
function farbe(art: AusstattungArt): 'pv' | 'batt' | 'load' {
  if (art.rolle === 'erzeugt') return 'pv';
  if (art.rolle === 'speichert') return 'batt';
  return 'load';
}

export function ausstattungSymbol(id: AusstattungArtId): IconName {
  return SYMBOL[id];
}

/**
 * „Was gehört zu Ihrer Anlage?“ - die Auswahl aus der geschlossenen Liste (Vertrag `anlage-ausstattung-v1`), dieselbe
 * im Assistenten (Schritt 3, P3) und unter Anlage › Einstellungen (P5). Drei Gruppen nach der Rolle, darunter
 * „Nichts davon – hier wird nur verbraucht“. Jede Art ist ein Knopf mit `aria-pressed`; nichts ist vorgewählt, was
 * der Wirt nicht als Vorwahl gibt (`ausstattungWahl.vorwahl`). Der Ref zeigt auf den ersten Knopf (Fokus bei Fehler).
 */
export const AusstattungWahl = forwardRef<HTMLButtonElement, {
  auswahl: readonly AusstattungArtId[];
  onSchalte: (id: AusstattungArtId) => void;
  /** Modus „nur messen“: die dritte Gruppe spricht nicht vom Steuern. */
  nurMessen?: boolean;
  /** Der Satz einer abgelehnten Auswahl (§2) - steht unter den Gruppen, die Gruppen verweisen darauf. */
  fehler?: string | null;
  /** Ohne Recht: lesbar, nicht wählbar. */
  gesperrt?: boolean;
  /** Eindeutig je Fläche (Fehler-Kennung). */
  id: string;
  /** Kleine Zusätze je Art, z. B. „misst Ihre Box“. */
  zusatz?: Partial<Record<AusstattungArtId, string>>;
}>(function AusstattungWahl({ auswahl, onSchalte, nurMessen = false, fehler = null, gesperrt = false, id, zusatz = {} }, ref) {
  const fehlerId = `${id}-fehler`;
  let erster = true;
  const knopf = (art: AusstattungArt) => {
    const an = auswahl.includes(art.id);
    const istErster = erster;
    erster = false;
    return (
      <button
        key={art.id}
        ref={istErster ? ref : undefined}
        type="button"
        className={`vp-aus-wahl is-${farbe(art)}${an ? ' is-an' : ''}`}
        aria-pressed={an}
        aria-describedby={fehler ? fehlerId : undefined}
        disabled={gesperrt}
        onClick={() => onSchalte(art.id)}
      >
        <span className="vp-aus-symbol" aria-hidden="true">
          <Icon name={SYMBOL[art.id]} size={18} />
        </span>
        <span className="vp-aus-titel">
          {art.wort}
          {zusatz[art.id] && <small className="vp-aus-zusatz">{zusatz[art.id]}</small>}
        </span>
        <span className="vp-aus-haken" aria-hidden="true">
          {an && <Icon name="check" size={14} strokeWidth={3} />}
        </span>
      </button>
    );
  };
  return (
    <div className="vp-aus-gruppen">
      {wahlGruppen(nurMessen).map((g) => (
        <div key={g.rolle} className="vp-aus-gruppe" role="group" aria-label={g.titel}>
          <h4>{g.titel}</h4>
          <div className="vp-aus-knoepfe">{g.arten.map(knopf)}</div>
        </div>
      ))}
      {ALLEIN_ARTEN.map((art) => {
        const an = auswahl.includes(art.id);
        return (
          <button
            key={art.id}
            type="button"
            className={`vp-aus-nur${an ? ' is-an' : ''}`}
            aria-pressed={an}
            aria-describedby={fehler ? fehlerId : undefined}
            disabled={gesperrt}
            onClick={() => onSchalte(art.id)}
          >
            <Icon name={SYMBOL[art.id]} size={16} aria-hidden="true" />
            {alleinText(art)}
            {an && <Icon name="check" size={14} strokeWidth={3} aria-hidden="true" />}
          </button>
        );
      })}
      {fehler && (
        <p id={fehlerId} className="vp-aus-fehler" role="alert">
          {fehler}
        </p>
      )}
    </div>
  );
});
