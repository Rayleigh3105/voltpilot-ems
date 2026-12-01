import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Der Aufbau als EIN Baum (S2, Konzept `vp-anlage-konzept-n1`, E2 = A vom 28.11.2026) auf der Bühne
 * `e2e/anlage-gruppiert.html`: der echte Aufbau über den Formen einer Kundenanlage mit drei Kaco, einem Netzzähler und
 * zwei Shelly in Unterverteilungen. Die Box meldet sie in der Reihenfolge ihrer Quellkennung (Kaco 3, Netzanschluss,
 * Kaco 2, UV Keller, Kaco 1, UV Halle); der Aufbau liest sie mit dem Netzanschluss oben, die Box als eigene Zeile
 * zuletzt - keine Gruppen-Köpfe mehr (das frühere Konzept `vp-anlage-geraete-gruppiert` ist damit abgelöst, Bericht
 * §7/§8).
 *
 * Je Breite nur die passende Maschine: unter 720 px mobiles WebKit, 1440 Desktop-Chromium. Kein Querlauf, keine
 * Elemente über den Rand, keine Konsolenfehler.
 *
 * Bilder nur auf Wunsch (`GRUPPIERT_BILDER=<Ordner>`), nie ins Repository.
 */
const BILDER = process.env.GRUPPIERT_BILDER;
const BREITEN = [375, 390, 1440] as const;
const NBSP = String.fromCharCode(160);

async function oeffne(page: Page, breite: number, query = '') {
  await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
  await page.goto(`/e2e/anlage-gruppiert.html${query}`);
  const tabelle = page.getByRole('table', { name: 'Aufbau: Anlagen, Boxen und Geräte' });
  await expect(tabelle.locator('[data-aufbau-geraet]').first()).toBeVisible();
  return tabelle;
}

/** Die Zeilen der Tabelle, wie man sie liest: Geräte mit ihrem Namen, die Box als „box". */
async function lesen(tabelle: Locator): Promise<string[]> {
  return tabelle.locator('[role="row"][data-aufbau-geraet], [role="row"].is-box').evaluateAll((zeilen) =>
    zeilen.map((z) => {
      if (z.classList.contains('is-box')) return 'box';
      return z.querySelector('.vp-auf-t-titel')?.textContent?.trim() ?? '';
    }),
  );
}

async function ohneQuerlauf(page: Page, breite: number) {
  const m = await page.evaluate((b) => { const rand = document.querySelector('.vp-auf-t')!.getBoundingClientRect().right; return {
    dokument: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    draussen: [...document.querySelectorAll('.vp-auf-t *')]
      .filter((el) => getComputedStyle(el).clip !== 'rect(0px, 0px, 0px, 0px)' && !el.closest('.vp-sr-only'))
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      // Auch nicht über den Rand der Tabelle (sie schneidet ab): dort verschwanden „…“ und Pfeil hinter einem langen Wert.
      .filter(({ r }) => r.width > 0 && (r.right > Math.min(b, rand) + 0.5 || r.left < -0.5))
      .map(({ el }) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className)}`),
  }; }, breite);
  expect(m.dokument, `${breite}: Dokument`).toBe(0);
  expect(m.draussen, `${breite}: Elemente`).toEqual([]);
}

function konsole(page: Page): string[] {
  const fehler: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') fehler.push(m.text());
  });
  page.on('pageerror', (e) => fehler.push(e.message));
  return fehler;
}

async function foto(page: Page, tabelle: Locator, name: string) {
  if (!BILDER) return;
  mkdirSync(BILDER, { recursive: true });
  await tabelle.screenshot({ path: join(BILDER, `${name}.png`) });
}

for (const breite of BREITEN) {
  test.describe(`Aufbau als Baum (${breite})`, () => {
    test.beforeEach(({}, info) => {
      const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
      test.skip(!passend, 'je Breite nur die passende Maschine');
    });

    test('der Netzanschluss steht oben, die Unterzähler als seine Kinder, die Box als eigene Zeile zuletzt', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite);
      // Zählerbaum-Konzept (#1831): ein Unterzähler ohne ausdrücklich gesetztes „haengtAn" hängt seitdem an der
      // Wurzel (effektiv: hinter dem Netzanschluss) - UV Halle/UV Keller stehen darum eine Ebene unter
      // „Netzanschluss". S2 (E2 A): der Netzanschluss selbst steht ganz oben, die Box als eigene Zeile danach.
      expect(await lesen(tabelle)).toEqual([
        'Netzanschluss',
        'UV Halle',
        'UV Keller',
        'Kaco 1',
        'Kaco 2',
        'Kaco 3',
        'box',
      ]);
      // Die Summe ist nachrechenbar: jede Zeile zeigt den Wert ihrer eigenen Messung.
      await expect(tabelle.locator('[data-aufbau-geraet="src-wqng3qfp"] .vp-auf-t-wert')).toHaveText(`2,9${NBSP}kW`);
      // Ein Unterzähler heißt wie auf seiner Seite und trägt das Zählersymbol, nicht den Schieberegler eines
      // Verbrauchers. S2-Rest (§6.2 Punkt 1): „Art" ist keine eigene Spalte mehr - das Symbol allein trägt diese
      // Aussage.
      const uv = tabelle.locator('[data-aufbau-geraet="src-zkscub8m"]');
      await expect(uv.locator('.vp-auf-sym.is-home')).toBeVisible();
      const zeichen = (id: string) => tabelle.locator(`[data-aufbau-geraet="${id}"] .vp-auf-sym svg`).innerHTML();
      expect(await zeichen('src-zkscub8m')).toBe(await zeichen('src-hkxwbmu2'));
      await ohneQuerlauf(page, breite);
      await foto(page, tabelle, `nachher-zuhause-${breite}`);
      expect(fehler).toEqual([]);
    });

    test('nichts doppelt: Unterzähler und Heizstab hängen gleichermaßen am Netzanschluss', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite, '?heizstab=1');
      // Wie oben: ohne eigenes „haengtAn" hängen auch der Heizstab und die Unterzähler am Netzanschluss - die
      // Unterzähler zuerst (`sortiereGeraete`), dann der Heizstab.
      expect(await lesen(tabelle)).toEqual([
        'Netzanschluss',
        'UV Halle',
        'UV Keller',
        'Heizstab',
        'Kaco 1',
        'Kaco 2',
        'Kaco 3',
        'box',
      ]);
      // Der Rest des Netzanschlusses (Vertrag §3.1) bleibt die einzige Stelle, die etwas über die Summe sagt.
      await expect(tabelle.locator('[data-aufbau-rest]')).toBeVisible();
      await ohneQuerlauf(page, breite);
      await foto(page, tabelle, `nachher-gemischt-${breite}`);
      expect(fehler).toEqual([]);
    });

    test('zwei Boxen: eigener Teilbaum je Box, beide Box-Zeilen zuletzt', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite, '?hof=1');
      expect(await lesen(tabelle)).toEqual([
        'Netzanschluss',
        'UV Halle',
        'UV Keller',
        'Kaco 1',
        'Kaco 2',
        'Kaco 3',
        // Box „Hof": ihr eigener, kleinerer Teilbaum.
        'Ladepunkt 1',
        'Ladepunkt 2',
        'box',
        'box',
      ]);
      await ohneQuerlauf(page, breite);
      await foto(page, tabelle, `nachher-zwei-boxen-${breite}`);
      expect(fehler).toEqual([]);
    });

    test('die Suche zeigt den Treffer mit seinem tragenden Netzanschluss und seiner Box, ohne Rest', async ({ page }) => {
      const tabelle = await oeffne(page, breite);
      await page.getByRole('searchbox').or(page.getByLabel('Liste durchsuchen')).first().fill('uv halle');
      // UV Halle hängt am Netzanschluss (Zählerbaum) - eine Suche, die nur sie trifft, zeigt darum auch ihn (er
      // trägt den Treffer) und die Box, aber kein „Rest" (eine gefilterte Kinderliste wäre eine Teilsumme, §3.1).
      await expect.poll(() => lesen(tabelle)).toEqual(['Netzanschluss', 'UV Halle', 'box']);
      await expect(tabelle.locator('[data-aufbau-rest]')).toHaveCount(0);
    });
  });
}

test('die Box-Seite liest die Geräte in derselben Reihenfolge', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Reihenfolge, keine Breite');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/anlage-gruppiert.html?flaeche=box');
  const liste = page.getByTestId('box-geraete');
  await expect(liste).toContainText('Kaco 1');
  const namen = await liste.locator('a.vp-geraet-zeile').evaluateAll((as) =>
    as.map((a) => (a.textContent ?? '').match(/^(Kaco \d|Netzanschluss|UV Halle|UV Keller)/)?.[1] ?? ''),
  );
  expect(namen.filter(Boolean)).toEqual(['Kaco 1', 'Kaco 2', 'Kaco 3', 'Netzanschluss', 'UV Halle', 'UV Keller']);
});
