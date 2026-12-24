import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Input } from '../../designsystem/components/forms/Input';
import { biogasLageApi, type BiogasLage } from '../biogasLageApi';
import { einrichtenAnfrage, gefunden, h2sGrenzeAus, namenFelder } from '../biogasLage';

/** Wie oft und wie schnell der Schritt nach dem Bild fragt, solange die Box es noch nicht gelesen hat. */
const ABFRAGEN = 12;
const ABSTAND_MS = 5000;

/**
 * Schritt Biogas des Assistenten „Anlagensteuerung verbinden“ (VOE-293 Teil biogas-portal): was die Steuerung an
 * Biogas-Werten sendet, die Namen der Behälter, Rührwerke und Motoren und die Schwefelwasserstoff-Grenze des Motors.
 * Er steht nach dem Anlegen, weil das Biogas-Bild erst gelesen wird, wenn die Steuerung angelegt ist; ein Name oder
 * eine Grenze, die hier fehlt, trägt der Installateur später an derselben Stelle nach.
 */
export function BiogasSchritt({ siteId, geraetId, abstandMs = ABSTAND_MS, beimVerlassen }: {
  siteId: string;
  geraetId: string;
  abstandMs?: number;
  /**
   * Der Dialog ruft das vor „Schließen“ und „Zur Geräteseite“: gibt es ungespeicherte Eingaben, speichert es sie und
   * meldet, ob der Dialog zugehen darf (`false` = Fehler steht im Schritt). Ohne Eingaben ist es `null`.
   */
  beimVerlassen?: MutableRefObject<(() => Promise<boolean>) | null>;
}) {
  const [lage, setLage] = useState<BiogasLage | null>(null);
  const [versuche, setVersuche] = useState(0);
  const [eingaben, setEingaben] = useState<Record<string, string>>({});
  const [h2s, setH2s] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState(false);
  const [busy, setBusy] = useState(false);
  const h2sRef = useRef<HTMLDivElement>(null);

  // Der Server liest das Bild der ersten Steuerung mit Motor; an einer Anlage mit zwei Steuerungen kann das die andere sein.
  const fremdesBild = lage?.vorhanden === true && lage.geraetId !== geraetId;
  const eigenes = lage?.vorhanden === true && !fremdesBild ? lage : null;
  // Die Box liest das Bild erst nach dem Anlegen: eine Weile nachfragen, danach bleibt „noch nichts gelesen“ stehen.
  useEffect(() => {
    if (eigenes || fremdesBild || versuche >= ABFRAGEN) return;
    let aktiv = true;
    const t = window.setTimeout(() => {
      biogasLageApi.lage(siteId).then((l) => aktiv && setLage(l), () => undefined).finally(() => aktiv && setVersuche((v) => v + 1));
    }, versuche === 0 ? 0 : abstandMs);
    return () => {
      aktiv = false;
      window.clearTimeout(t);
    };
  }, [siteId, eigenes, fremdesBild, versuche, abstandMs]);

  const felder = eigenes ? namenFelder(eigenes) : [];
  const gelesen = eigenes ? gefunden(eigenes) : [];
  const h2sText = h2s ?? (lage?.h2sGrenzePpm != null ? String(lage.h2sGrenzePpm) : '');

  async function speichern(): Promise<boolean> {
    const g = h2sGrenzeAus(h2sText);
    if (g.fehler) {
      setFehler(g.fehler);
      h2sRef.current?.querySelector('input')?.focus();
      return false;
    }
    setBusy(true);
    setFehler(null);
    try {
      setLage(await biogasLageApi.einrichten(geraetId, einrichtenAnfrage(felder, eingaben, g.wert)));
      setGespeichert(true);
      setEingaben({});
      setH2s(null);
      return true;
    } catch (e) {
      setFehler(e instanceof Error && e.message ? e.message : 'Die Angaben zu Biogas wurden nicht gespeichert.');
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
    beimVerlassen.current = ungespeichert ? () => speichernRef.current() : null;
    return () => {
      beimVerlassen.current = null;
    };
  }, [beimVerlassen, ungespeichert]);

  return (
    <section className="vp-anst-schritt" data-schritt="biogas" aria-label="Biogas">
      {!eigenes ? (
        <p className="vp-anst-hinweis" role="status">
          {fremdesBild
            ? 'Biogas-Werte liest VoltPilot an dieser Anlage bisher von einer anderen Anlagensteuerung. Namen und Grenze tragen Sie dort ein.'
            : versuche < ABFRAGEN
            ? 'Die Box liest das Biogas-Bild der Steuerung gerade zum ersten Mal …'
            : 'Die Steuerung hat noch kein Biogas-Bild gesendet. Hat sie keines, ist hier nichts nötig; sonst tragen Sie die Namen später auf der Seite der Anlagensteuerung nach.'}
        </p>
      ) : (
        <>
          <h3>Im Bild gefunden</h3>
          <ul className="vp-anst-chips" aria-label="Im Bild gefunden">
            {gelesen.map((g) => <li key={g}>{g}</li>)}
          </ul>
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
                    onChange={(e) => setEingaben((x) => ({ ...x, [`${f.abschnitt}${f.nr}`]: e.target.value }))}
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
              onChange={(e) => setH2s(e.target.value)}
            />
          </div>
          <p className="vp-anst-hinweis">
            Probewoche: Die ersten 7 Tage geht jede Meldung zu Biogas nur an die Person, die die Anlage eingerichtet hat.
            Danach gelten die Empfänger der Anlage.
          </p>
          <p className="vp-anst-hinweis">Was Sie hier eintragen, wird beim Schließen mit gespeichert.</p>
          <div className="vp-anst-aktionen">
            <Button variant="outline" onClick={() => void speichern()} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Biogas speichern'}</Button>
          </div>
          {gespeichert && <p className="vp-anst-kasten ist-erkannt" role="status">✓ Die Angaben zu Biogas sind gespeichert.</p>}
        </>
      )}
      {fehler && <p className="vp-anst-fehler" role="alert" tabIndex={-1}>{fehler}</p>}
    </section>
  );
}
