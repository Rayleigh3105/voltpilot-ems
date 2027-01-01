/** Kalender in der Zeitzone der Demo-Anlagen: die Seiten des Portals rechnen ihre Tage in Europe/Berlin. */
const ZONE = 'Europe/Berlin';
const TEILE = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function teile(ms: number) {
  const t = Object.fromEntries(TEILE.formatToParts(ms).map((p) => [p.type, p.value]));
  return { jahr: +t.year, monat: +t.month, tag: +t.day, stunde: +t.hour, minute: +t.minute, sekunde: +t.second };
}

/** `YYYY-MM-DD` des Berliner Tages. */
export function tagText(ms: number): string {
  const t = teile(ms);
  return `${t.jahr}-${String(t.monat).padStart(2, '0')}-${String(t.tag).padStart(2, '0')}`;
}

/** Mitternacht (Europe/Berlin) eines Tages `YYYY-MM-DD` als Epochen-Millisekunden. */
export function mitternacht(tag: string): number {
  const [j, m, d] = tag.split('-').map(Number);
  const utc = Date.UTC(j, m - 1, d);
  // Zwei Schritte: der Versatz um Mitternacht kann ein anderer sein als der der Schätzung (Zeitumstellung).
  let ms = utc;
  for (let i = 0; i < 2; i++) {
    const t = teile(ms);
    ms -= Date.UTC(t.jahr, t.monat - 1, t.tag, t.stunde, t.minute, t.sekunde) - utc;
  }
  return ms;
}

export function plusTage(tag: string, n: number): string {
  const [j, m, d] = tag.split('-').map(Number);
  return new Date(Date.UTC(j, m - 1, d + n)).toISOString().slice(0, 10);
}

export const heute = () => tagText(Date.now());
export const iso = (ms: number) => new Date(ms).toISOString();
export const vorMinuten = (min: number) => iso(Date.now() - min * 60_000);
