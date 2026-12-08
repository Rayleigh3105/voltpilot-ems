import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUSSTATTUNG_ARTEN,
  ausstattungFaehigkeiten,
  istAusstattungArt,
  pruefeAusstattung,
  wirksameAusstattung,
  type AnlageAusstattung,
  type AusstattungAbgeleitet,
  type AusstattungArtId,
} from './ausstattung';

/**
 * Zwilling von `AusstattungRegel.java` gegen `docs/contracts/anlage-ausstattung-vectors.json` (Vertrag
 * `anlage-ausstattung-v1.md`): die Liste der Arten mit allen Eigenschaften, die Prüfung einer Angabe und die
 * Fähigkeiten, dazu die wirksame Ausstattung (§5) für die Vorschau einer Änderung. Die Ableitung prüft nur die API
 * (`AusstattungVertragTest`).
 */
const VEKTOREN = JSON.parse(
  readFileSync(resolve(__dirname, '../../../docs/contracts/anlage-ausstattung-vectors.json'), 'utf8'),
) as {
  arten: unknown[];
  vokabular: Record<string, string[]>;
  angaben: { fall: string; eingabe: string[]; gueltig: boolean; normal?: string[]; grund?: string }[];
  faehigkeiten: { fall: string; arten: AusstattungArtId[]; erwartet: Record<string, unknown> }[];
  wirksam: { fall: string; angabe: AusstattungArtId[] | null; abgeleitet: AusstattungAbgeleitet[]; erwartet: unknown }[];
};
const OPENAPI = readFileSync(resolve(__dirname, '../../../docs/contracts/openapi.yaml'), 'utf8');

describe('Ausstattung (Vertrag anlage-ausstattung-v1)', () => {
  it('die Liste ist die des Vertrags, mit allen Eigenschaften und in derselben Reihenfolge', () => {
    expect(AUSSTATTUNG_ARTEN).toEqual(VEKTOREN.arten);
    expect(AUSSTATTUNG_ARTEN).toHaveLength(9);
  });

  it('jede Eigenschaft kommt aus ihrem Vokabular', () => {
    for (const a of AUSSTATTUNG_ARTEN) {
      expect(VEKTOREN.vokabular.rolle, a.id).toContain(a.rolle);
      expect(VEKTOREN.vokabular.prognose, a.id).toContain(a.prognose);
      for (const k of a.katalog) expect(VEKTOREN.vokabular.katalog, a.id).toContain(k);
    }
  });

  it.each(VEKTOREN.angaben)('Angabe $fall', (f) => {
    const p = pruefeAusstattung(f.eingabe);
    if (f.gueltig) {
      expect(p).toEqual({ gueltig: true, normal: f.normal });
    } else {
      expect(p).toEqual({ gueltig: false, grund: f.grund });
    }
  });

  it('die Gründe einer abgelehnten Angabe sind die des Vertrags', () => {
    const gruende = VEKTOREN.angaben.filter((f) => !f.gueltig).map((f) => f.grund);
    expect([...new Set(gruende)].sort()).toEqual([...VEKTOREN.vokabular.grund].sort());
  });

  it.each(VEKTOREN.faehigkeiten)('Fähigkeiten $fall', (f) => {
    expect(ausstattungFaehigkeiten(f.arten)).toEqual(f.erwartet);
  });

  it.each(VEKTOREN.wirksam)('wirksam $fall', (f) => {
    expect(wirksameAusstattung(f.angabe, f.abgeleitet)).toEqual(f.erwartet);
  });

  it('unbekannt ist keine Null: ohne Arten keine Fähigkeiten', () => {
    expect(ausstattungFaehigkeiten(null)).toBeNull();
  });

  it('istAusstattungArt kennt genau die Liste', () => {
    for (const a of AUSSTATTUNG_ARTEN) expect(istAusstattungArt(a.id)).toBe(true);
    expect(istAusstattungArt('pv')).toBe(false);
    expect(istAusstattungArt('Solar')).toBe(false);
  });
});

describe('Ausstattung in openapi.yaml', () => {
  it('die Route kennt GET und PUT', () => {
    const block = OPENAPI.split('\n  /api/v1/sites/{siteId}/ausstattung:\n')[1]?.split(/\n {2}\/api\//)[0] ?? '';
    expect(block).toMatch(/^ {4}get:/m);
    expect(block).toMatch(/^ {4}put:/m);
  });

  it('das Wort-Vokabular AusstattungArt ist die Liste', () => {
    const m = /\n {4}AusstattungArt:\n(?: {6}.*\n)*? {6}enum: \[([^\]]*)\]/.exec(OPENAPI);
    expect(m).not.toBeNull();
    expect(m![1].split(',').map((s) => s.trim())).toEqual(AUSSTATTUNG_ARTEN.map((a) => a.id));
  });

  it('die Felder der Antwort sind die des Typs', () => {
    const felder: (keyof AnlageAusstattung)[] = ['arten', 'quelle', 'angabe', 'abgeleitet', 'faehigkeiten'];
    const m = /\n {4}AnlageAusstattung:\n(?: {6}.*\n)*? {6}required: \[([^\]]*)\]/.exec(OPENAPI);
    expect(m).not.toBeNull();
    expect(m![1].split(',').map((s) => s.trim())).toEqual(felder);
  });
});
