# OCPP-Steuerung: Einrichtung und Nachweise

Die Kunden-Box bleibt das lokale OCPP-1.6-Central-System. Das Portal speichert
Einstellungen und zeigt die Meldungen der Box. Ein Speichern beweist weder die
Übernahme noch die physische Wirkung an einer Säule.

## Kundenablauf

1. **Anlage → Komponenten → Ladepunkt → Steuerung & Grenzen** öffnen. Die Säule
   muss mit ihrer eingetragenen Kennung an der Box verbunden sein. Verbindung,
   Fähigkeiten, Schutzprofile, Messung und Rücklesung werden einzeln angezeigt.
2. Bei AC-Steuerung in Ampere **AC-Anschluss und Phasengrenzen** ausfüllen:
   bestätigte obere Betriebsspannung Phase–Neutralleiter, tatsächlich angeschlossene
   Netzphasen, maximaler Steckerstrom und das verfügbare Ladepark-Budget je Phase.
   Der Anbinde-Assistent schlägt aus der Nennleistung dreiphasig und 230 V vor; die
   Eingabe bestätigt oder ändert das, die Nennleistung bleibt die Obergrenze. Ohne
   Eintrag gilt nichts als angenommen: die Säule wird nicht eingerichtet und die Box
   nennt die fehlende Verdrahtung. Alle betroffenen Säulen hängen an
   derselben Box; alle Stecker müssen beim Ändern frei und die Säulen verbunden sein.
   Bei drei angeschlossenen Phasen lässt sich darunter **Laden auf einer Phase**
   erlauben; das geht auch mit eingestecktem Auto (siehe Phasenumschaltung unten).
3. **OCPP-Regelung freigeben**. Das gilt ausschließlich für OCPP. Der globale
   Steuerungsstopp bleibt wirksam. Ohne neue Einstellung gilt die bisherige
   Kombination der Box-Schalter weiter. Die Anzeige unterscheidet gespeichert,
   noch nicht übernommen und auf der Box freigegeben.
4. Optional unter **Ladekarten und Zugang** eine an der Säule gesichtete Karte
   freigeben und **Nur freigegebene Karten** wählen. Die Box entscheidet lokal,
   auch bei ausgefallener Cloud. Zurücknehmen einer Freigabe sperrt neue Vorgänge;
   ein laufender Vorgang wird dadurch nicht beendet. Fahrzeugprofile regeln weiterhin
   unabhängig Stromquelle und Priorität. Ohne Kartenmodus bleibt freies Laden erhalten.
5. Am gewählten Stecker eine **zeitlich begrenzte Ladegrenze** setzen. 0 kW
   pausiert. Die Grenze wirkt höchstens 24 Stunden und kann kein Anschluss-,
   Phasen-, Sicherheits- oder aktuell zugeteiltes Budget erhöhen.
6. Mit einem ladenden Fahrzeug die **beaufsichtigte Regelprüfung** anfordern:
   60 Sekunden begrenzen, 60 Sekunden pausieren, 60 Sekunden wieder laden.
   Die Prüfgrenze liegt zwischen Mindestladeleistung und aktueller Ausgangsleistung.
   Frische Leistung, passende Transaktion,
   angenommene Grenze und Rücklesung sind nötig. Die drei gemessenen Schritte,
   Modell, Firmware und Zeitpunkt bleiben im Ergebnis sichtbar. Fehlende Belege
   heißen „nicht vollständig nachgewiesen“, nicht „Säule defekt“.

### Verdrahtung gehört zur Wallbox

Eine Säule, die nur Ampere kennt (go-e V4: `ChargingScheduleAllowedChargingRateUnit=Current`),
bekommt ohne Verdrahtung keine Grenze. Das Portal führt sie deshalb mit der Säule:

- **Rücknahme** einer Ladepunkt-Kennung nimmt ihre Verdrahtung, ihre Begrenzungen und
  einen Prüflauf aus `ocpp_control` (Revision +1). Die Phasengrenzen (`phase_limits_a`)
  bleiben: der Stromkreis gehört dem Elektriker und ändert sich nur unter Technik.
  Auch jede spätere Änderung des Portals nimmt Zeilen schon entfernter Kennungen mit.
  Die Box nimmt ein neues Dokument an, wenn das alte noch die Verdrahtung einer
  entfernten Kennung nennt, und holt eine Revision nach, die sie wegen eines
  eingesteckten Autos ablehnte, sobald alle Säulen verbunden und frei sind.
- **Dieselbe Wallbox unter neuer Kennung** (gleicher Hersteller und gleiche
  Seriennummer, beides aus ihrer BootNotification, im Herzschlag als `serial`)
  bekommt die Verdrahtung der alten Kennung mit ihrer ersten Meldung zurück; der
  Grabstein der Kennung merkt sie bis dahin (`removed_wiring`) und vergisst sie
  danach. Eine andere Seriennummer bekommt nichts. Nur das Portal vergleicht diese
  Worte; die Box entscheidet nie danach.
- **Anbinden**: `POST …/charging-config/charge-points` nimmt optional `wiring`
  (`phases`, `voltageV`, `maxCurrentA`; leer = Vorschlag aus der Nennleistung:
  dreiphasig, 230 V, `Nennleistung/(230·3)` auf 0,1 A abgerundet; einphasig höchstens
  32 A). Der Assistent schreibt nur die Verdrahtung, nie Phasengrenzen.
  `PUT …/charge-points/{id}/wiring` ändert sie später. Die Nennleistung bleibt die
  Decke. Der Elektriker-Weg unter Technik (`PUT …/ocpp/control`) bleibt.
- **Fehlt sie trotzdem**, nennt die Box das fehlende Stück: im Kontrollstatus der
  Säule `note` („Verdrahtung fehlt: Für die Ladesäule … nicht hinterlegt …") und
  `note_code: "verdrahtung_fehlt"`, woran das Portal den Link zur Frage setzt.
  Dasselbe Wort trägt jede Säule im Block `chargers` des Herzschlags (`note_code` neben `note`, dazu `need_kw` neben `kein_ueberschuss` und der Grund ab dem Einstecken): [Vertrag](contracts/ocpp-chargers-gruende.md).

Einrichtung, Freigabe und Änderungen (`PUT …/ocpp/control`) sind Sache des
Kundenadministrators — das Recht `freigabe.erteilen` der Rechte-Matrix (UEMS AP-03
IP-7); der VoltPilot-Betrieb behält seine Plattform-Zeile. Jeder Benutzer mit
Zugriff auf den Standort liest den Zustand.

Die betrieblichen OCPP-Aktionen hängen an der Zuweisung, nicht mehr an einer
Realm-Rolle (Entscheid E13): Kundenadministrator und Bedienberechtigt erreichen die
Anlagen-Stufe (Reservieren, Verfügbarkeit, sanft neu starten, Konfiguration lesen
und schreiben, lokale Liste), ein Unterstützer mit „Einrichten und Bedienen“ die
Kunden-Stufe (Starten, Beenden, Stecker entriegeln), VoltPilot die Plattform-Stufe
(HardReset, Firmware, Diagnose). Energiemanager und Leser steuern nicht — sie haben
keine Stufe. Die Realm-Rollen `operator`, `admin` und `site-admin` bedeuten nichts
mehr; sie gelten nur noch, wo es keinen Zugriff-Kontext gibt (abgeschaltetes OIDC)
und am Mandanten-Umschalter der Plattform. `SetChargingProfile` und
`ClearChargingProfile` bleiben für jede Stufe gesperrt (Profil-Eigentümerschaft).

## Durchsetzung auf der Box

- `ocpp_control` ist ein additives Feld im retained `v2/charging-config`-Dokument.
  Es wird mit monotoner Revision lokal gespeichert. Abwesend bewahrt den bisherigen
  Zustand. Gleiche Revision mit anderem Inhalt und ältere Revisionen werden abgelehnt.
- Mit `main_fuse_a` im selben Dokument (Schalter »Jede Phase schützen«) senkt die Box
  das Laden zusätzlich je Phase an der Hauptsicherung; ohne das Feld ändert sich nichts
  ([Vertrag](contracts/status-phase-protection.md)).
- Schutz- und Live-Profile gehören dem Verteiler. Rohe `SetChargingProfile`,
  `ClearChargingProfile` und eingebettete Profile in `RemoteStartTransaction`
  werden an API und Box abgelehnt. Beim Einrichten werden fremde Tx-, Default-
  und Max-Profile unter einer temporären Nullgrenze abgeglichen. Das geschieht
  nur bei der ersten Einrichtung nach einem Boxstart, nach neuer Firmware oder
  Seriennummer, nach mehr als 10 Minuten ohne Verbindung, bei einer BootNotification
  ohne zwischenzeitlich getrennten Socket und danach einmal am Tag. Ein Neuverbinden
  mit BootNotification (go-e: bei jedem Verbinden) setzt nur die Schutzprofile
  (Sicherheitsprofil, Höchstgrenze) wieder, ohne Nullgrenze und ohne erneut die
  Karten-Schlüssel zu senden.
- Das Live-Profil eines Steckers wird nur geschrieben, wenn es sich ändert, nach
  einem Neuverbinden oder einem Fehler oder bei jedem 20-s-Takt oder
  wenn von seinen 120 s nur noch 100 s oder weniger übrig sind, nicht mehr bei jedem
  MeterValues-Signal. Der Totmannschalter bleibt unverändert: das Profil läuft
  spätestens 120 s nach dem letzten Schreiben ab, und der Säule bleiben nach dem
  letzten Takt etwa 100 s.
  Eine Säule, die `GetCompositeSchedule` mit `NotImplemented` beantwortet (go-e V4),
  wird dazu nicht mehr gefragt, solange Box und Firmware/Seriennummer der Säule
  gleich bleiben; der Rücklesestand sagt „wird nicht unterstützt“ statt „Keine
  Antwort“. Das Journal nennt beim Ereignis `Disconnected` einen vermuteten Grund
  (`reason`: `timeout`, `peer_closed`, `box_closed`). Die Bibliothek meldet nur
  ungewöhnliche Close-Codes und Schreibfehler; sie stehen als eigenes Ereignis
  `ConnectionError` (`peer_close_code` nur mit Zahl, `ping_write_failed`,
  `write_failed`), ein abgewiesener zweiter Socket derselben Kennung als
  `ConnectionRefused` (`duplicate`). `timeout` und `peer_closed` sind aus der
  Zeit seit der letzten OCPP-Nachricht abgeleitet, nicht aus Pongs.
- Ampere-Profile werden mit erklärter Spannung und Phasen auf 0,1 A abgerundet.
  Phasenbudgets (nur wo der Elektriker Phasengrenzen eingetragen hat; ohne sie gilt je
  Säule ihr Höchststrom) werden konservativ und fest auf die erklärten Stecker aufgeteilt,
  einschließlich getrennter Säulen. Es gibt keine dynamische Umverteilung zwischen
  Phasen. Bei Änderungen bleiben neue Starts gesperrt,
  bis sämtliche Säulen die neuen Schutzprofile angenommen haben. Fehlende Angaben
  oder nicht bestätigbare Cache-Einstellungen verhindern die Freigabe.
  Kommt ein `StartTransaction` (oder `Authorize`) nach einer BootNotification an,
  bevor die Säule wieder eingerichtet ist, wartet die Box höchstens 20 s auf die
  Einrichtung und nimmt den Start danach regulär an; scheitert die Einrichtung oder
  dauert sie länger, bleibt es bei `Invalid`. Eine go-e meldet sich bei jedem
  Neuverbinden mit BootNotification und beendet einen abgelehnten Vorgang, ohne es
  bei steckendem Auto erneut zu versuchen. Jede Ablehnung steht mit Grund im
  Protokoll der Box („Ladevorgang abgelehnt“).
- Meldet ein Stecker ein verbundenes Auto (`Charging`, `SuspendedEV`, `SuspendedEVSE`),
  ohne dass die Box eine Transaktion dazu kennt, steht im Herzschlag der Grund
  `kein_ladevorgang` mit dem Ausweg (neu einstecken); Vektoren in
  `contracts/ocpp-ladezustand-vectors.json`. „Schnell“, „Aus“ und „bis Abstecken“
  greifen nur in einen laufenden Ladevorgang: Server (`connector.charging()`), Box
  (`ocppTransactionOf`) und Portal (`ladeRegel.ts` `ladungLaeuft`) prüfen dasselbe
  `charging`; ohne es bietet das Portal keinen Knopf, sondern den Hinweis an.
- **Phasenumschaltung (1p/3p)** ist je Stecker freigeschaltet (`phase_switching` in
  der Verdrahtung, nur bei drei Phasen) und braucht zusätzlich die eigene Meldung
  der Säule `ConnectorSwitch3to1PhaseSupported=true`. Dann kennt der Verteiler zwei
  Bereiche, z. B. bei 230 V/16 A 1,38–3,68 kW und 4,14–11,04 kW; Werte dazwischen
  werden abgerundet. Die Phasenzahl geht als `numberPhases` ins Live-Profil, auf
  einer Phase mit demselben Ampere-Anteil wie dreiphasig. Eine neue Phasenzahl muss
  60 Sekunden gewünscht sein, zwei Umschaltungen liegen mindestens 5 Minuten
  auseinander; solange bleibt der Stecker in seiner Phasenzahl, dreiphasig unter
  dem Minimum heißt das Pause. Eine Pause schaltet nicht um. Die Bereiche sind die
  bekannte Untergrenze: Die Mindestleistung des Standorts gilt für solche Stecker
  nicht, die des Ladepunkts oder Fahrzeugprofils nur bei „Sonne zuerst“ (dort ist
  sie das gewählte „mindestens X kW“; bei „Nur Sonne“ zeigt das Portal sie nicht,
  ein alter Wert bliebe sonst eine unsichtbare Sperre). Schutz- und
  Default-Profile bleiben dreiphasig; der Schalter ändert keine Phasenreserve und
  verlangt deshalb weder freie Stecker noch eine neue Einrichtung.
- Autorisierungscaches und lokale Stationslisten dürfen die Entscheidung der Box
  nicht umgehen. Die relevanten Stationsschlüssel werden gesetzt und zurückgelesen.
  Im verwalteten Modus sperrt das Command Gateway Änderungen dieser Schlüssel und
  `SendLocalList`. Ohne Verbindung zur Box startet die Säule keinen ungeprüften Vorgang.
- Tx-Profile laufen spätestens nach 120 Sekunden ab; manuelle Ablaufzeit und
  Prüfschritt begrenzen diese Laufzeit zusätzlich auf OCPP-Sekundenauflösung. Danach
  gilt das hinterlegte Default-Profil. „Regelung abschalten“ ist kein RemoteStop.
  Auf der Leitung beginnt jeder Zeitplan 60 s in der Vergangenheit und läuft um
  ebenso viel länger; das Ende bleibt gleich. Eine Säule, deren Uhr nachgeht, sieht
  eine Erneuerung so nie in ihrer Zukunft beginnen und fällt dazwischen nicht auf
  ihr dreiphasiges Default-Profil zurück.
- Leistung, Energie und SoC haben getrennte Messuhren. Zeiten der Säule zählen auf
  der Box-Uhr: geht ihre Uhr bis 120 s falsch, wird die Meldung auf die Box-Uhr
  verschoben; Startzeit und Start-Wasserzeichen führt die Box ebenso (W-09). Weiter
  entfernte, historische und zurücklaufende Samples aktualisieren die Live-Regelung
  nicht. Das Protokolljournal
  bewahrt ihre ursprünglichen Zeitstempel. Auch Komponenten-Telemetrie verwendet die
  jeweilige Messuhr; eine Energiemeldung verjüngt keine alte Leistung.
- Netz- und Ladeleistung werden nur als Paar desselben Moments verrechnet. Nach einem
  neuen Befehl zählt erst der nächste Messwert der Säule. Startet oder stoppt die Säule
  von sich aus, wird bis zum Einschwingen (höchstens 40 s) gar nicht verrechnet; der
  Sonnenüberschuss hält so lange seinen letzten Messwert ([Details](agents/edge/stufe-2-das-ladebudget-folgt-dem-gemesse.md)).
- Aktive Sitzungen werden mit Transaktions-ID, Startzeit, Anfangszähler und
  Kartenpseudonym atomar gespeichert. Klartext-Karten werden nicht persistiert.
  Nach Neustart braucht die Sitzung eine frische passende Transaktionsmeldung.
  Solange dieser Abgleich fehlt, bleibt ihr Sicherheitsprofil im ungemessenen
  Ladebudget reserviert. Bei gemessenem Netzbezug zählt ihre Leistung bereits
  zum nicht wieder zugeteilten Verbrauch und wird nicht doppelt abgezogen.
  Wiederholte Starts behalten ihre ID; geschlossene Starts werden nicht neu eröffnet.
  Für einen neuen Vorgang braucht es unterscheidbare Startdaten, insbesondere bei
  Säulen mit Zeitstempeln auf ganze Sekunden.

## Cloud und Vertrag

`GET/PUT /api/v1/sites/{siteId}/ocpp/control` liefert `desired` sowie getrennte
`observed`-Meldungen je Box. PUT enthält die gelesene Revision; parallele Änderungen
liefern 409. Ein fremder Mandant erhält 404. Versand erfolgt erst nach DB-Commit;
bei Broker-Ausfall bleibt die Änderung gespeichert und muss erneut gesendet werden
(erneutes Speichern). Eine ältere Box bestätigt das neue Feld nicht und das Portal
zeigt diesen offenen Zustand.

Die Migration `V20260909000000` erweitert vorhandene Tabellen mit FORCE RLS.
Validierung ist durch `docs/contracts/v2/ocpp-control-vectors.json` zwischen Java und
Go festgehalten; Profil-Eigentümerschaft durch `ocpp-profile-ownership-vectors.json`.
Der Cloud-Herzschlag enthält den additiven `chargers.control_status`-Block.
Ein späterer Herzschlag ohne diesen Block erneuert keine alte Bestätigung.

## Prüfung und Auslieferung

Regressionsprüfungen umfassen echte Websocket-Kommunikation mit Teststationen,
Ampere-Rücklesung, Kartenfreigabe, Phasengrenzen, Wiederanlauf, Messuhren und
Regelungsnachweise. API-Tests nutzen TimescaleDB und Keycloak für Rollen und RLS.
Der Docker-freie Systemtest `edge-app/test/e2e-ocpp.sh` beendet den Core tatsächlich
und misst den selbstständigen Rückfall der simulierten Station. Portal-Browsertests
prüfen den Kundenablauf auf Desktop, Tablet und Mobilgerät.

Screenshots aus den Browsertests zeigen die echte React-Oberfläche mit Testdaten.
Sie belegen den Bedienablauf, keine Hardware-Kompatibilität. Die beaufsichtigte
Prüfung an einer physischen Säule je Modell/Firmware bleibt erforderlich.
Die Änderungen werden erst nach Auslieferung von API, Portal und einem neuen
Edge-Release auf Kundenanlagen aktiv.
