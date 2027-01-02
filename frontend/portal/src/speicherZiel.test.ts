/**
 * Intent (VOE-591, Karte konzept-speicher-ladestand): Ladestand 15-95 % in 5er-Schritten bis zu einer Uhrzeit
 * 30 Minuten bis 24 Stunden voraus; ist es nicht erreichbar, nennt das Portal vorher Zahl und Grund.
 */
import { describe, expect, it } from 'vitest';
import type { SteuerungVorschau, ZielVorschau } from './api';
import {
  laufendesZiel,
  zielFolge,
  zielSatz,
  zielSocSchritt,
  zielSocStandard,
  zielZeitGrenzen,
  zielZeitSchritt,
  zielZeitStandard,
} from './speicherZiel';

const um = (h: number, m = 0, tag = 15) => new Date(2026, 11, tag, h, m).getTime();
const JETZT = um(10, 2);

const vorschau = (z: Partial<ZielVorschau>, deltaEur: number | null): SteuerungVorschau => ({
  deltaEur, basisEur: null, varianteEur: null, horizonSlots: 96, naeherung: true, grund: null,
  speicherZiel: { reachableSocPct: 80, limitedBy: null, chargeFrom: null, chargeTo: null, slots: [], ...z },
});

describe('Auswahl', () => {
  it('bleibt im Band und geht in 5er-Schritten', () => {
    const band = { minSocPct: 20, maxSocPct: 90 };
    expect(zielSocStandard(band)).toBe(80);
    expect(zielSocSchritt(90, 1, band)).toBe(90);
    expect(zielSocSchritt(20, -1, band)).toBe(20);
    expect(zielSocSchritt(80, -1, band)).toBe(75);
    expect(zielSocStandard({ minSocPct: 20, maxSocPct: 70 })).toBe(70);
  });

  it('wählt Uhrzeiten im halben Stundenraster zwischen 30 Minuten und 24 Stunden voraus', () => {
    expect(zielZeitGrenzen(JETZT)).toEqual({ min: um(11), max: um(10, 0, 16) });
    expect(zielZeitSchritt(um(11), -1, JETZT)).toBe(um(11));
    expect(zielZeitSchritt(um(10, 0, 16), 1, JETZT)).toBe(um(10, 0, 16));
  });

  it('schlägt 17:00 vor, abends den nächsten Tag nur innerhalb von 24 Stunden', () => {
    expect(zielZeitStandard(JETZT)).toBe(um(17));
    expect(zielZeitStandard(um(18))).toBe(um(17, 0, 16));
    expect(zielZeitStandard(um(16))).toBe(um(22));
  });
});

describe('Folge vor dem Absenden', () => {
  it('nennt Ladezeit und Aufpreis, wenn das Ziel erreichbar ist', () => {
    const f = zielFolge(
      vorschau({ chargeFrom: new Date(um(11, 45)).toISOString(), chargeTo: new Date(um(13)).toISOString() }, -0.21),
      80, um(17), JETZT,
    );
    expect(f).toEqual({
      hinweis: null,
      satz: 'Um 17:00 hat der Speicher 80\u00a0%. Er lädt zur günstigsten Zeit, heute 11:45 bis 13:00. '
        + 'Das kostet rund 0,21\u00a0€ mehr als Smart. Danach wieder Smart. Schutzgrenzen gelten weiter.',
      knopf: 'Bis 17:00 auf 80\u00a0% laden',
    });
  });

  it('nennt vorher die erreichbare Zahl mit Grund', () => {
    const f = zielFolge(vorschau({ reachableSocPct: 50.4, limitedBy: 'nur_sonnenstrom' }, -0.04), 80, um(17), JETZT);
    expect(f?.hinweis).toBe('Bis 17:00 sind etwa 50\u00a0% möglich. '
      + 'Ihr Speicher lädt nur mit Sonnenstrom, und bis dahin reicht die Sonne nicht.');
    expect(f?.knopf).toBe('So weit wie möglich laden');
    expect(f?.satz).toContain('Das Haus nimmt so lange Netzstrom.');
  });

  it('spricht bei einem Ziel unter dem Stand von jetzt vom Mindeststand, nicht vom Laden', () => {
    const f = zielFolge(vorschau({ reachableSocPct: 60 }, 0), 60, um(17), JETZT, 72);
    expect(f?.satz).toContain('Um 17:00 hat der Speicher mindestens 60\u00a0%.');
    expect(f?.knopf).toBe('Bis 17:00 mindestens 60\u00a0% halten');
  });

  it('nennt auch unter 2 Cent die Kosten: der Server schickt dann beide Rechnungen ohne Differenz', () => {
    const f = zielFolge({ ...vorschau({}, null), basisEur: 1.2, varianteEur: 1.19 }, 80, um(17), JETZT, 40);
    expect(f?.satz).toContain('Das kostet etwa so viel wie Smart.');
  });

  it('verspricht hinter den bekannten Preisen keine Ladezeit und keinen Betrag', () => {
    const slots = [{ time: new Date(um(23, 45)).toISOString(), batteryKw: 0, socPct: 40, priceEurMwh: 90, pvKw: 0 }];
    const f = zielFolge(
      vorschau({ slots, chargeFrom: new Date(um(12)).toISOString(), chargeTo: new Date(um(13)).toISOString() }, -0.3),
      80, um(7, 0, 16), um(10, 2), 37,
    );
    expect(f?.satz).toBe('Um morgen 07:00 hat der Speicher 80\u00a0%. Ladezeit und Kosten folgen mit den Preisen für morgen. '
      + 'Danach wieder Smart. Schutzgrenzen gelten weiter.');
  });

  it('kündigt keine Ladezeit an, wenn die Sonne von heute das Ziel schon erreicht', () => {
    const slots = [{ time: new Date(um(23, 45)).toISOString(), batteryKw: 0, socPct: 80, priceEurMwh: 90, pvKw: 0 }];
    const f = zielFolge(vorschau({ slots }, -0.3), 80, um(7, 0, 16), JETZT, 37);
    expect(f?.satz).toBe('Um morgen 07:00 hat der Speicher 80\u00a0%. Extra laden muss er dafür nicht. '
      + 'Die Kosten folgen mit den Preisen für morgen. Danach wieder Smart. Schutzgrenzen gelten weiter.');
  });

  it('sagt bei „nur Sonnenstrom“ statt einer Ladezeit, dass die Sonne von morgen noch fehlt', () => {
    const slots = [{ time: new Date(um(23, 45)).toISOString(), batteryKw: 0, socPct: 55, priceEurMwh: 90, pvKw: 0 }];
    const f = zielFolge(vorschau({ slots, reachableSocPct: 55, limitedBy: 'nur_sonnenstrom' }, null),
      80, um(12, 0, 16), JETZT, 37);
    expect(f?.hinweis).toContain('die Sonne von morgen ist noch nicht mitgerechnet');
    expect(f?.satz).not.toContain('Ladezeit');
    expect(f?.satz).toContain('Die Kosten folgen mit den Preisen für morgen.');
  });

  it('erfindet keine Zahl ohne Vorschau', () => {
    expect(zielFolge(vorschau({ reachableSocPct: null }, null), 80, um(17), JETZT)).toBeNull();
  });
});

describe('Laufendes Ziel', () => {
  it('nennt bei „nur Sonnenstrom“ hinter dem Planende die fehlende Sonne von morgen statt einer Ladezeit', () => {
    const l = laufendesZiel([{
      kind: 'speicher_ziel', entityId: 'b', targetValueKw: null, endsAt: new Date(um(12, 0, 16)).toISOString(),
      createdBy: null, createdAt: new Date(um(10)).toISOString(),
      ziel: { socPct: 80, erreichbarSocPct: 55, begrenztDurch: 'nur_sonnenstrom' as const, ladezeitFolgt: true },
    }], JETZT)!;
    expect(l.nurSonne).toBe(true);
    expect(zielSatz(l, JETZT)).toContain('die Sonne von morgen ist noch nicht mitgerechnet');
    expect(zielSatz(l, JETZT)).not.toContain('Ladezeit');
  });

  const eingriff = (erreichbarSocPct: number | null, begrenztDurch: 'grenze_14a' | null = null) => ({
    kind: 'speicher_ziel', entityId: 'b', targetValueKw: null, endsAt: new Date(um(17)).toISOString(),
    createdBy: null, createdAt: new Date(um(10)).toISOString(), ziel: { socPct: 80, erreichbarSocPct, begrenztDurch },
  });

  it('sagt „wird geplant“, „im Plan“ oder die neue Zahl mit Grund', () => {
    expect(zielSatz(laufendesZiel([eingriff(null)], JETZT)!, JETZT)).toBe('Ihr Ziel: 80\u00a0% bis 17:00, wird geplant.');
    expect(zielSatz(laufendesZiel([eingriff(80)], JETZT)!, JETZT)).toBe('Ihr Ziel: 80\u00a0% bis 17:00, im Plan.');
    expect(zielSatz(laufendesZiel([eingriff(65, 'grenze_14a')], JETZT)!, JETZT))
      .toBe('Ihr Ziel: 80\u00a0% bis 17:00, erreichbar sind etwa 65\u00a0%. §\u00a014a begrenzt den Bezug aus dem Netz.');
  });

  it('endet mit der Uhrzeit', () => {
    expect(laufendesZiel([eingriff(80)], um(17))).toBeNull();
  });
});
