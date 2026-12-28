# Strings und Anomalien: die Regeln

Modul `strings-anomalien` (nur Industrie).
Verglichen wird nie ein String mit einem anderen, sondern jeder mit seinem eigenen üblichen Anteil an der Summe, damit ein Ost-West-Dach keinen Fehler meldet.

Die Messeingänge je Familie stehen in [`messeingaenge.md`](./messeingaenge.md).
Die Regeln rechnet `StringRegel` (API), die Vektoren sind [`string-befund-vectors.json`](./string-befund-vectors.json) und `StringRegelTest`.

## Werte

- Quelle ist `device_measurement_sample`, nie `telemetry_v2`.
- Die Leistung eines Eingangs ist gemessen, wo das Gerät sie liefert, sonst Spannung mal Strom desselben Fensters.
- Bewertet wird in Fenstern von 5 Minuten; ein Eingang ohne Wert fehlt im Fenster und ist nie 0.

## Genug Sonne

- Ein Fenster zählt, wenn alle an dem Tag gemeldeten Eingänge einen Wert haben und ihre Summe mindestens 20 % der höchsten Summe (und 0,5 kW) erreicht.
- Kennt die Anlage ihre Lage, steht die Sonne dabei mindestens 10° hoch.
- Viertelstunden mit geplanter Abregelung zählen nicht.
- Ein Tag zählt ab 60 Minuten solcher Fenster.

## Gelernt

Der übliche Anteil eines Eingangs ist der Median seiner Tagesanteile über die letzten 14 gültigen Tage vor dem Bewertungsfenster, an denen kein Befund offen war.
Unter 7 Tagen wird nichts als schwach gemeldet.
Ein Eingang unter 3 % Anteil gilt als unbelegt.

## Befunde

| Art | Öffnet | Schließt |
|---|---|---|
| `schwach` | an 3 gültigen Tagen in Folge unter 80 % dessen, was die anderen erwarten lassen (Median der anderen) | ein gültiger Tag ab 90 % |
| `tot` | drei Fenster in Folge unter 2 % des Erwarteten, sofort; ein Tag Lernzeit genügt; nicht bei Frost oder Abregelung | ein Fenster ab 20 % |

Beim Öffnen werden die gelernten Anteile im Befund festgehalten; er wird gegen sie bewertet, solange er offen ist.
Ohne neue Werte bleibt ein Befund offen: eine Lücke ist keine Entwarnung.

## Wo es erscheint

- `GET /api/v1/sites/{siteId}/strings`: je Wechselrichter die Eingänge, die Befunde und deren letzte 7 Tage.
  Eine Familie, die nur eine Summe kennt, meldet `stand: nur_summe` und keine Eingänge.
- `GET /api/v1/strings/befunde`: die offenen Befunde aller sichtbaren Anlagen.
- Überwachung: Wertart `pv.string_auffaellig` (ab Werk, Teil von Alarme) und der Messkanal `eingang_<n>_kw` der Wertart `geraet.messwert`.

## Grenzen

- Ein String, der schon vor dem ersten Lerntag nichts lieferte, ist von einem unbelegten Eingang nicht zu unterscheiden.
- Deye, KOSTAL, SunSpec und KACO melden Eingänge (MPP-Tracker), keine Strings; hängen zwei Strings an einem Eingang, sagt die Fläche „Eingang“.
- Ein Ausfall einzelner Module oder eine Begrenzung im Wechselrichter selbst, die nur einen Eingang trifft, sieht wie Verschattung aus.
