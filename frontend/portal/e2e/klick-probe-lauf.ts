import { appendFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

/** Ein Befund des Klicktests: die Seite (Hash), was gefunden wurde, und welcher Art. */
export interface Befund { seite: string; art: Art; text: string }
export type Art = 'leer' | 'grauer-knopf' | 'kommt-noch' | 'fehlermeldung' | 'ausserhalb-paket' | 'ueberlauf' | 'konsole';

const KOMMT_NOCH = /(?<![a-zäöüß])kommt noch|bald verfügbar|coming soon|noch nicht verfügbar|folgt später/i;
const FEHLER = /konnte(n)? nicht (geladen|gelesen|abgerufen)|fehlgeschlagen|nicht erreichbar|etwas ist schiefgegangen|unerwarteter Fehler|Missing help fixture|Fehler beim/i;

/**
 * Ein Knopf, der sofort schreibt (Layout speichern, Regel schalten), ist selbst die letzte Bestätigung: die Bühne hat für
 * Schreibwege keine Antwort, und die Meldung danach ist kein Befund. Gelesen wird bei den Lesewegen.
 */
const SCHREIBWEG = /Missing help fixture: (save|create|update|delete|remove|set|start|stop|clear|patch|put|post|claim|add|apply|send|confirm|reset|enable|disable|activate|approve|release|assign|rename|move|import|upload|revoke|invite|register|publish|archive|cancel|trigger|run|test|toggle|dismiss|acknowledge|mark|submit|write)\w*/g;
const ohneSchreibweg = (t: string) => t.replace(SCHREIBWEG, '');

/**
 * Grau ohne Satz daneben ist erlaubt, wo der Grund im Muster liegt: ein Schritt am Ende seines Bereichs (nach oben beim
 * obersten Eintrag, eine Viertelstunde später am Ende des Tages) und Speichern, solange nichts geändert ist.
 */
const GRAU_OK = /nach (oben|unten)|(viertelstunde|tag|woche|monat|jahr|zeitraum|stunde)\s*(später|früher|zurück|vor)|(später|früher|vorheriger|nächster|vorwärts|zurück)\b|speichern|^(jan|feb|mär|apr|mai|jun|jul|aug|sep|okt|nov|dez)\b|nächstes jahr/i;

/** Knöpfe, die selbst die letzte Bestätigung sind: der Test drückt sie nie. */
const LETZTE = /^(speichern|anlegen|löschen|entfernen|senden|bestätigen|freigeben|starten|beenden|abmelden|verbinden|trennen|kündigen|übernehmen|absenden|jetzt .*|ja\b.*|.* löschen|.* entfernen|.* speichern|.* anlegen|.* senden|.* freigeben|.* kündigen)$/i;

export async function seitenBefunde(page: Page, seite: string, breite: number): Promise<Befund[]> {
  // Eine Seite, die noch lädt, ist nicht leer; erst wenn sie nach einigen Sekunden noch „Wird geladen“ zeigt, ist es ein Befund.
  await page.waitForFunction(() => !/^\s*Wird geladen/.test(((document.querySelector('main') ?? document.body) as HTMLElement).innerText ?? ''), null, { timeout: 12000 }).catch(() => {});
  const roh = await page.evaluate(({ KN, FE, OKQ, SW }) => {
    const OK = new RegExp(OKQ, 'i');
    const ohne = (t: string) => t.replace(new RegExp(SW, 'g'), '');
    const sichtbar = (e: Element) => { const r = (e as HTMLElement).getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const main = document.querySelector('main') ?? document.body;
    const text = (main as HTMLElement).innerText ?? '';
    const aus: { art: string; text: string }[] = [];
    if (text.trim().length < 25) aus.push({ art: 'leer', text: `nur ${text.trim().length} Zeichen: "${text.trim().slice(0, 60)}"` });
    const km = text.match(new RegExp(KN, 'i')); if (km) aus.push({ art: 'kommt-noch', text: km[0] });
    const fm = ohne(text).match(new RegExp(FE, 'i')); if (fm) aus.push({ art: 'fehlermeldung', text: ohne(text).slice(Math.max(0, fm.index! - 50), fm.index! + fm[0].length + 20).replace(/\s+/g, ' ') });
    for (const a of Array.from(document.querySelectorAll('[role="alert"]')).filter(sichtbar)) {
      const t = (a as HTMLElement).innerText.trim(); if (t && ohne(t).trim()) aus.push({ art: 'fehlermeldung', text: 'role=alert: ' + t.slice(0, 120) });
    }
    for (const b of Array.from(document.querySelectorAll('button, [role="button"]')).filter(sichtbar)) {
      const el = b as HTMLButtonElement;
      const grau = el.disabled || el.getAttribute('aria-disabled') === 'true';
      if (!grau) continue;
      const grund = el.title || el.getAttribute('aria-describedby') || el.closest('[title]') || el.getAttribute('data-grund');
      const name = (el.innerText || el.getAttribute('aria-label') || '').trim();
      // Ein Grund steht auch als Satz gleich daneben.
      const nachbar = (el.parentElement?.innerText ?? '').replace(name, '').trim().length > 12;
      if (!grund && !nachbar && !OK.test(name + ' ' + (el.getAttribute('aria-label') ?? ''))) aus.push({ art: 'grauer-knopf', text: name || '(ohne Namen)' });
    }
    const ue = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (ue > 1) aus.push({ art: 'ueberlauf', text: `${ue}px` });
    return aus;
  }, { KN: KOMMT_NOCH.source, FE: FEHLER.source, OKQ: GRAU_OK.source, SW: SCHREIBWEG.source });
  return roh.map((r) => ({ seite, art: r.art as Art, text: r.text + ` (${breite}px)` }));
}

export { LETZTE };

export interface Lauf { befunde: Befund[]; seiten: string[]; knoepfe: number }

const BEDIENTEILE = 'button, [role="button"], [role="tab"], summary';
/** Knöpfe, die nur zumachen oder zurückgehen: sie beenden einen Dialog, ohne etwas zu prüfen. */
const ZU = /^(abbrechen|schließen|zurück|nein|später|überspringen)$/i;

/**
 * Geht eine Anmeldung durch: jede erreichbare Seite (Hash-Verweise, auch hinter Knöpfen) wird geöffnet, jeder Knopf
 * gedrückt - außer der letzten Bestätigung - und nach jedem Druck die Seite oder der Dialog geprüft.
 * Die Hilfe-Artikel zählen nicht als Seiten des Portals: die Hilfe ist eine eigene Welt mit eigenen Wächtern.
 */
export async function erkunden(page: Page, start: string, breite: number, grenze = 60): Promise<Lauf> {
  const t0 = Date.now();
  const befunde = new Map<string, Befund>();
  const merke = (b: Befund[]) => b.forEach((x) => befunde.set(`${x.art}|${x.seite}|${x.text}`, x));
  const konsole: string[] = [];
  const log = (t: string) => { if (process.env.KLICK_LOG) appendFileSync(process.env.KLICK_LOG, `${Math.round((Date.now() - t0) / 100) / 10}s ${t}\n`); };
  const wo = () => '[' + (page.url().split('#')[1] ?? '').slice(0, 60) + '] ';
  page.on('pageerror', (e) => konsole.push(wo() + e.message));
  // React füllt die Platzhalter (%s) erst mit den Argumenten; ohne sie steht kein Schlüssel und keine Komponente im Befund.
  const konsoleAbrufe: Promise<void>[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const ort = wo();
    konsoleAbrufe.push(Promise.all(m.args().map((a) => a.jsonValue().catch(() => '')))
      .then((teile) => { konsole.push(ort + (teile.length > 1 ? teile.slice(1).join(' ').replace(/\s+/g, ' ') + ' <- ' + m.text() : m.text())); }));
  });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));

  await page.goto(start);
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(1000);

  const warteschlange: { hash: string; von: string }[] = [{ hash: await page.evaluate(() => location.hash), von: 'Start' }];
  const gesehen = new Set<string>();
  const seiten: string[] = [];
  let knoepfe = 0;
  let ersteSeite = true;
  const geklickteMuster = new Set<string>();
  let messstellenSeiten = 0;

  const oeffnen = async (hash: string) => {
    await page.evaluate((h) => { if (location.hash !== h) location.hash = h; }, hash);
    await page.locator('main').first().waitFor();
    await page.waitForTimeout(250);
  };
  const schliessen = async () => {
    for (let i = 0; i < 3 && await page.locator('[role="dialog"]:visible').count() > 0; i++) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(120);
    }
  };
  const marken = (nurSeite: boolean, imDialog: boolean) => page.evaluate(({ sel, nurSeite, imDialog }) => {
    const sichtbar = (e: Element) => { const r = (e as HTMLElement).getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
    const dialoge = Array.from(document.querySelectorAll('[role="dialog"]')).filter(sichtbar);
    const wurzel = imDialog ? dialoge[dialoge.length - 1] : document;
    const aus: { i: number; name: string; senden: boolean }[] = [];
    if (!wurzel) return aus;
    Array.from(document.querySelectorAll(sel)).forEach((b, i) => {
      const el = b as HTMLButtonElement;
      el.setAttribute('data-kp', String(i));
      if (!wurzel.contains(el) || !sichtbar(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
      if (!imDialog && dialoge.some((d) => d.contains(el))) return;
      if (nurSeite && !imDialog && el.closest('header, nav, aside, footer')) return;
      aus.push({ i, name: (el.innerText || el.getAttribute('aria-label') || el.title || '').trim().replace(/\s+/g, ' '), senden: el.type === 'submit' });
    });
    return aus;
  }, { sel: BEDIENTEILE, nurSeite, imDialog });

  while (warteschlange.length > 0 && seiten.length < grenze) {
    const { hash, von } = warteschlange.shift()!;
    const schluessel = hash.split('?')[0];
    if (gesehen.has(schluessel)) continue;
    gesehen.add(schluessel);
    if (schluessel.startsWith('#/hilfe/')) continue;
    // Das Register hat Dutzende Messstellen mit derselben Seite: zwei genügen, die übrigen unterscheiden sich nur in den Daten.
    if (/^#\/portfolio\/messstellen\/[^/]+$/.test(schluessel) && ++messstellenSeiten > 2) continue;
    await oeffnen(hash);
    const hinweis = await page.evaluate(() => (document.querySelector('.vp-paket-hinweis') as HTMLElement | null)?.innerText ?? null);
    if (hinweis) { merke([{ seite: von, art: 'ausserhalb-paket', text: `Verweis auf ${hash}: ${hinweis}` }]); continue; }
    seiten.push(schluessel);
    log(`SEITE ${schluessel}`);
    const seitenEigene = await seitenBefunde(page, schluessel, breite);
    merke(seitenEigene);
    const schonDa = new Set(seitenEigene.map((b) => `${b.art}|${b.text}`));
    const verweise = await page.$$eval('a[href^="#/"]', (as) => as.map((a) => a.getAttribute('href')!));
    for (const v of verweise) if (!gesehen.has(v.split('?')[0])) warteschlange.push({ hash: v, von: schluessel });

    // Dieselbe Seite einer zweiten Anlage wird geprüft, aber nicht noch einmal durchgeklickt: ihre Knöpfe sind dieselben.
    const muster = schluessel.replace(/^(#\/anlage)\/[^/]+/, '$1/*').replace(/\/(box|geraet)\/.*$/, '/$1/*').replace(/^(#\/portfolio\/messstellen)\/[^/]+$/, '$1/*');
    const geklickt = geklickteMuster.has(muster);
    geklickteMuster.add(muster);
    const ziele = geklickt ? [] : await marken(!ersteSeite, false);
    ersteSeite = false;

    for (const z of ziele) {
      if (LETZTE.test(z.name) || z.senden) continue;
      const wo = `${schluessel} › ${z.name}`;
      const knopf = page.locator(`[data-kp="${z.i}"]`).first();
      if (await knopf.count() === 0) continue;
      const vorher = await page.evaluate(() => location.hash);
      try { await knopf.click({ timeout: 1500 }); } catch { continue; }
      knoepfe++;
      log(`  KNOPF ${z.name}`);
      await page.waitForTimeout(120);
      const nachher = await page.evaluate(() => location.hash);
      if (nachher.split('?')[0] !== vorher.split('?')[0]) {
        warteschlange.push({ hash: nachher, von: wo });
        await oeffnen(schluessel);
        await marken(!ersteSeite, false);
        continue;
      }
      if (await page.locator('[role="dialog"]:visible').count() > 0) {
        const dialog = page.locator('[role="dialog"]:visible').last();
        const pruefe = async (ort: string) => {
          // Ein Knopf im Dialog kann ihn schließen (etwa „Verlauf ansehen“): was dann fehlt, ist kein leerer Dialog.
          if (!(await dialog.isVisible())) return;
          await page.waitForFunction(() => ((Array.from(document.querySelectorAll('[role="dialog"]')).pop() as HTMLElement | undefined)?.innerText ?? '').trim().length >= 5, null, { timeout: 1500 }).catch(() => {});
          const t = (await dialog.innerText().catch(() => '')).trim();
          if (t.length < 5) merke([{ seite: ort, art: 'leer', text: 'Dialog ohne Inhalt' }]);
          if (KOMMT_NOCH.test(t)) merke([{ seite: ort, art: 'kommt-noch', text: t.match(KOMMT_NOCH)![0] }]);
          if (FEHLER.test(ohneSchreibweg(t))) merke([{ seite: ort, art: 'fehlermeldung', text: ohneSchreibweg(t).match(FEHLER)![0] }]);
          if (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) > 1) merke([{ seite: ort, art: 'ueberlauf', text: `im Dialog (${breite}px)` }]);
        };
        await pruefe(wo);
        // Die Knöpfe im Dialog bis vor die letzte Bestätigung: Schritte weiter, Reiter, Auswahlen.
        for (const d of await marken(false, true)) {
          if (LETZTE.test(d.name) || d.senden || ZU.test(d.name)) continue;
          if (await page.locator('[role="dialog"]:visible').count() === 0) break;
          try { await page.locator(`[data-kp="${d.i}"]`).first().click({ timeout: 1000 }); } catch { continue; }
          knoepfe++;
          await page.waitForTimeout(100);
          if (await page.locator('[role="dialog"]:visible').count() === 0) break;
          await pruefe(`${wo} › ${d.name}`);
        }
        await schliessen();
        if (await page.evaluate(() => location.hash.split('?')[0]) !== schluessel) { await oeffnen(schluessel); await marken(!ersteSeite, false); }
      } else {
        merke((await seitenBefunde(page, wo, breite)).filter((b) => b.art !== 'leer' && !schonDa.has(`${b.art}|${b.text}`)));
      }
    }
    await schliessen();
  }
  await Promise.all(konsoleAbrufe);
  for (const k of konsole) if (!/favicon|Failed to load resource/.test(k)) merke([{ seite: '(Konsole)', art: 'konsole', text: k.slice(0, 260) }]);
  return { befunde: [...befunde.values()], seiten, knoepfe };
}
