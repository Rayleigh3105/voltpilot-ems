import { describe, expect, it } from "vitest";
import { verbinde } from "../src/client";

// Anforderung: der Rechner meldet sich auch dann, wenn der Worker nicht läuft.
// Ein Worker, der nie antwortet; der echte läuft in browser-probe.mjs
const stumm = () => ({ postMessage() {}, terminate() {} }) as unknown as Worker;

describe("Verbindung zum Worker", () => {
  it("lehnt nach einem Ladefehler offene und spätere Aufrufe ab", async () => {
    const worker = stumm(), rechner = verbinde(worker);
    const offen = rechner.lies(new Uint8Array());
    worker.onerror!({ message: "Worker nicht geladen" } as ErrorEvent);
    await expect(offen).rejects.toThrow("Worker nicht geladen");
    await expect(rechner.lies(new Uint8Array())).rejects.toThrow("Worker nicht geladen");
  });

  it("lehnt nach dem Beenden offene und spätere Aufrufe ab", async () => {
    const rechner = verbinde(stumm());
    const offen = rechner.lies(new Uint8Array());
    rechner.beenden();
    await expect(offen).rejects.toThrow("abgebrochen");
    await expect(rechner.lies(new Uint8Array())).rejects.toThrow("abgebrochen");
  });
});
