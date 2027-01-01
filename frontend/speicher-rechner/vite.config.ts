import { defineConfig } from "vite";

// Eine Datei je Einstieg: Odoo liefert Skripte als Anhang aus, Nachlade-Stücke hätten dort keinen Pfad.
export default defineConfig({
  build: {
    lib: {
      entry: { "speicher-rechner": "src/index.ts", "speicher-rechner-worker": "src/worker.ts" },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
  },
  test: { include: ["test/**/*.test.ts"], testTimeout: 120_000 },
});
