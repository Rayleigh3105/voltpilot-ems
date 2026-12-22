import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { consumersApi } from '../consumers/consumersApi';
import { LIST_POLL_MS } from '../pollCadence';
import { useFreshnessPoll } from '../useFreshnessPoll';
import {
  ablesung, achse, beginnHinweis, berlinTag, ereignisse, fensterTitel, jetztMinute, kalender, kannVor, kannZurueck,
  kopfZahlen, legende, QUELLE_FARBE, QUELLE_NAME, spuren, tagNach, vorAufzeichnungMinute, dauerSpur,
  type Ablesung, type KalenderZeile, type Quelle, type Spur, type StufenVerlauf, type VerlaufAnsicht, type VerlaufTag,
} from '../heizstabVerlauf';
import './HeizstabVerlauf.css';

/** Der Umschalter „Tag | 7 Tage" - steht im Kopf der Karte (Titel des Bausteins), darum getrennt vom Rumpf. */
export function VerlaufUmschalter({ ansicht, onAnsicht }: {
  ansicht: VerlaufAnsicht;
  onAnsicht: (a: VerlaufAnsicht) => void;
}) {
  return (
    <div className="vp-seg vp-vl-seg" role="group" aria-label="Zeitraum">
      {([[1, 'Tag'], [7, '7 Tage']] as const).map(([tage, text]) => (
        <button
          key={tage}
          type="button"
          className={ansicht.tage === tage ? 'active' : undefined}
          aria-pressed={ansicht.tage === tage}
          onClick={() => onAnsicht({ ...ansicht, tage })}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Ein Pixel-Maß, ab dem ein Tipp daneben noch den nächsten Lauf trifft. */
const TREFFER_PX = 14;

interface Lesen {
  phase: number;
  a: Ablesung;
  minute: number;
  /** Aus Fingertipp oder Tastatur: bleibt stehen, bis woanders getippt wird; ein Zeiger zeigt nur, solange er darauf steht. */
  fest: boolean;
  /** Ort der Ablesung im Feld in Pixeln (Mitte, Oberkante). */
  ankerX: number;
  ankerY: number;
  feldBreite: number;
}

/**
 * Die Karte „Verlauf" eines Heizstabs (Variante B „Phasenspuren"): eine Spur je Phase, die Farbe nennt den Grund, die
 * Ablesung nennt Ein- und Aus-Grund; sieben Tage als Heizkalender. Lädt die Route und rendert - die Ableitung ist die
 * reine `heizstabVerlauf.ts`.
 */
export function HeizstabVerlauf({ siteId, entityId, ansicht, onAnsicht, jetzt }: {
  siteId: string;
  entityId: string;
  ansicht: VerlaufAnsicht;
  onAnsicht: (a: VerlaufAnsicht) => void;
  jetzt: Date;
}) {
  const heute = berlinTag(jetzt);
  const letzter = ansicht.tag ?? heute;
  const [antwort, setAntwort] = useState<{ schluessel: string; daten: StufenVerlauf } | null>(null);
  const [fehler, setFehler] = useState(false);
  const schluessel = `${siteId}|${entityId}|${letzter}|${ansicht.tage}`;
  const aktuell = useRef(schluessel);
  aktuell.current = schluessel;

  const laden = useCallback(() => {
    const frage = schluessel;
    consumersApi.verlauf(siteId, entityId, ansicht.tag, ansicht.tage).then(
      (daten) => {
        if (aktuell.current !== frage) return;
        setAntwort({ schluessel: frage, daten });
        setFehler(false);
      },
      () => {
        if (aktuell.current === frage) setFehler(true);
      },
    );
  }, [schluessel, siteId, entityId, ansicht.tag, ansicht.tage]);

  useEffect(() => {
    setFehler(false);
    laden();
  }, [laden]);
  // Nur ein Fenster mit dem heutigen Tag ändert sich noch.
  useFreshnessPoll(() => { if (letzter === heute) laden(); }, LIST_POLL_MS);

  const daten = antwort?.schluessel === schluessel ? antwort.daten : null;
  // Beim Blättern bleibt das alte Fenster stehen, bis das neue da ist - die Karte springt nicht.
  const gezeigt = daten ?? antwort?.daten ?? null;
  const veraltet = gezeigt != null && daten == null;

  const schritt = (richtung: -1 | 1) => onAnsicht({
    ...ansicht, tag: tagNach(letzter, ansicht.tage, richtung, heute) === heute ? null : tagNach(letzter, ansicht.tage, richtung, heute),
  });
  const einheit = ansicht.tage === 1 ? 'Tag' : '7 Tage';

  return (
    <div className="vp-vl" data-testid="heizstab-verlauf" aria-busy={veraltet || undefined}>
      <div className="vp-vl-zeit">
        <h3 className="vp-vl-fenster" data-testid="verlauf-fenster">{fensterTitel(letzter, ansicht.tage, heute)}</h3>
        <span className="vp-vl-pfeile">
          <button
            type="button"
            className="vp-vl-pfeil"
            aria-label={`${einheit === 'Tag' ? 'Einen Tag' : '7 Tage'} zurück`}
            disabled={!kannZurueck(letzter, ansicht.tage, heute)}
            onClick={() => schritt(-1)}
          >
            <Icon name="chevron-left" size={18} />
          </button>
          <button
            type="button"
            className="vp-vl-pfeil"
            aria-label={`${einheit === 'Tag' ? 'Einen Tag' : '7 Tage'} vor`}
            disabled={!kannVor(letzter, heute)}
            onClick={() => schritt(1)}
          >
            <Icon name="chevron-right" size={18} />
          </button>
        </span>
      </div>
      {!gezeigt && !fehler && <div className="vp-vl-platz" aria-hidden="true" data-testid="verlauf-laedt" />}
      {fehler && (
        <p className="vp-note vp-vl-fehler" role="alert" data-testid="verlauf-fehler">
          Der Verlauf lässt sich gerade nicht laden.{' '}
          <Button variant="ghost" size="sm" onClick={laden}>Erneut versuchen</Button>
        </p>
      )}
      {gezeigt && <Rumpf daten={gezeigt} ansicht={ansicht} onAnsicht={onAnsicht} jetzt={jetzt} heute={heute} />}
    </div>
  );
}

function Rumpf({ daten, ansicht, onAnsicht, jetzt, heute }: {
  daten: StufenVerlauf;
  ansicht: VerlaufAnsicht;
  onAnsicht: (a: VerlaufAnsicht) => void;
  jetzt: Date;
  heute: string;
}) {
  const summen = ansicht.tage === 1 ? daten.tage[daten.tage.length - 1]?.summen ?? daten.summen : daten.summen;
  const kopf = kopfZahlen(summen);
  const hinweis = beginnHinweis(daten);
  const leg = legende(daten);
  const tag = daten.tage[daten.tage.length - 1];
  return (
    <>
      <p className="vp-vl-kopfzahl" data-testid="verlauf-kopfzahl">
        <strong>{kopf.dauer}</strong>{kopf.heizte && <span> geheizt</span>}
      </p>
      {kopf.energie && <p className="vp-vl-satz" data-testid="verlauf-satz">{kopf.energie}</p>}
      {ansicht.tage === 1 && tag
        ? <Tagesspuren tag={tag} daten={daten} jetzt={jetzt} />
        : <Heizkalender zeilen={kalender(daten, heute)} onOeffnen={(t) => onAnsicht({ ...ansicht, tage: 1, tag: t === heute ? null : t })} />}
      {(leg.quellen.length > 0 || leg.keineDaten) && (
        <ul className="vp-vl-legende" aria-label="Legende">
          {leg.quellen.map((q) => (
            <li key={q}><i className="vp-vl-punkt" style={{ background: QUELLE_FARBE[q] }} aria-hidden="true" />{QUELLE_NAME[q]}</li>
          ))}
          {leg.keineDaten && <li><i className="vp-vl-punkt is-keine-daten" aria-hidden="true" />Keine Daten</li>}
        </ul>
      )}
      {hinweis && <p className="vp-note vp-vl-hinweis" data-testid="verlauf-beginn">{hinweis}</p>}
      {ansicht.tage === 1 && tag && <Ereignisse tag={tag} phasen={daten.phasenAnzahl} vor={vorAufzeichnungMinute(tag, daten.aufzeichnungSeit)} />}
    </>
  );
}

function Tagesspuren({ tag, daten, jetzt }: { tag: VerlaufTag; daten: StufenVerlauf; jetzt: Date }) {
  const sp = useMemo(() => spuren(tag, daten.phasenAnzahl), [tag, daten.phasenAnzahl]);
  const vor = vorAufzeichnungMinute(tag, daten.aufzeichnungSeit);
  const jetztM = jetztMinute(tag, jetzt);
  const ticks = useMemo(() => achse(tag), [tag]);
  const feld = useRef<HTMLDivElement>(null);
  const [lesen, setLesen] = useState<Lesen | null>(null);

  // Ein Tipp außerhalb der Spuren und Escape schließen eine feste Ablesung.
  useEffect(() => {
    if (!lesen?.fest) return undefined;
    const aus = (e: Event) => {
      if (!(e.target as Element).closest?.('.vp-vl-spur')) setLesen(null);
    };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setLesen(null); };
    document.addEventListener('pointerdown', aus);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', aus);
      document.removeEventListener('keydown', esc);
    };
  }, [lesen?.fest]);

  const zeige = (spur: Spur, lane: HTMLElement, minute: number, fest: boolean) => {
    const breite = lane.getBoundingClientRect().width || 1;
    const toleranz = (TREFFER_PX / breite) * tag.minuten;
    const a = ablesung(tag, spur, minute, { toleranz, vorAufzeichnung: vor, phasenKw: daten.phasenKw, bisMinute: jetztM });
    if (!a) { setLesen(null); return; }
    const f = feld.current?.getBoundingClientRect();
    const l = lane.getBoundingClientRect();
    if (!f) return;
    const mitte = (a.vonMinute + a.bisMinute) / 2 / tag.minuten;
    setLesen({
      phase: spur.phase, a, minute, fest,
      ankerX: l.left - f.left + Math.min(Math.max(mitte, 0), 1) * l.width,
      ankerY: l.bottom - f.top + 6,
      feldBreite: f.width,
    });
  };

  const minuteAn = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(Math.max(((e.clientX - r.left) / r.width) * tag.minuten, 0), tag.minuten - 0.001);
  };

  const taste = (spur: Spur, e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const von = lesen?.phase === spur.phase ? lesen.minute : e.key === 'ArrowRight' ? -1 : tag.minuten;
    const stellen = [...spur.laeufe.map((l) => l.vonMinute), ...tag.luecken.map((l) => l.vonMinute)].sort((a, b) => a - b);
    const ziel = e.key === 'ArrowRight'
      ? stellen.find((s) => s > von + 0.5)
      : [...stellen].reverse().find((s) => s < von - 0.5);
    if (ziel != null) zeige(spur, e.currentTarget, ziel + 0.01, true);
  };

  const a = lesen?.a ?? null;

  return (
    <div className="vp-vl-feld" ref={feld} data-testid="verlauf-spuren">
      {jetztM != null && <span className="vp-vl-jetzt-text" style={{ left: `calc(var(--vl-label) + (100% - var(--vl-label) - var(--vl-dauer)) * ${jetztM / tag.minuten})` }}>jetzt</span>}
      {sp.map((spur) => (
        <div className="vp-vl-reihe" key={spur.phase}>
          <span className="vp-vl-phase">L{spur.phase}</span>
          <div
            className="vp-vl-spur"
            tabIndex={0}
            role="group"
            aria-label={`L${spur.phase}: ${spur.sekunden > 0 ? `${dauerSpur(spur.sekunden)} geheizt` : 'nicht geheizt'}. Mit den Pfeiltasten durch die Läufe`}
            data-testid={`verlauf-spur-l${spur.phase}`}
            onPointerMove={(e) => { if (e.pointerType === 'mouse' && !lesen?.fest) zeige(spur, e.currentTarget, minuteAn(e), false); }}
            onPointerDown={(e) => { if (e.pointerType !== 'mouse') zeige(spur, e.currentTarget, minuteAn(e), true); }}
            onClick={(e) => {
              if (e.detail === 0) return;
              const r = e.currentTarget.getBoundingClientRect();
              const m = ((e.clientX - r.left) / r.width) * tag.minuten;
              zeige(spur, e.currentTarget, m, true);
            }}
            onPointerLeave={(e) => { if (e.pointerType === 'mouse' && !lesen?.fest) setLesen(null); }}
            onKeyDown={(e) => taste(spur, e)}
          >
            {vor > 0 && <span className="vp-vl-luecke" style={{ left: 0, width: `${(vor / tag.minuten) * 100}%` }} />}
            {tag.luecken.map((l) => (
              <span key={l.von} className="vp-vl-luecke" style={{ left: `${(l.vonMinute / tag.minuten) * 100}%`, width: `${((l.bisMinute - l.vonMinute) / tag.minuten) * 100}%` }} />
            ))}
            {spur.laeufe.map((l) => (
              <span
                key={l.von}
                className={`vp-vl-lauf${a && lesen?.phase === spur.phase && a.art === 'ein' && a.vonMinute === l.vonMinute ? ' is-gewaehlt' : ''}`}
                data-quelle={l.quelle}
                style={{ left: `${(l.vonMinute / tag.minuten) * 100}%`, width: `${((l.bisMinute - l.vonMinute) / tag.minuten) * 100}%`, background: QUELLE_FARBE[l.quelle] }}
              />
            ))}
            {jetztM != null && <span className="vp-vl-zukunft" style={{ left: `${(jetztM / tag.minuten) * 100}%` }} />}
            {jetztM != null && <span className="vp-vl-jetzt" style={{ left: `${(jetztM / tag.minuten) * 100}%` }} />}
          </div>
          <span className="vp-vl-dauer">{dauerSpur(spur.sekunden)}</span>
        </div>
      ))}
      <div className="vp-vl-achse" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t.stunde} className={t.stunde === 0 ? 'is-anfang' : t.stunde === 24 ? 'is-ende' : undefined} style={{ left: `${(t.minute / tag.minuten) * 100}%` }}>
            {String(t.stunde).padStart(2, '0')}
          </span>
        ))}
      </div>
      {lesen && a && (
        <div
          className="vp-vl-lesen"
          role="status"
          data-testid="verlauf-ablesung"
          style={{ left: lesen.ankerX, top: lesen.ankerY, transform: `translateX(-${(lesen.ankerX / lesen.feldBreite) * 100}%)` }}
        >
          <strong>{a.titel}</strong>
          {a.zeilen.map((z) => <span key={z.text} className={`is-${z.art}`}>{z.text}</span>)}
        </div>
      )}
    </div>
  );
}

function Heizkalender({ zeilen, onOeffnen }: { zeilen: KalenderZeile[]; onOeffnen: (tag: string) => void }) {
  const ticks = [0, 6, 12, 18, 24];
  return (
    <div className="vp-vl-kalender" data-testid="verlauf-kalender">
      {zeilen.map((z) => (
        <button
          key={z.tag}
          type="button"
          className={`vp-vl-tag${z.heute ? ' is-heute' : ''}${z.aufgezeichnet ? '' : ' is-ohne'}`}
          aria-label={`${z.satz}. Tag öffnen`}
          data-testid={`verlauf-tag-${z.tag}`}
          onClick={() => onOeffnen(z.tag)}
        >
          <span className="vp-vl-tag-name">{z.beschriftung}</span>
          <span className="vp-vl-spur is-kalender" aria-hidden="true">
            {z.luecken.map((l) => (
              <span key={l.vonMinute} className="vp-vl-luecke" style={{ left: `${(l.vonMinute / z.minuten) * 100}%`, width: `${((l.bisMinute - l.vonMinute) / z.minuten) * 100}%` }} />
            ))}
            {z.stuecke.map((s) => (
              <span key={`${s.vonMinute}-${s.quelle}`} className="vp-vl-lauf" data-quelle={s.quelle} style={{ left: `${(s.vonMinute / z.minuten) * 100}%`, width: `${((s.bisMinute - s.vonMinute) / z.minuten) * 100}%`, background: QUELLE_FARBE[s.quelle as Quelle] }} />
            ))}
          </span>
          <span className="vp-vl-dauer">{z.dauer}</span>
        </button>
      ))}
      <div className="vp-vl-achse is-kalender" aria-hidden="true">
        {ticks.map((h) => (
          <span key={h} className={h === 0 ? 'is-anfang' : h === 24 ? 'is-ende' : undefined} style={{ left: `${(h / 24) * 100}%` }}>{String(h).padStart(2, '0')}</span>
        ))}
      </div>
    </div>
  );
}

const EREIGNIS_ICON = { hand: 'hand', smart: 'sun', offline: 'wifi-off', einstellung: 'settings', hinweis: 'alert-triangle' } as const;

function Ereignisse({ tag, phasen, vor }: { tag: VerlaufTag; phasen: number; vor: number }) {
  const zeilen = ereignisse(tag, phasen, vor);
  if (zeilen.length === 0) return null;
  return (
    <ul className="vp-vl-ereignisse" aria-label="Ereignisse des Tages" data-testid="verlauf-ereignisse">
      {zeilen.map((z) => (
        <li key={`${z.minute}-${z.text}`} className={`is-${z.art}`}>
          <time>{z.uhr}</time>
          <Icon name={EREIGNIS_ICON[z.art]} size={16} />
          <span>{z.text}</span>
        </li>
      ))}
    </ul>
  );
}
