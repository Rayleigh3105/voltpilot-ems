# Gerätestörungen: Stör- und Zustandswörter der Wechselrichter

Status: v1, additiv.
Kein bestehender Vertrag ändert sich.
Dateien: [geraete-stoerung.json](geraete-stoerung.json) (die Wörter), [geraete-stoerung-vectors.json](geraete-stoerung-vectors.json) (Vektoren), Klartext-Tabelle `services/api/src/main/resources/geraetemeldungen/tabelle.json`.

## 1. Was die Box tut

Die Box liest je Wechselrichter die Stör- und Zustandswörter des Herstellers.
Sie liest nur, sie schreibt nie an einen Wechselrichter und spielt keine Firmware auf.
Die Wörter sind gewöhnliche Katalogpunkte der Messdatenstrecke (`aggregation_kind` `bitfield` oder `state`), im Takt von 60 Sekunden.
Es gibt keine eigene Nachricht und kein neues Thema.

Familien und Wörter (Quelle: `geraete-stoerung.json`):

| Familie | Wörter |
|---|---|
| Deye | `device-alarm`, `device-fault`, `device-state` je Familie (Hybrid 1P/3P, Mikro, String) |
| SunSpec | Modelle 101-103 und 111-113: `evt1`, `evt2`, `evtvnd1` bis `evtvnd4`; Modell 160: `evt` |
| KACO | `error` (HTTP, Hybrid und Strang) |
| KOSTAL | `inverter-state` |
| Huawei | `alarm-1` bis `alarm-3` (32008 bis 32010), `device-status` (32089) |

Nicht gelesen: KACO `status` (nur in der seriellen Familie, die keine Box liest), SunSpec 160 `dcevt` je Modul (ändert sich mit der Modulzahl und würde das Budget sprengen).

## 2. Jeder Wechsel ist ein Ereignis

Der Wechsel eines Worts entsteht aus zwei aufeinanderfolgenden Messwerten desselben Punkts und wird beim Schreiben in `device_measurement_event` festgehalten (`bitfield_change`, `state_change`).
Der erste Wert eines Punkts ist kein Wechsel.
Die Box selbst sendet kein Ereignis dafür; das Vokabular der Box-Ereignisse (`mqtt-events-2.1`) bleibt unverändert.

## 3. Budget

Alle Wörter eines schwersten Geräts (SunSpec Modell 103: 6, Deye: 3) liegen bei 6 und 3 Werten je Minute und damit weit unter der weichen Grenze von 120 Werten je Minute ([measurement-budget-vectors.json](measurement-budget-vectors.json)).
Der Server legt die Wörter nur in den Messplan, solange der Plan unter dieser Grenze bleibt.

## 4. Vom Wort zum Code

Ein Wort wird als vorzeichenlose Zahl gelesen, nach `wortfolge` der Wörter (`little`: das niedrige Register zuerst, Deye und KOSTAL; `big`: SunSpec, Huawei).
Art `bitfield`: jedes gesetzte Bit ist ein Code (Bit 0 ist Code 0); 0 heißt: keine Meldung.
Art `state`: der Wert selbst ist der Code.
SunSpec: lauter gesetzte Bits in der Breite des Worts (0xFFFF, 0xFFFFFFFF) ist der Wert "nicht implementiert" der Wörter EvtVnd (optional) und Evt2 (reserviert); er löst keine Meldung aus und gilt als gelesen, nicht als Störung.
Ein Wert, den der Server nicht sicher lesen kann (Güte nicht gut, veraltet), ist unbekannt und nie "keine Meldung".

## 5. Klartext

Die Tabelle je Familie liefert für Code und Wort Titel, Ursache, nächsten Schritt und Lage (`ok`, `hinweis`, `stoerung`), dazu den Herstellertext aus der Quelle.
Jede Familie nennt ihre Herkunft.
Ein Code ohne Eintrag zeigt Herstellertext (soweit bekannt) und Code, nie einen geratenen Klartext.
Ein Zustandswort ohne Tabelle (Huawei `device-status`) wird nicht als Meldung gewertet, weil ohne Bedeutung kein Normalzustand erkennbar ist.
Ein unbekannter Zustand einer vorhandenen Tabelle ist ein Hinweis, ein unbekanntes gesetztes Bit eine Störung.

## 6. Huawei: Stand des Abgleichs

Die offiziellen Beschreibungen (Solar Inverter Modbus Interface Definitions V3.0, 2023-01-17; SUN2000MB V200R023C10, 2024-02-01) bestätigen Adresse, Typ und Länge der vier Register.
Die Bedeutung der Bits und Werte steht dort nur als Verweis auf Beiblätter, die nicht Teil der Dokumente sind.
Darum zeigt die Karte für Huawei den Code ohne Klartext.
Die Quelle steht in `catalog/measurement-points/sources/builtin/inverter-runtime.json` (`source_revision` der Familie).

## 7. Katalogstand

Die Huawei-Punkte erhöhen den Laufzeitkatalog auf 2026.12.22.1.
Wie bei jeder Erhöhung liefert der Server die Pläne im neuen Stand aus; eine Box mit älterem Katalog lehnt sie ab, behält ihren letzten Plan und liest die neuen Wörter erst nach dem Update der Box.
Der Server legt Wörter nur für Geräte in den Plan, deren Familie die Box heute liest.

## 8. Vektoren

`dekodieren`: Register der Box, Rohwert und Wert, Codes (Go: `edge-app/core/internal/messwerte/geraete_stoerung_test.go`, Node: `measurement-stoerung.test.js`, Java: `GeraeteStoerungVektorenTest`).
`klartext` und `aktiv`: was die Tabelle und die Wertung liefern (Java).
