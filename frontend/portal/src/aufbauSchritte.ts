/**
 * „Noch n Schritte" (Konzept `vp-anlage-konzept-n1` §6.10, E7, Scheibe S1): die neue Anlage führt
 * mit einer Liste statt mit drei Hinweisen und einem Platzhalter-Gerät. Reine Ableitung aus
 * vorhandenen Daten (Box-Herzschlag/Gerät, `site.tarifArt`, Einspeisevergütung, Teilnahme an
 * „Steuern & Optimieren") - kein neuer Endpunkt, keine eigene Fortschritts-Tabelle.
 *
 * Erledigte Schritte bleiben grau stehen, bis ALLE fertig sind; erst dann verschwindet die Liste
 * mit „Alles eingerichtet." (das zeigt die Fläche, nicht diese Ableitung - `fertig` reicht dafür).
 *
 * Konzept Anlagenarten P4: die Schritt-SCHLÜSSEL bleiben, die Wörter folgen der Ausstattung
 * (`ausstattungFlaechen.ts`). Ohne Solar und Speicher heißt `wechselrichter` „Anlagensteuerung
 * verbinden" (Erzeuger ohne Sonne) oder „Erstes Gerät verbinden"; bei Direktvermarktung heißt
 * `einspeisung` „Vermarktung angeben"; ohne Erzeugung entfällt er. Unbekannt: wie vorher.
 */

import { ersterGeraetSchritt, speistEin, type AusstattungStand } from './ausstattungFlaechen';

export type AufbauSchrittSchluessel =
  | 'box'
  | 'wechselrichter'
  | 'strompreis'
  | 'einspeisung'
  | 'steuerung'
  | 'netzanschluss';

export type AufbauSchrittState = 'done' | 'current' | 'todo';

export interface AufbauSchritt {
  key: AufbauSchrittSchluessel;
  label: string;
  /** Beschriftung des Knopfs an diesem Schritt; null = der Schritt führt nur per Zeilen-Tipp weiter. */
  aktion: string | null;
  state: AufbauSchrittState;
}

export interface AufbauSchritteInput {
  boxVerbunden: boolean;
  /** Ein echtes, im Portal bekanntes Gerät (keine `dev:…`-Platzhalter-Zeile) ist verbunden. */
  wechselrichterVerbunden: boolean;
  strompreisAngegeben: boolean;
  einspeisungAngegeben: boolean;
  steuerungGewaehlt: boolean;
  rolle: 'kunde' | 'installateur';
  /** Nur für Installateure (§6.10 letzter Satz): „Netzanschluss eintragen", wenn eine Wallbox geplant ist. */
  netzanschlussEintragenNoetig?: boolean;
  /** Die Ausstattung der Anlage (Route `…/ausstattung`); fehlt sie, bleiben die Wörter wie vorher. */
  ausstattung?: AusstattungStand;
  /** Veräußerungsform Direktvermarktung (`site.plantKind`): die Einspeisung ist dann eine Vermarktung. */
  direktvermarktung?: boolean;
  /** `false`: das Paket misst nur (`ebenenNav.paketFlaechen().steuerung`). */
  paketSteuert?: boolean;
}

export interface AufbauSchritteView {
  titel: string;
  schritte: AufbauSchritt[];
  /** Alle Schritte erledigt - die Fläche zeigt „Alles eingerichtet." statt der Liste. */
  fertig: boolean;
}

const LABEL: Record<AufbauSchrittSchluessel, { label: string; aktion: string | null }> = {
  box: { label: 'Box verbunden', aktion: null },
  wechselrichter: { label: 'Wechselrichter verbinden', aktion: 'Suchen' },
  strompreis: { label: 'Strompreis angeben', aktion: null },
  einspeisung: { label: 'Einspeisung angeben', aktion: null },
  steuerung: { label: 'Steuerung wählen', aktion: null },
  netzanschluss: { label: 'Netzanschluss eintragen', aktion: null },
};

export function aufbauSchritte(input: AufbauSchritteInput): AufbauSchritteView {
  const basis: { key: AufbauSchrittSchluessel; done: boolean }[] = [
    { key: 'box', done: input.boxVerbunden },
    { key: 'wechselrichter', done: input.wechselrichterVerbunden },
    { key: 'strompreis', done: input.strompreisAngegeben },
    // Ohne Erzeugung gibt es nichts einzuspeisen (Anlagenarten P4).
    ...(speistEin(input.ausstattung) ? [{ key: 'einspeisung' as const, done: input.einspeisungAngegeben }] : []),
    // Ein gelesener Speicher macht aus einem Messpaket keinen Steuer-Kunden: der Schritt fehlt ganz, auch nicht als erledigt.
    ...(input.paketSteuert === false ? [] : [{ key: 'steuerung' as const, done: input.steuerungGewaehlt }]),
  ];
  if (input.rolle === 'installateur' && input.netzanschlussEintragenNoetig) {
    basis.push({ key: 'netzanschluss', done: false });
  }

  const ersterOffenerIndex = basis.findIndex((s) => !s.done);
  const offenZahl = basis.filter((s) => !s.done).length;

  const beschriftung = (k: AufbauSchrittSchluessel): string => {
    if (k === 'wechselrichter') return ersterGeraetSchritt(input.ausstattung) ?? LABEL[k].label;
    if (k === 'einspeisung' && input.direktvermarktung) return 'Vermarktung angeben';
    return LABEL[k].label;
  };
  const schritte: AufbauSchritt[] = basis.map((s, i) => ({
    key: s.key,
    label: beschriftung(s.key),
    aktion: LABEL[s.key].aktion,
    state: s.done ? 'done' : i === ersterOffenerIndex ? 'current' : 'todo',
  }));

  return {
    titel: input.rolle === 'installateur' ? 'Inbetriebnahme' : `Noch ${offenZahl} ${offenZahl === 1 ? 'Schritt' : 'Schritte'}`,
    schritte,
    fertig: ersterOffenerIndex === -1,
  };
}
