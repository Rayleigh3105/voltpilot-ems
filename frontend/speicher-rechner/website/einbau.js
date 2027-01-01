/*
 * Versand von Bericht und Anfrage auf voltpilot.de. Odoo liefert diese Datei als eigenen Anhang aus;
 * der Rechner findet `sende` erst beim Absenden, die Reihenfolge der Skripte ist deshalb frei.
 */
(() => {
  const ZIEL = "/website/form/crm.lead";
  const RECAPTCHA = "https://www.recaptcha.net/recaptcha/api.js?render=";
  const ziel = document.getElementById("speicher-rechner");
  let geladen = null;

  const html = (t) => String(t).replace(/[&<>"]/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[z]);

  // Google wird erst beim Absenden angefragt: wer nur rechnet, schickt nichts dorthin.
  function ladeRecaptcha(schluessel) {
    geladen ??= new Promise((ok, fehler) => {
      const skript = document.createElement("script");
      const uhr = setTimeout(() => fehler(new Error("reCAPTCHA antwortet nicht")), 15000);
      skript.src = RECAPTCHA + encodeURIComponent(schluessel);
      skript.onload = () => window.grecaptcha.ready(() => { clearTimeout(uhr); ok(); });
      skript.onerror = () => { clearTimeout(uhr); fehler(new Error("reCAPTCHA ist blockiert")); };
      document.head.appendChild(skript);
    }).catch((e) => { geladen = null; throw e; });
    return geladen;
  }

  function beschreibung(a) {
    const zeilen = (paare) => "<p>" + paare.map(([k, v]) => `${html(k)}: ${html(v)}`).join("<br>") + "</p>";
    const kopf = [
      ["Herkunft", "Speicher-Rechner"],
      ["Empfohlene oder gewählte Größe", a.groesseKwh === null ? "keine" : `${a.groesseKwh} kWh`],
      ...(a.art === "anfrage" ? [["Wechselrichter", a.wechselrichter || "nicht angegeben"]] : []),
      ["Werbung erlaubt", a.werbung ? "ja" : "nein"],
      ["Messwerte angehängt", a.messwerte.length ? "ja" : "nein"],
    ];
    const hinweis = a.art === "anfrage"
      ? "Vor dem Kauf die Größe mit dem Planer aus voltpilot-ems nachrechnen und den Wechselrichter prüfen."
      : a.werbung
        ? "Nur Bericht angefordert."
        : "Nur Bericht angefordert. Die Adresse dient dem Bericht, nicht anschreiben.";
    return zeilen(kopf) + `<p><b>${html(hinweis)}</b></p>` +
      (a.nachricht ? `<p><b>Nachricht</b><br>${html(a.nachricht).replace(/\n/g, "<br>")}</p>` : "") +
      "<p><b>Angaben</b></p>" + zeilen(a.angaben);
  }

  async function sende(a) {
    const schluessel = ziel.dataset.recaptcha;
    await ladeRecaptcha(schluessel);
    const daten = new FormData();
    daten.append("csrf_token", window.odoo.csrf_token);
    daten.append("name", a.art === "anfrage" ? `Speicher-Rechner: Anfrage von ${a.name}` : `Speicher-Rechner: Bericht für ${a.email}`);
    daten.append("email_from", a.email);
    if (a.name) daten.append("contact_name", a.name);
    if (a.telefon) daten.append("phone", a.telefon);
    daten.append("description", beschreibung(a));
    // Odoo hängt jede mitgeschickte Datei unter ihrem Dateinamen an den Lead.
    daten.append("bericht", a.bericht, "speicher-rechner-bericht.pdf");
    a.messwerte.forEach((datei, i) => daten.append(`messwerte_${i}`, datei, datei.name));
    daten.append("recaptcha_token_response", await window.grecaptcha.execute(schluessel, { action: "website_form" }));

    const antwort = await fetch(ZIEL, { method: "POST", body: daten, signal: AbortSignal.timeout(60000) });
    // Odoo antwortet auch auf ein abgelehntes Formular mit 200; gespeichert ist nur, was eine Lead-Nummer zurückgibt.
    const ergebnis = antwort.ok ? await antwort.json() : null;
    if (!ergebnis?.id) throw new Error(`Nicht gespeichert (${antwort.status})`);
  }

  window.VoltPilotSpeicherRechner = { sende, datenschutzUrl: "/datenschutz#speicher-rechner" };
})();
