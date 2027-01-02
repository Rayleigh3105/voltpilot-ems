/** Das Speicher-Ziel im Blatt Speicher: Auswahl mit Vorschau und das laufende Ziel. */
import { useEffect, useState } from 'react';
import type { SteuerungVorschau, ZielBand, ZielSlot } from '../api';
import {
  zielFolge,
  zielGrundSatz,
  zielKnopf,
  zielSocSchritt,
  zielSocStandard,
  zielStandWort,
  zielUhr,
  zielZeitGrenzen,
  zielZeitSchritt,
  zielZeitStandard,
  type ZielLauf,
} from '../speicherZiel';
import { Ic } from './Ic';
import { fPct } from './zeit';

/** Die Vorschau rechnet den ganzen Fahrplan: sie wartet, bis die Auswahl kurz ruht. */
const VORSCHAU_RUHE_MS = 700;

export interface ZielPunkt {
  ms: number;
  /** ct/kWh */
  preis: number | null;
  pvKw: number | null;
  ladeKw: number | null;
  socPct: number | null;
}

export const ausVorschauSlots = (slots: ZielSlot[]): ZielPunkt[] =>
  slots.map((s) => ({
    ms: Date.parse(s.time),
    preis: s.priceEurMwh == null ? null : s.priceEurMwh / 10,
    pvKw: s.pvKw,
    ladeKw: s.batteryKw,
    socPct: s.socPct,
  }));

const SLOT_MS = 15 * 60_000;
/** Breite vor der ersten Messung. */
const B_START = 320;
const H_OBEN = 38;
const H_UNTEN = 48;
const H = H_OBEN + H_UNTEN + 22;

/**
 * Preis (oder Sonne) oben, Ladestand unten, das Ziel als Marke: von jetzt bis eine Stunde nach der
 * Uhrzeit. Ladende Viertelstunden sind hervorgehoben.
 */
export function ZielBild({ punkte, nowMs, endsMs, socPct, sonne }: {
  punkte: ZielPunkt[];
  nowMs: number;
  endsMs: number;
  socPct: number;
  /** Oben steht die Sonne statt des Preises (nur Sonnenstrom lädt). */
  sonne: boolean;
}) {
  // Eine Einheit ist ein Pixel: eine feste viewBox würde die Beschriftung mit der Blattbreite vergrößern.
  const [B, setB] = useState(B_START);
  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  useEffect(() => {
    if (!svg) return;
    const uebernimm = () => { if (svg.clientWidth > 0) setB(svg.clientWidth); };
    uebernimm();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(uebernimm);
    ro.observe(svg);
    return () => ro.disconnect();
  }, [svg]);
  const bis = endsMs + 4 * SLOT_MS;
  const sicht = punkte.filter((p) => p.ms >= nowMs - SLOT_MS && p.ms < bis);
  if (sicht.length < 2) return null;
  // Links beginnt die erste Viertelstunde, die es gibt: eine Vorschau ohne die laufende ließe sonst eine Lücke.
  const von = sicht[0].ms;
  const x = (ms: number) => ((ms - von) / (bis - von)) * B;
  const oben = sicht.map((p) => (sonne ? p.pvKw : p.preis));
  const max = Math.max(0.1, ...oben.map((v) => v ?? 0));
  const breite = Math.max(1, x(von + SLOT_MS) - 1);
  const y = (soc: number) => H_OBEN + 8 + (1 - soc / 100) * H_UNTEN;
  const linie = sicht
    .filter((p) => p.socPct != null)
    .map((p) => `${x(p.ms + SLOT_MS).toFixed(1)},${y(p.socPct as number).toFixed(1)}`)
    .join(' ');
  const zx = x(endsMs);
  const anker = zx > B - 30 ? 'end' : 'middle';
  return (
    <div className="zielrahmen">
    <span className="zielachse" aria-hidden="true">
      <span style={{ height: H_OBEN }}><Ic n={sonne ? 'sun' : 'euro'} s={16} /></span>
      <span style={{ height: H_UNTEN + 8 }}><Ic n="battery" s={16} /></span>
    </span>
    <svg ref={setSvg} className="zielbild" viewBox={`0 0 ${B} ${H}`} height={H} role="img"
      aria-label={`${sonne ? 'Sonne' : 'Strompreis'} und Ladestand bis ${zielUhr(endsMs, nowMs)}, Ziel ${fPct(socPct)}`}>
      {sicht.map((p, i) => {
        const h = (Math.max(0, oben[i] ?? 0) / max) * H_OBEN;
        const laedt = (p.ladeKw ?? 0) > 0.05 && p.ms < endsMs;
        return (
          <rect key={p.ms} className={`${sonne ? 'sonne' : 'preis'}${laedt ? ' laedt' : ''}`}
            x={x(p.ms)} y={H_OBEN - Math.max(laedt ? 3 : 1, h)} width={breite} height={Math.max(laedt ? 3 : 1, h)} />
        );
      })}
      <polyline className="soc" points={linie} />
      <line className="marke" x1={zx} x2={zx} y1={4} y2={H - 14} />
      <circle className="marke-punkt" cx={zx} cy={y(socPct)} r={4} />
      <text className="marke-text" x={zx - 6} y={Math.max(y(socPct) - 7, H_OBEN + 10)} textAnchor="end">{fPct(socPct)}</text>
      <text x={0} y={H - 2}>jetzt</text>
      <text x={zx} y={H - 2} textAnchor={anker}>{zielUhr(endsMs, nowMs)}</text>
    </svg>
    </div>
  );
}

function Stufe({ name, wert, kleinerAus, groesserAus, onStufe }: {
  name: string; wert: string; kleinerAus: boolean; groesserAus: boolean; onStufe: (r: 1 | -1) => void;
}) {
  return (
    <div className="prow">
      <span>{name}</span>
      <span className="stp" role="group" aria-label={name}>
        <button type="button" aria-label={`${name}: weniger`} disabled={kleinerAus} onClick={() => onStufe(-1)}>
          <Ic n="minus" s={18} />
        </button>
        <output aria-live="polite">{wert}</output>
        <button type="button" aria-label={`${name}: mehr`} disabled={groesserAus} onClick={() => onStufe(1)}>
          <Ic n="plus" s={18} />
        </button>
      </span>
    </div>
  );
}

export function ZielAuswahl({ band, nowMs, socJetzt, start, busy, vorschau, onSetzen }: {
  band: ZielBand;
  socJetzt: number | null;
  /** Das laufende Ziel: „Ziel ändern“ beginnt bei seinen Werten. */
  start?: { socPct: number; endsMs: number } | null;
  nowMs: number;
  busy: boolean;
  vorschau: (socPct: number, endsMs: number) => Promise<SteuerungVorschau>;
  onSetzen: (socPct: number, endsMs: number) => void;
}) {
  const [soc, setSoc] = useState(() => start?.socPct ?? zielSocStandard(band));
  const [endsMs, setEndsMs] = useState(() => start?.endsMs ?? zielZeitStandard(nowMs));
  const [antwort, setAntwort] = useState<{ fuer: string; v: SteuerungVorschau | null; fehler: string | null } | null>(null);
  const grenzen = zielZeitGrenzen(nowMs);
  // Bleibt das Blatt lange offen, rückt die Uhrzeit mit dem frühesten erlaubten Wert nach.
  const ende = Math.max(endsMs, grenzen.min);
  const schluessel = `${soc}/${ende}`;

  useEffect(() => {
    let aktiv = true;
    const t = window.setTimeout(() => {
      vorschau(soc, ende).then(
        (v) => { if (aktiv) setAntwort({ fuer: `${soc}/${ende}`, v, fehler: null }); },
        (e: unknown) => {
          const satz = e instanceof Error && e.message ? e.message : 'Die Vorschau ist gerade nicht erreichbar.';
          if (aktiv) setAntwort({ fuer: `${soc}/${ende}`, v: null, fehler: satz });
        },
      );
    }, VORSCHAU_RUHE_MS);
    return () => { aktiv = false; window.clearTimeout(t); };
    // `vorschau` wechselt mit jedem Rendern der Seite; gefragt wird nur bei neuer Auswahl.
  }, [soc, ende]);

  const jetzt = antwort?.fuer === schluessel ? antwort : null;
  const folge = jetzt?.v ? zielFolge(jetzt.v, soc, ende, nowMs, socJetzt) : null;
  const z = jetzt?.v?.speicherZiel;
  return (
    <>
      <Stufe name="Ladestand" wert={fPct(soc)} kleinerAus={soc <= band.minSocPct} groesserAus={soc >= band.maxSocPct}
        onStufe={(r) => setSoc((s) => zielSocSchritt(s, r, band))} />
      <Stufe name="Fertig um" wert={zielUhr(ende, nowMs)} kleinerAus={ende <= grenzen.min} groesserAus={ende >= grenzen.max}
        onStufe={(r) => setEndsMs(zielZeitSchritt(ende, r, nowMs))} />
      {!jetzt && <p className="leise" role="status">Vorschau wird gerechnet …</p>}
      {jetzt && !folge && (
        <p className="leise" role="status">
          {jetzt.fehler ?? jetzt.v?.grund ?? 'Für diese Auswahl gibt es gerade keine Vorschau.'} Sie können das Ziel trotzdem setzen.
        </p>
      )}
      {folge?.hinweis && <div className="warn-note" role="status"><Ic n="info" s={18} /><span>{folge.hinweis}</span></div>}
      {z && <ZielBild punkte={ausVorschauSlots(z.slots)} nowMs={nowMs} endsMs={ende} socPct={soc} sonne={z.limitedBy === 'nur_sonnenstrom'} />}
      {folge && <p className="leise" style={{ color: 'var(--c-fg)' }}>{folge.satz}</p>}
      <button type="button" className="btn" disabled={busy || !jetzt} onClick={() => onSetzen(soc, ende)}>
        <Ic n="check" s={18} />
        {busy ? 'Wird gesendet …' : folge?.knopf ?? zielKnopf(soc, ende, nowMs, socJetzt)}
      </button>
    </>
  );
}

export function ZielLaufBlock({ lauf, nowMs, socJetzt, punkte }: {
  lauf: ZielLauf;
  nowMs: number;
  socJetzt: number | null;
  punkte: ZielPunkt[];
}) {
  const grund = lauf.grund;
  return (
    <div className="blk zielblk" data-testid="speicher-ziel">
      <h3>Ihr Ziel <span className={`pill ${lauf.stand === 'knapp' ? 'wait' : 'hand'}`}><i />{zielStandWort(lauf)}</span></h3>
      <p className="zielzahl">
        <b>{fPct(lauf.socPct)}</b>
        <span>bis {zielUhr(lauf.endsMs, nowMs)}{socJetzt != null ? `, jetzt ${fPct(socJetzt)}` : ''}</span>
      </p>
      {grund && <div className="warn-note" role="status"><Ic n="info" s={18} /><span>{grund}</span></div>}
      <ZielBild punkte={punkte} nowMs={nowMs} endsMs={lauf.endsMs} socPct={lauf.socPct} sonne={grund === zielGrundSatz('nur_sonnenstrom')} />
      {lauf.ladezeitFolgt && <p className="leise">Die Ladezeit folgt mit den Preisen für morgen.</p>}
      <p className="leise">Danach wieder Smart. „Smart“ beendet das Ziel sofort.</p>
    </div>
  );
}
