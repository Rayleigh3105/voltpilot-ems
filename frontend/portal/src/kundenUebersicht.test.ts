import { describe, expect, it } from 'vitest';
import { ENGELHARDT, HAUS, lageBeispiel, type LagenFall } from './test/lagenFixtures';
import type { History, HistoryBucket, OverviewSite } from './api';
import { anlagenKarten, jetztBlock, standText, statusZeile, tagesKurve, ueberAnlagen, uebersichtBloecke, type OffeneMeldung } from './kundenUebersicht';
import type { Overview } from './api';
import { ausstattungFaehigkeiten, type AusstattungArtId } from './ausstattung';

function eimer(start: Date, pv: number, load: number): HistoryBucket {
  return {
    start: start.toISOString(),
    pvKwh: pv,
    loadKwh: load,
    gridImportKwh: 0,
    gridExportKwh: 0,
    batteryChargeKwh: 0,
    batteryDischargeKwh: 0,
    socMinPct: null,
    socMaxPct: null,
    socLastPct: null,
    priceEurMwh: null,
    costEur: null,
  };
}

function hist(buckets: HistoryBucket[]): History {
  return {
    range: 'day',
    from: '',
    to: '',
    bucketMinutes: 15,
    buckets,
    totals: {} as History['totals'],
    protocol: [],
    plan: [],
  };
}

describe('tagesKurve', () => {
  const t = (h: number, m = 0) => new Date(2026, 8, 10, h, m);

  it('summiert je Viertelstunde in kW — und lässt eine Lücke, wo eine Anlage fehlt', () => {
    const k = tagesKurve(
      [
        { siteId: 'a', name: 'A', history: hist([eimer(t(10), 1, 0.5), eimer(t(10, 15), 1, 0.5)]) },
        { siteId: 'b', name: 'B', history: hist([eimer(t(10), 0.5, 0.25)]) },
        { siteId: 'c', name: 'C', history: hist([]) },
      ],
      t(10, 20),
    )!;
    expect(k.pv[40]).toBe(6);
    expect(k.load[40]).toBe(3);
    // 'c' hat am ganzen Tag nichts: sie fehlt, statt Lücken zu machen.
    expect(k.fehlt).toEqual(['In der Kurve fehlt C: heute keine Messwerte für Erzeugung und Verbrauch.']);
    // 10:15 fehlt bei B → keine Teilsumme, eine Lücke.
    expect(k.pv[41]).toBeNull();
    expect(k.jetzt).toBe(41);
    expect(k.max).toBe(6);
  });

  // Ziel „Übersicht rechnet Anlagen mit nur einem Netz-Zähler richtig mit“: so liefert die Historie eine Anlage, an der
  // nur der Zähler am Netz misst.
  const nurZaehler = (start: Date): HistoryBucket => ({
    ...eimer(start, 0, 0), pvKwh: null, loadKwh: null, gridExportKwh: 1187.5,
  });

  it('eine Anlage ohne Erzeugung und Verbrauch nimmt den anderen die Kurve nicht', () => {
    const k = tagesKurve(
      [
        { siteId: 'a', name: 'Haus', history: hist([eimer(t(10), 1, 0.5)]) },
        { siteId: 'w', name: 'Windpark', history: hist([nurZaehler(t(10))]) },
      ],
      t(10, 20),
    )!;
    expect(k.pv[40]).toBe(4);
    expect(k.load[40]).toBe(2);
    expect(k.max).toBe(4);
    expect(k.fehlt).toEqual(['In der Kurve fehlt Windpark: heute keine Messwerte für Erzeugung und Verbrauch.']);
  });

  it('nennt jede fehlende Anlage mit ihrem Grund, eine ohne Gerät nicht', () => {
    const k = tagesKurve(
      [
        { siteId: 'a', name: 'Haus', history: hist([eimer(t(10), 1, 0.5)]) },
        { siteId: 'w', name: 'Windpark', history: hist([nurZaehler(t(10))]) },
        { siteId: 'b', name: 'Biogas', history: hist([nurZaehler(t(10))]) },
        { siteId: 'f', name: 'Halle', history: null, fehler: true },
        { siteId: 'n', name: 'Neubau', history: hist([]) },
        // Nur der Verbrauch: zählt im Verbrauch mit; wer erzeugt, fehlt in der Erzeugung, ein Bezieher nicht.
        { siteId: 's', name: 'Scheune', history: hist([{ ...eimer(t(10), 0, 2), pvKwh: null }]) },
        { siteId: 'l', name: 'Lager', history: hist([{ ...eimer(t(10), 0, 1), pvKwh: null }]) },
      ],
      t(10, 20),
      new Set(['n']),
      new Map([['s', { arten: ['solar'] as AusstattungArtId[], quelle: 'angabe' as const, faehigkeiten: ausstattungFaehigkeiten(['solar']) }]]),
    )!;
    expect([k.pv[40], k.load[40]]).toEqual([4, 14]);
    expect(k.fehlt).toEqual([
      'In der Kurve fehlen Biogas und Windpark: heute keine Messwerte für Erzeugung und Verbrauch.',
      'In der Kurve fehlt Halle: Werte konnten nicht geladen werden.',
      'In der Erzeugung fehlt Scheune: heute keine Messwerte.',
    ]);
  });

  it('ohne Werte gibt es keine Kurve', () => {
    expect(tagesKurve([{ siteId: 'a', name: 'A', history: hist([]) }], t(12))).toBeNull();
  });
});

describe('uebersichtBloecke', () => {
  const canonical = ['flotten-status', 'erloese', 'speicher', 'pv-jetzt', 'anlagen'];
  it('folgt der Standard-Reihenfolge, auch wenn ein Baustein des Blocks nicht verfügbar ist', () => {
    expect(uebersichtBloecke(['flotten-status', 'speicher', 'pv-jetzt', 'anlagen'], ['flotten-status', 'speicher', 'pv-jetzt', 'anlagen'], canonical)).toEqual(['heute', 'jetzt', 'anlagen']);
  });
  it('blendet einen Block aus, dessen verfügbare Bausteine alle ausgeblendet sind', () => {
    expect(uebersichtBloecke(['erloese', 'anlagen'], ['erloese', 'pv-jetzt', 'anlagen'], canonical)).toEqual(['heute', 'anlagen']);
  });
  it('übernimmt eine umgestellte Reihenfolge', () => {
    expect(uebersichtBloecke(['anlagen', 'pv-jetzt', 'erloese'], ['erloese', 'pv-jetzt', 'anlagen'], canonical)).toEqual(['anlagen', 'jetzt', 'heute']);
  });
});

describe('Statuszeile und Wörter', () => {
  const site = (over: Partial<OverviewSite>): OverviewSite =>
    ({ id: 'x', name: 'X', deviceCount: 1, onlineCount: 1, waitingCount: 0, lastSeenAt: null, live: null, ...over }) as OverviewSite;
  const now = new Date('2026-09-10T10:00:00Z');

  it('grün mit der Zahl der Anlagen', () => {
    expect(statusZeile([site({}), site({ id: 'y' })], now)).toEqual({ ton: 'ok', text: 'Alles in Ordnung · 2 Anlagen', zielId: null });
  });

  it('nennt die Anlage, die Aufmerksamkeit braucht, und verlinkt sie', () => {
    const z = statusZeile(
      [site({}), site({ id: 'w', name: 'Werkstatt', onlineCount: 0, lastSeenAt: '2026-09-10T09:15:00Z' })],
      now,
    );
    expect(z.ton).toBe('warn');
    expect(z.text).toMatch(/^Werkstatt meldet sich .*nicht$/);
    expect(z.zielId).toBe('w');
  });

  describe('eine Aussage mit der Glocke (Kunden-Alarmierung P4, B9)', () => {
    const offen = (over: Partial<OffeneMeldung>): OffeneMeldung => ({
      id: 'm1',
      anlageId: 'w',
      schwere: 'warnung',
      wertart: 'box.erreichbar',
      titel: 'Werkstatt: Box meldet sich nicht',
      ausgeloestAm: '2026-09-10T09:30:00Z',
      ...over,
    });
    const stumm = site({ id: 'w', name: 'Werkstatt', onlineCount: 0, lastSeenAt: '2026-09-10T09:15:00Z' });

    it('führt zur Meldung der Anlage, die sich nicht meldet', () => {
      const z = statusZeile([site({}), stumm], now, [offen({})]);
      expect(z.text).toMatch(/^Werkstatt meldet sich .*nicht$/);
      expect(z.meldungId).toBe('m1');
      expect(z.zielId).toBe('w');
    });

    it('sagt „noch ohne Meldung“, solange die Glocke nichts zeigt', () => {
      const z = statusZeile([site({}), stumm], now, []);
      expect(z.text).toMatch(/^Werkstatt meldet sich .*nicht · noch ohne Meldung$/);
      expect(z.meldungId).toBeUndefined();
    });

    it('nennt ohne Verbindungsproblem die wichtigste offene Meldung statt „Alles in Ordnung“', () => {
      const z = statusZeile([site({}), site({ id: 'y' })], now, [
        offen({ id: 'w1', anlageId: 'x', wertart: 'anlage.netz.leistung', titel: 'X: Netzbezug hoch' }),
        offen({ id: 'd1', anlageId: 'y', schwere: 'dringend', wertart: 'anlage.netz.lastspitze_laufend', titel: 'Y: Lastspitze droht', ausgeloestAm: '2026-09-10T08:00:00Z' }),
        offen({ id: 'h1', anlageId: 'y', schwere: 'hinweis', wertart: 'anlage.preis.jetzt', titel: 'Strom gerade günstig' }),
      ]);
      expect(z).toEqual({ ton: 'warn', text: 'Y: Lastspitze droht · 1 weitere Meldung', zielId: 'y', meldungId: 'd1' });
    });

    it('Hinweise sind leise: sie machen aus „Alles in Ordnung“ nichts anderes', () => {
      const z = statusZeile([site({})], now, [offen({ schwere: 'hinweis', anlageId: 'x' })]);
      expect(z.text).toBe('Alles in Ordnung · 1 Anlage');
    });

    it('zählt eine Anlage nicht doppelt, die schon eine Meldung hat', () => {
      const zweite = site({ id: 'v', name: 'Villa', onlineCount: 0, lastSeenAt: '2026-09-10T09:00:00Z' });
      const z = statusZeile([stumm, zweite], now, [offen({}), offen({ id: 'm2', anlageId: 'v' })]);
      expect(z.text).toMatch(/· 1 weitere Meldung$/);
    });
  });

  it('spricht über „beide", „alle" oder „x von y" Anlagen', () => {
    expect(ueberAnlagen(2, 2)).toBe('beide Anlagen');
    expect(ueberAnlagen(3, 3)).toBe('alle 3 Anlagen');
    expect(ueberAnlagen(2, 3)).toBe('2 von 3 Anlagen');
    expect(standText('2026-09-10T09:59:40Z', now)).toBe('Stand: gerade eben');
    expect(standText('2026-09-10T09:55:00Z', now)).toBe('Stand: vor 5 Min.');
  });
});

describe('anlagenKarten - die erste Zahl folgt der Ausstattung (Konzept Anlagenarten P4)', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const live = { ts: '2026-12-08T11:59:30Z', pvKw: 0, loadKw: 3.4, gridKw: -212.5, socPct: null };
  const anlage = (id: string, name: string): OverviewSite =>
    ({ id, name, deviceCount: 1, onlineCount: 1, waitingCount: 0, lastSeenAt: live.ts, live, devices: [] }) as unknown as OverviewSite;
  const overview = { sites: [anlage('a', 'Biogas Engelhardt'), anlage('b', 'Haus Pilsting'), anlage('c', 'Wohnung')] } as unknown as Overview;
  const stand = (arten: AusstattungArtId[]) => ({ arten, quelle: 'angabe' as const, faehigkeiten: ausstattungFaehigkeiten(arten) });
  const erste = (ausstattungen?: Map<string, ReturnType<typeof stand>>) =>
    Object.fromEntries(anlagenKarten({ overview, aggregat: null, historien: null, now, ausstattungen }).map((k) => [k.name, k.zahlen[0]]));

  it('Engelhardt: Einspeisung statt „Sonne 0 kW“; PV-Haushalt: Sonne; ohne PV: Verbrauch', () => {
    const z = erste(new Map([
      ['a', stand(['bhkw'])],
      ['b', stand(['solar', 'batteriespeicher'])],
      ['c', stand(['wallbox', 'waermepumpe'])],
    ]));
    expect(z['Biogas Engelhardt']).toEqual({ name: 'Einspeisung', wert: '212,5\u00a0kW' });
    expect(z['Haus Pilsting']).toEqual({ name: 'Sonne', wert: '0,0\u00a0kW' });
    expect(z['Wohnung']).toEqual({ name: 'Verbrauch', wert: '3,4\u00a0kW' });
  });
  it('ohne Ausstattung (Bestand, nicht geladen) bleibt jede Karte bei „Sonne“', () => {
    for (const z of Object.values(erste())) expect(z.name).toBe('Sonne');
  });
});

// Ziel „Portal nennt Wind, Biogas und Solarpark richtig“.
describe('anlagenKarten und jetztBlock - jede Erzeugungsart beim Namen', () => {
  const now = new Date('2026-09-10T10:00:00Z');
  const anlage = (id: string, pvKw: number): OverviewSite =>
    ({
      id, name: id, deviceCount: 1, onlineCount: 1, waitingCount: 0, lastSeenAt: now.toISOString(), devices: [],
      live: { ts: now.toISOString(), pvKw, loadKw: 0, gridKw: -pvKw, socPct: null },
    }) as unknown as OverviewSite;
  const stand = (arten: AusstattungArtId[]) => ({ arten, quelle: 'angabe' as const, faehigkeiten: ausstattungFaehigkeiten(arten) });
  const sites = [anlage('Windpark', 4947), anlage('Biogas', 98), anlage('Solarpark', 752)];
  const ausstattungen = new Map([['Windpark', stand(['wind'])], ['Biogas', stand(['bhkw'])], ['Solarpark', stand(['solar'])]]);
  const overview = { sites } as unknown as Overview;

  it('die Liste sagt je Anlage, welcher Strom ins Netz geht', () => {
    const karten = anlagenKarten({ overview, aggregat: null, historien: null, now, ausstattungen });
    expect(Object.fromEntries(karten.map((k) => [k.name, k.satz]))).toEqual({
      Windpark: 'Speist Windstrom ins Netz',
      Biogas: 'Speist Strom ins Netz',
      Solarpark: 'Speist Sonnenstrom ins Netz',
    });
  });

  it('die Summe über mehrere Arten heißt „Erzeugung“, über Solar allein weiter „Sonne“', () => {
    expect(jetztBlock(overview, now, ausstattungen)?.werte[0].name).toBe('Erzeugung');
    expect(jetztBlock({ sites: [sites[2]] } as unknown as Overview, now, ausstattungen)?.werte[0].name).toBe('Sonne');
  });
});

describe('die Lage der Anlagen in der Übersicht (vp-live-trotz-nachlieferung)', () => {
  const now = new Date(HAUS.jetzt);
  const anlage = (id: string, fall: LagenFall, online = 1): OverviewSite =>
    ({
      id, name: id, deviceCount: 1, onlineCount: online, waitingCount: 0, lastSeenAt: HAUS.standBis,
      live: { ts: HAUS.standBis, pvKw: 1, loadKw: 1, gridKw: 0, socPct: null }, lage: lageBeispiel(HAUS, fall),
    }) as unknown as OverviewSite;
  const nbsp = (t: string | undefined) => t?.replace(/\u00a0/g, ' ');

  it('nachliefern ist keine Störung: die Statuszeile bleibt grün, die Zeile sagt, was passiert', () => {
    const sites = [anlage('Haus', 'holt_auf')];
    expect(statusZeile(sites, now).ton).toBe('ok');
    expect(nbsp(anlagenKarten({ overview: { sites } as never, now } as never)[0]?.satz)).toBe('Liefert Werte nach · bis 09:15 Uhr');
  });

  it('während einer Störung bei VoltPilot meldet sich keine Anlage „nicht“', () => {
    const z = statusZeile([anlage('A', 'stoerung_voltpilot', 0), anlage('B', 'stoerung_voltpilot', 0)], now);
    expect(z).toEqual({ ton: 'warn', text: 'Störung bei VoltPilot: Ihre Werte kommen gerade verspätet an', zielId: null });
  });

  it('fehlende Werte sind ein Befund mit dem Namen der Anlage', () => {
    expect(nbsp(statusZeile([anlage('A', 'aktuell'), anlage('B', 'werte_fehlen')], now).text)).toBe('B: Werte fehlen seit 09:15 Uhr');
  });

  it('Engelhardt am 12.12.2026: auch in der Liste steht der Stand der Werte', () => {
    const s = { ...anlage('Engelhardt', 'holt_auf'), lage: lageBeispiel(ENGELHARDT, 'holt_auf') } as OverviewSite;
    const karten = anlagenKarten({ overview: { sites: [s] } as never, now: new Date(ENGELHARDT.jetzt) } as never);
    expect(nbsp(karten[0]?.satz)).toBe('Liefert Werte nach · bis 06:24 Uhr');
  });
});

// Ziel „Übersicht zeichnet die Einspeisung bei nur einem Netz-Zähler“. Die Reihen sind Viertelstunden (kWh) in der
// Form, die die Historie für eine Anlage mit nur einem Zähler liefert: keine Erzeugung, keine Last, nur das Netz.
describe('anlagenKarten - ohne Messwert der Erzeugung zeigt die Kurve die Einspeisung', () => {
  const now = new Date(2026, 8, 10, 12, 0);
  const um = (viertel: number) => new Date(2026, 8, 10, 10, viertel * 15);
  const zaehlerEimer = (viertel: number, gridExportKwh: number | null): HistoryBucket => ({
    ...eimer(um(viertel), 0, 0),
    pvKwh: null,
    loadKwh: null,
    gridImportKwh: gridExportKwh == null ? null : 0,
    gridExportKwh,
  });
  // Ein böiger Vormittag: die dritte Viertelstunde hat keinen Messwert, die vierte fehlt ganz.
  const WIND = [1012.25, 1187.5, null, undefined, 934.75];
  const windEimer = WIND.flatMap((kwh, i) => (kwh === undefined ? [] : [zaehlerEimer(i, kwh)]));
  const stand = (arten: AusstattungArtId[], abgeleitet: { art: AusstattungArtId; belege: ('asset' | 'messung')[] }[] = []) =>
    ({ arten, quelle: 'angabe' as const, faehigkeiten: ausstattungFaehigkeiten(arten), abgeleitet });
  const karte = (
    buckets: HistoryBucket[],
    ausstattung: ReturnType<typeof stand> | null,
    werte: { livePv?: number | null; pvKwh?: number | null } = {},
  ) => {
    const site = {
      id: 'a', name: 'A', deviceCount: 1, onlineCount: 1, waitingCount: 0, lastSeenAt: now.toISOString(), devices: [],
      live: { ts: now.toISOString(), pvKw: werte.livePv ?? null, loadKw: null, gridKw: -3700, socPct: null },
      energyToday: { pvKwh: werte.pvKwh ?? null, loadKwh: null, gridImportKwh: 0, gridExportKwh: 3134.5 },
    } as unknown as OverviewSite;
    return anlagenKarten({
      overview: { sites: [site] } as unknown as Overview,
      aggregat: null,
      historien: [{ siteId: 'a', name: 'A', history: hist(buckets) }],
      now,
      ausstattungen: ausstattung ? new Map([['a', ausstattung]]) : null,
    })[0];
  };

  it.each([['wind'], ['bhkw'], ['solar']] as const)('%s nur mit Netz-Zähler: kW, Lücken und die Energie des Tages', (art) => {
    const k = karte(windEimer, stand([art]));
    expect(k.kurve!.slice(40, 45)).toEqual([4049, 4750, null, null, 3739]);
    // 1012,25 + 1187,5 + 934,75 = 3134,5, auf ganze kWh
    expect(k.einspeisung).toBe('3.135\u00a0kWh');
  });

  // Ziel „Übersicht rechnet Anlagen mit nur einem Netz-Zähler richtig mit“: die erste Zahl nennt auch am Solarpark
  // die Einspeisung (die Übersicht liefert -3700 kW am Netz).
  it('Solarpark nur mit Netz-Zähler: die erste Zahl ist die Einspeisung, auch bevor die Historie da ist', () => {
    const erwartet = { name: 'Einspeisung', wert: '3.700,0\u00a0kW' };
    expect(karte(windEimer, stand(['solar'])).zahlen[0]).toEqual(erwartet);
    expect(karte([], stand(['solar'])).zahlen[0]).toEqual(erwartet);
  });

  it('wo Solar gemessen wird, heißt die erste Zahl weiter „Sonne“', () => {
    expect(karte(haus, stand(['solar']), { livePv: 6.8 }).zahlen[0].name).toBe('Sonne');
    expect(karte(windEimer, stand(['solar'], [{ art: 'solar', belege: ['messung'] }])).zahlen[0].name).toBe('Sonne');
    expect(karte(windEimer, null).zahlen[0].name).toBe('Sonne');
  });

  it('Flaute: gemessene Null ist eine Linie am Boden und „0 kWh“, keine Lücke', () => {
    const k = karte([zaehlerEimer(0, 0), zaehlerEimer(1, 0)], stand(['wind']));
    expect(k.kurve!.slice(40, 42)).toEqual([0, 0]);
    expect(k.einspeisung).toBe('0\u00a0kWh');
  });

  it('kein Netzwert am ganzen Tag: weder Kurve noch Zahl', () => {
    const k = karte([zaehlerEimer(0, null)], stand(['wind']));
    expect(k.kurve).toBeNull();
    expect(k.einspeisung).toBeNull();
  });

  const haus = [
    { ...eimer(um(0), 1.5, 0.4), gridExportKwh: 0.9 },
    { ...eimer(um(1), 1.75, 0.5), gridExportKwh: 1.1 },
  ];

  it('gemessene Solarleistung: die Kurve bleibt die Erzeugung, keine Einspeisung', () => {
    const k = karte(haus, stand(['solar', 'batteriespeicher']), { livePv: 6.8, pvKwh: 3.25 });
    expect(k.kurve!.slice(40, 42)).toEqual([6, 7]);
    expect(k.einspeisung).toBeNull();
  });

  it.each([
    ['ein Wert der Erzeugung jetzt', windEimer, { livePv: 0 }],
    ['eine Tagessumme der Erzeugung', windEimer, { pvKwh: 12.5 }],
    ['eine Viertelstunde mit Erzeugung', [...windEimer, { ...eimer(um(6), 2, 0), gridExportKwh: 2 }], {}],
  ])('%s genügt: die Karte bleibt bei der Erzeugung', (_, buckets, werte) => {
    expect(karte(buckets, stand(['solar']), werte).einspeisung).toBeNull();
  });

  it('der Wechselrichter misst Solar, schweigt aber den ganzen Tag: die Karte bleibt wie vorher', () => {
    const k = karte(windEimer, stand(['solar'], [{ art: 'solar', belege: ['asset', 'messung'] }]));
    expect(k.einspeisung).toBeNull();
    expect(k.kurve!.every((v) => v == null)).toBe(true);
  });

  it('unbekannte Ausstattung und Anlagen ohne Erzeuger: wie vorher', () => {
    expect(karte(windEimer, null).einspeisung).toBeNull();
    expect(karte(windEimer, stand(['wallbox'])).einspeisung).toBeNull();
  });
});
