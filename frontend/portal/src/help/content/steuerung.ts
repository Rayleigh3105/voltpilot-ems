import type { HelpArticle } from '../model';

export const controlArticles: HelpArticle[] = [
  {
    id: 'geraete-steuern', category: 'steuern', title: 'Geräte steuern: Aus, Smart, Ein',
    summary: 'Was gerade läuft und warum, wer den eigenen Strom zuerst bekommt und wie Sie ein Gerät mit Ende ein- oder ausschalten.',
    keywords: ['Steuerung', 'Geräte', 'Smart', 'Eingriff', 'Reihenfolge', 'Sonnenstrom', 'Tagesbild', 'Szene', 'Urlaub', 'nur messen', 'anhalten', 'fortsetzen', 'Heizstab', 'Wärmepumpe', 'Pool', 'Motor', 'BHKW', 'Leistung begrenzen', 'drosseln'],
    sections: [
      { id: 'jetzt', title: 'Lesen, was jetzt läuft', paragraphs: [
        "Unter Steuerung → Geräte steht oben in einem Satz, was gerade läuft und warum, darunter, wohin der eigene Strom geht. Das Tagesbild zeigt bis jetzt Gemessenes, danach Plan und Erwartung. Ein Gerät ohne Leistungsmessung nennt seinen Zustand, aber keine erfundene Leistung.",
      ], figure: 'steuerung-geraete' },
      { id: 'smart', title: 'Aus, Smart, Ein', paragraphs: [
        "Jedes Gerät hat drei Zustände. Smart ist sein Auftrag, als Satz lesbar, etwa „Mit Sonnenstrom ab 1,0 kW“. Aus und Ein sind Ihr Eingriff: immer mit Ende, danach wieder Smart. Das Blatt nennt vorher die Folgen. Dass die Box den Eingriff angenommen hat, heißt noch nicht, dass das Gerät läuft; das zeigt erst die Messung.",
      ] },
      { id: 'speicher-ziel', title: 'Den Speicher auf einen Ladestand bis zu einer Uhrzeit laden', paragraphs: [
        "Im Blatt des Speichers wählen Sie unter „Laden“ statt „Für eine Zeit“ den Punkt „Auf einen Ladestand“: den Ladestand und bis wann, 30 Minuten bis 24 Stunden voraus. Vorher sehen Sie, wann er lädt, was es gegenüber Smart kostet und ob es erreichbar ist. Bis zur Uhrzeit gibt er nichts von dem ab, was er für das Ziel braucht; danach läuft er wieder Smart. „Smart“ beendet das Ziel sofort, „Halten“ oder ein neues Ziel ersetzen es.",
        "Schutzgrenzen, die Steuerung nach § 14a, die Einspeisegrenze, ein Lastspitzenziel, die Bezugsgrenze in Hochlastzeiten und „nur mit Sonnenstrom laden“ gehen vor. Die Auswahl erscheint nur, wenn VoltPilot den Speicher steuert und die VoltPilot-Box das Ziel beherrscht.",
      ] },
      { id: 'reihenfolge', title: 'Wer bekommt den eigenen Strom zuerst?', paragraphs: [
        "Die Liste der Geräte ist die Reihenfolge für den eigenen Strom, samt Speicher. Ihr Titel folgt der Ausstattung: mit Solar „Wer bekommt Sonnenstrom zuerst?“, mit einem anderen Erzeuger „Wer bekommt den eigenen Strom zuerst?“, sonst „Wer bekommt Strom zuerst?“. Mit „Ändern“ verschieben Sie Einträge; die neue Reihenfolge gilt ab dem Speichern. Geräte mit fester Zeit oder Frist stehen darunter, weil sie nicht auf Überschuss warten.",
      ] },
      { id: 'neu', title: 'Ein neu verbundenes Gerät', paragraphs: [
        "Geräte legen Sie in der Anlage an, nicht in der Steuerung. Hat ein Gerät noch keinen Auftrag, fragt die Steuerung einmal: Vorschlag übernehmen, anders einstellen oder nur messen. „Nur messen“ gilt, bis Sie unter „noch nicht gesteuert“ auf „Steuern“ tippen.",
      ] },
      { id: 'anhalten', title: 'Steuerung anhalten und fortsetzen', paragraphs: [
        "Oben rechts steht, was gilt: „Automatik an“, „Pausiert bis …“ oder „Angehalten seit …“. Ein Tipp darauf öffnet „Steuerung anhalten“: für 30 Minuten bis 4 Stunden oder „Bis ich fortsetze“, wofür ein eigenes Recht nötig ist. Erst „Anhalten“ hält an. Solange angehalten ist, schaltet VoltPilot nichts; Regeln und das Betriebsmodell des Speichers wirken nicht, Schutzgrenzen gelten weiter. „Fortsetzen“ steht dann im Band über allen Reitern.",
        "Nimmt eine Anlage nicht an „Steuern & Optimieren“ teil, zeigt Steuerung → Geräte nur, was gemessen wird, und die Geräte als Liste. Ein Tipp auf ein Gerät zeigt seine Messwerte und seine Steuerart.",
      ] },
      { id: 'szenen', title: 'Szenen: ein Tipp, mehrere Geräte', paragraphs: [
        "Unter Regeln pausieren Szenen wie „Urlaub“ mehrere Geräte zugleich. Im Blatt wählen Sie die Geräte; die Szene gilt, bis Sie sie beenden, und setzt dann genau diese Geräte fort. Pausiert heißt: VoltPilot schaltet das Gerät nicht, es gilt sein sicherer Zustand. Eine Szene stellt keine Temperatur und keine Ladeart um.",
      ] },
      { id: 'motor-begrenzen', title: 'Die Leistung eines Motors begrenzen', paragraphs: [
        "Hängt ein Motor an einer Anlagensteuerung, die eine Leistungsgrenze annimmt, steht dort „Leistung begrenzen“. Sie wählen, wie viel kW er höchstens leistet und wie lange: auf Zeit oder bis Sie die Grenze aufheben. „Gesetzt“ heißt noch nicht, dass der Motor darunter liegt; „folgt“ steht erst da, wenn die gemessene Leistung unter der Grenze ist.",
        "Solange der Netzbetreiber begrenzt, geht seine Grenze vor und Sie können keine neue setzen. Eine Grenze, die Sie vorher gesetzt haben, bleibt gesetzt und gilt danach weiter. Aufheben geht immer. Ein von Hand abgestellter Motor startet von selbst wieder, wenn die Zeit um ist oder die VoltPilot-Box ausfällt: Für Arbeiten am Motor schalten Sie ihn vor Ort ab und sichern ihn.",
      ] },
    ], related: ['regeln', 'betriebsmodelle', 'ladepark'],
  },
  {
    id: 'betriebsmodelle', category: 'steuern', title: 'Betriebsmodelle und Voraussetzungen',
    summary: 'Was VoltPilot für Ihre Anlage tun kann und welche Voraussetzungen dafür erfüllt sein müssen.',
    keywords: ['Betriebsmodelle', 'Steuerung', 'Eigenverbrauch', 'Marktoptimierung', 'Direktvermarktung', 'Lastspitzenkappung'],
    sections: [
      { id: 'ziel', title: 'Das Betriebsziel Ihrer Anlage', paragraphs: [
        "Unter Steuerung → Geräte öffnet „Was immer gilt → Speicher“ das Blatt des Speichers. Dort stehen die Betriebsmodelle mit Nutzen und Voraussetzungen: Eigenverbrauch, Marktoptimierung, Lastspitzenkappung oder Hochlastzeiten meiden. Die Verteilung auf Ladepunkte steht unter Steuerung → Laden.",
      ], figure: 'steuerung' },
      { id: 'voraussetzungen', title: 'Fehlende Ausstattung oder fehlende Angabe?', paragraphs: [
        "Prüfen Sie, ob Ausstattung fehlt oder nur eine Angabe wie der Tarif. Folgen Sie dem angebotenen Weg zu Geräten, Einstellungen oder VoltPilot. Eine Erklärung allein erteilt keine Gerätefreigabe.",
      ] },
      { id: 'wechsel', title: 'Ein Modell bewusst wechseln', paragraphs: [
        "Wählen Sie ein anderes Modell, nennt das Blatt vor dem Übernehmen die Folgen: welches Modell den Speicher übernimmt und welches endet. Der Wechsel gilt ab dem nächsten Fahrplan. Kontrollieren Sie danach die aktive Auswahl und eigene Regeln. Der lokale Schutz des Netzanschlusses bleibt davon getrennt.",
      ] },
    ], related: ['geraete-steuern', 'regeln', 'speicher', 'lastspitzen'],
  },
  {
    id: 'regeln', category: 'steuern', title: 'Regeln erstellen und kontrollieren',
    summary: 'Vom gewünschten Verhalten über die Prüfung bis zur aktiven Regel und ihrem Verlauf.',
    keywords: ['Automatik', 'Regeln', 'Vorlage', 'Baukasten', 'Satzbaukasten', 'Probelauf', 'Folgen', 'Aktivieren', 'Verbraucher', 'Szene'],
    prerequisite: 'Ein geeignetes Gerät und die für die jeweilige Regel angebotenen Freigaben.',
    sections: [
      { id: 'absicht', title: 'Mit einer konkreten Aufgabe beginnen', paragraphs: [
        "Unter Steuerung → Regeln beginnen Sie mit „Neue Regel“ oder einer Vorlage. Eine Regel ist ein Satz, etwa „Wenn der Börsenpreis unter 10 ct/kWh liegt: Heizstab einschalten.“ Jeder Baustein – Bedingung, Wert, Gerät und Aktion – lässt sich antippen und ändern.",
      ], figure: 'regeln' },
      { id: 'ablauf', title: 'Erstellen, prüfen, aktivieren', paragraphs: [], steps: [
        '„Neue Regel“ oder eine Vorlage wählen und das Gerät prüfen, das die Regel schalten soll.',
        'Bedingung und Wert antippen und einstellen. Bausteine, die die Box noch nicht ausführen kann, sind als „kommt noch“ markiert.',
        'Den Probelauf lesen: wann die Regel heute und morgen greifen würde und wie viel Energie das ungefähr bedeutet. Wo Preise oder Messwerte fehlen, steht das dabei.',
        'Mit „Weiter: Folgen“ die Folgen prüfen und die Regel aktivieren. Anschließend kontrollieren, ob sie unter „Ihre Regeln“ als an geführt wird.',
      ], figure: 'regeln-mobil', note: 'Eine aktive Regel ist eine Vorgabe an die Box. Ob das Gerät tatsächlich läuft, zeigt erst die gemessene Wirkung am Gerät.' },
      { id: 'kontrolle', title: 'Status und Verlauf gehören zur Regel', paragraphs: [
        "Jede Regel zeigt, ob sie gerade greift, wann sie heute schon gegriffen hat, und einen Streifen für den Tag. Eine aktive Regel kann auf ihre Bedingung warten. Ausschalten wirkt sofort und fragt nicht nach. „Heute passiert“ listet Regeln, Eingriffe und Szenen mit Uhrzeit.",
      ] },
    ], related: ['geraete-steuern', 'betriebsmodelle', 'probleme'],
  },
  {
    id: 'speicher', category: 'steuern', title: 'Speichergrenzen und Reserven',
    summary: 'Kapazität, Ladeleistung, Ladestand und reservierte Energie auseinanderhalten.',
    keywords: ['Batterie', 'Akku', 'SoC', 'Reserve', 'Reservierung', 'Kapazität', 'Netzladen', 'Schonung', 'Grenzen'],
    prerequisite: 'Eine Anlage mit Speicher.',
    sections: [
      { id: 'groessen', title: 'Die Größen Ihres Speichers', paragraphs: [
        "Kapazität wird in kWh, Lade- und Entladeleistung in kW angegeben. Der Ladestand zeigt den Füllstand. Grenzen und Reserven bestimmen, welcher Teil davon für eine Aufgabe nutzbar ist.",
      ], figure: 'einstellungen' },
      { id: 'reservierungen', title: 'Mehrere Aufgaben teilen sich einen Speicher', paragraphs: [
        "Reservierungen halten Energie für bestimmte Aufgaben zurück. Mehr Reserve lässt weniger Raum für andere Aktionen. Prüfen Sie die Reservierungen unter Steuerung zusammen mit den Einstellungen.",
      ], diagram: 'storage' },
      { id: 'erwartung', title: 'Warum er nicht bis ganz leer oder ganz voll fährt', paragraphs: [
        "Prüfen Sie Fahrplan, Messwerte und Einstellungen. Grenzen, Reserven, Tagesplanung und das Gerät können die Nutzung begrenzen. Ändern Sie technische Werte nur anhand der passenden Gerätedaten.",
      ] },
    ], related: ['fahrplan', 'regeln', 'einstellungen'],
  },
  {
    id: 'lastspitzen', category: 'steuern', title: 'Lastspitzen erkennen und begrenzen',
    summary: 'Die Leistungsansicht und das Ziel der Lastspitzenkappung verstehen.',
    keywords: ['Peak Shaving', 'Lastspitzenkappung', 'Leistungspreis', 'Gewerbe', 'Netzleistung', 'Spitzenlast'],
    prerequisite: 'Eine dafür geeignete und konfigurierte Anlage; die Ansicht erscheint mit Lastspitzenkappung.',
    sections: [
      { id: 'leistung', title: 'Leistungsspitzen sind keine Energiesummen', paragraphs: [
        "Gleichzeitige Verbraucher erhöhen den Netzbezug. Die Ansicht zeigt Netzleistung und Ziel. Beachten Sie den Zeitraum: Eine Momentanspitze und ein Viertelstundenmittel sind verschiedene Größen; beide werden in kW angegeben.",
      ], figure: 'lastspitzen' },
      { id: 'ziel', title: 'Wie das Betriebsmodell eingreift', paragraphs: [
        "Der Speicher kann Bezugsspitzen abfangen, solange Energie und Leistung reichen. Das Ziel ist keine unbegrenzte Garantie; Verbrauch, Gerätegrenzen und fehlende Messungen können die Wirkung begrenzen.",
      ] },
      { id: 'pruefung', title: 'Eine Überschreitung nachvollziehen', paragraphs: [
        "Vergleichen Sie im betroffenen Zeitraum Netzleistung, Ziel und Speicherzustand. Prüfen Sie, ob das Modell aktiv war und Daten vorlagen. Notieren Sie Zielwert und Hinweise für eine Rückfrage.",
      ] },
    ], related: ['betriebsmodelle', 'speicher', 'messwerte'],
  },
  {
    id: 'ladepark', category: 'steuern', title: 'Einen Ladepark betreiben',
    summary: 'Ladepunkte, verfügbare Leistung und Anschlussgrenzen gemeinsam betrachten.',
    keywords: ['Wallbox', 'Ladesäule', 'OCPP', 'Lastmanagement', 'Elektroauto', 'Ladepunkt', 'Priorität'],
    prerequisite: 'Eine Anlage mit angebundenen Ladepunkten.',
    sections: [
      { id: 'ueberblick', title: 'Ein Ort für jeden Ladepunkt', paragraphs: [
        "Unter Steuerung → Laden steht jeder Ladepunkt mit einer Bühne: Zustand, Leistung und - solange geladen wird - die Herkunft des Stroms (Sonne, Speicher oder Netz) in Klartext. Aus · Smart · Schnell schalten Sie nur hier; die Geräteseite und das Gerätblatt zeigen denselben Zustand nur noch an und führen mit einem Knopf zu dieser Seite. Ein erreichbarer Ladepunkt lädt nicht automatisch: Fahrzeug, Freigabe oder Leistungsanforderung können fehlen.",
      ], figure: 'ladepark' },
      { id: 'verteilung', title: 'Leistung innerhalb des Anschlusses verteilen', paragraphs: [
        "Die Grenze Ihres Hausanschlusses steht unter Anlage › Einstellungen in der Zeile „Netzanschluss“. Bremst sie gerade, steht oben „Mehr lässt Ihr Hausanschluss gerade nicht zu.“ Das Lastmanagement bleibt innerhalb dieser Grenze; andere Verbraucher verkleinern den Spielraum. Vorrang beeinflusst die Verteilung, erweitert aber keine physische Grenze.",
        "Misst Ihr Zähler jede Phase, können Sie mit einer aktuellen Box-Version im selben Fenster „Jede Phase schützen“ einschalten und die Hauptsicherung je Phase in A eintragen. Das Auto lädt dann langsamer, bevor eine Phase voll ist; oben steht zum Beispiel „Phase L1 ist fast voll.“ und hinter „Warum?“ der Strom je Phase. VoltPilot verringert nur das Laden und ersetzt keine Sicherung.",
      ] },
      { id: 'einzeln', title: 'Einen Ladepunkt genauer prüfen', paragraphs: [
        "Je Ladepunkt wählen Sie „Womit laden“: „Nur Sonne“ (Nur Überschuss, sonst Pause), „Sonne + Minimum“ (Immer etwas, Sonne obendrauf), „Sonne + Speicher“ (Sonne, dazu der Speicher-Rest) oder „Günstig“ (Netzstrom, wenn er billig ist). Ein Tipp auf die Zeile öffnet das Blatt „Womit laden?“: Antippen ändert nur die Vorschau – ein Band bis zur Abfahrt nach Sonne, Speicher und Netz, dazu wie viel möglich ist, wie viel davon Netzstrom und was eine kWh im Schnitt kostet. Erst „So laden“ schickt die Wahl an die Box. Im selben Blatt setzen Sie ein Ladeziel wie „+20 kWh bis 7 Uhr“ und bei „Günstig“ die Preisgrenze für den Bezugspreis.",
        "Gewählt ist nicht geladen: Nach „So laden“ zeigt die Karte drei Schritte – gesendet, Box hat übernommen, Wirkung gemessen. Erst die Messung der Säule belegt, was am Auto ankommt. Ein neuer Ladepunkt lädt immer sofort voll, bis Sie unter „Womit laden einstellen“ eine Wahl treffen; vorgewählt ist dann „Sonne + Minimum“.",
        "„Sonne + Speicher“ gibt dem Auto zum Sonnenstrom, was der Speicher laut vorsichtiger Prognose bis zur nächsten Sonne nicht braucht. Die Untergrenze rechnet der Fahrplan je Viertelstunde neu; fehlt die Prognose oder ein aktueller Ladestand, lädt das Auto nur mit Sonnenstrom. Wie viel Reserve der Speicher zusätzlich behält, stellen Sie unter „Reserve für Sonne + Speicher“ ein. VoltPilot muss Ihren Speicher dafür nicht steuern: Steuert es ihn nicht, beobachtet die Box Ladestand und Speicherleistung, und Ihr Wechselrichter deckt die Wallbox selbst. Kommt dabei Strom aus dem Netz, nimmt die Box die Freigabe zurück.",
      ] },
      { id: 'ladungen-autos', title: 'Ladungen und Autos', paragraphs: [
        "Unter „Ladungen“ stehen die letzten abgeschlossenen Ladevorgänge dieses Ladepunkts mit ihrer Menge in kWh. Unter „Autos“ geben Sie einer Ladekarte einen Namen und eine eigene Steuerart, falls sie anders laden soll als der Ladepunkt - derselbe Dialog wie auf der Seite Ladevorgänge.",
        "Kennung, Sicherheitsprofil und Ausfall-Schutz der Wallbox stehen nicht mehr hier, sondern auf ihrer Geräteseite; eine ruhige Zeile führt dorthin.",
      ] },
    ], related: ['ladevorgaenge', 'geraete-steuern', 'probleme'],
  },
  {
    id: 'ladevorgaenge', category: 'steuern', title: 'Ladevorgänge nachvollziehen',
    summary: 'Aktuelle Ladungen beobachten und Vorgänge in der Detailansicht eines Ladepunkts nachvollziehen.',
    keywords: ['Laden', 'Auto', 'Ladesitzung', 'Transaktion', 'Wallbox', 'Ladehistorie'],
    prerequisite: 'Angebundene Ladepunkte und verfügbare Ladevorgangsdaten.',
    sections: [
      { id: 'finden', title: 'Den passenden Vorgang auswählen', paragraphs: [
        "Ladevorgänge zeigt Ladeleistung, Anschlüsse und Zustände. Bei Speicheranlagen kann die Ansicht im Fahrplan liegen; reine Ladeparks haben einen eigenen Bereich. Prüfen Sie Anschluss, Beginn und den Grund für Laden oder Warten.",
      ], figure: 'ladevorgaenge' },
      { id: 'details', title: 'Messungen und Ereignisse zusammen lesen', paragraphs: [
        "Über Geräteseite öffnen Sie Vorgänge, Messwerte und Protokoll des Ladepunkts. Momentane kW und geladene kWh sind verschiedene Größen. Datenlücken bestätigen keine Ladung von null kWh.",
      ] },
      { id: 'fragen', title: 'Bei einer unerwarteten Unterbrechung', paragraphs: [
        "Prüfen Sie, ob die Ladung beendet ist oder aktuelle Daten fehlen. Kontrollieren Sie Ladepunktzustand, Freigabe und Leistung. Für Rückfragen nennen Sie Anschluss und Zeitraum. Die Ansicht ist keine Laderechnung.",
      ] },
    ], related: ['ladepark', 'messwerte', 'kontakt'],
  },
];
