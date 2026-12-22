/**
 * Die Ableitung der Karte „Verlauf" eines Heizstabs auf seiner Geräteseite (Konzept „Heizstab-Verlauf", Variante B
 * „Phasenspuren"): aus der Antwort der Route `GET …/consumers/{id}/verlauf` die Läufe je Phase, die Kopfzahlen, die
 * Ereignisse, die Ablesung an einer Stelle der Spur und die Zeilen des Heizkalenders.
 *
 * Ehrlichkeitsregeln, alle aus der Route:
 *  - „An" heißt: das Relais ist BESTÄTIGT geschlossen - nicht, dass das Wasser heizte (ein Thermostat kann schneiden).
 *  - Eine Lücke ist „keine Daten", nie „aus"; vor dem Beginn der Aufzeichnung ist nichts bekannt.
 *  - Energie ist ANGENOMMEN und kommt allein vom Server (`summen`), das Portal rechnet keine zweite.
 *  - Ein Grund, den die Box nicht belegt, bleibt leer - nie geraten.
 *
 * Rein; `components/HeizstabVerlauf.tsx` lädt und rendert.
 */
import { CONSUMER_REASON_TEXT } from './consumers/status';
import { fmtNum } from './format';

// --- Die Antwort der Route (camelCase, Zeitpunkte als ISO-Text) -------------------------------------------------

export type Quelle = 'sonne' | 'hand' | 'plan' | 'unbekannt';

export interface VerlaufAbschnitt {
  von: string;
  bis: string;
  vonMinute: number;
  bisMinute: number;
  /** Bestätigt laufende Phasen, 1 = L1. */
  phasen: number[];
  stufe: number;
  quelle: string | null;
  beginnReglerCode: string | null;
  beginnGrund: string | null;
  endeReglerCode: string | null;
  endeGrund: string | null;
  offen: boolean;
  energieKwh: number | null;
}

export interface VerlaufLuecke {
  von: string;
  bis: string;
  vonMinute: number;
  bisMinute: number;
  art: 'box_still' | 'ohne_rueckmeldung' | string;
  offen: boolean;
}

export interface VerlaufEreignis {
  zeit: string;
  bis: string | null;
  art: string;
  herkunft: string;
  modus: string | null;
  urteil: string | null;
}

export interface VerlaufQuellenSumme { quelle: string; sekunden: number; energieKwh: number | null }
export interface VerlaufPhasenSumme {
  phase: number;
  sekunden: number;
  energieKwh: number | null;
  jeQuelle: VerlaufQuellenSumme[];
}
export interface VerlaufSummen {
  geheiztSekunden: number;
  keineDatenSekunden: number;
  energieKwh: number | null;
  energieVollstaendig: boolean;
  jePhase: VerlaufPhasenSumme[];
  jeQuelle: VerlaufQuellenSumme[];
}

export interface VerlaufTag {
  /** Berliner Kalendertag, `YYYY-MM-DD`. */
  tag: string;
  beginn: string;
  ende: string;
  stunden: number;
  /** Länge der Achse: 23, 24 oder 25 Stunden in Minuten. */
  minuten: number;
  aufgezeichnet: boolean;
  abschnitte: VerlaufAbschnitt[];
  luecken: VerlaufLuecke[];
  ereignisse: VerlaufEreignis[];
  summen: VerlaufSummen;
}

export interface StufenVerlauf {
  entityId: string;
  von: string;
  bis: string;
  aufzeichnungSeit: string | null;
  phasenAnzahl: number;
  phasenKw: number[] | null;
  tage: VerlaufTag[];
  summen: VerlaufSummen;
  befehleGekappt: boolean;
}

// --- Quellen, Farben, Wörter ------------------------------------------------------------------------------------

export const QUELLEN: readonly Quelle[] = ['sonne', 'hand', 'plan', 'unbekannt'];

/** Die Farben stammen aus den Tokens des Portals; Amber auf Weiß erreicht nur 2,15:1, darum nennt jede Fläche den Grund. */
export const QUELLE_FARBE: Record<Quelle, string> = {
  sonne: 'var(--vp-flow-pv)',
  hand: 'var(--vp-chart-price)',
  plan: 'var(--vp-dynamic-end)',
  unbekannt: 'var(--vp-text-gray)',
};

export const QUELLE_NAME: Record<Quelle, string> = {
  sonne: 'Sonnenüberschuss',
  hand: 'Von Hand',
  plan: 'Günstige Stunden',
  unbekannt: 'Grund nicht gemeldet',
};

export function quelleVon(roh: string | null | undefined): Quelle {
  return roh === 'sonne' || roh === 'hand' || roh === 'plan' ? roh : 'unbekannt';
}

const WOCHENTAG = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MONAT = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];

/** Wie weit der Verlauf zurückreicht (Aufbewahrung der Route). */
export const TAGE_ZURUECK = 90;

// --- Berliner Tage ----------------------------------------------------------------------------------------------

const BERLIN_TAG = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
});
const BERLIN_UHR = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Der Berliner Kalendertag eines Zeitpunkts als `YYYY-MM-DD`. */
export function berlinTag(d: Date): string {
  return BERLIN_TAG.format(d);
}

/** Uhrzeit in Berlin, `HH:MM`; null für einen unlesbaren Zeitpunkt. */
export function uhrzeit(iso: string): string | null {
  const t = new Date(iso);
  return Number.isFinite(t.getTime()) ? BERLIN_UHR.format(t) : null;
}

function mittag(tag: string): Date {
  const [j, m, t] = tag.split('-').map(Number);
  return new Date(Date.UTC(j, m - 1, t, 12));
}

export function tagVerschieben(tag: string, tage: number): string {
  const d = mittag(tag);
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

/** „Di 22. Dez." */
export function tagKurz(tag: string): string {
  const d = mittag(tag);
  return `${WOCHENTAG[d.getUTCDay()]} ${d.getUTCDate()}. ${MONAT[d.getUTCMonth()]}`;
}

/** „Mi 16." - die Beschriftung einer Zeile im Heizkalender. */
export function tagZeile(tag: string): string {
  const d = mittag(tag);
  return `${WOCHENTAG[d.getUTCDay()]} ${d.getUTCDate()}.`;
}

/** „22. Dez." */
export function datumKurz(tag: string): string {
  const d = mittag(tag);
  return `${d.getUTCDate()}. ${MONAT[d.getUTCMonth()]}`;
}

/** Der Kopf über der Karte: „Heute, Di 22. Dez." oder „16.–22. Dez." (7 Tage). */
export function fensterTitel(letzterTag: string, tage: 1 | 7, heute: string): string {
  if (tage === 1) {
    return letzterTag === heute ? `Heute, ${tagKurz(letzterTag)}` : tagKurz(letzterTag);
  }
  const von = mittag(tagVerschieben(letzterTag, -6));
  const bis = mittag(letzterTag);
  const gleicherMonat = von.getUTCMonth() === bis.getUTCMonth();
  const anfang = gleicherMonat ? `${von.getUTCDate()}.` : `${von.getUTCDate()}. ${MONAT[von.getUTCMonth()]}`;
  return `${anfang}–${bis.getUTCDate()}. ${MONAT[bis.getUTCMonth()]}`;
}

/** Ob der Pfeil zurück noch einen Tag mit Aufbewahrung erreicht (der letzte Tag des Fensters bleibt in 90 Tagen). */
export function kannZurueck(letzterTag: string, tage: 1 | 7, heute: string): boolean {
  return tagVerschieben(letzterTag, -tage) >= tagVerschieben(heute, -TAGE_ZURUECK);
}

export function kannVor(letzterTag: string, heute: string): boolean {
  return letzterTag < heute;
}

/** Der Schritt der Pfeile, eingeklemmt auf `[heute − 90, heute]`. */
export function tagNach(letzterTag: string, tage: 1 | 7, richtung: -1 | 1, heute: string): string {
  const ziel = tagVerschieben(letzterTag, richtung * tage);
  const ältester = tagVerschieben(heute, -TAGE_ZURUECK);
  return ziel > heute ? heute : ziel < ältester ? ältester : ziel;
}

// --- Zahlen und Zeiten -------------------------------------------------------------------------------------------

/** „3 h 03 min", „45 min" - die Kopfzahl. */
export function dauerKopf(sekunden: number): string {
  const min = Math.round(sekunden / 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/** „3:03 h" - die Dauer rechts an einer Spur; „–" ohne Heizzeit. */
export function dauerSpur(sekunden: number): string {
  const min = Math.round(sekunden / 60);
  if (min <= 0) return '–';
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`;
}

/** „40 min", „1 h 05 min"; unter einer Minute „unter 1 min". */
export function dauerLauf(vonIso: string, bisIso: string): string {
  const sek = (Date.parse(bisIso) - Date.parse(vonIso)) / 1000;
  if (sek < 60) return 'unter 1 min';
  return dauerKopf(sek);
}

/** Die Kopfzeile: Dauer und der Satz über die angenommene Energie. */
export function kopfZahlen(s: VerlaufSummen): { dauer: string; heizte: boolean; energie: string | null } {
  if (s.geheiztSekunden <= 0) return { dauer: 'Nicht geheizt', heizte: false, energie: null };
  if (s.energieKwh == null) return { dauer: dauerKopf(s.geheiztSekunden), heizte: true, energie: 'Energie nicht bekannt' };
  const sonne = s.jeQuelle.find((q) => q.quelle === 'sonne')?.energieKwh ?? 0;
  const vorsatz = s.energieVollstaendig ? '' : 'mindestens ';
  return {
    dauer: dauerKopf(s.geheiztSekunden),
    heizte: true,
    energie: `${vorsatz}≈ ${fmtNum(s.energieKwh, 'kWh')} angenommen, davon ${fmtNum(sonne, 'kWh')} aus Überschuss`,
  };
}

// --- Die Achse --------------------------------------------------------------------------------------------------

/** Minuten ab Tagesbeginn für eine volle Uhrzeit; an Umstelltagen verschieben sich die Stunden (23 oder 25). */
export function achse(tag: VerlaufTag): { stunde: number; minute: number }[] {
  const beginn = Date.parse(tag.beginn);
  const stundeBei = (min: number) => Number(BERLIN_UHR.format(new Date(beginn + min * 60_000)).slice(0, 2));
  return [0, 6, 12, 18, 24].map((stunde) => {
    if (stunde === 24) return { stunde, minute: tag.minuten };
    for (let min = 0; min < tag.minuten; min += 60) {
      if (stundeBei(min) === stunde) return { stunde, minute: min };
    }
    return { stunde, minute: stunde * 60 };
  });
}

/** Die Uhrzeit einer Minute der Tagesachse. */
export function uhrBeiMinute(tag: VerlaufTag, minute: number): string {
  return BERLIN_UHR.format(new Date(Date.parse(tag.beginn) + minute * 60_000));
}

/** Die Minute von „jetzt" auf der Achse des heutigen Tages; null für jeden anderen Tag. */
export function jetztMinute(tag: VerlaufTag, jetzt: Date): number | null {
  const m = (jetzt.getTime() - Date.parse(tag.beginn)) / 60_000;
  return m >= 0 && m < tag.minuten ? m : null;
}

// --- Gründe ------------------------------------------------------------------------------------------------------

function phasenWort(n: number): string {
  return n === 1 ? '1 Phase' : `${n} Phasen`;
}

/** Warum die Phase einschaltete (Beginn des Abschnitts); null, wenn die Box nichts belegt. */
export function einGrund(a: Pick<VerlaufAbschnitt, 'quelle' | 'beginnReglerCode' | 'beginnGrund' | 'stufe'>): string | null {
  const q = quelleVon(a.quelle);
  if (q === 'hand') return 'Von Hand eingeschaltet';
  if (q === 'plan') return (a.beginnGrund && CONSUMER_REASON_TEXT[a.beginnGrund]) || 'Günstige Stunden';
  if (q === 'sonne') {
    if (a.beginnReglerCode === 'ueberschuss' && a.stufe > 0) return `Überschuss reichte für ${phasenWort(a.stufe)}`;
    if (a.beginnGrund && CONSUMER_REASON_TEXT[a.beginnGrund]) return CONSUMER_REASON_TEXT[a.beginnGrund];
    return 'Sonnenüberschuss';
  }
  return null;
}

// --- Läufe und Spuren ---------------------------------------------------------------------------------------------

export interface Lauf {
  phase: number;
  von: string;
  bis: string;
  vonMinute: number;
  bisMinute: number;
  quelle: Quelle;
  /** Warum er begann; null = nicht belegt. */
  ein: string | null;
  /** Der Lauf ist über die Mitternacht davor hinaus aktiv (sein Beginn liegt am Vortag). */
  vomVortag: boolean;
  /** Warum er endete; null = läuft noch oder nicht belegt (`ausOffen` trennt beides). */
  aus: string | null;
  offen: boolean;
  /** Die Abschnitte, aus denen der Lauf besteht (für die Phasen und Leistung an einer Stelle). */
  abschnitte: VerlaufAbschnitt[];
}

export interface Spur {
  phase: number;
  laeufe: Lauf[];
  /** Summe der Spur, vom Server. */
  sekunden: number;
}

const gleich = (a: string, b: string) => Date.parse(a) === Date.parse(b);

/** Warum der Lauf endete - aus dem, was an seinem Ende folgt. */
function ausGrund(
  lauf: Pick<Lauf, 'phase' | 'bis' | 'quelle' | 'offen'>,
  letzter: VerlaufAbschnitt,
  tag: VerlaufTag,
  ereignisse: readonly VerlaufEreignis[],
): string | null {
  if (lauf.offen) return null;
  if (tag.luecken.some((l) => gleich(l.von, lauf.bis))) return 'Box meldet sich nicht mehr';
  const danach = tag.abschnitte.find((a) => gleich(a.von, lauf.bis));
  if (danach?.phasen.includes(lauf.phase)) return `Weiter: ${QUELLE_NAME[quelleVon(danach.quelle)]}`;
  if (danach) {
    const weniger = letzter.phasen.length - danach.phasen.length;
    if (letzter.endeReglerCode === 'kein_ueberschuss' && weniger > 0) {
      return `Netzbezug · ${weniger === 1 ? 'eine Phase' : `${weniger} Phasen`} zurück`;
    }
    return weniger > 0 ? `${weniger === 1 ? 'Eine Phase' : `${weniger} Phasen`} weniger` : 'Andere Phase übernommen';
  }
  const naheAn = (art: string) => ereignisse.some((e) => e.art === art && Math.abs(Date.parse(e.zeit) - Date.parse(lauf.bis)) <= 5 * 60_000);
  if (naheAn('pause')) return 'Smart pausiert';
  if (lauf.quelle === 'hand') {
    if (naheAn('hand_aus')) return 'Von Hand ausgeschaltet';
    if (naheAn('zurueck_zu_smart')) return 'Zurück zu Smart';
    return 'Handeingriff beendet';
  }
  if (letzter.endeReglerCode === 'kein_ueberschuss') return 'Kein Überschuss mehr';
  if (letzter.endeReglerCode === 'messwerte_fehlen') return 'Messwerte fehlen';
  if (lauf.quelle === 'plan') return 'Günstige Stunde vorbei';
  return null;
}

/** Die Spuren L1..Ln eines Tages: je Phase die zusammenhängenden Läufe gleichen Grunds. */
export function spuren(tag: VerlaufTag, phasenAnzahl: number): Spur[] {
  const abschnitte = [...tag.abschnitte].sort((a, b) => Date.parse(a.von) - Date.parse(b.von));
  const jePhase = new Map(tag.summen.jePhase.map((p) => [p.phase, p.sekunden]));
  const out: Spur[] = [];
  for (let phase = 1; phase <= phasenAnzahl; phase++) {
    const laeufe: Lauf[] = [];
    let offen: { lauf: Lauf; letzter: VerlaufAbschnitt } | null = null;
    const schliessen = () => {
      if (!offen) return;
      offen.lauf.aus = ausGrund(offen.lauf, offen.letzter, tag, tag.ereignisse);
      offen = null;
    };
    for (const a of abschnitte) {
      if (!a.phasen.includes(phase)) {
        schliessen();
        continue;
      }
      const q = quelleVon(a.quelle);
      if (offen && gleich(offen.lauf.bis, a.von) && offen.lauf.quelle === q) {
        offen.lauf.bis = a.bis;
        offen.lauf.bisMinute = Math.max(offen.lauf.bisMinute, a.bisMinute);
        offen.lauf.offen = a.offen;
        offen.lauf.abschnitte.push(a);
        offen.letzter = a;
        continue;
      }
      schliessen();
      const beginntAmTag = a.vonMinute === 0 && a.beginnReglerCode == null && a.beginnGrund == null;
      const lauf: Lauf = {
        phase, von: a.von, bis: a.bis, vonMinute: a.vonMinute, bisMinute: a.bisMinute, quelle: q,
        ein: beginntAmTag ? null : einGrund(a), vomVortag: beginntAmTag, aus: null, offen: a.offen, abschnitte: [a],
      };
      laeufe.push(lauf);
      offen = { lauf, letzter: a };
    }
    schliessen();
    out.push({ phase, laeufe, sekunden: jePhase.get(phase) ?? 0 });
  }
  return out;
}

/** Bis wohin vor dem Beginn der Aufzeichnung nichts bekannt ist (Minuten ab Tagesbeginn). */
export function vorAufzeichnungMinute(tag: VerlaufTag, aufzeichnungSeit: string | null): number {
  if (aufzeichnungSeit == null) return tag.minuten;
  if (!tag.aufgezeichnet) return tag.minuten;
  const m = (Date.parse(aufzeichnungSeit) - Date.parse(tag.beginn)) / 60_000;
  return m <= 0 ? 0 : Math.min(tag.minuten, Math.ceil(m));
}

// --- Ablesung ----------------------------------------------------------------------------------------------------

export interface AblesungZeile {
  art: 'info' | 'ein' | 'aus';
  text: string;
}

export interface Ablesung {
  art: 'ein' | 'aus' | 'keineDaten' | 'vorAufzeichnung';
  phase: number;
  /** Bereich auf der Achse, auf den die Ablesung zeigt (Minuten). */
  vonMinute: number;
  bisMinute: number;
  titel: string;
  zeilen: AblesungZeile[];
  quelle: Quelle | null;
}

/** Die Wörter einer Lücke an der Spur. */
function lueckeWort(art: string): string {
  return art === 'ohne_rueckmeldung' ? 'Box meldet keine bestätigten Ausgänge' : 'Box offline';
}

function bereich(tag: VerlaufTag, von: string, bis: string): string {
  return `${uhrzeit(von) ?? uhrBeiMinute(tag, 0)}–${uhrzeit(bis) ?? ''}`;
}

/**
 * Was an einer Stelle einer Spur zu lesen ist. Die ganze Spur ist Trefferfläche: ein Zeiger daneben trifft den
 * nächsten Lauf, solange er höchstens `toleranz` Minuten entfernt ist (ein 40-Minuten-Lauf ist am Telefon ~6 px breit).
 * `bisMinute` begrenzt die Ablesung auf die Vergangenheit des heutigen Tages (null = ganzer Tag).
 */
export function ablesung(
  tag: VerlaufTag,
  spur: Spur,
  minute: number,
  opt: { toleranz: number; vorAufzeichnung: number; phasenKw: readonly number[] | null; bisMinute: number | null },
): Ablesung | null {
  if (opt.bisMinute != null && minute > opt.bisMinute) return null;
  if (minute < opt.vorAufzeichnung) {
    return {
      art: 'vorAufzeichnung', phase: spur.phase, vonMinute: 0, bisMinute: opt.vorAufzeichnung, quelle: null,
      titel: 'Keine Daten', zeilen: [{ art: 'info', text: 'Der Verlauf beginnt erst später' }],
    };
  }
  const luecke = tag.luecken.find((l) => minute >= l.vonMinute && minute < l.bisMinute);
  if (luecke) {
    return {
      art: 'keineDaten', phase: spur.phase, vonMinute: luecke.vonMinute, bisMinute: luecke.bisMinute, quelle: null,
      titel: `${bereich(tag, luecke.von, luecke.bis)} · ${dauerLauf(luecke.von, luecke.bis)}`,
      zeilen: [{ art: 'info', text: `Keine Daten · ${lueckeWort(luecke.art)}` }],
    };
  }
  let lauf = spur.laeufe.find((l) => minute >= l.vonMinute && minute < l.bisMinute);
  if (!lauf) {
    const nah = spur.laeufe
      .map((l) => ({ l, abstand: minute < l.vonMinute ? l.vonMinute - minute : minute - l.bisMinute }))
      .filter((x) => x.abstand <= opt.toleranz)
      .sort((a, b) => a.abstand - b.abstand)[0];
    lauf = nah?.l;
  }
  if (lauf) {
    const stelle = Math.min(Math.max(minute, lauf.vonMinute), lauf.bisMinute - 1);
    const a = lauf.abschnitte.find((x) => stelle >= x.vonMinute && stelle < x.bisMinute) ?? lauf.abschnitte[0];
    const kw = opt.phasenKw && a.phasen.every((p) => (opt.phasenKw?.[p - 1] ?? 0) > 0)
      ? a.phasen.reduce((s, p) => s + (opt.phasenKw?.[p - 1] ?? 0), 0)
      : null;
    const phasen = a.phasen.map((p) => `L${p}`).join(' + ');
    const zeilen: AblesungZeile[] = [
      { art: 'info', text: `${phasen} an${kw != null ? ` · ${fmtNum(kw, 'kW')} angenommen` : ''}` },
    ];
    zeilen.push({ art: 'ein', text: lauf.vomVortag ? 'Ein: lief schon seit dem Vortag' : lauf.ein ? `Ein: ${lauf.ein}` : 'Ein: Grund nicht gemeldet' });
    if (lauf.offen) zeilen.push({ art: 'aus', text: 'Läuft noch' });
    else zeilen.push({ art: 'aus', text: lauf.aus ? `Aus: ${lauf.aus}` : 'Aus: Grund nicht gemeldet' });
    return {
      art: 'ein', phase: spur.phase, vonMinute: lauf.vonMinute, bisMinute: lauf.bisMinute, quelle: lauf.quelle,
      titel: `${bereich(tag, lauf.von, lauf.bis)} · ${dauerLauf(lauf.von, lauf.bis)}`, zeilen,
    };
  }
  const davor = [...spur.laeufe].reverse().find((l) => l.bisMinute <= minute);
  const zeilen: AblesungZeile[] = [{ art: 'info', text: `L${spur.phase} bestätigt aus` }];
  if (davor && !davor.offen) zeilen.push({ art: 'aus', text: davor.aus ? `Aus: ${davor.aus}` : 'Aus: Grund nicht gemeldet' });
  return {
    art: 'aus', phase: spur.phase, vonMinute: davor?.bisMinute ?? 0, bisMinute: minute + 1, quelle: null,
    titel: davor ? `Aus seit ${uhrzeit(davor.bis) ?? ''}` : `${uhrBeiMinute(tag, Math.floor(minute))} · aus`, zeilen,
  };
}

// --- Ereignisse --------------------------------------------------------------------------------------------------

export interface EreignisZeile {
  /** Minute auf der Achse, zum Sortieren. */
  minute: number;
  uhr: string;
  art: 'hand' | 'smart' | 'offline' | 'einstellung' | 'hinweis';
  text: string;
}

/** Die Ereignisliste eines Tages: Hand, zurück zu Smart, Pause, Box offline - Befehle der Box stehen im Befehlsprotokoll. */
export function ereignisse(tag: VerlaufTag, phasenAnzahl: number, vorAufzeichnung = 0): EreignisZeile[] {
  const out: EreignisZeile[] = [];
  const beginn = Date.parse(tag.beginn);
  const minuteVon = (iso: string) => Math.max(0, Math.floor((Date.parse(iso) - beginn) / 60_000));
  const zeile = (iso: string, art: EreignisZeile['art'], text: string) => {
    out.push({ minute: minuteVon(iso), uhr: uhrzeit(iso) ?? '', art, text });
  };
  for (const e of tag.ereignisse) {
    switch (e.art) {
      case 'hand_an': {
        const t = Date.parse(e.zeit);
        const folge = tag.abschnitte.find((a) => quelleVon(a.quelle) === 'hand'
          && Date.parse(a.von) >= t - 60_000 && Date.parse(a.von) <= t + 5 * 60_000);
        const welche = folge
          ? folge.phasen.length === phasenAnzahl ? 'alle Phasen an' : `${folge.phasen.map((p) => `L${p}`).join(' + ')} an`
          : 'eingeschaltet';
        zeile(e.zeit, 'hand', `Von Hand: ${welche}`);
        break;
      }
      case 'hand_aus': zeile(e.zeit, 'hand', 'Von Hand: aus'); break;
      case 'zurueck_zu_smart': zeile(e.zeit, 'smart', 'Zurück zu Smart'); break;
      case 'pause': zeile(e.zeit, 'smart', 'Smart pausiert'); break;
      case 'fortgesetzt': zeile(e.zeit, 'smart', 'Smart fortgesetzt'); break;
      case 'einstellung': zeile(e.zeit, 'einstellung', 'Einstellungen geändert'); break;
      case 'gedeckelt': zeile(e.zeit, 'hinweis', 'Zu viele Wechsel: der Verlauf ist ab hier gekürzt'); break;
      default: break;
    }
  }
  for (const l of tag.luecken) {
    if (l.vonMinute < vorAufzeichnung) continue;
    const wort = l.art === 'ohne_rueckmeldung' ? 'ohne bestätigten Stand' : 'ohne Daten';
    out.push({
      minute: l.vonMinute, uhr: uhrzeit(l.von) ?? '', art: 'offline',
      text: `${l.offen ? 'Seit ' + dauerLauf(l.von, l.bis) : dauerLauf(l.von, l.bis)} ${wort} · ${lueckeWort(l.art)}`,
    });
  }
  return out.sort((a, b) => a.minute - b.minute);
}

// --- Heizkalender (7 Tage) ----------------------------------------------------------------------------------------

export interface KalenderStueck {
  vonMinute: number;
  bisMinute: number;
  quelle: Quelle;
}

export interface KalenderZeile {
  tag: string;
  beschriftung: string;
  heute: boolean;
  aufgezeichnet: boolean;
  minuten: number;
  stuecke: KalenderStueck[];
  luecken: { vonMinute: number; bisMinute: number }[];
  dauer: string;
  /** Der Satz zum Vorlesen und für den Tipp: „Mo 21. Dez.: 3:45 h geheizt". */
  satz: string;
}

/** Eine Zeile je Tag: wann irgendeine Phase lief (Farbe = Grund), Lücken schraffiert, Dauer rechts. */
export function kalender(v: StufenVerlauf, heute: string): KalenderZeile[] {
  return v.tage.map((t) => {
    const dauer = t.aufgezeichnet ? dauerSpur(t.summen.geheiztSekunden) : '';
    const satz = !t.aufgezeichnet
      ? `${tagKurz(t.tag)}: noch kein Verlauf`
      : t.summen.geheiztSekunden > 0
        ? `${tagKurz(t.tag)}: ${dauerSpur(t.summen.geheiztSekunden)} geheizt`
        : `${tagKurz(t.tag)}: nicht geheizt`;
    return {
      tag: t.tag,
      beschriftung: tagZeile(t.tag),
      heute: t.tag === heute,
      aufgezeichnet: t.aufgezeichnet,
      minuten: t.minuten,
      stuecke: t.abschnitte.map((a) => ({ vonMinute: a.vonMinute, bisMinute: a.bisMinute, quelle: quelleVon(a.quelle) })),
      luecken: t.luecken.map((l) => ({ vonMinute: l.vonMinute, bisMinute: l.bisMinute })),
      dauer,
      satz,
    };
  });
}

/** Der Hinweis, wenn der Verlauf im Fenster erst später beginnt; null, wenn jeder Tag aufgezeichnet ist. */
export function beginnHinweis(v: StufenVerlauf): string | null {
  if (v.tage.every((t) => t.aufgezeichnet)) return null;
  if (!v.aufzeichnungSeit) return 'Der Verlauf beginnt, sobald die Box den ersten Wechsel meldet.';
  const datum = datumKurz(berlinTag(new Date(v.aufzeichnungSeit)));
  return `Der Verlauf beginnt am ${datum}${datum.endsWith('.') ? '' : '.'}`;
}

/** Die Gründe, die in diesem Fenster vorkommen - für die Legende. */
export function legende(v: StufenVerlauf): { quellen: Quelle[]; keineDaten: boolean } {
  const quellen = QUELLEN.filter((q) => v.tage.some((t) => t.abschnitte.some((a) => quelleVon(a.quelle) === q)));
  return { quellen, keineDaten: v.tage.some((t) => t.luecken.length > 0) };
}

/** Was die Karte zeigt: ein Tag oder sieben, endend auf `tag` (null = heute). Der Wirt hält sie, damit der Umschalter im Kartenkopf steht. */
export interface VerlaufAnsicht {
  entityId: string;
  tage: 1 | 7;
  tag: string | null;
}

export const verlaufAnsichtHeute = (entityId: string): VerlaufAnsicht => ({ entityId, tage: 1, tag: null });
