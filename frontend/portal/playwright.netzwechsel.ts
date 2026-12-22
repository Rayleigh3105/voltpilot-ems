import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/* Warum es das gibt, steht in playwright.netlink-aus.c: Chromium bricht sonst laufende
   Anfragen an den Entwicklungsserver ab, sobald auf dem Rechner ein Docker-Container
   startet oder endet.

   Übersetzt wird beim Laden der Konfiguration, einmal je Quelltext-Stand (der Name trägt
   seinen Hash). Der Läufer lädt die Konfiguration vor den Workern, darum übersetzt nur er;
   umbenannt wird erst die fertige Datei, so findet kein Worker eine halbe.

   Ohne Linux oder ohne C-Übersetzer läuft der Lauf wie zuvor, mit einer Warnung: macOS
   und ein Runner im Container sehen die Schnittstellen der Docker-Container nicht.
   E2E_NETZWECHSEL_ZULASSEN=1 lässt die Bibliothek weg; damit zeigt test/netzwechsel-probe.sh,
   dass sie den Abbruch noch nachstellt. */

const QUELLE = fileURLToPath(new URL('./playwright.netlink-aus.c', import.meta.url));
const ABLAGE = fileURLToPath(new URL('./node_modules/.cache/vp-netlink-aus/', import.meta.url));
// Workers erben die Umgebung des Läufers: die Warnung steht so einmal je Lauf da.
const GEMELDET = 'VP_NETLINK_AUS_GEMELDET';

/** Umgebung für einen Chromium-Start, der keine Netzwechsel sieht; leer, wo das nicht geht. */
export function chromiumOhneNetzwechsel(): { env?: Record<string, string> } {
  if (process.platform !== 'linux' || process.env.E2E_NETZWECHSEL_ZULASSEN === '1') return {};
  const quelle = readFileSync(QUELLE);
  const bibliothek = `${ABLAGE}netlink-aus-${createHash('sha256').update(quelle).digest('hex').slice(0, 12)}.so`;
  if (!existsSync(bibliothek)) {
    const halb = `${bibliothek}.${process.pid}`;
    try {
      mkdirSync(ABLAGE, { recursive: true });
      execFileSync(process.env.CC || 'cc', ['-shared', '-fPIC', '-O2', '-o', halb, QUELLE], { stdio: 'pipe' });
      renameSync(halb, bibliothek);
    } catch (fehler) {
      rmSync(halb, { force: true });
      if (!process.env[GEMELDET]) {
        process.env[GEMELDET] = '1';
        console.warn(`[e2e] Chromium sieht Netzwechsel dieses Rechners (netlink-aus nicht übersetzt): ${String(fehler)}`);
      }
      return {};
    }
  }
  // launchOptions.env ersetzt die Umgebung des Browsers ganz, statt sie zu ergänzen.
  const env: Record<string, string> = {};
  for (const [name, wert] of Object.entries(process.env)) if (wert !== undefined) env[name] = wert;
  env.LD_PRELOAD = [bibliothek, process.env.LD_PRELOAD].filter(Boolean).join(' ');
  return { env };
}
