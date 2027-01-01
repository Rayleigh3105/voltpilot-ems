# Biogas-Bild auf der Box: Regeln beim Ändern

Vertrag: [biogas-bild.md](../../contracts/v2/biogas-bild.md); Vektoren und Erzeuger: `docs/contracts/v2/biogas-bild-vectors.json`, `docs/contracts/v2/tools/biogas_bild_vektoren.py` (`--pruefen`).
Vertrag, Vektoren, Go-Leser (`edge-app/core/internal/biogasbild`, `layer1/bilder.go`, Leseschleife `internal/bildlaufzeit`, geteilt mit dem Wind-Bild) und Java-Zwilling (`com.voltpilot.api.biogas.BiogasBild`) ändern sich gemeinsam.

- Die Sitzung der Box hat keinen Schreibaufruf; das Erzeuger-Bild v1 bleibt unverändert.
- Neustarts meldet nur das Erzeuger-Bild derselben Steuerung; das Biogas-Bild meldet `frozen_source` und `stale`.
- Eine Auswahl, die ein Fenster von 119 Werten je Minute überschreitet, verwirft die Box nie still: ein Wert verbraucht seinen Takt erst, wenn er gesendet ist, der am längsten fällige geht zuerst.
- Unbekannt liefert kein Sample, nie 0.
- Beleg für beide Box-Arten: `layer1/biogas_test.go`.
- Die Steuerung für Tests: `modbusgeraet/geraetsim` (`BiogasBild`, `Uhr`) liefert das Bild mit dem Herzschlag nach Vertrag §11 (alle 500 ms nach der Uhr, nicht je Lesung).
- Die Katalogfamilie `voltpilot.biogas_bild_v1` (`catalog/measurement-points/sources/voltpilot/biogas-bild-v1.json`) ist eine Kopie der Felder der Vektoren; `BiogasQuelleTest` hält sie gleich, und jede Änderung an einem Feld hebt den Laufzeitstand des Katalogs.
- Die Palette der Docker-Box lehnt Punkte der Quellenart `biogas_bild` ab (`driver_unavailable`); das Fähigkeitswort `biogas_bild` meldet nur der Go-Kern.
