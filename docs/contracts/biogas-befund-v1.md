# Biogas-Befund v1

Der Biogas-Befund-Dienst der API bewertet jede Minute je Anlage mit einem BHKW-Motor, ob ein Motor unerklärt steht, ob der Gasspeicher voll läuft oder fast leer ist, ob die Anlage eine Sammelstörung oder Über- oder Unterdruck meldet, ob die Fackel brennt und ob das Gas in Ordnung ist.
Er liest das Erzeuger-Registerbild v1 (Zustand und Bits je Motor, Anlagenbits, Füllstand `speicher_fuellstand`, Quelle und Höhe der Grenze) und für Druck, Fackel und Gas das [Biogas-Bild](v2/biogas-bild.md) (`biogas.gas.*`); er schreibt nur Befunde in die Tabelle `biogas_befund`; eine Zeile gibt es nie für „in Ordnung".
Die Regeln stehen in `BiogasBefundRegel.java` und, für Behälter und Antriebe, `BiogasBehaelterRegel.java`, ihre Vektoren in [biogas-befund-vectors.json](biogas-befund-vectors.json); `BiogasBefundRegelTest` liest die Datei.
Ein Befund ist eine zusätzliche Meldung von VoltPilot; er ist keine Sicherheitseinrichtung und ersetzt weder den Störmelder noch den Alarmplan der Anlage.

## Nie bewerten

Geprüft wird in dieser Reihenfolge, der erste Treffer gilt (Grund im Vektor): `lage` (Lage der Anlage nicht „aktuell"; sie ist die einzige Quelle für den Datenstand), `daten` (Zustand, Bits oder Quelle unbekannt, Werte der Steuerung nicht gültig, Lücke in der Minutenreihe).
Unbekannt ist keine Null.
Ein nicht bewerteter Lauf lässt einen offenen Befund unverändert; ein Befund endet nur, wenn der Dienst den Motor laufen oder den Gasspeicher unter der Grenze sieht.
Ohne Bestätigung seit 6 Stunden liest die Meldung „unbekannt“ und hält einen ausgelösten Alarm; sie gibt keine Entwarnung.

## Motor steht

Ein Befund entsteht, wenn der Motor fünf Minuten hintereinander in einem der Zustände aus, bereit oder Störung ist und nichts ihn hält.
Es hält (Grund, in dieser Reihenfolge): `not_aus` (Zustand Not-Aus, Anlagenbit `not_aus_vor_ort`, Quelle der Grenze Not-Aus), `wartung` (Zustand Hand/Wartung, Motorbits Hand oder Wartung, Anlagenbits Hand oder Wartung, Quelle Hand), `halt` (Vorgabe des Netzbetreibers am Motor; ein Abruf des Direktvermarkters hält nicht, der Motor soll dann laufen; Grenze von Netzbetreiber oder Direktvermarkter unter 20 % der installierten Leistung, ohne Wert im Zweifel Halt), `gas_leer` (Bit `gasspeicher_leer` oder Füllstand unter 10 %), `kein_soll` (Soll 0, außer bei Störung: dort setzt die Steuerung das Soll auf 0, und der Verlust bleibt unbekannt).
Mit gültigem Füllstand heißt der Befund `motor_steht` („obwohl Gas da ist", Dringend), ohne Gasspeicher-Signal `motor_steht_ohne_grund` („Motor steht ohne erkannten Grund", Warnung).
Der Beginn kommt aus den aufbewahrten Proben der letzten 7 Tage: so weit zurück, wie der Motor ununterbrochen in einem dieser Zustände war (bei Störung: in Störung) und ihn nichts davon gehalten hat.
Jeder Stand dieser Zeit wird mit denselben Halt-Gründen beurteilt wie der aktuelle; nach dem letzten Halt beginnt der Stillstand neu.
Der Verlust in kWh ist Soll mal Dauer seit dem Beginn; ohne Soll `null`.
Euro folgt mit VOE-100, die Tabelle hat dafür keine Spalte.
Der Befund endet nur, wenn der Motor läuft.
Ein Fenster aus Stillstand und anderen Zuständen (etwa einer Wartungs- oder Not-Aus-Minute) wird nicht bewertet (Grund `gemischt`): ein offener Befund bleibt.
Kippt das Gassignal, bleibt der Befund der anderen Art unberührt und altert zu „unbekannt".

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

## Über- und Unterdruck

Die Anlage meldet Überdruck (Bit 0) oder Unterdruck (Bit 1) der Gasmeldung `biogas.gas.gas_bits`: ein Befund sofort, ohne Dauer, Dringend (`biogas.ueberdruck`, `biogas.unterdruck`).
VoltPilot misst den Druck nicht nach und gibt nur das Signal der Anlage weiter; die Meldung nennt den Druck im Gasspeicher (`speicherdruck`), wenn die Anlage ihn gültig meldet, sonst keinen.
Bit 2 (Gaswarnung) macht keinen Befund.
Ist die Gasmeldung unbekannt oder nicht gültig (kein Sample), wird nichts bewertet und ein offener Befund bleibt.
Ein offener Befund endet, sobald die Anlage das Bit nicht mehr meldet.

## Fackel brennt

`biogas.gas.fackel` steht sechs Minutenwerte hintereinander auf 1, also länger als fünf Minuten: Warnung, `biogas.fackel`.
Die Meldung nennt den Zählerstand der Fackelstunden (`fackel_stunden`, den die Steuerung zählt), wenn er gültig ist, sonst keinen.
Ein offener Befund bleibt, solange der jüngste Minutenwert 1 ist (auch bei einer Lücke oder einem kurzen Flackern), und endet beim ersten gesehenen Wert 0.

## Gas nicht in Ordnung

Warnung, `biogas.gasqualitaet`, wenn die Analyse (`analyse_gueltig`) nicht älter als zwei Stunden ist (`analyse_alter_s`; eine ältere Analyse wird nicht bewertet, Grund `analyse_alt`) und einer dieser Werte außerhalb steht:

| Wert | Außerhalb | Dauer | Schließt |
|---|---|---|---|
| Schwefelwasserstoff | über der eingetragenen Motorgrenze (`geraet.biogas_h2s_grenze_ppm`) | 60 Minuten, mindestens 50 mit Wert | bis 90 % der Grenze |
| Methan | unter 45 % | 10 Minuten, mindestens 8 mit Wert | ab 47 % |
| Sauerstoff | über 1 % | 10 Minuten, mindestens 8 mit Wert | bis 0,8 % |

Ohne eingetragene Motorgrenze bewertet VoltPilot den Schwefelwasserstoff nicht; Methan und Sauerstoff bewertet er trotzdem.
Die Dauer für Methan und Sauerstoff nennt der Plan nicht; zehn Minuten fangen das Rauschen eines Analysators ab.
Die Grenze trägt der Schritt Biogas des Assistenten „Anlagensteuerung verbinden“ ein (`PUT /api/v1/geraete/{id}/anlagensteuerung/biogas`, Recht `geraet.einrichten`); ohne Eintrag steht die Spalte leer.
Ist ein Wert unbekannt und keiner außerhalb, wird nicht bewertet; ein offener Befund bleibt dann.
Die Spalte `gruende` nennt, welche Werte außerhalb stehen (`h2s`, `methan`, `sauerstoff`).
Nur die dort genannten Werte schließen mit der Rückkehrgrenze der Tabelle und dem jüngsten Wert; jeder andere Wert wird weiter mit seiner Öffnungsgrenze und Dauer beurteilt, so dass ein Wert, der nie außerhalb stand, einen offenen Befund nicht hält und nicht als Grund erscheint.

## Behälter zu warm oder zu kalt

Warnung, `biogas.behaelter_zu_warm` und `biogas.behaelter_zu_kalt`, je Behälter (`einheit_nr` = Nummer im Biogas-Bild ab 1).
Der Maßstab ist der übliche Bereich des Behälters selbst: das 5. bis 95. Perzentil seiner Temperatur (`biogas.b[n].temperatur`) in den letzten 7 Tagen, ohne die letzten 2 Stunden, damit eine Abweichung den Bereich nicht selbst verschiebt.
Außerhalb heißt: mehr als 0,5 K neben dem Bereich, 120 Minuten hintereinander, mindestens 100 Minuten mit Wert.
Den Spielraum von 0,5 K nennt der Plan nicht; der Fühler löst 0,1 °C auf und ein geregelter Fermenter hält die Temperatur oft auf ein Zehntel genau, der Bereich wäre sonst eine Linie.
Ein offener Befund bleibt, solange der jüngste Wert neben dem Bereich steht, und endet beim ersten Wert darin.
Gemessen wird er an dem Bereich, mit dem er aufging: ein Abweichen, das zehn Stunden anhält, füllt sonst das obere Zwanzigstel des gleitenden Bereichs, und der Befund schlösse ohne Entwarnung des Behälters.
Das gilt höchstens 7 Tage: danach gilt wieder der gleitende Bereich der letzten 7 Tage, damit eine bewusst gewählte neue Temperatur die Warnung nach einer Woche beendet.

In der Probewoche wird nur gelernt: ist die erste Probe der Temperatur jünger als 7 Tage oder gibt es weniger als 1440 Proben, ist der Bereich unbekannt, Grund `lernt`, und es wird nichts bewertet.
Ein Wert ohne frische Probe (älter als `max(180 s, 2 Takte)`) ist unbekannt, nicht 0: Grund `daten`, ein offener Befund bleibt.
Die Spalte `temperatur_c` trägt den Wert der letzten Bestätigung; `ueblich_von_c` und `ueblich_bis_c` tragen den Bereich vom Öffnen und ändern sich mit einer Bestätigung nicht; nach 7 Tagen tragen sie den gleitenden Bereich, an dem der Befund dann gemessen wird.

## Rührwerk oder Pumpe gestört, steht länger als sonst

`biogas.antrieb_gestoert` (Warnung): der Zustand eines Antriebs (`biogas.a[n].zustand`) ist 5 Minuten hintereinander 3 (Störung); ein offener Befund endet beim ersten Wert ungleich 3.
`biogas.antrieb_steht_lang` (Hinweis): der Antrieb steht (Zustand 0 aus oder 2 Pause) seit mindestens 30 Minuten und seit mehr als dem 1,5-Fachen seines längsten abgeschlossenen Stillstands der letzten 7 Tage.
Eine Lücke von mehr als 10 Minuten ohne Probe beendet einen Stillstand: was in der Lücke geschah, hat niemand gesehen, und unbekannt ist keine Standzeit; der Teil davor zählt als abgeschlossen, der jetzige Stillstand beginnt nach der Lücke.
Zum Lernen braucht es 7 Tage Messreihe und mindestens 3 abgeschlossene Stillstände, sonst Grund `lernt`; im Handbetrieb (4) wird nicht bewertet, Grund `hand`; läuft der Antrieb (1), endet der Befund.
Die Schwellen 30 Minuten, Faktor 1,5 und 3 Stillstände sind Startwerte und mit echten Messreihen zu prüfen.
Die Spalten `dauer_min` und `ueblich_max_min` tragen die Dauer und den längsten Stillstand; `behaelter_nr` den Behälter, dem der Antrieb zugeordnet ist (`biogas.a[n].behaelter`), `null`, wenn unbekannt.
VoltPilot liest die Antriebe nur; kein Wert geht an einen Antrieb zurück.

## Behälter fast voll

Hinweis, `biogas.behaelter_fast_voll`: der Füllstand (`biogas.b[n].fuellstand`) ist mindestens 95 %, oder der Behälter wäre bei dem Anstieg der letzten 7 Tage (Ausgleichsgerade, Prozentpunkte je Tag) in weniger als 28 Tagen voll.
Ein offener Befund endet erst unter 92 % und bei „voll in“ von mindestens 32 Tagen.
In der Probewoche gibt es keinen Anstieg; dann gilt nur die Grenze von 95 %.
„Voll in“ steht in `voll_in_min` in Minuten (Tage mal 1440) und heißt immer „etwa“.

## Meldungen

Die fünfzehn Wertarten (Leserart `biogas_befund`) gehören nach der Regel des Modul-Katalogs zum Modul `erzeuger-vermarktung`; nur `biogas.motor_steht` („Motor steht, obwohl Gas da ist“) ist `immer` und läuft in beiden Basen ohne Buchung.
Die Texte sagen, dass die Sicherheitseinrichtungen der Anlage selbst handeln; sie sagen nichts zu PLT-Schutz, SIL, Gaswarnanlage oder Pflicht-Alarmierung.
Meldewege sind Mail und Push; Hinweise gehen nur als Push.
Überdruck und Unterdruck sind Dringend; Fackel, Gas nicht in Ordnung, Behälter zu warm, Behälter zu kalt und Rührwerk oder Pumpe gestört sind Warnung; Rührwerk oder Pumpe steht länger als sonst und Behälter fast voll sind Hinweis.
Die Vertretung greift bei Dringend nach 30 Minuten wie bei den Direktvermarktungs-Meldungen.
`direktvermarktung.anlage_folgt_nicht` bleibt unverändert: es meldet nur ein Überschreiten der Grenze, das ein stehender Motor nicht verursacht, und beide Meldungen können zugleich auslösen.

## Probewoche

Die ersten 7 Tage nach der Aussaat der Biogas-Meldungen an einer Anlage gehen sie nur an die Person, die die Steuerung eingerichtet hat.
Am achten Tag gelten die Rollen ab Werk; der Wechsel steht als `bis` und `ab` in der Empfängerliste, ein Auftrag dafür ist nicht nötig.

## Tabelle und Route

`biogas_befund` gehört dem Mandanten (Rechte für die App-Rolle, RLS und `FORCE ROW LEVEL SECURITY`).
Je Anlage, Art und Einheit gibt es höchstens einen offenen Befund.
Die Zahlen zu Druck, Fackel, Gas, Temperatur und Antrieben (`druck_mbar`, `fackel_stunden`, `methan_pct`, `sauerstoff_pct`, `h2s_ppm`, `h2s_grenze_ppm`, `behaelter_nr`, `temperatur_c`, `ueblich_von_c`, `ueblich_bis_c`, `dauer_min`, `ueblich_max_min`) sind `NULL`, wo die Art sie nicht trägt oder der Wert unbekannt ist - nie 0.
`GET /api/v1/sites/{siteId}/biogas-befunde` liefert die aktuellen Befunde (je Befund auch `einheitNr`, die TE-Nummer des Motors, bei Behältern und Antrieben ihre Nummer im Biogas-Bild, `null` bei Befunden der ganzen Anlage) für die Kachel Motoren im Cockpit; eine fremde Anlage ist 404.
`einheit_name` (in der Route `einheitName`) nennt den Motor so wie seine Zeile im Portal: die Bezeichnung, sonst „Motor n“, nie den Typ aus dem Bild ([Regel und Fälle](v2/erzeuger-einheit-name-vectors.json)).
Jede Bestätigung schreibt den Namen neu: ein umbenannter Motor heißt im offenen Befund und in der Meldung ab dem nächsten Lauf so wie in seiner Zeile.
Bei Behältern und Antrieben ist `einheit_name` der eingetragene Name, sonst die Art (bei mehreren Behältern gleicher Art mit Nummer, ein Antrieb immer mit Nummer), sonst „Behälter n“ oder „Antrieb n“ ([Regel und Fälle](v2/biogas-behaelter-antrieb-name-vectors.json)); die Bestätigung schreibt auch diesen Namen neu.
Die Dienste werten nur die erste Anlagensteuerung mit einem BHKW-Motor aus.

## Biogas-Lage für das Portal

`GET /api/v1/sites/{siteId}/biogas` und `PUT /api/v1/geraete/{id}/anlagensteuerung/biogas` gehören zum Modul Erzeuger und Vermarktung (`@ModulLesen`, `@ModulSchreiben`; ohne das Modul 403 `modul_nicht_gebucht`); in der Basis liegt nur der Befund „Motor steht“ (`GET .../biogas-befunde`, das ohne das Modul nur `motor_steht` nennt, nicht `motor_steht_ohne_grund`).

`GET /api/v1/sites/{siteId}/biogas/behaelter/{nr}/heute` (Modul Erzeuger und Vermarktung wie die Lage; `nr` 1 bis 8) liefert für die Behälterseite Temperatur und Füllstand eines Behälters seit Mitternacht (Berliner Zeit) als Mittel je 15 Minuten (`von`, `bis`, `temperatur`, `fuellstand`, je Punkt `zeit` und `wert`; keine Punkte ohne Wert); ein Behälter außerhalb 1 bis 8 oder ohne Anlagensteuerung ist 404 `behaelter_unbekannt`.

Namen und Grenze trägt das Portal an zwei Stellen ein, beide über dieselbe Route `PUT /api/v1/geraete/{id}/anlagensteuerung/biogas`: im Schritt Biogas des Assistenten und im Abschnitt Biogas der Anlagensteuerung (jede bestehende Anlage, nur mit dem Recht `geraet.einrichten`).

`GET /api/v1/sites/{siteId}/biogas` liefert die Werte des Biogas-Bilds für die Kacheln „Gas und Behälter“ und „Motoren“, den Abschnitt Biogas der Anlagensteuerung und die Motorwerte (`BiogasLageDienst`).
Jeder Wert trägt `wert`, `gemessenAm` und `aktuell`; unbekannt ist `wert: null`, nie 0, und ein Wert älter als 180 s oder als zwei Takte seines Felds (je nachdem, was länger ist; die 300-s-Felder also 600 s) ist nicht `aktuell`.
Der Gasspeicher in % gilt nur mit gültigem Bit 4 von `erzeuger.a.a_gueltig`.
`ueblich` je Behälter ist ein Anzeigeband (5. bis 95. Perzentil der Temperatur der letzten 7 Tage, erst ab 1 Tag Messwerten); es ist keine Grenze und löst keine Meldung aus.
Die Namen der Behälter (`b`) und Antriebe (`a`) stehen in `geraet.biogas_namen`, die Motorgrenze in `geraet.biogas_h2s_grenze_ppm`; beides schreibt nur der `PUT` oben.
Ein Motor hat keinen eigenen Namen: `name` jedes Motors ist der Name der Einheit, die sein Block nennt (`EinheitName`, wie Motorzeile, Befund und Meldung), umbenannt wird er an der Einheit.
Der `PUT` nimmt den Abschnitt `m` nur noch von Portalen aus der Zeit davor an, leer oder gleich dem Namen der Einheit; ein anderer Motorname ist 400.
Die Migration V20261224140000 hat eingetragene Motornamen in die Bezeichnung einer Einheit ohne Bezeichnung übernommen.
Steht ein Motor, nennt der Meldungssatz die Ursache aus der offenen Störung der Motorsteuerung („Der Motor meldet „…“.“), sofern sie zur Einheit passt.
