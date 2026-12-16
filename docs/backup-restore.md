# Backup & Restore der VoltPilot-Datenebene

Physisches Backup der TimescaleDB (Basis-Backup + kontinuierliches WAL-Archiv, Point-in-Time-Recovery) plus täglicher Dump der keycloak-db.
Gebaut für die tatsächliche Topologie: die Datenebene läuft als Docker-Compose-Stack auf der Prod-VM (`/srv/docker/voltpilot`, Projekt `voltpilot`), TimescaleDB `timescale/timescaledb:2.17.2-pg16` mit dem Datenvolume `voltpilot_timescale-data`.
Der 5432-Port ist standardmäßig nicht veröffentlicht, deshalb läuft alles über `docker exec` gegen den laufenden Container - die Skripte brauchen auf dem Host weder Postgres-Werkzeuge noch besondere Pfade.

**Der Beweis:** `tools/backup/test-backup-restore.sh` fährt den echten Zyklus (seed -> Backup -> Totalverlust -> Restore -> Daten identisch, inkl. PITR, komprimierter Chunks, Rotation und Alterscheck) in Wegwerf-Containern gegen das Prod-Image.
Ein Backup ohne getesteten Restore gilt in diesem Haus als nicht geliefert.

Bausteine:

| Teil | Datei | Läuft wo |
|---|---|---|
| WAL-Archivierung (kontinuierlich) | `infra/prod/backup/enabled.yml` + `archive-wal.sh`, aktiviert über `DB_BACKUP=enabled` | im timescaledb-Container, vom Server selbst |
| Basis-Backup + keycloak-Dump + Rotation (täglich) | `tools/backup/vp-db-backup.sh` | auf der VM (systemd-Timer) |
| Alterscheck | `tools/backup/vp-db-backup-check.sh` | auf der VM (stündlicher Timer) |
| Wiederherstellung | `tools/backup/vp-db-restore.sh` | auf der VM (oder jeder Maschine mit Docker + den Backup-Dateien) |
| Timer-Units | `tools/backup/systemd/` | VM, systemd |

## Warum physisch (und was aus timescaledb_pre_restore/post_restore wird)

Ein logischer Dump (`pg_dump`) ist bei dieser Datenbank die falsche Werkzeugklasse:

- Bei 0,7-1,8 TB (die 100-Anlagen-Projektion aus dem Skalierungs-Gutachten `vp-scale-readiness-p4` §2.2) ist Dump UND Restore je ein Mehr-Stunden- bis Tage-Fenster.
- Die `forecast`-Hypertable ist seit `V20260809000000` komprimiert. Ein logischer Restore braucht dafür die Sonderprozedur `timescaledb_pre_restore()`/`timescaledb_post_restore()`, und jede Abweichung davon endet in einem kaputten Katalog.

`pg_basebackup` + WAL-Archiv kopiert dagegen die Cluster-**Bytes**: komprimierte Chunks reisen als komprimierte Chunks, Timescale-Kataloge, Hintergrund-Jobs, Rollups, RLS-Policies und Rollen kommen exakt so zurück, wie sie waren.
`timescaledb_pre_restore`/`post_restore` werden auf diesem Weg **nie** aufgerufen - sie gehören ausschließlich zum logischen Weg und wären hier sogar falsch.
Der Test beweist die Kompressionstransparenz ausdrücklich (Prüfsummen über komprimierte Chunks nach dem Restore, Kompressions-Policy-Job lebt weiter).

Zusatznutzen des WAL-Archivs: **Point-in-Time-Recovery**.
Ein "oops, Tabelle geleert um 14:32" ist auf den Stand 14:31 wiederherstellbar, nicht nur auf das letzte nächtliche Backup.

## UEMS-Speicherklassen im Backup

Alle UEMS-Klassen liegen im selben physischen TimescaleDB-Cluster und reisen deshalb gemeinsam
mit Basis-Backup und WAL: Rohwerte `device_measurement_sample` (90 Tage),
`messreihe_viertelstunde`, `messreihe_tag` und `messreihe_periode` (je 3 653 Tage) sowie die
append-only Ereignisse `messreihe_ereignis` ohne Retention
(`services/api/src/main/resources/db/migration/V20260848000000__additional_measurement_pipeline.sql:198-202`,
`services/api/src/main/resources/db/migration/V20260912170000__uems_messreihe_viertelstunde.sql:239-258`,
`services/api/src/main/resources/db/migration/V20260912190000__uems_endgueltigkeit_tageswerte.sql:328-344`,
`services/api/src/main/resources/db/migration/V20260912205000__uems_periodenmengen.sql:171-188`,
`services/api/src/main/resources/db/migration/V20260911260000__uems_messreihe_ereignis.sql:324-373`). Die RLS-geschützten UEMS-Klassen sind
nicht komprimiert; ihre Verdichtungen sind Anwendungs-Jobs mit dauerhaften Arbeitslisten, keine
Continuous Aggregates. Ein physischer Restore stellt Tabellen, Arbeitslisten, Laufzeiger,
Timescale-Retention-Jobs, Policies und Rollen zusammen auf denselben Datenstand zurück
(`services/api/src/main/resources/db/migration/V20260912170000__uems_messreihe_viertelstunde.sql:293-374`,
`services/api/src/main/java/com/voltpilot/api/uems/ViertelstundeLaeufer.java:29-42`).

Der zusammenfassende Betriebsweg steht unter
[Messwert-Strecke, Herkunft und Speicherklassen](agents/root/messwert-strecke-herkunft-speicherklassen.md).

## Aufbewahrung: 7 tägliche + 4 wöchentliche

- **7 tägliche** decken die Klasse "gestern/diese Woche ist etwas kaputtgegangen und wir haben es binnen Tagen gemerkt" mit Tages-Granularität - zusammen mit dem WAL-Archiv sogar minutengenau innerhalb der 7 Tage.
- **4 wöchentliche** (das Sonntags-Backup wird aufgehoben) decken "wir merken es erst nach zwei, drei Wochen" - mit Wochen-Granularität, ohne die Platte mit 28 vollen Kopien zu belegen.
- Das WAL-Archiv wird bei jeder Rotation bis zum Start-Segment des ältesten **behaltenen** Basis-Backups gekürzt (`pg_archivecleanup`). PITR reicht damit lückenlos über die ganzen ~28 Tage zurück; älter als das älteste Basis-Backup kann kein WAL-Replay ansetzen, also wäre längeres Aufheben totes Gewicht.

Platzbedarf grob: 11 Basis-Backups (gzip, bei Zeitreihen typischerweise 3-5x kleiner als die DB; der schon komprimierte `forecast`-Anteil bleibt ~1x) plus ~28 Tage WAL (gzip; wächst mit dem Schreibvolumen, bei 10-s-Telemetrie je Anlage grob einige hundert MB/Tag ab zweistelliger Anlagenzahl).
Faustregel fürs Sizing von `DB_BACKUP_DIR`: **mindestens 4x die aktuelle DB-Größe** (`docker exec <timescaledb> psql -U voltpilot -d voltpilot -Atc "SELECT pg_size_pretty(pg_database_size('voltpilot'))"`), auf einer anderen physischen Platte als das Docker-Datenverzeichnis.

Andere Werte: `vp-db-backup.sh --keep-daily N --keep-weekly M --weekly-dow D` (im Timer-Unit ergänzen).

## Einrichtung auf der VM (einmalig, ~15 min)

**Dienstnamen und Compose-Datei:** Auf der Prod-VM (192.168.178.128) laufen neben dem Compose-Projekt noch stillgelegte Alt-Container. Jeder `up`/`down` in dieser Anleitung nennt deshalb die Dienste, nie das ganze Projekt. Welche Compose-Datei dort gilt (`docker-compose.prod.yml` oder `docker-compose.yml`), ist nicht belegt: `/srv` war lesend nicht erreichbar. Vor dem ersten Befehl prüfen (`ls /srv/docker/voltpilot`, `docker compose ls`) und den Dateinamen in allen Befehlen anpassen.

Alles Folgende macht der Captain auf der Prod-VM; kein Schritt braucht Downtime außer dem einen `up -d --no-deps timescaledb` (kurzer DB-Neustart, Schritt 3).

**1. Backup-Verzeichnis anlegen** (idealerweise eigene Platte/Partition; uid 70 = der Postgres-Benutzer im Alpine-Container):

```bash
sudo install -d -o 70 -g 70 /srv/backup/voltpilot-db /srv/backup/voltpilot-db/base /srv/backup/voltpilot-db/wal /srv/backup/voltpilot-db/keycloak
```

⚠ Ohne diesen Schritt schlägt die WAL-Archivierung nach dem Aktivieren dauerhaft fehl und `pg_wal` wächst, bis die Platte voll ist.
Der Alterscheck (Schritt 5) macht genau das binnen einer Stunde sichtbar - aber richtig ist, die Verzeichnisse **vor** Schritt 3 anzulegen.

**2. `.env` ergänzen** (`/srv/docker/voltpilot/.env`, Vorlage in `.env.prod.example`):

```bash
DB_BACKUP=enabled
DB_BACKUP_DIR=/srv/backup/voltpilot-db
```

**3. timescaledb mit dem Overlay neu erstellen** (aus dem Deploy-Checkout, der `infra/prod/backup/` enthält - vorher `git pull`):

```bash
cd /srv/docker/voltpilot
docker compose -f docker-compose.prod.yml config | grep -A8 'archive_mode'   # Kontrolle: archive_mode=on + /backup-Mount
docker compose -f docker-compose.prod.yml up -d --no-deps timescaledb
```

Nur `timescaledb` wird neu erstellt (geänderte Kommandozeile + neue Mounts); das ist ein DB-Neustart von wenigen Sekunden, die App-Dienste verbinden sich selbst neu.
Danach prüfen, dass die Archivierung wirklich läuft:

```bash
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -c "SELECT * FROM pg_stat_archiver"
ls /srv/backup/voltpilot-db/wal/      # spaetestens nach 5 min (archive_timeout) liegt hier ein *.gz
```

**4. Erstes Basis-Backup ziehen** (danach macht es der Timer):

```bash
/srv/docker/voltpilot/tools/backup/vp-db-backup.sh
```

**5. Timer installieren:**

```bash
sudo cp /srv/docker/voltpilot/tools/backup/systemd/vp-db-backup.{service,timer} /etc/systemd/system/
sudo cp /srv/docker/voltpilot/tools/backup/systemd/vp-db-backup-check.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vp-db-backup.timer vp-db-backup-check.timer
systemctl list-timers 'vp-db-*'
```

Cron-Alternative (falls Timer unerwünscht), in `/etc/cron.d/vp-db-backup`:

```
40 2 * * * root /srv/docker/voltpilot/tools/backup/vp-db-backup.sh >> /var/log/vp-db-backup.log 2>&1
15 * * * * root /srv/docker/voltpilot/tools/backup/vp-db-backup-check.sh >> /var/log/vp-db-backup-check.log 2>&1
```

**Secrets:** keine neuen.
Die Skripte lesen `POSTGRES_USER`/`POSTGRES_DB` aus dem laufenden Container; die Replikations-Verbindung läuft über den Unix-Socket im Container (`local replication ... trust` ist die Standard-pg_hba des Images - kein Passwort, keine pg_hba-Änderung, kein neuer Benutzer).

## Täglicher Betrieb

- **Sehen, dass es läuft:** `systemctl list-timers 'vp-db-*'` und `journalctl -u vp-db-backup.service -n 30`.
- **Der Alterscheck ist der Wächter:** `vp-db-backup-check.sh` (stündlich) wird rot (Unit failed, sichtbar in `systemctl --failed`), wenn das jüngste Basis-Backup älter als 26 h ist, die jüngste WAL-Archivdatei älter als 60 min, oder der Archiver im Fehlerzustand ist. Von Hand: `/srv/docker/voltpilot/tools/backup/vp-db-backup-check.sh` (Exit 0 = gut, jede Zeile sagt was).
- **Platz im Blick behalten:** `du -sh /srv/backup/voltpilot-db/*` - der Backup-Lauf loggt die Belegung bei jedem Lauf mit.
- Ein einzelner fehlgeschlagener Backup-Lauf ist kein Notfall (das WAL-Archiv läuft weiter, PITR bleibt lückenlos); zwei in Folge sind einer.

## Restore-Runbook

Vorab-Fakten, die man im Ernstfall nicht suchen will:

- Compose-Projekt `voltpilot`, Datenvolume `voltpilot_timescale-data`, Deploy-Verzeichnis `/srv/docker/voltpilot`.
- `vp-db-restore.sh` stellt in ein **leeres** Ziel her, niemals über Bestehendes.
- Das Backup-Verzeichnis wird beim Restore **read-only** gemountet - die Wiederherstellung kann die Backups nicht beschädigen.
- Ohne `--target-time` wird bis zum Ende des WAL-Archivs wiederhergestellt (= Verlust höchstens der letzten ~5 min, siehe RPO unten); mit `--target-time` bis zu einem Zeitpunkt (PITR).

**Kein fachliches `restore`-Ereignis behaupten:** Der gebaute Ereignisvertrag und seine Schreiber
kennen derzeit keine Art `restore`; die Datenannahme erzeugt nur ihre drei eigenen Arten und der
Cloud-Schreibweg akzeptiert nur das geschlossene Vokabular
(`services/ingest/src/main/java/com/voltpilot/ingest/Ereignisart.java:3-12`,
`services/api/src/main/java/com/voltpilot/api/uems/EreignisVokabular.java:414-550`). Der Restore ist
heute im Betriebsprotokoll des Skripts und der systemd-Unit zu dokumentieren. Nach dem Start sind
Datenstand, Arbeitslistenrückstand und Lücken/Nachlieferungen zu prüfen; ein vorhandenes
`data_gap` oder `backfill` bleibt ein Messdatenfakt, ist aber kein Ersatz für ein nicht gebautes
`restore`-Ereignis (`services/api/src/main/java/com/voltpilot/api/uems/LueckenMelder.java:35-62`).

### Fall A: TimescaleDB kaputt/verloren, VM lebt

```bash
cd /srv/docker/voltpilot

# 1. Laufende Dienste merken und stoppen (die App-Dienste sollen nicht gegen eine
#    halbe DB schreiben). Bewusst KEIN `down` ohne Dienstnamen: es entfernte auch
#    Container, die zwar im Projekt stehen, aber stillgelegt bleiben sollen.
docker compose -f docker-compose.prod.yml ps --services --status running | tee /tmp/vp-dienste.txt
docker compose -f docker-compose.prod.yml stop $(cat /tmp/vp-dienste.txt)

# 2. Kaputtes Datenvolume beiseite stellen (Beweissicherung; kostet Platz in
#    DB-Groesse - wenn der Platz fehlt, diesen Schritt bewusst auslassen):
docker volume create voltpilot-timescale-broken-$(date +%F)
docker run --rm -v voltpilot_timescale-data:/old:ro -v voltpilot-timescale-broken-$(date +%F):/save \
  alpine sh -c 'cp -a /old/. /save/'

# 3. Datenvolume entfernen und LEER mit den Compose-Labels neu anlegen
#    (up --no-start legt Volumes an, ohne Container zu starten - so gehoert
#    das Volume wieder Compose und `up -d` meckert nicht):
docker volume rm voltpilot_timescale-data
docker compose -f docker-compose.prod.yml up --no-start timescaledb

# 4. Wiederherstellen (juengstes Backup, bis zum Ende des WAL-Archivs):
tools/backup/vp-db-restore.sh --backup /srv/backup/voltpilot-db \
  --dest-volume voltpilot_timescale-data --yes

# 5. Genau die in Schritt 1 gemerkten Dienste starten und pruefen
#    (kein `up -d` ohne Namen: das startete auch stillgelegte Dienste):
docker compose -f docker-compose.prod.yml up -d $(cat /tmp/vp-dienste.txt)
docker compose -f docker-compose.prod.yml ps          # alles healthy?
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -c "SELECT count(*) FROM site"

# 6. SOFORT ein frisches Basis-Backup ziehen - der Cluster laeuft jetzt auf
#    einer NEUEN Zeitleiste, und das neue Backup verankert die neue Kette:
tools/backup/vp-db-backup.sh
```

Danach im Portal stichprobenartig prüfen (Login, eine Anlage, Historie); die Edge-Geräte puffern per Store-and-forward und spielen die Ausfallzeit von selbst nach (Ingest ist idempotent je (device, time)).

### Fall B: "oops" - Datenpanne, Stand von vorhin zurückholen (PITR)

Erst auf ein **Probe-Volume** herstellen und ansehen, dann entscheiden - nie direkt über die Live-DB:

```bash
# Backup-Stand VOR dem Unglueck waehlen (Liste ansehen):
ls /srv/backup/voltpilot-db/base/

tools/backup/vp-db-restore.sh --backup /srv/backup/voltpilot-db \
  --from 20260831T024000Z \
  --target-time '2026-08-31 14:31:00+00' \
  --dest-volume restore-probe --yes

# Ansehen (Wegwerf-Container auf dem Probe-Volume):
docker run -d --name restore-probe -e POSTGRES_PASSWORD=egal \
  -v restore-probe:/var/lib/postgresql/data timescale/timescaledb:2.17.2-pg16
docker exec restore-probe psql -U voltpilot -d voltpilot -c "..."
docker rm -f restore-probe
```

Ist der Stand der richtige, weiter wie Fall A ab Schritt 1 (mit denselben `--from`/`--target-time`-Argumenten in Schritt 4; das Probe-Volume vorher wegräumen: `docker volume rm restore-probe`).
`--target-time` mit Zeitzonen-Offset angeben; der Zeitpunkt muss **nach** dem Ende des gewählten Basis-Backups liegen.

### Fall C: VM komplett verloren

Voraussetzung: `DB_BACKUP_DIR` liegt auf einer Platte, die den VM-Verlust überlebt, oder wird zusätzlich außer Haus kopiert (siehe Grenzen).

1. Neue VM nach `docs/deploy.md` "Erstes Deployment" aufsetzen (git clone, `.env` aus der Passwort-Ablage, MQTT-Zertifikate aus deren Sicherung), aber **noch nichts** starten (kein `up -d`).
2. Backup-Platte/Kopie einhängen (z. B. wieder als `/srv/backup/voltpilot-db`).
3. `docker compose -f docker-compose.prod.yml up --no-start timescaledb`, dann Fall A ab Schritt 4.
4. keycloak-db wiederherstellen (nächster Abschnitt), dann die Datendienste mit Namen starten, die auf der alten VM liefen (`up -d <Dienst> ...`; nie ohne Namen und nie `keycloak`, der läuft im Cluster).

### keycloak-db wiederherstellen

Die keycloak-db ist klein und ohne Timescale; ihr Backup ist ein `pg_dump -Fc` unter `/srv/backup/voltpilot-db/keycloak/<Stempel>.dump`.
Dieser Ablauf steht für sich (keycloak-db verloren oder beschädigt) und ist Schritt 4 von Fall C; ein TimescaleDB-Restore (Fall A/B) braucht ihn nicht.

**Wer in die keycloak-db schreibt:** Keycloak läuft seit dem Cutover am 03.08.2026 im k3s-Cluster (`deploy/keycloak` im Namespace `voltpilot-prod`, zwei Pods) und erreicht die keycloak-db über Port 5433 der Prod-VM.
Der Compose-Dienst `keycloak` auf der Prod-VM (`voltpilot-keycloak-1`, ein alter Keycloak 26.0.5) ist seitdem gestoppt und bleibt es: kein Befehl dieses Ablaufs startet ihn.
Gestartet liefe er als zweiter Keycloak neben dem Cluster auf derselben Datenbank.
Der Cluster-Keycloak muss während des Zurückspielens ruhen: er hält Verbindungen, schreibt weiter und behielte danach den Stand von vor dem Zurückspielen in seinen Caches.
Von Schritt 1 bis Schritt 3 ist deshalb keine Anmeldung und keine Token-Erneuerung möglich.
Auch in Fall C gilt Schritt 1 zuerst: ein Keycloak, der die leere keycloak-db erreicht, legt sonst ein frisches Schema an und importiert den Realm.

**1. Cluster-Keycloak auf null** (Rechner mit `kubectl`-Zugang zum Cluster, Kommandozeile, aus der Ferne):

```bash
kubectl -n voltpilot-prod get deploy/keycloak -o jsonpath='{.spec.replicas}{"\n"}'   # Zahl merken, heute 2
kubectl -n voltpilot-prod scale deploy/keycloak --replicas=0
kubectl -n voltpilot-prod get pods -l app.kubernetes.io/name=keycloak   # wiederholen, bis "No resources found"
```

Argo CD läuft ohne `selfHeal`: die Null bleibt stehen, bis Argo den nächsten gitops-Commit synct, und dann stehen die Pods mitten im Zurückspielen wieder auf.
Bis Schritt 3 deshalb keinen Deploy auslösen und nichts in gitops `main` mergen.

**2. Zurückspielen** (Prod-VM 192.168.178.128, in Fall C die neue VM; Kommandozeile per SSH):

```bash
cd /srv/docker/voltpilot
docker compose -f docker-compose.prod.yml up -d --no-deps keycloak-db   # laeuft auf der Prod-VM schon; legt ihn auf einer neuen VM an
docker exec -i voltpilot-keycloak-db-1 dropdb  -U keycloak --if-exists keycloak
docker exec -i voltpilot-keycloak-db-1 createdb -U keycloak keycloak
docker exec -i voltpilot-keycloak-db-1 pg_restore -U keycloak -d keycloak --no-owner \
  < /srv/backup/voltpilot-db/keycloak/20260831T024000Z.dump
```

`dropdb` bricht mit `database "keycloak" is being accessed by other users` ab, solange noch ein Keycloak verbunden ist.
Dann Schritt 1 prüfen, nicht mit `dropdb --force` darüber hinweg.

**3. Cluster-Keycloak wieder starten** (derselbe Rechner wie in Schritt 1):

```bash
kubectl -n voltpilot-prod scale deploy/keycloak --replicas=2   # die Zahl aus Schritt 1
kubectl -n voltpilot-prod rollout status deploy/keycloak --timeout=5m
```

Danach im Portal anmelden.
Was nach der Sicherung in Keycloak entstand (Benutzer, Passwörter, Sitzungen), fehlt danach; wer sich seitdem angemeldet hat, meldet sich neu an.

TimescaleDB und keycloak-db sind zwei unabhängige Cluster; ein TimescaleDB-Restore fasst die Auth nie an (und umgekehrt).
Nach einem reinen TimescaleDB-PITR können in Keycloak Benutzer existieren, deren Mandant im älteren DB-Stand fehlt - die Admin-Konsole (Benutzer-Seite) zeigt das, Aufräumen von Hand.

## Grenzen (ehrlich)

- **RPO (maximaler Datenverlust) ~5 min:** `archive_timeout=300` erzwingt spätestens alle 5 min ein archiviertes Segment. Verlust betrifft nur die Zeit zwischen letzter Archivierung und Ausfall - und Telemetrie spielen die Edge-Geräte aus ihrem eigenen Puffer nach, sobald der Ingest wieder läuft (48-h-Ring je Gerät); endgültig verloren ist im Normalfall nur, was weder archiviert noch edge-gepuffert war (z. B. die letzten Minuten Fahrplan-/Registry-Schreibvorgänge).
- **Restore-Fenster wächst mit der DB:** Entpacken des Basis-Backups + WAL-Replay laufen mit Platten-/CPU-Geschwindigkeit. Größenordnung: zweistellige GB = Minuten; 1 TB = eher 2-6 h (gzip-Entpacken ist single-threaded ~100-300 MB/s, dazu Replay des Tages-WAL). Bei TB-Skala das Restore-Fenster gegen die Anforderungen halten und ggf. auf häufigere Basis-Backups (kleineres Replay-Fenster) oder einen Standby umsteigen - siehe Ausblick.
- **Backup-Fenster:** `pg_basebackup` läuft online (kein Lock, `--checkpoint=fast`), kostet aber Lese-I/O über die ganze DB. Bei TB-Skala den Timer in ein ruhiges Fenster legen und mit `ionice`/`nice` drosseln, falls nötig.
- **Gleiche Platte = halber Schutz:** liegt `DB_BACKUP_DIR` auf derselben Platte wie `/var/lib/docker`, schützt das Backup gegen Software-/Bedienfehler, nicht gegen Plattenausfall. **Außer-Haus-Kopie ist nicht Teil dieses Inkrements** - empfohlen: `rsync`/restic des Backup-Verzeichnisses auf einen zweiten Host oder S3 (die tar.gz-Basis-Backups + WAL-Dateien sind dafür ideal, weil append-only bis auf die Rotation).
- **Ein Archiv gehört genau einem Cluster:** nie zwei Datenbanken in dasselbe `DB_BACKUP_DIR/wal` archivieren lassen (`archive-wal.sh` verweigert Überschreiben mit abweichendem Inhalt laut - dieser Fehlerfall bedeutet genau das).
- **`monitoring`/Metriken:** der Alterscheck ist ein Kommando + Timer, kein Prometheus-Export. Wenn die §6.3-Monitoring-Lücken (Skalierungs-Gutachten) angegangen werden, gehört `letztes Backup-Alter` als Gauge dazu; bis dahin ist `systemctl --failed` der Alarm.
- **Dev-Stack:** `docker-compose.yml` (dev) bekommt bewusst kein Backup - Wegwerfdaten.

## Ausblick (bewusst nicht in diesem Inkrement)

- Außer-Haus-Kopie (rsync/restic/S3) + Verschlüsselung at rest.
- Streaming-Standby (zweite VM, `primary_conninfo`) sobald das Restore-Fenster bei TB-Skala die Anforderungen reißt - das WAL-Archiv hier ist dafür die halbe Miete.
- Backup-Alter als Prometheus-Gauge (zusammen mit den §6.3-Gauges des Skalierungs-Gutachtens).

## Sicherungsalter als Metrik (AP-20 IP-19)

Gebaut als Vorstufe zum Alarm, der Alarm selbst ist ein gitops-Vorschlag. Bis Export, Regel und
Alarm-Übung in Produktion stehen, gilt oben weiter: `systemctl --failed` ist der Alarm (Lücke L-003,
`in_arbeit`).

- **Export:** `tools/backup/vp-db-backup-metrics.sh` schreibt alle 5 min
  (`systemd/vp-db-backup-metrics.{service,timer}`) die Datei
  `/var/lib/node_exporter/textfile_collector/voltpilot_sicherung.prom` für den Textfile-Collector des
  node-exporters: `voltpilot_sicherung_basis_timestamp_seconds`, `…_wal_timestamp_seconds` und
  `…_export_timestamp_seconds`. Es sind **Zeitpunkte, kein Alter**. Das Alter rechnet die Regel mit
  `time() - x`, also meldet sich auch ein stehender Export. Für „jüngstes Basis-Backup“ und „jüngste
  WAL-Datei“ gelten dieselben Regeln wie beim Alterscheck. Gibt es keines, fehlt die Zeile: unbekannt
  ist keine Null. Der Export liest nur `DB_BACKUP_DIR` und braucht weder Docker noch die Datenbank.
- **Alarm:** `VoltPilotSicherungZuAlt` mit denselben Schwellen wie der Alterscheck (Basis 26 h,
  kritisch ab 50 h; WAL 60 min; dazu „keine Sicherung“ und „Export steht/fehlt“), als Vorschlag mit
  promtool-Test unter [`bewertung/vorschlaege/gitops/`](bewertung/vorschlaege/gitops/README.md).
  Dort stehen auch der Einbau in gitops und die Schritte auf der VM.
- **Beleg:** eine Wiederherstellung zählt nur mit Übung und Artefakt, der Alarm nur mit einer
  ausgelösten Übung (AP-20 BT1, NR8). Ablauf, Vorlagen und Leser:
  [`bewertung/uebungen/`](bewertung/uebungen/README.md). Q15 „WAL-Archiv läuft“ bestätigt der
  Betreiber im Stand-Blatt (`q15_wal_archiv`, Tor G1 M-1b).
- **Prüfen:** `bash tools/backup/test-backup-metrics.sh` (offline, auch in Phase 0 von
  `test-backup-restore.sh`).
