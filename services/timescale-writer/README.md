# Timescale-Writer

Konsumiert Telemetrie-/Messwertereignisse aus Redpanda und schreibt sie mandantengebunden in TimescaleDB. Bestätigung erfolgt nach Verarbeitung; Wiederholungen dürfen keine doppelten Messwerte erzeugen. Die API/Flyway besitzt das Schema.

## Start und Tests

Java 21; Befehle in diesem Verzeichnis:

```bash
./mvnw spring-boot:run
./mvnw test
./mvnw clean package
```

Standardport: `8092`. Health: `/health`; Kubernetes: `/health/liveness` und `/health/readiness`. Testcontainers-Fälle benötigen Docker.

## Messzeit-Grenze

`telemetry` und `telemetry_v2` nehmen nur Zeiten von 90 Tagen vor bis 300 Sekunden nach der Eingangszeit des Ereignisses an, genau die Grenzen der Datenannahme (`Messzeitregel`). Bezug ist die Eingangszeit, damit ein Rückstand im Log nichts verwirft. Ein Umschlag mit einer Zeit außerhalb zählt einmal als `voltpilot_writer_verworfen_total{grund="messzeit"}`; bei v2 fallen nur die betroffenen Entitäten weg.

## Wenn ein Datensatz nicht geschrieben werden kann

`WriterFehlerbehandlung` gilt für alle vier Verbraucher, `Fehlerklasse` entscheidet am SQLSTATE:

| Klasse | Beispiele | Verhalten |
|---|---|---|
| `voruebergehend` | Datenbank weg, Platte voll (`53100`), Zeitüberschreitung, Deadlock, Offset nicht bestätigt | unbegrenzt wiederholen, Pause 1 s bis 30 s; der Offset steht, nichts wird übersprungen |
| `umgebung` | Tabelle oder Spalte fehlt, Recht fehlt, Kennwort falsch | ebenso: der Datensatz ist in Ordnung, die Umgebung nicht |
| `datensatz` | Zahl zu groß, Constraint verletzt, fremder Mandant | zwei schnelle Wiederholungen, dann nach `<Thema>.dlt`; die Partition läuft weiter |
| `unbekannt` | alles andere aus der Datenbank | acht Versuche (rund 90 Sekunden), dann nach `<Thema>.dlt` |

Ein Wiederholen ist überall gefahrlos, weil jeder Schreibweg einen Wert nur einmal annimmt. Deshalb wird auch in den Nebenwegen mit eigenem Savepoint (Herkunft, Ereignis-Spiegel, Überlauf-Erkennung) nur ein dauerhafter Fehler geschluckt; ein vorübergehender wiederholt den ganzen Datensatz. Was der Dienst über geschriebene Datensätze im Speicher behält, entsteht erst nach dem Commit.

Das Ablage-Thema entsteht beim ersten Fall, mit einer Partition, 30 Tagen und höchstens 128 MiB. Gelingt auch die Ablage dreimal nicht, steht der Datensatz vollständig als ERROR im Log. Zurückspielen nach behobener Ursache:

Mit [Anmeldung an Redpanda](../../docs/deploy.md#anmeldung-an-redpanda) brauchen beide `rpk`-Aufrufe das Verwaltungskonto.

```bash
rpk topic consume telemetry.raw.dlt -o :end -f '%k\t%v\n' | rpk topic produce telemetry.raw -f '%k\t%v\n'
```

| Metrik | Bedeutung |
|---|---|
| `voltpilot_kafka_consumer_lag_age_seconds{group,topic}` | So lange wartet der älteste unverarbeitete Datensatz; `0` = kein Rückstand, `NaN` = Alter nicht lesbar |
| `voltpilot_writer_gescheiterte_versuche_total{strom,klasse}` | Gescheiterte Schreibversuche |
| `voltpilot_writer_abgelegt_total{strom,ziel}` | Nicht geschriebene Datensätze; `ziel` = `ablage` \| `log` |

### Wenn Redpanda die Anmeldung abweist

Alle vier Verbraucher versuchen es alle 5 s erneut (`auth-exception-retry-interval`). Gilt das Konto wieder, lesen sie nach rund 15 s am alten Offset weiter, ohne Neustart. Health und Readiness melden die Abweisung nicht. Sie steht im Log (`Authentication/Authorization Exception, retrying`), und `voltpilot_kafka_consumer_lag_collect_age_seconds` wächst über die sonst höchstens rund 60 s hinaus (`NaN`, wenn seit dem Start noch keine Abfrage gelang). `voltpilot_kafka_consumer_lag` zeigt sie nicht: auch diese Abfrage wird abgewiesen, der letzte Wert bleibt stehen, auch eine `0`.

Auch die Ablage kommt von selbst wieder in Gang: nach jedem Fehlschlag bekommt sie einen neuen Kafka-Producer, denn einer, dessen erste Anmeldung abgewiesen wurde, sendet nie wieder. Ein nicht schreibbarer Datensatz, der während der Abweisung ankommt, steht nach drei Versuchen nur im Log.

### Nach einer Störung prüfen, ob etwas fehlt

1. Rückstand abgebaut: `voltpilot_kafka_consumer_lag` und `…_lag_age_seconds` sind `0`, und `…_lag_collect_age_seconds` ist höchstens rund 60 s. Ist dieser Wert höher oder `NaN`, gelang zuletzt keine Abfrage, und die `0` belegt nichts.
2. Nichts beiseitegelegt: `increase(voltpilot_writer_abgelegt_total[24h])` ist `0`.
3. EMQX hat nichts verworfen: `emqx_delivery_dropped_queue_full` ist im Zeitraum nicht gestiegen und `emqx_messages_dropped_no_subscribers` nicht stärker als sonst. Sonst fehlen Werte, die nie in Redpanda ankamen.
4. Lücken je Box in der Datenbank:

```sql
SELECT device_id, vorher AS von, time AS bis, time - vorher AS luecke
  FROM (SELECT device_id, time, lag(time) OVER (PARTITION BY device_id ORDER BY time) AS vorher
          FROM telemetry WHERE time > now() - interval '2 days') t
 WHERE time - vorher > interval '2 minutes'
 ORDER BY luecke DESC;
```

Eine Lücke kann auch heißen, dass die Box selbst nichts gemessen hat. Für `telemetry_v2` zusätzlich nach `entity_id` und `channel` partitionieren; Messwert-Reihen melden fehlende Umschläge selbst als `sequence_gap` in `messreihe_ereignis`.

Belege: `WriterPlatteVollTest` (wirklich volle Platte), `WriterDatenbankWegTest`, `FehlerklasseTest`, `RedpandaAnmeldungTest` (Abweisung durch Redpanda).

Konfiguration: [`application.yml`](src/main/resources/application.yml), lokale/prod Compose-Dateien. Zugangsdaten nicht aus Entwicklungsbeispielen in Produktion übernehmen.

## Referenzen

[Verträge](../../docs/contracts/README.md), [Datenbankregeln](../../docs/api.md); [Betriebsvertrag](../../docs/k8s-readiness.md).
