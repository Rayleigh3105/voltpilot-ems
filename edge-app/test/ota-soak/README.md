# OTA-Fehlerfälle prüfen

Die Matrix testet den echten Updater mit Docker, Registry und einer temporären Signaturkette. Core und Node-RED sind kleine Stellvertreter; geprüft wird der Tauschablauf, keine Hardwaresteuerung.

Aus diesem Verzeichnis:

```bash
./run.sh --list         # verfügbare Fälle
./run.sh                # gesamte Matrix
./run.sh happy prune
./run.sh --keep prune   # Stapel des letzten Falls zur Diagnose stehen lassen
```

| Fälle | Prüffrage |
|---|---|
| `happy`, `selftest_fail` | Neuer Stand bestätigt oder alter wiederhergestellt? |
| `registry_outage`, `wedged_pull` | Läuft der alte Stand bei Downloadproblemen weiter? |
| `mid_flip_reboot` | Bleibt der Zustand nach Unterbrechung nachvollziehbar? |
| `clock_skew` | Tauscht der Updater auch bei uraltem Core-Zustand und abgelaufenem `valid_until`? |
| `broker_outage`, `disk_full` | Greifen Rückfall und Ressourcenprüfungen? |
| `prune`, `image_cleanup` | Bleiben benötigte Images verfügbar? |

Ziel jedes Falls: alter Stack läuft oder neuer Stack ist bestätigt. Das ist eine Testanforderung und keine pauschale Garantie für jede Störung auf realer Hardware.

## Ablauf

`run.sh` baut ein Image mit Skripten, `vp-ota` und den Quellen des Updaters und fährt die Matrix darin in einem Wegwerf-Container mit eigenem Docker-Daemon.
Der Rechner braucht deshalb nur bash und ein Docker, das privilegierte Container startet.
Seine eigenen Container, Images und Ports berührt die Matrix nicht.
Nach dem Lauf sind Container und Image weg; bricht ein Lauf hart ab, endet der Container spätestens nach zwei Stunden von selbst.
Unter 2 GiB freiem Platz wird abgebrochen.

Der Updater wird mit einer Wegwerf-Wurzel gebaut, weil die Produktionswurzel kein Runtime-Schalter ist.

`--keep` lässt den Container mit dem Stapel des letzten Falls stehen und nennt die Befehle zum Hineingehen und zum Wegwerfen.
Bei einem Fehlschlag stehen Zustand und Log des Updaters in der Ausgabe und je Fall unter `last-failure/<fall>/`.

`core-signal.json` und `self-test.json` liefern den simulierten Core-Zustand; die Core-Hälfte prüfen die Go-Tests in `internal/agent/ota_autonomy_test.go`.

## Regelmäßiger Lauf

Der Workflow `.forgejo/workflows/edge-ota-soak.yaml` fährt die ganze Matrix jeden Abend gegen `main` und lässt sich von Hand starten.
Ein roter Lauf hängt sein Log an die Issue „CI: automatische Fehlermeldungen" an ([Deployment](../../../docs/deploy.md#nächtlicher-testlauf)).

## Dauerhafte Regeln

Zurückgerollte Zuweisungen nicht automatisch wiederholen; vorausgeladene neuere Images nicht beim Aufräumen entfernen.
Der Zustand des Geräts verschiebt keinen Tausch, auch nicht ein schweigender Core.
[Betrieb und Hardwareprüfung](../../../docs/ota-autonomie.md)
