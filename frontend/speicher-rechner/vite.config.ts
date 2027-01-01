import { defineConfig } from "vite";

// Odoo liefert Skripte als Anhang aus, Nachlade-Stücke hätten dort keinen Pfad. Zwei Einstiege in
// einem Bau teilten sich ein drittes Stück, darum baut jeder Einstieg für sich.
export default defineConfig(({ mode }) => {
  const name = mode === "worker" ? "speicher-rechner-worker" : "speicher-rechner";
  return {
    build: {
      lib: { entry: mode === "worker" ? "src/worker.ts" : "src/index.ts", formats: ["es"], fileName: () => `${name}.js` },
      emptyOutDir: mode !== "worker",
    },
    test: { include: ["test/**/*.test.ts"], testTimeout: 120_000 },
  };
});
