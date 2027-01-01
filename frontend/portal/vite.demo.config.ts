import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Die öffentliche Demo (`src/demo/`): dasselbe Portal, ein eigener Einstieg, eigener Ausgabeordner. Das Bündel des
// Portals (`vite.config.ts`) kennt nichts davon.
export default defineConfig({
  root: 'demo',
  // Kein `.env` des Portals: die Demo kennt weder API- noch Keycloak-Adresse.
  envDir: '.',
  plugins: [react()],
  // Alle Aufrufe an die eigene Adresse: dort beantwortet sie `netz.ts` im Browser.
  define: { 'import.meta.env.VITE_API_BASE': '""', 'import.meta.env.VITE_KEYCLOAK_URL': '"/auth"' },
  build: {
    outDir: '../dist-demo',
    emptyOutDir: true,
    assetsInlineLimit: (filePath: string) => (filePath.includes('voltpilot-wordmark') ? true : undefined),
  },
  server: { port: 5188, fs: { allow: ['..'] } },
});
