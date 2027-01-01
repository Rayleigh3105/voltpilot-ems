import type { HelpArticle } from '../model';

export const startArticles: HelpArticle[] = [
  {
    id: 'voltpilot', category: 'verstehen', title: 'Was macht VoltPilot?',
    summary: 'Ihre Energieanlage verstehen, den Betrieb planen und die tatsächlichen Ergebnisse nachvollziehen.',
    keywords: ['EMS', 'Energiemanagement', 'Überblick', 'Projekt', 'Optimierung', 'Cloud', 'Box'],
    sections: [
      { id: 'zusammenspiel', title: 'Eine Anlage, mehrere Aufgaben', paragraphs: [
        "VoltPilot verbindet, was zu Ihrer Anlage gehört: Erzeuger wie Solar, BHKW / Biogas, Wind oder Wasserkraft, einen Batteriespeicher und steuerbare Verbraucher wie Wallbox, Wärmepumpe oder Heizstab - oder nur den Verbrauch. Im Portal sehen Sie den aktuellen Zustand, die nächsten geplanten Aktionen und die gemessenen Ergebnisse. Die verfügbaren Ansichten richten sich nach Ihrer Ausstattung.",
      ], diagram: 'loop' },
      { id: 'aufgaben', title: 'Portal, Planung und Box', paragraphs: [
        "Im Portal verwalten Sie die Anlage. Die Planung berücksichtigt Messwerte, Vorhersagen, Preise und Grenzen. Die Box verbindet die Geräte vor Ort und führt freigegebene Vorgaben aus.",
      ], diagram: 'system' },
      { id: 'einstieg', title: 'So finden Sie sich zurecht', paragraphs: [
        "Cockpit: aktueller Zustand. Fahrplan: nächste Speicheraktionen, nur mit Speicher; ohne Speicher steht an dieser Stelle die Prognose oder, wo es keine Prognose gibt, die Preise. Verlauf: Energie, Erlöse und einzelne Messwerte. Steuerung: Betriebsmodelle und Regeln. Anlage: Geräte und Einstellungen. Voraussetzungen für optionale Funktionen stehen am Artikelanfang.",
      ] },
    ],
    related: ['energiefluesse', 'beispieltag', 'orientierung'],
  },
  {
    id: 'energiefluesse', category: 'verstehen', title: 'So fließt Ihre Energie',
    summary: 'Erzeugung, Verbrauch, Speicher und Netz: Was die Pfeile und Zahlen bedeuten.',
    keywords: ['PV', 'Solar', 'BHKW', 'Biogas', 'Wind', 'Wasserkraft', 'Energiefluss', 'Batterie', 'Akku', 'Eigenverbrauch', 'Bezug', 'Einspeisung', 'kW', 'kWh'],
    sections: [
      { id: 'wege', title: 'Wo Strom herkommt und wohin er fließt', paragraphs: [
        "Strom aus eigener Erzeugung - von Solarmodulen, einem BHKW, Wind oder Wasserkraft - kann Verbraucher versorgen, einen Speicher laden oder ins Netz fließen. Bei Bedarf ergänzen Speicher und Netz die Erzeugung. Welche Wege es bei Ihnen gibt, richtet sich nach Ihrer Ausstattung; eine Anlage, die nur verbraucht, bezieht ihren Strom aus dem Netz. Die Illustration zeigt mögliche Wege am Beispiel Solar; aktuelle Flüsse sehen Sie im Cockpit.",
      ], diagram: 'energy' },
      { id: 'einheiten', title: 'Leistung, Energie und Ladestand unterscheiden', paragraphs: [
        "kW ist die momentane Leistung, kWh die Energiemenge: 2 kW über eine Stunde ergeben 2 kWh. Der Ladestand in Prozent zeigt den Füllstand des Speichers. Laden und Entladen sowie Bezug und Einspeisung haben jeweils entgegengesetzte Richtungen.",
      ] },
      { id: 'messung', title: 'Ein Gesamtbild aus mehreren Messungen', paragraphs: [
        "Geräte melden zeitversetzt; manche Größen werden aus mehreren Messungen berechnet. Prüfen Sie deshalb Datenstand und Zuordnung. Ein fehlender Wert ist keine gemessene Null.",
      ], figure: 'cockpit' },
    ],
    related: ['cockpit', 'messwerte', 'glossar'],
  },
  {
    id: 'beispieltag', category: 'verstehen', title: 'Ein Tag mit VoltPilot',
    summary: 'Ein Beispiel verbindet Energieflüsse, Vorhersagen, Speicherplanung und die spätere Auswertung.',
    keywords: ['Tagesablauf', 'Warum', 'Planung', 'Batterie', 'Akku', 'Laden', 'Entladen'],
    prerequisite: 'Das Beispiel zeigt eine Anlage mit PV und Speicher. Netzladen setzt die passende Einstellung und technische Möglichkeit voraus.',
    sections: [
      { id: 'tag', title: 'Vom Morgen bis zum Abend', paragraphs: [
        "Morgens und abends kann der Speicher fehlenden Sonnenstrom ergänzen. Mittags kann er Energie für später aufnehmen. Das Beispiel zeigt mögliche Abläufe; Wetter, Tarif, Bedarf und Reserven bestimmen Ihren tatsächlichen Plan.",
      ], diagram: 'day' },
      { id: 'vorausblick', title: 'Die Planung blickt voraus', paragraphs: [
        "Die Planung verbindet PV- und Verbrauchsvorhersagen mit Preisen und Gerätegrenzen. Der Speicher kann Platz für spätere Erzeugung lassen oder Reserven halten. Die konkrete Begründung steht im Fahrplan.",
      ], figure: 'fahrplan' },
      { id: 'nachsehen', title: 'Plan und Ergebnis zusammen lesen', paragraphs: [
        "Vergleichen Sie Fahrplan und Messwerte für denselben Zeitraum. Das Cockpit zeigt den aktuellen Zustand, Erlöse die verfügbare wirtschaftliche Einordnung. Neue Daten können den nächsten Plan ändern.",
      ] },
    ],
    related: ['fahrplan', 'prognosen', 'erloese'],
  },
  {
    id: 'orientierung', category: 'start', title: 'Anmelden und im Portal zurechtfinden',
    summary: 'Konto, Anlagenwechsel und Navigation auf dem Rechner und dem Telefon.',
    keywords: ['Login', 'Anmeldung', 'Konto', 'Registrierung', 'Mobil', 'Handy', 'Menü', 'Passwort'],
    sections: [
      { id: 'konto', title: 'Ihr Konto und Ihre Anlagen', paragraphs: [
        "Melden Sie sich mit Ihrem Konto an oder registrieren Sie sich mit Name, E-Mail-Adresse und Passwort. Neue Konten starten mit der ersten Anlage. Fehlt eine bestehende Anlage, prüfen Sie zuerst das angemeldete Konto.",
      ] },
      { id: 'navigation', title: 'Ein Ort für jede Frage', paragraphs: [
        "Am Rechner stehen die Bereiche in der Seitenleiste, am Telefon in der Leiste unten. Ganz oben in der Seitenleiste führt der Eintrag mit „‹“ eine Ebene höher. Über den Anlagennamen wechseln Sie den Standort. Je nach Ausstattung erscheinen weitere Reiter oder Ladevorgänge anstelle eines Speicher-Fahrplans.",
      ], figure: 'orientierung' },
      { id: 'mobil', title: 'Hilfe auf dem Telefon', paragraphs: [
        "Hilfe & Kontakt, „Als App auf dem Handy“ und Abmelden stehen im Konto-Menü hinter dem Avatar. Ein Hilfelink öffnet die passende Erklärung; beim Schließen bleibt Ihre Eingabe erhalten. Bei vergessenem Passwort hilft Ihr VoltPilot-Ansprechpartner.",
      ], figure: 'orientierung-mobil' },
    ],
    related: ['anlage-anlegen', 'portfolio', 'kontakt'],
  },
  {
    id: 'anlage-anlegen', category: 'start', title: 'Eine Anlage anlegen',
    summary: 'Adresse, Box und Anlage in drei Schritten - danach geht es ins Cockpit.',
    keywords: ['Standort', 'Adresse', 'Einrichten', 'Onboarding', 'Kennung', 'Box', 'MaStR', 'Register', 'Ausstattung', 'PV', 'Solar', 'Speicher', 'BHKW', 'Biogas', 'Wind', 'Wasserkraft', 'Wallbox', 'Wärmepumpe', 'Heizstab', 'Nur Verbrauch', 'Entwurf'],
    sections: [
      { id: 'starten', title: 'Mit der Adresse beginnen', paragraphs: [
        "Die Einrichtung beginnt mit der Adresse: ein Feld mit Vorschlägen, Straße und Hausnummer genügen. Daraus folgen Standort, Kartenpunkt und Zeitzone - und damit das Wetter und, wenn Solar zur Anlage gehört, die Sonnenprognose. Für eine weitere Anlage wählen Sie „Am selben Ort wie …“ oder „An einer anderen Adresse“; an einer anderen Adresse entsteht der Standort gleich mit.",
      ], figure: 'anlage-anlegen' },
      { id: 'schritte', title: 'Die drei Schritte', paragraphs: [
        "Die Leiste oben zeigt immer dieselben drei Schritte. Was Sie überspringen, ergänzen Sie später unter Anlage › Aufbau oder Einstellungen.",
      ], steps: [
        'Adresse: die Adresse wählen, den Pin bei Bedarf aufs Dach ziehen und den Namen prüfen.',
        'Box: die Kennung Ihrer VoltPilot-Box eintragen. Das Feld ergänzt „edge-“ und prüft jedes Zeichen. Ist die Box noch nicht da, verbinden Sie sie später im Aufbau.',
        'Anlage: „Was gehört zu Ihrer Anlage?“ beantworten. Zur Wahl stehen Solar, BHKW / Biogas, Wind und Wasserkraft (erzeugt Strom), Batteriespeicher (speichert Strom), Wallbox, Wärmepumpe und Heizstab (verbraucht Strom) - oder „Nichts davon – hier wird nur verbraucht“. Vorgewählt ist nur, was Sie schon angegeben haben oder was Ihre Daten belegen. Zahlen sind freiwillig: kWp für Solar, kWh und kW für den Speicher, kW elektrisch für ein BHKW. Mit der MaStR-Nummer holen Sie die Werte aus dem Register.',
      ], note: 'Ihre Wahl ändern Sie später unter Anlage › Einstellungen › Ausstattung. „Später ergänzen“ lässt sie offen: dann richtet sich das Portal nach dem, was Geräte und Messung zeigen. Was die Box meldet, ist noch nicht übernommen - erst „Weiter“ übernimmt es. Ob ein Gerät danach misst, zeigt das Cockpit an seinen Werten.' },
      { id: 'unterbrechen', title: 'Wenn etwas dazwischenkommt', paragraphs: [
        "Ihre Eingaben bleiben in diesem Browser-Tab erhalten: nach dem Neuladen oder einer neuen Anmeldung geht es am selben Schritt weiter. Eine verlorene Antwort legt nichts doppelt an. „Später einrichten“ oder das Schließen des Dialogs verwirft den Entwurf; was schon gespeichert ist, bleibt.",
      ] },
      { id: 'pruefen', title: 'Woran Sie den erfolgreichen Abschluss erkennen', paragraphs: [
        "Nach dem letzten Schritt öffnet das Cockpit Ihrer Anlage. Sobald die ersten Werte da sind, erscheint einmal die Karte „Ihre Anlage ist live.“ mit einem nächsten Schritt. Solange noch etwas fehlt, zeigt das Cockpit „Ihr Weg zum fertigen EMS“; hat ein Standort noch keine Adresse, fragt die Karte „Wo steht …?“ danach. Eine angelegte Anlage allein bestätigt weder Datenverbindung noch Steuerfreigabe.",
      ] },
    ],
    related: ['box-verbinden', 'einstellungen', 'betriebsmodelle'],
  },
  {
    id: 'box-verbinden', category: 'start', title: 'Die Box verbinden und erste Daten prüfen',
    summary: 'Die Box mit dem QR-Code oder ihrer Kennung verbinden und erkennen, ob sie sich wirklich meldet.',
    keywords: ['Kennung', 'Geräte-ID', 'edge', 'VP', 'Aufkleber', 'QR-Code', 'Scannen', 'Gehäuse', 'Claim', 'Verbinden', 'Erste Daten', 'Lebenszeichen', 'Unbekannt', 'anderes Konto'],
    prerequisite: 'Eine angeschlossene VoltPilot Box und eine Anlage im Portal.',
    sections: [
      { id: 'vorbereiten', title: 'Die richtige Geräte-ID verwenden', paragraphs: [
        "Die Kennung steht unten auf Ihrer Box, unter dem QR-Code: „EDGE-“ und sieben Zeichen. Scannen Sie den QR-Code mit dem Telefon, öffnet sich das Portal und trägt die Kennung selbst ein; verbunden wird erst, wenn Sie es bestätigen. Dieser Browser merkt sich die Kennung bis zum nächsten Tag, auch wenn Sie zwischendurch den Tab schließen. Verwenden Sie diese Kennung, nicht die Seriennummer des Wechselrichters. Die Box wird zuerst verbunden; Wechselrichter, Zähler und Ladepunkte legen Sie danach im Aufbau der Anlage an.",
      ], figure: 'box-verbinden' },
      { id: 'verbinden', title: 'Verbinden und den Eingang kontrollieren', paragraphs: [], steps: [
        'Im Aufbau der Anlage „VoltPilot-Box hinzufügen“ wählen (beim Anlegen einer Anlage fragt der Assistent danach) und die gewünschte Anlage prüfen.',
        'Die Kennung vollständig übertragen und verbinden. Das Feld ergänzt „edge-“ und prüft jedes Zeichen; beachten Sie die Hinweise direkt am Eingabefeld.',
        'Die Box an Strom und Router anschließen: Netzteil in die Buchse „5V“, Netzwerkkabel von der Buchse „WAN“ zu Ihrem Router. Die Seite nach dem Verbinden aktualisiert sich von selbst und zeigt „Ihre Box ist online“, sobald das erste Lebenszeichen ankommt, meist nach wenigen Minuten.',
      ], figure: 'box-verbinden-mobil', note: 'Eine bestätigte Zuordnung und eine aktive Datenverbindung sind zwei verschiedene Schritte. „Wartet auf erste Daten“ ist noch kein gemessener Betriebszustand. Meldet sich die Box 15 Minuten lang nicht, nennt die Seite den Weg zu Ihrem Ansprechpartner.' },
      { id: 'fehler', title: 'Wenn die ID nicht angenommen wird', paragraphs: [
        "Bei unbekannter Kennung vergleichen Sie alle Zeichen mit dem Aufdruck unten auf Ihrer Box. Gehört die Box schon zu Ihrem Konto, zeigt das Portal ihre Anlage. Meldet das Portal „Diese Kennung können wir nicht verbinden“, nennt es aus Datenschutzgründen nicht, woran es liegt: Vielleicht stimmt ein Zeichen nicht, der Installateur hat die Box in seinem Konto eingerichtet, oder sie war vorher anderswo in Betrieb. Stimmt die Kennung, klärt VoltPilot mit ihr, woran es liegt. Nach mehreren abgelehnten Kennungen ist eine Stunde Pause nötig. Verändern Sie die ID nicht, um die Meldung zu umgehen.",
      ] },
    ],
    related: ['geraete', 'probleme', 'kontakt'],
  },
];
