# Gründe im Herzschlag: `note_code`, `need_kw`, `limit_ignored` und der Grund ab dem Einstecken

Der Block `chargers` des Status-Herzschlags (`ems/{tenant_id}/{site_id}/{device_id}/status`) trägt neben den deutschen Sätzen der Box seit dem 22.12.2026 Maschinenwörter.
Alle Felder sind additiv, v1 bleibt: eine ältere Box sendet sie nicht, ein älteres Portal liest sie nicht.
Das Portal liest nur das Wort, nie den Satz (Konzept „Wallbox-Zustände im Portal“, Teil `p-box-gruende`).
Fälle für beide Seiten: [Vektoren](ocpp-chargers-gruende-vectors.json).

```json
"chargers": [{
  "id": "CP-GARAGE", "connected": true, "ready": false,
  "note": "Verdrahtung fehlt: Für die Ladesäule CP-GARAGE sind Spannung, Phasen und Höchststrom nicht hinterlegt - ...",
  "note_code": "verdrahtung_fehlt",
  "connectors": [{"id": 1, "status": "Preparing", "charging": false,
                  "reason": "kein_ueberschuss", "reason_text": "wartet — kein Überschuss (Ihre Priorität: Nur Sonnenstrom)",
                  "need_kw": 4.14}]
}]
```

## `note_code` je Säule

`note_code` steht genau dann neben `note`, wenn `note` steht; ohne Satz kein Wort.
Es ist dasselbe Wort, das der Kontrollstatus (`control_status`, `stations[].note_code`) trägt.

| Wort | Der Satz sagt |
|---|---|
| `verdrahtung_fehlt` | Ampere-Steuerung, aber für einen Stecker ist keine Verdrahtung (Spannung, Phasen, Höchststrom) hinterlegt. Daran setzt das Portal die eine Frage des Assistenten |
| `spannung_fehlt` | Eine Verdrahtung ohne Netzspannung: daraus lässt sich keine Ampere-Grenze bilden |
| `pruefung_laeuft` | Die Säule wird gerade eingerichtet, das Ergebnis steht aus |
| `einstellungen_unbestaetigt` | Neue Sicherheitseinstellungen, die Säule hat sie noch nicht bestätigt |
| `noch_nicht_gemeldet` | Die Säule ist eingetragen und hat sich noch nie gemeldet |
| `faehigkeiten_fehlen` | Die Säule hat ihre Smart-Charging-Fähigkeiten nicht gemeldet |
| `einheit_fehlt` | Die Säule nennt weder Watt noch Ampere für Ladegrenzen |
| `steckerzahl_fehlt` | Für Phasen- oder Ampere-Grenzen ist die Steckerzahl nicht bekannt |
| `phasenumschaltung_braucht_ampere` | Phasenumschaltung ohne Ampere-Steuerung |
| `phasenumschaltung_nicht_gemeldet` | Die Säule hat keine Umschaltung auf eine Phase gemeldet |
| `phasenumschaltung_nicht_freigegeben` | Die Umschaltung ist für diesen Stecker nicht freigegeben |
| `kartenfreigabe_nicht_abgesichert` | Die Kartenfreigabe der Säule ließ sich nicht absichern |
| `station_lehnt_ab` | Die Säule hat Höchstgrenze oder Sicherheitsprofil nicht angenommen |
| `einrichtung_fehlgeschlagen` | Jeder andere Fehler der Einrichtung: das Wort, damit kein Satz ohne Wort reist |

Das Vokabular ist offen nach oben: ein neues Wort ergänzt diese Tabelle, `woerter` in den Vektoren und den Go-Test gemeinsam.
Ein Leser, der ein Wort nicht kennt, zeigt den Satz `note` (er ist da).

## `need_kw` je Stecker

`need_kw` (Zahl, kW) steht neben `reason: "kein_ueberschuss"` und ist die Überschussleistung, ab der „Nur Sonnenstrom“ diesen Stecker starten darf: dieselbe Mindestleistung, mit der der Verteiler eine Sitzung pausiert (Mindestleistung der Anlage oder der Säule, mindestens 6 A je Phase, höchstens die Nennleistung der Säule).
Es steht mit und ohne Sonne.
Der Satz `reason_text` nennt den Bedarf weiter nur, solange etwas Sonne da ist („braucht 4,1 kW“); das Maschinenwort `reason` bleibt `kein_ueberschuss`.
Ohne `kein_ueberschuss` steht kein `need_kw`.

## Grund ab dem Einstecken

Ein Stecker im Status `Preparing` (Auto steckt, noch keine Sitzung) auf einer Säule mit der Bahn `nur_sonne` meldet vom Einstecken an `reason: "kein_ueberschuss"` und `need_kw`, solange der gemessene Überschuss unter der Schwelle liegt.
Das ist nur eine Meldung: der Stecker bekommt keine Zuteilung (`allocated_kw` fehlt, `charging` ist `false`), und die Box sendet der Säule keine andere Grenze als bisher.
Kein Grund steht bei einer anderen Bahn (`sonne_zuerst`, `schnell`), bei ausreichender Sonne (der Start folgt), bei „Jetzt voll laden“ oder „Laden pausieren“, bei einer getrennten Säule und bei ausgeschalteter Steuerung.

## `limit_ignored` je Stecker

`limit_ignored: true` heißt: der Stecker zieht dauerhaft mehr, als die Box ihm vorgegeben hat.
Die Box vergleicht dafür die vorgegebene Ladegrenze mit der von der Wallbox gemessenen Leistung (`lastmgmt.LimitWatch`):

- Nach einer Änderung hat die Wallbox 60 Sekunden Zeit; so lange zählt der höhere der beiden Werte.
- Erlaubt sind 0,5 kW oder 12 % über der Grenze, je nachdem, was größer ist (Messtoleranz, Netzspannung über 230 V).
- Erst mindestens drei Messwerte über mindestens drei Minuten ohne Lücke über zwei Minuten ergeben den Befund.
- Er endet erst, wenn die Wallbox eine Grenze unterhalb ihres zuvor gemessenen Bezugs ebenso lange einhält, oder nach einem Neustart der Wallbox.

Solange der Befund steht, rechnet das Lastmanagement für diesen Stecker mit der gemessenen Leistung: die anderen Stecker bekommen nur, was daneben übrig bleibt.
Der Stecker bekommt weiter eine Grenze, sie prüft ihn fortlaufend.
Ohne Befund fehlt das Feld.
Geprüft wird nur bei eingeschalteter Steuerung.

## Leser

| Seite | Regel | Ort |
|---|---|---|
| Box (schreibt) | `note_code` aus dem Fehler der Einrichtung (`csms.errCode`); `need_kw` aus `lastmgmt.Allocation.StartKw`, ab Einstecken aus `agent.ocppPreparingNeed` | `edge-app/core/internal/csms/control_policy.go`, `agent/ocpp.go`, `agent/ocpp_heartbeat.go` |
| API (liest) | `ChargerStatusListener` speichert `note_code` (`device_charge_point.note_code`, nur neben `note`, Form `[a-z][a-z0-9_]*`) und `need_kw` (`device_charge_connector.need_kw`, nur neben `kein_ueberschuss`, nie negativ); `GET /sites/{id}/chargers` liefert `noteCode` und `connectors[].needKw` | `ChargerStatusListener`, `DeviceChargerStatusRepository` |
| Box (schreibt) | `limit_ignored` aus `lastmgmt.LimitWatch` | `edge-app/core/internal/lastmgmt/limitwatch.go`, `agent/ocpp.go` |
| API (liest) | `limit_ignored` in `device_charge_connector.limit_ignored`; `GET /sites/{id}/chargers` liefert `connectors[].limitIgnored` | `ChargerStatusListener`, `DeviceChargerStatusRepository` |
| Portal (liest) | `connectors[].limitIgnored`: verständlicher Hinweis an der Wallbox | `frontend/portal/src/ladepunkte.ts` |
| Portal | liest nach `p-api-daten` nur die Wörter | – |
