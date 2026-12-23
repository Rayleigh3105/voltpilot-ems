/**
 * Die Bausteine der Wallbox-Zustände (VOE-261): Laden-Karte und Geräteseite sagen sie mit denselben
 * Sätzen. Die Ableitung steht in `ladepunkte.ts` (`wallboxAnbindung`, `wartetAufSonne`,
 * `anschlussVorschlag`); hier wird nur gezeichnet und die eine Frage gesendet.
 */
import { useState } from 'react';
import { ApiError, deviceLiveStatus, type Device } from '../api';
import { api } from '../apiVoll';
import { Recht } from '../components/Recht';
import {
  anschlussRumpf, anschlussText, wahlWartetSatz,
  type Anschluss, type WallboxAnbindung, type WartetAufSonne as WartetAufSonneWert,
} from '../ladepunkte';
import { Ic } from './Ic';
import { fKw } from './zeit';
import './WallboxZustand.css';

/**
 * Schweigt die Box? Nur eine Box, die schon einmal gesendet hat und jetzt still ist, gilt als offline;
 * eine, von der noch nie etwas kam („waiting“), ist unbekannt - sonst würde jede neue Box als Ursache genannt.
 */
export function boxSchweigt(box: Device | null | undefined, nowMs: number): boolean | null {
  if (!box) return null;
  const live = deviceLiveStatus(box, new Date(nowMs));
  return live === 'stale' ? true : live === 'online' ? false : null;
}

/** Die Adresse mit „Kopieren“: eine Adresse, die man in die App der Wallbox tippt, muss man kopieren können. */
export function AdresseKopieren({ adresse }: { adresse: string }) {
  const [kopiert, setKopiert] = useState(false);
  // Schrägstrich als Umbruchstelle: die Adresse bleibt einzeilig, solange sie passt, bricht sonst nur dort.
  const i = adresse.indexOf('/ocpp');
  const kopf = i > 0 ? adresse.slice(0, i) : adresse;
  const rest = i > 0 ? adresse.slice(i) : '';
  return (
    <span className="wz-adresse">
      <code><span className="wz-nw">{kopf}</span>{rest && <><wbr /><span className="wz-nw">{rest}</span></>}</code>
      <button
        type="button"
        className="wz-kopie"
        onClick={() => { void navigator.clipboard?.writeText(adresse).then(() => setKopiert(true), () => setKopiert(false)); }}
      >
        {kopiert ? 'Kopiert' : 'Kopieren'}
      </button>
    </span>
  );
}

/** Variante A auf „Laden“: die Ursache in einem Satz, seit wann, ein Knopf zur Geräteseite. */
export function NichtVerbundenBlock({ anbindung, href }: { anbindung: WallboxAnbindung; href: string | null }) {
  return (
    <div className="wz-problem" role="status" data-ursache={anbindung.ursache ?? undefined}>
      <Ic n="alert" s={18} />
      <div>
        <b>{anbindung.satz}</b>
        <p>{anbindung.seitText ? `${anbindung.seitText[0].toUpperCase()}${anbindung.seitText.slice(1)} · ` : ''}VoltPilot steuert sie nicht.</p>
        {href && <a className="btn wz-knopf" href={href}>Wallbox verbinden<Ic n="chevR" s={18} /></a>}
      </div>
    </div>
  );
}

/** Statt toter Knöpfe: die gespeicherte Wahl bleibt und wirkt später. */
export function WahlBleibt({ wahl, bis }: { wahl: string; bis: 'verbunden' | 'anschluss' }) {
  return (
    <p className="leise wz-wahl"><Ic n="lock" s={16} /><span>{wahlWartetSatz(wahl, bis)}</span></p>
  );
}

/** „Wartet auf Sonne“ ab dem Einstecken: wie viel Sonne übrig ist, ab wie viel die Wallbox startet. */
export function WartetAufSonneBlock({ w }: { w: WartetAufSonneWert }) {
  const anteil = w.uebrigKw == null ? 0 : Math.min(100, (w.uebrigKw / w.startKw) * 100);
  return (
    <div className="wz-sonne" data-testid="wartet-auf-sonne">
      <div className="soc-row">
        <span>{w.uebrigKw == null ? 'Sonne übrig: unbekannt' : `Sonne übrig: ${fKw(w.uebrigKw)}`}</span>
        <span>Start ab {fKw(w.startKw)}</span>
      </div>
      <div className="soc-bar" aria-hidden="true"><span style={{ width: `${anteil.toFixed(0)}%` }} /></div>
      <p className="leise">Die Wallbox startet von selbst, sobald genug Sonne übrig ist. Nicht neu einstecken.</p>
    </div>
  );
}

const PHASEN: Array<1 | 3> = [1, 3];
const AMPERE = [10, 13, 16, 20, 32];

/**
 * Die EINE Frage nach dem Anschluss, vorbelegt aus der Nennleistung (Entscheid VOE-258). Im Assistenten
 * (`imAssistent`) gibt es keinen eigenen Knopf: der Assistent sendet beim Eintragen, `onWahl` meldet die Wahl.
 */
export function AnschlussFrage({
  siteId, chargePointId, ratedKw, vorschlag, onFertig, onWahl, imAssistent = false,
}: {
  siteId?: string;
  chargePointId?: string;
  ratedKw?: number | null;
  vorschlag: Anschluss | null;
  onFertig?: () => void;
  onWahl?: (a: Anschluss | null) => void;
  imAssistent?: boolean;
}) {
  const [anders, setAnders] = useState(vorschlag == null);
  const [wahl, setWahl] = useState<Anschluss | null>(vorschlag);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const setze = (a: Anschluss) => { setWahl(a); onWahl?.(a); };
  const senden = async (a: Anschluss) => {
    if (!siteId || !chargePointId) return;
    setBusy(true);
    setFehler(null);
    try {
      await api.setChargePointWiring(siteId, chargePointId, anschlussRumpf(a));
      onFertig?.();
    } catch (e) {
      setFehler(e instanceof ApiError || e instanceof Error ? e.message || 'Der Anschluss konnte nicht gespeichert werden.' : 'Der Anschluss konnte nicht gespeichert werden.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`wz-frage${imAssistent ? ' im-assistent' : ''}`} data-testid="anschluss-frage">
      {!imAssistent && (
        <p className="wz-frage-kopf">
          <Ic n="info" s={18} />
          <span>
            <b>Noch ein Schritt: Wie ist die Wallbox angeschlossen?</b>
            Ohne diese Angabe kann VoltPilot ihr keine Ladegrenze geben; bis dahin lädt sie ungesteuert.
          </span>
        </p>
      )}
      {wahl && (
        <div className="wz-vorschlag">
          <span className="wz-v-zahl">{anschlussText(wahl)}</span>
          {ratedKw != null && vorschlag && wahl.phasen === vorschlag.phasen && wahl.ampere === vorschlag.ampere
            ? <span className="wz-v-satz">Passt zu {fKw(ratedKw)} Nennleistung</span>
            : null}
        </div>
      )}
      {anders && (
        <div className="wz-anders">
          <div className="wz-seg" role="group" aria-label="Phasen">
            {PHASEN.map((p) => (
              <button key={p} type="button" aria-pressed={wahl?.phasen === p} onClick={() => setze({ phasen: p, ampere: wahl?.ampere ?? 16 })}>
                {p} {p === 1 ? 'Phase' : 'Phasen'}
              </button>
            ))}
          </div>
          <div className="wz-seg" role="group" aria-label="Strom je Phase">
            {AMPERE.map((a) => (
              <button key={a} type="button" aria-pressed={wahl?.ampere === a} onClick={() => setze({ phasen: wahl?.phasen ?? 3, ampere: a })}>{a} A</button>
            ))}
          </div>
        </div>
      )}
      {!imAssistent && (
        <Recht aktion="ladepunkt.anbinden">
          <div className="wz-knoepfe">
            <button type="button" className="btn" disabled={busy || !wahl} onClick={() => wahl && void senden(wahl)}>
              {vorschlag && wahl && wahl.phasen === vorschlag.phasen && wahl.ampere === vorschlag.ampere ? 'Stimmt so' : 'Speichern'}
            </button>
            {!anders && <button type="button" className="btn sek" disabled={busy} onClick={() => setAnders(true)}>Ändern</button>}
          </div>
        </Recht>
      )}
      {fehler && <p className="wz-klein" role="alert">{fehler}</p>}
      <p className="wz-klein">
        {imAssistent
          ? 'Unsicher? Der Vorschlag passt zur Nennleistung. Ihr Elektriker kann ihn später unter Technik ändern.'
          : 'Weiß nur Ihr Elektriker? Er findet dieselbe Angabe später unter Technik.'}
      </p>
    </div>
  );
}
