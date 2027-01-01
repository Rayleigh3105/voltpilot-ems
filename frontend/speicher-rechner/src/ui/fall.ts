/** Macht aus den Angaben den Fall, den der Rechenkern rechnet. */
import { aufJahresverbrauch, mische } from "../reihen";
import { SLOTS, type Fall, type Netzentgelt, type Reihe, type Speicherangebot } from "../typen";
import { zahl, type Angaben, type Art, type Betrieb, type Daten, type Messung } from "./angaben";

const WAERMEPUMPE_KWH = 4000;
const EAUTO_KWH = 2000;
export const ZUSATZ_KWH = { waermepumpe: WAERMEPUMPE_KWH, eauto: EAUTO_KWH };
const RESERVE_ANTEIL = 0.2;
/** Unter dieser Anlagenleistung gilt für neue Anlagen die feste Einspeisegrenze, ab ihr Fernsteuerung. */
const GRENZE_BIS_KWP = 100;
/** Bis zu dieser Leistung gilt die Vergütung für kleine Anlagen. */
const KLEINANLAGE_KWP = 20;

export function netzentgelt(b: Betrieb, daten: Daten): Netzentgelt | null {
  if (b.netz === "eigen") {
    const lp = zahl(b.eigenLp), ap = zahl(b.eigenAp);
    // auf der Rechnung steht nur der Preisast, der für den Betrieb gilt; er gilt für beide
    return lp === null || ap === null ? null : { lp1: lp, ap1: ap / 100, lp2: lp, ap2: ap / 100 };
  }
  return daten.werte.netze.betreiber.find((n) => n.id === b.netz)![b.ebene];
}

/** Abgaben und Steuern je kWh eines Betriebs, netto, ohne Netz und Beschaffung. */
export function abgabenBetrieb(b: Betrieb, daten: Daten): number {
  const a = daten.werte.abgaben;
  return a.kwkg.wert + a.offshore.wert + a.besondereNetznutzung.wert + a.konzessionSondervertrag.wert +
    (b.produzierend ? a.stromsteuerProduzierendesGewerbe.wert : a.stromsteuer.wert);
}

/** Messwerte vom Netzanschluss mit Einspeisung: Verbrauch und Überschuss getrennt. */
function netto(bezug: Reihe, einspeisung: Reihe) {
  const last = new Float32Array(SLOTS), solar = new Float32Array(SLOTS);
  for (let i = 0; i < SLOTS; i++) {
    const d = bezug[i] - einspeisung[i];
    if (d > 0) last[i] = d;
    else solar[i] = -d;
  }
  return { last, solar };
}

/** Die Solarwerte stecken schon in den Messwerten; eine gerechnete Anlage käme doppelt dazu. */
export const solarInMesswerten = (m: Messung | null) => !!m && m.solarStandort === true;

function solarertrag(region: string, dach: string, kwp: number, daten: Daten): Float32Array {
  const r = (richtung: string) => daten.reihen[`solar-${region}-${richtung}`];
  return dach === "ost-west" ? mische([[r("o"), kwp / 2], [r("w"), kwp / 2]]) : mische([[r(dach), kwp]]);
}

function verbrauch(a: Angaben, daten: Daten, messung: Messung | null): { last: Reihe; ueberschuss: Float32Array | null } {
  if (messung) {
    if (messung.solarStandort && messung.einspeisung) {
      const n = netto(messung.bezug.last, messung.einspeisung.last);
      return { last: n.last, ueberschuss: n.solar };
    }
    return { last: messung.bezug.last, ueberschuss: null };
  }
  if (a.art === "betrieb") {
    return { last: aufJahresverbrauch(daten.reihen[a.betrieb.muster], a.betrieb.mwh * 1000), ueberschuss: null };
  }
  const h = a.haus;
  const teil = (reihe: string, kwh: number) => aufJahresverbrauch(daten.reihen[reihe], kwh);
  return {
    last: mische([
      [teil(`haushalt-${h.zeit}`, h.kwh), 1],
      [teil("waermepumpe", h.waermepumpe ? WAERMEPUMPE_KWH : 0), 1],
      [teil("eauto", h.eauto ? EAUTO_KWH : 0), 1],
    ]),
    ueberschuss: null,
  };
}

function speicher(art: Art, faktor: number, daten: Daten): Speicherangebot {
  const { zins: _zins, jahre: _jahre, ...technik } = daten.werte.annahmen[art === "haus" ? "haushalt" : "gewerbe"];
  const preise = daten.werte.speicher[art === "haus" ? "haushalt" : "gewerbe"];
  return { ...technik, preisfaktor: faktor / 100, preisstuetzen: preise.preisstuetzen as [number, number][] };
}

/** null: eigene Netzpreise fehlen noch oder sind keine Zahlen. */
export function baueFall(a: Angaben, daten: Daten, messung: Messung | null): Fall | null {
  const { werte, reihen } = daten;
  const x = a.art === "haus" ? a.haus : a.betrieb;
  const betrieb = a.art === "betrieb" ? a.betrieb : null;
  const netz = betrieb ? netzentgelt(betrieb, daten) : undefined;
  if (netz === null) return null;

  const { last, ueberschuss } = verbrauch(a, daten, messung);
  const gemessen = solarInMesswerten(messung);
  const solar = gemessen ? ueberschuss ?? new Float32Array(SLOTS) : solarertrag(x.region, x.dach, x.pv, daten);
  const laeuftSchon = gemessen || x.anlage === "alt";
  const ct = laeuftSchon
    ? x.verguetungCt / 100
    : betrieb && x.pv >= KLEINANLAGE_KWP
      ? werte.eeg.anzulegenderWertGewerbe.wert
      : werte.eeg.einspeiseverguetungUnter20Kw.wert;

  const basis = x.boersenjahr === "basis" ? werte.basisjahr : werte.gegenprobejahr;
  const andere = x.boersenjahr === "basis" ? werte.gegenprobejahr : werte.basisjahr;
  const dyn = x.vertrag === "dyn";
  const bezugspreis: Fall["bezugspreis"] = betrieb
    ? dyn
      ? { art: "boerse", aufschlagEurJeKwh: abgabenBetrieb(betrieb, daten) + werte.strompreis.gewerbeVertrieb.wert, umsatzsteuer: 0 }
      : { art: "fest", eurJeKwh: x.ct / 100 + abgabenBetrieb(betrieb, daten) }
    : dyn
      ? { art: "boerse", aufschlagEurJeKwh: werte.strompreis.haushaltBoerseAufschlag.wert * (1 + werte.abgaben.umsatzsteuer.wert), umsatzsteuer: werte.abgaben.umsatzsteuer.wert }
      : { art: "fest", eurJeKwh: x.ct / 100 };

  const annahmen = werte.annahmen[betrieb ? "gewerbe" : "haushalt"];
  return {
    last,
    solar,
    boerse: reihen[`boerse${basis}`],
    boerseGegenprobe: reihen[`boerse${andere}`],
    bezugspreis,
    netz,
    verguetung: { eurJeKwh: ct, nichtsBeiNegativemPreis: !laeuftSchon && werte.eeg.nichtsBeiNegativemPreis.wert },
    einspeisegrenzeKw: !laeuftSchon && x.pv < GRENZE_BIS_KWP
      ? werte.eeg.einspeisegrenzeAnteilUnter100Kw.wert * x.pv
      : undefined,
    speicher: speicher(a.art, x.faktor, daten),
    zins: annahmen.zins,
    jahre: annahmen.jahre,
    aufgaben: {
      solar: x.solarNutzen,
      spitze: !!betrieb && betrieb.lastspitzen,
      guenstigLaden: dyn && x.guenstigLaden,
    },
    reserveAnteil: x.reserve ? RESERVE_ANTEIL : 0,
  };
}
