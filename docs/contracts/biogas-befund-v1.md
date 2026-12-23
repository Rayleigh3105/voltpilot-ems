# Biogas-Befund v1

Der Biogas-Befund-Dienst der API bewertet jede Minute je Anlage mit einem BHKW-Motor, ob ein Motor unerklärt steht, ob der Gasspeicher voll läuft oder fast leer ist und ob die Anlage eine Sammelstörung meldet.
Er liest nur das Erzeuger-Registerbild v1 (Zustand und Bits je Motor, Anlagenbits, Füllstand `speicher_fuellstand`, Quelle und Höhe der Grenze) und schreibt nur Befunde in die Tabelle `biogas_befund`; eine Zeile gibt es nie für „in Ordnung".
Die Regeln stehen in `BiogasBefundRegel.java`, ihre Vektoren in [biogas-befund-vectors.json](biogas-befund-vectors.json); `BiogasBefundRegelTest` liest die Datei.
Ein Befund ist eine zusätzliche Meldung von VoltPilot; er ist keine Sicherheitseinrichtung und ersetzt weder den Störmelder noch den Alarmplan der Anlage.

## Nie bewerten

Geprüft wird in dieser Reihenfolge, der erste Treffer gilt (Grund im Vektor): `lage` (Lage der Anlage nicht „aktuell"; sie ist die einzige Quelle für den Datenstand), `daten` (Zustand, Bits oder Quelle unbekannt, Werte der Steuerung nicht gültig, Lücke in der Minutenreihe).
Unbekannt ist keine Null.
Ein nicht bewerteter Lauf lässt einen offenen Befund unverändert; ein Befund ohne Bestätigung seit 6 Stunden gilt als erledigt.

## Motor steht

Ein Befund entsteht, wenn der Motor fünf Minuten hintereinander in einem der Zustände aus, bereit oder Störung ist und nichts ihn hält.
Es hält (Grund, in dieser Reihenfolge): `not_aus` (Zustand Not-Aus, Anlagenbit `not_aus_vor_ort`, Quelle der Grenze Not-Aus), `wartung` (Zustand Hand/Wartung, Motorbits Hand oder Wartung, Anlagenbits Hand oder Wartung, Quelle Hand), `halt` (Vorgabe des Netzbetreibers oder Direktvermarkter-Betrieb am Motor; Grenze von Netzbetreiber oder Direktvermarkter unter 20 % der installierten Leistung, ohne Wert im Zweifel Halt), `gas_leer` (Bit `gasspeicher_leer` oder Füllstand unter 10 %), `kein_soll` (Soll 0).
Mit gültigem Füllstand heißt der Befund `motor_steht` („obwohl Gas da ist", Dringend), ohne Gasspeicher-Signal `motor_steht_ohne_grund` („Motor steht ohne erkannten Grund", Warnung).
Der Verlust in kWh ist Soll mal Dauer seit dem Beginn; ohne Soll `null`.
Euro folgt mit VOE-100, die Tabelle hat dafür keine Spalte.
Läuft der Motor wieder, endet der Befund.

## Gasspeicher läuft voll

Ab 90 % und einem Anstieg von mindestens 1 Prozentpunkt in 30 Minuten (Warnung, `biogas.gasspeicher_voll`); steht dabei ein Motor, ist es Dringend (`biogas.gasspeicher_voll_motor_steht`).
Beide Wertarten lesen denselben Befund, weil die Dringlichkeit je Meldung fest ist.
Ein offener Befund schließt erst unter 85 %.
„Voll in etwa" ist der Rest bis 100 % bei gleichem Anstieg, auf 5 Minuten aufgerundet; über einem Tag oder ohne Anstieg wird keine Zeit genannt.
Ohne Wert von vor 30 Minuten wird nicht bewertet (Grund `trend`).

## Gasspeicher fast leer

Zehn Minuten hintereinander unter 10 % (mindestens 8 von 10 Minuten mit Wert), Hinweis ohne Mail, `biogas.gasspeicher_fast_leer`.
Ein offener Befund schließt ab 15 %.

## Sammelstörung

Das Anlagenbit `sammelstoerung` drei Minuten hintereinander, Warnung, `biogas.sammelstoerung`.

## Meldungen

Die sechs Wertarten (Leserart `biogas_befund`) gehören nach der Regel des Modul-Katalogs zum Modul `erzeuger-vermarktung`.
Meldewege sind Mail und Push; Hinweise gehen nur als Push.
Die Vertretung greift bei Dringend nach 30 Minuten wie bei den Direktvermarktungs-Meldungen.
Ein Motorbefund unterdrückt `direktvermarktung.anlage_folgt_nicht` für die Anlage: der Leser liefert dann „unbekannt", das hält einen aktiven Alarm und löst keinen neuen aus.
Der Direktvermarkter-Leser kennt den Motor nicht, die Unterdrückung gilt deshalb je Anlage und nicht je Motor.

## Probewoche

Die ersten 7 Tage nach der Einrichtung der Anlagensteuerung gehen die ab Werk gesäten Meldungen nur an die Person, die die Steuerung eingerichtet hat.
Am achten Tag gelten die Rollen ab Werk; der Wechsel steht als `bis` und `ab` in der Empfängerliste, ein Auftrag dafür ist nicht nötig.

## Tabelle und Route

`biogas_befund` gehört dem Mandanten (Rechte für die App-Rolle, RLS und `FORCE ROW LEVEL SECURITY`).
Je Anlage, Art und Einheit gibt es höchstens einen offenen Befund.
`GET /api/v1/sites/{siteId}/biogas-befunde` liefert die aktuellen Befunde für die Kachel Motoren im Cockpit; eine fremde Anlage ist 404.
Die Dienste werten nur die erste Anlagensteuerung mit einem BHKW-Motor aus.
