import type { HelpArticle } from '../model';

export const plantArticles: HelpArticle[] = [
  {
    id: 'anlagenmodell', category: 'anlage', title: 'Den Aufbau Ihrer Anlage verstehen',
    summary: 'Wie Anlage, VoltPilot-Box und Geräte zusammengehören und wie Sie ein Gerät hinzufügen.',
    keywords: ['Aufbau', 'Standort', 'Komponente', 'Modell', 'Gerät', 'Box', 'Zuordnung', 'Messwert', 'Hinzufügen', 'Katalog', 'Suche', 'Filter', 'Modbus', 'Ladesäule', 'Batterie', 'Gerätesuche', 'Geräte suchen', 'Heimnetz', 'Seriennummer'],
    sections: [
      { id: 'ordnung', title: 'Von der Anlage bis zum Messwert', paragraphs: [
        "Unter Anlage steht Ihre Anlage als Tabelle: die Geräte, die VoltPilot-Boxen, an denen sie hängen, und weitere Anlagen am selben Standort, jedes mit Art, Zustand und Wert. Ab neun Geräten findet eine Suche Namen, Modelle und Kennungen, und Filter grenzen nach Art, Zustand, Box und Hersteller ein. Ein Gerät kann mehrere Komponenten liefern, etwa Speicher und Netzanschluss. Eine Datenverbindung allein erlaubt noch keine Steuerung.",
      ], figure: 'modell' },
      { id: 'pruefen', title: 'Die eigene Anlage wiedererkennen', paragraphs: [], steps: [
        'Unter Anlage die Namen in der Tabelle prüfen.',
        'Ein Gerät antippen: Der Kurzblick zeigt, was es misst, und führt zur Geräteseite. Gerätetyp und Messgrößen mit der tatsächlichen Installation abgleichen.',
        'Was die Box schon meldet, steht gestrichelt in der Tabelle und lässt sich übernehmen.',
      ] },
      { id: 'hinzufuegen', title: 'Ein Gerät hinzufügen', paragraphs: [
        "Haben Sie angegeben, was zu Ihrer Anlage gehört, beginnt der Katalog mit passenden Kacheln: zu Solar und Batteriespeicher „Wechselrichter und Speicher“, zu BHKW, Wind oder Wasserkraft „Anlagensteuerung“, dazu Wallbox, Wärmepumpe oder Heizstab und immer „Stromzähler“ und „Anderes Gerät“. Ohne Angabe stehen die üblichen Kacheln da. Die Suche findet jedes Gerät, egal was angegeben ist.",
        "Eine Wallbox wählen Sie unter „Laden“ zuerst nach Marke, dann nach Modell; bei Modellen mit OCPP zeigt das Portal eine kurze Anleitung und führt in den Anbinde-Assistenten, alle anderen gehen noch nicht. Fehlt Ihre Marke, wählen Sie „Andere Wallbox“ mit OCPP 1.6. Ohne passende Vorlage stehen Modbus-Geräte als eigener Eintrag im Katalog. Eine VoltPilot-Box oder eine weitere Anlage legen Sie über die Links unten im Katalog an.",
      ], steps: [
        '„Hinzufügen“ oben rechts öffnet den Gerätekatalog „Gerät hinzufügen“. Suchen Sie nach Marke oder Modell, so wie es auf dem Typenschild steht, lassen Sie die Box im Heimnetz suchen oder wählen Sie eine Kachel.',
        'Nach der Wahl öffnet die Einrichten-Seite. Tragen Sie den Anschluss ein; die Box testet dann von selbst und zeigt echte Werte.',
        'Mit echten Werten geht „Speichern“. Danach springt der Aufbau auf das neue Gerät.',
      ], figure: 'geraet-hinzufuegen' },
      { id: 'geraete-suchen', title: 'Geräte im Heimnetz suchen lassen', paragraphs: [
        "„Geräte suchen“ lässt Ihre VoltPilot-Box ihr Heimnetz nach Wechselrichtern, Zählern, Wallboxen und Schaltern durchsuchen. Es wird nur gelesen: die Box meldet sich nirgends an und schreibt nichts. Sie sucht höchstens drei Minuten und nur in ihren eigenen privaten Netzen.",
        "Die Funde stehen in festen Gruppen: was Ihre Hilfe braucht (etwa eine neue Adresse oder ein Passwortschutz), was sich übernehmen lässt, was erkannt, aber mit dieser Box noch nicht anbindbar ist, und was schon eingerichtet ist. Telefone und Rechner stehen nur als Anzahl da. „Woran erkannt?“ zeigt, was das Gerät über sich gesagt hat.",
        "Hat ein eingerichtetes Gerät eine neue Adresse, erkennt die Suche es an der Seriennummer, nie an der Adresse. Ein Tipp übernimmt die neue Adresse für dasselbe Gerät; stellen Sie im Router am besten eine feste IP ein.",
      ], steps: [
        'Auf der Box-Seite „Geräte suchen“ antippen – oder im Katalog „Im Heimnetz suchen“. Die Suche dauert meist unter einer Minute; Sie können das Fenster schließen, sie läuft weiter.',
        'Beim gefundenen Gerät „Übernehmen“ antippen. Die Einrichten-Seite öffnet mit dem Anschluss aus der Suche; der Test startet von selbst. Gefragt wird nur, was die Suche nicht lesen kann, etwa das Modell vom Typenschild.',
        'Mit echten Werten speichern. Danach führt der Weg zurück zur Liste, das nächste Gerät steht oben.',
      ], note: 'Ist der Knopf ausgegraut, steht darunter der Grund: die Box meldet sich gerade nicht, sie braucht ein Update („Update nötig für: Gerätesuche“) oder es läuft schon eine Suche, die Sie mitansehen können.' },
      { id: 'einrichten', title: 'Die Einrichten-Seite lesen', paragraphs: [
        "Die Leiste links zeigt, was fertig ist, was jetzt dran ist und was danach kommt. Solange etwas fehlt, steht der Grund neben „Speichern“. Ein Test ohne gültige Werte speichert nichts; die Hinweise darunter nennen, was Sie prüfen können.",
      ], figure: 'geraet-einrichten' },
      { id: 'unvollstaendig', title: 'Wenn das Modell unvollständig ist', paragraphs: [
        "Fehlende Komponenten oder Zuordnungen können Werte und Ansichten unvollständig machen. Prüfen Sie vorhandene Einträge, Synchronisation und Messwerte, bevor Sie ein Gerät erneut hinzufügen.",
      ] },
    ], related: ['geraete', 'geraete-suchen', 'box-verbinden', 'probleme'],
  },
  {
    id: 'geraete-suchen', category: 'anlage', title: 'Geräte suchen: was die Box liest und was bleibt',
    summary: 'Was die Gerätesuche im Heimnetz tut und nicht tut, was gespeichert wird und warum ein Gerät fehlen kann.',
    keywords: ['Gerätesuche', 'Geräte suchen', 'Heimnetz', 'Suche', 'finden', 'nicht gefunden', 'Datenschutz', 'Passwort',
      'anbindbar', 'Netz der Box', 'Docker', 'Rechner', 'Letzte Suchen', 'Modbus TCP'],
    prerequisite: 'Eine VoltPilot-Box, die sich gerade meldet und die Gerätesuche kennt. Ohne sie nennt der Knopf „Geräte suchen“ den Grund, etwa „Update nötig für: Gerätesuche“.',
    sections: [
      { id: 'nur-lesen', title: 'Was die Suche tut – und was nicht', paragraphs: [
        "Auf Knopfdruck fragt Ihre VoltPilot-Box die Geräte in ihrem Netz, wer sie sind. Es wird nur gelesen: Die Box meldet sich nirgends an, probiert kein Passwort aus und ändert an keinem Gerät eine Einstellung. Verlangt ein Gerät eine Anmeldung, sagt die Suche das; den Passwortschutz schalten Sie dann in der App des Geräts aus.",
        "Gesucht wird nur in privaten Netzen der Box: im Heimnetz, in dem sie hängt, und im Netz der Box, wenn sie selbst eines aufspannt – je Netz in höchstens 254 Adressen (ein /24-Netz). Eine Suche dauert höchstens drei Minuten, meist unter einer; je Box sind 6 Suchen pro Stunde möglich.",
      ] },
      { id: 'wer-und-was-bleibt', title: 'Wer suchen darf und was gespeichert wird', paragraphs: [
        "Suchen und die Ergebnisse ansehen darf, wer an der Anlage Geräte einrichten darf – dasselbe Recht wie für „Gerät hinzufügen“. Fehlt es, steht statt des Knopfs, wer es darf. Unter „Letzte Suchen“ sehen Sie, wer wann gesucht hat.",
        "VoltPilot speichert Energie-Geräte (Wechselrichter, Zähler, Wallboxen, Schalter) und Netz-Technik wie Router oder WLAN-Zugangspunkte mit Hersteller, Modell und Adresse. Nach 30 Tagen werden die Suche und ihre Funde gelöscht; festgehalten bleibt nur, wer wann gesucht hat, wie viele Geräte es waren und welche gefundenen Geräte Sie übernommen haben. Telefone, Tablets und Rechner erscheinen nur als Anzahl. Ein nicht erkanntes Gerät steht mit seiner Adresse (und, wenn bekannt, offenen Ports) in der Liste, wenn Ihre VoltPilot-Box ein eigenes Gerät im Netz ist; läuft sie als Programm auf einem Rechner (Docker), bleibt es bei der Anzahl. MAC-Adressen und die Namen, die Geräte im Heimnetz tragen, speichert VoltPilot nicht.",
      ] },
      { id: 'gruppen', title: 'Die Gruppen der Ergebnisse', paragraphs: [
        "„Bereit zum Übernehmen“ führt mit einem Tipp in die Einrichten-Seite; der Test startet von selbst. Stehen dort mehrere Geräte ohne offene Frage, prüft und speichert „Alle übernehmen“ sie nacheinander; klappt es bei einem nicht, steht der Grund an diesem Gerät. Zähler und neue Baureihen übernehmen Sie einzeln, weil nur Sie die Fragen dazu beantworten können. „Braucht Ihre Hilfe“ nennt, was Sie zuerst tun müssen, etwa eine Schnittstelle einschalten oder eine neue Adresse bestätigen. „Schon eingerichtet“ zeigt, was die Anlage bereits kennt.",
        "„Erkannt, mit dieser Box noch nicht anbindbar“ heißt: Die Box weiß, was das Gerät ist, kann es aber noch nicht lesen. Entweder liest es eine andere Art von VoltPilot-Box schon, oder VoltPilot hat dafür noch keinen Leseweg. Einrichten lässt es sich darum hier nicht. „Vielleicht ein Energie-Gerät“ antwortet, verrät aber nicht genug über sich; „Woran erkannt?“ zeigt, was das Gerät gesagt hat.",
      ] },
      { id: 'nicht-gefunden', title: 'Wenn ein Gerät nicht gefunden wird', paragraphs: [
        "Findet die Suche kein Energie-Gerät, stellt sie vier Fragen. Gerät aus? Manche Datenlogger schlafen nachts, wenn keine Sonne scheint. Anderes Netz? Die Box nennt die Netze, in denen sie gesucht hat; ein Gerät in einem anderen Netz findet sie nicht. Schnittstelle aus? Bei SMA, Fronius, KOSTAL und Huawei muss am Gerät Modbus TCP eingeschaltet sein, bei go-e in der App „HTTP API v2“. Nicht gesucht? Dann nennt die Box die Hersteller, nach denen sie noch nicht suchen kann.",
        "Ein Gerät, das nicht dabei ist, ist deshalb nicht „nicht vorhanden“. Suchen Sie bei schwachem WLAN oder am Morgen ruhig ein zweites Mal, oder fügen Sie das Gerät von Hand hinzu.",
      ] },
      { id: 'box-auf-rechner', title: 'Eine Box auf einem eigenen Rechner', paragraphs: [
        "Läuft Ihre VoltPilot-Box als Programm auf einem eigenen Rechner (Docker), sucht sie durch dessen Netzanschluss: in den Adressen um die Adresse im Heimnetz, die bei der Einrichtung eingetragen wurde. Fehlt diese Adresse, beginnt die Suche nicht und sagt das – fragen Sie dann Ihren Installateur.",
        "Eine solche Box hört keine Rundrufe im Heimnetz. Sie kann Telefone, Rechner und andere Geräte darum nicht unterscheiden und zählt sie als „unbekannte Geräte“ – ohne deren Adresse. Eine VoltPilot-Box, die als eigenes Gerät im Netz steht, listet die Adresse jedes unbekannten Geräts einzeln auf. Energie-Geräte findet sie über dieselben Fragen an jede Adresse.",
      ] },
    ], related: ['anlagenmodell', 'geraete', 'box-verbinden'],
  },
  {
    id: 'geraete', category: 'anlage', title: 'Box, Geräte und Befehle prüfen',
    summary: 'Verbindung, Konfiguration und die tatsächliche Wirkung einer Aktion auseinanderhalten.',
    keywords: ['Offline', 'Online', 'Wechselrichter', 'Gerät', 'Box', 'Befehl', 'Verbindung', 'Synchronisation', 'Rückmeldung',
      'Anbindung', 'Anschluss', 'Gateway', 'Logger', 'Datenquelle', 'Kennung'],
    sections: [
      { id: 'box', title: 'Die Box ist der Verbindungsweg', paragraphs: [
        "Prüfen Sie auf der Box-Seite letzten Kontakt und Verbindung. Eine erreichbare Box garantiert keine Messung von jedem angeschlossenen Gerät. Öffnen Sie für Details die jeweilige Geräteseite.",
      ], figure: 'box' },
      { id: 'anbindung', title: 'Die Anbindung eines Geräts', paragraphs: [
        "Wie VoltPilot ein Gerät erreicht, steht auf seiner Geräteseite unter „Gerät & Verbindung“ als „Anbindung“: Protokoll und Adresse im Netz der Anlage und die VoltPilot-Box, die es liest. Die Anbindung gehört zum Gerät — tauschen Sie die Box, liest die neue Box über denselben Weg weiter. Die kleine Kennung daneben (etwa „DQ-1“) brauchen Sie nur für Rückfragen an den Support.",
        "Beim Verbinden einer Steuerung heißt dieser Schritt „Anschluss“: Sie tragen Adresse und Geräte-ID ein, die Box prüft den Weg, und der Anschluss heißt danach wie das Gerät. Antworten hinter einer Adresse mehrere Geräte, etwa vier Zähler hinter einem Zählergateway, binden Sie zuerst das Gateway an („Gateway oder Logger anbinden“ auf der Box-Seite) und fügen danach die Geräte hinzu.",
      ] },
      { id: 'aenderung', title: 'Gespeichert, übertragen, wirksam', paragraphs: [
        "Gespeichert, übertragen und wirksam sind unterschiedliche Zustände. Prüfen Sie Synchronisation und Rückmeldung. Verbindungsdaten müssen zur Installation passen; beim Entfernen zählt der im Dialog beschriebene Umfang.",
      ], diagram: 'proof', figure: 'geraete' },
      { id: 'befehle', title: 'Die Befehls-Historie lesen', paragraphs: [
        "Öffnen Sie die Befehls-Historie am Gerät und prüfen Sie Zeitpunkt, Aktion und Rückmeldung. Ein Timeout ist kein bestätigter Erfolg. Kontrollieren Sie den Zustand, bevor Sie eine verzögert angezeigte Aktion wiederholen.",
      ] },
    ], related: ['anlagenmodell', 'probleme', 'kontakt'],
  },
  {
    id: 'einstellungen', category: 'anlage', title: 'Einstellungen und Tarife verstehen',
    summary: 'Die Angaben, auf denen Darstellung und Planung Ihrer Anlage beruhen.',
    keywords: ['Netzentgelt', 'Modul 3', '14a', 'Netzbetreiber', 'Preisblatt', 'Tarif', 'Strompreis', 'Vergütung', 'Anzulegender Wert', 'Bezugspreis', 'Netzladen', 'Standort', 'Kapazität', 'Einstellungen', 'Ausstattung', 'Was gehört zu Ihrer Anlage'],
    sections: [
      { id: 'finden', title: 'Mit der gesuchten Größe beginnen', paragraphs: [
        "Die Einstellungen stehen als kurze Liste in Gruppen: zuerst die Angaben zur Anlage, dann Strom & Geld; einen von VoltPilot eingerichteten Speicher in einer eigenen Gruppe. Jede Zeile zeigt ihren aktuellen Wert; ein Tippen öffnet das Bearbeiten mit Erklärung und Einheit. Ein Schloss kennzeichnet Werte, die VoltPilot eingerichtet hat.",
      ], figure: 'einstellungen' },
      { id: 'ausstattung', title: 'Was gehört zu Ihrer Anlage?', paragraphs: [
        "Die Zeile „Ausstattung“ unter den Angaben sagt, was zu Ihrer Anlage gehört: Solar, BHKW / Biogas, Wind, Wasserkraft, Batteriespeicher, Wallbox, Wärmepumpe, Heizstab - oder nur Verbrauch. Danach richten sich Wörter und Bereiche im Portal, etwa ob es eine Sonnenprognose oder einen Fahrplan gibt und womit „Gerät hinzufügen“ beginnt.",
        "Bevor Sie speichern, nennt das Blatt, was dadurch im Portal neu erscheint und was wegfällt. Was Ihre Box misst oder die Anlagensteuerung meldet, bleibt dabei, auch wenn Sie es abwählen. Für BHKW / Biogas, Wind und Wasserkraft rechnet VoltPilot noch keine Prognose - das Blatt und die Prognose-Seite sagen es so. „Angabe zurücknehmen“ macht die Ausstattung wieder unbekannt oder lässt nur gelten, was Ihre Daten belegen. Ändern kann sie, wer die Anlage verwalten darf.",
      ] },
      { id: 'geld', title: 'Bezug und Einspeisung getrennt erfassen', paragraphs: [
        "Bezugstarif und Einspeisevergütung gelten für entgegengesetzte Stromrichtungen. Übertragen Sie Werte aus Ihren Unterlagen mit korrekter Einheit und Tarifart. Falsche Angaben beeinflussen Planung und wirtschaftliche Einordnung.",
      ] },
      { id: 'netzentgelt-nach-uhrzeit', title: 'Netzentgelt nach Uhrzeit', paragraphs: [
        "Rechnet Ihre Stromrechnung nach „Modul 3“ ab, kostet das Netz je nach Uhrzeit mehr oder weniger. Im Blatt „Strompreis“ antworten Sie auf „Kostet Ihr Netz je nach Uhrzeit anders?“ mit „Ja, nach Uhrzeit“, wählen Ihren Netzbetreiber und sehen das Tagesband mit den drei Preisen. Stimmen die Preise nicht, tragen Sie sie vom Preisblatt ein. „Gilt ab“ legt fest, ab welchem Tag gerechnet wird; die Zeit davor bleibt. Mit Leistungsmessung gibt es Modul 3 nicht, dann erscheint die Frage nicht.",
        "Danach rechnet der Fahrplan mit den Stufen, und die Erlöse nennen je Monat, was sie gespart oder zusätzlich gekostet haben. Die Preise stammen aus der Par14a-Database (the78mole, CC BY 4.0), je Netzbetreiber übernommen und mit Umsatzsteuer gerechnet.",
      ] },
      { id: 'speichern', title: 'Eine Änderung überprüfen', paragraphs: [
        "Kontrollieren Sie nach dem Speichern den übernommenen Wert und offene Voraussetzungen. Schalter wie „Netzladen“ wirken sofort; die Zeile nennt danach die Folge und bietet „Rückgängig“. Auswirkungen können erst nach neuer Planung oder Übertragung sichtbar werden.",
      ] },
    ], related: ['speicher', 'marktpreise', 'erloese'],
  },
  {
    id: 'standort-zuordnung-korrigieren', category: 'anlage', title: 'Standort-Zuordnung korrigieren',
    summary: 'Eine falsche erste Zuordnung berichtigen, ohne Messwerte oder Steuerung zu verändern.',
    keywords: ['Standort', 'Zuordnung', 'korrigieren', 'rückwirkend', 'umziehen', 'archivieren'],
    sections: [
      { id: 'korrigieren-oder-umziehen', title: 'Korrigieren oder umziehen?', paragraphs: [
        'War die Anlage seit ihrem ersten Tag dem falschen Standort zugeordnet, wählen Sie „Zuordnung korrigieren“. Zieht die Anlage erst jetzt um, verwenden Sie weiterhin „Anderem Standort zuordnen“ und den tatsächlichen Umzugstag.',
      ] },
      { id: 'folgen-pruefen', title: 'Folgen vor dem Speichern prüfen', paragraphs: [
        'Bei der Korrektur ist „Gültig ab“ mit dem ersten Tag der Anlage vorbelegt. Sie können den Tag ändern. Die Vorschau zeigt, welche Zuordnungszeiträume rückwirkend geändert werden.',
        'Steuerung und Messwerte bleiben unberührt. Auch die Teilnahme der Anlage an ihren Funktionen bleibt bestehen.',
      ] },
      { id: 'alter-standort', title: 'Den bisherigen Standort erhalten oder archivieren', paragraphs: [
        'Es gibt keinen Zustand „wieder nicht zugeordnet“: Die Anlage gehört nach der Korrektur zu ihrem richtigen Standort.',
        'Ist der bisherige Standort danach leer, können Sie ihn archivieren. Dabei wird nichts gelöscht; seine Geschichte bleibt erhalten.',
      ] },
    ], related: ['einstellungen', 'anlagenmodell', 'probleme'],
  },
];
