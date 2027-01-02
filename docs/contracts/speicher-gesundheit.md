# Gesundheit des Speichers

Die Karte »Gesundheit« auf der Geräteseite zeigt, wie viel der eingetragenen Speichergröße noch nutzbar ist.
Sie liest nur mit; nichts wird auf den Wechselrichter geschrieben.
Rechenstelle ist `SpeicherGesundheitRegel` in der API, Feld `gesundheit` von `GET /api/v1/sites/{id}/speicher-bilanz`.
Vektoren: [speicher-gesundheit-vectors.json](speicher-gesundheit-vectors.json).

## Messung

- Quelle ist die Viertelstunden-Abfrage `StandardSpeicher.viertelstundenSql`, dieselbe wie beim Erlösvergleich.
- Eine Viertelstunde arbeitet ab 1 % der eingetragenen Größe zwischen Laden und Entladen.
- Laden und Entladen werden getrennt summiert: `C_lade = 100 · (η·laden − entladen/η) / Punkte`, `C_entlade` entsprechend.
- Nutzbar ist `√(C_lade · C_entlade)`; der angenommene Wirkungsgrad kürzt sich dabei heraus.
- Fenster: 30 Tage bis gestern, bei Bedarf bis 90 Tage, bis jede Richtung 1.000 Prozentpunkte trägt (10 Vollzyklen).
- Der erste Datentag jeder Box zählt nicht.
- Unsicherheit: doppelter Jackknife-Fehler über zehn Tagesblöcke, mindestens 2 Punkte unter 15 Vollzyklen, sonst 1 Punkt.

## Zustände

| `zustand` | Wann | Anzeige |
|---|---|---|
| `wenig` | Mindestmenge nicht erreicht | gesammelte Vollzyklen |
| `sicher` | Unsicherheit bis 3 Punkte | Prozent und kWh |
| `unsicher` | darüber, oder ab 3 Ladestandssprüngen | »etwa« Prozent |
| `abfall` | zwei Monate ab 8 Punkten unter dem Vorjahr, oder ab 15 Punkten unter dem Mittel der letzten drei Monate | Warnung mit Vergleichswert |
| `pruefen` | gerundet über 100 % | nur kWh und »Größe prüfen« |

## Keine Karte (`gesundheit: null`)

- nicht genau ein Speicher an der Anlage,
- keine eingetragene Größe,
- die Speicherleistung wird nicht am Gerät gelesen (zum Beispiel Fronius Solar API); gelesen wird sie bei `solarman_v5`, `deye_modbus_tcp`, `huawei_modbus`, `kaco_http`, `kaco_modbus`, `kostal_modbus`,
- der Ladestand ist aus der Spannung geschätzt (`soc_from_voltage`),
- die Anlage liest ihre Historie schon aus den v2-Messreihen,
- es gibt noch keine Messwerte.

## Boxen

Edge Light und Edge Industrie brauchen keine Änderung: beide senden Netz, Haus, Solar und Ladestand schon.
Die Viertelstunden hängen an der Anlage, nicht an der Box; ein Box-Tausch behält den Verlauf.
