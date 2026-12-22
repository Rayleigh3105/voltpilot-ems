/**
 * Die Bausteine der Listen im Raum „Geräte" (Geräte, Werkstatt, Fernwartung, Software und die Kopf-Zeilen der
 * Geräteakte): Kacheln als Filter, Suche, eine Tabelle mit gleich hohen Zeilen (am Telefon drei Zeilen je Eintrag),
 * eingeklappte Gruppen mit Zähler. Das Aussehen steht in `pages/admin/GeraeteListe.css` (`vp-gl-*`); jede Seite
 * liefert nur ihre Wörter und Zahlen. Eine Zeile führt immer in die Geräteakte, nie in ein zweites Fenster.
 */
import type { CSSProperties, ReactNode } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import '../pages/admin/GeraeteListe.css';

export type ListenTon = 'online' | 'offline' | 'warnung' | 'neutral';

export interface ListenKachel<K extends string> {
  id: K;
  zahl: number;
  /** „von N", klein neben der Zahl. */
  von?: number;
  wort: string;
  ton: ListenTon;
}

/** Der Rahmen jeder Liste: die Breite der Liste (nicht des Fensters) entscheidet über die Zeilenform. */
export function ListenRahmen({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className="vp-gl" data-testid={testId}>{children}</div>;
}

export function ListenSteuerung<K extends string>({ kacheln, aktiv, onWahl, label, suche, onSuche, suchLabel, platzhalter }: {
  kacheln: readonly ListenKachel<K>[];
  aktiv: K | null;
  onWahl: (id: K | null) => void;
  label: string;
  suche: string;
  onSuche: (s: string) => void;
  /** Das Wort für Vorlesegeräte; der Platzhalter nennt, worin gesucht wird. */
  suchLabel: string;
  platzhalter: string;
}) {
  return (
    <div className="vp-gl-steuer">
      <div className="vp-gl-kacheln" role="group" aria-label={label}
        style={{ '--gl-kacheln': kacheln.length } as CSSProperties}>
        {kacheln.map((k) => (
          <button key={k.id} type="button" className="vp-gl-karte vp-gl-kachel" aria-pressed={aktiv === k.id}
            onClick={() => onWahl(aktiv === k.id ? null : k.id)}>
            <span className="vp-gl-zahl">{k.zahl}
              {k.von != null && <small> von {k.von}</small>}</span>
            <span className="vp-gl-wort"><i className={`vp-gl-punkt ${k.ton}`} aria-hidden="true" />{k.wort}</span>
          </button>
        ))}
      </div>
      <label className="vp-gl-suche">
        <Icon name="search" size={18} />
        <span className="vp-sr-only">{suchLabel}</span>
        <input type="search" value={suche} placeholder={platzhalter} onChange={(e) => onSuche(e.target.value)} />
      </label>
    </div>
  );
}

/** Ein gesetzter Filter, der keine Kachel ist (etwa aus einer Alt-Adresse): ein Chip, der ihn wieder löst. */
export function ListenChip({ text, onLoesen }: { text: string; onLoesen: () => void }) {
  return (
    <button type="button" className="vp-gl-chip" onClick={onLoesen} aria-label={`Filter ${text} entfernen`}>
      {text} <Icon name="x" size={14} />
    </button>
  );
}

export function ListenKarte({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className="vp-gl-karte" data-testid={testId}>{children}</div>;
}

/** Die Zelle einer Spalte: oben der Wert, darunter (am Rechner) ein zweiter, leiserer. */
export interface ListenZelle {
  titel: ReactNode;
  sub?: ReactNode;
  /** Der zweite Wert ist ein Hinweis. */
  warnt?: boolean;
  /** Der genaue Wert beim Darüberfahren (etwa die volle Zeit), wenn die Zelle ihn kürzt. */
  hinweis?: string;
}

export interface ListenStatus {
  ton: 'online' | 'offline' | 'verzoegert' | 'neutral';
  wort: string;
  /** Alter oder Hinweis unter dem Wort. */
  seit?: string | null;
  seitWarnt?: boolean;
}

/**
 * Die Tabelle. `kopf` nennt fünf Spalten (Zustand, Haupt, zweite, dritte, vierte); `spalten` ist die Breite am Rechner
 * (CSS `grid-template-columns` ohne den Pfeil, der immer 18 px ist).
 */
export function ListenTabelle({ kopf, spalten, testId, children }: {
  kopf: readonly [string, string, string, string, string];
  spalten?: string;
  testId: string;
  children: ReactNode;
}) {
  const stil = spalten ? ({ '--gl-spalten': `${spalten} 18px` } as CSSProperties) : undefined;
  return (
    <ListenKarte>
      <table className="vp-gl-tabelle" data-testid={testId} style={stil}>
        <thead>
          <tr>{kopf.map((k) => <th key={k}>{k}</th>)}<th aria-label="Öffnen" /></tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </ListenKarte>
  );
}

/**
 * Eine Zeile: der Zustand, die Hauptzelle (Kunde oder Box), eine zweite Zeile unter ihr (am Telefon die Zeile des
 * Benutzers), und zwei Zellen, die am Telefon in der dritten Zeile stehen. Die ganze Zeile öffnet die Akte.
 */
export function ListenZeile({ onOpen, ariaLabel, status, haupt, zweite, dritte, vierte, markiert, daten, aktion }: {
  onOpen: () => void;
  ariaLabel: string;
  status: ListenStatus;
  haupt: ListenZelle;
  zweite: ListenZelle;
  dritte: ListenZelle;
  vierte?: ListenZelle;
  markiert?: boolean;
  daten?: Record<string, string>;
  /** Eine Handlung der Zeile (etwa „Schließen“); sie öffnet nicht die Akte. */
  aktion?: { label: string; ariaLabel: string; onClick: () => void };
}) {
  const punkt = status.ton === 'neutral' ? '' : status.ton;
  return (
    <tr onClick={onOpen} data-markiert={markiert ? 'ja' : undefined} {...daten}>
      <td className="vp-gl-verb" data-label="Zustand">
        <i className={`vp-gl-punkt ${punkt}`} aria-hidden="true" />
        <b className={status.ton}><i className={`vp-gl-punkt ${punkt}`} aria-hidden="true" /><span className="vp-gl-ell" title={status.wort}>{status.wort}</span></b>
        {status.seit && <em className={`vp-gl-breit ${status.seitWarnt ? 'warn' : ''}`}>{status.seit}</em>}
        {status.seit && <em className={`vp-gl-schmal vp-gl-ell ${status.seitWarnt ? 'warn' : ''}`}>{status.seit}</em>}
      </td>
      <td className="vp-gl-kunde" data-label="Haupt">
        <b className="vp-gl-text">{haupt.titel}</b>
        {haupt.sub && <em className="vp-gl-breit">{haupt.sub}</em>}
      </td>
      <td className="vp-gl-benutzer" data-label="Zweite">
        <span><b className="leicht vp-gl-text">{zweite.titel}</b></span>
        {zweite.sub && <em className={`vp-gl-breit ${zweite.warnt ? 'warn' : ''}`}>{zweite.sub}</em>}
      </td>
      <td className="vp-gl-geraet" data-label="Dritte">
        <b className="leicht vp-gl-text">{dritte.titel}</b>
        {dritte.sub && <em className="vp-gl-mono vp-gl-text">{dritte.sub}</em>}
        {aktion && (
          <button type="button" className="vp-gl-aktion" aria-label={aktion.ariaLabel}
            onClick={(e) => { e.stopPropagation(); aktion.onClick(); }}>{aktion.label}</button>
        )}
      </td>
      <td className="vp-gl-software" data-label="Vierte">
        <b className="leicht vp-gl-text" title={vierte?.hinweis}>{vierte?.titel ?? ''}</b>
        {vierte?.sub && <em className={vierte.warnt ? 'warn' : undefined}>{vierte.sub}</em>}
      </td>
      <td className="vp-gl-pfeil">
        <button type="button" className="vp-gl-oeffnen" aria-label={ariaLabel}
          onClick={(e) => { e.stopPropagation(); onOpen(); }}>
          <Icon name="chevron-right" size={18} />
        </button>
      </td>
    </tr>
  );
}

/** Der Kopf einer eingeklappten Gruppe: Titel, ein Satz, Zähler und Pfeil. */
export function ListenGruppenKopf({ titel, satz, anzahl, offen, onToggle }: {
  titel: string;
  satz: string;
  /** Fehlt sie, zeigt der Kopf keinen Zähler (eine Gruppe, die eine Karte statt Zeilen trägt). */
  anzahl?: number;
  offen: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" className="vp-gl-gruppenkopf" aria-expanded={offen} onClick={onToggle}>
      <span><b>{titel}</b><em>{satz}</em></span>
      {anzahl != null && <i>{anzahl}</i>}
      <Icon name={offen ? 'chevron-down' : 'chevron-right'} size={18} />
    </button>
  );
}

/** Der Bereich „Nicht bei Kunden" und seine Verwandten: eine Überschrift, darunter Gruppen in einer Karte. */
export function ListenGruppen({ titel, testId, children }: { titel: string; testId?: string; children: ReactNode }) {
  return (
    <section className="vp-gl-rest" data-testid={testId}>
      <h2>{titel}</h2>
      <ListenKarte>{children}</ListenKarte>
    </section>
  );
}

/** Eine Kompaktzeile in einer Gruppe: Kennung, Zeit, ein Satz und eine vierte Angabe; die ganze Zeile öffnet die Akte. */
export function ListenKompaktZeile({ onOpen, ariaLabel, kennung, zeit, satz, vierte, menue, daten }: {
  onOpen: () => void;
  ariaLabel: string;
  kennung: string;
  zeit?: string | null;
  satz: ReactNode;
  vierte?: ReactNode;
  /** Das Menü rechts; fehlt es, bleibt sein Platz frei, damit die Zeit-Spalte nicht wandert. */
  menue?: ReactNode;
  daten?: Record<string, string>;
}) {
  return (
    <li {...daten}>
      <button type="button" className="vp-gl-oeffnen" aria-label={ariaLabel} onClick={onOpen} />
      <span className="vp-gl-eintrag">
        <span className="vp-gl-mono vp-gl-text">{kennung}</span>
        <em>{zeit ?? ''}</em>
        <em>{satz}</em>
        {vierte ?? <span />}
      </span>
      <span className={menue ? 'vp-gl-menue' : 'vp-gl-menue vp-gl-menue-leer'}>
        {menue ?? (
          /* Platzhalter in der Breite der Taste (36 px, am Telefon 44 px). */
          <span className="vp-rowmenu-btn" aria-hidden="true" style={{ visibility: 'hidden' }} />
        )}
      </span>
    </li>
  );
}

/** Der Satz über einer Gruppe, die sich in einem Zug leeren lässt, mit dem Knopf „Alle n löschen". */
export function ListenAufraeumen({ satz, anzahl, onKlick }: { satz: string; anzahl: number; onKlick: () => void }) {
  return (
    <div className="vp-gl-aufraeumen">
      <p>{satz}</p>
      <button type="button" className="vp-gl-loeschen" onClick={onKlick}>
        <Icon name="trash" size={16} />Alle {anzahl} löschen
      </button>
    </div>
  );
}
