import { useState } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import { Modal } from '../../designsystem/components/shell/Modal';
import { kw, zeitZeilen, type Frist } from '../hochlastzeiten';
import { netzebeneName } from '../netzebene';
import { WAS_STEHT_AN } from '../wiedervorlage';
import { FristDatum } from './FristDatum';
import './Hochlastzeiten.css';
import './UebersichtBausteine.css';
import './Wiedervorlage.css';

const titel = (f: Frist) =>
  f.art === 'anzeige' ? 'Vereinbarung der Behörde anzeigen' : `Nachweis der Hochlastzeiten ${f.jahr} abgeben`;
const schritt = (f: Frist) => (f.art === 'anzeige' ? 'Anzeige vorbereiten' : 'Nachweis öffnen');

/** Kalendertage von heute (Ortszeit) bis zum Tag `JJJJ-MM-TT`. */
function tageBis(tag: string, now: Date): number {
  const heute = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now);
  return Math.round((Date.parse(tag) - Date.parse(heute)) / 86_400_000);
}

export function HochlastFristenListe({ fristen, now = new Date() }: { fristen: Frist[]; now?: Date }) {
  const [offen, setOffen] = useState<Frist | null>(null);
  return (
    <>
      <ul className="vp-fzl" data-testid="hochlast-fristen">
        {fristen.map((f) => {
          const [jahr, monat, tag] = f.faelligAm.split('-');
          const tage = tageBis(f.faelligAm, now);
          return (
            <li key={`${f.siteId}-${f.art}`}>
              <button type="button" className="vp-fz vp-hlz-frist" onClick={() => setOffen(f)}>
                <FristDatum wort="bis" tag={`${tag}.${monat}.`} jahr={jahr} satz={`fällig bis ${tag}.${monat}.${jahr}`} ton="bald" />
                <span className="vp-fz-text">
                  <span className="vp-fz-titel">{titel(f)}</span>
                  <span className="vp-fz-grund">
                    {f.anlage} · {tage <= 0 ? 'heute' : tage === 1 ? 'morgen' : `in ${tage} Tagen`}
                  </span>
                </span>
                <span className="vp-fz-schritt">
                  {schritt(f)}
                  <span aria-hidden="true"> ›</span>
                </span>
                <span className="vp-fz-chev" aria-hidden="true">
                  <Icon name="chevron-right" size={18} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {offen && <Angaben frist={offen} onClose={() => setOffen(null)} />}
    </>
  );
}

/** Der Abschnitt für Übersichten ohne eigenen Baustein „Was steht an“. */
export function HochlastFristenAbschnitt({ fristen }: { fristen: Frist[] }) {
  if (!fristen.length) return null;
  return (
    <section className="vp-ub-baustein vp-wsa" aria-label={WAS_STEHT_AN}>
      <div className="vp-ub-kopf">
        <h2 className="vp-ub-titel">{WAS_STEHT_AN}</h2>
      </div>
      <HochlastFristenListe fristen={fristen} />
    </section>
  );
}

function Angaben({ frist: f, onClose }: { frist: Frist; onClose: () => void }) {
  const w = f.werte;
  const gemessen = (v: number | null) => (v == null ? 'noch kein Messwert' : kw(v));
  // Die Anzeige nennt die Werte vom Einschalten, der Nachweis die des Jahres, für das er gilt.
  const werte: [string, string][] = f.art === 'anzeige'
    ? [
      [`Höchste Viertelstunde ${w.messJahr}`, kw(w.jahresspitzeKw)],
      [`Höchste in den Hochlastzeiten ${w.messJahr}`, kw(w.hochlastspitzeKw)],
    ]
    : [
      [`Höchste Viertelstunde ${f.jahr}`, gemessen(w.jahrSpitzeKw)],
      [`Höchste in den Hochlastzeiten ${f.jahr}`, gemessen(w.hoechsterKw)],
      [`Abstand ${f.jahr}`, gemessen(w.abstandKw)],
    ];
  const zeilen: [string, string][] = [
    ['Netzbetreiber', w.netzbetreiber],
    ['Netzebene', netzebeneName(w.netzebene) ?? w.netzebene],
    ...werte,
    ['Grenze', kw(w.grenzeKw)],
  ];
  return (
    <Modal open blatt title={<span className="vp-hlz-titel">{titel(f)}<small>{f.anlage}</small></span>} aria-label={titel(f)} onClose={onClose}>
      <div className="vp-hlz" data-testid="hochlast-angaben">
        <ul className="vp-hlz-zeilen">
          {zeilen.map(([name, wert]) => (
            <li key={name}><span>{name}</span><b>{wert}</b></li>
          ))}
        </ul>
        <h3>Hochlastzeiten {f.jahr}</h3>
        <ul className="vp-hlz-zeilen">
          {zeitZeilen(w.zeiten).map((z) => (
            <li key={z.jahreszeiten}>
              <span>{z.jahreszeiten}{z.zeit ? ', Montag bis Freitag' : ''}</span>
              <b>{z.zeit ?? 'keine'}</b>
            </li>
          ))}
        </ul>
        <p className="vp-hlz-leise">Gemessen von Ihrer Anlage. Maßgeblich ist der Zähler Ihres Netzbetreibers.</p>
      </div>
    </Modal>
  );
}
