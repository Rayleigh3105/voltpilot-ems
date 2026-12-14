import { describe, expect, it } from 'vitest';
import { werteJe } from './anlagensteuerung';
import type { AnlagensteuerungWerte, NetzVermarktung } from './api';
import { buettnerNv, buettnerWerte, engelhardtNv, engelhardtWerte, goreWerte, type EngelhardtLage } from './test/anlagensteuerungFixtures';
import { vorrangAnDieserAnlage, type Vorrang } from './vorrangAnlage';

/**
 * „Vorrang an dieser Anlage“ (Konzept Engelhardt §5.4, E1 = A): vier Stellen in fester Reihenfolge, wer bindet sagt
 * allein das Bild. Die Lagen sind die der Runde 2.
 */
const NB = String.fromCharCode(160);
/** Das geschützte Leerzeichen vor der Einheit (UEMS-Zahlenformat). */
const kw = (t: string) => t.replace(/ (kW|%)/g, `${NB}$1`);

function lage(l: EngelhardtLage, nv: NetzVermarktung | null = engelhardtNv()): Vorrang {
  return vorrangAnDieserAnlage(werteJe(engelhardtWerte(l)), nv)!;
}

/** Die Werte ohne die genannten Schlüssel - „nicht gelesen“. */
function ohne(w: AnlagensteuerungWerte, ...keys: string[]): AnlagensteuerungWerte {
  return { ...w, werte: w.werte.filter((x) => !keys.includes(x.point_key)) };
}

const tabelle = (v: Vorrang) => v.zeilen.map((z) => [z.wer, z.weg, z.wert, z.status]);

describe('vorrangAnDieserAnlage', () => {
  it('nur bei d_kanal 3: Relais/Modbus, ohne Direktvermarkter oder ohne Lesung kein Block', () => {
    expect(vorrangAnDieserAnlage(werteJe(buettnerWerte()), buettnerNv())).toBeNull();
    expect(vorrangAnDieserAnlage(werteJe(goreWerte()), null)).toBeNull();
    expect(vorrangAnDieserAnlage(werteJe(ohne(engelhardtWerte(), 'erzeuger.dv.d_kanal')), engelhardtNv())).toBeNull();
  });

  it('Netzbetreiber 60 % bindet, luox will 80 kW: luox ist überstimmt, wirksam 60 kW', () => {
    const v = lage('nb');
    expect(v.regel).toBe(
      'Die strengere Grenze gilt. Der Netzbetreiber ist der Deckel: luox energy kann die Anlage darunter senken, nie darüber heben.',
    );
    expect(v.wirksam).toBe(kw('60,0 kW'));
    expect(v.sonst).toBeNull();
    expect(tabelle(v)).toEqual([
      ['NOT-AUS', 'N-ERGIE Netz GmbH · Kontakt an der Steuerung', 'nicht ausgelöst', 'ruht'],
      ['Netzbetreiber', 'N-ERGIE Netz GmbH · Leitstelle', kw('60 %'), 'bindet'],
      ['Direktvermarkter', 'luox energy · über die VoltPilot-Box', kw('höchstens 80,0 kW'), 'ueberstimmt'],
      ['Ohne Grenze', 'die Anlage darf voll erzeugen', '', 'ruht'],
    ]);
  });

  it('luox begrenzt auf 40 kW, der Netzbetreiber begrenzt nicht: luox bindet, der Netzbetreiber ruht', () => {
    const v = lage('dv');
    expect(v.wirksam).toBe(kw('40,0 kW'));
    expect(v.zeilen.map((z) => z.status)).toEqual(['ruht', 'ruht', 'bindet', 'ruht']);
    expect(v.zeilen[1].wert).toBe('keine Grenze');
  });

  it('luox 30 kW unter dem Deckel 60 %: luox bindet, der Netzbetreiber ist der Deckel (E1 = A)', () => {
    const v = lage('dv-unter-nb');
    expect(v.wirksam).toBe(kw('30,0 kW'));
    expect(v.zeilen.map((z) => [z.key, z.status])).toEqual([
      ['not_aus', 'ruht'],
      ['netzbetreiber', 'deckel'],
      ['direktvermarkter', 'bindet'],
      ['ohne_grenze', 'ruht'],
    ]);
  });

  it('NOT-AUS der N-ERGIE (quelle_p 1, n_bits Bit 3): die erste Zeile bindet, wirksam 0 kW, luox überstimmt - kein „Not-Aus vor Ort“', () => {
    const v = lage('not-aus');
    expect(v.wirksam).toBe(kw('0,0 kW'));
    expect(tabelle(v)).toEqual([
      ['NOT-AUS', 'N-ERGIE Netz GmbH · Kontakt an der Steuerung', kw('ausgelöst – 0,0 kW'), 'bindet'],
      ['Netzbetreiber', 'N-ERGIE Netz GmbH · Leitstelle', 'Abschaltung', 'ruht'],
      ['Direktvermarkter', 'luox energy · über die VoltPilot-Box', kw('höchstens 40,0 kW'), 'ueberstimmt'],
      ['Ohne Grenze', 'die Anlage darf voll erzeugen', '', 'ruht'],
    ]);
    expect(v.sonst).toBeNull();
    expect(JSON.stringify(v)).not.toContain('vor Ort');
  });

  it('niemand begrenzt: „ohne Grenze“ bindet; p_grenze_w ist kein Wert, nie 0 kW', () => {
    const w = ohne(engelhardtWerte('dv'), 'erzeuger.wirkung.p_grenze_w');
    const je = werteJe({
      ...w,
      werte: w.werte.map((x) =>
        x.point_key === 'erzeuger.wirkung.quelle_p' ? { ...x, wert: 0 } : x.point_key === 'erzeuger.dv.d_bits' ? { ...x, wert: 0b01001 } : x),
    });
    const v = vorrangAnDieserAnlage(je, engelhardtNv())!;
    expect(v.wirksam).toBeNull();
    expect(v.zeilen.map((z) => z.status)).toEqual(['ruht', 'ruht', 'ruht', 'bindet']);
    expect(v.zeilen[2].wert).toBe('keine Grenze');
  });

  it('quelle_p 0 mit Grenze: ein Wunsch der Box mit anderem Grund bindet - keine der vier Zeilen, ein Satz sagt es', () => {
    const w = engelhardtWerte('dv');
    const je = werteJe({ ...w, werte: w.werte.map((x) => (x.point_key === 'erzeuger.wirkung.quelle_p' ? { ...x, wert: 0 } : x)) });
    const v = vorrangAnDieserAnlage(je, engelhardtNv())!;
    expect(v.zeilen.every((z) => z.status !== 'bindet')).toBe(true);
    expect(v.sonst).toMatch(/^Gerade begrenzt VoltPilot die Anlage/);
  });

  it('unbekannt ist kein „aus“: ohne quelle_p und ohne Bits steht jede Zeile auf „unbekannt“ und „—“', () => {
    const w = ohne(engelhardtWerte('nb'), 'erzeuger.wirkung.quelle_p', 'erzeuger.nb.n_bits', 'erzeuger.dv.d_bits');
    const v = vorrangAnDieserAnlage(werteJe(w), engelhardtNv())!;
    expect(v.zeilen.map((z) => [z.wert, z.status])).toEqual([
      ['—', 'unbekannt'],
      ['—', 'unbekannt'],
      ['—', 'unbekannt'],
      ['', 'unbekannt'],
    ]);
  });

  it('s_bits Bit 0 = 0: das Bild sagt nicht, wer bindet - keine wirksame Grenze, keine bindende Zeile', () => {
    const w = engelhardtWerte('nb');
    const je = werteJe({ ...w, werte: w.werte.map((x) => (x.point_key === 'erzeuger.wirkung.s_bits' ? { ...x, wert: 0b10 } : x)) });
    const v = vorrangAnDieserAnlage(je, engelhardtNv())!;
    expect(v.wirksam).toBeNull();
    expect(v.zeilen.some((z) => z.status === 'bindet')).toBe(false);
  });

  it('ohne Namen an der Anlage stehen die Wörter - nie ein leerer Name', () => {
    const v = lage('nb', null);
    expect(v.regel).toContain('Deckel: der Direktvermarkter kann');
    expect(v.zeilen.map((z) => z.weg).slice(0, 3)).toEqual(['Kontakt an der Steuerung', 'Leitstelle', 'über die VoltPilot-Box']);
  });
});
