import type { GesundheitModell } from '../anlagenCheck';

/** Die Kurve reicht von 50 % (oder tiefer, wenn ein Wert darunter liegt) bis 100 %. */
function Kurve({ verlauf, abfall }: { verlauf: NonNullable<GesundheitModell['verlauf']>; abfall: boolean }) {
  const { punkte } = verlauf;
  const unten = Math.min(0.5, ...punkte.map((p) => (p.v == null ? 1 : Math.floor(p.v * 10) / 10)));
  const x = (i: number) => 62 + (i * 560) / Math.max(1, punkte.length - 1);
  const y = (v: number) => 16 + ((1 - v) / (1 - unten)) * 130;
  const klasse = abfall ? 'is-abfall' : undefined;
  return (
    <svg className="vp-gs-kurve" viewBox="0 0 640 188" role="img" aria-label={verlauf.label}>
      {[1, (1 + unten) / 2, unten].map((v) => (
        <g key={v}>
          <line x1="54" x2="636" y1={y(v)} y2={y(v)} />
          <text x="46" y={y(v) + 8} textAnchor="end">{Math.round(v * 100)}</text>
        </g>
      ))}
      <polyline className={klasse} points={punkte.flatMap((p, i) => (p.v == null ? [] : [`${x(i)},${y(p.v)}`])).join(' ')} />
      {punkte.map((p, i) => (p.v == null ? null : <circle key={p.monat} className={klasse} cx={x(i)} cy={y(p.v)} r="5" />))}
      {punkte.map((p, i) => ((punkte.length - 1 - i) % 3 === 0 ? (
        <text key={p.monat} x={x(i)} y="182" textAnchor={i === punkte.length - 1 ? 'end' : 'middle'}>{p.kurz}</text>
      ) : null))}
    </svg>
  );
}

/** Der Inhalt der Karte „Gesundheit“; die Wörter und Zustände bildet `speicherGesundheit`. */
export function SpeicherGesundheitInhalt({ m, monate }: { m: GesundheitModell; monate: boolean }) {
  return (
    <div className="vp-gs">
      {m.leer && <p className="vp-gs-leer">{m.leer}</p>}
      {m.zahl && (
        <div className="vp-gs-kopf">
          <span className="vp-gs-zahl">
            {m.zahl.vor && <small>{m.zahl.vor} </small>}
            {m.zahl.wert}
            <small> {m.zahl.einheit}</small>
          </span>
          <span className="vp-gs-neben">{m.zahl.neben}</span>
        </div>
      )}
      {m.balken && (
        <div className="vp-gs-balken" role="img" aria-label={m.balken.label}>
          <i className={`is-${m.balken.art}`} style={{ width: `${m.balken.fuell}%` }} />
          {m.balken.band && <b style={{ left: `${m.balken.band.links}%`, width: `${m.balken.band.breite}%` }} />}
        </div>
      )}
      {m.sub && <p className="vp-gs-sub">{m.sub}</p>}
      {m.satz && <p className={`vp-sb-satz is-${m.satz.ton}`}>{m.satz.text}</p>}
      {m.stand && <p className="vp-gs-sub">{m.stand}</p>}
      {monate && m.verlauf && (
        <>
          <Kurve verlauf={m.verlauf} abfall={m.balken?.art === 'abfall'} />
          {m.verlauf.vomGeraet && <p className="vp-gs-sub">{m.verlauf.vomGeraet}</p>}
        </>
      )}
    </div>
  );
}
