import type { ReactNode } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import type { BiogasBefund } from '../biogasBefundApi';
import { biogasBefundZeile } from '../biogasBefund';
import type { BiogasLage } from '../biogasLageApi';
import { altersText, antriebZeile, behaelterZeile, gasZeilen, type BiogasZeile } from '../biogasLage';
import type { EinheitZeile } from '../anlagensteuerung';
import './BiogasAbschnitt.css';

function Zeilen({ zeilen, label, href }: { zeilen: BiogasZeile[]; label: string; href?: (id: string) => string | null }) {
  return (
    <ul className="vp-bio-zeilen" aria-label={label}>
      {zeilen.map((z) => (
        <li key={z.id} className={`is-${z.ton}`}>
          <span className="vp-bio-name">
            {href?.(z.id) ? <a href={href(z.id)!}>{z.name}</a> : z.name}
            {z.unter && <small>{z.unter}</small>}
          </span>
          <b>{z.wert}</b>
          {z.fuellung != null && (
            <span className="vp-bio-balken" aria-hidden="true">
              <i style={{ width: `${z.fuellung}%` }} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Der Abschnitt Biogas der Anlagensteuerung (Karten je Bereich): der offene Befund als Zeile, darunter „Gas und
 * Motor“, „Behälter“ und „Rührwerke und Pumpen“. Reine Anzeige der Biogas-Lage; Befunde bildet der Server.
 */
export function BiogasAbschnitt({ lage, befunde, motoren, motorHref, behaelterHref, jetzt, bearbeiten }: {
  lage: BiogasLage;
  befunde: readonly BiogasBefund[];
  /** Die Motoren der Steuerung mit Leistung und Zustand aus dem Erzeuger-Bild. */
  motoren: readonly EinheitZeile[];
  motorHref: (teNr: number) => string | null;
  /** Die Seite eines Behälters (Nummer im Biogas-Bild); fehlt sie, steht der Name ohne Weg. */
  behaelterHref?: (nr: number) => string | null;
  jetzt: number;
  /** Das Formular für Namen und Grenze; fehlt es (kein Recht `geraet.einrichten`), steht nichts davon da. */
  bearbeiten?: ReactNode;
}) {
  const befund = biogasBefundZeile(befunde);
  const steht = (teNr: number) => befunde.some((b) => b.art === 'motor_steht' && b.einheitNr === teNr);
  const gasReihen = gasZeilen(lage, befunde.find((b) => b.art === 'gasspeicher_voll'), jetzt);
  return (
    <div className="vp-bio" data-testid="biogas-abschnitt">
      {lage.stand !== 'aktuell' && (
        <p className="vp-bio-stand">{lage.gemessenAm
            ? `Die Anlagensteuerung hat Biogas-Werte zuletzt ${altersText((jetzt - Date.parse(lage.gemessenAm)) / 1000)} geliefert; die Zahlen sind nicht aktuell.`
            : 'Die Anlagensteuerung hat noch keine Biogas-Werte geliefert.'}</p>
      )}
      {befund && (
        <p className={`vp-bio-befund is-${befund.marke.art}`}>
          <b>{befund.marke.art === 'danger' ? 'Dringend:' : 'Hinweis:'}</b> {befund.marke.text}. {befund.satz}{' '}
          <a href={befund.link.hash}>{befund.link.text} <Icon name="chevron-right" size={12} /></a>
        </p>
      )}
      <div className="vp-bio-raster">
        <section className="vp-bio-block" aria-labelledby="vp-bio-gas">
          <h3 id="vp-bio-gas">Gas und Motor</h3>
          <ul className="vp-bio-zeilen" aria-label="Motoren">
            {motoren.map((m) => (
              <li key={m.teNr} className={steht(m.teNr) ? 'is-danger' : 'is-ruhig'}>
                <span className="vp-bio-name">
                  {motorHref(m.teNr) ? <a href={motorHref(m.teNr)!}>{m.name}</a> : m.name}
                  <small>{[m.unter, m.zustand].filter(Boolean).join(' · ')}</small>
                </span>
                <b>{m.ist}</b>
              </li>
            ))}
          </ul>
          <Zeilen zeilen={gasReihen} label="Gas" />
        </section>
        <div className="vp-bio-spalte">
          {lage.behaelter.length > 0 && (
            <section className="vp-bio-block" aria-labelledby="vp-bio-behaelter">
              <h3 id="vp-bio-behaelter">Behälter</h3>
              <Zeilen
                zeilen={lage.behaelter.map((b) => behaelterZeile(b, lage.behaelter, jetzt, befunde))}
                label="Behälter"
                href={(id) => behaelterHref?.(Number(id.slice(1))) ?? null}
              />
            </section>
          )}
          {lage.antriebe.length > 0 && (
            <section className="vp-bio-block" aria-labelledby="vp-bio-antriebe">
              <h3 id="vp-bio-antriebe">Rührwerke und Pumpen</h3>
              <Zeilen zeilen={lage.antriebe.map((a) => antriebZeile(a, lage.behaelter, jetzt))} label="Rührwerke und Pumpen" />
            </section>
          )}
        </div>
      </div>
      {bearbeiten && (
        <details className="vp-bio-bearbeiten">
          <summary>Namen und Grenze eintragen</summary>
          <div className="vp-bio-formular">{bearbeiten}</div>
        </details>
      )}
    </div>
  );
}
