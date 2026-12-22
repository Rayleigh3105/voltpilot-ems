/**
 * Die fiktive Woche des Heizstabs „Warmwasser" auf Hof Seewiesen, 16. bis 22. Dezember 2026 - dieselbe, die die
 * Konzeptkarte der Verlauf-Karte zeigt (Dienstag 22.: 3 h 03 min, davon 45 min von Hand; 29 min ohne Daten).
 * Gebaut wie die Route sie liefert: Abschnitte je Phasenmenge, Summen vom "Server" (hier die Fixture), 2,0 kW je Phase.
 * Dezember = MEZ (UTC+1), die Zeiten stehen als Berliner Uhrzeit.
 */
import { tagVerschieben } from '../heizstabVerlauf';
import type {
  StufenVerlauf, VerlaufAbschnitt, VerlaufEreignis, VerlaufLuecke, VerlaufQuellenSumme, VerlaufSummen, VerlaufTag,
} from '../heizstabVerlauf';

export const FIXTURE_HEUTE = '2026-12-22';
export const FIXTURE_ENTITY = 'e-hz';
const KW_JE_PHASE = 2;

/** Berliner Uhrzeit eines Dezembertags als ISO-Zeitpunkt (UTC+1). */
export function zeit(tag: string, hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const [j, mo, t] = tag.split('-').map(Number);
  return new Date(Date.UTC(j, mo - 1, t, h - 1, m)).toISOString();
}

const minute = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

export interface Stueck {
  von: string;
  bis: string;
  phasen: number[];
  quelle: 'sonne' | 'hand' | 'plan';
  offen?: boolean;
  /** Der Regler-Code des Endes (die Zeile, die den Abschnitt schließt). */
  ende?: string | null;
}

function abschnitt(tag: string, s: Stueck): VerlaufAbschnitt {
  const stunden = (minute(s.bis) - minute(s.von)) / 60;
  return {
    von: zeit(tag, s.von), bis: zeit(tag, s.bis), vonMinute: minute(s.von), bisMinute: minute(s.bis),
    phasen: s.phasen, stufe: s.phasen.length, quelle: s.quelle,
    beginnReglerCode: s.quelle === 'sonne' ? 'ueberschuss' : null, beginnGrund: null,
    endeReglerCode: s.ende ?? null, endeGrund: null, offen: s.offen ?? false,
    energieKwh: Math.round(s.phasen.length * KW_JE_PHASE * stunden * 1000) / 1000,
  };
}

function summen(abschnitte: VerlaufAbschnitt[], luecken: VerlaufLuecke[]): VerlaufSummen {
  const sek = (a: { von: string; bis: string }) => (Date.parse(a.bis) - Date.parse(a.von)) / 1000;
  const jeQuelle = new Map<string, VerlaufQuellenSumme>();
  for (const a of abschnitte) {
    const q = jeQuelle.get(a.quelle!) ?? { quelle: a.quelle!, sekunden: 0, energieKwh: 0 };
    q.sekunden += sek(a);
    q.energieKwh = (q.energieKwh ?? 0) + (a.energieKwh ?? 0);
    jeQuelle.set(a.quelle!, q);
  }
  return {
    geheiztSekunden: abschnitte.reduce((s, a) => s + sek(a), 0),
    keineDatenSekunden: luecken.reduce((s, l) => s + sek(l), 0),
    energieKwh: abschnitte.reduce((s, a) => s + (a.energieKwh ?? 0), 0),
    energieVollstaendig: true,
    jePhase: [1, 2, 3].map((phase) => {
      const mit = abschnitte.filter((a) => a.phasen.includes(phase));
      return {
        phase, sekunden: mit.reduce((s, a) => s + sek(a), 0),
        energieKwh: mit.reduce((s, a) => s + KW_JE_PHASE * sek(a) / 3600, 0), jeQuelle: [],
      };
    }),
    jeQuelle: [...jeQuelle.values()],
  };
}

function tagVon(
  tag: string, stuecke: Stueck[], opt: { luecken?: VerlaufLuecke[]; ereignisse?: VerlaufEreignis[]; aufgezeichnet?: boolean } = {},
): VerlaufTag {
  const abschnitte = stuecke.map((s) => abschnitt(tag, s));
  const luecken = opt.luecken ?? [];
  return {
    tag, beginn: zeit(tag, '00:00'), ende: zeit(tag, '23:59'), stunden: 24, minuten: 1440,
    aufgezeichnet: opt.aufgezeichnet ?? true, abschnitte, luecken, ereignisse: opt.ereignisse ?? [],
    summen: summen(abschnitte, luecken),
  };
}

const sonne = (von: string, bis: string, phasen: number[], ende: string | null = 'kein_ueberschuss'): Stueck => (
  { von, bis, phasen, quelle: 'sonne', ende }
);

const DI = '2026-12-22';

const dienstag = tagVon(DI, [
  { von: '06:15', bis: '07:00', phasen: [1, 2, 3], quelle: 'hand', ende: 'ueberschuss' },
  sonne('10:52', '11:40', [1], 'ueberschuss'),
  sonne('11:40', '12:20', [1, 2]),
  sonne('12:20', '12:31', [1], 'ueberschuss'),
  { von: '12:31', bis: '13:10', phasen: [1, 2], quelle: 'sonne', offen: true },
], {
  luecken: [{
    von: zeit(DI, '03:12'), bis: zeit(DI, '03:41'), vonMinute: minute('03:12'), bisMinute: minute('03:41'),
    art: 'box_still', offen: false,
  }],
  ereignisse: [
    { zeit: zeit(DI, '06:15'), bis: null, art: 'hand_an', herkunft: 'audit', modus: 'override_started', urteil: null },
    { zeit: zeit(DI, '07:00'), bis: null, art: 'zurueck_zu_smart', herkunft: 'audit', modus: 'override_cleared', urteil: null },
  ],
});

const MI = '2026-12-16';
const SA = '2026-12-19';
const woche: VerlaufTag[] = [
  tagVon(MI, [sonne('11:00', '11:40', [1], 'ueberschuss'), sonne('11:40', '12:55', [1, 2])]),
  tagVon('2026-12-17', []),
  tagVon('2026-12-18', [sonne('10:40', '11:30', [1], 'ueberschuss'), sonne('11:30', '13:30', [1, 2])]),
  tagVon(SA, [sonne('11:30', '12:40', [1]), { von: '19:30', bis: '20:15', phasen: [1], quelle: 'hand', ende: null }]),
  tagVon('2026-12-20', [sonne('12:10', '12:40', [1])]),
  // Montag: L3 3:45 h, L1 2:22 h, L2 1:13 h - die tägliche Phasenfolge dreht sich.
  tagVon('2026-12-21', [
    sonne('10:30', '11:53', [3], 'ueberschuss'),
    sonne('11:53', '13:02', [3, 1], 'ueberschuss'),
    sonne('13:02', '14:15', [3, 1, 2]),
  ]),
  dienstag,
];

/** Die Antwort der Route für das Fenster, das auf `letzter` endet (nur die fiktive Woche ist belegt). */
export function verlaufAntwort(letzter: string = FIXTURE_HEUTE, tage: 1 | 7 = 1): StufenVerlauf {
  const ende = woche.findIndex((t) => t.tag === letzter);
  const fenster = ende < 0 ? [] : woche.slice(Math.max(0, ende - tage + 1), ende + 1);
  const leer = (tag: string) => tagVon(tag, [], { aufgezeichnet: false });
  const tageListe = fenster.length === tage ? fenster : [
    ...Array.from({ length: tage - fenster.length }, (_, i) => leer(tagVerschieben(woche[0].tag, i - (tage - fenster.length)))),
    ...fenster,
  ];
  const alle = tageListe.flatMap((t) => t.abschnitte);
  const luecken = tageListe.flatMap((t) => t.luecken);
  return {
    entityId: FIXTURE_ENTITY, von: tageListe[0].beginn, bis: tageListe[tageListe.length - 1].ende,
    aufzeichnungSeit: zeit(MI, '00:01'), phasenAnzahl: 3, phasenKw: [2, 2, 2], tage: tageListe,
    summen: summen(alle, luecken), befehleGekappt: false,
  };
}
