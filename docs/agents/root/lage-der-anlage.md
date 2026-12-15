# Eine Lage je Anlage („Live zuerst, der Rest kommt nach“)

Neu am 12.12.2026 (Konzept `vp-live-trotz-nachlieferung`, E1–E5 = A). Anlass: in der Nacht zum 12.12. nahm die
Datenbank ab 00:20 Uhr keine Werte mehr an. Die Boxen puffern und liefern nach, **die ältesten Werte zuerst**; am
Vormittag war das Cockpit deshalb drei Stunden alt und behauptete, die Anlagensteuerung melde sich nicht.

**Die Regel:** was mit einer Anlage gerade los ist, rechnet die Cloud an EINER Stelle aus
(`services/api`, Paket `lage`). Abzeichen, Streifen, Chip, Kacheln, Verlauf und Alarme lesen diese Lage. **Kein
Baustein urteilt mehr mit einer eigenen Uhr über die Anlage.** Ein neuer Baustein liest `lage`, er vergleicht nicht
`now − ts`.

## Die Lagen

`GET /api/v1/overview` trägt je Anlage `lage` (`LageDto`). `null` = keine Aussage (noch keine Werte, oder der Takt
steht länger als 60 s) – dann gilt alles wie ohne das Feld.

| `zustand` | Heißt | Erkannt an |
|---|---|---|
| `aktuell` | Werte höchstens 5 min alt | Messzeit des letzten gespeicherten Werts |
| `holt_auf` | alte Werte treffen ein | Messzeit alt, Box verbunden, und: Werte kamen in den letzten 5 min an, ODER der Schreibweg liegt zurück, ODER Box/VoltPilot sind seit ≤ 5 min wieder da |
| `werte_fehlen` | Box verbunden, es kommt nichts | keins davon; `quelle` nennt das Gerät nur, wenn die Box selbst es meldet |
| `box_nicht_verbunden` | kein Herzschlag seit 5 min | `device.device_status_seen_at` |
| `stoerung_voltpilot` | VoltPilot nimmt selbst nichts an | `StoerungsWaechter`, siehe unten |

**Vorrang:** frische Werte widerlegen alles; eine Störung bei VoltPilot schlägt jede Aussage über die Box; „nicht
verbunden“ schlägt jede Aussage über Geräte. Die sechste Lage des Portals, „Keine Verbindung“, kann nur der Browser
selbst sehen (Abruf scheitert) und steht deshalb nicht im Vertrag.

Nach dem Aufholen ist die Lage `aktuell`, aber `verlaufBis` noch gesetzt: Verlauf und Tagessummen kommen aus
`telemetry_rollup_15m`, und die bildet der Job `telemetry_rollups_job` nur alle 15 min neu. `restMinuten` rechnet den
nächsten Lauf mit ein. Den Job nicht aus der API anstoßen: zwei Läufe sperren sich gegenseitig.

## Live trotz Rückstand

Nur der 15-Sekunden-Herzschlag überholt beide Schlangen (Puffer der Box, Kafka). `Herzschlagbild` macht daraus
`lage.jetzt`, und zwar nur, was er eindeutig trägt:

- genau **eine** Box an der Anlage, alle Quellen gemeldet, Wert höchstens 60 s alt;
- nur Rollen, die auch der gespeicherte Wert hat (eine abgewählte Rolle taucht nicht wieder auf);
- Haus und Batterie nur bei einem Wechselrichter allein, oder Haus = PV + Netz **ohne** Speicher.

Was fehlt, ist `null` und im Portal „Stand …“, nie 0. `jetzt` ist **nur Anzeige**: es geht in keine Reihe, keine
Summe, keinen Alarm und keine Planung. Vollständig wird es erst, wenn die Box ihr eigenes Bild mitschickt.

## Störung bei VoltPilot

Kein Handschalter (E4 = A). `LageLaeufer` prüft alle 10 s in einem **eigenen Faden** (der gemeinsame
`@Scheduled`-Faden der API hängt bei einer klemmenden Datenbank selbst), vier Zeichen:

1. `verbindung` – die API hat den Broker seit 60 s verloren.
2. `datenbank` – die Schreibprobe (`schreibweg_probe`) scheitert seit 60 s. Lesen ging am 12.12., Schreiben nicht.
3. `schreibweg` – Datensätze warten, der Writer verarbeitet aber keinen.
4. `annahme` – mindestens zwei Boxen melden gelesene Werte, von keiner kommt etwas an. Eine einzelne Box beweist
   nichts.

Nach Start oder eigener Unterbrechung heißt ein fehlender Herzschlag 90 s lang nichts (`lauscht`).

`schreibweg_fortschritt` schreibt der Writer (`SchreibwegFortschritt`, alle 10 s, je Thema und Partition). Ohne diese
Zeilen sieht „die Cloud hängt hinterher“ aus wie „die Anlage liefert nichts“. Die Meldung wirft nie und hält den
Writer nicht auf. Der Rückstand gilt für das ganze Thema `telemetry.raw`, nicht je Anlage. Seit der
Writer bei einer Störung wartet statt zu überspringen (`WriterFehlerbehandlung`), steht der Fortschritt genau so lange,
wie nichts geschrieben wird.

## Im Portal

- `lage.ts` hält alle Wörter und Regeln (rein, getestet). `LageKontext.tsx` ist die Quelle für die offene Anlage: sie
  fragt im Live-Takt `GET /api/v1/sites/{id}/lage`; zwei Abrufe ohne Antwort = „Keine Verbindung“. Listen lesen `lage`
  aus der Übersicht.
- `liveWerte.ts` entscheidet für **alle** Bausteine, ob „Live“ da stehen darf: gespeicherter Wert höchstens 60 s alt,
  sonst Herzschlag, sonst „Stand …“. Ohne Verbindung nie „Live“. An einer Erzeugeranlage gelten 120 s
  (`VERALTET_MS`), weil die Box jeden Wert der Steuerung spätestens alle 60 s schickt.
- `useVerlaufLage.ts` begrenzt die Schraffur „wird nachgeliefert“ auf den letzten gezeigten Eimer (der Verlauf wird später
  gebildet als die Lage) und lädt nach, wenn der Stand um eine Viertelstunde vorrückt.
- Verglichen wird bis zum Stand der Werte (`energieKennzahlen({bis})`, `vergleichLaufend.ts`), nicht bis zur Uhrzeit.
- Ein neues Warnwort („meldet sich nicht“, „keine aktuellen Daten“) fragt vorher `lageSpricht(bild)`.
- Prüfbühnen: `e2e/lage-haus.html?lage=mittag&fall=…`, `e2e/lage-erzeuger.html?erzeuger=engelhardt&fall=…`
  (`&herzschlag=0` = Herzschlag ohne Werte).

## Verlauf und Warnungen

`LageDienst` beantwortet drei Fragen; die Aufrufer rechnen nichts selbst:

| Frage | Wer fragt | Folge |
|---|---|---|
| `liefertNach(anlage)` | `HistoryService`; Alarm „Anlagensteuerung liefert keine aktuellen Werte“ | kein „Gerät still“, keine Schluss-Lücke; der Alarm ruht |
| `werteUnterwegs(anlage)` | Schwellen über Messwerten, Messwert eines Geräts | rechnen nicht mit alten Werten |
| `boxUrteilOffen()` | „Box/Wallbox meldet sich nicht“, `LueckenMelder` | keine Schuld der Box, solange VoltPilot nicht hört, und 5 min danach |

„Ruht“ heißt in `UeberwachungsService.ruht`: nichts Neues auslösen **und** einen offenen Alarm offen lassen. Was die Box
selbst über ihre Geräte meldet (`datenquelle.liefert_daten`), ruht nie. Eine neue Wertart aus Messwerten gehört dort
hinein; Wallboxen (Herzschlag) und Börsenpreise nicht.

## Fallen

- `anlage_lage_merker` hält Beginn, Ursache und Aufholbeginn über einen Neustart. Führend ist der Speicher der API; im
  Betrieb löscht die Tabelle nur `LageRepository`. Mit dem Kundenbereich geht sie über den Löschzug; in
  `KundeDatenBestand` zählt sie nicht als Kundendaten (aus den Messwerten abgeleitet).
- **Eine** API-Replik vorausgesetzt, wie bei den MQTT-Listenern.
- `LageDienst` liest die Flotte als Admin-Rolle. Wer die Lage ausliefert, hat die Anlage vorher selbst unter RLS gelesen.
- Im Testlauf ist der Takt aus (`voltpilot.lage.enabled=false` im `pom.xml`); Tests rufen `aktualisieren(jetzt)`.

Tests: `LageAbleitungTest` (Regeln), `LageDienstDbTest` (der 12.12. auf echter Datenbank), `StoerungsWaechterTest`,
`HerzschlagbildTest`, `HistoryNachlieferungTest`, `UeberwachungLageTest`, `SchreibwegFortschrittTest`,
`WriterPipeTest.fortschrittIstGemeldet`; im Portal `lage.test.ts` und `e2e/lage.spec.ts` (die sechs Lagen und Engelhardt
um 09:33, Rechner und Telefon).
