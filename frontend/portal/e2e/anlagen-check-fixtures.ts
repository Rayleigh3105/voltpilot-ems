/**
 * Gestellte Antworten für den Anlagen-Check (Bedienkonzept vp-privatkunde-bedienkonzept §6, BK-4/BK-5/BK-7 = A) -
 * fiktiv, nur für Bühnen (`cockpit-privat`, `unterverteilung`). Die Urteile hier sind ausgedacht, nicht gerechnet:
 * gerechnet wird auf dem Server (`AnlagenCheckRegel`, Vektoren `anlagencheck/regel-vektoren.json`).
 *
 * `?solar=` gut | warn | eine | sonne | fehlt | abgeregelt | frueh | aus (Standard: keine Antwort = keine Kachel)
 * `?einheiten=wr` nennt die Einheiten wie die Wechselrichter einer Beobachtungs-Anlage (Kaco 1–3, PIKO), sonst
 * Dach Scheune · Dach Wohnhaus · Carport. `?wr=` viele | ruhig | zwei | schweigt (Karte „Wechselrichter im Vergleich“),
 * `?quoten=1` (Erwartungsquoten der Übersicht). `?bilanz=` normal | wenig | ohnekap | schlecht | aus.
 * `?befund=` nichts | weniger | nichts-gestern (PV-Befund der Kachel; `nichts-gestern` begann gestern 14:00 Uhr).
 */
import type { AnlagenCheck, AnlagenCheckQuote, AnlagenCheckVergleichEinheit, AnlagenCheckEinheit, AnlagenCheckGesamt, AnlagenCheckZeitraum, SpeicherBilanz, SpeicherGesundheit } from '../src/api';
import { anlagenCheckApi } from '../src/anlagenCheckApi';
import { pvBefundApi } from '../src/pvBefundApi';

type Fall = 'gut' | 'warn' | 'eine' | 'sonne' | 'fehlt' | 'abgeregelt' | 'frueh';
type Bilanz = 'normal' | 'wenig' | 'ohnekap' | 'schlecht';

interface Einheit {
  id: string;
  name: string;
  /** erwartete kWh an einem mittleren Tag */
  erwartet: number;
}

const WR: Einheit[] = [
  { id: 'e-kaco1', name: 'Kaco 1', erwartet: 52 },
  { id: 'e-kaco2', name: 'Kaco 2', erwartet: 52 },
  { id: 'e-kaco3', name: 'Kaco 3', erwartet: 36 },
  { id: 'e-piko', name: 'PIKO', erwartet: 52 },
];
const DAECHER: Einheit[] = [
  { id: 'e-scheune', name: 'Dach Scheune', erwartet: 22 },
  { id: 'e-wohnhaus', name: 'Dach Wohnhaus', erwartet: 11 },
  { id: 'e-carport', name: 'Carport', erwartet: 4.4 },
];

const ISO = (d: Date) => d.toISOString().slice(0, 10);
const plus = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return ISO(d);
};
/** Der Berliner Tag einer Uhrzeit (Bühnen laufen mit fester Uhr). */
const berlinTag = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d);
/** Der Zeitpunkt einer Berliner Uhrzeit (`14:00`) an einem Tag, Sommer- oder Winterzeit. */
function berlinUm(iso: string, uhr: string): Date {
  const lies = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  const d = ['+01:00', '+02:00'].map((o) => new Date(`${iso}T${uhr}:00${o}`)).find((x) => lies.format(x) === uhr);
  if (!d) throw new Error(`keine Berliner Zeit ${iso} ${uhr}`);
  return d;
}

/** Wetter des Tages (0,4…1,1) - fest, damit die Säulen stehen wie im Bild. */
const WETTER = [0.78, 0.82, 1.0, 0.98, 0.8, 1.04, 0.56];
const wetter = (iso: string) => WETTER[new Date(`${iso}T12:00:00Z`).getUTCDay()];

/** Verhältnis gemessen/erwartet je Einheit und Tag im Fall. */
function verhaeltnis(fall: Fall, i: number, n: number, tagIndex: number): number | null {
  const basis = [1.01, 0.98, 0.99, 1.0][i % 4];
  // Die abfallende Einheit: bei vier Wechselrichtern Kaco 3, sonst die letzte (Carport).
  const letzte = n === 4 ? i === 2 : i === n - 1;
  if (fall === 'warn' && letzte) return tagIndex >= 2 ? 0.68 : 0.97; // ab dem dritten Tag weniger
  if (fall === 'fehlt' && letzte && tagIndex >= 1) return null; // keine Werte mehr
  return basis;
}

function zeitraumFenster(z: AnlagenCheckZeitraum['z'], at: string): { von: string; bis: string } {
  const d = new Date(`${at}T12:00:00Z`);
  if (z === 'tag') return { von: at, bis: at };
  if (z === 'woche') {
    const wd = (d.getUTCDay() + 6) % 7;
    const von = plus(at, -wd);
    return { von, bis: plus(von, 6) };
  }
  if (z === 'monat') {
    const von = `${at.slice(0, 7)}-01`;
    const n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return { von, bis: plus(von, n - 1) };
  }
  return { von: `${at.slice(0, 4)}-01-01`, bis: `${at.slice(0, 4)}-12-31` };
}

function gesamtVon(fall: Fall): AnlagenCheckGesamt {
  return fall === 'warn' ? 'weniger' : fall === 'fehlt' ? 'messwerte_fehlen' : fall === 'sonne' ? 'zu_wenig_sonne'
    : fall === 'frueh' ? 'noch_zu_frueh' : 'wie_erwartet';
}

/** Die Antwort des Anlagen-Checks für einen Fall. */
export function anlagenCheckFixture(fall: Fall, namen: 'wr' | 'daecher', z: AnlagenCheckZeitraum['z'] | undefined, at: string | undefined, jetzt: Date): AnlagenCheck {
  const ganze = fall === 'eine';
  const einheiten: Einheit[] = ganze ? [{ id: 'anlage', name: 'Ganze Anlage', erwartet: 18 }] : namen === 'wr' ? WR : DAECHER;
  const heute = berlinTag(jetzt);
  const gestern = plus(heute, -1);
  const fensterTage = ganze ? 14 : fall === 'sonne' ? 14 : 7;
  const kVon = plus(gestern, -(fensterTage - 1));
  const gesamt = gesamtVon(fall);
  const ohneUrteil = fall === 'sonne' || fall === 'frueh';

  const zeile = (e: Einheit, i: number, von: string, bis: string, gewertet: boolean): AnlagenCheckEinheit => {
    let gem = 0;
    let erw = 0;
    let keineWerteSeit: string | null = null;
    let wenigerSeit: string | null = null;
    let tage = 0;
    for (let d = von, k = 0; d <= bis; d = plus(d, 1), k += 1) {
      const e1 = e.erwartet * wetter(d) * (fall === 'sonne' ? 0.25 : 1);
      const v = verhaeltnis(fall, i, einheiten.length, k);
      erw += e1;
      if (v == null) {
        keineWerteSeit ??= d;
        continue;
      }
      if (fall === 'warn' && v < 0.8) wenigerSeit ??= d;
      gem += e1 * v;
      tage += 1;
    }
    const istWarn = fall === 'warn' && (einheiten.length === 4 ? i === 2 : i === einheiten.length - 1);
    const fehlt = fall === 'fehlt' && keineWerteSeit != null;
    return {
      id: e.id,
      name: e.name,
      gemessenKwh: Math.round(gem * 10) / 10,
      erwartetKwh: Math.round(erw * 10) / 10,
      verhaeltnis: ohneUrteil || fehlt || !gewertet ? null : Math.round((gem / erw) * 100) / 100,
      zustand: !gewertet ? 'offen' : fehlt ? 'fehlt' : ohneUrteil ? 'offen' : istWarn ? 'weniger' : 'wie_erwartet',
      keineWerteSeit: fehlt ? keineWerteSeit : null,
      wenigerSeit: istWarn ? wenigerSeit : null,
      gewerteteTage: tage,
    };
  };

  let zeitraum: AnlagenCheckZeitraum | null = null;
  if (z && at) {
    const { von, bis } = zeitraumFenster(z, at);
    const abgeschlossen = bis < gestern ? bis : gestern;
    if (abgeschlossen < von) {
      zeitraum = { z, von, bis, bisAbgeschlossen: null, gemessenKwh: null, erwartetKwh: null, gesamt: null, sonnenTage: 0, abgeregelteTage: 0,
        einheiten: einheiten.map((e) => ({ id: e.id, name: e.name, gemessenKwh: null, erwartetKwh: null, verhaeltnis: null, zustand: 'offen', keineWerteSeit: null, wenigerSeit: null, gewerteteTage: 0 })),
        eimer: z === 'jahr' ? 'monat' : 'tag', saeulen: [] };
    } else {
      const zeilen = einheiten.map((e, i) => zeile(e, i, von, abgeschlossen, z !== 'tag'));
      const saeulen: AnlagenCheckZeitraum['saeulen'] = [];
      for (let d = von, k = 0; d <= abgeschlossen; d = plus(d, 1), k += 1) {
        const key = z === 'jahr' ? `${d.slice(0, 7)}-01` : d;
        let s = saeulen.find((x) => x.start === key);
        if (!s) {
          s = { start: key, kwh: einheiten.map(() => null) };
          saeulen.push(s);
        }
        einheiten.forEach((e, i) => {
          const v = verhaeltnis(fall, i, einheiten.length, k);
          if (v == null) return;
          s!.kwh[i] = Math.round(((s!.kwh[i] ?? 0) + e.erwartet * wetter(d) * v) * 10) / 10;
        });
      }
      zeitraum = {
        z, von, bis, bisAbgeschlossen: abgeschlossen,
        gemessenKwh: Math.round(zeilen.reduce((a, x) => a + (x.gemessenKwh ?? 0), 0) * 10) / 10,
        erwartetKwh: Math.round(zeilen.reduce((a, x) => a + (x.erwartetKwh ?? 0), 0) * 10) / 10,
        gesamt: z === 'tag' ? null : gesamt,
        sonnenTage: fall === 'abgeregelt' ? 5 : 7,
        abgeregelteTage: fall === 'abgeregelt' ? 2 : 0,
        einheiten: zeilen,
        eimer: z === 'jahr' ? 'monat' : 'tag',
        saeulen,
      };
    }
  }

  return {
    pv: true,
    modus: ganze ? 'ganze_anlage' : 'einheiten',
    kachel: {
      gesamt,
      von: kVon,
      bis: gestern,
      fensterTage,
      sonnenTage: fall === 'sonne' ? 2 : fall === 'frueh' ? 1 : fall === 'abgeregelt' ? 5 : fensterTage,
      abgeregelteTage: fall === 'abgeregelt' ? 2 : 0,
      einheiten: einheiten.map((e, i) => zeile(e, i, kVon, gestern, true)),
    },
    zeitraum,
    ohneGeraet: [],
  };
}

export type Gesundheit = 'sicher' | 'unsicher' | 'abfall' | 'wenig' | 'pruefen' | 'alt';

/** Die Karte „Gesundheit“ für einen Fall, 20 kWh eingetragen (Zahlen aus den Bildern des Konzepts). */
export function gesundheitFixture(fall: Gesundheit, jetzt: Date): SpeicherGesundheit {
  const heute = berlinTag(jetzt);
  const reihe = fall === 'abfall'
    ? [0.93, 0.93, 0.92, 0.92, 0.91, 0.9, 0.88, 0.86, 0.83, 0.81, 0.8, 0.79]
    : fall === 'wenig' ? Array<null>(12).fill(null)
      : [0.94, null, 0.95, 0.94, 0.95, 0.94, 0.94, 0.93, 0.94, 0.93, 0.93, 0.93];
  const verlauf = reihe.map((anteil, i) => {
    const d = new Date(`${heute.slice(0, 7)}-15T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 12 + i);
    return { monat: ISO(d).slice(0, 7), anteil };
  });
  const basis: SpeicherGesundheit = {
    zustand: 'sicher', anteil: 0.93, kwh: 18.6, nennKwh: 20, plusMinus: 2, zyklen: 19, stand: plus(heute, -1),
    springt: false, vergleich: null, vorJahr: false, stabilSeit: verlauf[2].monat, vomGeraet: 0.97, verlauf,
  };
  if (fall === 'wenig') return { ...basis, zustand: 'wenig', anteil: null, kwh: null, plusMinus: null, zyklen: 3, stabilSeit: null, vomGeraet: null };
  if (fall === 'abfall') return { ...basis, zustand: 'abfall', anteil: 0.79, kwh: 15.8, zyklen: 23, vergleich: 0.93, vorJahr: true, stabilSeit: null };
  if (fall === 'unsicher') return { ...basis, zustand: 'unsicher', anteil: 0.88, kwh: 17.6, plusMinus: 8, springt: true, stabilSeit: null, vomGeraet: null };
  if (fall === 'pruefen') return { ...basis, zustand: 'pruefen', anteil: null, kwh: 22.6, stabilSeit: null };
  if (fall === 'alt') return { ...basis, stand: plus(heute, -40), stabilSeit: null };
  return basis;
}

/** Die Speicher-Bilanz für einen Fall (Zahlen aus den Bildern des Konzepts). */
export function speicherBilanzFixture(fall: Bilanz, jetzt: Date): SpeicherBilanz {
  const heute = berlinTag(jetzt);
  const monate = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(`${heute.slice(0, 7)}-15T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 12 + i);
    const wg = [0.9, 0.91, 0.92, 0.91, 0.9, 0.91, 0.92, 0.92, 0.91, 0.9, 0.91, 0.91][i];
    return { monat: ISO(d).slice(0, 7), hineinKwh: 210 + i * 3, herausKwh: Math.round((210 + i * 3) * wg), wirkungsgrad: wg, vollzyklen: fall === 'ohnekap' ? null : 19 + (i % 3) };
  });
  const basis: SpeicherBilanz = {
    zustand: 'normal', von: plus(heute, -30), bis: plus(heute, -1), fensterTage: 30, tageMitDaten: 30,
    hineinKwh: 212.4, herausKwh: 193.1, ausgleichKwh: 0.4, wirkungsgrad: 0.911, verlustKwh: 18.9,
    vollzyklen: 19.3, vollzyklenSeitBeginn: 412.2, kapazitaetKwh: 10, vergleichMin: 0.9, vergleichMax: 0.92,
    vergleichMonate: 12, satz: 'unauffaellig', monate, gesundheit: null,
  };
  if (fall === 'wenig') {
    return { ...basis, zustand: 'wenig', hineinKwh: 14.2, herausKwh: 9.8, wirkungsgrad: null, verlustKwh: null, vollzyklen: 1, vollzyklenSeitBeginn: 1, satz: null, vergleichMin: null, vergleichMax: null, vergleichMonate: 0, monate: [] };
  }
  if (fall === 'ohnekap') {
    return { ...basis, fensterTage: 90, von: plus(heute, -90), kapazitaetKwh: null, vollzyklen: null, vollzyklenSeitBeginn: null, ausgleichKwh: null };
  }
  if (fall === 'schlecht') {
    return { ...basis, hineinKwh: 204.3, herausKwh: 159.2, wirkungsgrad: 0.78, verlustKwh: 45.1, vollzyklen: 15.9, vollzyklenSeitBeginn: 428.3, satz: 'niedriger' };
  }
  return basis;
}

type WrFall = 'viele' | 'ruhig' | 'zwei' | 'schweigt';

/**
 * „Wechselrichter im Vergleich“: zwölf Wechselrichter wie im Vorschaubild des Konzepts - WR 07 fällt ab dem
 * 11. Tag auf 87 %, WR 03 liefert gestern 60 %, bei WR 04 fehlt ein Tag, ein Tag ist für alle abgeregelt.
 * Die Zahlen sind ausgedacht, nicht gerechnet (gerechnet wird in `AnlagenCheckService.vergleich`).
 */
export function vergleichFixture(fall: WrFall, jetzt: Date): AnlagenCheck {
  const heute = berlinTag(jetzt);
  const bis = plus(heute, -1);
  const von = plus(bis, -13);
  const n = fall === 'zwei' ? 2 : 12;
  const einheiten: AnlagenCheckVergleichEinheit[] = Array.from({ length: n }, (_, i) => {
    const nr = String(i + 1).padStart(2, '0');
    const tage = Array.from({ length: 14 }, (_, k) => {
      const tag = plus(von, k);
      const erw = Math.round(48 * wetter(tag) * 10) / 10;
      if (k === 5) return { tag, art: 'abgeregelt' as const, gemessenKwh: Math.round(erw * 0.7 * 10) / 10, erwartetKwh: erw };
      let v = 0.99 + ((i + k) % 3) * 0.005;
      if (fall === 'viele') {
        if (nr === '07' && k >= 8) v = [0.82, 0.8, 0.7, 0.68, 0.72, 0.66][k - 8];
        if (nr === '03' && k === 13) v = 0.6;
        if (nr === '04' && k === 11) return { tag, art: 'luecke' as const, gemessenKwh: null, erwartetKwh: erw };
      }
      if (fall === 'schweigt' && nr === '05' && k >= 10) return { tag, art: 'luecke' as const, gemessenKwh: null, erwartetKwh: erw };
      return { tag, art: 'wert' as const, gemessenKwh: Math.round(erw * v * 10) / 10, erwartetKwh: erw };
    });
    const schlecht = fall === 'viele' && nr === '07';
    const stumm = fall === 'schweigt' && nr === '05';
    return {
      id: `wr-${nr}`,
      name: `WR ${nr}`,
      komponente: `komp-${nr}`,
      verhaeltnis: stumm ? null : schlecht ? 0.87 : fall === 'viele' && nr === '03' ? 0.97 : 0.99,
      zustand: stumm ? 'fehlt' : schlecht ? 'weniger' : 'wie_erwartet',
      wenigerSeit: schlecht ? plus(von, 8) : null,
      tage,
    };
  });
  const basis = anlagenCheckFixture('gut', 'wr', undefined, undefined, jetzt);
  return { ...basis, vergleich: fall === 'zwei' ? null : { von, bis, einheiten } };
}

/** Die Quoten der Übersicht: je Anlage eine ausgedachte Erwartungsquote; `unbekannt` fehlt ganz, `leer` hat kein Urteil. */
export function quotenFixture(ids: readonly string[]): { quoten: AnlagenCheckQuote[] } {
  const werte: (number | null)[] = [0.97, 0.83, null, 1.0, 0.91];
  return {
    quoten: ids.map((siteId, i) => ({ siteId, quote: werte[i % werte.length], gesamt: werte[i % werte.length] == null ? 'zu_wenig_sonne' : 'wie_erwartet' })),
  };
}

/** Hängt die gestellten Antworten an `anlagenCheckApi`, wenn die Adresse einen Fall nennt. */
export function installAnlagenCheck(): void {
  const api = anlagenCheckApi as unknown as Record<string, unknown>;
  const q = new URLSearchParams(location.search);
  const solar = q.get('solar');
  const namen = q.get('einheiten') === 'wr' ? 'wr' : 'daecher';
  const faelle: Fall[] = ['gut', 'warn', 'eine', 'sonne', 'fehlt', 'abgeregelt', 'frueh'];
  if (solar && (faelle as string[]).includes(solar)) {
    api.anlagenCheck = async (_site: string, z?: AnlagenCheckZeitraum['z'], at?: string) =>
      anlagenCheckFixture(solar as Fall, namen, z, at, new Date());
  } else if (solar === 'aus') {
    api.anlagenCheck = async () => ({ pv: false, modus: 'ganze_anlage', kachel: null, zeitraum: null, ohneGeraet: [] });
  }
  const wr = q.get('wr');
  if (wr === 'viele' || wr === 'ruhig' || wr === 'zwei' || wr === 'schweigt') {
    api.vergleich = async () => vergleichFixture(wr, new Date());
  }
  if (q.get('quoten') === '1') api.quoten = async (ids: readonly string[]) => quotenFixture(ids);
  const befund = q.get('befund');
  if (befund === 'nichts-gestern') {
    // Kaco 3 liefert seit gestern 14:00 Uhr nichts; der Server summiert den Verlust beider Tage.
    const seit = berlinUm(plus(berlinTag(new Date()), -1), '14:00');
    (pvBefundApi as unknown as Record<string, unknown>).befunde = async () => ({
      befunde: [{ art: 'liefert_nichts', einheitName: 'Kaco 3', seit: seit.toISOString(), erwartetKw: 6.1, verlustKwh: 18.9, verlustEur: 3.3, ursachen: ['netz_oder_sicherung', 'geraet_stoerung'], geraet: { boxRef: 'VP-DEMO-1' } }],
    });
  }
  if (befund === 'nichts' || befund === 'weniger') {
    const jetzt = new Date();
    const seit = new Date(jetzt.getTime() - 95 * 60_000);
    (pvBefundApi as unknown as Record<string, unknown>).befunde = async () => ({
      befunde: [
        befund === 'nichts'
          ? { art: 'liefert_nichts', einheitName: 'Kaco 3', seit: seit.toISOString(), erwartetKw: 14.2, verlustKwh: 35.4, verlustEur: 6.2, ursachen: ['netz_oder_sicherung', 'geraet_stoerung'], geraet: { boxRef: 'VP-DEMO-1' } }
          : { art: 'unter_erwartung', einheitName: 'Kaco 3', seit: seit.toISOString(), erwartetKw: null, verlustKwh: 12.6, verlustEur: 2.1, ursachen: ['verschmutzung_verschattung'], geraet: { boxRef: 'VP-DEMO-1' } },
      ],
    });
  }
  const bilanz = q.get('bilanz');
  if (bilanz && ['normal', 'wenig', 'ohnekap', 'schlecht'].includes(bilanz)) {
    api.speicherBilanz = async () => {
      const b = speicherBilanzFixture(bilanz as Bilanz, new Date());
      const fall = q.get('gesundheit') as Gesundheit | null;
      return fall ? { ...b, kapazitaetKwh: 20, gesundheit: gesundheitFixture(fall, new Date()) } : b;
    };
  }
}
