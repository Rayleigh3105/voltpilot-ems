import { Icon } from '../../designsystem/components/core/Icon';
import type { BiogasBefund } from '../biogasBefundApi';
import { biogasBefundZeile } from '../biogasBefund';
import type { BiogasLage } from '../biogasLageApi';
import { altersText, antriebZeile, behaelterZeile, UNBEKANNT, istBekannt, type BiogasZeile } from '../biogasLage';
import { fmtNum } from '../format';
import type { EinheitZeile } from '../anlagensteuerung';
import './BiogasAbschnitt.css';

function Zeilen({ zeilen, label }: { zeilen: BiogasZeile[]; label: string }) {
  return (
    <ul className="vp-bio-zeilen" aria-label={label}>
      {zeilen.map((z) => (
        <li key={z.id} className={`is-${z.ton}`}>
          <span className="vp-bio-name">
            {z.name}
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
export function BiogasAbschnitt({ lage, befunde, motoren, motorHref, jetzt }: {
  lage: BiogasLage;
  befunde: readonly BiogasBefund[];
  /** Die Motoren der Steuerung mit Leistung und Zustand aus dem Erzeuger-Bild. */
  motoren: readonly EinheitZeile[];
  motorHref: (teNr: number) => string | null;
  jetzt: number;
}) {
  const g = lage.gas;
  const befund = biogasBefundZeile(befunde);
  const speicher = g?.gasspeicher;
  const steht = befunde.some((b) => b.art === 'motor_steht');
  const voll = befunde.find((b) => b.art === 'gasspeicher_voll');
  const grenze = lage.h2sGrenzePpm;
  const gasZeilen: BiogasZeile[] = g ? [
    {
      id: 'speicher', name: 'Gasspeicher', wert: istBekannt(speicher) ? fmtNum(speicher.wert, '%', 0) : UNBEKANNT,
      unter: voll ? `steigt${voll.vollInMin == null ? '' : ` · voll in etwa ${voll.vollInMin} min`}` : null,
      ton: voll ? 'warn' : 'ruhig', fuellung: istBekannt(speicher) ? Math.min(100, Math.max(0, speicher.wert)) : undefined,
    },
    { id: 'fackel', name: 'Fackel', wert: istBekannt(g.fackel) ? (g.fackel.wert === 1 ? 'brennt' : 'aus') : UNBEKANNT, unter: 'brennt, wenn der Speicher voll ist', ton: g.fackel.wert === 1 ? 'warn' : 'ruhig' },
    { id: 'methan', name: 'Methan', wert: istBekannt(g.methan) ? fmtNum(g.methan.wert, '%', 0) : UNBEKANNT, unter: null, ton: 'ruhig' },
    { id: 'co2', name: 'Kohlendioxid', wert: istBekannt(g.co2) ? fmtNum(g.co2.wert, '%', 0) : UNBEKANNT, unter: null, ton: 'ruhig' },
    {
      id: 'h2s', name: 'Schwefelwasserstoff', wert: istBekannt(g.schwefelwasserstoff) ? fmtNum(g.schwefelwasserstoff.wert, 'ppm', 0) : UNBEKANNT,
      unter: grenze != null ? `Motor verträgt ${fmtNum(grenze, 'ppm', 0)}` : 'Grenze des Motors nicht eingetragen', ton: 'ruhig',
    },
    { id: 'o2', name: 'Sauerstoff', wert: istBekannt(g.sauerstoff) ? fmtNum(g.sauerstoff.wert, '%', 1) : UNBEKANNT, unter: null, ton: 'ruhig' },
  ] : [];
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
              <li key={m.teNr} className={steht && m.zustand === 'aus' ? 'is-danger' : 'is-ruhig'}>
                <span className="vp-bio-name">
                  {motorHref(m.teNr) ? <a href={motorHref(m.teNr)!}>{m.name}</a> : m.name}
                  <small>{[m.unter, m.zustand].filter(Boolean).join(' · ')}</small>
                </span>
                <b>{m.ist}</b>
              </li>
            ))}
          </ul>
          <Zeilen zeilen={gasZeilen} label="Gas" />
        </section>
        <div className="vp-bio-spalte">
          {lage.behaelter.length > 0 && (
            <section className="vp-bio-block" aria-labelledby="vp-bio-behaelter">
              <h3 id="vp-bio-behaelter">Behälter</h3>
              <Zeilen zeilen={lage.behaelter.map((b) => behaelterZeile(b, lage.behaelter, jetzt))} label="Behälter" />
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
    </div>
  );
}
