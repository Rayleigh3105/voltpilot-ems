import { useEffect, useState } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import {
  befundGruende,
  befundSatz,
  kwText,
  lerntSatz,
  mehrzahl,
  NUR_SUMME_SATZ,
  summeSatz,
  wartetSatz,
  type StringBefund,
  type StringGeraet,
} from '../stringAnsicht';
import './Strings.css';

/** Die Eingänge eines Wechselrichters auf seiner Geräteseite: Befund, Balken jetzt, 7 Tage je Befund. */
export function StringsAbschnitt({ geraet, jetzt }: { geraet: StringGeraet; jetzt: number }) {
  if (geraet.stand !== 'eingaenge') {
    return (
      <p className="vp-str-satz" data-testid="strings-satz">
        <Icon name="info" size={16} />
        <span>{geraet.stand === 'nur_summe' ? NUR_SUMME_SATZ : wartetSatz(geraet.wort)}</span>
      </p>
    );
  }
  const hoechster = Math.max(0, ...geraet.eingaenge.map((e) => e.kw ?? 0));
  const summe = summeSatz(geraet, jetzt);
  return (
    <div className="vp-str" data-testid="strings-abschnitt">
      {geraet.befunde.map((b) => (
        <div key={b.eingang} className="vp-str-befund" role="status" data-testid="strings-befund">
          <Icon name="alert-triangle" size={20} />
          <div>
            <strong>{befundSatz(geraet.wort, b)}</strong>
            <span>{befundGruende(b)}</span>
          </div>
        </div>
      ))}
      <div className={`vp-str-karten${geraet.befunde.length ? '' : ' is-allein'}`}>
        <section className="vp-str-karte" aria-labelledby="strings-jetzt-titel">
          <h2 id="strings-jetzt-titel">{mehrzahl(geraet.wort)} jetzt</h2>
          <ul>
            {geraet.eingaenge.map((e) => (
              <li key={e.nr} className={e.auffaellig ? 'is-auffaellig' : undefined}>
                <span className="vp-str-name">
                  {geraet.wort} {e.nr}
                  {e.auffaellig && <span className="vp-sr-only"> (auffällig)</span>}
                </span>
                <span className="vp-str-spur" aria-hidden="true">
                  <span style={{ width: `${hoechster > 0 ? ((e.kw ?? 0) / hoechster) * 100 : 0}%` }} />
                </span>
                <span className="vp-str-wert">{kwText(e.kw)}</span>
              </li>
            ))}
          </ul>
          {summe && <p className="vp-str-fuss">{summe}</p>}
          {geraet.lernt && <p className="vp-str-fuss">{lerntSatz(geraet.wort)}</p>}
        </section>
        {geraet.befunde.map((b) => (
          <Verlauf key={b.eingang} wort={geraet.wort} befund={b} />
        ))}
      </div>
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
  const hoch = Math.max(100, ...tage.map((t) => t.prozent ?? 0));
  const x = (i: number) => LINKS + (i * (B - LINKS - RECHTS)) / Math.max(1, tage.length - 1);
  const y = (p: number) => OBEN + (1 - p / hoch) * (H - OBEN - UNTEN);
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
  return (
    <section className="vp-str-karte" aria-labelledby={id} data-testid="strings-verlauf">
      <h2 id={id}>{titel}</h2>
      <p className="vp-str-unter">Prozent dessen, was nach den anderen üblich wäre</p>
      <div ref={rahmen}>
        {letzter < 0 ? (
          <p className="vp-str-fuss">In diesen Tagen gab es noch nicht genug Sonne für einen Vergleich.</p>
        ) : (
          <svg
            viewBox={`0 0 ${B} ${H}`}
            role="img"
            aria-label={`${titel}: ${tage
              .map((t) => `${wochentag.format(new Date(t.tag))} ${t.prozent == null ? 'ohne Vergleich' : `${t.prozent} %`}`)
              .join(', ')}`}
          >
            {[0, 50, 100].map((p) => (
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
