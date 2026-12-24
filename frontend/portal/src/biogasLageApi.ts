/**
 * Die Biogas-Lage einer Anlage (`GET /sites/{id}/biogas`) und der Eintrag von Namen (Behälter, Antriebe) und Motorgrenze
 * (`PUT /geraete/{id}/anlagensteuerung/biogas`, Schritt Biogas im Assistenten). Eigenes Modul wie `biogasBefundApi.ts`;
 * Bühnen patchen dieses Objekt. Jeder Wert trägt sein Alter: `wert === null` heißt unbekannt (nie 0), `aktuell === false`
 * heißt, die Probe ist älter als die Frische des Biogas-Bilds.
 */
import { request } from './api';

export interface BiogasWert {
  wert: number | null;
  gemessenAm: string | null;
  aktuell: boolean;
}

export interface BiogasGas {
  methan: BiogasWert;
  co2: BiogasWert;
  sauerstoff: BiogasWert;
  schwefelwasserstoff: BiogasWert;
  /** Sekunden, die die Gasanalyse beim Lesen alt war. */
  analyseAlterS: BiogasWert;
  fackel: BiogasWert;
  fackelStunden: BiogasWert;
  fackelStarts: BiogasWert;
  gasBits: BiogasWert;
  speicherdruck: BiogasWert;
  /** Füllstand des Gasspeichers in %; nur mit gültigem Bit des Erzeuger-Bilds. */
  gasspeicher: BiogasWert;
}

export interface BiogasBehaelter {
  nr: number;
  /** 1 Fermenter, 2 Nachgärer, 3 Gärrestlager, 4 Faulturm (Vertrag Biogas-Bild). */
  art: number | null;
  name: string | null;
  temperatur: BiogasWert;
  sollTemperatur: BiogasWert;
  fuellstand: BiogasWert;
  volumen: BiogasWert;
  bits: BiogasWert;
  /** Die mittleren 90 % der letzten sieben Tage; leer, solange weniger als ein Tag Daten vorliegt. */
  ueblich: { von: number; bis: number } | null;
}

export interface BiogasAntrieb {
  nr: number;
  /** 1 Rührwerk, 2 Pumpe, 3 Gasgebläse, 4 Eintrag. */
  art: number | null;
  name: string | null;
  behaelter: number | null;
  /** 0 aus, 1 läuft, 2 Pause, 3 Störung, 4 Hand. */
  zustand: BiogasWert;
  strom: BiogasWert;
  laufzeitHeute: BiogasWert;
}

export interface BiogasMotor {
  nr: number;
  /** Die Einheit (TE-Nummer) des Motors im Erzeuger-Bild. */
  einheit: number | null;
  /** Der Name der Einheit `einheit` wie in ihrer Motorzeile; `null` nur, wenn das Bild keine Einheit nennt. */
  name: string | null;
  kuehlwasser: BiogasWert;
  abgas: BiogasWert;
  oeldruck: BiogasWert;
  betriebsstunden: BiogasWert;
  starts: BiogasWert;
  energie: BiogasWert;
  wartung: BiogasWert;
  fehler: number[];
}

export interface BiogasLage {
  geraetId: string | null;
  /** Die Anlagensteuerung hat ein Biogas-Bild gesendet. */
  vorhanden: boolean;
  stand: 'aktuell' | 'veraltet' | 'keine_daten';
  gemessenAm: string | null;
  /** Die eingetragene Motorgrenze für Schwefelwasserstoff in ppm. */
  h2sGrenzePpm: number | null;
  gas: BiogasGas | null;
  behaelter: BiogasBehaelter[];
  antriebe: BiogasAntrieb[];
  motoren: BiogasMotor[];
}

/** Namen je Abschnitt (`b` Behälter, `a` Antriebe) und Nummer ab 1; ein Motor heißt wie seine Einheit. */
export interface BiogasEinrichten {
  h2sGrenzePpm: number | null;
  namen: { b?: Record<string, string>; a?: Record<string, string> };
}

/** Ein Wert der Tageskurve; ein Viertelstunden-Eimer ohne gute Probe fehlt, nie 0. */
export interface BiogasPunkt {
  zeit: string;
  wert: number;
}

/** Temperatur und Füllstand eines Behälters seit Mitternacht (Berliner Zeit) in Viertelstunden. */
export interface BiogasBehaelterHeute {
  nr: number;
  von: string;
  bis: string;
  temperatur: BiogasPunkt[];
  fuellstand: BiogasPunkt[];
}

export const biogasLageApi = {
  behaelterHeute: (siteId: string, nr: number) => request<BiogasBehaelterHeute>(`/api/v1/sites/${siteId}/biogas/behaelter/${nr}/heute`),
  lage: (siteId: string) => request<BiogasLage>(`/api/v1/sites/${siteId}/biogas`),
  einrichten: (geraetId: string, e: BiogasEinrichten) =>
    request<BiogasLage>(`/api/v1/geraete/${geraetId}/anlagensteuerung/biogas`, { method: 'PUT', body: JSON.stringify(e) }),
};
