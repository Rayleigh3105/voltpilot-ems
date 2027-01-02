import type { SiteEntities } from '../api';
import { zaehlerName } from '../components/Phasenschutz';
import type { ChargingConfig } from '../ladepunkte';
import { balkenBox, type Phasenschutz } from '../phasenschutz';
import { Blatt } from './Blatt';
import { Ic } from './Ic';

/** Der eine Satz über den Ladepunkten, solange der Schutz das Laden kürzt. */
export function PhasenKarte({ satz, onWarum }: { satz: string; onWarum: () => void }) {
  return (
    <section className="card voll lq-phase" aria-label="Netzanschluss">
      <span className="lq-phase-ic" aria-hidden="true"><Ic n="gauge" s={20} /></span>
      <p role="status">{satz}</p>
      <button type="button" className="lnk" onClick={(e) => { e.currentTarget.focus(); onWarum(); }}>
        Warum?<Ic n="chevR" s={16} />
      </button>
    </section>
  );
}

const ampere = (v: number) => `${Math.round(v)} A`;

function alter(seit: string, now: Date): string {
  const s = Math.max(0, Math.round((now.getTime() - new Date(seit).getTime()) / 1000));
  if (s < 90) return `vor ${s} Sekunden`;
  return `vor ${Math.round(s / 60)} Minuten`;
}

export function PhasenBlatt({ schutz, config, entities, onClose }: {
  schutz: Phasenschutz | null; config: ChargingConfig | null; entities: SiteEntities | null; onClose: () => void;
}) {
  const now = new Date();
  const box = balkenBox(schutz, now);
  const st = box?.status ?? null;
  const sicherung = st?.fuseA ?? config?.mainFuseA ?? null;
  const p = st?.limitingPhase != null ? st.limitingPhase - 1 : null;
  const haus = p != null ? st?.houseA?.[p] ?? null : null;
  const frei = p != null ? st?.freeA?.[p] ?? null : null;
  return (
    <Blatt
      symbol="gauge"
      titel="Netzanschluss"
      unter={sicherung != null ? `Hauptsicherung ${sicherung} A je Phase` : undefined}
      onClose={onClose}
    >
      {!box || !st || sicherung == null ? (
        <p className="leise">Gerade liegen keine Werte je Phase vor.</p>
      ) : (
        <>
          <ul className="lq-phasen">
            {[0, 1, 2].map((i) => {
              const netz = st.gridA?.[i] ?? null;
              const h = st.houseA?.[i] ?? null;
              const a = st.carA?.[i] ?? null;
              const teile = h != null && a != null
                ? [['p-haus', h], ['p-auto', a]] as const
                : netz != null ? [['p-netz', netz]] as const : [];
              const wort = h != null && a != null
                ? `Haus ${ampere(h)}, Auto ${ampere(a)}`
                : netz != null ? `Netz ${ampere(netz)}` : 'keine Messung';
              return (
                <li key={i} className={p === i ? 'eng' : undefined}>
                  <b>L{i + 1}</b>
                  <span className="bahn" role="img" aria-label={`L${i + 1}: ${wort}`}>
                    {teile.map(([art, v]) => (
                      <i key={art} className={art} style={{ width: `${Math.min(100, Math.max(0, (v / sicherung) * 100))}%` }} />
                    ))}
                  </span>
                  <span className="wert">{netz != null ? ampere(netz) : '—'}</span>
                </li>
              );
            })}
          </ul>
          <p className="lq-phasen-legende">
            {st.houseA && st.carA ? (
              <><span className="p-haus">Haus</span><span className="p-auto">Auto</span></>
            ) : (
              <span className="p-netz">Netzstrom</span>
            )}
            <span>Balkenende = Hauptsicherung {sicherung} A</span>
          </p>
          {p != null && haus != null && frei != null && (
            <div className="warum">
              Auf L{p + 1} braucht das Haus gerade {ampere(haus)}.{' '}
              {frei >= 6 ? `Für das Auto bleiben dort ${ampere(frei)}.` : 'Für das Auto reicht es dort gerade nicht.'}
              <small>Sobald das Haus auf L{p + 1} weniger braucht, lädt das Auto wieder schneller.</small>
            </div>
          )}
          <p className="leise">
            Gemessen von {zaehlerName(entities)}, {alter(box.reportedAt, now)}. 10 % bleiben als Abstand frei.
            VoltPilot verringert nur das Laden und ersetzt keine Sicherung.
          </p>
        </>
      )}
    </Blatt>
  );
}
