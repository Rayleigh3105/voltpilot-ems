/**
 * Die Karte „Das Gerät meldet“ (Vertrag docs/contracts/v2/geraete-stoerung.md): was der Wechselrichter über seine
 * Stör- und Zustandswörter selbst meldet. Die Logik hier ist rein; die Antwort kommt von
 * `GET /api/v1/devices/{id}/geraet-meldet`.
 *
 * ⚠ „Keine Störung gemeldet“ sagt die Karte nur, wenn jedes gelesene Wort gut und frisch ist. Fehlt eines oder ist
 * es alt, steht dort „Stand unbekannt“ - unbekannt ist nie „in Ordnung“.
 */

export type MeldungLage = 'ok' | 'hinweis' | 'stoerung';

export interface GeraetMeldungZeile {
  entityId: string;
  familie: string;
  wort: string;
  wortAnzeige: string;
  code: number;
  titel: string | null;
  ursache: string | null;
  schritt: string | null;
  lage: MeldungLage;
  herstellertext: string | null;
  herkunft: string;
  von: string;
  bis: string | null;
}

export interface GeraetMeldetAntwort {
  status: 'nicht_gelesen' | 'wartet_auf_box' | 'unbekannt' | 'keine' | 'meldet';
  gelesenAm: string | null;
  aktuell: GeraetMeldungZeile[];
  verlauf: GeraetMeldungZeile[];
}

export type GeraetMeldetTon = 'ok' | 'warn' | 'stoerung' | 'unbekannt' | 'wartet';

export interface GeraetMeldetSicht {
  ton: GeraetMeldetTon;
  /** Die Zeile mit dem Punkt: „Keine Störung gemeldet“. */
  status: string;
  satz: string;
  aktuell: GeraetMeldungZeile[];
  verlauf: GeraetMeldungZeile[];
  gelesenAm: string | null;
}

/** Fasst die Antworten der Komponenten einer Geräteseite zusammen; `null`, wenn die Box nichts davon liest. */
export function geraetMeldetSicht(antworten: readonly GeraetMeldetAntwort[], jetzt: Date): GeraetMeldetSicht | null {
  const gelesen = antworten.filter((a) => a.status !== 'nicht_gelesen');
  if (gelesen.length === 0) return null;
  const aktuell = gelesen.flatMap((a) => a.aktuell);
  const verlauf = gelesen.flatMap((a) => a.verlauf).sort((a, b) => b.von.localeCompare(a.von));
  const wartet = gelesen.filter((a) => a.status === 'wartet_auf_box').length;
  if (wartet === gelesen.length) {
    return {
      ton: 'wartet',
      status: 'Noch keine Meldungen',
      satz: 'Die Box liest die Meldungen des Wechselrichters mit ihrem nächsten Update.',
      aktuell: [],
      verlauf: [],
      gelesenAm: null,
    };
  }
  const unbekannt = gelesen.some((a) => a.status === 'unbekannt' || a.status === 'wartet_auf_box');
  const stamps = gelesen.map((a) => a.gelesenAm).filter((x): x is string => Boolean(x)).sort();
  const gelesenAm = stamps.length > 0 ? stamps[stamps.length - 1] : null;

  if (aktuell.length > 0) {
    const stoerung = aktuell.some((z) => z.lage === 'stoerung');
    return {
      ton: stoerung ? 'stoerung' : 'warn',
      status: stoerung ? 'Das Gerät meldet eine Störung' : 'Das Gerät meldet einen Hinweis',
      satz: unbekannt
        ? 'Nicht jedes Wort des Geräts war zuletzt lesbar; die Liste zeigt, was bekannt ist.'
        : 'Der Wechselrichter meldet es selbst. Ursache und nächster Schritt stehen darunter.',
      aktuell,
      verlauf,
      gelesenAm,
    };
  }
  if (unbekannt) {
    return {
      ton: 'unbekannt',
      status: 'Stand unbekannt',
      satz: gelesenAm
        ? `Der Wechselrichter hat sich zuletzt ${wann(gelesenAm, jetzt)} gemeldet. Ohne frische Meldung kann VoltPilot nicht sagen, dass alles in Ordnung ist.`
        : 'Vom Wechselrichter liegt noch keine Meldung vor. Ohne sie kann VoltPilot nicht sagen, dass alles in Ordnung ist.',
      aktuell,
      verlauf,
      gelesenAm,
    };
  }
  return {
    ton: 'ok',
    status: 'Keine Störung gemeldet',
    satz: 'Der Wechselrichter selbst sieht keinen Fehler.',
    aktuell,
    verlauf,
    gelesenAm,
  };
}

const TAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const zwei = (n: number) => String(n).padStart(2, '0');
const uhr = (d: Date) => `${zwei(d.getHours())}:${zwei(d.getMinutes())}`;
const tag = (d: Date) => `${TAGE[d.getDay()]} ${zwei(d.getDate())}.${zwei(d.getMonth() + 1)}.`;
const gleicherTag = (a: Date, b: Date) => a.toDateString() === b.toDateString();

function wann(iso: string, jetzt: Date): string {
  const d = new Date(iso);
  return gleicherTag(d, jetzt) ? `um ${uhr(d)} Uhr` : `am ${tag(d)} um ${uhr(d)} Uhr`;
}

/** „Sa 13.06. · 13:02 bis 13:09 Uhr“ oder „seit Sa 13.06. · 13:02 Uhr“, solange sie anliegt. */
export function zeitraumText(zeile: Pick<GeraetMeldungZeile, 'von' | 'bis'>): string {
  const von = new Date(zeile.von);
  if (!zeile.bis) return `seit ${tag(von)} · ${uhr(von)} Uhr`;
  const bis = new Date(zeile.bis);
  return gleicherTag(von, bis)
    ? `${tag(von)} · ${uhr(von)} bis ${uhr(bis)} Uhr`
    : `${tag(von)} · ${uhr(von)} Uhr bis ${tag(bis)} · ${uhr(bis)} Uhr`;
}

/** Die kleine Zeile mit dem Herstellertext - oder, wo es keinen gibt, nur Wort und Code. */
export function herstellerZeile(zeile: GeraetMeldungZeile): string {
  return `Meldung des Herstellers: ${zeile.herstellertext ?? `${zeile.wortAnzeige}, Code ${zeile.code}`}`;
}

/** Der Titel der Meldung; ohne Eintrag in der Tabelle sagt er ehrlich, dass es keinen Klartext gibt. */
export function meldungTitel(zeile: GeraetMeldungZeile): string {
  return zeile.titel ?? 'Meldung ohne Klartext';
}
