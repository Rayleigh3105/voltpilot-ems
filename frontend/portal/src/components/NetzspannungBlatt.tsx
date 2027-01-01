import { aufSkala, GRENZEN_V, STUFEN_WORT, tageskurve, type Netzspannung, type Spannungsbild } from '../netzspannung';
import './NetzspannungBlatt.css';

const [SEHR_NIEDRIG, NIEDRIG, HOCH, SEHR_HOCH] = GRENZEN_V;

/** Dieselben fünf Zonen für jede Phase, aus den Grenzen des Vertrags. */
const ZONEN = [
  ['sehr_niedrig', 0, aufSkala(SEHR_NIEDRIG)],
  ['niedrig', aufSkala(SEHR_NIEDRIG), aufSkala(NIEDRIG)],
  ['normal', aufSkala(NIEDRIG), aufSkala(HOCH)],
  ['hoch', aufSkala(HOCH), aufSkala(SEHR_HOCH)],
  ['sehr_hoch', aufSkala(SEHR_HOCH), 100],
] as const;
const BALKEN = `linear-gradient(90deg, ${ZONEN.map(([s, a, b]) => `var(--vp-nsp-zone-${s}) ${a}% ${b}%`).join(', ')})`;

function Kurve({ tag }: { tag: Netzspannung['tag'] }) {
  const k = tageskurve(tag);
  if (!k) return null;
  const y = (v: number) => `${((k.bis - v) / (k.bis - k.von)) * 100}%`;
  return (
    <section className="vp-nsp-tag">
      <h4>Höchste Phase heute</h4>
      <div className="vp-nsp-kurve" role="img" aria-label={`Höchste Phase heute, zuletzt ${Math.round(tag[tag.length - 1].volt)} Volt`}>
        {[SEHR_HOCH, HOCH].map((v) => (
          <div key={v} className={`vp-nsp-linie ${v === SEHR_HOCH ? 'is-sehr-hoch' : 'is-hoch'}`} style={{ top: y(v) }}>
            <span>{v}</span>
          </div>
        ))}
        <div className="vp-nsp-flaeche">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {k.stuecke.map((s, i) => (
              <polyline key={i} points={s.map(([px, py]) => `${px},${py}`).join(' ')} vectorEffect="non-scaling-stroke" />
            ))}
          </svg>
          <i className="vp-nsp-ende" style={{ left: `${k.ende[0]}%`, top: `${k.ende[1]}%` }} />
        </div>
      </div>
      <div className="vp-nsp-stunden" aria-hidden="true">
        {[0, 6, 12, 18, 24].map((h) => (
          <span key={h} style={{ left: `${(h / 24) * 100}%` }}>
            {h === 24 ? '24 Uhr' : h}
          </span>
        ))}
      </div>
    </section>
  );
}

export function NetzspannungBlatt({ stand, bild, solar }: { stand: Netzspannung; bild: Spannungsbild; solar: boolean }) {
  return (
    <div className="vp-nsp">
      <div className="vp-nsp-kopf">
        {bild.lampe && <span className={`vp-nsp-lampe is-${bild.lampe}`} aria-hidden="true" />}
        <div>
          <p className="vp-nsp-titel">{bild.kurz}</p>
          <p className="vp-nsp-quelle">{bild.veraltet ? bild.quelle : `${bild.quelle} · ${bild.alter}`}</p>
        </div>
      </div>
      <ul className="vp-nsp-phasen">
        {bild.phasen.map((p) => (
          <li key={p.phase} className={p.stufe ? `is-${p.stufe}` : undefined}>
            <span className="vp-nsp-phase">{p.phase}</span>
            <span className="vp-nsp-volt">
              {p.volt == null ? <span className="vp-nsp-fehlt">fehlt</span> : <>{p.volt}<small> V</small></>}
            </span>
            <span className={`vp-nsp-balken${p.stufe ? '' : ' is-ohne'}`} style={p.stufe ? { background: BALKEN } : undefined} aria-hidden="true">
              {p.stufe && <i style={{ left: `${aufSkala(p.volt!)}%` }} />}
            </span>
            <span className="vp-nsp-wort">{p.stufe ? STUFEN_WORT[p.stufe] : ''}</span>
          </li>
        ))}
      </ul>
      {!bild.veraltet && (
        <div className="vp-nsp-skala" aria-hidden="true">
          <div>
            {GRENZEN_V.map((v) => (
              <span key={v} style={{ left: `${aufSkala(v)}%` }}>{v}</span>
            ))}
          </div>
        </div>
      )}
      {solar && (
        <p className="vp-nsp-satz">
          Mittags hebt Solarstrom oft die Spannung im Ortsnetz. Über {SEHR_HOCH} V kann Ihr Wechselrichter zum Schutz
          abschalten.
        </p>
      )}
      <Kurve tag={stand.tag} />
    </div>
  );
}
