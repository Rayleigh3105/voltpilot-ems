import { dauer, einheitUnter, type ErzeugerLage, type GeregeltZeile } from '../../erzeuger';
import { kw, prozent } from '../../leitungsplan';
import type { BiogasBefund } from '../../biogasBefundApi';
import { biogasBefundZeile } from '../../biogasBefund';
import type { BiogasLage } from '../../biogasLageApi';
import { gasKachel, vollInText } from '../../biogasLage';
import { Gross, Kachel, Marke, type RasterGroesse } from './Kachel';

/**
 * Die Kacheln einer Erzeugeranlage (Konzept „Erzeuger am WAGO-Modbus-Server“ §4.5, EZ-8): je Einheit
 * Ist, Soll und Zustand (bei Biogas mit Gasspeicher), „Wer hat heute geregelt?“ und - bis die Erlöse
 * für Biogas kommen (EZ-12) - „Unterm Strich“ mit „—“. Reine Anzeige; die Ableitung ist `erzeuger.ts`.
 */
interface Basis {
  groesse?: RasterGroesse;
  onOpen?: (() => void) | null;
  ergaenzt?: boolean;
}

/** „Motoren“ bzw. „Wechselrichter“: je Einheit Ist, darunter Soll und Zustand. */
export function EinheitenKachel({ lage, stand = null, befunde = null, ...b }: Basis & { lage: ErzeugerLage; /** „Stand 00:27 Uhr“, wenn Soll und Zustand älter sind. */ stand?: string | null; /** Die offenen Biogas-Befunde der Anlage (ein Abruf je Cockpit); nur die Kachel der Motoren zeigt sie. */ befunde?: readonly BiogasBefund[] | null }) {
  const motor = lage.art === 'bhkw';
  const befund = motor && befunde ? biogasBefundZeile(befunde) : null;
  // „Steigt“ sagt nur der Befund „Gasspeicher läuft voll“: der Server rechnet ihn aus dem Verlauf, das Portal rät nicht.
  const voll = motor && befunde ? befunde.find((x) => x.art === 'gasspeicher_voll') : undefined;
  const speicherUnter = voll ? (voll.vollInMin == null ? 'steigt' : `steigt, voll in etwa ${vollInText(voll.vollInMin)}`) : null;
  const name = motor ? 'Motoren' : lage.art === 'pv' ? 'Wechselrichter' : 'Einheiten';
  return (
    <Kachel {...b} id="einheiten" name={name} icon={motor ? 'flame' : 'sun'} ton="pv" ziel="Steuerung">
      {befund && (
        <>
          <Marke art={befund.marke.art}>{befund.marke.text}</Marke>
          <p className="vp-k-befund">
            {befund.satz}{' '}
            <a href={befund.link.hash} onClick={(e) => e.stopPropagation()}>
              {befund.link.text} ›
            </a>
          </p>
        </>
      )}
      <ul className="vp-k-ez">
        {lage.einheiten.map((e) => (
          <li key={e.teNr}>
            <span className="vp-k-ez-name">
              {e.typName ? `${e.name} · ${e.typName}` : e.name}
              <small>{einheitUnter(e, stand)}</small>
            </span>
            <b>{kw(e.istKw)}</b>
          </li>
        ))}
        {motor && (
          <li className={`is-speicher${voll ? ' is-warn' : ''}`}>
            <span className="vp-k-ez-name">
              Gasspeicher
              {speicherUnter && <small>{speicherUnter}</small>}
            </span>
            <b>{prozent(lage.gasspeicherPct)}</b>
            {lage.gasspeicherPct != null && (
              <span className="vp-k-ez-balken" aria-hidden="true">
                <i style={{ width: `${Math.min(100, Math.max(0, lage.gasspeicherPct))}%` }} />
              </span>
            )}
          </li>
        )}
      </ul>
    </Kachel>
  );
}

/**
 * „Gas und Behälter“ (VOE-293 Teil biogas-portal): Gasanalyse, Schwefelwasserstoff gegen die Motorgrenze und je Behälter
 * die Temperatur mit ihrem üblichen Bereich. Ohne Biogas-Bild gibt es die Kachel nicht (`null`); der Abruf scheitert
 * leise zu „keine Kachel“, denn ein Fehler beim Laden ist kein Befund über das Gas.
 */
export function GasKachel({ lage, befunde = [], ...b }: Basis & { lage: BiogasLage | null; befunde?: readonly BiogasBefund[] }) {
  const modell = gasKachel(lage, Date.now(), befunde);
  if (!modell) return null;
  return (
    <Kachel {...b} id="gas" name="Gas und Behälter" icon="thermometer" ton="batt" ziel="Steuerung">
      <Marke art={modell.marke.art}>{modell.marke.text}</Marke>
      <ul className="vp-k-ez">
        {modell.zeilen.map((z) => (
          <li key={z.id} className={z.ton === 'warn' ? 'is-warn' : undefined}>
            <span className="vp-k-ez-name">
              {z.name}
              {z.unter && <small>{z.unter}</small>}
            </span>
            <b>{z.wert}</b>
          </li>
        ))}
      </ul>
    </Kachel>
  );
}

/** „Wer hat heute geregelt?“: Anzahl und Dauer je Urheber seit Mitternacht. */
export function GeregeltKachel({ zeilen, ...b }: Basis & { zeilen: GeregeltZeile[] | null }) {
  return (
    <Kachel {...b} id="geregelt" name="Wer hat heute geregelt?" icon="zap" ton="grid" ziel="Verlauf">
      {zeilen ? (
        <ul className="vp-k-ez">
          {zeilen.map((z) => (
            <li key={z.key}>
              <span className="vp-k-ez-name mit-punkt">
                <i className={`vp-k-ez-punkt is-${z.key}`} aria-hidden="true" />
                {z.urheber}
              </span>
              <b>{z.anzahl === 0 ? 'heute nicht' : `${z.anzahl}× · ${dauer(z.dauerMs)}`}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="vp-k-sub">Für heute liegen noch keine Wechsel der Vorgaben vor.</p>
      )}
    </Kachel>
  );
}

/** „Unterm Strich“ bei Biogas: noch ohne Erlöse - „—“ statt einer erfundenen Zahl (EW-7 A, EZ-12). */
export function ErzeugerGeldKachel(b: Basis) {
  return (
    <Kachel {...b} id="geld" name="Unterm Strich" icon="euro" ton="geld" groesse={b.groesse ?? 'klein'}>
      <Gross wert="—" />
      <p className="vp-k-sub">Erlöse für Biogas folgen, sobald Marktwert und Vermarktungsentgelt hinterlegt sind.</p>
    </Kachel>
  );
}
