/**
 * Alles, was die Seite über ein Ergebnis behauptet. Seite und PDF-Bericht lesen dieselben
 * Sätze und Zeilen.
 */
import { empfohleneGroesse } from "../rechnen";
import { netzentgeltAst, barwertfaktor } from "../wirtschaft";
import type { Ergebnis, Fall, Gegenprobe, Groessenergebnis, Herkunft } from "../typen";
import { netzentgelt, ZUSATZ_KWH } from "./fall";
import { zahl, type Angaben, type Daten, type Messung } from "./angaben";
import { datum, eur, kwh, z0, z1, z2 } from "./format";

export const REGEL =
  "Empfohlen ist die kleinste Größe, deren Gewinn nach 15 Jahren höchstens 2 % unter dem höchsten liegt.";
/** Ab diesem Jahresverbrauch ist ein Haushalt ohne Messwerte nur grob zu rechnen. */
const NUR_GROB_AB_KWH = 8000;
/** Ab diesem Preisunterschied lohnt der Hinweis auf eine kleinere, fast gleich gute Größe. */
const DEUTLICH_BILLIGER = 0.15;

export const regionsname = (daten: Daten, id: string) =>
  daten.werte.reihen.solar && (daten.werte.reihen.solar as unknown as { regionen: { id: string; name: string }[] })
    .regionen.find((r) => r.id === id)!.name;

export const istBeispiel = (a: Angaben, messung: Messung | null) => a.art === "betrieb" && !messung;

export function ueberschrift(a: Angaben, messung: Messung | null, daten: Daten): string {
  if (a.art === "haus" || messung) return "Für Sie sinnvoll";
  return `Für den Beispielbetrieb sinnvoll, Region ${regionsname(daten, a.betrieb.region)}`;
}

/** Wie weit man dem Ergebnis trauen darf. */
export function guete(a: Angaben, messung: Messung | null, e: Ergebnis, daten: Daten): string {
  if (messung) {
    const tage = messung.bezug.tageGemessen;
    return tage >= 360
      ? "Gerechnet mit Ihren eigenen Messwerten."
      : `Gerechnet mit Ihren eigenen Messwerten. Ihre Datei deckt ${tage} Tage ab, die übrigen sind aus ähnlichen Wochentagen ergänzt.`;
  }
  if (a.art === "betrieb") {
    const muster = daten.werte.reihen[a.betrieb.muster].name!;
    return `Das ist ein Beispiel mit dem gemessenen Lastgang „${muster}“ in der Region ${regionsname(daten, a.betrieb.region)}. Eine Größe für Ihren Betrieb nennen wir erst mit Ihrem eigenen Lastgang.`;
  }
  const gesamt = a.haus.kwh + (a.haus.waermepumpe ? ZUSATZ_KWH.waermepumpe : 0) + (a.haus.eauto ? ZUSATZ_KWH.eauto : 0);
  if (gesamt > NUR_GROB_AB_KWH)
    return "Bei so viel Strom ist die Größe ohne Messwerte nur grob. Bitte laden Sie vor dem Kauf Messwerte hoch.";
  if (!e.lohntSich)
    return "Ohne eigene Messwerte ist das nur grob. Mit Messwerten kann sich ein kleiner Speicher doch lohnen.";
  return "Ohne eigene Messwerte kann die passende Größe um 1 bis 2\u00a0kWh abweichen.";
}

export const empfohlen = (e: Ergebnis) => e.groessen.find((g) => g.kwh === e.besteKwh)!;

export function hoechsterGewinn(e: Ergebnis): Groessenergebnis {
  return e.groessen.reduce((a, g) => (g.gewinnEur > a.gewinnEur ? g : a));
}

export function regelSatz(e: Ergebnis): string {
  const h = hoechsterGewinn(e);
  return h.gewinnEur > 0
    ? `${REGEL} Den höchsten Gewinn bringen ${kwh(h.kwh)} mit ${eur(h.gewinnEur)}.`
    : `${REGEL} Hier bringt keine Größe Gewinn, den kleinsten Verlust hat ${kwh(h.kwh)}.`;
}

export function fastGleichSatz(e: Ergebnis): string {
  const beste = empfohlen(e);
  const nah = e.fastGleichGutKwh;
  const von = nah[0], bis = nah[nah.length - 1];
  if (von === bis) return "Andere Größen bringen deutlich weniger.";
  const kleinste = e.groessen.find((g) => g.kwh === von)!;
  const weniger = beste.anschaffungEur - kleinste.anschaffungEur;
  return `Zwischen ${z0(von)} und ${kwh(bis)} ist das Ergebnis fast gleich gut.` +
    (von < beste.kwh && weniger >= DEUTLICH_BILLIGER * beste.anschaffungEur
      ? ` Mit ${kwh(von)} zahlen Sie rund ${eur(Math.round(weniger / 100) * 100)} weniger.`
      : "");
}

export function probenName(id: Gegenprobe["id"], a: Angaben, daten: Daten): string {
  const x = a.art === "haus" ? a.haus : a.betrieb;
  const andere = x.boersenjahr === "basis" ? daten.werte.gegenprobejahr : daten.werte.basisjahr;
  return {
    "speicher-teurer": "Speicher kostet ein Viertel mehr",
    "strom-billiger": "Strompreis sinkt um 5 Cent",
    "andere-boersenpreise": `Börsenpreise wie ${andere}`,
    "spitzen-nur-bis-2028": "Lastspitzen sparen nur bis Ende 2028",
  }[id];
}

export interface Probenzeile {
  name: string;
  gewinnEur: number;
  dann: string;
}

export function gegenproben(e: Ergebnis, g: Groessenergebnis, a: Angaben, daten: Daten): Probenzeile[] {
  return e.gegenproben.map((p) => ({
    name: probenName(p.id, a, daten),
    gewinnEur: p.gewinne.find((x) => x.kwh === g.kwh)!.gewinnEur,
    dann: p.besteKwh === null ? "kein Speicher" : kwh(empfohleneGroesse(p.gewinne).kwh),
  }));
}

export function urteil(zeilen: Probenzeile[], g: Groessenergebnis): string | null {
  if (g.gewinnEur <= 0 || !zeilen.length) return null;
  const minus = zeilen.filter((z) => z.gewinnEur < 0).length;
  if (!minus) return `${z0(g.kwh)}\u00a0kWh bringen in jedem dieser Fälle Gewinn.`;
  return `Vor dem Kauf genau prüfen. ${minus > 1 ? `In ${minus} dieser Fälle` : "In einem dieser Fälle"} kosten ${kwh(g.kwh)} mehr, als sie sparen.`;
}

export interface Posten {
  name: string;
  eur: number;
}

const AUFGABE = { solar: "Solarstrom selbst nutzen", "guenstig-laden": "Günstig laden, teuer sparen", spitze: "Lastspitzen kappen" };

/** Die Ersparnis im Jahr in Posten, die sich zu ihr addieren. */
export function herkunftPosten(e: Ergebnis, g: Groessenergebnis, h: Herkunft): Posten[] {
  const o = e.ohneSpeicher, m = g.jahr;
  const posten: Posten[] = h.anteile.length === 1
    ? [
        { name: `Weniger Strom gekauft (${kwh(o.bezugKwh - m.bezugKwh)})`, eur: o.einkaufEur + o.leistungspreisEur - m.einkaufEur - m.leistungspreisEur },
        { name: "Vergütung für Einspeisung", eur: m.verguetungEur - o.verguetungEur },
        { name: "Eigenverbrauch des Speichers", eur: -m.eigenverbrauchEur },
      ]
    : h.anteile.map((x) => ({ name: AUFGABE[x.aufgabe], eur: x.eur }));
  const wartung = g.ersparnisEur - g.vorteilEur;
  if (wartung < 0) posten.push({ name: "Wartung", eur: wartung });
  return posten;
}

export function herkunftMerksatz(h: Herkunft, g: Groessenergebnis): string | null {
  if (h.anteile.length < 2) return null;
  return h.einzelnAddiertEur > g.vorteilEur * 1.03
    ? `Einzeln gerechnet und addiert wären es ${eur(h.einzelnAddiertEur)}. So viel geht nicht, denn eine Kilowattstunde im Speicher kann nur eine Aufgabe erfüllen.`
    : "Jede Kilowattstunde zählt nur einmal: Alle Aufgaben laufen in derselben Rechnung.";
}

export interface Rechenweg {
  /** Bezeichnung, ohne Speicher, mit Speicher */
  jahr: { name: string; ohne: string; mit: string; summe?: boolean }[];
  schritte: { text: string; wert: string }[];
  hinweis: string;
}

export function rechenweg(e: Ergebnis, g: Groessenergebnis, fall: Fall): Rechenweg {
  const o = e.ohneSpeicher, m = g.jahr;
  const jahr: Rechenweg["jahr"] = [];
  const zeile = (name: string, ohne: string, mit: string, summe?: boolean) => jahr.push({ name, ohne, mit, summe });
  const solar = e.solarKwh > 0;
  zeile("Verbrauch", kwh(e.verbrauchKwh), kwh(e.verbrauchKwh));
  if (solar) zeile("Strom vom Dach", kwh(e.solarKwh), kwh(e.solarKwh));
  zeile("Aus dem Netz", kwh(o.bezugKwh), kwh(m.bezugKwh));
  if (solar) zeile("Ins Netz", kwh(o.einspeisungKwh), kwh(m.einspeisungKwh));
  if (solar && fall.einspeisegrenzeKw !== undefined)
    zeile("Abgeregelt wegen der Einspeisegrenze", kwh(o.abgeregeltKwh), kwh(m.abgeregeltKwh));
  if (fall.netz) {
    zeile("Höchste Viertelstunde", `${z1(o.spitzeKw)}\u00a0kW`, `${z1(m.spitzeKw)}\u00a0kW`);
    zeile("Nutzungsstunden (Netzbezug ÷ höchste Leistung)", `${z0(o.benutzungsstunden)}\u00a0h`, `${z0(m.benutzungsstunden)}\u00a0h`);
  }
  zeile("Strom einkaufen", eur(o.einkaufEur - o.arbeitspreisNetzEur), eur(m.einkaufEur - m.arbeitspreisNetzEur));
  if (fall.netz) {
    const a = netzentgeltAst(fall.netz, o.bezugKwh, o.spitzeKw), b = netzentgeltAst(fall.netz, m.bezugKwh, m.spitzeKw);
    const beide = (x: number, y: number) => (x === y ? z2(x) : `${z2(x)} / ${z2(y)}`);
    zeile(`Netz, Arbeitspreis (${beide(a.ap * 100, b.ap * 100)} ct/kWh)`, eur(o.arbeitspreisNetzEur), eur(m.arbeitspreisNetzEur));
    zeile(`Netz, Leistungspreis (${beide(a.lp, b.lp)} €/kW)`, eur(o.leistungspreisEur), eur(m.leistungspreisEur));
  }
  if (solar) zeile("Vergütung für Einspeisung", eur(-o.verguetungEur), eur(-m.verguetungEur));
  zeile("Eigenverbrauch des Speichers", eur(0), eur(m.eigenverbrauchEur));
  zeile("Kosten im Jahr", eur(o.kostenEur), eur(m.kostenEur), true);

  const wartung = g.anschaffungEur * fall.speicher.wartungAnteil;
  const schritte = [
    { text: `Ersparnis im Jahr: ${eur(o.kostenEur)} − ${eur(m.kostenEur)}${wartung ? ` − ${eur(wartung)} Wartung` : ""}`, wert: eur(g.ersparnisEur) },
    { text: `Anschaffung für ${kwh(g.kwh)}: ${eur(g.anschaffungEur / g.kwh)} je kWh`, wert: eur(g.anschaffungEur) },
    { text: `Bezahlt nach: ${eur(g.anschaffungEur)} ÷ ${eur(g.ersparnisEur)}`, wert: bezahltNach(g) },
    { text: `Gewinn in ${fall.jahre} Jahren bei ${z0(fall.zins * 100)} % Zins: ${eur(g.ersparnisEur)} × ${z2(barwertfaktor(fall.zins, fall.jahre))} − ${eur(g.anschaffungEur)}`, wert: eur(g.gewinnEur) },
  ];
  const b = fall.bezugspreis;
  const hinweis =
    `Der Speicher altert. Deshalb rechnen wir über die ${fall.jahre} Jahre mit ${z0(fall.speicher.mittlereKapazitaet * 100)} % seiner Größe. ` +
    `Von 100 geladenen kWh kommen ${z0(fall.speicher.wirkungsgrad * 100)} zurück. ` +
    "Der Fahrplan kennt das Wetter und den Verbrauch von morgen nicht, er nutzt Vortag und Vorwoche. " +
    (fall.netz ? "Preise ohne Mehrwertsteuer und vor Steuern." : b.art === "fest" || b.umsatzsteuer ? "Preise mit Mehrwertsteuer." : "");
  return { jahr, schritte, hinweis };
}

export const bezahltNach = (g: Groessenergebnis) =>
  g.bezahltNachJahren < 100 ? `${z1(g.bezahltNachJahren)} Jahren` : "nie";

export interface Quelle {
  was: string;
  titel: string;
  url: string;
  stand: string;
}

/** Nur die Quellen der Werte, die in diesen Fall eingehen. */
export function quellen(a: Angaben, messung: Messung | null, fall: Fall, daten: Daten): Quelle[] {
  const w = daten.werte, r = w.reihen;
  const q: Quelle[] = [];
  const dazu = (was: string, x: { quelle: { titel: string; url?: string }; stand: string }) =>
    q.push({ was, titel: x.quelle.titel, url: x.quelle.url ?? "", stand: /^\d{4}-\d\d(-\d\d)?$/.test(x.stand) ? datum(x.stand) : x.stand });
  const haus = a.art === "haus";
  dazu("Speicherpreise", w.speicher[haus ? "haushalt" : "gewerbe"]);
  dazu("Technik und Zins", w.annahmen);
  if (fall.netz) {
    const netz = w.netze.betreiber.find((n) => n.id === a.betrieb.netz);
    if (netz) dazu("Netzentgelte", netz);
    for (const [was, x] of Object.entries({
      "KWKG-Umlage": w.abgaben.kwkg, "Offshore-Netzumlage": w.abgaben.offshore,
      "Aufschlag für besondere Netznutzung": w.abgaben.besondereNetznutzung,
      "Stromsteuer": a.betrieb.produzierend ? w.abgaben.stromsteuerProduzierendesGewerbe : w.abgaben.stromsteuer,
      "Konzessionsabgabe": w.abgaben.konzessionSondervertrag,
    })) dazu(was, x);
    if (fall.bezugspreis.art === "boerse") dazu("Beschaffung und Vertrieb", w.strompreis.gewerbeVertrieb);
  } else if (fall.bezugspreis.art === "boerse") dazu("Aufschlag auf den Börsenpreis", w.strompreis.haushaltBoerseAufschlag);
  else dazu("Strompreis (Startwert)", w.strompreis.haushaltFest);
  if (fall.bezugspreis.art === "boerse") {
    const jahr = (haus ? a.haus : a.betrieb).boersenjahr === "basis" ? w.basisjahr : w.gegenprobejahr;
    dazu("Börsenpreise", r[`boerse${jahr}`]);
  }
  if (fall.solar.some((x) => x > 0)) {
    if (!(messung && messung.solarStandort)) dazu("Solarertrag", r.solar);
    dazu("Vergütung und Einspeisegrenze", w.eeg);
  }
  if (!messung) {
    if (haus) {
      dazu("Tagesverlauf", r[`haushalt-${a.haus.zeit}`]);
      if (a.haus.waermepumpe) dazu("Wärmepumpe", r.waermepumpe);
      if (a.haus.eauto) dazu("E-Auto", r.eauto);
    } else dazu("Beispiel-Lastgang", r[a.betrieb.muster]);
  }
  return q;
}

export interface Lohnt {
  titel: string;
  gruende: string[];
}

/** Für einen Betrieb ohne Lastgang: hat ein Speicher bei ihm überhaupt eine Aufgabe? */
export function lohntGenaueRechnung(a: Angaben, daten: Daten): Lohnt {
  const b = a.betrieb;
  const gruende: string[] = [];
  let spricht = false;
  const verbrauch = b.mwh * 1000;
  const spitze = zahl(b.spitzeKw);
  const netz = netzentgelt(b, daten);
  if (spitze && netz) {
    const ast = netzentgeltAst(netz, verbrauch, spitze);
    gruende.push(`Bei ${z0(ast.stunden)} Nutzungsstunden kostet jedes Kilowatt höchste Leistung ${z2(ast.lp)}\u00a0€ im Jahr.` +
      (ast.oben ? " Gekappte Spitzen sparen hier viel." : " Gekappte Spitzen allein sparen hier wenig."));
    spricht ||= ast.oben;
  } else {
    gruende.push("Tragen Sie die höchste Leistung von Ihrer Stromrechnung ein. Dann sehen Sie, was eine gekappte Spitze wert ist.");
  }
  if (b.pv > 0) {
    gruende.push("Mit Solaranlage kann der Speicher Überschuss aufnehmen. Wie viel übrig bleibt, zeigt erst der Lastgang.");
    spricht = true;
  }
  if (b.vertrag === "dyn") {
    gruende.push("Mit Börsenpreis kann der Speicher günstig laden.");
    spricht = true;
  }
  return {
    titel: spricht ? "Eine genaue Rechnung lohnt sich" : "Bisher spricht wenig für einen Speicher",
    gruende,
  };
}
