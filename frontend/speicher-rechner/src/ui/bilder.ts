/** Die gezeichneten Bilder: Gewinn je Größe, Jahresverlauf, ein Tag. */
import { SLOTS_JE_TAG, type Einzelheiten, type Groessenergebnis, type Reihe } from "../typen";
import { eur, kwh, tagesname, z0, z1 } from "./format";

export function balken(groessen: Groessenergebnis[], gewaehlt: number | null, empfohlen: number | null, fastGleich: number[]) {
  let max = 1, min = 0;
  for (const g of groessen) {
    max = Math.max(max, g.gewinnEur);
    min = Math.min(min, g.gewinnEur);
  }
  // sehr große Verluste würden die Gewinne auf eine Linie drücken; die Säulen enden dann unten
  min = Math.max(min, -max * 0.9 - (max < 2 ? 1e9 : 0));
  if (max < 2) max = -min * 0.05;
  const spanne = max - min || 1, nulllinie = (max / spanne) * 100;
  const dicht = groessen.length > 12;
  const saeulen = groessen.map((g, i) => {
    const wert = Math.max(g.gewinnEur, min);
    const oben = wert >= 0 ? nulllinie - (wert / spanne) * 100 : nulllinie;
    const hoch = (Math.abs(wert) / spanne) * 100;
    const an = g.kwh === gewaehlt;
    const klasse = [an && "an", fastGleich.includes(g.kwh) && "gut", g.gewinnEur < 0 && "minus"].filter(Boolean).join(" ");
    const name = `${kwh(g.kwh)}: ${g.gewinnEur < 0 ? "Verlust" : "Gewinn"} ${eur(Math.abs(g.gewinnEur))}${g.kwh === empfohlen ? ", empfohlen" : ""}`;
    // bei vielen Größen nur jede zweite beschriften, sonst laufen die Zahlen ineinander
    const schild = !dicht || an || i % 2 === 0 ? z0(g.kwh) : "&nbsp;";
    return `<button type="button" class="${klasse}" data-f="g-${g.kwh}" data-g="${g.kwh}" ${empfohlen === null ? "disabled" : `aria-pressed="${an}"`} aria-label="${name}">
<span class="fl"><i style="top:${oben.toFixed(1)}%;height:${Math.max(hoch, 0.8).toFixed(1)}%"></i>${an ? `<em style="top:${Math.max(0, oben).toFixed(1)}%">${eur(g.gewinnEur)}</em>` : ""}<u style="top:${nulllinie.toFixed(1)}%"></u></span><span class="gr" aria-hidden="true">${schild}</span></button>`;
  });
  return `<figure class="bal"><figcaption>Gewinn nach 15 Jahren je Größe</figcaption><div class="rollen"><div class="saeulen" role="group" aria-label="Speichergrößen vergleichen">${saeulen.join("")}</div></div><p class="hin">Speichergröße in kWh, nutzbar.${empfohlen === null ? "" : " Tippen Sie eine Größe an."}</p></figure>`;
}

export function jahresbild(last: Reihe, breite: number) {
  const tage: number[] = [];
  let max = 0;
  for (let t = 0; t < 365; t++) {
    let x = 0;
    for (let j = 0; j < SLOTS_JE_TAG; j++) x = Math.max(x, last[t * SLOTS_JE_TAG + j]);
    tage.push(x);
    max = Math.max(max, x);
  }
  const w = Math.max(240, breite), h = 64, je = w / 365;
  const d = tage.map((v, i) => `M${((i + 0.5) * je).toFixed(1)} ${h}V${(h - (v / (max || 1)) * (h - 6)).toFixed(1)}`).join("");
  const titel = `Höchste Leistung je Tag, im Jahr höchstens ${z0(max)}\u00a0kW`;
  return `<div class="lab">${titel}</div><svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${titel}"><path d="${d}" class="jt" style="stroke-width:${Math.max(1, je * 0.7).toFixed(2)}"/></svg>`;
}

/** Der Tag mit der höchsten Last nach Abzug der Sonne. */
export function hoechsterTag(netzOhneKw: Float32Array) {
  let max = -Infinity, tag = 0;
  netzOhneKw.forEach((v, i) => {
    if (v > max) {
      max = v;
      tag = Math.floor(i / SLOTS_JE_TAG);
    }
  });
  return tag;
}

export function tagesbild(d: Einzelheiten, tag: number, jahr: number, zielKw: number | undefined, breite: number) {
  const w = Math.max(260, breite), h1 = 170, h2 = 70, l = 34, r = 4, pw = w - l - r;
  const von = tag * SLOTS_JE_TAG;
  const ohne = Array.from(d.netzOhneKw.subarray(von, von + SLOTS_JE_TAG));
  const mit = Array.from(d.netzKw.subarray(von, von + SLOTS_JE_TAG));
  let max = Math.max(1, ...ohne, ...mit), min = Math.min(0, ...ohne, ...mit);
  const spanne = max - min;
  const schritt = spanne > 120 ? 50 : spanne > 50 ? 25 : spanne > 20 ? 10 : spanne > 8 ? 5 : 2;
  max = Math.ceil(max / schritt) * schritt;
  min = Math.floor(min / schritt) * schritt;
  const x = (i: number) => l + (i / SLOTS_JE_TAG) * pw;
  const y = (v: number) => 8 + ((max - v) / (max - min)) * (h1 - 16);
  const stufen = (b: number[]) =>
    b.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}L${x(i + 1).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  let gitter = "";
  for (let v = min; v <= max + 1e-9; v += schritt)
    gitter += `<line x1="${l}" x2="${w - r}" y1="${y(v)}" y2="${y(v)}" class="${v === 0 ? "n0" : "gl"}"/><text x="${l - 6}" y="${y(v) + 4}" text-anchor="end">${v < 0 ? `−${z0(-v)}` : z0(v)}</text>`;
  const stand = (i: number) => (h2 - 4 - (d.standKwh[Math.max(0, von + i)] / d.kwh) * (h2 - 12)).toFixed(1);
  let flaeche = `M${l} ${h2}`;
  for (let i = -1; i < SLOTS_JE_TAG; i++) flaeche += `L${x(i + 1).toFixed(1)} ${stand(i)}`;
  flaeche += `L${x(SLOTS_JE_TAG)} ${h2}Z`;
  const uhr = [0, 6, 12, 18, 24]
    .map((u) => `<text x="${x(u * 4)}" y="${h2 + 16}" text-anchor="${u === 0 ? "start" : u === 24 ? "end" : "middle"}">${u} Uhr</text>`)
    .join("");
  const name = tagesname(jahr, tag);
  const ziel = zielKw !== undefined && zielKw < max ? `<line x1="${l}" x2="${w - r}" y1="${y(zielKw)}" y2="${y(zielKw)}" class="zi"/>` : "";
  return `<div class="legende"><span><i class="l1"></i>Netz ohne Speicher, höchstens ${z1(Math.max(...ohne))}\u00a0kW</span><span><i class="l2"></i>Netz mit Speicher, höchstens ${z1(Math.max(...mit))}\u00a0kW</span>${ziel && `<span><i class="zi"></i>Ziel ${z0(zielKw!)}\u00a0kW</span>`}</div>
<div class="lab">Strom aus dem Netz in kW, unter null eingespeist</div>
<svg width="${w}" height="${h1}" viewBox="0 0 ${w} ${h1}" role="img" aria-label="Strom aus dem Netz am ${name}">${gitter}${ziel}<path d="${stufen(ohne)}" class="l1"/><path d="${stufen(mit)}" class="l2"/></svg>
<div class="lab">Ladestand des Speichers in kWh</div>
<svg width="${w}" height="${h2 + 20}" viewBox="0 0 ${w} ${h2 + 20}" role="img" aria-label="Ladestand des Speichers am ${name}"><line x1="${l}" x2="${w - r}" y1="${h2}" y2="${h2}" class="n0"/><text x="${l - 6}" y="12" text-anchor="end">${z0(d.kwh)}</text><text x="${l - 6}" y="${h2}" text-anchor="end">0</text><path d="${flaeche}" class="so"/>${uhr}</svg>`;
}
