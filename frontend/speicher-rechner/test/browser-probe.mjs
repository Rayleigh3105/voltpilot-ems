// Die gebaute Seite im Browser (Chromium, Firefox oder WebKit): allein mit einem Element, einem Skript
// und einer Datendatei, und als Seite aus website/seite.xml mit einbau.js. Geprüft wird, was nur im
// Browser sichtbar ist.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import * as playwright from "playwright";

// BROWSER=webkit steht für Safari, BROWSER=firefox für Firefox.
const motor = playwright[process.env.BROWSER || "chromium"];
// Safari erreicht Knöpfe ab Werk nur mit Wahltaste und Tab, wie auf jeder Website.
const TAB = process.env.BROWSER === "webkit" ? "Alt+Tab" : "Tab";

const wurzel = fileURLToPath(new URL("..", import.meta.url));
const seiteHtml = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Speicher-Rechner</title><body style="margin:0"><div id="speicher-rechner"></div><script src="speicher-rechner.js" defer></script>`;
const messdatei = `${wurzel}test/daten/lastgang-viertelstunden-kw.csv`;

// Anforderung: Fertig als eine Skript- und eine Datendatei für die Website
assert.deepEqual((await readdir(`${wurzel}dist`)).sort(), ["speicher-rechner-daten.bin", "speicher-rechner.js"]);

// Ein echter Server statt abgefangener Anfragen: WebKit lädt den Worker aus dem Skript sonst nicht.
let startseite = seiteHtml, leadAntwort = "", leads = [];
const server = createServer(async (anfrage, antwort) => {
  const pfad = anfrage.url.slice(1);
  const sende = (art, inhalt) => antwort.writeHead(200, { "content-type": art }).end(inhalt);
  if (!pfad) return sende("text/html; charset=utf-8", startseite);
  if (pfad === "website/form/crm.lead") {
    leads.push(anfrage.method);
    return sende("application/json", leadAntwort);
  }
  const datei = pfad === "einbau.js" ? `${wurzel}website/einbau.js` : `${wurzel}dist/${pfad}`;
  const inhalt = await readFile(datei).catch(() => null);
  if (inhalt === null) return antwort.writeHead(404).end();
  sende(pfad.endsWith(".js") ? "text/javascript; charset=utf-8" : "application/octet-stream", inhalt);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const adresse = `http://127.0.0.1:${server.address().port}/`;

const browser = await motor.launch();

async function oeffne(breite) {
  const kontext = await browser.newContext({ viewport: { width: breite, height: 900 }, acceptDownloads: true });
  const seite = await kontext.newPage();
  const fehler = [], anfragen = [];
  seite.on("pageerror", (e) => fehler.push(e.message));
  seite.on("console", (m) => m.type() === "error" && fehler.push(m.text()));
  // Worker und Schriften stecken im Skript und kommen als blob- und data-Adressen
  // der Browser holt sich nebenbei ein Seitenzeichen
  seite.on("request", (r) => /^https?:/.test(r.url()) && !r.url().endsWith("favicon.ico") && anfragen.push(`${r.method()} ${r.url()}`));
  startseite = seiteHtml;
  await seite.goto(adresse);
  return { kontext, seite, fehler, anfragen };
}

const knopf = (seite, name) => seite.getByRole("button", { name });
const ueberschrift = (seite, name) => seite.getByRole("heading", { name });
const fertig = (seite) => seite.getByRole("heading", { name: "Passt das zu Ihrem" }).waitFor({ timeout: 60_000 });
const imFokus = (seite) => seite.evaluate(() => {
  const e = document.getElementById("speicher-rechner").shadowRoot.activeElement;
  return e && (e.getAttribute("aria-label") || e.textContent || e.id).trim();
});

/** Mit der Tabulatortaste bis zu einem Element, dessen Name passt; ohne Maus erreichbar. */
async function tabZu(seite, muster) {
  for (let i = 0; i < 60; i++) {
    await seite.keyboard.press(TAB);
    const name = await seite.evaluate(() => {
      const e = document.getElementById("speicher-rechner").shadowRoot.activeElement;
      return e ? (e.labels?.[0]?.textContent ?? e.textContent ?? "").trim() : "";
    });
    if (muster.test(name)) return;
  }
  assert.fail(`mit der Tastatur nicht erreicht: ${muster}`);
}

// Anforderung: bedienbar mit Tastatur und Vorleseprogramm; keine Eingabe verlässt den Browser ohne Anfrage
async function haushaltPerTastatur() {
  const { kontext, seite, fehler, anfragen } = await oeffne(1280);
  await tabZu(seite, /^Für zu Hause/);
  await seite.keyboard.press("Enter");
  await ueberschrift(seite, "Ihr Verbrauch und Ihre Solaranlage").waitFor();
  assert.equal(await imFokus(seite), "Ihr Verbrauch und Ihre Solaranlage");

  const regler = seite.getByRole("slider", { name: /Stromverbrauch/ });
  await tabZu(seite, /^Stromverbrauch/);
  await seite.keyboard.press("ArrowRight");
  assert.equal(await regler.getAttribute("aria-valuetext"), "4.600\u00a0kWh im Jahr");
  // der Neuaufbau nach dem Ändern darf den Fokus nicht verlieren
  await seite.keyboard.press("ArrowRight");
  assert.equal(await regler.inputValue(), "4700");

  await tabZu(seite, /^Weiter/);
  await seite.keyboard.press("Enter");
  await tabZu(seite, /^Größe berechnen/);
  await seite.keyboard.press("Enter");
  await fertig(seite);
  assert.match(await seite.locator("[aria-live]").textContent(), /^Fertig gerechnet: .*kWh sind sinnvoll\.$/);

  const gewaehlt = seite.getByRole("button", { name: /empfohlen$/ });
  assert.equal(await gewaehlt.getAttribute("aria-pressed"), "true");
  await tabZu(seite, /^4$/);
  await seite.keyboard.press("Enter");
  await seite.getByText("Zum Vergleich").waitFor();
  assert.match(await imFokus(seite), /^4.kWh: Gewinn/);

  await knopf(seite, "Ein Tag im Detail").click();
  const tag = seite.getByRole("slider", { name: /Tag im Jahr/ });
  await tag.focus();
  await seite.keyboard.press("ArrowRight");
  assert.equal(await tag.getAttribute("aria-valuetext"), "Sonntag, 16. Mai");
  await seite.getByRole("img", { name: "Strom aus dem Netz am Sonntag, 16. Mai" }).waitFor();

  // ohne Einbau der Website wird nichts angeboten, was nicht ankäme
  await knopf(seite, "Bericht als PDF").click();
  await seite.getByText("Der Versand ist auf dieser Seite noch nicht eingerichtet.").waitFor();

  const [csv] = await Promise.all([seite.waitForEvent("download"), knopf(seite, /als CSV herunterladen/).click()]);
  assert.equal((await readFile(await csv.path(), "utf8")).trimEnd().split("\r\n").length, 35_041);

  await seite.evaluate(() => {
    window.gesendet = [];
    window.VoltPilotSpeicherRechner = { sende: async (a) => void window.gesendet.push({ ...a, bericht: await a.bericht.text(), messwerte: a.messwerte.map((f) => f.name) }) };
  });
  await knopf(seite, "Bericht als PDF").click();
  await knopf(seite, "Bericht als PDF").click();
  await seite.getByLabel("E-Mail-Adresse für den Bericht").fill("name@beispiel.de");
  assert.equal(await seite.evaluate(() => window.gesendet.length), 0);
  const [pdf] = await Promise.all([seite.waitForEvent("download"), knopf(seite, "Bericht herunterladen").click()]);
  assert.ok((await readFile(await pdf.path(), "latin1")).startsWith("%PDF-"));
  const [bericht] = await seite.evaluate(() => window.gesendet);
  assert.deepEqual([bericht.art, bericht.email, bericht.werbung, bericht.messwerte], ["bericht", "name@beispiel.de", false, []]);

  assert.deepEqual(anfragen, [`GET ${adresse}`, `GET ${adresse}speicher-rechner.js`, `GET ${adresse}speicher-rechner-daten.bin`]);
  assert.deepEqual(await kontext.cookies(), []);
  assert.equal(await seite.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.deepEqual(fehler, []);
  await kontext.close();
}

// Anforderung: Messwerte hochladen, nach der Solaranlage fragen, Einheit änderbar, mitsenden nur mit Häkchen
async function haushaltMitMesswerten() {
  const { kontext, seite, fehler } = await oeffne(390);
  await knopf(seite, /Für zu Hause/).click();
  await seite.getByLabel("Messwerte hochladen").setInputFiles(messdatei);
  await seite.getByText("Bitte beantworten Sie die Frage zur Solaranlage.").waitFor();
  assert.ok(await knopf(seite, "Weiter").isDisabled());
  const verbrauch = seite.locator("dl.werte dd").first();
  const inKw = await verbrauch.textContent();
  await seite.getByLabel("Einheit in der Datei").selectOption("W");
  const zahl = (t) => Number(t.replace(/\D/g, ""));
  await seite.waitForFunction((alt) => document.getElementById("speicher-rechner").shadowRoot.querySelector("dl.werte dd")?.textContent !== alt, inKw);
  assert.ok(Math.abs(zahl(await verbrauch.textContent()) - zahl(inKw) / 1000) <= 1);
  await seite.getByLabel("Einheit in der Datei").selectOption("kW");
  await seite.getByRole("radio", { name: "Nein" }).check();
  await knopf(seite, "Weiter").click();
  await knopf(seite, "Größe berechnen").click();
  await fertig(seite);
  await seite.getByText(/Gerechnet mit Ihren eigenen Messwerten/).waitFor();

  await seite.evaluate(() => {
    window.gesendet = [];
    window.VoltPilotSpeicherRechner = { sende: async (a) => void window.gesendet.push(a.messwerte.map((f) => f.name)) };
  });
  const sende = async (mitMesswerten) => {
    await knopf(seite, "Ergebnis besprechen").click();
    await seite.getByLabel("Name").fill("Erika Muster");
    await seite.getByLabel("E-Mail-Adresse").fill("name@beispiel.de");
    await seite.getByRole("checkbox", { name: "Meine Messwerte mitsenden" }).setChecked(mitMesswerten);
    await knopf(seite, "Anfrage senden").click();
    await seite.getByText("Ihre Anfrage ist angekommen").waitFor();
    await knopf(seite, "Ergebnis besprechen").click();
  };
  await sende(false);
  await sende(true);
  assert.deepEqual(await seite.evaluate(() => window.gesendet), [[], ["lastgang-viertelstunden-kw.csv"]]);
  assert.equal(await seite.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(fehler, []);
  await kontext.close();
}

// Anforderung: ein Betrieb bekommt eine Größe nur mit eigenem Lastgang, sonst das gekennzeichnete Beispiel
async function betrieb() {
  const { kontext, seite, fehler } = await oeffne(390);
  await knopf(seite, /Für den Betrieb/).click();
  await seite.getByLabel("In welcher Region steht das Dach?").selectOption("nord");
  await seite.getByLabel("Ihr Netzbetreiber").selectOption("eigen");
  await knopf(seite, "Weiter").click();
  await seite.getByText("Es fehlen noch Ihre Netzpreise.", { exact: false }).waitFor();
  assert.ok(await knopf(seite, "Größe berechnen").isDisabled());
  await knopf(seite, "Zurück").click();
  await seite.getByLabel(/Leistungspreis in/).fill("150");
  await seite.getByLabel(/Arbeitspreis Netz/).fill("2,5");
  await knopf(seite, "Weiter").click();
  await knopf(seite, "Größe berechnen").click();
  await fertig(seite);
  await seite.getByText(/Beispielbetrieb.*Region Nord/).first().waitFor();
  await ueberschrift(seite, /Eine genaue Rechnung lohnt sich|Bisher spricht wenig/).waitFor();

  await seite.getByLabel("Eigenen Lastgang hochladen").setInputFiles(messdatei);
  await seite.getByRole("radio", { name: "Nein" }).check();
  await knopf(seite, "Weiter").click();
  await knopf(seite, "Größe berechnen").click();
  await fertig(seite);
  assert.equal(await seite.getByText(/Beispielbetrieb/).count(), 0);
  assert.equal(await seite.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(fehler, []);
  await kontext.close();
}

// Anforderung: die Seite auf voltpilot.de sendet als Lead; ein Bericht lädt nur, wenn der Lead gespeichert ist
async function websiteSeite() {
  const vorlage = await readFile(`${wurzel}website/seite.xml`, "utf8");
  const koerper = vorlage.slice(vorlage.indexOf('<div id="wrap"'), vorlage.indexOf("</t>"))
    .replace("__DATEN__", "speicher-rechner-daten.bin").replace("__EINBAU__", "einbau.js").replace("__SKRIPT__", "speicher-rechner.js")
    // QWeb schließt leere Elemente selbst aus, im HTML bliebe das Element offen
    .replace(/<(div|script)\b([^>]*)\/>/g, "<$1$2></$1>");
  const html = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Speicher-Rechner</title><script>var odoo={csrf_token:"csrf-probe"}</script><body style="margin:0">${koerper}`;
  const kontext = await browser.newContext({ viewport: { width: 390, height: 900 }, acceptDownloads: true });
  const seite = await kontext.newPage();
  const fehler = [];
  startseite = html;
  leads = [];
  leadAntwort = '{"error_fields": ["email_from"]}';
  seite.on("pageerror", (e) => fehler.push(e.message));
  await seite.goto(adresse);
  await knopf(seite, /Für zu Hause/).click();
  await knopf(seite, "Weiter").click();
  await knopf(seite, "Größe berechnen").click();
  await fertig(seite);
  // erst jetzt: eine abgefangene Adresse verhindert in WebKit den Start des Workers
  await seite.route("https://www.recaptcha.net/**", (r) => r.fulfill({
    contentType: "text/javascript", body: "window.grecaptcha={ready:(f)=>f(),execute:async()=>'token-probe'}",
  }));
  await knopf(seite, "Bericht als PDF").click();
  assert.equal(await seite.getByRole("link", { name: "Datenschutzhinweise" }).getAttribute("href"), "/datenschutz#speicher-rechner");
  await seite.getByLabel("E-Mail-Adresse für den Bericht").fill("name@beispiel.de");

  let geladen = 0;
  seite.on("download", () => geladen++);
  await knopf(seite, "Bericht herunterladen").click();
  await seite.getByRole("alert").filter({ hasText: "Das Senden hat nicht geklappt" }).waitFor();
  assert.equal(geladen, 0);

  leadAntwort = '{"id": 34}';
  const [pdf] = await Promise.all([seite.waitForEvent("download"), knopf(seite, "Bericht herunterladen").click()]);
  assert.ok((await readFile(await pdf.path(), "latin1")).startsWith("%PDF-"));
  assert.deepEqual(leads, ["POST", "POST"]);
  assert.equal(await seite.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(fehler, []);
  await kontext.close();
}

try {
  for (const probe of [haushaltPerTastatur, haushaltMitMesswerten, betrieb, websiteSeite]) {
    await probe();
    console.log(`ok ${probe.name}`);
  }
} finally {
  await browser.close();
  server.close();
}
