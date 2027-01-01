import { useState, type ReactNode } from 'react';
import { Icon } from '../../../designsystem/components/core/Icon';
import type {
  AnlagenKarte,
  HeuteKarte,
  JetztBlock,
  StatusZeile,
  TagesKurve,
  UebersichtBlock,
} from '../../kundenUebersicht';
import { Erklaert } from '../VerlaufRahmen';
import { ErwartungsSortierung } from '../ErwartungsSortierung';
import { nachSchlechtesterQuote, quoteText } from '../../wrVergleich';
import { useErwartungsSortierung, type Reihenfolge } from '../../useErwartungsSortierung';
import { RowMenu, type RowMenuItem } from '../RowMenu';
import { Skeleton } from '../States';
import { B, H, UNTEN, flaeche, pfad } from './kurveGeometrie';
import { StringHinweisLink } from '../StringHinweisZeile';
import { useStringHinweise } from '../useStrings';
import './KundenUebersicht.css';

/**
 * **Meine Anlagen · Übersicht** (Konzept „Meine Anlagen neu", Ü1–Ü5 = A) —
 * seit dem 25.09.2026 für jede Betriebsart. Vier Blöcke: Statuszeile mit ⋯-Menü,
 * „Heute" (Ergebnis, VoltPilot-Steuerung, Tageskurve), „Jetzt" (vier Werte in
 * Worten) und „Ihre Anlagen" (Karte je Anlage). Render-Schicht über
 * `kundenUebersicht.ts`; die Kurven sind schlankes SVG — die Übersicht lädt
 * keine Diagramm-Bibliothek.
 */
export function KundenUebersicht({
  titel,
  titelVersteckt,
  status,
  aktionen,
  bloecke,
  heute,
  heuteLaedt = false,
  kurve,
  kurveLaedt = false,
  jetzt,
  anlagen,
  hrefFor,
  anpassen,
  hinweis,
}: {
  titel: string;
  titelVersteckt: boolean;
  status: StatusZeile | null;
  aktionen: RowMenuItem[];
  bloecke: readonly UebersichtBlock[];
  heute: HeuteKarte | null;
  /** CLS (Befund 8): die Steuerzeile wartet noch auf die Erlöse — Platz dafür reservieren statt sie erst später einblenden. */
  heuteLaedt?: boolean;
  kurve: TagesKurve | null;
  /** CLS (Befund 8): die Tageskurve wartet noch auf die Historie — Platz dafür reservieren statt sie erst später einblenden. */
  kurveLaedt?: boolean;
  jetzt: JetztBlock | null;
  anlagen: readonly AnlagenKarte[];
  hrefFor: (id: string) => string;
  /** Der Anpassen-Modus, falls offen (Leiste + Liste). */
  anpassen?: ReactNode;
  /** UEMS AP-02 IP-10: ein Hinweis des Wirts unter der Statuszeile (Vorschlagskarte). */
  hinweis?: ReactNode;
}) {
  const block = (b: UebersichtBlock) => {
    if (b === 'heute' && heute)
      return (
        <HeuteBlock key="heute" heute={heute} heuteLaedt={heuteLaedt} kurve={kurve} kurveLaedt={kurveLaedt} />
      );
    if (b === 'jetzt' && jetzt && jetzt.werte.length > 0) return <JetztBlockView key="jetzt" jetzt={jetzt} />;
    if (b === 'anlagen' && anlagen.length > 0) return <AnlagenBlock key="anlagen" anlagen={anlagen} hrefFor={hrefFor} />;
    return null;
  };
  // „Heute" und „Jetzt" stehen am Rechner nebeneinander, wenn sie
  // aufeinander folgen; „Ihre Anlagen" nimmt immer die volle Breite.
  const inhalt = bloecke.map(block).filter(Boolean);
  return (
    <div className="vp-vr vp-ku">
      <div className="vp-ku-kopf">
        <h1 className={titelVersteckt ? 'vp-sr-only' : 'vp-ku-titel'}>{titel}</h1>
        {status && (
          <p className={`vp-ku-status is-${status.ton}`}>
            <span className="vp-ku-punkt" aria-hidden="true" />
            <span>{status.text}</span>
            {status.meldungId ? (
              <a
                className="vp-vr-link"
                href={`#/meldungen?meldung=${encodeURIComponent(status.meldungId)}`}
                data-testid="uebersicht-zur-meldung"
              >
                Zur Meldung ›
              </a>
            ) : (
              status.zielId && (
                <a className="vp-vr-link" href={hrefFor(status.zielId)}>
                  Zur Anlage ›
                </a>
              )
            )}
          </p>
        )}
        <RowMenu items={aktionen} label="Weitere Aktionen" />
      </div>
      {hinweis}
      {anpassen}
      <div className="vp-ku-bloecke">{inhalt}</div>
    </div>
  );
}

function HeuteBlock({
  heute,
  heuteLaedt,
  kurve,
  kurveLaedt,
}: {
  heute: HeuteKarte;
  heuteLaedt: boolean;
  kurve: TagesKurve | null;
  kurveLaedt: boolean;
}) {
  const s = heute.steuerung;
  return (
    <section className="vp-vr-card vp-ku-heute" aria-label="Heute">
      <div className="vp-vr-kpi-l">
        <span>Ergebnis heute</span>
        <Erklaert
          info={{
            titel: 'Ergebnis heute',
            text: 'Eigenverbrauch und Einspeisung aller Anlagen, abzüglich Netzbezug — bewertet mit den hinterlegten Tarifen. Der Tag läuft noch; die Zahl ist ein Zwischenstand.',
          }}
        />
      </div>
      <div className="vp-ku-zahlzeile">
        <span className={`vp-ku-gross${heute.ton ? ` ${heute.ton}` : ''}`}>{heute.wert}</span>
        {heute.unter && (
          <span className="vp-vr-kpi-s">
            {heute.pfeil && <span className="vp-vr-dlt" aria-hidden="true">{heute.pfeil} </span>}
            {heute.unter}
          </span>
        )}
      </div>
      {s ? (
        <div className={`vp-ku-steuer is-${s.ton}`}>
          <span className="vp-ku-steuer-t">
            <span className="vp-ku-steuer-n">
              <span className="vp-vr-key" style={{ background: 'var(--vp-c-primary)' }} aria-hidden="true" />
              {s.label}
              <Erklaert info={{ titel: s.titel, text: s.info.join(' ') }} />
            </span>
            <span className="vp-ku-steuer-u">{s.unter}</span>
          </span>
          <span className="vp-ku-steuer-w">{s.wert}</span>
        </div>
      ) : (
        heuteLaedt && (
          // CLS (Befund 8): dieselbe Zeilen-Anatomie wie oben, nur mit Platzhaltern —
          // sonst schiebt das spätere Einblenden „Jetzt" und „Ihre Anlagen" nach unten.
          <div className="vp-ku-steuer" aria-hidden="true">
            <span className="vp-ku-steuer-t">
              <span className="vp-ku-steuer-n">
                <Skeleton width={120} height={16} />
              </span>
              {/* `unter` ist ein Fließtext (`overflow-wrap: anywhere`) und bricht am
                  Telefon oft auf zwei bis drei Zeilen - zwei Platzhalterzeilen
                  nähern die reale Höhe deutlich besser an als eine einzelne. */}
              <span className="vp-ku-steuer-u" style={{ display: 'grid', gap: 2 }}>
                <Skeleton width="92%" height={12} />
                <Skeleton width="58%" height={12} />
              </span>
            </span>
            <Skeleton width={56} height={24} />
          </div>
        )
      )}
      {kurve && kurve.max > 0 ? (
        <TagesKurveSvg kurve={kurve} />
      ) : (
        kurveLaedt && <TagesKurvePlatzhalter />
      )}
      {kurve && kurve.max > 0 && kurve.fehlt.length > 0 && (
        <p className="vp-ku-fehlt">{kurve.fehlt.join(' ')}</p>
      )}
      {(heute.erzeugt || heute.verbraucht) && (
        <div className="vp-ku-legende">
          {heute.erzeugt && (
            <span>
              <i style={{ background: 'var(--vp-c-chart-pv)' }} aria-hidden="true" />
              {heute.erzeugt}
            </span>
          )}
          {heute.verbraucht && (
            <span>
              <i style={{ background: 'var(--vp-c-chart-load)' }} aria-hidden="true" />
              {heute.verbraucht}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

function TagesKurveSvg({ kurve }: { kurve: TagesKurve }) {
  const jetztX = ((kurve.jetzt + 1) / 96) * B;
  const max = kurve.max * 1.08;
  // Die Stunden stehen als Text UNTER dem SVG: das Bild dehnt sich mit der
  // Breite (`preserveAspectRatio="none"`), Schrift darin würde mitgedehnt.
  return (
    <div className="vp-ku-kurve-rahmen">
      <Kurve kurve={kurve} jetztX={jetztX} max={max} />
      <div className="vp-ku-achse" aria-hidden="true">
        {['00', '06', '12', '18', '24'].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
    </div>
  );
}

/**
 * CLS (Befund 8): reserviert exakt die Höhe von {@link TagesKurveSvg} —
 * dieselben Klassen `vp-ku-kurve`/`vp-ku-achse` (inklusive ihrer
 * 720-px-Regel), nur mit einem Schimmer statt der SVG und echten Werten.
 */
function TagesKurvePlatzhalter() {
  return (
    <div className="vp-ku-kurve-rahmen" aria-hidden="true">
      <div className="vp-ku-kurve vp-skeleton" />
      <div className="vp-ku-achse">
        {['00', '06', '12', '18', '24'].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
    </div>
  );
}

function Kurve({ kurve, jetztX, max }: { kurve: TagesKurve; jetztX: number; max: number }) {
  return (
    <svg
      className="vp-ku-kurve"
      viewBox={`0 0 ${B} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Erzeugung und Verbrauch ${kurve.fehlt.length ? 'der gemessenen' : 'aller'} Anlagen heute bis jetzt`}
    >
      <rect className="offen" x={jetztX} y={0} width={Math.max(0, B - jetztX)} height={UNTEN} />
      <line className="achse" x1={0} x2={B} y1={UNTEN} y2={UNTEN} />
      <path className="pv-a" d={flaeche(kurve.pv, max, kurve.jetzt)} />
      <path className="pv-l" d={pfad(kurve.pv, max, kurve.jetzt)} />
      <path className="ld-l" d={pfad(kurve.load, max, kurve.jetzt)} />
      <line className="jetzt" x1={jetztX} x2={jetztX} y1={0} y2={UNTEN} />
    </svg>
  );
}

function JetztBlockView({ jetzt }: { jetzt: JetztBlock }) {
  const farbe: Record<string, string> = {
    pv: 'var(--vp-c-chart-pv)',
    load: 'var(--vp-c-chart-load)',
    batt: 'var(--vp-c-chart-batt)',
    grid: 'var(--vp-c-chart-grid)',
  };
  return (
    <section className="vp-vr-card vp-ku-jetzt" aria-label="Jetzt">
      <div className="vp-ku-blockkopf">
        <h2>Jetzt</h2>
        {jetzt.stand && <span>{jetzt.stand}</span>}
      </div>
      <dl className={`vp-ku-jetzt-g n${jetzt.werte.length}`}>
        {jetzt.werte.map((w) => (
          <div key={w.id}>
            <dt>
              <span className="vp-vr-key" style={{ background: farbe[w.rolle] }} aria-hidden="true" />
              {w.name}
            </dt>
            <dd>{w.wert}</dd>
            <dd className="u">{w.unter}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Spark({
  kurve,
  jetzt,
  reihe = 'pv',
}: {
  kurve: readonly (number | null)[];
  jetzt: number;
  reihe?: 'pv' | 'ex';
}) {
  const max = Math.max(0, ...kurve.map((v) => v ?? 0));
  // Eine gemessene Einspeisung von null (Flaute) ist eine Linie am Boden, keine leere Fläche.
  if (max <= 0 && reihe === 'pv') return <span className="vp-ku-spark leer" aria-hidden="true" />;
  const oben = max > 0 ? max * 1.1 : 1;
  return (
    <svg className="vp-ku-spark" viewBox="0 0 96 28" preserveAspectRatio="none" aria-hidden="true">
      <line className="achse" x1={0} x2={96} y1={27} y2={27} />
      <path className={`${reihe}-a`} d={flaeche(kurve, oben, jetzt, 27, 96)} />
      <path className={`${reihe}-l`} d={pfad(kurve, oben, jetzt, 27, 96)} />
    </svg>
  );
}

function AnlagenBlock({ anlagen, hrefFor }: { anlagen: readonly AnlagenKarte[]; hrefFor: (id: string) => string }) {
  const [reihenfolge, setReihenfolge] = useState<Reihenfolge>('standard');
  const hinweise = useStringHinweise();
  const stand = useErwartungsSortierung(
    anlagen.map((a) => a.id),
    reihenfolge,
  );
  const quoten = stand.art === 'bereit' ? stand.quoten : null;
  const sortiert = quoten ? nachSchlechtesterQuote(anlagen, quoten) : anlagen;
  const quoteVon = (id: string) => quoteText(quoten?.find((q) => q.siteId === id)?.quote);
  return (
    <section className="vp-vr-card vp-ku-anlagen" aria-label="Ihre Anlagen">
      <div className="vp-ku-blockkopf">
        <h2>Ihre Anlagen</h2>
        <span>heute</span>
      </div>
      {anlagen.length > 1 && <ErwartungsSortierung wert={reihenfolge} onWert={setReihenfolge} stand={stand} />}
      <ul className="vp-ku-liste">
        {sortiert.map((a) => (
          <li key={a.id}>
            <a className="vp-ku-anlage" href={hrefFor(a.id)}>
              <span className="vp-ku-anlage-kopf">
                <span className={`vp-ku-punkt is-${a.ton}`} aria-hidden="true" />
                <span className="vp-ku-anlage-name">{a.name}</span>
                <Icon name="chevron-right" size={16} />
              </span>
              <span className={`vp-ku-satz${a.ton !== 'ok' ? ' warn' : ''}`}>{a.satz}</span>
              <span className="vp-ku-anlage-fuss">
                <dl>
                  {[...a.zahlen, ...(quoten ? [{ name: 'Erwartung', wert: quoteVon(a.id) ?? '—' }] : [])].map((z) => (
                    <div key={z.name}>
                      <dt>{z.name}</dt>
                      <dd>{z.wert}</dd>
                    </div>
                  ))}
                </dl>
                {a.kurve && a.einspeisung == null && <Spark kurve={a.kurve} jetzt={a.jetzt} />}
                {a.kurve && a.einspeisung != null && (
                  <span className="vp-ku-einspeisung">
                    <span>
                      <i aria-hidden="true" />
                      Einspeisung <b>{a.einspeisung}</b>
                    </span>
                    <Spark kurve={a.kurve} jetzt={a.jetzt} reihe="ex" />
                  </span>
                )}
              </span>
            </a>
            {hinweise
              .filter((h) => h.siteId === a.id)
              .map((h) => (
                <StringHinweisLink key={`${h.boxRef}-${h.geraetId}-${h.eingang}`} h={h} />
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
