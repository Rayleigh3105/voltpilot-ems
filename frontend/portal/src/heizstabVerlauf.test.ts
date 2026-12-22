/**
 * Quelle der Absichten: Konzeptkarte VOE-257 „Heizstab-Verlauf", Variante B (Phasenspuren), vom Captain gewählt -
 * Kopfzahl und Satz, Spur je Phase mit Dauer, Ein-/Aus-Grund in der Ablesung, Lücke = „keine Daten" (nie „aus"),
 * Ereignisliste, Heizkalender, Pfeile bis 90 Tage. Die erwarteten Werte stehen im Test, nie aus dem Modul berechnet.
 */
import { describe, expect, it } from 'vitest';
import {
  ablesung, achse, beginnHinweis, berlinTag, dauerKopf, dauerLauf, dauerSpur, ereignisse, fensterTitel, jetztMinute,
  kalender, kannVor, kannZurueck, kopfZahlen, legende, spuren, tagNach, tagVerschieben, vorAufzeichnungMinute,
  type VerlaufTag,
} from './heizstabVerlauf';
import { NBSP } from './format';
import { FIXTURE_HEUTE, verlaufAntwort, zeit } from './test/heizstabVerlaufFixtures';

const di = () => verlaufAntwort(FIXTURE_HEUTE, 1).tage[0];
const opt = { toleranz: 0, vorAufzeichnung: 0, phasenKw: [2, 2, 2], bisMinute: null };
const m = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

describe('Kopfzahl', () => {
  it('nennt Dauer und den Satz mit angenommener Energie und dem Anteil aus Überschuss', () => {
    const k = kopfZahlen(di().summen);
    expect(k.dauer).toBe('3 h 03 min');
    expect(k.energie).toBe(`≈ 11,7${NBSP}kWh angenommen, davon 7,2${NBSP}kWh aus Überschuss`);
  });

  it('sagt „mindestens", wenn nicht jede Energie bekannt ist, und nie eine erfundene Zahl, wenn sie fehlt', () => {
    const s = di().summen;
    expect(kopfZahlen({ ...s, energieVollstaendig: false }).energie).toMatch(/^mindestens ≈ 11,7/);
    expect(kopfZahlen({ ...s, energieKwh: null }).energie).toBe('Energie nicht bekannt');
  });

  it('sagt an einem Tag ohne Heizzeit „Nicht geheizt" statt einer Null-Dauer', () => {
    const donnerstag = verlaufAntwort('2026-12-17', 1).tage[0];
    expect(kopfZahlen(donnerstag.summen)).toEqual({ dauer: 'Nicht geheizt', heizte: false, energie: null });
  });

  it('schreibt Dauern in der Form der Konzeptkarte', () => {
    expect(dauerKopf(45 * 60)).toBe('45 min');
    expect(dauerKopf(65 * 60)).toBe('1 h 05 min');
    expect(dauerSpur(183 * 60)).toBe('3:03 h');
    expect(dauerSpur(0)).toBe('–');
    expect(dauerLauf(zeit('2026-12-22', '11:40'), zeit('2026-12-22', '12:20'))).toBe('40 min');
    expect(dauerLauf(zeit('2026-12-22', '11:40'), zeit('2026-12-22', '11:40'))).toBe('unter 1 min');
  });
});

describe('Spuren je Phase', () => {
  const sp = spuren(di(), 3);

  it('legt Läufe gleichen Grunds zusammen, auch über Wechsel der übrigen Phasen', () => {
    // L1 lief nach 10:52 ununterbrochen: drei Abschnitte, ein Lauf.
    expect(sp[0].laeufe.map((l) => [l.quelle, l.vonMinute, l.bisMinute])).toEqual([
      ['hand', m('06:15'), m('07:00')],
      ['sonne', m('10:52'), m('13:10')],
    ]);
    // L2 pausierte 12:20-12:31 - zwei Läufe.
    expect(sp[1].laeufe.filter((l) => l.quelle === 'sonne').map((l) => [l.vonMinute, l.bisMinute])).toEqual([
      [m('11:40'), m('12:20')],
      [m('12:31'), m('13:10')],
    ]);
    expect(sp[2].laeufe).toHaveLength(1);
  });

  it('trägt die Dauer je Phase vom Server: 3:03 h, 2:04 h, 0:45 h', () => {
    expect(sp.map((s) => dauerSpur(s.sekunden))).toEqual(['3:03 h', '2:04 h', '0:45 h']);
  });

  it('nennt den Aus-Grund eines Handlaufs: der Stab kehrt zu Smart zurück', () => {
    expect(sp[2].laeufe[0].aus).toBe('Zurück zu Smart');
  });

  it('markiert den offenen Lauf als laufend, ohne Aus-Grund', () => {
    const l1 = sp[0].laeufe[1];
    expect(l1.offen).toBe(true);
    expect(l1.aus).toBeNull();
  });
});

describe('Ablesung', () => {
  const tag = di();
  const sp = spuren(tag, 3);

  it('liest einen Lauf mit Bereich, Phasen, angenommener Leistung, Ein- und Aus-Grund', () => {
    const a = ablesung(tag, sp[1], m('12:00'), opt)!;
    expect(a.art).toBe('ein');
    expect(a.titel).toBe('11:40–12:20 · 40 min');
    expect(a.zeilen.map((z) => z.text)).toEqual([
      `L1 + L2 an · 4,0${NBSP}kW angenommen`,
      'Ein: Überschuss reichte für 2 Phasen',
      'Aus: Netzbezug · eine Phase zurück',
    ]);
  });

  it('liest zwischen zwei Läufen „bestätigt aus" mit dem Grund des vorigen Laufs', () => {
    const a = ablesung(tag, sp[1], m('12:25'), opt)!;
    expect(a.art).toBe('aus');
    expect(a.titel).toBe('Aus seit 12:20');
    expect(a.zeilen.map((z) => z.text)).toEqual(['L2 bestätigt aus', 'Aus: Netzbezug · eine Phase zurück']);
  });

  it('liest eine Lücke als „keine Daten", nie als „aus" - auf jeder Spur', () => {
    for (const spur of sp) {
      const a = ablesung(tag, spur, m('03:20'), opt)!;
      expect(a.art).toBe('keineDaten');
      expect(a.titel).toBe('03:12–03:41 · 29 min');
      expect(a.zeilen[0].text).toBe('Keine Daten · Box offline');
    }
  });

  it('trifft einen schmalen Lauf auch daneben, solange er in der Toleranz liegt (Tippen am Telefon)', () => {
    const daneben = m('06:15') - 3;
    expect(ablesung(tag, sp[0], daneben, { ...opt, toleranz: 2 })!.art).toBe('aus');
    expect(ablesung(tag, sp[0], daneben, { ...opt, toleranz: 5 })!.art).toBe('ein');
  });

  it('liest nichts nach „jetzt" und vor dem Beginn der Aufzeichnung „keine Daten"', () => {
    expect(ablesung(tag, sp[0], m('15:00'), { ...opt, bisMinute: m('13:10') })).toBeNull();
    const vor = ablesung(tag, sp[0], m('02:00'), { ...opt, vorAufzeichnung: m('05:00') })!;
    expect(vor.art).toBe('vorAufzeichnung');
    expect(vor.titel).toBe('Keine Daten');
  });

  it('lässt die Leistung weg, wenn die Nennleistung einer Phase unbekannt ist', () => {
    const a = ablesung(tag, sp[1], m('12:00'), { ...opt, phasenKw: null })!;
    expect(a.zeilen[0].text).toBe('L1 + L2 an');
  });
});

describe('Ereignisse', () => {
  it('führt Box offline, Hand und zurück zu Smart in der Reihenfolge des Tages', () => {
    expect(ereignisse(di(), 3).map((e) => `${e.uhr} ${e.text}`)).toEqual([
      '03:12 29 min ohne Daten · Box offline',
      '06:15 Von Hand: alle Phasen an',
      '07:00 Zurück zu Smart',
    ]);
  });

  it('nennt die Phasen eines Handeingriffs, wenn nicht alle liefen', () => {
    const t: VerlaufTag = {
      ...di(),
      abschnitte: [{ ...di().abschnitte[0], phasen: [1, 3], stufe: 2 }],
      luecken: [],
    };
    expect(ereignisse(t, 3)[0].text).toBe('Von Hand: L1 + L3 an');
  });

  it('listet keine Lücke, die vor dem Beginn der Aufzeichnung liegt', () => {
    expect(ereignisse(di(), 3, m('04:00')).map((e) => e.uhr)).toEqual(['06:15', '07:00']);
  });
});

describe('Heizkalender (7 Tage)', () => {
  const zeilen = kalender(verlaufAntwort(FIXTURE_HEUTE, 7), FIXTURE_HEUTE);

  it('hat eine Zeile je Tag mit der Dauer rechts, einen leeren Tag als „–"', () => {
    expect(zeilen.map((z) => `${z.beschriftung} ${z.dauer}`)).toEqual([
      'Mi 16. 1:55 h', 'Do 17. –', 'Fr 18. 2:50 h', 'Sa 19. 1:55 h', 'So 20. 0:30 h', 'Mo 21. 3:45 h', 'Di 22. 3:03 h',
    ]);
  });

  it('zeigt den leeren Donnerstag als „nicht geheizt" - ohne Lücke, die Box war online', () => {
    const don = zeilen[1];
    expect(don.stuecke).toEqual([]);
    expect(don.luecken).toEqual([]);
    expect(don.satz).toBe('Do 17. Dez.: nicht geheizt');
  });

  it('hebt heute hervor und trägt Lücken in die Zeile', () => {
    expect(zeilen.map((z) => z.heute)).toEqual([false, false, false, false, false, false, true]);
    expect(zeilen[6].luecken).toEqual([{ vonMinute: m('03:12'), bisMinute: m('03:41') }]);
  });

  it('färbt einen Abendlauf von Hand und die Sonne am selben Tag getrennt', () => {
    expect(zeilen[3].stuecke.map((s) => s.quelle)).toEqual(['sonne', 'hand']);
  });

  it('fasst das 7-Tage-Fenster in der Kopfzahl: 13 h 58 min', () => {
    expect(kopfZahlen(verlaufAntwort(FIXTURE_HEUTE, 7).summen).dauer).toBe('13 h 58 min');
  });

  it('legt die Legende aus den Gründen, die im Fenster vorkommen', () => {
    expect(legende(verlaufAntwort(FIXTURE_HEUTE, 7))).toEqual({ quellen: ['sonne', 'hand'], keineDaten: true });
    expect(legende(verlaufAntwort('2026-12-21', 1))).toEqual({ quellen: ['sonne'], keineDaten: false });
  });
});

describe('Fenster und Pfeile', () => {
  it('titelt Tag und Woche wie die Konzeptkarte', () => {
    expect(fensterTitel('2026-12-22', 1, '2026-12-22')).toBe('Heute, Di 22. Dez.');
    expect(fensterTitel('2026-12-21', 1, '2026-12-22')).toBe('Mo 21. Dez.');
    expect(fensterTitel('2026-12-22', 7, '2026-12-22')).toBe('16.–22. Dez.');
    expect(fensterTitel('2026-12-03', 7, '2026-12-22')).toBe('27. Nov.–3. Dez.');
  });

  it('geht höchstens 90 Tage zurück und nie in die Zukunft', () => {
    const heute = '2026-12-22';
    expect(kannVor(heute, heute)).toBe(false);
    expect(kannVor('2026-12-21', heute)).toBe(true);
    expect(kannZurueck('2026-09-23', 1, heute)).toBe(false); // 90 Tage = 23. Sept.
    expect(kannZurueck('2026-09-24', 1, heute)).toBe(true);
    expect(tagNach('2026-09-30', 7, -1, heute)).toBe('2026-09-23');
    expect(tagNach('2026-12-20', 7, 1, heute)).toBe(heute);
    expect(tagVerschieben('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('rechnet den Berliner Tag, nicht den UTC-Tag', () => {
    expect(berlinTag(new Date('2026-12-21T23:30:00Z'))).toBe('2026-12-22');
  });
});

describe('Achse', () => {
  it('setzt die Ticks an die Uhrzeiten und rückt sie an einem 25-Stunden-Tag', () => {
    expect(achse(di()).map((t) => t.minute)).toEqual([0, 360, 720, 1080, 1440]);
    // Umstellung auf Winterzeit 2026-10-25: 02:00-03:00 gibt es zweimal, der Tag hat 25 Stunden.
    const umstell = { beginn: '2026-10-24T22:00:00.000Z', minuten: 1500 } as VerlaufTag;
    expect(achse(umstell).map((t) => t.minute)).toEqual([0, 420, 780, 1140, 1500]);
  });

  it('setzt „jetzt" nur auf den heutigen Tag', () => {
    const jetzt = new Date(zeit(FIXTURE_HEUTE, '13:10'));
    expect(jetztMinute(di(), jetzt)).toBe(m('13:10'));
    expect(jetztMinute(verlaufAntwort('2026-12-21', 1).tage[0], jetzt)).toBeNull();
  });
});

describe('Beginn der Aufzeichnung', () => {
  it('hat einen Hinweis, solange das Fenster Tage vor dem Beginn enthält', () => {
    expect(beginnHinweis(verlaufAntwort(FIXTURE_HEUTE, 7))).toBeNull();
    const v = verlaufAntwort('2026-12-18', 7);
    expect(beginnHinweis(v)).toBe('Der Verlauf beginnt am 16. Dez.');
    expect(beginnHinweis({ ...v, aufzeichnungSeit: null })).toMatch(/^Der Verlauf beginnt, sobald/);
  });

  it('bestimmt die Minute, ab der der Tag Daten hat', () => {
    const t = di();
    expect(vorAufzeichnungMinute(t, null)).toBe(1440);
    expect(vorAufzeichnungMinute(t, zeit(FIXTURE_HEUTE, '05:30'))).toBe(m('05:30'));
    expect(vorAufzeichnungMinute(t, zeit('2026-12-10', '05:30'))).toBe(0);
    expect(vorAufzeichnungMinute({ ...t, aufgezeichnet: false }, zeit('2026-12-23', '05:30'))).toBe(1440);
  });
});
