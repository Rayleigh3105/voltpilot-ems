import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const widths = [320, 375, 390, 430, 560, 561, 720, 721, 768, 834, 1023, 1024, 1100, 1200, 1279, 1280, 1440];

for (const scene of ['long', 'admin&long', 'admin&fleet', 'ok', 'unknown']) {
  test(`shared header stays aligned and contained: ${scene}`, async ({ page }) => {
    await page.goto(`/e2e/shell-layout.html?${scene}`);
    await expect(page.locator('.vp-topbar')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      // Picker switches between native/custom presentation after matchMedia.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (scene.includes('admin') && width <= 1279) {
        // The shared picker animates its size when entering the compact bar.
        await expect.poll(() => page.locator('.vp-context').evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      }
      const bounds = await page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().toJSON();
        return { pageWidth: document.documentElement.scrollWidth, header: rect('.vp-topbar')!,
          avatar: rect('.vp-avatar-btn')!, title: rect('.vp-topbar .here')!,
          status: rect('.vp-healthbadge'), tenant: rect('.vp-context'), main: rect('.vp-main')!,
          // Scheibe S1 (E3 = A): mit gewähltem Mandanten steht das Rückweg-Band
          // „Wie der Kunde es sieht" zwischen Kopfzeile und Inhalt.
          band: rect('.vp-kundenansicht-band') };
      });
      expect(bounds.pageWidth, `${scene} @ ${width}: document overflow`).toBeLessThanOrEqual(width);
      expect(bounds.avatar.right).toBeLessThanOrEqual(width);
      expect(bounds.main.top).toBeCloseTo(bounds.band ? bounds.band.bottom : bounds.header.bottom, 1);
      if (width <= 1279) {
        expect(bounds.avatar.width).toBeGreaterThanOrEqual(44);
        expect(bounds.avatar.height).toBeGreaterThanOrEqual(44);
        if (!scene.includes('fleet')) {
          expect(bounds.title.width, `plant identity @ ${width}`).toBeGreaterThan(scene.includes('long') ? 80 : 70);
          if (bounds.status) {
            // B1 (UI/UX-Wartung u1): eine Ursache, die nicht neben „Warnung“ passt,
            // bricht auf eine zweite Zeile um statt sofort mit „…“ abzuschneiden - dann wird der Block
            // höher als 44px und kann nicht mehr exakt mit dem Avatar fluchten.
            // Im üblichen Fall (keine Ursache oder eine kurze) bleiben Titel- und
            // Zustandszeile weiter ein einziger, mit dem Avatar zentrierter 44px-Block.
            if (bounds.status.height <= 24) {
              expect(bounds.title.top).toBeCloseTo(bounds.avatar.top, 0);
              expect(bounds.status.bottom).toBeCloseTo(bounds.avatar.bottom, 0);
            } else {
              expect(bounds.title.top).toBeGreaterThanOrEqual(bounds.header.top);
              expect(bounds.status.bottom).toBeLessThanOrEqual(bounds.header.bottom);
            }
            expect(bounds.status.right).toBeLessThanOrEqual(bounds.avatar.x - 8);
          }
        }
        if (bounds.tenant) {
          expect(bounds.tenant.height, `tenant target @ ${width}`).toBeGreaterThanOrEqual(44);
          if (width <= 720 && !scene.includes('fleet')) {
            expect(bounds.tenant.top).toBeGreaterThanOrEqual(bounds.avatar.bottom);
            expect(bounds.tenant.x).toBeCloseTo(bounds.title.x, 1);
          }
        }
      }
    }
  });
}

test('plant, health, tenant and account controls stay independently reachable', async ({ page }) => {
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/e2e/shell-layout.html?admin&long');
    const title = page.locator('.vp-topbar .here');
    const box = (await title.boundingBox())!;
    // Real coordinates catch overlays intercepting a visually correct label.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByRole('option', { name: 'Werkstatt am Bach', exact: true }).click();
    await expect(title).toHaveText('Werkstatt am Bach');
    // WCAG 2.5.3: der Name beginnt mit dem sichtbaren Zustandswort, „Zustand der Anlage" folgt ohne Doppelpunkt.
    await page.getByRole('button', { name: /Zustand der Anlage/ }).click();
    await expect(page.getByRole('dialog', { name: 'Zustand der Anlage' })).toBeVisible();
    await page.keyboard.press('Escape');
    // Scheibe S1 (E3 = A): die Suche ersetzt den Mandanten-Umschalter.
    await page.getByRole('combobox', { name: 'Box, Kunde, Anlage, Person suchen' }).click();
    await expect(page.getByRole('listbox', { name: 'Box, Kunde, Anlage, Person suchen' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Konto-Menü/ }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.scrollTo(0, 500));
    const header = await page.locator('.vp-topbar').boundingBox();
    expect(header!.y).toBe(0);
    await expect(page.getByRole('button', { name: /Konto-Menü/ })).toBeInViewport();
    await expect.poll(async () => (await page.locator('.vp-mob-sticky').boundingBox())!.y).toBeCloseTo(header!.height, 1);
  }
});

test('anlage shows the connected share of all boxes at 375 and 1440', async ({ page }) => {
  await page.goto('/e2e/shell-layout.html?multi');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const status = page.getByText('2 von 2 Boxen verbunden', { exact: false });
    await expect(status).toBeVisible();
    await expect(status).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.VERBUNDEN_BILDER) {
      mkdirSync(process.env.VERBUNDEN_BILDER, { recursive: true });
      await page.screenshot({
        path: join(process.env.VERBUNDEN_BILDER, `verbunden-je-box-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    }
  }
});

test('cockpit actions stay together below the reserved freshness row', async ({ page }) => {
  await page.goto('/e2e/help.html#/anlage/help-site');
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const badges = page.locator('.vp-anlage-head.is-phone .vp-anlage-badges');
    await expect(badges).toBeVisible();
    // Exercise the longest offline wording on the actual rendered component.
    await badges.locator('.vp-anlage-chipzeile > span').first().evaluate(el => {
      el.lastChild!.textContent = 'keine aktuellen Daten · Stand: 15:44 Uhr';
    });
    const customize = (await badges.getByRole('button', { name: 'Cockpit anpassen' }).boundingBox())!;
    const settings = (await badges.getByRole('button', { name: 'Einstellungen', exact: true }).boundingBox())!;
    expect(customize.y).toBe(settings.y);
    expect(settings.x).toBeGreaterThan(customize.x);
    const freshness = (await badges.locator('.vp-anlage-chipzeile').boundingBox())!;
    expect(customize.y).toBeGreaterThanOrEqual(freshness.y + freshness.height);
    expect(settings.width).toBeGreaterThanOrEqual(44);
    expect(settings.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test.describe('a long health cause in the cockpit header', () => {
  test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });

  // Befund vom 23.12.2026: am Telefon brach die Einspeisegrenze-Ursache in fünf Zeilen um,
  // ragte aus der 68-px-Kopfzeile, schnitt den Anlagennamen oben an und lag über der
  // Plakette „Stand gerade eben“. Sie bleibt im Kopf und wird gekürzt; der ganze Satz steht
  // einen Tipp weiter im Zustand der Anlage.
  test('stays inside the header and covers neither the plant name nor the freshness chip', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-09-10T10:00:00Z'));
    await page.goto('/e2e/help.html?steuerung=abweichung#/anlage/help-site');
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 375, 390, 430, 768, 1024, 1279, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const badge = page.locator('.vp-topbar .vp-healthbadge');
      await expect(badge).toContainText('Einspeisegrenze');
      const stand = page.getByText('Stand gerade eben', { exact: true });
      await expect(stand).toBeVisible();
      const r = {
        header: (await page.locator('.vp-topbar').boundingBox())!,
        name: (await page.locator('.vp-topbar .here').boundingBox())!,
        // Die sichtbaren Teile, nicht der Knopf: der Knopf schrumpft in der Kopfzeile, sein Text ragte
        // dann aus ihm heraus. Ein Teil ohne eigene Box (`display: contents`) zählt mit seinen Kindern.
        badge: await badge.evaluate((el) => {
          const teile: DOMRect[] = [];
          const sammle = (e: Element) => {
            for (const c of e.children) {
              const b = c.getBoundingClientRect();
              if (b.width > 0) teile.push(b);
              else sammle(c);
            }
          };
          sammle(el);
          const x = Math.min(...teile.map((b) => b.left));
          const y = Math.min(...teile.map((b) => b.top));
          return { x, y, width: Math.max(...teile.map((b) => b.right)) - x, height: Math.max(...teile.map((b) => b.bottom)) - y };
        }),
        stand: (await stand.boundingBox())!,
      };
      const at = `@ ${width}`;
      if (process.env.KOPF_HINWEIS_BILDER && (width === 390 || width === 1440)) {
        mkdirSync(process.env.KOPF_HINWEIS_BILDER, { recursive: true });
        await page.screenshot({
          path: join(process.env.KOPF_HINWEIS_BILDER, `kopf-hinweis-${width}-${test.info().project.name}.png`),
          animations: 'disabled',
        });
      }
      expect.soft(r.name.y, `plant name clipped ${at}`).toBeGreaterThanOrEqual(r.header.y);
      expect.soft(r.badge.y + r.badge.height, `cause leaves the header ${at}`).toBeLessThanOrEqual(r.header.y + r.header.height);
      expect.soft(r.badge.y + r.badge.height, `cause covers the freshness chip ${at}`).toBeLessThanOrEqual(r.stand.y);
      const nebeneinander = r.badge.x >= r.name.x + r.name.width;
      const untereinander = r.badge.y >= r.name.y + r.name.height;
      expect.soft(nebeneinander || untereinander, `cause overlaps the plant name ${at}`).toBe(true);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), `document overflow ${at}`).toBeLessThanOrEqual(width);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.vp-topbar .vp-healthbadge').click();
    await expect(page.getByRole('dialog', { name: 'Zustand der Anlage' }))
      .toContainText(/Einspeisegrenze: Ihr Wechselrichter begrenzt die Einspeisung am Netzpunkt auf 70,0\skW/);
  });
});

test.describe('the state word and its cause in the desktop pill', () => {
  test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin', deviceScaleFactor: 2 });

  // Befund vom 23.12.2026 (Sichtvergleich zur Telefon-Kopfzeile): am Rechner stand in
  // „Hinweis · Einspeisegrenze …“ vor dem Punkt der Abstand der Pille statt eines Wortabstands,
  // er wirkte doppelt so breit wie hinter dem Punkt. Gemessen wird die Tinte im Bild der Pille,
  // also der Abstand, den man sieht: Boxen sagen nichts über die Ränder der Zeichen.
  for (const [wort, url] of [
    ['Hinweis', '/e2e/help.html?steuerung=abweichung#/anlage/help-site'],
    ['Warnung', '/e2e/shell-layout.html?long'],
  ]) {
    test(`the dot between them has the same space on both sides: ${wort} @ 1440`, async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-09-10T10:00:00Z'));
      await page.setViewportSize({ width: 1440, height: 844 });
      await page.goto(url);
      await page.evaluate(() => document.fonts.ready);
      const badge = page.locator('.vp-topbar .vp-healthbadge');
      const lbl = badge.locator('.vp-healthbadge-lbl');
      await expect(lbl).toHaveText(wort);
      const png = (await badge.screenshot({ animations: 'disabled' })).toString('base64');
      const wortBox = await lbl.evaluate((el) => {
        const b = el.closest('.vp-healthbadge')!.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return { left: r.left - b.left, right: r.right - b.left, top: r.top - b.top, bottom: r.bottom - b.top, badgeWidth: b.width };
      });
      const abstand = await page.evaluate(async ({ png, wortBox }) => {
        const bild = new Image();
        bild.src = `data:image/png;base64,${png}`;
        await bild.decode();
        const leinwand = document.createElement('canvas');
        leinwand.width = bild.width;
        leinwand.height = bild.height;
        const ctx = leinwand.getContext('2d')!;
        ctx.drawImage(bild, 0, 0);
        const px = ctx.getImageData(0, 0, bild.width, bild.height).data;
        const s = bild.width / wortBox.badgeWidth;
        const oben = Math.round(wortBox.top * s);
        const unten = Math.round(wortBox.bottom * s);
        const farbe = (x: number, y: number) => px.slice((y * bild.width + x) * 4, (y * bild.width + x) * 4 + 3);
        // Grund der Pille zwischen Zustandspunkt und Wort.
        const grund = farbe(Math.round((wortBox.left - 2) * s), Math.round((oben + unten) / 2));
        const tinte = (x: number, y: number) => farbe(x, y).some((v, i) => Math.abs(v - grund[i]) > 60);
        const laeufe: { von: number; bis: number; oben: number; unten: number }[] = [];
        for (let x = Math.round(wortBox.left * s); x < bild.width; x++) {
          const zeilen = [];
          for (let y = oben; y < unten; y++) if (tinte(x, y)) zeilen.push(y);
          if (zeilen.length === 0) continue;
          const letzter = laeufe[laeufe.length - 1];
          if (letzter && letzter.bis === x - 1) {
            letzter.bis = x;
            letzter.oben = Math.min(letzter.oben, zeilen[0]);
            letzter.unten = Math.max(letzter.unten, zeilen[zeilen.length - 1]);
          } else laeufe.push({ von: x, bis: x, oben: zeilen[0], unten: zeilen[zeilen.length - 1] });
        }
        // Der Punkt: das erste Zeichen hinter dem Wort, das nur einen kleinen Fleck in der Zeilenmitte hat.
        const i = laeufe.findIndex((l) => l.von >= (wortBox.right - 1) * s && l.unten - l.oben <= (unten - oben) * 0.35);
        if (i < 1 || i >= laeufe.length - 1) return null;
        return {
          vor: (laeufe[i].von - laeufe[i - 1].bis - 1) / s,
          nach: (laeufe[i + 1].von - laeufe[i].bis - 1) / s,
        };
      }, { png, wortBox });
      expect(abstand, 'no dot found between the state word and the cause').not.toBeNull();
      expect(Math.abs(abstand!.vor - abstand!.nach), `space before ${abstand!.vor} px, after ${abstand!.nach} px`).toBeLessThanOrEqual(1);
    });
  }
});

test('sidebar entries carry their name as a title only in the icon rail - nothing floats on the desktop', async ({ page }) => {
  // Befund vom 02.11.2026: ein natives „Fahrplan"-Tooltip hing über der Brotkrume.
  // Der `title` steht am Zeiger, nicht am Eintrag; auf dem Rechner ist der Name
  // sichtbar und der Titel entfällt, in der Symbolleiste (721–1023 px) trägt er ihn.
  await page.goto('/e2e/shell-layout.html?ok');
  await page.evaluate(() => document.fonts.ready);
  const lesen = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('.vp-sidebar .vp-navitem')].map((b) => {
          const lbl = b.querySelector('.vp-nav-lbl')!;
          return [lbl.textContent!.trim(), { title: b.getAttribute('title'), labelWidth: Math.round(lbl.getBoundingClientRect().width) }];
        }),
      ),
    );
  await page.setViewportSize({ width: 1200, height: 844 });
  await expect.poll(async () => (await lesen()).Fahrplan?.title ?? null).toBeNull();
  const rechner = await lesen();
  expect(rechner.Fahrplan.labelWidth).toBeGreaterThan(20);
  expect(rechner.Cockpit.title).toBeNull();
  expect(rechner.Portfolio.title).toBeNull();
  expect(rechner['Hilfe & Kontakt'].title).toBeNull();

  await page.setViewportSize({ width: 834, height: 1194 });
  await expect.poll(async () => (await lesen()).Fahrplan?.title ?? null).toBe('Fahrplan');
  const tablet = await lesen();
  expect(tablet.Fahrplan.labelWidth).toBeLessThanOrEqual(1);
  expect(tablet.Cockpit.title).toBe('Cockpit');
  expect(tablet.Portfolio.title).toBe('Portfolio');
  expect(tablet['Hilfe & Kontakt'].title).toBe('Hilfe & Kontakt');
});
