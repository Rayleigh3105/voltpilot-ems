/**
 * Die Meldungstexte, TS-Zwilling (Kunden-Alarmierung P1, Konzept vp-kunden-alarmierung-konzept §6.4).
 *
 * Die EINE Wahrheit ist `services/api/src/main/resources/wertekatalog/katalog.json`: `meldung_allgemein`
 * und je Eintrag `meldung`/`zustandsworte`. Dieser Zwilling spiegelt genau diese Teile inhaltlich,
 * `meldungsTexte.sync.test.ts` hält das fest. Gerendert wird mit `meldungsText.ts` - derselbe Text wie
 * in Mail und Push (Java `MeldungsText`), beide gegen `docs/contracts/v2/meldungs-text-vectors.json`.
 * Nicht von Hand auseinanderlaufen lassen: erst katalog.json ändern, dann hier nachziehen.
 */

export type TextVorlage = string | string[];

export interface MeldungsartTexte {
  gilt_bei: { zustaende?: string[]; herkunft?: string };
  titel: string;
  lage: TextVorlage;
  ursache?: TextVorlage;
  was_tun?: TextVorlage;
  push: TextVorlage;
  entwarnung_titel: string;
  entwarnung: TextVorlage;
  entwarnung_dauer?: TextVorlage;
}

export interface WertartTexte {
  zustandsworte?: Record<string, string>;
  meldung?: MeldungsartTexte;
}

export interface EigeneTexte {
  titel: Record<string, string>;
  lage: Record<string, string>;
  bedingung: Record<string, string>;
  wartezeit: string;
  ursache: TextVorlage;
  was_tun: TextVorlage;
  push: TextVorlage;
  entwarnung_titel: string;
  entwarnung: TextVorlage;
  entwarnung_dauer: TextVorlage;
}

export interface MeldungAllgemein {
  _hinweis: string;
  ort_ersatz: Record<string, string>;
  zustandswort_ersatz: string;
  titel: string;
  push_titel: string;
  push_zusatz: string;
  dringend_betreff: string;
  dringend_push: string;
  erinnerung_titel: string;
  erinnerung: string;
  vertretung_titel: string;
  vertretung: string;
  link_meldung: string;
  link_einstellen: string;
  kennzeichen: string;
  eigene: EigeneTexte;
}

export const MELDUNG_ALLGEMEIN: MeldungAllgemein = {
  _hinweis: 'Kunden-Alarmierung P1 (Konzept vp-kunden-alarmierung-konzept §6.4): Texte jeder Meldung. Mail, Push und Portal rendern aus DIESER Quelle - Java MeldungsText, Portal meldungsText.ts (Zwilling meldungsTexte.ts), beide gegen docs/contracts/v2/meldungs-text-vectors.json. Platzhalter in {}; ein Feld darf eine Liste von Alternativen sein, es gilt die erste, deren Platzhalter alle belegt sind. Je Eintrag: \'meldung\' (feste Meldungsart, gilt bei \'gilt_bei\') und \'zustandsworte\' (Kundenwort je Zustand/Ereignis).',
  ort_ersatz: {
    anlage: 'Ihre Anlage',
    komponente: 'Ihre Anlage',
    einheit: 'Ihre Anlage',
    messstelle: 'Ihre Messstelle',
    kennzahl: 'Ihre Kennzahl',
    energieziel: 'Ihr Energieziel',
  },
  zustandswort_ersatz: 'ein anderer Zustand',
  titel: '{ort}: {titel}',
  push_titel: '{ort} · {titel}',
  push_zusatz: 'Tippen für Einzelheiten.',
  dringend_betreff: 'Dringend: ',
  dringend_push: 'Dringend · ',
  erinnerung_titel: 'Noch offen – {titel}',
  erinnerung: 'Diese Meldung ist seit {beginn} offen und noch nicht als gesehen markiert.',
  vertretung_titel: 'Vertretung gefragt – {titel}',
  vertretung:
    'Diese dringende Meldung ist seit {beginn} offen. Niemand hat sie als gesehen markiert, darum kommt sie jetzt zu Ihnen als Vertretung.',
  link_meldung: 'Ansehen: {link}',
  link_einstellen: 'Leiser stellen oder abmelden: {link}',
  kennzeichen: 'Meldung {kennzeichen}',
  eigene: {
    titel: {
      ueber: '{wertname} über {schwelle}',
      unter: '{wertname} unter {schwelle}',
      ausserhalb: '{wertname} außerhalb von {schwelle_unten} bis {schwelle_oben}',
      keine_daten: '{wertname}: keine Daten',
      zustand: '{wertname}: {zustandswort}',
      ereignis: '{wertname}',
      periode_ueber: '{wertname} über {schwelle}',
      periode_unter: '{wertname} unter {schwelle}',
      aenderung_hoeher: '{wertname} um mehr als {prozent} gestiegen',
      aenderung_niedriger: '{wertname} um mehr als {prozent} gesunken',
      aenderung_beide: '{wertname} um mehr als {prozent} verändert',
    },
    lage: {
      ueber: '{Satzname} liegt seit {beginn} bei {wert}.',
      unter: '{Satzname} liegt seit {beginn} bei {wert}.',
      ausserhalb: '{Satzname} liegt seit {beginn} bei {wert}.',
      keine_daten: 'Seit {beginn} kommen für {satzname} keine Werte an.',
      zustand: 'Seit {beginn}: {zustandswort}.',
      ereignis: 'Seit {beginn}: {zustandswort}.',
      periode_ueber: '{Satzname}: {wert}.',
      periode_unter: '{Satzname}: {wert}.',
      aenderung_hoeher: '{Satzname}: {wert}.',
      aenderung_niedriger: '{Satzname}: {wert}.',
      aenderung_beide: '{Satzname}: {wert}.',
    },
    bedingung: {
      ueber: ' über {schwelle}',
      unter: ' unter {schwelle}',
      ausserhalb: ' außerhalb von {schwelle_unten} bis {schwelle_oben}',
      keine_daten: ' ohne Werte',
      zustand: ': {zielworte}',
      ereignis: '',
      periode_ueber: ' über {schwelle}',
      periode_unter: ' unter {schwelle}',
      aenderung_hoeher: ' mit einem Anstieg um mehr als {prozent}',
      aenderung_niedriger: ' mit einem Rückgang um mehr als {prozent}',
      aenderung_beide: ' mit einer Änderung um mehr als {prozent}',
    },
    wartezeit: ', länger als {wartezeit}',
    ursache: [
      'Ihre Überwachung „{name}“ meldet bei {wertname}{bedingung}{wartezeit}.',
      'Sie haben eingestellt: melden bei {wertname}{bedingung}{wartezeit}.',
    ],
    was_tun: 'Sehen Sie sich den Wert an. Passt die Grenze nicht mehr, ändern Sie die Überwachung unter Meldungen › Einstellen.',
    push: [
      'Aktuell {wert}.',
      'Seit {beginn}: {zustandswort}.',
      'Seit {beginn} keine Werte.',
    ],
    entwarnung_titel: '{wertname} wieder im Rahmen',
    entwarnung: 'Seit {ende} ist {satzname} wieder im gewünschten Bereich.',
    entwarnung_dauer: 'Die Abweichung dauerte {dauer}.',
  },
};

/** Je Wertart: Kundenwort je Zustand und, für feste Meldungsarten, ihre Texte. */
export const WERTART_TEXTE: Record<string, WertartTexte> = {
  "box.erreichbar": {
    zustandsworte: {
      erreichbar: 'erreichbar',
      nicht_erreichbar: 'nicht erreichbar',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['nicht_erreichbar'],
      },
      titel: 'Box meldet sich nicht',
      lage: 'Ihre VoltPilot-Box sendet seit {beginn} keine Daten.',
      ursache: 'Meist ist das Internet oder der Strom an der Box unterbrochen. Die Anlage läuft vor Ort weiter.',
      was_tun: 'Prüfen Sie, ob die Box Strom hat und Ihr Router mit dem Internet verbunden ist.',
      push: 'Seit {beginn} keine Daten.',
      entwarnung_titel: 'Box meldet sich wieder',
      entwarnung: 'Seit {ende} kommen wieder Daten.',
      entwarnung_dauer: 'Die Unterbrechung dauerte {dauer}.',
    },
  },
  "geraet.meldet_stoerung": {
    zustandsworte: {
      in_ordnung: 'meldet keine Störung',
      stoerung: 'meldet eine Störung',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['stoerung'],
      },
      titel: 'Ihr Wechselrichter meldet eine Störung',
      lage: 'Ihr Wechselrichter meldet seit {beginn} selbst eine Störung. Was er meldet, steht auf der Geräteseite unter „Das Gerät meldet“.',
      ursache: 'Der Wechselrichter überwacht sich und das Netz und meldet, wenn er etwas abgeschaltet oder begrenzt hat. Manche Meldungen verschwinden von selbst, etwa bei kurzen Netzschwankungen.',
      was_tun: 'Öffnen Sie die Geräteseite und lesen Sie unter „Das Gerät meldet“ Ursache und nächsten Schritt. Kommt die Meldung immer wieder oder bleibt sie, rufen Sie Ihren Installationsbetrieb.',
      push: 'Ihr Wechselrichter meldet seit {beginn} eine Störung.',
      entwarnung_titel: 'Wechselrichter meldet keine Störung mehr',
      entwarnung: 'Seit {ende} meldet der Wechselrichter keine Störung mehr.',
      entwarnung_dauer: 'Die Meldung stand {dauer}.',
    },
  },
  "geraet.motorsteuerung_meldet_stoerung": {
    zustandsworte: {
      in_ordnung: 'meldet keine Störung',
      stoerung: 'meldet eine Störung',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['stoerung'],
      },
      titel: 'Die Motorsteuerung meldet eine Störung',
      lage: 'Die Motorsteuerung meldet seit {beginn} selbst eine Störung: {satz}',
      ursache: 'Die Motorsteuerung überwacht den Motor und meldet, wenn eine Überwachung ausgelöst oder der Motor abgeschaltet hat. Die Schutzeinrichtungen der Anlage handeln selbst, VoltPilot greift nicht ein.',
      was_tun: 'Öffnen Sie die Seite des Motors und lesen Sie unter „Das Gerät meldet“ Ursache und nächsten Schritt. Kommt die Meldung immer wieder oder bleibt sie, rufen Sie Ihren Installationsbetrieb oder den Service Ihres Motors.',
      push: 'Die Motorsteuerung meldet seit {beginn} eine Störung.',
      entwarnung_titel: 'Motorsteuerung meldet keine Störung mehr',
      entwarnung: 'Seit {ende} meldet die Motorsteuerung keine Störung mehr.',
      entwarnung_dauer: 'Die Meldung stand {dauer}.',
    },
  },
  "datenquelle.liefert_daten": {
    zustandsworte: {
      ok: 'liefert Daten',
      stale: 'liefert keine Daten',
      never: 'liefert noch keine Daten',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['stale', 'never'],
      },
      titel: 'Gerät liefert keine Daten',
      lage: [
        'Seit {beginn} fehlen Daten. {satz}',
        'Ein Gerät an Ihrer Anlage liefert seit {beginn} keine Daten.',
      ],
      ursache: 'Meist ist das Gerät ausgeschaltet oder seine Verbindung zur Box unterbrochen.',
      was_tun: 'Prüfen Sie, ob das Gerät eingeschaltet und mit der Box verbunden ist.',
      push: 'Seit {beginn} fehlen Daten eines Geräts.',
      entwarnung_titel: 'Gerät liefert wieder Daten',
      entwarnung: 'Seit {ende} kommen wieder Daten.',
      entwarnung_dauer: 'Die Lücke dauerte {dauer}.',
    },
  },
  "box.luecke": {
    zustandsworte: {
      data_gap: 'Datenlücke',
    },
  },
  "box.neustarts": {
    zustandsworte: {
      box_restart: 'Neustart der Box',
    },
  },
  "anlage.preis.jetzt": {
    meldung: {
      gilt_bei: {
        herkunft: 'ab_werk',
      },
      titel: 'Strom gerade günstig',
      lage: 'Der Börsenpreis liegt seit {beginn} bei {wert}, unter dem Schnitt der letzten 30 Tage ({schwelle}).',
      ursache: 'Meist gibt es gerade viel Wind- oder Sonnenstrom im Netz.',
      was_tun: 'Haben Sie einen dynamischen Stromtarif, lohnt es sich jetzt, Waschmaschine, Spülmaschine oder das Laden des Autos zu starten.',
      push: 'Börsenpreis {wert}, günstiger als üblich.',
      entwarnung_titel: 'Strom nicht mehr günstig',
      entwarnung: 'Seit {ende} liegt der Börsenpreis wieder über dem Schnitt der letzten 30 Tage.',
      entwarnung_dauer: 'Die günstige Zeit dauerte {dauer}.',
    },
  },
  "anlage.netz.lastspitze_laufend": {
    meldung: {
      gilt_bei: {
        herkunft: 'ab_werk',
      },
      titel: 'Lastspitze droht',
      lage: 'Das laufende Viertelstunden-Mittel des Netzbezugs liegt seit {beginn} bei {wert}, über der Warnschwelle von {schwelle}.',
      ursache: 'Die Warnschwelle liegt bei 95 % der bisher höchsten Spitze in diesem Abrechnungszeitraum; eine neue Spitze erhöht den Leistungspreis.',
      was_tun: 'Schalten Sie große Verbraucher jetzt ab oder verschieben Sie sie, bis die Viertelstunde vorbei ist.',
      push: 'Netzbezug {wert} – große Verbraucher jetzt abschalten.',
      entwarnung_titel: 'Viertelstunden-Mittel wieder unter der Warnschwelle',
      entwarnung: 'Seit {ende} liegt das Viertelstunden-Mittel wieder unter der Warnschwelle.',
      entwarnung_dauer: 'Die Lage dauerte {dauer}.',
    },
  },
  "hochlast.grenze": {
    zustandsworte: {
      haelt: 'wird gehalten',
      knapp: 'wird knapp',
      gerissen: 'überschritten',
      nicht_aktiv: 'nicht gehalten',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['knapp', 'gerissen', 'nicht_aktiv'],
      },
      titel: 'Grenze in der Hochlastzeit in Gefahr',
      lage: [
        '{satz}',
        'Die Grenze für den Netzbezug in der Hochlastzeit ist seit {beginn} in Gefahr.',
      ],
      ursache: 'Die Last ist höher oder hält länger an, als der Speicher ausgleichen kann, oder die Box steuert den Speicher gerade nicht.',
      was_tun: 'Schalten Sie große Verbraucher ab oder verschieben Sie sie bis nach der Hochlastzeit.',
      push: 'Hochlastzeit: große Verbraucher jetzt abschalten (seit {beginn}).',
      entwarnung_titel: 'Grenze in der Hochlastzeit wieder sicher',
      entwarnung: 'Seit {ende} ist die Grenze für den Netzbezug nicht mehr in Gefahr.',
      entwarnung_dauer: 'Die Lage dauerte {dauer}.',
    },
  },
  "energieziel.kurs": {
    zustandsworte: {
      noch_keine_aussage: 'noch keine Aussage',
      auf_kurs: 'auf Kurs',
      knapp_dahinter: 'knapp dahinter',
      nicht_auf_kurs: 'nicht auf Kurs',
    },
  },
  "messstelle.beobachtung": {
    zustandsworte: {
      liefert: 'liefert Werte',
      liefert_nicht_seit: 'liefert keine Werte',
      wartet_auf_erste_daten: 'wartet auf erste Werte',
      keine_datenquelle: 'ohne Datenquelle',
    },
  },
  "messstelle.monat_unvollstaendig": {
    zustandsworte: {
      vollstaendig: 'vollständig',
      unvollstaendig: 'unvollständig',
    },
  },
  "erzeuger.fernsteuerung_nicht_bereit": {
    zustandsworte: {
      bereit: 'bereit',
      nicht_bereit: 'nicht bereit',
      kein_direktvermarkter: 'kein Direktvermarkter',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['nicht_bereit'],
      },
      titel: 'Fernsteuerung nicht bereit',
      lage: [
        'Seit {beginn}: {satz}',
        'Eine Erzeugungseinheit ist seit {beginn} nicht bereit für den Direktvermarkter.',
      ],
      ursache: 'Solange die Einheit nicht bereit ist, kann der Direktvermarkter sie nicht steuern; das kann Erlöse kosten.',
      was_tun: 'Prüfen Sie die Einheit vor Ort. Hält das an, sagen Sie Ihrem Installateur Bescheid.',
      push: 'Seit {beginn} nicht bereit für den Direktvermarkter.',
      entwarnung_titel: 'Fernsteuerung wieder bereit',
      entwarnung: 'Seit {ende} ist die Einheit wieder bereit für den Direktvermarkter.',
      entwarnung_dauer: 'Das dauerte {dauer}.',
    },
  },
  "erzeuger.daten_veraltet": {
    zustandsworte: {
      aktuell: 'aktuell',
      veraltet: 'veraltet',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['veraltet'],
      },
      titel: 'Anlagensteuerung liefert keine aktuellen Werte',
      lage: [
        'Seit {beginn}: {satz}',
        'Die Anlagensteuerung liefert seit {beginn} keine aktuellen Werte.',
      ],
      ursache: 'Meist ist die Verbindung zwischen Box und Anlagensteuerung unterbrochen.',
      was_tun: 'Prüfen Sie Strom und Netzwerkkabel der Anlagensteuerung. Hält das an, sagen Sie Ihrem Installateur Bescheid.',
      push: 'Seit {beginn} keine aktuellen Werte.',
      entwarnung_titel: 'Anlagensteuerung liefert wieder aktuelle Werte',
      entwarnung: 'Seit {ende} kommen wieder aktuelle Werte.',
      entwarnung_dauer: 'Das dauerte {dauer}.',
    },
  },
  "erzeuger.anlage_folgt_nicht": {
    zustandsworte: {
      folgt: 'folgt der Vorgabe',
      folgt_nicht: 'folgt der Vorgabe nicht',
      nicht_begrenzt: 'nicht begrenzt',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['folgt_nicht'],
      },
      titel: 'Anlage folgt der Vorgabe nicht',
      lage: [
        'Seit {beginn}: {satz}',
        'Die Anlage folgt seit {beginn} der Vorgabe nicht.',
      ],
      ursache: 'Meist setzt ein Wechselrichter die Vorgabe der Anlagensteuerung nicht um.',
      was_tun: 'Prüfen Sie Wechselrichter und Anlagensteuerung. Hält das an, sagen Sie Ihrem Installateur Bescheid.',
      push: 'Seit {beginn} folgt die Anlage der Vorgabe nicht.',
      entwarnung_titel: 'Anlage folgt der Vorgabe wieder',
      entwarnung: 'Seit {ende} folgt die Anlage wieder der Vorgabe.',
      entwarnung_dauer: 'Das dauerte {dauer}.',
    },
  },
  "erzeuger.grenze_von_hand": {
    zustandsworte: {
      folgt: 'wird eingehalten',
      folgt_nicht: 'wird nicht eingehalten',
      ohne_grenze: 'keine Grenze gesetzt',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['folgt_nicht'],
      },
      titel: 'Grenze von Hand wird nicht eingehalten',
      lage: [
        'Seit {beginn}: {satz}',
        'Seit {beginn} liegt die Leistung über der Grenze, die von Hand gesetzt ist.',
      ],
      ursache: 'Meist übernimmt die Steuerung vor Ort die Grenze nicht.',
      was_tun: 'Sehen Sie unter Steuerung nach, ob die Grenze angenommen wurde. Hält das an, sagen Sie Ihrem Installateur Bescheid.',
      push: 'Seit {beginn} liegt die Leistung über der Grenze von Hand.',
      entwarnung_titel: 'Grenze von Hand wird nicht mehr überschritten',
      entwarnung: 'Seit {ende} liegt die Leistung nicht mehr über einer Grenze von Hand.',
      entwarnung_dauer: 'Das dauerte {dauer}.',
    },
  },
  "erzeuger.netzbetreiber_abgeschaltet": {
    zustandsworte: {
      abgeschaltet: 'abgeschaltet',
      nicht_abgeschaltet: 'nicht abgeschaltet',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['abgeschaltet'],
      },
      titel: 'Netzbetreiber hat abgeschaltet',
      lage: [
        'Seit {beginn}: {satz}',
        'Die Anlage ist seit {beginn} abgeschaltet.',
      ],
      ursache: 'Der Netzbetreiber hat die Einspeisung gestoppt, meist wegen der Lage im Stromnetz.',
      was_tun: 'Sie müssen nichts tun; die Freigabe kommt vom Netzbetreiber.',
      push: 'Seit {beginn} abgeschaltet.',
      entwarnung_titel: 'Netzbetreiber hat wieder freigegeben',
      entwarnung: 'Seit {ende} ist die Anlage nicht mehr abgeschaltet.',
      entwarnung_dauer: 'Die Abschaltung dauerte {dauer}.',
    },
  },
  "erzeuger.fernwirk_verbindung_weg": {
    zustandsworte: {
      verbunden: 'verbunden',
      getrennt: 'getrennt',
      keine_fernwirktechnik: 'keine Fernwirktechnik',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['getrennt'],
      },
      titel: 'Fernwirk-Verbindung weg',
      lage: [
        'Seit {beginn}: {satz}',
        'Die Fernwirk-Verbindung zum Netzbetreiber steht seit {beginn} nicht.',
      ],
      ursache: 'Ohne diese Verbindung erreichen Vorgaben des Netzbetreibers die Anlage nicht.',
      was_tun: 'Prüfen Sie die Fernwirktechnik vor Ort. Hält das an, sagen Sie Ihrem Installateur Bescheid.',
      push: 'Seit {beginn} keine Fernwirk-Verbindung.',
      entwarnung_titel: 'Fernwirk-Verbindung steht wieder',
      entwarnung: 'Seit {ende} steht die Fernwirk-Verbindung wieder.',
      entwarnung_dauer: 'Die Unterbrechung dauerte {dauer}.',
    },
  },
  "erzeuger.programmstand_veraltet": {
    zustandsworte: {
      aktuell: 'aktuell',
      aelter: 'älter als erwartet',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['aelter'],
      },
      titel: 'Programmstand veraltet',
      lage: [
        'Seit {beginn}: {satz}',
        'Die Anlagensteuerung läuft seit {beginn} mit einem älteren Programmstand als erwartet.',
      ],
      ursache: 'Ein älterer Programmstand kann Vorgaben anders umsetzen als erwartet.',
      was_tun: 'Lassen Sie den Programmstand von Ihrem Installateur aktualisieren.',
      push: 'Älterer Programmstand als erwartet.',
      entwarnung_titel: 'Programmstand aktuell',
      entwarnung: 'Seit {ende} läuft der erwartete Programmstand.',
    },
  },
  "erzeuger.koppel_nimmt_nicht_an": {
    zustandsworte: {
      nimmt_an: 'nimmt Wünsche an',
      nimmt_nicht_an: 'nimmt Wünsche nicht an',
      keine_freigabe: 'ohne Freigabe für VoltPilot',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['nimmt_nicht_an'],
      },
      titel: 'Steuerung nimmt Wünsche nicht an',
      lage: [
        'Seit {beginn}: {satz}',
        'Die Steuerung nimmt seit {beginn} die Wünsche der Box nicht an.',
      ],
      ursache: 'Solange die Steuerung die Wünsche nicht annimmt, fährt die Anlage nur mit ihren eigenen Werten; Fahrplan und Regeln wirken dort nicht.',
      was_tun: 'Prüfen Sie Steuerung und Verbindung zur Box. Hält das an, sagen Sie Ihrem Installateur Bescheid.',
      push: 'Seit {beginn} nimmt die Steuerung keine Wünsche an.',
      entwarnung_titel: 'Steuerung nimmt Wünsche wieder an',
      entwarnung: 'Seit {ende} nimmt die Steuerung die Wünsche der Box wieder an.',
      entwarnung_dauer: 'Das dauerte {dauer}.',
    },
  },
  "erzeuger.bibliothek_veraltet": {
    zustandsworte: {
      aktuell: 'aktuell',
      aelter: 'älter als erwartet',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['aelter'],
      },
      titel: 'Bibliothek veraltet',
      lage: [
        'Seit {beginn}: {satz}',
        'Die Steuerung läuft seit {beginn} mit einer älteren VoltPilot-Bibliothek als erwartet.',
      ],
      ursache: 'Eine ältere Bibliothek kann Wünsche der Box anders behandeln als erwartet.',
      was_tun: 'Lassen Sie die VoltPilot-Bibliothek der Steuerung von Ihrem Installateur aktualisieren.',
      push: 'Ältere VoltPilot-Bibliothek als erwartet.',
      entwarnung_titel: 'Bibliothek aktuell',
      entwarnung: 'Seit {ende} läuft die erwartete VoltPilot-Bibliothek.',
    },
  },
  "erzeuger.zweiter_schreiber": {
    zustandsworte: {
      einer: 'nur die Box schreibt',
      zweiter_schreiber: 'ein zweites Programm schreibt',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['zweiter_schreiber'],
      },
      titel: 'Zweiter Schreiber an der Steuerung',
      lage: [
        'Seit {beginn}: {satz}',
        'Seit {beginn} schreibt ein zweites Programm Wünsche an die Steuerung.',
      ],
      ursache: 'Zwei Programme dürfen der Steuerung nie zugleich Wünsche schicken; die Box hat ihr Schreiben darum eingestellt.',
      was_tun: 'Prüfen Sie, welches andere Gerät oder Programm die Steuerung beschreibt, und schalten Sie es ab. Hält das an, sagen Sie Ihrem Installateur Bescheid.',
      push: 'Seit {beginn} schreibt ein zweites Programm an die Steuerung.',
      entwarnung_titel: 'Nur noch die Box schreibt',
      entwarnung: 'Seit {ende} schreibt nur noch die Box Wünsche an die Steuerung.',
      entwarnung_dauer: 'Das dauerte {dauer}.',
    },
  },
  "ladepunkt.wallbox_meldet_sich_nicht": {
    zustandsworte: {
      erreichbar: 'erreichbar',
      nicht_erreichbar: 'nicht erreichbar',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['nicht_erreichbar'],
      },
      titel: 'Wallbox meldet sich nicht',
      lage: [
        'Seit {beginn}: {satz}',
        'Ihre Wallbox meldet sich seit {beginn} nicht bei der Box.',
      ],
      ursache: 'Meist hat die Wallbox keinen Strom oder ihre Netzwerkverbindung ist unterbrochen.',
      was_tun: 'Prüfen Sie, ob die Wallbox eingeschaltet ist und ihre Sicherung nicht ausgelöst hat.',
      push: 'Seit {beginn} keine Verbindung zur Wallbox.',
      entwarnung_titel: 'Wallbox meldet sich wieder',
      entwarnung: 'Seit {ende} ist die Wallbox wieder erreichbar.',
      entwarnung_dauer: 'Die Unterbrechung dauerte {dauer}.',
    },
  },
  "ladepunkt.ziel_wird_knapp": {
    zustandsworte: {
      reicht: 'reicht',
      knapp: 'knapp',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['knapp'],
      },
      titel: 'Ladeziel wird knapp',
      lage: 'Seit {beginn} steckt ein Auto, lädt aber nicht, und bis zur Abfahrtszeit sind es weniger als zwei Stunden.',
      ursache: 'Meist hat das Auto das Laden angehalten oder die Wallbox wartet auf günstigeren Strom.',
      was_tun: 'Brauchen Sie das Ladeziel sicher, stellen Sie das Laden auf „Sofort laden“.',
      push: 'Auto lädt nicht, Abfahrt in weniger als zwei Stunden.',
      entwarnung_titel: 'Auto lädt wieder oder ist abgesteckt',
      entwarnung: 'Seit {ende} lädt das Auto wieder oder ist abgesteckt.',
    },
  },
  "steuerlogik.stoerung": {
    zustandsworte: {
      in_ordnung: 'in Ordnung',
      stoerung: 'gestört',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['stoerung'],
      },
      titel: 'Störung einer Logik',
      lage: [
        'Seit {beginn}: {satz}',
        'Eine Logik Ihrer Anlage ist seit {beginn} gestört.',
      ],
      ursache: 'Meist fehlt der Wert eines Fühlers, oder die Box schaltet gerade nicht nach der Logik.',
      was_tun: 'Öffnen Sie in der Steuerung die Karte der Logik und tippen Sie auf „Warum?“. Hilft das nicht, rufen Sie Ihren Fachbetrieb an.',
      push: 'Seit {beginn} ist eine Logik gestört.',
      entwarnung_titel: 'Logik läuft wieder',
      entwarnung: 'Seit {ende} läuft die Logik wieder ohne Störung.',
      entwarnung_dauer: 'Die Störung dauerte {dauer}.',
    },
  },
  "ladepunkt.auto_angesteckt": {
    zustandsworte: {
      angesteckt: 'angesteckt',
      nicht_angesteckt: 'nicht angesteckt',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['angesteckt'],
      },
      titel: 'Auto angesteckt',
      lage: 'Seit {beginn} ist ein Auto an der Wallbox angesteckt.',
      ursache: 'Diese Meldung haben Sie selbst eingeschaltet.',
      was_tun: 'Nichts zu tun; VoltPilot lädt nach Ihrer Einstellung.',
      push: 'Auto angesteckt seit {beginn}.',
      entwarnung_titel: 'Auto abgesteckt',
      entwarnung: 'Seit {ende} ist kein Auto mehr angesteckt.',
      entwarnung_dauer: 'Es war {dauer} angesteckt.',
    },
  },
  "ladepunkt.ladung_fertig": {
    zustandsworte: {
      laedt: 'lädt',
      fertig: 'fertig',
      nicht_angesteckt: 'nicht angesteckt',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['fertig'],
      },
      titel: 'Auto fertig geladen',
      lage: 'Die Ladung ist seit {beginn} abgeschlossen.',
      ursache: 'Diese Meldung haben Sie selbst eingeschaltet.',
      was_tun: 'Nichts zu tun; das Auto ist bereit.',
      push: 'Fertig geladen seit {beginn}.',
      entwarnung_titel: 'Auto abgesteckt oder lädt wieder',
      entwarnung: 'Seit {ende} ist das Auto abgesteckt oder lädt wieder.',
    },
  },
  "direktvermarktung.verbindung_weg": {
    zustandsworte: {
      verbunden: 'verbunden',
      getrennt: 'getrennt',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['getrennt'],
      },
      titel: 'Verbindung zum Direktvermarkter weg',
      lage: 'Der Tunnel zu Ihrem Direktvermarkter ist seit {beginn} unterbrochen; Ihre Box ist online.',
      ursache: 'Meist eine Störung auf dem Weg zum Direktvermarkter. Eine Vorgabe läuft nach 15 Minuten ab, Ihre Anlage speist dann frei ein.',
      was_tun: 'Die Box verbindet von selbst neu. Bleibt die Verbindung Stunden weg, öffnen Sie die Direktvermarktung und tippen Sie auf „Jetzt neu verbinden“.',
      push: 'Seit {beginn} keine Verbindung zum Direktvermarkter.',
      entwarnung_titel: 'Verbindung zum Direktvermarkter wieder da',
      entwarnung: 'Seit {ende} steht der Tunnel wieder.',
      entwarnung_dauer: 'Die Unterbrechung dauerte {dauer}.',
    },
  },
  "direktvermarktung.partner_liest_nicht": {
    zustandsworte: {
      liest: 'fragt ab',
      liest_nicht: 'fragt nicht ab',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['liest_nicht'],
      },
      titel: 'Direktvermarkter fragt nicht ab',
      lage: 'Der Tunnel steht, aber Ihr Direktvermarkter hat seit {beginn} keine Werte abgefragt.',
      ursache: 'Meist eine Störung beim Direktvermarkter selbst - Ihre Anlage läuft normal weiter.',
      was_tun: 'Geben Sie Ihrem Direktvermarkter Bescheid, wenn das länger anhält; nennen Sie dabei den Namen Ihrer Zugangsdatei.',
      push: 'Der Direktvermarkter fragt seit {beginn} nicht ab.',
      entwarnung_titel: 'Direktvermarkter fragt wieder ab',
      entwarnung: 'Seit {ende} kommen wieder Abfragen.',
      entwarnung_dauer: 'Die Pause dauerte {dauer}.',
    },
  },
  "direktvermarktung.anlage_folgt_nicht": {
    zustandsworte: {
      folgt: 'folgt',
      folgt_nicht: 'folgt nicht',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['folgt_nicht'],
      },
      titel: 'Ihre Anlage folgt dem Direktvermarkter nicht',
      lage: 'Ihr Direktvermarkter begrenzt die Einspeisung, aber Ihre Anlage speist seit {beginn} mehr ein.',
      ursache: 'Meist nimmt ein Wechselrichter die Grenze nicht an, oder die Begrenzung ist auf dieser Anlage noch nicht eingerichtet.',
      was_tun: 'Sehen Sie bei Ihren Wechselrichtern nach, ob einer eine Störung zeigt. Hilft das nicht, rufen Sie Ihren Fachbetrieb an.',
      push: 'Die Anlage folgt der Vorgabe seit {beginn} nicht.',
      entwarnung_titel: 'Anlage folgt wieder',
      entwarnung: 'Seit {ende} hält Ihre Anlage die Vorgabe wieder ein.',
      entwarnung_dauer: 'Die Überschreitung dauerte {dauer}.',
    },
  },
  "direktvermarktung.zugang_laeuft_ab": {
    zustandsworte: {
      gueltig: 'gültig',
      laeuft_ab: 'läuft in unter 30 Tagen ab',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['laeuft_ab'],
      },
      titel: 'Zugang zum Direktvermarkter läuft bald ab',
      lage: 'Seit {beginn} ist das Zertifikat Ihres Direktvermarkter-Zugangs keine 30 Tage mehr gültig.',
      ursache: 'Zugangsdateien gelten begrenzt; der Direktvermarkter stellt rechtzeitig eine neue aus.',
      was_tun: 'Laden Sie die neue Zugangsdatei in der Direktvermarktung hoch, sobald Ihr Direktvermarkter sie schickt.',
      push: 'Der Direktvermarkter-Zugang läuft in unter 30 Tagen ab.',
      entwarnung_titel: 'Zugang erneuert',
      entwarnung: 'Seit {ende} gilt wieder ein Zugang mit ausreichender Laufzeit.',
    },
  },
  "direktvermarktung.zugang_laeuft_gleich_ab": {
    zustandsworte: {
      gueltig: 'gültig',
      laeuft_ab: 'läuft in unter 7 Tagen ab',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['laeuft_ab'],
      },
      titel: 'Zugang zum Direktvermarkter läuft in Tagen ab',
      lage: 'Seit {beginn} ist das Zertifikat Ihres Direktvermarkter-Zugangs keine 7 Tage mehr gültig.',
      ursache: 'Ohne gültigen Zugang trennt der Direktvermarkter die Verbindung; die Anlage speist dann frei ein, die Fernsteuerbarkeit fehlt.',
      was_tun: 'Laden Sie jetzt die neue Zugangsdatei in der Direktvermarktung hoch. Fehlt sie Ihnen, fragen Sie Ihren Direktvermarkter heute danach.',
      push: 'Der Direktvermarkter-Zugang läuft in unter 7 Tagen ab.',
      entwarnung_titel: 'Zugang erneuert',
      entwarnung: 'Seit {ende} gilt wieder ein Zugang mit ausreichender Laufzeit.',
    },
  },
  "pv.wechselrichter_liefert_nichts": {
    zustandsworte: {
      ok: 'in Ordnung',
      liefert_nichts: 'liefert nichts',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['liefert_nichts'],
      },
      titel: 'Wechselrichter liefert nichts',
      lage: [
        '{satz}',
        'Ein Wechselrichter Ihrer Anlage liefert seit {beginn} nichts, obwohl die Sonne scheint.',
      ],
      ursache: 'Meist ist der Wechselrichter vom Netz getrennt, eine Sicherung ausgelöst oder das Gerät gestört.',
      was_tun: 'Prüfen Sie Sicherung und Display des Wechselrichters. Bleibt er ohne Strom, rufen Sie Ihren Fachbetrieb an.',
      push: 'Wechselrichter liefert seit {beginn} nichts.',
      entwarnung_titel: 'Wechselrichter liefert wieder',
      entwarnung: 'Seit {ende} liefert der Wechselrichter wieder Strom.',
      entwarnung_dauer: 'Der Ausfall dauerte {dauer}.',
    },
  },
  "pv.unter_erwartung": {
    zustandsworte: {
      ok: 'wie erwartet',
      unter_erwartung: 'unter der Erwartung',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['unter_erwartung'],
      },
      titel: 'PV-Einheit liegt unter der Erwartung',
      lage: [
        '{satz}',
        'Eine Einheit Ihrer Anlage liefert seit {beginn} weniger, als bei diesem Wetter zu erwarten ist.',
      ],
      ursache: 'Meist sind Module verschmutzt oder verschattet, ein String ist ausgefallen oder ein Modul beschädigt.',
      was_tun: 'Sehen Sie sich die Einheit im Portal an. Bleibt der Wert niedrig, lassen Sie die Module prüfen.',
      push: 'Eine PV-Einheit liegt unter der Erwartung.',
      entwarnung_titel: 'PV-Einheit liefert wieder wie erwartet',
      entwarnung: 'Seit {ende} liefert die Einheit wieder wie erwartet.',
      entwarnung_dauer: 'Die Abweichung dauerte {dauer}.',
    },
  },
  "pv.string_auffaellig": {
    zustandsworte: {
      ok: 'wie üblich',
      auffaellig: 'auffällig',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['auffaellig'],
      },
      titel: 'String ist ausgefallen',
      lage: [
        '{satz}',
        'Ein String Ihrer Anlage liefert seit {beginn} nichts.',
      ],
      ursache: 'Meist ist eine Sicherung defekt oder ein Stecker oder Trenner offen.',
      was_tun: 'Lassen Sie den String von Ihrem Fachbetrieb prüfen. An Gleichstromleitungen nicht selbst arbeiten.',
      push: 'Ein String ist seit {beginn} ausgefallen.',
      entwarnung_titel: 'String liefert wieder',
      entwarnung: 'Seit {ende} liefert der String wieder.',
      entwarnung_dauer: 'Die Abweichung dauerte {dauer}.',
    },
  },
  "pv.string_hinweis": {
    zustandsworte: {
      ok: 'wie üblich',
      auffaellig: 'auffällig',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['auffaellig'],
      },
      titel: 'String schwächer als üblich',
      lage: [
        '{satz}',
        'Ein String Ihrer Anlage ist seit {beginn} schwächer als üblich.',
      ],
      ursache: 'Häufige Gründe sind Schatten, Schmutz oder ein überbrücktes Modul.',
      was_tun: 'Öffnen Sie die Geräteseite und sehen Sie sich die letzten sieben Tage an. Bleibt der Wert niedrig, lassen Sie den String von Ihrem Fachbetrieb prüfen.',
      push: 'Ein String ist seit {beginn} schwächer als üblich.',
      entwarnung_titel: 'String liefert wieder wie üblich',
      entwarnung: 'Seit {ende} liefert der String wieder wie üblich.',
      entwarnung_dauer: 'Die Abweichung dauerte {dauer}.',
    },
  },
  "biogas.motor_steht": {
    zustandsworte: {
      ok: 'läuft',
      steht: 'steht',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['steht'],
      },
      titel: 'Motor steht, obwohl Gas da ist',
      lage: [
        '{satz}',
        'Ein Motor Ihrer Biogas-Anlage steht seit {beginn}, obwohl Gas im Speicher ist.',
      ],
      ursache: 'Häufige Gründe sind eine Störung der Motorsteuerung, zu hohe Temperaturen oder ein Halt, den VoltPilot nicht sieht.',
      was_tun: 'Sehen Sie am Motor und an der Motorsteuerung nach. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Motor steht seit {beginn}, obwohl Gas da ist.',
      entwarnung_titel: 'Motor läuft wieder',
      entwarnung: 'Seit {ende} läuft der Motor wieder.',
      entwarnung_dauer: 'Der Stillstand dauerte {dauer}.',
    },
  },
  "biogas.motor_steht_ohne_grund": {
    zustandsworte: {
      ok: 'läuft',
      steht_ohne_grund: 'steht ohne erkannten Grund',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['steht_ohne_grund'],
      },
      titel: 'Motor steht ohne erkannten Grund',
      lage: [
        '{satz}',
        'Ein Motor Ihrer Biogas-Anlage steht seit {beginn}. VoltPilot kennt keinen Halt von außen und sieht den Gasspeicher nicht.',
      ],
      ursache: 'Ohne Gasspeicher-Signal kann VoltPilot nicht sagen, ob Gas fehlt oder der Motor ohne Grund steht.',
      was_tun: 'Sehen Sie am Motor und an der Motorsteuerung nach. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Motor steht seit {beginn} ohne erkannten Grund.',
      entwarnung_titel: 'Motor läuft wieder',
      entwarnung: 'Seit {ende} läuft der Motor wieder.',
      entwarnung_dauer: 'Der Stillstand dauerte {dauer}.',
    },
  },
  "biogas.gasspeicher_voll": {
    zustandsworte: {
      ok: 'nicht voll',
      voll: 'läuft voll',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['voll'],
      },
      titel: 'Gasspeicher läuft voll',
      lage: [
        '{satz}',
        'Der Gasspeicher Ihrer Biogas-Anlage ist ab {beginn} über 90 % gefüllt und steigt weiter.',
      ],
      ursache: 'Der Füllstand steigt, weil mehr Gas entsteht, als die Motoren verbrauchen. Füllstände sind ungenau; „voll in etwa“ ist eine Schätzung.',
      was_tun: 'Prüfen Sie, ob alle Motoren laufen, die laufen sollen. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Gasspeicher läuft voll (seit {beginn} über 90 %).',
      entwarnung_titel: 'Gasspeicher läuft nicht mehr voll',
      entwarnung: 'Seit {ende} liegt der Gasspeicher wieder unter 85 %.',
      entwarnung_dauer: 'Der Füllstand war {dauer} hoch.',
    },
  },
  "biogas.gasspeicher_voll_motor_steht": {
    zustandsworte: {
      ok: 'nicht voll',
      voll_motor_steht: 'läuft voll, ein Motor steht',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['voll_motor_steht'],
      },
      titel: 'Gasspeicher läuft voll, ein Motor steht',
      lage: [
        '{satz}',
        'Der Gasspeicher Ihrer Biogas-Anlage ist ab {beginn} über 90 % gefüllt und ein Motor steht.',
      ],
      ursache: 'Ein stehender Motor verbraucht kein Gas, der Füllstand steigt schneller. Füllstände sind ungenau; „voll in etwa“ ist eine Schätzung.',
      was_tun: 'Sehen Sie am stehenden Motor nach. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Gasspeicher läuft voll, ein Motor steht (seit {beginn}).',
      entwarnung_titel: 'Gasspeicher läuft nicht mehr voll',
      entwarnung: 'Seit {ende} liegt der Gasspeicher wieder unter 85 % oder alle Motoren laufen.',
      entwarnung_dauer: 'Die Lage dauerte {dauer}.',
    },
  },
  "biogas.gasspeicher_fast_leer": {
    zustandsworte: {
      ok: 'nicht leer',
      fast_leer: 'fast leer',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['fast_leer'],
      },
      titel: 'Gasspeicher fast leer',
      lage: [
        '{satz}',
        'Der Gasspeicher Ihrer Biogas-Anlage liegt seit {beginn} unter 10 %.',
      ],
      ursache: 'Es wird mehr Gas verbraucht, als entsteht. Füllstände sind ungenau.',
      was_tun: 'Schauen Sie im Portal nach den Motoren und dem Gasertrag. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Gasspeicher fast leer (seit {beginn} unter 10 %).',
      entwarnung_titel: 'Gasspeicher wieder gefüllt',
      entwarnung: 'Seit {ende} liegt der Gasspeicher wieder über 15 %.',
      entwarnung_dauer: 'Der Füllstand war {dauer} niedrig.',
    },
  },
  "biogas.sammelstoerung": {
    zustandsworte: {
      ok: 'in Ordnung',
      sammelstoerung: 'meldet eine Sammelstörung',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['sammelstoerung'],
      },
      titel: 'Sammelstörung der Anlage',
      lage: [
        '{satz}',
        'Die Anlagensteuerung Ihrer Biogas-Anlage meldet seit {beginn} eine Sammelstörung.',
      ],
      ursache: 'Die Sammelstörung fasst Störungen der Anlage zusammen. VoltPilot sieht nur das Sammelsignal, nicht die Einzelursache.',
      was_tun: 'Sehen Sie an der Anlagensteuerung nach, welche Störung ansteht. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Sammelstörung der Anlage seit {beginn}.',
      entwarnung_titel: 'Sammelstörung beendet',
      entwarnung: 'Seit {ende} meldet die Anlage keine Sammelstörung mehr.',
      entwarnung_dauer: 'Die Sammelstörung stand {dauer}.',
    },
  },
  "biogas.ueberdruck": {
    zustandsworte: {
      ok: 'in Ordnung',
      ueberdruck: 'meldet Überdruck',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['ueberdruck'],
      },
      titel: 'Anlage meldet Überdruck',
      lage: [
        '{satz}',
        'Ihre Biogas-Anlage meldet seit {beginn} Überdruck im Gassystem.',
      ],
      ursache: 'Die Anlage meldet das Signal selbst; VoltPilot misst den Druck nicht nach. Häufige Gründe sind ein voller Gasspeicher oder ein Verbraucher, der kein Gas abnimmt.',
      was_tun: 'Sehen Sie am Gasspeicher und an der Anlagensteuerung nach. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Anlage meldet Überdruck seit {beginn}.',
      entwarnung_titel: 'Überdruck beendet',
      entwarnung: 'Seit {ende} meldet die Anlage keinen Überdruck mehr.',
      entwarnung_dauer: 'Das Signal stand {dauer}.',
    },
  },
  "biogas.unterdruck": {
    zustandsworte: {
      ok: 'in Ordnung',
      unterdruck: 'meldet Unterdruck',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['unterdruck'],
      },
      titel: 'Anlage meldet Unterdruck',
      lage: [
        '{satz}',
        'Ihre Biogas-Anlage meldet seit {beginn} Unterdruck im Gassystem.',
      ],
      ursache: 'Die Anlage meldet das Signal selbst; VoltPilot misst den Druck nicht nach. Häufige Gründe sind ein leerer Gasspeicher oder ein Verbraucher, der mehr Gas abnimmt, als entsteht.',
      was_tun: 'Sehen Sie am Gasspeicher und an der Anlagensteuerung nach. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Anlage meldet Unterdruck seit {beginn}.',
      entwarnung_titel: 'Unterdruck beendet',
      entwarnung: 'Seit {ende} meldet die Anlage keinen Unterdruck mehr.',
      entwarnung_dauer: 'Das Signal stand {dauer}.',
    },
  },
  "biogas.fackel": {
    zustandsworte: {
      ok: 'aus',
      brennt: 'brennt',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['brennt'],
      },
      titel: 'Fackel brennt',
      lage: [
        '{satz}',
        'Die Fackel Ihrer Biogas-Anlage brennt seit {beginn}.',
      ],
      ursache: 'Die Fackel verbrennt Gas, das nicht genutzt wird. Üblich ist das bei vollem Gasspeicher oder stehenden Motoren; die Meldung nennt den Zählerstand der Fackelstunden, wenn die Steuerung ihn meldet.',
      was_tun: 'Prüfen Sie, ob die Motoren laufen und wie voll der Gasspeicher ist. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Fackel brennt seit {beginn}.',
      entwarnung_titel: 'Fackel ist aus',
      entwarnung: 'Seit {ende} brennt die Fackel nicht mehr.',
      entwarnung_dauer: 'Die Fackel brannte {dauer}.',
    },
  },
  "biogas.gasqualitaet": {
    zustandsworte: {
      ok: 'in Ordnung',
      nicht_in_ordnung: 'nicht in Ordnung',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['nicht_in_ordnung'],
      },
      titel: 'Gas nicht in Ordnung',
      lage: [
        '{satz}',
        'Die Gasanalyse Ihrer Biogas-Anlage zeigt seit {beginn} Werte außerhalb der Grenzen.',
      ],
      ursache: 'Zu viel Schwefelwasserstoff belastet die Motoren; wenig Methan oder viel Sauerstoff deuten auf ein Problem im Gas hin. VoltPilot bewertet nur eine Analyse, die nicht älter als zwei Stunden ist.',
      was_tun: 'Prüfen Sie die Gasanalyse und die Entschwefelung der Anlage. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Gas nicht in Ordnung (seit {beginn}).',
      entwarnung_titel: 'Gas wieder in Ordnung',
      entwarnung: 'Seit {ende} liegt die Gasanalyse wieder innerhalb der Grenzen.',
      entwarnung_dauer: 'Die Werte lagen {dauer} außerhalb.',
    },
  },
  "biogas.behaelter_zu_warm": {
    zustandsworte: {
      ok: 'im üblichen Bereich',
      zu_warm: 'zu warm',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['zu_warm'],
      },
      titel: 'Behälter zu warm',
      lage: [
        '{satz}',
        'Ein Behälter Ihrer Biogas-Anlage liegt seit {beginn} über seinem üblichen Bereich.',
      ],
      ursache: 'Die Heizung oder die Regelung des Behälters arbeitet nicht wie sonst, oder ein Fühler liefert falsche Werte. Zu hohe Temperaturen belasten die Bakterien und damit den Gasertrag. VoltPilot vergleicht jeden Behälter mit seinen eigenen letzten 7 Tagen.',
      was_tun: 'Sehen Sie an der Heizung, an den Wärmetauschern und am Fühler des Behälters nach. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Behälter zu warm (seit {beginn}).',
      entwarnung_titel: 'Behälter wieder im üblichen Bereich',
      entwarnung: 'Seit {ende} liegt die Temperatur des Behälters wieder im üblichen Bereich.',
      entwarnung_dauer: 'Der Behälter war {dauer} zu warm.',
    },
  },
  "biogas.behaelter_zu_kalt": {
    zustandsworte: {
      ok: 'im üblichen Bereich',
      zu_kalt: 'zu kalt',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['zu_kalt'],
      },
      titel: 'Behälter zu kalt',
      lage: [
        '{satz}',
        'Ein Behälter Ihrer Biogas-Anlage liegt seit {beginn} unter seinem üblichen Bereich.',
      ],
      ursache: 'Die Heizung ist ausgefallen oder liefert zu wenig Wärme, oder ein Fühler liefert falsche Werte. Ein kalter Behälter vergärt langsamer und gibt über Tage weniger Gas; das merkt man sonst erst am Gasertrag.',
      was_tun: 'Sehen Sie an der Heizung, an der Wärmeversorgung und am Fühler des Behälters nach. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Behälter zu kalt (seit {beginn}).',
      entwarnung_titel: 'Behälter wieder im üblichen Bereich',
      entwarnung: 'Seit {ende} liegt die Temperatur des Behälters wieder im üblichen Bereich.',
      entwarnung_dauer: 'Der Behälter war {dauer} zu kalt.',
    },
  },
  "biogas.antrieb_gestoert": {
    zustandsworte: {
      ok: 'ohne Störung',
      gestoert: 'gestört',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['gestoert'],
      },
      titel: 'Rührwerk oder Pumpe gestört',
      lage: [
        '{satz}',
        'Ein Rührwerk oder eine Pumpe Ihrer Biogas-Anlage meldet seit {beginn} eine Störung.',
      ],
      ursache: 'Häufige Gründe sind ein ausgelöster Motorschutz, ein Überlastschalter oder ein blockiertes Rührwerk. Steht ein Rührwerk länger, setzt sich die Masse ab und der Gasertrag sinkt.',
      was_tun: 'Prüfen Sie den Antrieb und seinen Motorschutz vor Ort. VoltPilot liest den Zustand nur und schaltet den Antrieb nie. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Rührwerk oder Pumpe gestört (seit {beginn}).',
      entwarnung_titel: 'Rührwerk oder Pumpe läuft wieder',
      entwarnung: 'Seit {ende} meldet der Antrieb keine Störung mehr.',
      entwarnung_dauer: 'Die Störung stand {dauer}.',
    },
  },
  "biogas.antrieb_steht_lang": {
    zustandsworte: {
      ok: 'wie sonst',
      steht_lang: 'steht länger als sonst',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['steht_lang'],
      },
      titel: 'Rührwerk oder Pumpe steht länger als sonst',
      lage: [
        '{satz}',
        'Ein Rührwerk oder eine Pumpe Ihrer Biogas-Anlage steht seit {beginn} länger als in den letzten 7 Tagen.',
      ],
      ursache: 'Der Antrieb steht, ohne zu stören: aus oder in der Pause, aber länger als sein längster Stillstand der letzten 7 Tage. Das kann ein geänderter Takt sein oder ein Antrieb, der nicht wieder anläuft.',
      was_tun: 'Sehen Sie nach, ob der Stillstand gewollt ist. VoltPilot liest den Zustand nur und schaltet den Antrieb nie. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Rührwerk oder Pumpe steht länger als sonst (seit {beginn}).',
      entwarnung_titel: 'Rührwerk oder Pumpe läuft wieder',
      entwarnung: 'Seit {ende} läuft der Antrieb wieder.',
      entwarnung_dauer: 'Der Stillstand dauerte {dauer}.',
    },
  },
  "biogas.behaelter_fast_voll": {
    zustandsworte: {
      ok: 'nicht voll',
      fast_voll: 'fast voll',
    },
    meldung: {
      gilt_bei: {
        zustaende: ['fast_voll'],
      },
      titel: 'Behälter fast voll',
      lage: [
        '{satz}',
        'Ein Behälter Ihrer Biogas-Anlage ist seit {beginn} fast voll.',
      ],
      ursache: 'Der Behälter ist zu 95 % gefüllt oder wäre bei gleichem Anstieg in weniger als 4 Wochen voll. Füllstände sind ungenau; „voll in“ heißt immer „etwa“.',
      was_tun: 'Planen Sie die Abfuhr oder das Umpumpen des Gärrests. Die Sicherheitseinrichtungen Ihrer Anlage handeln selbst; diese Meldung kommt zusätzlich und ersetzt weder den Störmelder noch Ihren Alarmplan.',
      push: 'Behälter fast voll (seit {beginn}).',
      entwarnung_titel: 'Behälter nicht mehr fast voll',
      entwarnung: 'Seit {ende} ist der Behälter nicht mehr fast voll.',
      entwarnung_dauer: 'Der Behälter war {dauer} fast voll.',
    },
  },
};
