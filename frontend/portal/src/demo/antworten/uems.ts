/**
 * Die Bereiche des Unternehmens (Übersicht, Messen, Auswerten, Verbessern, Nachweisen) eines Betriebs, der misst.
 * Jede Menge kommt aus demselben Tagesgang wie Cockpit und Verlauf (`modell.ts`); die Bereiche des Betriebs sind
 * feste Anteile daran, damit Zähler, Rangliste, Bilanz, Kennzahlen und Bericht dieselben Zahlen nennen.
 */
import type {
  Abweichung, Bericht, BerichtDetail, BewertungAkteur, BewertungMessabdeckung, BewertungRangliste,
  Bezugsgroesse, BezugsgroessenListe, Bilanz, Energieeinsatz, Energieziel, EnergiezielStand, Kennzahl, KennzahlWert, Kostenstelle,
  Massnahme, Messstelle, MessstelleRegisterZeile, MessstellenRegister, BewertungUmfang, OrtsbaumAmStichtag, MessstelleVerlauf, MessstelleWert, PortfolioKpi, Prozess,
  BerichtEntwurf, Bezugsbasis, BezugsbasisFassung, BewertungKriterienFassung, BezugsgroesseWerte, MessstelleProzesse, MessstelleQuelle, MessstelleQuellenListe,
  MessstelleVerteilung, MessstelleWerte, Protokoll, ProzessMessstellen, Versorgung,
} from '../../api';
import type { BezugsbasisUebersicht } from '../../bezugsbasisUebersicht';
import type { BezugsbasisVergleich, BezugsbasisVergleichMonat } from '../../bezugsbasisVergleich';
import type { VerbesserungUebersicht } from '../../verbesserungUebersicht';
import type { Wiedervorlage, WiedervorlageZuletzt } from '../../wiedervorlage';
import { get } from '../netz';
import { lage, tagesSumme, tagesgang, type Anlage } from '../modell';
import { standorte, type Welt } from '../welten';
import { heute, mitternacht, plusTage, tagText, vorMinuten } from '../zeit';

const SEIT = '2026-03-02';
const ANGELEGT = '2026-03-02T09:00:00Z';
const LEITUNG = { sub: 'demo-leitung', name: 'Mara Ilgner' };
const TECHNIK = { sub: 'demo-technik', name: 'Jonte Sauerwald' };

/** Welcher Teil des Verbrauchs (ohne Ladepunkte) auf einen Bereich fällt; was fehlt, ist nicht gesondert gemessen. */
const BEREICHE = [
  { kurz: 'zerspanung', anlage: 'demo-kupferlohe', name: 'Zerspanung', zaehler: 'Maschinenhalle Zerspanung', anteil: 0.49, kw: 95 },
  { kurz: 'pulver', anlage: 'demo-kupferlohe', name: 'Pulverbeschichtung', zaehler: 'Pulveranlage mit Trockenofen', anteil: 0.22, kw: 60 },
  { kurz: 'druckluft', anlage: 'demo-kupferlohe', name: 'Druckluft', zaehler: 'Druckluftstation', anteil: 0.13, kw: 30 },
  { kurz: 'versand', anlage: 'demo-erlengrund', name: 'Lager und Versand', zaehler: 'Lagerhalle und Versand', anteil: 0.78, kw: 25 },
] as const;

interface Zaehler {
  id: string;
  kennzeichen: string;
  name: string;
  anlage: Anlage;
  art: 'netz' | 'solar' | 'bereich' | 'laden';
  anteil: number;
}

interface Menge {
  verbrauch: number;
  bezug: number;
  einspeisung: number;
  solar: number;
  laden: number;
  kosten: number;
}

const MONATSWORT = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monatName = (m: string) => MONATSWORT.format(new Date(`${m}-15T12:00:00Z`));
const plusMonate = (m: string, n: number) => {
  const [j, mm] = m.split('-').map(Number);
  return new Date(Date.UTC(j, mm - 1 + n, 15)).toISOString().slice(0, 7);
};
const letzterTag = (m: string) => plusTage(`${plusMonate(m, 1)}-01`, -1);
const tageZwischen = (von: string, bis: string) => {
  const tage: string[] = [];
  for (let t = von; t <= bis && t <= heute(); t = plusTage(t, 1)) tage.push(t);
  return tage;
};

const MENGEN = new Map<string, Menge>();

/** Die Mengen einer Anlage in einem vergangenen Monat oder im laufenden bis jetzt. */
function menge(a: Anlage, monat: string): Menge {
  const schluessel = `${a.id}|${monat}`;
  const da = MENGEN.get(schluessel);
  if (da && monat < heute().slice(0, 7)) return da;
  const m: Menge = { verbrauch: 0, bezug: 0, einspeisung: 0, solar: 0, laden: 0, kosten: 0 };
  for (const tag of tageZwischen(`${monat}-01`, letzterTag(monat))) {
    const s = tagesSumme(a, tag);
    m.verbrauch += s.loadKwh;
    m.bezug += s.bezugKwh;
    m.einspeisung += s.einspeisungKwh;
    m.solar += s.pvKwh;
    m.kosten += s.stromkostenEur;
    m.laden += s.wallboxKwh;
  }
  MENGEN.set(schluessel, m);
  return m;
}

const rund = (v: number) => Math.round(v);
const zahl = (v: number, stellen = 0) => v.toFixed(stellen);

function bauen(w: Welt) {
  const orte = standorte(w);
  const anlage = (id: string) => w.anlagen.find((a) => a.id === id)!;
  const zaehler: Zaehler[] = [];
  const neu = (z: Omit<Zaehler, 'id' | 'kennzeichen'>) => {
    const nr = String(zaehler.length + 1).padStart(2, '0');
    zaehler.push({ id: `demo-ms-${nr}`, kennzeichen: `MS-${nr}`, ...z });
  };
  for (const a of w.anlagen) {
    neu({ name: `Netzanschluss ${a.name}`, anlage: a, art: 'netz', anteil: 1 });
    neu({ name: `Solaranlage ${a.name}`, anlage: a, art: 'solar', anteil: 1 });
    for (const b of BEREICHE.filter((x) => x.anlage === a.id)) neu({ name: b.zaehler, anlage: a, art: 'bereich', anteil: b.anteil });
    if (a.wallboxKw) neu({ name: 'Ladepark Hof', anlage: a, art: 'laden', anteil: 1 });
  }

  /** Die Verbraucher der Bewertung: die gemessenen Bereiche und der Ladepark. */
  const einsaetze = [
    ...BEREICHE.map((b) => ({ ...b, zaehlerId: zaehler.find((z) => z.name === b.zaehler)!.id })),
    { kurz: 'laden', anlage: 'demo-kupferlohe', name: 'Ladepark', zaehler: 'Ladepark Hof', anteil: 1, kw: 44, zaehlerId: zaehler.find((z) => z.art === 'laden')!.id },
  ].map((e, i) => ({ ...e, id: `demo-se-${e.kurz}`, kennzeichen: `SE-${i + 1}`, prozessId: `demo-pz-${e.kurz}` }));

  const wert = (z: Zaehler, monat: string): number => {
    const m = menge(z.anlage, monat);
    if (z.art === 'netz') return m.bezug;
    if (z.art === 'solar') return m.solar;
    if (z.art === 'laden') return m.laden;
    return (m.verbrauch - m.laden) * z.anteil;
  };
  const verbrauch = (monat: string) => w.anlagen.reduce((n, a) => n + menge(a, monat).verbrauch, 0);
  const kosten = (monat: string) => w.anlagen.reduce((n, a) => n + menge(a, monat).kosten, 0);
  const letzterMonat = () => plusMonate(heute().slice(0, 7), -1);
  const zwoelf = () => Array.from({ length: 12 }, (_, i) => plusMonate(letzterMonat(), i - 11));

  // -- Bezugsgrößen und Kennzahlen -----------------------------------------
  const ort = (i: number) => orte[i] ?? orte[0];
  const bezugsgroessen: Bezugsgroesse[] = [
    { id: 'demo-bg-teile', kennzeichen: 'BG-1', name: 'Gefertigte Teile', wertart: 'periodenwert', einheit: 'Stück', periode_art: 'monat', geltung_art: 'standort', geltung_id: ort(0).id, geltung_name: ort(0).name, hat_werte: true, archiviert_am: null, angelegt_am: ANGELEGT },
    { id: 'demo-bg-paletten', kennzeichen: 'BG-2', name: 'Versandte Paletten', wertart: 'periodenwert', einheit: 'Stück', periode_art: 'monat', geltung_art: 'standort', geltung_id: ort(1).id, geltung_name: ort(1).name, hat_werte: true, archiviert_am: null, angelegt_am: ANGELEGT },
  ];
  /** Die Stückzahl folgt dem Verbrauch nur zum Teil: eine Grundlast läuft auch ohne Fertigung. */
  const stueck = (a: Anlage, monat: string, je: number, i: number) => rund((menge(a, monat).verbrauch / je) * (1 + 0.04 * Math.sin(i * 1.7)));
  const index = (monat: string) => Number(monat.slice(0, 4)) * 12 + Number(monat.slice(5));
  const KENNZAHLEN = [
    { id: 'demo-kz-teil', kennzeichen: 'KZ-1', name: 'Strom je gefertigtem Teil', rechenform: 'quotient' as const, einheit: 'kWh/Stück', ort: ort(0),
      paar: (m: string) => [menge(anlage('demo-kupferlohe'), m).verbrauch, stueck(anlage('demo-kupferlohe'), m, 2.6, index(m))] },
    { id: 'demo-kz-solar', kennzeichen: 'KZ-2', name: 'Eigener Solarstrom am Verbrauch', rechenform: 'anteil' as const, einheit: '%', ort: null,
      paar: (m: string) => [w.anlagen.reduce((n, a) => n + Math.max(0, menge(a, m).verbrauch - menge(a, m).bezug), 0), verbrauch(m)] },
    { id: 'demo-kz-palette', kennzeichen: 'KZ-3', name: 'Strom je versandter Palette', rechenform: 'quotient' as const, einheit: 'kWh/Stück', ort: ort(1),
      paar: (m: string) => [menge(anlage('demo-erlengrund'), m).verbrauch, stueck(anlage('demo-erlengrund'), m, 14, index(m))] },
  ];
  const kzWert = (k: (typeof KENNZAHLEN)[number], m: string) => {
    const [z, n] = k.paar(m);
    return { z, n, wert: n ? (k.rechenform === 'anteil' ? (100 * z) / n : z / n) : null };
  };
  const kzText = (k: (typeof KENNZAHLEN)[number], v: number | null) => (v == null ? null : zahl(v, k.einheit === '%' ? 1 : 2));
  /** Die Bezugsbasis von KZ-1: Summe durch Summe der letzten zwölf Monate. */
  const basiswert = () => {
    const summe = zwoelf().reduce((n, m) => { const v = kzWert(KENNZAHLEN[0], m); return { z: n.z + v.z, n: n.n + v.n }; }, { z: 0, n: 0 });
    return summe.z / summe.n;
  };
  /** Ein Monat gegen die Bezugsbasis; bis 5 % Abweichung im Rahmen. */
  const gegenBasis = (m: string) => {
    const delta = (100 * (kzWert(KENNZAHLEN[0], m).wert! - basiswert())) / basiswert();
    return {
      delta_prozent: zahl(delta, 1),
      richtung: Math.abs(delta) < 0.05 ? 'gleich' as const : delta < 0 ? 'weniger' as const : 'mehr' as const,
      urteil: Math.abs(delta) <= 5 ? 'im_rahmen' as const : delta < 0 ? 'besser' as const : 'schlechter' as const,
    };
  };
  /** Ein Monat von `k`, gemessen gegen erwartet: die Zeile des Vergleichs und des Energieziels. */
  const vergleichMonat = (k: (typeof KENNZAHLEN)[number], m: string): BezugsbasisVergleichMonat => {
    const g = gegenBasis(m);
    const v = kzWert(k, m);
    return {
      periode: m, beschriftung: monatName(m),
      roh: { gemessen: zahl(v.z), vorher: null, delta_prozent: null, richtung: null, variable_delta_prozent: null, urteil: 'ohne_urteil' },
      bereinigt: {
        fassung: { fassung: 1, methode: 'verhaeltnis', referenzperiode: `${zwoelf()[0]}/${zwoelf()[11]}`, datenlage: 'vollstaendig', gilt_ab: SEIT, gilt_bis: null },
        gemessen: { wert: zahl(v.z), einheit: 'kWh', version: 1, zustand: 'vollständig' },
        bedingung: [{ position: 1, quelle: 'bezugsgroesse', kennzeichen: 'BG-1', name: 'Gefertigte Teile', wert: String(v.n), einheit: 'Stück', fassung: 1, version: null, zustand: 'vollständig' }],
        erwartet: zahl(basiswert() * v.n), delta_prozent: g.delta_prozent, band_prozent: '5', richtung: g.richtung, urteil: g.urteil, grund: null, kennzeichen: [],
      },
      satz: '',
    };
  };
  function kennzahl(k: (typeof KENNZAHLEN)[number], mit: boolean): Kennzahl {
    const monat = letzterMonat();
    const punkt = (m: string) => ({ periode: m, wert: kzText(k, kzWert(k, m).wert)!, einheit: k.einheit, zustand: 'vollständig', richtung: null });
    const vormonat = () => {
      const m = plusMonate(monat, -1);
      const alt = kzWert(k, m).wert!;
      const delta = (100 * (kzWert(k, monat).wert! - alt)) / alt;
      const richtung = Math.abs(delta) < 0.05 ? 'gleich' as const : delta < 0 ? 'weniger' as const : 'mehr' as const;
      return { periode: m, wert: punkt(m).wert, delta_prozent: zahl(delta, 1), richtung };
    };
    return {
      id: k.id, kennzeichen: k.kennzeichen, name: k.name, rechenform: k.rechenform,
      geltung_art: k.ort ? 'standort' : 'unternehmen', geltung_id: k.ort ? k.ort.id : 'demo-bereich', geltung_name: k.ort ? k.ort.name : w.bereich,
      rechte_geltung: k.ort ? 'standort' : 'unternehmen', standort_id: k.ort?.id ?? null,
      kennung: k.ort ? 'kennzahl.standort_definieren' : 'kennzahl.unternehmen_definieren', verantwortlich_name: TECHNIK.name,
      zweck: null, fassung: 1, einheit: k.einheit, einheit_anzeige: k.einheit, grundperiode: 'monat', perioden: ['monat'], hat_werte: true,
      archiviert_am: null, angelegt_am: ANGELEGT,
      ...(mit ? { auswertung: {
        monat, wert: punkt(monat), vorjahr: null, vormonat: vormonat(),
        // Nur KZ-1 hat eine Bezugsbasis (BB-1).
        vergleich: k.id === 'demo-kz-teil' ? { bezugsbasis: 'BB-1', ...gegenBasis(monat), band_prozent: '5', grund: null, satz: null, erster_monat: null } : null, zeitraum: null, energieziel: null,
        monate: zwoelf().map((m) => ({
          periode: m, wert: punkt(m).wert, delta_prozent: null, urteil: null, grund: null, erwartet_wert: null, abweichung: null, zusammen: null, vorjahr: null,
          ...(k.id === 'demo-kz-teil' ? { delta_prozent: gegenBasis(m).delta_prozent, urteil: gegenBasis(m).urteil, erwartet_wert: zahl(basiswert(), 2) } : {}),
        })),
      } } : {}),
      leitkennzahl: k.id === 'demo-kz-teil',
    };
  }

  // -- Messstellen ----------------------------------------------------------
  const ortVon = (a: Anlage) => orte.find((o) => o.anlagen.includes(a))!;
  function messstelle(z: Zaehler): Messstelle & { vergleichsquellen: never[] } {
    const groesse = { groesse: 'Wirkenergie', richtung: z.art === 'solar' ? 'Erzeugung' : 'Bezug', einheit: 'kWh', wertart: 'Zählerstand' };
    return {
      id: z.id, kennzeichen: z.kennzeichen, name: z.name, art: 'gemessen', medium: 'Strom', lebenszyklus: 'aktiv', fehlt: [], notiz: null,
      hauptgroesse: groesse, nebengroessen: [],
      orte: [{ ort_art: 'standort', kennzeichen: ortVon(z.anlage).kurzzeichen, gueltig_ab: SEIT, gueltig_bis: null }],
      elektrische_stellung: [{
        anlage: z.anlage.id, stellung: z.art === 'netz' ? 'Hauptzähler' : z.art === 'solar' ? 'Erzeuger' : 'Unterzähler',
        unterzaehler_von: z.art === 'netz' || z.art === 'solar' ? null : zaehler.find((x) => x.anlage === z.anlage && x.art === 'netz')!.kennzeichen,
        gueltig_ab: SEIT, gueltig_bis: null,
      }],
      fuehrende_quelle: [{ komponente: `${z.anlage.id}-netz`, kanal: 'power_kw', gueltig_ab: SEIT, gueltig_bis: null }], vergleichsquellen: [],
      anschlussleistung_kw: BEREICHE.find((b) => b.zaehler === z.name)?.kw ?? null,
    };
  }
  const geraet = (z: Zaehler) => {
    const nr = z.kennzeichen.replace('MS', 'GR');
    return { id: `${z.id}-g`, geraet: nr, einbau: nr, bezeichnung: 'Stromzähler' };
  };
  /** Die Registerzeile, wie die Messstellen-Seite sie zeigt: wo, wie angeschlossen, was zuletzt gelesen wurde. */
  function registerzeile(z: Zaehler): MessstelleRegisterZeile {
    const m = messstelle(z);
    const o = ortVon(z.anlage);
    const s = m.elektrische_stellung![0];
    const gemessen = vorMinuten(0.4);
    return {
      id: z.id, kennzeichen: z.kennzeichen, name: z.name, art: 'gemessen', medium: 'Strom', hauptgroesse: m.hauptgroesse!,
      ort: { id: o.id, kennzeichen: o.kurzzeichen, ort_art: 'standort', name: o.name, gueltig_ab: SEIT, gueltig_bis: null, pfad: [o.name], standort: o.kurzzeichen, standort_id: o.id, standort_name: o.name, grund: 'verortet' },
      elektrische_stellung: { anlage: z.anlage.id, anlage_name: z.anlage.name, stellung: s.stellung, unterzaehler_von: s.unterzaehler_von, gueltig_ab: SEIT, gueltig_bis: null },
      quelle: {
        stand: 'gebunden', davor: null, vergleichsquellen: 0,
        fuehrend: {
          id: `${z.id}-q`, komponente: `${z.anlage.id}-netz`, komponente_name: z.name, kanal: 'power_kw', kanal_name: 'Wirkleistung', gueltig_ab: SEIT, gueltig_bis: null,
          geraet: geraet(z),
        },
      },
      lebenszyklus: 'aktiv', fehlt: [], angehalten_ab: null, archiviert_am: null,
      beobachtung: { zustand: 'liefert', text: 'liefert Werte', seit: null, toleranz_s: 180, kadenz_s: 60, geraet: 'Stromzähler' },
      letzter_wert: { wert: Math.round(jetzt(z) * 10) / 10, text: null, einheit: 'kW', zeitpunkt: gemessen }, nebengroessen: [], berechnung: null,
    };
  }

  /** Die laufende Leistung an einer Messstelle. */
  const jetzt = (z: Zaehler) => {
    const l = lage(z.anlage);
    if (z.art === 'netz') return Math.max(0, l.gridKw);
    if (z.art === 'solar') return l.pvKw;
    if (z.art === 'laden') return l.ladenKw;
    return (l.loadKw - l.ladenKw) * z.anteil;
  };

  /** kWh eines Tages, heute bis jetzt. */
  function tagWert(z: Zaehler, tag: string): number {
    const s = tagesSumme(z.anlage, tag);
    return z.art === 'netz' ? s.bezugKwh : z.art === 'solar' ? s.pvKwh : z.art === 'laden' ? s.wallboxKwh : (s.loadKwh - s.wallboxKwh) * z.anteil;
  }

  // -- Bewertung ------------------------------------------------------------
  function rangliste(von: string, bis: string) {
    const monate: string[] = [];
    for (let m = von.slice(0, 7); m <= bis.slice(0, 7); m = plusMonate(m, 1)) monate.push(m);
    const nenner = monate.reduce((n, m) => n + verbrauch(m), 0);
    const zeilen = einsaetze
      .map((e) => ({ e, z: zaehler.find((x) => x.id === e.zaehlerId)!, menge: 0 }))
      .map((x) => ({ ...x, menge: monate.reduce((n, m) => n + wert(x.z, m), 0) }))
      .sort((x, y) => y.menge - x.menge);
    const zugeordnet = zeilen.reduce((n, x) => n + x.menge, 0);
    return { monate, nenner, zeilen, zugeordnet };
  }
  const prozent = (v: number, von: number) => zahl(von ? (100 * v) / von : 0, 1);

  function bewertung(von: string, bis: string): BewertungRangliste {
    const r = rangliste(von, bis);
    let bisher = 0;
    const nenner = { wert: zahl(r.nenner), einheit: 'kWh' as const, vorhanden: r.monate.length, gesamt: r.monate.length, anlagen: w.anlagen.map((a) => a.name).join(', '), zustand: 'vollständig' };
    // Der Monatsverlauf der Seite „Verbrauch“ entsteht aus diesen Monatswerten je Anlage.
    const monatsBilanz = {
      wert: nenner.wert, anlagen: nenner.anlagen,
      bilanzwerte: r.monate.flatMap((m) => w.anlagen.map((a) => ({ anlage: a.name, von: `${m}-01`, bis: letzterTag(m), wert: zahl(menge(a, m).verbrauch, 3), zustand: 'vollständig' }))),
    } as unknown as BewertungRangliste['einsaetze'][number]['herkunft']['nenner'];
    return {
      von, bis, umfang_id: 'demo-umfang', umfang_fassung: 1, teilansicht: false, monate: r.monate.length,
      kriterien: { fassung: 1, werte: { K1: '10', K2: '80', K3: '0', K5: '12', K6: '36', K7: 12, K8: '80', mindest_monate: 12 } },
      urteil: { K7: r.monate.length >= 12 ? 'erfuellt' : 'unter_zwoelf', K8: 'ueber_schwelle' },
      nenner, zugeordnet: zahl(r.zugeordnet), rest: zahl(r.nenner - r.zugeordnet), abdeckung_prozent: prozent(r.zugeordnet, r.nenner), zustand: 'vollständig',
      anlagen: w.anlagen.map((a) => {
        const alle = r.monate.reduce((n, m) => n + menge(a, m).verbrauch, 0);
        const zu = r.zeilen.filter((x) => x.z.anlage === a).reduce((n, x) => n + x.menge, 0);
        return { id: a.id, name: a.name, ab: SEIT, nenner: zahl(alle), zugeordnet: zahl(zu), rest: zahl(alle - zu), rest_anteil_prozent: prozent(alle - zu, alle), zustand: 'vollständig' };
      }),
      einsaetze: r.zeilen.map((x, i) => {
        bisher += x.menge;
        const anteil = (100 * x.menge) / r.nenner;
        const urteil = anteil >= 10 ? 'ueber_schwelle' as const : 'unter_schwelle' as const;
        const urteile = { K1: urteil, K2: urteil, K3: 'nicht_anwendbar' as const, K5: 'gueltig', K6: 'gueltig' } as unknown as BewertungRangliste['einsaetze'][number]['urteil'];
        return {
          id: x.e.id, kennzeichen: x.e.kennzeichen, name: x.e.name, prozess_id: x.e.prozessId, traeger: 'Strom', einheit: 'kWh', menge: zahl(x.menge),
          zustand: 'vollständig', ersatz: null, ersatz_prozent: null, datenlage_prozent: '100.0', anteil_prozent: zahl(anteil, 1),
          kumuliert_zugeordnet_prozent: prozent(bisher, r.zugeordnet), anteil_zustand: 'vollständig', rang: i + 1, urteil: urteile, vorschlag: urteil,
          herkunft: { zeitraum: `${von}/${bis}`, kriterien_fassung: 1, eingaenge: [], nenner: monatsBilanz, urteil: urteile, vorschlag: urteil },
          messstellen: [{ id: x.z.id, kennzeichen: x.z.kennzeichen, anlage_id: x.z.anlage.id, einheit: 'kWh', menge: zahl(x.menge), zustand: 'vollständig' }],
          prozess_summe_hinweise: [],
        };
      }),
      weitere_traeger: [],
    };
  }

  function abdeckung(von: string, bis: string): BewertungMessabdeckung {
    const b = bewertung(von, bis);
    const punkt = (id: string, mengeText: string | null) => {
      const z = zaehler.find((x) => x.id === id)!;
      return { id: z.id, kennzeichen: z.kennzeichen, ort: ortVon(z.anlage).name, menge: mengeText, einheit: 'kWh' };
    };
    const rest = b.anlagen.map((a) => ({ anlage_id: a.id, anlage: a.name, menge: a.rest, anteil_prozent: a.rest_anteil_prozent }));
    return {
      von, bis, umfang_id: b.umfang_id, umfang_fassung: b.umfang_fassung, teilansicht: false,
      summe: {
        nenner: b.nenner, gemessen_zugeordnet: b.zugeordnet, abdeckung_prozent: b.abdeckung_prozent, k8: 'ueber_schwelle', ersatz: null,
        ungemessen: b.rest, ungemessen_prozent: prozent(Number(b.rest), Number(b.nenner.wert)),
      },
      je_einsatz: b.einsaetze.map((e) => ({
        id: e.id, kennzeichen: e.kennzeichen, name: e.name, prozess_id: e.prozess_id, traeger: 'Strom', einheit: 'kWh', menge: e.menge,
        gemessen: [punkt(e.messstellen[0].id, e.menge)], geplant: [], ersatz: [], ungemessen: [],
      })),
      je_ort: w.anlagen.map((a, i) => ({
        art: 'anlage', id: a.id, kennzeichen: null, name: a.name, traeger: 'Strom', einheit: 'kWh',
        gemessen: b.einsaetze.filter((e) => e.messstellen[0].anlage_id === a.id).map((e) => punkt(e.messstellen[0].id, e.menge)),
        geplant: [], ersatz: [], ungemessen: rest[i],
      })),
    };
  }

  function energieeinsatz(e: (typeof einsaetze)[number]): Energieeinsatz {
    const z = zaehler.find((x) => x.id === e.zaehlerId)!;
    return {
      id: e.id, kennzeichen: e.kennzeichen, prozess: { id: e.prozessId, kennzeichen: `PZ-${e.kennzeichen.slice(3)}`, name: e.name }, traeger: 'Strom',
      name: e.name, verantwortlich: { sub: TECHNIK.sub, name: TECHNIK.name, konto: 'benutzer', zustand: 'aktiv' },
      einflussgroessen: e.anlage === 'demo-erlengrund'
        ? [{ bezugsgroesse_id: 'demo-bg-paletten', bezugsgroesse: { id: 'demo-bg-paletten', kennzeichen: 'BG-2', name: 'Versandte Paletten' }, art: 'produktion' }]
        : e.kurz === 'laden' ? [{ wortlaut: 'Anzahl der Ladevorgänge', art: 'sonstige' }]
          : [{ bezugsgroesse_id: 'demo-bg-teile', bezugsgroesse: { id: 'demo-bg-teile', kennzeichen: 'BG-1', name: 'Gefertigte Teile' }, art: 'produktion' }],
      messstellen: [{ id: z.id, kennzeichen: z.kennzeichen, name: z.name, art: 'gemessen', traeger: 'Strom', orte: messstelle(z).orte!, zustand: 'aktiv' }],
      keine_werte: false, gueltig_ab: SEIT,
    };
  }

  // -- Bilanz ---------------------------------------------------------------
  function bilanz(a: Anlage, periode: Bilanz['periode'], am: string): Bilanz {
    const von = periode === 'tag' ? am : periode === 'jahr' ? `${am.slice(0, 4)}-01-01` : `${am.slice(0, 7)}-01`;
    const bis = periode === 'tag' ? am : periode === 'jahr' ? `${am.slice(0, 4)}-12-31` : letzterTag(am.slice(0, 7));
    const tage = tageZwischen(von, bis);
    const s = tage.map((t) => tagesSumme(a, t)).reduce((n, x) => ({ bezug: n.bezug + x.bezugKwh, last: n.last + x.loadKwh, solar: n.solar + x.pvKwh, ein: n.ein + x.einspeisungKwh, laden: n.laden + x.wallboxKwh }), { bezug: 0, last: 0, solar: 0, ein: 0, laden: 0 });
    const eigene = zaehler.filter((z) => z.anlage === a);
    const netz = eigene.find((z) => z.art === 'netz')!;
    const menge = (z: Zaehler) => (z.art === 'netz' ? s.bezug : z.art === 'solar' ? s.solar : z.art === 'laden' ? s.laden : (s.last - s.laden) * z.anteil);
    const rolle = (z: Zaehler) => (z.art === 'netz' || z.art === 'solar' ? 'zufluss' as const : 'zugeordnet' as const);
    const zufluss = s.bezug + s.solar;
    const zugeordnet = eigene.filter((z) => rolle(z) === 'zugeordnet').reduce((n, z) => n + menge(z), 0);
    const seite = (v: number, n: number) => ({ menge: v, zustand: 'vollständig', abdeckung_prozent: 100, mit_werten: n, gesamt: n, fehlend: [], kennzeichen: [], anzeige: null });
    return {
      anlage: { id: a.id, name: a.name }, periode, am, von, bis, zeitzone: 'Europe/Berlin',
      hauptzaehler: [{
        messstelle: { id: netz.id, kennzeichen: netz.kennzeichen, name: netz.name }, rest_messstelle: null, vorschlag: null, stellung_geaendert: false,
        abschnitte: [{
          von, bis, raster: periode,
          terme: [...eigene, netz].map((z, i) => ({ messstelle: z.kennzeichen, messstelle_id: z.id, name: z.name, rolle: i < eigene.length ? rolle(z) : 'abfluss' as const, anteil: 'gesamt' as const })),
          ausserhalb: [],
          werte: [{
            von, bis, zufluss: seite(zufluss, 2), abfluss: seite(s.ein, 1), zugeordnet: seite(zugeordnet, eigene.length - 2),
            rest: { menge: zufluss - s.ein - zugeordnet, groesse: 'Wirkenergie', richtung: 'Bezug', einheit: 'kWh', zustand: 'vollständig', abdeckung_prozent: 100, fehlend: [], kennzeichen: [], kundensatz: null },
            eingaenge: [...eigene, netz].map((z, i) => ({ messstelle: z.kennzeichen, rolle: i < eigene.length ? rolle(z) : 'abfluss' as const, anteil: 'gesamt' as const, menge: i < eigene.length ? menge(z) : s.ein, zustand: 'vollständig', abdeckung_prozent: 100, version: 1, kennzeichen: [], grund: null })),
          }],
        }],
        live: { wert: Math.max(0, lage(a).loadKw - eigene.filter((z) => rolle(z) === 'zugeordnet').reduce((n, z) => n + jetzt(z), 0)), einheit: 'kW', unvollstaendig: false, fehlende: [], stand: vorMinuten(0.4) },
      }],
    };
  }

  // -- Verbessern -----------------------------------------------------------
  const jahr = () => heute().slice(0, 4);
  function ziel(): Energieziel {
    return {
      id: 'demo-ez-1', kennzeichen: 'EZ-1', kennzahl: { id: 'demo-kz-teil', kennzeichen: 'KZ-1', name: 'Strom je gefertigtem Teil' },
      bezugsbasis: { id: 'demo-bb-1', kennzeichen: 'BB-1', fassung: 1 }, zielwert_prozent: '-4.0', zielperiode: `${jahr()}-01/${jahr()}-12`,
      wortlaut: 'Weniger Strom je gefertigtem Teil', begruendung: 'Die Zerspanung ist der größte Verbraucher; Leerlauf und Druckluft lassen sich ohne neue Maschinen verbessern.',
      verantwortlich: TECHNIK, standort_id: ort(0).id, zustand: 'offen', angelegt_am: ANGELEGT, beendet_zum: null,
      beendet_grund: null, ergebnis: null, frist: { termin: `${Number(jahr()) + 1}-02-28`, faellig: null, seit_tagen: null }, bewertung: null, anstoesse: [], verlauf: [],
    };
  }
  function zielStand(): EnergiezielStand {
    const z = ziel();
    const beendet = Array.from({ length: Number(heute().slice(5, 7)) - 1 }, (_, i) => `${jahr()}-${String(i + 1).padStart(2, '0')}`);
    const n = beendet.length;
    const werte = beendet.map((m) => kzWert(KENNZAHLEN[0], m));
    const gemessen = werte.reduce((s, v) => s + v.z, 0);
    const erwartet = werte.reduce((s, v) => s + basiswert() * v.n, 0);
    const delta = n ? (100 * (gemessen - erwartet)) / erwartet : 0;
    const richtung = Math.abs(delta) < 0.05 ? 'gleich' as const : delta < 0 ? 'weniger' as const : 'mehr' as const;
    const stand = richtung === 'gleich' ? 'genau beim Erwarteten' : `${Math.abs(delta).toFixed(1).replace('.', ',')} % ${delta < 0 ? 'unter' : 'über'} dem Erwarteten`;
    return {
      energieziel: z, abruf: new Date().toISOString(), zielperiode: z.zielperiode, zielwert_prozent: z.zielwert_prozent,
      monate: beendet.map((m) => ({ periode: m, endgueltig: true, vergleich: vergleichMonat(KENNZAHLEN[0], m) })),
      monate_bewertbar: n, monate_endgueltig: n, monate_soll: 12, monate_text: `${n} von 12`, vollstaendig: false, nicht_gezaehlt: [],
      summe: n
        ? { gemessen: zahl(gemessen), erwartet: zahl(erwartet), delta_prozent: delta.toFixed(1), band_prozent: '5', richtung, urteil: Math.abs(delta) <= 5 ? 'im_rahmen' : delta < 0 ? 'besser' : 'schlechter', kennzeichen: [] }
        : { gemessen: null, erwartet: null, delta_prozent: null, band_prozent: null, richtung: null, urteil: 'ohne_urteil', kennzeichen: [] },
      vorschlag: null,
      satz: n ? `Bisher liegt der Verbrauch ${stand}.` : 'Der erste Monat zählt, sobald er zu Ende ist.',
      vorschlag_satz: null,
    };
  }
  function massnahmen(): Massnahme[] {
    const basis = {
      standort_id: ort(0).id, herkunft: { art: 'energieziel' as const, kennung: 'EZ-1' }, messgrundlage: null, ohne_messgrundlage: null, einsatz: null,
      einstufung_fassung: null, energieziel: { id: 'demo-ez-1', kennzeichen: 'EZ-1', titel: 'Weniger Strom je gefertigtem Teil' } as unknown as Massnahme['energieziel'],
      angelegt_am: ANGELEGT, verworfen_am: null, verworfen_grund: null, kopf_satz: null, bewertung: null, bewertung_antrag: null, anstoesse: [], verlauf: [],
      art: 'nicht_gemessen' as const, erwartete_einsparung: null, wirkung_kurz: null, erwartete_wirkung_prozent: null, umgesetzt_am: null, umgesetzt_begruendung: null,
    };
    const termin = (t: string) => ({ abruf: new Date().toISOString(), termin: t, faellig: null, seit_tagen: null, satz: null });
    const leck = plusTage(heute(), 60);
    const led = plusTage(heute(), -75);
    return [
      { ...basis, id: 'demo-ma-1', kennzeichen: 'M-1', titel: 'Leckagen im Druckluftnetz beseitigen', verantwortlich: TECHNIK, termin: leck, zustand: 'geplant', erwartete_wirkung_wortlaut: 'Die Kompressoren laufen nachts und am Wochenende seltener an.', frist: termin(leck) },
      { ...basis, id: 'demo-ma-2', kennzeichen: 'M-2', titel: 'Hallenlicht auf LED umstellen', standort_id: ort(1).id, verantwortlich: LEITUNG, termin: led, zustand: 'umgesetzt', umgesetzt_am: led, umgesetzt_begruendung: 'Alle Leuchten im Lager sind getauscht.', erwartete_wirkung_wortlaut: 'Weniger Grundverbrauch in der Lagerhalle.', frist: termin(led) },
    ];
  }

  // -- Nachweisen -----------------------------------------------------------
  const vorjahr = () => String(Number(jahr()) - 1);
  function bericht(): Bericht {
    const am = `${jahr()}-01-01T08:00:00Z`;
    return {
      kennung: `BR-${vorjahr()}-1`, vorlage: 'jahresbericht_unternehmen', vorlage_fassung: 1, geltung_art: 'unternehmen', geltung_id: 'demo-bereich',
      geltung_name: w.bereich, zeitraum_art: 'jahr', zeitraum: vorjahr(), zeitraum_text: vorjahr(), zeitzone: 'Europe/Berlin',
      angelegt_von: { name: LEITUNG.name, rolle: 'Energiemanagement' }, angelegt_am: am, archiviert_am: null, stand_zeichen: 'entwurf',
      stand_text: null, neueste_nr: null, entwurf_datenstand: am, freigegeben_am: null, anstoss_seit: null,
    };
  }

  return {
    orte, zaehler, einsaetze, wert, verbrauch, kosten, letzterMonat, zwoelf, bezugsgroessen, KENNZAHLEN, kennzahl, kzWert, kzText, stueck,
    messstelle, basiswert, vergleichMonat, registerzeile, geraet, tagWert, jetzt, bewertung, abdeckung, energieeinsatz, bilanz, ziel, zielStand, massnahmen, bericht, anlage, ortVon,
  };
}

const personKurz = (p: { sub: string; name: string }, funktion: string) => ({ id: p.sub, name: p.name, funktion, kuerzel: null, mit_konto: true });
const eingetragen = { akteur: { sub: LEITUNG.sub, name: LEITUNG.name, rolle: 'Kundenadministrator', art: 'kunde' as const }, am: ANGELEGT };

const DOKUMENTE = [
  { id: 'demo-dok-1', kennzeichen: 'DOK-1', art: 'energiepolitik', art_wort: 'Energiepolitik', titel: 'Energiepolitik', wortlaut: 'Wir messen unseren Strom je Bereich, setzen uns jedes Jahr ein Ziel und prüfen bei neuen Maschinen den Verbrauch mit.' },
  { id: 'demo-dok-2', kennzeichen: 'DOK-2', art: 'anwendungsbereich', art_wort: 'Anwendungsbereich', titel: 'Anwendungsbereich', wortlaut: 'Das Energiemanagement gilt für das Werk Kupferlohe und das Lager Erlengrund.' },
] as const;

const dokumentKurz = (d: (typeof DOKUMENTE)[number]) => ({
  id: d.id, kennzeichen: d.kennzeichen, art: d.art, art_wort: d.art_wort, klasse: 'vorgabe' as const, titel: d.titel,
  bezug: { art: 'unternehmen', standort: null }, zustand: 'gueltig' as const, gueltige_fassung: 1, ueberpruefung: null, eingetragen,
});

const dokument = (d: (typeof DOKUMENTE)[number]) => ({
  ...dokumentKurz(d), ueberpruefung_monate: 12, beleg: null,
  fassungen: [{
    nr: 1, form: 'wortlaut', wortlaut: d.wortlaut, verweis: null, anwendungsbereich: null, status: 'freigegeben', begruendung: null,
    beschluss_kennung: null, pruefsumme: null, vieraugen: false, entschieden_von: personKurz(LEITUNG, 'Geschäftsführung'), entschieden_am: SEIT,
    freigabe_begruendung: null, freigabe: eingetragen, zweite_person: null, ablehnung_begruendung: null, freigegeben_am: ANGELEGT, eingetragen,
  }],
  eintraege: [], saetze: { kopf: null, ueberpruefung: null, freigabe_gesperrt: null }, verlauf: [],
});

/** Messpunkt-Auswahl, Anliegen und leeres Register: die fragt das Portal auch in Welten ohne Energiemanagement. */
function registriereOhneMessen(): void {
  // Ohne Messstellen gibt es keine Bilanz; das Portal lässt ihren Block dann weg.
  get('/sites/:site/bilanz', () => undefined);
  get('/messstellen', () => ({
    messstellen: [], register: [], stichtag: heute(), zeitpunkt: new Date().toISOString(), teilansicht: false,
    aggregat: { unternehmen: { erfuellt: 0, gesamt: 0, text: '' }, standorte: [] },
  }));
}

export function registriereUems(w: Welt): void {
  get('/anliegen', () => []);
  get('/sites/:site/measurement-history/options', () => []);
  if (!w.misst) { registriereOhneMessen(); return; }
  const b = bauen(w);
  const akteur: BewertungAkteur = { sub: LEITUNG.sub, name: LEITUNG.name, rolle: 'Kundenadministrator', art: 'kunde' };

  get('/standorte/vorschlag', () => ({ gruppen: [], anlagenZahl: 0 }));
  get('/portfolio/kpis', (): PortfolioKpi => {
    const m = b.letzterMonat();
    const [jahr, monat] = m.split('-').map(Number);
    const z = b.KENNZAHLEN[0];
    return {
      periode: { von: `${m}-01`, bis: letzterTag(m), jahr, monat },
      verbrauch: { kwh: rund(b.verbrauch(m)), kwh_vorjahr: null, vollstaendig: true },
      kosten: { eur: rund(b.kosten(m)), eur_vorjahr: null, tarif_hinterlegt: true },
      lastspitze: { kw: b.anlage('demo-kupferlohe').zielKw, vereinbart_kw: null, anteil_prozent: null, anlage: 'Werk Kupferlohe', zeitpunkt: null, zeitraum: jahr.toString() },
      datenlage: { aktuell: w.anlagen.length, gesamt: w.anlagen.length },
      leit: {
        kennzeichen: z.kennzeichen, name: z.name, wert: b.kzWert(z, m).wert, einheit: z.einheit, jahr, monat, zustand: 'vollständig',
        ziel_prozent: -4, zielperiode: b.ziel().zielperiode, ziel_wortlaut: b.ziel().wortlaut,
      },
    };
  });

  // -- Messen ---------------------------------------------------------------
  const ms = (id: string) => b.zaehler.find((z) => z.id === id);
  const datenlage = (n: number) => ({ erfuellt: n, gesamt: n, text: `${n} von ${n} Messstellen liefern Daten` });
  get('/messstellen', ({ suche }): MessstellenRegister => {
    const standort = suche.get('standort');
    const anlageId = suche.get('anlage');
    const orte = b.orte.filter((o) => !standort || o.id === standort);
    const gefiltert = b.zaehler.filter((z) => orte.some((o) => o.anlagen.includes(z.anlage)) && (!anlageId || z.anlage.id === anlageId));
    return {
    messstellen: gefiltert.map(b.messstelle) as unknown as MessstellenRegister['messstellen'], register: gefiltert.map(b.registerzeile),
    stichtag: heute(), zeitpunkt: new Date().toISOString(), teilansicht: false,
    aggregat: {
      unternehmen: datenlage(gefiltert.length),
      standorte: orte.map((o) => ({ id: o.id, kurzzeichen: o.kurzzeichen, name: o.name, ...datenlage(b.zaehler.filter((z) => o.anlagen.includes(z.anlage)).length) })),
    },
    };
  });
  get('/standorte/:standort/orte', ({ teile }): OrtsbaumAmStichtag | undefined => {
    const o = b.orte.find((x) => x.id === teile.standort);
    return o && {
      stichtag: heute(), summeGebaeudeM2: null, gebaeudeOhneFlaeche: [], gebaeude: [], archiviert: [],
      standort: {
        id: o.id, kurzzeichen: o.kurzzeichen, name: o.name, adresse: { ...o.anlagen[0].ort, land: 'DE' }, zeitzone: 'Europe/Berlin', zustand: 'aktiv', esFehlt: [],
        bestand: 'vorhanden', bestandText: null, anlagen: o.anlagen.map((a) => ({ id: a.id, name: a.name, gueltigAb: SEIT, gueltigBis: null })),
        anlagenZahl: o.anlagen.length, gebaeudeZahl: 0, bereichZahl: 0, flaecheM2: null, flaecheQuelle: null,
      },
      direktAmStandort: { bereiche: [], messstellenZahl: b.zaehler.filter((z) => o.anlagen.includes(z.anlage)).length },
    };
  });
  get('/unternehmen/bewertung/umfang', (): BewertungUmfang => {
    const je = (anlagen: Anlage[]) => anlagen.map((a) => ({ id: a.id, name: a.name }));
    return {
      id: 'demo-umfang', fassung: 1, gueltig_ab: SEIT, am: heute(), traeger: [{ name: 'Strom', mit_anteil: true }], ausschluesse: [],
      standorte: b.orte.map((o) => ({ id: o.id, name: o.name, anlagen_im_umfang: je(o.anlagen), anzahl_anlagen_im_umfang: o.anlagen.length })),
      anlagen_im_umfang: je(w.anlagen), anzahl_anlagen_im_umfang: w.anlagen.length, nenner_traeger: 'Strom', begruendung: 'Beide Standorte, nur Strom.',
      akteur, created_at: ANGELEGT, aufgehoben_am: null, teilansicht: false,
    };
  });
  get('/auffaelligkeiten', () => ({ abruf: new Date().toISOString(), offen: 0, vermerke: [] }));
  get('/kennzahlen/:id/auffaelligkeiten', ({ teile }) => {
    const k = b.KENNZAHLEN.find((x) => x.id === teile.id);
    return k && { kennzahl: { id: k.id, kennzeichen: k.kennzeichen, name: k.name }, abruf: new Date().toISOString(), offen: 0, vermerke: [] };
  });
  get('/messstellen/:id', ({ teile }) => { const z = ms(teile.id); return z && b.messstelle(z); });
  get('/messstellen/:id/wert', ({ teile }): MessstelleWert | undefined => {
    const z = ms(teile.id);
    return z && { wert: Math.round(b.jetzt(z) * 10) / 10, einheit: 'kW', unvollstaendig: false, fehlende: [], stand: vorMinuten(0.4) };
  });
  get('/messstellen/:id/verlauf', ({ teile }): MessstelleVerlauf | undefined => {
    const z = ms(teile.id);
    return z && {
      messstelle_id: z.id, einheit: 'kWh',
      punkte: Array.from({ length: 30 }, (_, i) => {
        const tag = plusTage(heute(), i - 30);
        return { zeit: tag, wert: Math.round(b.tagWert(z, tag) * 10) / 10 };
      }),
    };
  });
  get('/sites/:site/bilanz', ({ teile, suche }) => {
    const a = w.anlagen.find((x) => x.id === teile.site);
    return a && b.bilanz(a, (suche.get('periode') ?? 'monat') as Bilanz['periode'], suche.get('am') ?? heute());
  });
  get('/bezugsgroessen', (): BezugsgroessenListe => ({ bezugsgroessen: b.bezugsgroessen, bezugsflaechen: [] }));
  get('/bezugsgroessen/:id', ({ teile }) => b.bezugsgroessen.find((x) => x.id === teile.id));
  get('/unternehmen/kostenstellen', (): { stichtag: string | null; kostenstellen: Kostenstelle[] } => ({ stichtag: null, kostenstellen: [] }));
  get('/unternehmen/prozesse', (): { stichtag: string | null; prozesse: Prozess[] } => ({
    stichtag: null,
    prozesse: b.einsaetze.map((e) => ({ id: e.prozessId, kennzeichen: `PZ-${e.kennzeichen.slice(3)}`, name: e.name, eltern: null, gueltig_ab: SEIT, gueltig_bis: null })),
  }));
  get('/unternehmen/messbedarf', () => ({ messbedarfe: [] }));
  get('/unternehmen/prozesse/:id/messstellen', ({ teile, suche }): ProzessMessstellen | undefined => {
    const e = b.einsaetze.find((x) => x.prozessId === teile.id);
    const z = e && ms(e.zaehlerId);
    return e && z && {
      prozess: { id: e.prozessId, kennzeichen: `PZ-${e.kennzeichen.slice(3)}`, name: e.name }, am: suche.get('am') ?? heute(),
      gemessen: [{ id: z.id, kennzeichen: z.kennzeichen, name: z.name }], berechnet: [], hinweise: [],
    };
  });
  get('/energiemanagement/wiedervorlage/zuletzt', (): WiedervorlageZuletzt => ({ stichtag: heute(), tage: 30, eintraege: [] }));

  // -- Auswerten ------------------------------------------------------------
  const zeitraum = (suche: URLSearchParams) => [suche.get('von') ?? `${b.letzterMonat()}-01`, suche.get('bis') ?? letzterTag(b.letzterMonat())] as const;
  const einsatz = (id: string) => b.einsaetze.find((e) => e.id === id);
  get('/unternehmen/energieeinsaetze', () => ({ energieeinsaetze: b.einsaetze.map(b.energieeinsatz) }));
  get('/unternehmen/energieeinsaetze/vorschlaege', () => ({ vorschlaege: [] }));
  get('/unternehmen/energieeinsaetze/:id', ({ teile }) => { const e = einsatz(teile.id); return e && b.energieeinsatz(e); });
  get('/unternehmen/energieeinsaetze/:id/einstufungen', () => ({ fassungen: [] }));
  get('/unternehmen/energieeinsaetze/:id/messbedarf', () => ({ messbedarfe: [] }));
  get('/unternehmen/energieeinsaetze/:id/protokoll', () => ({ aenderungen: [] }));
  get('/unternehmen/bewertung/rangliste', ({ suche }) => b.bewertung(...zeitraum(suche)));
  get('/unternehmen/bewertung/messabdeckung', ({ suche }) => b.abdeckung(...zeitraum(suche)));

  const kz = (id: string) => b.KENNZAHLEN.find((k) => k.id === id);
  get('/kennzahlen', ({ suche }) => ({
    kennzahlen: b.KENNZAHLEN.map((k) => b.kennzahl(k, suche.get('mit') === 'auswertung')),
    ...(suche.get('mit') === 'auswertung' ? { leitkennzahl: b.KENNZAHLEN[0].id } : {}),
  }));
  get('/kennzahlen/:id', ({ teile, suche }) => { const k = kz(teile.id); return k && b.kennzahl(k, suche.get('mit') === 'auswertung'); });
  get('/kennzahlen/:id/werte', ({ teile }) => {
    const k = kz(teile.id);
    if (!k) return undefined;
    const monate = b.zwoelf();
    return {
      kennzahl: { id: k.id, kennzeichen: k.kennzeichen, name: k.name, rechenform: k.rechenform, einheit: k.einheit, einheit_anzeige: k.einheit },
      periode: 'monat', von: `${monate[0]}-01`, bis: letzterTag(monate[11]), zeitzone: 'Europe/Berlin', version: null,
      werte: monate.map((m): KennzahlWert => {
        const v = b.kzWert(k, m);
        return {
          von: `${m}-01`, bis: letzterTag(m), schluessel: m, beschriftung: monatName(m), wert: b.kzText(k, v.wert), zaehler: zahl(v.z), nenner: zahl(v.n),
          einheit: k.einheit, zustand: 'vollständig', richtung: null, kennzeichen: [], abdeckung_prozent: '100', fassung: 'endgueltig',
          endgueltig_ab: null, version: 1, definition_fassung: 1, berechnet_am: vorMinuten(60), grund: null, herkunft: null, versionen: 1,
        };
      }),
    };
  });
  get('/kennzahlen/:id/fassungen', ({ teile }) => { const k = kz(teile.id); return k && { kennzahl_id: k.id, kennzeichen: k.kennzeichen, fassungen: [] }; });

  // -- Verbessern -----------------------------------------------------------
  get('/verbesserung/uebersicht', (): VerbesserungUebersicht => ({
    abruf: new Date().toISOString(),
    zaehler: {
      auffaelligkeiten_offen: 0, abweichungen_offen: 0, abweichungen_ueberfaellig: 0, massnahmen_geplant: 1, massnahmen_ueberfaellig: 0,
      massnahmen_umgesetzt_ohne_bewertung: 1, energieziele_laufend: 1, energieziele_bewertung_faellig: 0, anstoesse_offen: 0, messbedarfe_ueberfaellig: 0,
    },
    faellig: [],
  }));
  get('/energieziele', () => ({ energieziele: [b.ziel()] }));
  get('/energieziele/:id', () => b.ziel());
  get('/energieziele/:id/stand', () => b.zielStand());
  get('/massnahmen', () => ({ abruf: new Date().toISOString(), massnahmen: b.massnahmen() }));
  get('/massnahmen/:id', ({ teile }) => b.massnahmen().find((m) => m.id === teile.id));
  get('/abweichungen', (): { abruf: string; abweichungen: Abweichung[] } => ({ abruf: new Date().toISOString(), abweichungen: [] }));
  get('/bezugsbasen/uebersicht', (): BezugsbasisUebersicht => ({
    stichtag: heute(), laufend: 1, freigegeben: 1, vorlaeufig: 0, mit_anstoss: 0, ueberpruefung_faellig: 0, faellig: [],
  }));

  // -- Nachweisen -----------------------------------------------------------
  get('/berichte', () => ({ berichte: [b.bericht()], abruf: new Date().toISOString() }));
  get('/berichte/:kennung', (): BerichtDetail => ({ bericht: b.bericht(), staende: [], anstoesse: [], abruf: new Date().toISOString() }));
  get('/energiemanagement/wiedervorlage', (): Wiedervorlage => ({
    stichtag: heute(), vorschau_tage: 90, faellig: [],
    vorschau: [{ art: 'massnahme_termin', kennzeichen: 'M-1', titel: 'Leckagen im Druckluftnetz beseitigen', faellig_am: plusTage(heute(), 60), verantwortlich: TECHNIK.name, tage: -60,
      satz: 'Der Termin der Maßnahme rückt näher.', id: 'demo-ma-1', kennzahl_id: null, herleitung: null, bezug: null, einsatz_id: null,
      aufgabe: 'energiemanagement_leiten', zustaendig: null }],
    anzahl_faellig: 0, anzahl_vorschau: 1, nicht_in_liste: [], verantwortung: '', spaeter: [], anzahl_ueberfaellig: 0, anzahl_naechste: 1,
    anzahl_spaeter: 0, aufgaben_lesbar: true,
  }));
  get('/energiemanagement/dokumente', () => ({ dokumente: DOKUMENTE.map(dokumentKurz) }));
  get('/energiemanagement/dokumente/:id', ({ teile }) => { const d = DOKUMENTE.find((x) => x.id === teile.id); return d && dokument(d); });
  get('/energiemanagement/teil-vermerke', () => ({ stichtag: heute(), vermerke: [] }));
  get('/energiemanagement/verzeichnis', () => ({
    stichtag: heute(), verantwortung: '', filter: { gruppe: null, von: null, bis: null, person: null, person_name: null },
    gruppen: [{
      gruppe: 'grundlagen', gruppe_wort: 'Grundlagen', zuschnitt: [], satz: null,
      zeilen: DOKUMENTE.map((d) => ({
        gruppe: 'grundlagen', art: d.art, kennzeichen: d.kennzeichen, titel: d.titel, nr: 1, entschieden_von: LEITUNG.name, eingetragen_von: LEITUNG.name,
        tag: SEIT, pruefsumme: null, ort: 'in_voltpilot', gruppe_wort: 'Grundlagen', ort_satz: 'In VoltPilot',
      })),
    }],
  }));
  get('/energiemanagement/audits', () => ({
    tag: heute(), audits: [],
    naechstes: { rhythmus_monate: 12, faellig_am: null, basis: null, tage: null, satz: null, grund: 'kein_audit' },
  }));
  get('/energiemanagement/feststellungen', () => ({ feststellungen: [] }));
  get('/energiemanagement/managementbewertungen', () => ({ managementbewertungen: [] }));
  get('/energiemanagement/mappen', () => ({ mappen: [] }));
  get('/energiemanagement/personen', () => ({
    personen: [LEITUNG, TECHNIK].map((p, i) => ({
      id: p.sub, name: p.name, funktion: i ? 'Technische Leitung' : 'Geschäftsführung', kuerzel: null, organisation: null,
      konto: { sub: akteur.sub!, name: p.name, zustand: 'aktiv' }, seit: SEIT, bis: null, zustand: 'aktiv', beendet_begruendung: null, eingetragen,
    })),
  }));
  get('/energiemanagement/aufgaben', () => {
    const zuordnungen = [
      { aufgabe: 'unternehmensleitung', wort: 'Leitung des Unternehmens', person: personKurz(LEITUNG, 'Geschäftsführung') },
      { aufgabe: 'energiemanagement_leiten', wort: 'Energiemanagement leiten und an die Leitung berichten', person: personKurz(TECHNIK, 'Technische Leitung') },
    ].map((z, i) => ({
      id: `demo-zu-${i}`, ...z, aufgabe_wortlaut: null, vertretung: null, gilt_ab: SEIT, gilt_bis: null, zustand: 'laufend' as const,
      entschieden_von: personKurz(LEITUNG, 'Geschäftsführung'), begruendung: 'Bei der Einführung festgelegt.', beleg: null, beschluss_kennung: null,
      beendet_begruendung: null, eingetragen,
    }));
    return {
      tag: heute(), leitung: [personKurz(LEITUNG, 'Geschäftsführung')],
      aufgaben: zuordnungen.map((z) => ({ aufgabe: z.aufgabe, wort: z.wort, laufend: [z], satz: null })), zuordnungen,
    };
  });

  // -- Detailseiten ----------------------------------------------------------
  const msNach = (x: string) => b.zaehler.find((z) => z.id === x || z.kennzeichen === x);
  const quelle = (z: Zaehler): MessstelleQuelle => ({
    id: `${z.id}-q`, messstelle_id: z.id, groesse: 'Wirkenergie', richtung: z.art === 'solar' ? 'Erzeugung' : 'Bezug', rolle: 'fuehrend', zweck: null,
    komponente: `${z.anlage.id}-netz`, komponente_name: z.name, anlage: z.anlage.id, kanal: 'power_kw', kanal_name: 'Wirkleistung', kanal_wertart: 'momentanwert',
    herleitung: 'integration', geraet: b.geraet(z), gueltig_ab: SEIT, gueltig_bis: null, status: 'gilt', anfangsstand: null, endstand: null,
    rueckwirkend: false, herkunft: null, eingetragen_am: ANGELEGT, eingetragen_von: LEITUNG.name, anteil: null,
    letzter_wert: { wert: Math.round(b.jetzt(z) * 10) / 10, text: null, einheit: 'kW', zeitpunkt: vorMinuten(0.4) },
  });
  get('/messstellen/:id/quellen', ({ teile }): MessstelleQuellenListe | undefined => {
    const z = msNach(teile.id);
    if (!z) return undefined;
    const q = quelle(z);
    return {
      messstelle_id: z.id, kennzeichen: z.kennzeichen, stichtag: heute(), quellen: [q],
      groessen: [{
        groesse: q.groesse, richtung: q.richtung, einheit: 'kWh', wertart: 'Zählerstand', hauptgroesse: true, lebenszyklus: 'aktiv',
        fuehrend: q, vergleich: [], zeitstrahl: [{ von: SEIT, bis: null, quelle: q.id }],
      }],
    };
  });
  get('/messstellen/:id/werte', ({ teile, suche }): MessstelleWerte | undefined => {
    const z = msNach(teile.id);
    if (!z) return undefined;
    const raster = (suche.get('raster') ?? 'tag') as MessstelleWerte['raster'];
    const von = (suche.get('von') ?? `${b.letzterMonat()}-01`).slice(0, 10);
    const bis = (suche.get('bis') ?? letzterTag(b.letzterMonat())).slice(0, 10);
    // Mit Berliner Versatz: die Seiten lesen Tag und Monat aus dem Anfang des Zeitstempels.
    const iso = (ms: number) => {
      const tag = tagText(ms);
      const minuten = Math.round((ms - mitternacht(tag)) / 60_000);
      const versatz = Math.round((Date.parse(`${tag}T00:00:00Z`) - mitternacht(tag)) / 3_600_000);
      return `${tag}T${String(Math.floor(minuten / 60)).padStart(2, '0')}:${String(minuten % 60).padStart(2, '0')}:00+0${versatz}:00`;
    };
    const tage: string[] = [];
    for (let t = von; t <= bis; t = plusTage(t, 1)) tage.push(t);
    const wert = (ab: number, ende: number, menge: number | null): MessstelleWerte['werte'][number] => ({
      von: iso(ab), bis: iso(ende), beschriftung: null, stunden: (ende - ab) / 3_600_000, tagesdauer: null,
      menge: menge == null ? null : Math.round(menge * 10) / 10, mittel: null, min: null, max: null,
      zustand: menge == null ? 'keine Werte' : 'vollständig', kennzeichen: [], erhalten: null, erwartet: null,
      abdeckung_prozent: menge == null ? 0 : 100, fassung: menge == null ? null : 'endgueltig', endgueltig_ab: null,
      version: menge == null ? null : 1, gebildet_aus: null, quelle: `${z.id}-q`, grund: null, ereignisse: [], herkunft: null, versionen: 1,
    });
    let werte: MessstelleWerte['werte'];
    if (raster === 'viertelstunde' || raster === 'stunde') {
      const je = raster === 'stunde' ? 4 : 1;
      werte = tage.flatMap((tag) => {
        const q = tagesgang(z.anlage, tag);
        return Array.from({ length: 96 / je }, (_, i) => {
          const ab = mitternacht(tag) + i * je * 900_000;
          const kwh = q.slice(i * je, (i + 1) * je).reduce((n, x) => n + (z.art === 'netz' ? Math.max(0, x.gridKw) : z.art === 'solar' ? x.pvKw : z.art === 'laden' ? x.ladenKw : (x.loadKw - x.ladenKw) * z.anteil) / 4, 0);
          return wert(ab, ab + je * 900_000, ab < Date.now() ? kwh : null);
        });
      });
    } else {
      const gruppen = new Map<string, string[]>();
      for (const t of tage) {
        const k = t.slice(0, raster === 'jahr' ? 4 : raster === 'monat' ? 7 : 10);
        gruppen.set(k, [...(gruppen.get(k) ?? []), t]);
      }
      werte = [...gruppen.values()].map((g) => {
        const da = g.filter((t) => t <= heute());
        return wert(mitternacht(g[0]), mitternacht(plusTage(g[g.length - 1], 1)), da.length ? da.reduce((n, t) => n + b.tagWert(z, t), 0) : null);
      });
    }
    const m = b.messstelle(z);
    return {
      messstelle: { id: z.id, kennzeichen: z.kennzeichen, name: z.name, art: 'gemessen', ...m.hauptgroesse! },
      raster, von, bis, zeitzone: 'Europe/Berlin', zeitzone_herkunft: 'standort', version: null,
      quellen: [{ id: `${z.id}-q`, komponente: `${z.anlage.id}-netz`, kanal: 'power_kw', herleitung: 'integration', anteil: null, gueltig_ab: SEIT, gueltig_bis: null }],
      werte, zuordnung: null,
    };
  });
  get('/messstellen/:id/aenderungen', (): Protokoll => ({ eintraege: [], achse: 'eintrag', von: null, bis: null, weiter: null }));
  get('/messstellen/:id/prozesse', ({ teile }): MessstelleProzesse | undefined => {
    const z = msNach(teile.id);
    const e = z && b.einsaetze.find((x) => x.zaehlerId === z.id);
    return z && {
      messstelle_id: z.id, kennzeichen: z.kennzeichen, am: null,
      prozesse: e ? [{ id: `${e.prozessId}-${z.id}`, prozess: { id: e.prozessId, kennzeichen: `PZ-${e.kennzeichen.slice(3)}` }, name: e.name, gueltig_ab: SEIT, gueltig_bis: null, endet_mit_prozess: false }] : [],
    };
  });
  get('/messstellen/:id/verteilung', ({ teile }): MessstelleVerteilung | undefined => {
    const z = msNach(teile.id);
    return z && { messstelle_id: z.id, kennzeichen: z.kennzeichen, am: null, zustand: 'nicht verteilt', anteile: [] };
  });

  get('/geraete/:id/messmittel', ({ teile }) => ({
    geraet_id: teile.id, kennzeichen: 'GR', einbau_kennzeichen: 'GR', zustand: 'nicht_erhoben', genauigkeitsklasse: null, pruefungsart: 'nicht_erhoben',
    pruefung_am: null, pruefung_gueltig_bis: null, beleg: null, wandler: [], laut_hersteller: [],
  }));
  get('/kennzahlen/:id/bezugsbasen/:bid/fassungen/:nr', (): BezugsbasisFassung => ({
    bezugsbasis_id: 'demo-bb-1', bezugsbasis: 'BB-1', kennzahl_id: 'demo-kz-teil', kennzahl: 'Strom je gefertigtem Teil', fassung: 1,
    referenzperiode: `${b.zwoelf()[0]}/${b.zwoelf()[11]}`, methode: 'verhaeltnis', gilt_ab: SEIT, monate: 12, mindest_monate: 12, datenlage: 'vollstaendig',
    datenlage_gruende: [], vorbehalte: [], basiswert: b.kzText(b.KENNZAHLEN[0], b.basiswert()), toleranz_prozent: '5',
    wiedervorlage_monate: 12, variablen: [{ position: 1, rolle: 'nenner', bezugsgroesse_id: 'demo-bg-teile', kennzeichen: 'BG-1', fassung: 1, spannweite_von: null, spannweite_bis: null }],
    faktoren: [], freigabe_status: 'freigegeben', gebildet_am: ANGELEGT, gebildet_von: TECHNIK.name, grundlage: null, pruefsumme: null,
    freigabe: { name: LEITUNG.name, rolle: 'Kundenadministrator', am: ANGELEGT }, freigegeben_am: ANGELEGT,
  }));
  get('/kennzahlen/:id/vergleich', ({ teile }): BezugsbasisVergleich | undefined => {
    const k = kz(teile.id);
    if (!k) return undefined;
    const monate = b.zwoelf();
    const mit = k.id === 'demo-kz-teil';
    const summe = monate.reduce((n, m) => { const v = b.kzWert(k, m); return { z: n.z + v.z, n: n.n + v.n }; }, { z: 0, n: 0 });
    const gesamt = mit ? zahl(summe.z) : null;
    return {
      kennzahl: { id: k.id, kennzeichen: k.kennzeichen, name: k.name, einheit: k.einheit, einheit_anzeige: k.einheit },
      bezugsbasis: mit ? { id: 'demo-bb-1', kennzeichen: 'BB-1', beendet_zum: null, beendet_grund: null } : null,
      von: monate[0], bis: monate[11], zeitzone: 'Europe/Berlin', staende: [], stand_satz: '', satz: null,
      monate: !mit ? [] : monate.map((m) => b.vergleichMonat(k, m)),
      zeitraum: {
        fassung: mit ? 1 : null, gemessen: gesamt, erwartet: gesamt, delta_prozent: mit ? '0.0' : null, band_prozent: mit ? '5' : null,
        richtung: mit ? 'gleich' : null, urteil: mit ? 'im_rahmen' : 'ohne_urteil', grund: mit ? null : 'basis_fehlt', monate: mit ? '12' : null, kennzeichen: [],
        satz: mit ? 'Im Zeitraum der Bezugsbasis liegt der Verbrauch im Rahmen.' : 'Noch keine Bezugsbasis.',
      },
    };
  });
  get('/bezugsflaechen', ({ suche }) => ({ periode_art: suche.get('periode_art') ?? 'tag', von: suche.get('von') ?? heute(), bis: suche.get('bis') ?? heute(), bezugsflaechen: [] }));
  get('/bezugsgroessen/:id/werte', ({ teile }): BezugsgroesseWerte | undefined => {
    const g = b.bezugsgroessen.find((x) => x.id === teile.id);
    if (!g) return undefined;
    const k = b.KENNZAHLEN.find((x) => x.id === (g.id === 'demo-bg-teile' ? 'demo-kz-teil' : 'demo-kz-palette'))!;
    const monate = b.zwoelf();
    return {
      bezugsgroesse_id: g.id, kennzeichen: g.kennzeichen, wertart: g.wertart, einheit: g.einheit, periode_art: 'monat',
      von: `${monate[0]}-01`, bis: letzterTag(monate[11]), fassungen: 'wirksam' as BezugsgroesseWerte['fassungen'],
      werte: monate.map((m) => {
        const betrag = String(b.kzWert(k, m).n);
        const am = `${plusMonate(m, 1)}-02T08:00:00Z`;
        return {
          periode_von: `${m}-01`, periode_bis: letzterTag(m), zeitpunkt: null, zeitzone: 'Europe/Berlin', wirksamer_betrag: betrag, wirksame_fassung: 1, stand_offen: false,
          fassungen: [{
            fassung: 1, vorgang: 'erstwert', status: 'wirksam', stand: null, betrag, ersetzt_fassung: null, begruendung: null, kennzeichen: [],
            herkunft: { art: 'eingabe', von_hand: true, import_kennung: null, import_zeile: null, geliefert_text: null, geliefert_einheit: null },
            urheber: { name: TECHNIK.name, rolle: 'Kundenadministrator', art: 'kunde' }, freigeber: null, eingetragen_am: am,
          }],
        };
      }),
    };
  });
  get('/bezugsgroessen/:id/kanalbindung', () => []);
  get('/bezugsgroessen/:id/kanalbindung/kanaele', () => []);

  const kriterien = (): BewertungKriterienFassung => {
    const k = (kennung: BewertungKriterienFassung['kriterien'][number]['kennung'], schwelle: string | number | null, einheit: '%' | 'kWh' | 'Monate' | null, vergleich: BewertungKriterienFassung['kriterien'][number]['vergleich']) => ({ kennung, schwelle, einheit, vergleich });
    return {
      fassung: 1, werte: { K1: '10', K2: '80', K3: '0', K5: '12', K6: '36', K7: 12, K8: '80', mindest_monate: 12 },
      kriterien: [k('K1', '10', '%', '>='), k('K2', '80', '%', 'kumuliert bis'), k('K3', '0', 'kWh', '>='), k('K4', null, null, null), k('K5', '12', 'Monate', '<='), k('K6', '36', 'Monate', '<='), k('K7', 12, 'Monate', '>='), k('K8', '80', '%', '>=')],
      herkunft: 'Vorgabe', gueltig_ab: SEIT, begruendung: null, akteur, vieraugen: false, freigabe_status: 'freigegeben',
      entschieden_von: akteur, entschieden_am: ANGELEGT, entscheidungs_begruendung: null, created_at: ANGELEGT, aufgehoben_am: null,
    };
  };
  get('/unternehmen/bewertung/kriterien', kriterien);
  get('/unternehmen/bewertung/kriterien/fassungen', () => ({ fassungen: [kriterien()] }));
  get('/unternehmen/vieraugen', () => ({ vieraugen: false, vorgabe: false }));
  get('/energiemanagement/energieeinsaetze/:id/nachweise', ({ teile }) => {
    const e = einsatz(teile.id);
    return e && { energieeinsatz: { id: e.id, kennzeichen: e.kennzeichen, name: e.name }, abruf: new Date().toISOString(), nachweise: [] };
  });
  get('/kennzahlen/:id/bezugsbasen', ({ teile }): { bezugsbasen: Bezugsbasis[] } => ({
    bezugsbasen: teile.id !== 'demo-kz-teil' ? [] : [{
      id: 'demo-bb-1', kennzeichen: 'BB-1', kennzahl_id: 'demo-kz-teil', kennzahl: 'Strom je gefertigtem Teil', zweck: null,
      verantwortlich_name: TECHNIK.name, beendet_zum: null, beendet_grund: null, angelegt_am: ANGELEGT,
      fassungen: [{
        fassung: 1, referenzperiode: `${b.zwoelf()[0]}/${b.zwoelf()[11]}`, methode: 'verhaeltnis', datenlage: 'vollstaendig', freigabe_status: 'freigegeben',
        basiswert: b.kzText(b.KENNZAHLEN[0], b.basiswert()), gilt_ab: SEIT, pruefsumme: null,
      }],
    }],
  }));

  get('/berichte/:kennung/entwurf', (): BerichtEntwurf => {
    const bericht = b.bericht();
    const jahr = bericht.zeitraum;
    const monate = Array.from({ length: 12 }, (_, i) => `${jahr}-${String(i + 1).padStart(2, '0')}`);
    const stand = `${heute()}T08:00:00Z`;
    const jahresWert = (z: Zaehler) => Math.round(monate.reduce((n, m) => n + b.wert(z, m), 0));
    const summeAnlagen = (f: (x: ReturnType<typeof menge>) => number) => Math.round(w.anlagen.reduce((n, a) => n + monate.reduce((k, m) => k + f(menge(a, m)), 0), 0));
    return {
      kennung: bericht.kennung, datenstand: stand, gebildet_von: 'anlegen', neu_gebildet: false, pruefsumme: '', teilansicht: null,
      kopf: `Datenstand ${heute().split('-').reverse().join('.')} 09:00 · Entwurf`,
      abzug: {
        kopf: {
          bericht: bericht.kennung, vorlage: bericht.vorlage, vorlage_fassung: 1,
          geltung: { art: 'unternehmen', kennzeichen: 'U-1', name_zum_datenstand: w.bereich }, unternehmen: w.bereich, sitz: 'Ellerbrück',
          zeitraum: { art: 'jahr', schluessel: jahr, von: `${jahr}-01-01`, bis: `${jahr}-12-31`, zone: 'Europe/Berlin' },
          vergleichszeitraeume: [], datenstand: stand, regelwerk: { software: 'VoltPilot', vertraege: {} },
          darstellung: { zeitzone: 'Europe/Berlin', zahlenformat: 'de-DE', dezimal: ',', rundung: '', sommerzeit: '' },
        },
        zusammenfassung: { netzbezug_kwh: summeAnlagen((x) => x.bezug), einspeisung_kwh: summeAnlagen((x) => x.einspeisung), pv_erzeugung_kwh: summeAnlagen((x) => x.solar) },
        werte: b.zaehler.map((z) => ({
          quelle: z.kennzeichen, name_zum_datenstand: z.name, ort_zum_datenstand: b.ortVon(z.anlage).name, periode: jahr, menge: jahresWert(z), einheit: 'kWh',
          zustand: 'vollständig', abdeckung_prozent: 100, kennzeichen: [], fassung: 'endgültig', endgueltig_ab: stand, version: 1, berechnet_am: stand, zeitzone: 'Europe/Berlin',
        })),
        kennzahlen: b.KENNZAHLEN.map((k) => {
          const summe = monate.reduce((n, m) => { const v = b.kzWert(k, m); return { z: n.z + v.z, n: n.n + v.n }; }, { z: 0, n: 0 });
          return {
            quelle: k.kennzeichen, name_zum_datenstand: k.name, wert: Number(((k.rechenform === 'anteil' ? 100 : 1) * summe.z / summe.n).toFixed(2)), einheit: k.einheit,
            zustand: 'vollständig', abdeckung_prozent: 100, kennzeichen: [], fassung: 'endgültig', version: 1, definition_fassung: 1, eingaenge: [], berechnet_am: stand,
          };
        }),
        qualitaet: { abdeckung_min_prozent: 100, luecken: 0, ersatzwerte: 0, korrekturen_im_zeitraum: 0, vorlaeufig: 0 },
      },
    };
  });

  // -- Standort --------------------------------------------------------------
  get('/standorte/:standort/versorgung', ({ teile }): Versorgung | undefined => {
    const o = b.orte.find((x) => x.id === teile.standort);
    return o && {
      stichtag: heute(), standort: { id: o.id, kennzeichen: o.kurzzeichen, name: o.name }, gebaeude: [],
      ausserhalbGebaeude: b.zaehler.filter((z) => o.anlagen.includes(z.anlage)).map((z) => ({
        messstelle: { kennzeichen: z.kennzeichen, name: z.name }, anlage: { id: z.anlage.id, name: z.anlage.name, netzanschlussKennzeichen: null },
      })),
    };
  });
  get('/standorte/:standort/wetter', () => ({ koordinaten: true, gradtagzahlen: [] }));
}
