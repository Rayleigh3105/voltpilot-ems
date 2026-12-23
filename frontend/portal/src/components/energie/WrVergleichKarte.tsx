import { useEffect, useState } from 'react';
import { anlagenCheckApi } from '../../anlagenCheckApi';
import type { AnlagenCheck } from '../../api';
import { STUFEN, vergleichModell, type VergleichModell } from '../../wrVergleich';
import { VrKarte } from '../VerlaufRahmen';
import './WrVergleichKarte.css';

const WORT_TITEL = 'Wechselrichter im Vergleich · 14 Tage';

/**
 * **Wechselrichter im Vergleich** (VOE-280 Teil grossanlage-vergleich): in Verlauf › Energie für Anlagen ab drei
 * verglichenen Wechselrichtern. Eine Zeile je Wechselrichter, eine Spalte je Tag der letzten 14, die Farbe sagt gemessen
 * gegen erwartet; abgeregelte Tage sind schraffiert, Lücken leer. Ein Tipp auf eine Zelle nennt kWh gemessen und
 * erwartet. Das Urteil bildet der Server (`wrVergleich.ts` stuft nur); darunter ein Satz zum auffälligsten Gerät.
 * Ohne drei Einheiten oder ohne PV gibt es die Karte nicht - sie steht auch nicht leer da.
 */
export function WrVergleichKarte({ siteId, siteName }: { siteId: string; siteName: string }) {
  const [daten, setDaten] = useState<{ siteId: string; c: AnlagenCheck | null } | null>(null);
  useEffect(() => {
    let aktiv = true;
    anlagenCheckApi.vergleich(siteId).then(
      (c) => aktiv && setDaten({ siteId, c }),
      () => aktiv && setDaten({ siteId, c: null }),
    );
    return () => {
      aktiv = false;
    };
  }, [siteId]);

  const m = daten && daten.siteId === siteId ? vergleichModell(daten.c, siteId) : null;
  if (!m) return null;
  return <Karte m={m} siteName={siteName} />;
}

function Karte({ m, siteName }: { m: VergleichModell; siteName: string }) {
  const [gewaehlt, setGewaehlt] = useState<{ zeile: string; tag: string } | null>(null);
  const zelle = gewaehlt
    ? m.zeilen.find((z) => z.id === gewaehlt.zeile)?.zellen.find((c) => c.tag === gewaehlt.tag)
    : undefined;
  const spalten = m.achse.length;
  return (
    <VrKarte
      titel={WORT_TITEL}
      sub={`${siteName} · gemessen gegen erwartet`}
      info={{
        titel: 'So entsteht der Vergleich',
        text: 'Jede Zelle ist ein Tag: die gemessene Erzeugung des Wechselrichters gegen die Erwartung, die am Vorabend aus Wetter und Anlage berechnet wurde. Abgeregelte Tage sind schraffiert und zählen nicht. Eine leere Zelle heißt: für diesen Tag fehlt die Messung oder die Erwartung. Die Prozentzahl am Ende zählt nur Tage mit Sonne. Tippen zeigt die kWh.',
      }}
      className="vp-wrv"
    >
      <div className="vp-wrv-scroll">
        <div className="vp-wrv-gitter" style={{ ['--wrv-spalten' as string]: spalten }} role="group" aria-label={WORT_TITEL}>
          {m.zeilen.map((z) => (
            <div key={z.id} className={`vp-wrv-zeile${z.auffaellig ? ' is-auffaellig' : ''}`}>
              <span className="vp-wrv-name" title={z.name}>
                {z.name}
              </span>
              <span className="vp-wrv-zellen">
                {z.zellen.map((c) => (
                  <button
                    key={c.tag}
                    type="button"
                    className={`vp-wrv-zelle ${c.art === 'wert' && c.stufe ? `s-${c.stufe}` : `a-${c.art}`}${
                      gewaehlt?.zeile === z.id && gewaehlt.tag === c.tag ? ' is-gewaehlt' : ''
                    }`}
                    title={c.text}
                    aria-label={c.text}
                    aria-pressed={gewaehlt?.zeile === z.id && gewaehlt.tag === c.tag}
                    onClick={() =>
                      setGewaehlt((g) => (g?.zeile === z.id && g.tag === c.tag ? null : { zeile: z.id, tag: c.tag }))
                    }
                  />
                ))}
              </span>
              <span className="vp-wrv-quote">{z.quote ?? '—'}</span>
            </div>
          ))}
          <div className="vp-wrv-zeile vp-wrv-achse" aria-hidden="true">
            <span />
            <span className="vp-wrv-zellen">
              {m.achse.map((a) => (
                <span key={a.tag}>{a.marke}</span>
              ))}
            </span>
            <span />
          </div>
        </div>
      </div>
      <p className="vp-wrv-detail" aria-live="polite">
        {zelle ? zelle.text : 'Eine Zelle antippen: gemessen und erwartet in kWh.'}
      </p>
      <ul className="vp-wrv-legende" aria-label="Farben">
        {STUFEN.map((s) => (
          <li key={s.stufe}>
            <i className={`vp-wrv-zelle s-${s.stufe}`} aria-hidden="true" /> {s.text}
          </li>
        ))}
        <li>
          <i className="vp-wrv-zelle a-abgeregelt" aria-hidden="true" /> abgeregelt
        </li>
        <li>
          <i className="vp-wrv-zelle a-luecke" aria-hidden="true" /> Lücke
        </li>
      </ul>
      <p className="vp-wrv-satz">
        {m.auffaellig ? (
          <>
            {m.auffaellig.satz}{' '}
            <a className="vp-vr-link" href={m.auffaellig.href}>
              {m.auffaellig.name} ansehen ›
            </a>
          </>
        ) : (
          m.ruhig
        )}
      </p>
    </VrKarte>
  );
}
