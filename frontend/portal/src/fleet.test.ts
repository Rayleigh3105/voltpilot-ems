import { describe, expect, it } from 'vitest';
import type { EarningsSite, OverviewSite, PlantKind } from './api';
import {
  arbitrageLine,
  BATTERY_NO_DEVICE_SHORT,
  BATTERY_NO_DEVICE_WARNING,
  netzladenBadge,
  berlinDay,
  composeFleetSentence,
  fleetDailySaved,
  fleetHeadline,
  fleetKind,
  fleetPvKw,
  notComputableHint,
  parseFeedInCapInput,
  parsePremiumInput,
  marktwertBenchmark,
  premiumDetail,
  premiumIncluded,
  premiumInputText,
  proofLine,
  rangePhrase,
  realizedFinePrint,
  realizedSubline,
  savedOnDay,
  composeSiteSentence,
  siteEarnText,
  sparkAussage,
  siteLiveFresh,
  siteSnapshot,
  sparkDays,
  tarifArtLabel,
  siteTonalitaet,
  fleetTonalitaet,
} from './fleet';

const NOW = new Date('2026-07-06T12:00:00Z');

function site(over: Partial<OverviewSite>): OverviewSite {
  return {
    id: 's1',
    name: 'Berlin',
    plantKind: 'eigenverbrauch',
    netzladenErlaubt: false,
    batteryWithoutDevice: false,
    deviceCount: 1,
    onlineCount: 1,
    waitingCount: 0,
    worstStatus: 'online',
    lastSeenAt: NOW.toISOString(),
    live: { ts: NOW.toISOString(), pvKw: 3.2, loadKw: 1.1, gridKw: -0.9, socPct: 76 },
    plannedSavingsTodayEur: 1.1,
    ...over,
  };
}

describe('fleetKind + wording', () => {
  it('only Direktvermarktung speaks revenue', () => {
    expect(fleetKind(['direktvermarktung', 'direktvermarktung'])).toBe('direktvermarktung');
    expect(fleetHeadline('direktvermarktung')).toBe('Ihr VoltPilot-Mehrerl\u00f6s');
    expect(realizedSubline('direktvermarktung', 'day', NOW, null)).toBe('heute mehr verdient');
  });

  it('only Eigenverbrauch speaks avoided cost', () => {
    expect(fleetKind(['eigenverbrauch'])).toBe('eigenverbrauch');
    expect(fleetHeadline('eigenverbrauch')).toBe('Ihr VoltPilot-Vorteil');
    expect(realizedSubline('eigenverbrauch', 'day', NOW, null)).toBe('heute gespart');
  });

  it('a mixed fleet gets the neutral headline and verb', () => {
    expect(fleetKind(['direktvermarktung', 'eigenverbrauch'])).toBe('gemischt');
    expect(fleetHeadline('gemischt')).toBe('Ihr VoltPilot-Vorteil');
    expect(realizedSubline('gemischt', 'day', NOW, null)).toBe(
      'heute herausgeholt, alle Anlagen zusammen',
    );
  });

  it('an empty list counts as gemischt-neutral', () => {
    expect(fleetKind([])).toBe('gemischt');
  });
});

describe('rangePhrase (hero period wording)', () => {
  it('names the Berlin month and year', () => {
    expect(rangePhrase('day', NOW, null)).toBe('heute');
    expect(rangePhrase('month', NOW, null)).toBe('im Juli');
    expect(rangePhrase('year', NOW, null)).toBe('im Jahr 2026');
  });

  it('dates a Gesamt view at the first covered day', () => {
    expect(rangePhrase('all', NOW, '2026-06-20')).toBe('seit dem 20. Juni 2026');
    expect(rangePhrase('all', NOW, null)).toBe('insgesamt');
  });

  it('composes the subline: "im Juli gespart"', () => {
    expect(realizedSubline('eigenverbrauch', 'month', NOW, null)).toBe('im Juli gespart');
    expect(realizedSubline('direktvermarktung', 'all', NOW, '2026-06-20')).toBe(
      'seit dem 20. Juni 2026 mehr verdient',
    );
  });
});

describe('proofLine (sign-honest two-number framing)', () => {
  it('Direktvermarktung reads revenue: Erl\u00f6s = -actual', () => {
    // actual -474.38 \u20ac cost = 474.38 \u20ac revenue; baseline -436 \u20ac = 436 \u20ac.
    const p = proofLine('direktvermarktung', -436.0, -474.38);
    expect(p.mitLabel).toBe('Erl\u00f6s mit VoltPilot');
    expect(p.ohneLabel).toBe('Ungeregelt w\u00e4ren es');
    expect(p.mitEur).toBeCloseTo(474.38);
    expect(p.ohneEur).toBeCloseTo(436.0);
  });

  it('Eigenverbrauch reads costs as they are', () => {
    const p = proofLine('eigenverbrauch', 150.52, 112.1);
    expect(p.mitLabel).toBe('Stromkosten mit VoltPilot');
    expect(p.ohneLabel).toBe('Ohne Speicher w\u00e4ren es');
    expect(p.mitEur).toBeCloseTo(112.1);
    expect(p.ohneEur).toBeCloseTo(150.52);
  });

  it('flips a net-export Eigenverbrauch period to revenue framing (no negative costs)', () => {
    const p = proofLine('eigenverbrauch', -5.0, -8.0);
    expect(p.mitLabel).toBe('Erl\u00f6s mit VoltPilot');
    expect(p.mitEur).toBeCloseTo(8.0);
    expect(p.ohneEur).toBeCloseTo(5.0);
  });

  it('a mixed fleet with net costs keeps cost framing (Ungeregelt counterfactual)', () => {
    const p = proofLine('gemischt', 100.0, 80.0);
    expect(p.mitLabel).toBe('Stromkosten mit VoltPilot');
    expect(p.ohneLabel).toBe('Ungeregelt w\u00e4ren es');
  });

  it('MIXED signs get per-row verbs and absolute amounts - never a minus sign', () => {
    // Earned 12,89 \u20ac with VoltPilot; would have PAID 12,89 \u20ac without.
    const p = proofLine('eigenverbrauch', 12.89, -12.89);
    expect(p.mitLabel).toBe('Mit VoltPilot verdient');
    expect(p.ohneLabel).toBe('Ohne Speicher h\u00e4tten Sie gezahlt');
    expect(p.mitEur).toBeCloseTo(12.89);
    expect(p.ohneEur).toBeCloseTo(12.89);

    // The reverse mix on a marketed plant reads "Ungeregelt".
    const q = proofLine('direktvermarktung', -5.0, 2.0);
    expect(q.mitLabel).toBe('Mit VoltPilot gezahlt');
    expect(q.ohneLabel).toBe('Ungeregelt h\u00e4tten Sie verdient');
    expect(q.mitEur).toBeCloseTo(2.0);
    expect(q.ohneEur).toBeCloseTo(5.0);
  });
});

describe('realizedFinePrint', () => {
  it('says measured x B\u00f6rsenpreise vs. unregulated plant', () => {
    const t = realizedFinePrint('eigenverbrauch', 'month', null);
    expect(t).toContain('gemessenen Werten');
    expect(t).toContain('B\u00f6rsenstrompreisen');
    expect(t).toContain('ungeregelten Anlage');
    expect(t).not.toContain('Marktpr\u00e4mie');
  });

  it('mentions the Marktpr\u00e4mie for DV and mixed fleets (amount stays out)', () => {
    expect(realizedFinePrint('direktvermarktung', 'month', null)).toContain(
      'zzgl. Marktpr\u00e4mie',
    );
    expect(realizedFinePrint('gemischt', 'month', null)).toContain('zzgl. Marktpr\u00e4mie');
  });

  it('dates a Gesamt view honestly', () => {
    expect(realizedFinePrint('eigenverbrauch', 'all', '2026-06-20')).toContain(
      'seit dem 20. Juni 2026',
    );
  });

  it('a configured premium flips to "inkl." with the negative-price caveat', () => {
    const t = realizedFinePrint('direktvermarktung', 'month', null, true);
    expect(t).toContain('Inkl. Marktprämie');
    expect(t).toContain('entfällt bei negativen Preisen');
    expect(t).not.toContain('zzgl. Marktprämie');
    // Mixed fleets with a premium-configured DV site say it too.
    expect(realizedFinePrint('gemischt', 'month', null, true)).toContain('Inkl. Marktprämie');
    // Eigenverbrauch never mentions the premium, configured or not.
    expect(realizedFinePrint('eigenverbrauch', 'month', null, true)).not.toContain(
      'Marktprämie',
    );
  });

  it('names anzulegender Wert und Monatsmarktwert when the detail is known', () => {
    const t = realizedFinePrint('direktvermarktung', 'month', null, true, false, {
      anzulegenderWertCtKwh: 8.11,
      marketValueSolarCtKwh: 5.92,
      provisional: true,
    });
    expect(t).toContain('Inkl. Marktprämie: anzulegender Wert 8,1 ct');
    expect(t).toContain('Monatsmarktwert Solar 5,9 ct (vorläufig)');
    expect(t).toContain('entfällt bei negativen Preisen');
    // A published (non-provisional) market value drops the label.
    expect(
      realizedFinePrint('direktvermarktung', 'month', null, true, false, {
        anzulegenderWertCtKwh: 8.11,
        marketValueSolarCtKwh: 3.16,
        provisional: false,
      }),
    ).not.toContain('vorläufig');
  });

  it('explains the Netzladen attribution in one sentence when the line is shown', () => {
    const t = realizedFinePrint('direktvermarktung', 'month', null, false, true);
    expect(t).toContain('Netzladen-Anteil');
    expect(t).toContain('Verkaufserlös der aus dem Netz geladenen Energie');
    expect(t).toContain('abzüglich ihrer Einkaufskosten');
    // Without the line the fine print stays silent about Netzladen.
    expect(realizedFinePrint('direktvermarktung', 'month', null)).not.toContain('Netzladen');
    expect(realizedFinePrint('eigenverbrauch', 'month', null, false, true)).toContain(
      'Netzladen-Anteil',
    );
  });
});

describe('arbitrageLine ("davon durch Netzladen verdient")', () => {
  it('renders the calm extra line for a positive attribution', () => {
    expect(arbitrageLine(3.4)).toBe(
      'davon durch Netzladen verdient: +3,40 €',
    );
  });

  it('is silent (null) without an attribution - EEG sites and ranges without grid charging', () => {
    expect(arbitrageLine(null)).toBeNull();
  });

  it('a losing period says so plainly instead of pretending a Verdienst', () => {
    expect(arbitrageLine(-0.8)).toBe(
      'Netzladen hat in diesem Zeitraum 0,80 € gekostet',
    );
  });

  it('never renders a negative zero', () => {
    expect(arbitrageLine(-0.0001)).toBe(
      'davon durch Netzladen verdient: +0,00 €',
    );
  });
});

describe('premiumIncluded (do the numbers contain a Marktprämie?)', () => {
  it('true only when a DV site has an anzulegender Wert configured', () => {
    expect(
      premiumIncluded([{ plantKind: 'direktvermarktung', anzulegenderWertCtKwh: 8.11 }]),
    ).toBe(true);
    expect(
      premiumIncluded([{ plantKind: 'direktvermarktung', anzulegenderWertCtKwh: null }]),
    ).toBe(false);
    // A stale value on an Eigenverbrauch site is inert (backend gates on
    // the plant kind), so the fine print must not claim it is included.
    expect(
      premiumIncluded([{ plantKind: 'eigenverbrauch', anzulegenderWertCtKwh: 8.11 }]),
    ).toBe(false);
    expect(
      premiumIncluded([
        { plantKind: 'eigenverbrauch', anzulegenderWertCtKwh: null },
        { plantKind: 'direktvermarktung', anzulegenderWertCtKwh: 7.5 },
      ]),
    ).toBe(true);
  });
});

describe('premiumDetail (the two numbers behind the site-scoped fine print)', () => {
  it('yields the detail for exactly one DV site with value and benchmark', () => {
    expect(
      premiumDetail([
        {
          plantKind: 'direktvermarktung',
          anzulegenderWertCtKwh: 8.11,
          marketValueSolarCtKwh: 5.92,
          marketValueProvisional: true,
        },
        {
          plantKind: 'eigenverbrauch',
          anzulegenderWertCtKwh: null,
          marketValueSolarCtKwh: null,
          marketValueProvisional: null,
        },
      ]),
    ).toEqual({ anzulegenderWertCtKwh: 8.11, marketValueSolarCtKwh: 5.92, provisional: true });
  });

  it('stays null without a market value or with several DV plants', () => {
    expect(
      premiumDetail([
        {
          plantKind: 'direktvermarktung',
          anzulegenderWertCtKwh: 8.11,
          marketValueSolarCtKwh: null,
          marketValueProvisional: null,
        },
      ]),
    ).toBeNull();
    // Two DV plants = mixed reference rates -> generic wording, no
    // averaged pseudo-number.
    expect(
      premiumDetail([
        {
          plantKind: 'direktvermarktung',
          anzulegenderWertCtKwh: 8.11,
          marketValueSolarCtKwh: 5.0,
          marketValueProvisional: false,
        },
        {
          plantKind: 'direktvermarktung',
          anzulegenderWertCtKwh: 6.5,
          marketValueSolarCtKwh: 5.0,
          marketValueProvisional: false,
        },
      ]),
    ).toBeNull();
  });
});

describe('marktwertBenchmark (erzielter Marktwert vs Monatsmarktwert Solar)', () => {
  it('renders the calm comparison line with German decimals', () => {
    expect(
      marktwertBenchmark({
        plantKind: 'direktvermarktung',
        realizedExportCtKwh: 9.5833,
        marketValueSolarCtKwh: 6.7105,
        marketValueProvisional: false,
      }),
    ).toBe(
      'Sie haben 9,6 ct/kWh für Ihren eingespeisten Strom erzielt − Monatsdurchschnitt Solar: 6,7 ct.',
    );
  });

  it('labels a provisional month and stays silent when not computable', () => {
    expect(
      marktwertBenchmark({
        plantKind: 'direktvermarktung',
        realizedExportCtKwh: 8.2,
        marketValueSolarCtKwh: 5.9,
        marketValueProvisional: true,
      }),
    ).toContain('(vorläufig)');
    expect(
      marktwertBenchmark({
        plantKind: 'eigenverbrauch',
        realizedExportCtKwh: 8.2,
        marketValueSolarCtKwh: 5.9,
        marketValueProvisional: false,
      }),
    ).toBeNull();
    expect(
      marktwertBenchmark({
        plantKind: 'direktvermarktung',
        realizedExportCtKwh: null,
        marketValueSolarCtKwh: 5.9,
        marketValueProvisional: false,
      }),
    ).toBeNull();
  });
});

describe('parsePremiumInput / premiumInputText (anzulegender-Wert form field)', () => {
  it('accepts German comma and dot decimals', () => {
    expect(parsePremiumInput('0,60')).toBe(0.6);
    expect(parsePremiumInput('0.6')).toBe(0.6);
    expect(parsePremiumInput(' 1 ')).toBe(1);
    expect(parsePremiumInput('0')).toBe(0);
  });

  it('empty means not configured (null)', () => {
    expect(parsePremiumInput('')).toBeNull();
    expect(parsePremiumInput('   ')).toBeNull();
  });

  it('rejects garbage and negative values (undefined = form error)', () => {
    expect(parsePremiumInput('abc')).toBeUndefined();
    expect(parsePremiumInput('-0,5')).toBeUndefined();
    expect(parsePremiumInput('1,2,3')).toBeUndefined();
  });

  it('round-trips the stored value back into German form text', () => {
    expect(premiumInputText(0.6)).toBe('0,6');
    expect(premiumInputText(null)).toBe('');
    expect(parsePremiumInput(premiumInputText(1.25))).toBe(1.25);
  });
});

describe('parseFeedInCapInput (maximale Einspeiseleistung form field, FK1)', () => {
  it('accepts German comma and dot decimals', () => {
    expect(parseFeedInCapInput('75')).toBe(75);
    expect(parseFeedInCapInput('75,5')).toBe(75.5);
    expect(parseFeedInCapInput(' 30.25 ')).toBe(30.25);
  });

  it('empty means no cap / keep the stored value (null)', () => {
    expect(parseFeedInCapInput('')).toBeNull();
    expect(parseFeedInCapInput('   ')).toBeNull();
  });

  it('rejects garbage, zero and negative values (undefined = form error)', () => {
    expect(parseFeedInCapInput('abc')).toBeUndefined();
    expect(parseFeedInCapInput('0')).toBeUndefined();
    expect(parseFeedInCapInput('-75')).toBeUndefined();
  });
});

describe('siteEarnText (per-site wording, measured)', () => {
  it('uses the SITE kind and a German amount', () => {
    expect(siteEarnText('eigenverbrauch', 1.1)).toBe(
      'Heute +1,10\u00a0\u20ac gespart durch die Steuerung',
    );
    expect(siteEarnText('direktvermarktung', 0.85)).toBe(
      'Heute +0,85\u00a0\u20ac mehr verdient durch die Steuerung',
    );
  });

  it('is silent (null) without a computable value - never a fake zero', () => {
    expect(siteEarnText('eigenverbrauch', null)).toBeNull();
  });

  it('keeps a negative measured value honest (losses debit VoltPilot), with a real minus (U+2212)', () => {
    expect(siteEarnText('direktvermarktung', -0.2)).toBe(
      'Heute \u22120,20\u00a0\u20ac mehr verdient durch die Steuerung',
    );
  });

  it('mit Bestand steht der laufende Monat vorn, nie die Tageszahl (Bedienkonzept P3, HZ-3 A)', () => {
    expect(siteEarnText('eigenverbrauch', 25.86, 'monat')).toBe(
      'Diesen Monat +25,86\u00a0\u20ac gespart durch die Steuerung',
    );
    expect(siteEarnText('direktvermarktung', -0.29, 'monat')).toBe(
      'Diesen Monat \u22120,29\u00a0\u20ac mehr verdient durch die Steuerung',
    );
  });

  it('never renders a negative zero', () => {
    expect(siteEarnText('eigenverbrauch', -0.0001)).toBe(
      'Heute +0,00\u00a0\u20ac gespart durch die Steuerung',
    );
  });
});

describe('netzladenBadge (grid-charging mode)', () => {
  it('EEG default reads "Nur Solarladen (EEG)" in green', () => {
    expect(netzladenBadge(false)).toEqual({ label: 'Nur Solarladen (EEG)', kind: 'eeg' });
  });

  it('admin-enabled grid charging reads "Netzladen aktiv" in cyan', () => {
    expect(netzladenBadge(true)).toEqual({ label: 'Netzladen aktiv', kind: 'netzladen' });
  });
});

describe('tarifArtLabel (Technik read-only view)', () => {
  it('names the art and its ct/kWh parameter in plain German', () => {
    expect(tarifArtLabel('dynamisch', 18)).toBe('Dynamisch (Börsenpreis + 18,0 ct/kWh Aufschlag)');
    expect(tarifArtLabel('dynamisch', null)).toBe('Dynamisch (nur Börsenpreis)');
    expect(tarifArtLabel('dynamisch', 0)).toBe('Dynamisch (nur Börsenpreis)');
    expect(tarifArtLabel('fest', 32.5)).toBe('Fest: 32,5 ct/kWh');
    expect(tarifArtLabel('fest', null)).toBe('Fest');
    expect(tarifArtLabel('ohne', null)).toBe('Ohne Angabe');
  });
});

describe('battery-without-device warning copy', () => {
  it('names the problem and the fix without internal jargon', () => {
    expect(BATTERY_NO_DEVICE_WARNING).toContain('keinem Gerät zugeordnet');
    expect(BATTERY_NO_DEVICE_WARNING).toContain('Fahrplan kann nicht ausgeführt werden');
    // Customer-facing: no internal vocabulary leaks.
    expect(BATTERY_NO_DEVICE_WARNING).not.toMatch(/optimizer|broker|MQTT|device_id/i);
    expect(BATTERY_NO_DEVICE_SHORT).toBe('Speicher ohne Gerät');
  });

  // Befund B22: „Technik" gibt es als Bereich für Kundinnen nicht mehr - der Satz schickte sie in
  // einen Bereich, den sie nie öffnen können.
  it('schickt nicht mehr in den Bereich "Technik", den es für Kundinnen nicht gibt (B22)', () => {
    expect(BATTERY_NO_DEVICE_WARNING).not.toContain('Technik');
    expect(BATTERY_NO_DEVICE_WARNING).toContain('„Aufbau"');
  });
});

describe('daily saved helpers', () => {
  /**
   * ⚠ **DIE MESSLATTE IST DERSELBE SPEICHER OHNE SMARTE STEUERUNG** (Captain
   * 04.09.2026): die Tages-Reihe wird über `savedSteuerungEur` gelesen.
   * `savedEur` steht daneben als die ADMIN-Zahl, die keine Fläche mehr zeigt —
   * hier bewusst mit einem ANDEREN Betrag, damit ein Rückfall auffiele.
   */
  const tag = (day: string, steuerung: number) => ({
    day,
    savedEur: steuerung + 100,
    savedSteuerungEur: steuerung,
  });

  const earnSite = (
    id: string,
    dailySaved: { day: string; savedEur: number; savedSteuerungEur?: number | null }[],
  ): EarningsSite => ({
    id,
    name: id,
    plantKind: 'eigenverbrauch',
    anzulegenderWertCtKwh: null,
    realizedExportCtKwh: null,
    marketValueSolarCtKwh: null,
    marketValueProvisional: null,
    baselineEur: null,
    actualEur: null,
    savedEur: null,
    arbitrageEur: null,
    pvShiftEur: null,
    coveredSlots: 0,
    firstCoveredDate: null,
    reason: null,
    dailySaved,
    tarifArt: 'ohne',
    tarifParamCtKwh: null,
    einspeiseErloesEur: null,
    eigenverbrauchsWertEur: null,
    gesamtertragEur: null,
    selbstverbrauchKwh: null,
    eingespeistKwh: null,
    batterieBewegtKwh: null,
    series: [],
    monthlyStrip: [],
  });

  it('savedOnDay picks the exact Berlin day, else null', () => {
    const daily = [tag('2026-07-05', 0.4), tag('2026-07-06', 1.2)];
    expect(savedOnDay(daily, '2026-07-06')).toBe(1.2);
    expect(savedOnDay(daily, '2026-07-04')).toBeNull();
  });

  it('liest NIE `savedEur` als Rückfall — ohne Steuerungs-Anteil gibt es nichts', () => {
    const daily = [{ day: '2026-07-06', savedEur: 92.02 }];
    expect(savedOnDay(daily, '2026-07-06')).toBeNull();
  });

  it('berlinDay converts an instant to the Berlin calendar day', () => {
    // 23:30 UTC on July 5 is already July 6 in Berlin (CEST).
    expect(berlinDay(new Date('2026-07-05T23:30:00Z'))).toBe('2026-07-06');
  });

  it('fleetDailySaved merges the sites per day, sorted', () => {
    const merged = fleetDailySaved([
      earnSite('a', [tag('2026-07-06', 1.0), tag('2026-07-05', 0.5)]),
      earnSite('b', [tag('2026-07-06', 0.25)]),
    ]);
    expect(merged).toEqual([
      { day: '2026-07-05', savedEur: 0.5, savedSteuerungEur: 0.5 },
      { day: '2026-07-06', savedEur: 1.25, savedSteuerungEur: 1.25 },
    ]);
  });

  it('lässt einen Tag WEG, an dem eine Anlage keinen Steuerungs-Anteil trägt', () => {
    // Eine Teil-Summe ist keine Messung: der 06.07. fällt ganz heraus, statt
    // 1,00 € statt 1,25 € zu behaupten.
    const merged = fleetDailySaved([
      earnSite('a', [tag('2026-07-06', 1.0), tag('2026-07-05', 0.5)]),
      earnSite('b', [{ day: '2026-07-06', savedEur: 92.02 }]),
    ]);
    expect(merged.map((d) => d.day)).toEqual(['2026-07-05']);
  });
});

describe('sparkDays (fixed 14-day axis)', () => {
  it('pads missing days with null slots, oldest first, ending today (Berlin)', () => {
    const days = sparkDays(
      [
        { day: '2026-07-05', savedEur: 100.4, savedSteuerungEur: 0.4 },
        { day: '2026-07-06', savedEur: 101.2, savedSteuerungEur: 1.2 },
      ],
      NOW,
    );
    expect(days).toHaveLength(14);
    expect(days[0]).toEqual({ day: '2026-06-23', savedEur: null });
    expect(days[12]).toEqual({ day: '2026-07-05', savedEur: 0.4 });
    expect(days[13]).toEqual({ day: '2026-07-06', savedEur: 1.2 });
  });
});

describe('sparkAussage (K1/K8: der Satz zum 14-Tage-Spark)', () => {
  const tage = (over: Record<string, number | null>) =>
    sparkDays(
      Object.entries(over)
        .filter(([, v]) => v != null)
        .map(([day, eur]) => ({
          day,
          savedEur: (eur as number) + 100,
          savedSteuerungEur: eur as number,
        })),
      NOW,
    );

  it('nennt den heutigen Wert MIT Vergleichsanker (K8)', () => {
    const a = sparkAussage(tage({ '2026-07-05': 3.4, '2026-07-06': 3.6 }), NOW);
    expect(a.satz).toBe('Heute +3,60 € — etwa so viel wie gestern (+3,40 €).');
    expect(a.grund).toBeNull();
  });

  it('sagt „mehr" bzw. „weniger", sobald die Bewegung beide Schranken reisst', () => {
    expect(sparkAussage(tage({ '2026-07-05': 1.0, '2026-07-06': 3.6 }), NOW).satz).toContain(
      'mehr als gestern (+1,00 €)',
    );
    expect(sparkAussage(tage({ '2026-07-05': 6.0, '2026-07-06': 1.2 }), NOW).satz).toContain(
      'weniger als gestern (+6,00 €)',
    );
  });

  it('nennt eine winzige Bewegung nicht „mehr" - die absolute Schranke fängt sie', () => {
    // Rein relativ waeren 0,02 -> 0,05 EUR ein „mehr als doppelt so viel".
    expect(sparkAussage(tage({ '2026-07-05': 0.02, '2026-07-06': 0.05 }), NOW).satz).toContain(
      'etwa so viel wie gestern',
    );
  });

  it('BENENNT den Verlusttag, statt ihn nur rot zu färben (K6)', () => {
    const a = sparkAussage(tage({ '2026-07-03': -0.4, '2026-07-05': 3.4, '2026-07-06': 3.6 }), NOW);
    expect(a.satz).toContain('Ein Verlusttag -0,40 €.');
    expect(a.verlustTag).toEqual({
      day: '2026-07-03',
      eur: -0.4,
      label: 'Verlusttag -0,40 €',
    });
    expect(a.verlustTage).toBe(1);
  });

  it('nennt bei mehreren Verlusttagen den schlechtesten', () => {
    const a = sparkAussage(
      tage({ '2026-07-02': -0.4, '2026-07-03': -1.9, '2026-07-06': 3.6 }),
      NOW,
    );
    expect(a.verlustTage).toBe(2);
    expect(a.verlustTag?.eur).toBe(-1.9);
    expect(a.satz).toContain('2 Verlusttage, schlechtester -1,90 €.');
  });

  it('behauptet ohne heutigen Wert KEINEN Satz, sondern nennt den Grund', () => {
    const a = sparkAussage(tage({ '2026-07-05': 3.4 }), NOW);
    expect(a.satz).toBeNull();
    expect(a.grund).toBe('Für heute liegt noch kein Tageswert vor.');
    // Der Verlusttag bleibt trotzdem benennbar - er haengt nicht am Satz.
    expect(sparkAussage(tage({ '2026-07-03': -0.4 }), NOW).verlustTag).not.toBeNull();
  });

  it('lässt den Vergleich weg, wenn es für gestern keinen Wert gibt', () => {
    const a = sparkAussage(tage({ '2026-07-06': 3.6 }), NOW);
    expect(a.satz).toBe('Heute +3,60 €.');
  });

  it('rundet ein „-0,00 €" niemals als Verlust', () => {
    const a = sparkAussage(tage({ '2026-07-05': 1, '2026-07-06': -0.001 }), NOW);
    expect(a.verlustTag).toBeNull();
    expect(a.satz).toContain('Heute +0,00 €');
  });
});

describe('notComputableHint', () => {
  it('explains each reason in plain German', () => {
    expect(notComputableHint('missing_channels')).toContain('Messwerte');
    expect(notComputableHint('no_prices')).toContain('B\u00f6rsenpreise');
    expect(notComputableHint('no_data')).toContain('Messwerte');
  });
});

describe('composeFleetSentence', () => {
  it('is green with PV when everything reports and generates', () => {
    const s = composeFleetSentence(
      [site({}), site({ id: 's2', name: 'München', live: { ts: NOW.toISOString(), pvKw: 9.2, loadKw: 2, gridKw: -7, socPct: 41 } })],
      NOW,
    );
    expect(s.tone).toBe('ok');
    expect(s.text).toBe(
      'Alles läuft. 2 von 2 Geräten online, Ihre Anlagen erzeugen gerade 12,4\u00a0kW Solarstrom.',
    );
  });

  it('drops the PV clause when nothing generates (night)', () => {
    const s = composeFleetSentence(
      [site({ live: { ts: NOW.toISOString(), pvKw: 0, loadKw: 0.4, gridKw: 0.4, socPct: 30 } })],
      NOW,
    );
    expect(s.tone).toBe('ok');
    expect(s.text).toBe('Alles läuft. 1 von 1 Geräten online.');
  });

  it('one silent device turns the sentence amber and names it', () => {
    const s = composeFleetSentence(
      [site({}), site({ id: 's2', name: 'Hamburg', onlineCount: 0, worstStatus: 'stale' })],
      NOW,
    );
    expect(s.tone).toBe('warn');
    expect(s.text).toBe('1 Gerät in Hamburg meldet sich nicht. 1 von 2 Geräten online.');
  });

  it('several silent devices are counted and their sites listed', () => {
    const s = composeFleetSentence(
      [
        site({ deviceCount: 2, onlineCount: 0, worstStatus: 'stale' }),
        site({ id: 's2', name: 'Hamburg', onlineCount: 0, worstStatus: 'stale' }),
      ],
      NOW,
    );
    expect(s.tone).toBe('warn');
    expect(s.text).toBe('3 Geräte melden sich nicht (Berlin und Hamburg). 0 von 3 Geräten online.');
  });

  it('a waiting device gets the calm onboarding wording', () => {
    const s = composeFleetSentence(
      [site({}), site({ id: 's2', name: 'Hamburg', onlineCount: 0, waitingCount: 1, worstStatus: 'waiting' })],
      NOW,
    );
    expect(s.tone).toBe('warn');
    expect(s.text).toBe('1 Gerät in Hamburg wartet auf erste Daten. 1 von 2 Geräten online.');
  });

  it('silent beats waiting in the lead clause', () => {
    const s = composeFleetSentence(
      [
        site({ onlineCount: 0, worstStatus: 'stale' }),
        site({ id: 's2', name: 'Hamburg', onlineCount: 0, waitingCount: 1, worstStatus: 'waiting' }),
      ],
      NOW,
    );
    expect(s.tone).toBe('warn');
    expect(s.text).toContain('meldet sich nicht');
  });

  it('no devices at all is the muted empty tone', () => {
    const s = composeFleetSentence([site({ deviceCount: 0, onlineCount: 0, worstStatus: null, live: null })], NOW);
    expect(s.tone).toBe('off');
    expect(s.text).toBe('Noch keine Geräte verbunden.');
  });
});

describe('fleetPvKw (fresh sites only)', () => {
  it('sums PV over fresh sites and skips stale snapshots', () => {
    const staleTs = new Date(NOW.getTime() - 3 * 60 * 60 * 1000).toISOString();
    const pv = fleetPvKw(
      [
        site({}),
        site({ id: 's2', live: { ts: staleTs, pvKw: 99, loadKw: 1, gridKw: 0, socPct: 50 } }),
      ],
      NOW,
    );
    expect(pv).toBe(3.2);
  });

  it('is null when no fresh site reports PV', () => {
    expect(fleetPvKw([site({ live: null })], NOW)).toBeNull();
  });
});

describe('siteLiveFresh', () => {
  it('needs BOTH an online device and a fresh observation', () => {
    expect(siteLiveFresh(site({}), NOW)).toBe(true);
    // Online device replaying old buffered samples: values are NOT current.
    const oldTs = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
    expect(
      siteLiveFresh(site({ live: { ts: oldTs, pvKw: 1, loadKw: 1, gridKw: 0, socPct: 50 } }), NOW),
    ).toBe(false);
    expect(siteLiveFresh(site({ onlineCount: 0 }), NOW)).toBe(false);
    expect(siteLiveFresh(site({ live: null }), NOW)).toBe(false);
  });
});

describe('siteSnapshot (overview row -> EnergyFlow snapshot)', () => {
  it('derives the battery from the power balance and sanitizes the SoC', () => {
    const snap = siteSnapshot({ ts: NOW.toISOString(), pvKw: 3.2, loadKw: 1.1, gridKw: -0.9, socPct: 76 });
    expect(snap.pvKw).toBe(3.2);
    expect(snap.loadKw).toBe(1.1);
    expect(snap.gridKw).toBe(-0.9);
    // battery = grid - load + pv = -0.9 - 1.1 + 3.2
    expect(snap.battKw).toBeCloseTo(1.2, 10);
    expect(snap.socPct).toBe(76);
    expect(snap.socAt).toBe(NOW.toISOString());
  });

  it('keeps absent channels absent and drops an implausible SoC (never fake zeros)', () => {
    const snap = siteSnapshot({ ts: NOW.toISOString(), pvKw: 3.2, loadKw: null, gridKw: -0.9, socPct: 1270 });
    expect(snap.loadKw).toBeNull();
    expect(snap.battKw).toBeNull();
    expect(snap.socPct).toBeNull();
    expect(snap.socAt).toBeNull();
  });

  it('a missing live row is the all-absent snapshot', () => {
    const snap = siteSnapshot(null);
    expect(snap).toEqual({ pvKw: null, loadKw: null, gridKw: null, battKw: null, socPct: null, socAt: null });
  });
});

describe('composeSiteSentence (single-site Übersicht)', () => {
  it('is green with the live energy sentence when everything reports fresh', () => {
    const s = composeSiteSentence(site({}), NOW);
    expect(s.tone).toBe('ok');
    expect(s.text).toBe(
      'Alles läuft. Ihre Anlage erzeugt gerade 3,2 kW. Die Batterie lädt (76 %). 0,9 kW fließen ins Netz.',
    );
  });

  it('stays green but says values are in transit when online with an old observation (replay)', () => {
    const oldTs = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
    const s = composeSiteSentence(
      site({ live: { ts: oldTs, pvKw: 1, loadKw: 1, gridKw: 0, socPct: 50 } }),
      NOW,
    );
    expect(s.tone).toBe('ok');
    expect(s.text).toBe('Alles läuft. Ihr Gerät ist online - die neuesten Messwerte werden gerade übertragen.');
  });

  it('speaks plural for several online devices without fresh values', () => {
    const s = composeSiteSentence(site({ deviceCount: 3, onlineCount: 3, live: null }), NOW);
    expect(s.text).toBe('Alles läuft. 3 von 3 Geräten online - die neuesten Messwerte werden gerade übertragen.');
  });

  it('one silent device turns the sentence amber with what to check', () => {
    const s = composeSiteSentence(site({ onlineCount: 0, worstStatus: 'stale' }), NOW);
    expect(s.tone).toBe('warn');
    expect(s.text).toBe(
      'Ihr Gerät meldet sich nicht. Bitte prüfen Sie, ob das Gerät mit Strom und Internet verbunden ist.',
    );
  });

  it('counts silent devices among several', () => {
    const one = composeSiteSentence(site({ deviceCount: 3, onlineCount: 2, worstStatus: 'stale' }), NOW);
    expect(one.tone).toBe('warn');
    expect(one.text).toContain('1 von 3 Geräten meldet sich nicht.');
    const two = composeSiteSentence(site({ deviceCount: 3, onlineCount: 1, worstStatus: 'stale' }), NOW);
    expect(two.text).toContain('2 von 3 Geräten melden sich nicht.');
  });

  it('a waiting device gets the calm onboarding wording (silent beats waiting)', () => {
    const s = composeSiteSentence(
      site({ deviceCount: 1, onlineCount: 0, waitingCount: 1, worstStatus: 'waiting', live: null }),
      NOW,
    );
    expect(s.tone).toBe('warn');
    expect(s.text).toBe('Ihr Gerät ist verbunden und wartet auf die ersten Daten.');
    const mixed = composeSiteSentence(
      site({ deviceCount: 2, onlineCount: 0, waitingCount: 1, worstStatus: 'stale' }),
      NOW,
    );
    expect(mixed.text).toContain('meldet sich nicht');
  });

  it('no devices is the muted empty tone', () => {
    const s = composeSiteSentence(site({ deviceCount: 0, onlineCount: 0, worstStatus: null, live: null }), NOW);
    expect(s.tone).toBe('off');
    expect(s.text).toBe('Hier ist noch kein Gerät verbunden.');
  });
});

describe('Tonalität: das Profil führt, plant_kind ist der Rückfall (Stufe 2)', () => {
  it('ohne Profil ist der Ton EXAKT der von vor Stufe 2', () => {
    // Die Migrations-Zusage: eine Bestandsanlage (profil === null bzw. das Feld
    // fehlt ganz, weil ein älteres Backend antwortet) rechnet unverändert.
    expect(siteTonalitaet({ plantKind: 'eigenverbrauch' })).toBe('eigenverbrauch');
    expect(siteTonalitaet({ profil: null, plantKind: 'direktvermarktung' })).toBe(
      'direktvermarktung',
    );
    const kinds: PlantKind[] = ['direktvermarktung', 'eigenverbrauch'];
    expect(fleetTonalitaet(kinds.map((plantKind) => ({ plantKind })))).toBe(fleetKind(kinds));
  });

  it('ein Gewerbe-Profil verdient, ein Privat-Profil spart - unabhängig von der Veräußerungsform', () => {
    // Der behobene Fehler: ein Gewerbebetrieb im Eigenverbrauch las „gespart"
    // wie ein Privathaushalt, weil der Ton an der Veräußerungsform hing.
    expect(siteTonalitaet({ profil: 'gewerbe', plantKind: 'eigenverbrauch' })).toBe(
      'direktvermarktung',
    );
    expect(siteTonalitaet({ profil: 'privat', plantKind: 'direktvermarktung' })).toBe(
      'eigenverbrauch',
    );
  });

  it('ein unbekanntes Wort im Feld ändert nichts (ein neuerer Server)', () => {
    expect(siteTonalitaet({ profil: 'betreiber', plantKind: 'eigenverbrauch' })).toBe(
      'eigenverbrauch',
    );
  });

  it('die Flotte mischt die TÖNE, nicht die rohen Veräußerungsformen', () => {
    // Zwei Eigenverbrauchs-Anlagen, eine davon Gewerbe: die Flotte ist gemischt,
    // obwohl beide `plant_kind` gleich sind.
    expect(
      fleetTonalitaet([
        { profil: 'gewerbe', plantKind: 'eigenverbrauch' },
        { profil: 'privat', plantKind: 'eigenverbrauch' },
      ]),
    ).toBe('gemischt');
    // Und umgekehrt: zwei verschiedene Veräußerungsformen unter EINEM Profil
    // sprechen mit EINER Stimme.
    expect(
      fleetTonalitaet([
        { profil: 'privat', plantKind: 'eigenverbrauch' },
        { profil: 'privat', plantKind: 'direktvermarktung' },
      ]),
    ).toBe('eigenverbrauch');
  });

  it('führt in die bestehende Wortwahl, ohne sie zu ändern', () => {
    const gewerbe = fleetTonalitaet([{ profil: 'gewerbe', plantKind: 'eigenverbrauch' }]);
    expect(fleetHeadline(gewerbe)).toBe('Ihr VoltPilot-Mehrerlös');
    const privat = fleetTonalitaet([{ profil: 'privat', plantKind: 'direktvermarktung' }]);
    expect(fleetHeadline(privat)).toBe('Ihr VoltPilot-Vorteil');
  });
});
