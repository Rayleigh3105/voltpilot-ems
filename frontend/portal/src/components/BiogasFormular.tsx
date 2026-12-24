import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Input } from '../../designsystem/components/forms/Input';
import { biogasLageApi, type BiogasLage } from '../biogasLageApi';
import { einrichtenAnfrage, gefunden, h2sGrenzeAus, namenFelder } from '../biogasLage';
import './AnlagensteuerungAssistent.css';

/**
 * Namen der Behälter und Rührwerke und die Schwefelwasserstoff-Grenze des Motors: ein Formular für zwei
 * Stellen - den Schritt Biogas des Assistenten (gleich nach dem Anlegen) und den Abschnitt Biogas der Anlagensteuerung
 * (jede bestehende Anlage). Beide schreiben über dieselbe Route; wer sie zeigt, prüft vorher das Recht `geraet.einrichten`.
 */
export function BiogasFormular({ lage, geraetId, beimVerlassen, beiGespeichert }: {
  /** Die Lage der Anlagensteuerung `geraetId`; ihre Namen und die Grenze sind die Startwerte. */
  lage: BiogasLage;
  geraetId: string;
  /**
   * Der Dialog ruft das vor „Schließen“ und „Zur Geräteseite“: gibt es ungespeicherte Eingaben, speichert es sie und
   * meldet, ob der Dialog zugehen darf. Scheitert das Speichern, steht der Fehler im Formular und der nächste Druck
   * verlässt den Dialog; ohne Eingaben ist es `null`.
   */
  beimVerlassen?: MutableRefObject<(() => Promise<boolean>) | null>;
  beiGespeichert?: (lage: BiogasLage) => void;
}) {
  const [eingaben, setEingaben] = useState<Record<string, string>>({});
  const [h2s, setH2s] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState(false);
  const [busy, setBusy] = useState(false);
  const [aktuell, setAktuell] = useState(lage);
  const h2sRef = useRef<HTMLDivElement>(null);
  const fehlerGezeigt = useRef(false);

  // Eine neuere Lage von außen (Abruf) ersetzt die Startwerte, nie die getippten Eingaben.
  useEffect(() => setAktuell(lage), [lage]);

  const felder = namenFelder(aktuell);
  const gelesen = gefunden(aktuell);
  const h2sText = h2s ?? (aktuell.h2sGrenzePpm != null ? String(aktuell.h2sGrenzePpm) : '');

  function zeigeFehler(text: string) {
    fehlerGezeigt.current = true;
    setFehler(text);
  }

  async function speichern(): Promise<boolean> {
    const g = h2sGrenzeAus(h2sText);
    if (g.fehler) {
      zeigeFehler(g.fehler);
      h2sRef.current?.querySelector('input')?.focus();
      return false;
    }
    setBusy(true);
    setFehler(null);
    try {
      const neu = await biogasLageApi.einrichten(geraetId, einrichtenAnfrage(felder, eingaben, g.wert));
      setAktuell(neu);
      fehlerGezeigt.current = false;
      setGespeichert(true);
      setEingaben({});
      setH2s(null);
      beiGespeichert?.(neu);
      return true;
    } catch (e) {
      zeigeFehler(e instanceof Error && e.message ? e.message : 'Die Angaben zu Biogas wurden nicht gespeichert.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const ungespeichert = Object.keys(eingaben).length > 0 || h2s !== null;
  const speichernRef = useRef(speichern);
  speichernRef.current = speichern;
  useEffect(() => {
    if (!beimVerlassen) return;
    // Der erste Druck speichert; steht danach ein Fehler, ist die Eingabe gesehen, und der nächste Druck verlässt den Dialog.
    beimVerlassen.current = ungespeichert ? () => (fehlerGezeigt.current ? Promise.resolve(true) : speichernRef.current()) : null;
    return () => {
      beimVerlassen.current = null;
    };
  }, [beimVerlassen, ungespeichert]);

  const geaendert = () => {
    fehlerGezeigt.current = false;
    setGespeichert(false);
  };

  return (
    <>
      <h3>Im Bild gefunden</h3>
      <ul className="vp-anst-chips" aria-label="Im Bild gefunden">
        {gelesen.map((g) => <li key={g}>{g}</li>)}
      </ul>
      {aktuell.motoren.length > 0 && (
        <p className="vp-anst-hinweis">Ein Motor heißt wie seine Einheit. Umbenennen können Sie ihn auf seiner Seite unter „Bearbeiten“.</p>
      )}
      {felder.length > 0 && (
        <>
          <h3>Namen</h3>
          <div className="vp-anst-felder">
            {felder.map((f) => (
              <Input
                key={`${f.abschnitt}${f.nr}`}
                label={f.label}
                hint={f.hinweis ?? undefined}
                value={eingaben[`${f.abschnitt}${f.nr}`] ?? f.start}
                placeholder="Name wie auf der Anlage"
                maxLength={60}
                onChange={(e) => {
                  geaendert();
                  setEingaben((x) => ({ ...x, [`${f.abschnitt}${f.nr}`]: e.target.value }));
                }}
              />
            ))}
          </div>
        </>
      )}
      <h3>Grenze des Motors</h3>
      <div ref={h2sRef}>
        <Input
          label="Schwefelwasserstoff höchstens (ppm)"
          hint="Was der Motor laut Hersteller verträgt. Ohne Eintrag bewertet VoltPilot den Schwefelwasserstoff nicht."
          inputMode="numeric"
          value={h2sText}
          placeholder="200"
          onChange={(e) => {
            geaendert();
            setH2s(e.target.value);
          }}
        />
      </div>
      <p className="vp-anst-hinweis">
        Probewoche: Die ersten 7 Tage geht jede Meldung zu Biogas nur an die Person, die die Anlage eingerichtet hat.
        Danach gelten die Empfänger der Anlage.
      </p>
      {beimVerlassen && <p className="vp-anst-hinweis">Was Sie hier eintragen, wird beim Schließen mit gespeichert.</p>}
      <div className="vp-anst-aktionen">
        <Button variant="outline" onClick={() => void speichern()} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Biogas speichern'}</Button>
      </div>
      {gespeichert && <p className="vp-anst-kasten ist-erkannt" role="status">✓ Die Angaben zu Biogas sind gespeichert.</p>}
      {fehler && <p className="vp-anst-fehler" role="alert" tabIndex={-1}>{fehler}</p>}
    </>
  );
}
