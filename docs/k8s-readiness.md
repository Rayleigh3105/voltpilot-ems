# Kubernetes-Betriebsvertrag

Referenz für Probes, Shutdown, Speicherpfade und Skalierungsgrenzen der Cloud-Dienste. Der Releaseweg ist [GitOps/Argo CD](deploy.md); tatsächliche Cluster-Manifeste liegen im separaten GitOps-Repository.

## Probes und Replikation

| Dienst | Liveness | Readiness | Grace-Period | Replicas |
|---|---|---|---|---|
| `api` | `GET :8090/health/liveness` | `GET :8090/health/readiness` | 45 s | **1 (Singleton)** – siehe Blocker |
| `frontend` | `GET :80/healthz` | `GET :80/healthz` | 30 s | ja |
| `ingest` | `GET :8091/health/liveness` | `GET :8091/health/readiness` | 45 s | **1** (doppelter MQTT-Konsum) |
| `timescale-writer` | `GET :8092/health/liveness` | `GET :8092/health/readiness` | 45 s | ja (Consumer-Group) |
| `market-data` | `GET :8094/health` | `GET :8094/ready` | 30 s | 1 (Singleton) |
| `optimization` | `GET :8096/health` | `GET :8096/ready` | 60 s | 1 (Singleton, sequenziell) |
| `forecast` (Collector) | `GET :8097/health` | `GET :8097/ready` | 60 s | 1 (Singleton) |
| `weather-collector` | `GET :8098/health` | `GET :8098/ready` | 30 s | 1 (Singleton) |
| `simulation` | `GET :8095/health` | `GET :8095/health` | 30 s | **1** (In-Memory-Job-Registry) |
| `flowc` | `GET :8099/health` | `GET :8099/health` | 15 s | ja (zustandslos) |
| `logik-dienst` | `GET :8101/health` | `GET :8101/health` | 15 s | ja (zustandslos); Manifest im GitOps-Repo noch anzulegen |
| `werkstatt-dienst` | `GET :8100/health` | `GET :8100/ready` | 30 s | **1** (eine Werkbank-Brücke, Protokolle auf RWO-Volume) |

Grace-Period-Werte sind die vorgesehenen Manifestwerte; im ausgerollten Manifest prüfen. Eine API-Aufteilung in mehrere eigenständige Instanzen ist hier keine bereits implementierte Skalierungszusage.

```mermaid
flowchart LR
    Start["Start: Abhängigkeiten können fehlen"] --> Startup["Startup-Probe mit Zeitbudget"]
    Startup --> Ready["Readiness: Verkehr zulassen"]
    Ready --> Run["Betrieb"]
    Run --> Drain["Abmelden und SIGTERM"]
    Drain --> Finish["Laufende Arbeit begrenzt beenden"]
```

## JVM-Dienste

- `/health` ist das Aggregat einschließlich möglicher externer Abhängigkeiten. Es ist kein geeigneter pauschaler Liveness-Neustartauslöser.
- `/health/liveness` und `/health/readiness` sind die expliziten Actuator-Probes. Readiness ist keine Zusage, dass jede externe Datenquelle gesund ist.
- `server.shutdown=graceful`; `SHUTDOWN_TIMEOUT` standardmäßig 20 s. Pod-Grace-Period muss Abmeldezeit, Shutdown und Reserve abdecken.
- API-Start benötigt Zeit für Flyway und ACL-Reconcile; ein `startupProbe`-Budget von drei Minuten ist die dokumentierte Ausgangskonfiguration.
- `DB_POOL_MAX_SIZE` gilt pro Instanz. Gesamtbudget gegenüber Postgres-Verbindungslimit planen.

API braucht beschreibbare CA- und ACL-Verzeichnisse. `acl.conf` als **Verzeichnis** mounten, damit atomarer Rename funktioniert. Ingest/Writer benötigen neben temporären Dateien keine eigene dauerhafte Datenablage.

## Singleton-Grenzen

| Dienst | Grund |
|---|---|
| API | Gemeinsame CA-/ACL-Dateien, In-Memory-Jobzustände und Rate-Limiter, pro Instanz konsumierende MQTT-Listener |
| Ingest | Normale MQTT-Abonnements vervielfachen Konsum; keine automatische Shared-Subscription-Skalierung |
| Collector / Optimierung | Periodische Aufgaben sind nicht als verteilte Arbeitswarteschlange gebaut |
| Simulation | In-Memory-Job-Registry; Neustart verliert laufende Jobs |
| Werkstatt-Dienst | Ein Werkstatt-Anschluss, eine Box zur Zeit; eigener Namespace `werkstatt-prod` (PodSecurity `restricted`), Application mit Sync von Hand ([Runbook](../services/werkstatt-dienst/docs/runbook.md)) |

Writer kann über seine Kafka-Consumer-Group verteilt werden. Frontend und Flow-Compiler sind grundsätzlich zustandslos. Zusätzliche API-Instanzen verlangen zuvor eine Lösung für die genannten Zustände; Session-Affinity allein löst sie nicht vollständig.

## Python und Node

Die periodischen Python-Dienste besitzen Signalhandler, unterbrechbare Wartezeiten und Backoff. `/health` beschreibt den lebenden Prozess auch nach fehlgeschlagenen Zyklen; `/ready` zeigt die gestartete Schleife und verweigert beim Beenden. Immer zusätzlich Datenalter und letzte erfolgreiche Arbeit prüfen.

DSN-Verbindungen verwenden `POSTGRES_CONNECT_TIMEOUT` (Vorgabe 10 s). Der Optimierer beendet beim Shutdown die laufende Anlagenarbeit begrenzt; keine lange blockierende Sleep-Schleife einführen. `PYTHONUNBUFFERED=1` hält Logs sichtbar. Die drei `runtime.py`-Implementierungen werden durch einen Drift-Test abgeglichen.

`flowc` und Frontend haben eigene Health-Pfade gemäß Tabelle. Config-/Quellcode sind die Referenz für optionale Port-Overrides.

## Upload-Grenzen am Portalweg

Jede Schicht des öffentlichen Wegs muss die fachlich zulässige Anfrage durchlassen. Für den
Bezugsdaten-CSV-Import gilt: `CsvLeser` und Spring erlauben 5 MiB Datei (5 242 880 Bytes), Spring
erlaubt 6 MB Multipart-Anfrage. Der GitOps-Ingress setzt `proxy-body-size: 8m`. Der Frontend-nginx
proxyt `/api/`, setzt im aktuellen Stand jedoch kein `client_max_body_size`; damit gilt dort die
nginx-Vorgabe von 1 MiB. Das ist ein Freigabebefund: vor `uems` → `main` auf mindestens die
6-MB-Anfrage anheben und einen Upload über den echten Ingress- und Proxyweg prüfen. Readiness allein
belegt diese Grenze nicht. Quelle und Abschlussnachweis: [AP-09](agents/root/uems-bezugsgroessen-abschluss.md).

## Metriken

API: `GET /metrics`, intern ohne Token. Frontend-nginx veröffentlicht diesen internen Endpunkt nicht als API-Route. Keine Kundennamen/Adressen als Labels hinzufügen.

| Metrik | Labels | Bedeutung |
|---|---|---|
| `voltpilot_site_last_plan_age_seconds` | `site`, `tenant` | Alter des jüngsten Optimierer-Laufs. **Fehlt, wenn unbekannt.** |
| `voltpilot_site_plan_state` | `site`, `tenant`, `state` | 1 für den aktiven Zustand: `known` \| `older_than_window` \| `never` |
| `voltpilot_site_last_telemetry_age_seconds` | `site`, `tenant` | Alter der jüngsten Mess-ANKUNFT (`received_at`). **Fehlt, wenn nie gemessen.** |
| `voltpilot_site_telemetry_state` | `site`, `tenant`, `state` | 1 für den aktiven Zustand: `known` \| `never` |
| `voltpilot_priced_slots_ahead` | `zone` | Lückenlos bepreiste Viertelstunden ab jetzt (Deckel 96). Der Optimierer braucht 16. |
| `voltpilot_sites` | – | Anzahl Anlagen (Nenner für Quoten) |
| `voltpilot_netzentgelt_modul3_anlagen_ohne_jahr` | – | Anlagen mit Netzentgelt nach Uhrzeit, deren Netzbetreiber-Preisjahr fehlt (ab November auch das Folgejahr) |
| `voltpilot_site_plan_lookback_seconds` | – | Das Nachschaufenster (604800), damit eine Regel es nicht hart kodiert |
| `voltpilot_metrics_collect_age_seconds` | – | Sekunden seit dem letzten ERFOLGREICHEN Sammel-Lauf |
| `voltpilot_metrics_collect_duration_seconds` | – | Dauer des letzten Sammel-Laufs |
| `voltpilot_api_jwks_abruf_fehler_total` | – | Gescheiterte Abrufe der Anmeldeschlüssel bei Keycloak (Zähler; steigt auch, wenn die Ausfalltoleranz die API weiter prüfen lässt) |

**Serverzeit je Route:** `http_server_requests_seconds_{count,sum,max,bucket}` mit `uri` (Routen-Vorlage, etwa `/api/v1/overview`, nie die aufgelöste Adresse), `method`, `status`, `outcome`. Die Buckets stehen fest in `application.yml` (`management.metrics.distribution.slo.http.server.requests`: 50 ms, 100 ms, 250 ms, 500 ms, 1 s, 2,5 s, 5 s, 10 s), gesichert durch `HttpLaufzeitMetrikTest`. Anteil langsamer Aufrufe einer Route: `1 - sum(rate(http_server_requests_seconds_bucket{uri="/api/v1/overview",le="0.5"}[5m])) / sum(rate(http_server_requests_seconds_count{uri="/api/v1/overview"}[5m]))`. So ist ohne Labor sichtbar, welche Route langsam ist (Scout `vp-anlagen-cockpit-perf`, Rang 7).

Unbekanntes Alter ist keine Null; dafür existieren Zustandsmetriken. Ein `never` bei einer neuen Anlage ist anders zu behandeln als `older_than_window` nach früheren Plänen. Aggregation über Instanzen verhindert doppelte Alarme.

```promql
max by (site, tenant) (voltpilot_site_last_plan_age_seconds) > 3600
  or max by (site, tenant) (voltpilot_site_plan_state{state="older_than_window"}) == 1
min by (zone) (voltpilot_priced_slots_ahead) < 16
max(voltpilot_metrics_collect_age_seconds) > 300
```

Diese Ausdrücke sind Ausgangspunkte der vorhandenen Betriebslogik; Alert-Dauer und Empfänger gehören in die tatsächliche Monitoringkonfiguration. Verbraucher-Metriken stehen im [Verbraucherhandbuch](verbrauchssteuerung-betrieb.md).

### UEMS-Arbeitslisten

Die UEMS-Verdichter entnehmen Viertelstunden und Tage unter `FOR UPDATE SKIP LOCKED` und schreiben
das Ergebnis in derselben Transaktion. Ein wachsender Rückstand bedeutet daher „Arbeit wird nicht
abgebaut“, nicht „der HTTP-Prozess ist nicht bereit“
(`services/api/src/main/java/com/voltpilot/api/uems/ViertelstundeVerdichter.java:360-405`,
`services/api/src/main/java/com/voltpilot/api/uems/TagVerdichter.java:350-389`). **Arbeitslistenrückstand darf die Readiness nicht rot schalten**;
sonst würde Kubernetes gerade den Prozess neu starten, der den Rückstand abbauen soll.

Seit AP-14 IP-9 veröffentlicht die API den Rückstand als Metrik: `UemsMetricsCollector` meldet je
Arbeitsliste die Zahl offener Einträge und das Alter des ältesten (`liste` = `viertelstunde` |
`tag` | `periode`, Tabelle unten). Betreiber müssen `messreihe_viertelstunde_arbeit`,
`messreihe_tag_arbeit` und `messreihe_periode_arbeit` also nicht mehr von Hand abfragen.
**Die Schwellen und der Alarm selbst stehen weiter im separaten GitOps-Repository, nicht hier** —
sie kommen mit AP-14 IP-10; bis dahin ist die Metrik vorhanden, aber unbewacht.
Der gebaute Kapazitätswächter ist davon getrennt; Details stehen unter
[UEMS-Speicher-Wächter](agents/root/uems-speicher-waechter.md), die UEMS-Betriebsüberwachung
vollständig unter [UEMS-Betriebsüberwachung](agents/root/uems-betriebsueberwachung.md).

### Broker-Verluste (EMQX)

Der MQTT-Broker verwirft Nachrichten still, wenn ein Abonnent nicht nachkommt: die Warteschlange der Sitzung ist voll
(EMQX-Vorgabe 1 000), jede weitere Nachricht an diese Sitzung fällt weg. Die Box hat ihr PUBACK und sendet nicht
nach; der Dienst, der abonniert, merkt nichts. Im Lasttest (`vp-lasttest`, 05./06.11.2026) waren es bei 500 Boxen
66 322 verworfene Zustellungen an die Status-Abos der api (Steuerstatus, „zuletzt gesehen“ und OTA-Stand veralteten),
bei 2 000 Boxen 434 323, dazu fehlten rund 40 % der v1-Telemetrie hinter dem ingest. Zählen kann das nur der Broker.

| Was | Vertrag |
|---|---|
| Abruf | `GET /api/v5/prometheus/stats` am Broker, **ohne Anmeldung** (EMQX-Vorgabe `prometheus.enable_basic_auth = false`). Auf der VM `:18083` (Loopback, Compose-Netz); aus dem Cluster `https://<Datenebene>:18084` (Serverzertifikat des Brokers) |
| Zähler | `emqx_delivery_dropped_queue_full` (`counter`): an eine volle Sitzungs-Warteschlange verworfene Zustellungen, über alle Sitzungen; `emqx_delivery_dropped` (alle Gründe), `emqx_messages_delivered`, `emqx_connections_count` zum Einordnen |
| Abbild | das `emqx`-Abbild aus `docker-compose.prod.yml` (heute `emqx/emqx:5.8.3`) |
| Beleg | `BrokerVerlustMetrikTest` (services/ingest, Testcontainers gegen dieses Abbild): Pfad ohne Anmeldung, Zählername und -typ, und ein Abonnent mit dauerhafter Sitzung, der 1 500 Nachrichten nicht liest, ergibt 499 verworfene Zustellungen |

Ausgangspunkt der Regel (Scrape-Punkt, Schwelle und Empfänger stehen im GitOps-Repository, ServiceMonitor `emqx`
und Regel `VoltPilotBrokerVerwirftNachrichten`):

```promql
sum by (namespace) (increase(emqx_delivery_dropped_queue_full{job="emqx"}[15m])) > 0
```

Welcher Abonnent verliert, zählt der Broker je Sitzung, aber nicht im Prometheus-Abruf: im EMQX-Dashboard (Clients)
oder per REST nach `POST /api/v5/login`
`GET /api/v5/clients?fields=clientid,mqueue_len,mqueue_max,mqueue_dropped,connected` — wessen `mqueue_len` an
`mqueue_max` steht, verliert. Die beiden anderen stillen Verluststellen des Lasttests haben schon eigene Metriken und
Regeln: Rückstand des Writers (`voltpilot_kafka_consumer_lag`, sein Alter in `…_lag_age_seconds`) und ein ingest, der
annimmt, aber nicht mehr schreibt (`voltpilot_ingest_letzter_schreibzug_age_seconds`).

Ein zweiter stiller Verlust steht im selben Abruf: `emqx_messages_dropped_no_subscribers` zählt Nachrichten, für die es
keine Sitzung gab, auch keine ruhende. Ein Grundrauschen ist normal (etwa ein Auftrag an eine Box, die offline ist); ein
Sprung heißt, dass die Sitzung des ingest weg ist, nach einem Neustart von EMQX oder nach 2 h ohne ingest. Die Box hat die
Werte dann trotzdem als zugestellt gelöscht. Was EMQX für den ingest hält und wie lange: [Ingest](../services/ingest/README.md#wann-eine-nachricht-quittiert-ist).

## Logs

Alle Dienste schreiben auf stdout. `api`, `ingest` und `timescale-writer` können je Ereignis eine JSON-Zeile schreiben; die Felder unten sind der Vertrag für die Log-Verarbeitung im Cluster. Das Format ist in allen drei Diensten dieselbe `logback-spring.xml`.

| Umgebungsvariable | Wert | Wirkung |
|---|---|---|
| `VOLTPILOT_LOGGING_FORMAT` | `text` (**Vorgabe**) | Die Textzeile von Spring Boot, unverändert; Stapelspuren mehrzeilig |
| | `json` | Eine JSON-Zeile je Ereignis |

Jeder andere Wert bleibt bei `text` (auch `JSON` groß geschrieben): ein Tippfehler im Manifest hindert keinen Dienst am Start. `LOGGING_LEVEL_*` gilt in beiden Formaten. Das Umschalten ist eine Zeile je Deployment im GitOps-Repository und kein Teil dieses Repositorys.

| Feld | Inhalt |
|---|---|
| `@timestamp` | Zeitpunkt des Ereignisses in UTC mit Millisekunden, `2026-10-13T20:09:33.732Z` |
| `level` | `TRACE` \| `DEBUG` \| `INFO` \| `WARN` \| `ERROR` |
| `logger` | Name des Loggers |
| `thread` | Name des Fadens |
| `message` | Die Meldung; ein Zeilenumbruch steht als `\n` in der Zeichenkette |
| `stack_trace` | **Nur mit Ausnahme.** Die ganze Stapelspur samt `Caused by` in üblicher Reihenfolge als eine Zeichenkette, höchstens 65 536 Zeichen |
| `request_id` | Vorgangs-Kennung. **Fehlt, wenn die Zeile zu keinem Vorgang gehört** |
| `tenant_id` | Interne Mandanten-Kennung (UUID). **Fehlt, wenn unbekannt** |

Weitere Felder gibt es nicht: nur diese zwei MDC-Schlüssel erreichen die Zeile. Unbekannt ist kein leerer Wert, das Feld fehlt dann. Log-Zeilen nennen interne Kennungen (Mandant, Anlage, Gerät, Konto), keinen Benutzernamen und keine E-Mail-Adresse. `request_id` und `tenant_id` sind Felder zum Filtern, keine Etiketten des Log-Speichers.

| Dienst | Ein Vorgang ist | `request_id` | `tenant_id` |
|---|---|---|---|
| `api` | eine HTTP-Anfrage | `X-Request-ID` des Ingress, sonst erzeugt (32 Hex-Zeichen); steht als `X-Request-ID` in jeder Antwort | der Mandant, unter dem die Datenbank gerade gelesen wird (Token, Mandanten-Wahl des Portal-Admins, Unterstützung) |
| `ingest` | eine MQTT-Nachricht | die Kennung, die die Nachricht beim Eingang erhält (UUID) | das Mandanten-Segment des Topics `ems/{tenant}/…`; fehlt bei `provision/…` |
| `timescale-writer` | ein Kafka-Datensatz | `topic-partition@offset`, etwa `telemetry.raw-0@42`; eine erneute Zustellung trägt dieselbe | das erste Segment des Schlüssels `{tenant_id}:{site_id}` |

- Eine mitgeschickte `X-Request-ID` gilt nur mit höchstens 64 Zeichen aus `A–Z a–z 0–9 . _ -`; alles andere wird ersetzt, nie abgewiesen. Der Frontend-nginx reicht den Kopf in beide Richtungen unverändert durch.
- In der `api` trägt auch Tomcats eigene Zeile zu einer unbehandelten Ausnahme (Status 500 samt Stapelspur) beide Kennungen.
- Läufer und MQTT-Listener der `api` gehören zu keiner Anfrage: ohne `request_id`, aber mit `tenant_id`, solange sie für einen Mandanten arbeiten.
- Zwei Zeilen entstehen erst nach dem Vorgang und tragen die Felder nicht, nennen dieselbe Kennung aber im Text: der Writer nach einem gescheiterten Datensatz (`telemetry.raw-0@42 nicht geschrieben …`, [was dann geschieht](../services/timescale-writer/README.md#wenn-ein-datensatz-nicht-geschrieben-werden-kann)) und der MQTT-Adapter des `ingest` nach einem Wurf des Handlers (`Unhandled exception for GenericMessage [… id=…]`).
- Jede JSON-Zeile beginnt mit `{` und ist für sich vollständig. Ein Sammler, der mehrzeilige Text-Stapelspuren am Zeilenanfang mit Datum zusammensetzt, muss JSON-Zeilen davon ausnehmen, sonst hängt er sie an das vorige Ereignis.

Belege: `LogformatTest` in den drei Diensten (JSON-Felder; Textzeile gleich der eingebauten Vorgabe von Spring Boot), `VorgangsKennungTest`, `TenantContextLogKennungTest`, `KeycloakAdminClientLogTest`, `NachrichtenVorgangTest`, `DatensatzVorgangTest`, `WriterPipeTest`.

## Migrationen und Rollouts

Expand-Contract: Während eines Rollouts kann alter Code bereits das neue Schema sehen. Der rollende Wechsel der api (`maxSurge 1 / maxUnavailable 0`, `replicas: 1`) bedeutet ausdrücklich, dass der neue Pod bereit sein muss, **bevor** der alte geht — für Sekunden laufen zwei. Neue Felder zunächst kompatibel ergänzen, Leser/Schreiber umstellen und erst später entfernen. Flyway-Dateien nicht nachträglich ändern oder umnummerieren.

**Der rollende Wechsel VERLANGT Expand-Contract, er stellt ihn nicht her.** Eine Migration, die eine Spalte umbenennt, eine Spalte oder einen Primärschlüssel fallen lässt, braucht ein Wartungsfenster mit Wiederherstellungspunkt. `MigrationHygieneTest` lehnt eine solche neue Migration ohne den Marker `-- freigabe: fenster` ab; die erste UEMS-Produktfreigabe ist die benannte Ausnahme und hat ihr eigenes [Rollout-Drehbuch](rollout/uems-erste-freigabe.md).

**Die Selbstheilung der Flyway-Strategie hat eine Grenze, und sie zeigt nach unten:** startet ein älterer Build gegen ein neueres Schema, bricht er nicht, sondern repariert — er markiert jede ihm unbekannte angewandte Migration als `type='DELETE'` in `flyway_schema_history` und meldet Bereitschaft. Der neue Build sieht diese Versionen danach als `PENDING`, migriert erneut und **startet nicht mehr**. Deshalb ist der belegte Nullstand (keine Pods, keine alten ReplicaSets, keine offenen DB-Sitzungen der Laufzeitrolle) die Bedingung vor jeder solchen Migration.

**Sync-Wellen ordnen, sie stoppen nicht.** `api` liegt in Welle 0, `timescale-writer`, `ingest` und `frontend` in Welle 1; Argo wartet auf die Gesundheit der aktualisierten Welle 0. Alte Pods der Welle 1 bleiben davon unberührt.

Ein Rollback des Images setzt keine Datenbankmigration zurück — und nach einer nicht-additiven Migration ist er **kein Rückweg**, sondern stellt alten Code auf das neue Schema. Kein zweiter Compose-Optimierer neben dem Cluster. Nach Rollout MQTT-Verbindungen, Auth, Datenfrische und Preisabdeckung prüfen.

Belege: `K8sReadinessConfigTest` in den JVM-Diensten, Python-`test_runtime.py`, `MetricsEndpointSecurityTest`, `FleetMetricsScrapeTest` und Deployment-Selbstchecks.

## Zusätzliche Readiness und Datenhaltungsmetriken

Ingest verwendet `readinessState,eventsTopic`: `events.raw` muss einmal erfolgreich erkannt sein. Fehlt es, legt der Ingest es vorher selbst an (abschaltbar; ein vorhandenes Topic wird nie angepasst; Grund und Einstellung im Ingest-README). Bis dahin bleiben Messwerte mit Ereignis-Fallback möglich, der Box-Ereignisadapter wartet. Ein späterer Broker-Ausfall entfernt die einmal erkannte Bereitschaft nicht. Details: [Ingest](../services/ingest/README.md).

API, Writer und Ingest liefern interne `/metrics`-Endpunkte auf 8090, 8092 bzw. 8091 (gleiche Bauart: Actuator-Endpunkt `prometheus`, umgehängt auf `/metrics`; anonym lesbar, vom Frontend-nginx nie durchgereicht). Die API ergänzt Datenhaltungsmetriken über `DbHealthMetricsCollector` (alle 60 s, `VOLTPILOT_METRICS_DB_ENABLED`, Vorgabe true; die Größe je Hypertable liest der Takt nur alle 15 min neu, `VOLTPILOT_METRICS_DB_SIZE_INTERVAL_MS`, weil `hypertable_size` mit der Zahl der Chunks teuer wird). Der Writer ermittelt Gruppenrückstand über Kafka-AdminClient (`VOLTPILOT_METRICS_KAFKA_LAG_ENABLED`, Vorgabe true).

| Metrikfamilie | Bedeutung |
|---|---|
| `voltpilot_db_total_bytes{table}` | Größe je Hypertable; höchstens 15 min alt |
| `voltpilot_db_table_bytes{class,tenant}` | Täglich gecachter physischer Anteil der AP-07-Speicherklasse je interner Mandantenkennung |
| `voltpilot_db_table_plan_fraction{class,tenant}`, `…_warning` | Anteil am 100-Messstellen-Plan; Warnung `1` ab einschließlich 70 % |
| `voltpilot_db_hypertable_chunks{table}` | Zahl der Abschnitte (Chunks) je Hypertable, je Takt. `telemetry` wächst um 1 je Woche; Regel `VoltPilotTelemetrieAbschnitte` ([Vorschlag für gitops](bewertung/vorschlaege/gitops/README.md)) warnt bei mehr als 2 neuen an einem Tag |
| `voltpilot_db_job_last_run_failed`, `voltpilot_db_job_total_failures` | Status/Fehlerzahl der Timescale-Jobs; `policy_telemetry` wird ausgeblendet |
| `voltpilot_db_job_last_successful_finish_timestamp_seconds{job_id,proc}` | Unix-Sekunden des letzten erfolgreichen Laufendes je Timescale-Job (`job_stats.last_successful_finish`); ein Job ohne Erfolg hat keine Zeile, nie `0`. Alter: `time() - …` (Regeln `DatenbankJobOhneErfolg`, `DatenbankJobErfolgKennzahlFehlt`) |
| `voltpilot_optimizer_cycle_seconds`, `…_sites_planned`, `…_sites_skipped`, `…_age_seconds` | Persistierter Optimierer-Zyklus; ohne Lauf `NaN` |
| `voltpilot_db_metrics_collect_age_seconds`, `…_duration_seconds` | Gesundheit des DB-Sammlers |
| `voltpilot_kafka_consumer_lag{group,topic}` | Committeter Offset bis Log-Ende; unbekannte Gruppe ohne Zeile |
| `voltpilot_kafka_consumer_lag_age_seconds{group,topic}` | So lange wartet der älteste unverarbeitete Datensatz; ohne Rückstand `0`, Alter nicht lesbar `NaN` |
| `voltpilot_kafka_consumer_lag_collect_age_seconds` | Alter der letzten Lag-Abfrage |
| `voltpilot_writer_gescheiterte_versuche_total{strom,klasse}` | Gescheiterte Schreibversuche; `klasse` = `voruebergehend` \| `umgebung` \| `datensatz` \| `unbekannt` |
| `voltpilot_writer_abgelegt_total{strom,ziel}` | Nicht geschriebene Datensätze, abgelegt in `<Thema>.dlt` (`ablage`) oder nur im Log (`log`) |
| `voltpilot_ingest_angenommen_total{strom}`, `…_weitergereicht_total{strom}` | Umschläge, die die Datenannahme aufgenommen bzw. an Redpanda übergeben hat |
| `voltpilot_ingest_verworfen_total{strom,grund}` | Umschläge, die ihr Nutzlast-Topic nicht erreicht haben; `grund` = `ungueltig` \| `identitaet` \| `serialisierung` \| `kundenbereich_beendet` \| `nicht_sendbar` \| `messzeit` (v1) |
| `voltpilot_ingest_letzter_schreibzug_age_seconds{strom}` | Sekunden seit dem letzten von Redpanda bestätigten Schreibzug; ohne Schreibzug `NaN` |
| `voltpilot_writer_verworfen_total{strom,grund}` | Vom Writer nicht geschriebene Eingangsumschläge; geschlossene Eingänge und Gründe, ab Start als `0` vorhanden |
| `voltpilot_writer_verworfene_samples_total{grund}` | Bekannte Sample-Zahl verworfener `measurements`-Umschläge; ab Start als `0` vorhanden |
| `voltpilot_uems_arbeitsliste_offen{liste}`, `…_aeltester_eintrag_age_seconds` | Rückstand der drei UEMS-Arbeitslisten über alle Kundenbereiche; das Alter fehlt, wenn die Liste leer ist |
| `voltpilot_uems_laeufer_letzter_lauf_age_seconds{laeufer}` | Alter des letzten beendeten Laufs je UEMS-Läufer; **fehlt, wenn der Läufer aus ist oder seit dem Prozess-Start nie lief** |
| `voltpilot_uems_laeufer_zustand{laeufer,zustand}`, `…_fehler_total{laeufer}` | 1 für den aktiven Zustand `gelaufen` \| `nie` \| `aus`; Fehlschläge je Läufer, ab Start als `0` vorhanden |
| `voltpilot_uems_kundenbereich_letzter_messwert_age_seconds{tenant}`, `…_messwert_zustand{tenant,zustand}` | Alter des jüngsten Mess-Eingangs je Kundenbereich mit AKTIVER Funktion „Messen“, interne Kennung; Alter fehlt, wenn nie |
| `voltpilot_uems_bestandslaeufer_total{laeufer,ergebnis}` | Kundenbereiche je Ergebnis der drei Start-Läufer (`erledigt` \| `fehler`) |

Ein nie gelaufener Job hat keinen erfundenen Erfolgsstatus. Altersmetriken wachsen bei ausgefallenem Sammler weiter. Für Betriebsalarme Größen summieren, Zyklus-/Lag-Alter überwachen und Label-Duplikate über Instanzen aggregieren. Nachweise: `DbHealthMetricsScrapeTest`, `DbHealthMetricsDbTest`, `KafkaConsumerLagScrapeTest`, `KafkaLagProbeTest`.

Die Regel für Writer-Verwerfungen (Zuwachs > 0 über 15 Minuten → Warnung an `betreiber`) gehört
in das gitops-Repo und ist nicht Teil dieses PRs; Gitops-PR 37 liegt beim Betreiber und wird dort
ergänzt. Die Metriken tragen bewusst keine Mandanten-, Anlagen-, Box- oder sonstigen Kennungen.

Die UEMS-Betriebsmetriken kommen aus demselben Muster (`UemsMetricsCollector`, alle 60 s, `VOLTPILOT_METRICS_UEMS_ENABLED`, Vorgabe true, Lesen über die BYPASSRLS-Admin-Rolle); ein Scrape führt auch hier nie SQL aus. Der Läufer-Stand wird IM PROZESS gehalten: nach einem Neustart meldet ein Läufer, der noch nicht lief, kein Alter `0`, und mehrere Repliken melden jede ihren eigenen Stand — Alarm-Regeln aggregieren über `laeufer`. Der Mess-Eingang je Kundenbereich kommt aus dem verdichteten `messreihe_luecke_stand` (`art = 'box'`), nicht aus dem heißen `device_measurement_sample`. Nachweise: `UemsMetricsScrapeTest`, `UemsMetricsDbTest`, `UemsMetricsEndpointE2eTest`, `UemsMetrikenWiringTest`; Einzelheiten unter [UEMS-Betriebsüberwachung](agents/root/uems-betriebsueberwachung.md).

Der Mandanten-Wächter läuft über die Admin-Datenquelle außerhalb eines
Kundenkontexts und standardmäßig nur einmal täglich
(`VOLTPILOT_METRICS_DB_STORAGE_INTERVAL_MS`), weil seine vier Abfragen die
Speicherklassen vollständig lesen. Scrapes lesen ausschließlich den Cache. Die
Planwerte und die Abgrenzung zum bestehenden 0,5-TB-Flottenalarm stehen unter
[Speicherplanung](performance/speicherplanung.md).
