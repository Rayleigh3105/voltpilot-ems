/**
 * Steuerung › Geräte an einer Anlage mit Anlagensteuerung - in beiden Ansichten, auch wenn „Steuern & Optimieren“
 * läuft (UEMS EZ-10, EW-3 A): wer die
 * Anlage steuert - Netzbetreiber und Direktvermarkter, VoltPilot liest nur - und je Einheit Soll, Ist, ob sie
 * folgt und ob sie für den Direktvermarkter bereit ist. Kein neuer Reiter; ohne Anlagensteuerung (oder an einem
 * älteren Backend) rendert die Karte nichts. Die Ableitungen stehen in `anlagensteuerung.ts`. Seit GE-3 führt der
 * Name jeder Einheit auf ihre eigene Seite (`einheitSeite.ts`). Seit PFC200 Stufe 4 trägt die Karte die Stellplätze
 * des Koppelbilds (`KoppelStellplaetze.tsx`), darüber - nur wenn der Direktvermarkter über die VoltPilot-Box kommt
 * (`d_kanal` 3) - den Block „Vorrang an dieser Anlage“ (`VorrangAnDieserAnlage.tsx`, Konzept Engelhardt §5.4).
 *
 * Bietet die Steuerung eine Leistungsgrenze an und kann die Box sie annehmen, führt „Leistung begrenzen“ die Karte
 * (Entscheid vom 14.12.2026, `leistungBegrenzen.ts`): was gilt, der Motor mit Balken, der Knopf. Wer sonst steuert,
 * der Vorrang und die Freigaben liegen dann hinter „Technik“. Ohne Angebot oder mit älterer Box bleibt sie wie zuvor.
 */
import { lazy, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import type { Anlagensteuerung, AnlagensteuerungWerte, NetzVermarktung } from '../api';
import {
  datenstandZeile,
  einheitZeilen,
  folgtSatz,
  PUNKT,
  steuernDuerfen,
  steuerSatz,
  werteJe,
  type EinheitZeile,
} from '../anlagensteuerung';
import { Betriebsgrenzen } from '../components/Betriebsgrenzen';
import { KoppelStellplaetzeAnzeige } from '../components/KoppelStellplaetze';
import { LazyBoundary } from '../components/Lazy';
import { GrenzeBalken, GrenzeMarke, GrenzePille, LeistungBegrenzen } from '../components/LeistungBegrenzen';
import { VorrangAnDieserAnlage } from '../components/VorrangAnDieserAnlage';
import { einheitHref } from '../erzeugungseinheit';
import { grenzeBild, messung, steigt, subjekt, type GrenzeBild, type Lesung } from '../leistungBegrenzen';
import { useAnlagensteuerung, useKoppelbild } from '../useAnlagensteuerung';
import { useBoxRef } from '../useBoxRef';
import { useLeistungsgrenze } from '../useLeistungsgrenze';
import { Ic } from './Ic';

const SchaltTest = lazy(() => import('../components/KoppelStellplatzDialog').then((m) => ({ default: m.KoppelStellplatzDialog })));

export function AnlagensteuerungKarten({ siteId, now }: { siteId: string; now?: Date }) {
  const stand = useAnlagensteuerung(siteId);
  return (
    <AnlagensteuerungListe siteId={siteId} steuerungen={stand.liste?.steuerungen ?? []} werte={stand.werte} nv={stand.netzVermarktung} now={now} />
  );
}

/** Die Karten zu schon geladenen Steuerungen (die Vollansicht fragt vorher selbst, ob es eine gibt). */
export function AnlagensteuerungListe({ siteId, steuerungen, werte, nv, now }: {
  siteId: string;
  steuerungen: readonly Anlagensteuerung[];
  werte: Record<string, AnlagensteuerungWerte>;
  nv: NetzVermarktung | null;
  now?: Date;
}) {
  const ref = useBoxRef(siteId, steuerungen.length > 0);
  if (steuerungen.length === 0) return null;
  return (
    <>
      {steuerungen.map((s) => (
        <AnlagensteuerungKarte
          key={s.geraet_id}
          steuerung={s}
          werte={werte[s.geraet_id] ?? null}
          nv={nv}
          now={now}
          siteId={siteId}
          einheitHref={(teNr) => einheitHref(siteId, ref, s.entity_id, teNr)}
        />
      ))}
    </>
  );
}

export function AnlagensteuerungKarte({
  steuerung: s,
  werte,
  nv,
  now = new Date(),
  siteId,
  einheitHref,
}: {
  steuerung: Anlagensteuerung;
  /** `null` = noch nicht geladen. */
  werte: AnlagensteuerungWerte | null;
  nv: NetzVermarktung | null;
  now?: Date;
  /** Die Anlage; mit ihr lädt die Karte die Stellplätze des Koppelbilds (ohne sie keine). */
  siteId?: string;
  /** Die Seite einer Einheit (GE-3); fehlt sie oder gibt sie null, steht der Name ohne Weg. */
  einheitHref?: (teNr: number) => string | null;
}) {
  const je = werteJe(werte);
  const zeilen = einheitZeilen(s, werte, nv, now);
  const folgt = folgtSatz(je);
  const stand = datenstandZeile(werte, now);
  const ohneDaten = werte?.stand === 'noch_keine_daten';
  // Ohne Anlage kein Abruf (Tests, ältere Einstiege); mit einer Freigabe liest VoltPilot nicht mehr nur.
  const koppel = useKoppelbild(siteId ?? null, s.geraet_id);
  const freigegeben = koppel.bild?.stellplaetze.filter((p) => p.freigabe.status === 'freigegeben').length ?? 0;
  const { lg, neuLaden: ladeGrenze, setze: setzeGrenze } = useLeistungsgrenze(siteId ?? null, s.geraet_id);
  const technikId = useId();
  const technikRef = useRef<HTMLDivElement>(null);
  const [technik, setTechnik] = useState<'zu' | 'offen' | 'mindestlast'>('zu');
  const [test, setTest] = useState(false);
  // „Mindestlast eintragen“ führt an die Stelle, an der sie steht - samt Tastatur und Bildschirmleser.
  useEffect(() => {
    if (technik === 'mindestlast') technikRef.current?.querySelector<HTMLElement>('[data-testid="betriebsgrenzen"] input')?.focus();
  }, [technik]);

  const m = messung(je, lg?.regler?.voll_kw ?? null);
  const am = je.get(PUNKT.erzeugung)?.gemessen_am ?? null;
  const [lesung, setLesung] = useState<Lesung & { hoch: boolean }>({ am, kw: m.istKw, hoch: false });
  if (lesung.am !== am) setLesung({ am, kw: m.istKw, hoch: steigt(lesung, { am, kw: m.istKw }, lg?.regler?.voll_kw ?? m.installiertKw ?? null) });

  const einheiten = (
    <ul className="erz-liste" aria-label="Einheiten">
      {zeilen.map((z) => (
        <EinheitEintrag key={z.teNr} z={z} href={einheitHref?.(z.teNr) ?? null} />
      ))}
    </ul>
  );
  const vorrang = <VorrangAnDieserAnlage je={je} nv={nv} ebene="karte" geraetId={s.geraet_id} />;
  const darf = siteId && koppel.bild && (
    <KoppelStellplaetzeAnzeige
      bild={koppel.bild}
      geraetId={s.geraet_id}
      ebene="karte"
      einheitHref={einheitHref}
      jetzt={now}
      onChanged={(neu) => {
        if (neu) koppel.setze(neu);
        else koppel.neuLaden();
        ladeGrenze();
      }}
    />
  );

  if (siteId && lg && (lg.grenze || (lg.grund !== 'kein_angebot' && lg.grund !== 'box_kann_nicht'))) {
    const einer = zeilen.length === 1 ? zeilen[0] : null;
    const typ = s.einheiten.length === 1 ? s.einheiten[0].typ?.trim() || s.einheiten[0].typ_bild?.trim() || null : null;
    const wer = subjekt(lg.regler?.motor ?? zeilen.every((z) => z.symbol === 'flame'), zeilen.length);
    const bild = grenzeBild(lg, m, wer, werte ? stand.wert : '', now);
    const platz = koppel.bild?.stellplaetze.find((p) => p.kommando === 'limit_kw' && p.angebot?.ziel === 'erzeugung_gesamt') ?? null;
    const offen = technik !== 'zu';
    return (
      <section className="card links erz mit-grenze" id={`erz-${s.geraet_id}`} aria-labelledby={`erz-h-${s.geraet_id}`}>
        <div className="card-h">
          <h2 id={`erz-h-${s.geraet_id}`}>
            <Ic n="cpu" s={18} />
            {s.bezeichnung ?? 'Anlagensteuerung'}
          </h2>
          <GrenzeMarke marke={bild.marke} />
        </div>
        <LeistungBegrenzen
          siteId={siteId}
          geraetId={s.geraet_id}
          einheit={einer?.name ?? s.bezeichnung ?? 'Anlagensteuerung'}
          lg={lg}
          messung={m}
          subjekt={wer}
          bild={bild}
          now={now}
          setze={setzeGrenze}
          neuLaden={ladeGrenze}
          onTest={platz ? () => setTest(true) : undefined}
          onMindestlast={() => setTechnik('mindestlast')}
        >
          {einer ? (
            <ul className="erz-liste" aria-label="Einheiten">
              <EinheitEintrag
                // Die Nummer im Bild sagt an der einzigen Einheit nichts; „aus“ heißt am Motor „steht“.
                z={{ ...einer, unter: typ ?? einer.unter, zustand: zustandWort(einer.zustand, lesung.hoch) }}
                href={einheitHref?.(einer.teNr) ?? null}
                grenze={bild}
              />
            </ul>
          ) : (
            <>
              {einheiten}
              <GrenzeBalken balken={bild.balken} />
            </>
          )}
        </LeistungBegrenzen>
        <button
          type="button"
          className="lgr-technik"
          aria-expanded={offen}
          aria-controls={technikId}
          onClick={() => setTechnik(offen ? 'zu' : 'offen')}
        >
          <span>{bild.freigabe}</span>
          <span className="weg">
            Technik <Icon name="chevron-right" size={18} />
          </span>
        </button>
        {offen && (
          <div className="lgr-technik-inhalt" id={technikId} ref={technikRef}>
            <p className="leise">{freigegeben > 0 ? steuernDuerfen(nv, je) : steuerSatz(nv, je)}</p>
            {vorrang}
            {darf}
            {lg.regler?.motor && (
              <Betriebsgrenzen key={technik} geraetId={s.geraet_id} regler={lg.regler} offen={technik === 'mindestlast'} setze={setzeGrenze} />
            )}
          </div>
        )}
        {test && platz && koppel.bild && (
          <LazyBoundary fallback={<></>}>
            <SchaltTest
              geraetId={s.geraet_id}
              stellplatz={platz}
              bild={koppel.bild}
              jetzt={now}
              onClose={() => setTest(false)}
              onChanged={(neu) => {
                if (neu) koppel.setze(neu);
                else koppel.neuLaden();
                ladeGrenze();
              }}
            />
          </LazyBoundary>
        )}
      </section>
    );
  }

  return (
    <section className="card links erz" id={`erz-${s.geraet_id}`} aria-labelledby={`erz-h-${s.geraet_id}`}>
      <div className="card-h">
        <h2 id={`erz-h-${s.geraet_id}`}>
          <Ic n="cpu" s={18} />
          {s.bezeichnung ?? 'Anlagensteuerung'}
        </h2>
        {werte && <span className="meta">{stand.wert}</span>}
      </div>
      <p className="j-say">{steuerSatz(nv, je, freigegeben, s.einheiten)}</p>
      {folgt && <p className="leise erz-folgt">{folgt}</p>}
      {ohneDaten && <p className="leise">Von dieser Steuerung liegen noch keine Daten vor.</p>}
      {zeilen.length === 0 ? (
        <p className="leise">An dieser Steuerung ist noch keine Einheit eingetragen.</p>
      ) : (
        einheiten
      )}
      {vorrang}
      {darf}
    </section>
  );
}

const zustandWort = (zustand: string | null, hoch: boolean) =>
  zustand === 'aus' ? 'steht' : hoch && zustand?.startsWith('läuft') ? 'fährt hoch' : zustand;

function EinheitEintrag({ z, href, grenze = null }: {
  z: EinheitZeile;
  href: string | null;
  /** „Leistung begrenzen“ an der einzigen Einheit: Leistung statt Soll und Ist, dazu der Balken mit den Grenzen. */
  grenze?: GrenzeBild | null;
}) {
  const zeichen: ReactNode = grenze && !z.ohneDaten ? <GrenzePille pille={grenze.pille} /> : <Folgt z={z} />;
  return (
    <li className={`erz-zeile${grenze?.vonHand ? ' von-hand' : ''}`} data-testid="erz-einheit">
      <span className="ico">
        <Ic n={z.symbol} s={21} />
      </span>
      <span className="d-mid">
        <span className="d-name erz-kopf">
          {href ? (
            <a href={href} className="erz-name" data-testid="erz-einheit-link">
              <b>{z.name}</b>
            </a>
          ) : (
            <b>{z.name}</b>
          )}
          {zeichen}
        </span>
        {(z.unter || z.zustand) && (
          <span className="d-satz">{[z.unter, z.zustand].filter(Boolean).join(' · ')}</span>
        )}
        <span className="erz-werte">
          {grenze ? (
            <span>
              Leistung <b>{z.ist}</b>
            </span>
          ) : (
            <>
              <span>
                Soll <b>{z.soll}</b>
              </span>
              <span>
                Ist <b>{z.ist}</b>
              </span>
            </>
          )}
        </span>
        {z.dv && <span className={`erz-dv ${z.dv.bereit ? 'is-bereit' : 'is-nicht'}`}>{z.dv.text}</span>}
        {z.veraltet && <span className="erz-alt">{z.veraltet}</span>}
      </span>
      {grenze?.balken && (
        <span className="erz-balken">
          <GrenzeBalken balken={grenze.balken} />
        </span>
      )}
    </li>
  );
}

function Folgt({ z }: { z: EinheitZeile }) {
  if (z.ohneDaten) {
    return (
      <span className="pill stale">
        <i />
        noch keine Daten
      </span>
    );
  }
  if (z.folgt === 'folgt') {
    return (
      <span className="pill on">
        <i />
        folgt
      </span>
    );
  }
  if (z.folgt === 'folgt_nicht') {
    return (
      <span className="pill wait">
        <i />
        folgt nicht
      </span>
    );
  }
  return null;
}
