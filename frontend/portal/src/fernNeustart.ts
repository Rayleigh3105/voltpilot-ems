/**
 * Fern-Neustart einer Box durch einen Plattform-Admin (docs/contracts/v2/mqtt-fern-neustart.md §5): die drei
 * festen Stufen mit ihren Folgen, die Wörter der Zustände und Gründe, und was die Karte daraus macht. Kein freier
 * Befehl - die Route nimmt nur das Wort einer Stufe. `fernNeustart.test.ts` hält Vokabular und Grenzen an
 * `fern-neustart-vectors.json`; dieselben Fälle lesen die Box (Go) und die API (Java).
 */

export type FernNeustartStufe = 'programm' | 'tunnel' | 'box';

export const STUFEN: readonly FernNeustartStufe[] = ['programm', 'tunnel', 'box'];

/** Gespeicherte Zustände und die zwei gelesenen (keine_antwort, keine_rueckmeldung). */
export type FernNeustartZustand =
  | 'gesendet' | 'angenommen' | 'ausgefuehrt' | 'abgelehnt' | 'fehlgeschlagen' | 'keine_antwort' | 'keine_rueckmeldung';

export interface FernNeustartStufeStand {
  stufe: FernNeustartStufe;
  moeglich: boolean;
  code: string | null;
  text: string | null;
  wiederAb: string | null;
}

export interface FernNeustartAuftrag {
  id: string;
  stufe: FernNeustartStufe;
  zustand: FernNeustartZustand;
  grund: string | null;
  akteurName: string | null;
  ausgeloestAm: string;
  angenommenAm: string | null;
  beendetAm: string | null;
  laeuftSeit: string | null;
}

export interface FernNeustartStand {
  edgeRef: string;
  boxName: string | null;
  unterstuetzt: boolean;
  herzschlagAm: string | null;
  stufen: FernNeustartStufeStand[];
  verlauf: FernNeustartAuftrag[];
  stand: string;
}

/** Was eine Stufe heißt und tut - der Bestätigungsdialog zählt die Folgen auf. */
export const STUFE: Record<FernNeustartStufe, { knopf: string; titel: string; bestaetigen: string; folgen: string[] }> = {
  programm: {
    knopf: 'Programm neu starten',
    titel: 'Edge-Programm neu starten',
    bestaetigen: 'Programm neu starten',
    folgen: [
      'Das Edge-Programm beendet sich geordnet und startet nach etwa 10 Sekunden neu.',
      'Messen und Steuern ruhen etwa eine halbe Minute.',
      'Wartungstunnel und Netz der Box bleiben unberührt.',
    ],
  },
  tunnel: {
    knopf: 'Tunnel neu aufbauen',
    titel: 'Wartungstunnel neu aufbauen',
    bestaetigen: 'Tunnel neu aufbauen',
    folgen: [
      'Die Box baut den Wartungstunnel neu auf und startet den Schlüssel-Abruf neu.',
      'Laufende Sitzungen im Tunnel enden.',
      'Messen und Steuern laufen weiter.',
    ],
  },
  box: {
    knopf: 'Box neu starten',
    titel: 'Box neu starten',
    bestaetigen: 'Box jetzt neu starten',
    folgen: [
      'Die ganze Box startet neu und ist ein bis zwei Minuten nicht erreichbar.',
      'Messen und Steuern ruhen so lange; noch nicht hochgeladene Messwerte im Arbeitsspeicher gehen verloren.',
      'Höchstens ein Box-Neustart je 15 Minuten.',
    ],
  },
};

export const ZUSTAND: Record<FernNeustartZustand, { text: string; badge: 'ok' | 'warn' | 'offline' | 'off' }> = {
  gesendet: { text: 'Gesendet', badge: 'off' },
  angenommen: { text: 'Angenommen', badge: 'warn' },
  ausgefuehrt: { text: 'Ausgeführt', badge: 'ok' },
  abgelehnt: { text: 'Abgelehnt', badge: 'offline' },
  fehlgeschlagen: { text: 'Fehlgeschlagen', badge: 'offline' },
  keine_antwort: { text: 'Keine Antwort', badge: 'offline' },
  keine_rueckmeldung: { text: 'Keine Rückmeldung', badge: 'offline' },
};

/** Die Gründe der Box (Quittung) als Satz. */
export const GRUND: Record<string, string> = {
  abgelaufen: 'Der Auftrag kam zu spät an.',
  zu_oft: 'Die Box hat diese Stufe eben erst ausgeführt.',
  nicht_unterstuetzt: 'Die Box kann diese Stufe nicht.',
  update_laeuft: 'Die Box probt gerade eine neue Fassung.',
  laeuft_schon: 'Auf der Box lief noch ein Neustart.',
  ungueltig: 'Der Auftrag war ungültig.',
  befehl_fehlgeschlagen: 'Der Befehl auf der Box ist fehlgeschlagen.',
  kein_neustart: 'Der Neustart hat nichts bewirkt.',
  unterbrochen: 'Die Box wurde mittendrin neu gestartet.',
};

/** Läuft noch ein Auftrag (dann fragt die Karte nach)? */
export function offen(verlauf: readonly FernNeustartAuftrag[]): boolean {
  return verlauf.some((a) => a.zustand === 'gesendet' || a.zustand === 'angenommen');
}

/** Der Satz unter einem gesperrten Knopf; bei zu_oft mit der Uhrzeit, ab der es wieder geht. */
export function sperrSatz(s: FernNeustartStufeStand): string | null {
  if (s.moeglich) return null;
  const satz = s.text ?? 'Gerade nicht möglich.';
  if (s.code === 'zu_oft' && s.wiederAb) {
    const ab = new Date(s.wiederAb).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    return `${satz} Wieder ab ${ab} Uhr.`;
  }
  return satz;
}

/** Wie der Dialog die Box nennt: Name und Kennung, ohne Namen nur die Kennung. */
export function boxBezeichnung(stand: Pick<FernNeustartStand, 'edgeRef' | 'boxName'>): string {
  const name = stand.boxName?.trim();
  return name ? `${name} (${stand.edgeRef})` : stand.edgeRef;
}
