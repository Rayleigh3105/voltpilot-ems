# VoltPilot-Registerbild Biogas v1

Das Biogas-Bild ist ein zweites Eingangsregister-Bild der Anlagensteuerung, ab Register 3000.
Es trägt, was ein Biogas-Betrieb überwachen lässt: Gas, Behälter, Antriebe und Motoren.
Das Erzeuger-Bild v1 ([Erzeuger-Registerbild](erzeuger-registerbild.md)) bleibt Wort für Wort unverändert und liegt weiter ab Register 0.
Die Box liest nur und schreibt nie in die Steuerung, nie an einen Motor, nie an einen Wechselrichter.

Maschinenlesbare Fälle: [`biogas-bild-vectors.json`](biogas-bild-vectors.json), erzeugt von [`tools/biogas_bild_vektoren.py`](tools/biogas_bild_vektoren.py) mit eigener Kodierung und eigenem Leser.
Go-Leser: `edge-app/core/internal/biogasbild`, Java-Zwilling: `com.voltpilot.api.biogas.BiogasBild`.
Beide Zwillinge prüfen dieselbe Vektordatei; Vertrag, Vektoren und beide Leser ändern sich gemeinsam.

## 1. Grundsätze

1. Funktionscode 4 (Eingangsregister), Wörter zu 16 Bit, bei 32-Bit-Werten zuerst das höherwertige Wort.
2. Unbekannt ist ein eigener Wert, nie 0: das Typ-Maximum (U16 `0xFFFF`, S16 `0x7FFF`, U32 `0xFFFFFFFF`, S32 `0x7FFFFFFF`).
3. Ein Gültig-Bit deckt die Werte, die es nennt. Steht das Bit auf 0, ist jeder gedeckte Wert unbekannt, was in den Wörtern darunter steht.
4. Ein Wert, der das Typ-Maximum trägt, ist auch bei gesetztem Bit unbekannt. `-1` in einem S16-Feld und `32767` in einem U16-Feld sind dagegen Werte.
5. Das Bild kennt nur Messwerte und Zustände. Befunde, Schwellen und Meldungen gehören der Cloud.
6. Die Box liest einmal je Minute, in Anfragen bis 125 Wörter, und meldet unter 120 Werten je Minute.
7. Ein Bild ist ganz oder gar nicht lesbar. Fehlt eine angekündigte Antwort, gibt es keine halben Werte.
8. Die Größe des Bilds bestimmt der Kopf. Ein Leser fragt nie mehr Blöcke an, als der Kopf nennt.

## 2. Aufbau

| Abschnitt | Start | Wörter | Anzahl |
|---|---:|---:|---|
| Kopf | 3000 | 10 | 1 |
| Gas | 3010 | 20 (Versatz 0 bis 10 belegt, 11 bis 19 frei) | 1 |
| Behälter | 3030 + 8·i | 8 | bis 8 |
| Antriebe | 3094 + 6·j | 6 | bis 16 |
| Motorwerte | 3190 + 16·k | 16 | bis 4 |
| Namen | 3300 + 16·n | 16 | bis 28 |

Behälter, Antriebe und Motoren zählen im Bild ab 0 und in Schlüsseln ab 1 (`biogas.b[1]` ist der Behälter an Versatz 0).
Ein nicht ausgebauter Block fehlt nicht im Bild, er steht dort nur nicht an und wird nicht gelesen.

## 3. Kopf (3000 bis 3009)

| Wort | Inhalt |
|---:|---|
| 3000 bis 3001 | Signatur `0x5650 0x4247` („VP“ „BG“) |
| 3002 bis 3003 | Prüfwert `0x0102 0x0304`: zeigt die Wortfolge, höherwertiges Wort zuerst |
| 3004 | Version: Hauptversion im oberen, Nebenversion im unteren Byte (`0x0100` = 1.0) |
| 3005 | Anzahl Behälter, höchstens 8 |
| 3006 | Anzahl Antriebe, höchstens 16 |
| 3007 | Anzahl Motorblöcke, höchstens 4 |
| 3008 | Herzschlag |
| 3009 | Gültig-Wort: Bit 0 `analyse_gueltig`, Bit 1 `fackel_gueltig`, Bit 2 `druck_gueltig`, Bit 3 `gasmeldung_gueltig` |

Unbekannte Bits im Gültig-Wort und eine höhere Nebenversion liest ein 1.0-Leser weiter und übergeht, was er nicht kennt.

## 4. Gas (3010 bis 3029)

| Versatz | Feld | Typ | Einheit | Faktor | Takt | Gedeckt durch | Wertebereich |
|---:|---|---|---|---:|---:|---|---|
| 0 | `methan` | U16 | % | 0,1 | 60 s | `analyse_gueltig` |  |
| 1 | `co2` | U16 | % | 0,1 | 60 s | `analyse_gueltig` |  |
| 2 | `sauerstoff` | U16 | % | 0,01 | 60 s | `analyse_gueltig` |  |
| 3 | `schwefelwasserstoff` | U16 | ppm |  | 60 s | `analyse_gueltig` |  |
| 4 | `analyse_alter_s` | U16 | s |  | 60 s | `analyse_gueltig` |  |
| 5 | `fackel` | U16 |  |  | 60 s | `fackel_gueltig` | 0 aus, 1 an |
| 6 | `fackel_stunden` | U32 | h | 0,1 | 300 s | `fackel_gueltig` |  |
| 8 | `fackel_starts` | U16 |  |  | 300 s | `fackel_gueltig` |  |
| 9 | `gas_bits` | U16 |  |  | 60 s | `gasmeldung_gueltig` | Bits: 0 ueberdruck, 1 unterdruck, 2 gaswarnung |
| 10 | `speicherdruck` | S16 | mbar |  | 60 s | `druck_gueltig` |  |

Die Fackelstunden stehen in Zehntelstunden, der Gasdruck in Millibar (negativ heißt Unterdruck).
`gas_bits` sind Zustände der Gasmeldung; das Bild meldet sie, bewertet sie nicht.

## 5. Behälter (3030 + 8·i)

| Versatz | Feld | Typ | Einheit | Faktor | Takt | Gedeckt durch | Wertebereich |
|---:|---|---|---|---:|---:|---|---|
| 0 | `art` | U16 |  |  | 300 s |  | 1 fermenter, 2 nachgaerer, 3 gaerrestlager, 4 faulturm |
| 1 | `temperatur` | S16 | °C | 0,1 | 60 s | `werte_gueltig` |  |
| 2 | `soll_temperatur` | S16 | °C | 0,1 | 60 s | `sollwert_gueltig` |  |
| 3 | `fuellstand` | U16 | % | 0,1 | 60 s | `werte_gueltig` |  |
| 4 | `volumen` | U16 | m³ |  | 300 s |  |  |
| 5 | `bits` | U16 |  |  | 300 s |  | Bits: 0 werte_gueltig, 1 sollwert_gueltig, 2 stoerung |

Wort 6 und 7 sind frei und lesen sich als nicht gedeckt.

## 6. Antriebe (3094 + 6·j)

| Versatz | Feld | Typ | Einheit | Faktor | Takt | Gedeckt durch | Wertebereich |
|---:|---|---|---|---:|---:|---|---|
| 0 | `art` | U16 |  |  | 300 s |  | 1 ruehrwerk, 2 pumpe, 3 gasgeblaese, 4 eintrag |
| 1 | `behaelter` | U16 |  |  | 300 s |  | 0 (keiner) oder 1 bis 8 |
| 2 | `zustand` | U16 |  |  | 60 s | `zustand_gueltig` | 0 aus, 1 laeuft, 2 pause, 3 stoerung, 4 hand |
| 3 | `strom` | U16 | A | 0,1 | 60 s | `strom_gueltig` |  |
| 4 | `laufzeit_heute` | U16 | min |  | 300 s | `zustand_gueltig` |  |
| 5 | `bits` | U16 |  |  | 300 s |  | Bits: 0 zustand_gueltig, 1 strom_gueltig |

## 7. Motorwerte (3190 + 16·k)

| Versatz | Feld | Typ | Einheit | Faktor | Takt | Gedeckt durch | Wertebereich |
|---:|---|---|---|---:|---:|---|---|
| 0 | `einheit` | U16 |  |  | 300 s |  | 1 bis 10 |
| 1 | `kuehlwasser` | S16 | °C | 0,1 | 60 s | `temperaturen_gueltig` |  |
| 2 | `abgas` | S16 | °C |  | 60 s | `temperaturen_gueltig` |  |
| 3 | `oeldruck` | U16 | bar | 0,01 | 60 s | `temperaturen_gueltig` |  |
| 4 | `betriebsstunden` | U32 | h |  | 300 s | `zaehler_gueltig` |  |
| 6 | `starts` | U32 |  |  | 300 s | `zaehler_gueltig` |  |
| 8 | `energie` | U32 | kWh |  | 300 s | `zaehler_gueltig` |  |
| 10 | `wartung` | S16 | h |  | 300 s | `wartung_gueltig` |  |
| 11 | `fehler1` | U16 |  |  | 60 s | `fehler_gueltig` |  |
| 12 | `fehler2` | U16 |  |  | 60 s | `fehler_gueltig` |  |
| 13 | `fehler3` | U16 |  |  | 60 s | `fehler_gueltig` |  |
| 14 | `fehler4` | U16 |  |  | 60 s | `fehler_gueltig` |  |
| 15 | `bits` | U16 |  |  | 300 s |  | Bits: 0 temperaturen_gueltig, 1 zaehler_gueltig, 2 wartung_gueltig, 3 fehler_gueltig |

`einheit` nennt die Einheit des Motors im Erzeuger-Bild (1 bis 10), damit Leistung und Zustand aus dem Erzeuger-Bild zum Motor passen.
Was die Codes in `fehler1` bis `fehler4` bedeuten (easYgen-Meldungs-IDs) und wie sie als Klartext erscheinen, steht in [geraete-stoerung.md](geraete-stoerung.md) §9.
Die Wartung zählt Betriebsstunden bis zur nächsten Wartung; negativ heißt überfällig.
Fehlercode 0 heißt kein Fehler und ist ein gültiger Wert, solange `fehler_gueltig` gesetzt ist.

## 8. Bitfelder und was sie decken

Jeder Block trägt ein eigenes Bitfeld.
Steht ein Block-Bitfeld selbst auf `0xFFFF`, ist jedes Flag darin unbekannt und die davon gedeckten Werte auch.
Ein Gültig-Bit deckt nur die Felder, die die Tabellen nennen; Felder ohne Deckung (in den Tabellen leer) gelten immer, solange sie nicht das Typ-Maximum tragen.

## 9. Namen

Namen liegen in einem eigenen Bereich ab 3300 und werden als eigene Anfrage gelesen, nicht mit den Werten.
Je Text 16 Wörter, 32 Zeichen ISO-8859-1, das höhere Byte zuerst, der Text endet am ersten 0-Byte; ein leerer Text bedeutet „kein Name“.
Behälter i liegt bei 3300 + 16·i, Antrieb j bei 3300 + 16·(8 + j), Motor k bei 3300 + 16·(24 + k).
Eine Anfrage trägt höchstens 7 Texte (112 Wörter) und schneidet einen Text nie durch.
Die Namen sind in Vertrag, Leserpaket und Vektoren (`namen`) festgelegt; die Box liest sie noch nicht (siehe Abgrenzung).

## 10. Lesen in dieser Reihenfolge

1. Kopf und Gas lesen (30 Wörter), dann die Blöcke, die der Kopf nennt.
2. Signatur prüfen, sonst `signatur_fremd`; dann Hauptversion 1, sonst `version_fremd`; dann Prüfwert, sonst `wortfolge_falsch`; dann jede Anzahl in Grenzen, sonst `anzahl_ungueltig`; dann die Länge, sonst `zu_wenig_woerter`.
3. Ein zu kurzer Kopf (weniger als 10 Wörter) ist `zu_wenig_woerter`.
4. Fehlt eine angekündigte Antwort, ist das ganze Bild nicht lesbar, der Kopf bleibt zu sehen.
5. Je Wert: Gültig-Bit prüfen (`gueltigkeit`), dann Typ-Maximum (`ungueltig`), dann der Wert.
6. Hat sich die Anzahl der Blöcke zwischen Kopf und Blöcken geändert, plant die Box einmal neu und liest erneut.

## 11. Herzschlag

Das Programm der Steuerung zählt den Herzschlag (Wort 3008) alle 500 ms um 1 hoch, nach der Uhr der Steuerung und unabhängig von der Zykluszeit seiner Task, und beginnt nach einem Neustart bei 0.
Ein Durchlauf, der länger als 500 ms dauert, zählt die verstrichenen Schritte nach; der Rest unter 500 ms geht in den nächsten Durchlauf.
Nach 65535 folgt 0 (Überlauf).
Die Box liest einmal je Minute und bewertet jede lesbare Lesung gegen die vorige: `erste_lesung`, `laeuft` (größerer Wert), `steht` (gleicher Wert), `ueberlauf` (kleinerer Wert, den ein Schritt bis 600 über 65535 hinaus erklärt) oder `rueckwaerts` (anderer Rücksprung, Programmneustart).
Der Herzschlag zählt so 120 Schritte je Minute, mitten in dem Bereich von 60 bis 600, für den die Regel gilt: ein Überlauf bleibt unter 600 Schritten, und jeder andere Rücksprung ist ein Neustart.
Ein Zähler je Durchlauf hinge an der Zykluszeit: eine Task mit 50 ms käme auf 1200 Schritte je Minute, und die Box läse einen Überlauf als Neustart.
Ab der dritten gleichen Lesung in Folge sind alle Werte veraltet (`stale`), und die Box meldet `frozen_source` einmal je Episode.
Einen Neustart meldet das Biogas-Bild nicht: das tut das Erzeuger-Bild derselben Steuerung als `device_restart`, ein zweites Ereignis an derselben Datenquelle würde die Zähler ihrer Komponenten doppelt brechen.
Eine nicht lesbare Lesung ist keine Beobachtung und unterbricht die Folge nicht.

## 12. Größe, Anfragen und Budget

Eine Anfrage trägt höchstens 125 Wörter.
Zuerst Kopf und Gas (30 Wörter), dann die genutzten Blöcke; zusammenhängende Blöcke werden zu einer Anfrage verbunden, solange sie 125 Wörter nicht überschreiten, und ein Block wird nie geteilt.
Voller Ausbau (8, 16, 4): drei Anfragen zu 94, 96 und 64 Wörtern.
Kopf und Gas gehören zu jedem Lesen.

Je Punkt rechnet die Box 60 s geteilt durch den Takt Werte je Minute (schnell 60 s, langsam 300 s); eine Vorlage `[*]` zählt mit dem Höchstausbau des Blocks.
Ein Plan ab 120 Werten je Minute wird mit `budget_samples` abgelehnt.
Der volle Ausbau liegt bei 114,8 Werten je Minute, also darunter.
Die Tabelle `plaene` der Vektoren nennt zehn Kombinationen mit Anfragen, Wörtern und Werten je Minute.

## 13. Frische (Cloud)

Die Box meldet jede Lesung mit Zeitstempel über die bestehenden Samples (Güte `good` oder `stale`).
Die Cloud wertet ein Biogas-Bild als unbekannt, sobald seine letzte Lesung älter als 180 s ist oder nie stattfand; bis 180 s einschließlich gilt es als aktuell, ein negatives Alter (Uhr der Box geht vor) zählt als 0.
Die Box meldet nur gelungene Lesungen als Lese-Beleg der Datenquelle; eine gescheiterte Lesung oder ein nicht lesbares Bild steht nur im Protokoll der Box, denn die Datenquelle teilt sich die Steuerung mit dem Erzeuger-Bild. Der Ausfall zeigt sich am Alter der letzten Lesung.
Unbekannt ist dabei kein Wert und keine Null.
Die Regel steht im Java-Zwilling (`BiogasBild.istAktuell`); die Auswertung am Server folgt mit der Annahme der Samples (§15).

## 14. Versionierung

Hauptversion 1: ein Leser dieser Fassung liest Nebenversionen über 1.0 weiter und übergeht Neues am Ende der Blöcke und unbekannte Bits.
Eine Änderung eines Feldes, einer Einheit, einer Lage oder die Anzahl der Blöcke ist eine neue Hauptversion mit eigener Signatur oder eigenem Bereich.
Das Erzeuger-Bild v1 und das Biogas-Bild koexistieren: andere Signatur, anderer Registerbereich, andere Punktfamilie.

## 15. Messpunkte und Werte-Katalog

Die Punkte heißen `biogas.gas.*`, `biogas.b[*].*`, `biogas.a[*].*` und `biogas.m[*].*`.
Der Messpunkt-Katalog führt sie ab dem Laufzeitstand 2026.12.23.1 als Familie `voltpilot.biogas_bild_v1` mit Quellenart `biogas_bild` ([Katalog](../../../catalog/measurement-points/README.md#biogas-bild)); seine Quelle ist eine Kopie der Felder dieser Vektoren.
Mit diesem Stand nimmt der Server eine Auswahl dieser Punkte an, und der Writer findet für ihre Samples die Metadaten (Aggregation, Verdichtung).
Ein Punkt gehört einer Anlagensteuerung (Komponente); die Box liest ihn über die Quelle, an der das Erzeuger-Bild dieser Steuerung hängt.
Eine Box mit Leser meldet die Fähigkeit `biogas_bild` ([Fähigkeiten](edge-supports.md)); die Palette der Docker-Box hat keinen Leser und lehnt diese Punkte mit `driver_unavailable` ab.

## 16. Rechenbeispiel

Fall B2: Wort 3009 = 15 (alle vier Bits gesetzt), Methan Wort 3010 = 534, Faktor 0,1: 53,4 %.
Fackelstunden Wörter 3016 und 3017 = 0 und 1873: 1873 · 0,1 = 187,3 h.
Behälter 1 Temperatur Wort 3031 = 421: 42,1 °C.
Behälter 4: Bits = 1, `sollwert_gueltig` fehlt, also ist `biogas.b[4].soll_temperatur` unbekannt, auch wenn dort 32767 steht.

## 17. Lese-Fälle

Die Vektordatei enthält zwanzig Lese-Fälle (B1 bis B20), die Pläne, die Herzschlag-Folgen (H1 bis H5), die Frischeregel und die Namenfälle (N1 bis N3).
B1 ist die einzige Quelle aus echten Anlagendaten (Engelhardt, ein MAN-Motor 100 kW); alle anderen Fälle sind ausgedacht (`herkunft` `vertrag`, `belegt` false).

## 18. Basis heute und Abgrenzung

- **Basis heute:** Engelhardt liefert heute nur den MAN-Motor 100 kW. Es gibt kein Gasspeicher-Signal, keinen Energiezähler und keinen Netzpunkt; der Füllstand liegt als 4 bis 20 mA am Steuergerät. Alles, was fehlt, steht als unbekannt (Typ-Maximum, Gültig-Bit 0), nie als 0 (Fall B1).
- **Erzeuger-Bild v1** bleibt unverändert; dieses Bild ist kein Zusatz in ihm.
- **Nur lesen:** kein Schreiben, keine Firmware, nichts an Motor oder Wechselrichter.
- **Edge Light und Edge Industrie** sind ein Programm (Go-Kern) und lesen das Bild gleich; Beleg `edge-app/core/internal/layer1/biogas_test.go` (beide Box-Arten) und `edge-app/core/internal/biogasbild`.
- **Programm der Steuerung:** `FB_VP_BiogasBild` der Bibliothek „VoltPilot Erzeuger“ (voltpilot-sps, ab Bibliotheksstand 2615) schreibt das Bild und zählt den Herzschlag nach §11.
  Die Vorlage BHKW in `sps/codesys/vorlagen/bhkw` ruft ihn auf, und `sps/codesys/pruefer/pruefe.py` liest ihr Bild mit der Lese-Regel der Vektoren.
  `edge-app/core/internal/modbusgeraet/geraetsim` stellt das Bild als Steuerung für Tests bereit.
  Weder der Baustein noch die Vorlage sind in CODESYS übersetzt oder an einer Steuerung belegt.
- **Noch nicht gebaut:** das Lesen der Namen auf der Box (Probe-Art), ein Leser auf der Docker-Box (Node-RED) sowie Befunde. Die Fehlercodes der Motorsteuerung stehen als Meldung `geraet.motorsteuerung_meldet_stoerung` und als Karte „Das Gerät meldet“ auf der Motorseite im Portal ([geraete-stoerung.md](geraete-stoerung.md) §9).
