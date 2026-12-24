import { fmtNum } from '../format';
import type { BiogasPunkt } from '../biogasLageApi';
import './BehaelterBild.css';

/** Der Behälter als Bild: die Füllung steht auf dem wahren Wert (nie aus der Null gewachsen); unbekannt = leere Hülle. */
export function BehaelterBild({ fuellung, ruehrwerk }: { fuellung: number | null; ruehrwerk: boolean }) {
  const h = 84;
  const y = fuellung == null ? h : h - (h * fuellung) / 100;
  return (
    <svg className="vp-behaelter-bild" viewBox="0 0 132 112" role="img" aria-label={fuellung == null ? 'Füllstand unbekannt' : `Behälter zu ${fmtNum(fuellung, '%', 0)} gefüllt`}>
      <defs>
        <clipPath id="vp-behaelter-clip">
          <rect x="12" y="20" width="72" height={h} rx="8" />
        </clipPath>
      </defs>
      <rect className="huelle" x="12" y="20" width="72" height={h} rx="8" />
      {fuellung != null && <rect className="fuellung" x="12" y={20 + y} width="72" height={h - y} clipPath="url(#vp-behaelter-clip)" />}
      <path className="dach" d="M12 24 Q48 0 84 24" />
      {fuellung != null && <line className="spiegel" x1="12" y1={20 + y} x2="84" y2={20 + y} />}
      {ruehrwerk && (
        <g className="ruehrwerk">
          <line x1="48" y1="6" x2="48" y2="78" />
          <line x1="38" y1="78" x2="58" y2="78" />
        </g>
      )}
      {fuellung != null && <text className="prozent" x="90" y={24 + y}>{fmtNum(fuellung, '%', 0)}</text>}
    </svg>
  );
}

/**
 * „Heute · Temperatur“: die Kurve seit Mitternacht vor dem hellen Band des üblichen Bereichs, Achse 0 bis 24 Uhr.
 * Eine Lücke bleibt eine Lücke (kein Strich über fehlende Viertelstunden).
 */
export function TemperaturKurve({ punkte, ueblich, von }: { punkte: readonly BiogasPunkt[]; ueblich: { von: number; bis: number } | null; von: string }) {
  const b = 320;
  const h = 96;
  const t0 = Date.parse(von);
  const tag = 24 * 3600 * 1000;
  const werte = punkte.map((p) => p.wert);
  const alle = ueblich ? [...werte, ueblich.von, ueblich.bis] : werte;
  if (alle.length === 0) return <p className="vp-heute-leer">Heute noch keine Temperatur.</p>;
  const lo = Math.min(...alle) - 0.3;
  const hi = Math.max(...alle) + 0.3;
  const yOf = (v: number) => 4 + (h - 8) * (1 - (v - lo) / (hi - lo));
  const xOf = (z: string) => ((Date.parse(z) - t0) / tag) * b;
  const stufe = 15 * 60 * 1000;
  const wege: string[] = [];
  let weg = '';
  let letzte = Number.NEGATIVE_INFINITY;
  for (const p of punkte) {
    const t = Date.parse(p.zeit);
    weg += `${t - letzte > stufe * 1.5 || weg === '' ? 'M' : 'L'}${xOf(p.zeit).toFixed(1)} ${yOf(p.wert).toFixed(1)} `;
    letzte = t;
  }
  if (weg) wege.push(weg.trim());
  return (
    <svg className="vp-behaelter-kurve" viewBox={`0 0 ${b} ${h}`} preserveAspectRatio="none" role="img" aria-label="Temperatur heute gegen den üblichen Bereich">
      {ueblich && <rect className="band" x="0" y={yOf(ueblich.bis)} width={b} height={Math.max(1, yOf(ueblich.von) - yOf(ueblich.bis))} />}
      {wege.map((d) => <path key={d} className="kurve" d={d} />)}
    </svg>
  );
}
