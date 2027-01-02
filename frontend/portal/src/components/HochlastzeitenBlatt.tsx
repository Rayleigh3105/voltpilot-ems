import { Badge } from '../../designsystem/components/core/Badge';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { IconTile } from '../../designsystem/components/core/IconTile';
import { Modal } from '../../designsystem/components/shell/Modal';
import { isPlatformAdmin } from '../auth';
import { datum, ergebnis, kw, luecke, zeitZeilen, ZUSTAND_MARKE, type Pruefung } from '../hochlastzeiten';
import { AnliegenKnopf } from './AnliegenKnopf';
import { HochlastFreigabe } from './HochlastFreigabe';
import './Hochlastzeiten.css';

const euro = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

/** Das Blatt hinter der Kachel „Lastspitze“: Ergebnis, die zwei Spitzen, die Uhrzeiten, die nächsten Schritte. */
export function HochlastzeitenBlatt({ siteId, anlage, pruefung: p, onClose, onLastspitzen }: {
  siteId: string;
  anlage: string;
  pruefung: Pruefung;
  onClose: () => void;
  /** Zur Lastspitzen-Seite, wo die Anlage eine hat. */
  onLastspitzen?: (() => void) | null;
}) {
  const e = ergebnis(p);
  const marke = ZUSTAND_MARKE[p.zustand!];
  const offen = luecke(p);
  const skala = (p.jahresspitzeKw ?? 0) * 1.06;
  const anteil = (wert: number) => `${Math.min(100, (wert / skala) * 100)}%`;
  const balken = (name: string, wert: number, art: string, grenze?: number) => (
    <div className="vp-hlz-balken">
      <p><span>{name}</span><b>{kw(wert)}</b></p>
      <div className="vp-hlz-spur" aria-hidden="true">
        <i className={`is-${art}`} style={{ width: anteil(wert) }} />
        {grenze != null && <s style={{ left: anteil(grenze) }} />}
      </div>
      {grenze != null && (
        // Um denselben Anteil zurückgeschoben, um den sie eingerückt ist: so bleibt die Beschriftung an beiden Rändern in der Fläche.
        <small style={{ left: anteil(grenze), transform: `translateX(-${anteil(grenze)})` }}>höchstens {kw(grenze)}</small>
      )}
    </div>
  );
  const z = p.hochlastzeiten;
  return (
    <Modal
      open
      blatt
      title={<span className="vp-hlz-titel">Hochlastzeiten<small>{anlage} · gemessen {p.messJahr}{p.messJahr === p.hochlastJahr ? ', bisher' : ''}</small></span>}
      aria-label="Hochlastzeiten"
      icon={<IconTile category="primary" size={40}><Icon name="history" size={20} /></IconTile>}
      onClose={onClose}
      footer={isPlatformAdmin() ? null : (
        <AnliegenKnopf art="hochlastzeiten" bezug={siteId} label="Mit VoltPilot besprechen" haupt />
      )}
    >
      <div className="vp-hlz" data-testid="hochlastzeiten" data-zustand={p.zustand}>
        <div className="vp-hlz-kopf">
          <h3>Ergebnis</h3>
          <Badge variant={marke.ton} dot>{marke.text}</Badge>
        </div>
        <div className="vp-hlz-ergebnis">
          <p className="vp-hlz-gross">{e.titel}</p>
          <p>{e.satz}</p>
        </div>
        {p.jahresspitzeKw != null && p.jahresspitzeKw > 0 && (
          <>
            {balken('Höchste Viertelstunde im Jahr', p.jahresspitzeKw, 'jahr')}
            {p.hochlastspitzeKw != null && balken('Höchste in den Hochlastzeiten', p.hochlastspitzeKw,
              p.zustand === 'erreicht' ? 'erreicht' : 'hoch', p.hoechstensKw ?? undefined)}
          </>
        )}
        {offen && <p className="vp-hlz-leise">{offen}</p>}

        {z && (
          <>
            <h3>Ihre Hochlastzeiten {z.jahr}</h3>
            <ul className="vp-hlz-zeilen">
              {zeitZeilen(z.zeiten).map((zeile) => (
                <li key={zeile.jahreszeiten}>
                  <span>{zeile.jahreszeiten}{zeile.zeit ? ', Montag bis Freitag' : ''}</span>
                  <b>{zeile.zeit ?? 'keine'}</b>
                </li>
              ))}
            </ul>
            <p className="vp-hlz-leise">
              <a href={z.quelleUrl} target="_blank" rel="noreferrer">
                Quelle: Veröffentlichung Ihres Netzbetreibers{z.veroeffentlichtAm ? ` vom ${datum(z.veroeffentlichtAm)}` : ''}
              </a>
              . Nicht an Feiertagen und vom 24.12. bis 1.1. Regionale Feiertage zählen hier als Werktage.
            </p>
          </>
        )}

        {(p.zustand === 'erreicht' || p.zustand === 'knapp_verfehlt') && (
          <>
            <h3>So ginge es weiter</h3>
            <ol className="vp-hlz-zeilen">
              <li><span>1. Vereinbarung mit dem Netzbetreiber</span></li>
              <li><span>2. Anzeige bei der Behörde</span><b>bis 30.09.</b></li>
              <li><span>3. Nachweis nach dem Jahr</span><b>bis 30.06.</b></li>
            </ol>
          </>
        )}

        {p.voltpilot && (
          <div className="vp-hlz-rechnung">
            <h3>Rechnung, nur für VoltPilot</h3>
            <p>
              {kw(p.voltpilot.abstandKw)} × {p.voltpilot.leistungspreisEurKw.toLocaleString('de-DE')} €/kW ={' '}
              <b>{euro.format(p.voltpilot.eurImJahr)} € im Jahr</b>
            </p>
            <p className="vp-hlz-leise">Ohne Prüfung der Untergrenze von 20 % des allgemeinen Netzentgelts.</p>
          </div>
        )}

        {isPlatformAdmin() && <HochlastFreigabe siteId={siteId} />}

        {onLastspitzen && (
          <Button variant="outline" size="sm" onClick={onLastspitzen}>Lastspitzen ansehen</Button>
        )}
      </div>
    </Modal>
  );
}
