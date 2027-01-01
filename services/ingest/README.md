# Telemetrie-Ingest

Konsumiert v1-/v2-Telemetrie und zusätzliche Messwerte über MQTT, prüft Envelope und Geräteidentität und veröffentlicht Ereignisse nach Redpanda. Ungültige Eingänge werden verworfen und protokolliert.

## Start und Tests

Java 21; Befehle in diesem Verzeichnis:

```bash
./mvnw spring-boot:run
./mvnw test
./mvnw clean package
```

Standardport: `8091`. Health: `/health`; Kubernetes: `/health/liveness` und `/health/readiness`. Metrik-Scrape: `/metrics` (Prometheus-Format, anonym lesbar wie beim Writer auf 8092 — der Dienst hat keinen Security-Starter; das nginx des Portals reicht ihn nie durch). Testcontainers-Fälle benötigen Docker.

## Was die Datenannahme zählt

| Metrik | Labels | Bedeutung |
|---|---|---|
| `voltpilot_ingest_angenommen_total` | `strom` | Eingegangene Umschläge, je Nachricht 1 |
| `voltpilot_ingest_weitergereicht_total` | `strom` | An Redpanda übergebene Umschläge |
| `voltpilot_ingest_verworfen_total` | `strom`, `grund` | Umschläge, die ihr Nutzlast-Topic NICHT erreicht haben |
| `voltpilot_ingest_letzter_schreibzug_age_seconds` | `strom` | Sekunden seit dem letzten BESTÄTIGTEN Schreibzug; `NaN` bis zum ersten |
| `voltpilot_ingest_events_undelivered_total` | `reason`, `strom` | Ereignis nicht zugestellt, weil `events.raw` fehlt (älter, erst jetzt abholbar) |

`strom` = `measurements` | `telemetry` | `telemetry_v2` | `events`, `grund` = `ungueltig` | `identitaet` | `serialisierung` | `kundenbereich_beendet` | `nicht_sendbar` | `messzeit` (v1: `ts` außerhalb der Messzeit-Grenzen). Beide Vokabulare sind geschlossen, alle Reihen stehen ab Prozessstart auf `0`, und **keine Kennung wird je zum Label** — Mandant, Anlage und Box bleiben in der WARN-Zeile.

**`angenommen` = `weitergereicht` + `verworfen` gilt bewusst nicht.** Ein angenommener Umschlag, dessen TEILWERTE abgelehnt wurden, reicht nichts weiter und ist trotzdem kein stiller Verlust: diese Ablehnungen gehen seit AP-07 IP-5 als Ereignis auf `events.raw` heraus. Die Lücke zwischen beiden Zählern ist also lesbar, keine verlorene Nachricht — dieselbe Trennung, die PR 972 beim Writer gezogen hat.

Konfiguration: [`application.yml`](src/main/resources/application.yml), lokale/prod Compose-Dateien. Zugangsdaten nicht aus Entwicklungsbeispielen in Produktion übernehmen.

## Referenzen

[Verträge](../../docs/contracts/README.md), [MQTT-Sicherheit](../../docs/security-mqtt.md); [Betriebsvertrag](../../docs/k8s-readiness.md).

## Wann eine Nachricht quittiert ist

Die Box löscht einen Wert, sobald **EMQX** ihn bestätigt; vom ingest erfährt sie nichts. Alles danach muss die Cloud halten:

- v1, v2, Messwerte und Box-Ereignisse lesen je über eine dauerhafte Sitzung mit fester Kennung (`<MQTT_CLIENT_ID>-telemetry`, `-telemetry-v2`, `-measurements`, `-events`) und QoS 1. Ist der ingest nicht da, sammelt EMQX in dieser Sitzung. Deshalb läuft er mit **einer** Replik: zwei mit derselben Kennung werfen sich gegenseitig hinaus.
- Quittiert wird erst, wenn Redpanda alles bestätigt hat, was aus der Nachricht entstand (`BestaetigterVersand`). Kann Redpanda nicht, wird wiederholt und nichts quittiert. Nur was Redpanda nie nimmt (zu groß), wird als `nicht_sendbar` verworfen.
- Weist Redpanda die Anmeldung ab, gilt dasselbe. Gelingt sie später, sendet der ingest ohne Neustart weiter: `ProducerErneuerung` ersetzt den Kafka-Producer, denn der abgewiesene käme nie wieder in Gang (der Client verliert bei der Abweisung seine Anfrage nach der Producer-Kennung).
- Nach einem Ausfall von EMQX ist der ingest in höchstens 8 s zurück (`MqttVerbindung`), nicht erst nach zwei Minuten.

**Was EMQX hält, ist begrenzt** (Vorgaben von 5.8.3, in `docker-compose.prod.yml` nicht geändert): je Sitzung 32 Nachrichten unterwegs und 1 000 in der Warteschlange, danach fällt die älteste weg; nach 2 h ohne Verbindung verfällt die Sitzung; ein Neustart von EMQX löscht alle Sitzungen. Die Haltezeit ist also `1 000 ÷ Nachrichten je Sekunde dieses Stroms`: bei 10 je Sekunde rund 100 Sekunden. Das deckt einen Neustart des ingest, keinen stundenlangen Ausfall.

## Ereignisse und v2-Annahme

| MQTT-Suffix | Redpanda |
|---|---|
| `telemetry` | `telemetry.raw` |
| `v2/telemetry` | `telemetry-v2.raw` (vorhandene `seq` bleibt erhalten) |
| `v2/measurement-samples` | `measurements.raw` (2.0 und additive 2.1) |
| `v2/events` / v2-Annahmefehler | `events.raw` |

Auf den v2-Strecken verwirft ein fehlerhafter Wert nur sich selbst. Version, Form oder Identität können den gesamten Umschlag ablehnen. Mehr als 300 s Zukunft ergibt `clock_ahead`, mehr als 90 Tage Vergangenheit `too_old`; je Umschlag/Grund werden Ablehnungen als Ereignis gebündelt. Für v1 gelten dieselben zwei Grenzen auf `ts`; v1 bleibt dabei bei Log und Verwerfen (`grund="messzeit"`, kein Ereignis).

`events.raw` muss in der tatsächlichen Produktions-Redpanda-Instanz existieren. **Fehlt es, legt die Datenannahme es beim Start selbst an** (`voltpilot.redpanda.events-topic-anlegen`, Vorgabe an, seit 15.09.2026): mit 3 Partitionen und 1 Replikat wie `redpanda-init` die Nachbar-Topics, danach liest sie es zurück und wird erst dann bereit. Ein vorhandenes Topic wird nie ein zweites Mal angelegt und nie angepasst. Weicht es ab, steht eine WARN-Zeile im Log und das Detail `abweichung` am Health-Beitrag `eventsTopic`, denn Partitionen eines Topics mit Daten umzuverteilen verschiebt die Schlüssel, und weniger Partitionen gehen gar nicht; das entscheidet der Betrieb. Wo der Betrieb Topics selbst verwaltet, etwa sobald Redpanda mit einem PreSync-Job in den Cluster zieht: `REDPANDA_EVENTS_TOPIC_ANLEGEN=false`.

Am Broker meldet sich die Datenannahme mit dem Konto `ingest` an, sobald `REDPANDA_SECURITY_PROTOCOL=SASL_PLAINTEXT` gesetzt ist ([Anmeldung an Redpanda](../../docs/deploy.md#anmeldung-an-redpanda)).

Warum der Dienst das darf: Bis 15.09.2026 galt „kein Topic-Anlegen aus dem Code“ (Entscheid b07-recreate D, Punkt 4). Das war eine Abgrenzung ohne Sicherheitsgrund – D hatte den Stillstand beim Recreate-Deploy ohne Anlage gelöst –, der Captain will kein Topic mehr von Hand anlegen, und ein falsch eingestelltes Topic entsteht nur, wenn der Broker es beim ersten Senden mit seinen Vorgabewerten anlegt. Der ausdrückliche Weg läuft vor jeder Sendung.

`EventsTopicPruefung` fragt höchstens alle 10 s mit 3-s-Frist und merkt sich einen Erfolg für die Prozesslaufzeit. Solange das Topic trotzdem fehlt (Anlage abgeschaltet, nicht erlaubt oder Broker weg; der Grund steht im Log):

- Messwertpfade laufen ohne Ereignisse weiter und quittieren nach bestätigter Redpanda-Schreibung der Werte; `voltpilot.ingest.events.undelivered` zählt Ausfälle.
- Der Box-Ereignisadapter verbindet sich noch nicht.
- Readiness (`readinessState,eventsTopic`) bleibt DOWN; dies hält den MQTT-Messwertkonsum nicht an.

Nach Topic-Erkennung gilt die Quittierung erst nach allen bestätigten Sendungen. Tests: `DatenannahmeTest`, `MesszeitregelTest`, `BoxEventsValidatorTest`, `EventsTopicPruefungTest`; `EventsTopicAnlageTest` (fehlt, vorhanden, abweichend, keine Rechte, Broker weg, abgeschaltet) und die bestehenden Pipe-Tests benötigen Testcontainers.
