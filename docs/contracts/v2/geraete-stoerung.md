# Gerätestörungen: Stör- und Zustandswörter der Wechselrichter und Motorsteuerungen

Status: v1, additiv.
Kein bestehender Vertrag ändert sich.
Dateien: [geraete-stoerung.json](geraete-stoerung.json) (die Wörter), [geraete-stoerung-vectors.json](geraete-stoerung-vectors.json) (Vektoren), Klartext-Tabelle `services/api/src/main/resources/geraetemeldungen/tabelle.json`.

## 1. Was die Box tut

Die Box liest je Wechselrichter die Stör- und Zustandswörter des Herstellers; die vier Fehlercodes der Motorsteuerung liest sie als Teil des Biogas-Bilds (§9).
Sie liest nur, sie schreibt nie an einen Wechselrichter oder eine Motorsteuerung und spielt keine Firmware auf.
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
| easYgen (Motorsteuerung) | `fehler1` bis `fehler4` je Motorblock des Biogas-Bilds (§9), dazu `einheit` |

Nicht gelesen: KACO `status` (nur in der seriellen Familie, die keine Box liest), SunSpec 160 `dcevt` je Modul (ändert sich mit der Modulzahl und würde das Budget sprengen).

## 2. Jeder Wechsel ist ein Ereignis

Der Wechsel eines Worts entsteht aus zwei aufeinanderfolgenden Messwerten desselben Punkts und wird beim Schreiben in `device_measurement_event` festgehalten (`bitfield_change`, `state_change`).
Der erste Wert eines Punkts ist kein Wechsel.
Die Box selbst sendet kein Ereignis dafür; das Vokabular der Box-Ereignisse (`mqtt-events-2.1`) bleibt unverändert.

## 3. Budget

Alle Wörter eines schwersten Wechselrichters (SunSpec Modell 103: 6, Deye: 3) liegen bei 6 und 3 Werten je Minute und damit weit unter der weichen Grenze von 120 Werten je Minute ([measurement-budget-vectors.json](measurement-budget-vectors.json)).
Der Server legt die Wörter nur in den Messplan, solange der Plan unter dieser Grenze bleibt.
Die Fehlercodes eines Motorblocks (vier Zustandswerte und die Einheit, 60 s) kommen zu den Werten des Biogas-Bilds und folgen dem Budget des Bilds.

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
Bei SunSpec zählen nur Modelle, aus denen schon ein Wert eines Punkts der Komponente gespeichert ist (`first_sample`).
Dass die Box einen Punkt angenommen hat, reicht nicht: sie nimmt auch Punkte eines Modells an, das das Gerät nicht hat.

## 8. Vektoren

`dekodieren`: Register der Box, Rohwert und Wert, Codes (Go: `edge-app/core/internal/messwerte/geraete_stoerung_test.go`, Node: `measurement-stoerung.test.js`, Java: `GeraeteStoerungVektorenTest`).
`klartext` und `aktiv`: was die Tabelle und die Wertung liefern (Java).

## 9. Motorsteuerungen (easYgen)

Das Biogas-Bild ([biogas-bild.md](biogas-bild.md) §7) liefert je Motorblock vier Fehlercodes `fehler1` bis `fehler4` (Takt 60 s, gedeckt durch `fehler_gueltig`).
Der Vertrag führt sie als Vorlagenwörter `biogas.m[*].fehler1` bis `fehler4` (`vorlage`, `hoechstens` 4) der Familie `easygen`; alle vier teilen die Tabelle `easygen`/`fehler` (`tabelle_wort`).
Code 0 heißt kein Fehler (`ruhewert`), ein fehlender oder ungültiger Wert ist unbekannt, nie 0.
`zuordnung` nennt `biogas.m[*].einheit`: Sie ordnet die Meldung dem Motor der Seite zu (`block`, `einheit` der Meldung).
Ohne frische Einheit bleibt die Meldung ohne Motor.
Der Server legt Motorwörter nur für Blöcke in den Plan, die der Plan der Komponente schon enthält.

**Quelle.** Woodward easYgen-3000 Package P1 (37225D, SW 1.10xx) und Package P2 (37416B, SW 1.12xx/1.13xx), Anhang „Alarm Messages“, Meldetext und ID.
Aufgenommen ist nur eine ID, deren Text in beiden Handbüchern gleich lautet; [geraete-stoerung-easygen-quelle.json](geraete-stoerung-easygen-quelle.json) ist das Quellenblatt, ein Test bindet den Herstellertext der Tabelle daran.
Titel, Ursache, Rat und Lage sind eine Übersetzung und Einschätzung von VoltPilot; der Rat weist nie an, am Motor oder an Sicherheitseinrichtungen zu arbeiten.
Die Zustandsmeldungen der Ablaufsteuerung (132xx) sind keine Fehler und zeigen nur den Code.

**Annahme.** Die vier Wörter tragen die easYgen-Meldungs-IDs der aktuell anliegenden Alarme; die SPS schreibt sie.
Das stimmt mit der SPS-Seite (Teil biogas-sps) ab.

**XT-Reihe.** Verglichen mit den Handbüchern B37580 (Revision P, 3400XT-P1/3500XT-P1, Release 2.17-0) und B37581 (Revision N, P2), Anhang „Alarm Messages“; beide führen je ID denselben Text.
Von den 149 IDs haben 121 denselben Text, 5 unterscheiden sich nur in der Zeichensetzung (2262, 2263, 2924, 2934, 3124), 19 haben einen kürzeren Standardtext gleicher Bedeutung (10014, 10015, 10060, 16360 bis 16376), und 4 kommen in der XT-Liste nicht vor (2664, 2944, 4064, 10017).
Keine ID bedeutet bei der XT etwas anderes; der XT-Text steht je ID im Quellenblatt unter `xt`.

**Nicht abgeglichen.** Das Biogas-Bild nennt den Reglertyp nicht, deshalb gilt `easygen` für alle Motorblöcke; eine zweite Reglerfamilie braucht eine Auswahl oder eine neue Nebenversion.
Eine Box mit älterem Katalog liest die Wörter erst nach dem Update; die Freigabe der Boxen steht bei den Gerätestörungen allgemein aus.
