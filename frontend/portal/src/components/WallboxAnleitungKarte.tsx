import { ADRESSE_SATZ, type WallboxAnleitung } from '../wallboxMarken';
import { ladegrenzenBelegt } from '../wallboxNachweise';
import './WallboxAnleitungKarte.css';

/** Die kurze Anleitung je Wallbox-Modell über dem Anbinde-Assistenten. */
export function WallboxAnleitungKarte({
  modellId,
  anleitung,
  messtNur,
}: {
  modellId: string;
  anleitung: WallboxAnleitung;
  messtNur: boolean;
}) {
  const nachweis = ladegrenzenBelegt(modellId);
  return (
    <section className="vp-wbanl" aria-label="Anleitung für diese Wallbox">
      <h3>So tragen Sie die Box in der Wallbox ein</h3>
      <ol>
        {anleitung.schritte.map((schritt) => (
          <li key={schritt}>{schritt}</li>
        ))}
      </ol>
      <p>{ADRESSE_SATZ[anleitung.adresse]}</p>
      {anleitung.hinweis && <p>{anleitung.hinweis}</p>}
      {!messtNur && (
        <>
          {anleitung.steuern && <p>{anleitung.steuern}</p>}
          <p className="vp-wbanl-nachweis">
            {nachweis
              ? `Ladegrenzen an diesem Modell sind am Gerät belegt (${nachweis.datum}, Firmware ${nachweis.firmware}).`
              : 'Ob dieses Modell Ladegrenzen einhält, ist noch an keinem Gerät belegt.'}
          </p>
        </>
      )}
      <p className="vp-wbanl-quelle">
        Nach den Unterlagen des Herstellers, nicht an jedem Gerät nachgestellt:{' '}
        {anleitung.quellen.map((q, i) => (
          <span key={q.url}>
            {i > 0 && '; '}
            <a href={q.url} target="_blank" rel="noreferrer">
              {q.titel}
            </a>
            {`, ${q.fassung}${q.seite ? `, ${q.seite}` : ''}`}
          </span>
        ))}
      </p>
    </section>
  );
}
