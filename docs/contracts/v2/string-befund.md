# Strings und Anomalien: die Regeln

Modul `strings-anomalien` (nur Industrie).
Kein String wird am Wert eines anderen gemessen, sondern an seinem eigenen üblichen Anteil, damit ein Ost-West-Dach oder verschieden lange Strings keinen Fehler melden.

Die Messeingänge je Familie stehen in [`messeingaenge.md`](./messeingaenge.md).
Die Regeln rechnet `StringRegel` (API), geprüft von `StringRegelTest` gegen [`string-befund-vectors.json`](./string-befund-vectors.json) und [`string-spannung-vectors.json`](./string-spannung-vectors.json).

## Werte

- Quelle ist `device_measurement_sample`, nie `telemetry_v2`.
- Die Leistung eines Eingangs ist gemessen, wo das Gerät sie liefert, sonst Spannung mal Strom desselben Fensters.
- Bewertet wird in Fenstern von 5 Minuten mit kW, Volt und Ampere je Eingang; ein fehlender Wert fehlt und ist nie 0.

## Genug Sonne

- Ein Fenster zählt, wenn alle an dem Tag gemeldeten Eingänge eine Leistung haben und ihre Summe mindestens 20 % der Nennleistung (und 0,5 kW) erreicht.
- Die Nennleistung ist die Summe der PV-Einheiten, die nur an diesem Wechselrichter hängen, sonst die Angabe an der Komponente.
  Ist keine bekannt, gilt die höchste gesehene Summe.
- Kennt die Anlage ihre Lage, steht die Sonne dabei mindestens 10° hoch.
- Viertelstunden mit geplanter Abregelung zählen nicht.
- Ein Tag zählt ab 60 Minuten solcher Fenster.
- Die Spannung eines Tages zählt nur aus Fenstern, in denen alle stromführenden Eingänge Strom führen: eine Leerlaufspannung sagt nichts über die Module.

## Gelernt

Der übliche Anteil eines Eingangs ist, getrennt für Leistung, Strom und Spannung, der Median seiner Tagesanteile über die letzten 14 gültigen Tage vor dem Bewertungsfenster.
Tage mit einem offenen Befund derselben Größe zählen nicht mit.
Hinweise brauchen mindestens 7 Lerntage.
Ein Eingang unter 3 % Anteil gilt als unbelegt.

## Befunde

„Die anderen“ ist der Median der übrigen Eingänge, jeweils gemessen an deren eigenem Anteil; ausgefallene Eingänge zählen nicht mit.

| Art | Öffnet | Schließt | Meldung |
|---|---|---|---|
| `offen` | drei Fenster in Folge Spannung, aber unter 0,1 A, während die anderen mindestens 1 A führen | ein Fenster mit Strom und mindestens 20 % der erwarteten Leistung | `pv.string_auffaellig`, Warnung |
| `kurzschluss` | drei Fenster in Folge Spannung unter 10 % der anderen, während diese mindestens 1 A führen | wie `offen` | `pv.string_auffaellig`, Warnung |
| `strom` | an 3 gültigen Tagen in Folge Stromanteil unter 80 % bei normaler Spannung | ein gültiger Tag ab 90 % | `pv.string_hinweis`, Hinweis |
| `spannung` | an 3 gültigen Tagen in Folge Spannung mehr als 4 % unter dem gelernten Verhältnis | ein gültiger Tag ab 98 % | `pv.string_hinweis`, Hinweis |

- Ausfälle brauchen genug Sonne, aber nur einen Lerntag; bei Frost (bis 0,5 °C) oder Abregelung öffnet keiner.
- Ein Ausfall ersetzt einen offenen Hinweis am selben Eingang.
- Beim Öffnen werden die gelernten Anteile im Befund festgehalten.
  Ein Hinweis wird gegen die festgehaltene Größe bewertet, solange er offen ist.
- Ohne neue Werte bleibt ein Befund offen: eine Lücke ist keine Entwarnung.

## Wo es erscheint

- `GET /api/v1/sites/{siteId}/strings`: je Wechselrichter die Eingänge mit Leistung, Strom und Spannung, die Befunde und deren letzte 7 Tage.
  Eine Familie, die nur eine Summe kennt, meldet `stand: nur_summe` und keine Eingänge.
- `GET /api/v1/strings/befunde`: die offenen Befunde aller sichtbaren Anlagen.
- Überwachung: die Wertarten `pv.string_auffaellig` und `pv.string_hinweis` (ab Werk, Teil von Alarme) und der Messkanal `eingang_<n>_kw` der Wertart `geraet.messwert`.

## Grenzen

- Ein String, der schon vor dem ersten Lerntag nichts lieferte, ist von einem unbelegten Eingang nicht zu unterscheiden.
- Deye, KOSTAL, SunSpec und KACO melden Eingänge (MPP-Tracker), keine Strings; hängen zwei Strings an einem Eingang, sagt die Fläche „Eingang“.
- Ein Ausfall einzelner Module oder eine Begrenzung im Wechselrichter selbst, die nur einen Eingang trifft, kann wie Verschattung aussehen.
