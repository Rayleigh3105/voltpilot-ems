# Biogas-Bild: Box-Leser und Zwilling (VOE-293, Teil biogas-bild)

Der Vertrag steht in [biogas-bild.md](../../contracts/v2/biogas-bild.md), die Fälle in `docs/contracts/v2/biogas-bild-vectors.json`.
Die Vektoren erzeugt `docs/contracts/v2/tools/biogas_bild_vektoren.py` mit eigener Kodierung und eigenem Leser (`--pruefen` vergleicht mit der Datei).
Vertrag, Vektoren, Go-Leser und Java-Zwilling ändern sich gemeinsam.

## Aufbau

- `edge-app/core/internal/biogasbild`: Feldtabelle (`bild.go`), Leser (`lesen.go`), Anfrageplan und Namen (`plan.go`), Laufzeit mit Messplan, Herzschlag und Melden (`laufzeit.go`).
- `edge-app/core/internal/layer1/biogas.go`: Anbindung an den Messplan (`messwerte.go` trennt die Punkte `biogas.*` vom Rest), eine Sitzung je Steuerung nur mit `ReadInput`, Lese-Belege über den Weg des Erzeuger-Bilds.
- Edge Light und Edge Industrie sind ein Programm (`kernmain.Main`); der Beleg für beide steht in `layer1/biogas_test.go`.
- Java: `com.voltpilot.api.biogas.BiogasBild` mit `BiogasBildVektorenTest`; die Frische (älter als 180 s oder nie gelesen = unbekannt) liegt dort.

## Regeln

- Das Erzeuger-Bild v1 bleibt unverändert; das Biogas-Bild hat eigene Signatur (`VP` `BG`), eigenen Bereich ab 3000 und eigene Punktfamilie.
- Nur lesen: die Sitzung der Box hat keinen Schreibaufruf; nichts an Motor, Wechselrichter oder Steuerung.
- Unbekannt ist ein eigener Wert (Typ-Maximum oder Gültig-Bit 0) und liefert kein Sample, nie 0.
- Eine Minute Lesetakt, Anfragen bis 125 Wörter, unter 120 Werten je Minute; der volle Ausbau (8, 16, 4) liegt bei 114,8.

## Noch offen

- Die Katalogfamilie `voltpilot.biogas_bild_v1` und die Annahme der Punkte am Server (ein neuer Laufzeitstand des Messpunkt-Katalogs, der Palette und der Messwerte-Bibliothek) sowie das Fähigkeitswort.
- Das Lesen der Namen auf der Box (eine Probe-Art) und die Docker-Box.
