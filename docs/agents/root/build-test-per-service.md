# Build & test per service

Ausgelagert aus `AGENTS.md` am 05.09.2026 (Abschnitt Nr. 43).


```bash
# JVM (Maven wrapper committed; distributionUrl points at Maven Central)
(cd services/api && ./mvnw test)
(cd services/ingest && ./mvnw test)
(cd services/timescale-writer && ./mvnw test)

# Python
(cd services/optimization && python3 -m venv .venv && . .venv/bin/activate && pip install -e '.[dev,solver]' -e ../forecast && pytest)  # 'solver' pulls the HiGHS wheel (behavioral MILP tests skip without it); ../forecast is the sibling path dep for the persistence fallback
(cd services/forecast && python3 -m venv .venv && . .venv/bin/activate && pip install -e '.[dev]' && pytest)
(cd services/marketing-adapter && python3 -m venv .venv && . .venv/bin/activate && pip install -e '.[dev]' && pytest)
(cd services/market-data && python3 -m venv .venv && . .venv/bin/activate && pip install -e '.[dev]' && pytest)  # add ',db' for the psycopg TimescaleDB writer; tests run fixture-only, no live ENTSO-E

# Frontend (also runs tsc type-check)
(cd frontend/portal && npm install && npm run build)

# Edge simulator (SunSpec Modbus TCP source; sanity syntax check)
(cd edge/sim && npm install && node -e "require('./sunspec-sim.js')" & sleep 2; kill %1)

# Edge-App (customer-side edge; see its AGENTS.md section)
(cd edge-app/core && go test ./...)                          # Go laut go.mod; incl. in-process mTLS integration test
(cd edge-app/nodered/vp-palette && npm install && npm test)  # vp-palette node tests
edge-app/test/e2e-compose.sh                                 # isolated compose e2e (Docker; own project/ports)
edge-app/test/e2e-ocpp.sh                                    # OCPP-Lastmanagement-/Daten-/Command-Rig (L1-L12; Docker-FREI, nur Go + curl)
```

Health endpoints on the JVM services are mapped to root: `GET /health` (Spring Boot Actuator).

**⚠ Writer: jede `@SpringBootTest`-Klasse mit eigenen Containern stoppt in `@AfterAll` ihre Zuhörer** (`KafkaListenerEndpointRegistry.stop()`, Vorbild `WriterPipeTest`). Spring cacht den Testkontext, Testcontainers stoppt die Container nach der Klasse - die `@KafkaListener` des alten Kontexts (Gruppe `timescale-writer`) verbinden sich danach mit dem Broker der NÄCHSTEN Klasse, gewinnen dort die Partition (kleinere Member-Id) und schreiben in ihre gestoppte Datenbank; die Folgeklasse wartet vergeblich (`WriterPipeTest` nach `EventsRawConsumerTest`: 4 bis 17 Fehlschläge nach je 45 s). Dieselbe Falle wie der `@Scheduled`-Job in [Kubernetes-Readiness](kubernetes-readiness-der-betriebsvertrag.md).

**api: geteilte Container statt eines eigenen je Testklasse.**
Datenbank-Testklassen in `services/api` nehmen `new TestDatenbank()` statt `new PostgreSQLContainer`, Keycloak-Klassen `new TestKeycloak()`; die Wächter in `TestDatenbankTest` und `TestKeycloakTest` lassen nichts anderes durch.
Jede Klasse bekommt in einem je JVM geteilten Container eine frische Datenbank und frische Rollen bzw. einen frisch importierten Realm; weitere eigene Datenbanken über `POSTGRES.weitereDatenbank(name)`, nie über ein eigenes `CREATE DATABASE`.
Ein voller Lauf nur mit `classpath:db/migration` über `POSTGRES.migriere(...)` kommt aus einer Vorlage; die Dev-Saat `db/dev` und Läufe mit `target` nie, weil ihre Zeilen an `now()` hängen.
Schreibt eine neue Migration `now()` in eine Zeile, schlägt `vorlageIstDieselbeDatenbankWieEinVollerLauf` an: dann prüfen, ob ein Test vom Alter des Werts abhängt, bevor er in `ZEITPUNKT_DER_MIGRATION` darf.
Der TimescaleDB-Scheduler jeder Datenbank der Testdatenbank ruht, bis die Klasse `POSTGRES.starteHintergrundJobs()` ruft oder die API (Spring-Kontext) migriert: ein reiner Flyway-Lauf hat die Pause der API nicht, und mit laufendem Scheduler verklemmte sich `device_measurement_rollup_job` aus `V20260848000000` mit `V20260849000000` und `V20260850000000` (40P01, `einReinerFlywayLaufVerklemmtSichNichtMitDemRollupJob`).
Wer Jobs unter dem echten Scheduler braucht, startet ihn erst nach dem letzten reinen Flyway-Lauf der Klasse; Job-Wirkungen sonst mit `CALL run_job(...)`.
Migriert die API selbst (Spring-Kontext) eine frische Testdatenbank, ruht ihr Scheduler bis zum Ende des Flyway-Laufs (`ErsteMigrationOhneHintergrundJobs`); der Start des Kontexts wartet danach, bis jeder fällige Job aus den Migrationen einmal gelaufen ist, und der erste Test beginnt wie zuvor nach diesen Läufen.
Jeder Start eines Spring-Kontexts startet den Scheduler nach Flyway wieder: wer vorher und nachher vergleicht, hält ihn nach dem Start des Kontexts mit `POSTGRES.haltHintergrundJobsAn()` an; das gilt auch für Jobs, die eine spätere Migration anlegt oder wieder einschaltet (`alter_job … scheduled => false` nicht).
Schreibt ein neuer Job auch auf einer leeren Datenbank einen eigenen Stand fort, schlägt `einLaufDerHintergrundJobsAendertDenAbdruckNicht` an: seine Tabelle gehört dann in `STAND_DER_HINTERGRUND_JOBS` und in `Bestandsschutz.HINTERGRUND_ZWISCHENSPEICHER`.
Ein Test über die Wirkung EINER Migration migriert bis zu ihr (`target(VERSION)`), nicht bis zum neuesten Stand: was spätere Migrationen umbauen, ist nicht ihre Zusage.
Führt er dabei heutige Abfragen aus (etwa EXPLAIN), migriert er stattdessen alles außer ihr und lässt sie danach spät ankommen (Dateikopie ohne sie unter `filesystem:`, dann der volle Lauf): heutiger Code nennt Tabellen späterer Migrationen, und die Pläne unterscheiden sich nur durch diese eine (`MesswertLeseindexMigrationTest`).
Je Testlauf gibt es EINEN Startversuch je geteiltem Container (`EinmalStart`; je `withCommand`-Befehl bei der Datenbank): scheitert er, scheitern alle späteren Container-Klassen sofort mit Zeitpunkt und Ursache des einen Versuchs - Nachtlauf #715 riss sonst mit wiederholten 5-Minuten-Wartezeiten die Job-Zeitgrenze, und der Abbruch ließ den CI-Fehlerbericht aus.
Lokal heißt das: nach einem Docker-Schluckauf den Lauf neu starten, mitten im Lauf erholt sich nichts.

Dependency resolution uses **Maven Central** (matching the committed wrapper `distributionUrl`). On a clean machine `./mvnw test` just works. If your `~/.m2/settings.xml` pins a corporate mirror (`<mirrorOf>*</mirrorOf>`) that a sandbox/CI can't reach, build with a Central-only settings override: `./mvnw -s .mvn-central-settings.xml test` (that helper file is git-ignored, create it locally with a single `central-direct` mirror at `https://repo.maven.apache.org/maven2`).

The edge flows are exercised end-to-end against the simulator (not a unit test): bring up `emqx` + the `edge` profile, subscribe to `.../telemetry`, publish a retained `.../schedule`, and watch `edge-sim` log the slot setpoint writes. See `edge/node-red/README.md`. Telemetry conformance to `docs/contracts/mqtt-telemetry.schema.json` was validated with ajv (2020-12).

