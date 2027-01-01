/**
 * Der Einbau auf voltpilot.de (`website/einbau.js`). Auftrag: Bericht und Anfrage kommen als Lead mit
 * Herkunft Speicher-Rechner an, Messwerte nur mit Häkchen, und ein nicht gespeicherter Lead gilt nicht als gesendet.
 * Die Antworten sind die Formen, die das Website-Formular von Odoo liefert.
 */
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import type { Anfrage } from "../src/ui/anfrage";

const quelle = readFileSync(new URL("../website/einbau.js", import.meta.url), "utf8");

function baueEin(antwort: () => Response, recaptcha: "da" | "blockiert" = "da") {
  const gesendet: { url: string; daten: FormData }[] = [];
  const window: Record<string, any> = { odoo: { csrf_token: "csrf-1" } };
  const grecaptcha = { ready: (f: () => void) => f(), execute: async () => "token-1" };
  const document = {
    getElementById: () => ({ dataset: { recaptcha: "schluessel" } }),
    createElement: () => ({}) as { src: string; onload(): void; onerror(): void },
    head: {
      appendChild: (s: { onload(): void; onerror(): void }) =>
        queueMicrotask(() => {
          if (recaptcha === "blockiert") return s.onerror();
          window.grecaptcha = grecaptcha;
          s.onload();
        }),
    },
  };
  const fetch = async (url: string, opt: RequestInit) => {
    gesendet.push({ url, daten: opt.body as FormData });
    return antwort();
  };
  runInNewContext(quelle, { window, document, fetch, FormData, AbortSignal, setTimeout, clearTimeout });
  return { sende: window.VoltPilotSpeicherRechner.sende as (a: Anfrage) => Promise<void>, gesendet };
}

const felder = (d: FormData) => {
  const aus: [string, FormDataEntryValue][] = [];
  d.forEach((v, k) => void aus.push([k, v]));
  return aus;
};
const gespeichert = () => new Response('{"id": 34}');
const anfrage: Anfrage = {
  art: "anfrage", email: "name@beispiel.de", werbung: false, name: "Erika Muster", telefon: "", wechselrichter: "Deye SUN-12K",
  nachricht: "Bitte <bald> melden", groesseKwh: 7, angaben: [["Stromverbrauch", "4.500 kWh"]],
  bericht: new Blob(["%PDF-1.4"]), messwerte: [],
};

describe("Einbau auf der Website", () => {
  it("legt eine Anfrage als Lead mit Herkunft, Wechselrichter und PDF an", async () => {
    const { sende, gesendet } = baueEin(gespeichert);
    await sende(anfrage);
    const [{ url, daten }] = gesendet;
    expect(url).toBe("/website/form/crm.lead");
    expect(daten.get("csrf_token")).toBe("csrf-1");
    expect(daten.get("recaptcha_token_response")).toBe("token-1");
    expect(daten.get("name")).toBe("Speicher-Rechner: Anfrage von Erika Muster");
    expect(daten.get("email_from")).toBe("name@beispiel.de");
    expect(daten.has("phone")).toBe(false);
    const text = daten.get("description") as string;
    expect(text).toContain("Herkunft: Speicher-Rechner");
    expect(text).toContain("7 kWh");
    expect(text).toContain("Wechselrichter: Deye SUN-12K");
    // Odoo liest das Feld als reinen Text und maskiert ihn selbst: Markup stünde wörtlich im Lead.
    expect(text).toContain("Nachricht\nBitte <bald> melden");
    expect(text).not.toMatch(/<\/?(p|br|b)>|&lt;/);
    expect(text).toContain("Stromverbrauch: 4.500 kWh");
    expect((daten.get("bericht") as File).name).toBe("speicher-rechner-bericht.pdf");
    expect(felder(daten).filter(([k]) => k.startsWith("messwerte"))).toEqual([]);
  });

  it("hängt mitgegebene Messdateien unter ihrem Namen an", async () => {
    const { sende, gesendet } = baueEin(gespeichert);
    await sende({ ...anfrage, messwerte: [new File(["a"], "bezug.csv"), new File(["b"], "einspeisung.csv")] });
    const namen = felder(gesendet[0].daten).filter(([k]) => k.startsWith("messwerte")).map(([, v]) => (v as File).name);
    expect(namen).toEqual(["bezug.csv", "einspeisung.csv"]);
  });

  it("kennzeichnet einen Bericht ohne Werbehäkchen als nicht anzuschreiben", async () => {
    const { sende, gesendet } = baueEin(gespeichert);
    await sende({ art: "bericht", email: "name@beispiel.de", werbung: false, groesseKwh: 7, angaben: [], bericht: anfrage.bericht, messwerte: [] });
    expect(gesendet[0].daten.get("name")).toBe("Speicher-Rechner: Bericht für name@beispiel.de");
    expect(gesendet[0].daten.get("description")).toContain("nicht anschreiben");
  });

  it.each([
    ["die Spam-Prüfung ablehnt", new Response('{"error": "Suspicious activity detected by Google reCaptcha."}')],
    ["ein Feld abgelehnt wird", new Response('{"error_fields": ["email_from"]}')],
    ["die Datenbank ablehnt", new Response("false")],
    ["der Server scheitert", new Response("Internal Server Error", { status: 500 })],
  ])("meldet das Scheitern, wenn %s", async (_, antwort) => {
    await expect(baueEin(() => antwort).sende(anfrage)).rejects.toThrow("Nicht gespeichert");
  });

  it("sendet nichts, wenn reCAPTCHA blockiert ist", async () => {
    const { sende, gesendet } = baueEin(gespeichert, "blockiert");
    await expect(sende(anfrage)).rejects.toThrow("blockiert");
    expect(gesendet).toEqual([]);
  });
});
