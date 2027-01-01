/**
 * Ein Lauf über alle Größen: alle Aufgaben teilen sich je Größe denselben Speicher in
 * derselben Jahresrechnung.
 */
import { fahre, ohneSpeicher, type Fluss, type Geraet, type Marktreihen } from "./fahrplan";
import { energieKwh } from "./reihen";
import { spitzenzielKw } from "./spitze";
import {
  SLOTS,
  type Aufgaben, type Einzelheiten, type Ergebnis, type Fall, type Gegenprobe, type Groessenergebnis,
  type Herkunft, type Jahreslauf, type Reihe,
} from "./typen";
import { anschaffungEur, barwertfaktor, netzentgeltAst } from "./wirtschaft";

const HAUSGROESSEN = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 20];
/** Betriebsgrößen bei 112 kW höchster Leistung; andere Betriebe anteilig. */
const BETRIEBSGROESSEN = [10, 20, 30, 40, 50, 60, 80, 100, 125, 150, 200, 250];
/** Anteile der Kapazität, die für Lastspitzen zurückgehalten werden können. */
const RESERVEANTEILE = [0, 0.25, 0.5, 1];
export const FAST_GLEICH_GUT = 0.9;
/** Ab diesem Anteil am höchsten Gewinn gelten zwei Größen als gleich gut, und die kleinere gewinnt. */
const GLEICHAUF = 0.98;
const AUFGABENFOLGE = [
  ["solar", "solar"], ["spitze", "spitze"], ["guenstigLaden", "guenstig-laden"],
] as const;

export function passendeGroessen(fall: Fall, spitzeKw: number): number[] {
  if (fall.groessen) return fall.groessen;
  if (!fall.netz) return HAUSGROESSEN;
  const f = spitzeKw / 112;
  return BETRIEBSGROESSEN.map((x) => gerundet(x * f)).filter((x, i, a) => a.indexOf(x) === i);
}

function gerundet(kwh: number): number {
  const stufe = kwh < 15 ? 1 : kwh < 60 ? 5 : kwh < 200 ? 10 : kwh < 1000 ? 25 : 100;
  return Math.max(1, Math.round(kwh / stufe) * stufe);
}

/** Höher wird nicht gesucht, auch wenn der Gewinn noch steigt. */
const GROESSTE_KWH = 5000;

/** Preise und Netzentgelt eines Jahres samt dem Jahr ohne Speicher. */
export interface Basis {
  fall: Fall;
  markt: Marktreihen;
  /** Arbeitspreis Netz, der in `markt.kauf` enthalten ist */
  apImKauf: number;
  ohne: Jahreslauf;
}

function markt(fall: Fall, boerse: Reihe, ap: number): Marktreihen {
  const kauf = new Float32Array(SLOTS), erloes = new Float32Array(SLOTS);
  const b = fall.bezugspreis, v = fall.verguetung;
  for (let i = 0; i < SLOTS; i++) {
    const spot = boerse[i] / 1000;
    kauf[i] = (b.art === "boerse" ? spot * (1 + b.umsatzsteuer) + b.aufschlagEurJeKwh : b.eurJeKwh) + ap;
    erloes[i] = v.nichtsBeiNegativemPreis && spot < 0 ? 0 : v.eurJeKwh;
  }
  return { last: fall.last, solar: fall.solar, kauf, erloes };
}

/** Rechnet den Fluss auf den Preisast um, der nach seiner Spitze wirklich gilt. */
export function jahreslauf(fall: Fall, f: Fluss, apImKauf: number, mitSpeicher: boolean): Jahreslauf {
  const ast = fall.netz
    ? netzentgeltAst(fall.netz, f.bezugKwh, f.spitzeKw)
    : { stunden: f.spitzeKw > 0 ? f.bezugKwh / f.spitzeKw : 0, oben: false, lp: 0, ap: 0 };
  const einkaufEur = f.kaufEur + f.bezugKwh * (ast.ap - apImKauf);
  const leistungspreisEur = f.spitzeKw * ast.lp;
  const eigenverbrauchEur = mitSpeicher
    ? fall.speicher.eigenverbrauchW * 8.76 * fall.speicher.eigenverbrauchEurJeKwh
    : 0;
  return {
    bezugKwh: f.bezugKwh,
    einspeisungKwh: f.einspeisungKwh,
    abgeregeltKwh: f.abgeregeltKwh,
    geladenKwh: f.geladenKwh,
    entladenKwh: f.entladenKwh,
    netzladungKwh: f.netzladungKwh,
    speicherstandStartKwh: f.speicherstandStartKwh,
    speicherstandEndeKwh: f.speicherstandEndeKwh,
    spitzeKw: f.spitzeKw,
    einkaufEur,
    arbeitspreisNetzEur: f.bezugKwh * ast.ap,
    leistungspreisEur,
    verguetungEur: f.erloesEur,
    eigenverbrauchEur,
    kostenEur: einkaufEur + leistungspreisEur + eigenverbrauchEur - f.erloesEur,
    benutzungsstunden: ast.stunden,
    oberesNetzentgelt: ast.oben,
  };
}

export function basis(fall: Fall, boerse: Reihe = fall.boerse): Basis {
  const grenze = fall.einspeisegrenzeKw ?? Infinity;
  let apImKauf = 0;
  let m = markt(fall, boerse, 0);
  let f = ohneSpeicher(m, grenze);
  if (fall.netz) {
    apImKauf = netzentgeltAst(fall.netz, f.bezugKwh, f.spitzeKw).ap;
    m = markt(fall, boerse, apImKauf);
    f = ohneSpeicher(m, grenze);
  }
  return { fall, markt: m, apImKauf, ohne: jahreslauf(fall, f, apImKauf, false) };
}

interface Speicherlauf {
  fluss: Fluss;
  jahr: Jahreslauf;
  zielKw?: number;
  reserveAnteil: number;
}

/** Eine Größe mit einem Bündel von Aufgaben; bei Lastspitzen der beste Reserveanteil. */
export function speicherlauf(
  b: Basis, kwh: number, aufgaben: Aufgaben, anteile: readonly number[], spur = false,
): Speicherlauf {
  const { fall } = b, sp = fall.speicher;
  const kapazitaet = kwh * sp.mittlereKapazitaet * (1 - fall.reserveAnteil);
  const leistung = kwh * sp.mittlereKapazitaet * sp.leistungJeKwh;
  const eta = Math.sqrt(sp.wirkungsgrad);

  let m = b.markt;
  let vorbei: Float32Array | undefined;
  if (!aufgaben.solar) {
    const solar = new Float32Array(SLOTS);
    vorbei = new Float32Array(SLOTS);
    for (let i = 0; i < SLOTS; i++) {
      solar[i] = Math.min(m.solar[i], m.last[i]);
      vorbei[i] = m.solar[i] - solar[i];
    }
    m = { ...m, solar };
  }
  // Lastspitzen allein: der Fahrplan jagt keine Börsenpreise, gebucht wird trotzdem zum echten Preis
  let planmarkt = m;
  if (fall.bezugspreis.art === "boerse" && !aufgaben.guenstigLaden && aufgaben.spitze) {
    let mittel = 0;
    for (let i = 0; i < SLOTS; i++) mittel += m.kauf[i];
    planmarkt = { ...m, kauf: new Float32Array(SLOTS).fill(mittel / SLOTS) };
  }

  let beste: Speicherlauf | null = null;
  for (const anteil of aufgaben.spitze ? anteile : [0]) {
    const geraet: Geraet = {
      kapazitaetKwh: kapazitaet,
      leistungKw: leistung,
      eta,
      verschleissEurJeKwh: sp.verschleissEurJeKwh,
      einspeisegrenzeKw: fall.einspeisegrenzeKw ?? Infinity,
      netzladen: aufgaben.guenstigLaden || aufgaben.spitze,
      zielKw: Infinity,
      reserveKwh: 0,
    };
    let zielKw: number | undefined;
    if (aufgaben.spitze && anteil > 0) {
      // 0,3 % Abstand: exakt am Grenzwert wäre der Speicher beim ersten Prognosefehler leer
      zielKw = spitzenzielKw(m.last, m.solar, kapazitaet * anteil, leistung, eta) * 1.003;
      geraet.zielKw = zielKw;
      geraet.reserveKwh = anteil * kapazitaet;
    } else if (fall.netz) {
      // Laden aus dem Netz darf die Spitze nie erhöhen
      geraet.zielKw = b.ohne.spitzeKw;
    }
    const fluss = fahre(planmarkt, geraet, { wissen: "vergangenheit", vorbei, spur: spur || planmarkt !== m });
    if (planmarkt !== m) {
      fluss.kaufEur = 0;
      for (let i = 0; i < SLOTS; i++) {
        const netz = fluss.netzKw![i];
        if (netz > 0) fluss.kaufEur += netz * 0.25 * m.kauf[i];
      }
    }
    const jahr = jahreslauf(fall, fluss, b.apImKauf, true);
    if (!beste || jahr.kostenEur < beste.jahr.kostenEur) {
      beste = { fluss, jahr, zielKw, reserveAnteil: anteil };
    }
  }
  return beste!;
}

export function bewerte(b: Basis, kwh: number, lauf: Speicherlauf): Groessenergebnis {
  const { fall } = b;
  const anschaffung = anschaffungEur(fall.speicher, kwh);
  const vorteil = b.ohne.kostenEur - lauf.jahr.kostenEur;
  const ersparnis = vorteil - anschaffung * fall.speicher.wartungAnteil;
  const verbrauch = energieKwh(fall.last);
  return {
    kwh,
    anschaffungEur: anschaffung,
    vorteilEur: vorteil,
    ersparnisEur: ersparnis,
    gewinnEur: barwertfaktor(fall.zins, fall.jahre) * ersparnis - anschaffung,
    bezahltNachJahren: ersparnis > 0 ? anschaffung / ersparnis : Infinity,
    eigeneVersorgung: verbrauch > 0 ? 1 - lauf.jahr.bezugKwh / verbrauch : 0,
    vollzyklen: lauf.jahr.entladenKwh / (kwh * fall.speicher.mittlereKapazitaet),
    jahr: lauf.jahr,
    spitzenzielKw: lauf.zielKw,
    spitzenreserveAnteil: lauf.reserveAnteil,
  };
}

/** Aufgaben, für die der Fall überhaupt etwas hergibt. */
export function wirksameAufgaben(fall: Fall): Aufgaben {
  return {
    solar: fall.aufgaben.solar && energieKwh(fall.solar) > 0,
    spitze: fall.aufgaben.spitze && !!fall.netz,
    guenstigLaden: fall.aufgaben.guenstigLaden && fall.bezugspreis.art === "boerse",
  };
}

/**
 * Die kleinste Größe, deren Gewinn höchstens 2 % unter dem höchsten liegt: für ein paar Euro in
 * 15 Jahren soll niemand einen größeren Speicher kaufen, und so knapp liegt auch die Rechnung
 * nicht richtig. Bringt keine Größe Gewinn, die mit dem kleinsten Verlust.
 */
export function empfohleneGroesse<T extends { kwh: number; gewinnEur: number }>(groessen: readonly T[]): T {
  const hoechster = Math.max(...groessen.map((g) => g.gewinnEur));
  const schwelle = hoechster > 0 ? hoechster * GLEICHAUF : hoechster;
  return groessen.filter((g) => g.gewinnEur >= schwelle).reduce((a, g) => (g.kwh < a.kwh ? g : a));
}

/**
 * Rechnet den Fall in Schritten. Jeder `yield` meldet den Fortschritt (0 bis 1) und die bisher
 * fertigen Größen; wer rechnet, kann dazwischen abbrechen.
 */
export function* rechneSchrittweise(
  fall: Fall,
): Generator<{ anteil: number; groessen: Groessenergebnis[] }, Ergebnis> {
  pruefe(fall);
  const b = basis(fall);
  const aufgaben = wirksameAufgaben(fall);
  const groessen: Groessenergebnis[] = [];
  const ergebnis: Ergebnis = {
    ohneSpeicher: b.ohne,
    verbrauchKwh: energieKwh(fall.last),
    solarKwh: energieKwh(fall.solar),
    groessen,
    besteKwh: null,
    lohntSich: false,
    fastGleichGutKwh: [],
    herkunft: null,
    gegenproben: [],
  };
  if (!aufgaben.solar && !aufgaben.spitze && !aufgaben.guenstigLaden) return ergebnis;

  const liste = [...passendeGroessen(fall, b.ohne.spitzeKw)];
  const andere = fall.bezugspreis.art === "boerse" ? fall.boerseGegenprobe : undefined;
  const durchgaenge = 1 + (andere ? 1 : 0) + (aufgaben.spitze ? 1 : 0);
  let fertig = 0, anteil = 0;
  // kommen Größen hinzu, bleibt der Fortschritt stehen, statt zurückzuspringen
  const stand = () => {
    anteil = Math.max(anteil, ++fertig / (liste.length * durchgaenge + 1));
    return { anteil, groessen };
  };

  let letzterAnteil: number | null = null;
  for (let i = 0; i < liste.length; i++) {
    const kwh = liste[i];
    // der beste Reserveanteil wandert mit der Größe nur langsam: Nachbarn genügen
    let anteile: readonly number[] = RESERVEANTEILE;
    if (letzterAnteil !== null) {
      const k = RESERVEANTEILE.indexOf(letzterAnteil);
      anteile = RESERVEANTEILE.slice(Math.max(0, k - 1), k + 2);
    }
    const lauf = speicherlauf(b, kwh, aufgaben, anteile);
    if (aufgaben.spitze) letzterAnteil = lauf.reserveAnteil;
    groessen.push(bewerte(b, kwh, lauf));
    // bringt die größte Größe den höchsten Gewinn, ist das Beste womöglich noch nicht erreicht
    const neu = gerundet(kwh * 1.25);
    if (!fall.groessen && i === liste.length - 1 && neu > kwh && neu <= GROESSTE_KWH &&
        groessen.every((g) => g.gewinnEur <= groessen[i].gewinnEur)) liste.push(neu);
    yield stand();
  }

  const beste = empfohleneGroesse(groessen);
  ergebnis.besteKwh = beste.kwh;
  ergebnis.lohntSich = beste.gewinnEur > 0;
  ergebnis.fastGleichGutKwh = groessen
    .filter((g) => g === beste || (beste.gewinnEur > 0 && g.gewinnEur >= beste.gewinnEur * FAST_GLEICH_GUT))
    .map((g) => g.kwh);

  const w = barwertfaktor(fall.zins, fall.jahre);
  const lohnendeGroesse = (werte: { kwh: number; gewinnEur: number }[]) => {
    const g = empfohleneGroesse(werte);
    return g.gewinnEur > 0 ? g.kwh : null;
  };
  const probe = (id: Gegenprobe["id"], werte: { kwh: number; gewinnEur: number }[]) => {
    ergebnis.gegenproben.push({
      id,
      gewinnEur: werte.find((x) => x.kwh === beste.kwh)!.gewinnEur,
      besteKwh: lohnendeGroesse(werte),
      gewinne: werte.map(({ kwh, gewinnEur }) => ({ kwh, gewinnEur })),
    });
  };
  probe("speicher-teurer", groessen.map((g) => {
    const i = g.anschaffungEur * 1.25;
    return { kwh: g.kwh, gewinnEur: w * (g.vorteilEur - i * fall.speicher.wartungAnteil) - i };
  }));
  if (fall.bezugspreis.art === "fest" && !fall.netz) {
    probe("strom-billiger", groessen.map((g) => ({
      kwh: g.kwh,
      gewinnEur: w * (g.ersparnisEur - (b.ohne.bezugKwh - g.jahr.bezugKwh) * 0.05) - g.anschaffungEur,
    })));
  }

  if (andere) {
    const b2 = basis(fall, andere);
    const werte: Groessenergebnis[] = [];
    for (let i = 0; i < liste.length; i++) {
      const lauf = speicherlauf(b2, liste[i], aufgaben, [groessen[i].spitzenreserveAnteil]);
      werte.push(bewerte(b2, liste[i], lauf));
      yield stand();
    }
    probe("andere-boersenpreise", werte);
  }

  if (aufgaben.spitze) {
    // ab 2029 zählt nur, was der Speicher ohne gekappte Spitzen spart
    const ohneSpitze = { ...aufgaben, spitze: false };
    const bis2028 = barwertfaktor(fall.zins, 2);
    const werte: { kwh: number; gewinnEur: number }[] = [];
    for (const g of groessen) {
      // auch eine zufällig gekappte Spitze zählt später nicht
      const spaeter = (ohneSpitze.solar || ohneSpitze.guenstigLaden
        ? ohneLeistungspreis(b, b.ohne) - ohneLeistungspreis(b, speicherlauf(b, g.kwh, ohneSpitze, [0]).jahr)
        : 0) - g.anschaffungEur * fall.speicher.wartungAnteil;
      werte.push({
        kwh: g.kwh,
        gewinnEur: bis2028 * g.ersparnisEur + (w - bis2028) * spaeter - g.anschaffungEur,
      });
      yield stand();
    }
    probe("spitzen-nur-bis-2028", werte);
  }

  ergebnis.herkunft = herkunft(b, beste);
  yield stand();
  return ergebnis;
}

/** Kosten eines Jahres, wenn Lastspitzen nichts mehr kosten und der Arbeitspreis gleich bleibt. */
function ohneLeistungspreis(b: Basis, j: Jahreslauf): number {
  return j.kostenEur - j.leistungspreisEur - j.arbeitspreisNetzEur + j.bezugKwh * b.apImKauf;
}

/**
 * Teilt den Vorteil einer Größe auf die Aufgaben auf: eine nach der anderen zuschalten und
 * jeweils nur den Zuwachs zählen.
 */
export function herkunft(b: Basis, g: Groessenergebnis): Herkunft {
  const aufgaben = wirksameAufgaben(b.fall);
  const folge = AUFGABENFOLGE.filter(([k]) => aufgaben[k]);
  const nichts: Aufgaben = { solar: false, spitze: false, guenstigLaden: false };
  const vorteil = (a: Aufgaben) => b.ohne.kostenEur - speicherlauf(b, g.kwh, a, RESERVEANTEILE).jahr.kostenEur;
  const dazu = { ...nichts };
  let bisher = 0, einzeln = 0;
  const anteile = folge.map(([k, aufgabe], i) => {
    dazu[k] = true;
    const summe = i === folge.length - 1 ? g.vorteilEur : vorteil(dazu);
    const eur = summe - bisher;
    bisher = summe;
    einzeln += folge.length === 1 ? g.vorteilEur : vorteil({ ...nichts, [k]: true });
    return { aufgabe, eur };
  });
  return { anteile, einzelnAddiertEur: einzeln };
}

/** Herkunft und Viertelstunden-Verlauf zu einer Größe, die `rechne` schon bewertet hat. */
export function einzelheiten(fall: Fall, groesse: Groessenergebnis): Einzelheiten {
  const b = basis(fall);
  const aufgaben = wirksameAufgaben(fall);
  const mit = speicherlauf(b, groesse.kwh, aufgaben, [groesse.spitzenreserveAnteil], true);
  const ohne = ohneSpeicher(b.markt, fall.einspeisegrenzeKw ?? Infinity, true);
  return {
    kwh: groesse.kwh,
    herkunft: herkunft(b, groesse),
    netzKw: mit.fluss.netzKw!,
    netzOhneKw: ohne.netzKw!,
    standKwh: mit.fluss.standKwh!,
  };
}

export function rechne(fall: Fall): Ergebnis {
  const lauf = rechneSchrittweise(fall);
  for (;;) {
    const schritt = lauf.next();
    if (schritt.done) return schritt.value;
  }
}

function pruefe(fall: Fall) {
  for (const [name, r] of [
    ["last", fall.last], ["solar", fall.solar], ["boerse", fall.boerse],
    ["boerseGegenprobe", fall.boerseGegenprobe],
  ] as const) {
    if (!r) continue;
    if (r.length !== SLOTS) throw new Error(`Reihe ${name}: ${r.length} statt ${SLOTS} Viertelstunden`);
    for (let i = 0; i < r.length; i++) {
      if (!Number.isFinite(r[i])) throw new Error(`Reihe ${name}: kein Wert in Viertelstunde ${i}`);
    }
  }
}
