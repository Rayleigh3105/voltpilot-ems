import { expect, test, type Page, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * WCAG 2.2 AA · automatischer axe-core-Durchgang über die Hauptseiten des
 * Kunden- und des Admin-Bereichs, je Seite bei 1440 und 390 px.
 *
 * Gescannt werden die vorhandenen Prüfbühnen mit echten Beispieldaten:
 * `help.html` (die ganze App mit `installHelpFixtures`, dieselbe Bühne wie die
 * Hilfe-Bilder), `steuerung.html` und die Admin-Bühnen. Ein leerer Mock zeigte
 * fast nur Leerzustände und fand dort nichts.
 *
 * Kein Soll/Ist-Schnappschuss: ein axe-Fund ist ein Verstoß gegen eine der
 * eingeschalteten Regelgruppen. Bekannte, offene Funde stehen einzeln in
 * {@link OFFEN} (Regel + Element), damit jeder NEUE Fund den Lauf rot macht.
 */

const plant = (sub = '') => '#/anlage/help-site' + (sub ? '/' + sub : '');
/** Die Beispielanlage der Steuerung (`e2e/steuerung.*`) lebt am 29.09.2026, 13:10 Uhr. */
const STEUERUNG_UHR = '2026-09-29T11:10:00Z';

const SEITEN: { name: string; seite?: string; query?: string; hash?: string; uhr?: string }[] = [
  { name: 'Cockpit', hash: plant() },
  // Ein Haushalt, bei dem der Fluss führt: „Heute“ neben dem Fluss, der Euro als Zeile (vp-cockpit-privat-konzept).
  { name: 'Cockpit · Haushalt', seite: 'cockpit-privat', query: 'lage=abend', hash: '#/anlage/muehlbach', uhr: '2026-11-07T18:47:00Z' },
  { name: 'Cockpit · Haushalt mit Speicher', seite: 'cockpit-privat', query: 'lage=speicher', hash: '#/anlage/birkenweg', uhr: '2026-11-07T18:47:00Z' },
  { name: 'Fahrplan', hash: plant('fahrplan') },
  { name: 'Verlauf · Energie', hash: plant('messwerte') },
  { name: 'Verlauf · Erlöse', hash: plant('erloese') },
  { name: 'Preise', hash: plant('marktpreise'), uhr: '2026-09-10T03:00:00Z' },
  { name: 'Wetter', hash: plant('wetter') },
  { name: 'Lastspitzen', hash: plant('lastspitzen') },
  { name: 'Ladevorgänge', hash: plant('ladevorgaenge') },
  { name: 'Aufbau', hash: plant('modell') },
  { name: 'Box', hash: plant('box/VP-DEMO-0001') },
  { name: 'Gerät', hash: plant('geraet/VP-DEMO-0001/inverter') },
  { name: 'Anlage · Einstellungen', hash: plant('technik') },
  { name: 'Portfolio', hash: '#/portfolio' },
  { name: 'Anlage anlegen', query: 'state=empty', hash: '#/uebersicht' },
  { name: 'Hilfe', hash: '#/hilfe/fahrplan' },
  { name: 'Steuerung', seite: 'steuerung', hash: plant('steuerung'), uhr: STEUERUNG_UHR },
  { name: 'Laden', seite: 'steuerung', hash: plant('laden'), uhr: STEUERUNG_UHR },
  { name: 'Persönliche Einstellungen', seite: 'einstellungen' },
  { name: 'Admin · Plattform-Übersicht', seite: 'plattform-uebersicht' },
  { name: 'Admin · Benutzer', seite: 'benutzer' },
  { name: 'Admin · Mandantenakte', seite: 'mandanten-akte' },
  { name: 'Admin · Geräteakte', seite: 'geraete-akte' },
];

const BREITEN = [
  { name: '1440px', width: 1440, height: 1000 },
  { name: '390px', width: 390, height: 844 },
];

/**
 * Offene Funde aus dem Wartungsbericht `vp-wartung-a11y-w1` (07.11.2026), je
 * Regel und Element. Sie brauchen eine Entscheidung (neue Farbe, anderer Name,
 * größeres Feld) und sind darum hier benannt statt still abgeschaltet. Wer
 * einen behebt, streicht seine Zeile.
 */
const OFFEN: { regel: string; ziel: RegExp; warum: string }[] = [];

/**
 * Wartet, bis nichts mehr nachkommt. Viele Flächen laden als eigenes Stück nach,
 * erst nachdem ihre Daten da sind, und nicht jede hat solange ein Skelett: ein
 * Scan davor prüft sie gar nicht und ist trotzdem grün.
 *
 * Vor `page.goto` aufrufen, damit die Abrufe von Anfang an gezählt werden.
 * `networkidle` genügt nicht: es meldet sich einmal je Dokument, auch in der
 * Pause zwischen Anwendung und erstem nachgeladenen Stück.
 */
function fertigGeladen(page: Page): () => Promise<void> {
  const offen = new Set<Request>();
  page.on('request', (r) => offen.add(r));
  page.on('requestfinished', (r) => offen.delete(r));
  page.on('requestfailed', (r) => offen.delete(r));
  return async () => {
    let zuletzt = '';
    await expect
      .poll(
        async () => {
          const stand = await page.evaluate((laedt) => {
            const platzhalter = document.querySelectorAll(laedt).length;
            return platzhalter > 0 ? '' : document.body.innerHTML;
          }, '[data-vp-loader], .vp-skeleton, .vp-lazy-page, .vp-k-platz[aria-hidden="true"]');
          const ruhig = offen.size === 0 && stand !== '' && stand === zuletzt;
          zuletzt = offen.size === 0 ? stand : '';
          return ruhig;
        },
        { message: 'Die Seite lädt noch nach', intervals: [500], timeout: 60_000 },
      )
      .toBe(true);
  };
}

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

for (const seite of SEITEN) {
  for (const breite of BREITEN) {
    test(`axe: ${seite.name} bei ${breite.name}`, async ({ page }, info) => {
      // Die Breite setzt der Fall selbst - in den Tablet-/Telefon-Projekten
      // liefe derselbe Scan nur doppelt.
      test.skip(info.project.name !== 'desktop-chromium', 'setzt die Breite selbst');
      // Die großen Lazy-Stücke (Fahrplan, Steuerung, Admin) übersetzt der
      // Dev-Server beim ersten Abruf; unter Last braucht das länger als das
      // Standard-Budget (siehe `playwright.global-setup.ts`).
      test.setTimeout(120_000);
      await page.setViewportSize({ width: breite.width, height: breite.height });
      // Geprüft wird das Endbild: mitten im Einblenden misst axe eine halb deckende
      // Schrift (gesehen: die Geldzeile des Cockpits mit 3,85 : 1 statt 7,6 : 1).
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.clock.setFixedTime(new Date(seite.uhr ?? '2026-09-10T10:00:00Z'));
      const fertig = fertigGeladen(page);
      await page.goto(`/e2e/${seite.seite ?? 'help'}.html${seite.query ? `?${seite.query}` : ''}${seite.hash ?? ''}`, {
        timeout: 90_000,
      });
      await page.locator('.vp-app, .vp-modal, main').first().waitFor({ timeout: 60_000 });
      await fertig();

      const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      const neu = results.violations
        .map((v) => ({
          ...v,
          nodes: v.nodes.filter(
            (n) => !OFFEN.some((o) => o.regel === v.id && (o.ziel.test(n.target.join(' ')) || o.ziel.test(n.html))),
          ),
        }))
        .filter((v) => v.nodes.length > 0);
      const meldung = neu
        .map(
          (v) =>
            `\n[${v.impact}] ${v.id} (${v.help}) - ${v.nodes.length} Stelle(n):\n` +
            v.nodes.map((n) => `  ${n.target.join(' ')} :: ${n.failureSummary ?? ''}`).join('\n'),
        )
        .join('\n');
      expect(neu, meldung).toEqual([]);
    });
  }
}

/**
 * `prefers-reduced-motion` im echten Browser: keine Endlos-Animation läuft.
 * `src/motionTokens.test.ts` prüft statisch, dass jeder Loop im Halt-Block
 * genannt ist - ob die Regel dort auch GEWINNT, entscheidet erst der Browser:
 * ein nachgeladenes Komponenten-Blatt steht nach `index.css` und siegt bei
 * gleicher Spezifität (so liefen Fluss-Punkte und Pillen-Puls weiter).
 */
const MIT_LOOPS: { name: string; seite?: string; hash: string; uhr?: string }[] = [
  { name: 'Cockpit', hash: plant() },
  { name: 'Steuerung', seite: 'steuerung', hash: plant('steuerung'), uhr: STEUERUNG_UHR },
];

for (const seite of MIT_LOOPS) {
  test(`reduzierte Bewegung: ${seite.name} ohne laufende Endlos-Animation`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'eine Breite genügt');
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.setFixedTime(new Date(seite.uhr ?? '2026-09-10T10:00:00Z'));
    await page.goto(`/e2e/${seite.seite ?? 'help'}.html${seite.hash}`, { timeout: 90_000 });
    await page.locator('.vp-app').first().waitFor({ timeout: 60_000 });
    await expect(page.locator('[data-vp-loader], .vp-skeleton')).toHaveCount(0, { timeout: 30_000 });
    // Die Bühne/Pillen stehen erst nach dem Nachladen ihrer Stücke.
    await expect(page.locator(seite.seite ? '.stn .pill' : '.vp-lp').first()).toBeVisible({ timeout: 30_000 });
    const endlos = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations === Infinity)
        .map((a) => {
          const el = (a.effect as KeyframeEffect | null)?.target as Element | null;
          return `${(a as CSSAnimation).animationName ?? '?'} an ${el?.tagName ?? '?'}.${el?.getAttribute('class') ?? ''}`;
        }),
    );
    expect(endlos).toEqual([]);
  });
}
