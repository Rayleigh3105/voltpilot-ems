/**
 * Absicht (freigegebener Bauplan der Demo): eine Prüfung schlägt an, wenn eine Portalseite nicht zu den Demo-Daten
 * passt oder etwas nach außen ruft - auf jeder Seite, am Handy und am Computer.
 *
 * Sie geht je Welt die Führung („Weiter“) und dann vom Einstieg und von jeder Anlage aus jeden Punkt der Navigation
 * und deren Reiter ab. Eine neue Portalseite
 * oder ein neuer Aufruf fällt damit hier auf, ohne dass jemand eine Liste pflegt.
 */
import { expect, test, type Page } from '@playwright/test';
import { welt as demoWelt, type KachelId, type Sicht } from '../../src/demo/welten';

const WELTEN = ['kachel=zuhause', 'kachel=betrieb', 'kachel=erzeuger', 'kachel=viele', 'kachel=viele&sicht=kunde'];
const FEHLERTEXT = /konnten? nicht|nicht geladen|ließen? sich [^.]{0,40}nicht|nicht abrufbar|Erneut versuchen|In der Demo nicht möglich|noch nicht zugeordnet\b|\bundefined\b|\bNaN\b/i;

interface Befund { seite: string; was: string }

function beobachte(page: Page, eigene: string) {
  const funde: string[] = [];
  page.on('request', (r) => {
    const url = r.url();
    if (!url.startsWith(eigene) && !/^(data|blob):/.test(url)) funde.push(`ruft nach außen: ${url}`);
  });
  // Der Zähler fehlt nur hier: den Server dazu bringt erst das Image mit.
  page.on('console', (m) => { if (m.type() === 'error' && !m.location().url.endsWith('/zaehlen')) funde.push(`Konsole: ${m.text()}`); });
  page.on('pageerror', (e) => funde.push(`Absturz: ${e.message}`));
  return funde;
}

async function pruefe(page: Page, seite: string, funde: string[], befunde: Befund[]) {
  await page.waitForLoadState('networkidle');
  // Die Antworten kommen aus dem Browser selbst: nach ihnen gibt es kein Netzereignis, auf das man warten könnte.
  await expect(page.locator('.vp-main')).not.toContainText(/wird geladen|werden geladen/i);
  await page.waitForTimeout(400);
  const stand = await page.evaluate(() => ({
    luecken: (window as unknown as { __demoLuecken: string[] }).__demoLuecken.splice(0),
    ueber: document.documentElement.scrollWidth - innerWidth,
    text: document.body.innerText,
  }));
  const fehler = FEHLERTEXT.exec(stand.text);
  for (const was of [
    ...stand.luecken.map((l) => `ohne Antwort: ${l}`),
    ...(stand.ueber > 0 ? [`${stand.ueber}px breiter als der Bildschirm`] : []),
    ...(fehler ? [`Fehlertext: ${stand.text.slice(Math.max(0, fehler.index - 60), fehler.index + 60).replace(/\s+/g, ' ')}`] : []),
    ...funde.splice(0),
  ]) befunde.push({ seite: `${seite} ${new URL(page.url()).hash}`, was });
}

test('die erste Seite zeigt die vier Kacheln und fragt nichts', async ({ page, baseURL }) => {
  const funde = beobachte(page, baseURL!);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Was möchten Sie sich ansehen?' })).toBeVisible();
  await expect(page.locator('main a')).toHaveCount(4);
  await expect(page.locator('input, textarea, select')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect(funde).toEqual([]);
});

async function reiterAbgehen(page: Page, seite: string, funde: string[], befunde: Befund[]) {
  const reiter = page.locator('.vp-main [role="tab"]:visible');
  for (const r of await reiter.allInnerTexts()) {
    const tab = reiter.filter({ hasText: r }).first();
    if (!(await tab.isVisible()) || !(await tab.isEnabled())) continue;
    await tab.click();
    await pruefe(page, `${seite} › ${r.split('\n')[0]}`, funde, befunde);
  }
}

for (const welt of WELTEN) {
  test(`${welt}: Führung, Navigation und Reiter`, async ({ page, baseURL }, info) => {
    // Viele Anlagen sind viele Seiten.
    test.setTimeout(420_000);
    const funde = beobachte(page, baseURL!);
    const befunde: Befund[] = [];
    await page.goto(`/?${welt}`);
    await expect(page.locator('.vp-main')).toBeVisible();
    await pruefe(page, 'Start', funde, befunde);

    const weiter = page.locator('.demo-hinweis').getByRole('button', { name: 'Weiter' });
    for (let schritt = 2; await weiter.isVisible() && schritt < 20; schritt++) {
      await weiter.click();
      await pruefe(page, `Führung ${schritt}`, funde, befunde);
    }

    // Jede Seite beginnt neu: nach einem Neuladen ohne Hinweise, damit der Kasten keine Reiter verdeckt.
    const aus = page.locator('.demo-hinweis').getByRole('button', { name: 'Ausblenden' });
    if (await aus.isVisible()) await aus.click();

    const handy = info.project.name === 'handy';
    const navigation = handy ? '.vp-bottombar button, .vp-bottombar a' : '.vp-sidebar nav button, .vp-sidebar nav a';
    const q = new URLSearchParams(welt);
    const { anlagen } = demoWelt(q.get('kachel') as KachelId, (q.get('sicht') ?? 'alle') as Sicht);
    // Reiter je Anlagenart nur einmal: gleich ausgestattete Anlagen zeigen dieselben Seiten mit anderen Zahlen.
    const arten = new Set<string>();
    const einstiege = [{ hash: '', reiter: true }, ...(anlagen.length > 1 ? anlagen : []).map((a) => {
      const art = [...a.arten, a.lastArt, a.stillSeitMin != null].join();
      const neu = !arten.has(art);
      arten.add(art);
      return { hash: `#/anlage/${a.id}`, reiter: neu };
    })];
    for (const { hash, reiter } of einstiege) {
      const oeffne = async () => {
        // Von einer leeren Seite aus: nur den Anker zu ändern, lädt nichts neu.
        await page.goto('about:blank');
        await page.goto(`/?${welt}${hash}`);
        await expect(page.locator('.vp-main')).toBeVisible();
        await pruefe(page, 'Einstieg', funde, befunde);
      };
      await oeffne();
      if (reiter) await reiterAbgehen(page, 'Einstieg', funde, befunde);
      const namen = (await page.locator(navigation).filter({ visible: true }).allInnerTexts()).map((t) => t.split('\n')[0]);
      for (const name of namen) {
        const punkt = page.locator(navigation).filter({ visible: true, hasText: name }).first();
        // Manche Punkte führen auf eine andere Ebene mit anderer Navigation.
        if (!(await punkt.isVisible())) await oeffne();
        await punkt.click();
        await pruefe(page, name, funde, befunde);
        // Am Handy öffnet „Mehr“ ein Blatt statt einer Seite.
        if (await page.getByRole('dialog').isVisible()) {
          await page.keyboard.press('Escape');
          continue;
        }
        if (reiter) await reiterAbgehen(page, name, funde, befunde);
      }
    }
    expect(befunde).toEqual([]);
  });
}
