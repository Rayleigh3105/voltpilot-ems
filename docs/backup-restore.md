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
| Alters-Export | `tools/backup/vp-db-backup-metrics.sh` | auf der VM (Timer alle 5 min), liest nur `DB_BACKUP_DIR` |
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

Platzbedarf auf der Prod-VM, Stand 16.12.2026 (nach dem Anhalten von Job 1014):

- Die Datenbank ist 41 GB groß.
  Ein Basis-Backup belegt nach gzip geschätzt 15 bis 20 GB, weil der schon komprimierte `forecast`-Anteil kaum kleiner wird.
- Die Datenbank schreibt rund 10 GB WAL am Tag vor gzip (gemessen).
  Nach gzip sind es geschätzt 2,5 bis 5 GB am Tag.
- 7 tägliche und 4 sonntägliche Basis-Backups mit WAL bis zur ältesten zurück brauchen damit geschätzt 250 bis 400 GB.
- Die Rückspielprobe legt zeitweise eine ausgepackte Kopie der Datenbank dazu, rund 45 GB.
  Zusammen sind das geschätzt 300 bis 445 GB.

**Reserviert werden mindestens 600 GB.**
Sie liegen nicht auf der Platte der VM und nicht auf `local-lvm` des Proxmox-Rechners.
Wächst die Datenbank oder das WAL, die Belegung neu messen: `du -sh /srv/backup/voltpilot-db/*`.

Andere Werte: `vp-db-backup.sh --keep-daily N --keep-weekly M --weekly-dow D` (im Timer-Unit ergänzen).

## Rechte der Sicherung

Die Sicherung enthält alle Kundendaten und den Keycloak-Dump mit den Logins.
Ordner haben 0700, Dateien 0600, Besitzer ist uid 70 (der Postgres-Benutzer im Container).
`vp-db-backup.sh` und `archive-wal.sh` legen so an, und jeder Lauf von `vp-db-backup.sh` zieht vorhandene Ordner und Dateien nach.

Auf der VM zeigt dieser Befehl (als root, nur lesend) alles, was davon abweicht; keine Ausgabe heißt, dass die Rechte stimmen:

```bash
find /srv/backup/voltpilot-db \( -type d ! -perm 700 -o -type f ! -perm 600 \) -exec stat -c '%a %u %n' {} +
```

War ein Dump unter `keycloak/` für andere lesbar, prüfen, wer außer root den Speicher lesen konnte: Konten auf dem Speicher-Server, auf dem Proxmox-Rechner und auf der VM, dazu jeder Rechner, dem `/etc/exports` die Freigabe gibt.
Konnte das jemand, dem die Logins nicht zustehen, gelten die Passwort-Hashes und Client-Secrets aus dem Dump als bekannt: Client-Secrets in Keycloak neu erzeugen und bei den Diensten eintragen, die Realm-Schlüssel rotieren, alle Sitzungen beenden und die Benutzer neue Passwörter setzen lassen.

## Einrichtung auf der VM (einmalig)

**Dienstnamen und Compose-Datei:** Auf der Prod-VM (192.168.178.128) laufen neben dem Compose-Projekt noch stillgelegte Alt-Container.
Jeder `up`/`down` in dieser Anleitung nennt deshalb die Dienste, nie das ganze Projekt.
Auf dieser VM gilt `/srv/docker/voltpilot/docker-compose.yml` (gelesen am 16.12.2026), eine örtlich geänderte Fassung der Produktionsdatei.
Im Repo selbst ist eine Datei dieses Namens dagegen der Dev-Stack.
Die `docker compose`-Befehle dieser Anleitung nennen deshalb keine Datei; `COMPOSE_FILE` legt sie einmal je Shell fest, und zwar aus dem laufenden Container.
Das gilt auch, wenn die Datenmaschine zusätzlich das Overlay `infra/prod/timescale/tuning.override.yml` trägt (siehe [Datenbank-Einstellung](db-einstellungen.md)); ein fest eingetragener Dateiname ließe es weg, der Probelauf zeigte `Recreate`, und Fall A stellte die Datenbank ohne die Einstellungen wieder her.

```bash
cd /srv/docker/voltpilot
export COMPOSE_FILE=$(docker inspect voltpilot-timescaledb-1 --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' | tr ',' ':')
echo "$COMPOSE_FILE"
```

Die Ausgabe muss `/srv/docker/voltpilot/docker-compose.yml` nennen, mit dem Tuning-Overlay dahinter, sobald es angewendet ist.

Die Schritte führt der Betreiber als root aus.
Ausfall gibt es nur beim einen `up -d --no-deps timescaledb` in Schritt 6 (Neustart der Datenbank).

**1. Sicherungsspeicher einhängen.**
Er liegt auf einem anderen Rechner als die VM, in Produktion als Ordner auf dem Proxmox Backup Server, außerhalb seines Datastores.
Vorher prüfen, dass dieser Server nicht auf demselben Proxmox-Rechner läuft wie die VM.

Auf dem Server mit dem Speicher (`<ORDNER>` = neuer, leerer Ordner auf einem Dateisystem mit mindestens 600 GB frei):

```bash
apt-get install -y nfs-kernel-server
install -d -m 0700 <ORDNER>
echo '<ORDNER> 192.168.178.17(rw,sync,no_subtree_check,no_root_squash)' >> /etc/exports
exportfs -ra
```

`no_root_squash` ist nötig, weil die Skripte als root Verzeichnisse anlegen und ihnen den Besitzer uid 70 geben.

Auf dem Proxmox-Rechner der VM (Container 20260701, privilegiert):

```bash
apt-get install -y nfs-common
mkdir -p /mnt/voltpilot-sicherung/voltpilot-db
chattr +i /mnt/voltpilot-sicherung/voltpilot-db /mnt/voltpilot-sicherung
echo '<SERVER>:<ORDNER> /mnt/voltpilot-sicherung nfs hard,nfsvers=4.2,_netdev 0 0' >> /etc/fstab
mount /mnt/voltpilot-sicherung
findmnt /mnt/voltpilot-sicherung
pct set 20260701 -mp0 /mnt/voltpilot-sicherung,mp=/srv/backup
```

Der Einhängepunkt ist schreibgeschützt und enthält nur den leeren Ordner `voltpilot-db`.
Fehlt die Netzfreigabe beim Start der VM, landet so nichts auf der Systemplatte, und die Datenbank startet trotzdem: Docker findet `/srv/backup/voltpilot-db`, nur die Archivierung scheitert.
Ohne den leeren Ordner könnte Docker ihn nicht anlegen, und die Datenbank bliebe stehen.
Wird die Freigabe erst nach dem Start des Containers eingehängt, sieht er sie nicht; dann `pct reboot 20260701`.
`pct set -mp0` braucht sonst keinen Neustart, und Proxmox sichert den Inhalt eines solchen Ordners nicht mit der VM.

**2. Sicherungsdateien kopieren, ohne `git pull`.**
Ein `git pull` brächte neuere Compose-Dateien, die in `.env` Werte verlangen, die dort noch fehlen; dann scheitert jeder `docker compose`-Befehl.
Die VM hat außerdem keine Anmeldung am Git-Server, auch `git fetch` scheitert dort.
Deshalb kommen nur zwei Ordner von einem Rechner mit aktuellem Checkout, dazu eine Zeile.

Auf diesem Rechner, im Checkout:

```bash
git fetch origin main
git archive --format=tar.gz -o vp-sicherung.tar.gz origin/main tools/backup infra/prod/backup
scp vp-sicherung.tar.gz root@192.168.178.128:/tmp/
```

Auf der VM zuerst die Compose-Version lesen:

```bash
docker compose version
```

Nötig ist Compose 5.0.0 oder neuer.
Die VM braucht diese Version schon heute für das Datenebenen-Overlay (`DATA_PLANE=enabled`): Compose 2.32.4 bis 2.40.3 lehnen es mit `services.timescaledb conflicts with imported resource` ab, und mit `DB_BACKUP=enabled` gilt dasselbe für das Sicherungs-Overlay.
Zeigt die VM eine ältere Version, widerspricht das ihrem laufenden Zustand: nicht weitermachen, erst klären.
Das Upgrade ist ein ändernder Schritt und nicht Teil dieser Anleitung.
Bleibt die Version unter 5.0.0: nicht weitermachen.

Dann prüfen, dass die Compose-Datei zum laufenden Container passt (in der Shell, in der `COMPOSE_FILE` oben gesetzt wurde; sonst die zwei Zeilen von dort wiederholen):

```bash
cd /srv/docker/voltpilot
docker compose up -d --no-deps --dry-run timescaledb
```

Das ist ein Probelauf und ändert nichts, auch wenn manche Compose-Versionen ihn nicht als `DRY-RUN` kennzeichnen.
Die Ausgabe muss `timescaledb-1  Running` zeigen.
Steht dort `Recreate`, weicht die Datei schon jetzt vom Container ab: nicht weitermachen.

```bash
tar -xzf /tmp/vp-sicherung.tar.gz
docker compose config timescaledb | grep -v PASSWORD > /tmp/vp-timescaledb-vorher.yml
cp -p docker-compose.yml docker-compose.yml.vor-sicherung
sed -i '\#path: ./infra/prod/dataplane/#a\  - path: ./infra/prod/backup/${DB_BACKUP:-disabled}.yml' docker-compose.yml
grep -n -A8 '^include:' docker-compose.yml
```

Die `sed`-Zeile nur ausführen, wenn die Datei noch keine Zeile mit `infra/prod/backup/` hat.
Auf dieser VM laufen weder `git pull` noch `git stash`: beides setzte `docker-compose.yml` auf den eingecheckten Stand zurück, und das ist der Dev-Stack.
Neue Stände kommen nur über das Archiv aus diesem Schritt.

**3. Verzeichnisse anlegen** (uid 70 = der Postgres-Benutzer im Alpine-Container):

```bash
install -d -m 0700 -o 70 -g 70 /srv/backup/voltpilot-db /srv/backup/voltpilot-db/base /srv/backup/voltpilot-db/wal /srv/backup/voltpilot-db/keycloak
findmnt -T /srv/backup/voltpilot-db
```

`findmnt` muss die Netzfreigabe zeigen (`nfs4`), nicht die Platte der VM.

⚠ Fehlen die Verzeichnisse beim Aktivieren, schlägt die WAL-Archivierung dauerhaft fehl und `pg_wal` wächst, bis die Platte der VM voll ist.

**4. `.env` ergänzen** (Vorlage in `.env.prod.example`):

```bash
install -m 600 .env /root/voltpilot-env.vor-sicherung
sed -i -E '/^DB_BACKUP(_DIR)?=/d' .env
printf '\nDB_BACKUP=enabled\nDB_BACKUP_DIR=/srv/backup/voltpilot-db\n' >> .env
```

**5. Aufgelösten Dienst prüfen:**

```bash
docker compose config timescaledb | grep -v PASSWORD | diff /tmp/vp-timescaledb-vorher.yml -
```

Neu dürfen nur `command` mit `archive_mode=on`, `archive_command` und `archive_timeout=300` sowie zwei Mounts sein (`/backup` und `vp-archive-wal.sh`).
Jede andere Zeile heißt: nicht weitermachen.

**6. Nur timescaledb neu erstellen**, an einem Werktag zwischen 10 und 16 Uhr kurz nach Minute :06 (der Planer lief dann gerade):

```bash
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -c CHECKPOINT
docker compose up -d --no-deps timescaledb
docker compose ps timescaledb
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -c "SELECT archived_count, failed_count, last_archived_wal, last_archived_time FROM pg_stat_archiver"
ls /srv/backup/voltpilot-db/wal/
```

Der Neustart dauert unter einer Minute; die App-Dienste verbinden sich selbst neu.
Spätestens nach 5 Minuten (`archive_timeout`) liegt in `wal/` eine `*.gz`, und `failed_count` bleibt 0.

**7. Erstes Basis-Backup ziehen** (danach macht es der Timer), Dauer notieren:

```bash
time /srv/docker/voltpilot/tools/backup/vp-db-backup.sh
```

**8. Timer installieren**, samt Export des Sicherungsalters und seinem Textfile-Verzeichnis:

```bash
install -d -m 0755 /var/lib/node_exporter/textfile_collector
cp /srv/docker/voltpilot/tools/backup/systemd/vp-db-backup*.service /srv/docker/voltpilot/tools/backup/systemd/vp-db-backup*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now vp-db-backup.timer vp-db-backup-check.timer vp-db-backup-metrics.timer
systemctl start vp-db-backup-metrics.service
systemctl list-timers 'vp-db-*'
cat /var/lib/node_exporter/textfile_collector/voltpilot_sicherung.prom
/srv/docker/voltpilot/tools/backup/vp-db-backup-check.sh
```

Ist alles grün, die Zwischenkopien löschen; die Kopie der `.env` enthält alle Produktionsgeheimnisse:

```bash
rm /root/voltpilot-env.vor-sicherung /srv/docker/voltpilot/docker-compose.yml.vor-sicherung /tmp/vp-timescaledb-vorher.yml /tmp/vp-sicherung.tar.gz
```

Die Basissicherung läuft um 22:40 Uhr deutscher Zeit (`Europe/Berlin` steht im Timer, die VM läuft in UTC).

Cron-Alternative (falls Timer unerwünscht), in `/etc/cron.d/vp-db-backup`, in der Uhr der VM (UTC; 21:40 ist 22:40 Uhr im Winter und 23:40 im Sommer):

```
40 21 * * * root /srv/docker/voltpilot/tools/backup/vp-db-backup.sh >> /var/log/vp-db-backup.log 2>&1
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
- Compose-Datei in jeder neuen Shell zuerst festlegen: auf der heutigen VM wie am Anfang der Einrichtung aus dem laufenden Container, auf einer neu aus dem Repo aufgesetzten VM stattdessen wie in Fall C.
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
#    timescaledb kommt immer auf die Liste: haengt sie in einer Neustart-Schleife,
#    zaehlt `--status running` sie nur in manchen Augenblicken mit, und Schritt 3
#    braucht sie gestoppt.
{ echo timescaledb; docker compose ps --services --status running; } | sort -u | tee /tmp/vp-dienste.txt
docker compose stop $(cat /tmp/vp-dienste.txt)

# 2. Kaputtes Datenvolume beiseite stellen (Beweissicherung; kostet Platz in
#    DB-Groesse - wenn der Platz fehlt, diesen Schritt bewusst auslassen):
docker volume create voltpilot-timescale-broken-$(date +%F)
docker run --rm -v voltpilot_timescale-data:/old:ro -v voltpilot-timescale-broken-$(date +%F):/save \
  alpine sh -c 'cp -a /old/. /save/'

# 3. timescaledb-Container entfernen, Datenvolume loeschen und LEER mit den
#    Compose-Labels neu anlegen. Docker loescht kein Volume, das ein Container
#    einbindet, auch kein gestoppter. `up --no-start` legt Volume und Container
#    an, ohne sie zu starten - so gehoert das Volume wieder Compose und `up -d`
#    meckert nicht. Bis dahin in dieser Shell bleiben: der Container, aus dem
#    `COMPOSE_FILE` gelesen wird, fehlt zwischen `rm` und `up`.
#    Meldet `volume rm` "volume is in use", bindet noch ein anderer Container
#    das Volume ein (`docker ps -a --filter volume=voltpilot_timescale-data`):
#    nicht weitermachen.
docker compose rm -f timescaledb
docker volume rm voltpilot_timescale-data
docker compose up --no-start timescaledb

# 4. Wiederherstellen (juengstes Backup, bis zum Ende des WAL-Archivs):
tools/backup/vp-db-restore.sh --backup /srv/backup/voltpilot-db \
  --dest-volume voltpilot_timescale-data --yes

# 5. Genau die in Schritt 1 gemerkten Dienste starten und pruefen
#    (kein `up -d` ohne Namen: das startete auch stillgelegte Dienste):
docker compose up -d $(cat /tmp/vp-dienste.txt)
docker compose ps          # alles healthy?
docker exec voltpilot-timescaledb-1 psql -U voltpilot -d voltpilot -c "SELECT count(*) FROM site"

# 6. SOFORT ein frisches Basis-Backup ziehen - der Cluster laeuft jetzt auf
#    einer NEUEN Zeitleiste, und das neue Backup verankert die neue Kette:
tools/backup/vp-db-backup.sh
```

Danach im Portal stichprobenartig prüfen (Login, eine Anlage, Historie); die Edge-Geräte puffern per Store-and-forward und spielen die Ausfallzeit von selbst nach (Ingest ist idempotent je (device, time)).

### Fall B: "oops" - Datenpanne, Stand von vorhin zurückholen (PITR), auch die Rückspielprobe

Erst in einen **leeren Probe-Ordner auf dem Sicherungsspeicher** herstellen und ansehen, dann entscheiden - nie direkt über die Live-DB.
Die Platte der VM reicht für eine zweite Kopie der Datenbank nicht.

```bash
# Backup-Stand VOR dem Unglueck waehlen (Liste ansehen):
ls /srv/backup/voltpilot-db/base/

time /srv/docker/voltpilot/tools/backup/vp-db-restore.sh --backup /srv/backup/voltpilot-db \
  --from 20260831T024000Z \
  --target-time '2026-08-31 14:31:00+00' \
  --dest-dir /srv/backup/rueckspielprobe --timeout 7200 --yes

# Ansehen: Wegwerf-Container ohne Netz und ohne Hintergrund-Jobs (sonst
# veraendern Retention und Verdichtung die Kopie):
docker run -d --name vp-probe --network none -v /srv/backup/rueckspielprobe:/var/lib/postgresql/data \
  timescale/timescaledb:2.17.2-pg16 postgres -c timescaledb.max_background_workers=0
docker exec vp-probe psql -U voltpilot -d voltpilot -c "..."

# Aufraeumen:
docker rm -f vp-probe
rm -rf /srv/backup/rueckspielprobe
```

Zum Vergleich dieselben Abfragen auf der Kopie und auf der laufenden Datenbank stellen: den Flyway-Stand
(`SELECT version, checksum, installed_on FROM flyway_schema_history ORDER BY installed_rank`) und Zeilenzahlen
großer Tabellen für ein abgeschlossenes Fenster vor dem Zielzeitpunkt, über `received_at`, damit nachgelieferte
Messwerte die Zahlen nicht verschieben.
Die Übung trägt die Crew nach [`bewertung/uebungen/`](bewertung/uebungen/README.md) ein.

Ist der Stand der richtige, weiter wie Fall A ab Schritt 1 (mit denselben `--from`/`--target-time`-Argumenten in Schritt 4; vorher die Probe wie oben aufräumen).
`--target-time` mit Zeitzonen-Offset angeben; der Zeitpunkt muss **nach** dem Ende des gewählten Basis-Backups liegen.

### Fall C: VM komplett verloren

Voraussetzung: `DB_BACKUP_DIR` liegt auf einer Platte, die den VM-Verlust überlebt, oder wird zusätzlich außer Haus kopiert (siehe Grenzen).

1. Neue VM nach `docs/deploy.md` "Erstes Deployment" aufsetzen (git clone, `.env` aus der Passwort-Ablage, MQTT-Zertifikate aus deren Sicherung), aber **noch nichts** starten (kein `up -d`).
2. Backup-Platte/Kopie einhängen (z. B. wieder als `/srv/backup/voltpilot-db`). Gehört eine Kopie nicht uid 70, zuerst `chown -R 70:70 /srv/backup/voltpilot-db`; sonst verweigert `vp-db-restore.sh` den Lauf.
3. `docker compose version` prüfen (mindestens 5.0.0, siehe Einrichtung). In derselben Shell `export COMPOSE_FILE=docker-compose.prod.yml` (eine neu aus dem Repo aufgesetzte VM hat die Produktionsdatei unter diesem Namen; sie gilt für alle weiteren Befehle, auch aus Fall A und dem nächsten Abschnitt), `docker compose up --no-start timescaledb`, dann Fall A ab Schritt 4.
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
docker compose up -d --no-deps keycloak-db   # laeuft auf der Prod-VM schon; legt ihn auf einer neuen VM an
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
- **Netzfreigabe als Sicherungsspeicher:** ist der Speicher-Server nicht erreichbar, steht die Archivierung (`hard`-Mount: der Schreiber wartet), die Datenbank läuft weiter und `pg_wal` wächst auf der Platte der VM. Bei rund 10 GB WAL am Tag und wenigen GB Luft bleibt etwa ein Tag, um zu handeln. Alterscheck und Alters-Export hängen dann selbst an der Freigabe. systemd bricht sie nach 5 bzw. 2 min ab (`TimeoutStartSec`), und die Unit steht in `systemctl --failed`.
- **Gleiche Platte = halber Schutz:** liegt `DB_BACKUP_DIR` auf derselben Platte wie `/var/lib/docker`, schützt das Backup gegen Software-/Bedienfehler, nicht gegen Plattenausfall. **Außer-Haus-Kopie ist nicht Teil dieses Inkrements** - empfohlen: `rsync`/restic des Backup-Verzeichnisses auf einen zweiten Host oder S3 (die tar.gz-Basis-Backups + WAL-Dateien sind dafür ideal, weil append-only bis auf die Rotation).
- **Ein Archiv gehört genau einem Cluster:** nie zwei Datenbanken in dasselbe `DB_BACKUP_DIR/wal` archivieren lassen (`archive-wal.sh` verweigert Überschreiben mit abweichendem Inhalt laut - dieser Fehlerfall bedeutet genau das).
- **Alarm:** bis Regel und Alarm-Übung in Produktion stehen, ist `systemctl --failed` der Alarm; der Export für die Regel steht [unten](#sicherungsalter-als-metrik-ap-20-ip-19).
- **Dev-Stack:** `docker-compose.yml` (dev) bekommt bewusst kein Backup - Wegwerfdaten.

## Ausblick (bewusst nicht in diesem Inkrement)

- Außer-Haus-Kopie (rsync/restic/S3) + Verschlüsselung at rest.
- Streaming-Standby (zweite VM, `primary_conninfo`) sobald das Restore-Fenster bei TB-Skala die Anforderungen reißt - das WAL-Archiv hier ist dafür die halbe Miete.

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
