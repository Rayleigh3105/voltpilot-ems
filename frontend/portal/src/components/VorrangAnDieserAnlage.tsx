/**
 * Block „Vorrang an dieser Anlage“ (Konzept `vp-engelhardt-dv-regelung-konzept` §5.4) an der Karte unter
 * Steuerung › Geräte und in der Karte „Gerät“ der Geräteseite einer Anlagensteuerung — nur, wenn der
 * Direktvermarkter seine Vorgabe über die VoltPilot-Box schickt (`d_kanal` 3). Die Ableitung steht in
 * `vorrangAnlage.ts`; hier wird nur gerendert.
 */
import type { NetzVermarktung } from '../api';
import type { WerteJe } from '../anlagensteuerung';
import { VORRANG_STATUS_TEXT, vorrangAnDieserAnlage } from '../vorrangAnlage';
import './VorrangAnDieserAnlage.css';

export const VORRANG_TITEL = 'Vorrang an dieser Anlage';

export function VorrangAnDieserAnlage({
  je,
  nv,
  ebene,
  geraetId,
}: {
  je: WerteJe;
  nv: NetzVermarktung | null | undefined;
  ebene: 'karte' | 'geraet';
  geraetId: string;
}) {
  const v = vorrangAnDieserAnlage(je, nv);
  if (!v) return null;
  const ueberschrift = `vp-vorrang-h-${geraetId}-${ebene}`;
  return (
    <section className={`vp-vorrang vp-vorrang-${ebene}`} aria-labelledby={ueberschrift} data-testid="erz-vorrang">
      {ebene === 'geraet' ? (
        <h4 className="vp-gh-unter" id={ueberschrift}>{VORRANG_TITEL}</h4>
      ) : (
        <h3 className="vp-vorrang-h" id={ueberschrift}>{VORRANG_TITEL}</h3>
      )}
      <p className="vp-vorrang-regel">
        {v.regel}
        {v.wirksam != null && (
          <>
            {' '}Wirksam jetzt: <b data-testid="erz-vorrang-wirksam">{v.wirksam}</b>.
          </>
        )}
      </p>
      {v.sonst && (
        <p className="vp-vorrang-sonst" role="note">
          {v.sonst}
        </p>
      )}
      <ol className="vp-vorrang-liste">
        {v.zeilen.map((z) => (
          <li
            key={z.key}
            className={`vp-vorrang-zeile${z.status === 'bindet' ? ' is-bindet' : ''}`}
            data-testid="erz-vorrang-zeile"
            data-status={z.status}
          >
            <span className="vp-vorrang-rang" aria-hidden="true">{z.rang}</span>
            <span className="vp-vorrang-wer">
              <b>{z.wer}</b>
              <span>{z.weg}</span>
            </span>
            {z.wert && <span className="vp-vorrang-wert">{z.wert}</span>}
            <span className={`vp-vorrang-pill is-${z.status}`}>{VORRANG_STATUS_TEXT[z.status]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
