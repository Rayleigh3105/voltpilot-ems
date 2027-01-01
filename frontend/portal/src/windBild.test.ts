import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * VoltPilot-Registerbild Wind v1 (Auftrag „Wind im Vertrag“, VOE-508 Teil 1): `docs/contracts/v2/wind-bild.md` und
 * seine Vektor-Datei. Das Portal liest das Bild nicht selbst; dieser kleine, unabhängige Leser rechnet jeden Fall
 * aus den rohen Wörtern nach, wie die Zwillinge in Go und Java.
 */
const V2 = resolve(process.cwd(), '../../docs/contracts/v2');
const vektoren = JSON.parse(readFileSync(resolve(V2, 'wind-bild-vectors.json'), 'utf8'));

type Segment = { ab: number; woerter: number[] };

function lies(segmente: Segment[]) {
  const w = new Map<number, number>();
  for (const s of segmente) s.woerter.forEach((wort, i) => w.set(s.ab + i, wort));
  const hat = (ab: number, n: number) => Array.from({ length: n }, (_, i) => w.has(ab + i)).every(Boolean);
  const nicht = (grund: string, kopf?: object) => ({ ergebnis: 'nicht_lesbar', grund, ...(kopf ? { kopf } : {}) });
  if (!hat(4000, 10)) return nicht('zu_wenig_woerter');
  if (w.get(4000) !== 0x5650 || w.get(4001) !== 0x5749) return nicht('signatur_fremd');
  const version = w.get(4004)!;
  if (version >> 8 !== 1) return nicht('version_fremd');
  if (w.get(4002) !== 0x0102 || w.get(4003) !== 0x0304) return nicht('wortfolge_falsch');
  const n = w.get(4005)!;
  if (n > 20) return nicht('anzahl_ungueltig');
  const kopf = { version_haupt: version >> 8, version_neben: version & 0xff, n_windraeder: n, herzschlag: w.get(4008) };
  if (!hat(4000, 30) || !hat(4030, 16 * n)) return nicht('zu_wenig_woerter', kopf);

  const werte: Record<string, number | null> = {};
  const gruende: Record<string, string> = {};
  for (let k = 0; k <= n; k++) {
    const abschnitt = k === 0 ? 'park' : 'rad';
    for (const f of vektoren.felder.filter((x: any) => x.abschnitt === abschnitt)) {
      const key = k === 0 ? `wind.park.${f.feld}` : `wind.rad[${k}].${f.feld}`;
      const basis = k === 0 ? 4010 : 4030 + 16 * (k - 1);
      let roh = 0;
      for (let i = 0; i < f.woerter; i++) roh = roh * 0x10000 + w.get(basis + f.versatz + i)!;
      const typ = vektoren.typen.find((t: any) => t.typ === f.typ);
      const leer = roh === typ.ungueltig;
      if (typ.vorzeichen && roh >= 0x80000000) roh -= 0x100000000;
      const bitWort = k === 0 ? w.get(4009)! : w.get(basis + 11)!;
      const bit = (k === 0 ? vektoren.park_bits : vektoren.rad_bits).indexOf(f.deckt_durch);
      const grund = bitWort === 0xffff || !((bitWort >> bit) & 1) ? 'gueltigkeit'
        : leer ? 'ungueltig'
        : f.vokabular && !(String(roh) in f.vokabular) ? 'fremd' : null;
      werte[key] = grund ? null : roh;
      if (grund) gruende[key] = grund;
    }
  }
  return { ergebnis: 'lesbar', grund: null, kopf, werte, gruende };
}

describe('Wind-Bild v1', () => {
  it.each(vektoren.faelle.map((f: any) => [f.name, f]))('liest %s wie die Vektor-Datei', (_name, fall: any) => {
    expect(lies(fall.input.segmente)).toEqual(fall.expected);
  });

  it('bleibt bei 20 Windrädern unter 120 Werten je Minute', () => {
    const jeMinute = (abschnitt: string) => vektoren.felder.filter((f: any) => f.abschnitt === abschnitt)
      .reduce((summe: number, f: any) => summe + 60 / f.kadenz_s, 0);
    expect(jeMinute('park') + 20 * jeMinute('rad')).toBeCloseTo(113.2, 6);
    expect(vektoren.plaene.at(-1)).toMatchObject({ n_windraeder: 20, woerter: 350, werte_je_minute: 113.2 });
  });

  it('nennt im Vertrag dieselben Felder, Zustände und Gründe', () => {
    const vertrag = readFileSync(resolve(V2, 'wind-bild.md'), 'utf8');
    for (const f of vektoren.felder) {
      expect(vertrag).toContain(`| ${f.versatz} | \`${f.feld}\` | ${f.typ} |`);
      for (const [code, wort] of Object.entries(f.vokabular ?? {})) expect(vertrag).toContain(`| ${code} | \`${wort}\``);
    }
  });
});
