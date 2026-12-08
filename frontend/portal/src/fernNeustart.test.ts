import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GRUND, STUFE, STUFEN, ZUSTAND, boxBezeichnung, offen, sperrSatz, type FernNeustartAuftrag } from './fernNeustart';

const vektoren = JSON.parse(
  readFileSync(resolve(__dirname, '../../../docs/contracts/v2/fern-neustart-vectors.json'), 'utf8'),
) as {
  stufen: { stufe: string; abstand_s: number }[];
  zustaende: Record<string, string[]>;
  lesezustaende: string[];
};

describe('Fern-Neustart: Vokabular wie die Vektoren', () => {
  it('kennt genau die drei Stufen, in derselben Reihenfolge', () => {
    expect([...STUFEN]).toEqual(vektoren.stufen.map((s) => s.stufe));
    expect(Object.keys(STUFE).sort()).toEqual([...STUFEN].sort());
  });

  it('spricht jeden Lesezustand und jeden Grund', () => {
    expect(Object.keys(ZUSTAND).sort()).toEqual([...vektoren.lesezustaende].sort());
    const gruende = Object.values(vektoren.zustaende).flat();
    expect(Object.keys(GRUND).sort()).toEqual([...gruende].sort());
  });

  it('nennt den Abstand der Box-Stufe so, wie die Grenze ist', () => {
    const box = vektoren.stufen.find((s) => s.stufe === 'box');
    expect(STUFE.box.folgen.join(' ')).toContain(`${(box?.abstand_s ?? 0) / 60} Minuten`);
  });
});

describe('Fern-Neustart: Karte', () => {
  const auftrag = (zustand: FernNeustartAuftrag['zustand']): FernNeustartAuftrag => ({
    id: 'a', stufe: 'box', zustand, grund: null, akteurName: 'admin', ausgeloestAm: '2026-12-08T10:00:00Z',
    angenommenAm: null, beendetAm: null, laeuftSeit: null,
  });

  it('fragt nur nach, solange ein Auftrag offen ist', () => {
    expect(offen([auftrag('gesendet')])).toBe(true);
    expect(offen([auftrag('angenommen')])).toBe(true);
    expect(offen([auftrag('ausgefuehrt'), auftrag('keine_antwort'), auftrag('keine_rueckmeldung')])).toBe(false);
  });

  it('nennt bei zu_oft die Uhrzeit, ab der es wieder geht', () => {
    const satz = sperrSatz({ stufe: 'box', moeglich: false, code: 'zu_oft', text: 'Zu oft.', wiederAb: '2026-12-08T10:15:00Z' });
    expect(satz).toMatch(/^Zu oft\. Wieder ab \d\d:\d\d Uhr\.$/);
    expect(sperrSatz({ stufe: 'box', moeglich: true, code: null, text: null, wiederAb: null })).toBeNull();
  });

  it('nennt die Box mit Name und Kennung', () => {
    expect(boxBezeichnung({ edgeRef: 'edge-x', boxName: 'Keller' })).toBe('Keller (edge-x)');
    expect(boxBezeichnung({ edgeRef: 'edge-x', boxName: '  ' })).toBe('edge-x');
  });
});
