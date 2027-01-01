# v1-Vertragsbeispiele

Ausführbare JSON-Fixtures für Schema- und Laufzeitprüfungen. Dateinamen und Inhalte werden von Tests referenziert; Umbenennungen mit den konsumierenden Tests abstimmen.

| Fixture-Gruppe | Gültig | Negativfälle |
|---|---:|---:|
| `mqtt-charging-boost.*.json` | 2 | 1 |
| `mqtt-charging-config.*.json` | 5 | 1 |
| `mqtt-control-certification.*.json` | 2 | 1 |
| `mqtt-ota-target.*.json` | 2 | 1 |
| `mqtt-probe.*.json` | 12 | 3 |
| `mqtt-register-write.*.json` | 6 | 1 |
| `mqtt-schedule.*.json` | 9 | 7 |
| `ota-release-manifest.*.json` | 3 | 2 |

`valid` muss die jeweils geprüfte Regel erfüllen; `invalid` benennt den gezielten Verstoß. Negative Beispiele nicht mit beliebigen Zusatzfeldern ungültig machen. Datumswerte sind eingefrorene Testdaten, keine aktuellen Fahrpläne.

## Wichtige Unterschiede

- Boolesche Fahrplanpflichten sind keine kW-Sollwerte; negative Einspeisegrenzen sind ungültig. Semantik im jeweiligen Vertrag und [Optimierer](../../../services/optimization/README.md) nachlesen.
- OTA-Manifeste pinnen Image-Digests; ein Tag wie `latest` genügt nicht. Ein Edge-Light-Manifest (`valid.light`) pinnt Programme je Architektur über `sha256`/`size` und `gz_sha256`/`gz_size`. Was ein Gerät mit einem gültig signierten Manifest tut, steht in den [geteilten Vektoren](../ota-release-manifest-vectors.json).
- Registerschreibaufträge und Ergebnisse werden auf API- und Geräteseite geprüft. Eine Quittung ersetzt keine Messwirkung.
- `mqtt-charging-config`: fehlende Patch-Felder erhalten bestehende Werte; `charge_points` ergänzt Kennungen. Entfernen erfolgt ausdrücklich über `removed_charge_point_ids`; Tombstones müssen in späteren retained Dokumenten erhalten bleiben.
- `mqtt-charging-boost` ist ein zeitlich begrenzter Einmalauftrag, nicht retained. `requested_at` begrenzt auch verspätete Zustellung; `cancel` nimmt die Freigabe zurück.

Konsumenten: Optimierung `tests/test_contract.py`; Go-Core `internal/plan`, `otaverify`, `probe`, `registerwrite` und Agent-Tests; API-Publisher/-Listener. [Schemaübersicht](../README.md)

## Ergänzende Fälle

- `mqtt-schedule.invalid.limit-discharge-not-boolean.json`: `limit_discharge_to_load` ist eine boolesche Erlaubnis, kein zweiter kW-Sollwert.
- `mqtt-schedule.valid.charge-hold.json`: `charge_hold_base_load_kw` (NS-3 B) ist die Last, gegen die der Plan die Ladung gerechnet hat, nur an ladenden Slots mit `charge_from_surplus_only`; der dritte Slot ohne das Feld trimmt wie bisher. `mqtt-schedule.invalid.charge-hold-negative.json`: eine negative Grundlast ist ungültig.
- `mqtt-schedule.valid.import-windows.json`: `grid_import_windows` trägt die Bezugsgrenze je Hochlastzeitfenster (absolute Zeitpunkte, halboffen) mit Bereitschafts-Ladestand und Speichergröße; die Box hält sie auch ohne neuen Fahrplan. `mqtt-schedule.invalid.import-window-limit-negative.json`: eine negative Grenze ist ungültig.
- `mqtt-charging-config.valid.steuerart-je-saeule.json`: fehlende Säulenwahl übernimmt den Anlagenstandard; fehlende Rahmenfelder erhalten den Boxwert.
- `mqtt-charging-config.valid.fahrzeug-profile*.json`: vollständige Profil-Liste je Box-`tag_ref`; eine leere Liste entfernt alle Profile. Der Cloud-Journalbezug ist keine gültige Kartenkennung.
- `mqtt-probe.valid.wago-kopf*.json`: der Op `wago_kopf` liest NUR den Kopf eines VoltPilot-Registerbilds WAGO v1. Ein Feld, das die Lesung nicht ergeben hat, fehlt; bei fremder Hauptversion steht nur die Version da, nie Kartenzahl oder Herzschlag. `mqtt-probe.invalid.wago-kopf-without-address.json`: ohne Basisadresse gibt es keinen Kopf - der Kopf beginnt genau dort.
- `mqtt-probe.valid.erzeuger-kopf*.json`: der Op `erzeuger_kopf` (EZ-5) liest Kopf, je Einheit Art und Nennleistung und die Namen eines VoltPilot-Registerbilds Erzeuger v1; ein nicht gelesenes Feld fehlt, ein gelesener leerer Name ist `""`. Ein fremdes Bild (auch ein WAGO-Bild „VP“ „RB“) antwortet mit Befund `erzeuger_kopf`/`registerbild_unbekannt`. `mqtt-probe.invalid.erzeuger-kopf-without-address.json`: ohne Basisadresse kein Kopf.
- `mqtt-charging-boost.valid.laden-pausieren.json`: `action: pause` stoppt nur diesen Ladevorgang; fehlende `action` behält den bisherigen Voll-Laden-Boost.
