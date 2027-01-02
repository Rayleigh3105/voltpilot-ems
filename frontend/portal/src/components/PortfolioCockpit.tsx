import { HochlastFristenAbschnitt } from './HochlastFristen';
import { useHochlastFristen } from '../useHochlastFristen';
import { Recht } from './Recht';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Card } from '../../designsystem/components/core/Card';
import { Icon } from '../../designsystem/components/core/Icon';
import { IconTile } from '../../designsystem/components/core/IconTile';
import { type Earnings, type Overview, type Site } from '../api';
import { api } from '../apiVoll';
import { useReportFirstPaint } from '../bootReady';
import { ortsHinweis } from '../cockpitLayout';
import { anlageRoute, hashForRoute } from '../nav';
import {
  CANONICAL_PORTFOLIO,
  flottenAussage,
  portfolioAnwendungen,
  portfolioKennzahlen,
  verfuegbareBausteine,
  type PortfolioBausteinId,
} from '../portfolioCockpit';
import { useCockpitLayout } from '../useCockpitLayout';
import {
  anlagenKarten,
  heuteKarte,
  jetztBlock,
  statusZeile,
  tagesKurve,
  uebersichtBloecke,
} from '../kundenUebersicht';
import { speicherAussage } from '../speicherAussage';
import { usePortfolioHistorie } from '../usePortfolioHistorie';
import { useAusstattungen } from '../useAusstattungen';
import { berlinDay } from '../fleet';
import { flotteMitBestand } from '../steuerungZeitraum';
import { portfolioSteuerungMonat } from '../portfolioSeite';
import { KundenUebersicht } from './portfolio/KundenUebersicht';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { AnlageAnlegenDrawerLazy as AnlageAnlegenDrawer } from './AnlageAnlegenDrawerLazy';
import { AnpassenLeiste, AnpassenListe } from './CockpitAnpassen';
import { RowMenu, type RowMenuItem } from './RowMenu';
import { ErrorState, Skeleton } from './States';
import './PortfolioCockpit.css';
// LIVE: „Jetzt" und die Statuszeile zeigen gemessene Ist-Werte.
import { ERLOES_POLL_MS, LIST_POLL_MS, LIVE_POLL_MS } from '../pollCadence';
import { meldungenApi, zaehltAlsOffen, type Meldung } from '../meldungenApi';
import { ausgeloest } from '../meldungsText';
import type { OffeneMeldung } from '../kundenUebersicht';

/** Re-render cadence of the freshness/liveness derivations. */
const TICK_MS = 5_000;

/** Bis zu so vielen Anlagen zeigt die Übersicht Tageskurven. */
const KURVEN_BIS_ANLAGEN = 12;

/**
 * DIE ÜBERSICHT DER FLOTTEN-EBENE („Meine Anlagen" / „Portfolio") — EINE
 * Fläche für jedes Konto mit mehreren Anlagen (Anwendungs-Programm Stufe 4 /
 * Captain-Entscheid E5).
 *
 * Seit dem Konzept „Meine Anlagen neu" (Ü1–Ü5 = A) sind es vier Blöcke:
 * Statuszeile mit ⋯-Menü → „Heute" → „Jetzt" → „Ihre Anlagen". Seit dem
 * Entscheid vom 25.09.2026 gilt das für JEDE Betriebsart: Endkunde,
 * Automatisch und Betreiber sehen dieselbe Übersicht. Die Betriebsart wählt
 * nur noch die Navigation (`betriebsart.ts`); Kennzahlen-Leiste und
 * Anlagen-Tabelle sind aus dieser Fläche entfallen.
 *
 * Solange die Übersicht nicht steht (Laden, Fehler, keine Anlage), trägt ein
 * schmaler Kopf Titel, Flotten-Aussage und das ⋯-Menü.
 *
 * UEMS: Die Unternehmens- und Standort-Übersicht (mit Ebene) ist
 * `EbenenCockpit`; die Aufrufer wählen nach der UEMS-Ebene, nie nach der
 * Betriebsart — diese Fläche selbst bleibt dafür blind (Entscheid 25.09.2026,
 * `migration.test.ts` bewacht das). Hier bleiben nur die Rechte-Hebel
 * (`<Recht>` bzw. `recht` im ⋯-Menü, AP-03 IP-12) und der Platz für den
 * leisen Einstieg „Messen & Auswerten einrichten" im selben Menü (firstmate
 * K2, Ersatz für die frühere Vorschlagskarte „Noch nicht zugeordnet", AP-02
 * IP-10) — fertig gebaut vom Aufrufer (`useMessenEinrichtenEintrag`), der
 * die Betriebsart dafür kennen darf.
 *
 * **Render-only.** Jede Zahl, jedes Wort und jede Auslassung entsteht in den
 * reinen Modulen `kundenUebersicht.ts` / `portfolioCockpit.ts`, die Anordnung
 * der Blöcke im ebenso reinen `cockpitLayout.ts`.
 */
export interface PortfolioCockpitProps {
  sites: Site[];
  onReload: (selectSiteId?: string) => void;
  isAdmin?: boolean;
  /** Der Titel der Fläche — er kommt von der Route (Portfolio / Meine Anlagen). */
  titel: string;
  /**
   * ⚠ Steht der Name der Ebene SCHON über dieser Fläche? Seit der
   * Navigations-Runde „zwei Ebenen" (#503) trägt die Flotten-Ebene die
   * Reiter `Übersicht · Energie · Erlöse` ÜBER dem Seitenkopf, und die
   * Kopfzeile nennt die Ebene als Krume — der Titel stünde dann ZWEIMAL auf
   * einem Bildschirm, während der aktive Reiter „Übersicht" sagt. Die
   * Überschrift BLEIBT dann als Sprungziel (`vp-sr-only`, das
   * `AnlageSeite`-Muster des Mobil-Umbaus) und die Statuszeile führt sichtbar.
   *
   * Der Endkunden-Wirt (`UebersichtPage`, ohne Reiter) setzt es NICHT — dort
   * ist die Überschrift die einzige Stelle, die die Fläche benennt.
   */
  titelBereitsGenannt?: boolean;
  /** Der Kundenname für das Admin-Band des Anpassen-Modus. */
  kunde?: string | null;
  /**
   * UEMS firstmate K2: der leise Einstieg „Messen & Auswerten einrichten" im
   * ⋯-Menü — vom Aufrufer über {@link useMessenEinrichtenEintrag} gebaut
   * (der kennt Betriebsart/Anwendungen), hier nur eingehängt.
   */
  messenEinrichtenEintrag?: { aktion: RowMenuItem; modal: ReactNode } | null;
}

export function PortfolioCockpit({
  sites,
  onReload,
  isAdmin = false,
  titel,
  titelBereitsGenannt = false,
  kunde = null,
  messenEinrichtenEintrag = null,
}: PortfolioCockpitProps) {
  const hochlastFristen = useHochlastFristen();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  // CLS-Befund 8: „Heute" braucht den Erlös-Abruf für die Steuerzeile; ohne
  // dieses Zeichen pop-t sie Zeilen nach dem ersten Bild rein, statt eines
  // reservierten Platzes (die Fläche selbst bleibt fail-soft, siehe unten).
  const [earningsLoaded, setEarningsLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [siteDrawer, setSiteDrawer] = useState(false);
  // Kunden-Alarmierung P4 (B9): dieselben offenen Meldungen, die die Glocke zählt - die Statuszeile spricht nie
  // gegen sie. Fail-soft: ohne Antwort bleibt `null` und die Zeile liest nur die Live-Werte.
  const [meldungen, setMeldungen] = useState<Meldung[] | null>(null);

  // Boot-Cover: das Portfolio hat sein erstes echtes Bild, sobald die Übersicht
  // steht, der Fehlerzustand greift oder es (leer) gar keine Anlage gibt.
  useReportFirstPaint(overview != null || failed || sites.length === 0);

  useEffect(() => {
    let active = true;
    api.overview().then(
      (o) => {
        if (!active) return;
        setOverview(o);
        setFailed(false);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [reloadKey]);

  /*
   * „Heute" braucht nur den HEUTIGEN Tag — der frühere Zeitraum-Umschalter
   * gehörte zum Geld-Helden und ist mit ihm entfallen. Der Abruf ist
   * fail-soft: ohne ihn fehlt das Ergebnis, die Fläche bleibt.
   */
  useEffect(() => {
    let active = true;
    api.earnings('day').then(
      (e) => {
        if (active) {
          setEarnings(e);
          setEarningsLoaded(true);
        }
      },
      () => {
        if (active) setEarningsLoaded(true);
      },
    );
    return () => {
      active = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    let active = true;
    meldungenApi.jetzt().then(
      (m) => active && setMeldungen(m),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [reloadKey]);
  useFreshnessPoll(() => {
    meldungenApi.jetzt().then(setMeldungen, () => undefined);
  }, LIST_POLL_MS);

  useFreshnessPoll(() => {
    setNow(new Date());
    api.overview().then(
      (o) => setOverview(o),
      () => {},
    );
  }, LIVE_POLL_MS);
  // Die Erlöse im eigenen Takt (`pollCadence.ts`): sie kommen aus 15-Minuten-Rollups, der Live-Takt holte
  // rund 90-mal dieselbe Zahl der teuersten Lese-Abfrage.
  useFreshnessPoll(() => {
    api.earnings('day').then(
      (e) => setEarnings(e),
      () => {},
    );
  }, ERLOES_POLL_MS);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const configById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const kennzahlen = useMemo(
    () => portfolioKennzahlen(overview, earnings, now),
    [overview, earnings, now],
  );
  const anwendungen = useMemo(
    () => portfolioAnwendungen(overview, configById),
    [overview, configById],
  );
  const verfuegbar = useMemo(
    () =>
      verfuegbareBausteine({
        anwendungen,
        kennzahlen,
        anlagen: overview?.sites.length ?? 0,
      }),
    [anwendungen, kennzahlen, overview],
  );

  const layout = useCockpitLayout<PortfolioBausteinId>({
    schluessel: 'portfolio',
    flaeche: 'portfolio',
    canonical: CANONICAL_PORTFOLIO,
    verfuegbar,
    // Das Portfolio hat keine Bühne: es gibt dort keinen lead-fähigen
    // Baustein, also auch keinen Stern (der Server lehnt jeden Lead ab).
    blocks: [],
    kunde,
    quelle: {
      laden: () => api.tenantCockpitLayout('portfolio'),
      speichern: (layer, document) => api.saveTenantCockpitLayout(layer, document, 'portfolio'),
      zuruecksetzen: (layer) => api.resetTenantCockpitLayout(layer, 'portfolio'),
    },
  });

  // Die Tageskurven lesen dieselbe Tages-Historie wie der Reiter Energie
  // (geteilter Cache); bei sehr vielen Anlagen entfallen sie, statt die Seite
  // zu bremsen.
  const liste = useMemo(() => sites.map((s) => ({ id: s.id, name: s.name })), [sites]);
  const tagesHistorie = usePortfolioHistorie(
    liste,
    'day',
    berlinDay(now),
    sites.length > 0 && sites.length <= KURVEN_BIS_ANLAGEN,
  );
  // Konzept Anlagenarten P4: die erste Zahl je Karte folgt der Ausstattung der Anlage - ein Abruf je Anlage, mit
  // derselben Grenze wie die Tageskurven; darüber bleiben die Karten wie vorher („Sonne“).
  const ausstattungen = useAusstattungen(sites.length <= KURVEN_BIS_ANLAGEN ? liste.map((s) => s.id) : []);

  // Eine VoltPilot-Box kommt im Aufbau der Anlage hinzu, in die sie gehört — dem EINEN Ort für Boxen und
  // Geräte. Die Flotte selbst legt nur neue Anlagen an.
  const aktionen = [
    {
      label: 'Anlage anlegen', recht: 'anlage.verwalten',
      icon: 'plus' as const,
      onClick: () => setSiteDrawer(true),
    },
  ];

  const aussage = overview ? flottenAussage(overview.sites, now) : null;

  const head = (
    <div className="vp-portfolio-kopf">
      <div className="vp-portfolio-titel">
        <h1 className={titelBereitsGenannt ? 'vp-sr-only' : undefined}>{titel}</h1>
        {aussage && (
          <p className={`vp-portfolio-satz is-${aussage.tone}`}>
            <span className="vp-portfolio-punkt" aria-hidden="true" />
            {aussage.text}
          </p>
        )}
      </div>
      <div className="vp-portfolio-aktionen">
        {overview != null && !layout.anpassen && (
          <Recht aktion="cockpit.anpassen" still><Button
            variant="ghost"
            iconLeft={<Icon name="sliders" size={18} />}
            onClick={layout.start}
          >
            Anpassen
          </Button></Recht>
        )}
        <RowMenu items={aktionen} label="Weitere Aktionen" />
      </div>
    </div>
  );

  const drawers = (
    <>
      <AnlageAnlegenDrawer
        open={siteDrawer}
        onClose={() => setSiteDrawer(false)}
        existingSites={sites}
        onChanged={(createdSiteId) => {
          onReload(createdSiteId);
          setReloadKey((k) => k + 1);
        }}
      />
    </>
  );

  if (sites.length === 0) {
    return (
      <>
        {head}
        <Card padding="lg" radius="lg">
          <div className="vp-empty">
            <IconTile category="solar" size={48} style={{ margin: '0 auto var(--vp-space-4)' }}>
              <Icon name="sun" size={24} />
            </IconTile>
            <h3>{isAdmin ? 'Dieser Mandant hat noch keine Anlage' : 'Noch keine Anlage'}</h3>
            <p>
              {isAdmin
                ? 'Sobald für diesen Mandanten eine Anlage angelegt ist, erscheint sie hier.'
                : 'Legen Sie Ihre erste Anlage an — danach sehen Sie hier alle Ihre Anlagen mit ihren Kennzahlen und ihrem Zustand.'}
            </p>
            <Recht aktion="anlage.verwalten"><Button
              variant="primary"
              iconLeft={<Icon name="plus" size={18} />}
              onClick={() => setSiteDrawer(true)}
            >
              {isAdmin ? 'Anlage anlegen' : 'Erste Anlage anlegen'}
            </Button></Recht>
          </div>
        </Card>
        {drawers}
      </>
    );
  }

  if (overview == null && failed) {
    return (
      <>
        {head}
        <Card padding="lg" radius="lg">
          <ErrorState
            message="Ihr Portfolio konnte gerade nicht geladen werden. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut."
            onRetry={() => setReloadKey((k) => k + 1)}
          />
        </Card>
        {drawers}
      </>
    );
  }

  if (overview == null) {
    return (
      <>
        {head}
        <Skeleton height={96} radius="var(--vp-radius-md)" />
        <div style={{ marginTop: 'var(--vp-space-4)' }}>
          <Skeleton height={240} radius="var(--vp-radius-md)" />
        </div>
        {drawers}
      </>
    );
  }

  const bloecke = uebersichtBloecke(layout.resolved.order, verfuegbar, CANONICAL_PORTFOLIO);
  const heuteBasis = heuteKarte({
    earnings,
    sites: liste,
    overview,
    now,
    speicher: (agg) =>
      speicherAussage(
        {
          savedEur: agg.steuerungEur,
          savedSteuerungEur: agg.steuerungEur,
          range: 'day',
          to: earnings?.to ?? null,
        },
        { now, laeuft: true },
      ),
  });
  // Mit Bestand (Bedienkonzept P3, HZ-3 A): vorn Monat und 7 Tage, nie die Tageszahl.
  const ids = new Set(liste.map((s) => s.id));
  const flotte = earnings
    ? flotteMitBestand(
        earnings.sites.filter((s) => ids.has(s.id)),
        berlinDay(now),
      )
    : null;
  const heute =
    flotte?.mitBestand && heuteBasis.aggregat
      ? {
          ...heuteBasis,
          steuerung: portfolioSteuerungMonat(
            flotte,
            heuteBasis.aggregat.zeilen.filter((z) => z.zustand === 'daten').length,
          ),
        }
      : heuteBasis;
  const historien = tagesHistorie.daten;
  return (
    <>
      <KundenUebersicht
        titel={titel}
        titelVersteckt={titelBereitsGenannt}
        status={statusZeile(overview.sites, now, offeneMeldungen(meldungen, now))}
        aktionen={[
          { label: 'Anpassen', icon: 'sliders', recht: 'cockpit.anpassen', onClick: layout.start },
          ...aktionen,
          ...(messenEinrichtenEintrag ? [messenEinrichtenEintrag.aktion] : []),
        ]}
        bloecke={bloecke}
        heute={heute}
        heuteLaedt={!earningsLoaded}
        kurve={
          historien
            ? tagesKurve(
                historien,
                now,
                new Set(overview.sites.filter((s) => s.deviceCount === 0).map((s) => s.id)),
                ausstattungen,
              )
            : null
        }
        kurveLaedt={tagesHistorie.loading}
        jetzt={jetztBlock(overview, now, ausstattungen)}
        anlagen={anlagenKarten({ overview, aggregat: heute.aggregat, historien, now, ausstattungen })}
        hrefFor={(id) => hashForRoute(anlageRoute(id))}
        anpassen={
          layout.anpassen ? (
            <>
              <AnpassenLeiste
                quelle={layout.resolved.quelle}
                resetSatz={layout.resetSatz}
                dirty={layout.dirty}
                saving={layout.saving}
                fehler={layout.fehler}
                band={layout.band}
                alsVorgabe={layout.alsVorgabe}
                onAlsVorgabe={layout.setAlsVorgabe}
                onFertig={layout.fertig}
                onAbbrechen={layout.abbrechen}
                onZuruecksetzen={layout.zuruecksetzen}
                // Das Portfolio hat keine Bühne, also auch keinen Stern.
                mitStern={false}
              />
              <AnpassenListe
                zeilen={layout.zeilen}
                onVerschieben={layout.verschieben}
                onSichtbar={layout.setSichtbar}
                onLead={() => {}}
                note={(z) => ortsHinweis(z.id)}
              />
            </>
          ) : null
        }
      />
      <HochlastFristenAbschnitt fristen={hochlastFristen} />
      {messenEinrichtenEintrag?.modal}
      {drawers}
    </>
  );
}

/**
 * Die offenen Meldungen für die Statuszeile (Kunden-Alarmierung P4, B9): dieselbe Regel wie an der Glocke
 * (`zaehltAlsOffen`), mit dem Titel aus demselben Text wie in Mail, Push und Meldungen-Seite (`meldungsText.ts`).
 */
function offeneMeldungen(meldungen: readonly Meldung[] | null, now: Date): OffeneMeldung[] | null {
  if (!meldungen) return null;
  return meldungen.filter(zaehltAlsOffen).map((m) => ({
    id: m.id,
    anlageId: m.anlageId,
    schwere: m.schwere,
    wertart: m.wertart,
    titel: m.text ? ausgeloest(m.text, now).titel : `${m.anlageName ? `${m.anlageName}: ` : ''}Offene Meldung`,
    ausgeloestAm: m.ausgeloestAm,
  }));
}
