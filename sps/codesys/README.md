# VoltPilot-Bibliothek für CODESYS V3.5 (WAGO): Erzeuger-Bild und WAGO-Bild, dazu Koppelbild und Biogas-Bild aus „VoltPilot Erzeuger“

Die SPS-Seite der Stufen 2 „Lesen“, 4 „Wünschen“ und 5 „Mehr lesen“ des PFC200-Konzepts (Entscheid E3 = A: VoltPilot verantwortet Bibliothek, Grundprogramm und Vorlagen).
Der Baustein `FB_VP_ErzeugerBild` füllt das [VoltPilot-Registerbild Erzeuger v1](../../docs/contracts/v2/erzeuger-registerbild.md) aus getippten Werten des Anlagenprogramms; die Box liest es alle 5 s über Modbus TCP, auf einem PFC200 mit VoltPilot über 127.0.0.1 („in diesem Gerät“).
Der Baustein `FB_VP_Koppelbild` der SPS-Bibliothek **„VoltPilot Erzeuger“** (Repository voltpilot-sps, `bibliothek/erzeuger/`, ab Fassung 1.1) ist die SPS-Seite des [VoltPilot-Koppelbilds v1](../../docs/contracts/v2/koppelbild.md): die Box schreibt Wünsche, der Baustein prüft sie, begrenzt sie auf das Angebot, lässt sie nach der Frist von selbst ablaufen und quittiert; das Anlagenprogramm entscheidet immer selbst.
Grundprogramm, Probeprojekt und Vorlagen rufen ihn aus dieser Bibliothek auf; hier liegt er nur als byte-gleiche Kopie mit Commit und sha256 ([`voltpilot-erzeuger/`](voltpilot-erzeuger/README.md)), damit der Prüfer sie gegen die Vertragsvektoren ausführt und die PLCopen-Dateien ihn mitbringen.
Aus derselben Bibliothek (ab Bibliotheksstand 2615) und derselben Kopie kommt `FB_VP_BiogasBild`, die SPS-Seite des [VoltPilot-Registerbilds Biogas v1](../../docs/contracts/v2/biogas-bild.md): Gas, Behälter, Antriebe und Motorwerte ab Eingangsregister 3000, nur zum Lesen; die Vorlage BHKW ruft ihn auf und setzt mit `F_VP_BiogasMotorStoerung` die Sammelstörung im Erzeuger-Bild.
Der Baustein `FB_VP_WagoBild` füllt das [VoltPilot-Registerbild WAGO v1](../../docs/contracts/v2/wago-registerbild.md) mit den Werten der 3-Phasen-Leistungsmessklemmen 750-494/-495 („Energiekarten“), die das Anlagenprogramm aus den Karten liest; von außen kommt niemand an die Klemmen.
Der Fachbetrieb rechnet keine Register, packt keine Wörter und baut keinen Herzschlag.

Die Quellen liegen als Structured Text im EMS-Repository. Das eigene SPS-Repository aus Entscheid EW-13 B (voltpilot-sps) gibt es inzwischen: das Koppelbild ist am 07.12.2026 mit der Bibliothek „VoltPilot Erzeuger“ 1.1 dorthin umgezogen und wird nur noch dort gepflegt; Erzeuger-Bild und WAGO-Bild liegen noch hier.
Beide Bibliotheken tragen verschiedene Namen (der Prüfer hält das fest), ein Projekt kann sie ohne Namensraum nebeneinander einbinden.

## Was hier liegt

| Pfad | Inhalt |
|---|---|
| `bibliothek/VP_ErzeugerTypen.st` | Datentypen: das Abbild `T_VP_ErzeugerBild` (332 Wörter) und je Abschnitt des Bilds eine Struktur in den Einheiten des Vertrags |
| `bibliothek/VP_ErzeugerPacken.st` | Packfunktionen: U16, S16, U32, S32 mit Typ-Maximum für „kein Wert“, Text in ISO 8859-1, Bits |
| `bibliothek/FB_VP_ErzeugerBild.st` | der Baustein: Kopf, Herzschlag, alle Abschnitte, je Einheit 10 Wörter, Namen ab 140 |
| `bibliothek/VP_WagoTypen.st` | Datentypen des WAGO-Bilds: das Abbild `T_VP_WagoBild` (684 Wörter, höchstens 16 Karten) und `ST_VP_WagoKarte` (Steckplatz, Typ, Variante, je Teil ein Feld `...Gelesen`, Kartenregister 32/35, zwölf Statuswörter, zwölf Messwerte als Bitmuster der Karte) |
| `bibliothek/VP_WagoPacken.st` | `VP_WagoSetze32`: jeder 32-bit-Wert in der Wortfolge der Anlage, auch der Prüfwert |
| `bibliothek/FB_VP_WagoBild.st` | der Baustein WAGO-Bild: Kopf 1.0, Herzschlag (Wort 7), je Karte 42 Wörter mit Gültigkeitsbits, unbekannt = Typ-Maximum, Blöcke hinter der Kartenzahl 0 |
| `voltpilot-erzeuger/` | KOPIE aus voltpilot-sps, Bibliothek „VoltPilot Erzeuger“ 1.1, Stand 2615: `FB_VP_Koppelbild` (Prüfung in der Reihenfolge des Vertrags, Frist, Lebenszeichen, Urteile, Quittung), die Abbilder `T_VP_KoppelWunsch` (64 Wörter) und `T_VP_KoppelQuittung` (116 Wörter), Angebot, Rückmeldung und Wunsch je Stellplatz, `VP_Koppel…` (32-bit-Werte, Siegel CRC-16/MODBUS) und `F_VP_Bit`; dazu `FB_VP_BiogasBild` (748 Wörter ab 3000, Herzschlag alle 500 ms) mit `ST_VP_Biogas…`, `GVL_VP_Konst`, `GVL_VP_BiogasKonst`, seinen Packfunktionen und `F_VP_BiogasMotorStoerung`; je Objekt eine Datei, byte-gleich, Commit und sha256 in `HERKUNFT.json`, hier nicht ändern ([README](voltpilot-erzeuger/README.md)) |
| `grundprogramm/` | `GVL_VoltPilot` (die Abbilder, auch `aBiogasBild`, und die Lampe) und das Grundprogramm: Bibliothek, keine Anlage (0 Einheiten), Herzschlag läuft, Probe-Stellplatz 8 auf der Lampe am Gerät |
| `probeprojekt/` | Probeprojekt für PS-P9 bis PS-P13: drei ausgedachte PV-Wechselrichter, feste Werte, ein Koppelbild mit Grenze der Erzeugung und Lampe; `erwartung.json` sagt, was die Box davon lesen muss |
| `vorlagen/pv/`, `vorlagen/bhkw/` | Vorlagen der Anlagenprogramme, die den Wunsch annehmen: PV (Grenze der Erzeugung) und BHKW (Grenze, Motor 1 ein/aus, dazu das Biogas-Bild aus `stBiogas` und die Sammelstörung aus den Fehlercodes der Motorsteuerung); Vorrang von Netzbetreiber und Direktvermarkter bleibt im Programm |
| `plcopen/*.xml` | ERZEUGT aus den `.st`-Quellen: PLCopen XML (TC6 0201) zum Import in CODESYS - Bibliothek allein (Erzeuger-Bild, WAGO-Bild), Grundprogramm, Probeprojekt, die zwei Vorlagen; diese vier bringen die Objekte aus `voltpilot-erzeuger/` mit, globale Listen mit `CONSTANT` und `{attribute 'qualified_only'}` |
| `pruefer/` | Prüfer gegen die Vertragsvektoren: ein Interpreter für genau die ST-Teilmenge der Bibliothek, ein unabhängiger Leser nach Vertrag, das Koppelbild aus der Vektor-Datei (`koppel.py`), das WAGO-Bild gegen den Leser der Box (`wago.py`), das Biogas-Bild der Vorlage BHKW gegen die Lese-Regel des Vertrags (`biogas.py`), der PLCopen-Erzeuger, die Kopie aus voltpilot-sps (`erzeuger_kopie.py`: prüfen, vergleichen, nachziehen) |

## Prüfen

```
python3 sps/codesys/pruefer/pruefe.py              # Bericht, Exit 1 bei Fehler
python3 sps/codesys/pruefer/pruefe.py --schreibe   # dazu erwartung.json und plcopen/*.xml neu schreiben
python3 sps/codesys/pruefer/pruefe.py --sps <voltpilot-sps>   # dazu die Kopie gegen einen Checkout von voltpilot-sps
python3 sps/codesys/pruefer/pruefe.py --zeige-biogas          # dazu das Biogas-Bild der Vorlage BHKW, Wort für Wort gelesen
python3 -m unittest discover -s sps/codesys/pruefer
```

`edge-light/scripts/test.sh` ruft den Prüfer auf (Schritt 4), damit er mit jedem Edge-Light-Release läuft.

Der Prüfer führt den Structured Text der Bibliothek selbst aus und prüft:

1. **Vertragsfälle.**
   Für jeden lesbaren Fall der [Vektor-Datei](../../docs/contracts/v2/erzeuger-registerbild-vectors.json) bildet er die Eingänge, mit denen ein Anlagenprogramm genau dieses Bild meint, ruft den Baustein auf und verlangt dieselben Wörter für jedes Feld, das der Vertrag liest.
   Danach liest er das Bild des Bausteins nach Vertrag §7 und verlangt genau die Erwartung des Falls: Kopf, Werte, Gründe, Einheiten, Namen.
   Heute 15 Lesungen aus zehn Fällen (E1, E2, E8 bis E11, E13, E18, E20, E21, bei E8 und E9 jede lesbare Lesung der Folge).
   Die nicht lesbaren Lesungen (E3 bis E6, E12, E14 bis E17, die dritte von E8) erzeugt ein Programm mit diesem Baustein nicht, E7 (Fassung 1.1) und E19 (Namen ab 60) auch nicht - der Bericht nennt sie mit Grund.
2. **Herzschlag:** beim Programmstart 0, +1 je Sekunde auch über lange Zyklen, 65535 → 0, weiter über den Überlauf von `TIME()` nach 49 Tagen.
3. **Unbekannt ist nie 0:** ein gedeckter Wert ohne sein Gültigkeitsbit und ein Wert mit `...Bekannt := FALSE` stehen als Typ-Maximum im Bild.
4. **Prüfwert über die Packfunktion** (Vertrag §1, Fall E5), nie als zwei Konstanten.
5. **Grundprogramm:** Kopf lesbar (Fassung 1.0, Programmstand 2611), keine Anlage (`te_anzahl` 0), der Herzschlag läuft.
6. **Probeprojekt:** lesbar, Einspeisung negativ, Umlaut im Typnamen; `erwartung.json` aktuell.
7. **Kopie (Koppelbild, Biogas-Bild):** die Dateien in `voltpilot-erzeuger/` sind byte-gleich mit `HERKUNFT.json` (sha256), kein Objekt der Bibliothek „VoltPilot Erzeuger“ heißt wie eines aus `bibliothek/`, und `uiBibliothek` meldet deren Fassung (1.1 = 16#0101); mit `--sps` dazu byte-gleich mit einem Checkout von voltpilot-sps.
   Die folgenden Prüfungen 8 bis 12 führen diese Kopie aus, so wie Grundprogramm, Probeprojekt und Vorlagen sie benutzen.
8. **Koppelbild, Vertragsfälle:** für jeden Schritt jedes Falls der [Vektor-Datei](../../docs/contracts/v2/koppelbild-vectors.json) (30 Fälle K1 bis K29) setzt er die Halteregister, ruft den Baustein mit den Eingängen der Anlage auf und verlangt genau die 116 Wörter der Quittung und dieselben Ausgänge (Urteile, zugelassene Werte, Frist, `edge_lebt`).
9. **Koppelbild, Uhr:** Frist und `edge_lebt` rechnen über den Überlauf von `TIME()` nach 49 Tagen; eine Edge, die 49 Tage schweigt, lebt danach nicht wieder auf. Der Prüfwert der Quittung geht über `VP_KoppelSetzeU32`.
10. **Grundprogramm:** Probe-Stellplatz 8 schaltet die Lampe und lässt sie nach 20 s Frist los (Fall K20).
11. **Vorlagen:** PV begrenzt auf Wunsch, der Netzbetreiber überstimmt, nach der Frist und bei Hand fährt die Anlage mit eigenen Werten; BHKW begrenzt und schaltet Motor 1 aus, ein Abruf des Direktvermarkters geht vor.
12. **Vorlage BHKW, Biogas-Bild** (`biogas.py`): mit den Werten von Fall B2 der [Biogas-Vektoren](../../docs/contracts/v2/biogas-bild-vectors.json) in `stBiogas` liest die Lese-Regel des Vertrags (`docs/contracts/v2/tools/biogas_bild_vektoren.py`) `GVL_VoltPilot.aBiogasBild` genau wie den Fall (Kopf, jeder Wert, jeder Grund); ohne Werte ist das Bild lesbar und jedes Gas-Feld unbekannt.
    Der Herzschlag zählt bei einem Zyklus von 50 ms alle 500 ms um 1 (Vertrag §11).
    Die Sammelstörung im Erzeuger-Bild (`a_bits` Bit 2) steht, wenn Motor 2 den Fehlercode 3012 meldet, und nicht bei Fehlercode 16#FFFF, ohne gültige Fehlercodes oder wenn Motor 2 nicht im Bild steht.
    Mit `--zeige-biogas` steht das gelesene Bild unter dem Bericht: je Feld Adresse, Punkt und Wert in seiner Einheit oder der Grund, warum keiner da ist.
13. **WAGO-Bild, Vertragsfälle** (`wago.py`): für jeden Fall der [WAGO-Vektoren](../../docs/contracts/v2/wago-registerbild-vectors.json), den ein Programm mit diesem Baustein schreiben kann, bildet er die Eingänge, ruft den Baustein auf und verlangt dieselben Wörter für jedes Wort, das der Vertrag liest (§5: Kopf, je Karte Steckplatz, Typ, Variante, Gültigkeit und nur hinter gesetzten Bits Kartenregister, Statuswörter, Messwerte).
    Danach liest der Leser der Box (`edge-app/nodered/measurements/wago-registerbild.js`; sein Go-Zwilling `edge-app/core/internal/wagobild` hängt an denselben Vektoren) das Bild des Bausteins mit Parameter und Soll des Falls und muss genau die Erwartung ergeben.
    Heute zehn Fälle (V1 bis V3, V7 bis V13; V2 und V3 in Wortfolge `little`); V4 (Fassung 2), V5 (fremde Signatur) und V6 (Fassung 1.1) erzeugt der Baustein nicht.
14. **WAGO-Bild, Rest:** ein unbekannter Teil steht als Typ-Maximum im Bild (Int32 16#7FFFFFFF), Blöcke hinter der Kartenzahl sind 0, der Herzschlag zählt je Sekunde, der Prüfwert geht über `VP_WagoSetze32`.
15. **PLCopen XML** aus denselben Quellen und aktuell.

Ein Interpreter ist kein CODESYS: er prüft die Rechnung, nicht die Übersetzung.
Was er voraussetzt, steht im nächsten Abschnitt und wird an der IDE und am Gerät bestätigt.

## In CODESYS benutzen

1. Neues Standardprojekt für den PFC200 G2 (750-8212) mit der Firmware des Soll-Stands, dann **Projekt › PLCopenXML importieren** mit `plcopen/VoltPilot_Grundprogramm.xml` (oder `..._Probeprojekt.xml`).
   Für eine echte Bibliothek: Bibliotheksprojekt anlegen, `plcopen/VoltPilot_Bibliothek.xml` importieren, als Bibliothek speichern und installieren; sie trägt Erzeuger-Bild und WAGO-Bild.
   Das Koppelbild kommt dann aus der Bibliothek „VoltPilot Erzeuger“ 1.1 (voltpilot-sps: `bibliothek/erzeuger/VoltPilot_Erzeuger.xml` importieren, Schritte im `README.md` dort, „Bibliotheksprojekt … anlegen“); beide in den Bibliotheksverwalter, ohne Namensraum.
   Wer beide Bibliotheken eingebunden hat, wählt beim Import der Projektdateien die Objekte aus `voltpilot-erzeuger/` ab (Koppelbild, Biogas-Bild, `F_VP_Bit`, `GVL_VP_Konst`), sonst stehen sie doppelt im Projekt.
2. Im Gerätebaum einen **Modbus TCP Server** (Slave-Gerät) anlegen, Port 502, und seine **Eingangsregister 0 bis 331** auf `GVL_VoltPilot.aErzeugerBild` abbilden (Funktionscode 4, Adresse 0-basiert wie im Telegramm).
3. `PLC_PRG` in die zyklische Task (z. B. 100 ms); der Baustein läuft in derselben Task, die das Abbild an den Modbus-Server übergibt.
4. Im Anlagenprogramm statt der festen Werte des Probeprojekts die eigenen Messungen in `stAnlage`, `stNetzbetreiber`, `stDirektvermarkter`, `stWirkung` und `astEinheit` schreiben; `udiSteuerungId` vergibt VoltPilot, `uiProgrammstand` ist der eigene Stand (JJMM).
5. Im Portal die Anlagensteuerung über „Gerät hinzufügen › Anlagensteuerung“ verbinden; läuft das Programm auf einem PFC200 mit VoltPilot, „Wo läuft die Steuerung?“ = **In diesem Gerät**.

Koppelbild dazu:

6. Im selben Modbus-TCP-Server die **Eingangsregister 1000 bis 1115** auf `GVL_VoltPilot.aKoppelQuittung` und die **Halteregister 0 bis 63** auf `GVL_VoltPilot.aKoppelWunsch` abbilden; den Watchdog des Servers für die Halteregister einschalten (leert er sie, lehnt der Baustein Nullen ab, Fall K7).
7. `FB_VP_Koppelbild` (aus „VoltPilot Erzeuger“) einmal je Zyklus aufrufen, mit derselben Kennung wie das Erzeuger-Bild; je Stellplatz das Angebot eintragen (Art, Ziel, Nummer, Band, bereit), den Ausgang `aWunsch[n]` in die eigene Logik führen und in `aRueckmeldung[n]` melden, was wirklich gilt. Muster: `vorlagen/pv/PLC_PRG.st`.
8. Den Probe-Stellplatz 8 (`xProbeLampe`) auf den Ausgang mit der Lampe legen; das Grundprogramm bringt ihn mit.
9. Im Portal je Stellplatz Schalt-Test und Freigabe; erst danach wünscht die Box dort.

Energiekarten (WAGO-Bild) dazu:

10. Im selben Modbus-TCP-Server die **Eingangsregister 2000 bis 2683** auf `GVL_VoltPilot.aWagoBild` abbilden (Basisadresse 2000, Funktionscode 4, die Vorgabe für neue Anlagen); eine bestehende Anlage behält ihre Basisadresse, sie steht im Hardwareblatt.
11. Je Karte die gelesenen Werte in `astKarte[n]` kopieren, unverändert in der Skalierung der Karte: was das Programm nicht gelesen hat, bleibt `...Gelesen := FALSE` (Karte gezogen, Klemmenbusfehler, Kartenregister nicht lesbar), nie eine 0.
12. `fbWago(udiControllerKennung := ..., xWortfolgeLittle := FALSE, uiKartenzahl := ..., astKarte := astKarte, aBild := GVL_VoltPilot.aWagoBild);` einmal je Zyklus in derselben Task.
13. Basisadresse, Funktionscode, Wortfolge, Controller-Kennung und je Karte Steckplatz, Typ und Variante gehören ins Hardwareblatt der Anlage; daraus prüft die Box jede Lesung (Soll).

Biogas-Bild dazu (Vorlage BHKW):

14. Im selben Modbus-TCP-Server die **Eingangsregister 3000 bis 3747** auf `GVL_VoltPilot.aBiogasBild` abbilden (Funktionscode 4).
15. In `stBiogas` schreiben, was die Anlage hat: Werte der Motorsteuerung (zum Beispiel easYgen über Modbus) in `motoren[k]`, dazu Gasanalyse, Fackel, Gasspeicher, Behälter und Antriebe; `anzahl_motoren`, `anzahl_behaelter` und `anzahl_antriebe` nennen, was im Bild steht, und ein Wert ohne sein Gültig-Flag bleibt unbekannt, nie 0.
16. `fbBiogas(stBild := stBiogas, xNamen := TRUE);` einmal je Zyklus in derselben Task, nach den Werten; der Herzschlag zählt nach der Uhr alle 500 ms, die Zykluszeit der Task ist ihm gleich.
17. Die Sammelstörung im Erzeuger-Bild setzt die Vorlage aus den Fehlercodes jedes Motors im Bild (`F_VP_BiogasMotorStoerung`); weitere Störmeldungen der Anlage dort mit `OR` dazunehmen.
    Nichts davon schreibt an einen Motor oder die Motorsteuerung.

## Was nur in der IDE oder am Gerät geht

Offen, bis jemand es mit CODESYS bzw. am Test-PFC200 belegt:

| Was | Wo belegen |
|---|---|
| Import der PLCopen-Dateien ohne Rückfrage, insbesondere die globale Variablenliste (CODESYS-eigener `addData`-Block) und die Dokumentation an Typen und Bausteinen | IDE |
| Ein Projekt mit beiden Bibliotheken („VoltPilot-Bibliothek“ aus `VoltPilot_Bibliothek.xml` und „VoltPilot Erzeuger“ 1.1) übersetzt ohne Namensraum; die Koppelbild-Objekte lassen sich beim Import einer Projektdatei abwählen | IDE |
| Übersetzen ohne Fehler und Warnungen; die Teilmenge nutzt nur IEC-Standard (`X_TO_Y`, `SHL`, `SHR`, `LEN`, `TIME()`, Zeichenzugriff `s[i]`) | IDE |
| `DINT_TO_UDINT` und `INT_TO_WORD` behalten das Bitmuster (Zweierkomplement) - der Prüfer setzt das voraus; das Probeprojekt trägt dafür −1200 W am Netzpunkt und −0,950 cos φ | PS-P9 (Lesung gegen `erwartung.json`) |
| Zeichenketten in ISO 8859-1: ein „ü“ im Typnamen steht als 0xFC im Bild | PS-P9 (Typname „Probe-Wechselrichter 3 (Grün)“) |
| Die Abbildung der Eingangsregister 0 bis 331 auf `GVL_VoltPilot.aErzeugerBild` im Modbus-Server-Gerät, Antwort auf 127.0.0.1:502 und Sperre von außen | PS-P9, PS-P8 |
| Lizenz: Modbus TCP aus der Grundausstattung, SYS bleibt grün | PS-P9 |
| STOP/RUN: der Herzschlag steht im STOP, die Box meldet nach drei gleichen Lesungen `frozen_source`; nach RUN läuft er weiter, nach einem Neustart springt er zurück (`device_restart`) | PS-P13 |
| Grundprogramm als Boot-Applikation per Datei statt mit der IDE | PS-P14 |
| Ob ein Block halb geschrieben ausgeliefert werden kann (Vertrag §13) | erster Einbau |
| Abbildung der Eingangsregister 1000..1115 und der Halteregister 0..63 im selben Server neben 0..331; ob dafür ein durchgehender Bereich 0..1115 nötig ist | PS-P9, PS-P10 |
| Ob ein zweiter Server mit eigenem Port nur für VoltPilot möglich ist (Port 502 bliebe dem Kunden) | PS-P10 |
| Ob ein Telegramm halb sichtbar werden kann und wie oft das Siegel greift (Schreib-Probe mit 20 Telegrammen je Sekunde) | PS-P11 |
| Frist auf die Sekunde: Edge anhalten, die Lampe geht nach der Frist aus; nach dem Fortsetzen wieder `angenommen` | PS-P12 |
| Ob die Halteregister nach einem Neustart der Laufzeit leer sind (der Baustein nimmt sie dann als Vergleichsstand, `kopf_urteil` `keins`) | PS-P13 |
| Speicher und Last mit Koppelbild, Edge Light und Tunnel | PS-P21 |
| Welcher Ausgang die Lampe am Gerät trägt (`xProbeLampe`) | PS-P9 |
| `MIN`, `LIMIT`, `SHR` und `XOR` auf `WORD` wie im Interpreter; `TIME_TO_UDINT` über den Überlauf von `TIME()` | IDE, PS-P12 |
| WAGO-Bild: die Abbildung der Eingangsregister 2000 bis 2683 auf `GVL_VoltPilot.aWagoBild` neben Erzeuger-Bild und Quittung, Antwort auf 127.0.0.1:502 | PS-P9 (mit dem WAGO-Bild), PS-P10 |
| WAGO-Bild: `SHR` und `AND` auf `DWORD` wie im Interpreter; ein Int32 der Karte behält über `DINT_TO_DWORD` sein Bitmuster; die Box liest Kartenwerte in Wortfolge `big` und `little` | IDE, PS-P9 |
| WAGO-Bild: wie ein Programm die Karte liest (Registerkommunikation, Messwert-Auswahl je Gruppe), Bitlage der Bereichsbegrenzung, Datentyp der Lieferung, Energie-Faktor der 750-494 | Vertrag §9, Pilotschritte 1 und 2 an einer Anlage mit Karten |
| WAGO-Bild: STOP/RUN wie beim Erzeuger-Bild (`frozen_source`, `device_restart`) | PS-P13 |
| Biogas-Bild: Import und Übersetzen von `GVL_VP_Konst` und `GVL_VP_BiogasKonst` (`VAR_GLOBAL CONSTANT`, `{attribute 'qualified_only'}`), Feldgrenzen aus Konstanten (`ARRAY[0..GVL_VP_BiogasKonst.BILD_WOERTER - 1]`), `WHILE` und `POINTER TO BYTE` mit `ADR` in `F_VP_TextIn16` wie im Interpreter | IDE |
| Biogas-Bild: die Abbildung der Eingangsregister 3000 bis 3747 auf `GVL_VoltPilot.aBiogasBild` neben den anderen Bildern; Herzschlag in der Task der Anlage +120 je Minute | erster Einbau an einer Biogas-Anlage |

## Abgrenzung

Kein Lesen der Karten selbst: `FB_VP_WagoBild` kopiert, was das Anlagenprogramm gelesen hat; wie es an die Werte kommt (Registerkommunikation, Auswahl der Messwerte), ist am Gerät zu erheben (Vertrag §9).
Die Bausteine schreiben Fassung 1.0 ihrer Bilder; eine Nebenversion braucht eine neue Fassung von Bibliothek, Vektoren und Prüfer zugleich.
Im Koppelbild steht die Fassung der Bibliothek, aus der der Baustein kommt (`bibliothek`, Wort 1007): „VoltPilot Erzeuger“ 1.1 meldet 0x0101 (die alte Kopie hier meldete 0x0100); das Portal vergleicht sie mit dem Soll (`Programmstand.KOPPEL_BIBLIOTHEK`, Alarm „Bibliothek veraltet“ nur bei einer älteren Fassung).
Bestimmt ein Wunsch die Grenze, nennt `quelle_p` im Erzeuger-Bild den Direktvermarkter (2), wenn der Wunsch den Grund `vertrag` trägt (Direktvermarkter über die VoltPilot-Box, `d_kanal` 3), sonst keine Stelle (0); die Grenze steht in beiden Fällen in `p_grenze_w`, wer stellt, sagt die Quittung (Koppelbild §14). Bei Gleichstand nennt `quelle_p` den Netzbetreiber; begrenzt niemand, ist `p_grenze_w` kein Wert (Typ-Maximum). Das Erzeuger-Bild bleibt Wort für Wort 1.0 (Vertrag §3, §5, Berichtigung vom 07.12.2026).
