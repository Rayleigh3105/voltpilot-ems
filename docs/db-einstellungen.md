# Datenbank-Einstellung der Datenebene (TimescaleDB)

Die TimescaleDB der Datenebene lief auf Vorgabewerten (`shared_buffers` 128 MB, `max_wal_size` 1 GB, 8 Prozesse, keine Grenze für Zwischendateien).
Die Maschine hat 20 GB RAM, 4 Kerne und eine 71-GiB-Platte (80 % belegt, Datenbank 41 GB).
Dieses Dokument nennt die Werte, ihre Herleitung, den Nachweis im Labor und den Weg in die Produktion.
Die Werte stehen in `docker-compose.prod.yml` (Block `db-tuning`) und, für die örtlich geänderte Compose-Datei der Datenmaschine, im Overlay `infra/prod/timescale/tuning.override.yml`.
`tools/deploy/verify-migration-deploy.sh` (Abschnitt 7) prüft, dass beide dasselbe sagen.

## Wo die Werte stehen und warum nicht in `command`

Die Werte stehen im `entrypoint` des Dienstes `timescaledb`.
`command` gehört dem Backup-Overlay (`infra/prod/backup/enabled.yml`: `archive_mode`, `archive_command`, `archive_timeout`, siehe [Backup](backup-restore.md)).
Ein zweites `command` in der Hauptdatei würde es ersetzen und die WAL-Archivierung still abschalten.
Der `entrypoint` hängt seine `-c`-Werte hinter die Argumente des `command` und startet danach den Standard-Einstieg des Images.
Im Labor liefen beide zusammen: `archive_mode=on`, ein WAL-Segment archiviert, `failed_count` 0, dazu die neuen Werte.

## Werte und Rechnung

| Einstellung | vorher | jetzt | Herleitung |
|---|---|---|---|
| `shared_buffers` | 128 MB | 4 GB | 20 % des RAM; Rest bleibt dem Seiten-Cache des Betriebssystems |
| `effective_cache_size` | 4 GB | 12 GB | 4 GB Puffer + rund 8 GB Seiten-Cache |
| `work_mem` | 4 MB | 16 MB | rund 60 Verbindungen (Pools von API, Admin, Writer), meist wenige aktiv; je Sortierung, nicht je Verbindung |
| `maintenance_work_mem` | 64 MB | 512 MB | Index- und Vacuum-Läufe auf 17-GB-Tabelle |
| `max_wal_size` | 1 GB | 2 GB | Prüfpunkte lagen alle 5 min bei 15 bis 77 MB; Spitzen der Verdichtung hielten das Fenster bisher zu eng (Log vom 12.11.) |
| `random_page_cost` | 4 | 1.1 | Platte ist ein virtuelles Laufwerk auf Flash/RAID-Speicher; **Annahme, siehe unten** |
| `max_worker_processes` | 8 | 40 | 29 Timescale-Jobs + `timescaledb.max_background_workers` 32 + 4 parallel + 3 Autovacuum; Regel: 32 + 4 + 3 = 39 |
| `timescaledb.max_background_workers` | 16 | 32 | alle 29 Jobs können gleichzeitig fällig sein |
| `max_parallel_workers` | 8 | 4 | an die 4 Kerne gebunden |
| `temp_file_limit` | keine | 5 GB | siehe unten |
| `shm_size` (Container) | 64 MB | 1 GB | Docker-Vorgabe 64 MB trägt keine parallelen Abfragen mit 4-GB-Puffer |
| `log_lock_waits` | aus | an | Sperrketten (Aufräum-Jobs hinter Verdichtung) werden benannt |
| `log_min_duration_statement` | aus | 1 s | langsame Abfragen im Log |
| `log_parameter_max_length` | -1 | 0 | Parameterwerte kommen nie ins Log (Kundendaten) |
| `log_temp_files` | aus | 100 MB | jede große Zwischendatei wird gemeldet |
| `shared_preload_libraries` | `timescaledb` | `timescaledb,pg_stat_statements` | Abfragestatistik |
| Containerlog | unbegrenzt | 5 × 100 MB | schützt die Datenplatte |

Speicherbedarf auf der Maschine (gemessen mit `crew-docker stats` am 16.12.): EMQX 237 MB, Redpanda 841 MB (`--memory=1G`), keycloak-db 197 MB, TimescaleDB 536 MB.
Rechnung für die Datenbank im Höchstfall: 4 GB Puffer + 1 GB `/dev/shm` + 0,5 bis 1,5 GB Wartung + 1 bis 2 GB für Sortierungen = 7 bis 8,5 GB.
Dazu rund 2,5 GB für die drei anderen Container und 1 GB Betriebssystem: rund 12 GB von 20 GB, 8 GB bleiben dem Seiten-Cache.

### `temp_file_limit` als Leitplanke

Der reparierte Job 1014 (Migration `V20261216110000`) braucht im Labor mit 25,5 Mio. Rohzeilen **0 bis 186 MiB** Zwischendateien je Lauf (vorher 93 bis 186 MiB, nachher 0).
Die Grenze liegt mit 5 GB rund 4,8 GB darüber.
Sie wirkt je Sitzung und gilt für alle Abfragen, nicht nur für den Job.
Zwei gleichzeitige Ausreißer brauchen 10 GB von 14 GB freiem Platz; mehr kann die Platte nicht vertragen.
Eine Abfrage, die die Grenze reißt, bricht mit `temporary file size exceeds temp_file_limit` ab; das Log nennt sie (`log_min_duration_statement`, `log_temp_files`).

### Nicht gemessen, offen

- `random_page_cost = 1.1` nimmt Flash-Speicher an. Das Gastsystem meldet nur ein virtuelles Laufwerk (`PERC H730P`, rotierend gemeldet). Ob darunter SSDs liegen, ist von der Datenmaschine aus nicht lesbar; wer es weiß, setzt bei Magnetplatten 2,0 bis 4.
- `shared_buffers` 4 GB ist eine Faustregel, kein Ergebnis eines Lastversuchs mit echtem Portalverkehr.

### Kompression

Nur dort vorschlagen, wo RLS sie zulässt (E7-A bleibt, [Speicherplanung](performance/speicherplanung.md)).
Von den 31 Hypertables tragen alle bis auf `forecast` und `day_ahead_prices` RLS.
`forecast` ist komprimiert (Job 1002, nach 14 Tagen: 2.823 MB → 19 MB); die Chunks 26.11., 03.12. und 10.12. (zusammen 8,5 GB) folgen von selbst.
`day_ahead_prices` hat 5 MB. Es gibt nichts Weiteres vorzuschlagen.

## Nachweis im Labor

Labor: TimescaleDB 2.17.2-pg16 im Container (4 Kerne, 11 GB), Schema aus allen 448 Migrationen, `device_measurement_sample` mit 25,5 Mio. Zeilen über 90 Tage (Produktion: 25,0 Mio.), 4 Boxen, 67 Reihen.
Zwischendateien liegen auf einem 6-GB-RAM-Laufwerk, damit die Laborplatte nicht vollläuft.
Im Labor fehlen die zwei Eindeutigkeits-Indizes des Schreibwegs und der Index `(tenant_id, device_id, point_key, time)` (zusammen 11 GB in Produktion): der Job liest sie nicht.

| Messung | vorher (Vorgabewerte) | nachher (neue Werte) |
|---|---|---|
| Alter 90-Tage-Lauf (Auslöser vom 12.12.) | Abbruch `No space left on device` nach 2 min 33 s bei 6.144 MiB (Produktion: 15 GB) | Abbruch `temporary file size exceeds temp_file_limit` nach 2 min 32 s bei 5.120 MiB, Platte unversehrt |
| Reparierter Job 1014, Lücke ab 15.12., 3 Läufe | 410 s, 411 s, 409 s; Zwischendateien 93, 186, 170 MiB | 400 s (kalt), 209 s, 210 s; Zwischendateien 0, 0, 0 MiB |
| Lesen: 2 Tage Rohdaten einer Reihe (151.000 Zeilen) | 293 bis 440 ms | 436 ms (kalter Cache nach Neustart) |
| `pg_stat_statements`, Log von Sperren und Zwischendateien | nicht vorhanden | `CALL device_measurement_rollup_job` steht oben, 1-GB-Dateien im Log |

Der Gewinn liegt beim Job: halbe Laufzeit, keine Zwischendateien, und eine Obergrenze, die kein einzelner Lauf mehr reißt.
Den Lesezugriff im Portal beschleunigt die Einstellung im Labor nicht messbar; der Cache war nach dem Neustart kalt.

Belege: Crew-Evidenzordner der Aufgabe (`vorher-alt-90d.txt`, `vorher-neuer-job.txt`, `nachher-neuer-job.txt`, `nachher-alter-lauf-mit-grenze.txt`).

## Einspielen (nur auf das Go des Captains)

Das Einspielen startet die Datenbank einmal neu: rund eine Minute ohne Datenbank, die Pods verbinden sich danach neu.
Ein günstiger Zeitpunkt ist ein Werktag zwischen 10 und 16 Uhr kurz nach :06, wenn die Jobs 1021 und 1022 gelaufen sind und Job 1014 nicht gerade rechnet.
**Nie den ganzen Compose-Stapel starten** ([Deploy](deploy.md)): nur `timescaledb`, immer mit `--no-deps`.

Alle Schritte laufen auf der Datenmaschine (Container 20260701, `192.168.178.128`) als Benutzer mit Docker-Rechten, über die Kommandozeile per SSH.

1. Overlay auf die Maschine bringen (von einem Rechner mit Checkout dieses Stands):

```bash
scp infra/prod/timescale/tuning.override.yml root@192.168.178.128:/srv/docker/voltpilot/infra/prod/timescale/tuning.override.yml
```

Das Verzeichnis `infra/prod/timescale` gibt es dort schon (Init-Skripte).

2. Auf der Datenmaschine: Vorher-Stand sichern und Probelauf, der nichts ändert:

```bash
cd /srv/docker/voltpilot
export COMPOSE_FILE=docker-compose.yml:infra/prod/timescale/tuning.override.yml
docker compose config timescaledb | grep -v PASSWORD > /tmp/vp-timescaledb-nachher.yml
grep -c 'shared_buffers=4GB' /tmp/vp-timescaledb-nachher.yml
docker compose up -d --no-deps --dry-run timescaledb
```

Die Zählung muss `1` sein, der Probelauf `timescaledb-1  Recreate`.
Steht dort mehr als `timescaledb`, abbrechen.
Ist `DB_BACKUP=enabled` gesetzt (Sicherung nach [Backup](backup-restore.md)), muss `docker compose config timescaledb` zusätzlich `archive_mode=on` zeigen.

3. Prüfpunkt setzen, damit der Neustart kurz bleibt:

```bash
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -c "CHECKPOINT"
```

4. Neu starten (hier steht die Datenbank rund eine Minute):

```bash
docker compose up -d --no-deps timescaledb
```

5. Prüfen:

```bash
docker exec voltpilot-timescaledb-1 pg_isready -U voltpilot -d voltpilot
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -Atc "select name, setting from pg_settings where name in ('shared_buffers','temp_file_limit','max_worker_processes','max_wal_size','shared_preload_libraries')"
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements"
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -Atc "select count(*) from timescaledb_information.jobs where scheduled"
```

Erwartet: `shared_buffers` 524288, `temp_file_limit` 5242880, `max_worker_processes` 40, `max_wal_size` 2048, beide Bibliotheken vorgeladen.
Danach prüfen, dass Portal-Anmeldung und aktuelle Telemetrie wieder fließen (`docker logs --since 5m voltpilot-timescaledb-1`).

6. In der ersten Woche beobachten: `docker logs voltpilot-timescaledb-1 | grep -E "temporary file|lock wait|duration:"` und

```bash
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -c "select left(query,80), calls, round(total_exec_time) ms from pg_stat_statements order by total_exec_time desc limit 10"
```

### Rückweg

Eine Zeile zurück, gleiche Dauer von rund einer Minute:

```bash
cd /srv/docker/voltpilot
export COMPOSE_FILE=docker-compose.yml
docker compose up -d --no-deps timescaledb
```

Das nimmt das Overlay heraus; die Datenbank startet wieder mit den Vorgabewerten, alle Daten bleiben.
Ein einzelner unpassender Wert (zum Beispiel `random_page_cost`) lässt sich im Overlay ändern und mit Schritt 2 bis 4 erneut einspielen.
`CREATE EXTENSION pg_stat_statements` bleibt stehen und ist ohne Vorladen unwirksam.
