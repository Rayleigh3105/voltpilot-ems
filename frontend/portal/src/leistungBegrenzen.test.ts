import { describe, expect, it } from 'vitest';
import type { AnlagensteuerungWert } from './api';
import type { GrenzeVonHand, Leistungsgrenze, LeistungsRegler } from './leistungBegrenzenApi';
import {
  abstellenBild, anfrage, blattBild, blattGesperrt, einrasten, ende, grenzeBild, messung, schrittKw, steigt, stufen, subjekt,
  tippen, vorwahl, type GrenzeBild, type Messung,
} from './leistungBegrenzen';

/** Geschützte Leerzeichen zählen im Wortlaut nicht. */
const glatt = <T,>(x: T): T => JSON.parse(JSON.stringify(x).replaceAll(String.fromCharCode(160), ' ')) as T;

const NOW = new Date(2026, 11, 14, 13, 10);
const um = (h: number, m = 0, tag = 14) => new Date(2026, 11, tag, h, m).toISOString();
const MOTOR = subjekt(true, 1);
const REGLER: LeistungsRegler = {
  voll_kw: 100, unten_kw: 40, aus_erlaubt: true, motor: true, mindestlast_kw: 40, abstellen_bestaetigt: true,
};
const GRENZE: GrenzeVonHand = {
  id: 'g', wert_kw: 60, gesetzt_at: um(13, 10), gesetzt_von: 'Alex Beispiel', gilt_bis: um(17, 10),
  gesendet_at: um(13, 10), box_haelt_bis: um(17, 10), antwort: 'offen', urteil: null,
};
const FREI: Leistungsgrenze = {
  moeglich: true, grund: null, freigegeben: true, regler: REGLER, sperre: { gesperrt: false, grund: null },
  grenze: null, wird_aufgehoben: false, box: { erreichbar: true, zuletzt: um(13, 10) },
};
const M: Messung = { istKw: 80.5, netzKw: null, netzSeit: null, quelle: 0, wirksamKw: null };
const NETZ: Messung = { ...M, istKw: 29.7, netzKw: 30, netzSeit: um(12, 50), quelle: 1, wirksamKw: 30 };
const NB = { gesperrt: true, grund: 'netzbetreiber' } as const;

const bild = (lg: Partial<Leistungsgrenze>, m: Messung = M, now = NOW, s = MOTOR): GrenzeBild =>
  glatt(grenzeBild({ ...FREI, ...lg }, m, s, 'vor 5 Sek.', now));
const mit = (g: Partial<GrenzeVonHand>, lg: Partial<Leistungsgrenze> = {}, m: Messung = M, now = NOW) =>
  bild({ ...lg, grenze: { ...GRENZE, ...g } }, m, now);
const knoepfe = (b: GrenzeBild) => b.knoepfe.map((k) => (k.art === 'grau' ? `${k.text} (grau)` : k.text));

describe('die Karte sagt je Lage, was gilt', () => {
  it('ohne Grenze', () => {
    expect(bild({})).toMatchObject({
      lage: 'ohne_grenze', marke: { art: 'zeit', text: 'vor 5 Sek.' }, satz: 'Der Motor läuft ohne Grenze.',
      unter: 'Der Netzbetreiber begrenzt gerade nicht.', hinweis: null, schritte: [], fuss: null, pille: null,
      freigabe: 'Leistungsgrenze freigegeben',
    });
    expect(knoepfe(bild({}))).toEqual(['Leistung begrenzen']);
    expect(bild({}, { ...M, istKw: 0 })).toMatchObject({ lage: 'steht', satz: 'Der Motor steht.' });
  });

  it('gesendet: wird gesetzt, mit den drei Schritten', () => {
    const b = mit({});
    expect(b).toMatchObject({ lage: 'gesendet', marke: { art: 'hand', text: 'von Hand' }, satz: 'Grenze 60 kW wird gesetzt.', unter: 'Gilt bis 17:10 Uhr.', fuss: null });
    expect(knoepfe(b)).toEqual(['Ändern', 'Grenze aufheben']);
    expect(b.schritte).toEqual([
      { key: 'gesendet', stand: 'fertig', titel: 'Gesendet', unter: '13:10 Uhr · Alex Beispiel' },
      { key: 'steuerung', stand: 'laeuft', titel: 'Steuerung hat noch nicht geantwortet', unter: 'meist wenige Sekunden' },
      { key: 'motor', stand: 'wartet', titel: 'Motor noch unverändert', unter: 'gerade 80,5 kW' },
    ]);
    expect(mit({ gesendet_at: null }).schritte[0]).toMatchObject({ stand: 'laeuft', titel: 'Wird gesendet' });
  });

  it('angenommen: „folgt“ erst, wenn die gemessene Leistung nicht über der Grenze liegt', () => {
    const b = mit({ antwort: 'angenommen' }, {}, { ...M, istKw: 68.6 });
    expect(b).toMatchObject({ lage: 'von_hand', satz: 'Von Hand auf 60 kW begrenzt.', unter: 'Noch bis 17:10 Uhr, dann wieder ohne Grenze.', pille: null });
    expect(b.schritte.slice(1)).toEqual([
      { key: 'steuerung', stand: 'fertig', titel: 'Steuerung hat angenommen', unter: 'Grenze 60 kW' },
      { key: 'motor', stand: 'laeuft', titel: 'Motor fährt herunter', unter: 'gerade 68,6 kW, dauert etwa eine Minute' },
    ]);
    expect(mit({ antwort: 'angenommen' }, {}, { ...M, istKw: 60.1 }).pille).toBeNull();
    const da = mit({ antwort: 'angenommen', gesetzt_at: um(10, 5), gilt_bis: um(18) }, {}, { ...M, istKw: 59.7 });
    expect(da).toMatchObject({ pille: 'folgt', schritte: [], unter: 'Noch bis 18:00 Uhr, dann wieder ohne Grenze.', fuss: 'Gesetzt von Alex Beispiel, heute 10:05 Uhr' });
    expect(da.balken?.marker).toEqual([{ art: 'hand', kw: 60, prozent: 60, text: '60 kW' }]);
  });

  it('ohne gemessene Leistung behauptet niemand „folgt“', () => {
    expect(mit({ antwort: 'angenommen' }, {}, { ...M, istKw: null }).pille).toBeNull();
  });

  it('liegt der Motor lange darüber, sagt die Karte das statt „dauert etwa eine Minute“', () => {
    const b = mit({ antwort: 'angenommen', gesetzt_at: um(10, 5) });
    expect(b.schritte).toEqual([]);
    expect(b.hinweis).toEqual({ ton: 'warn', text: 'Der Motor liegt über der Grenze: gerade 80,5 kW.' });
  });

  it('ohne Ende und über Mitternacht', () => {
    const an = { antwort: 'angenommen' } as const;
    expect(mit({ ...an, gilt_bis: null }).unter).toBe('Gilt, bis Sie sie aufheben. VoltPilot erinnert Sie jeden Tag.');
    expect(mit({ ...an, gilt_bis: um(6, 0, 15) }).unter).toBe('Noch bis morgen, 06:00 Uhr, dann wieder ohne Grenze.');
    expect(mit({ gilt_bis: null }).unter).toBe('Gilt, bis Sie sie aufheben.');
  });

  it('gesperrt, solange der Netzbetreiber begrenzt', () => {
    const b = bild({ sperre: NB }, NETZ);
    expect(b).toMatchObject({
      lage: 'gesperrt', marke: { art: 'netz', text: 'Netzbetreiber' }, satz: 'Der Netzbetreiber begrenzt auf 30 kW.',
      unter: 'Seit 12:50 Uhr. Solange er begrenzt, geht seine Grenze vor.',
      hinweis: { ton: 'netz', text: 'Gesperrt. Von Hand drosseln geht wieder, sobald er freigibt.' },
    });
    expect(knoepfe(b)).toEqual(['Leistung begrenzen (grau)']);
    expect(b.balken?.marker).toEqual([{ art: 'netz', kw: 30, prozent: 30, text: 'Netz 30 kW' }]);
  });

  it('die eigene Grenze wartet oder ist strenger; aufheben geht immer', () => {
    const wartet = mit({ antwort: 'ueberstimmt', gilt_bis: um(16, 10) }, { sperre: NB }, NETZ);
    expect(wartet).toMatchObject({
      lage: 'grenze_wartet', marke: { art: 'netz' }, satz: 'Gerade gilt der Netzbetreiber: 30 kW.',
      unter: 'Ihre 60 kW bleiben bis 16:10 Uhr gesetzt. Sie gelten wieder, sobald er mehr zulässt.',
      hinweis: { ton: 'netz', text: 'Ändern geht wieder, sobald der Netzbetreiber freigibt.' },
    });
    expect(knoepfe(wartet)).toEqual(['Grenze aufheben']);
    expect(wartet.balken?.marker.map((x) => x.text)).toEqual(['Netz 30 kW', '60 kW']);
    const strenger = mit({ wert_kw: 20, antwort: 'angenommen', gilt_bis: um(16, 10) }, { sperre: NB }, { ...NETZ, istKw: 19.6 });
    expect(strenger).toMatchObject({
      lage: 'eigene_strenger', marke: { art: 'hand' }, satz: 'Von Hand auf 20 kW begrenzt.', pille: 'folgt',
      unter: 'Noch bis 16:10 Uhr. Der Netzbetreiber erlaubt gerade höchstens 30 kW, Ihre Grenze ist strenger.',
    });
    expect(knoepfe(strenger)).toEqual(['Grenze aufheben']);
  });

  it('Not-Aus mit und ohne eigene Grenze', () => {
    const NA = { sperre: { gesperrt: true, grund: 'not_aus' } } as const;
    const m = { ...NETZ, istKw: 0, netzKw: 0 };
    const satz = 'Not-Aus vom Netzbetreiber. Der Motor steht.';
    expect(mit({ gilt_bis: um(16, 10) }, NA, m)).toMatchObject({ lage: 'not_aus', marke: { art: 'notaus', text: 'Not-Aus' }, satz,
      unter: 'Ihre 60 kW bleiben bis 16:10 Uhr gesetzt. Sie gelten wieder, sobald er den Motor freigibt.' });
    expect(mit({ wert_kw: 0, gilt_bis: null }, NA, m).unter).toBe('Ihr „Motor aus“ bleibt gesetzt. Das gilt wieder, sobald er den Motor freigibt.');
    expect(bild(NA, m)).toMatchObject({ satz, unter: 'Er startet wieder, sobald der Netzbetreiber ihn freigibt.' });
    expect(knoepfe(bild(NA, m))).toEqual(['Leistung begrenzen (grau)']);
  });

  it('von Hand abgestellt', () => {
    const b = mit({ wert_kw: 0, antwort: 'angenommen', gilt_bis: um(16, 10) }, {}, { ...M, istKw: 0 });
    expect(b).toMatchObject({ lage: 'abgestellt', satz: 'Von Hand abgestellt.', unter: 'Noch bis 16:10 Uhr, dann startet der Motor von selbst wieder.', schritte: [] });
    expect(knoepfe(b)).toEqual(['Ändern', 'Motor freigeben']);
    expect(mit({ wert_kw: 0, antwort: 'angenommen', gilt_bis: null }, {}, { ...M, istKw: 0 }).unter).toMatch(/^Gilt, bis Sie den Motor wieder freigeben\./);
  });

  it('Box nicht erreichbar', () => {
    const weg = { box: { erreichbar: false, zuletzt: um(13, 2) } };
    const b = mit({ antwort: 'angenommen', box_haelt_bis: um(16, 10) }, weg, M, new Date(2026, 11, 14, 13, 30));
    expect(b).toMatchObject({
      lage: 'box_weg', marke: { art: 'zeit', text: 'zuletzt 13:02' }, pille: 'alt', satz: 'Die VoltPilot-Box ist seit 13:02 Uhr nicht erreichbar.',
      unter: 'Ob Ihre 60 kW noch gelten, sehen wir gerade nicht. Läuft die Box, hält sie die Grenze bis 16:10 Uhr. Ist sie aus, läuft der Motor nach einer Minute ohne Grenze.',
      fuss: 'Wirkt erst, wenn die Box wieder verbunden ist.',
    });
    expect(knoepfe(b)).toEqual(['Grenze aufheben']);
    expect(bild(weg).hinweis?.text).toBe('Gesperrt. Die VoltPilot-Box ist nicht erreichbar.');
    expect(knoepfe(bild(weg))).toEqual(['Leistung begrenzen (grau)']);
    // Ist die Haltezeit vorbei, verspricht die Karte keine Grenze mehr.
    expect(mit({ box_haelt_bis: um(13, 5) }, weg).unter).not.toContain('hält sie die Grenze bis');
  });

  it('noch nicht freigegeben, Mindestlast fehlt, ältere Box', () => {
    const nein = { moeglich: false, regler: null } as const;
    const b = bild({ ...nein, grund: 'nicht_freigegeben', freigegeben: false });
    expect(b).toMatchObject({
      satz: 'Der Motor läuft ohne Grenze.', freigabe: 'Leistungsgrenze noch nicht freigegeben',
      hinweis: { ton: 'warn', text: 'Vor der ersten Grenze braucht es einmal einen Schalt-Test am laufenden Motor und die Freigabe.' },
    });
    expect(knoepfe(b)).toEqual(['Schalt-Test und Freigabe']);
    expect(knoepfe(bild({ ...nein, grund: 'mindestlast_fehlt' }))).toEqual(['Mindestlast eintragen']);
    for (const grund of ['box_kann_nicht', 'kein_angebot'] as const) {
      expect(knoepfe(bild({ ...nein, grund }))).toEqual([]);
      expect(knoepfe(bild({ ...nein, grund, sperre: NB }, NETZ))).toEqual([]);
    }
  });

  it('unbekannt ist kein „frei“; eine Pause sperrt ebenfalls', () => {
    const b = bild({ sperre: { gesperrt: true, grund: 'unbekannt' } });
    expect(knoepfe(b)).toEqual(['Leistung begrenzen (grau)']);
    expect(b.satz).toBe('Ob der Netzbetreiber gerade begrenzt, ist nicht bekannt.');
    expect(bild({ sperre: { gesperrt: true, grund: 'pausiert' } }).hinweis?.text).toBe('Gesperrt, solange die Steuerung angehalten ist.');
    expect(knoepfe(mit({}, { sperre: { gesperrt: true, grund: 'unbekannt' } }))).toEqual(['Grenze aufheben']);
  });

  it('abgelehnt, überstimmt vor Ort, wird aufgehoben', () => {
    expect(mit({ antwort: 'abgelehnt' }).satz).toBe('Die Steuerung hat die Grenze 60 kW nicht angenommen.');
    expect(mit({ antwort: 'ueberstimmt' }, {}, { ...M, quelle: 3, wirksamKw: 45 }).satz).toBe('Gerade gilt eine strengere Vorgabe vor Ort: 45 kW.');
    expect(bild({ wird_aufgehoben: true }).satz).toBe('Grenze wird aufgehoben.');
    expect(bild({}, { ...M, quelle: 2, wirksamKw: 45 }).satz).toBe('Der Direktvermarkter begrenzt auf 45 kW.');
  });

  it('PV und mehrere Motoren heißen „die Anlage“', () => {
    const b = bild({}, M, NOW, subjekt(false, 3));
    expect(b.satz).toBe('Die Anlage läuft ohne Grenze.');
    expect(subjekt(true, 2).Der).toBe('Die Anlage');
  });
});

describe('die Messung aus den Werten der Steuerung', () => {
  const je = (werte: Record<string, number>) => new Map(Object.entries(werte).map(([k, wert]) =>
    [k, { point_key: k, wert, zustand: 'aktuell', qualitaet: 'good', gemessen_am: um(13, 10), text: null } as unknown as AnlagensteuerungWert]));

  it('rechnet die Grenze des Netzbetreibers auf die installierte Leistung', () => {
    const m = messung(je({ 'erzeuger.a.p_erzeugung_w': 29_700, 'erzeuger.nb.n_bits': 7, 'erzeuger.nb.n_p_prozent': 30,
      'erzeuger.nb.n_seit_s': 1200, 'erzeuger.a.p_installiert_kw': 100, 'erzeuger.wirkung.quelle_p': 1 }), 80);
    expect(m).toMatchObject({ istKw: 29.7, netzKw: 30, netzSeit: um(12, 50), quelle: 1 });
  });

  it('ohne gültige Vorgabe und ohne Messung bleibt beides unbekannt', () => {
    expect(messung(je({ 'erzeuger.nb.n_bits': 2, 'erzeuger.nb.n_p_prozent': 30 }), 100)).toMatchObject({ istKw: null, netzKw: null });
    expect(messung(je({ 'erzeuger.nb.n_bits': 3, 'erzeuger.nb.n_p_prozent': 100 }), 100).netzKw).toBeNull();
  });
});

describe('das Blatt', () => {
  const b = (kw: number, bis: Date | null, ist: number | null = 80.5, r = REGLER) => glatt(blattBild(kw, bis, ist, r, MOTOR, NOW));
  const bis = new Date(2026, 11, 14, 17, 10);

  it('sagt, was passiert', () => {
    expect(b(60, bis)).toMatchObject({ gross: '60 kW', klein: '60 % von 100 kW', knopf: 'Auf 60 kW begrenzen', abstellen: false });
    expect(b(60, bis).passiert.map((x) => x.text)).toEqual([
      'Der Motor fährt in etwa einer Minute von 80,5 auf 60 kW herunter.',
      'Die Grenze gilt bis 17:10 Uhr, danach läuft er wieder ohne.',
      'Begrenzt der Netzbetreiber, geht er vor. Ihre Grenze wartet so lange.',
      'Den Gasspeicher misst VoltPilot hier nicht. Behalten Sie den Füllstand im Blick.',
    ]);
    expect(b(90, bis).passiert.slice(0, 2).map((x) => x.text)).toEqual([
      'Der Motor läuft weiter wie jetzt und geht nicht über 90 kW.', 'Die Grenze gilt bis 17:10 Uhr.']);
    expect(b(60, null).passiert[1].text).toBe('Die Grenze gilt, bis Sie sie aufheben.');
    expect(b(0, bis)).toMatchObject({ klein: 'Motor aus', knopf: 'Weiter', abstellen: true });
    expect(b(0, bis).passiert[0].text).toBe('Der Motor fährt herunter und stellt ab, bis 17:10 Uhr.');
    expect(b(0, null).passiert[0].text).toBe('Der Motor fährt herunter und stellt ab, bis Sie ihn wieder freigeben.');
    expect(b(100, bis)).toMatchObject({ klein: 'ohne Grenze', knopf: 'Ohne Grenze laufen' });
    expect(b(100, bis).passiert.map((x) => x.text)).toEqual(['Keine Grenze: Der Motor läuft, wie es die Steuerung vor Ort vorgibt.']);
  });

  it('kennt zwischen 0 und der Mindestlast keinen Wert', () => {
    expect([5, 19, 21, 39, 40, 55, 100].map((v) => einrasten(v, REGLER))).toEqual([0, 0, 40, 40, 40, 55, 100]);
    expect([tippen(60, -1, REGLER), tippen(40, -1, REGLER), tippen(0, 1, REGLER), tippen(100, 1, REGLER), tippen(0, -1, REGLER)]).toEqual([59, 0, 40, 100, 0]);
    const ohneAus = { ...REGLER, aus_erlaubt: false };
    expect([einrasten(5, ohneAus), tippen(40, -1, ohneAus)]).toEqual([40, 40]);
    expect(glatt(stufen(REGLER)).map((x) => x.text)).toEqual(['Aus', '50 %', '75 %', '100 %']);
    expect(glatt(stufen({ ...ohneAus, unten_kw: 20 })).map((x) => x.text)).toEqual(['25 %', '50 %', '75 %', '100 %']);
    expect([schrittKw(100), schrittKw(80), schrittKw(1000), schrittKw(30), schrittKw(8)]).toEqual([1, 1, 10, 0.5, 0.1]);
    expect([vorwahl(FREI), vorwahl({ ...FREI, grenze: GRENZE })]).toEqual([75, 60]);
  });

  it('rechnet die Dauer', () => {
    expect(ende('4h', '', NOW)).toEqual(bis);
    expect(ende('6uhr', '', NOW)).toEqual(new Date(2026, 11, 15, 6, 0));
    expect(ende('6uhr', '', new Date(2026, 11, 14, 2, 0))).toEqual(new Date(2026, 11, 14, 6, 0));
    expect(ende('zeit', '18:30', NOW)).toEqual(new Date(2026, 11, 14, 18, 30));
    expect(ende('zeit', '13:05', NOW)).toEqual(new Date(2026, 11, 15, 13, 5));
    expect(ende('zeit', '13:20', NOW)).toBeUndefined(); // unter 15 Minuten nimmt der Server nichts an
    expect([ende('zeit', '', NOW), ende('offen', '', NOW)]).toEqual([undefined, null]);
    expect(anfrage(60, '4h', bis)).toEqual({ wert_kw: 60, dauer_min: 240 });
    expect(anfrage(60, 'offen', null)).toEqual({ wert_kw: 60, ohne_ende: true });
    expect(anfrage(60, 'zeit', bis)).toEqual({ wert_kw: 60, endet_at: bis.toISOString() });
  });

  it('sagt im offenen Blatt, dass inzwischen gesperrt ist', () => {
    expect(blattGesperrt({ ...FREI, sperre: NB })).toBe('Der Netzbetreiber begrenzt gerade. Setzen geht erst wieder, wenn er freigibt.');
    expect(blattGesperrt({ ...FREI, box: { erreichbar: false, zuletzt: null } })).toContain('nicht erreichbar');
    expect(blattGesperrt(FREI)).toBeNull();
  });

  it('warnt vor dem Abstellen', () => {
    const a = glatt(abstellenBild(bis, 80.5, MOTOR, NOW));
    expect(a.warnung).toEqual({ fett: 'Der Motor startet von selbst wieder.',
      text: 'Um 17:10 Uhr oder früher, wenn die VoltPilot-Box ausfällt. Für Arbeiten am Motor schalten Sie ihn vor Ort ab und sichern ihn.' });
    expect(a.passiert.map((x) => x.text)).toEqual(['Der Motor fährt von 80,5 kW herunter und stellt ab.',
      'Das Gas bleibt im Speicher. Den Füllstand misst VoltPilot hier nicht: Behalten Sie ihn im Blick.',
      'Im Verlauf steht, wer abgestellt hat und wann.']);
    const offen = glatt(abstellenBild(null, 80.5, MOTOR, NOW));
    expect(offen.warnung.text).toMatch(/^Sobald Sie ihn freigeben oder früher, /);
    expect(offen.bis).toBe('bis Sie ihn wieder freigeben');
  });
});

describe('steigt', () => {
  const l = (s: number, kw: number | null) => ({ am: new Date(Date.UTC(2026, 11, 14, 12, 0, s)).toISOString(), kw });
  it('erst ab 2 % der vollen Leistung und nur zwischen zwei nahen Messungen', () => {
    expect(steigt(l(0, 50), l(10, 56), 100)).toBe(true);
    expect(steigt(l(0, 80), l(10, 81.5), 100)).toBe(false);
    expect(steigt(l(0, 56), l(10, 50), 100)).toBe(false);
    expect(steigt(l(0, 50), l(180, 80), 100)).toBe(false);
    expect(steigt(l(0, null), l(10, 80), 100)).toBe(false);
    expect(steigt(l(0, 50), l(10, 80), null)).toBe(false);
  });
});
