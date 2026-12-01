import { useEffect, useRef, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Input } from '../../designsystem/components/forms/Input';
import { type Einspeiseverguetung } from '../api';
import { api } from '../apiVoll';
import {
  EIGENER_SATZ_BEISPIELE,
  giltJetzt,
  herleitungOption,
  inbetriebnahmeMonatStichtag,
  inbetriebnahmeMonatZuIso,
  INBETRIEBNAHME_MONAT_FEHLER,
  mischsatzRechenweg,
  parseInbetriebnahmeMonatInput,
  parseVerguetungInput,
  ruhtErklaerung,
  satzText,
  STICHTAG_FEHLER,
  STICHTAG_FRAGE,
  STICHTAG_WAHL,
  tagText,
  VERGUETUNG_EINGABE_FEHLER,
  verguetungHinweise,
  verguetungInputText,
} from '../einspeiseverguetung';
import { fmtNum } from '../format';
import { Recht } from './Recht';
import { PreisGiltAbFeld } from './PreisGiltAbFeld';
import { FEHLER_KEIN_TAG, gueltigAbWert, heuteBerlin, preisGiltAbStart, type PreisGiltAb } from '../preisGiltAb';
import './EinspeiseverguetungBlatt.css';
import './SettingEditors.css';
import './TariffFields.css';

const SPEICHER_FEHLER = 'Die Änderung wurde nicht gespeichert. Bitte versuchen Sie es erneut.';

type Weg = 'herleiten' | 'eigen' | 'direktvermarktung';

/**
 * Das Blatt „Einspeisung" (vp-anlage-konzept-n1 Scheibe S3, Review 1 Punkt 1, Bericht §6.6): oben,
 * was gerade gilt und woher es kommt; darunter EINE Frage mit drei Antworten - aus dem EEG
 * herleiten, einen eigenen Satz angeben, oder Direktvermarktung (führt in die bestehende Seite).
 * Sie ersetzt die frühere "Veräußerungsform" und die eigenen Zeilen "Direktvermarktung" und
 * "Registrierung (MaStR)" - die MaStR-Verknüpfung bleibt hier erreichbar (`onMastr`), nur nicht
 * mehr als eigene Kundenzeile. Zurücksetzen IST die Wahl „herleiten": gespeichert wird dann
 * `null`, und die Herleitung gilt wieder.
 *
 * Solange Netzladen erlaubt ist, nimmt das Blatt nichts an - es erklärt, warum hier der
 * Börsenpreis gilt, statt einen festen Satz vorzutäuschen (ein eigener, von der Veräußerungsform
 * unabhängiger Ruhe-Zustand). Alle Zahlen kommen vom Server ({@link Einspeiseverguetung}),
 * gerechnet wird hier nichts.
 *
 * Fehlt das Inbetriebnahmedatum, bietet "Feste Vergütung" zwei Wege, es nachzutragen: den Monat
 * eintippen (Feld "Inbetriebnahme", Review 1 Punkt 2), oder darunter die MaStR-Verknüpfung
 * (Review 2 Punkt 1: der Monat zuerst, MaStR als leiser Weg danach). EIN "Speichern" trägt beide
 * Wege - ein getippter Monat geht denselben Knopf wie jede andere Änderung hier (`speichern`
 * leitet dann zu `monatSpeichern` um). Zwei EEG-Stichtage liegen mitten im Monat (EEG 2023 ab
 * 30.07.2022, § 51a/Solarspitzengesetz ab 25.02.2025); für diese beiden Monate fragt das Blatt
 * zusätzlich, auf welcher Seite des Stichtags die Anlage in Betrieb ging, und schickt einen
 * vollen, nie auf den 1. gekürzten Tag (`inbetriebnahmeMonatZuIso`) - sonst zählte eine
 * Inbetriebnahme GENAU am Stichtag falsch in die Zeit davor. Bei einem eigenen Satz ohne Datum
 * fragt dieselbe Sache (`STICHTAG_FRAGE`) weiterhin nur den § 51a-Stichtag, weil nur der die
 * Vergütungshöhe selbst berührt.
 */
export function EinspeiseverguetungBlatt({
  siteId,
  stand,
  onCancel,
  onSaved,
  onMastr,
  mastrLinkLabel = 'Anlage verknüpfen ›',
  zeigeMastrWeg = false,
  onDirektvermarktung,
  onInbetriebnahmeGespeichert,
}: {
  siteId: string;
  stand: Einspeiseverguetung;
  onCancel: () => void;
  /** Der neue Stand nach dem Speichern - und der vorige, für „Rückgängig" (ab demselben Tag). */
  onSaved: (neu: Einspeiseverguetung, vorher: Einspeiseverguetung, gueltigAb: string) => void;
  /** Öffnet die Verknüpfung mit dem Marktstammdatenregister (oder die Mehrfach-Einheiten-Pflege,
   *  wenn es schon bestätigte gibt - die Aufruferin entscheidet, `mastrLinkLabel` nennt es). */
  onMastr: () => void;
  mastrLinkLabel?: string;
  /** Schon bestätigte Einheiten lassen sich auch MIT Datum noch pflegen - ohne Datum zeigt der
   *  Link ohnehin (`ohneDatum`), diese Flagge deckt nur den zweiten Fall ab. */
  zeigeMastrWeg?: boolean;
  /** Die dritte Antwort "Direktvermarktung" - setzt die Veräußerungsform und führt in die
   *  bestehende Seite; das Blatt selbst speichert dafür nichts. */
  onDirektvermarktung: () => void;
  /** Ein getippter Monat wurde über `api.setInbetriebnahme` gespeichert - die Aufruferin lädt die
   *  Herleitung neu (der Satz steht danach an der Zeile), das Blatt bleibt offen. */
  onInbetriebnahmeGespeichert: () => void;
}) {
  const jetzt = giltJetzt(stand);
  const [weg, setWeg] = useState<Weg>(
    stand.zustand === 'direktvermarktung' ? 'direktvermarktung' : stand.angegebenCtKwh != null ? 'eigen' : 'herleiten',
  );
  const [text, setText] = useState(verguetungInputText(stand.angegebenCtKwh));
  const [stichtag, setStichtag] = useState<boolean | null>(stand.inbetriebnahmeAbSolarspitzengesetz);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Review 1 Punkt 2: der getippte Monat, solange er noch nicht gespeichert ist.
  const [monatText, setMonatText] = useState('');
  const [monatStichtagWahl, setMonatStichtagWahl] = useState<boolean | null>(null);
  const [monatFehler, setMonatFehler] = useState<string | null>(null);
  const [monatBusy, setMonatBusy] = useState(false);
  // „Ab wann?“ (vp-tarif-ab-tag): vorbelegt mit heute - die Einspeisung davor behält ihren Satz.
  const [giltAb, setGiltAb] = useState<PreisGiltAb>(() => preisGiltAbStart());
  const [giltAbFehler, setGiltAbFehler] = useState<string | null>(null);
  const feld = useRef<HTMLInputElement>(null);
  const ersteWahl = useRef<HTMLInputElement>(null);
  // Wer „eigener Satz" WÄHLT, will tippen: das Feld bekommt den Fokus, sobald
  // es steht - aber nicht beim Öffnen, wenn der eigene Satz schon vorgewählt ist.
  const gewaehlt = useRef(false);
  useEffect(() => {
    if (weg === 'eigen' && gewaehlt.current) feld.current?.focus();
  }, [weg]);

  async function monatSpeichern() {
    const monat = parseInbetriebnahmeMonatInput(monatText);
    if (monat === undefined) {
      setMonatFehler(INBETRIEBNAHME_MONAT_FEHLER);
      return;
    }
    if (monat === null) return;
    const iso = inbetriebnahmeMonatZuIso(monat, monatStichtagWahl);
    if (iso === undefined) {
      setMonatFehler(STICHTAG_FEHLER);
      return;
    }
    setMonatBusy(true);
    setMonatFehler(null);
    try {
      await api.setInbetriebnahme(siteId, iso);
      onInbetriebnahmeGespeichert();
    } catch {
      setMonatFehler(SPEICHER_FEHLER);
    } finally {
      setMonatBusy(false);
    }
  }

  const kopf = (
    <div className="vp-verguetung-jetzt" data-testid="verguetung-jetzt">
      <span className="vp-verguetung-jetzt-h">Gilt jetzt</span>
      <p className="vp-einst-gross">{jetzt.wert}</p>
      <p className="vp-note">{jetzt.herkunft}</p>
    </div>
  );
  const rechenweg = mischsatzRechenweg(stand);

  const ruht = ruhtErklaerung(stand);
  // Review 1 Punkt 1: Direktvermarktung ist seit dieser Scheibe eine NORMALE, dritte Antwort
  // (siehe `Weg`) - nur "Netzladen" bleibt der echte Ruhe-Zustand (eine Batterie-Einstellung,
  // unabhängig von der Veräußerungsform, die `angabeMoeglich` sonst mit abfängt).
  if (stand.zustand === 'netzladen') {
    return (
      <div className="vp-setting-editform">
        {kopf}
        {ruht && <p className="vp-note">{ruht}</p>}
        <div className="vp-setting-editactions">
          <Button variant="primary" size="sm" onClick={onCancel}>
            Verstanden
          </Button>
        </div>
      </div>
    );
  }

  const hinweise = verguetungHinweise(stand);
  const ohneDatum = stand.inbetriebnahme == null;
  // vp-anlage-s4 (Bericht §6.6): der erste eigene Satz fragt nichts.
  const zeigeGiltAb = stand.angegebenCtKwh != null;

  async function speichern() {
    // Review 2 zu PR #2067, Punkt 1: EIN "Speichern" fürs ganze Blatt - ein getippter Monat
    // (ohne MaStR-Verknüpfung) geht denselben Weg wie jede andere Änderung hier.
    if (weg === 'herleiten' && ohneDatum && monatText.trim() !== '') {
      return void monatSpeichern();
    }
    let satz: number | null = null;
    if (weg === 'eigen') {
      const v = parseVerguetungInput(text);
      if (v === undefined || v === null) {
        setFehler(VERGUETUNG_EINGABE_FEHLER);
        feld.current?.focus();
        return;
      }
      if (ohneDatum && stichtag == null) {
        setFehler(STICHTAG_FEHLER);
        ersteWahl.current?.focus();
        return;
      }
      satz = v;
    }
    // Die Antwort zu § 51a reist nur mit einem Satz und nur ohne Datum.
    const antwort = satz != null && ohneDatum ? stichtag : null;
    if (satz === stand.angegebenCtKwh && antwort === (ohneDatum ? stand.inbetriebnahmeAbSolarspitzengesetz : null)) {
      // Nichts geändert: nichts senden, das Blatt schließt nur.
      onCancel();
      return;
    }
    // Ohne die Zeile (erster eigener Satz) gilt ab heute, wie der Server es ohne Angabe täte.
    const gueltigAb = zeigeGiltAb ? gueltigAbWert(giltAb) : heuteBerlin();
    if (gueltigAb == null) {
      setGiltAbFehler(FEHLER_KEIN_TAG);
      return;
    }
    setBusy(true);
    setFehler(null);
    try {
      const neu = await api.setEinspeiseverguetung(siteId, satz, antwort, gueltigAb);
      onSaved(neu, stand, gueltigAb);
    } catch {
      setFehler(SPEICHER_FEHLER);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vp-setting-editform">
      {kopf}
      {rechenweg.length > 0 && (
        <div className="vp-verguetung-rechenweg" data-testid="verguetung-rechenweg">
          <span className="vp-verguetung-jetzt-h">Rechenweg des Mischsatzes</span>
          <ul className="vp-verguetung-rechenweg-liste">
            {rechenweg.map((z) => (
              <li key={`${z.inbetriebnahme ?? 'ohne-datum'}-${z.leistungKwp}`}>
                {fmtNum(z.anteilProzent, '%', 0)} · {fmtNum(z.leistungKwp, 'kWp', 1)} × {satzText(z.satzCtKwh)}
                {z.inbetriebnahme && <> · seit {tagText(z.inbetriebnahme)}</>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <fieldset className="vp-pricemode">
        <legend className="vp-tarif-label">Was bekommen Sie für Strom, den Sie ins Netz geben?</legend>
        <div className="vp-pricemode-cards">
          <label className={`vp-pricemode-card${weg === 'herleiten' ? ' selected' : ''}`}>
            <input
              type="radio"
              name="verguetung-weg"
              value="herleiten"
              checked={weg === 'herleiten'}
              onChange={() => {
                setWeg('herleiten');
                setFehler(null);
              }}
            />
            <span>
              <b>Feste Vergütung</b>
              <small>{herleitungOption(stand)}</small>
            </span>
          </label>
          <label className={`vp-pricemode-card${weg === 'eigen' ? ' selected' : ''}`}>
            <input
              type="radio"
              name="verguetung-weg"
              value="eigen"
              checked={weg === 'eigen'}
              onChange={() => {
                gewaehlt.current = true;
                setWeg('eigen');
              }}
            />
            <span>
              <b>Eigener Satz</b>
              <small>{EIGENER_SATZ_BEISPIELE}</small>
            </span>
          </label>
          {/* Review 1 Punkt 1: die dritte Antwort - ersetzt die frühere, eigene Zeile
              "Direktvermarktung". */}
          <label className={`vp-pricemode-card${weg === 'direktvermarktung' ? ' selected' : ''}`}>
            <input
              type="radio"
              name="verguetung-weg"
              value="direktvermarktung"
              checked={weg === 'direktvermarktung'}
              onChange={() => setWeg('direktvermarktung')}
            />
            <span>
              <b>Direktvermarktung ›</b>
              <small>Strom direkt an der Börse verkaufen</small>
            </span>
          </label>
        </div>
      </fieldset>
      {weg === 'direktvermarktung' && (
        <p className="vp-note">
          {stand.zustand === 'direktvermarktung' && ruht
            ? ruht
            : 'Ihr Erlös richtet sich nach dem Börsenpreis und Ihrer Marktprämie - die bestehende Seite „Direktvermarktung" führt das weiter aus.'}
        </p>
      )}
      {ohneDatum && weg === 'herleiten' && (
        <div className="vp-tarif-field">
          <Input
            id="verguetung-inbetriebnahme-monat"
            label="Inbetriebnahme"
            placeholder="z. B. 06.2021"
            inputMode="numeric"
            value={monatText}
            error={monatFehler === INBETRIEBNAHME_MONAT_FEHLER ? monatFehler : undefined}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setMonatText(e.target.value);
              setMonatStichtagWahl(null);
              if (monatFehler) setMonatFehler(null);
            }}
          />
          {(() => {
            const monat = parseInbetriebnahmeMonatInput(monatText);
            const monatStichtag = monat ? inbetriebnahmeMonatStichtag(monat) : null;
            if (!monat || !monatStichtag) return null;
            return (
              <fieldset
                className="vp-pricemode"
                aria-describedby={monatFehler === STICHTAG_FEHLER ? 'verguetung-monat-stichtag-fehler' : undefined}
              >
                <legend className="vp-tarif-label">{monatStichtag.frage}</legend>
                <div className="vp-pricemode-cards">
                  {(['vor', 'ab'] as const).map((k) => (
                    <label key={k} className={`vp-pricemode-card${monatStichtagWahl === (k === 'ab') ? ' selected' : ''}`}>
                      <input
                        type="radio"
                        name="verguetung-monat-stichtag"
                        value={k}
                        checked={monatStichtagWahl === (k === 'ab')}
                        onChange={() => {
                          setMonatStichtagWahl(k === 'ab');
                          if (monatFehler === STICHTAG_FEHLER) setMonatFehler(null);
                        }}
                      />
                      <span>
                        <b>{monatStichtag.wahl[k].label}</b>
                        <small>{monatStichtag.wahl[k].hint}</small>
                      </span>
                    </label>
                  ))}
                </div>
                {monatFehler === STICHTAG_FEHLER && (
                  <p id="verguetung-monat-stichtag-fehler" className="vp-tarif-warn" role="alert">
                    {monatFehler}
                  </p>
                )}
              </fieldset>
            );
          })()}
          {monatFehler && monatFehler !== INBETRIEBNAHME_MONAT_FEHLER && monatFehler !== STICHTAG_FEHLER && (
            <div className="vp-alert vp-alert-err">{monatFehler}</div>
          )}
        </div>
      )}
      {(ohneDatum || zeigeMastrWeg) && weg === 'herleiten' && (
        <div className="vp-tarif-field">
          {ohneDatum && <p className="vp-note" style={{ margin: 0 }}>Oder aus dem Marktstammdatenregister:</p>}
          <Recht aktion="anlage.verwalten">
            <button type="button" className="vp-linklike vp-verguetung-mastr" onClick={onMastr}>
              {mastrLinkLabel}
            </button>
          </Recht>
        </div>
      )}
      {weg === 'eigen' && (
        <div className="vp-tarif-field">
          <Input
            ref={feld}
            id="verguetung-satz"
            label="Ihr Satz (ct/kWh)"
            placeholder="z. B. 8,2"
            inputMode="decimal"
            value={text}
            error={fehler === VERGUETUNG_EINGABE_FEHLER ? fehler : undefined}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setText(e.target.value);
              if (fehler === VERGUETUNG_EINGABE_FEHLER) setFehler(null);
            }}
          />
          {stand.angegebenCtKwh != null && (
            <p className="vp-note" style={{ margin: 0 }}>
              Bisher {fmtNum(stand.angegebenCtKwh, 'ct/kWh', 1)}.
            </p>
          )}
        </div>
      )}
      {weg === 'eigen' && ohneDatum && (
        <fieldset className="vp-pricemode" aria-describedby={fehler === STICHTAG_FEHLER ? 'verguetung-stichtag-fehler' : undefined}>
          <legend className="vp-tarif-label">{STICHTAG_FRAGE}</legend>
          <div className="vp-pricemode-cards">
            {(['vor', 'ab'] as const).map((k) => (
              <label key={k} className={`vp-pricemode-card${stichtag === (k === 'ab') ? ' selected' : ''}`}>
                <input
                  ref={k === 'vor' ? ersteWahl : undefined}
                  type="radio"
                  name="verguetung-stichtag"
                  value={k}
                  checked={stichtag === (k === 'ab')}
                  onChange={() => {
                    setStichtag(k === 'ab');
                    if (fehler === STICHTAG_FEHLER) setFehler(null);
                  }}
                />
                <span>
                  <b>{STICHTAG_WAHL[k].label}</b>
                  <small>{STICHTAG_WAHL[k].hint}</small>
                </span>
              </label>
            ))}
          </div>
          {fehler === STICHTAG_FEHLER && (
            <p id="verguetung-stichtag-fehler" className="vp-tarif-warn" role="alert">
              {fehler}
            </p>
          )}
        </fieldset>
      )}
      {hinweise.map((h) => (
        <p key={h} className="vp-note vp-verguetung-hinweis">
          {h}
        </p>
      ))}
      {zeigeGiltAb && (
        <PreisGiltAbFeld
          idPrefix="verguetung"
          wert={giltAb}
          onChange={(w) => {
            setGiltAb(w);
            setGiltAbFehler(null);
          }}
          fehler={giltAbFehler}
        />
      )}
      {fehler && fehler !== VERGUETUNG_EINGABE_FEHLER && fehler !== STICHTAG_FEHLER && (
        <div className="vp-alert vp-alert-err">{fehler}</div>
      )}
      <div className="vp-setting-editactions">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
        {weg === 'direktvermarktung' ? (
          <Button variant="primary" size="sm" onClick={onDirektvermarktung}>
            Weiter zur Direktvermarktung ›
          </Button>
        ) : (
          <Button variant="primary" size="sm" onClick={() => void speichern()} disabled={busy || monatBusy}>
            {busy || monatBusy ? 'Wird gespeichert…' : 'Speichern'}
          </Button>
        )}
      </div>
    </div>
  );
}
