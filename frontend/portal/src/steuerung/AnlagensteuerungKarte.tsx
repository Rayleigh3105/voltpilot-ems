/**
 * Steuerung › Geräte an einer Anlage mit Anlagensteuerung - in beiden Ansichten, auch wenn „Steuern & Optimieren“
 * läuft (UEMS EZ-10, EW-3 A): wer die
 * Anlage steuert - Netzbetreiber und Direktvermarkter, VoltPilot liest nur - und je Einheit Soll, Ist, ob sie
 * folgt und ob sie für den Direktvermarkter bereit ist. Kein neuer Reiter; ohne Anlagensteuerung (oder an einem
 * älteren Backend) rendert die Karte nichts. Die Ableitungen stehen in `anlagensteuerung.ts`. Seit GE-3 führt der
 * Name jeder Einheit auf ihre eigene Seite (`einheitSeite.ts`). Seit PFC200 Stufe 4 trägt die Karte die Stellplätze
 * des Koppelbilds (`KoppelStellplaetze.tsx`), darüber - nur wenn der Direktvermarkter über die VoltPilot-Box kommt
 * (`d_kanal` 3) - den Block „Vorrang an dieser Anlage“ (`VorrangAnDieserAnlage.tsx`, Konzept Engelhardt §5.4).
 */
import type { Anlagensteuerung, AnlagensteuerungWerte, NetzVermarktung } from '../api';
import {
  datenstandZeile,
  einheitZeilen,
  folgtSatz,
  steuerSatz,
  werteJe,
  type EinheitZeile,
} from '../anlagensteuerung';
import { KoppelStellplaetzeAnzeige } from '../components/KoppelStellplaetze';
import { VorrangAnDieserAnlage } from '../components/VorrangAnDieserAnlage';
import { einheitHref } from '../erzeugungseinheit';
import { useAnlagensteuerung, useKoppelbild } from '../useAnlagensteuerung';
import { useBoxRef } from '../useBoxRef';
import { Ic } from './Ic';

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
        <ul className="erz-liste" aria-label="Einheiten">
          {zeilen.map((z) => (
            <EinheitEintrag key={z.teNr} z={z} href={einheitHref?.(z.teNr) ?? null} />
          ))}
        </ul>
      )}
      <VorrangAnDieserAnlage je={je} nv={nv} ebene="karte" geraetId={s.geraet_id} />
      {siteId && koppel.bild && (
        <KoppelStellplaetzeAnzeige
          bild={koppel.bild}
          geraetId={s.geraet_id}
          ebene="karte"
          einheitHref={einheitHref}
          jetzt={now}
          onChanged={(neu) => (neu ? koppel.setze(neu) : koppel.neuLaden())}
        />
      )}
    </section>
  );
}

function EinheitEintrag({ z, href }: { z: EinheitZeile; href: string | null }) {
  return (
    <li className="erz-zeile" data-testid="erz-einheit">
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
          <Folgt z={z} />
        </span>
        {(z.unter || z.zustand) && (
          <span className="d-satz">{[z.unter, z.zustand].filter(Boolean).join(' · ')}</span>
        )}
        <span className="erz-werte">
          <span>
            Soll <b>{z.soll}</b>
          </span>
          <span>
            Ist <b>{z.ist}</b>
          </span>
        </span>
        {z.dv && <span className={`erz-dv ${z.dv.bereit ? 'is-bereit' : 'is-nicht'}`}>{z.dv.text}</span>}
        {z.veraltet && <span className="erz-alt">{z.veraltet}</span>}
      </span>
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
