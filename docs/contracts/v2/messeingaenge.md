# Messeingänge (MPP-Tracker)

Je Messeingang eines Wechselrichters liefert die Box Spannung (V), Strom (A) und Leistung (W) in einem gemeinsamen Format ans Portal.
Die Box liest nur, sie schreibt nichts an den Wechselrichter.

Die Zuordnung steht in [`messeingaenge.json`](./messeingaenge.json).
Der Test `catalog/measurement-points/tests/test_messeingaenge.py` bindet sie an den Katalog.

## Format

- Ein Eingang ist ein Messpunkt je Wert des Katalogs (`point_key`), kein eigener Datentyp.
  Die Werte laufen den Weg jedes Messpunkts: Messplan, Messweg der Box, `edge/measurements/samples`, Ingest, `device_measurement_sample`.
- Der Takt ist 60 Sekunden (`takt_s`); der Mindesttakt jedes Punkts liegt darunter oder gleich.
- Der Eingang zählt ab 1 (Deye, Huawei, KOSTAL) oder ab 0 (`[n]` in KACO-Hybrid und SunSpec); `von` und `bis` nennen den Bereich.
- Das Portal wählt die Punkte aus (Messauswahl); die Box liest nur gewählte Punkte.
  Wie viele Eingänge ein Gerät hat, sagen die Zählpunkte `anzahl` (Huawei: Zahl der Strings 30071, Tracker 30072) oder die Erkennung (SunSpec: Zahl der Module); das Portal wählt nie mehr Eingänge, als das Gerät nennt.

- `wort` ist, wie das Portal den Eingang nennt: `String` nur, wo das Gerät je String misst (Huawei), sonst `Eingang`.
- `ohne_anzahl_bis` gilt, wo weder `bis` noch ein Zählpunkt die Zahl nennen (KACO-Hybrid: zwei Eingänge).
- Die API liest eine byte-gleiche Kopie (`services/api/src/main/resources/messeingaenge.json`, `StringVertragTest`).
  Was aus den Werten folgt, steht in [`string-befund.md`](./string-befund.md).

## Leistung

- `gemessen`: das Gerät liefert die Leistung des Eingangs (Deye, KOSTAL, SunSpec 160).
- `spannung_mal_strom`: das Gerät hat kein Leistungsregister je Eingang (Huawei, KACO-Hybrid).
  Das Portal rechnet Spannung mal Strom desselben Takts; die Box erfindet keinen Wert.
- Beim Deye hybrid_3p hängt die Skala der Leistung an einer Bedingung des Geräts; ist sie unbekannt, bleibt `decoded` aus (Rohwert ohne Umrechnung).

## Unbekannt ist nicht null

Ein Wert, den das Gerät nicht lieferte (Block abgewiesen, Eintrag fehlt, Skalenfaktor „nicht umgesetzt“ -32768), erzeugt keinen Messwert.
Es gibt kein `0` als Ersatz.

## Nur Summe

Eine Familie, die nur die Summe kennt, hat keine Eingangspunkte: `kaco_serial`, `kaco_http` und `fronius_solar_api`.
Ein Fronius ohne SunSpec-Modell 160 (der Eco) lehnt die Tracker-Punkte mit `driver_unavailable` ab.
Der Test prüft, dass diese Familien nie Punkte bekommen, die wie ein Eingang aussehen (`pvN`, `[n]`, `module`).

## Quellen

Die Register von Huawei (30071, 30072, 32016 ff.) stehen im Katalog mit Quelle und Stand (`source_url`, `source_revision` der Familie `huawei_sun2000_luna`).
Die KOSTAL-Werte lesen die dxs-Ids (DC1 bis DC3) aus `edge-app/nodered/KOSTAL.md` §7.1; eine Zeile der Antwort wird über ihre `dxsId` gefunden, nie über ihre Stelle.
SunSpec-Werte sind mit dem Skalenfaktor desselben Takts skaliert (`DCV_SF`, `DCA_SF`, `DCW_SF`).

## Budget

Ein Gerät mit 24 Eingängen (Huawei, Spannung und Strom) liefert 48 Werte je Minute, ein Deye hybrid_3p mit 8 Eingängen 24.
Der Test hält jede Familie unter der Warnschwelle der Box von 120 Werten je Minute ([Budgetvertrag](./measurement-budget-vectors.json)).

## Gleich auf allen drei Boxen

Docker-Box (Node-RED) und Edge Light/Edge Industrie (Go-Kern) lesen dieselben Punkte durch dieselben Vektoren (`edge-app/nodered/measurements/measurement-driver-vectors.json` und die Plan- und Laufzeitvektoren).
Das Lesen mit dem Skalenfaktor, der dxs-Zugriff über die Id und die Wartezeit nach dem Verbinden an einem Huawei-Dongle sind auf beiden Wegen in Tests belegt.
