import { useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import { Modal } from '../../designsystem/components/shell/Modal';
import { KNOWN_ROLES, roleLabel, type SlotRole } from '../fahrplanWhy';
import type { PlanWordingKind } from '../schedule';
import type { RollenKanonischerWert, SiteTopology } from '../api';
import type { AnlagenSub } from '../nav';
import { knotenZiel } from '../livePuls';
import { verlaufHash } from '../verlauf';
import { showTechnicalLayer } from '../rollen';
import type { ErzeugerBuehne } from '../erzeuger';
import type { AusstattungStand } from '../ausstattungFlaechen';
import { erzeugungsQuelle, erzeugungWorte } from '../erzeugungsart';
import type { JetztFluss } from '../flussJetzt';
import { standTime } from '../datenAlter';
import type { VerlaufStand } from '../lage';
import { lueckenSatz, teilSatz, widerspruchSatz, type AelterePosten, type FlussBilanz } from '../flussBilanz';
import { erzeugungListe, kuerzen, ohneAufteilung, rollenListe, verbrauchListe, type Liste } from '../flussListen';
import {
  herkunftMoment,
  knotenTexte,
  kw,
  kwh,
  paarText,
  PAARE,
  quellenStrom,
  prozent,
  satz,
  TOTBAND_KW,
  TOTBAND_KWH,
  type Ansicht,
  type Betrieb,
  type FlussEnergie,
  type FlussWerte,
  type Herkunft,
  type Quelle,
  type Rolle,
  type Zeitbezug,
} from '../leitungsplan';
import type { PvComposition, PvContribution } from '../pvComposition';
import { energieBis, hoechsterBezug, tagesSkala, uhrzeit, type Tag } from '../tagesleiste';
import type { VerbrauchKomposition } from '../verbrauchKomposition';
import { BottomSheet } from './BottomSheet';
import { Leitungsplan } from './Leitungsplan';
import { Tagesleiste } from './Tagesleiste';
import './EnergieBuehne.css';

const ROLLEN = new Set<string>(KNOWN_ROLES);

/**
 * **Die Bühne des Cockpits** (Konzept `docs/konzepte/cockpit-tagesfilm`, Kopf
 * und Zeitwahl seit Konzept b1 vom 20.10.2026): Uhrzeit, Umschalter „Jetzt · kW
 * / Heute · kWh“, ein Satz zum Moment, der Energiefluss als Leitungsplan, direkt
 * darunter die Tagesleiste und danach „Verbrauch im Detail“. Jeder Knoten und
 * jede Zeile öffnet am Telefon ein Blatt, am Rechner das zentrierte `Modal`. Die
 * Listen sind der EINE Ort der Geräte im Cockpit (kein Komponenten-Board mehr
 * darunter).
 *
 * Die vier Werte des Moments stehen an den Knoten - es gibt keinen zweiten Werteblock daneben, und
 * „Überwachen“ wohnt nur unter Meldungen › Einstellen (Konzept b1, Entscheide E1/E3).
 *
 * Messung, Plan und Jetzt bleiben getrennt: die Marke oben sagt, was gerade
 * zu sehen ist („Live“, „gemessen“, „Plan · Tätigkeit“, „Energie · gemessen“),
 * und nur „Live“ bewegt sich. Die Tagesleiste steht direkt unter dem Fluss,
 * weil die Liste beim Verlassen von „jetzt“ kürzer wird - stünde die Leiste
 * darunter, spränge sie nach dem ersten Tipp unter dem Finger weg.
 */
export function EnergieBuehne({
  jetzt,
  stale = false,
  betrieb,
  tag,
  zielKw = null,
  grenze = null,
  hinweis = null,
  verbrauch = null,
  pv = null,
  rollen = null,
  reserveProzent = null,
  planKind = 'eigenverbrauch',
  isPhone,
  now = new Date(),
  onBlatt,
  onOpenSub,
  verlaufAnlage = null,
  erzeuger = null,
  bilanz = null,
  seite = null,
  direktvermarktungChip = null,
  stand = JETZT_LIVE,
  verlauf = null,
  ausstattung = null,
}: {
  jetzt: JetztFluss;
  stale?: boolean;
  betrieb: Betrieb;
  /** Der heutige Tag aus Verlauf und Fahrplan; null = noch nicht geladen (dann keine Tagesleiste). */
  tag: Tag | null;
  zielKw?: number | null;
  /** Laufende Bezugsgrenze; `von`/`bis` in ms begrenzen ihre Linie und ihr Wort auf das Fenster. */
  grenze?: { satz: string; von: number; bis: number } | null;
  hinweis?: string | null;
  verbrauch?: VerbrauchKomposition | null;
  pv?: PvComposition | null;
  /** Die kanonischen Rollen-Werte (`GET …/rollen/…`): ihre Aufschlüsselung je Gerät steht im Blatt des Knotens. */
  rollen?: { pv: RollenKanonischerWert | null; load: RollenKanonischerWert | null; grid: RollenKanonischerWert | null } | null;
  reserveProzent?: number | null;
  planKind?: PlanWordingKind;
  isPhone: boolean;
  now?: Date;
  /** Ein Blatt geht auf (Rolle) oder zu (null) - z. B. um die Tagessummen je Gerät erst dann zu holen. */
  onBlatt?: (art: Rolle | null) => void;
  /** Absprung aus dem Blatt (Verlauf › Messwerte, Ihre Geräte). */
  onOpenSub?: (sub: AnlagenSub) => void;
  /** Die Anlage und ihre Topologie: „Verlauf ansehen“ öffnet im Reiter „Messwerte“ den Messwert des Knotens. */
  verlaufAnlage?: { siteId: string; topology: SiteTopology | null } | null;
  /**
   * Erzeugeranlage an einer Anlagensteuerung (Konzept „Erzeuger am WAGO-Modbus-Server“, EZ-8): der
   * Moment „jetzt“ kommt dann aus dem Bild der Steuerung (`jetzt` ist schon daraus gebildet), der Satz
   * nennt die Vorgabe, der obere Knoten heißt „Erzeugung“ mit Motor oder Sonne, der untere „Hof“ bzw.
   * „Verbrauch“ (= Erzeugung + Netzpunkt). Ohne Netzpunkt (EW-16 C) stehen Netz und Hof als „—“, nie 0.
   */
  erzeuger?: ErzeugerBuehne | null;
  /**
   * Die Bilanz des Moments „jetzt“ (`flussBilanz`): passt der Satz der vier Werte nicht zusammen, gibt
   * es keine Anteile, und die Teile, die fehlen oder veraltet sind, stehen unter dem Satz. `null` = kein
   * Befund (Erzeugeranlage, Prüfbühnen ohne Topologie).
   */
  bilanz?: Pick<FlussBilanz, 'luecken' | 'stimmig' | 'weitereErzeuger' | 'anzeigeWerte'> | null;
  /**
   * Die Spalte NEBEN dem Fluss am Rechner (Konzept `vp-cockpit-privat-konzept`, E4 = A): Leitkachel
   * oder „Heute“, darunter die Steuerzeile. Sie steht nur neben Kopf, Satz und Leitungsplan - Tagesleiste
   * und Listen laufen darunter über die volle Breite. So ist sie nie höher als der Fluss; vorher war sie
   * so hoch wie Fluss, Tagesleiste und Geräteliste zusammen und blieb zu drei Vierteln leer.
   */
  seite?: ReactNode;
  /** §7.3 Stelle 3: der ruhige Chip am Netz-Knoten, nur solange die Partner-Grenze unter 100 % liegt. */
  direktvermarktungChip?: string | null;
  /**
   * Von wann die Werte von „jetzt“ sind (`liveWerte.ts`). „Live“ steht nur neben frischen Werten; sonst nennen Uhr und
   * Marke den Stand und der Satz behauptet nichts über diesen Moment. `null` = noch unbekannt, dann steht keine Marke
   * da. Ohne Angabe (Prüfbühnen) gelten die Werte als live.
   */
  stand?: BuehnenStand | null;
  /** Bis wohin die Tageswerte reichen, solange das nicht „bis jetzt“ ist (`lage.ts`). */
  verlauf?: VerlaufStand | null;
  /** Was die Anlage erzeugt: Wörter und Zeichen des oberen Knotens. Unbekannt: Sonne wie vorher. */
  ausstattung?: AusstattungStand;
}) {
  const quelle = erzeugungsQuelle(ausstattung);
  const symbol = erzeuger?.knoten.symbol === 'motor' ? 'flame' : erzeugungWorte(ausstattung).symbol;
  const [ansicht, setAnsicht] = useState<Ansicht>('jetzt');
  const [gewaehlt, setGewaehlt] = useState<number | null>(null);
  const [blatt, setBlatt] = useState<{ art: Rolle } | null>(null);
  const ausloeser = useRef<HTMLElement | null>(null);
  const jetztQ = tag?.jetzt ?? 0;
  // Die letzte wählbare Viertelstunde: bei „Heute · kWh“ jetzt, sonst das Tagesende (Plan).
  const letzteQ = ansicht === 'heute' ? jetztQ : (tag?.viertel.length ?? 1) - 1;
  const q = Math.min(gewaehlt ?? jetztQ, letzteQ);
  const waehle = (n: number) => setGewaehlt(Math.max(0, Math.min(letzteQ, n)));

  // --- Der Moment -----------------------------------------------------------
  let werte: FlussWerte;
  // JEDE Zahl, die die Person sieht (Knoten, Satz, Leitungsplan, „Zahlen als Liste“, jedes Blatt und
  // „Verbrauch im Detail“), kommt aus `werteKarte`, nie aus dem rohen `werte` - sonst sähe die Person
  // denselben Rundungs-Widerspruch einen Klick weiter (Captain-Befund Schramm „Zuhause" 28.11.2026
  // 20:13: Speicher „0,4 kW“ am Knoten, aber „0,5 kW“ im Blatt). Jetzt live mit stimmiger Bilanz:
  // `bilanz.anzeigeWerte` statt `werte`, damit Sonne, Speicher, Netz und Haus nach dem Runden auf
  // 0,1 kW immer exakt aufgehen UND überall dieselbe Zahl zeigen (`flussBilanz.anzeigeWerte`). Die
  // EINZIGE Ausnahme ist die geräteweise Aufschlüsselung selbst (`verbrauch`/`pv`, aus der
  // PV-/Verbrauchs-Zusammensetzung): ihre Zeilen bleiben die echte Messung je Gerät - nur ihre
  // SUMMENZEILE (`hausKw`) wird auf `werteKarte.load` gezogen, damit sie der Knoten-Zahl entspricht.
  let werteKarte: FlussWerte;
  let herkunft: Herkunft | null;
  let energie: FlussEnergie | null = null;
  let socPct: number | null;
  let zeit: Zeitbezug;
  let skala: number;
  let preisCt: number | null = null;
  const v = tag?.viertel[q];
  const liveMax = Math.max(...[jetzt.werte.pv, jetzt.werte.load, jetzt.werte.batt, jetzt.werte.grid].map((x) => Math.abs(x ?? 0)));
  if (ansicht === 'heute' && tag) {
    const e = energieBis(tag, q);
    energie = e.energie;
    werte = {
      pv: e.energie.pv,
      load: e.energie.load,
      batt: e.energie.laden == null || e.energie.abgeben == null ? null : e.energie.laden - e.energie.abgeben,
      grid: e.energie.bezug == null || e.energie.einspeisung == null ? null : e.energie.bezug - e.energie.einspeisung,
    };
    herkunft = e.herkunft;
    skala = tagesSkala(energieBis(tag, jetztQ));
    socPct = q === jetztQ ? jetzt.socPct : v?.socPct ?? null;
    zeit = 'gemessen';
    werteKarte = werte;
  } else if (!tag || q === jetztQ) {
    werte = jetzt.werte;
    werteKarte = bilanz?.anzeigeWerte ?? werte;
    // Passen die vier Werte nicht als EIN Satz zusammen, erfindet der Fluss keine Aufteilung.
    herkunft = bilanz && !bilanz.stimmig ? null : herkunftMoment(werteKarte);
    socPct = jetzt.socPct;
    zeit = 'live';
    skala = Math.max(tag?.maxKw ?? 0, liveMax);
    preisCt = v?.preisCt ?? v?.planPreisCt ?? null;
  } else if (q < jetztQ) {
    werte = v?.gemessen ?? { pv: null, load: null, batt: null, grid: null };
    herkunft = v?.gemessen ? herkunftMoment(v.gemessen) : null;
    socPct = v?.socPct ?? null;
    zeit = 'gemessen';
    skala = Math.max(tag.maxKw, liveMax);
    preisCt = v?.preisCt ?? null;
    werteKarte = werte;
  } else {
    werte = v?.plan ?? { pv: null, load: null, batt: null, grid: null };
    herkunft = v?.plan ? herkunftMoment(v.plan) : null;
    socPct = v?.planSocPct ?? null;
    zeit = 'plan';
    skala = Math.max(tag.maxKw, liveMax);
    preisCt = v?.planPreisCt ?? null;
    werteKarte = werte;
  }
  if (!jetzt.hat.batt) {
    werte = { ...werte, batt: werte.batt ?? 0 };
    werteKarte = { ...werteKarte, batt: werteKarte.batt ?? 0 };
  }
  const heute = ansicht === 'heute';
  // Erzeugeranlage: das Bild der Steuerung kennt seine Messzeit selbst.
  const standUm = erzeuger
    ? erzeuger.standMs != null ? new Date(erzeuger.standMs) : null
    : stand && !stand.live ? new Date(stand.ts) : null;
  const zielWort = grenze ? 'Grenze' : 'Ziel';
  // Außerhalb des Fensters gilt keine Grenze, auch nicht für eine gewählte Viertelstunde oder den Tagesrückblick.
  const imFenster = !grenze || (!heute && (zeit === 'live' || (v != null && v.start >= grenze.von && v.start < grenze.bis)));
  // Dass der Speicher den Bezug hält, sagt die Bühne nur, solange er es messbar tut.
  const haelt = grenze != null && zielKw != null && werteKarte.batt != null && werteKarte.batt < -TOTBAND_KW
    && werteKarte.grid != null && werteKarte.grid <= zielKw + TOTBAND_KW;
  const texte = knotenTexte({
    ansicht,
    zeit,
    werte: werteKarte,
    energie,
    socPct,
    zielKw: betrieb === 'spitze' && imFenster ? zielKw : null,
    zielWort,
    direktvermarktungChip,
    quelle,
  });
  if (erzeuger) {
    // Die Knoten tragen die Wörter der Erzeugeranlage; die Werte bleiben die des gewählten Moments.
    const k = erzeuger.knoten;
    const live = zeit === 'live' && !heute;
    const pvZeilen = live ? [k.erzeugungZeile] : texte.pv.zeilen;
    const lastZeilen = heute ? texte.load.zeilen : [k.lastName];
    texte.pv = { ...texte.pv, zeilen: pvZeilen, aria: `Erzeugung: ${texte.pv.wert}, ${pvZeilen.join(', ')}` };
    texte.load = { ...texte.load, zeilen: lastZeilen, aria: `${k.lastName}: ${texte.load.wert}, ${lastZeilen.join(', ')}` };
    if (live && k.netzZeile) texte.grid = { ...texte.grid, zeilen: [k.netzZeile], aria: `Netz: ${texte.grid.wert}, ${k.netzZeile}` };
  }
  const jetztLive = zeit === 'live' && !heute;
  // „06:24 Uhr“, solange die Werte von „jetzt“ nicht von jetzt sind.
  const standZeit = jetztLive && standUm != null ? standTime(standUm.toISOString(), now) : null;
  const tagBis = verlauf != null && verlauf.bis < now ? verlauf.bis : now;
  const uhr = jetztLive
    ? uhrText(standUm ?? now)
    : !tag || q === jetztQ || (heute && (v?.start ?? 0) > tagBis.getTime())
      ? uhrText(tagBis)
      : uhrzeit(v?.start ?? now.getTime());
  if (jetztLive && !erzeuger && stand?.aeltere) {
    // Was der Herzschlag nicht trägt, behält seinen letzten Wert und sagt, von wann er ist.
    const von = `Stand ${standTime(stand.aeltere.ts, now)}`;
    const alt = knotenTexte({ ansicht, zeit, werte: { pv: null, load: null, batt: null, grid: null, ...stand.aeltere.werte }, energie, socPct, zielKw: null, quelle });
    for (const rolle of Object.keys(stand.aeltere.werte) as Rolle[]) {
      texte[rolle] = { ...alt[rolle], zeilen: [...alt[rolle].zeilen, von], aria: `${alt[rolle].aria}, ${von}`, alt: true };
    }
  }
  const widerspruch = jetztLive && !erzeuger && bilanz && !bilanz.stimmig ? widerspruchSatz(werteKarte) : null;
  const luecke = jetztLive && !erzeuger && bilanz ? lueckenSatz(bilanz.luecken) : null;
  const teil = jetztLive && !erzeuger && stand?.aeltere ? teilSatz(werteKarte) : null;
  const satzText = erzeuger && jetztLive ? erzeuger.satz : standZeit ? `Letzter Stand von ${standZeit}.` : widerspruch ?? (haelt && jetztLive ? grenze.satz : satz({
      betrieb,
      zielWort,
      ansicht,
      zeit,
      quelle,
      speicher: jetzt.hat.batt,
      erzeugungGemessen: jetzt.hat.pv,
      werte: werteKarte,
      herkunft,
      energie,
      uhr,
      zielKw: imFenster ? zielKw : null,
      hoechsteKw: tag ? hoechsterBezug(tag, q) : null,
      // Jetzt steht der Preis in der Börsenpreis-Zeile; nur eine andere
      // Viertelstunde nennt ihren Preis im Satz.
      preisCt: q === jetztQ ? null : preisCt,
    })) ?? teil ?? (zeit === 'plan' ? 'Für diese Viertelstunde liegt kein vollständiger Plan vor.' : 'Für diesen Moment fehlen Messwerte; das Cockpit rechnet keine Aufteilung aus.');
  const rolle = v?.rolle && ROLLEN.has(v.rolle) ? roleLabel(v.rolle as SlotRole, planKind) : null;
  // Die Plan-Tätigkeit steht IN der Marke (keine zweite Plakette, die den Umschalter verdrängt).
  // Jetzt nennt sie die Fahrplan-Zeile; eine gemessene Viertelstunde sagt „Plan:“, denn die
  // Tätigkeit ist eine Aussage des Plans, keine Messung.
  const planWort = rolle && !heute && q !== jetztQ ? rolle : null;
  const marke = heute
    ? 'Energie · gemessen'
    : zeit === 'plan'
      ? planWort ? `Plan · ${planWort}` : 'Plan und Prognose'
      : zeit === 'live'
        ? standZeit ? `Stand ${standZeit}` : 'Live'
        : planWort ? `gemessen · Plan: ${planWort}` : 'gemessen';

  // --- Listen „im Detail“ ---------------------------------------------------
  const max = isPhone ? 4 : 6;
  // Unter dem Fluss steht nur der Verbrauch; die Erzeugung je Gerät öffnet
  // sich im Blatt des Sonnen-Knotens (dieselbe Listenform).
  // Bei einer Erzeugeranlage steht hier die Erzeugung je Einheit (Motor, Wechselrichter) - nur jetzt.
  // Mit Verbrauchs-Zuordnung ist IHR Wert der Verbrauch am Knoten - dann steht auch unter dem Fluss
  // ihre Aufschlüsselung (wie im Blatt), nie das Haus der Box mit einer anderen Summe.
  const ohneGeraete = jetztLive && !erzeuger && stand?.ohneGeraete === true;
  const rollenVerbrauch = jetztLive && !erzeuger && !ohneGeraete ? rollenListe(rollen?.load) : null;
  // Ohne aktuellen Hauswert gibt es keine Aufschlüsselung davon (der Grund steht unter dem Satz).
  const hausFehlt = jetztLive && bilanz?.luecken.some((l) => l.rolle === 'load') === true;
  let vListe: Liste | null;
  if (ohneGeraete) vListe = null;
  else if (erzeuger) vListe = zeit === 'live' && !heute ? erzeuger.liste : null;
  else if (rollenVerbrauch) vListe = { ...rollenVerbrauch, zeilen: kuerzen(rollenVerbrauch.zeilen, max, 'Verbraucher', false) };
  else if (heute || zeit === 'live') {
    // `werteKarte.load` statt `werte.load`: sonst zeigte „Verbrauch im Detail“ einen anderen
    // gerundeten Wert als der Haus-Knoten darüber (Captain-Befund, ein Blick weiter).
    vListe = verbrauchListe(hausFehlt ? null : verbrauch, {
      heute, max, hausKw: heute ? null : werteKarte.load, technik: showTechnicalLayer(),
    });
  } else vListe = verbrauch ? ohneAufteilung('Verbrauch im Detail', kw(werteKarte.load), zeit === 'plan') : null;

  const oeffne = (art: Rolle, el: HTMLElement) => {
    ausloeser.current = el;
    setBlatt({ art });
    onBlatt?.(art);
  };
  const schliesse = () => {
    setBlatt(null);
    onBlatt?.(null);
    const el = ausloeser.current;
    if (el && document.contains(el)) el.focus({ preventScroll: true });
  };

  const oben = (
    <>
      {/* Feste Plätze: Uhrzeit und Umschalter oben, die Marke darunter (am Rechner in einer
          Zeile). Eine lange Marke bricht in ihrer eigenen Zeile um, nie der Umschalter. */}
      <div className="vp-eb-kopf">
        <span className="vp-eb-uhr">{heute ? `bis ${uhr}` : uhr}</span>
        <div className="vp-seg vp-seg-compact vp-eb-modus" role="group" aria-label="Anzeige">
          {(['jetzt', 'heute'] as const).map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={ansicht === a}
              className={ansicht === a ? 'active' : ''}
              onClick={() => {
                setAnsicht(a);
                // „Heute“ zeigt die Energie je Gerät - erst dann werden die Tagessummen geholt.
                if (a === 'heute') { setGewaehlt(null); onBlatt?.('load'); }
              }}
            >
              {a === 'jetzt' ? 'Jetzt · kW' : 'Heute · kWh'}
            </button>
          ))}
        </div>
        {jetztLive && !erzeuger && stand == null ? (
          // Von wann die Werte sind, kommt mit der Übersicht: bis dahin hält die Marke nur ihren Platz.
          <span className="vp-eb-marke" style={{ visibility: 'hidden' }} aria-hidden="true">Live</span>
        ) : (
          <span className={`vp-eb-marke is-${heute ? 'heute' : standZeit ? 'stand' : zeit}`}>
            {jetztLive && !standZeit && <i aria-hidden="true" />}
            {marke}
          </span>
        )}
      </div>
      <p className="vp-eb-satz" aria-live="polite">{satzText}</p>
      {luecke && <p className="vp-eb-luecke">{luecke}</p>}
      {hinweis && <p className="vp-eb-luecke">{hinweis}</p>}

      <Leitungsplan
        herkunft={herkunft}
        skala={skala}
        totband={heute ? TOTBAND_KWH : TOTBAND_KW}
        texte={texte}
        hat={jetzt.hat}
        zeit={heute ? 'heute' : zeit}
        socPct={socPct}
        gridKw={werteKarte.grid}
        zielKw={betrieb === 'spitze' ? zielKw : null}
        reserveProzent={reserveProzent}
        stale={stale || (erzeuger?.veraltet ?? false) || standZeit != null}
        symbol={symbol}
        quelle={quelle}
        onKnoten={(r, el) => oeffne(r, el)}
      />
    </>
  );

  return (
    <div className={`vp-eb${heute ? ' is-heute' : ''}${seite ? ' is-zweispaltig' : ''}`}>
      {seite ? (
        <div className="vp-eb-reihe">
          <div className="vp-eb-links">{oben}</div>
          {/* Dieselbe Klasse wie die frühere rechte Spalte der Karte: Rand, Abstände und die Prüfungen bleiben. */}
          <div className="vp-hero-side">{seite}</div>
        </div>
      ) : (
        oben
      )}

      {tag && (
        <div className="vp-eb-zeit">
          <Tagesleiste
            tag={tag}
            betrieb={betrieb}
            q={q}
            heute={heute}
            zielSpanne={grenze}
            zielKw={betrieb === 'spitze' ? zielKw : null}
            zielWort={zielWort}
            vorgaben={erzeuger?.vorgaben ?? null}
            hatSpeicher={jetzt.hat.batt}
            folgtAb={verlauf?.folgt ? verlauf.bis : null}
            onQ={waehle}
          />
          {/* Ein Tipp trifft am Telefon nur auf etwa ± 45 Minuten genau; ‹ › gehen je eine Viertelstunde. */}
          <div className="vp-eb-zeitknoepfe">
            <button
              type="button"
              className="vp-eb-schritt"
              aria-label="Eine Viertelstunde früher"
              disabled={q <= 0}
              onClick={() => waehle(q - 1)}
            >
              <Icon name="chevron-left" size={18} />
            </button>
            <button
              type="button"
              className="vp-eb-schritt"
              aria-label="Eine Viertelstunde später"
              disabled={q >= letzteQ}
              onClick={() => waehle(q + 1)}
            >
              <Icon name="chevron-right" size={18} />
            </button>
            <span className="vp-eb-sp" />
            {q !== jetztQ && (
              <button type="button" className="vp-btn vp-btn--sm vp-eb-jetzt" onClick={() => setGewaehlt(null)}>
                Zurück zu Jetzt
              </button>
            )}
          </div>
        </div>
      )}

      {vListe && (
        <div className="vp-eb-listen">
          <ListeBlock liste={vListe} onOpen={(el) => oeffne(erzeuger ? 'pv' : 'load', el)} />
        </div>
      )}

      <ZahlenAlsListe
        werte={werteKarte}
        heute={heute}
        zeit={zeit}
        uhr={uhr}
        tag={tag}
        jetztUhr={uhrText(tagBis)}
        hatSpeicher={!erzeuger && jetzt.hat.batt}
        lastName={erzeuger?.knoten.lastName}
      />

      <Blatt
        offen={blatt != null}
        isPhone={isPhone}
        titel={blatt ? (erzeuger && blatt.art === 'load' ? erzeuger.knoten.lastName : BLATT_TITEL[blatt.art]) : ''}
        onClose={schliesse}
      >
        {blatt && (
          <BlattInhalt
            art={blatt.art}
            quelle={quelle}
            werte={werteKarte}
            herkunft={herkunft}
            energie={energie}
            socPct={socPct}
            heute={heute}
            zeit={zeit}
            uhr={uhr}
            vonJetzt={standZeit == null}
            ohneGeraete={ohneGeraete}
            verbrauch={ohneGeraete ? null : verbrauch}
            pv={ohneGeraete ? null : pv}
            weitereErzeuger={bilanz?.weitereErzeuger ?? []}
            rollen={ohneGeraete ? null : rollen}
            zielKw={zielKw}
            zielWort={zielWort}
            rolle={rolle}
            erzeuger={erzeuger}
            onOpenSub={onOpenSub ? (sub) => { schliesse(); onOpenSub(sub); } : undefined}
            onVerlauf={onOpenSub ? () => {
              schliesse();
              const ziel = verlaufAnlage ? knotenZiel(verlaufAnlage.topology, blatt.art) : null;
              if (ziel && verlaufAnlage) window.location.hash = verlaufHash(verlaufAnlage.siteId, ziel, 'day');
              else onOpenSub('einzelwerte');
            } : undefined}
          />
        )}
      </Blatt>
    </div>
  );
}

const BLATT_TITEL: Record<Rolle, string> = {
  pv: 'Erzeugung',
  load: 'Verbrauch',
  batt: 'Speicher',
  grid: 'Netz',
};

/**
 * „Zahlen als Liste“ (wie im Prototyp): dieselben Werte als Tabelle - für
 * Vorlesen und für alle, die Zahlen lieber lesen als Spuren. Der gewählte
 * Moment und der Tag bis jetzt stehen nebeneinander; fehlend ist „—“.
 */
function ZahlenAlsListe({
  werte,
  heute,
  zeit,
  uhr,
  tag,
  jetztUhr,
  hatSpeicher = true,
  lastName = 'Verbrauch',
}: {
  werte: FlussWerte;
  heute: boolean;
  zeit: Zeitbezug;
  uhr: string;
  tag: Tag | null;
  jetztUhr: string;
  /** Ohne Speicher keine Speicher-Zeilen (sonst stünde dort eine erfundene 0). */
  hatSpeicher?: boolean;
  /** „Hof“ bei einer Biogasanlage (EZ-8). */
  lastName?: string;
}) {
  const f = heute ? kwh : kw;
  const b = werte.batt;
  const g = werte.grid;
  const pos = (x: number | null) => (x == null ? null : Math.max(0, x));
  const neg = (x: number | null) => (x == null ? null : Math.max(0, -x));
  const e = tag ? energieBis(tag, tag.jetzt).energie : null;
  const zeilen: [string, number | null, number | null][] = [
    ['Erzeugung', werte.pv, e?.pv ?? null],
    [lastName, werte.load, e?.load ?? null],
    ...(hatSpeicher
      ? ([['Speicher laden', pos(b), e?.laden ?? null], ['Speicher abgeben', neg(b), e?.abgeben ?? null]] as [string, number | null, number | null][])
      : []),
    ['Netzbezug', pos(g), e?.bezug ?? null],
    ['Einspeisung', neg(g), e?.einspeisung ?? null],
  ];
  return (
    <details className="vp-eb-zahlen">
      <summary>
        <Icon name="list" size={16} />
        Zahlen als Liste
      </summary>
      <div className="vp-eb-zahlen-wrap">
        <table>
          <caption className="vp-sr-only">Werte für {uhr}</caption>
          <thead>
            <tr>
              <th scope="col" />
              <th scope="col">{heute ? `Heute bis ${uhr}` : `${uhr}${zeit === 'plan' ? ' (Plan)' : ''}`}</th>
              <th scope="col">Heute bis {jetztUhr}</th>
            </tr>
          </thead>
          <tbody>
            {zeilen.map(([name, moment, tagWert]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{f(moment)}</td>
                <td>{kwh(tagWert)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Von wann die Werte von „jetzt“ sind, und was davon älter ist als der Rest. */
export interface BuehnenStand {
  live: boolean;
  /** Messzeit der gezeigten Werte. */
  ts: string;
  /** Es gibt nur die Werte der Anlage: die Zahlen je Gerät sind von damals und ergäben daneben eine falsche Summe. */
  ohneGeraete?: boolean;
  /** Knoten, deren Zahl älter ist: ihr letzter Wert und seine Messzeit. */
  aeltere?: { werte: AelterePosten; ts: string } | null;
}

const JETZT_LIVE: BuehnenStand = { live: true, ts: '' };

function uhrText(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Eine Liste „im Detail“. Unter dem Fluss öffnet jede Zeile das Blatt; im
 * Blatt selbst steht dieselbe Liste vollständig, und eine Zeile führt - wo es
 * eine gibt - auf ihre Geräteseite.
 */
function ListeBlock({ liste, onOpen, className }: { liste: Liste; onOpen?: (el: HTMLElement) => void; className?: string }) {
  const inhalt = (z: Liste['zeilen'][number]) => (
    <>
      <span className="vp-eb-zi" aria-hidden="true">
        <Icon name={z.icon} size={15} />
      </span>
      <span className="vp-eb-zn">
        {z.name}
        {/* Der Satz der Box endet auf „.“ ("Ladevorgang läuft."): vor dem „· seit …“ steht kein Punkt. */}
        {z.sub && <small> {z.sub.replace(/\.(\s*·)/g, '$1')}</small>}
      </span>
      <span className="vp-eb-zw">{z.wert}</span>
      {z.art !== 'weitere' && (
        <span className="vp-eb-zb" aria-hidden="true">
          <i style={{ width: `${((z.anteil ?? 0) * 100).toFixed(1)}%` }} />
        </span>
      )}
    </>
  );
  return (
    <section className={`vp-eb-liste${className ? ` ${className}` : ''}`} aria-label={liste.titel}>
      <div className="vp-eb-lk">
        <span>{liste.titel}</span>
        <b>{liste.summe}</b>
      </div>
      <ul>
        {liste.zeilen.map((z) => (
          <li key={z.key}>
            {onOpen ? (
              <button type="button" className={`vp-eb-zeile is-${z.art}`} onClick={(e) => onOpen(e.currentTarget)} title={z.title ?? undefined}>
                {inhalt(z)}
              </button>
            ) : z.href ? (
              <a className={`vp-eb-zeile is-${z.art}`} href={z.href} title={z.title ?? undefined}>
                {inhalt(z)}
              </a>
            ) : (
              <div className={`vp-eb-zeile is-${z.art} is-still-zeile`} title={z.title ?? undefined}>
                {inhalt(z)}
              </div>
            )}
          </li>
        ))}
      </ul>
      {liste.fuss?.map((f) => (
        <p key={f} className="vp-eb-note">{f}</p>
      ))}
    </section>
  );
}

function Blatt({
  offen,
  isPhone,
  titel,
  onClose,
  children,
}: {
  offen: boolean;
  isPhone: boolean;
  titel: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (isPhone) {
    return (
      <BottomSheet open={offen} title={titel} onClose={onClose}>
        <div className="vp-eb-blatt">{children}</div>
      </BottomSheet>
    );
  }
  return (
    <Modal open={offen} onClose={onClose} title={titel}>
      <div className="vp-eb-blatt">{children}</div>
    </Modal>
  );
}

function Herkunftsbalken({ teile }: { teile: [string, number, string][] }) {
  const summe = teile.reduce((s, t) => s + t[1], 0);
  if (summe <= 0) return null;
  return (
    <>
      <div className="vp-eb-mix" aria-hidden="true">
        {teile.filter((t) => t[1] > 0).map((t) => (
          <i key={t[0]} className={`vp-eb-mix-${t[2]}`} style={{ flexGrow: t[1] }} />
        ))}
      </div>
      <p className="vp-eb-legende">
        {teile.map((t) => (
          <span key={t[0]}>
            <i className={`vp-eb-mix-${t[2]}`} aria-hidden="true" />
            {t[0]} {prozent((100 * t[1]) / summe)}
          </span>
        ))}
      </p>
    </>
  );
}

function BlattInhalt({
  art,
  quelle,
  werte,
  herkunft,
  energie,
  socPct,
  heute,
  zeit,
  uhr,
  vonJetzt = true,
  ohneGeraete = false,
  verbrauch,
  pv,
  weitereErzeuger = [],
  rollen,
  zielKw,
  zielWort,
  rolle,
  erzeuger = null,
  onOpenSub,
  onVerlauf,
}: {
  art: Rolle;
  quelle: Quelle;
  werte: FlussWerte;
  herkunft: Herkunft | null;
  energie: FlussEnergie | null;
  socPct: number | null;
  heute: boolean;
  zeit: Zeitbezug;
  uhr: string;
  /** Die Werte von „jetzt“ sind wirklich von jetzt; sonst nennt das Blatt ihren Stand. */
  vonJetzt?: boolean;
  /** Die Zahlen je Gerät sind noch unterwegs. */
  ohneGeraete?: boolean;
  verbrauch: VerbrauchKomposition | null;
  pv: PvComposition | null;
  /** Mit PV-Zuordnung: die Erzeuger, die sie nicht erfasst - sie zählen mit ihrer eigenen Messung. */
  weitereErzeuger?: readonly PvContribution[];
  rollen: { pv: RollenKanonischerWert | null; load: RollenKanonischerWert | null; grid: RollenKanonischerWert | null } | null;
  zielKw: number | null;
  zielWort: 'Ziel' | 'Grenze';
  rolle: string | null;
  erzeuger?: ErzeugerBuehne | null;
  onOpenSub?: (sub: AnlagenSub) => void;
  onVerlauf?: () => void;
}) {
  const f = heute ? kwh : kw;
  const wann = heute ? `bis ${uhr}` : zeit === 'plan' ? `Plan ${uhr}` : zeit === 'live' ? `${vonJetzt ? 'jetzt' : 'Stand'} ${uhr}` : `gemessen ${uhr}`;
  const kpi = (l: string, w: string) => (
    <div className="vp-eb-kpi"><span>{l}</span><b>{w}</b></div>
  );
  const wege = (filter: (p: string) => boolean) =>
    herkunft ? PAARE.filter(filter).filter((p) => herkunft[p] > (heute ? TOTBAND_KWH : TOTBAND_KW)) : [];
  const wegZeilen = (ps: typeof PAARE[number][]) =>
    ps.length ? (
      <ul className="vp-eb-wege">
        {ps.map((p) => <li key={p}><span>{paarText(p, quelle)}</span><b>{f(herkunft![p])}</b></li>)}
      </ul>
    ) : null;
  // Der Weg weiter: der Verlauf dieses Messwerts und die Geräte, aus denen die Zahlen stammen.
  const weiter = onOpenSub ? (
    <p className="vp-eb-weiter">
      <button type="button" className="vp-btn vp-btn--sm vp-btn-ghost" onClick={onVerlauf}>
        Verlauf ansehen <Icon name="chevron-right" size={14} />
      </button>
      <button type="button" className="vp-btn vp-btn--sm vp-btn-ghost" onClick={() => onOpenSub('modell')}>
        Ihre Geräte <Icon name="chevron-right" size={14} />
      </button>
    </p>
  ) : null;

  if (art === 'pv') {
    return (
      <>
        <div className="vp-eb-kpis">{kpi(`Erzeugung ${wann}`, f(werte.pv))}</div>
        {wegZeilen(wege((p) => p.startsWith('pv>')))}
        {!heute && zeit === 'live' && (() => {
          // Dieselbe Listenform wie unter dem Fluss, hier vollständig.
          const liste = erzeuger
            ? erzeuger.liste
            : rollenListe(rollen?.pv, weitereErzeuger) ?? erzeugungListe(pv, { max: Number.MAX_SAFE_INTEGER });
          return liste ? <ListeBlock liste={liste} className="vp-rolle-pv" /> : null;
        })()}
        {ohneGeraete && <p className="vp-eb-note">Die Zahlen je Gerät werden noch nachgeliefert.</p>}
        {zeit === 'plan' && <p className="vp-eb-note">Die Prognose gilt für die ganze Anlage, nicht je Fläche.</p>}
        {zeit === 'gemessen' && !heute && <p className="vp-eb-note">Die Aufteilung je Gerät gibt es nur für jetzt.</p>}
        {weiter}
      </>
    );
  }
  if (art === 'load') {
    const teile: [string, number, string][] = herkunft
      ? [[erzeuger || quelle === 'erzeugung' ? 'Erzeugung' : quelle === 'wind' ? 'Wind' : 'Sonne', herkunft['pv>load'], 'pv'], ['Speicher', herkunft['batt>load'], 'batt'], ['Netz', herkunft['grid>load'], 'grid']]
      : [];
    if (erzeuger) {
      // Der Hof ist gerechnet (Erzeugung + Netzpunkt), kein eigener Zähler; ohne Netzpunkt gibt es ihn nicht.
      return (
        <>
          <div className="vp-eb-kpis">{kpi(`${erzeuger.knoten.lastName} ${wann}`, f(werte.load))}</div>
          {teile.length > 0 && <p className="vp-eb-zw-titel">Herkunft {heute ? 'heute' : wann}</p>}
          <Herkunftsbalken teile={teile} />
          <p className="vp-eb-note">
            {werte.load == null
              ? 'Ohne Messung am Netzpunkt lässt sich der Verbrauch hinter dem Netzanschluss nicht ausrechnen.'
              : 'Gerechnet aus Erzeugung und Netzpunkt - kein eigener Zähler.'}
          </p>
          {weiter}
        </>
      );
    }
    return (
      <>
        <div className="vp-eb-kpis">{kpi(`Verbrauch ${wann}`, f(werte.load))}</div>
        {teile.length > 0 && <p className="vp-eb-zw-titel">Herkunft {heute ? 'heute' : wann}</p>}
        <Herkunftsbalken teile={teile} />
        {(zeit === 'live' || heute) && (() => {
          const liste =
            (!heute ? rollenListe(rollen?.load) : null) ??
            verbrauchListe(verbrauch, {
              heute, max: Number.MAX_SAFE_INTEGER, hausKw: heute ? null : werte.load, technik: showTechnicalLayer(),
            });
          return liste ? <ListeBlock liste={liste} className="vp-rolle-consumer" /> : null;
        })()}
        {ohneGeraete && <p className="vp-eb-note">Die Zahlen je Gerät werden noch nachgeliefert.</p>}
        {zeit === 'plan' && <p className="vp-eb-note">Für den Plan gibt es keine Aufteilung je Gerät.</p>}
        {zeit === 'gemessen' && !heute && <p className="vp-eb-note">Die Aufteilung je Gerät gibt es nur für jetzt und heute.</p>}
        <p className="vp-eb-note">
          Die Herkunft ist eine bilanzielle Zuordnung: {quellenStrom(quelle)} zählt zuerst für den Verbrauch, dann für den Speicher, dann für das Netz.
        </p>
        {weiter}
      </>
    );
  }
  if (art === 'batt') {
    const b = werte.batt;
    return (
      <>
        <div className="vp-eb-kpis">
          {kpi(`Ladestand ${heute ? 'jetzt' : wann}`, prozent(socPct))}
          {heute
            ? kpi('Heute geladen · abgegeben', `${kwh(energie?.laden ?? null)} · ${kwh(energie?.abgeben ?? null)}`)
            : kpi('Leistung', b == null ? '—' : b > TOTBAND_KW ? `lädt ${kw(b)}` : b < -TOTBAND_KW ? `entlädt ${kw(b)}` : 'ruht')}
        </div>
        {wegZeilen(wege((p) => p.includes('batt')))}
        {rolle && <p className="vp-eb-note">Plan: {rolle}. Die Tätigkeit ist eine Aussage des Plans, keine Messung.</p>}
        {weiter}
      </>
    );
  }
  const g = werte.grid;
  return (
    <>
      <div className="vp-eb-kpis">
        {heute
          ? <>{kpi('Heute bezogen', kwh(energie?.bezug ?? null))}{kpi('Heute eingespeist', kwh(energie?.einspeisung ?? null))}</>
          : kpi(g != null && g < -TOTBAND_KW ? `Einspeisung ${wann}` : `Bezug ${wann}`, g == null ? '—' : kw(Math.abs(g)))}
        {zielKw != null && kpi(`${zielWort} Netzbezug`, kw(zielKw))}
      </div>
      {wegZeilen(wege((p) => p.includes('grid')))}
      {!heute && zeit === 'live' && (() => {
        const liste = rollenListe(rollen?.grid);
        return liste ? <ListeBlock liste={liste} className="vp-rolle-grid" /> : null;
      })()}
      <p className="vp-eb-note">
        {erzeuger && g == null
          ? 'An dieser Anlage wird am Netzpunkt nicht gemessen; Einspeisung und Bezug sind deshalb unbekannt.'
          : 'Eingespeist ist, was den Netzanschluss verlässt, nicht was den Speicher verlässt.'}
      </p>
      {weiter}
    </>
  );
}

