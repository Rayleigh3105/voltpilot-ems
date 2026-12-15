/**
 * Die sechs Lagen aus dem Konzept „Live zuerst, der Rest kommt nach“ (§4.1) als feste Antworten des Servers - für die
 * Unit-Tests und die Prüfbühnen `e2e/lage-*.tsx`. Zwei erfundene Anlagen: das Haus am Mühlbach (Werte bis 09:15 Uhr,
 * Uhr 12:30) und der Biogas-Betrieb Engelhardt am 12.12.2026 (Werte bis 06:24 Uhr, Uhr 09:33).
 */
import type { Lage, LageJetzt } from '../api';

export const LAGEN = [
  'aktuell',
  'holt_auf',
  'werte_fehlen',
  'box_nicht_verbunden',
  'stoerung_voltpilot',
  'keine_verbindung',
] as const;
export type LagenFall = (typeof LAGEN)[number];

const RUHIG: Lage = {
  zustand: 'aktuell', standBis: '', von: null, seit: null, ursache: null, restMinuten: null, quelle: null, verlaufBis: null, jetzt: null,
};

interface Anlage {
  jetzt: string;
  /** Messzeit der letzten gespeicherten Werte. */
  standBis: string;
  von: string;
  quelle: Lage['quelle'];
  ursache: Lage['ursache'];
  restMinuten: number;
  /** Wann wieder Werte eintrafen, die Box zuletzt da war, die Störung begann. */
  seit: { holt_auf: string; box_nicht_verbunden: string; stoerung_voltpilot: string };
  herzschlag: Omit<LageJetzt, 'ts'>;
}

export const HAUS: Anlage = {
  jetzt: '2026-11-07T11:30:20.000Z',
  standBis: '2026-11-07T08:15:00.000Z',
  von: '2026-11-07T06:10:00.000Z',
  quelle: 'wechselrichter',
  ursache: 'verbindung',
  restMinuten: 8,
  seit: {
    holt_auf: '2026-11-07T11:18:00.000Z',
    box_nicht_verbunden: '2026-11-07T08:16:00.000Z',
    stoerung_voltpilot: '2026-11-07T08:16:00.000Z',
  },
  herzschlag: { pvKw: 3.2, loadKw: 5.1, gridKw: 1.9, battKw: null, socPct: null },
};

export const ENGELHARDT: Anlage = {
  jetzt: '2026-12-12T08:33:20.000Z',
  standBis: '2026-12-12T05:24:00.000Z',
  von: '2026-12-11T23:27:00.000Z',
  quelle: 'anlagensteuerung',
  ursache: 'voltpilot',
  restMinuten: 8,
  seit: {
    holt_auf: '2026-12-12T08:02:00.000Z',
    box_nicht_verbunden: '2026-12-12T05:25:00.000Z',
    stoerung_voltpilot: '2026-12-12T05:25:00.000Z',
  },
  herzschlag: { pvKw: 59.7, loadKw: null, gridKw: null, battKw: null, socPct: null },
};

/** Die Antwort des Servers in dieser Lage. `keine_verbindung` sieht nur der Browser: hier steht die letzte Antwort davor. */
export function lageBeispiel(a: Anlage, fall: LagenFall): Lage {
  const jetzt = { ts: new Date(Date.parse(a.jetzt) - 8_000).toISOString(), ...a.herzschlag };
  const offen = { ...RUHIG, standBis: a.standBis, von: a.von };
  switch (fall) {
    case 'holt_auf':
      return { ...offen, zustand: 'holt_auf', seit: a.seit.holt_auf, ursache: a.ursache, restMinuten: a.restMinuten, jetzt };
    case 'werte_fehlen':
      return { ...offen, zustand: 'werte_fehlen', von: a.standBis, quelle: a.quelle };
    case 'box_nicht_verbunden':
      return { ...offen, zustand: 'box_nicht_verbunden', von: a.standBis, seit: a.seit.box_nicht_verbunden, ursache: 'verbindung' };
    case 'stoerung_voltpilot':
      return { ...offen, zustand: 'stoerung_voltpilot', von: a.standBis, seit: a.seit.stoerung_voltpilot, ursache: 'voltpilot' };
    default:
      return { ...RUHIG, standBis: new Date(Date.parse(a.jetzt) - 4_000).toISOString() };
  }
}
