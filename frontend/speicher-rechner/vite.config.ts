import { copyFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

// Die Website bekommt genau zwei Dateien: Odoo liefert sie als Anhänge aus, Nachlade-Stücke
// hätten dort keinen Pfad. Worker, Stil und Schriften stecken deshalb im Skript.
const datendatei = (): Plugin => ({
  name: "datendatei",
  apply: "build",
  writeBundle: ({ dir }) => copyFileSync("daten/speicher-rechner-daten.bin", resolve(dir!, "speicher-rechner-daten.bin")),
});

export default defineConfig({
  plugins: [datendatei()],
  build: {
    lib: { entry: "src/ui/seite.ts", formats: ["iife"], name: "VoltPilotRechnerSkript", fileName: () => "speicher-rechner.js" },
  },
  test: { include: ["test/**/*.test.ts"], testTimeout: 120_000 },
});
