import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { ladeCsv } from '../ladeCsv';
import type { HistoryRange, Site } from '../api';
import { erzeugerVorgabenApi, ladeVorgabenCsv } from '../erzeugerVorgabenApi';
import { isoDate, periodLabel } from '../periodNav';
import { parseVerlaufParams } from '../verlauf';
import {
  keineVergleichsDatenText,
  normalisiereModus,
  ueberlagerungAktiv,
  vergleichsAnkerFor,
  wirksamerModus,
  type VergleichsModus,
} from '../historieVergleich';
import { abdeckungView, ankerAusWert, mitVergleich, parseVergleichModus } from '../historieZeit';
import { isCurrentPeriod } from '../energieBilanz';
import {
  ereignisChronik,
  ereignisSpur,
  stundenZellen,
  type ChronikGruppe,
  type EreignisArt,
  type EreignisZelle,
} from '../historieEreignisse';
import { historieHash, WELTEN, type WeltId } from '../historieWelten';
import { letzterWertBis, useVerlaufLage } from '../useVerlaufLage';
import { useIsPhone } from '../useIsPhone';
import { useHistoryPeriod, useHistoryZeitraum, useVergleichsPeriode } from '../useHistoryPeriod';
import type { AnlageSurface } from '../surface';
import { replaceCurrentNavigation } from '../navigationBlocker';
import { standTime } from '../datenAlter';
import { csvDateiname } from '../erloeseSeite';
import {
  aufloesungText,
  ENERGIE_SPALTEN,
  energieBilanzView,
  energieCsv,
  energieKennzahlen,
  tagHoehe,
  energieQuoten,
  energieSpitzen,
  energieTabelle,
  energieTabellenZellen,
  energieTag,
} from '../energieSeite';
import { chartTheme } from '../chartTheme';
import { VerlaufFehler, VerlaufKarteSkeleton, VerlaufLeer } from '../components/States';
import { PeriodeFehlgeschlagen, ZeitLeiste } from '../components/HistorieWelt';
import {
  ChartPlatz,
  Kennzahl,
  Kennzahlen,
  VerlaufStatus,
  VrKarte,
  VrLegende,
  VrTabelle,
  VrUmschalter,
  type LegendenEintrag,
} from '../components/VerlaufRahmen';
import type { BilanzReihe, TagReihe } from '../components/energie/EnergieCharts';
import { CHART_CHUNK } from '../pageChunks';
import { QuotenKarte, rollenFarbe, SpitzenKarte } from '../components/energie/EnergieKarten';
import { EreignisKarte } from '../components/energie/EreignisKarte';
import { BereicheKarte } from '../components/energie/BereicheKarte';
import { EinheitenKarte } from '../components/energie/EinheitenKarte';
import { WrVergleichKarte } from '../components/energie/WrVergleichKarte';
import { GrundlastKarte } from '../components/energie/GrundlastKarte';
import { EreignisSpurRahmen, type EreignisFokus } from '../components/energie/EreignisSpurRahmen';
import {
  letzterTag as gesternBis,
  parseZeitraum,
  tagDatum,
  WORT,
  zeitraumHash,
  zeitraumJeMonat,
  zeitraumSetzen,
  zeitraumText,
  zeitraumVorgabe,
  type Zeitraum,
} from '../abrechnungPruefen';
import { zeitraumZellen } from '../verlaufRaster';

/**
 * **Verlauf › Energie** (`#/anlage/{id}/messwerte`) — Konzept „Verlauf-Rework",
 * Paket P3, Entscheide E2/E4/E5 = A.
 *
 * 1. **Kennzahlen** — die sechs Energiemengen des Zeitraums, jede mit
 *    ehrlichem Vergleich.
 * 2. **Verlauf** — am Tag drei Felder über einer Zeitachse (Erzeugung und
 *    Verbrauch, Netz, Ladestand; Börsenpreis zuschaltbar), ab der Woche die
 *    gespiegelte Bilanz: oben woher die Energie kam, unten wohin sie ging.
 *    Umschaltbar auf die Tabelle (mit CSV).
 * 3. **Ereignisse** (Konzept `data/vp-verlauf-ereignisse-k1`) — eine Spur
 *    direkt unter der Achse zeigt, WO etwas war; die Karte direkt unter dem
 *    Diagramm sagt in einem Wort und einer Zahl, WAS (Chronik oder „Nach
 *    Art"). Am Telefon folgt sie dem Diagramm, nicht erst den Seitenkarten.
 * 4. **Seitenspalte** — Autarkie und Eigenverbrauch als Balken, die Spitzen
 *    des Zeitraums.
 *
 * Die Route heißt aus Gründen der Lesezeichen weiter `messwerte`; die
 * einzelnen Messwerte wohnen im eigenen Reiter „Messwerte" (`einzelwerte`).
 */

const ANSICHTEN = [
  { id: 'diagramm', label: 'Diagramm' },
  { id: 'tabelle', label: 'Tabelle' },
] as const;
type Ansicht = (typeof ANSICHTEN)[number]['id'];

const TITEL: Record<HistoryRange, string> = {
  day: 'Leistung im Tagesverlauf',
  week: 'Energiebilanz je Tag',
  month: 'Energiebilanz je Tag',
  year: 'Energiebilanz je Monat',
};

// Die Diagramme tragen die Diagramm-Bibliothek und laden als eigenes Stück
// nach: Kennzahlen, Karten und Tabelle stehen sofort (`CHART_CHUNK`).
const EnergieTagChart = lazy(() => CHART_CHUNK.energie().then((m) => ({ default: m.EnergieTagChart })));
const EnergieBilanzChart = lazy(() => CHART_CHUNK.energie().then((m) => ({ default: m.EnergieBilanzChart })));
// „Abrechnung prüfen“ braucht nur, wer „Zeitraum“ wählt: die Karte (mit Eingabefeld und eigenem CSS) lädt als eigenes
// Stück nach — Bündel-Wächter `test/bundle-smoke.sh`, wie die Dialoge.
const AbrechnungKarte = lazy(() =>
  import('../components/energie/AbrechnungKarte').then((m) => ({ default: m.AbrechnungKarte })),
);

const TAG_REIHEN: { id: TagReihe; label: string; rolle: 'pv' | 'load' | 'grid' | 'soc' }[] = [
  { id: 'pv', label: 'Erzeugung', rolle: 'pv' },
  { id: 'load', label: 'Verbrauch', rolle: 'load' },
  { id: 'netz', label: 'Netz', rolle: 'grid' },
  { id: 'soc', label: 'Ladestand', rolle: 'soc' },
];

const BILANZ_REIHEN: { id: BilanzReihe; label: string }[] = [
  { id: 'pv', label: 'Erzeugung' },
  { id: 'load', label: 'Verbrauch' },
  { id: 'netz', label: 'Netz' },
  { id: 'speicher', label: 'Speicher' },
];


export function MesswerteSection({
  site,
}: {
  site: Site;
  /** ⚠ Reserviert: die Seite leitet daraus nichts ab (die Reiter entscheidet `ebenenNav`). */
  surface?: AnlageSurface | null;
  /** ⚠ Reserviert und ohne Wirkung — der Reiter-Wechsel wohnt in `BereichTabs`. */
  onOpenWelt?: (welt: WeltId) => void;
}) {
  const [init] = useState(() => parseVerlaufParams(window.location.hash));
  const [range, setRange] = useState<HistoryRange>(init.range);
  // Abrechnung prüfen (BK-8 = A): der fünfte Abschnitt „Zeitraum“ — `null` = einer der vier festen Zeiträume.
  const [zeitraum, setZeitraum] = useState<Zeitraum | null>(() => zeitraumAusAdresse(window.location.hash));
  // Der zuletzt gewählte freie Zeitraum: ein Wechsel nach „Monat“ und zurück findet ihn wieder.
  const [letzterZeitraum, setLetzterZeitraum] = useState<Zeitraum | null>(zeitraum);
  const [anchor, setAnchor] = useState<Date>(() =>
    init.at ? new Date(`${init.at}T12:00:00`) : new Date(),
  );
  const [modusWahl, setModusWahl] = useState<VergleichsModus>(() =>
    parseVergleichModus(window.location.hash),
  );
  const [ansicht, setAnsicht] = useState<Ansicht>('diagramm');
  const [tagAus, setTagAus] = useState<ReadonlySet<TagReihe>>(() => new Set(['preis']));
  const [bilanzAus, setBilanzAus] = useState<ReadonlySet<BilanzReihe>>(() => new Set());

  const at = isoDate(anchor);
  const periode = useHistoryPeriod(site.id, range, at, zeitraum == null);
  const frei = useHistoryZeitraum(site.id, zeitraum);
  const { history, loading, stale, err, retry } = zeitraum ? frei : periode;
  // Im Zeitraum ist der Vergleich mit der Vorperiode aus (§7.1) — es gibt keine „vorige“ freie Spanne.
  const modus = zeitraum ? 'aus' : normalisiereModus(modusWahl, anchor, range, history?.coverage);
  const vorher = useVergleichsPeriode(
    site.id,
    range,
    anchor,
    !zeitraum && !stale && (history?.buckets.length ?? 0) > 0,
    wirksamerModus(modus),
  );
  // Im Zeitraum lesen Bilanz, Tabelle, Spitzen und Ereignisse ihn wie einen Monat (bis 92 Tage, Tageszellen)
  // bzw. ein Jahr (Monatszellen) — mit den Zellen des Zeitraums statt denen um einen Anker.
  const jeMonat = zeitraum ? zeitraumJeMonat(zeitraum) : false;
  const rasterRange: HistoryRange = zeitraum ? (jeMonat ? 'year' : 'month') : range;
  const zellenVorgabe = useMemo(
    () => (zeitraum ? zeitraumZellen(tagDatum(zeitraum.von), tagDatum(zeitraum.bis)) : undefined),
    [zeitraum],
  );
  const bilanzAnker = zeitraum ? tagDatum(zeitraum.bis) : anchor;
  const vergleichHinweis =
    ueberlagerungAktiv(modus) && vorher != null && vorher.buckets.length === 0
      ? keineVergleichsDatenText(anchor, range, modus)
      : null;

  const schreibeAdresse = useCallback(
    (r: HistoryRange, a: Date, m: VergleichsModus) => {
      replaceCurrentNavigation(mitVergleich(historieHash(site.id, 'messwerte', r, isoDate(a)), m));
    },
    [site.id],
  );
  const zeigeZeitraum = useCallback(
    (r: HistoryRange, a: Date) => {
      setZeitraum(null);
      setRange(r);
      setAnchor(a);
      schreibeAdresse(r, a, modusWahl);
    },
    [modusWahl, schreibeAdresse],
  );
  const zeigeFreienZeitraum = useCallback(
    (z: Zeitraum) => {
      setZeitraum(z);
      setLetzterZeitraum(z);
      replaceCurrentNavigation(zeitraumHash(site.id, z));
    },
    [site.id],
  );
  const aendereModus = useCallback(
    (m: VergleichsModus) => {
      setModusWahl(m);
      schreibeAdresse(range, anchor, m);
    },
    [range, anchor, schreibeAdresse],
  );

  useEffect(() => {
    const onHash = () => {
      const p = parseVerlaufParams(window.location.hash);
      const z = zeitraumAusAdresse(window.location.hash);
      setZeitraum(z);
      if (z) setLetzterZeitraum(z);
      setModusWahl(parseVergleichModus(window.location.hash));
      setRange(p.range);
      setAnchor(p.at ? new Date(`${p.at}T12:00:00`) : new Date());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const now = useMemo(() => new Date(), [history, range, at]);
  const laeuft = zeitraum ? false : isCurrentPeriod(anchor, range, now);
  // Was noch unterwegs ist, ist keine Lücke: die Lage der Anlage sagt, ab wann der Rest folgt.
  const isPhone = useIsPhone();
  const { messBis, folgtAb, rest } = useVerlaufLage(
    history,
    laeuft ? letzterWertBis(history?.buckets, history?.bucketMinutes ?? 0) : null,
    retry,
  );
  const label = zeitraum ? zeitraumText(zeitraum) : periodLabel(anchor, range);

  const kennzahlen = useMemo(
    () =>
      energieKennzahlen({
        history,
        vorher: zeitraum ? null : vorher,
        anchor: bilanzAnker,
        range: rasterRange,
        now,
        modus: wirksamerModus(modus),
        bis: messBis,
      }),
    [history, vorher, zeitraum, bilanzAnker, rasterRange, now, modus, messBis],
  );
  const tag = useMemo(
    () => (history && !zeitraum && range === 'day' ? energieTag(history, anchor, now, folgtAb) : null),
    [history, zeitraum, range, anchor, now, folgtAb],
  );
  const bilanz = useMemo(
    () =>
      history && rasterRange !== 'day'
        ? energieBilanzView(history, bilanzAnker, rasterRange, now, zellenVorgabe, folgtAb)
        : null,
    [history, rasterRange, bilanzAnker, now, zellenVorgabe, folgtAb],
  );
  const tabellenZellen = useMemo(
    () => (history ? energieTabellenZellen(history, bilanzAnker, rasterRange, now, zellenVorgabe, folgtAb) : []),
    [history, bilanzAnker, rasterRange, now, zellenVorgabe, folgtAb],
  );
  const tabelle = useMemo(
    () => (history ? energieTabelle(tabellenZellen, history, rasterRange, zeitraum != null) : null),
    [tabellenZellen, history, rasterRange, zeitraum],
  );
  // F8: der gewählte Vergleich liegt blass hinter dem Bild — nach Position im
  // Zeitraum (1. Juni neben 1. Juli), benannt mit seinem Zeitraum.
  const ueberlagern = ueberlagerungAktiv(modus) && vorher != null && vorher.buckets.length > 0;
  const vorherAnker = useMemo(() => vergleichsAnkerFor(anchor, range, wirksamerModus(modus)), [anchor, range, modus]);
  const vergleichName = ueberlagern ? periodLabel(vorherAnker, range) : null;
  const tagVergleich = useMemo(
    () =>
      ueberlagern && vorher && range === 'day' && vergleichName
        ? { name: vergleichName, tag: energieTag(vorher, vorherAnker, now) }
        : null,
    [ueberlagern, vorher, range, vergleichName, vorherAnker, now],
  );
  const bilanzVergleich = useMemo(
    () =>
      ueberlagern && vorher && range !== 'day' && vergleichName
        ? { name: vergleichName, bilanz: energieBilanzView(vorher, vorherAnker, range, now) }
        : null,
    [ueberlagern, vorher, range, vergleichName, vorherAnker, now],
  );
  const quoten = useMemo(() => (history ? energieQuoten(history) : []), [history]);
  const spitzen = useMemo(() => (history ? energieSpitzen(history, rasterRange) : null), [history, rasterRange]);
  const spur = useMemo(() => (history ? ereignisSpur(history) : null), [history]);
  const chronik = useMemo(() => (spur ? ereignisChronik(spur, rasterRange) : []), [spur, rasterRange]);
  // Die Zellen der x-Achse, unter denen die Spur ihre Marken setzt: die
  // Viertelstunden des Tages bzw. die Tage/Monate der Bilanz.
  const achsenZellen = useMemo<EreignisZelle[]>(() => {
    if (tag) {
      const n = tag.achse.length;
      const schritt = n > 0 ? 1440 / n : 15;
      return Array.from({ length: n }, (_, k) => {
        const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 0, k * schritt);
        return { start, ende: new Date(start.getTime() + schritt * 60_000) };
      });
    }
    return bilanz ? bilanz.zellen.map((z) => ({ start: z.start, ende: z.ende, zukunft: z.zustand === 'zukunft' })) : [];
  }, [tag, bilanz, anchor]);
  // Der Streifen von „Nach Art": am Tag die Stunden, sonst dieselben Zellen.
  const streifenZellen = useMemo(
    () => (rasterRange === 'day' ? stundenZellen(anchor, now) : achsenZellen),
    [rasterRange, anchor, now, achsenZellen],
  );
  const [ereignisFilter, setEreignisFilter] = useState<EreignisArt | null>(null);
  const [ereignisFokus, setEreignisFokus] = useState<EreignisFokus | null>(null);
  useEffect(() => {
    setEreignisFilter(null);
    setEreignisFokus(null);
  }, [range, at, zeitraum]);

  const tagSichtbar = useMemo(
    () => new Set<TagReihe>((['pv', 'load', 'netz', 'soc', 'preis'] as TagReihe[]).filter((r) => !tagAus.has(r))),
    [tagAus],
  );
  const bilanzSichtbar = useMemo(
    () => new Set<BilanzReihe>((['pv', 'load', 'netz', 'speicher'] as BilanzReihe[]).filter((r) => !bilanzAus.has(r))),
    [bilanzAus],
  );
  const umschalten = <T,>(set: ReadonlySet<T>, id: T, alle: number): Set<T> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else if (next.size < alle - 1) next.add(id);
    return next;
  };

  const oeffneTag = useCallback(
    (wert: string) => {
      const ziel = ankerAusWert(wert, 'day');
      if (ziel) zeigeZeitraum('day', ziel);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [zeigeZeitraum],
  );
  const oeffneEreignis = useCallback(
    (sprung: NonNullable<ChronikGruppe['sprung']>) => {
      if (sprung.range === 'day') {
        oeffneTag(sprung.at);
        return;
      }
      const [y, m] = sprung.at.split('-').map(Number);
      zeigeZeitraum('month', new Date(y, m - 1, 1, 12));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [oeffneTag, zeigeZeitraum],
  );
  const oeffneZelle = useCallback(
    (i: number) => {
      const z = bilanz?.zellen[i];
      if (!z || !bilanz) return;
      const a = new Date(z.start.getFullYear(), z.start.getMonth(), z.start.getDate(), 12);
      zeigeZeitraum(bilanz.drill === 'monat' ? 'month' : 'day', a);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [bilanz, zeigeZeitraum],
  );

  // Die Vorgaben einer Erzeugeranlage (EZ-9): ihr Detail je Zeile und „Vorgaben als CSV“ für den Zeitraum der Ansicht.
  const ladeVorgabe = useCallback((id: string) => erzeugerVorgabenApi.detail(site.id, id), [site.id]);
  const dateiname = (teil: string) =>
    zeitraum
      ? zeitraumDateiname(csvDateiname(teil, site.name, 'day', zeitraum.von), zeitraum)
      : csvDateiname(teil, site.name, range, at);
  const vorgabenCsv = history?.vorgaben
    ? () => ladeVorgabenCsv(site.id, history.from, history.to, dateiname('vorgaben'))
    : undefined;
  const titel = zeitraum ? (jeMonat ? TITEL.year : TITEL.month) : TITEL[range];
  const ereignisKarte = spur && (
    <EreignisKarte
      key={zeitraum ? `zeitraum-${zeitraum.von}-${zeitraum.bis}` : `${range}-${at}`}
      spur={spur}
      gruppen={chronik}
      range={rasterRange}
      streifenZellen={streifenZellen}
      filter={ereignisFilter}
      onFilter={setEreignisFilter}
      fokus={ereignisFokus}
      onFokus={setEreignisFokus}
      onOeffnen={rasterRange === 'day' ? undefined : oeffneEreignis}
      ladeVorgabe={ladeVorgabe}
      onVorgabenCsv={vorgabenCsv}
    />
  );

  const t = chartTheme();
  const abdeckung = abdeckungView(history && !stale ? history.coverage : null);
  const offen = history && !stale ? rest(now, isPhone, history.to) : null;
  const stand = laeuft ? standTime(history?.coverage?.lastDataAt ?? null, now) : null;
  const letzterTag = history?.coverage?.lastDataAt?.slice(0, 10) ?? null;
  const leer = !!history && (history.buckets.length === 0 || kennzahlen.every((k) => k.ton === 'leer'));

  const legende: LegendenEintrag[] = tag
    ? [
        ...TAG_REIHEN.filter((r) => r.id !== 'soc' || tag.hatSoc).map((r) => ({
          id: r.id,
          label: r.label,
          farbe: r.rolle === 'soc' ? t.cSoc : rollenFarbe(r.rolle),
          form: 'linie' as const,
          aktiv: !tagAus.has(r.id),
          onToggle: () => setTagAus((s) => umschalten(s, r.id, 5)),
        })),
        ...(tag.hatPreis
          ? [
              {
                id: 'preis',
                label: tagAus.has('preis') ? '+ Börsenpreis' : 'Börsenpreis',
                farbe: t.cPrice,
                form: 'linie' as const,
                aktiv: !tagAus.has('preis'),
                zuschalten: true,
                onToggle: () =>
                  setTagAus((s) => {
                    const next = new Set(s);
                    if (next.has('preis')) next.delete('preis');
                    else next.add('preis');
                    return next;
                  }),
              },
            ]
          : []),
      ]
    : BILANZ_REIHEN.map((r) => ({
        id: r.id,
        label: r.label,
        farbe: r.id === 'pv' ? t.cPv : r.id === 'load' ? t.cLoad : r.id === 'netz' ? t.cGrid : t.cBatt,
        form: 'flaeche' as const,
        aktiv: !bilanzAus.has(r.id),
        onToggle: () => setBilanzAus((s) => umschalten(s, r.id, 4)),
      }));
  if (vergleichName) {
    legende.push({ id: 'vgl', label: `Vergleich: ${vergleichName}`, farbe: t.cPrice2, form: 'linie' });
  }

  return (
    <div className="vp-vr">
      <h1 className="vp-sr-only">Energie — Gemessen</h1>
      <ZeitLeiste
        range={range}
        anchor={anchor}
        onRange={(r) => zeigeZeitraum(r, anchor)}
        onAnchor={(a) => zeigeZeitraum(range, a)}
        coverage={history?.coverage}
        stale={stale}
        vergleich={modus}
        onVergleich={aendereModus}
        vergleichHinweis={vergleichHinweis}
        abdeckungInStatus
        zeitraum={{
          aktiv: zeitraum != null,
          wert: zeitraum ?? letzterZeitraum ?? zeitraumVorgabe(anchor, range, now),
          max: gesternBis(now),
          onWaehlen: () => zeigeFreienZeitraum(zeitraum ?? letzterZeitraum ?? zeitraumVorgabe(anchor, range, now)),
          onWert: (feld, v) =>
            zeigeFreienZeitraum(
              zeitraumSetzen(zeitraum ?? letzterZeitraum ?? zeitraumVorgabe(anchor, range, now), feld, v, now),
            ),
        }}
      />
      <VerlaufStatus
        art="gemessen"
        aufloesung={aufloesungText(history)}
        laeuft={laeuft ? (stand ? `Stand ${stand}` : 'Zwischenstand') : null}
        // „durchgehend gemessen“ neben „der Rest wird nachgeliefert“ widerspräche sich.
        abdeckung={abdeckung && !(offen && abdeckung.balkenPct === 100) ? [abdeckung.satz, abdeckung.luecken].filter(Boolean).join(' · ') : null}
        rest={offen}
        alt={stale}
        info={{ titel: 'So entstehen die Werte', text: [WELTEN.messwerte.fussText, abdeckung?.abText ? `${abdeckung.abText}.` : null].filter(Boolean).join(' ') }}
      />
      {zeitraum && (
        <Suspense
          fallback={
            <VrKarte titel={WORT.titel}>
              <VerlaufKarteSkeleton />
            </VrKarte>
          }
        >
          <AbrechnungKarte siteId={site.id} zeitraum={zeitraum} onZeitraum={zeigeFreienZeitraum} />
        </Suspense>
      )}

      <div className={`vp-vr-body${stale ? ' alt' : ''}`} aria-busy={loading || undefined}>
        {err && !history ? (
          <VrKarte titel="Energie" label="Energie konnte nicht geladen werden">
            <VerlaufFehler satz={`Die Historie konnte nicht geladen werden (${err}).`} onRetry={retry} />
          </VrKarte>
        ) : !history ? (
          loading ? (
            <VrKarte titel={titel}>
              <VerlaufKarteSkeleton />
            </VrKarte>
          ) : null
        ) : leer ? (
          <>
            <VrKarte titel={titel}>
              <VerlaufLeer
                label="Keine Messwerte in diesem Zeitraum"
                satz={`Für ${label} liegen keine Messwerte vor.`}
                weg={letzterTag ? 'Zum letzten Tag mit Daten ›' : undefined}
                onWeg={letzterTag ? () => oeffneTag(letzterTag) : undefined}
              />
            </VrKarte>
            {/* Eine Erzeugeranlage hat keine Hausbilanz, aber Vorgaben (EZ-9): die Karte steht trotzdem. */}
            {history.vorgaben && ereignisKarte}
          </>
        ) : (
          <>
            {err && stale && <PeriodeFehlgeschlagen periode={label} onRetry={retry} />}

            <Kennzahlen label={`Energie · ${label}`} gleich anzahl={kennzahlen.length}>
              {kennzahlen.map((k) => (
                <Kennzahl
                  key={k.key}
                  label={k.label}
                  wert={k.wert}
                  ton={k.ton}
                  farbe={rollenFarbe(k.rolle)}
                  info={k.info}
                  unter={
                    k.unter ? (
                      <>
                        {k.pfeil && <span className="vp-vr-dlt" aria-hidden="true">{k.pfeil} </span>}
                        {k.unter}
                      </>
                    ) : null
                  }
                />
              ))}
            </Kennzahlen>

            <div className="vp-vr-row">
              <div className="vp-vr-col">
                <VrKarte
                  titel={titel}
                  info={
                    rasterRange === 'day'
                      ? null
                      : {
                          titel: 'Energiebilanz',
                          text: 'Oben steht, woher die Energie kam (Erzeugung, Netzbezug, Speicher), unten, wohin sie ging (Verbrauch, Einspeisung, Speicher). Beide Seiten sind gleich groß.',
                        }
                  }
                  aktionen={<VrUmschalter label="Ansicht" optionen={ANSICHTEN} wert={ansicht} onWert={setAnsicht} />}
                >
                  {ansicht === 'diagramm' ? (
                    <>
                      <VrLegende eintraege={legende} label="Reihen ein- und ausblenden" />
                      <EreignisSpurRahmen
                        gruppen={chronik}
                        zellen={achsenZellen}
                        art={tag ? 'tag' : 'bilanz'}
                        filter={ereignisFilter}
                        fokus={ereignisFokus}
                        onFokus={setEreignisFokus}
                        onOeffnen={rasterRange === 'day' ? undefined : oeffneEreignis}
                      >
                        {tag && (
                          <Suspense fallback={<ChartPlatz klasse={tagHoehe(tag, tagSichtbar.has('preis'))} />}>
                            <EnergieTagChart
                              tag={tag}
                              vergleich={tagVergleich}
                              sichtbar={tagSichtbar}
                              label={`${TITEL.day} · ${label}`}
                            />
                          </Suspense>
                        )}
                        {bilanz && (
                          <Suspense fallback={<ChartPlatz />}>
                            <EnergieBilanzChart
                              bilanz={bilanz}
                              vergleich={bilanzVergleich}
                              sichtbar={bilanzSichtbar}
                              onZelle={oeffneZelle}
                              label={`${titel} · ${label}`}
                            />
                          </Suspense>
                        )}
                      </EreignisSpurRahmen>
                    </>
                  ) : (
                    tabelle && (
                      <VrTabelle
                        titel={`Energie · ${label}`}
                        spalten={ENERGIE_SPALTEN}
                        zeilen={tabelle.zeilen}
                        summe={tabelle.summe}
                        onZeile={
                          rasterRange === 'day'
                            ? undefined
                            : (id) => {
                                const i = tabellenZellen.findIndex((z) => z.schluessel === id);
                                const z = tabellenZellen[i];
                                if (!z) return;
                                const a = new Date(z.start.getFullYear(), z.start.getMonth(), z.start.getDate(), 12);
                                zeigeZeitraum(rasterRange === 'year' ? 'month' : 'day', a);
                              }
                        }
                        zeileTitel={rasterRange === 'year' ? 'Monat öffnen' : 'Tag öffnen'}
                        fuss={
                          <button
                            type="button"
                            className="vp-vr-textbtn"
                            onClick={() =>
                              ladeCsv(energieCsv(tabellenZellen, history, rasterRange, zeitraum != null), dateiname('energie'))
                            }
                          >
                            Als CSV herunterladen
                          </button>
                        }
                      />
                    )
                  )}
                </VrKarte>
                {ereignisKarte}
                {!zeitraum && <WrVergleichKarte siteId={site.id} siteName={site.name} />}
              </div>
              <div className="vp-vr-col">
                {/* „Erzeugung nach Einheiten“, „Verbrauch nach Bereichen“ und „Grundlast“ lesen Routen, die nur die vier
                    festen Zeiträume kennen — im freien Zeitraum stünden dort Zahlen eines anderen Zeitraums. */}
                {!zeitraum && <EinheitenKarte siteId={site.id} range={range} at={at} />}
                {!zeitraum && <BereicheKarte site={site} range={range} at={at} history={stale ? null : history} />}
                {!zeitraum && <GrundlastKarte site={site} range={range} at={at} />}
                <QuotenKarte quoten={quoten} />
                {spitzen && <SpitzenKarte titel={spitzen.titel} zeilen={spitzen.zeilen} />}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Ein Zeitraum aus der Adresse, auf „bis höchstens gestern“ gehalten — `null` ohne `z=zeitraum`. */
function zeitraumAusAdresse(hash: string): Zeitraum | null {
  const z = parseZeitraum(hash);
  return z ? zeitraumSetzen(z, 'bis', z.bis, new Date()) : null;
}

/** `energie_haus_tag_2025-11-01.csv` → `energie_haus_zeitraum_2025-11-01_2026-10-31.csv`. */
function zeitraumDateiname(basis: string, z: Zeitraum): string {
  return basis.replace('_tag_', '_zeitraum_').replace(/\.csv$/, `_${z.bis}.csv`);
}
