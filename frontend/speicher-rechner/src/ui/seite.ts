/// <reference types="vite/client" />
/**
 * Die Seite des Speicher-Rechners. Sie hängt sich an `<div id="speicher-rechner">`, in ein eigenes
 * Shadow DOM, damit die Stile der Website und die des Rechners sich nicht berühren.
 */
import { Abgebrochen, verbinde, type Rechner } from "../client";
import type { Einheit } from "../datei/lastgang";
import { entpacke } from "../datenpaket";
import { aufJahresverbrauch } from "../reihen";
import type { Einzelheiten, Ergebnis, Fall, Groessenergebnis } from "../typen";
import Arbeiter from "../worker?worker&inline";
import { startwerte, type Art, type Daten, type Messung, type Werte } from "./angaben";
import { angabenliste, BETRIEBSDACH, HAUSDACH, MUSTER, ZEIT } from "./angabenliste";
import type { Anfrage } from "./anfrage";
import { auswahl, haekchen, klapp, regler, schalter, textfeld, wahlen } from "./bausteine";
import { bericht } from "./bericht";
import { balken, hoechsterTag, jahresbild, tagesbild } from "./bilder";
import { viertelstundenCsv } from "./csv";
import { baueFall, netzentgelt, ZUSATZ_KWH } from "./fall";
import { datum, eur, html, kwh, tagesname, z0, z1 } from "./format";
import schriftJakarta from "../../../portal/designsystem/assets/fonts/plus-jakarta-sans-latin.woff2?inline";
import schriftTight from "../../../portal/designsystem/assets/fonts/inter-tight-latin.woff2?inline";
import stil from "./stil.css?inline";
import { symbol } from "./symbole";
import { liesBezug, liesEinspeisung, messungAus, neuerUpload, setzeSolarStandort, vollstaendig, type Upload } from "./upload";
import {
  bezahltNach, empfohlen, fastGleichSatz, gegenproben, guete, herkunftMerksatz, herkunftPosten, istBeispiel,
  lohntGenaueRechnung, quellen, rechenweg, regelSatz, regionsname, ueberschrift, urteil,
} from "./urteil";

const SCHRITTE = ["Für wen", "Angaben", "Aufgaben", "Ergebnis"];
const EINHEITEN: Einheit[] = ["W", "kW", "Wh", "kWh", "MWh"];

interface Formular {
  email: string;
  name: string;
  telefon: string;
  wechselrichter: string;
  nachricht: string;
  werbung: boolean;
  messwerte: boolean;
}

interface Rechnung {
  fall: Fall;
  ergebnis: Ergebnis;
  messung: Messung | null;
  einzel: Map<number, Einzelheiten>;
}

const skript = document.currentScript as HTMLScriptElement | null;

function starte(ziel: HTMLElement) {
  const datenUrl = ziel.dataset.daten ?? new URL("speicher-rechner-daten.bin", skript?.src || location.href).href;
  const a = startwerte();
  const uploads: Record<Art, Upload | null> = { haus: null, betrieb: null };
  const form: Formular = { email: "", name: "", telefon: "", wechselrichter: "", nachricht: "", werbung: false, messwerte: false };
  let schritt = 1;
  let daten: Daten | null = null;
  let datenFehler = false;
  let rechner: Rechner | null = null;
  let rechnung: Rechnung | null = null;
  /** läuft gerade: Anteil und die schon gerechneten Größen */
  let stand: { anteil: number; groessen: Groessenergebnis[] } | null = null;
  let lauf = 0;
  let rechenFehler: string | null = null;
  let wahl: number | null = null;
  let tag: number | null = null;
  let offen: Record<string, boolean> = {};
  let versand: "" | "sendet" | "gesendet" | "fehler" = "";

  const wurzel = ziel.shadowRoot ?? ziel.attachShadow({ mode: "open" });
  // @font-face wirkt nur im Dokument, nicht im Shadow DOM
  const schrift = document.createElement("style");
  schrift.textContent =
    `@font-face{font-family:"VP Rechner Tight";font-weight:400 800;font-display:swap;src:url(${schriftTight}) format("woff2")}` +
    `@font-face{font-family:"VP Rechner Jakarta";font-weight:400 800;font-display:swap;src:url(${schriftJakarta}) format("woff2")}`;
  document.head.append(schrift);
  wurzel.innerHTML = `<style>${stil}</style><div class="vpr"><div class="seite"></div><p class="nur-vorlesen" aria-live="polite"></p></div>`;
  const seite = wurzel.querySelector<HTMLElement>(".seite")!;
  const ansage = wurzel.querySelector<HTMLElement>("[aria-live]")!;
  const q = <T extends Element = HTMLElement>(s: string) => seite.querySelector<T>(s);
  const sage = (text: string) => {
    if (ansage.textContent !== text) ansage.textContent = text;
  };

  const kern = () => (rechner ??= verbinde(new Arbeiter()));
  const x = () => (a.art === "haus" ? a.haus : a.betrieb);
  const upload = () => uploads[a.art];
  /** Die Messung zählt erst, wenn alle Rückfragen beantwortet sind. */
  const messung = () => {
    const u = upload();
    return u && vollstaendig(u) ? messungAus(u) : null;
  };

  async function ladeDaten() {
    if (daten) return;
    datenFehler = false;
    try {
      const antwort = await fetch(datenUrl);
      if (!antwort.ok) throw new Error(String(antwort.status));
      const paket = entpacke(await antwort.arrayBuffer());
      daten = { werte: paket.angaben as unknown as Werte, reihen: paket.reihen };
    } catch {
      datenFehler = true;
    }
    zeige();
  }

  // ---------- Rechnen

  /** Hat der Speicher nach den Angaben überhaupt etwas zu tun? */
  function hatAufgabe(fall: Fall) {
    const z = fall.aufgaben;
    return z.spitze || z.guenstigLaden || (z.solar && fall.solar.some((w) => w > 0));
  }

  async function berechne() {
    const nummer = ++lauf;
    const m = messung();
    const fall = baueFall(a, daten!, m);
    rechenFehler = null;
    if (!fall || !hatAufgabe(fall)) {
      rechnung = null;
      stand = null;
      zeige();
      return;
    }
    stand = { anteil: 0, groessen: [] };
    zeige();
    try {
      const ergebnis = await kern().rechne(fall, (anteil, groessen) => {
        if (nummer !== lauf) return;
        stand = { anteil, groessen };
        zeigeStand();
      });
      if (nummer !== lauf) return;
      stand = null;
      rechnung = { fall, ergebnis, messung: m, einzel: new Map() };
      if (!ergebnis.groessen.some((g) => g.kwh === wahl)) wahl = null;
      zeige();
      const g = groesse();
      sage(g ? (ergebnis.lohntSich ? `Fertig gerechnet: ${kwh(g.kwh)} sind sinnvoll.` : "Fertig gerechnet: Ein Speicher lohnt sich hier heute nicht.") : "Fertig gerechnet.");
      await holeEinzelheiten();
    } catch (e) {
      if (e instanceof Abgebrochen || nummer !== lauf) return;
      stand = null;
      rechnung = null;
      rechenFehler = (e as Error).message;
      zeige();
    }
  }

  function verwerfe() {
    lauf++;
    rechnung = null;
    stand = null;
    tag = null;
  }

  function groesse(): Groessenergebnis | null {
    if (!rechnung || rechnung.ergebnis.besteKwh === null) return null;
    return rechnung.ergebnis.groessen.find((g) => g.kwh === wahl) ?? empfohlen(rechnung.ergebnis);
  }

  async function holeEinzelheiten() {
    const r = rechnung, g = groesse();
    if (!r || !g || r.einzel.has(g.kwh)) return;
    try {
      r.einzel.set(g.kwh, await kern().einzelheiten(r.fall, g));
    } catch (e) {
      if (e instanceof Abgebrochen) return;
      rechenFehler = (e as Error).message;
    }
    if (r === rechnung) zeige();
  }

  // ---------- Schritte

  function leiste() {
    return `<ol class="sch" aria-label="Schritte">${SCHRITTE.map((name, i) => {
      const n = i + 1;
      const klasse = n === schritt ? "jetzt" : n < schritt ? "war" : "";
      const innen = `<i></i>${name}`;
      return `<li class="${klasse}"${n === schritt ? ' aria-current="step"' : ""}>${n < schritt ? `<button type="button" data-f="s-${n}" data-zu="${n}">${innen}</button>` : `<span>${innen}</span>`}</li>`;
    }).join("")}</ol>`;
  }

  const fuss = (weiter: string, sperre = "") =>
    `<div class="fuss"><button type="button" class="b2" data-f="zurueck" data-zu="${schritt - 1}">Zurück</button>${
      sperre ? `<p class="hin" id="vr-sperre">${sperre}</p>` : ""
    }${weiter ? `<button type="button" class="b1" data-f="weiter" data-zu="${schritt + 1}"${sperre ? ' disabled aria-describedby="vr-sperre"' : ""}>${weiter}${symbol("vor")}</button>` : ""}</div>`;

  function start() {
    return `<div class="held"><h1 data-f="titel" tabindex="-1">Welche Speichergröße ist für Sie sinnvoll?</h1><p class="lead">Wir spielen ein ganzes Jahr mit Ihren Werten durch und zeigen jeden Rechenschritt. Auch dann, wenn sich ein Speicher nicht lohnt.</p></div>
<div class="zwei"><button type="button" class="tuer" data-f="haus" data-art="haus">${symbol("haus")}<b>Für zu Hause</b><span>Auch mit Solaranlage, Wärmepumpe oder E-Auto</span></button><button type="button" class="tuer" data-f="betrieb" data-art="betrieb">${symbol("betrieb")}<b>Für den Betrieb</b><span>Handwerk, Gewerbe, Landwirtschaft und Industrie</span></button></div>
<p class="still">${symbol("schutz")}Ihre Angaben bleiben auf Ihrem Gerät.</p>`;
  }

  const dateiknopf = (k: string, text: string) =>
    `<label class="b2 dat">${symbol("datei")}${text}<input type="file" accept=".csv,.txt,.xlsx" data-f="${k}" data-d="${k}"></label>`;

  function hochladen() {
    const u = upload(), haus = a.art === "haus";
    const hinweis = `<p class="hin">CSV oder Excel mit Werten je Viertelstunde oder Stunde. Die Datei bleibt auf Ihrem Gerät, außer Sie schicken sie selbst mit einer Anfrage mit.</p>`;
    const wo = haus ? "" : `<p class="hin">Ihren Lastgang bekommen Sie kostenlos von Ihrem Messstellenbetreiber oder Netzbetreiber. Fragen Sie nach den Viertelstundenwerten der letzten zwölf Monate.</p>`;
    if (!u)
      return `<div class="hoch">${haus ? "" : `<div class="jahr" data-jahr></div>`}<p>${haus ? "Haben Sie Messwerte vom Smart Meter? Dann wird das Ergebnis genauer." : `<b>Beispiel-Lastgang</b> ist geladen: ${MUSTER[a.betrieb.muster]}.`}</p>
<div class="reihe">${dateiknopf("bezug", haus ? "Messwerte hochladen" : "Eigenen Lastgang hochladen")}</div>${hinweis}${wo}</div>`;

    const weg = `<div class="reihe">${dateiknopf("bezug", "Andere Datei wählen")}<button type="button" class="link" data-f="weg" data-weg>Datei entfernen</button></div>`;
    const einheitWahl = (id: string, wert: string | undefined) =>
      `<select id="${id}" data-f="einheit" data-s="einheit">${wert ? "" : '<option value="" selected>Bitte wählen</option>'}${EINHEITEN.map((e) => `<option${e === wert ? " selected" : ""}>${e}</option>`).join("")}</select>`;
    const spaltenWahl = (spalten: { nummer: number; name: string }[], wert: number | undefined) =>
      `<div class="feld wahlfeld"><label for="vr-spalte">Spalte mit dem Verbrauch</label><select id="vr-spalte" data-f="spalte" data-s="spalte">${wert === undefined ? '<option value="" selected>Bitte wählen</option>' : ""}${spalten
        .map((s) => `<option value="${s.nummer}"${s.nummer === wert ? " selected" : ""}>${html(s.name)}</option>`)
        .join("")}</select></div>`;

    if (u.laedt) return `<div class="hoch"><p role="status"><b>${html(u.datei.name)}</b> wird gelesen …</p></div>`;
    if (!u.bezug) {
      const f = u.fehler as Error & { grund?: string; spalten?: { nummer: number; name: string }[] };
      return `<div class="hoch"><p class="warn" role="alert"><b>${html(u.datei.name)}:</b> ${html(f.message)}</p>
${f.grund === "einheit" ? `<div class="feld wahlfeld"><label for="vr-einheit">Einheit der Werte</label>${einheitWahl("vr-einheit", u.einheit)}</div>` : ""}
${f.spalten ? spaltenWahl(f.spalten, u.spalte) : ""}${weg}${hinweis}</div>`;
    }
    const b = u.bezug;
    const meldungen = [
      b.luecken && `${z0(b.luecken)} fehlende Viertelstunden sind aus ähnlichen Tagen gefüllt.`,
      b.ergaenzteMonate.length && `${b.ergaenzteMonate.length === 1 ? "Ein Monat ist" : `${b.ergaenzteMonate.length} Monate sind`} aus anderen Wochen ergänzt.`,
      b.negativeWerte && `${z0(b.negativeWerte)} Werte unter null zählen als null.`,
      !haus && b.intervallMinuten === 60 && "Stundenwerte zeigen Lastspitzen zu niedrig. Viertelstundenwerte sind genauer.",
    ].filter(Boolean);
    const andere = b.spalten.filter((s) => s.nummer !== b.spalte);
    const einspeise = !u.solarStandort ? "" : `<div class="feld wahlfeld"><label for="vr-einspeisung">Wo stehen die Einspeisewerte?</label><select id="vr-einspeisung" data-f="einspeisung" data-s="einspeisung">
${u.einspeiseWahl === "" ? '<option value="" selected>Bitte wählen</option>' : ""}${[
      ...andere.map((s) => [String(s.nummer), `Spalte „${s.name}“`]),
      ["datei", "In einer eigenen Datei"],
      ["keine", "Ich habe keine Einspeisewerte"],
    ].map(([v, t]) => `<option value="${v}"${v === u.einspeiseWahl ? " selected" : ""}>${html(t)}</option>`).join("")}</select></div>
${u.einspeiseWahl === "datei" ? `<div class="reihe">${dateiknopf("einspeise", u.einspeiseDatei ? "Andere Einspeisedatei wählen" : "Einspeisedatei hochladen")}</div>` : ""}
${u.einspeiseFehler ? `<p class="hin warn" role="alert">${html(u.einspeiseFehler)}</p>` : ""}
${u.einspeisung ? `<p class="hin">Eingespeist im Jahr: ${kwh(u.einspeisung.jahresverbrauchKwh)}.</p>` : ""}
${u.einspeiseWahl === "keine" ? `<p class="hin">Ohne Einspeisewerte können wir nicht rechnen, wie viel Solarstrom der Speicher aufnehmen würde.</p>` : ""}`;

    return `<div class="hoch">${haus ? "" : `<div class="jahr" data-jahr></div>`}<p><b>${html(u.datei.name)}</b> gelesen, Werte vom ${datum(b.von)} bis ${datum(b.bis)}.</p>
<dl class="werte"><div><dt>Jahresverbrauch</dt><dd>${kwh(b.jahresverbrauchKwh)}</dd></div><div><dt><label for="vr-einheit">Einheit in der Datei</label></dt><dd>${einheitWahl("vr-einheit", b.einheit)}</dd></div><div><dt>Höchste Leistung</dt><dd>${z1(b.spitzeKw)}\u00a0kW</dd></div></dl>
${meldungen.length ? `<p class="hin">${meldungen.join(" ")}</p>` : ""}
<fieldset><legend class="lab">Stammt der Lastgang von einem Standort mit Solaranlage?</legend>${[["ja", "Ja"], ["nein", "Nein"]]
      .map(([v, t]) => `<label class="haekchen"><input type="radio" name="vr-solar" data-f="solar-${v}" data-solar="${v}"${u.solarStandort === (v === "ja") && u.solarStandort !== null ? " checked" : ""}><span>${t}</span></label>`)
      .join("")}</fieldset>${einspeise}${weg}</div>`;
  }

  function angaben() {
    const d = daten!;
    const u = upload();
    const datei = !!u?.bezug;
    const vomStandort = datei && u!.solarStandort === true;
    const w = d.werte;
    const regionen = (w.reihen.solar as unknown as { regionen: { id: string; name: string }[] }).regionen.map((r) => [r.id, r.name] as [string, string]);
    const region = () => auswahl("region", "In welcher Region steht das Dach?", regionen, x().region);
    const verguetung = () =>
      regler("verguetungCt", "Vergütung für Einspeisung", 0, 60, 0.1, x().verguetungCt, `${z1(x().verguetungCt)}\u00a0ct/kWh`, "Steht auf der Abrechnung Ihres Netzbetreibers.");
    const grenze = w.eeg.einspeisegrenzeAnteilUnter100Kw.wert;
    const anlage = () =>
      wahlen("anlage", "Wann geht die Anlage in Betrieb?", [["neu", `Ab ${w.jahr}`], ["alt", "Läuft schon"]], x().anlage,
        x().anlage === "neu" && x().pv < 100 ? `Neue Anlagen dürfen zunächst höchstens ${grenze === 0.5 ? "die Hälfte" : `${z0(grenze * 100)} %`} ihrer Leistung einspeisen.` : "") +
      (x().anlage === "alt" ? verguetung() : "");
    const pvText = x().pv ? `${z0(x().pv)}\u00a0kWp` : "keine";
    const sperre = !u ? "" : u.laedt ? "Die Datei wird noch gelesen." : !u.bezug ? "Die Datei ist noch nicht gelesen. Beantworten Sie die Frage oben oder entfernen Sie die Datei."
      : u.solarStandort === null ? "Bitte beantworten Sie die Frage zur Solaranlage." : !vollstaendig(u) ? "Bitte wählen Sie, wo die Einspeisewerte stehen." : "";

    if (a.art === "haus") {
      const h = a.haus;
      const verbrauch = datei ? "" : regler("kwh", "Stromverbrauch", 1500, 12000, 100, h.kwh, `${kwh(h.kwh)} im Jahr`) +
        wahlen("zeit", "Wann brauchen Sie den meisten Strom?", [["abends", ZEIT.abends], ["tags", ZEIT.tags]], h.zeit) +
        `<div class="feld"><div class="lab">Kommt noch etwas dazu?</div>${schalter("waermepumpe", "Wärmepumpe", `+ ${kwh(ZUSATZ_KWH.waermepumpe)} im Jahr`, h.waermepumpe)}${schalter("eauto", "E-Auto", `+ ${kwh(ZUSATZ_KWH.eauto)} im Jahr`, h.eauto)}</div>`;
      const sonne = vomStandort ? verguetung() : regler("pv", "Solaranlage", 0, 19, 1, h.pv, pvText) +
        (h.pv ? wahlen("dach", "Wohin zeigt das Dach?", [["s", HAUSDACH.s], ["ost-west", HAUSDACH["ost-west"]]], h.dach) + region() + anlage() : "");
      const vertrag = wahlen("vertrag", "Ihr Stromvertrag", [["fest", "Fester Preis"], ["dyn", "Dynamischer Tarif"]], h.vertrag);
      return `<h2 data-f="titel" tabindex="-1">Ihr Verbrauch und Ihre Solaranlage</h2><div class="sp2"><div>${datei ? sonne : verbrauch}</div><div>${datei ? vertrag : sonne + vertrag}</div></div>${hochladen()}${fuss("Weiter", sperre)}`;
    }

    const b = a.betrieb;
    const verbrauch = datei ? "" :
      auswahl("muster", "Welches Beispiel passt am ehesten?", Object.entries(MUSTER), b.muster, "Für Handwerk und Schule haben wir noch kein gemessenes Beispiel.") +
      regler("mwh", "Stromverbrauch", 100, 1000, 1, b.mwh, `${kwh(b.mwh * 1000)} im Jahr`) +
      textfeld("spitzeKw", "Höchste Leistung in kW, freiwillig", b.spitzeKw, 'type="text" inputmode="decimal"', "Steht auf Ihrer Stromrechnung.");
    const sonne = vomStandort ? verguetung() : regler("pv", "Solaranlage", 0, 200, 10, b.pv, pvText) +
      (b.pv ? wahlen("dach", "Wie liegen die Module?", [["flach-ow", BETRIEBSDACH["flach-ow"]], ["s", BETRIEBSDACH.s]], b.dach) + region() + anlage() : "");
    const netze: [string, string][] = [...w.netze.betreiber.map((n) => [n.id, n.name] as [string, string]), ["eigen", "Anderer, Preise selbst eintragen"]];
    const netz = auswahl("netz", "Ihr Netzbetreiber", netze, b.netz, b.netz === "eigen" ? "" : `Die Netzpreise ${w.jahr} kommen aus dem Preisblatt des Netzbetreibers.`) +
      (b.netz === "eigen"
        ? textfeld("eigenLp", "Leistungspreis in € je kW und Jahr", b.eigenLp) + textfeld("eigenAp", "Arbeitspreis Netz in ct je kWh", b.eigenAp, undefined, "Beide Preise stehen auf Ihrer Netzrechnung.")
        : wahlen("ebene", "Anschluss", [["niederspannung", "Niederspannung"], ["umspannung", "Umspannung"]], b.ebene));
    const vertrag = wahlen("vertrag", "Ihr Stromvertrag", [["fest", "Fester Preis"], ["dyn", "Börsenpreis"]], b.vertrag) + netz +
      `<div class="feld">${schalter("produzierend", "Produzierendes Gewerbe oder Landwirtschaft", "Dann gilt die ermäßigte Stromsteuer.", b.produzierend)}</div>`;
    return `<h2 data-f="titel" tabindex="-1">Ihr Betrieb</h2>${hochladen()}<div class="sp2"><div>${verbrauch}${sonne}</div><div>${vertrag}</div></div>${fuss("Weiter", sperre)}`;
  }

  function aufgaben() {
    const haus = a.art === "haus", s = x(), dyn = s.vertrag === "dyn";
    const m = messung();
    const sonne = m?.solarStandort ? !!m.einspeisung : s.pv > 0;
    const karte = (k: string, titel: string, was: string, an: boolean, geht: boolean, warum: string, passt = false) =>
      `<button type="button" class="aufg" data-f="${k}" data-t="${k}" aria-pressed="${an && geht}"${geht ? "" : " disabled"}><i class="haken" aria-hidden="true">${symbol("ok")}</i><span><b>${titel}</b><small>${was}</small><em class="${passt ? "passt" : ""}">${warum}</em></span></button>`;
    const karten = [
      !haus && karte("lastspitzen", "Lastspitzen kappen", "Der Speicher springt ein, wenn Ihr Betrieb kurz sehr viel Strom zieht.", a.betrieb.lastspitzen, true, "Vorschlag: Ihr Netzbetreiber berechnet die höchste Viertelstunde des Jahres.", true),
      karte("solarNutzen", "Solarstrom selbst nutzen", haus ? "Mittags laden, abends und nachts verbrauchen." : "Überschuss vom Dach laden und später im Betrieb verbrauchen.", s.solarNutzen, sonne,
        sonne ? "Vorschlag: Sie haben eine Solaranlage." : m?.solarStandort ? "Ihre Datei enthält keine Einspeisewerte. Deshalb rechnen wir Solarstrom nicht mit." : "Dafür brauchen Sie eine Solaranlage.", sonne),
      karte("guenstigLaden", "Günstig laden, teuer sparen", "Laden, wenn Strom an der Börse billig ist, und verbrauchen, wenn er teuer ist.", s.guenstigLaden, dyn,
        dyn ? "Vorschlag: Ihr Preis ändert sich jede Viertelstunde." : haus ? "Dafür brauchen Sie einen dynamischen Tarif." : "Dafür brauchen Sie einen Vertrag zum Börsenpreis.", dyn),
      karte("reserve", "Reserve für Stromausfall", "Ein Fünftel bleibt immer gefüllt und spart deshalb nichts.", s.reserve, true, "Ihr Wechselrichter muss dafür Ersatzstrom können."),
    ].filter(Boolean);
    const nicht = () => `<ul class="nicht">
<li><b>Strom an der Börse verkaufen.</b> Das braucht einen Direktvermarkter. Wir rechnen es nicht mit.</li>
<li><b>Regelenergie.</b> Den Dienst für die Netzstabilität können wir nicht steuern.</li>
<li><b>Zeitabhängige Netzentgelte.</b> Die Ersparnis daraus rechnen wir nicht mit.</li>
${haus ? "" : "<li><b>Atypische Netznutzung.</b> Das gesonderte Netzentgelt dafür rechnen wir nicht mit.</li>"}
<li><b>Strom an Mieter oder Nachbarn liefern.</b> Die Abrechnung dafür bieten wir nicht an.</li></ul>`;
    const netzFehlt = !haus && !netzentgelt(a.betrieb, daten!);
    return `<h2 data-f="titel" tabindex="-1">Was soll der Speicher für Sie tun?</h2><p class="lead">Passendes haben wir nach Ihren Angaben schon ausgewählt.</p><div class="aufgs">${karten.join("")}</div>
${klapp("nicht", "Was VoltPilot heute nicht anbietet", !!offen.nicht, nicht)}${fuss("Größe berechnen", netzFehlt ? "Es fehlen noch Ihre Netzpreise. Bitte tragen Sie beide unter „Angaben“ ein." : "")}`;
  }

  // ---------- Ergebnis

  function fortschritt() {
    return `<div class="lade" role="progressbar" aria-label="Fortschritt der Rechnung" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(stand!.anteil * 100)}"><i style="width:${Math.max(4, stand!.anteil * 100).toFixed(0)}%"></i></div>`;
  }

  /** Während der Rechnung nur Balken und Säulen erneuern, sonst springt der Fokus. */
  function zeigeStand() {
    const lade = q(".lade");
    if (!lade || !stand) return;
    lade.setAttribute("aria-valuenow", String(Math.round(stand.anteil * 100)));
    (lade.firstElementChild as HTMLElement).style.width = `${Math.max(4, stand.anteil * 100).toFixed(0)}%`;
    const platz = q("[data-vorab]");
    if (platz && stand.groessen.length) platz.innerHTML = balken(stand.groessen, null, null, []);
  }

  function ergebnisSeite() {
    if (rechenFehler)
      return `<h2 data-f="titel" tabindex="-1">Die Rechnung hat nicht geklappt</h2><p class="lead">${html(rechenFehler)}</p><div class="fuss"><button type="button" class="b2" data-f="zurueck" data-zu="3">Zurück</button><button type="button" class="b1" data-f="neu" data-neu>Noch einmal versuchen</button></div>`;
    if (!rechnung) {
      if (stand)
        return `<h2 data-f="titel" tabindex="-1">Wir rechnen Ihr Jahr durch</h2><p class="lead">35.040 Viertelstunden für jede Speichergröße.</p><br>${fortschritt()}<div data-vorab>${stand.groessen.length ? balken(stand.groessen, null, null, []) : ""}</div>${fuss("")}`;
      return `<h2 data-f="titel" tabindex="-1">Noch keine Aufgabe gewählt</h2><p class="lead">Ohne Solaranlage, dynamischen Tarif oder Lastspitzen kann ein Speicher nichts sparen.</p>${lohntKasten()}${fuss("")}`;
    }
    const r = rechnung, e = r.ergebnis, g = groesse();
    if (!g) return `<h2 data-f="titel" tabindex="-1">Noch keine Aufgabe gewählt</h2><p class="lead">Ohne Solaranlage, dynamischen Tarif oder Lastspitzen kann ein Speicher nichts sparen.</p>${fuss("")}`;
    const beste = empfohlen(e), istEmpfohlen = g === beste, haus = a.art === "haus", d = daten!;
    const nein = !e.lohntSich;
    const held = nein && istEmpfohlen
      ? `<p class="ober">Unser Ergebnis${istBeispiel(a, r.messung) ? ` für den Beispielbetrieb, Region ${html(regionsname(d, a.betrieb.region)!)}` : ""}</p><h2 class="gross klein" data-f="titel" tabindex="-1">Ein Speicher lohnt sich hier heute nicht</h2><p class="lead">Selbst die beste Größe, ${kwh(g.kwh)}, spart in ${r.fall.jahre} Jahren ${eur(-g.gewinnEur)} weniger ein, als sie kostet.</p>`
      : `<p class="ober">${istEmpfohlen ? html(ueberschrift(a, r.messung, d)) : "Zum Vergleich"}</p><h2 class="gross" data-f="titel" tabindex="-1"><b>${z0(g.kwh)}</b>\u00a0kWh</h2><p class="lead">${
          istEmpfohlen ? fastGleichSatz(e) : `<button type="button" class="link" data-f="zurueck-empfehlung" data-g="${beste.kwh}">Zurück zur Empfehlung mit ${kwh(beste.kwh)}</button>`
        }</p>`;
    const sonne = e.solarKwh > 0;
    const autarkOhne = e.verbrauchKwh ? 1 - e.ohneSpeicher.bezugKwh / e.verbrauchKwh : 0;
    const fakten = `<dl class="fakt"><div><dt>Ersparnis im Jahr</dt><dd>${eur(g.ersparnisEur)}</dd></div><div><dt>Bezahlt nach</dt><dd>${bezahltNach(g)}</dd></div><div><dt>${g.gewinnEur < 0 ? "Verlust" : "Gewinn"} nach ${r.fall.jahre} Jahren</dt><dd>${eur(Math.abs(g.gewinnEur))}</dd></div>${
      !haus ? `<div><dt>Höchste Leistung</dt><dd>${z0(g.jahr.spitzeKw)} statt ${z0(e.ohneSpeicher.spitzeKw)}\u00a0kW</dd></div>`
        : sonne ? `<div><dt>Eigene Versorgung</dt><dd>${z0(g.eigeneVersorgung * 100)} % statt ${z0(autarkOhne * 100)} %</dd></div>` : ""}</dl>`;

    const einzel = r.einzel.get(g.kwh);
    const proben = gegenproben(e, g, a, d);
    const wort = urteil(proben, g);
    const wenn = `<h3>Und wenn es anders kommt?</h3>${wort ? `<p class="urteil"><b>${wort}</b></p>` : ""}<table class="wt"><thead><tr><th scope="col">Annahme</th><th scope="col">Gewinn mit ${kwh(g.kwh)}</th><th scope="col">Beste Größe dann</th></tr></thead><tbody>${proben
      .map((z) => `<tr><td>${z.name}</td><td>${eur(z.gewinnEur)}</td><td>${z.dann}</td></tr>`)
      .join("")}</tbody></table>${r.fall.netz && r.fall.aufgaben.spitze ? '<p class="hin">Ab 2029 gelten neue Regeln für Netzentgelte. Wie viel gekappte Spitzen dann sparen, steht noch nicht fest.</p>' : ""}`;

    let woher = "<h3>Woher die Ersparnis kommt</h3>";
    if (!einzel) woher += `<p class="hin">Wird für ${kwh(g.kwh)} aufgeteilt …</p>`;
    else {
      const posten = herkunftPosten(e, g, einzel.herkunft);
      const groesster = Math.max(1, ...posten.map((p) => p.eur));
      const balkig = einzel.herkunft.anteile.length > 1;
      woher += posten.map((p, i) => {
        const mitBalken = balkig ? p.name !== "Wartung" : i === 0;
        return `<div class="wz${mitBalken ? "" : " ab"}"><span>${p.name}</span><b>${eur(p.eur)}</b>${mitBalken ? `<i style="width:${Math.max(0.6, (Math.max(0, p.eur) / groesster) * 100).toFixed(1)}%"></i>` : ""}</div>`;
      }).join("") + `<div class="wz su"><span>Zusammen im Jahr</span><b>${eur(g.ersparnisEur)}</b></div>`;
      const merk = herkunftMerksatz(einzel.herkunft, g);
      if (merk) woher += `<p class="merk">${merk}</p>`;
    }
    if (r.fall.netz && r.fall.aufgaben.spitze && !g.jahr.oberesNetzentgelt)
      woher += '<p class="merk">Ihr Betrieb bleibt unter 2.500 Nutzungsstunden. Dort ist der Leistungspreis niedrig, deshalb bringen gekappte Spitzen wenig.</p>';

    const rechenschritte = () => {
      const w = rechenweg(e, g, r.fall);
      return `<div class="rollen"><table class="rt"><thead><tr><th scope="col">Ein Jahr</th><th scope="col">Ohne Speicher</th><th scope="col">Mit ${kwh(g.kwh)}</th></tr></thead><tbody>${w.jahr
        .map((z) => `<tr${z.summe ? ' class="su"' : ""}><th scope="row">${z.name}</th><td>${z.ohne}</td><td>${z.mit}</td></tr>`)
        .join("")}</tbody></table></div><ol class="weg">${w.schritte.map((s) => `<li><span>${s.text}</span><b>${s.wert}</b></li>`).join("")}</ol><p class="hin">${w.hinweis}</p>
<ul class="quellen">${quellen(a, r.messung, r.fall, d).map((s) => `<li>${html(s.was)}: ${s.url ? `<a href="${html(s.url)}" target="_blank" rel="noopener noreferrer">${html(s.titel)}</a>` : html(s.titel)}, Stand ${html(s.stand)}</li>`).join("")}</ul>`;
    };
    const tagAnsicht = () => {
      if (!einzel) return `<p class="hin">Wird gerechnet …</p>`;
      tag ??= r.fall.netz ? hoechsterTag(einzel.netzOhneKw) : 134;
      const name = tagesname(d.werte.jahr, tag);
      return `<div class="feld"><label for="vr-tag"><span>Tag im Jahr</span><output data-o="tag" aria-hidden="true">${name}</output></label><input id="vr-tag" data-f="tag" data-tag type="range" min="0" max="364" step="1" value="${tag}" aria-valuetext="${name}"></div><div class="tagbild" data-tagbild></div>`;
    };
    const annahmen = () => {
      const s = x();
      const links = regler("faktor", "Preis des Speichers", 60, 160, 5, s.faktor, speicherpreis(g, s.faktor));
      const rechts = s.vertrag === "dyn"
        ? wahlen("boersenjahr", "Börsenpreise aus dem Jahr", [["basis", String(d.werte.basisjahr)], ["gegenprobe", String(d.werte.gegenprobejahr)]], s.boersenjahr, `${d.werte.gegenprobejahr} war durch die Energiekrise teuer und schwankte stark.`)
        : haus ? regler("ct", "Strompreis ohne Grundpreis", 20, 50, 1, s.ct, `${z0(s.ct)}\u00a0ct/kWh`)
          : regler("ct", "Strompreis", 6, 25, 0.5, s.ct, `${z1(s.ct)}\u00a0ct/kWh`, "Ohne Netz und Abgaben.");
      return `<div class="sp2"><div>${links}</div><div>${rechts}</div></div>`;
    };

    return `${stand ? `<div class="neu"><p class="hin">Wird neu gerechnet …</p>${fortschritt()}</div>` : ""}
<div class="sp2 oben"><div>${held}${fakten}<p class="guete">${html(guete(a, r.messung, e, d))}</p><p class="regel">${regelSatz(e)}</p></div><div>${balken(e.groessen, g.kwh, beste.kwh, e.lohntSich ? e.fastGleichGutKwh : [])}</div></div>
<div class="sp2 mitte"><section>${woher}</section><section>${wenn}</section></div>
${lohntKasten()}
${klapp("rechnung", "Jeder Rechenschritt", !!offen.rechnung, rechenschritte)}${klapp("tag", "Ein Tag im Detail", !!offen.tag, tagAnsicht)}${klapp("annahmen", "Annahmen ändern", !!offen.annahmen, annahmen)}
${anfrageKasten(g, !!einzel)}<div class="fuss"><button type="button" class="b2" data-f="zurueck" data-zu="3">Zurück</button></div>`;
  }

  /** Preis je kWh beim gestellten Regler; die Größe ist noch mit dem alten Faktor gerechnet. */
  const speicherpreis = (g: Groessenergebnis, faktor: number) =>
    `${eur((g.anschaffungEur / g.kwh / rechnung!.fall.speicher.preisfaktor) * (faktor / 100))} je kWh bei ${kwh(g.kwh)}`;

  /** Nur für den Betrieb ohne eigenen Lastgang. */
  function lohntKasten() {
    if (!istBeispiel(a, messung())) return "";
    const l = lohntGenaueRechnung(a, daten!);
    return `<div class="lohnt"><h3>${l.titel}</h3><ul>${l.gruende.map((g) => `<li>${g}</li>`).join("")}</ul><div class="reihe">${dateiknopf("bezug", "Eigenen Lastgang hochladen")}</div></div>`;
  }

  function anfrageKasten(g: Groessenergebnis, bereit: boolean) {
    const haus = a.art === "haus", einbau = window.VoltPilotSpeicherRechner;
    const m = rechnung!.messung;
    const feld = (k: "email" | "name" | "telefon" | "wechselrichter", titel: string, attribute: string) =>
      `<label><span>${titel}</span><input ${attribute} data-f="f-${k}" data-form="${k}" value="${html(form[k])}"></label>`;
    const werbung = haekchen("werbung", "VoltPilot darf mich auch zu Angeboten anschreiben.", form.werbung);
    const datenschutz = einbau?.datenschutzUrl ? `<p class="hin"><a href="${html(einbau.datenschutzUrl)}" target="_blank" rel="noopener">Datenschutzhinweise</a></p>` : "";
    const meldung = versand === "fehler" ? '<p class="warn" role="alert">Das Senden hat nicht geklappt. Bitte versuchen Sie es noch einmal.</p>' : "";
    const knopf = (text: string) => `<button type="submit" class="b1" data-f="senden"${versand === "sendet" || !bereit ? " disabled" : ""}>${versand === "sendet" ? "Wird gesendet …" : text}</button>`;
    const ohneVersand = '<form><p>Der Versand ist auf dieser Seite noch nicht eingerichtet.</p></form>';

    let formular = "";
    if (offen.bericht) {
      formular = !einbau?.sende ? ohneVersand : versand === "gesendet" ? '<form><p role="status">Der Bericht ist heruntergeladen.</p></form>'
        : `<form data-art="bericht"><div class="felder">${feld("email", "E-Mail-Adresse für den Bericht", 'type="email" required autocomplete="email" placeholder="name@beispiel.de"')}</div>
<p class="hin">Nach dem Absenden lädt der Bericht sofort herunter. Die Adresse dient nur dem Bericht.</p><br>${werbung}${meldung}${knopf("Bericht herunterladen")}${datenschutz}</form>`;
    } else if (offen.anfrage) {
      const mit: [string, string][] = [["Angaben", "wie oben gewählt"], ["Größe", kwh(g.kwh)], ["Bericht", "die Rechnung als PDF"]];
      if (m && form.messwerte) mit.push(["Messwerte", m.einspeisung && m.einspeiseName !== m.name ? `${m.name}, ${m.einspeiseName}` : m.name]);
      formular = !einbau?.sende ? ohneVersand : versand === "gesendet" ? '<form><p role="status">Danke. Ihre Anfrage ist angekommen, wir melden uns bei Ihnen.</p></form>'
        : `<form data-art="anfrage"><div class="felder">${feld("name", "Name", 'type="text" required autocomplete="name"')}${feld("email", "E-Mail-Adresse", 'type="email" required autocomplete="email"')}${feld("telefon", "Telefon, freiwillig", 'type="tel" autocomplete="tel"')}${feld("wechselrichter", "Ihr Wechselrichter, falls bekannt", 'type="text" placeholder="Hersteller und Modell"')}
<label class="breit"><span>Nachricht, freiwillig</span><textarea data-f="f-nachricht" data-form="nachricht">${html(form.nachricht)}</textarea></label></div>
${m ? haekchen("messwerte", "Meine Messwerte mitsenden", form.messwerte) : ""}${werbung}
<p><b>Das geht mit der Anfrage mit:</b></p><dl>${mit.map(([k, v]) => `<dt>${k}</dt><dd>${html(v)}</dd>`).join("")}</dl>${meldung}${knopf("Anfrage senden")}${datenschutz}</form>`;
    }
    return `<div class="anf"><div class="kopfz"><div><h3>Passt das zu Ihrem ${haus ? "Haus" : "Betrieb"}?</h3><p>Vor dem Kauf rechnen wir Ihre Größe noch einmal nach und prüfen Ihren Wechselrichter.</p></div>
<div class="tun"><button type="button" class="b1" data-f="k-anfrage" data-k="anfrage" aria-expanded="${!!offen.anfrage}">Ergebnis besprechen</button><button type="button" class="b2" data-f="k-bericht" data-k="bericht" aria-expanded="${!!offen.bericht}">Bericht als PDF</button></div></div>
${formular}<p class="hin"><button type="button" class="link" data-f="csv" data-csv${bereit ? "" : " disabled"}>15-Minuten-Werte als CSV herunterladen</button></p></div>`;
  }

  // ---------- Anzeigen

  function zeigeBilder() {
    const jahr = q("[data-jahr]");
    if (jahr && daten && a.art === "betrieb") {
      const u = upload();
      const last = u?.bezug ? u.bezug.last : aufJahresverbrauch(daten.reihen[a.betrieb.muster], a.betrieb.mwh * 1000);
      jahr.innerHTML = jahresbild(last, jahr.clientWidth);
    }
    const platz = q("[data-tagbild]"), g = groesse();
    const einzel = g && rechnung!.einzel.get(g.kwh);
    if (platz && einzel) platz.innerHTML = tagesbild(einzel, tag!, daten!.werte.jahr, g.spitzenzielKw, platz.clientWidth);
  }

  function zeige(zumAnfang = false) {
    const fokus = (wurzel.activeElement as HTMLElement | null)?.dataset.f;
    let innen: string;
    if (schritt === 1) innen = start();
    else if (datenFehler)
      innen = `<h2 data-f="titel" tabindex="-1">Die Daten konnten nicht geladen werden</h2><p class="lead">Bitte prüfen Sie Ihre Verbindung.</p><div class="fuss"><button type="button" class="b2" data-f="zurueck" data-zu="1">Zurück</button><button type="button" class="b1" data-f="laden" data-laden>Noch einmal versuchen</button></div>`;
    else if (!daten) innen = `<h2 data-f="titel" tabindex="-1">Daten werden geladen</h2><p class="lead" role="status">Einen Augenblick.</p>`;
    else innen = schritt === 2 ? angaben() : schritt === 3 ? aufgaben() : ergebnisSeite();
    seite.innerHTML = leiste() + innen;
    zeigeBilder();
    if (zumAnfang) {
      (q<HTMLElement>("h1, h2"))?.focus({ preventScroll: true });
      if (ziel.getBoundingClientRect().top < 0) ziel.scrollIntoView({ block: "start" });
    } else if (fokus) {
      q<HTMLElement>(`[data-f="${CSS.escape(fokus)}"]`)?.focus({ preventScroll: true });
    }
  }

  function gehe(n: number) {
    schritt = n;
    offen = {};
    versand = "";
    if (n < 4) verwerfe();
    zeige(true);
    if (n === 4) void berechne();
  }

  // ---------- Bericht, CSV, Anfrage

  function lade(inhalt: BlobPart, art: string, name: string) {
    const url = URL.createObjectURL(new Blob([inhalt], { type: art }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    // der Browser braucht die Adresse noch, während er speichert
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function baueBericht() {
    const r = rechnung!, g = groesse()!;
    return bericht({
      angaben: a, liste: angabenliste(a, r.messung, daten!), messung: r.messung, daten: daten!,
      fall: r.fall, ergebnis: r.ergebnis, groesse: g, einzelheiten: r.einzel.get(g.kwh)!,
    }) as Uint8Array<ArrayBuffer>;
  }

  async function sende(art: Anfrage["art"]) {
    const senden = window.VoltPilotSpeicherRechner!.sende!;
    const r = rechnung!, g = groesse()!, pdf = baueBericht(), m = r.messung;
    const u = upload();
    const dateien = art === "anfrage" && form.messwerte && m
      ? [m.datei, ...(m.einspeisung && u!.einspeiseWahl === "datei" ? [u!.einspeiseDatei!] : [])]
      : [];
    const anfrage: Anfrage = {
      art, email: form.email, werbung: form.werbung, groesseKwh: g.kwh,
      angaben: angabenliste(a, m, daten!), bericht: new Blob([pdf], { type: "application/pdf" }), messwerte: dateien,
      ...(art === "anfrage" ? { name: form.name, telefon: form.telefon, wechselrichter: form.wechselrichter, nachricht: form.nachricht } : {}),
    };
    versand = "sendet";
    zeige();
    try {
      await senden(anfrage);
      versand = "gesendet";
      if (art === "bericht") lade(pdf, "application/pdf", "voltpilot-speicher-bericht.pdf");
    } catch {
      versand = "fehler";
    }
    zeige();
  }

  // ---------- Ereignisse

  async function mitUpload(u: Upload, arbeit: () => Promise<void>) {
    u.laedt = true;
    zeige();
    await arbeit();
    u.laedt = false;
    if (upload() !== u) return;
    zeige();
    if (u.fehler) sage(u.fehler.message);
    else if (u.bezug) sage(`Datei gelesen: ${kwh(u.bezug.jahresverbrauchKwh)} im Jahr.`);
    // auf der Ergebnisseite gibt es keine Rückfragen, dorthin gehört die Datei nicht
    if (schritt === 4) gehe(2);
  }

  const liesAlles = (u: Upload) => mitUpload(u, async () => {
    await liesBezug(u, kern(), daten!.werte.basisjahr);
    if (u.bezug) await liesEinspeisung(u, kern(), daten!.werte.basisjahr);
  });

  /** Werte setzen; auf der Ergebnisseite folgt eine neue Rechnung. */
  function setze(k: string, wert: string | number | boolean) {
    (x() as unknown as Record<string, unknown>)[k] = wert;
    // ein dynamischer Tarif bringt die Aufgabe mit, die er ermöglicht
    if (k === "vertrag") x().guenstigLaden = wert === "dyn";
    versand = "";
    if (schritt === 4) void berechne();
    else zeige();
  }

  seite.addEventListener("click", (ev) => {
    const b = (ev.target as Element).closest("button");
    if (!b || b.disabled || b.type === "submit") return;
    const d = b.dataset;
    if (d.art && b.classList.contains("tuer")) {
      a.art = d.art as Art;
      wahl = null;
      gehe(2);
      void ladeDaten();
    } else if (d.zu) gehe(Number(d.zu));
    else if (d.w) setze(d.w, d.v!);
    else if (d.t) setze(d.t, !(x() as unknown as Record<string, unknown>)[d.t]);
    else if (d.k) {
      const k = d.k;
      offen[k] = !offen[k];
      // Bericht und Anfrage teilen sich den Platz
      if (k === "anfrage" || k === "bericht") {
        offen[k === "anfrage" ? "bericht" : "anfrage"] = false;
        versand = "";
      }
      zeige();
    } else if (d.g) {
      wahl = rechnung && Number(d.g) === rechnung.ergebnis.besteKwh ? null : Number(d.g);
      versand = "";
      zeige();
      void holeEinzelheiten();
    } else if ("weg" in d) {
      uploads[a.art] = null;
      zeige();
      q<HTMLElement>('[data-f="bezug"]')?.focus();
    } else if ("neu" in d) void berechne();
    else if ("laden" in d) void ladeDaten();
    else if ("csv" in d) {
      const r = rechnung!, g = groesse()!;
      lade(viertelstundenCsv(r.fall, r.einzel.get(g.kwh)!, daten!.werte.jahr), "text/csv;charset=utf-8", "voltpilot-speicher-viertelstunden.csv");
    }
  });

  seite.addEventListener("input", (ev) => {
    const i = ev.target as HTMLInputElement;
    const { r, x: textfeldName, form: formfeld } = i.dataset;
    if (r) {
      // beim Ziehen nur die Anzeige; gerechnet und neu aufgebaut wird beim Loslassen
      (x() as unknown as Record<string, unknown>)[r] = Number(i.value);
      const v = Number(i.value);
      const text = r === "kwh" ? `${kwh(v)} im Jahr` : r === "mwh" ? `${kwh(v * 1000)} im Jahr` : r === "pv" ? (v ? `${z0(v)}\u00a0kWp` : "keine")
        : r === "faktor" ? speicherpreis(groesse()!, v) : r === "verguetungCt" || (r === "ct" && a.art === "betrieb") ? `${z1(v)}\u00a0ct/kWh` : `${z0(v)}\u00a0ct/kWh`;
      q(`[data-o="${r}"]`)!.textContent = text;
      i.setAttribute("aria-valuetext", text);
      if (r === "mwh") zeigeBilder();
    } else if ("tag" in i.dataset) {
      tag = Number(i.value);
      const name = tagesname(daten!.werte.jahr, tag);
      q('[data-o="tag"]')!.textContent = name;
      i.setAttribute("aria-valuetext", name);
      zeigeBilder();
    } else if (textfeldName) (x() as unknown as Record<string, unknown>)[textfeldName] = i.value;
    else if (formfeld) (form as unknown as Record<string, unknown>)[formfeld] = i.value;
  });

  seite.addEventListener("change", (ev) => {
    const i = ev.target as HTMLInputElement;
    const { r, s, c, d, solar } = i.dataset;
    const u = upload();
    if (r) setze(r, Number(i.value));
    else if (c) {
      (form as unknown as Record<string, unknown>)[c] = i.checked;
      zeige();
    } else if (d && i.files?.[0]) {
      const datei = i.files[0];
      if (d === "bezug") {
        const neu = (uploads[a.art] = neuerUpload(datei));
        void ladeDaten().then(() => liesAlles(neu));
      } else if (u) {
        u.einspeiseDatei = datei;
        void mitUpload(u, () => liesEinspeisung(u, kern(), daten!.werte.basisjahr));
      }
    } else if (solar && u) {
      void mitUpload(u, () => setzeSolarStandort(u, solar === "ja", kern(), daten!.werte.basisjahr));
    } else if (s === "einheit" && u) {
      u.einheit = i.value as Einheit;
      void liesAlles(u);
    } else if (s === "spalte" && u) {
      u.spalte = Number(i.value);
      void liesAlles(u);
    } else if (s === "einspeisung" && u) {
      u.einspeiseWahl = i.value;
      void mitUpload(u, () => liesEinspeisung(u, kern(), daten!.werte.basisjahr));
    } else if (s) setze(s, i.value);
  });

  seite.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const art = (ev.target as HTMLFormElement).dataset.art as Anfrage["art"] | undefined;
    if (art && versand !== "sendet") void sende(art);
  });

  let breite = 0;
  new ResizeObserver(() => {
    if (Math.abs(ziel.clientWidth - breite) <= 8) return;
    breite = ziel.clientWidth;
    zeigeBilder();
  }).observe(ziel);

  zeige();
}

function einhaengen() {
  const ziel = document.getElementById("speicher-rechner");
  if (ziel) starte(ziel);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", einhaengen);
else einhaengen();
