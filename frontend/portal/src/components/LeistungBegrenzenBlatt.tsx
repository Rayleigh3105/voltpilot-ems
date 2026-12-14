/**
 * Das Blatt „Leistung begrenzen“ (E1 bis E4 = A): wie viel höchstens und wie lange; vor dem Absenden steht da, was
 * passiert. 0 kW führt über die eigene Frage „Motor abstellen?“. Greift der Netzbetreiber ein, während das Blatt offen
 * ist, sperrt es sich sofort - `lg` läuft im Takt der Werte weiter.
 */
import { useRef, useState, type CSSProperties } from 'react';
import { ApiError } from '../api';
import {
  abstellenBild, anfrage, blattBild, blattGesperrt, DAUERN, einrasten, ende, grenzeKw, istText, schrittKw, stufen,
  tippen, vorwahl, type DauerWahl, type Subjekt,
} from '../leistungBegrenzen';
import { leistungBegrenzenApi, type Leistungsgrenze, type LeistungsRegler } from '../leistungBegrenzenApi';
import { Blatt } from '../steuerung/Blatt';
import { Ic } from '../steuerung/Ic';
import '../steuerung/steuerung.css';
import './LeistungBegrenzen.css';
import { VpTimePicker } from './VpTimePicker';

export function LeistungBegrenzenBlatt({ siteId, geraetId, einheit, lg, istKw, subjekt: s, now, setze, neuLaden, onClose }: {
  siteId: string;
  geraetId: string;
  einheit: string;
  lg: Leistungsgrenze;
  istKw: number | null;
  subjekt: Subjekt;
  now: Date;
  setze: (lg: Leistungsgrenze) => void;
  neuLaden: () => void;
  onClose: () => void;
}) {
  // Entfällt der Regler, während das Blatt offen ist, bleibt seine letzte Skala stehen - gesperrt.
  const skala = useRef<LeistungsRegler | null>(lg.regler);
  if (lg.regler) skala.current = lg.regler;
  const r = skala.current;
  const [kw, setKw] = useState(() => (lg.regler ? vorwahl(lg) : 0));
  const [dauer, setDauer] = useState<DauerWahl>('4h');
  const [zeit, setZeit] = useState('');
  const [abstellen, setAbstellen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  if (!r) return null;

  const bis = ende(dauer, zeit, now);
  const b = blattBild(kw, bis, istKw, r, s, now);
  const gesperrt = lg.moeglich || lg.sperre.gesperrt || !lg.box.erreichbar
    ? blattGesperrt(lg) : 'Die Leistungsgrenze ist nicht mehr freigegeben.';
  const symbol = r.motor ? 'flame' : 'sun';
  // Ab 100 % wird keine Grenze gesetzt, darum ginge es auch während der Sperre; eine neue Grenze nie.
  const zu = busy || (gesperrt != null && !(b.ohneGrenze && lg.grenze)) || (bis === undefined && !b.ohneGrenze);

  async function senden() {
    setBusy(true);
    setFehler(null);
    try {
      setze(b.ohneGrenze ? await leistungBegrenzenApi.aufheben(siteId, geraetId)
        : await leistungBegrenzenApi.setzen(siteId, geraetId, anfrage(kw, dauer, bis)));
      onClose();
    } catch (e) {
      setAbstellen(false);
      setFehler(e instanceof ApiError ? e.message : 'Die Grenze ließ sich nicht setzen. Bitte versuchen Sie es noch einmal.');
      neuLaden();
    } finally {
      setBusy(false);
    }
  }

  const sperrBand = gesperrt && (
    <p className="lgr-hinweis ist-netz" role="status">
      <Ic n="lock" s={20} />
      <span>{gesperrt}</span>
    </p>
  );

  if (abstellen) {
    const a = abstellenBild(bis ?? null, istKw, s, now);
    return (
      <Blatt
        key="abstellen"
        symbol="power"
        titel={a.titel}
        unter={`${einheit} · ${a.bis}`}
        onClose={onClose}
        fuss={(
          <>
            <button type="button" className="btn sek" onClick={() => setAbstellen(false)}>Zurück</button>
            <button type="button" className="btn lgr-rot" disabled={zu} onClick={() => void senden()}>
              {gesperrt ? 'Gerade gesperrt' : busy ? 'Wird gesendet …' : a.knopf}
            </button>
          </>
        )}
      >
        {sperrBand}
        <div className="lgr-warnung" role="note">
          <Ic n="alert" s={20} />
          <p><b>{a.warnung.fett}</b> {a.warnung.text}</p>
        </div>
        <Passiert punkte={a.passiert} />
      </Blatt>
    );
  }

  return (
    <Blatt
      key="wahl"
      symbol={symbol}
      titel="Leistung begrenzen"
      unter={istKw == null ? einheit : istKw === 0 ? `${einheit} · steht` : `${einheit} · läuft mit ${istText(istKw)}`}
      onClose={onClose}
      fuss={(
        <>
          <button type="button" className="btn sek" onClick={onClose}>Abbrechen</button>
          <button type="button" className="btn" disabled={zu} onClick={() => (b.abstellen ? setAbstellen(true) : void senden())}>
            {gesperrt && zu && !busy ? 'Gerade gesperrt' : busy ? 'Wird gesendet …' : b.knopf}
          </button>
        </>
      )}
    >
      {sperrBand}
      {fehler && <p className="lgr-fehler" role="alert">{fehler}</p>}
      <section className="blk" aria-labelledby="lgr-viel">
        <h3 id="lgr-viel">Wie viel höchstens?</h3>
        <Regler kw={kw} setKw={setKw} r={r} istKw={istKw} gross={b.gross} klein={b.klein} />
      </section>
      {!b.ohneGrenze && (
        <section className="blk" aria-labelledby="lgr-lange">
          <h3 id="lgr-lange">Wie lange?</h3>
          <div className="dauer" role="group" aria-label="Wie lange?">
            {DAUERN.map((d) => (
              <button type="button" key={d.key} aria-pressed={dauer === d.key} onClick={() => setDauer(d.key)}>{d.text}</button>
            ))}
          </div>
          {dauer === 'zeit' && (
            <VpTimePicker label="Bis" value={zeit} onChange={setZeit}
              hint={bis ? undefined : 'Höchstens 24 Stunden, frühestens in 15 Minuten.'} />
          )}
          <div className="oder">oder</div>
          <button type="button" className="bif" aria-pressed={dauer === 'offen'} onClick={() => setDauer('offen')}>
            <span className="rad" />
            <span>
              <b>{b.abstellen ? `Bis ich ${s.ihn} freigebe` : 'Bis ich sie aufhebe'}</b>
              <small>VoltPilot erinnert Sie jeden Tag daran.</small>
            </span>
          </button>
        </section>
      )}
      <Passiert punkte={b.passiert} />
    </Blatt>
  );
}

function Passiert({ punkte }: { punkte: { icon: string; text: string }[] }) {
  return (
    <section className="lgr-passiert" aria-label="Das passiert">
      <h3>Das passiert</h3>
      <ul>
        {punkte.map((p) => (
          <li key={p.text}>
            <Ic n={p.icon === 'down' ? 'trend' : p.icon} s={17} />
            <span>{p.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Große Zahl mit Minus und Plus, Schieber mit der Marke „jetzt“ und feste Stufen. */
function Regler({ kw, setKw, r, istKw, gross, klein }: {
  kw: number;
  setKw: (kw: number) => void;
  r: LeistungsRegler;
  istKw: number | null;
  gross: string;
  klein: string;
}) {
  const von = r.aus_erlaubt ? 0 : r.unten_kw;
  const anteil = (v: number) => Math.max(0, Math.min(1, (v - von) / (r.voll_kw - von || 1)));
  const jetzt = istKw != null && istKw >= von && istKw > 0 ? istKw : null;
  const [zahl, einheit] = gross.split(/\s/);
  return (
    <div className="lgr-regler">
      <div className="lgr-zahl">
        <button type="button" aria-label="Weniger" disabled={tippen(kw, -1, r) === kw} onClick={() => setKw(tippen(kw, -1, r))}>
          <Ic n="minus" s={22} />
        </button>
        <output aria-live="polite">
          <b>{zahl}<small> {einheit}</small></b>
          <span>{klein}</span>
        </output>
        <button type="button" aria-label="Mehr" disabled={tippen(kw, 1, r) === kw} onClick={() => setKw(tippen(kw, 1, r))}>
          <Ic n="plus" s={22} />
        </button>
      </div>
      <div
        className="lgr-schieber"
        style={{ '--p': anteil(kw), '--j': jetzt == null ? 0 : anteil(jetzt) } as CSSProperties}
      >
        {jetzt != null && <span className={`jetzt${anteil(jetzt) > 0.85 ? ' rechts' : anteil(jetzt) < 0.15 ? ' links' : ''}`} aria-hidden="true">jetzt {istText(jetzt).split(/\s/)[0]}</span>}
        <div className="bahn" aria-hidden="true">
          <i className="voll" />
          {jetzt != null && jetzt > kw && <i className="weg" />}
          {jetzt != null && <i className="strich" />}
        </div>
        <input
          type="range"
          min={von}
          max={r.voll_kw}
          step={schrittKw(r.voll_kw)}
          value={kw}
          aria-label="Höchste Leistung in Kilowatt"
          aria-valuetext={`${grenzeKw(kw)}, ${klein}`}
          onChange={(e) => setKw(einrasten(Number(e.target.value), r))}
        />
      </div>
      <div className="lgr-stufen" role="group" aria-label="Feste Stufen">
        {stufen(r).map((x) => (
          <button type="button" key={x.text} aria-pressed={x.kw === kw} onClick={() => setKw(x.kw)}>{x.text}</button>
        ))}
      </div>
    </div>
  );
}
