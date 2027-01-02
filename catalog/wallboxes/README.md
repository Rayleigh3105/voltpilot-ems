# Wallboxen ohne OCPP

Ein Treiber im Go-Kern der Box, ein Datenblatt je Modell in zwei Teilen.

| Datei | Inhalt |
|---|---|
| `<modell>/lesen.json` | Ein [Geräteprofil](../../docs/contracts/v2/geraeteprofil.md): nur Lesebefehle. Die Cloud schickt es mit der Komponente. |
| `<modell>/steuern.json` | Das Steuer-Datenblatt: Stromgrenze, Freigabe, Ausfallverhalten, Phasenumschaltung, Ladepunkte, Quellen und Sicherheit. Es wird mit dem Box-Programm ausgeliefert und kommt nie aus der Cloud. |

Eine Kopie von `steuern.json` liegt unter `edge-app/core/internal/wallbox/datenblatt/`; ein Test hält beide gleich.
Die API liest eine zweite Kopie unter `services/api/src/main/resources/wallboxdatenblatt/`; `WallboxDatenblattTest` hält sie gleich.
Die Komponente nennt ihr Datenblatt über die `vorlage` der Verbindung.

## Im Portal

Ein Modell mit Datenblatt und Profil unter `services/api/src/main/resources/componenttemplates/profile/` lässt sich anlegen und wird als Ladepunkt geführt.
Ohne `freigabe.steuern` misst VoltPilot nur: keine Wahlknöpfe, und die API nimmt keine Steuerart an.
Mit der Freigabe erscheint die Karte mit Aus, Smart und Schnell.
Die go-e über HTTP wird ebenfalls als Ladepunkt geführt und nur gemessen.
Ladevorgänge und Energie je Ladung gibt es nur über OCPP.

## Sicherheit der Angaben

- `A`: vom Hersteller in der genannten Fassung dokumentiert und hier gelesen.
- `B`: vom Hersteller dokumentiert, aber an einer Stelle auslegungsbedürftig.
- `C`: aus einer anderen Quelle oder nur als Verweis des Herstellers.
- `D`: Übertragung von einem verwandten Modell, ohne Unterlage für dieses Modell.

Kein Buchstabe ist ein Nachweis an echter Hardware.

## Stufen

Lesen ist immer an.
Prüfen (`freigabe.pruefen`) und Steuern (`freigabe.steuern`) sind je Modell gesperrt, bis ein Modell einzeln freigegeben wird; die Freigabe ist eine Änderung an dieser Datei und wirkt mit dem nächsten Box-Release.
Nur der Testbau mit der Marke `wallboxsim` ignoriert die Sperre, für die Probe gegen den Simulator.

- Prüfen: Beim Verbindungstest mit `control_test` schreibt die Box den gerade geltenden Ausfallstrom unverändert zurück und liest ihn erneut.
  Das startet kein Ausfallverhalten, denn das tut erst die Ausfallzeit.
- Steuern: Zusätzlich brauchen die Schalter `VP_CONTROL_ENABLED` und `VP_CONSUMER_CONTROL_ENABLED` und eine Messung, die in die Bilanz zählt.
  Die Box bestätigt Baureihe und Firmware, setzt zuerst den sicheren Strom des Lastmanagements mit Ausfallzeit in der Wallbox und speichert ihn, erst danach folgen Strom und Freigabe.
  Zwischen zwei Schreibbefehlen liegen mindestens die Sekunden des Datenblatts.
  Erst mit gespeichertem Ausfallstrom teilt die Wallbox das Budget des Lastmanagements; bis dahin zählt sie als Gebäudelast.
  Ohne Zuteilung des Lastmanagements lädt sie höchstens mit dem sicheren Strom.
- Ohne Anschlussgrenze oder ohne Lastmanagement auf der Box wird nicht gesteuert.
- Ohne geltenden Befehl bekommt die Wallbox den höchsten Strom des Datenblatts zurück (sie begrenzt ihn selbst durch Einstellung und Kabel) und wird wieder freigegeben, auch nach einem Neustart der Box.

## Modelle

| Modell | Quelle | Stand |
|---|---|---|
| KEBA KeContact P30 c-series | [Programmers Guide V 1.07](https://a.storyblok.com/f/40131/x/44932c2bc8/kecontactp30modbustcp_pgen.pdf), 12.2025, Dokument 132578, Seiten 5, 7-12, 14-19 | gesperrt |
| KEBA KeContact P20 | keine: der Guide 1.07 nennt nur P30 c-series und x-series | gesperrt; ohne Produktkennung schreibt die Box nie |

Voraussetzungen an der P30 c-series: Firmware ab 3.10.16, DIP-Schalter DSW1.3 auf ON, nicht gleichzeitig UDP, Port 502, Unit ID 255.
Eine neuere Fassung 1.09 mit überarbeitetem Kapitel zum Ausfallverhalten wird angekündigt, war nicht abrufbar und ist nicht gelesen.
Vor der Freigabe an echter Hardware zu klären: ob auch Leseanfragen die Ausfallzeit zurücksetzen (die Box schreibt den Strom oder die Abschaltung deshalb alle 20 s erneut).
Ebenso vor der Freigabe zu klären: Der gespeicherte Ausfallstrom bleibt in der Wallbox, auch wenn die Box oder die Komponente entfernt wird.
Sie lädt dann nach 60 s ohne Verbindung nur noch mit diesem Strom, bei einem Anteil unter 6 A gar nicht.
Zurück führt der Weg des Herstellers: Register 5018 auf 0, danach 5020 auf 1.
