import { useState, type ReactNode } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import type { AnlageEnergie, AnlageKurve, EnergieStat } from '../anlageEnergie';
import { UEMS_ENERGIEBILANZ } from '../glossar';
import { useStaffel } from '../staffel';
import { nachSchlechtesterQuote, quoteText } from '../wrVergleich';
import { useErwartungsSortierung, type Reihenfolge } from '../useErwartungsSortierung';
import { ErwartungsSortierung } from './ErwartungsSortierung';
import { flaeche, pfad } from './portfolio/kurveGeometrie';
import { Recht } from './Recht';
import './AnlagenEnergie.css';

/**
 * DIE ANLAGEN-ENERGIE-KARTEN der UEMS-Übersicht („Anlagen nach Standort",
 * Konzept `data/vp-portfolio-konzept2-p2` Runde 4). Je Anlage eine Karte mit
 * ihren wichtigsten ENERGIEDATEN in den Rollen-Farben des Flusses (Verbrauch,
 * Erzeugung, Netz, Speicher) statt einer Kennzahl — die Kennzahl liegt eine
 * Ebene tiefer (Anlage · Auswerten).
 *
 * **Render-only.** Welche Energiedaten je Anlagentyp stehen und wie sie ehrlich
 * lauten, entscheidet das reine {@link AnlageEnergie}-Modell (`anlageEnergie.ts`);
 * diese Komponente rendert es nur. Die ganze Karte ist der Absprung auf die
 * Anlage; am Telefon stapeln die Karten, am Rechner stehen die Energiedaten in
 * einer Reihe — kein Querscrollen, keine breite Tabelle.
 */
export interface AnlagenEnergieGruppe {
  key: string;
  kopf: ReactNode;
  karten: AnlageEnergie[];
  /** Der Satz, wenn die Gruppe keine Anlage hat; null = sie hat welche. */
  leer: string | null;
}

export interface AnlagenEnergieProps {
  /** Nach Standorten gruppiert (Unternehmensebene); je Gruppe ein Kopf. */
  gruppen?: AnlagenEnergieGruppe[] | null;
  /** Ungruppiert (Standortebene). */
  karten?: AnlageEnergie[];
  onOeffnen: (siteId: string) => void;
  /** AP-13 IP-8: Anlagen mit Hauptzähler in der Stellung tragen den Weg „Energiebilanz". */
  energiebilanz?: ReadonlySet<string> | null;
  onEnergiebilanz?: (siteId: string) => void;
  /** Geführter Einstieg in den bestehenden Zuordnungsdialog (U7a, #1407 P2). */
  onZuordnungKorrigieren?: (siteId: string) => void;
}

function Stat({ s }: { s: EnergieStat }) {
  return (
    <div className="vp-ae-stat">
      <span className="vp-ae-stat-l">
        <i className={`vp-ae-key is-${s.rolle}`} aria-hidden="true" />
        {s.label} · {s.zeit}
      </span>
      <span className={`vp-ae-stat-v${s.dim ? ' is-dim' : ''}${s.leer ? ' is-leer' : ''}`}>
        {s.wert}
        {s.einheit && <small> {s.einheit}</small>}
      </span>
    </div>
  );
}

/**
 * Die kleine Tages-Verlaufskurve der Anlage in Rollen-Farben: PV-Fläche + -Linie
 * (orange, nur mit PV-Rolle) und Verbrauch (violett); an einem Erzeuger mit nur
 * einem Netz-Zähler die Einspeisung in der Netzfarbe. Rendert mit der GEMEINSAMEN
 * Kurvengeometrie ({@link flaeche}/{@link pfad}).
 *
 * Sie zieht den GEMESSENEN Bereich (erste bis letzte Viertelstunde mit Wert, bis
 * „jetzt") auf die ganze Breite — kein kleiner Hügel in leerer Fläche (Review 7).
 * PV folgt der Rolle, nicht der (womöglich simulierten) Telemetrie (Review 8):
 * eine reine Messanlage zeigt nur den Verbrauch, auch wenn PV-Werte ankommen.
 */
function Spark({ kurve, zeigtPv }: { kurve: AnlageKurve; zeigtPv: boolean }) {
  const bis = Math.min(kurve.jetzt, 95);
  let von = -1;
  let letzte = -1;
  for (let i = 0; i <= bis; i++) {
    if (kurve.load[i] != null || (zeigtPv && kurve.pv[i] != null) || kurve.einspeisung?.reihe[i] != null) {
      if (von < 0) von = i;
      letzte = i;
    }
  }
  if (von < 0) return null;
  const pv = kurve.pv.slice(von, letzte + 1);
  const load = kurve.load.slice(von, letzte + 1);
  const ex = kurve.einspeisung?.reihe.slice(von, letzte + 1) ?? null;
  const n = letzte - von + 1;
  const werte = [...(zeigtPv ? pv : []), ...load, ...(ex ?? [])].filter((v): v is number => v != null);
  // Eine gemessene Einspeisung von null (Flaute) ist eine Linie am Boden, keine leere Fläche.
  const max = Math.max(0, ...werte) * 1.1 || (ex ? 1 : 0);
  if (max <= 0) return null;
  const W = 300;
  const H = 40;
  const boden = H - 1;
  return (
    <svg
      className="vp-ae-spark"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="Tagesverlauf bis jetzt"
    >
      <line className="achse" x1={0} x2={W} y1={boden} y2={boden} />
      {zeigtPv && <path className="pv-a" d={flaeche(pv, max, n - 1, boden, W, n)} />}
      {zeigtPv && <path className="pv-l" d={pfad(pv, max, n - 1, boden, W, n)} />}
      {ex && <path className="ex-a" d={flaeche(ex, max, n - 1, boden, W, n)} />}
      {ex && <path className="ex-l" d={pfad(ex, max, n - 1, boden, W, n)} />}
      <path className="ld-l" d={pfad(load, max, n - 1, boden, W, n)} />
    </svg>
  );
}

function Karte({
  k,
  erwartung,
  onOeffnen,
  energiebilanz,
  onEnergiebilanz,
  onZuordnungKorrigieren,
}: {
  k: AnlageEnergie;
  /** „93 %" nach dem Sortieren nach Erwartung; `null` = kein Urteil, `undefined` = nicht sortiert. */
  erwartung?: string | null;
  onOeffnen: (siteId: string) => void;
  energiebilanz?: ReadonlySet<string> | null;
  onEnergiebilanz?: (siteId: string) => void;
  onZuordnungKorrigieren?: (siteId: string) => void;
}) {
  const weg = onEnergiebilanz && energiebilanz?.has(k.id);
  return (
    <article className="vp-ae" onClick={() => onOeffnen(k.id)}>
      <div className="vp-ae-kopf">
        <button
          type="button"
          className="vp-ae-open"
          aria-label={`Anlage ${k.name} öffnen`}
          onClick={(e) => {
            e.stopPropagation();
            onOeffnen(k.id);
          }}
        >
          <span className={`vp-ae-dot is-${k.zustand.ton}`} aria-hidden="true" />
          <span className="vp-ae-name">{k.name}</span>
        </button>
        <span className="vp-ae-chev" aria-hidden="true">
          <Icon name="chevron-right" size={16} />
        </span>
        <span className="vp-ae-chips">
          {k.nichtZugeordnet && <span className="vp-ae-unzugeordnet">noch nicht zugeordnet</span>}
          {erwartung !== undefined && (
            <span className="vp-ae-typ" title="gemessen gegen erwartet, letzte Sonnentage">
              Erwartung {erwartung ?? '—'}
            </span>
          )}
          <span className="vp-ae-typ">{k.typ}</span>
        </span>
      </div>
      {/* Statuszeile nur bei Abweichung SICHTBAR — im Normalfall genügt der Punkt
          (Status-Variante A). Für Screenreader bleibt der Zustand immer lesbar. */}
      <p className={`vp-ae-satz is-${k.zustand.ton}${k.zustand.ton === 'ok' ? ' vp-sr-only' : ''}`}>
        {k.zustand.wort}
        {k.zustand.alter ? ` · ${k.zustand.alter}` : ''}
      </p>
      {k.speicherOhneGeraet && (
        <span className="vp-ae-warn">
          <Icon name="alert-triangle" size={12} />
          Speicher ohne Gerät
        </span>
      )}
      <div className={`vp-ae-body${k.kurve ? ' has-spark' : ''}`}>
        <div className="vp-ae-stats" data-count={k.stats.length}>
          {k.stats.map((s) => (
            <Stat key={s.label} s={s} />
          ))}
        </div>
        {k.kurve && <Spark kurve={k.kurve} zeigtPv={k.stats.some((s) => s.rolle === 'pv')} />}
      </div>
      {(weg || onZuordnungKorrigieren) && (
        <div className="vp-ae-fuss">
          {weg && (
            <button
              type="button"
              className="vp-ae-weg"
              onClick={(e) => {
                e.stopPropagation();
                onEnergiebilanz?.(k.id);
              }}
            >
              {UEMS_ENERGIEBILANZ}
            </button>
          )}
          {onZuordnungKorrigieren && (
            <Recht aktion="anlage.zuordnen">
              <button
                type="button"
                className="vp-ae-weg"
                onClick={(e) => {
                  e.stopPropagation();
                  onZuordnungKorrigieren(k.id);
                }}
              >
                Zuordnung korrigieren
              </button>
            </Recht>
          )}
        </div>
      )}
    </article>
  );
}

export function AnlagenEnergie({
  gruppen,
  karten,
  onOeffnen,
  energiebilanz,
  onEnergiebilanz,
  onZuordnungKorrigieren,
}: AnlagenEnergieProps) {
  const staffel = useStaffel('portfolio-anlagen');
  const liste = staffel ? `vp-ae-liste ${staffel}` : 'vp-ae-liste';
  const [reihenfolge, setReihenfolge] = useState<Reihenfolge>('standard');
  const alle = gruppen ? gruppen.flatMap((g) => g.karten) : (karten ?? []);
  const stand = useErwartungsSortierung(
    alle.map((k) => k.id),
    reihenfolge,
  );
  const quoten = stand.art === 'bereit' ? stand.quoten : null;
  const quote = (id: string) => quoten?.find((q) => q.siteId === id)?.quote ?? null;
  const sortiert = (l: AnlageEnergie[]) => (quoten ? nachSchlechtesterQuote(l, quoten) : l);
  // Standorte nach ihrer schlechtesten Anlage; Standorte ohne Quote bleiben am Ende in ihrer Reihenfolge.
  const gruppenSortiert = gruppen
    ? quoten
      ? (() => {
          const schlechteste = (g: AnlagenEnergieGruppe) => {
            const q = g.karten.map((k) => quote(k.id)).filter((x): x is number => x != null);
            return q.length ? Math.min(...q) : null;
          };
          const mit = gruppen.filter((g) => schlechteste(g) != null);
          const ohne = gruppen.filter((g) => schlechteste(g) == null);
          mit.sort((a, b) => (schlechteste(a) as number) - (schlechteste(b) as number));
          return [...mit, ...ohne];
        })()
      : gruppen
    : null;
  const schalter =
    alle.length > 1 ? <ErwartungsSortierung wert={reihenfolge} onWert={setReihenfolge} stand={stand} /> : null;
  const eine = (k: AnlageEnergie) => (
    <Karte
      key={k.id}
      k={k}
      erwartung={quoten ? quoteText(quote(k.id)) : undefined}
      onOeffnen={onOeffnen}
      energiebilanz={energiebilanz}
      onEnergiebilanz={onEnergiebilanz}
      onZuordnungKorrigieren={onZuordnungKorrigieren}
    />
  );
  if (gruppen) {
    return (
      <div className="vp-ae-gruppen">
        {schalter}
        {(gruppenSortiert ?? gruppen).map((g) => (
          <section key={g.key} className="vp-ae-gruppe" data-testid="anlagen-gruppe">
            {g.kopf}
            {g.karten.length === 0 && g.leer ? (
              <p className="vp-ae-leer">{g.leer}</p>
            ) : (
              <div className={liste}>{sortiert(g.karten).map(eine)}</div>
            )}
          </section>
        ))}
      </div>
    );
  }
  if (!karten || karten.length === 0) return null;
  return (
    <>
      {schalter}
      <div className={liste}>{sortiert(karten).map(eine)}</div>
    </>
  );
}
