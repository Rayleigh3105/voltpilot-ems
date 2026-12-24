import { useEffect, useState, type MutableRefObject } from 'react';
import { biogasLageApi, type BiogasLage } from '../biogasLageApi';
import { BiogasFormular } from './BiogasFormular';

/** Wie oft und wie schnell der Schritt nach dem Bild fragt, solange die Box es noch nicht gelesen hat. */
const ABFRAGEN = 12;
const ABSTAND_MS = 5000;

/**
 * Schritt Biogas des Assistenten „Anlagensteuerung verbinden“ (VOE-293 Teil biogas-portal): was die Steuerung an
 * Biogas-Werten sendet, die Namen der Behälter, Rührwerke und Motoren und die Schwefelwasserstoff-Grenze des Motors.
 * Er steht nach dem Anlegen, weil das Biogas-Bild erst gelesen wird, wenn die Steuerung angelegt ist; ein Name oder
 * eine Grenze, die hier fehlt, trägt der Installateur später im Abschnitt Biogas der Anlagensteuerung nach
 * (dasselbe Formular, `BiogasFormular`).
 */
export function BiogasSchritt({ siteId, geraetId, abstandMs = ABSTAND_MS, beimVerlassen }: {
  siteId: string;
  geraetId: string;
  abstandMs?: number;
  /** Weitergereicht an das Formular: der Dialog speichert damit ungespeicherte Eingaben vor dem Schließen. */
  beimVerlassen?: MutableRefObject<(() => Promise<boolean>) | null>;
}) {
  const [lage, setLage] = useState<BiogasLage | null>(null);
  const [versuche, setVersuche] = useState(0);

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

  return (
    <section className="vp-anst-schritt" data-schritt="biogas" aria-label="Biogas">
      {eigenes ? (
        <BiogasFormular lage={eigenes} geraetId={geraetId} beimVerlassen={beimVerlassen} beiGespeichert={setLage} />
      ) : (
        <p className="vp-anst-hinweis" role="status">
          {fremdesBild
            ? 'Biogas-Werte liest VoltPilot an dieser Anlage bisher von einer anderen Anlagensteuerung. Namen und Grenze tragen Sie dort ein.'
            : versuche < ABFRAGEN
            ? 'Die Box liest das Biogas-Bild der Steuerung gerade zum ersten Mal …'
            : 'Die Steuerung hat noch kein Biogas-Bild gesendet. Hat sie keines, ist hier nichts nötig; sonst tragen Sie die Namen später im Abschnitt Biogas auf der Seite der Anlagensteuerung nach.'}
        </p>
      )}
    </section>
  );
}
