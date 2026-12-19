# MQTT-Sicherheit

Kundenboxen verbinden sich über MQTT-mTLS auf `8883`. Zertifikatsidentität und Geräte-ACL begrenzen den Zugriff auf den jeweiligen Topic-Unterbaum.

```mermaid
flowchart LR
    Box["Box mit Client-Zertifikat"] --> TLS["mTLS: vertrauenswürdige CA"]
    TLS --> Ident["CN wird Geräteidentität"]
    Ident --> ACL["ACL: eigener Topic-Unterbaum"]
    ACL --> Pipe["Ingest: Topic und Payload vergleichen"]
```

## Listener und Identität

- `8883`: Anmeldung ist das Zertifikat. Der Listener überspringt die Passwortprüfung (`enable_authn = false`); `verify_peer` und `fail_if_no_peer_cert` ersetzen sie.
- `1883`: interner Backbone, **nur mit Benutzername und Passwort** (`quick_deny_anonymous`). Im eigenständigen Compose-Betrieb am Host Loopback; optional über die begrenzte [Datenebene](deploy.md#datenebene-und-cluster) für Cluster-Nodes erreichbar.
- `18083`: Brokerverwaltung per HTTP, nur im Compose-Netz und auf dem Loopback der VM. Ins LAN geht nur die TLS-Variante `18084` (gleiches Serverzertifikat wie `8883`), und nur mit der Datenebene.

## Konten der Dienste

Jeder Dienst meldet sich auf `1883` mit einem eigenen Konto an. Die ACL (`infra/mqtt/acl/acl.conf`) begrenzt jedes Konto auf das, was der Dienst braucht:

| Konto | Dienst | Darf lesen | Darf schreiben |
|---|---|---|---|
| `vp-ingest` | ingest | `ems/+/+/+/telemetry`, `…/v2/telemetry`, `…/v2/measurement-samples`, `…/v2/events`, `provision/+/hello` | `provision/+/config` |
| `vp-optimizer` | optimization, simulation | nichts | `ems/+/+/+/schedule`, `ems/+/+/+/v2/plan` |
| `vp-api` | api | `ems/+/+/+/#` | `ems/+/+/+/#`, `provision/+/config` |

Alles andere ist verweigert: die ACL endet mit `{deny, all}.`, und `authorization.no_match` steht auf `deny`. Das schließt auch ein Zertifikat, das weder eine Geräte-UUID noch ein Dienstkonto als CN trägt, etwa das eigene Serverzertifikat des Brokers als Client-Zertifikat.

`vp-api` ist der eine vertrauenswürdige Schreiber der Gerätekanäle. Seine Rechte folgen dem Baum `ems/+/+/+/#`, nicht der einzelnen Topic-Liste, weil die api rund drei Dutzend Abwärts- und Aufwärts-Topics bedient; eine engere Liste ist offene Arbeit.

Die Passwörter stehen in `.env` (`MQTT_API_PASSWORD`, `MQTT_INGEST_PASSWORD`, `MQTT_OPTIMIZER_PASSWORD`, `EMQX_RELOAD_PASSWORD`, erzeugen mit `openssl rand -hex 24`). Der Dienst `emqx-accounts` legt die Konten im Broker an und setzt das Passwort bei jedem Start neu. **Ein Passwort drehen** heißt: `.env` ändern und `emqx-accounts` sowie den betroffenen Dienst neu starten. Eine Bootstrap-Datei hätte das nicht geleistet, EMQX ändert vorhandene Benutzer daraus nicht.

Im Cluster bekommen api, ingest und Optimierer dieselben Konten aus dem Secret `voltpilot-mqtt`. Die Verdrahtung liegt im gitops-Repository und muss **vor** diesem Stand auf der Datenebene ausgerollt sein, sonst reißt die Telemetrie ab. Reihenfolge, Befehle und Rückweg: [Broker-Anmeldung ausrollen](broker-anmeldung.md).

## ACL nachladen

EMQX liest `acl.conf` einmal. Zwei Wege laden sie nach:

- Die **api** nach jeder eigenen Änderung, mit dem Dashboard-Benutzer `vp_reload` statt mit dem Admin-Login. Die Rolle ist in der OSS-Fassung dieselbe wie die des Admins; getrennt sind nur Zugangsdaten und Widerruf. Neben dem Broker geht das über `http://emqx:18083`, aus dem Cluster über `https://…:18084`. Dann nennt `VOLTPILOT_BROKER_AUTHZ_RELOAD_CA_FILE` die eigene CA und `VOLTPILOT_BROKER_AUTHZ_RELOAD_SERVER_NAME` den Namen im Serverzertifikat: gewählt wird eine Adresse, ausgestellt ist das Zertifikat auf den Brokernamen.
- **`emqx-accounts`**, sobald sich der Inhalt der Datei ändert (Takt 3 s). Das fängt ab, was an der api vorbei geändert wurde oder nicht durchkam.

Auf einer api mit Enrollment das eigene Nachladen nicht abschalten: „Vom Kunden lösen“, Boxtausch und das Löschen eines Kundenbereichs warten auf die Bestätigung des Brokers, dass das alte Zertifikat gesperrt ist. `emqx-accounts` gibt sie der api nicht.

Zertifikat: `O=tenant_id`, `OU=site_id`, `CN=device_id`; SPIFFE-SAN enthält dieselbe Identität. EMQX übernimmt CN als Benutzer-/Client-ID. In EMQX 5.8 gehören `peer_cert_as_username` und `peer_cert_as_clientid` zu den globalen `mqtt.*`-Einstellungen, nicht in den Listenerblock.

## ACL und Dateimounts

ACL-Regeln werden in Reihenfolge ausgewertet. Interne Dienste verwenden ihr eigenes Konto (siehe oben); Geräte erhalten ihren eigenen `ems/{tenant}/{site}/{device}/…`-Pfad. v2 verwendet den geräteeigenen `v2/#`-Unterbaum. Eine gültige Zertifikatssignatur allein erteilt keinen fremden Topic-Zugriff.

`infra/mqtt/acl/` wird als Verzeichnis gemountet: API schreibbar, Broker lesbar. Einzeldatei-Mounts für `acl.conf` verhindern den atomaren Rename beziehungsweise halten den alten Inode fest.

ACL-Datei und laufender Authorizer sind getrennte Zustände. Nach einer manuellen Änderung den vorgesehenen Reload auslösen:

```bash
./tools/pki/reload-broker-authz.sh
```

Ein allgemeines `emqx ctl conf reload` ersetzt diesen Authorizer-Reload nicht. Die API hat dafür `BrokerAuthzReloader`.

## CA und Enrollment

```bash
./tools/pki/voltpilot-ca.sh init-ca --domain mqtt.example.com
./tools/pki/voltpilot-ca.sh list
```

`mqtt.example.com` durch den tatsächlichen Broker-Namen ersetzen. Weitere Befehle: `issue --tenant … --site … --device …`, `revoke --device …`, `gen-crl`. Schlüssel liegen im ignorierten `tools/pki/out/` und werden nicht committet.

Bei automatischem [Enrollment](connect-a-device.md) hält die API Zugriff auf die CA und signiert den von der Box erzeugten CSR. Damit gehört die API in die PKI-Vertrauensgrenze. Ohne diesen Betriebsweg kann Enrollment per `VOLTPILOT_ENROLLMENT_ENABLED=false` abgeschaltet werden.

Der Broker braucht lesbare `server.crt`, `server.key` und `device-ca.crt`. Den privaten Serverschlüssel gezielt für den EMQX-Prozess lesbar machen; keine pauschale Welt-Lesbarkeit.

## Widerruf

1. Gerätefreigabe mit dem PKI-Werkzeug widerrufen und ACL-Änderung laden. Default-Deny sperrt den nicht mehr zugelassenen Gerätepfad.
2. CRL erzeugen/verteilen. TLS-seitiger Widerruf greift nur, wenn die CRL-Prüfung tatsächlich konfiguriert und die aktuelle Liste verfügbar ist.
3. Verbindung und nicht mehr zulässige Publishes/Subscriptions prüfen. Ein geändertes File allein ist noch kein Wirksamkeitsnachweis.

## Prüfung

[PKI-Werkzeuge und Sicherheitsprüfung](../tools/pki/README.md); API-Enrollment-/Broker-Tests und Ingest-Identitätsprüfungen.

- `python3 tools/pki/verify_mqtt_security.py`: bildet die ACL-Auswertung von EMQX nach und prüft sie gegen die echte `acl.conf`.
- `bash tools/pki/probe-broker-auth.sh`: startet `emqx` und `emqx-accounts` aus `docker-compose.prod.yml` mit Wegwerf-Zertifikaten und prüft am echten Broker: anonym und falsches Passwort werden abgewiesen, jedes Dienstkonto bleibt auf seinen Topics, ein Gerät kommt allein mit seinem Zertifikat durch, das Serverzertifikat nicht, `18083` liegt nur auf Loopback, `18084` hält der Prüfung gegen CA und Brokernamen stand, eine neue Geräte-Freigabe wirkt ohne Neustart, ein gedrehtes Passwort gilt sofort. Braucht Docker mit Compose.
- `bash tools/deploy/test-broker-zugangsdaten.sh`: prüft offline das Skript, das die Passwörter erzeugt, prüft und für den Cluster ausgibt.

Firewallregeln, Zertifikatsgültigkeit und effektive Listenerkonfiguration müssen in der jeweiligen Umgebung geprüft werden.
