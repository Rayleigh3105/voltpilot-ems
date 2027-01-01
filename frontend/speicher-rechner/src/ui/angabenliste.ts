/** Die Angaben in Worten, für den Bericht und die Anfrage. */
import { solarInMesswerten, ZUSATZ_KWH } from "./fall";
import type { Angaben, Daten, Messung } from "./angaben";
import { kwh, z0, z1 } from "./format";
import { regionsname } from "./urteil";

export const MUSTER = { industrie: "Industriebetrieb", lager: "Lagerhalle", institut: "Büro und Labor" };
export const ZEIT = { abends: "Morgens und abends", tags: "Auch tagsüber" };
export const HAUSDACH = { s: "Süden", "ost-west": "Ost und West" };
export const BETRIEBSDACH = { "flach-ow": "Flachdach Ost und West", s: "Süden" };

export function angabenliste(a: Angaben, messung: Messung | null, daten: Daten): [string, string][] {
  const x = a.art === "haus" ? a.haus : a.betrieb;
  const l: [string, string][] = [["Für", a.art === "haus" ? "Zuhause" : "Betrieb"]];
  if (messung) {
    l.push(["Messwerte", `${messung.name}, ${kwh(messung.bezug.jahresverbrauchKwh)} im Jahr (Einheit ${messung.bezug.einheit})`]);
    l.push(["Standort mit Solaranlage", messung.solarStandort ? "Ja" : "Nein"]);
    if (messung.solarStandort)
      l.push(["Einspeisung", messung.einspeisung ? `${messung.einspeiseName}, ${kwh(messung.einspeisung.jahresverbrauchKwh)} im Jahr` : "keine Werte"]);
  } else if (a.art === "haus") {
    l.push(["Stromverbrauch", `${kwh(a.haus.kwh)} im Jahr, ${ZEIT[a.haus.zeit]}`]);
    if (a.haus.waermepumpe) l.push(["Wärmepumpe", `+ ${kwh(ZUSATZ_KWH.waermepumpe)} im Jahr`]);
    if (a.haus.eauto) l.push(["E-Auto", `+ ${kwh(ZUSATZ_KWH.eauto)} im Jahr`]);
  } else l.push(["Beispiel-Lastgang", `${MUSTER[a.betrieb.muster]}, ${kwh(a.betrieb.mwh * 1000)} im Jahr`]);

  l.push(["Region", regionsname(daten, x.region)!]);
  if (!solarInMesswerten(messung)) {
    const dach = a.art === "haus" ? HAUSDACH[a.haus.dach] : BETRIEBSDACH[a.betrieb.dach];
    l.push(["Solaranlage", x.pv ? `${z0(x.pv)} kWp, ${dach}` : "keine"]);
    if (x.pv) l.push(["Inbetriebnahme", x.anlage === "neu" ? `ab ${daten.werte.jahr}` : `läuft schon, ${z1(x.verguetungCt)} ct/kWh Vergütung`]);
  }
  l.push(["Stromvertrag", x.vertrag === "dyn" ? (a.art === "haus" ? "Dynamischer Tarif" : "Börsenpreis") : `Fester Preis, ${z1(x.ct)} ct/kWh`]);
  if (x.vertrag === "dyn") l.push(["Börsenpreise aus dem Jahr", String(x.boersenjahr === "basis" ? daten.werte.basisjahr : daten.werte.gegenprobejahr)]);
  if (a.art === "betrieb") {
    const netz = daten.werte.netze.betreiber.find((n) => n.id === a.betrieb.netz);
    l.push(["Netzbetreiber", netz
      ? `${netz.name}, ${a.betrieb.ebene === "niederspannung" ? "Niederspannung" : "Umspannung"}`
      : `eigene Preise: ${a.betrieb.eigenLp} €/kW, ${a.betrieb.eigenAp} ct/kWh`]);
    l.push(["Stromsteuer", a.betrieb.produzierend ? "ermäßigt (produzierendes Gewerbe, Landwirtschaft)" : "voll"]);
  }
  const aufgaben = [
    a.art === "betrieb" && a.betrieb.lastspitzen && "Lastspitzen kappen",
    x.solarNutzen && (x.pv > 0 || solarInMesswerten(messung)) && "Solarstrom selbst nutzen",
    x.vertrag === "dyn" && x.guenstigLaden && "Günstig laden",
    x.reserve && "Reserve für Stromausfall",
  ].filter(Boolean);
  l.push(["Aufgaben", aufgaben.join(", ") || "keine"]);
  l.push(["Speicherpreis", `${z0(x.faktor)} % des Marktpreises`]);
  return l;
}
