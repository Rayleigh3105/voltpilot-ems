# Herzschlag: Blöcke nur bei Änderung (`bloecke`)

Die status-Nachricht (`ems/{tenant}/{site}/{device}/status`, alle 15 s, QoS 1) trug bis jetzt jedes Mal alle Blöcke, obwohl fast alle zwischen zwei Schlägen gleich blieben.
Dieser Vertrag erweitert sie additiv.
Schema-Version bleibt `1.0`; eine alte Box sendet weiter alles und bleibt gültig.

## 1. Der Marker

Jeder Schlag einer Box mit diesem Vertrag trägt zusätzlich:

```json
"bloecke": {
  "stand": "teil",
  "pruefsumme": { "entities": "9f2c0a41d37be801", "sources": "5be0…", "supports": "…", "update": "…" }
}
```

| Feld | Bedeutung |
|---|---|
| `stand: "voll"` | Alle Blöcke stehen in der Nachricht. Ein fehlender Block existiert nicht - so liest ihn auch jede alte Box. |
| `stand: "teil"` | Ein fehlender Block ist **unverändert** gegenüber dem Stand, den das Portal zuletzt von dieser Box bekam. |
| `pruefsumme` | Je Block, der zur Box gehört (auch wenn er in diesem Schlag fehlt): die ersten 8 Byte SHA-256 der sortierten JSON-Form ohne flüchtige Felder, hex, 16 Zeichen. Nur zur Anzeige und zum Abgleich; kein Empfänger darf sie für eine Entscheidung brauchen. |

Fehlt `bloecke` ganz, gilt `voll` (alte Box).

## 2. Welche Blöcke

Nur bei Änderung folgen: `entities` (mit `local_setup`, `observed`, `arbitration`), `sources`, `supports`, `update`, `flows`, `flow_node_status`.

Immer im Schlag, auch bei `teil`: Kennungen, `ts`, `online`, `control_source`, `soc_pct`, `version`, `network`, `control`, `curtailment`, `consumers`, `chargers`, `data_sources`, `gemeinsame_steuerung`, `battery_control`, `register_writes`, `logik`, `koppel`, `direktvermarktung`, `hochlast`.
Sie tragen Prüfzeiten, Erreichbarkeit und Laufwerte, deren Alter das Portal selbst beurteilt, oder ändern sich je Schlag.
`logik`, `koppel`, `direktvermarktung` und `hochlast` bleiben dabei, weil ihre Portal-Leser (Kopplungsbild, Leistungsgrenze, Erzeugeralarme, Steuerlogik, Direktvermarktung, Hochlastzeiten) eine Frist von 2 bis 10 Minuten an der Ankunft des Blocks messen.

## 3. Wann ein Block folgt

Die Box vergleicht jeden Block mit dem zuletzt gesendeten, **ohne flüchtige Felder**: `ts`, `reported_at`, `read_at`, `seen_at`, `since`; `last_telemetry_at` einer Entität zählt nur auf die Minute genau (das Portal zeigt es als Alter, es darf nie älter als etwa eine Minute sein); im `sources`-Block zusätzlich die Messwerte `pv_kw`, `power_kw`, `load_kw`, `bms` (siehe §4).
Der Block geht:

1. bei inhaltlicher Änderung - dann trägt der Schlag nur die geänderten Blöcke, `stand` bleibt `teil`;
2. beim ersten Schlag nach jedem Verbindungsaufbau;
3. auf Anforderung des Portals (§5);
4. spätestens alle 15 Minuten - dann ist der ganze Schlag `voll`;
5. wenn ein bekannter Block wegfällt (aus `teil` ließe sich das nicht von „unverändert" unterscheiden) - dann ist der Schlag `voll`;
6. nach einem gescheiterten Senden - dann ist der nächste Schlag `voll`.

## 4. Messwerte je Quelle: `source_readings`

Die Messwerte je Quelle ändern sich mit jedem Schlag und haben im Portal kurze Frischefristen (Lage 60 s und 90 s, Geräteseite „vor 12 s").
`telemetry_v2` kann sie nicht ersetzen: ein zweiter Erzeuger an einer Anlage mit Wechselrichter hat dort keine eigene Reihe.
Darum tragen `teil`-Schläge, in denen `sources` fehlt, jeden Schlag:

```json
"source_readings": [
  { "id": "inverter", "pv_kw": 3.4, "power_kw": -1.2, "load_kw": 0.9, "age_s": 2, "bms": { "bms_soc_pct": 71 } },
  { "id": "src-shelly", "power_kw": -1.2, "age_s": 1 }
]
```

`age_s` = Sekunden zwischen Lesung und `ts` (ganze Sekunden, nie negativ); der Empfänger rechnet `read_at = ts - age_s`.
Fehlt ein Wert, ist er unbekannt, nie 0.
Der Empfänger schreibt nur die Messwerte in die Zeilen, die der letzte volle `sources`-Block angelegt hat; Rolle, Marke und Gesundheit bleiben.
Im `voll`-Schlag tragen die `sources`-Einträge die Messwerte selbst.

## 5. Anforderung des Portals

Topic `ems/{tenant}/{site}/{device}/v2/status-anforderung`, nicht retained, QoS 1, Nutzlast `{"schema_version":"1.0"}` (der Inhalt zählt nicht).
Die Box macht den nächsten Herzschlag `voll` und sendet ihn sofort.
Die API bittet, wenn sie von einer Box einen `teil`-Schlag sieht, ohne in diesem Prozess einen `voll`-Schlag gesehen zu haben, höchstens einmal je Minute und Box.
Das Topic liegt im `v2/#`-Teilbaum, den die Broker-Rechte der Box schon erlauben.

## 6. Pflichten der Empfänger

Ein Empfänger, der einen fehlenden Block bisher als „nicht gemeldet" las (und dabei Stand löschte oder auf unbekannt setzte), fragt `HerzschlagBloecke.teil(json)` und lässt in einem `teil`-Schlag den Stand eines fehlenden Blocks stehen.
Geprüft und geändert sind: `supports` (`DataSourceStatusListener`: sonst „keine Fähigkeit gemeldet"), `update` (`UpdateStatusListener`: sonst würde der gespeicherte Update-Stand mit NULL überschrieben), `sources` (`SourceStatusListener`: Messwerte aus `source_readings`).
`EntityStatusListener` frischt in einem `teil`-Schlag ohne `entities` nur den Empfang der Übergabe (`data_source_box_receipt.received_at`) auf und lässt die Revision stehen: die Quellenübergabe misst ihre Frist von 300 s an diesem Empfang.
`FlowNodeStatusListener` kehrt bei einem fehlenden Block ohne Wirkung zurück und braucht keine Änderung.
Prüfstände und Proben sind ebenfalls Empfänger: sie lesen den Herzschlag über `edge-app/test/herzschlag_stand.py`, das einen fehlenden Block aus dem letzten Stand übernimmt, und hören durchgehend mit, weil ein geänderter Block nur in einem einzigen Schlag steht.
`device_status_seen_at` (Herzschlag-Ankunft, `StoerungsWaechter`, `LueckenRegeln`, `Herzschlagbild`) hängt am Eintreffen des Schlags, nicht an einem Block, und bleibt gleich.

Ein Zeitstempel, den ein Block trug (`reported_at`, `since`, `seen_at`), kann dadurch bis zu 15 Minuten alt sein; kein Leser darf eine Frist an die Ankunftszeit eines Blocks aus §2 hängen, es sei denn, der Empfänger frischt sie wie oben auf. `last_telemetry_at` bleibt auf etwa eine Minute genau (§3).

## 7. Reihenfolge der Auslieferung

Zuerst die API (liest `teil` und `source_readings`), dann die Boxen.
Eine API ohne diesen Vertrag würde `supports` und `update` aus einem `teil`-Schlag als „leer" lesen - darum ausliefern an keine Box ohne ein Wort des Captains je Box.
