# Broker-Anmeldung ausrollen

Der MQTT-Broker der Datenebene lässt heute jeden Dienst ohne Anmeldung zu.
Der neue Stand verlangt ein Konto je Dienst und öffnet die Broker-Verwaltung im LAN nur noch per HTTPS.
Dieses Blatt ist die eine Reihenfolge für beide Repositories, `voltpilot-ems` und `gitops`.
Was die Konten dürfen und warum, steht in [MQTT-Sicherheit](security-mqtt.md#konten-der-dienste).

**Ausgerollt wird nur auf das Go des Betreibers, Schritt für Schritt.**
Ein Merge der Vorbereitung rollt nichts davon aus.

## Warum diese Reihenfolge

| Regel | Was sonst passiert |
|---|---|
| Passwörter zuerst auf die Datenebene | `docker compose` bricht ab, der Dienst `emqx-accounts` legt kein Konto an |
| Cluster-Dienste bekommen ihr Konto **vor** dem neuen Broker | Der neue Broker weist sie ab, die Telemetrie reißt ab |
| Das Secret steht **vor** der Verdrahtung im Cluster | Der neue Pod bleibt in `CreateContainerConfigError`; ingest hat dann keinen alten Pod mehr |
| HTTPS im Cluster **direkt nach** dem neuen Broker | Vorher gibt es 18084 nicht, danach 18083 im LAN nicht mehr |

Der heutige Broker nimmt jede Anmeldung an und prüft kein Passwort.
Deshalb dürfen die Cluster-Dienste ihr Konto schon vorher mitschicken.

### Das Nachladen der ACL bleibt in der api an

Die api lädt nach jeder Änderung an `acl.conf` den Broker selbst nach, im Cluster künftig über `https://emqx:18084`.
`VOLTPILOT_BROKER_AUTHZ_RELOAD_ENABLED=false` wäre kürzer, sperrt aber drei Vorgänge für immer: „Vom Kunden lösen“, den Boxtausch und das Löschen eines Kundenbereichs.
Alle drei warten auf die Bestätigung des Brokers, dass das alte Zertifikat gesperrt ist.
Der Dienst `emqx-accounts` lädt die Datei zwar auch nach, meldet der api aber nichts zurück.

## Wer was bekommt

| Schlüssel | `.env` der Datenebene | Secret `voltpilot-mqtt` im Cluster |
|---|---|---|
| `MQTT_API_PASSWORD` | Konto `vp-api` | api |
| `MQTT_INGEST_PASSWORD` | Konto `vp-ingest` | ingest |
| `MQTT_OPTIMIZER_PASSWORD` | Konto `vp-optimizer` | optimization, simulation |
| `EMQX_RELOAD_PASSWORD` | Dashboard-Konto `vp_reload` | api (ACL nachladen) |
| `ca.crt` | `infra/mqtt/certs/device-ca.crt` | Prometheus (Serverzertifikat prüfen) |

[`tools/deploy/broker-zugangsdaten.sh`](../tools/deploy/broker-zugangsdaten.sh) erzeugt, prüft und überträgt diese Werte.
Es zeigt nie ein Passwort an und schreibt keines in eine Befehlszeile.

## Rechner

- **Betriebsrechner:** der Rechner des Betreibers mit Checkouts beider Repositories, SSH-Zugang zur Datenebene, `kubectl` auf den Prod-Cluster, `sops` und `openssl`. Alle Schritte laufen dort auf der Kommandozeile, aus der Ferne.
- **Datenebene:** die VM mit EMQX, Redpanda und den Datenbanken (`192.168.178.128`, Ordner `/srv/docker/voltpilot`). Kommandozeile per SSH als `root`.

Jeder Schritt nennt seinen Rechner.
Die Befehle auf dem Betriebsrechner nutzen diese eine Variable, einmal je Terminal setzen:

```bash
export DATENEBENE=root@192.168.178.128
```

## 0. Voraussetzung: neues api-Abbild

Das api-Abbild im Cluster muss `VOLTPILOT_BROKER_AUTHZ_RELOAD_CA_FILE` und `VOLTPILOT_BROKER_AUTHZ_RELOAD_SERVER_NAME` kennen.
Beides kommt mit demselben Commit wie dieses Blatt.
Auslösen in der Oberfläche von Forgejo, Repository `voltpilot-ems`, Actions, „Build & Deploy (fast)“.
Der Stand danach, auf dem Betriebsrechner:

```bash
kubectl -n voltpilot-prod get deploy api -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
```

## 1. Passwörter in die `.env` der Datenebene

Betriebsrechner, Checkout von `voltpilot-ems` auf `main`:

```bash
tools/deploy/broker-zugangsdaten.sh ergaenzen --ssh "$DATENEBENE"
tools/deploy/broker-zugangsdaten.sh pruefen --ssh "$DATENEBENE" --servername mqtt.voltpilot.de
```

`ergaenzen` schreibt nur die Passwörter, die fehlen, und lässt alles andere stehen.
`pruefen` liest nur und muss mit „Alles bereit.“ enden.
Es meldet auch, wenn der Broker `EMQX_DASHBOARD_PASSWORD` aus der `.env` nicht mehr annimmt, weil das Passwort später im Dashboard geändert wurde.
Dann zuerst beide angleichen: mit einem anderen Passwort legt `emqx-accounts` kein einziges Konto an.

Am Betrieb ändert dieser Schritt nichts.

## 2. Secret `voltpilot-mqtt` in den Cluster

Betriebsrechner, Checkout von `gitops` auf einem neuen Zweig; `EMS` zeigt auf den Checkout von `voltpilot-ems`:

```bash
export EMS=../voltpilot-ems
export DATEI=apps/voltpilot/secrets/prod/voltpilot-mqtt.sops.yaml
set -o pipefail
"$EMS/tools/deploy/broker-zugangsdaten.sh" secret --ssh "$DATENEBENE" | sops --encrypt --input-type yaml --output-type yaml --filename-override "$DATEI" /dev/stdin > "$DATEI"
grep -c 'ENC\[AES256_GCM' "$DATEI"
```

Die Zählung muss `6` sein: fünf Werte und die Prüfsumme von sops.
Die Werte laufen nur durch die Pipe, im Klartext liegt nichts auf der Platte.

Dann in `apps/voltpilot/secrets/prod/ksops-generator.yaml` unter `files:` die Zeile `- voltpilot-mqtt.sops.yaml` ergänzen und beides zusammen nach `main` bringen.
Danach den Frische-Check, und nur bei Exit 0 den Sync von Hand (ebenso gut in der Oberfläche von Argo CD, Application `voltpilot-prod-secrets`, „Sync“):

```bash
hack/secrets-frische.py
argocd app sync voltpilot-prod-secrets
kubectl -n voltpilot-prod get secret voltpilot-mqtt -o go-template='{{range $k, $v := .data}}{{$k}} {{len $v}}{{"\n"}}{{end}}'
```

Alle fünf Schlüssel müssen mit einer Länge größer null erscheinen.

## 3. Konten der Cluster-Dienste scharf schalten

In `gitops`, `apps/voltpilot/overlays/prod/kustomization.yaml`, unter `patches:` die geparkte Zeile einhängen:

```yaml
  - path: broker-anmeldung/patch.yaml
```

Mit dem Merge starten api, ingest, optimization und simulation einmal neu.
ingest hat keinen Überlapp, die Telemetrie pausiert für diesen Neustart.
Prüfen auf dem Betriebsrechner:

```bash
kubectl -n voltpilot-prod rollout status deploy/ingest
kubectl -n voltpilot-prod rollout status deploy/api
kubectl -n voltpilot-prod rollout status deploy/optimization
kubectl -n voltpilot-prod rollout status deploy/simulation
```

Weiter erst, wenn im Portal wieder frische Messwerte stehen.

## 4. Neuer Broker-Stand auf der Datenebene

Die Compose-Datei der Datenebene ist örtlich geändert und bleibt, wie sie ist.
Der neue Stand kommt als Overlay dazu: [`infra/prod/mqtt/anmeldung.override.yml`](../infra/prod/mqtt/anmeldung.override.yml).

**4a. Dateien hinbringen.** Betriebsrechner, Checkout von `voltpilot-ems`:

```bash
ssh "$DATENEBENE" mkdir -p /srv/docker/voltpilot/infra/prod/mqtt /srv/docker/voltpilot/infra/mqtt
scp infra/prod/mqtt/anmeldung.override.yml "$DATENEBENE":/srv/docker/voltpilot/infra/prod/mqtt/
scp infra/mqtt/emqx-accounts.sh "$DATENEBENE":/srv/docker/voltpilot/infra/mqtt/
scp infra/mqtt/acl/acl.conf "$DATENEBENE":/srv/docker/voltpilot/infra/mqtt/acl.basis
scp tools/pki/merge-acl-grants.sh "$DATENEBENE":/srv/docker/voltpilot/infra/mqtt/
```

**4b. ACL zusammenführen.** Datenebene, per SSH.
Die Regeln kommen aus dem Repository, die Freigaben der Boxen aus der laufenden Datei:

```bash
cd /srv/docker/voltpilot
cp -p infra/mqtt/acl/acl.conf infra/mqtt/acl.vor-broker
cp -p infra/mqtt/acl/acl.conf infra/mqtt/acl/acl.conf.neu
sh infra/mqtt/merge-acl-grants.sh infra/mqtt/acl.basis infra/mqtt/acl.vor-broker infra/mqtt/acl/acl.conf.neu
grep -o '^%%<<device [^ ]*' infra/mqtt/acl.vor-broker | sort > /tmp/boxen-vorher
grep -o '^%%<<device [^ ]*' infra/mqtt/acl/acl.conf.neu | sort > /tmp/boxen-nachher
comm -23 /tmp/boxen-vorher /tmp/boxen-nachher
tail -n 1 infra/mqtt/acl/acl.conf.neu
```

`comm` darf nichts ausgeben: sonst fehlt einer Box die Freigabe, dann abbrechen.
Die letzte Zeile muss `{deny, all}.` sein.
Eine Box, die die api zwischen 4b und dem `mv` in 4c neu freigibt, fehlt in der neuen Datei; deshalb beide ohne Pause hintereinander.

**4c. Probelauf und Start.** Datenebene:

```bash
export COMPOSE_FILE=docker-compose.yml:infra/prod/mqtt/anmeldung.override.yml
docker compose config -q
docker compose up -d --dry-run emqx emqx-accounts
```

Der Probelauf darf nur `emqx` und `emqx-accounts` nennen.
Steht dort ein anderer Dienst, abbrechen: **nie den ganzen Stapel starten** ([Deployment](deploy.md#datenebene-und-cluster)).

```bash
mv infra/mqtt/acl/acl.conf.neu infra/mqtt/acl/acl.conf
docker compose up -d emqx emqx-accounts
docker compose ps emqx emqx-accounts
docker compose logs --tail 20 emqx-accounts
```

Der Broker startet einmal neu, Boxen und Dienste verbinden sich von selbst wieder.
Die ersten Sekunden weist er auch die Dienste ab, bis `emqx-accounts` ihre Konten angelegt hat.
ingest und api versuchen es weiter und kommen ohne Neustart zurück.
Im Versuch mit einer Box stand die Telemetrie dabei rund 15 Sekunden still, auf dem Rückweg rund 8.
Ein Plan des Optimierers, der genau in diese Sekunden fällt, geht nicht hinaus; der nächste Lauf schickt ihn wieder.
Das Log endet mit `ready; watching /acl/acl.conf every 3s`.

**4d. Overlay festhalten.** Datenebene.
Ohne diese Zeile nimmt der nächste `docker compose up` für `emqx` die Anmeldung still wieder weg:

```bash
grep -n '^COMPOSE_FILE=' .env
docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.config_files" }}' voltpilot-timescaledb-1
```

Gibt die erste Zeile nichts aus und nennt die zweite nur `docker-compose.yml`:

```bash
echo 'COMPOSE_FILE=docker-compose.yml:infra/prod/mqtt/anmeldung.override.yml' >> .env
```

Nennt eine von beiden weitere Overlays, etwa die [Datenbank-Einstellung](db-einstellungen.md), gehören diese mit in dieselbe Zeile.

## 5. Broker-Verwaltung im Cluster auf HTTPS

Direkt nach Schritt 4, in `gitops`, dieselbe `kustomization.yaml`, unter der Zeile aus Schritt 3:

```yaml
  - path: broker-https/patch.yaml
```

Zwischen Schritt 4 und diesem Merge meldet Prometheus das Ziel `emqx` als tot.
„Vom Kunden lösen“, Boxtausch und das Löschen eines Kundenbereichs antworten so lange „bitte erneut versuchen“.
Neue Boxen bekommen ihre Freigabe trotzdem, `emqx-accounts` lädt sie nach.

Ist die [Firewall der Datenebene](https://git.tecmaxx.de/mamotec/gitops/src/branch/main/infra/bootstrap/datenebene-firewall/README.md) scharf, muss ihr Stand 18084 enthalten.

## 6. Prüfen

Betriebsrechner:

```bash
kubectl -n voltpilot-prod logs deploy/api | grep "Broker authz"
kubectl get --raw '/api/v1/namespaces/monitoring/services/kube-prometheus-stack-prometheus:9090/proxy/api/v1/query?query=up%7Bjob%3D%22emqx%22%7D'
```

Das Log meldet `Broker authz reloaded via EMQX REST`, Prometheus den Wert `"1"`.

Datenebene, der Gegenversuch ohne Konto:

```bash
docker run --rm --network host eclipse-mosquitto:2 mosquitto_pub -h 127.0.0.1 -t probe/none -n
```

Die Antwort muss `not authorised` enthalten.
Zuletzt im Portal prüfen, dass jede Anlage frische Messwerte zeigt.

## Rückweg

| Ab Schritt | Rückweg |
|---|---|
| 5 | Die Zeile `broker-https/patch.yaml` wieder herausnehmen, dann Schritt 4 zurück |
| 4 | Auf der Datenebene die Befehle unten; die neue `acl.conf` darf bleiben |
| 3 | Die Zeile `broker-anmeldung/patch.yaml` herausnehmen, erst **nach** dem Rückweg von Schritt 4 |
| 1, 2 | Nichts zu tun, unbenutzte Zugangsdaten stören nicht |

Datenebene:

```bash
cd /srv/docker/voltpilot
sed -i 's#:infra/prod/mqtt/anmeldung.override.yml##' .env
export COMPOSE_FILE=docker-compose.yml
docker rm -f voltpilot-emqx-accounts-1
docker compose up -d emqx
```

Der Broker nimmt danach wieder jede Anmeldung an, auch die mit Konto.
Die api muss die ACL dann wieder über 18083 nachladen, deshalb gehört der Rückweg von Schritt 5 dazu.

## Passwort drehen

Wert in der `.env` der Datenebene leeren, Schritte 1 und 2 wiederholen, dann zügig beide Seiten neu starten.
Datenebene, danach Betriebsrechner mit dem betroffenen Dienst:

```bash
docker compose up -d emqx-accounts
```

```bash
kubectl -n voltpilot-prod rollout restart deploy/ingest
```

Bestehende Verbindungen laufen mit dem alten Passwort weiter, erst eine neue Anmeldung braucht das neue.

## Nachweis

| Prüfung | Belegt |
|---|---|
| `bash tools/pki/probe-broker-auth.sh` | Konten, ACL, HTTPS und Passwortwechsel am echten EMQX |
| `bash tools/deploy/test-broker-zugangsdaten.sh` | Skript aus den Schritten 1 und 2, offline |
| `bash tools/deploy/verify-migration-deploy.sh`, Abschnitt 8 | Overlay und Hauptdatei ergeben dieselben zwei Dienste |
| `BrokerAuthzReloaderHttpsBrokerTest` | Nachladen der api per HTTPS mit eigener CA |
