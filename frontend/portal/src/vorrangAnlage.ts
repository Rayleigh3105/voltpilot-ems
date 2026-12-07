/**
 * **Vorrang an dieser Anlage** (Konzept `vp-engelhardt-dv-regelung-konzept` §5.4, E1 = A, E2 = A): an einer
 * Anlagensteuerung, deren Direktvermarkter seine Vorgabe über die VoltPilot-Box schickt (Erzeuger-Registerbild
 * `d_kanal` 3), vier Stellen in fester Reihenfolge — NOT-AUS des Netzbetreibers, Netzbetreiber, Direktvermarkter,
 * „ohne Grenze“ — je mit ihrem Wert und ob sie gerade bindet.
 *
 * Die Regel: die strengere Grenze gilt, der Netzbetreiber ist der Deckel. Wer bindet, sagt allein das Bild
 * (`quelle_p`, gedeckt von `s_bits` Bit 0); dieses Modul rechnet nichts nach, es liest. Fehlend ist keine Null: ein
 * Bitfeld ohne Wert macht seine Zeile „unbekannt“, nie „aus“. Der NOT-AUS des Netzbetreibers ist `quelle_p` 1 mit
 * `n_bits` Bit 3 (Vertrag §5) — der Not-Aus VOR ORT (`quelle_p` 5) gehört nicht hierher.
 *
 * Rein: die Komponente `components/VorrangAnDieserAnlage.tsx` rendert das Ergebnis.
 */
import type { NetzVermarktung } from './api';
import {
  bitVon,
  direktvermarkterName,
  kwText,
  netzbetreiberName,
  prozentText,
  PUNKT,
  STRICH,
  wertVon,
  type WerteJe,
} from './anlagensteuerung';

/** `d_kanal` 3: der Direktvermarkter über die VoltPilot-Box (Berichtigung vom 07.12.2026). */
export const D_KANAL_BOX = 3;

const P = {
  nbKanal: 'erzeuger.nb.n_kanal',
  nbBits: 'erzeuger.nb.n_bits',
  dvBits: 'erzeuger.dv.d_bits',
} as const;

export type VorrangStatus = 'bindet' | 'deckel' | 'ueberstimmt' | 'ruht' | 'unbekannt';

export const VORRANG_STATUS_TEXT: Record<VorrangStatus, string> = {
  bindet: 'bindet',
  deckel: 'Deckel',
  ueberstimmt: 'überstimmt',
  ruht: 'ruht',
  unbekannt: 'unbekannt',
};

export interface VorrangZeile {
  rang: 1 | 2 | 3 | 4;
  key: 'not_aus' | 'netzbetreiber' | 'direktvermarkter' | 'ohne_grenze';
  wer: string;
  /** Wer und auf welchem Weg — „N-ERGIE Netz GmbH · Leitstelle“. */
  weg: string;
  /** Der Wert jetzt; „“ bei „ohne Grenze“. */
  wert: string;
  status: VorrangStatus;
}

export interface Vorrang {
  /** „Die strengere Grenze gilt. Der Netzbetreiber ist der Deckel: …“ */
  regel: string;
  /** Die wirksame Grenze jetzt („40,0 kW“) oder `null`, wenn das Bild keine nennt. */
  wirksam: string | null;
  /** Bestimmt eine Stelle außerhalb der vier Zeilen (Wunsch eines anderen Grunds, Hand, Ersatzwert …), sagt es dieser Satz. */
  sonst: string | null;
  zeilen: VorrangZeile[];
}

const NB_WEG = ['', 'feste Grenze', 'Stufen', 'Leitstelle'];

/** Was `quelle_p` außerhalb der vier Zeilen bedeutet (Vokabular §5). */
const SONST: Record<number, string> = {
  3: 'Die Anlage regelt gerade selbst am Netzpunkt.',
  4: 'Gerade gilt eine Grenze von Hand an der Anlage.',
  5: 'Not-Aus vor Ort: die Anlage ist abgeschaltet.',
  6: 'Vom Netzbetreiber liegt keine gültige Vorgabe vor; die Steuerung fährt ihren Ersatzwert.',
};

/**
 * Der Block — oder `null`, solange die Steuerung keinen Direktvermarkter über die Box meldet (`d_kanal` ≠ 3 oder
 * unbekannt): an jeder anderen Anlage bleibt die Karte wie bisher.
 */
export function vorrangAnDieserAnlage(je: WerteJe, nv: NetzVermarktung | null | undefined): Vorrang | null {
  if (wertVon(je, PUNKT.dvKanal) !== D_KANAL_BOX) return null;

  const sGueltig = bitVon(je, PUNKT.sBits, 0);
  // Ohne gültiges s_bits sagt das Bild nicht, wer bindet - dann bindet für die Anzeige niemand.
  const quelle = sGueltig === false ? null : wertVon(je, PUNKT.quelleP);
  const grenzeW = sGueltig === false ? null : wertVon(je, PUNKT.grenze);

  const nbBits = wertVon(je, P.nbBits);
  const nbGueltig = bitVon(je, P.nbBits, 0);
  const notAus = bitVon(je, P.nbBits, 3);
  const nbProzent = nbGueltig === true ? wertVon(je, PUNKT.nbProzent) : null;
  const nbBegrenzt = notAus !== true && nbGueltig === true
    && (bitVon(je, P.nbBits, 2) === true || (nbProzent != null && nbProzent < 100));

  const dvGueltig = bitVon(je, P.dvBits, 0);
  const dvAktiv = dvGueltig === true && bitVon(je, P.dvBits, 1) === true;
  const dvStopp = dvGueltig === true && bitVon(je, P.dvBits, 2) === true;
  const dvSoll = dvGueltig === true ? wertVon(je, PUNKT.dvSoll) : null;

  const nb = netzbetreiberName(nv);
  const dv = direktvermarkterName(nv);
  const nbWeg = NB_WEG[wertVon(je, P.nbKanal) ?? 0] || 'Netzbetreiber';
  const mit = (name: string | null, weg: string) => (name ? `${name} · ${weg}` : weg);

  const nbWert = nbBits == null ? STRICH
    : notAus ? 'Abschaltung'
      : nbGueltig === false ? 'keine gültige Vorgabe'
        : nbBegrenzt ? prozentText(nbProzent)
          : 'keine Grenze';
  // Ohne `quelle_p` ist offen, wer bindet: dann sagt keine Zeile „bindet“ oder „ruht“ (nur der NOT-AUS selbst).
  const offen = quelle == null;
  const nbStatus: VorrangStatus = nbBits == null || (offen && notAus !== true) ? 'unbekannt'
    : notAus !== true && quelle === 1 ? 'bindet'
      : nbBegrenzt && quelle === 2 ? 'deckel'
        : 'ruht';

  const dvBits = wertVon(je, P.dvBits);
  const dvWert = dvBits == null ? STRICH
    : dvStopp ? 'Stopp'
      : dvAktiv ? (dvSoll == null ? 'Grenze ohne Wert' : `höchstens ${kwText(dvSoll)}`)
        : 'keine Grenze';
  const dvStatus: VorrangStatus = dvBits == null || (offen && notAus !== true) ? 'unbekannt'
    : quelle === 2 ? 'bindet'
      : (dvAktiv || dvStopp) && (quelle === 1 || notAus === true) ? 'ueberstimmt'
        : 'ruht';

  // quelle_p 0 mit einer Grenze: ein Wunsch der Box mit anderem Grund bindet (Schalt-Test, Fahrplan; Vertrag §3).
  const ohneGrenze = quelle === 0 && grenzeW == null;
  const wunschAnderenGrunds = quelle === 0 && grenzeW != null;

  const zeilen: VorrangZeile[] = [
    {
      rang: 1, key: 'not_aus', wer: 'NOT-AUS', weg: mit(nb, 'Kontakt an der Steuerung'),
      wert: notAus == null ? STRICH : notAus ? `ausgelöst – ${kwText(0)}` : 'nicht ausgelöst',
      status: notAus == null ? 'unbekannt' : notAus ? 'bindet' : 'ruht',
    },
    { rang: 2, key: 'netzbetreiber', wer: 'Netzbetreiber', weg: mit(nb, nbWeg), wert: nbWert, status: nbStatus },
    {
      rang: 3, key: 'direktvermarkter', wer: 'Direktvermarkter', weg: mit(dv, 'über die VoltPilot-Box'),
      wert: dvWert, status: dvStatus,
    },
    {
      rang: 4, key: 'ohne_grenze', wer: 'Ohne Grenze', weg: 'die Anlage darf voll erzeugen', wert: '',
      status: offen ? 'unbekannt' : ohneGrenze && notAus !== true ? 'bindet' : 'ruht',
    },
  ];

  const sonst = wunschAnderenGrunds
    ? 'Gerade bestimmt ein Wunsch der Box an einem Stellplatz die Grenze (siehe Quittung unten).'
    : quelle != null && SONST[quelle] ? SONST[quelle] : null;

  return {
    regel: `Die strengere Grenze gilt. Der Netzbetreiber ist der Deckel: ${dv ?? 'der Direktvermarkter'} kann die Anlage `
      + 'darunter senken, nie darüber heben.',
    wirksam: notAus === true ? kwText(0) : grenzeW == null ? null : kwText(grenzeW),
    sonst,
    zeilen,
  };
}
