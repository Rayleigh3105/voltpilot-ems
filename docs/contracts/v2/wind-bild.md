# VoltPilot-Registerbild Wind v1

Das Wind-Bild ist ein Eingangsregister-Bild der Anlagensteuerung eines Windparks, ab Register 4000.
Es trägt die Werte des Parks und je Windrad einen Block, für bis zu 20 Windräder.
Das Erzeuger-Bild v1 ([Erzeuger-Registerbild](erzeuger-registerbild.md)) liegt weiter ab Register 0 und kennt seit 1.1 die Anlagenart 4 `wind` und die Art 3 `windrad`.
Es trägt höchstens 10 Einheiten; die Werte je Windrad stehen in diesem Bild.
Die Box liest nur und schreibt nie in die Steuerung, nie an den Parkregler, nie an ein Windrad.

Maschinenlesbare Fälle: [`wind-bild-vectors.json`](wind-bild-vectors.json), erzeugt von [`tools/wind_bild_vektoren.py`](tools/wind_bild_vektoren.py) mit eigener Kodierung und eigenem Leser.
Go-Leser: `edge-app/core/internal/windbild`, Java-Zwilling: `com.voltpilot.api.wind.WindBild`, Prüfung in TypeScript: `frontend/portal/src/windBild.test.ts`.
Alle prüfen dieselbe Vektordatei; Vertrag, Vektoren und Leser ändern sich gemeinsam.

## 1. Grundsätze

1. Funktionscode 4 (Eingangsregister), Wörter zu 16 Bit, bei 32-Bit-Werten zuerst das höherwertige Wort.
2. Unbekannt ist ein eigener Wert, nie 0: das Typ-Maximum (U16 `0xFFFF`, U32 `0xFFFFFFFF`, S32 `0x7FFFFFFF`).
3. Ein Gültig-Bit deckt die Werte, die es nennt. Steht das Bit auf 0, ist jeder gedeckte Wert unbekannt, was in den Wörtern darunter steht.
4. Ein Wert, der das Typ-Maximum trägt, ist auch bei gesetztem Bit unbekannt. `-1` in einem S32-Feld ist ein Wert.
5. Ein Bild ist ganz oder gar nicht lesbar. Fehlt eine angekündigte Antwort, gibt es keine halben Werte.
6. Die Größe des Bilds bestimmt der Kopf. Ein Leser fragt nie mehr Blöcke an, als der Kopf nennt.
7. Die Box liest einmal je Minute, in Anfragen bis 125 Wörter, und meldet unter 120 Werten je Minute.

## 2. Aufbau

| Abschnitt | Start | Wörter | Anzahl |
|---|---:|---:|---|
| Kopf | 4000 | 10 | 1 |
| Park | 4010 | 20 | 1 |
| Windrad | 4030 + 16·(n − 1) | 16 | 0 bis 20 |

Windräder zählen ab 1 (`wind.rad[1]` liegt ab 4030, `wind.rad[20]` ab 4334).

## 3. Kopf (4000 bis 4009)

| Wort | Inhalt |
|---:|---|
| 4000 bis 4001 | Signatur `0x5650 0x5749` („VP“ „WI“) |
| 4002 bis 4003 | Prüfwert `0x0102 0x0304`: zeigt die Wortfolge, höherwertiges Wort zuerst |
| 4004 | Version: Hauptversion im oberen, Nebenversion im unteren Byte (`0x0100` = 1.0) |
| 4005 | Anzahl Windräder, 0 bis 20 |
| 4006 bis 4007 | frei |
| 4008 | Herzschlag |
| 4009 | Gültig-Wort des Parks: Bit 0 `werte_gueltig`, Bit 1 `energie_gueltig`, Bit 2 `vorgabe_netzbetreiber_gueltig`, Bit 3 `vorgabe_direktvermarkter_gueltig` |

## 4. Park (4010 bis 4029)

| Versatz | Feld | Typ | Einheit | Faktor | Takt | Bei Änderung | Gedeckt durch |
|---:|---|---|---|---:|---:|---|---|
| 0 | `leistung` | S32 | W |  | 60 s |  | `werte_gueltig` |
| 2 | `moegliche_leistung` | U32 | W |  | 60 s |  | `werte_gueltig` |
| 4 | `wind` | U16 | m/s | 0,1 | 60 s |  | `werte_gueltig` |
| 5 | `vorgabe_netzbetreiber` | U16 | % | 0,1 | 60 s |  | `vorgabe_netzbetreiber_gueltig` |
| 6 | `vorgabe_direktvermarkter` | U16 | % | 0,1 | 60 s |  | `vorgabe_direktvermarkter_gueltig` |
| 8 | `energie` | U32 | kWh | 10 | 300 s |  | `energie_gueltig` |

Die Versätze 7 und 10 bis 19 sind frei.
Die Leistung ist die Abgabe des Parks in Watt; negativ heißt Bezug (Eigenverbrauch bei Stillstand).
Die mögliche Leistung ist, was der Park beim aktuellen Wind ohne Begrenzung abgeben könnte, so wie der Parkregler sie nennt.
Die beiden Vorgaben sind die Rückmeldung des Reglers darüber, welche Begrenzung des Netzbetreibers und des Direktvermarkters gerade wirkt, in Prozent der Nennleistung (1000 = 100,0 %, also keine Begrenzung).
Sie sind Anzeige: die Box gibt keine Vorgabe und schreibt keine.
Die Energie ist ein Zähler in Schritten von 10 kWh.

## 5. Windrad (4030 + 16·(n − 1))

| Versatz | Feld | Typ | Einheit | Faktor | Takt | Bei Änderung | Gedeckt durch |
|---:|---|---|---|---:|---:|---|---|
| 0 | `leistung` | S32 | W |  | 60 s |  | `werte_gueltig` |
| 2 | `moegliche_leistung` | U32 | W |  | 60 s |  | `werte_gueltig` |
| 4 | `wind` | U16 | m/s | 0,1 | 60 s |  | `werte_gueltig` |
| 5 | `zustand` | U16 |  |  | 60 s | ja | `zustand_gueltig` |
| 6 | `stoerung` | U32 |  |  | 60 s | ja | `stoerung_gueltig` |
| 8 | `energie` | U32 | kWh | 10 | 300 s |  | `energie_gueltig` |
| 10 | `grund` | U16 |  |  | 300 s | ja | `zustand_gueltig` |

Wort 11 des Blocks ist sein Bitfeld: Bit 0 `werte_gueltig`, Bit 1 `zustand_gueltig` (deckt `zustand` und `grund`), Bit 2 `stoerung_gueltig`, Bit 3 `energie_gueltig`.
Die Versätze 7 und 12 bis 15 sind frei.
`stoerung` ist die Störungsnummer des Herstellers; 0 heißt keine Störung und ist ein gültiger Wert.
Was eine Nummer bedeutet, steht nicht in diesem Vertrag.

## 6. Zustände und Gründe

Beide Listen sind geschlossen.
Eine Zahl außerhalb der Liste liefert keinen Wert (Grund `fremd`).

| Zahl | `zustand` |
|---:|---|
| 1 | `laeuft` (läuft) |
| 2 | `wartet_auf_wind` (wartet auf Wind) |
| 3 | `begrenzt` |
| 4 | `wartung` |
| 5 | `geplanter_halt` (mit Grund) |
| 6 | `stoerung` (Störung) |
| 7 | `keine_daten` |

0 ist absichtlich kein Zustand: ein genullter Block liest sich nie als einer.
`keine_daten` ist eine Aussage der Steuerung (sie erreicht das Windrad nicht); die übrigen Werte des Blocks sind dann nicht gültig.

| Zahl | `grund` |
|---:|---|
| 0 | `keiner` |
| 1 | `schattenwurf` |
| 2 | `fledermaus` |
| 3 | `eis` |
| 4 | `sturm` |
| 5 | `netzbetreiber` |
| 6 | `direktvermarkter` |
| 7 | `sonstiger` |

Der Grund begleitet `geplanter_halt` und `begrenzt`; bei den anderen Zuständen steht `keiner`.

## 7. Bitfelder und was sie decken

Der Park und jeder Block tragen ein eigenes Bitfeld.
Steht ein Bitfeld auf `0xFFFF`, ist jedes Flag darin unbekannt und die davon gedeckten Werte auch.

## 8. Lesen in dieser Reihenfolge

1. Kopf und Park lesen (30 Wörter), dann die Blöcke, die der Kopf nennt.
2. Ein zu kurzer Kopf (weniger als 10 Wörter) ist `zu_wenig_woerter`.
3. Signatur prüfen, sonst `signatur_fremd`; dann Hauptversion 1, sonst `version_fremd`; dann Prüfwert, sonst `wortfolge_falsch`; dann die Anzahl höchstens 20, sonst `anzahl_ungueltig`; dann die Länge, sonst `zu_wenig_woerter`.
4. Fehlt eine angekündigte Antwort, ist das ganze Bild nicht lesbar, der Kopf bleibt zu sehen.
5. Je Wert: Gültig-Bit prüfen (`gueltigkeit`), dann Typ-Maximum (`ungueltig`), dann bei `zustand` und `grund` die Liste (`fremd`), dann der Wert.
6. Nennt der Kopf eine andere Anzahl als die, mit der geplant wurde, plant die Box einmal neu und liest erneut.

## 9. Größe, Anfragen und Budget

Eine Anfrage trägt höchstens 125 Wörter.
Zuerst Kopf und Park (30 Wörter), dann die Blöcke; zusammenhängende Blöcke werden zu einer Anfrage verbunden, solange sie 125 Wörter nicht überschreiten, und ein Block wird nie geteilt.
Voller Ausbau (20 Windräder): vier Anfragen zu 110, 112, 112 und 16 Wörtern.

Je Punkt rechnet die Box 60 s geteilt durch den Takt Werte je Minute; eine Vorlage `wind.rad[*].…` zählt mit 20.
Ein Plan ab 120 Werten je Minute wird mit `budget_samples` abgelehnt.
Alle Punkte bei 20 Windrädern sind 113,2 Werte je Minute: 5,2 für den Park und 5,4 je Windrad.

## 10. Lesetakt, Änderungen, Herzschlag und Frische

Die Box liest einmal je Minute.
`zustand`, `stoerung` und `grund` gehen bei einer Änderung mit der nächsten Lesung hinaus, auch wenn ihr Takt noch nicht fällig ist, und vor den übrigen Werten.
Passt ein Wert nicht mehr in die Minute, bleibt er fällig und geht mit einer der nächsten Lesungen.

Das Programm der Steuerung zählt den Herzschlag (Wort 4008) alle 500 ms um 1 hoch, wie beim [Biogas-Bild](biogas-bild.md) §11, und beginnt nach einem Neustart bei 0.
Ab der dritten gleichen Lesung in Folge sind alle Werte veraltet (`stale`), und die Box meldet `frozen_source` einmal je Episode.
Ein Überlauf ist ein Rücksprung, den ein Schritt bis 600 über 65535 hinaus erklärt.
Einen Neustart meldet das Wind-Bild nicht: das tut das Erzeuger-Bild derselben Steuerung als `device_restart`.
Die Box meldet nur gelungene Lesungen als Lese-Beleg der Datenquelle; ein nicht lesbares Bild steht nur im Protokoll der Box.

Die Cloud wertet ein Wind-Bild als unbekannt, sobald seine letzte Lesung älter als 180 s ist oder nie stattfand.
Unbekannt ist dabei kein Wert und keine Null.
Diese Auswertung am Server ist noch nicht gebaut.

## 11. Messpunkte, Fähigkeit und Zustellung

Die Punkte heißen `wind.park.*` und `wind.rad[*].*`.
Eine Box mit Leser meldet die Fähigkeit `wind_bild` ([Fähigkeiten](edge-supports.md)).
Das ist der Go-Kern, also Edge Light und Edge Industrie; die ältere Docker-Box meldet sie nicht und lehnt Wind-Punkte mit `driver_unavailable` ab.
Die Cloud sendet Wind-Punkte und ein Erzeuger-Bild mit Anlagenart `wind` nur an eine Box mit dem Wort; jede andere behält ihren übrigen Messplan.

## 12. Versionierung

Hauptversion 1: ein Leser dieser Fassung liest Nebenversionen über 1.0 weiter und übergeht freie Wörter und unbekannte Bits.
Eine Änderung eines Feldes, einer Einheit, einer Lage oder eine neue Zahl in einer der beiden Listen ist eine neue Hauptversion.
Wind-Bild, Biogas-Bild und Erzeuger-Bild koexistieren: andere Signatur, anderer Registerbereich, andere Punktfamilie.

## 13. Lese-Fälle

Die Vektordatei enthält vierzehn Lese-Fälle (W1 bis W14), die Pläne und die Herzschlag-Folgen (H1 bis H5).
Alle Fälle sind ausgedacht (`herkunft` `vertrag`, `belegt` false): es gibt noch keine Steuerung eines Windparks, die dieses Bild liefert.

## 14. Basis heute und Abgrenzung

- **Nur lesen:** kein Schreiben, keine Firmware, nichts an Parkregler oder Windrad.
- **Noch nicht gebaut:** das Programm der Steuerung, das das Bild schreibt, und die Anzeige im Portal.
- **Edge Light und Edge Industrie** sind ein Programm (Go-Kern) und lesen das Bild gleich; Beleg `edge-app/core/internal/layer1/windbild_test.go`.
