import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Zählerbaum-Konzept (E1-E5 = A, 10.11.2026), Option A „Baum in der Liste":
 * die Bühne `e2e/zb-liste.html` zeigt den vom Captain gemeldeten Fall -
 * Netzanschluss 8,1 kW Bezug, UV Halle 7,7 kW, UV Keller 0,1 kW - OHNE ein
 * einziges gesetztes `haengtAn` (jede Bestandsanlage vor `komponente_haengt_an`).
 * Die Vorgabe (Vertrag §1: „was nicht ausdrücklich woanders hängt, hängt an
 * der Wurzel") hängt beide Unterzähler darum an den Netzanschluss, auch ohne
 * eine einzige Zeile in `komponente_haengt_an` - das war der Captain-Fund:
 * vor dieser Vorgabe blieben sie flach unter „Verbrauch".
 *
 * `?kompressor=1` fügt zusätzlich einen Kompressor (3,2 kW) HINTER UV Halle
 * ein (R1): er steht eine Ebene tiefer als UV Halle, zwei unter dem
 * Netzanschluss. Mit nur einer verbleibenden Gerätegruppe (alles hängt am
 * Netzanschluss) steht kein Gruppenkopf mehr da - „Netz" und „Verbrauch"
 * waren zwei Köpfe nur, solange ein Teil der Geräte nicht im Baum stand.
 *
 * Je Breite nur die passende Maschine: unter 720 px mobiles WebKit, 1440
 * Desktop-Chromium. Kein Querlauf, keine Elemente über den Rand, keine
 * Konsolenfehler.
 */
const BILDER = process.env.ZAEHLERBAUM_BILDER;
const BREITEN = [375, 390, 1440] as const;
const NBSP = String.fromCharCode(160);
const SITE_ID = '6b0c1e2a-0000-4000-8000-00000000a001';

async function oeffne(page: Page, breite: number, query = '') {
  await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
  await page.goto(`/e2e/zb-liste.html${query}`);
  const tabelle = page.getByRole('table', { name: 'Aufbau: Anlagen, Boxen und Geräte' });
  await expect(tabelle.locator('[data-aufbau-geraet]').first()).toBeVisible();
  return tabelle;
}

async function lesen(tabelle: Locator): Promise<string[]> {
  return tabelle.locator('[role="row"][data-aufbau-geraet]').evaluateAll((zeilen) =>
    zeilen.map((z) => z.querySelector('.vp-auf-t-titel')?.textContent?.trim() ?? ''),
  );
}

/** Name und Einrückung (`--ebene`) jeder Gerätezeile, in Lese-Reihenfolge. */
async function geraeteMitEbene(tabelle: Locator): Promise<{ name: string; ebene: number }[]> {
  return tabelle.locator('[role="row"][data-aufbau-geraet]').evaluateAll((zeilen) =>
    zeilen.map((z) => ({
      name: z.querySelector('.vp-auf-t-titel')?.textContent?.trim() ?? '',
      ebene: Number((z as HTMLElement).style.getPropertyValue('--ebene') || '0'),
    })),
  );
}

async function ohneQuerlauf(page: Page, breite: number) {
  const m = await page.evaluate((b) => { const rand = document.querySelector('.vp-auf-t')!.getBoundingClientRect().right; return {
    dokument: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    draussen: [...document.querySelectorAll('.vp-auf-t *')]
      .filter((el) => getComputedStyle(el).clip !== 'rect(0px, 0px, 0px, 0px)' && !el.closest('.vp-sr-only'))
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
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
  test.describe(`Zählerbaum: Liste (${breite})`, () => {
    test.beforeEach(({}, info) => {
      const passend = breite < 720 ? info.project.name === 'mobile-webkit' : info.project.name === 'desktop-chromium';
      test.skip(!passend, 'je Breite nur die passende Maschine');
    });

    test('ohne gesetztes haengtAn: die Vorgabe hängt beide Unterzähler trotzdem an den Netzanschluss', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite);
      // Kein Gruppenkopf mehr - nur noch EINE Gruppe (alles hängt am Netzanschluss), Köpfe stehen erst ab zwei.
      expect(await lesen(tabelle)).toEqual(['Netzanschluss', 'UV Halle', 'UV Keller']);
      const wertZelle = tabelle.locator('[data-aufbau-geraet="src-netzanschluss"] .vp-auf-t-wert');
      // E3 A: eigener Messwert („8,1 kW Bezug") und darunter klein „im Haus" - ohne Sonne (pvKw 0) ohne Zusatz.
      await expect(wertZelle.locator('> span').first()).toHaveText(`8,1${NBSP}kW Bezug`);
      await expect(wertZelle.locator('.vp-auf-t-im-haus')).toHaveText(`8,1${NBSP}kW im Haus`);
      // Rest je Knoten (§3.1, Board-Beispiel privat): übriger Haushalt = 8,1 − 7,7 − 0,1 = 0,3.
      await expect(tabelle.locator('[data-aufbau-rest="src-netzanschluss::rest"]')).toContainText('übriger Haushalt');
      await expect(tabelle.locator('[data-aufbau-rest="src-netzanschluss::rest"] .vp-auf-t-wert')).toHaveText(`0,3${NBSP}kW`);
      const geraete = await geraeteMitEbene(tabelle);
      const netz = geraete.find((g) => g.name === 'Netzanschluss');
      const halle = geraete.find((g) => g.name === 'UV Halle');
      const keller = geraete.find((g) => g.name === 'UV Keller');
      expect(halle?.ebene).toBe((netz?.ebene ?? -1) + 1);
      expect(keller?.ebene).toBe((netz?.ebene ?? -1) + 1);
      await ohneQuerlauf(page, breite);
      await foto(page, tabelle, `ohne-kompressor-${breite}`);
      expect(fehler).toEqual([]);
    });

    test('ohne Netzanschluss-Zähler: keine Wurzel zum Anhängen, die Unterzähler bleiben flach (Vertrag §1)', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite, '?ohneNetz=1');
      expect(await lesen(tabelle)).toEqual(['UV Halle', 'UV Keller']);
      const geraete = await geraeteMitEbene(tabelle);
      const halle = geraete.find((g) => g.name === 'UV Halle');
      const keller = geraete.find((g) => g.name === 'UV Keller');
      expect(keller?.ebene).toBe(halle?.ebene ?? -1);
      await ohneQuerlauf(page, breite);
      await foto(page, tabelle, `ohne-netzanschluss-${breite}`);
      expect(fehler).toEqual([]);
    });

    test('mit Erzeugung (Lage des Captains, ASP Automation GmbH): Erzeugung bleibt unberührt, Netz hängt wie immer (R4)', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite, '?pv=1');
      // S2 (E2 A): kein Gruppenkopf mehr, der Netzanschluss (die Wurzel) steht zuerst (`wurzelZuerst`).
      expect(await lesen(tabelle)).toEqual([
        'Netzanschluss',
        'UV Halle',
        'UV Keller',
        'Wechselrichter 1',
        'Wechselrichter 2',
        'Wechselrichter 3',
        'Wechselrichter 4',
      ]);
      // R4: Erzeugung hängt immer an der Wurzel selbst - vier Wechselrichter bleiben eigenständig, nie
      // Kinder des Netzanschlusses, auch ohne gesetztes haengtAn.
      const geraete = await geraeteMitEbene(tabelle);
      const netz = geraete.find((g) => g.name === 'Netzanschluss');
      const halle = geraete.find((g) => g.name === 'UV Halle');
      const wr1 = geraete.find((g) => g.name === 'Wechselrichter 1');
      expect(wr1?.ebene).toBe(netz?.ebene);
      expect(halle?.ebene).toBe((netz?.ebene ?? -1) + 1);
      await expect(tabelle.locator('[data-aufbau-rest="src-netzanschluss::rest"] .vp-auf-t-wert')).toHaveText(`0,3${NBSP}kW`);
      await ohneQuerlauf(page, breite);
      await foto(page, tabelle, `mit-pv-${breite}`);
      expect(fehler).toEqual([]);
    });

    test('mit Kompressor hinter UV Halle: zwei Ebenen unter dem Netzanschluss, beliebig tief (R1)', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite, '?kompressor=1');
      expect(await lesen(tabelle)).toEqual(['Netzanschluss', 'UV Halle', 'Kompressor', 'UV Keller']);
      const geraete = await geraeteMitEbene(tabelle);
      const netz = geraete.find((g) => g.name === 'Netzanschluss');
      const halle = geraete.find((g) => g.name === 'UV Halle');
      const kompressor = geraete.find((g) => g.name === 'Kompressor');
      const keller = geraete.find((g) => g.name === 'UV Keller');
      expect(halle?.ebene).toBe((netz?.ebene ?? -1) + 1);
      expect(kompressor?.ebene).toBe((halle?.ebene ?? -1) + 1);
      expect(keller?.ebene).toBe((netz?.ebene ?? -1) + 1);
      // Rest je Knoten (R1, nur direkte Kinder): UV Halle ohne eigenen Zähler = 7,7 − 3,2 = 4,5; der Rest an der
      // Wurzel bleibt 0,3 - der Kompressor steckt schon in UV Halles 7,7 kW, kein zweiter Abzug am Haus.
      await expect(tabelle.locator('[data-aufbau-rest="src-uv-halle::rest"]')).toContainText('ohne eigenen Zähler');
      await expect(tabelle.locator('[data-aufbau-rest="src-uv-halle::rest"] .vp-auf-t-wert')).toHaveText(`4,5${NBSP}kW`);
      await expect(tabelle.locator('[data-aufbau-rest="src-netzanschluss::rest"] .vp-auf-t-wert')).toHaveText(`0,3${NBSP}kW`);
      if (breite < 720) {
        // Telefon: `ebeneKlasse` deckelt die Rail-Klasse auf is-e3, aber der Name muss trotzdem sichtbar tiefer
        // stehen als sein Elternknoten - eine feste statt einer ebenenabhängigen Einrückung (Aufbau.css) ließ den
        // Kompressor sonst auf derselben Stufe wie UV Halle stehen.
        const linksVon = async (name: string) => {
          const box = await tabelle.locator('[data-aufbau-geraet]', { hasText: name }).first().locator('.vp-auf-t-titel').boundingBox();
          return box!.x;
        };
        expect(await linksVon('Kompressor')).toBeGreaterThan(await linksVon('UV Halle'));
      }
      await ohneQuerlauf(page, breite);
      await foto(page, tabelle, `mit-kompressor-${breite}`);
      expect(fehler).toEqual([]);
    });

    // „Umhängen durchklicken" (UV Keller hinter UV Halle über „Woanders anhängen …") zog mit S2 (E2 A, Bericht
    // §6.2/§10 „keine Zeilenmenüs") von der Zeile auf die Geräteseite des Zählers - Review PR #2064 Punkt 2:
    // derselbe Weg bleibt bewiesen, nur über das „⋯"-Menü dort statt über die Zeile.
    test('Umhängen durchklicken: UV Keller hinter UV Halle, über die Geräteseite, Zahlen danach geprüft', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite);
      await tabelle.locator('[data-aufbau-geraet="src-uv-keller"] .vp-auf-t-titel').click();
      await expect(page.getByRole('heading', { name: 'UV Keller', level: 1 })).toBeVisible();
      await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
      await page.getByRole('menuitem', { name: 'Woanders anhängen …' }).click();
      const dialog = page.getByRole('dialog', { name: 'Woanders anhängen' });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('radio', { name: 'UV Halle' }).check();
      await dialog.getByRole('button', { name: 'Übernehmen' }).click();
      await expect(dialog).toHaveCount(0);

      // Zurück ohne Neuladen (`goBack`, kein `oeffne`/`goto") - ein frisches Laden setzte die Bühne auf ihren
      // Ausgangsstand zurück und das eben bewiesene Umhängen stünde nicht mehr in der Liste.
      await page.goBack();
      const tabelleWieder = page.getByRole('table', { name: 'Aufbau: Anlagen, Boxen und Geräte' });
      await expect(tabelleWieder.locator('[data-aufbau-geraet]').first()).toBeVisible();
      expect(await lesen(tabelleWieder)).toEqual(['Netzanschluss', 'UV Halle', 'UV Keller']);
      const geraete = await geraeteMitEbene(tabelleWieder);
      const netz = geraete.find((g) => g.name === 'Netzanschluss');
      const halle = geraete.find((g) => g.name === 'UV Halle');
      const keller = geraete.find((g) => g.name === 'UV Keller');
      expect(halle?.ebene).toBe((netz?.ebene ?? -1) + 1);
      expect(keller?.ebene).toBe((halle?.ebene ?? -1) + 1);
      // Rest je Knoten: UV Halle ohne eigenen Zähler = 7,7 − 0,1 = 7,6; der Rest an der Wurzel ist jetzt
      // 8,1 − 7,7 = 0,4 (UV Keller steckt nicht mehr direkt an ihr, sondern schon in UV Halles 7,7 kW).
      await expect(tabelleWieder.locator('[data-aufbau-rest="src-uv-halle::rest"] .vp-auf-t-wert')).toHaveText(`7,6${NBSP}kW`);
      await expect(tabelleWieder.locator('[data-aufbau-rest="src-netzanschluss::rest"] .vp-auf-t-wert')).toHaveText(`0,4${NBSP}kW`);
      await ohneQuerlauf(page, breite);
      await foto(page, tabelleWieder, `umhaengen-durchgeklickt-${breite}`);
      expect(fehler).toEqual([]);
    });

    // Ohne das Recht „geraet.einrichten" (Leser, hier: CB/Claudia Berger, docs/contracts/v2/rechte-vectors.json
    // Fall „w7-leser…" - IK/Ines Kaltenbach hat als Energiemanager dieses Recht, also KEIN Beispiel für „fehlt") sieht
    // die Geräteseite weder „Woanders anhängen …" noch die übrigen Komponenten-Einträge im „⋯"-Menü.
    test('Ohne das Recht "geraet.einrichten": kein Zuordnung-Eintrag im Menü der Geräteseite', async ({ page }) => {
      const tabelle = await oeffne(page, breite, '?person=CB');
      await tabelle.locator('[data-aufbau-geraet="src-uv-keller"] .vp-auf-t-titel').click();
      await expect(page.getByRole('heading', { name: 'UV Keller', level: 1 })).toBeVisible();
      await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
      await expect(page.getByRole('menuitem', { name: 'Woanders anhängen …' })).toHaveCount(0);
      await expect(page.getByRole('menuitem', { name: 'Zuordnung ändern' })).toHaveCount(0);
      await expect(page.getByRole('menuitem', { name: 'Komponente löschen' })).toHaveCount(0);
      // `ohneQuerlauf` misst die Baum-Tabelle (`.vp-auf-t`) - hier auf der Geräteseite reicht die Dokumentbreite.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    });

    // Review PR #2064 Punkt 2: an einem Gerät mit MEHREREN Hauptkomponenten liefert `gefahrenzone()` `null`
    // (`mains.length !== 1`) - „Zuordnung ändern" und „Komponente löschen" haben dort KEINEN anderen Weg als
    // das „⋯"-Menü dieser Seite. `?doppelgeraet=1` hängt „Pumpe 1"/„Pumpe 2" (kein eigener Pin) an den
    // gemeldeten „Pumpenwechselrichter" (`komponenten.ts`, Schritt 2 „composed") - drei Hauptkomponenten
    // auf einer Seite statt einer.
    test('Zuordnung ändern und Komponente löschen an einem Gerät mit mehreren Hauptkomponenten', async ({ page }) => {
      const fehler = konsole(page);
      const tabelle = await oeffne(page, breite, '?doppelgeraet=1');
      await tabelle.getByRole('link', { name: 'Pumpenwechselrichter' }).click();
      await expect(page.getByRole('heading', { name: 'Pumpenwechselrichter' })).toBeVisible();

      // Je eigener Hauptkomponente ein eigener Menü-Eintrag mit Namens-Zusatz (`mehrfach`) - das beweist
      // „mehrere Hauptkomponenten" zuverlässiger als der (am Telefon zugeklappte) Detail-Abschnitt „Misst".
      await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
      await expect(page.getByRole('menuitem', { name: 'Zuordnung ändern · Pumpe 1' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Zuordnung ändern · Pumpe 2' })).toBeVisible();

      // Review PR #2064 Punkt 4: nach Aktion gruppiert, nicht nach Komponente - alle „Regel …" vor allen
      // „Zuordnung ändern …" vor den roten „Komponente löschen …", nie quer durcheinander je Komponente.
      const beschriftungen = await page.getByRole('menuitem').allTextContents();
      const letzterRegel = beschriftungen.findLastIndex((t) => t.startsWith('Regel mit dieser Komponente erstellen'));
      const ersteZuordnung = beschriftungen.findIndex((t) => t.startsWith('Zuordnung ändern'));
      const ersteLoeschen = beschriftungen.findIndex((t) => t.startsWith('Komponente löschen'));
      expect(letzterRegel).toBeLessThan(ersteZuordnung);
      expect(ersteZuordnung).toBeLessThan(ersteLoeschen);

      await page.getByRole('menuitem', { name: 'Zuordnung ändern · Pumpe 1' }).click();
      const zuordnung = page.getByRole('dialog', { name: 'Zuordnung ändern' });
      await expect(zuordnung).toBeVisible();
      await zuordnung.getByRole('button', { name: 'Abbrechen' }).click();
      await expect(zuordnung).toHaveCount(0);

      await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
      await page.getByRole('menuitem', { name: 'Komponente löschen · Pumpe 1' }).click();
      const loeschen = page.getByRole('dialog', { name: 'Komponente löschen' });
      await expect(loeschen).toBeVisible();
      await loeschen.getByRole('button', { name: 'Endgültig löschen' }).click();
      await expect(loeschen).toHaveCount(0);
      // Pumpe 1 ist weg, Pumpe 2 bleibt (weiterhin mit Namens-Zusatz, da jetzt noch zwei Hauptkomponenten übrig).
      await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
      await expect(page.getByRole('menuitem', { name: 'Zuordnung ändern · Pumpe 1' })).toHaveCount(0);
      await expect(page.getByRole('menuitem', { name: 'Zuordnung ändern · Pumpe 2' })).toBeVisible();
      await page.keyboard.press('Escape');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      expect(fehler).toEqual([]);
    });

    test('"Regel mit dieser Komponente erstellen" springt in den Steuerungs-Baukasten dieser Komponente', async ({ page }) => {
      const tabelle = await oeffne(page, breite, '?doppelgeraet=1');
      await tabelle.getByRole('link', { name: 'Pumpenwechselrichter' }).click();
      await expect(page.getByRole('heading', { name: 'Pumpenwechselrichter' })).toBeVisible();
      await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
      await page.getByRole('menuitem', { name: 'Regel mit dieser Komponente erstellen · Pumpe 1' }).click();
      await expect(page).toHaveURL(new RegExp(`#/anlage/${SITE_ID}/steuerung\\?komponente=e-pumpe-1$`));
    });
  });
}
