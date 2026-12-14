import { describe, expect, it } from 'vitest';
import type { ErzeugerVorgabe, ErzeugerVorgabenHeute } from './api';
import { erzeugerBlatt, erzeugerKette, erzeugerLage, erzeugerSatz, type ErzeugerLage } from './erzeuger';
import { handBlatt, handGeregelt, handKette, handSatz, handSpur } from './erzeugerVonHand';
import { subjekt } from './leistungBegrenzen';
import type { GrenzeVonHand } from './leistungBegrenzenApi';

const glatt = <T,>(x: T): T => JSON.parse(JSON.stringify(x).replaceAll(String.fromCharCode(160), ' ')) as T;
const NOW = new Date(2026, 11, 14, 13, 10);
const um = (h: number, m = 0) => new Date(2026, 11, 14, h, m).toISOString();
const MOTOR = subjekt(true, 1);
const G: GrenzeVonHand = {
  id: 'g', wert_kw: 60, gesetzt_at: um(10, 5), gesetzt_von: 'Alex Beispiel', gilt_bis: um(18), gesendet_at: um(13),
  box_haelt_bis: um(17), antwort: 'angenommen', urteil: 'angenommen',
};

/** Die Lage am Motor mit 100 kW; `nb` = Prozent des Netzbetreibers. */
function lage(istKw: number, nb: number | null = null): ErzeugerLage {
  const w = (wert: number) => ({ wert, qualitaet: 'good' as const, gelesenAm: NOW.toISOString() });
  return erzeugerLage({
    steuerung: { geraetId: 'g', name: 'Anlagensteuerung' }, netzbetreiber: 'N-ERGIE Netz GmbH', direktvermarkter: null,
    einheiten: [{ teNr: 1, art: 'bhkw', typName: 'MAN', nennKw: 100, bezeichnung: 'MAN Motor' }], wechselHeute: {},
    werte: {
      'erzeuger.anlage.p_erzeugung_w': w(istKw * 1000), 'erzeuger.anlage.p_installiert_kw': w(100), 'erzeuger.nb.kanal': w(3),
      'erzeuger.nb.bits': w(nb == null ? 3 : 7), 'erzeuger.nb.p_vorgabe_prozent': w(nb ?? 100),
      'erzeuger.wirkung.quelle_p': w(nb == null ? 0 : 1), 'erzeuger.wirkung.bits': w(3),
      'erzeuger.wirkung.p_grenze_w': w((nb ?? 60) * 1000), 'erzeuger.anlage.zustand': w(3), 'erzeuger.kopf.anlagenart': w(2),
    },
  } as never, NOW);
}
const satz = (l: ErzeugerLage, g = G) => glatt(handSatz(erzeugerSatz(l), l, g, MOTOR, NOW));

describe('die Grenze von Hand im Cockpit', () => {
  it('der Satz über dem Fluss', () => {
    expect(satz(lage(59.7))).toBe('Von Hand auf 60 kW begrenzt, bis 18:00 Uhr. Sie erzeugt 59,7 kW.');
    expect(satz(lage(0), { ...G, wert_kw: 0, gilt_bis: um(16, 10) }))
      .toBe('Von Hand abgestellt, bis 16:10 Uhr. Danach startet der Motor von selbst wieder.');
    expect(satz(lage(29.7, 30), { ...G, antwort: 'ueberstimmt', gilt_bis: um(16, 10) }))
      .toBe('Der Netzbetreiber begrenzt die Anlage auf 30 %. Sie erzeugt 29,7 kW. Ihre Grenze von 60 kW bleibt gesetzt, bis 16:10 Uhr.');
    expect(satz(lage(59.7), { ...G, gilt_bis: null })).toContain('begrenzt, bis jemand die Grenze aufhebt.');
  });

  it('was die Steuerung nicht bestätigt hat, steht nicht als Tatsache da', () => {
    expect(satz(lage(80.5), { ...G, antwort: 'offen' })).toMatch(/Ihre Grenze von 60 kW ist gesetzt, die Steuerung hat noch nicht geantwortet\.$/);
    expect(satz(lage(80.5), { ...G, antwort: 'abgelehnt' })).toMatch(/hat die Steuerung nicht angenommen\.$/);
  });

  it('Steuerzeile und Blatt „Warum?“ nennen Person, Beginn und Ende', () => {
    const l = lage(59.7);
    const k = glatt(handKette(erzeugerKette(l, NOW), l, G));
    expect(k.glieder.map((x) => [x.key, x.bindet]).slice(-2)).toEqual([['hand', true], ['anlage', false]]);
    const b = glatt(handBlatt(erzeugerBlatt(l, NOW, null), l, G, MOTOR, NOW));
    expect(b.zeilen.map((z) => z.key)).toEqual(['nb', 'hand', 'anlage']);
    expect(b.zeilen[1]).toMatchObject({ titel: 'Von Hand', wert: '60,0 kW', unter: 'Alex Beispiel · seit 10:05 · bis 18:00' });
    expect(b.warum[0]).toEqual(['Es gilt', '60,0 kW, von Hand im Portal gesetzt, bis 18:00 Uhr']);
    expect(b.balken?.handKw).toBe(60);
    const netz = lage(29.7, 30);
    expect(handBlatt(erzeugerBlatt(netz, NOW, null), netz, { ...G, antwort: 'ueberstimmt' }, MOTOR, NOW).warum[0][1]).toContain('Netzbetreiber');
  });

  it('zählt heute und zeichnet die Spur', () => {
    const heute = { je_urheber: [{ urheber: 'hand', anzahl: 1, dauer_s: 11_100 }] } as unknown as ErzeugerVorgabenHeute;
    const eigen = { key: 'eigen' as const, urheber: 'Anlage selbst', anzahl: 0, dauerMs: 0 };
    expect(handGeregelt([eigen], heute)?.map((z) => z.urheber)).toEqual(['Von Hand', 'Anlage selbst']);
    expect(handGeregelt([eigen], { je_urheber: [] } as unknown as ErzeugerVorgabenHeute)).toEqual([eigen]);
    const viertel = [9, 10, 11, 12, 13, 14].map((h) => ({ start: Date.parse(um(h)) }));
    const v = { beginn: um(10, 5), ende: null, von_hand: { person: 'Alex Beispiel', gilt_bis: null, beendet_wie: null, beendet_von: null } } as ErzeugerVorgabe;
    expect(handSpur([v], viertel, 3_600_000, NOW.getTime())?.an).toEqual([false, true, true, true, true, false]);
    expect(handSpur([{ ...v, von_hand: null }], viertel, 3_600_000, NOW.getTime())).toBeNull();
  });
});
