import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PORTAL_ROOT, statischErreichbar } from './test/statischErreichbar';

/**
 * Der schnelle Zwilling von `test/bundle-smoke.sh` für die Stücke, die der Einstieg NICHT tragen darf
 * (Wartungs-Auftrag „Luft im Einstieg", Gemessen: 258,00 → 243,6 kB gz).
 *
 * Jedes Stück hier hing zuvor durch EINEN kleinen Aufruf im ersten Bild und zog sein ganzes Fach-Modul
 * mit - Rollup beschneidet ein Modul mit Top-Level-Code (Tabellen, `new Set`, JSON) nicht, auch wenn
 * der Einstieg nur eine Zeile braucht. Die Gegenprobe am echten Artefakt ist der Bündel-Wächter; dieser
 * Test läuft in Millisekunden bei jedem Lauf und nennt den Import, der das Stück zurückholt.
 *
 * Nur STATISCHE Wertimporte zählen: `import()` ist die Lazy-Grenze, `import type` wird vom Bauen
 * gelöscht.
 */

const root = PORTAL_ROOT;
const erreichbar = statischErreichbar;

/** Stück → warum es nicht in den Einstieg gehört. */
const NICHT_IM_EINSTIEG: Record<string, string> = {
  'src/glossar.ts':
    'das ganze Kundenwörter-Glossar (rund 6 kB gz); das erste Bild nimmt seine Wörter aus `glossarEinstieg.ts`',
  'src/components/EigeneAuswertungDialog.tsx':
    'öffnet nur aus dem Anpassen-Modus; `AnlagenPage.tsx` lädt es per `lazy` nach',
  // Performance Welle 3: Bestand der Anlagen-Seite, den das erste Bild nicht zeigt
  'src/setupPath.ts':
    'der Einrichtungspfad selbst (drei Schritte, Übernahme-Plan); das Cockpit braucht nur Weiche und Statuszeile aus `setupPathWeiche.ts`',
  'src/components/FleetOverview.tsx':
    'die Flotten-Karten stehen nur in „Meine Anlagen“ ohne gewählte Anlage; `AnlagenPage.tsx` lädt sie per `lazy`',
  'src/components/CockpitAnpassen.tsx':
    'der Anpassen-Modus; `AnlagenPage.tsx` lädt ihn mit dem Klick auf „Cockpit anpassen“ (Zeigen holt ihn vor)',
  'src/komponenten.ts':
    'das Komponenten-Fachmodul (Rollen, Boards); der Einstieg braucht nur `toComponentHealth` aus `komponentenHealth.ts`',
  'src/verlauf.ts':
    'der Messwert-Baum des Verlaufs; der Einstieg braucht nur `V1_ENTITY` aus `verlaufEntity.ts`',
  'src/strompreis.ts':
    'die Ableitung des Börsenpreis-Streifens (Film-Wortlaut, Preisfenster, Bezugspreis); die Anlagen-Seite braucht nur das Tor aus `strompreisGate.ts`',
  'src/fahrplanFilm.ts': 'hängt allein an `strompreis.ts`',
  'src/preisFenster.ts': 'hängt allein an `strompreis.ts`',
  'src/apiVoll.ts':
    'die rund 460 Routen, die das erste Bild nicht ruft (Performance Welle 3); der Einstieg ruft nur die 40 aus `api.ts`, eine weitere Route zieht dorthin um',
  // Einstieg wieder unter der Grenze (259,04 → 242,43 kB gz): Fach-Module, aus denen das Cockpit je eine Hilfe braucht
  'src/schedule.ts':
    'Diagramm-Reihen, Legende, Abregel-Band und Hinweise der Fahrplan-Seite; das Cockpit braucht nur Slot-Art, Slots von heute und Plan-Satz aus `fahrplanHeute.ts`',
  'src/leitungsplan.ts':
    'Spur-Geometrie, Knotentexte und Satz der Energie-Bühne; das erste Bild braucht nur Herkunft und Zahlwörter aus `flussHerkunft.ts`',
  'src/kacheln.ts':
    'die Kacheln unter der Bühne (ein Lazy-Stück zeichnet sie); das Cockpit braucht nur die Steuerzeile aus `steuerSpalten.ts`',
  'src/flows/model.ts':
    'Knotenkatalog (rund 5 kB gz) und Editor-Modell; das erste Bild fragt nur die Strategie-Typen aus `flows/strategieTypen.ts`',
  'src/flows/flowsApi.ts':
    'der Admin-Client der Flows samt Optimierer-Anbindung; das Cockpit ruft nur `flows/customerFlowApi.ts`',
  'src/historieVergleich.ts':
    'Δ-Zeile, Wertung und Überlagerung der Historie; die Anlagen-Seite braucht nur den Anker aus `vergleichsAnker.ts`',
};

describe('Einstieg-Luft · Stücke, die das erste Bild nicht trägt', () => {
  const weg = erreichbar('src/main.tsx');

  it('der Lauf hat den Einstieg wirklich gefunden (nicht vakuum)', () => {
    expect(weg.size).toBeGreaterThan(50);
    expect([...weg.keys()].map((d) => relative(root, d))).toContain('src/pages/AnlagenPage.tsx');
  });

  for (const [stueck, grund] of Object.entries(NICHT_IM_EINSTIEG)) {
    it(`${stueck} ist kein Einstiegs-Modul`, () => {
      const datei = resolve(root, stueck);
      expect(
        weg.has(datei),
        `${stueck} liegt wieder im Einstieg (${grund}). Importiert von ${relative(root, weg.get(datei) ?? '')}.\n` +
          'Der Bündel-Wächter (`test/bundle-smoke.sh`) misst, was das kostet.',
      ).toBe(false);
    });
  }

  it('die winzigen Zwillinge stehen im Einstieg und reichen ihre Sachen weiter', () => {
    const gesehen = [...weg.keys()].map((d) => relative(root, d));
    expect(gesehen).toContain('src/komponentenHealth.ts');
    expect(gesehen).toContain('src/verlaufEntity.ts');
    expect(gesehen).toContain('src/strompreisGate.ts');
    expect(gesehen).toContain('src/fahrplanHeute.ts');
    expect(gesehen).toContain('src/flussHerkunft.ts');
    expect(gesehen).toContain('src/steuerSpalten.ts');
    expect(gesehen).toContain('src/flows/strategieTypen.ts');
    expect(gesehen).toContain('src/flows/customerFlowApi.ts');
    expect(gesehen).toContain('src/vergleichsAnker.ts');
    // Die alten Namen bleiben erreichbar (Aufrufer und Tests ändern sich nicht).
    expect(readFileSync(resolve(root, 'src/komponenten.ts'), 'utf8')).toMatch(
      /export \{ toComponentHealth, type ComponentHealth \}/,
    );
    expect(readFileSync(resolve(root, 'src/verlauf.ts'), 'utf8')).toMatch(/export \{ V1_ENTITY \}/);
    expect(readFileSync(resolve(root, 'src/strompreis.ts'), 'utf8')).toMatch(/export \{ gateStrompreis \}/);
  });
});
