/**
 * Der Inhalt „Leistung begrenzen“ (Entscheid vom 14.12.2026): Satz, Motor mit Balken, Hinweis, Schritte und Knöpfe -
 * an der Karte „Anlagensteuerung“ und auf der Seite des Motors gleich. Was dasteht, rechnet `leistungBegrenzen.ts`;
 * das Blatt lädt erst beim Öffnen.
 */
import { lazy, useState, type ReactNode } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { ApiError } from '../api';
import type { GrenzeBild, Knopf, Messung, Schritt, Subjekt } from '../leistungBegrenzen';
import { leistungBegrenzenApi, type Leistungsgrenze } from '../leistungBegrenzenApi';
import { Ic } from '../steuerung/Ic';
import { LazyBoundary } from './Lazy';
import { Recht } from './Recht';
import './LeistungBegrenzen.css';

const Blatt = lazy(() => import('./LeistungBegrenzenBlatt').then((m) => ({ default: m.LeistungBegrenzenBlatt })));

/** Oben rechts: das Alter der Werte, oder wer gerade eingreift. */
export function GrenzeMarke({ marke }: { marke: GrenzeBild['marke'] }) {
  if (marke.art === 'zeit') return <span className="lgr-zeit">{marke.text}</span>;
  return (
    <span className={`lgr-marke ist-${marke.art}`} data-testid="grenze-marke">
      <i aria-hidden="true" />
      {marke.text}
    </span>
  );
}

/** „folgt“ (gemessen) oder „alt“ am Motor. */
export function GrenzePille({ pille }: { pille: GrenzeBild['pille'] }) {
  if (!pille) return null;
  return (
    <span className={`lgr-marke ist-${pille}`} data-testid="grenze-pille">
      <i aria-hidden="true" />
      {pille}
    </span>
  );
}

/** Die Leistung auf der Skala bis 100 %, mit den Marken der Grenzen. */
export function GrenzeBalken({ balken }: { balken: GrenzeBild['balken'] }) {
  if (!balken) return null;
  const marken = balken.marker;
  return (
    <div className="lgr-balken" data-testid="grenze-balken">
      <div className="lgr-schiene" aria-hidden="true">
        {balken.istProzent != null && <i className="ist" style={{ width: `${balken.istProzent}%` }} />}
        {marken.map((m) => (
          <i key={m.art} className={`strich ist-${m.art}`} style={{ left: `${m.prozent}%` }} />
        ))}
      </div>
      <div className="lgr-skala">
        <span className={marken.some((m) => m.prozent < 14) ? 'weg' : undefined}>0</span>
        {marken.map((m, i) => (
          <b
            key={m.art}
            className={`ist-${m.art}${m.prozent < 10 ? ' links' : m.prozent > 90 ? ' rechts' : ''}`}
            // Liegen zwei Marken dicht beieinander, weicht jede von der anderen weg.
            data-dicht={marken.length === 2 && marken[1].prozent - marken[0].prozent < 24 ? (i === 0 ? 'vor' : 'nach') : undefined}
            style={{ left: `${m.prozent}%` }}
          >
            {m.text}
          </b>
        ))}
        <span className={marken.some((m) => m.prozent > 72) ? 'weg' : undefined}>{balken.vollKw.toLocaleString('de-DE')}&nbsp;kW</span>
      </div>
    </div>
  );
}

const SCHRITT_SYMBOL: Record<Schritt['stand'], string> = { fertig: 'check', laeuft: 'clock', wartet: 'clock' };

/** Die Knöpfe einer Lage; „Grenze aufheben“ wirkt sofort, alles andere öffnet der Aufrufer. Ohne Weg kein Knopf. */
export function GrenzeKnoepfe({ siteId, geraetId, knoepfe: alle, wege, standort, setze, neuLaden }: {
  siteId: string;
  geraetId: string;
  knoepfe: Knopf[];
  wege: Partial<Record<Exclude<Knopf['key'], 'aufheben'>, () => void>>;
  standort?: string | null;
  setze: (lg: Leistungsgrenze) => void;
  neuLaden: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function aufheben() {
    setBusy(true);
    setFehler(null);
    try {
      setze(await leistungBegrenzenApi.aufheben(siteId, geraetId));
    } catch (e) {
      setFehler(e instanceof ApiError ? e.message : 'Die Grenze ließ sich nicht aufheben. Bitte versuchen Sie es noch einmal.');
      neuLaden();
    } finally {
      setBusy(false);
    }
  }

  const knoepfe = alle.filter((k) => k.key === 'aufheben' || wege[k.key]);
  // Je Lage steht nur eine Art von Knopf da: eingreifen, testen und freigeben oder die Mindestlast eintragen.
  const aktion = knoepfe.some((k) => k.key === 'test') ? ['schalttest.durchfuehren', 'freigabe.erteilen']
    : knoepfe.some((k) => k.key === 'mindestlast') ? 'freigabe.erteilen' : 'handeingriff.setzen';
  const reihe = knoepfe.length > 0 && (
    <div className="lgr-knoepfe">
      {knoepfe.map((k) => (
        <Button
          key={k.key}
          variant={k.art === 'sek' ? 'outline' : 'primary'}
          className={k.art === 'grau' ? 'lgr-grau' : ''}
          disabled={k.art === 'grau' || busy}
          iconLeft={k.key === 'begrenzen' && k.art !== 'grau' ? <Ic n="sliders" s={18} /> : undefined}
          onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
            e.currentTarget.focus();
            setFehler(null);
            if (k.key === 'aufheben') void aufheben();
            else wege[k.key]?.();
          }}
        >
          {k.key === 'aufheben' && busy ? 'Wird aufgehoben …' : k.text}
        </Button>
      ))}
    </div>
  );
  return (
    <>
      {reihe && <Recht aktion={aktion} standort={standort}>{reihe}</Recht>}
      {fehler && <p className="lgr-fehler" role="alert">{fehler}</p>}
    </>
  );
}

export function LeistungBegrenzen({
  siteId, geraetId, einheit, lg, messung, subjekt, bild, now, standort, setze, neuLaden, onTest, onMindestlast, children,
}: {
  siteId: string;
  geraetId: string;
  /** „MAN Motor“ - der Name im Kopf des Blatts. */
  einheit: string;
  lg: Leistungsgrenze;
  messung: Messung;
  subjekt: Subjekt;
  bild: GrenzeBild;
  now: Date;
  /** Der Standort der Anlage für das Recht; fehlt er, gilt der der Seite. */
  standort?: string | null;
  setze: (lg: Leistungsgrenze) => void;
  neuLaden: () => void;
  /** „Schalt-Test und Freigabe“ - fehlt der Weg, fehlt der Knopf. */
  onTest?: () => void;
  onMindestlast?: () => void;
  /** Der Motor (Karte) bzw. nur der Balken (Seite des Motors). */
  children?: ReactNode;
}) {
  const [offen, setOffen] = useState(false);
  const oeffnen = () => setOffen(true);

  return (
    <div className="lgr" data-lage={bild.lage}>
      <div aria-live="polite">
        <p className="lgr-satz">{bild.satz}</p>
        <p className="lgr-unter">{bild.unter}</p>
      </div>
      {children}
      {bild.hinweis && (
        <p className={`lgr-hinweis ist-${bild.hinweis.ton}`}>
          <Ic n={bild.lage === 'von_hand' || bild.lage === 'abgestellt' || bild.lage === 'abgelehnt' ? 'alert' : 'lock'} s={20} />
          <span>{bild.hinweis.text}</span>
        </p>
      )}
      {bild.schritte.length > 0 && (
        <ol className="lgr-schritte" aria-label="So weit ist die Grenze">
          {bild.schritte.map((x) => (
            <li key={x.key} className={`ist-${x.stand}`}>
              <span className="punkt" aria-hidden="true">
                <Ic n={x.key === 'motor' && x.stand !== 'fertig' ? (x.stand === 'laeuft' ? 'trend' : 'flame') : SCHRITT_SYMBOL[x.stand]} s={16} />
              </span>
              <span>
                <b>{x.titel}</b>
                <small>{x.unter}</small>
              </span>
            </li>
          ))}
        </ol>
      )}
      <GrenzeKnoepfe
        siteId={siteId}
        geraetId={geraetId}
        knoepfe={bild.knoepfe}
        wege={{ begrenzen: oeffnen, aendern: oeffnen, test: onTest, mindestlast: onMindestlast }}
        standort={standort}
        setze={setze}
        neuLaden={neuLaden}
      />
      {bild.fuss && <p className="lgr-fuss">{bild.fuss}</p>}
      {offen && (
        <LazyBoundary fallback={<></>}>
          <Blatt
            siteId={siteId}
            geraetId={geraetId}
            einheit={einheit}
            lg={lg}
            istKw={messung.istKw}
            subjekt={subjekt}
            now={now}
            setze={setze}
            neuLaden={neuLaden}
            onClose={() => setOffen(false)}
          />
        </LazyBoundary>
      )}
    </div>
  );
}
