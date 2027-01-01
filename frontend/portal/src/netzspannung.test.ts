/**
 * Absicht aus dem Auftrag: Ampel je Phase an den Grenzen 207/218/242/253 V, eine fehlende Phase heißt „fehlt“ und ist
 * nie 0 V, Werte über 15 Minuten zeigen ihr Alter statt der Ampel, ohne passendes Gerät keine Zeile.
 */
import { describe, expect, it } from 'vitest';
import vektor from '../../../docs/contracts/netzspannung-vectors.json';
import { FRISCH_S, GRENZEN_V, spannungsbild, tageskurve, type Netzspannung, type Spannungsstufe } from './netzspannung';

const JETZT = new Date('2026-06-15T12:40:00+02:00');
const vor = (s: number) => new Date(JETZT.getTime() - s * 1000).toISOString();

function stand(...phasen: [number | null, Spannungsstufe | null, number?][]): Netzspannung {
  return {
    quelle: 'netzzaehler',
    phasen: phasen.map(([volt, stufe, alter = 25], i) => ({
      phase: (['L1', 'L2', 'L3'] as const)[i], volt, stufe, zeit: volt == null ? null : vor(alter),
    })),
    tag: [],
  };
}

describe('Netzspannung', () => {
  it('hält die Grenzen und die Frist des Vektors', () => {
    const g = vektor.grenzen_v;
    expect(GRENZEN_V).toEqual([g.sehr_niedrig_unter, g.niedrig_unter, g.normal_bis, g.hoch_bis]);
    expect(FRISCH_S).toBe(vektor.frisch_s);
  });

  it('nennt die auffälligen Phasen und die Quelle', () => {
    const bild = spannungsbild(stand([238.4, 'normal'], [247.2, 'hoch'], [240, 'normal']), JETZT)!;
    expect([bild.kurz, bild.werte, bild.lampe, bild.quelle]).toEqual(
      ['L2 ist hoch', '238 · 247 · 240 V', 'hoch', 'am Hausanschluss']);
    expect(spannungsbild(stand([246, 'hoch'], [230, 'normal'], [249, 'hoch']), JETZT)!.kurz).toBe('L1 und L3 sind hoch');
    expect(spannungsbild(stand([262, 'sehr_hoch'], [203, 'sehr_niedrig'], [247, 'hoch']), JETZT)!.kurz).toBe('L1 ist sehr hoch');
    expect(spannungsbild(stand([230, 'normal'], [231, 'normal'], [232, 'normal']), JETZT)!.kurz).toBe('Alle Phasen normal');
  });

  it('sagt „fehlt“ statt 0 V, auch wenn eine Phase hinter den anderen zurückbleibt', () => {
    const ohne = spannungsbild(stand([231, 'normal'], [null, null], [233, 'normal']), JETZT)!;
    expect([ohne.werte, ohne.kurz, ohne.lampe]).toEqual(['231 · fehlt · 233 V', 'L2 fehlt', 'fehlt']);
    const zurueck = spannungsbild(stand([231, 'normal'], [247, 'hoch', 1200], [233, 'normal']), JETZT)!;
    expect(zurueck.werte).toBe('231 · fehlt · 233 V');
  });

  it('zeigt nach 15 Minuten das Alter statt der Ampel', () => {
    const grenze = spannungsbild(stand([238, 'normal', 900], [247, 'hoch', 900], [240, 'normal', 900]), JETZT)!;
    expect(grenze.veraltet).toBe(false);
    const alt = spannungsbild(stand([238, 'normal', 7200], [247, 'hoch', 7200], [240, 'normal', 7200]), JETZT)!;
    expect([alt.veraltet, alt.lampe, alt.kurz, alt.werte]).toEqual([true, null, 'Stand vor 2\u00a0Std.', '238 · 247 · 240 V']);
    expect(alt.phasen.map((p) => p.stufe)).toEqual([null, null, null]);
  });

  it('hat ohne Quelle keine Zeile', () => {
    expect(spannungsbild({ quelle: null, phasen: [], tag: [] }, JETZT)).toBeNull();
  });

  it('überbrückt in der Tageskurve keine Lücke', () => {
    const punkt = (zeit: string, volt: number) => ({ zeit: `2026-06-15T${zeit}:00+02:00`, volt });
    const k = tageskurve([punkt('06:00', 231), punkt('06:15', 232), punkt('12:00', 247)])!;
    expect(k.stuecke.map((s) => s.map(([x]) => x))).toEqual([[25, 25 + (0.25 / 24) * 100], [50]]);
    expect(k.ende[0]).toBe(50);
    expect(tageskurve([])).toBeNull();
  });
});
