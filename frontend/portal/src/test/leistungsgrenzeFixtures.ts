/**
 * „Leistung begrenzen“ in den Lagen aus Anhang C des Konzepts vom 14.12.2026: ein Gasmotor mit 100 kW an einer
 * Anlagensteuerung, der Netzbetreiber über die Leitstelle, kein Direktvermarkter. Alle Zahlen und Namen sind Beispiele.
 */
import type { Anlagensteuerung, AnlagensteuerungWerte, ErzeugerVorgabe, ErzeugerVorgabenHeute, Koppelbild, NetzVermarktung } from '../api';
import { einheitPunkt, ERZEUGER_PUNKT as P, type ErzeugerJetzt } from '../erzeuger';
import type { GrenzeVonHand, Leistungsgrenze } from '../leistungBegrenzenApi';
import { engelhardt, engelhardtNv, engelhardtWerte, GERAET_ENGELHARDT, JETZT, koppelbildEngelhardt } from './anlagensteuerungFixtures';
import { erzeugerBeispiel } from './erzeugerFixtures';

export const GRENZE_LAGEN = [
  'frei', 'gesendet', 'faehrt', 'folgt', 'ohne-ende', 'gesperrt', 'wartet', 'strenger', 'not-aus', 'not-aus-ohne', 'abgestellt',
  'box-weg', 'box-weg-ohne', 'schalt-test', 'mindestlast', 'veraltet', 'abgelehnt',
] as const;
export type GrenzeLage = (typeof GRENZE_LAGEN)[number];

interface L { ist: number; z: 0 | 2 | 3; netz?: number; notAus?: true; wert?: number; bis?: number | null; antwort?: GrenzeVonHand['antwort']; vor?: number }
/** `ist` in kW, `z` der Zustand im Bild (0 aus, 2 läuft, 3 läuft begrenzt), `bis` und `vor` in Minuten ab jetzt. */
const LAGEN: Record<GrenzeLage, L> = {
  frei: { ist: 80.5, z: 2 },
  gesendet: { ist: 80.5, z: 2, wert: 60, bis: 240, antwort: 'offen', vor: 0 },
  faehrt: { ist: 68.6, z: 3, wert: 60, bis: 240, vor: 0 },
  folgt: { ist: 59.7, z: 3, wert: 60, bis: 290, vor: 185 },
  'ohne-ende': { ist: 59.7, z: 3, wert: 60, bis: null, vor: 185 },
  gesperrt: { ist: 29.7, z: 3, netz: 30 },
  wartet: { ist: 29.7, z: 3, netz: 30, wert: 60, bis: 180, antwort: 'ueberstimmt', vor: 60 },
  strenger: { ist: 19.8, z: 3, netz: 30, wert: 20, bis: 180, vor: 60 },
  'not-aus': { ist: 0, z: 0, netz: 0, notAus: true, wert: 60, bis: 180, antwort: 'ueberstimmt', vor: 60 },
  'not-aus-ohne': { ist: 0, z: 0, netz: 0, notAus: true },
  abgestellt: { ist: 0, z: 0, wert: 0, bis: 180, vor: 60 },
  'box-weg': { ist: 59.7, z: 3, wert: 60, bis: 180, vor: 60 },
  'box-weg-ohne': { ist: 80.5, z: 2 },
  'schalt-test': { ist: 80.5, z: 2 },
  mindestlast: { ist: 80.5, z: 2 },
  veraltet: { ist: 80.5, z: 2 },
  abgelehnt: { ist: 80.5, z: 2, wert: 60, bis: 180, antwort: 'abgelehnt', vor: 60 },
};

/** Die Leistung des Motors in dieser Lage, in kW. */
export const grenzeIstKw = (lage: GrenzeLage): number => LAGEN[lage].ist;

const PERSON = 'Alex Beispiel';

export function leistungsgrenzeBeispiel(lage: GrenzeLage, now: Date): Leistungsgrenze {
  const l = LAGEN[lage];
  const min = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();
  const boxWeg = lage.startsWith('box-weg');
  const ohneRegler = lage === 'schalt-test';
  const grund = ohneRegler ? 'nicht_freigegeben' : lage === 'mindestlast' ? 'mindestlast_fehlt' : null;
  return {
    moeglich: grund == null,
    grund,
    freigegeben: !ohneRegler,
    regler: ohneRegler ? null : {
      voll_kw: 100, unten_kw: lage === 'mindestlast' ? 0 : 40, aus_erlaubt: lage !== 'mindestlast', motor: true,
      mindestlast_kw: lage === 'mindestlast' ? null : 40, abstellen_bestaetigt: lage !== 'mindestlast',
    },
    sperre: l.notAus ? { gesperrt: true, grund: 'not_aus' } : l.netz != null ? { gesperrt: true, grund: 'netzbetreiber' }
      : boxWeg || lage === 'veraltet' ? { gesperrt: true, grund: 'unbekannt' } : { gesperrt: false, grund: null },
    grenze: l.wert == null ? null : {
      id: 'grenze-1', wert_kw: l.wert, gesetzt_at: min(-(l.vor ?? 0)), gesetzt_von: PERSON,
      gilt_bis: l.bis == null ? null : min(l.bis), gesendet_at: min(-Math.min(l.vor ?? 0, 5)),
      box_haelt_bis: min(Math.min(l.bis ?? 240, 235)), antwort: l.antwort ?? 'angenommen', urteil: null,
    },
    wird_aufgehoben: false,
    box: { erreichbar: !boxWeg, zuletzt: min(boxWeg ? -8 : 0) },
  };
}

/** Die Werte der Steuerung zu derselben Lage, gelesen vor fünf Sekunden (ohne Box vor acht Minuten). */
export function grenzeWerte(lage: GrenzeLage, now: Date): AnlagensteuerungWerte {
  const l = LAGEN[lage];
  const grenze = Math.min(l.netz ?? 100, l.antwort === 'offen' || l.antwort === 'abgelehnt' ? 100 : l.wert ?? 100);
  const setzt: Record<string, number | null> = {
    'erzeuger.a.p_erzeugung_w': l.ist * 1000, 'erzeuger.a.anlage_zustand': l.z, 'erzeuger.a.p_installiert_kw': 100,
    'erzeuger.nb.n_bits': l.notAus ? 0b1011 : l.netz != null ? 0b0111 : 0b0011, 'erzeuger.nb.n_p_prozent': l.netz ?? 100,
    'erzeuger.nb.n_seit_s': l.netz != null ? 1200 : 0, 'erzeuger.dv.d_kanal': 0, 'erzeuger.dv.d_bits': 0,
    'erzeuger.wirkung.quelle_p': l.netz != null && (l.wert == null || l.wert > l.netz || l.notAus) ? 1 : 0,
    'erzeuger.wirkung.p_grenze_w': grenze * 1000, 'erzeuger.wirkung.s_bits': 0b11,
    'erzeuger.te[1].t_bits': 0b0011, 'erzeuger.te[1].t_zustand': l.z, 'erzeuger.te[1].t_p_ist_w': l.ist * 1000,
    'erzeuger.te[1].t_p_soll_w': grenze * 1000,
  };
  const basis = engelhardtWerte('frei');
  const alt = lage.startsWith('box-weg') || lage === 'veraltet';
  const am = new Date(now.getTime() - (alt ? 8 * 60_000 : 5_000)).toISOString();
  const vorlage = basis.werte[0];
  const keys = new Set([...basis.werte.map((w) => w.point_key), ...Object.keys(setzt)]);
  return {
    ...basis, abgerufen_am: now.toISOString(),
    werte: [...keys].map((k) => {
      const w = basis.werte.find((x) => x.point_key === k) ?? { ...vorlage, text: null, point_key: k };
      return { ...w, wert: k in setzt ? setzt[k] : w.wert, text: k === 'erzeuger.wirkung.quelle_p' ? (setzt[k] === 1 ? 'Netzbetreiber' : 'keine') : w.text,
        gemessen_am: am, ...(k in setzt ? { qualitaet: 'good' } : {}),
        zustand: alt ? ('veraltet' as const) : k in setzt ? ('aktuell' as const) : w.zustand };
    }),
  };
}

/** Dieselbe Lage für das Cockpit. Der Netzbetreiber begrenzt seit 20 Minuten, der Tag davor lief ohne Vorgabe. */
export function grenzeErzeuger(lage: GrenzeLage, now: Date): ErzeugerJetzt {
  const l = LAGEN[lage];
  const basis = erzeugerBeispiel('engelhardt', now, 'frei');
  const w = new Map(grenzeWerte(lage, now).werte.map((x) => [x.point_key, x]));
  const aus = (key: string) => w.get(key)?.wert ?? null;
  const setzt: Record<string, number | null> = {
    [P.pErzeugungW]: l.ist * 1000, [P.anlageZustand]: l.z, [P.dvKanal]: 0, [P.dvBits]: 0, [P.dvSollW]: null, [P.dvSeitS]: null,
    [P.nbBits]: aus('erzeuger.nb.n_bits'), [P.nbProzent]: l.netz ?? 100, [P.nbSeitS]: 1200,
    [P.quelleP]: aus('erzeuger.wirkung.quelle_p'), [P.sBits]: 0b11, [P.pGrenzeW]: aus('erzeuger.wirkung.p_grenze_w'),
    [einheitPunkt(1, 'p_ist_w')]: l.ist * 1000, [einheitPunkt(1, 'p_soll_w')]: aus('erzeuger.te[1].t_p_soll_w'),
    [einheitPunkt(1, 'zustand')]: l.z, [einheitPunkt(1, 'bits')]: 0b0011,
  };
  const am = w.get('erzeuger.a.p_erzeugung_w')?.gemessen_am ?? now.toISOString();
  const um = new Date(now.getTime() - 20 * 60_000).toISOString();
  const ab = new Date(new Date(now).setHours(0, 0, 0, 0)).toISOString();
  const wechsel = (vorher: number, key: string) =>
    (l.netz == null ? [{ ab, wert: vorher }] : [{ ab, wert: vorher }, { ab: um, wert: setzt[key] ?? vorher }]);
  return {
    ...basis, direktvermarkter: null,
    einheiten: [{ teNr: 1, art: 'bhkw', typName: 'MAN Gasmotor', nennKw: 100, bezeichnung: 'MAN Motor' }],
    werte: Object.fromEntries(Object.entries({ ...basis.werte, ...Object.fromEntries(Object.entries(setzt).map(([k, wert]) => [k, { wert, gelesenAm: am, qualitaet: wert == null ? 'invalid' : 'good' }])) })
      .map(([k, x]) => [k, { ...x, gelesenAm: am }])),
    wechselHeute: { [P.nbBits]: wechsel(0b0011, P.nbBits), [P.quelleP]: wechsel(0, P.quelleP) },
  };
}

/** „Wer hat heute geregelt?“ zu derselben Lage. */
export function grenzeHeute(lage: GrenzeLage, now: Date): ErzeugerVorgabenHeute {
  const l = LAGEN[lage];
  return {
    site_id: 'help-site', tag: now.toISOString().slice(0, 10), abgerufen_am: now.toISOString(),
    verarbeitet_bis: new Date(now.getTime() - 60_000).toISOString(),
    je_urheber: [
      ...(l.netz == null ? [] : [{ urheber: 'netzbetreiber' as const, anzahl: 1, dauer_s: 20 * 60, energie_kwh: 12, wert_eur: null }]),
      ...(l.wert == null ? [] : [{ urheber: 'hand' as const, anzahl: 1, dauer_s: (l.vor ?? 0) * 60, energie_kwh: null, wert_eur: null }]),
    ],
    laufend: [],
  };
}

export function grenzeSteuerung(): Anlagensteuerung {
  const s = engelhardt();
  return { ...s, bezeichnung: 'Anlagensteuerung', einheiten: s.einheiten.map((e) => ({ ...e, bezeichnung: 'MAN Motor', typ: 'MAN Gasmotor', typ_bild: 'MAN Gasmotor' })) };
}

export function grenzeNv(): NetzVermarktung {
  const nv = engelhardtNv();
  return { ...nv, direktvermarkter: null, direktvermarkter_kanal: 'keiner', namen_aus_bild: null };
}

export function grenzeKoppelbild(lage: GrenzeLage, now: Date): Koppelbild {
  const um = now.getTime() - Date.parse(JETZT);
  const b = JSON.parse(JSON.stringify(koppelbildEngelhardt('frei')), (_k, v: unknown) =>
    typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(Date.parse(v) + um).toISOString() : v) as Koppelbild;
  const l = LAGEN[lage];
  if (lage !== 'schalt-test') {
    // Was die Box der Steuerung gerade schreibt, und was diese dazu sagt.
    return { ...b, stellplaetze: b.stellplaetze.map((p) => l.wert == null ? p : {
      ...p, wunsch: { art: 'limit_w', wert: l.wert * 1000, grund: 'hand', folge: 12 },
      urteil: l.antwort === 'offen' ? null : l.antwort ?? 'angenommen', wirksam: Math.min(l.netz ?? 100, l.wert) * 1000,
    }) };
  }
  return { ...b, stellplaetze: b.stellplaetze.map((p) => ({ ...p, freigabe_moeglich: false, freigabe_grund: 'kein_test',
    freigabe: { status: 'offen', freigegeben_at: null, freigegeben_von: null, test: null, verfallen_grund: null } })) };
}

/** Die Chronik des Tages: die laufende Grenze, zwei frühere und eine des Netzbetreibers. */
export function grenzeVorgaben(lage: GrenzeLage, now: Date): ErzeugerVorgabe[] {
  const l = LAGEN[lage];
  const am = (tage: number, h: number, m = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() - tage);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const v = (o: Partial<ErzeugerVorgabe> & Pick<ErzeugerVorgabe, 'id' | 'beginn' | 'ende'>): ErzeugerVorgabe => ({
    geraet_id: GERAET_ENGELHARDT, te_nr: null, einheit_name: null, urheber: 'hand', art: 'p_begrenzung', beginn_genau: true,
    ende_genau: true, gesehen_bis: now.toISOString(), dauer_s: 0, vorgabe_prozent: null, vorgabe_w: null, ist_mittel_w: null,
    verfuegbar_mittel_w: null, energie_kwh: null, methode: null, wert_eur: null, kanal: null, bindung: null,
    unvollstaendig: false, neustart: false, zaehler_beginn: null, zaehler_ende: null, gruende: [], ...o,
  });
  const hand = (wie: 'aufgehoben' | 'abgelaufen' | null, bis: string | null) =>
    ({ person: PERSON, gilt_bis: bis, beendet_wie: wie, beendet_von: wie === 'aufgehoben' ? PERSON : null });
  const min = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();
  return [
    ...(l.wert == null ? [] : [v({ id: 'h-jetzt', beginn: min(-(l.vor ?? 0)), ende: null, vorgabe_w: l.wert * 1000, vorgabe_prozent: l.wert,
      von_hand: hand(null, l.bis == null ? null : min(l.bis)) })]),
    v({ id: 'h-1', beginn: am(2, 8), ende: am(2, 10, 30), vorgabe_w: 50_000, vorgabe_prozent: 50, von_hand: hand('aufgehoben', am(2, 12)) }),
    v({ id: 'h-2', beginn: am(3, 18), ende: am(3, 19), vorgabe_w: 0, vorgabe_prozent: 0, von_hand: hand('abgelaufen', am(3, 19)) }),
    v({ id: 'n-1', urheber: 'netzbetreiber', beginn: am(4, 11), ende: am(4, 12, 15), vorgabe_prozent: 60 }),
  ];
}
