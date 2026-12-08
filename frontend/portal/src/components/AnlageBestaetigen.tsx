import { useEffect, useRef, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon, type IconName } from '../../designsystem/components/core/Icon';
import { Input } from '../../designsystem/components/forms/Input';
import { ApiError, type Site, type SiteAsset } from '../api';
import { api } from '../apiVoll';
import { bekannterSpeicher, bekanntesBhkw, kwhText, kwpText, kwText, pruefeBhkwKw, pruefeKwp, pruefeSpeicher, pvLage } from '../anlageBestaetigen';
import { ausstattungArt, pruefeAusstattung, type AusstattungArtId } from '../ausstattung';
import { ausstattungApi } from '../ausstattungApi';
import { AUSSTATTUNG_FRAGE, ausstattungGrundAus, grundSatz, normal, schalteArt, vorwahl } from '../ausstattungWahl';
import { SETUP_TITLE } from '../setupPath';
import { alsOrtFehler } from '../standorte';
import { entwurfArten, type TeileEntwurf } from '../anlageEntwurf';
import { Recht } from './Recht';
import { AusstattungWahl } from './AusstattungWahl';
import { RegisterHolen } from './RegisterHolen';
import './AnlageBestaetigen.css';

/** Wie lang die kurze Bestätigung von „Später eintragen“ steht, bevor es ins Cockpit geht. */
export const SPAETER_BESTAETIGT_MS = 1400;

type Feld = 'kwp' | 'kwh' | 'kw' | 'bhkw';
const FELD_ID: Record<Feld, string> = { kwp: 'flow-kwp', kwh: 'flow-speicher-kwh', kw: 'flow-speicher-kw', bhkw: 'flow-bhkw-kw' };

/** `feld` einer Ablehnung (`{code, feld, message}`, AnlageFeldFehler) → das Feld dieses Schritts. */
function feldDesServers(feld: string | undefined): Feld | null {
  if (feld === 'capacityKwp') return 'kwp';
  if (feld === 'capacityKwh') return 'kwh';
  if (feld === 'maxChargeKw' || feld === 'maxDischargeKw') return 'kw';
  if (feld === 'capacityKw') return 'bhkw';
  return null;
}

/**
 * Schritt 3 · Anlage - „Was gehört zu Ihrer Anlage?“ (Anlage-Flow a1, Paket 2; seit Konzept Anlagenarten P3,
 * AK-1 A vom 08.12.2026, die Auswahl aus allen neun Arten des Vertrags `anlage-ausstattung-v1`).
 *
 * Nichts ist vorgewählt, was niemand gesagt oder gemessen hat (Vorwahl: Entwurf, sonst die gespeicherte Angabe, sonst
 * was die vorhandenen Daten belegen - `ausstattungWahl.vorwahl`). Zahlen gibt es nur für die Arten, die heute eine
 * haben: Solar (kWp, `PUT /pv`), Batteriespeicher (kWh und kW, `PUT /battery`) und BHKW (kW elektrisch,
 * `PUT /bhkw`); alle freiwillig. Was die Anlagen-Daten schon kennen, steht als Tatsache da (F17). „Weiter“ prüft die
 * Auswahl wie der Vertrag (§2) und speichert sie über `PUT /ausstattung`; „Später ergänzen“ lässt sie offen
 * (unbekannt ist keine Null).
 *
 * Mit Box zeigt der Schritt zuerst einen Überblick, was jetzt kommt (vp-box-verbinden-konzept Runde 1/E5: das
 * Suchen und Übernehmen lebt im Cockpit, N1/N2). Die MaStR-Nummer ist ein Link „Aus dem Register holen“ (R4).
 * Die reinen Regeln: `../anlageBestaetigen.ts`, `../ausstattungWahl.ts`.
 */
export function AnlageBestaetigen({
  site,
  mitBox,
  boxOnline = false,
  zeigtSteuerung = true,
  plz,
  ort,
  onFertig,
  entwurf = null,
  onEntwurf,
}: {
  site: Site;
  /** Eine Box ist verbunden (eben oder schon vorher). */
  mitBox: boolean;
  /** Meldet diese Box gerade ein Lebenszeichen (sonst nur „verbunden“, nie „online“ behaupten)? */
  boxOnline?: boolean;
  /** Nur-Messen-Konten haben keine Steuerung - der Überblick nennt dann keinen Steuerungs-Schritt. */
  zeigtSteuerung?: boolean;
  /** Postleitzahl und Ort der Anlage (Schritt 1) für den Abgleich mit dem Register. */
  plz: string | null;
  ort: string | null;
  onFertig: () => void;
  /** F9: Auswahl und Zahlen aus dem Entwurf. */
  entwurf?: TeileEntwurf | null;
  onEntwurf?: (e: TeileEntwurf) => void;
}) {
  const [assets, setAssets] = useState<SiteAsset[] | null>(null);
  // Die Auswahl: aus dem Entwurf sofort, sonst sobald die Route geantwortet hat (`beruehrt` hält eine frühere Wahl).
  const ausEntwurf = entwurfArten(entwurf);
  const [auswahl, setAuswahl] = useState<AusstattungArtId[]>(ausEntwurf ?? []);
  const [beruehrt, setBeruehrt] = useState(ausEntwurf != null);
  const [kwp, setKwp] = useState(entwurf?.kwp ?? '');
  const [kwh, setKwh] = useState(entwurf?.kwh ?? '');
  const [kw, setKw] = useState(entwurf?.kw ?? '');
  const [bhkwKw, setBhkwKw] = useState(entwurf?.bhkwKw ?? '');
  const onEntwurfRef = useRef(onEntwurf);
  onEntwurfRef.current = onEntwurf;
  useEffect(() => {
    // Nur eine getroffene Wahl ist Teil des Entwurfs - eine unberührte Auswahl wartet beim Wiederkommen auf die Route.
    onEntwurfRef.current?.({ ...(beruehrt ? { arten: auswahl } : {}), kwp, kwh, kw, bhkwKw });
  }, [beruehrt, auswahl, kwp, kwh, kw, bhkwKw]);
  const [register, setRegister] = useState(false);
  const [fehler, setFehler] = useState<Partial<Record<Feld, string>>>({});
  const [wahlFehler, setWahlFehler] = useState<string | null>(null);
  const ersteWahl = useRef<HTMLButtonElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [spaeterBestaetigt, setSpaeterBestaetigt] = useState(false);
  const beruehrtRef = useRef(beruehrt);
  beruehrtRef.current = beruehrt;

  useEffect(() => {
    let aktiv = true;
    api.siteAssets(site.id).then(
      (a) => aktiv && setAssets(a),
      () => aktiv && setAssets([]),
    );
    // Die Vorwahl aus der Route (Angabe, sonst abgeleitet). Nicht lesbar: keine Vorwahl - nie eine erfundene.
    ausstattungApi.ausstattung(site.id).then(
      (stand) => {
        if (aktiv && !beruehrtRef.current) setAuswahl(vorwahl(null, stand));
      },
      () => undefined,
    );
    return () => {
      aktiv = false;
    };
  }, [site.id]);

  // „Später eintragen“: kurz bestätigen, dann ins Cockpit (Bericht Abschnitt 6.1).
  useEffect(() => {
    if (!spaeterBestaetigt) return;
    const t = setTimeout(onFertig, SPAETER_BESTAETIGT_MS);
    return () => clearTimeout(t);
  }, [spaeterBestaetigt, onFertig]);

  const pv = pvLage(assets, []);
  const speicher = bekannterSpeicher(assets);
  const bhkw = bekanntesBhkw(assets);
  const hat = (id: AusstattungArtId) => auswahl.includes(id);

  function schalte(id: AusstattungArtId) {
    setBeruehrt(true);
    setWahlFehler(null);
    setAuswahl((a) => schalteArt(a, id));
  }

  function setzeFehler(f: Partial<Record<Feld, string>>) {
    setFehler(f);
    const erstes = (Object.keys(FELD_ID) as Feld[]).find((k) => f[k]);
    if (erstes) requestAnimationFrame(() => document.getElementById(FELD_ID[erstes])?.focus());
  }

  function setzeWahlFehler(satz: string) {
    setWahlFehler(satz);
    requestAnimationFrame(() => ersteWahl.current?.focus());
  }

  async function stimmtSo() {
    if (busy) return;
    setErr(null);
    // Die Auswahl zuerst, wie der Server sie prüft (Vertrag §2): leer ist keine Angabe.
    const p = pruefeAusstattung(auswahl);
    if (!p.gueltig) {
      setzeWahlFehler(grundSatz(p.grund));
      return;
    }
    const f: Partial<Record<Feld, string>> = {};
    let kwpWert: number | null = null;
    if (hat('solar') && pv.art === 'frage') {
      const k = pruefeKwp(kwp);
      if (k.ok) kwpWert = k.wert;
      else f.kwp = k.satz;
    }
    let speicherWerte: { kwh: number; kw: number } | null = null;
    // Freiwillig: ohne Zahlen bleibt der Speicher eine Angabe; eine Zahl allein reicht nicht für die Stammdaten.
    if (hat('batteriespeicher') && !speicher && (kwh.trim() || kw.trim())) {
      const s = pruefeSpeicher(kwh, kw);
      if (s.werte) speicherWerte = s.werte;
      else Object.assign(f, s);
    }
    let bhkwWert: number | null = null;
    if (hat('bhkw') && !bhkw) {
      const b = pruefeBhkwKw(bhkwKw);
      if (b.ok) bhkwWert = b.wert;
      else f.bhkw = b.satz;
    }
    if (Object.keys(f).length > 0) {
      setzeFehler(f);
      return;
    }
    setBusy(true);
    setFehler({});
    try {
      await ausstattungApi.angeben(site.id, p.normal);
      if (speicherWerte) {
        await api.saveBattery(site.id, {
          capacityKwh: speicherWerte.kwh,
          maxChargeKw: speicherWerte.kw,
          maxDischargeKw: speicherWerte.kw,
        });
      }
      if (kwpWert != null && pv.art === 'frage' && pv.ziel === 'anlage') {
        await api.savePv(site.id, kwpWert);
      }
      if (bhkwWert != null) {
        await api.saveBhkw(site.id, bhkwWert);
      }
      onFertig();
    } catch (e) {
      const grund = e instanceof ApiError ? ausstattungGrundAus(e.body) : null;
      if (grund) {
        setzeWahlFehler(grundSatz(grund));
        return;
      }
      const abgelehnt = e instanceof ApiError ? alsOrtFehler(e.body) : null;
      const feld = abgelehnt ? feldDesServers(abgelehnt.feld) : null;
      if (abgelehnt && feld) {
        setzeFehler({ [feld]: abgelehnt.message });
        return;
      }
      setErr('Das Speichern hat gerade nicht geklappt. Bitte versuchen Sie es noch einmal - nichts wird doppelt angelegt.');
    } finally {
      setBusy(false);
    }
  }

  if (register) {
    return (
      <div className="vp-onboarding-step vp-anlage-bestaetigen">
        <RegisterHolen
          site={site}
          plz={plz}
          ort={ort}
          onUebernommen={(a, stand) => {
            setAssets(a);
            setRegister(false);
            setFehler({});
            // Was das Register eingetragen hat, gehört dazu - das Portal leitet es nicht selbst ab.
            const nimm = (neu: readonly AusstattungArtId[]) => {
              if (neu.length === 0) return;
              setBeruehrt(true);
              setAuswahl((alt) => normal([...alt.filter((id) => !ausstattungArt(id).allein), ...neu]));
            };
            // Anlagenarten P6: `RegisterHolen` hat die Arten der Einheiten schon als Angabe gespeichert und gibt die
            // Antwort der Route zurück - auch ein BHKW, das nie als Stammdatum gespeichert wird und darum keine
            // Ableitung hat. Ohne Antwort (keine Art im Register, Route nicht erreichbar) gilt die Ableitung.
            if (stand?.arten) {
              nimm(stand.arten);
              return;
            }
            ausstattungApi.ausstattung(site.id).then(
              (s) => nimm(s.abgeleitet.map((x) => x.art)),
              () => undefined,
            );
          }}
          onZurueck={() => setRegister(false)}
        />
      </div>
    );
  }

  const nurMessen = !zeigtSteuerung;
  const titel = mitBox ? 'So geht es weiter' : AUSSTATTUNG_FRAGE;
  // Kein Satz, der Solar voraussetzt (S6), und keiner, der verspricht, was erst andere Pakete ableiten.
  const unterzeile = 'Wählen Sie alles, was dazugehört. Zahlen sind freiwillig – ändern können Sie alles später unter Anlage › Einstellungen.';

  if (spaeterBestaetigt) {
    return (
      <div className="vp-onboarding-step vp-anlage-bestaetigen">
        <p className="vp-muted" role="status">
          Gut, dann später – im Cockpit erinnert Sie die Karte „{SETUP_TITLE}“ daran.
        </p>
      </div>
    );
  }

  const zahlenSolar = hat('solar');
  const zahlenSpeicher = hat('batteriespeicher');
  const zahlenBhkw = hat('bhkw');
  const zeigtRegister = (zahlenSolar && pv.art === 'frage') || (zahlenSpeicher && !speicher);

  return (
    <div className="vp-onboarding-step vp-anlage-bestaetigen">
      <h3>{titel}</h3>
      {!mitBox && <p className="vp-muted">{unterzeile}</p>}

      {mitBox && (
        <ol className="vp-weiter-ueberblick" aria-label="So geht es weiter">
          <li className="is-done">Box {boxOnline ? 'online' : 'verbunden'}</li>
          <li className="is-current">Jetzt: Ihre Anlage</li>
          <li>Dann im Cockpit: Geräte verbinden</li>
          {zeigtSteuerung && <li>Zum Schluss: Steuerung wählen</li>}
        </ol>
      )}
      {mitBox && (
        <>
          <h4 className="vp-teile-frage">{AUSSTATTUNG_FRAGE}</h4>
          <p className="vp-muted">{unterzeile}</p>
        </>
      )}

      <AusstattungWahl
        ref={ersteWahl}
        id="flow-ausstattung"
        auswahl={auswahl}
        onSchalte={schalte}
        nurMessen={nurMessen}
        fehler={wahlFehler}
        gesperrt={busy}
      />

      {(zahlenSolar || zahlenSpeicher || zahlenBhkw) && (
        <div className="vp-anlage-teile" role="group" aria-label="Zahlen zu Ihrer Anlage">
          {zahlenSolar &&
            (pv.art === 'bekannt' ? (
              <TatsachenZeile symbol="sun" art="pv" titel="Solarmodule" wert={kwpText(pv.kwp)} quelle={pv.ausRegister ? 'aus dem Register' : 'aus Ihren Angaben'} />
            ) : (
              <ZahlenKarte symbol="sun" art="pv" titel="Solar">
                <Input
                  id={FELD_ID.kwp}
                  label="Leistung der Solarmodule (kWp)"
                  placeholder="z. B. 9,8"
                  inputMode="decimal"
                  value={kwp}
                  hint="Steht auf der Rechnung Ihrer Anlage."
                  error={fehler.kwp}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    setKwp(e.target.value);
                    setFehler((x) => ({ ...x, kwp: undefined }));
                  }}
                />
              </ZahlenKarte>
            ))}
          {zahlenBhkw &&
            (bhkw ? (
              <TatsachenZeile symbol="flame" art="pv" titel="BHKW" wert={kwText(bhkw.kw)} quelle="aus Ihren Anlagen-Daten" />
            ) : (
              <ZahlenKarte symbol="flame" art="pv" titel="BHKW / Biogas">
                <Input
                  id={FELD_ID.bhkw}
                  label="Elektrische Leistung des BHKW (kW)"
                  placeholder="z. B. 100"
                  inputMode="decimal"
                  value={bhkwKw}
                  hint="Steht auf dem Typenschild oder im Marktstammdatenregister."
                  error={fehler.bhkw}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    setBhkwKw(e.target.value);
                    setFehler((x) => ({ ...x, bhkw: undefined }));
                  }}
                />
              </ZahlenKarte>
            ))}
          {zahlenSpeicher &&
            (speicher ? (
              <TatsachenZeile symbol="battery" art="batt" titel="Speicher" wert={kwhText(speicher.kwh)} quelle="aus Ihren Anlagen-Daten" />
            ) : (
              <ZahlenKarte symbol="battery" art="batt" titel="Batteriespeicher">
                <div className="vp-anlage-teil-felder">
                  <Input
                    id={FELD_ID.kwh}
                    label="Kapazität (kWh)"
                    placeholder="z. B. 10"
                    inputMode="decimal"
                    value={kwh}
                    error={fehler.kwh}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      setKwh(e.target.value);
                      setFehler((x) => ({ ...x, kwh: undefined }));
                    }}
                  />
                  <Input
                    id={FELD_ID.kw}
                    label="Lade- und Entladeleistung (kW)"
                    placeholder="z. B. 5"
                    inputMode="decimal"
                    value={kw}
                    error={fehler.kw}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      setKw(e.target.value);
                      setFehler((x) => ({ ...x, kw: undefined }));
                    }}
                  />
                </div>
              </ZahlenKarte>
            ))}
        </div>
      )}

      {zeigtRegister && (
        <p className="vp-note vp-register-link">
          MaStR-Nummer zur Hand?{' '}
          <button type="button" className="vp-linklike" onClick={() => setRegister(true)}>
            <Icon name="search" size={13} aria-hidden="true" />
            Aus dem Register holen
          </button>
        </p>
      )}

      {err && (
        <div className="vp-alert vp-alert-err" role="alert">
          {err}
        </div>
      )}
      <Recht aktion="geraet.einrichten">
        <Button variant="primary" size="lg" fullWidth onClick={stimmtSo} disabled={busy} style={{ marginTop: 20 }}>
          {busy ? 'Wird gespeichert…' : 'Weiter'}
        </Button>
      </Recht>
      <p className="vp-note" style={{ marginTop: 8, textAlign: 'center' }}>
        <button type="button" className="vp-linklike" onClick={mitBox ? () => setSpaeterBestaetigt(true) : onFertig} disabled={busy}>
          {mitBox ? 'Nicht zur Hand? Später eintragen' : 'Später ergänzen'}
        </button>
      </p>
    </div>
  );
}

/** Die Zahlen einer gewählten Art - die Wahl selbst steht oben in `AusstattungWahl`. */
function ZahlenKarte({ symbol, art, titel, children }: { symbol: IconName; art: 'pv' | 'batt'; titel: string; children: React.ReactNode }) {
  return (
    <div className={`vp-anlage-teil is-${art} is-an is-zahlen`}>
      <div className="vp-anlage-teil-kopf">
        <span className="vp-anlage-teil-symbol" aria-hidden="true">
          <Icon name={symbol} size={18} />
        </span>
        <span className="vp-anlage-teil-titel">{titel}</span>
      </div>
      <div className="vp-anlage-teil-inhalt">{children}</div>
    </div>
  );
}

/** Was die Anlagen-Daten schon wissen: eine Zeile, keine Frage (F17). */
function TatsachenZeile({
  symbol,
  art,
  titel,
  wert,
  quelle,
}: {
  symbol: IconName;
  art: 'pv' | 'batt';
  titel: string;
  wert: string;
  quelle: string;
}) {
  return (
    <div className={`vp-anlage-teil is-${art} is-an is-bekannt`}>
      <div className="vp-anlage-teil-kopf">
        <span className="vp-anlage-teil-symbol" aria-hidden="true">
          <Icon name={symbol} size={18} />
        </span>
        <span className="vp-anlage-teil-titel">
          {titel} <strong>{wert}</strong>
        </span>
        <span className="vp-anlage-teil-quelle">{quelle}</span>
      </div>
    </div>
  );
}
