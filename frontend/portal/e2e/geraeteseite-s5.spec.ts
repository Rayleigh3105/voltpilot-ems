import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * vp-anlage-konzept-n1 §6.4 (Scheibe S5, Review 1 Punkt 1): die Geräteseite ist der Kern dieser
 * Scheibe - diese Bühne (`geraeteseite-s5.tsx`) belegt Hybrid-mit-Speicher und Zähler, normal und
 * im Störfall, sowie die Bearbeitung der Speicher-Angaben. Die Wallbox hat ihre eigene Seite
 * (`OcppWallboxPage`) und damit ihre eigenen Fälle in `ocpp-wallbox.spec.ts`.
 *
 * Bilder nur auf Wunsch (`GERAETESEITE_S5_BILDER=<Ordner>`), nie ins Repository.
 */
const BILDER = process.env.GERAETESEITE_S5_BILDER;

async function ruhig(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
}

function foto(breite: number, name: string) {
  return BILDER ? join(BILDER, `${name}-${breite}.png`) : null;
}

async function schiesse(page: Page, breite: number, name: string) {
  const pfad = foto(breite, name);
  if (!pfad) return;
  mkdirSync(BILDER!, { recursive: true });
  await page.screenshot({ path: pfad, fullPage: true });
}

for (const breite of [390, 1440] as const) {
  const passendesProjekt = breite < 720 ? 'mobile-webkit' : 'desktop-chromium';

  test(`Hybrid-Wechselrichter mit Speicher normal: Bühne, Speicher-Baustein, Steuerung (${breite})`, async ({ page }, info) => {
    test.skip(info.project.name !== passendesProjekt, 'je Breite nur die passende Maschine');
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto('/e2e/geraeteseite-s5.html?art=hybrid');
    await expect(page.getByTestId('geraet-rahmen')).toBeVisible();
    await expect(page.getByTestId('geraet-held-stoerung')).toHaveCount(0);

    // Bild der Rolle: zwei Zahlen (Sonne, Speicher) und ein Ladebalken.
    const buehne = page.getByTestId('baustein-buehne');
    await expect(buehne).toBeVisible();
    await expect(buehne.locator('.vp-buehne-balken, .vp-buehne-grafik')).toBeVisible();

    // Baustein „Speicher": Größe, „So nutzt VoltPilot ihn", „Aus dem Netz laden".
    const speicher = page.getByTestId('geraet-speicher');
    await expect(speicher).toBeVisible();
    await expect(speicher.getByText('Größe')).toBeVisible();
    await expect(speicher.getByText('10,0 kWh')).toBeVisible();
    await expect(speicher.getByText('So nutzt VoltPilot ihn')).toBeVisible();
    await expect(speicher.getByRole('radio', { name: 'Ausgewogen' })).toHaveAttribute('aria-checked', 'true');
    await expect(speicher.getByText('Aus dem Netz laden')).toBeVisible();

    // „VoltPilot steuert den Speicher" führt in die Steuerung für genau dieses Gerät.
    await expect(page.getByTestId('baustein-steuerung')).toBeVisible();

    // „Details" zugeklappt am Telefon, offen am Rechner (bestehende Konvention).
    const details = page.getByTestId('baustein-details');
    const offen = await details.evaluate((el) => (el as HTMLDetailsElement).open);
    expect(offen).toBe(breite >= 720);

    await ruhig(page);
    await schiesse(page, breite, 'hybrid-normal');
  });

  test(`Hybrid-Wechselrichter mit Speicher im Störfall: „Was Sie prüfen können" (${breite})`, async ({ page }, info) => {
    test.skip(info.project.name !== passendesProjekt, 'je Breite nur die passende Maschine');
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });
    await page.goto('/e2e/geraeteseite-s5.html?art=hybrid&stoerung=1');
    await expect(page.getByTestId('geraet-rahmen')).toBeVisible();
    const stoerung = page.getByTestId('geraet-held-stoerung');
    await expect(stoerung).toBeVisible();
    await expect(stoerung.getByText('Was Sie prüfen können')).toBeVisible();
    await expect(stoerung.getByText('Hat das Gerät Strom?')).toBeVisible();
    await expect(stoerung.getByText('Ist die Verbindung zur Box in Ordnung (Kabel, WLAN oder Funk)?')).toBeVisible();
    await expect(stoerung.getByRole('button', { name: 'Verbindung prüfen' })).toBeVisible();
    await ruhig(page);
    await schiesse(page, breite, 'hybrid-stoerung');
  });

  test(`Zähler normal und im Störfall (${breite})`, async ({ page }, info) => {
    test.skip(info.project.name !== passendesProjekt, 'je Breite nur die passende Maschine');
    await page.setViewportSize({ width: breite, height: breite < 720 ? 844 : 900 });

    await page.goto('/e2e/geraeteseite-s5.html?art=zaehler');
    await expect(page.getByTestId('geraet-held-stoerung')).toHaveCount(0);
    await expect(page.getByTestId('geraet-speicher')).toHaveCount(0);
    await ruhig(page);
    await schiesse(page, breite, 'zaehler-normal');

    await page.goto('/e2e/geraeteseite-s5.html?art=zaehler&stoerung=1');
    const stoerung = page.getByTestId('geraet-held-stoerung');
    await expect(stoerung).toBeVisible();
    await expect(stoerung.getByText('Was Sie prüfen können')).toBeVisible();
    await expect(stoerung.getByRole('button', { name: 'Verbindung prüfen' })).toBeVisible();
    await ruhig(page);
    await schiesse(page, breite, 'zaehler-stoerung');
  });
}

// Die Bearbeitung der Speicher-Angaben (Review 1 Punkt 1e) - nur bei 1440 (Desktop reicht als Beleg,
// die Mechanik ist breitenunabhängig: ein direkt wirkender Schalter bzw. eine Segmentgruppe).
test('Speicher-Baustein: „So nutzt VoltPilot ihn" und „Aus dem Netz laden" wirken direkt, „Größe" öffnet das Blatt', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'eine Maschine genügt für die Bearbeitung');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/e2e/geraeteseite-s5.html?art=hybrid');
  const speicher = page.getByTestId('geraet-speicher');
  await expect(speicher).toBeVisible();

  // „So nutzt VoltPilot ihn": eine andere Stufe wählen, die Folge mit „Rückgängig" erscheint.
  await speicher.getByRole('radio', { name: 'Schonend' }).click();
  await expect(speicher.getByText('Der Speicher arbeitet nur, wenn es sich deutlich lohnt')).toBeVisible();
  await expect(speicher.getByRole('button', { name: 'Rückgängig' })).toBeVisible();
  await ruhig(page);
  await schiesse(page, 1440, 'speicher-umgang-folge');

  // „Aus dem Netz laden": der Schalter ist ein <input type="checkbox"> im `Switch`-Design, optisch
  // hinter dem Pill-Knopf versteckt (0×0, opacity 0, per <label> verknüpft) - ein Tipp auf das
  // umgebende, sichtbare <label> löst denselben Wechsel aus wie an der echten Fläche.
  await speicher.locator('label', { has: page.getByRole('checkbox') }).click();
  await expect(speicher.getByText(/Ab dem nächsten Fahrplan/)).toBeVisible();
  await ruhig(page);
  await schiesse(page, 1440, 'speicher-netzladen-folge');

  // „Größe" öffnet das Blatt (BatteryControlSection/BatteryEditForm).
  await speicher.getByRole('button', { name: /^Größe/ }).click();
  const blatt = page.getByRole('dialog', { name: 'Speicher' });
  await expect(blatt).toBeVisible();
  await expect(blatt.getByText('Kapazität')).toBeVisible();
  await expect(blatt).toHaveCSS('opacity', '1');
  await ruhig(page);
  await schiesse(page, 1440, 'speicher-groesse-blatt');
});

// Befund B14, hier erneut möglich geworden: Scheibe S5 zog „Umgang mit dem Speicher" und
// „Netzladen" von den Einstellungen (wo B14 ursprünglich behoben wurde, privatkunden-pannen.spec.ts)
// auf diese Karte um - mit zwei eigenen `<Recht>`-Stellen, erneut ohne Rücksicht aufeinander. Fehlen
// derselben Person beide Rechte dieser Karte, nennt jetzt EIN Satz oben den Kundenadministrator,
// beide Zeilen darunter nur noch den kurzen Grund (GeraetSpeicherKarte.tsx, `beideGesperrt`).
test('Speicher-Baustein nennt den Kundenadministrator nicht zweimal, wenn beide Rechte fehlen (B14)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'eine Maschine genügt für den Rechte-Text');
  await page.setViewportSize({ width: 1440, height: 900 });
  // Bearbeiter an ST-2 (Werk Lindach, nicht dieser Bühne eigener Standort): ohne
  // `anlage.verwalten` (nur Kundenadministrator/VoltPilot) und ohne `geraet.einrichten` an einem
  // fremden Standort - beide Zeilen dieser Karte sind damit gesperrt.
  await page.goto('/e2e/geraeteseite-s5.html?art=hybrid&person=PH');
  const speicher = page.getByTestId('geraet-speicher');
  await expect(speicher).toBeVisible();
  await expect(speicher.getByText('Dafür fehlt Ihnen das Recht. Ihr Kundenadministrator: Jonas Wendlinger.')).toBeVisible();
  expect(await speicher.getByText('Dafür fehlt Ihnen das Recht.', { exact: true }).count(),
    'beide gesperrten Zeilen nennen nur den kurzen Grund').toBe(2);
  const treffer = (await speicher.innerText()).split('Ihr Kundenadministrator: Jonas Wendlinger.').length - 1;
  expect(treffer, 'der Satz mit dem Kundenadministrator steht höchstens einmal auf der Karte').toBe(1);
});
