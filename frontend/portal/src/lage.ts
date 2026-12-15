/**
 * Die EINE Lage der Anlage in Kundensprache („Live zuerst, der Rest kommt nach“, Konzept
 * `vp-live-trotz-nachlieferung`, E1–E5 = A; `docs/agents/root/lage-der-anlage.md`).
 *
 * Was los ist, rechnet der Server aus ({@link Lage}). Hier stehen die Wörter dazu: Abzeichen, Streifen, Chip,
 * Zustandszeile, Verlauf, Listen. Kein Baustein vergleicht mehr selbst eine Messzeit mit der Uhr, um etwas über die
 * ANLAGE zu behaupten; nur wie alt eine gezeigte Zahl ist, sagt weiter `datenAlter.ts`.
 *
 * Die sechste Lage, „Keine Verbindung“, kann nur der Browser selbst sehen: seine Abrufe scheitern
 * (`LageKontext.tsx`).
 *
 * Drei Regeln für jeden Satz: eine Restzeit ist gemessen und heißt „etwa“; Vollständigkeit wird nie versprochen
 * („bis 06:24 Uhr sind sie da“, nicht „alles kommt an“); „Ihre Anlage läuft weiter“ heißt nur, dass sie nicht an
 * unserer Cloud hängt.
 */
import type { Lage, LageZustand } from './api';
import { standTime } from './datenAlter';
import { NBSP, ortsUhrzeit } from './format';

/** Was der Kunde gerade zu sehen bekommt. `keine_verbindung` schlägt alles: dann ist auch die Lage selbst alt. */
export type LageArt = LageZustand | 'keine_verbindung';

/** Die Lage samt dem, was der Browser über seine eigene Verbindung weiß. */
export interface LageBild {
  art: LageArt;
  /** Die letzte Antwort des Servers; bei `keine_verbindung` der Stand von damals, sonst nie `null`. */
  lage: Lage | null;
  /** Nur bei `keine_verbindung`: wann VoltPilot zuletzt geantwortet hat. */
  letzteAntwort: string | null;
}

const BEKANNT: readonly LageZustand[] = [
  'aktuell',
  'holt_auf',
  'werte_fehlen',
  'box_nicht_verbunden',
  'stoerung_voltpilot',
];

/**
 * @param ohneVerbindungSeit wann VoltPilot zuletzt geantwortet hat, solange Abrufe scheitern; sonst `null`
 * @returns `null` = keine Aussage, alles bleibt wie ohne Lage (älterer Server, neue Anlage, unbekanntes Wort)
 */
export function lageBild(lage: Lage | null | undefined, ohneVerbindungSeit: string | null = null): LageBild | null {
  if (ohneVerbindungSeit) return { art: 'keine_verbindung', lage: lage ?? null, letzteAntwort: ohneVerbindungSeit };
  if (!lage || !BEKANNT.includes(lage.zustand)) return null;
  return { art: lage.zustand, lage, letzteAntwort: null };
}

/** Etwas ist los: die Anlage ist nicht „aktuell“. Dann spricht die Lage, und die alten Einzelurteile schweigen. */
export function lageSpricht(bild: LageBild | null | undefined): bild is LageBild {
  return bild != null && bild.art !== 'aktuell';
}

/** Blau = es wird gerade gut, niemand muss etwas tun; Orange = etwas ist unterbrochen. */
export type LageTon = 'nachlieferung' | 'warn';

export function lageTon(art: LageArt): LageTon {
  return art === 'holt_auf' ? 'nachlieferung' : 'warn';
}

const WORT: Record<Exclude<LageArt, 'aktuell'>, string> = {
  holt_auf: 'Liefert Werte nach',
  werte_fehlen: 'Werte fehlen',
  box_nicht_verbunden: 'Box nicht verbunden',
  stoerung_voltpilot: 'Störung bei VoltPilot',
  keine_verbindung: 'Keine Verbindung',
};

/** Das eine Wort der Lage: im Abzeichen, in der Zustandszeile und in jeder Liste dasselbe. */
export function lageWort(art: LageArt): string | null {
  return art === 'aktuell' ? null : WORT[art];
}

/** Die Lage fürs Abzeichen und die Zustandszeile: ein Wort und der Satz dazu, ohne dass sie eine Uhr brauchen. */
export interface LageAnsage {
  art: Exclude<LageArt, 'aktuell'>;
  ton: LageTon;
  wort: string;
  satz: string;
}

export function lageAnsage(bild: LageBild | null | undefined, now: Date): LageAnsage | null {
  const zeile = lageZeile(bild, now);
  if (!lageSpricht(bild) || zeile == null) return null;
  const art = bild.art as Exclude<LageArt, 'aktuell'>;
  return { art, ton: lageTon(art), wort: WORT[art], satz: `${zeile.charAt(0).toUpperCase()}${zeile.slice(1)}` };
}

/** „etwa 7 Minuten“; ab einer Stunde auf halbe Stunden, weil eine genauere Zahl nicht zu halten wäre. */
export function restText(minuten: number, kurz = false): string {
  if (minuten < 60) return `etwa ${minuten}${NBSP}${kurz ? 'Min.' : minuten === 1 ? 'Minute' : 'Minuten'}`;
  const halbe = Math.round(minuten / 30) / 2;
  const zahl = halbe.toLocaleString('de-DE');
  return `etwa ${zahl}${NBSP}${kurz ? 'Std.' : halbe === 1 ? 'Stunde' : 'Stunden'}`;
}

/** Die Uhrzeit ohne „Uhr“, für Enden einer Leiste; an einem anderen Tag mit Datum. */
function knappeZeit(iso: string, now: Date): string {
  const d = new Date(iso);
  const tag = d.toDateString() === now.toDateString() ? '' : `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} `;
  return `${tag}${ortsUhrzeit(d)}`;
}

/** Was hinter dem Link des Streifens liegt. */
export type LageAktion = 'erklaeren' | 'neu_versuchen';

export interface LageStreifen {
  art: Exclude<LageArt, 'aktuell'>;
  ton: LageTon;
  titel: string;
  text: string;
  /** Am Telefon: derselbe Inhalt in einem Satz. Ohne Angabe gilt `text`. */
  textKurz?: string;
  /** Von wo bis wo nachgeliefert wird und wie weit es ist (0–100). */
  fortschritt?: { von: string; bis: string; prozent: number };
  aktion: { wort: string; art: LageAktion };
}

const QUELLE: Record<NonNullable<Lage['quelle']>, string> = {
  wechselrichter: 'vom Wechselrichter',
  anlagensteuerung: 'von der Anlagensteuerung',
  geraete: 'von den Geräten',
};

/** Von wann die Werte sind, die ohne Verbindung noch zu sehen sind: die jüngsten der letzten Antwort. */
export function standOhneVerbindung(bild: LageBild): string | null {
  const zeiten = [bild.lage?.standBis, bild.lage?.jetzt?.ts].filter((t): t is string => t != null);
  return zeiten.length > 0 ? zeiten.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a)) : bild.letzteAntwort;
}

/** Der Streifen unter dem Titel (E1 = A); `null`, solange nichts los ist. */
export function lageStreifen(bild: LageBild | null | undefined, now: Date): LageStreifen | null {
  if (!lageSpricht(bild)) return null;
  const l = bild.lage;
  const stand = standTime(l?.standBis, now);
  switch (bild.art) {
    case 'holt_auf': {
      const rest = l?.restMinuten != null ? restText(l.restMinuten) : null;
      const live = l?.jetzt != null;
      const folgt = rest
        ? `Verlauf und Tagessummen sind in ${rest} wieder aktuell.`
        : 'Verlauf und Tagessummen folgen.';
      const folgtKurz = rest ? `Verlauf und Summen in ${rest}.` : 'Verlauf und Summen folgen.';
      return {
        art: bild.art,
        ton: 'nachlieferung',
        titel: `Ihre Anlage liefert Werte nach – bis ${stand} sind sie da.`,
        text: `${live ? 'Was gerade passiert, sehen Sie unten live.' : 'Die aktuellen Werte folgen zum Schluss.'} ${folgt}`,
        textKurz: live ? `Live-Werte sind aktuell, ${folgtKurz}` : `Die aktuellen Werte folgen zum Schluss, ${folgtKurz}`,
        fortschritt: fortschritt(l, now),
        aktion: { wort: 'Was ist passiert?', art: 'erklaeren' },
      };
    }
    case 'werte_fehlen':
      return {
        art: bild.art,
        ton: 'warn',
        titel: l?.quelle
          ? `Ihre Box ist verbunden, bekommt aber seit ${stand} keine Werte ${QUELLE[l.quelle]}.`
          : `Ihre Box ist verbunden, seit ${stand} kommen aber keine neuen Werte an.`,
        text: 'Für diese Zeit gibt es keine Messwerte. Ob Ihre Anlage selbst läuft, kann VoltPilot gerade nicht sehen.',
        aktion: { wort: 'So prüfen Sie die Verbindung', art: 'erklaeren' },
      };
    case 'box_nicht_verbunden': {
      const seit = standTime(l?.seit, now);
      return {
        art: bild.art,
        ton: 'warn',
        titel: seit ? `Ihre Box ist seit ${seit} nicht verbunden.` : 'Ihre Box ist nicht verbunden.',
        text:
          'Meist ist das Internet oder der Strom an der Box unterbrochen. Solange sie Strom hat, misst sie weiter und '
          + 'liefert die Werte nach, sobald sie wieder verbunden ist.',
        aktion: { wort: 'So prüfen Sie die Box', art: 'erklaeren' },
      };
    }
    case 'stoerung_voltpilot':
      return {
        art: bild.art,
        ton: 'warn',
        titel: 'Bei VoltPilot ist gerade eine Störung. Ihre Anlage läuft weiter.',
        text:
          'Wir arbeiten daran, Sie müssen nichts tun. Ihre Box misst weiter und liefert die Werte danach nach.'
          + (stand ? (l?.jetzt ? ` Verlauf und Tagessummen reichen bis ${stand}.` : ` Letzter Stand: ${stand}.`) : ''),
        aktion: { wort: 'Was heißt das für meine Anlage?', art: 'erklaeren' },
      };
    case 'keine_verbindung': {
      const zuletzt = standTime(standOhneVerbindung(bild), now);
      return {
        art: bild.art,
        ton: 'warn',
        titel: `Keine Verbindung zu VoltPilot.${zuletzt ? ` Sie sehen den Stand von ${zuletzt}.` : ''}`,
        text: 'Die Seite versucht es von selbst weiter. Ihre Anlage ist davon nicht betroffen.',
        aktion: { wort: 'Jetzt neu versuchen', art: 'neu_versuchen' },
      };
    }
    default:
      return null;
  }
}

/** Ohne Anfang oder ohne eine echte Spanne gibt es keinen Balken. */
function fortschritt(l: Lage | null, now: Date): LageStreifen['fortschritt'] {
  if (!l?.von) return undefined;
  const von = Date.parse(l.von);
  const bis = now.getTime();
  const stand = Date.parse(l.standBis);
  if (!(bis > von) || !(stand >= von)) return undefined;
  return {
    von: knappeZeit(l.von, now),
    bis: knappeZeit(now.toISOString(), now),
    prozent: Math.min(100, Math.round(((stand - von) / (bis - von)) * 100)),
  };
}

/** Das Blatt hinter dem Streifen. */
export interface LageErklaerung {
  titel: string;
  satz: string;
  /** Was nacheinander geschah (`zeit`), oder was zu prüfen ist (ohne `zeit`, der Reihe nach). */
  zeilen: { zeit?: string; text: string; ton: 'warn' | 'ruhig' | 'nachlieferung' }[];
  fuss: string | null;
}

export function lageErklaerung(bild: LageBild | null | undefined, now: Date): LageErklaerung | null {
  if (!lageSpricht(bild)) return null;
  const l = bild.lage;
  const stand = standTime(l?.standBis, now);
  switch (bild.art) {
    case 'holt_auf': {
      const was =
        l?.ursache === 'voltpilot'
          ? 'VoltPilot konnte wegen einer Störung keine Werte mehr annehmen.'
          : l?.ursache === 'verbindung'
            ? 'Ihre Box war nicht mehr mit VoltPilot verbunden.'
            : 'Ab hier kamen keine Werte mehr bei VoltPilot an.';
      return {
        titel: 'Was ist passiert?',
        satz: 'Ihre Anlage läuft auch ohne Verbindung zu uns. Nur die Werte kamen nicht an.',
        zeilen: [
          ...(l?.von ? [{ zeit: knappeZeit(l.von, now), text: was, ton: 'warn' as const }] : []),
          ...(l?.seit
            ? [{
                zeit: `bis ${knappeZeit(l.seit, now)}`,
                text: 'Ihre Box hat weiter gemessen und die Werte aufgehoben.',
                ton: 'ruhig' as const,
              }]
            : []),
          {
            zeit: 'jetzt',
            text: `Die Box liefert nach, die ältesten Werte zuerst. Bis ${stand} sind sie da.`,
            ton: 'nachlieferung',
          },
        ],
        fuss: 'Fehlt danach noch etwas, steht es im Verlauf als Datenlücke.',
      };
    }
    case 'werte_fehlen': {
      const geraet =
        l?.quelle === 'wechselrichter' ? 'der Wechselrichter' : l?.quelle === 'anlagensteuerung' ? 'die Anlagensteuerung' : 'das Gerät';
      const gross = geraet.charAt(0).toUpperCase() + geraet.slice(1);
      return {
        titel: 'So prüfen Sie die Verbindung',
        satz: 'Die Box selbst ist mit VoltPilot verbunden. Es fehlt die Strecke zwischen der Box und der Anlage.',
        zeilen: [
          { text: `Ist ${geraet} eingeschaltet? ${gross} meldet sich ohne Strom nicht.`, ton: 'ruhig' },
          { text: 'Stecken die Netzwerkkabel fest, oder ist das WLAN noch da?', ton: 'ruhig' },
          {
            text: 'Wurde am Netzwerk etwas geändert, zum Beispiel der Router? Dann kann sich die Adresse des Geräts geändert haben.',
            ton: 'ruhig',
          },
        ],
        fuss: 'Unter „Anlage“ sehen Sie, welches Gerät sich nicht meldet. Kommen danach keine Werte, melden Sie sich bei uns.',
      };
    }
    case 'box_nicht_verbunden':
      return {
        titel: 'So prüfen Sie die Box',
        satz: 'Ihre Anlage läuft auch ohne Verbindung zu uns.',
        zeilen: [
          { text: 'Hat die Box Strom? Leuchtet keine Lampe, prüfen Sie Netzteil und Steckdose.', ton: 'ruhig' },
          { text: 'Steckt das Netzwerkkabel an der Box und am Router, oder ist das WLAN noch dasselbe?', ton: 'ruhig' },
          { text: 'Haben andere Geräte dort Internet? Wenn nicht, starten Sie den Router neu.', ton: 'ruhig' },
        ],
        fuss: 'Danach verbindet sich die Box von selbst. Kommt sie nicht wieder, melden Sie sich bei uns.',
      };
    case 'stoerung_voltpilot': {
      const seit = l?.seit ? knappeZeit(l.seit, now) : null;
      return {
        titel: 'Was heißt das für meine Anlage?',
        satz: 'Ihre Anlage hängt nicht an unserer Cloud. Die Störung liegt bei uns, nicht bei Ihnen.',
        zeilen: [
          ...(seit ? [{ zeit: `seit ${seit}`, text: 'VoltPilot kann keine neuen Werte annehmen.', ton: 'warn' as const }] : []),
          { zeit: 'jetzt', text: 'Ihre Box misst weiter und hebt die Werte auf.', ton: 'ruhig' },
          { zeit: 'danach', text: 'Die Box liefert die Werte nach, die ältesten zuerst.', ton: 'nachlieferung' },
        ],
        fuss: 'Sie müssen nichts tun. Dieser Hinweis verschwindet von selbst, sobald wieder Werte ankommen.',
      };
    }
    default:
      return null;
  }
}

/** Die Zeile in Listen mehrerer Anlagen: „liefert Werte nach · bis 06:24 Uhr“. */
export function lageZeile(bild: LageBild | null | undefined, now: Date): string | null {
  if (!lageSpricht(bild)) return null;
  const l = bild.lage;
  const stand = standTime(l?.standBis, now);
  switch (bild.art) {
    case 'holt_auf':
      return `liefert Werte nach · bis ${stand}`;
    case 'werte_fehlen':
      return `Werte fehlen seit ${stand}`;
    case 'box_nicht_verbunden': {
      const seit = standTime(l?.seit, now);
      return seit ? `Box seit ${seit} nicht verbunden` : 'Box nicht verbunden';
    }
    case 'stoerung_voltpilot':
      return `Störung bei VoltPilot · Stand ${stand}`;
    default:
      return 'keine Verbindung zu VoltPilot';
  }
}

/** Bis wohin Verlauf und Tagessummen reichen, solange das nicht „bis jetzt“ ist. */
export interface VerlaufStand {
  /** Ende der jüngsten gebildeten Viertelstunde. */
  bis: Date;
  /** Der Rest kommt noch. Sonst ist offen, ob es für die Zeit danach je Werte gibt. */
  folgt: boolean;
  /** „noch etwa 8 Minuten“, wenn es sich sagen lässt. */
  rest: string | null;
  restKurz: string | null;
}

/**
 * `null` = bis jetzt. Auch wenn die Werte schon wieder da sind, kann der Verlauf noch folgen: seine Viertelstunden
 * werden erst danach gebildet (`lage.verlaufBis`).
 */
export function verlaufStand(bild: LageBild | null | undefined): VerlaufStand | null {
  const l = bild?.lage;
  if (!bild) return null;
  if (bild.art === 'keine_verbindung') {
    const bis = l && l.zustand !== 'aktuell' ? l.standBis : bild.letzteAntwort;
    return bis ? { bis: new Date(bis), folgt: false, rest: null, restKurz: null } : null;
  }
  if (!l || (l.zustand === 'aktuell' && l.verlaufBis == null)) return null;
  return {
    bis: new Date(l.verlaufBis ?? l.standBis),
    folgt: l.zustand === 'aktuell' || l.zustand === 'holt_auf' || l.zustand === 'stoerung_voltpilot',
    rest: l.restMinuten == null ? null : `noch ${restText(l.restMinuten)}`,
    restKurz: l.restMinuten == null ? null : `noch ${restText(l.restMinuten, true)}`,
  };
}

/** Der Teil der Statuszeile im Verlauf, der sagt, was nach „Stand …“ noch fehlt. */
export interface VerlaufRest {
  ton: LageTon;
  /** Betont: „der Rest wird nachgeliefert“. */
  text: string;
  zusatz: string | null;
}

/** `null`, wenn der Zeitraum ganz gemessen ist oder vor der offenen Zeit endet (`bisEnde`). */
export function verlaufRest(
  bild: LageBild | null | undefined,
  now: Date,
  kurz: boolean,
  bisEnde: string | null | undefined,
): VerlaufRest | null {
  const stand = verlaufStand(bild);
  if (!bild || !stand || (bisEnde != null && new Date(bisEnde) <= stand.bis)) return null;
  if (bild.art === 'stoerung_voltpilot') {
    return { ton: 'warn', text: WORT.stoerung_voltpilot, zusatz: kurz ? 'der Rest folgt' : 'der Rest wird danach nachgeliefert' };
  }
  if (stand.folgt) {
    return {
      ton: 'nachlieferung',
      text: kurz ? 'der Rest folgt' : 'der Rest wird nachgeliefert',
      zusatz: kurz ? stand.restKurz : stand.rest,
    };
  }
  return { ton: 'warn', text: lageZeile(bild, now) ?? 'Werte fehlen', zusatz: null };
}
