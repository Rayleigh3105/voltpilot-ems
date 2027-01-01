# Wind-Bild auf der Box: Regeln beim Ändern

Vertrag: [wind-bild.md](../../contracts/v2/wind-bild.md); Vektoren und Erzeuger: `docs/contracts/v2/wind-bild-vectors.json`, `docs/contracts/v2/tools/wind_bild_vektoren.py` (`--pruefen`).
Vertrag, Vektoren, Go-Leser (`edge-app/core/internal/windbild`, `layer1/bilder.go`, Leseschleife `internal/bildlaufzeit`, geteilt mit dem Biogas-Bild), Java-Zwilling (`com.voltpilot.api.wind.WindBild`) und `frontend/portal/src/windBild.test.ts` ändern sich gemeinsam.

- Die Sitzung der Box hat keinen Schreibaufruf; Vorgaben von Netzbetreiber und Direktvermarkter sind nur Rückmeldung des Reglers.
- Neustarts meldet nur das Erzeuger-Bild derselben Steuerung; das Wind-Bild meldet `frozen_source` und `stale`.
- Unbekannt liefert kein Sample, nie 0.
- Wind geht nur an eine Box mit dem Fähigkeitswort `wind_bild` (`MeasurementConfigPublisher`); die Docker-Box meldet es nicht.
- Beleg für beide Box-Arten: `layer1/windbild_test.go`.
