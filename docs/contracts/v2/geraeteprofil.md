# Geräteprofil: ein Gerät als geprüfter Datensatz

Ein Geräteprofil beschreibt eine Baureihe so, dass die Box sie ohne eigenen Treiber liest und ihre Werte ohne Handarbeit in der Energiebilanz zählen.
Vektoren für Box (Go) und API (Java): [geraeteprofil-vectors.json](geraeteprofil-vectors.json).
Box: `edge-app/core/internal/geraeteprofil` (rein) und `internal/agent/geraeteprofil.go` (Verbindung).

**Ein Profil liest nur.**
Das Format hat kein Feld für eine Schreibadresse, und ein unbekanntes Feld lehnt das ganze Profil ab.

## Wo ein Profil liegt

Ein Profil ist eine zertifizierte Komponentenvorlage mit `communication: modbus_profil` und dem Feld `profile`.
Eine neue oder zurückgezogene Baureihe ist eine neue Fassung der Vorlage und braucht keine neue Box-Software.
Beim Anlegen einer Komponente schreibt die API eine Kopie des Profils in `driver.connection`:

```json
{ "ip": "192.168.1.30", "port": 502, "unit_id": 1, "vergleich": "ja", "vorlage": "certified:hersteller:modell", "profil": { "schema_version": "1.0", "channels": [] } }
```

`profil` und `vorlage` (die `templateRef` der Vorlage, daran nennt die Box in der Gerätesuche ein Gerät, das sie schon liest) setzt allein der Server. `vergleich` (`ja`, `nein`) ist die Antwort des Kunden; bei einer neuen Baureihe verlangt die API sie beim Anlegen, und sie lässt sich ohne neuen Verbindungstest ändern.
Die Box meldet die Fähigkeit `geraeteprofil` ([edge-supports.md](edge-supports.md)); ohne sie legt die API keine Profilkomponente an.

## Mitgelieferte Profile

Eine Datei je Baureihe unter `services/api/src/main/resources/componenttemplates/profile/<marke>_<modell>.json`; Box und Portal brauchen dafür keine Änderung.
Die api legt sie beim Start als Vorlage `certified:<brand>:<model>` an (`ProfileComponentTemplateSeeder`).

| Feld | Bedeutung |
|---|---|
| `version` | Pflicht, ab 1. Eine Fassung wird nie überschrieben: jede Änderung der Datei erhöht sie. Gibt es schon dieselbe oder eine höhere Fassung (auch eine vom Betreiber angelegte), wird nichts geschrieben. |
| `brand`, `brand_label`, `model`, `model_label` | Pflicht; `brand` und `model` bilden den Schlüssel und ändern sich nie |
| `device_type` | Pflicht: `inverter` oder `meter` (die Gerätesuche ordnet danach ein) |
| `certification_status` | Pflicht, ohne Prüfung am echten Gerät `in_certification` |
| `profile` | Pflicht, Format unten |
| `family`, `family_label`, `communication_label`, `certification_note`, `note`, `rated_kw`, `customer_selectable` | wahlweise; Notizen höchstens 500 Zeichen. `customer_selectable` weglassen: dann gilt die Grundregel unten |

Registernummern stehen in eigenen Worten mit Quelle und Fassung in `certification_note` und `note`; keine Herstellerunterlage kommt ins Projekt.
`address` ist die Adresse auf der Leitung; Unterlagen mit 4xxxx-Nummern zählen oft eins höher.

## Felder

| Feld | Bedeutung |
|---|---|
| `schema_version` | `"1.0"` |
| `min_request_gap_ms` | Mindestabstand zwischen zwei Leseanfragen, 0 bis 10000 |
| `blocks[]` | Registerbereiche, die mit einer Anfrage gelesen werden: `kind` (`holding`, `input`), `address`, `count` (1 bis 125); höchstens 16 |
| `channels[]` | 1 bis 64 Werte |
| `detect` | Erkennung für die Gerätesuche |
| `bench[]` | Prüfstand: `model`, `firmware`, `date` (JJJJ-MM-TT), `result` (`passed`, `failed`); keine Kundendaten |

Ein Wert hat `slug`, `label`, `unit`, `register` (`kind`, `address`, `data_type` `u16`, `s16`, `u32`, `s32`, `float32` oder `float64`, `word_order` `big` oder `little`, `bit`), wahlweise `scale`, `offset`, `plus`, `min_read_interval_s` (ab 5; mit `meaning` höchstens 30, denn die Box wertet einen Wert nur 60 Sekunden lang) und:

- `meaning`: `solar`, `consumption`, `heating_power`, `battery`, `grid` (alle in `W` oder `kW`), `soc` (`%`), `temperature` (`°C`). `soc` und `temperature` kommen höchstens einmal vor, Leistungen mehrerer Werte werden addiert.
- `meaning` einer Wallbox: `charging_power` (`W`, `kW`), `current_l1`, `current_l2`, `current_l3` (`A`), `energy_total` (`Wh`, `kWh`), `charge_state` und `plug_state` (ohne Einheit, mit `states`). Jede kommt höchstens einmal vor.
- `states`: Pflicht bei `charge_state` und `plug_state`, sonst verboten; nie mit `float32`, `float64`, `scale` oder `offset`. Es ordnet den festen Wörtern die Rohwörter des Geräts zu, jedes Rohwort höchstens einmal. Wörter von `charge_state`: `starting`, `not_ready`, `waiting`, `charging`, `error`, `paused`; von `plug_state`: `free`, `cable`, `vehicle`. Der Wert ist die Stelle des Worts in dieser Reihenfolge, ab 0; ein unbekanntes Rohwort ist kein Messwert.
- `positive`: Pflicht bei `battery` (`charge` oder `discharge`) und `grid` (`import` oder `export`), sonst verboten. Es sagt, was ein positiver Wert am Gerät bedeutet.
- `direction`: die Richtung steht in einem zweiten Register: `register`, `positive_when[]`, `negative_when[]`. Der Betrag des Werts bekommt das Vorzeichen; ein unbekanntes Wort ist kein Messwert.
- `scale_register`: ein `s16`-Register mit der Zehnerpotenz, mit der der Wert multipliziert wird (SunSpec-Skalenfaktor). Das Gerät darf sie mit seiner Software ändern, darum wird sie gelesen statt angenommen. Ein Faktor außerhalb von -10 bis 10 (auch 0x8000, "nicht vorhanden") ist kein Messwert.
- `site_total`: nur bei `solar`. Der Wert ist die Summe der ganzen Anlage und kann Wechselrichter enthalten, die zusätzlich einzeln gelesen werden (Datenlogger, Speichersystem mit Zählung fremder Erzeuger). Wie er zählt, steht unter "Solar nie doppelt".
- `plus[]`: bis zu 3 weitere Registeradressen derselben Art, Typ, Wortreihenfolge und Skalierung, die zum Wert addiert werden (Zähler je Tarif). Nur für Zählerstände: Einheit `kWh` ohne `meaning`. Fehlt ein Teil, ist der Wert unbekannt.
- `no_value[]`: Rohwörter (vorzeichenlos, nach der Wortreihenfolge), mit denen das Gerät "kein Messwert" meldet. Der Wert fehlt dann, er ist nie 0. Bei `float64` ist `no_value` verboten; dort ist NaN kein Messwert.

Die Box liefert Werte mit Bedeutung in kW, Batterie Laden positiv, Netz Bezug positiv.
Die Slugs `power_kw`, `pv_power_kw`, `battery_power_kw`, `soc_pct`, `load_kw` und `grid_limit_kw` sind für die Standortmessung vergeben, `charge_state`, `plug_state`, `charge_current_l1_a` bis `charge_current_l3_a` für die Wallbox-Komponente.
`energy_kwh` ist der Bezugszählerstand; vergeben ist er nur in einem Profil mit `energy_total`, weil die Box ihn dort selbst bildet.

`detect` hat `port`, `unit_id`, 1 bis 4 `checks[]` (Zahl: `data_type` und `equals[]`; Text: `count`, `text` als Anfang und wahlweise `ends_with[]` mit höchstens 4 erlaubten Enden, Groß- und Kleinschreibung egal) und wahlweise `model` und `serial` als Textregister.
Alle Bedingungen müssen zutreffen.
Port und `unit_id` der Erkennung schlägt auch das Verbindungsformular vor.
Zwischen zwei Anfragen der Gerätesuche liegt eine Sekunde.

## FOX ESS: H3 Smart, P3 Smart, H3-M

Gelesen über Modbus TCP (Port 502, Unit-ID 247, hohes Wort zuerst).
Die Register stammen aus Forenkopien der „Modbus definition“ V1.05.04.00, gegengeprüft mit V1.05.03.00; offen sind die offizielle Unterlage, die Nutzungserlaubnis, die Mindestfirmware und die Fassung V1.05.05.00.
Erkannt werden nur Protokollfassungen V1.01 bis V1.05 (39000) mit passendem Modellnamen (39002); H1, H3 Pro, P3 Pro und ältere H3 bleiben außen vor.
Die Entladerichtung der Batterie (39237) steht in der Unterlage für Batterie 1 und 2; Laden und alle Werte sind an keinem echten Gerät bestätigt.

## Wer eine Baureihe wählen darf

Eine gesperrte Baureihe fehlt in der Geräteauswahl und in der Gerätesuche der Kunden, und die API legt damit keine Komponente an.
Plattform-Betreiber sehen und wählen sie weiterhin, um sie an echter Hardware zu prüfen.
Ein schon eingerichtetes Gerät bleibt bearbeitbar.

Die eine Einstellung dafür ist `customer_selectable` an der Vorlage, nicht im Profil, und gilt nach ihrer neuesten Fassung:

- gesetzt (`true` oder `false`): sie gilt.
- nicht gesetzt, Profil-Vorlage: wählbar erst mit einem bestandenen Prüfstand.
- nicht gesetzt, jede andere Vorlage: wählbar wie bisher.

Eine eingebaute Vorlage bekommt die Einstellung aus dem Katalog der Box (`customer_selectable`); die Einrichtungsseite der Box bietet ein gesperrtes Modell nicht an und lehnt es beim Speichern ab.

## Was in die Bilanz zählt

Eine Baureihe gilt als **neu**, solange `bench` keinen Eintrag mit `passed` hat.
Beim Einrichten einer neuen Baureihe beantwortet der Kunde die Frage "Stimmen die Werte mit der Anzeige am Gerät überein?".
Nach "Nein" steht auf der Anlage ein Hinweis, dessen Knopf "Werte vergleichen" das Bearbeiten mit dieser Frage öffnet.

| `vergleich` | neue Baureihe | geprüfte Baureihe |
|---|---|---|
| fehlt | zählt nicht | zählt |
| `ja` | zählt | zählt |
| `nein` | zählt nicht | zählt nicht |

Gezählt wird je Art der Komponente:

| Art | zählt |
|---|---|
| `battery-hybrid` | Solar, Speicher, Ladestand, Netz |
| `producer` | Solar |
| `grid-meter` | Netz |
| alle Verbraucher | nichts: sie stecken schon im Verbrauch |

Die gemessenen Werte selbst zeigt die Box in jedem Fall an der Komponente.
Eine `wallbox` meldet unter denselben Bedingungen ihre Werte unter den Kanälen der Komponente: `power_kw` (aus `charging_power`), `charge_current_l1_a` bis `charge_current_l3_a`, `energy_kwh`, `charge_state`, `plug_state`.
Wie eine Wallbox gesteuert wird, steht nicht im Profil, sondern im [Steuer-Datenblatt](../../../catalog/wallboxes/README.md).
Fehlt einer Bedeutung gerade ein Wert, ist ihre Summe unbekannt; eine Teilsumme wäre falsch.

## Solar nie doppelt

Eine Anlagensumme (`site_total`) wird nie zu Werten addiert, die dieselbe Anlage schon liefert:
Das erste Gerät mit Summe (Hybrid vor weiteren) trägt nur bei, was die Summe über Wechselrichter, weitere Quellen und eigene Erzeugung der Profil-Geräte hinaus zeigt.
Zusammen ergibt sich so der höhere von beiden Werten.

| sonst gelesen | Anlagensumme | Anlage zählt |
|---|---|---|
| nichts | 12 kW | 12 kW |
| ein Wechselrichter von zweien, 5 kW | 12 kW | 12 kW |
| alle Wechselrichter, 12 kW | 12 kW | 12 kW |
| ein Wechselrichter, den das Gerät nicht kennt, 5 kW | 12 kW | 12 kW, also 5 kW zu wenig |

Den letzten Fall kann die Box nicht vom zweiten unterscheiden; das Portal sagt es beim Einrichten.
Jedes weitere Gerät mit Summe trägt nur seine eigene Erzeugung bei.
Seine Komponente meldet als `pv_power_kw` nur diesen Beitrag, weil die Cloud die Komponenten addiert.
Ein Gerät kann neben der Summe seine eigene Erzeugung als zweiten `solar`-Wert ohne `site_total` nennen; für die Anzeige am Gerät gilt dann die Summe.

## Ablehnungen

`format`, `version`, `transport`, `gap`, `block`, `channel_count`, `channel_slug`, `register`, `scale`, `read_interval`, `meaning`, `positive`, `unit`, `states`, `meaning_twice`, `direction`, `no_value`, `site_total`, `plus`, `detect`, `bench`.
