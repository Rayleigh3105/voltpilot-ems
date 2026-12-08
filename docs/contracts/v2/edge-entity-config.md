# Entity-Konfiguration und Registry-Push

Verbindlich: [edge-entity.schema.json](edge-entity.schema.json), Vertragsversion `1.0` innerhalb der v2-Plattform. Die Cloud sendet Sollkonfiguration; die Box meldet angewandten Stand und lokale Beobachtung zurück.

```mermaid
flowchart LR
    Registry["Cloud-Registry"] -->|"retained v2/entities"| Core["Core: Bestand abgleichen"]
    Core -->|"config je Entität"| Adapter["Adapter und Flows"]
    Adapter -->|Telemetrie| Core
    Core -->|"revision, observed, local_setup"| API["Cloud: Abweichungen anzeigen"]
```

## Vollständiger Sollbestand

Topic: `ems/{tenant_id}/{site_id}/{device_id}/v2/entities`. Envelope: Identität, `revision`, `published_at`, vollständiges `entities`-Array.

`revision` ist opak und wird von der Box unverändert quittiert. Der Cloud-Pfad mit Datenquellen
verwendet `uems-registry:<sequence>` aus einer auch nach Rollback fortlaufenden DB-Sequenz;
Wanduhrversatz zwischen Cloud-Knoten darf keine alte Fassung als Entzug bestätigen.
Der Bestandsweg ohne Datenquellen behält seine Zeitstempel-Kennung. `published_at` bleibt der
Zeitpunkt; Form und Grenzen des Revisionsfelds ändern sich nicht (AP-06 IP-7, kein Edge-Release).

Neue/geänderte Deskriptoren erzeugen lokale retained Konfiguration. Entfernte Entitäten löschen lokale `config`- und `command`-Slots. Leeres Array bedeutet keine v2-Entitäten; eine leere Cloud-Payload löscht den retained Slot. Identität und zulässige Deskriptoren müssen geprüft werden.

Die Registry-Speicherung ist nicht von erfolgreichem MQTT-Publish abhängig. Nach fehlgeschlagenem Publish den tatsächlichen Push-/Reconcile-Stand prüfen; Retained-Zustellung hilft erst, wenn der Broker den gewünschten Stand erhalten hat.

## Deskriptor

| Feld | Bedeutung |
|---|---|
| `entity_type` | Offenes, wohlgeformtes Typvokabular; Katalog beschreibt bekannte Typen |
| `capabilities` | Messkanäle und unterstützte Stellkommandos mit Grenzen |
| `guards` | Leistungs-/SoC-Grenzen und Failsafe |
| `driver` | Transport-/Verbindungsdaten für Geräteanbindung |
| `edge_source_id` | Stabile lokale Quellzuordnung für die vorgesehene Anzeigeprojektion |
| `flex_requirements` | Aktive Fristaufgaben mit cloudseitig aufgelöster Leistung und Kommando |

Verhalten wird aus Fähigkeiten und Guards abgeleitet, nicht allein aus dem Typnamen. Generatorlimits reduzieren Erzeugung; Verbraucherkommandos bleiben im zulässigen Verbrauchsbereich. Failsafe-Verhalten: `self-consumption`, `off`, `release`, `measure-only` gemäß Schema.

Der Deadline-Fallback benötigt bestätigten eigenen Fortschritt und keinen frischen v2-Plan. Preis-/opportunistische Regeln werden nicht als beliebige Fristaufgaben übertragen. [Verbraucher](../../verbrauchssteuerung.md#offline-verhalten).

## Lokale Topics

Unter `edge/entities/{id}/`:

- `config`: retained Deskriptor; leere Payload löscht.
- `telemetry`: lokale numerische Kanäle und optionaler Messzeitpunkt, nicht retained.
- `command`: Core-Ausgabe mit `control_enabled`, `source` und `commands`, retained. Fehlende Limits geben vorherige Limits frei.
- `readback`: Geräteantwort nach dem Schreibvorgang; Bedeutung getrennt von Arbitration und Messwirkung.

[Wünsche und Arbitration](edge-desired-arbitration.md) beschreiben die übrigen Topics.

## Soll und Ist

Heartbeat-`entities` meldet `revision`, `applied_at`, `count`, `ids` sowie `observed` und gegebenenfalls `local_setup`.

`observed` zeigt angewandten Typ, tatsächlich beobachtete Kanäle und Frischezustand. Fehlendes ist kein erfundener Nullwert. `local_setup` beschreibt die lokale Einrichtung mit Typ, Familie, Transport und vollständiger Verbindung; Quellen können zusätzlich Kadenz, kWp und Registry-Zuordnung melden.

**Wiederfinden auf einer portal-verwalteten Anlage** (`component_apply.wiederfinden`, additiv, fehlt ohne Meldung): Die Box schreibt dort nichts selbst und meldet je Komponente `{entity_id, mac, ip}` (MAC gelernt, nur solange sie das Gerät unter `ip` liest, nur für Wege, deren Verbindung eine MAC behält: `huawei_modbus`, `kaco_serial`, `ebyte_modbus_tcp`) oder `{entity_id, mac, ip, new_ip}` (das Gerät mit dieser MAC antwortet unter `new_ip`, vom eigenen Erkenner dort bestätigt). Die Meldung steht in jedem Herzschlag, bis der Push sie beantwortet. Das Portal (`WiederfindenUebernahme`) schreibt nur `mac` bzw. `ip` in die Verbindung der Komponente, als neue Fassung mit Protokolleintrag (`mac_gelernt`, `adresse_wiedergefunden`, alt → neu, Urheber `system:wiederfinden`). Eine Adresse nur bei eindeutigem MAC-Treffer: die Komponente trägt die MAC, und die MAC steht an der Anlage unter genau einer Adresse (mehrere Unit-IDs hinter einem Wandler sind ein Gerät); unter der neuen Adresse darf danach kein anderes Gerät stehen. `mac` schreibt nur der Server; eine Änderung der Verbindung von Hand lässt sie wegfallen, die Box lernt sie neu.

**Fehlendes `connection` bedeutet bei älteren Boxen „nicht gemeldet“, nicht „keine Verbindung“.** Eine Übernahme darf daraus keine neue Verbindung raten. Vollständige Übernahme muss bestehende Kennungen, Transportfelder und Leseparameter erhalten. Self-Build-Geräte haben ihren Leseplan im generierten Flow und dürfen andere Registry-Einträge nicht blockieren.

v1- und v2-Lokaltopics können koexistieren. Quellen: `internal/entities`, `internal/componentapply`, Statuslistener der API und [Fixtures](examples/README.md).

## Selbstlesende Treiber

| `communication` | Lesepfad |
|---|---|
| `modbus_baukasten` | generierte `vp.modbus.read`-Knoten |

Der Component-Applier überspringt diese selbstlesenden Treiber. Neue Werte zuerst auf der Box ausrollen; eine ältere Box kann sonst den gesamten Push ablehnen. `driver.connection` hält die Definition, der Flow den Lesepfad.
