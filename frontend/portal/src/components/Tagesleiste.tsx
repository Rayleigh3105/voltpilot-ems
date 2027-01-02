import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { chartTheme } from '../chartTheme';
import { useContainerWidth } from '../useContainerWidth';
import type { VorgabeSpur } from '../erzeuger';
import type { Betrieb } from '../leitungsplan';
import { uhrzeit, VIERTEL_MS, type Tag } from '../tagesleiste';

/** Breite des Wortes „Grenze“ und sein Abstand zum Fenster, der auch den Knauf des Zeitmarkers freihält. */
const WORT_BREITE = 40;
const WORT_ABSTAND = 10;

/**
 * **Die Tagesleiste** unter dem Energiefluss (Konzept
 * `docs/konzepte/cockpit-tagesfilm`): ein ruhiges Bild des heutigen Tages.
 * Links von „Jetzt“ stehen Messwerte, rechts der Plan (grau hinterlegt,
 * gestrichelt). Was die Leiste zeigt, folgt dem Betriebsmodell:
 *
 * - Eigenverbrauch: PV als Fläche, Verbrauch als Linie.
 * - Marktoptimierung: Börsenpreis je Viertelstunde (grün Laden, rot Verkaufen
 *   laut Plan), darunter Speicher laden und abgeben.
 * - Lastspitzenkappung: Netzbezug, Ziel als Linie.
 *
 * Bei einer Erzeugeranlage (EZ-8) kommen darunter die Spuren der Vorgaben dazu - Netzbetreiber und
 * Direktvermarkter (bzw. „Anlage selbst“), je Viertelstunde, in der die Vorgabe galt.
 *
 * Bedienung (Konzept b1, 20.10.2026): ein Finger wählt nur durch einen Tipp -
 * wer über die Leiste wischt, scrollt die Seite (`touch-action: pan-y`), statt
 * versehentlich die Uhrzeit zu verschieben. Die Maus darf ziehen. Dazu
 * Pfeiltasten (Umschalt = Stunde), Pos1/Ende und die Knöpfe ‹ › der Bühne.
 */
/** So weit darf sich ein Finger zwischen Aufsetzen und Loslassen bewegen, damit es ein Tipp bleibt. */
const TIPP_PX = 10;
/**
 * Lastspitze: die Skala reicht mindestens so weit über das Ziel. Bleibt der Netzbezug weit darunter (der
 * gute Fall), stünde die Ziel-Linie sonst am oberen Rand - „Ziel“ würde abgeschnitten und die Linie
 * liefe durch „Netzbezug“.
 */
const ZIEL_LUFT = 1.3;
/** Ab dieser Breite passt „folgt“ bzw. „wird nachgeliefert“ in die Schraffur; schmaler spricht nur die Farbe. */
const FOLGT_KURZ_PX = 30;
const FOLGT_LANG_PX = 110;

export function Tagesleiste({
  tag,
  betrieb,
  q,
  heute,
  zielKw = null,
  zielWort = 'Ziel',
  zielSpanne = null,
  vorgaben = null,
  hatSpeicher = true,
  folgtAb = null,
  onQ,
}: {
  tag: Tag;
  betrieb: Betrieb;
  q: number;
  /** „Heute · kWh“: rechts von jetzt gibt es nichts zu wählen. */
  heute: boolean;
  zielKw?: number | null;
  zielWort?: string;
  /** Gilt das Ziel nur von `von` bis `bis` (ms), steht die Linie nur dort. */
  zielSpanne?: { von: number; bis: number } | null;
  /** Erzeugeranlage: je Urheber eine Spur unter dem Bild (`erzeuger.ts` `vorgabeSpuren`). */
  vorgaben?: VorgabeSpur[] | null;
  /** Ohne Speicher entfällt beim Börsenpreis die Spur darunter. */
  hatSpeicher?: boolean;
  /** Ab hier bis jetzt sind die Messwerte noch unterwegs: blau schraffiert „wird nachgeliefert“ statt einer Lücke. */
  folgtAb?: Date | null;
  onQ: (q: number) => void;
}) {
  const [ref, breite] = useContainerWidth<HTMLDivElement>();
  // Maus: ziehen wählt laufend. Finger/Stift: nur ein Tipp (Loslassen nahe am Aufsetzpunkt).
  const ziehen = useRef(false);
  const tipp = useRef<{ x: number; y: number } | null>(null);
  const T = chartTheme();
  const N = tag.viertel.length;
  const w = Math.max(240, Math.round(breite || 320));
  const SPUR = 18;
  const zusatz = (vorgaben?.length ?? 0) * SPUR;
  // Mit Vorgaben (Erzeugeranlage) steht oben nur der Börsenpreis als schmales Band, darunter die Spuren.
  const base = zusatz ? 30 : 70;
  const h = 18 + base + zusatz;
  // Die Achse rückt unter die Spuren der Vorgaben.
  const achse = base + zusatz;
  const top = 6;
  const X = (i: number) => ((i + 0.5) * w) / N;
  const jetztX = ((tag.jetzt + 1) * w) / N;
  const ende = heute ? tag.jetzt : N - 1;
  const folgtX = folgtAb ? Math.max(0, ((folgtAb.getTime() - tag.beginn) / (N * VIERTEL_MS)) * w) : jetztX;
  const folgt = jetztX - folgtX > 2 ? { x: folgtX, breite: jetztX - folgtX } : null;
  const max = heute ? tag.jetzt : N - 1;

  const qAus = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width));
    return Math.min(max, Math.floor(f * N));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const s = e.shiftKey ? 4 : 1;
    let n = q;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') n -= s;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') n += s;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = max;
    else if (e.key === 'PageUp') n += 8;
    else if (e.key === 'PageDown') n -= 8;
    else return;
    e.preventDefault();
    onQ(Math.min(max, Math.max(0, n)));
  };

  const linie = (werte: (number | null)[], von: number, bis: number, skala: number, farbe: string, strich = false) => {
    let d = '';
    let offen = false;
    for (let i = von; i <= bis; i++) {
      const v = werte[i];
      if (v == null) { offen = false; continue; }
      const y = top + (base - top) * (1 - Math.min(1, Math.max(0, v / skala)));
      d += `${offen ? 'L' : 'M'}${X(i).toFixed(1)},${y.toFixed(1)} `;
      offen = true;
    }
    return d ? <path d={d} fill="none" stroke={farbe} strokeWidth={1.6} strokeLinejoin="round" strokeDasharray={strich ? '3 3' : undefined} /> : null;
  };
  const flaeche = (werte: (number | null)[], von: number, bis: number, skala: number, farbe: string, op: number) => {
    const teile: string[] = [];
    let akt: string[] = [];
    const schliessen = () => {
      if (akt.length > 1) teile.push(`M${akt[0].split(',')[0]},${base} L${akt.join(' L')} L${akt[akt.length - 1].split(',')[0]},${base} Z`);
      akt = [];
    };
    for (let i = von; i <= bis; i++) {
      const v = werte[i];
      if (v == null) { schliessen(); continue; }
      const y = top + (base - top) * (1 - Math.min(1, Math.max(0, v / skala)));
      akt.push(`${X(i).toFixed(1)},${y.toFixed(1)}`);
    }
    schliessen();
    return teile.length ? <path d={teile.join(' ')} fill={farbe} opacity={op} /> : null;
  };

  const V = tag.viertel;
  const gem = (f: (i: number) => number | null) => V.map((_, i) => (i <= tag.jetzt ? f(i) : null));
  const pl = (f: (i: number) => number | null) => V.map((_, i) => (i >= tag.jetzt ? f(i) : null));
  const kopfX = heute ? ((q + 1) * w) / N : ((q + (q === tag.jetzt ? 0.95 : 0.5)) * w) / N;
  const skala = Math.max(0.1, tag.maxKw * 1.05);
  let spuren: JSX.Element | null = null;
  let beschriftung = 'PV und Verbrauch';

  if (zusatz) {
    // Erzeugeranlage: kein Speicher, kein Plan der Anlage - nur der Preis je Viertelstunde (wie im Bild des Konzepts).
    const preise = V.map((v, i) => (i <= tag.jetzt ? v.preisCt ?? v.planPreisCt : v.planPreisCt ?? v.preisCt));
    const pMax = Math.max(0.1, ...preise.map((p) => (p == null ? 0 : p)));
    const bw = Math.max(1, w / N - 1);
    const pH = base - top - 12;
    beschriftung = preise.some((p) => p != null) ? 'Börsenpreis' : '';
    spuren = (
      <>
        {preise.map((p, i) => {
          if (p == null || i > ende) return null;
          const hh = Math.max(1.5, (pH * Math.max(0, p)) / pMax);
          return <rect key={`p${i}`} x={X(i) - bw / 2} y={top + 12 + pH - hh} width={bw} height={hh} fill={T.neutral} opacity={i > tag.jetzt ? 0.35 : 0.7} />;
        })}
      </>
    );
  } else if (betrieb === 'markt') {
    beschriftung = 'Börsenpreis';
    const preise = V.map((v, i) => (i <= tag.jetzt ? v.preisCt ?? v.planPreisCt : v.planPreisCt ?? v.preisCt));
    const pMax = Math.max(0.1, ...preise.map((p) => (p == null ? 0 : p)));
    const bw = Math.max(1, w / N - 1);
    const pH = 22;
    const mid = 52;
    const sH = 15;
    const bMax = Math.max(0.1, ...V.map((v) => Math.abs((v.gemessen ?? v.plan)?.batt ?? 0)));
    spuren = (
      <>
        {preise.map((p, i) => {
          if (p == null || i > ende) return null;
          const r = V[i].rolle;
          const farbe = r === 'guenstig_laden' ? T.guenstig : r === 'verkaufen' ? T.discharge : T.neutral;
          const hh = Math.max(1.5, (pH * Math.max(0, p)) / pMax);
          return <rect key={`p${i}`} x={X(i) - bw / 2} y={top + pH - hh} width={bw} height={hh} fill={farbe} opacity={i > tag.jetzt ? 0.45 : 0.85} />;
        })}
        {hatSpeicher && <line x1={0} x2={w} y1={mid} y2={mid} stroke={T.axisLine} />}
        {V.map((v, i) => {
          if (i > ende) return null;
          const b = (i <= tag.jetzt ? v.gemessen : v.plan)?.batt;
          if (b == null || Math.abs(b) < 0.05) return null;
          const hb = (sH * Math.min(1, Math.abs(b) / bMax));
          return <rect key={`b${i}`} x={X(i) - bw / 2} y={b > 0 ? mid - hb : mid} width={bw} height={hb} fill={b > 0 ? T.charge : T.battDischarge} opacity={i > tag.jetzt ? 0.45 : 0.9} />;
        })}
        {hatSpeicher && <text x={2} y={base - 1} className="vp-tl-lbl">Speicher</text>}
      </>
    );
  } else if (betrieb === 'spitze') {
    beschriftung = 'Netzbezug';
    const g = (i: number) => (i <= tag.jetzt ? V[i].gemessen?.grid ?? null : V[i].plan?.grid ?? null);
    const skalaZ = zielKw != null ? Math.max(skala, zielKw * ZIEL_LUFT) : skala;
    const zy = zielKw != null ? top + (base - top) * (1 - Math.min(1, zielKw / skalaZ)) : null;
    const zeitX = (ms: number) => Math.min(w, Math.max(0, ((ms - tag.beginn) / (N * VIERTEL_MS)) * w));
    const zielVon = zielSpanne ? zeitX(zielSpanne.von) : 0;
    const zielBis = zielSpanne ? zeitX(zielSpanne.bis) : w;
    // Im Fenster steht der Zeitmarker: das Wort weicht daneben aus, rechts wenn dort Platz ist und er nicht steht.
    const rechts = zielBis + WORT_ABSTAND + WORT_BREITE <= w
      && (kopfX < zielBis || kopfX > zielBis + WORT_ABSTAND + WORT_BREITE + WORT_ABSTAND);
    spuren = (
      <>
        {linie(gem(g), 0, tag.jetzt, skalaZ, T.flowGridLine)}
        {!heute && linie(pl(g), tag.jetzt, N - 1, skalaZ, T.flowGridLine, true)}
        {zy != null && (
          <>
            <line x1={zielVon} x2={zielBis} y1={zy} y2={zy} stroke={T.plan} strokeWidth={1.2} strokeDasharray="5 3" />
            {zielSpanne ? (
              <text x={rechts ? zielBis + WORT_ABSTAND : zielVon - WORT_ABSTAND} y={zy + 3} textAnchor={rechts ? 'start' : 'end'} className="vp-tl-lbl">
                {zielWort}
              </text>
            ) : (
              <text x={zielBis - 2} y={zy - 3} textAnchor="end" className="vp-tl-lbl">{zielWort}</text>
            )}
          </>
        )}
      </>
    );
  } else {
    const pv = (i: number) => (i <= tag.jetzt ? V[i].gemessen?.pv ?? null : V[i].plan?.pv ?? null);
    const load = (i: number) => (i <= tag.jetzt ? V[i].gemessen?.load ?? null : V[i].plan?.load ?? null);
    spuren = (
      <>
        {flaeche(gem(pv), 0, tag.jetzt, skala, T.pv, 0.3)}
        {linie(gem(pv), 0, tag.jetzt, skala, T.cPv)}
        {!heute && flaeche(pl(pv), tag.jetzt, N - 1, skala, T.pv, 0.12)}
        {!heute && linie(pl(pv), tag.jetzt, N - 1, skala, T.cPv, true)}
        {linie(gem(load), 0, tag.jetzt, skala, T.cLoad)}
        {!heute && linie(pl(load), tag.jetzt, N - 1, skala, T.cLoad, true)}
      </>
    );
  }

  const text = `${uhrzeit(V[q]?.start ?? tag.beginn)} Uhr, ${heute ? 'Energie bis dahin' : q > tag.jetzt ? 'Plan und Prognose' : q === tag.jetzt ? 'jetzt' : 'gemessen'}`;
  // Was in der gewählten Viertelstunde vorgegeben war, liest der Bildschirmleser mit.
  const vorgabeText = (vorgaben ?? []).filter((sp) => q <= tag.jetzt && sp.an[q]).map((sp) => sp.name).join(', ');
  const unterwegs = folgt != null && q <= tag.jetzt && X(q) >= folgt.x && V[q]?.gemessen == null;
  const wertText = unterwegs ? `${uhrzeit(V[q]?.start ?? tag.beginn)} Uhr, wird nachgeliefert` : vorgabeText ? `${text}, Vorgabe: ${vorgabeText}` : text;

  return (
    <div
      ref={ref}
      className="vp-tl"
      style={zusatz ? { height: h } : undefined}
      role="slider"
      tabIndex={0}
      aria-label="Tageszeit"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={q}
      aria-valuetext={wertText}
      onKeyDown={onKey}
      onPointerDown={(e) => {
        if (e.pointerType !== 'mouse') {
          tipp.current = { x: e.clientX, y: e.clientY };
          return;
        }
        ziehen.current = true;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ältere Browser */ }
        onQ(qAus(e));
      }}
      onPointerMove={(e) => { if (ziehen.current) onQ(qAus(e)); }}
      onPointerUp={(e) => {
        ziehen.current = false;
        const t = tipp.current;
        tipp.current = null;
        if (t && Math.abs(e.clientX - t.x) < TIPP_PX && Math.abs(e.clientY - t.y) < TIPP_PX) onQ(qAus(e));
      }}
      onPointerCancel={() => { ziehen.current = false; tipp.current = null; }}
    >
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        {!heute && <rect x={jetztX} y={0} width={Math.max(0, w - jetztX)} height={achse + 2} rx={6} className="vp-tl-plan" />}
        {spuren}
        {folgt && (
          <g className="vp-tl-folgt">
            <defs>
              <pattern id="vp-tl-folgt-muster" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="7" height="7" fill={T.nachlieferung} />
                <line x1="0" y1="0" x2="0" y2="7" stroke={T.nachlieferungStrich} strokeWidth="3" />
              </pattern>
            </defs>
            <rect x={folgt.x} y={0} width={folgt.breite} height={base + 1} rx={4} fill="url(#vp-tl-folgt-muster)" />
            {folgt.breite > FOLGT_KURZ_PX && (
              <text x={folgt.x + folgt.breite / 2} y={16} textAnchor="middle" className="vp-tl-lbl vp-tl-folgt-lbl">
                {folgt.breite > FOLGT_LANG_PX ? 'wird nachgeliefert' : 'folgt'}
              </text>
            )}
          </g>
        )}
        {vorgaben?.map((sp, k) => {
          const y = base + 2 + k * SPUR;
          const farbe = sp.farbe === 'netz' ? T.flowGrid : sp.farbe === 'markt' ? T.cPrice : sp.farbe === 'hand' ? '#6d28d9' : T.cPv;
          const bw = w / N;
          return (
            <g key={sp.key} className={`vp-tl-vorgabe is-${sp.key}`}>
              <text x={2} y={y + 8} className="vp-tl-lbl">{sp.kurz}</text>
              <rect x={0} y={y + 10} width={w} height={6} rx={3} fill={T.grid} />
              {sp.an.map((an, i) => (an && i <= tag.jetzt ? <rect key={i} x={i * bw} y={y + 10} width={bw + 0.5} height={6} fill={farbe} /> : null))}
            </g>
          );
        })}
        {beschriftung && <text x={2} y={top + 9} className="vp-tl-lbl">{beschriftung}</text>}
        {[0, 6, 12, 18, 24].map((hr) => {
          const x = (hr * w) / 24;
          return (
            <g key={hr}>
              <line x1={x} x2={x} y1={achse + 2} y2={achse + 5} stroke={T.axisLine} />
              <text x={Math.min(w - 6, Math.max(6, x))} y={h - 2} textAnchor={hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle'} className="vp-tl-ax">
                {hr === 24 ? '24 Uhr' : hr}
              </text>
            </g>
          );
        })}
        <path d={`M${jetztX - 4},${achse + 1} L${jetztX},${achse + 6} L${jetztX + 4},${achse + 1} Z`} className="vp-tl-jetzt" />
        {!heute && !zusatz && jetztX + 60 < w && <text x={w - 4} y={base - 3} textAnchor="end" className="vp-tl-lbl">Plan</text>}
      </svg>
      <span className="vp-tl-kopf" style={{ left: kopfX }} aria-hidden="true">
        <span className="vp-tl-knauf" />
      </span>
    </div>
  );
}
