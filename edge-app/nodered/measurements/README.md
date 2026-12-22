# Zusätzliche Messpunkte lesen

Dieser Runtime-Pfad liest ausgewählte Katalogpunkte zusätzlich zur Standardtelemetrie. Er besitzt keine Schreiboperation. Der Palette-Knoten `vp-measurements` verbindet Konfiguration, Gerätezuordnung, Scheduler und Lesetreiber.

```mermaid
flowchart LR
  Config[Messauswahl und Revision] --> Bind[Komponente auf Gerät auflösen]
  Bind --> Budget[Leseplan und Budgets prüfen]
  Budget --> Read[Zugeordnetes Gerät lesen]
  Read --> Raw[Echte Rohwerte und belegbare Dekodierung]
  Raw --> Core[Core und Cloud]
```

Edge Light (ohne Node-RED) liest dieselben Punkte mit dem Go-Zwilling `edge-app/core/internal/messwerte`. Er wird an `measurement-driver-vectors.json`, `measurement-planner-vectors.json` und `measurement-runtime-vectors.json` gemessen; die Generatoren `*-vectors.gen.js` daneben erzeugen sie aus diesen Modulen. Wer Treiber, Planer oder Laufzeit ändert, erzeugt die Vektoren neu und lässt die Go-Tests laufen.
Den Leser des WAGO-Registerbilds (`wago-registerbild.js`, `wago-kopf.js`, `wago-ereignisse.js`) spiegelt `edge-app/core/internal/wagobild`; er wird an den Vertragsfällen und an `wago-vectors.json` gemessen (`wago-vectors.gen.js`: Anfrageplanung, Werte, Kopf-Bericht, Typenschild und jeder Fall des WAGO-Simulators Lesung für Lesung).

## Messeingänge, Skalenfaktoren, Schlüssel-Selektor

Je Messeingang (MPP-Tracker) liest die Bibliothek Spannung, Strom und Leistung als gewöhnliche Katalogpunkte; die Zuordnung je Familie steht in [Messeingänge](../../../docs/contracts/v2/messeingaenge.md).
Drei Regeln des Lesewegs gehören dazu und gelten gleich in Node und Go:

- Ein SunSpec-Punkt mit `scale.kind: sunssf` (Fronius, Modell 160) liest seinen Skalenfaktor (`DCV_SF` und Geschwister, Punkte derselben Familie) im selben Takt als Voraussetzung mit und rechnet `Rohwert / 10^-SF` (negativer Faktor: Division, nicht Multiplikation mit 0,1).
  Fehlt der Faktor oder ist er -32768 („nicht umgesetzt“), bleibt der Wert roh ohne `decoded`.
- Ein JSON-Selektor kennt `liste[feld=wert]`: das Element, dessen Feld den Wert hat, nie das an einer Stelle (KOSTAL `dxsEntries[dxsId=33555201].value`).
- Ein Huawei-Dongle bleibt direkt nach dem Verbinden taub: der Messweg wartet wie der Telemetrie-Takt 1 s nach dem Verbinden (`HuaweiConnectPause`, `HUAWEI_CONNECT_PAUSE_MS`).

## Lokale Topics

| Topic | Richtung | Retained |
|---|---|---|
| `edge/measurements/config` | Core → Runtime: vollständiger Leseplan | ja |
| `edge/measurements/config-status` | Runtime → Core: angenommene/abgelehnte Revision | ja |
| `edge/measurements/samples` | Runtime → Core: gelesene Proben | nein |

`edge/sources/config` und `edge/entities/+/config` werden zusätzlich gelesen. Ein neuer Plan ersetzt den aktiven erst nach vollständiger Validierung. Eine abgelehnte Revision lässt den vorherigen Plan weiterlaufen. Steueraufträge haben Vorrang vor Zusatzmessungen.

## Gerätezuordnung

| Auswahl | Leseziel |
|---|---|
| Kein `entity_id` oder Pin `inverter` | Primärer Wechselrichter |
| Pin einer gemeldeten Quelle | Verbindung dieser Quelle |
| Zusammengesetzter Typ ohne Pin | Primärer Wechselrichter als Kanalquelle |
| Nicht auflösbare Zuordnung | Ablehnen: `binding_unavailable` |

Die zusammengesetzten Typen `battery-hybrid`, `grid-meter`, `house-load` müssen mit Go `composedType` synchron bleiben. SunSpec benötigt eine eigene Modellerkennung **pro Ziel**. Verbindungen werden beim Lesen neu aufgelöst; eine inzwischen entfernte Quelle erzeugt eine Lücke, keinen Rückfall auf das Primärgerät. Änderungen an Quellen/Registry lösen eine erneute Prüfung aus.

OCPP-Messungen kommen vom Core; ihr Leseweg bleibt geräteweit. Ein Plan mit OCPP-Punkten wartet auf das Ergebnis des Cores, und das erste Ergebnis einer Revision gilt. Abgelehnt meldet der Core nur, wenn eine Ladesäule selbst ablehnt; fällt sie vor ihrer Antwort weg oder schweigt sie, bleibt die Revision ohne Ergebnis, der vorige Plan liest weiter, und das nächste Verbinden entscheidet. Jede Probe übernimmt eine explizite `entity_id` aus ihrer Auswahl, auch bei Modbus, HTTP und aufgefalteten Platzhaltern. Ohne eindeutige Bindung bleibt das Feld weg. Der lokale Batch trägt `applied_revision` vom tatsächlich aktiven Plan; ein Planwechsel während einer Lesung stempelt deren Ergebnis nicht um. Der Core sendet Herkunftsfelder unter Samples 2.1 und erhält alte Batches/Outbox-Umschläge. Der Cloud-Merge gleicher `point_key` bleibt vorerst bestehen; Details und Nachweise: [Box-Herkunft](../../../docs/agents/root/uems-measurement-samples-box-herkunft.md).

## Lastgrenzen und Datenqualität

- Warnung ab 120 Proben/min; harte Grenzen: 600 Proben/min, 30 Geräteanfragen/min und 20 % geschätzte Busbelegung.
- Benachbarte Register in Blöcken von höchstens 120 Wörtern lesen; Grenzen bei Planannahme und im laufenden Zeitfenster prüfen.
- Keine Antwort: keine Probe. `raw` stammt aus tatsächlich gelesenen Wörtern/Feldern. Unbelegte Skalierung lässt `decoded` weg.
- SunSpec Model 160 verwendet die live ermittelte Modellbasis und Modulanzahl.

Kosten und Grenzen stammen aus dem [gemeinsamen Budget-Vertrag](../../../docs/contracts/v2/measurement-budget-vectors.json).
`package_edge_runtime.py` kopiert ihn unverändert neben den Katalog; `--check` und die
Java-/Node-Vektortests sichern beide Pakete. Freie Register ohne belegte Familie kosten
2.000 ms je Adresse, Katalogblöcke weiterhin 400/250 ms. Vertragsdetails und Mischbetrieb:
[AP-07 IP-4](../../../docs/agents/root/uems-messbudget-vertrag.md).

Der kanonische Katalog liegt unter [`catalog/measurement-points/dist`](../../../catalog/measurement-points/dist). `tools/package_edge_runtime.py` erzeugt daraus das lokale `catalog.json` und SQL-Metadaten; generierte Dateien nicht von Hand ändern. Neue SQL-Ausgaben dürfen keine bereits angewandte Migration überschreiben.

```bash
python3 catalog/measurement-points/tools/package_edge_runtime.py --check
node --test edge-app/nodered/measurements/*.test.js
```
