/**
 * Eine Grenze aus dem Portal („Leistung begrenzen“) im Cockpit einer Erzeugeranlage: Satz über dem Fluss, Steuerzeile,
 * Blatt „Warum?“, „Wer hat heute geregelt?“ und die Spur im Tagesband. Die Steuerung meldet sie nicht als eigene
 * Quelle (`quelle_p` bleibt 0); wer sie gesetzt hat und bis wann sie gilt, weiß nur die Cloud.
 */
import type { ErzeugerVorgabe, ErzeugerVorgabenHeute } from './api';
import type { ErzeugerBlatt, ErzeugerBuehne, ErzeugerKette, ErzeugerLage, GeregeltZeile, VorgabeSpur } from './erzeuger';
import type { ErzeugerGrenze } from './components/ControlStrip';
import { erzeugerVorgabenApi } from './erzeugerVorgabenApi';
import { grenzeKw, knoepfeVonHand, subjekt, zeitpunkt, type Subjekt } from './leistungBegrenzen';
import type { GrenzeVonHand, Leistungsgrenze } from './leistungBegrenzenApi';
import { kw } from './leitungsplan';
import { VIERTEL_MS, type Tag } from './tagesleiste';

/** Bestimmt gerade diese Grenze, was die Anlage darf? Sonst wartet sie, ist unterwegs oder abgelehnt. */
export function bindet(l: ErzeugerLage, g: GrenzeVonHand): boolean {
  return !l.veraltet && g.antwort === 'angenommen' && (l.quelle == null || l.quelle === 'keine')
    && !l.nb.notAus && (l.nb.prozent == null || l.installiertKw == null || g.wert_kw <= (l.nb.prozent / 100) * l.installiertKw);
}

const bisText = (g: GrenzeVonHand, now: Date) => (g.gilt_bis ? `bis ${zeitpunkt(g.gilt_bis, now)}` : 'bis jemand die Grenze aufhebt');

/** Der Satz über dem Fluss; `sonst` ist der ohne Grenze von Hand. */
export function handSatz(sonst: string, l: ErzeugerLage, g: GrenzeVonHand, s: Subjekt, now: Date): string {
  const wert = grenzeKw(g.wert_kw);
  if (!bindet(l, g)) {
    if (l.veraltet) return sonst;
    const eigen = g.wert_kw === 0 ? `Ihr „${s.wort} aus“` : `Ihre Grenze von ${wert}`;
    if (g.antwort === 'abgelehnt') return `${sonst} ${eigen} hat die Steuerung nicht angenommen.`;
    if (g.antwort === 'offen') return `${sonst} ${eigen} ist gesetzt, die Steuerung hat noch nicht geantwortet.`;
    return `${sonst} ${eigen} bleibt gesetzt, ${bisText(g, now)}.`;
  }
  if (g.wert_kw === 0) {
    return g.gilt_bis ? `Von Hand abgestellt, ${bisText(g, now)}. Danach startet ${s.der} von selbst wieder.`
      : `Von Hand abgestellt, bis jemand ${s.den} wieder freigibt.`;
  }
  const ist = l.erzeugungKw == null ? '' : ` Sie erzeugt ${kw(l.erzeugungKw)}.`;
  return `Von Hand auf ${wert} begrenzt, ${bisText(g, now)}.${ist}`;
}

/** Die Steuerung meldet die Grenze ohne Quelle („VoltPilot“); steht „Von Hand“ da, wäre das dieselbe Grenze zweimal. */
const ohneBox = <T extends { key: string }>(x: T[], l: ErzeugerLage): T[] => (l.quelle === 'keine' ? x.filter((y) => y.key !== 'eigen') : x);

/** Vor der Anlage steht in der Steuerzeile „Von Hand 60,0 kW“. */
export function handKette(k: ErzeugerKette, l: ErzeugerLage, g: GrenzeVonHand): ErzeugerKette {
  const glieder = ohneBox(k.glieder, l);
  const i = glieder.findIndex((x) => x.key === 'anlage');
  const wert = g.wert_kw === 0 ? 'aus' : kw(g.wert_kw);
  const glied = {
    key: 'hand' as const, titel: 'Von Hand', kurz: `Hand ${wert}`, text: `Von Hand ${wert}`,
    ton: g.antwort === 'abgelehnt' && !l.veraltet ? ('warn' as const) : ('ruhig' as const), bindet: bindet(l, g),
  };
  return { ...k, glieder: [...glieder.slice(0, i), glied, ...glieder.slice(i)] };
}

const kurz = (text: string) => text.replace(/\sUhr$/, '');

export function handBlatt(b: ErzeugerBlatt, l: ErzeugerLage, g: GrenzeVonHand, s: Subjekt, now: Date): ErzeugerBlatt {
  const zeilen = ohneBox(b.zeilen, l);
  const i = zeilen.findIndex((x) => x.key === 'anlage');
  const antwort = g.antwort === 'abgelehnt' ? 'nicht angenommen' : g.antwort === 'offen' ? 'noch keine Antwort' : null;
  const zeile = {
    key: 'hand' as const, titel: 'Von Hand', farbe: 'hand' as const, wert: g.wert_kw === 0 ? 'aus' : kw(g.wert_kw),
    ton: g.antwort === 'abgelehnt' ? ('warn' as const) : ('ruhig' as const),
    unter: [g.gesetzt_von, `seit ${kurz(zeitpunkt(g.gesetzt_at, now))}`,
      g.gilt_bis ? `bis ${kurz(zeitpunkt(g.gilt_bis, now))}` : 'ohne Ende', antwort].filter(Boolean).join(' · '),
  };
  const gilt = `${g.wert_kw === 0 ? `${s.wort} aus` : kw(g.wert_kw)}, von Hand im Portal gesetzt, ${bisText(g, now)}`;
  return {
    ...b,
    zeilen: [...zeilen.slice(0, i), zeile, ...zeilen.slice(i)],
    balken: b.balken && { ...b.balken, handKw: g.wert_kw },
    warum: b.warum.map(([wer, satz]) => (wer === 'Es gilt' && bindet(l, g) ? [wer, gilt] : [wer, satz])),
  };
}

/** „Wer hat heute geregelt?“: die eigene Zeile „Von Hand“, sobald heute jemand von Hand begrenzt hat. */
export function handGeregelt(zeilen: GeregeltZeile[] | null, heute: ErzeugerVorgabenHeute | null): GeregeltZeile[] | null {
  const x = heute?.je_urheber.find((u) => u.urheber === 'hand');
  if (!zeilen || !x || x.anzahl === 0) return zeilen;
  const i = zeilen.findIndex((z) => z.key === 'eigen');
  const hand: GeregeltZeile = { key: 'hand', urheber: 'Von Hand', anzahl: x.anzahl, dauerMs: x.dauer_s * 1000 };
  return i < 0 ? [...zeilen, hand] : [...zeilen.slice(0, i), hand, ...zeilen.slice(i)];
}

/** Der Streifen „Von Hand“ im Tagesband, aus den Grenzen dieses Tages; `null` ohne eine. */
export function handSpur(vorgaben: readonly ErzeugerVorgabe[], viertel: { start: number }[], viertelMs: number, now: number): VorgabeSpur | null {
  const hand = vorgaben.filter((v) => v.von_hand != null)
    .map((v) => ({ von: Date.parse(v.beginn), bis: v.ende ? Date.parse(v.ende) : now }));
  const an = viertel.map((v) => hand.some((x) => x.von < v.start + viertelMs && x.bis > v.start));
  return an.some(Boolean) ? { key: 'hand', name: 'Von Hand', kurz: 'Von Hand', farbe: 'hand', an } : null;
}

/** Was „Warum?“ zum Ändern und Aufheben braucht; `null` ohne Grenze. */
export function handRegler(
  l: ErzeugerLage, lg: Leistungsgrenze, basis: Pick<ErzeugerGrenze, 'siteId' | 'geraetId' | 'standort' | 'setze' | 'neuLaden' | 'now'>,
): ErzeugerGrenze | null {
  if (!lg.grenze) return null;
  const s = handSubjekt(l);
  return {
    ...basis, einheit: l.einheiten.length === 1 ? l.einheiten[0].name : l.steuerungName, lg,
    istKw: l.veraltet ? null : l.erzeugungKw, subjekt: s, knoepfe: knoepfeVonHand(lg, s),
  };
}

export const handSubjekt = (l: ErzeugerLage): Subjekt => subjekt(l.art === 'bhkw', l.einheiten.length);

/** Holt die Grenzen von Hand für die Spur im Tagesband, sofort und im Takt; zurück kommt das Abmelden. */
export function handVorgabenAbonnieren(siteId: string, setze: (v: ErzeugerVorgabe[]) => void, taktMs: number): () => void {
  let aktiv = true;
  const holen = () => erzeugerVorgabenApi.chronik(siteId).then(
    (c) => {
      if (aktiv) setze(c.vorgaben.filter((v) => v.von_hand != null));
    },
    () => undefined,
  );
  void holen();
  const timer = setInterval(() => void holen(), taktMs);
  return () => {
    aktiv = false;
    clearInterval(timer);
  };
}

/** Satz und Tagesband mit der Grenze von Hand; die Spur steht vor „Anlage selbst“. */
export function handBuehne(
  b: ErzeugerBuehne, l: ErzeugerLage, g: GrenzeVonHand | null, vorgaben: readonly ErzeugerVorgabe[], tag: Tag | null, now: Date,
): ErzeugerBuehne {
  const spur = tag ? handSpur(vorgaben, tag.viertel, VIERTEL_MS, now.getTime()) : null;
  const i = b.vorgaben.findIndex((v) => v.key === 'eigen');
  const n = i < 0 ? b.vorgaben.length : i;
  return {
    ...b,
    satz: g ? handSatz(b.satz, l, g, handSubjekt(l), now) : b.satz,
    vorgaben: spur ? [...b.vorgaben.slice(0, n), spur, ...b.vorgaben.slice(n)] : b.vorgaben,
  };
}
