/** Der Bericht als PDF: dieselben Zahlen und Sätze wie auf der Seite. */
import type { Einzelheiten, Ergebnis, Fall, Groessenergebnis } from "../typen";
import type { Angaben, Daten, Messung } from "./angaben";
import { datum, eur, kwh, z0, z1 } from "./format";
import { Pdf } from "./pdf";
import {
  bezahltNach, empfohlen, fastGleichSatz, gegenproben, guete, herkunftMerksatz, herkunftPosten, quellen,
  rechenweg, regelSatz, ueberschrift, urteil,
} from "./urteil";

export interface Berichtsfall {
  angaben: Angaben;
  /** die Angaben in Worten, so wie der Besucher sie gewählt hat */
  liste: [string, string][];
  messung: Messung | null;
  daten: Daten;
  fall: Fall;
  ergebnis: Ergebnis;
  groesse: Groessenergebnis;
  einzelheiten: Einzelheiten;
}

export function bericht(b: Berichtsfall): Uint8Array {
  const { angaben: a, messung, daten, fall, ergebnis: e, groesse: g, einzelheiten: d } = b;
  const beste = empfohlen(e);
  const p = new Pdf();
  p.text("VoltPilot Speicher-Rechner", { groesse: 18, fett: true, abstand: 2 });
  p.text(`Datenstand ${datum(daten.werte.stand)}. Alle Werte sind eine Rechnung, keine Zusage.`, { grau: true, abstand: 12 });

  p.text(ueberschrift(a, messung, daten), { grau: true, abstand: 0 });
  if (beste.gewinnEur > 0) {
    p.text(kwh(beste.kwh), { groesse: 30, fett: true });
    p.text(fastGleichSatz(e));
  } else p.text("Ein Speicher lohnt sich hier heute nicht", { groesse: 18, fett: true });
  if (g.kwh !== beste.kwh) p.text(`Die Zahlen unten gelten für die zum Vergleich gewählte Größe von ${kwh(g.kwh)}.`, { fett: true });
  p.text(regelSatz(e));
  p.text(guete(a, messung, e, daten));

  p.ueberschrift("Ihre Angaben");
  for (const [k, v] of b.liste) p.zeile([k, v], [260]);

  p.ueberschrift(`Ergebnis für ${kwh(g.kwh)}`);
  const fakten: [string, string][] = [
    ["Ersparnis im Jahr", eur(g.ersparnisEur)],
    ["Anschaffung", eur(g.anschaffungEur)],
    ["Bezahlt nach", bezahltNach(g)],
    [`${g.gewinnEur < 0 ? "Verlust" : "Gewinn"} nach ${fall.jahre} Jahren`, eur(Math.abs(g.gewinnEur))],
    fall.netz
      ? ["Höchste Leistung", `${z0(g.jahr.spitzeKw)} statt ${z0(e.ohneSpeicher.spitzeKw)} kW`]
      : ["Aus dem Netz", `${kwh(g.jahr.bezugKwh)} statt ${kwh(e.ohneSpeicher.bezugKwh)}`],
    ["Vollzyklen im Jahr", z1(g.vollzyklen)],
  ];
  for (const z of fakten) p.zeile(z, [220]);

  p.ueberschrift(`Gewinn nach ${fall.jahre} Jahren je Größe`);
  const max = Math.max(1, ...e.groessen.map((x) => Math.abs(x.gewinnEur)));
  for (const x of e.groessen) p.balken(kwh(x.kwh), eur(x.gewinnEur), x.gewinnEur / max, x.kwh === g.kwh);

  p.ueberschrift("Woher die Ersparnis kommt");
  for (const x of herkunftPosten(e, g, d.herkunft)) p.zeile([x.name, eur(x.eur)], [90]);
  p.zeile(["Zusammen im Jahr", eur(g.ersparnisEur)], [90], { fett: true });
  const merk = herkunftMerksatz(d.herkunft, g);
  if (merk) p.text(merk, { grau: true });

  const proben = gegenproben(e, g, a, daten);
  if (proben.length) {
    p.ueberschrift("Und wenn es anders kommt?");
    const u = urteil(proben, g);
    if (u) p.text(u, { fett: true });
    p.zeile(["Annahme", `Gewinn mit ${kwh(g.kwh)}`, "Beste Größe dann"], [110, 100], { fett: true });
    for (const z of proben) p.zeile([z.name, eur(z.gewinnEur), z.dann], [110, 100]);
  }

  const weg = rechenweg(e, g, fall);
  p.ueberschrift("Jeder Rechenschritt");
  p.zeile(["Ein Jahr", "Ohne Speicher", `Mit ${kwh(g.kwh)}`], [100, 100], { fett: true });
  for (const z of weg.jahr) p.zeile([z.name, z.ohne, z.mit], [100, 100], { fett: z.summe });
  p.luecke(6);
  weg.schritte.forEach((s, i) => p.zeile([`${i + 1}. ${s.text}`, s.wert], [90]));
  p.luecke(4);
  p.text(weg.hinweis, { grau: true });

  p.ueberschrift("Quellen");
  for (const q of quellen(a, messung, fall, daten))
    p.text(`${q.was}: ${q.titel}, Stand ${q.stand}. ${q.url}`, { groesse: 8, grau: true, abstand: 2 });
  p.ueberschrift("Vor dem Kauf");
  p.text("Diese Rechnung ersetzt kein Angebot. Vor dem Kauf rechnet VoltPilot die Größe auf Anfrage mit dem eigenen Planer nach und prüft den Wechselrichter.");
  return p.bytes();
}
