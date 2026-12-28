import { AnliegenKnopf } from './AnliegenKnopf';
import type { ReactNode } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import { Modal } from '../../designsystem/components/shell/Modal';
import type { ControlStripView } from '../control';
import type { ExportGuardView } from '../curtailment';
import { kw, zahl } from '../leitungsplan';
import type { ErzeugerBlatt } from '../erzeuger';
import type { SteuerSpalte } from '../kacheln';
import type { AnlagenSub } from '../nav';
import { programmstandGrund, type Programmstand } from '../programmstand';
import { BottomSheet } from './BottomSheet';
import type { ErzeugerGrenze } from './ControlStrip';
import { GrenzeKnoepfe } from './LeistungBegrenzen';
import { tonAus } from './steuerTon';

/**
 * Das Blatt „Warum?“ der Steuerzeile (Konzept b1, 20.10.2026; `ControlStrip variant="zeile"` lädt es
 * beim ersten Tipp nach). Am Telefon `BottomSheet`, am Rechner das zentrierte `Modal`.
 */
export function SteuerWarum({
  offen,
  isPhone,
  onClose,
  view,
  guard,
  spalten,
  erzeuger = null,
  programmstand = null,
  grenze = null,
  onGrenzeAendern,
  onWeiter,
  anliegenBezug = null,
}: {
  offen: boolean;
  isPhone: boolean;
  onClose: () => void;
  view: ControlStripView | null;
  guard: ExportGuardView | null;
  spalten: SteuerSpalte[] | null;
  /** Erzeugeranlage (EZ-8): die ganze Soll-Kette statt Auftrag › Gerät › Wirkung. */
  erzeuger?: ErzeugerBlatt | null;
  /** UEMS EZ-16: der Programmstand der Anlagensteuerung; nur ein alter Stand spricht im Abschnitt „Warum“. */
  programmstand?: Programmstand | null;
  /** Gilt eine Grenze von Hand, stehen „Ändern“ und „Grenze aufheben“ unter der Kette. */
  grenze?: ErzeugerGrenze | null;
  onGrenzeAendern?: () => void;
  onWeiter?: (sub: AnlagenSub) => void;
  /** Die Anlage, wenn die Steuerung noch auf VoltPilots Freigabe wartet: dann steht hier „Interesse melden“. */
  anliegenBezug?: string | null;
}) {
  return (
    <SteuerBlatt offen={offen} isPhone={isPhone} onClose={onClose}>
      {erzeuger ? (
        <ErzeugerDetails
          blatt={erzeuger}
          guard={guard}
          programmstand={programmstand}
          grenze={grenze}
          onGrenzeAendern={onGrenzeAendern}
          onWeiter={onWeiter}
        />
      ) : (
        <SteuerDetails view={view} guard={guard} spalten={spalten} programmstand={programmstand} onWeiter={onWeiter} anliegenBezug={anliegenBezug} />
      )}
    </SteuerBlatt>
  );
}

/**
 * „Steuerung jetzt“ einer Erzeugeranlage: die ganze Kette Netzbetreiber › Direktvermarkter › Anlage mit
 * Namen, Kanal und „seit“, darunter der Balken 0 … installierte Leistung, „Warum“ (was gilt und wer es
 * setzt, seit wann, Datenalter, heute) und „Grenze“. Alle Sätze kommen fertig aus `erzeuger.ts`.
 */
function ErzeugerDetails({
  blatt,
  guard,
  programmstand,
  grenze: regler,
  onGrenzeAendern,
  onWeiter,
}: {
  blatt: ErzeugerBlatt;
  guard: ExportGuardView | null;
  programmstand: Programmstand | null;
  grenze: ErzeugerGrenze | null;
  onGrenzeAendern?: () => void;
  onWeiter?: (sub: AnlagenSub) => void;
}) {
  // UEMS EZ-16: ein alter Programmstand steht hinter „Daten“ als weiterer Grund.
  const programm = programmstandGrund(programmstand);
  const warum: [string, string][] = programm ? [...blatt.warum, programm] : blatt.warum;
  const b = blatt.balken;
  const pos = (x: number) => `${Math.min(100, Math.max(0, (100 * x) / (b?.maxKw || 1))).toFixed(1)}%`;
  // Die Beschriftungen bleiben im Kasten, auch wenn eine Marke nahe am Rand steht.
  const posText = (x: number) => `${Math.min(88, Math.max(14, (100 * x) / (b?.maxKw || 1))).toFixed(1)}%`;
  const grenze: [string, string][] = guard ? [['Einspeisung', guard.line], ...blatt.grenze] : blatt.grenze;
  return (
    <div className="vp-steuer-blatt vp-ez-blatt">
      <div className="vp-ez-kette">
        <ul className="vp-ez-zeilen">
          {blatt.zeilen.map((z) => (
            <li key={z.key} className={`tone-${z.ton}`}>
              <i className={`vp-ez-punkt is-${z.farbe}`} aria-hidden="true" />
              <span className="vp-ez-name">
                <b>{z.titel}</b>
                <small>{z.unter}</small>
              </span>
              <b className="vp-ez-wert">{z.wert}</b>
            </li>
          ))}
        </ul>
        {b && (
          <div className="vp-ez-balken" role="img" aria-label={`Erzeugung ${kw(b.istKw)} von ${kw(b.maxKw)}${b.nbKw != null ? `, Grenze des Netzbetreibers ${kw(b.nbKw)}` : ''}${b.dvKw != null ? `, Sollwert des Direktvermarkters ${kw(b.dvKw)}` : ''}${b.handKw != null ? `, Grenze von Hand ${kw(b.handKw)}` : ''}`}>
            <span className="vp-ez-max" aria-hidden="true">{kw(b.maxKw)}</span>
            <span className="vp-ez-spur" aria-hidden="true">
              {b.istKw != null && <i className="vp-ez-ist" style={{ width: pos(b.istKw) }} />}
              {b.nbKw != null && <i className="vp-ez-marke is-netz" style={{ left: pos(b.nbKw) }} />}
              {b.dvKw != null && <i className="vp-ez-marke is-markt" style={{ left: pos(b.dvKw) }} />}
              {b.handKw != null && <i className="vp-ez-marke is-hand" style={{ left: pos(b.handKw) }} />}
            </span>
            <span className="vp-ez-achse" aria-hidden="true">
              <span>0</span>
              {b.nbKw != null && <span className="is-netz" style={{ left: posText(b.nbKw) }}>NB {zahl(b.nbKw)}</span>}
              {b.dvKw != null && <span className="is-markt" style={{ left: posText(b.dvKw) }}>DV {zahl(b.dvKw)}</span>}
              {b.handKw != null && <span className="is-hand" style={{ left: posText(b.handKw) }}>Hand {zahl(b.handKw)}</span>}
            </span>
          </div>
        )}
      </div>
      {regler && (
        <GrenzeKnoepfe
          siteId={regler.siteId}
          geraetId={regler.geraetId}
          knoepfe={regler.knoepfe}
          wege={{ aendern: onGrenzeAendern }}
          standort={regler.standort}
          setze={regler.setze}
          neuLaden={regler.neuLaden}
        />
      )}
      <p className="vp-steuer-abschnitt">Warum</p>
      <dl className="vp-steuer-gruende">
        {warum.map(([wer, satz]) => (
          <div key={wer}>
            <dt>{wer}</dt>
            <dd>{satz}</dd>
          </div>
        ))}
      </dl>
      {grenze.length > 0 && (
        <>
          <p className="vp-steuer-abschnitt">Grenze</p>
          <dl className="vp-steuer-gruende">
            {grenze.map(([wer, satz]) => (
              <div key={wer}>
                <dt>{wer}</dt>
                <dd>{satz}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {onWeiter && (
        <p className="vp-steuer-weiter">
          <button type="button" className="vp-btn vp-btn--sm vp-btn-ghost" onClick={() => onWeiter('steuerung')}>
            Zur Steuerung <Icon name="chevron-right" size={14} />
          </button>
        </p>
      )}
    </div>
  );
}

function SteuerBlatt({ offen, isPhone, onClose, children }: { offen: boolean; isPhone: boolean; onClose: () => void; children: ReactNode }) {
  return isPhone ? (
    <BottomSheet open={offen} title="Steuerung jetzt" onClose={onClose}>
      {children}
    </BottomSheet>
  ) : (
    <Modal open={offen} onClose={onClose} title="Steuerung jetzt">
      {children}
    </Modal>
  );
}

/**
 * Der Inhalt von „Warum?“: dieselben Sätze wie vorher (`control.ts`, `fahrplanWhy.ts`,
 * `curtailment.ts`), nur je Herkunft gegliedert statt als Fließtext - keiner wird neu formuliert.
 */
function SteuerDetails({
  view,
  guard,
  spalten,
  programmstand,
  onWeiter,
  anliegenBezug = null,
}: {
  view: ControlStripView | null;
  guard: ExportGuardView | null;
  spalten: SteuerSpalte[] | null;
  programmstand: Programmstand | null;
  onWeiter?: (sub: AnlagenSub) => void;
  anliegenBezug?: string | null;
}) {
  const programm = programmstandGrund(programmstand);
  const gruende: [string, string][] = [
    ...(view
      ? [
          ['Plan', view.reason],
          ['Gerät', view.execution],
          ['Einspeisung', view.curtailment],
          ['Als Nächstes', view.outlook],
        ].filter((g): g is [string, string] => Boolean(g[1]))
      : []),
    ...(programm ? [programm] : []),
  ];
  return (
    <div className="vp-steuer-blatt">
      {view && (
        <ul className="vp-steuer-schritte">
          {spalten && spalten.length > 0 ? (
            spalten.map((sp) => (
              <li key={sp.titel} className={`tone-${tonAus(sp.ton)}`}>
                <i aria-hidden="true" />
                <span>{sp.titel}</span>
                <b>{sp.text}</b>
              </li>
            ))
          ) : (
            <li className={`tone-${tonAus(view.tone)}`}>
              <i aria-hidden="true" />
              <span>Jetzt</span>
              <b>
                {view.sentence}
                {view.agoNote && <small>{view.agoNote}</small>}
              </b>
            </li>
          )}
        </ul>
      )}
      {anliegenBezug && <AnliegenKnopf art="wechselrichter-steuern" bezug={anliegenBezug} />}
      {gruende.length > 0 && (
        <>
          <p className="vp-steuer-abschnitt">Warum</p>
          <dl className="vp-steuer-gruende">
            {gruende.map(([wer, satz]) => (
              <div key={wer}>
                <dt>{wer}</dt>
                <dd>{satz}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {guard && (
        <>
          <p className="vp-steuer-abschnitt">Grenze</p>
          <p className={`vp-steuer-grenze tone-${guard.tone}`}>
            {guard.line}
            {guard.agoNote && <small> {guard.agoNote}</small>}
          </p>
          {guard.deviceLimitLine && (
            <div className="vp-steuer-befund" role="note">
              <span>{guard.deviceLimitLine}</span>
              {onWeiter && (
                <button type="button" className="vp-steuer-pruefen" onClick={() => onWeiter('technik')}>
                  Prüfen
                  <Icon name="chevron-right" size={14} />
                </button>
              )}
            </div>
          )}
        </>
      )}
      {onWeiter && (
        <p className="vp-steuer-weiter">
          <button type="button" className="vp-btn vp-btn--sm vp-btn-ghost" onClick={() => onWeiter('steuerung')}>
            Zur Steuerung <Icon name="chevron-right" size={14} />
          </button>
        </p>
      )}
    </div>
  );
}
