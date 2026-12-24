import { useEffect, useRef, useState } from 'react';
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
export function BiogasSchritt({ siteId, geraetId, abstandMs = ABSTAND_MS }: { siteId: string; geraetId: string; abstandMs?: number }) {
  const [lage, setLage] = useState<BiogasLage | null>(null);
  const [versuche, setVersuche] = useState(0);
  const [eingaben, setEingaben] = useState<Record<string, string>>({});
  const [h2s, setH2s] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState(false);
  const [busy, setBusy] = useState(false);
  const h2sRef = useRef<HTMLDivElement>(null);

  // Die Box liest das Bild erst nach dem Anlegen: eine Weile nachfragen, danach bleibt „noch nichts gelesen“ stehen.
  useEffect(() => {
    if (lage?.vorhanden || versuche >= ABFRAGEN) return;
    let aktiv = true;
    const t = window.setTimeout(() => {
      biogasLageApi.lage(siteId).then((l) => aktiv && setLage(l), () => undefined).finally(() => aktiv && setVersuche((v) => v + 1));
    }, versuche === 0 ? 0 : abstandMs);
    return () => {
      aktiv = false;
      window.clearTimeout(t);
    };
  }, [siteId, lage?.vorhanden, versuche, abstandMs]);

  const felder = lage?.vorhanden ? namenFelder(lage) : [];
  const gelesen = lage?.vorhanden ? gefunden(lage) : [];
  const h2sText = h2s ?? (lage?.h2sGrenzePpm != null ? String(lage.h2sGrenzePpm) : '');

  async function speichern() {
    const g = h2sGrenzeAus(h2sText);
    if (g.fehler) {
      setFehler(g.fehler);
      h2sRef.current?.querySelector('input')?.focus();
      return;
    }
    setBusy(true);
    setFehler(null);
    try {
      setLage(await biogasLageApi.einrichten(geraetId, einrichtenAnfrage(felder, eingaben, g.wert)));
      setGespeichert(true);
    } catch (e) {
      setFehler(e instanceof Error && e.message ? e.message : 'Die Angaben zu Biogas wurden nicht gespeichert.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="vp-anst-schritt" data-schritt="biogas" aria-label="Biogas">
      {!lage?.vorhanden ? (
        <p className="vp-anst-hinweis" role="status">
          {versuche < ABFRAGEN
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
