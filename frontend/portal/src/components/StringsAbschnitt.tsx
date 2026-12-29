import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import {
  ampereText,
  ausfallGrund,
  ausfallSchritte,
  befundSatz,
  hinweisSatz,
  istAusfall,
  kwText,
  lerntSatz,
  mehrzahl,
  NUR_SUMME_SATZ,
  standSatz,
  voltText,
  wartetSatz,
  type StringBefund,
  type StringEingang,
  type StringGeraet,
} from '../stringAnsicht';
import './Strings.css';

/** Die Eingänge eines Wechselrichters auf seiner Geräteseite: Strom, Spannung, Leistung und darunter die Befunde. */
export function StringsAbschnitt({ geraet, jetzt }: { geraet: StringGeraet; jetzt: number }) {
  const [verlaufOffen, setVerlaufOffen] = useState(false);
  const verlaeufe = useRef<HTMLDivElement>(null);
  // Die Verläufe liegen unter der ganzen Karte, am Telefon wie am Rechner außerhalb der Sicht.
  useEffect(() => {
    if (!verlaufOffen) return;
    verlaeufe.current?.focus({ preventScroll: true });
    verlaeufe.current?.scrollIntoView?.({
      block: 'start',
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [verlaufOffen]);
  if (geraet.stand !== 'eingaenge') {
    return (
      <p className="vp-str-satz" data-testid="strings-satz">
        <Icon name="info" size={16} />
        <span>{geraet.stand === 'nur_summe' ? NUR_SUMME_SATZ : wartetSatz(geraet.wort)}</span>
      </p>
    );
  }
  // Der Balken vergleicht den Strom; wo ein Gerät ihn gerade nicht nennt, die Leistung.
  const jeStrom = geraet.eingaenge.some((e) => e.a != null);
  const balken = (e: StringEingang) => (jeStrom ? e.a : e.kw) ?? 0;
  const hoechster = Math.max(0, ...geraet.eingaenge.map(balken));
  const stand = standSatz(geraet);
  const ausfaelle = geraet.befunde.filter((b) => istAusfall(b.art));
  const hinweise = geraet.befunde.filter((b) => !istAusfall(b.art));
  return (
    <div className="vp-str" data-testid="strings-abschnitt">
      <section className="vp-str-karte" aria-labelledby="strings-jetzt-titel">
        <div className="vp-str-kopf">
          <h2 id="strings-jetzt-titel">{mehrzahl(geraet.wort)} · jetzt</h2>
          {geraet.befunde.length > 0 && (
            <button type="button" className="vp-str-tage" aria-expanded={verlaufOffen} onClick={() => setVerlaufOffen(!verlaufOffen)}>
              7 Tage <Icon name={verlaufOffen ? 'chevron-down' : 'chevron-right'} size={16} />
            </button>
          )}
        </div>
        <div className="vp-str-spalten" aria-hidden="true">
          <span>{jeStrom ? 'Strom' : 'Leistung'} im Vergleich</span>
          <span>Strom · Spannung · Leistung</span>
        </div>
        <ul>
          {geraet.eingaenge.map((e) => (
            <li key={e.nr} className={e.art ? `is-${e.art}` : undefined}>
              <span className="vp-str-name">
                {geraet.wort} {e.nr}
                {e.auffaellig && <span className="vp-sr-only"> (auffällig)</span>}
              </span>
              <span className="vp-str-spur" aria-hidden="true">
                <span style={{ width: `${hoechster > 0 ? (balken(e) / hoechster) * 100 : 0}%` }} />
              </span>
              <span className="vp-str-werte">
                <b className="vp-str-a">{ampereText(e.a)}</b>
                <span aria-hidden="true"> · </span>
                <b className="vp-str-v">{voltText(e.v)}</b>
                <span aria-hidden="true"> · </span>
                <span className="vp-str-kw">{kwText(e.kw)}</span>
              </span>
            </li>
          ))}
        </ul>
        {ausfaelle.map((b) => (
          <div key={b.eingang} className="vp-str-ausfall" role="status" data-testid="strings-befund">
            <strong>{befundSatz(geraet.wort, b)}.</strong>
            <span>{ausfallGrund(b, jetzt)}</span>
            <details>
              <summary>
                Was jetzt tun <Icon name="chevron-right" size={16} />
              </summary>
              <ol>
                {ausfallSchritte(geraet.wort, b).map((schritt) => (
                  <li key={schritt}>{schritt}</li>
                ))}
              </ol>
            </details>
          </div>
        ))}
        {hinweise.map((b) => (
          <p key={b.eingang} className="vp-str-hinweisbox" role="status" data-testid="strings-befund">
            {hinweisSatz(geraet.wort, b)}
          </p>
        ))}
        {stand && <p className="vp-str-fuss">{stand}</p>}
        {geraet.lernt && <p className="vp-str-fuss">{lerntSatz(geraet.wort)}</p>}
      </section>
      {verlaufOffen && (
        <div
          ref={verlaeufe}
          className={`vp-str-karten${geraet.befunde.length > 1 ? '' : ' is-allein'}`}
          role="group"
          aria-label="Die letzten 7 Tage"
          tabIndex={-1}
        >
          {geraet.befunde.map((b) => (
            <Verlauf key={b.eingang} wort={geraet.wort} befund={b} />
          ))}
        </div>
      )}
    </div>
  );
}

const wochentag = new Intl.DateTimeFormat('de-DE', { weekday: 'short', timeZone: 'UTC' });
const H = 150;
const LINKS = 30;
const RECHTS = 12;
const OBEN = 22;
const UNTEN = 22;

/** Die Zeichnung ist so breit wie ihre Karte, damit die Beschriftung am Telefon und am Rechner gleich groß bleibt. */
function useBreite(): [(el: HTMLDivElement | null) => void, number] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [breite, setBreite] = useState(320);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const beobachter = new ResizeObserver(([e]) => setBreite(Math.max(240, Math.round(e.contentRect.width))));
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, [el]);
  return [setEl, breite];
}

function Verlauf({ wort, befund }: { wort: string; befund: StringBefund }) {
  const [rahmen, B] = useBreite();
  const tage = befund.verlauf;
  // Eine um 6 % niedrigere Spannung wäre auf einer Achse ab 0 nicht zu sehen.
  const unten = befund.art === 'spannung' ? Math.min(80, ...tage.map((t) => t.prozent ?? 80)) : 0;
  const hoch = Math.max(100, ...tage.map((t) => t.prozent ?? 0));
  const marken = [unten, (unten + 100) / 2, 100];
  const x = (i: number) => LINKS + (i * (B - LINKS - RECHTS)) / Math.max(1, tage.length - 1);
  const y = (p: number) => OBEN + (1 - (p - unten) / (hoch - unten)) * (H - OBEN - UNTEN);
  // Ein Tag ohne genug Sonne bleibt eine Lücke, die Linie überbrückt ihn nicht.
  let neu = true;
  const linie = tage
    .map((t, i) => {
      if (t.prozent == null) {
        neu = true;
        return '';
      }
      const teil = `${neu ? 'M' : 'L'}${x(i).toFixed(1)} ${y(t.prozent).toFixed(1)}`;
      neu = false;
      return teil;
    })
    .join('');
  const letzter = tage.map((t) => t.prozent != null).lastIndexOf(true);
  const titel = `${wort} ${befund.eingang} in den letzten 7 Tagen`;
  const id = `strings-verlauf-${befund.eingang}`;
  const groesse = befund.art === 'strom' ? 'Strom' : befund.art === 'spannung' ? 'Spannung' : 'Leistung';
  return (
    <section className="vp-str-karte" aria-labelledby={id} data-testid="strings-verlauf">
      <h2 id={id}>{titel}</h2>
      <p className="vp-str-unter">{groesse} in Prozent dessen, was nach den anderen üblich wäre</p>
      <div ref={rahmen}>
        {letzter < 0 ? (
          <p className="vp-str-fuss">In diesen Tagen gab es noch nicht genug Sonne für einen Vergleich.</p>
        ) : (
          <svg
            className="vp-str-zeichnung"
            viewBox={`0 0 ${B} ${H}`}
            role="img"
            aria-label={`${titel}: ${tage
              .map((t) => `${wochentag.format(new Date(t.tag))} ${t.prozent == null ? 'ohne Vergleich' : `${t.prozent} %`}`)
              .join(', ')}`}
          >
            {marken.map((p) => (
              <g key={p}>
                <line className="vp-str-raster" x1={LINKS} x2={B - RECHTS} y1={y(p)} y2={y(p)} />
                <text x={LINKS - 8} y={y(p) + 4} textAnchor="end">{p}</text>
              </g>
            ))}
            <path className="vp-str-linie" d={linie} />
            {tage.map((t, i) => (
              <g key={t.tag}>
                {t.prozent != null && <circle className="vp-str-punkt" cx={x(i)} cy={y(t.prozent)} r={i === letzter ? 4 : 2.5} />}
                <text x={x(i)} y={H - 6} textAnchor="middle">{wochentag.format(new Date(t.tag))}</text>
              </g>
            ))}
            <text className="vp-str-marke" x={Math.min(x(letzter) + 4, B)} y={y(tage[letzter].prozent!) - 10} textAnchor="end">
              {tage[letzter].prozent} %
            </text>
          </svg>
        )}
      </div>
      <p className="vp-str-fuss">Verglichen wird nur bei genug Sonne.</p>
    </section>
  );
}
