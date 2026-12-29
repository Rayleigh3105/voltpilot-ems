# Modul-Katalog

Jeder Kunde hat eine Basis (Zuhause oder Industrie) und bucht Module dazu.
Der Katalog `modul-katalog.json` ist der Vertrag dafür.
Er nennt die Basen, die zehn Module mit Abhängigkeit (`braucht`), Zielgruppe (`fuer`) und Reifegrad (`fertig`), und ordnet jedes der 87 Rechte der [Rechte-Matrix](rechte-matrix.json) und jede der 11 Anwendungen aus `anwendungen/catalog.json` genau einer Stelle zu.

## Regeln

- **Basis:** folgt aus `tenant.segment` (`B2C` ist Zuhause, `CI` ist Industrie) und wird nie gespeichert. Ein unbekanntes Segment hat keine Basis.
- **Zuordnung:** `basis` (in jeder Basis), `immer` (nie an ein Paket gebunden), `nach-ziel` (hängt am Ziel der Steuerung, siehe `nach_ziel_regel`), `plattform` (nur VoltPilot-Betrieb) oder eine Modul-Kennung. Nur Anwendungen kennen zusätzlich `nicht-angeboten`.
- **Buchbar** ist ein Modul, wenn es `fertig` ist, für die Basis gedacht ist, noch nicht gebucht ist und alle seine `braucht` gebucht sind. Nicht fertige Module sind weder buchbar noch angeboten.
- **Buchung:** Tabelle `tenant_modul`, eine Zeile je Buchungszeitraum. `endet_am` ist der letzte Tag, an dem das Modul gilt; Zeiträume desselben Kunden und Moduls überschneiden sich nie. Eine Neubuchung ist eine neue Zeile, so bleibt der Verlauf. Der Kunde liest nur eigene Zeilen, gebucht wird nur von VoltPilot.
- **Schalter:** `voltpilot.module.durchsetzung` (`VOLTPILOT_MODULE_DURCHSETZUNG`, Vorgabe aus) oder die Umstellung in der Verwaltung (siehe unten): die Durchsetzung gilt, wenn eines von beiden an ist. Solange beide aus sind, sieht und darf jeder Kunde, was er vor den Modulen sah und durfte. `GET /api/v1/tenant-context` meldet `basis`, `durchsetzung`, `gebuchteModule` und `buchbareModule` unabhängig vom Schalter.
- Das alte Feld `tenant.plan` hat keine Wirkung auf Module.

## Drei Dateien, byte-gleich

`docs/contracts/v2/modul-katalog.json` (Vertrag), `services/api/src/main/resources/modul/modul-katalog.json` (Server), `frontend/portal/src/modul-katalog.json` (Portal-Image ohne `docs/`).
`ModulKatalogTest` und `modulKatalog.sync.test.ts` halten sie gleich und prüfen, dass jedes Recht und jede Anwendung genau einmal vorkommt.
Neues Recht oder neue Anwendung: Eintrag im Katalog zusammen mit der Quelle ergänzen, sonst brechen beide Tests.

## Anlegen, buchen und kündigen (nur Plattform-Verwaltung)

Alle drei Wege liegen unter `/api/v1/admin` und verlangen `platform-admin`; ein Kunden-Token bekommt 403, die App-Rolle hat auf `tenant_modul` nur SELECT.

- `POST /tenants` nimmt zusätzlich `basis` (`basis-zuhause` oder `basis-industrie`) und `module` (Kennungen). Die Basis setzt das Segment; widersprechen sich `segment` und `basis`, gilt 400. Kunde und Buchungen entstehen in einer Transaktion: eine unzulässige Auswahl legt keinen Kunden an. Ohne beide Felder bleibt es wie vorher.
- `GET /tenants/{id}/module` liefert `basis`, den Betriebstag `heute`, jeden Buchungszeitraum (`modul`, `gebuchtAb`, `endetAm`, `gebuchtVon`) und die `buchbar`en Module.
- `POST /tenants/{id}/module` (`{modul}`) bucht ab heute. 409, wenn das Modul schon läuft (auch gekündigt bis zu seinem Enddatum), nicht fertig oder nicht für die Basis ist oder ein `braucht` fehlt.
- `POST /tenants/{id}/module/{modul}/kuendigen` (`{endetAm}`) setzt den letzten Tag, heute oder später; so lässt sich ein Enddatum auch ändern. 409, wenn ein anderes laufendes Modul es braucht und länger läuft.
- `gebuchtVon` ist der Anzeigename der buchenden Person aus dem Token.
- Wer sich selbst registriert, bekommt die Basis aus dem Segment: Unternehmen Industrie, Zuhause (und ohne Antwort) Zuhause, ohne gebuchtes Modul.

## Interesse melden (Kunde) und Anfragen (Plattform-Verwaltung)

Der Kunde bucht nie selbst, er meldet Interesse. Das Portal zeigt höchstens ein ruhiges Angebot je Seite und den Abschnitt „Ihr Paket“ in den Einstellungen (aktiv, Interesse melden, angefragt). Beides gibt es nur, solange `durchsetzung` an ist, nur für `buchbareModule` und nie für nicht fertige Module. Kein Preis im Portal, und das Wort „Modul“ steht in keinem Kundentext.

- Tabelle `modul_anfrage` (Person, Zeitpunkt, `status` `angefragt`/`gebucht`/`abgelehnt`, `mail_status` `ausstehend`/`gesendet`/`fehlgeschlagen`) und `modul_angebot_ausblendung` (je Person und Modul), beide mit RLS und FORCE. Die App-Rolle darf nur lesen und anlegen; Entscheiden und Mailstatus setzt die Admin-Verbindung. Je Kunde und Modul gibt es höchstens eine offene Anfrage.
- `GET /api/v1/module/anfragen` liefert die offenen Anfragen des Kunden und die von dieser Person ausgeblendeten Angebote. `POST /api/v1/module/{modul}/interesse` speichert die Anfrage mit Person und Datum und mailt an `voltpilot.module.anfrage-empfaenger` (`VOLTPILOT_MODULE_ANFRAGE_EMPFAENGER`); 409, wenn das Modul für den Kunden nicht buchbar ist. `POST /api/v1/module/{modul}/ausblenden` blendet das Angebot für die Person aus, nie „Ihr Paket“. Die Plattform-Verwaltung bekommt 403: sie bucht selbst.
- Die Mail geht nach dem Speichern auf einem eigenen Faden ab. Scheitert sie oder ist kein Empfänger eingerichtet, bleibt die Anfrage mit `mail_status = fehlgeschlagen` in der Kundenakte sichtbar.
- `GET /api/v1/admin/tenants/{id}/module` liefert zusätzlich `anfragen`. Buchen des Moduls schließt die offene Anfrage (`gebucht`), `POST /tenants/{id}/module/{modul}/ablehnen` lehnt sie ab (404 ohne offene Anfrage). Nach einer Ablehnung sieht der Kunde wieder das Angebot, die Akte behält den Verlauf.
- Seiten mit Angebot (`ANGEBOT_SEITEN` in `modulAnfrage.ts`): Steuerung (Speicher-Fahrplan, nur mit Speicher), Übersicht (Strings und Anomalien, sonst Messstellen und Berichte), Meldungen (Alarme).

## Durchsetzung am Server

Sichtbar und erlaubt ist nur, was gebucht, vorhanden, der Person erlaubt und fertig ist.
Bei ausgeschaltetem Schalter ändert sich nichts; `ModulGateApiTest` und `ModulSperreTest` belegen das.

- **Schreibende Routen:** der `RechtInterceptor` prüft zuerst das Recht, dann das Modul aus dem Katalog. Fehlt das Modul, antwortet die Route mit 403 `modul_nicht_gebucht` und dem Feld `modul`.
- **Nach Ziel:** Routen mit einem Recht `nach-ziel` tragen `@ModulZiel`. Das Ziel (Heizstab, Wallbox, Speicher, Erzeuger, anderes Gerät) entscheidet über `nach_ziel_regel`, welches Modul gebraucht wird.
- **Start und Anhalten auf einer Route:** Routen, die auch anhalten oder zurücknehmen, sind `@ModulZiel(IMMER)`; der Handler fragt das Paket nur beim Start oder beim Einschalten (`ModulSperre.pruefeSteuern`).
- **Funktion eines Moduls mit Basis-Recht:** `@ModulSchreiben("<modul>")`, zum Beispiel die Wege der Direktvermarktung; das Beenden bleibt offen.
- **Lesende Routen:** `@Recht` ist auf Lesen verboten, darum tragen sie `@ModulLesen("<modul>")`, bei Verlaufsrouten mit `verlauf = true`. `ModulSperreArchitekturTest` prüft, dass jede Leseroute des Kunden ein Tor hat oder ihr Controller mit Grund in `OHNE_LESEGATE` steht.
- **Verlauf nach dem Ende:** eine Verlaufsroute zeigt Werte und Urteile nur bis zum letzten gebuchten Tag (`ModulStichtag`).
  Eine Periode, die erst danach endet, hat keine Zahl; Messzeitpunkte danach fehlen; eine Ansicht ohne Datumsangabe zeigt den letzten gebuchten Tag; Live-Werte entfallen.
  Gespeichertes bis dahin bleibt lesbar, Läufer und Messung laufen weiter, nach erneuter Buchung ist alles wieder sichtbar.
- **Überwachungen und Meldungen ab Werk:** `zuordnung.meldungen` ordnet jede Wertart einer Meldung ab Werk zu. `immer` gilt nur für die fünf Meldungen der Basis: Box meldet sich nicht, Gerät liefert keine Daten (dazu die Wallbox-Störung `ladepunkt.wallbox_meldet_sich_nicht`), Wechselrichter liefert nichts (`pv.wechselrichter_liefert_nichts`, Dringend), Gerät meldet Störung (`geraet.meldet_stoerung`, gesät an Anlagen mit einem Wechselrichter, zu dem die Karte „Das Gerät meldet“ Wörter kennt) und Motor steht, obwohl Gas da ist (`biogas.motor_steht`, Dringend, gesät an Anlagen mit einem BHKW-Motor); sie laufen in beiden Basen per Mail und Glocke ohne Einrichtung. Die Einheit unter der Erwartung (`pv.unter_erwartung`) und die beiden String-Meldungen (`pv.string_auffaellig` für Ausfälle, `pv.string_hinweis` für schwächere Strings, gesät nur bei Industrie mit Strings und Anomalien) bleiben bei Alarme. Preis jetzt, Ladeziel, Lastspitze, Steuerlogik-Störung und Direktvermarktung laufen nur mit ihrem Modul (Preis jetzt: Speicher-Fahrplan, Ladeziel: Ladepark, Lastspitze: Lastspitzen, Steuerlogik: Individuell, Direktvermarktung und Grenze von Hand: Erzeuger und Vermarktung). Die übrigen Biogas-Meldungen und `geraet.motorsteuerung_meldet_stoerung` (Motorsteuerung meldet Störung) gehören zu Erzeuger und Vermarktung und werden an Anlagen mit einem BHKW-Motor gesät. Jede andere Überwachung (`eigen`, `steuerung`) braucht Alarme. `ModulSperre.ueberwachungLaeuft` entscheidet; `UeberwachungsService.lauf()` lässt eine nicht laufende Regel ruhen: Regel und Verlauf bleiben, offene Alarme enden mit `erledigt_durch = regel_geaendert`, nach der Buchung läuft sie weiter. Die Aussaat legt Regeln eines nicht gebuchten Moduls nicht an. Das Portal rechnet mit demselben Katalog (`ueberwachungLaeuft` in `modulKatalog.ts`). Vorgaben des Netzbetreibers bleiben unberührt.
- **Zustellwege:** `GET /api/v1/zustellwege/angebot` nennt die Wege, die diese Installation zustellen kann: E-Mail immer, Push mit `voltpilot.push.vapid-public-key`, Telegram mit Bot, Team-Kanal nur mit `voltpilot.versand.webhook-angebot` (Vorgabe aus). Das Portal bietet nur sie an; ein schon eingerichteter Weg bleibt sichtbar.
- **Nie am Paket:** Rechte der Zuordnung `immer` und `basis` (Schutzgrenzen, Netzanschluss und Grenze, Anhalten von Hand, Export, Löschen), Fernwartung, Box-Updates und die fünf Meldungen der Basis.
- **Läufer und Optimierer:** wer ohne Anfrage plant oder sendet, liest dieselbe Buchung. `ModulBuchungArchitekturTest` listet jede Klasse mit `verbundenerClient()` und jeden Läufer als mit oder ohne Buchung; `ModulVersandBrokerTest` belegt, was die Sender ohne Modul noch senden. Der Optimierer filtert die Verbraucher und die Lastspitzen in SQL (`verbraucher_im_paket`, `modul_gebucht`); ohne `speicher-fahrplan` nimmt `speicher_nach_modul` in Takt und Neuplan nur den Speicher aus dem Plan, die Vorschau zeigt dann keinen Plan und nennt das fehlende Modul.
- **Rücknahme:** endet ein Modul, schickt der Server der Box den vollständigen Soll-Stand ohne dessen Teile. Die Registry lässt `heizstab` und `flex_requirements` des Ziels weg, Flows und Steuerlogiken des Ziels (auch aus einer Steuerart übersetzte) werden zurückgezogen, die Lade-Konfiguration setzt die im Portal gespeicherten Regeln zurück (nie gewählte Werte lässt sie weg, damit sie nach erneuter Buchung nicht stehen bleiben) und behält Grenze und Säulenliste, Übersteuerungen werden nicht erneuert, Starts (Übersteuerung, Ladeboost, Registerschreiben, Direktvermarktung) werden abgelehnt; Anhalten geht immer. Der Speicher regelt sich selbst, Geräte fallen in den sicheren Zustand, Einstellungen und Verlauf bleiben. `ModulRuecknahmeLaeufer` sendet den Stand erneut, sobald sich die gebuchten Module eines Kunden ändern, und beim ersten Blick nach Einschalten oder Neustart für jeden Kunden.

## Umstellung auf Pakete (Plattform-Verwaltung, Seite Benutzer)

Die Durchsetzung gilt, wenn die Umgebung sie einschaltet (`VOLTPILOT_MODULE_DURCHSETZUNG`) **oder** die Verwaltung die Umstellung gestartet hat.
Der zweite Weg ist ein Schalter in der Datenbank (`modul_umstellung`, eine Zeile; die App-Rolle liest nur, geschrieben wird über die Admin-Verbindung).
Aus dem Portal lässt sich nur dieser Schalter zurücknehmen; steht die Umgebung auf `true`, antwortet die Rücknahme mit 409 und die Karte zeigt es.

- **Karte:** `GET /api/v1/admin/modul-umstellung` (nur `platform-admin`) liefert jeden nicht beendeten Kunden mit Basis, Nutzung, dem, was ohne Buchung aufhört (`ohneBuchung`), und dem Stand `gebucht`, `basis-genuegt` oder `entscheiden`.
- **Nutzung** ermittelt `ModulNutzung` aus den Daten, nicht aus Einstellungen: Speicher mit eingeschalteter Steuerung oder Regel auf einen Speicher (`speicher`), bei Industrie zusätzlich ein Standort mit Leistungspreis (gesteuerter Speicher oder aktive Regel dort) oder mit Spitzenreserve und gesteuertem Speicher, oder ein Lastspitzen-Ablauf (`lastspitzen`, der Optimierer senkt die Bezugsspitze nur mit diesem Modul), eigene oder vorgeschlagene aktive Überwachungen (`ueberwachungen`), Ladepunkte oder Wallbox-Regeln bei Industrie (`ladepunkte`), laufende Direktvermarktung oder Vorgaben des Vermarkters (`erzeuger`, siehe unten), nicht archivierte Messstellen (`messstellen`), aktive Regeln und Flows für weitere Geräte (`regeln`), laufende oder scharfe Steuerlogik von Hand (`steuerlogik`).
  Entwürfe, Beendetes, Archiviertes und Vorgaben des Netzbetreibers zählen nie. Die Kennungen stehen auch in `umstellungTexte.ts`; ein Test hält beide gleich.
- **Stand:** ohne Nutzung `basis-genuegt`; ist alles Genutzte gebucht, `gebucht`; sonst `entscheiden`, bis die Verwaltung bucht oder „Basis genügt“ wählt (`POST …/kunden/{id}/basis-genuegt`). Eine solche Entscheidung verfällt, sobald neue offene Nutzung auftaucht.
- **Start:** `POST …/start` antwortet mit 409, solange ein Kunde `entscheiden` ist oder die Durchsetzung schon an ist; sonst schaltet er sie ein. Das Portal fragt davor einmal mit der Liste dessen, was aufhört.
- **Rücknahme:** `POST …/zuruecknehmen` schaltet aus und setzt `boxen_neu_senden`. `ModulRuecknahmeLaeufer` sendet danach jeder Box einmal den vollen Stand (spätestens nach einem Takt von fünf Minuten) und löscht die Marke erst, wenn alle Sendungen gelungen sind; sie übersteht einen Neustart.
- **Optimierer** (Takt, Neuplan auf Anfrage, Was-wäre-wenn) liest denselben Schalter über `durchsetzung_an(dsn=…)` aus dem Paket der Prognose und hält ihn zehn Sekunden; eine übergebene Umgebung ändert daran nichts. Ein Lesefehler gilt als aus, damit er keinem Kunden den Plan nimmt.
- **Start gesperrt:** solange die Einspeisegrenze keinen eigenen Weg zur Box hat (sie kommt heute nur über den Plan des Speicher-Fahrplans, siehe `docs/ausrollen-preis-frist.md`), antwortet `POST …/start` mit 409 und dem Grund, und die Karte zeigt ihn (`startSperre`). Erst die Einstellung `voltpilot.module.einspeisegrenze-eigener-weg=true` hebt die Sperre auf; wer den neuen Weg baut, setzt sie.
- **Erzeuger** zählt auch die freigegebene Erzeugersteuerung der Anlagensteuerung (`koppelbild_freigabe` ohne Widerruf) eine Begrenzung von Hand (`device_override`, Art `erzeugung_begrenzen`, auch ohne Ende) und Regeln auf Erzeuger oder Anlagensteuerung; Vorgaben des Vermarkters zählen, solange sie laufen.
- **Steuerlogik und Abläufe** ordnet die Ermittlung wie das Tor ein: laufende und scharfe Logik; übersetzte Logik und erzeugte Abläufe folgen ihrem Gerät (Heizstab und Wallbox sind im Zuhause Basis), Abläufe einer Anwendung deren Modul.
