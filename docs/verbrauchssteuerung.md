# Steuerbare Verbraucher

VoltPilot verbindet das physische Steuerprofil eines Verbrauchers mit einer Betriebsregel. Cloud-Planung, lokale Reaktion und Geräteschutz haben getrennte Aufgaben; die Freigaben bestimmen, welcher Pfad aktiv ist.

![Plan, Auftrag, Antwort und Wirkung](../frontend/portal/src/help/assets/plan-and-effect.svg)

```mermaid
flowchart TD
    G["Komponente: Verbindung, Leistung, Regelbarkeit"] --> Profil["Steuerprofil"]
    Wunsch["Kundenregel: wann, wie viel, bis wann"] --> Policy["Versionierte Policy"]
    Profil --> Validieren["Prüfen und aktivieren"]
    Policy --> Validieren
    Validieren --> Plan["Flexible Aufgabe: Cloud-Plan"]
    Validieren --> Reaktiv["Reaktive Regel: kompiliertes Edge-Artefakt"]
    Plan --> Core["Core: Arbitration, Guards, Zyklenschutz"]
    Reaktiv --> Core
    Core --> IO["Gerät"]
    IO --> Nachweis["Messung und bestätigter Fortschritt"]
```

## Modell

| Begriff | Bedeutung |
|---|---|
| Komponente / Entität | Physisches beziehungsweise steuerbares Objekt mit stabiler Identität |
| Steuerprofil | Ein/Aus, Stufen oder kontinuierliche Leistung; Grenzen und Failsafe |
| Policy | Versionierte Betriebsanforderungen, aktivierbar und pausierbar |
| Flexible Aufgabe | Benötigte Energie/Laufzeit innerhalb eines Fensters mit Frist |
| Reaktive Regel | Reagiert auf gültige lokale Signale oder vorberechnete Fenster |
| Handeingriff | Zeitlich begrenzte Änderung; keine Umgehung technischer Grenzen |

Quellen: `consumer_profile`, `consumer_policy` und Anforderungszustände in API/Flyway; [Policy-Schema](contracts/v2/consumer-policy.schema.json).

## Regel und Energiequelle

Eine Regel beschreibt Ziel, Bedingung/Zeitfenster, Verbindlichkeit und erlaubte Energiequellen. Ein/Aus-Verbraucher erhalten keine erfundene Teilleistung. Leistungsstufen, Mindestlaufzeit, Mindestpause und Startgrenzen müssen zur tatsächlichen Fähigkeit passen.

- Pflichtbedarf darf Netzstrom verwenden; das erzwingt keinen Netzbezug, wenn eine andere erlaubte Quelle genügt.
- Speicherentladung und Netzbezug sind getrennte Entscheidungen.
- „Verbraucher zuerst“ beziehungsweise „Speicher zuerst“ ordnet flexible Nutzung gegenüber dem Speicher ein, hebt aber keine Schutzgrenze auf.
- Energiezuordnung zwischen PV, Speicher, Netz und einzelnen Verbrauchern ist bilanziell. Sie ist keine Messung der physischen Herkunft einzelner Elektronen.
- Lokale Zeitfenster werden mit Zeitzone in konkrete Zeitintervalle umgesetzt. Sommerzeit und verstrichene Laufzeit getrennt behandeln.

## Vorrang und Aktivierung

Mehrere Anforderungen eines Verbrauchers werden zu einem zulässigen Ziel zusammengeführt. Schutz-, Netz- und Vertragsgrenzen bleiben über Nutzerwünschen. Reaktive Pflichtregeln können einen Marktplan über den begrenzten Flow-Override verdrängen; flexible Slots laufen über den Marktplan.

Die **technisch verbindlichen** Klassen, Quellberechtigungen und TTLs stehen unter [Arbitration](contracts/v2/edge-desired-arbitration.md). Eine vereinfachte Reihenfolge im Portal darf diese Regeln nicht ersetzen.

Die reaktive Regel einer Steuerart und der Heizstab-Regler lassen sich seit Steuerlogik Stufe 6 (dritter Teil) als Logik des Kerns ausführen: nach dem Schalter der Anlage, erst im Vergleich, dann auf einen ausdrücklichen Schritt; bearbeitet wird weiter die Steuerart ([Zusammenführen](contracts/v2/steuerlogik.md#zusammenführen-stufe-6-dritter-teil)).

Bei fehlgeschlagener Kompilierung bleibt der bisher aktive Stand maßgeblich. Speicherung einer Policy oder MQTT-Zustellung allein beweist noch keine laufende Geräteausführung. Deaktivieren/Pausieren muss ausgerollte Artefakte auch bei abgeschalteten Aktivierungsflags zurückziehen.

Eine **Szene** (Steuerung neu, E6; `SzenenService`, `/sites/{id}/scene`) ist kein eigener Schaltweg: sie pausiert die gewählten Verbraucher über denselben Pausenweg und merkt sich, welche sie selbst pausiert hat. Beim Beenden setzt sie genau diese fort; ein vorher pausiertes oder zwischendurch von Hand fortgesetztes Gerät bleibt unberührt. Weil Fortsetzen das Steuerungs-Flag braucht, verweigert der Server das Einschalten einer Szene ohne `voltpilot.consumer-control.enabled`. Was beim Beenden nicht fortgesetzt werden kann, bleibt in der Szene und wird benannt.

## Sonne + Speicher

Ladequelle unter „Womit laden?“ neben „Nur Sonne“, „Sonne + Minimum“ und „Günstig“; die Moduswahl „Aus · Smart · Schnell“ bleibt (Kapitän, 06.10.2026). Steckt ein Auto, bekommt es den PV-Überschuss **plus** die Speicherenergie über einer **Untergrenze**: so viel bleibt im Speicher, dass das Haus laut vorsichtiger Prognose bis zur nächsten Erzeugung ohne Netzbezug auskommt. Netzstrom gibt es in dieser Quelle nicht. Bestandsaufnahme und Entscheidungen: [Konzept](konzepte/sonne-speicher/README.md).

| Teil | Regel | Ort |
|---|---|---|
| Wort | Steuerart `quelle=ueberschuss`, `ueberschussModus=speicher`; Box-Bahn `nur_sonne` plus `charge_points[].storage_release`. Eine Box ohne das Flag fährt „Nur Sonne“. Karte `optionen.quellen[ueberschuss_speicher]` mit Sperrgrund (keine PV, keine OCPP-Säule, kein Speicher, keine Kapazität) | API `SteuerartSatz`, Portal `steuerung/laden.ts`, [Vektoren](contracts/v2/sonne-speicher-vectors.json) |
| Untergrenze | Cloud, je Viertelstunde im v1-Fahrplan (`slots[].ev_release_floor_soc_pct`, `ev_release_max_discharge_kw`, `ev_release_reason`) | `services/optimization/…/storage_release.py` |
| Freigabe | Box, gegen Messwerte; jede Unbekannte endet als „Nur Sonne“. Stufe `frei` bei gesteuertem, `frei_beobachtet` bei nur beobachtetem Speicher | `edge-app/core/internal/lastmgmt/release.go` |
| Reserve | je Anlage, `site_charging_config.storage_release_reserve_kwh`, 0–100 kWh, `null` = Vorgabe **1,0 kWh** | `PUT /sites/{id}/charging-config/storage-release`, Portal Reiter Laden |

**Rechnung (Cloud).** Rückwärts in gespeicherten kWh: `E(Ende) = E_lo`; Defizit-Slot `E(t) = E(t+1) + min(Last'−PV', P_ent)·Δt/η`, Überschuss-Slot `E(t) = E(t+1) − min(PV'−Last', P_lad)·Δt·η`; dann `max(E_lo, ·)`. `E_lo` ist der Reservestapel des Speichers plus Reserve der Anlage. Die Kappung nach unten ist Kausalität (ein späterer Überschuss bezahlt kein früheres Defizit); der volle Speicher steckt in der Kappung bei `E_hi`: braucht die Zukunft mehr, als er fasst, ist Netzbezug dort ohnehin unvermeidlich, und die Rechnung läuft ab „voll“ weiter. Ist schon der Bedarf jetzt gekappt, gibt es keine Freigabe. Eine Freigabe bis zur Untergrenze erhöht den prognostizierten Netzbezug nie; ein Überschuss-Slot hält den höheren seiner beiden Ränder.

**Horizont.** Bis zur nächsten Erzeugung: nach der nächsten Nacht die erste Viertelstunde, in der die vorsichtige Sonne die vorsichtige Last deckt, sonst der ganze nächste Tag (ein trüber Folgetag hebt die Untergrenze). Der Fahrplan endet mit den Börsenpreisen, vor der Day-Ahead-Veröffentlichung also um Mitternacht; die Rechnung läuft dann über die frische gespeicherte Last- und PV-Prognose weiter (höchstens 48 h, ohne Handel). Reicht auch sie nicht so weit, gibt es keine Freigabe (`prognose_zu_kurz`).

**Vorsicht und Reserve.** Last × (1 + Q0,9 des gemessenen relativen Nachtfehlers), PV × (1 − |Q0,1| des gemessenen PV-Tagesfehlers), je Anlage und aktivem Modell, nur in die vorsichtige Richtung ([Prognosen](forecasting.md#unsicherheit-für-sonne--speicher)). Unter sieben auswertbaren Nächten/Tagen gelten +25 % / −30 % (größte belegte Nachtabweichung der Plattform: +24 %). Die Reserve von **1,0 kWh** kommt dazu und deckt, was die Viertelstundenrechnung nicht sieht: späteren Sonnenaufgang, bis zu 15 Minuten alten Fahrplan, Unschärfe des gemessenen Ladestands; sie trägt eine übliche Nacht-Grundlast von 0,3–0,5 kW zwei bis drei Stunden. Eine größere Pauschale würde die schon eingerechnete Prognose-Unsicherheit doppelt zählen; wer mehr Sicherheit will, stellt die Reserve höher.

**Rückfall „Nur Sonne“.** Ohne Untergrenze (Grund im Fahrplan): kein gemessener Ladestand, Speicher von Regel oder Handeingriff gehalten, Prognose fehlt oder ist älter als 120 min (`prognose_veraltet`), reicht nicht bis zur nächsten Erzeugung (`prognose_zu_kurz`), Nachtbedarf oder Reserve über der Kapazität. Die Box gibt zusätzlich nichts frei ohne frischen Fahrplan, ohne Untergrenze im laufenden Slot (`plan_handelt`), bei unbekanntem oder veraltetem Ladestand, ohne frische Messung von Netz und Speicherleistung, wenn der Speicherpfad nicht bereit ist (`speicherpfad`: Automatik pausiert, Speicher von Regel oder Handeingriff gehalten, Planrückfall, Wechselrichter-Messung nicht frisch, Not-Aus, gesteuerter Speicher ohne bestätigte Rückmeldung), bei BMS-Sperre und nach gemessenem Netzbezug während der Freigabe (über 0,5 kW für 90 s → 15 min Sperre, `wirkung`). Hysterese: Start 2 Punkte über der Untergrenze, Stopp 0,5 Punkte darüber.

**Fahrplan gegen Kundenwahl.** Die Untergrenze entsteht nach dem Lösen; Zielfunktion, Arbitrage und STUR-Messlatte bleiben unverändert, jeder 15-min-Lauf rechnet vom gemessenen Ladestand neu. In Handels-Viertelstunden (geplanter Netzbezug über 0,05 kW: günstige Stunde, Netzladen, PV-Bus-Laden mit parallelem Bezug; oder Speicherverkauf) gibt es keine Untergrenze – der Fahrplan gewinnt; ein geplanter Verkauf hebt die Untergrenze davor. In Eigenverbrauchs-Viertelstunden gewinnt die Kundenwahl: plant der Fahrplan dort ein Laden des Speichers, senkt die Box es auf den gemessenen Wert `pv − load` (nur nach unten, durch Untergrenze und Guards begrenzt), damit das Auto nicht aus dem Netz lädt, während die Sonne den Speicher füllt. Speicherenergie im Auto ist bilanziell Eigenverbrauch; Plan- und Messseite verwenden dieselben Tarifgrundlagen wie bisher.

**Physik.** Die Wallbox ist Hauslast (`house = pv + grid − battery`); der Speicher deckt sie über seine normale Regelung (Eigenverbrauch, Defizitdeckung, Lastfolge). Es gibt keinen neuen Schreibhebel am Speicher, nur die Absenkung einer geplanten Ladung. Die Box muss den Speicher für diese Quelle nicht steuern (Kapitän, 07.10.2026); sie steuert die Wallbox, und es gibt zwei Wege:

| Speicher | Bereit, wenn | Stufe | Absenkung einer geplanten Ladung |
|---|---|---|---|
| **gesteuert** (Modell-/Gerätefreigabe, `control_enabled` auf `edge/setpoint`) | kein Haltegrund und bestätigte Rückmeldung (`held`) | `frei` | ja, in Eigenverbrauchs-Viertelstunden |
| **beobachtet** (ohne Modell-/Gerätefreigabe, z. B. Edge Light oder Docker-Box mit nicht freigegebenem Speicher) | kein Haltegrund, frischer Ladestand, frisch gemessene Speicherleistung, keine BMS-Sperre, Speicher an der Anlage (Untergrenze der Cloud, die einen Speicher mit Kapazität voraussetzt) | `frei_beobachtet` | nein, es gibt keinen Schreibhebel |

Beim beobachteten Speicher deckt sein Wechselrichter im Eigenverbrauch die Wallbox wie jede Hauslast von selbst (Edge-Light-Pilot, 04.10.2026: 5,3 kW aus dem Deye ins Auto, ohne Steuerung durch VoltPilot). Die Box nimmt die Ladeleistung zurück, sobald der Speicher die Untergrenze erreicht; Untergrenze, Hysterese und Wirkungsprüfung gelten unverändert. Steckt der Wechselrichter in einem anderen Modus (Netzladen, Halten, Zeitprogramm), zieht das Auto Netzstrom, und die Wirkungsprüfung sperrt die Freigabe nach 90 s für 15 min. Ein **gesteuerter** Speicher ohne bestätigte Rückmeldung gibt dagegen nichts frei: er regelt nicht selbst, sondern folgt dem Sollwert der Box, und ohne Rückmeldung schaltet die Box genau die Korrekturen ab, die ihn dem Haus folgen lassen (Defizitdeckung, Ladungsabsenkung). Er kann also auf dem Planwert oder in einer erzwungenen Ladung stehen, während das Auto zieht. Unter Not-Aus (`VP_CONTROL_ENABLED=false`) steuert die Box auch die Wallbox nicht; dort gibt es keine Freigabe.

**Mehrere Ladepunkte, Vorrang, andere Verbraucher.** Die Freigabe ist eine Leistung: `min(Entladeleistung laut Plan, Nennband, BMS) − Hausdefizit, das der Speicher schon deckt`. Der Zuteiler bucht sie als weitere Lesart derselben Überschuss-Bahn und zieht jede quellengebundene Zuteilung davon ab; alle Ladepunkte auf der Quelle bekommen sie zusammen höchstens einmal, verteilt wie bisher (Rangliste beziehungsweise Vorrang-Säulen zuerst, gleiche Ränge fair). Bei gemischten Quellen wird stufenweise gefüllt: kein „Nur Sonne“-Nachbar erreicht Speicherenergie, und kein Ladepunkt auf „Sonne + Speicher“ nimmt ihm seine Sonne. Über der Untergrenze erreicht ein Ladepunkt auf der Quelle den ganzen Überschuss plus Freigabe, auch wenn der Speicher sonst vor den Autos steht („Speicher vor Auto“ oder Rangliste); an oder unter ihr bekommt er nur, was nach dem Speicher übrig bleibt, auch bei „Auto vor Speicher“ – die Untergrenze hat die Sonne für die Nacht eingeplant. Ladepunkte auf anderen Quellen behalten den Vorrang der Anlage. Andere Verbraucher bekommen keine freigegebene Speicherenergie; was der Speicher für sie deckt, ist Hausdefizit und verkleinert die Freigabe.

**Ladeziel.** Kombinierbar: das Ziel bleibt dieselbe Anforderung wie bei „Nur Sonne“ mit Ziel („Sonne und freigegebener Speicher zuerst, Rest in den günstigsten Stunden“); wie es seinen Rest lädt, ändert die Quelle nicht. Die Freigabe kommt nur in Eigenverbrauchs-Viertelstunden des Speicherplans dazu und verkleinert den Rest. Den Netzrest verlangt der Kunde mit dem Ziel ausdrücklich; „kein Netzstrom“ gilt für die Quelle ohne Ziel. Zieht die Anlage während einer Freigabe Netzstrom, nimmt die Wirkungsprüfung die Freigabe zurück.

**Fahrplan und Steuerstand.** Die Box meldet in jedem Herzschlag, ob VoltPilot den Speicher steuert (`battery_control`: `gesteuert`, `beobachtet`, `not_aus`; [Vertrag](contracts/speicher-steuerstand.md)), auch ohne Rücklesung und auf Edge Light. Die API legt es je Box ab, der Optimierer liest es je Speicher über `asset.device_id`. Ist die Meldung frisch (höchstens 10 min) und steuert VoltPilot den Speicher nicht (beobachtet oder Not-Aus), plant der Optimierer ihn als Eigenverbrauch: Laden und Entladen folgen der Regel des sturen Speichers (jeden Überschuss sofort laden, jedes Defizit sofort decken, nie aus dem Netz, nie ins Netz), ohne Vollmachten und ohne Nacht-Wertfunktion. Die Untergrenze entsteht dann ohne Handelsprüfung und ohne Verkaufsentnahme, denn Netzbezug heißt in diesem Plan „Speicher laut Prognose leer oder an der Leistungsgrenze“, nicht „der Plan wählt Netzstrom“. Fehlt die Meldung, ist sie veraltet oder unbekannt, gilt der Speicher als gesteuert (Stand vor dem Steuerstand).

Warum der ganze Plan und nicht nur die Untergrenze (Entscheid 07.10.2026, [Konzept](konzepte/sonne-speicher/README.md) Entscheidung 10): Der Speicher folgt seiner eigenen Eigenverbrauchsregelung, ein Handelsplan ist für ihn eine Behauptung, die niemand ausführt, auch in Fahrplan und geplanter Ersparnis. Nur die Untergrenze ohne Handelsprüfung zu rechnen und den Handelsplan stehen zu lassen, wäre beim Wechsel auf gesteuert unsicher: Die Box führte dann einen Netzlade-Slot aus, der eine Untergrenze trägt, und das Auto zöge Netzstrom, bis die Wirkungsprüfung sperrt.

**Nach einem Wechsel** „gesteuert ↔ beobachtet“ entscheidet die Box sofort nach ihrem eigenen Stand (`frei` oder `frei_beobachtet`). Der Plan folgt mit dem nächsten Lauf, nachdem die API den Herzschlag gespeichert hat, also nach höchstens einem Takt (15 min). Dazwischen ist jede Kombination sicher. Gesteuert → beobachtet: Die Box hält den Handelsplan, dessen Handels-Viertelstunden keine Untergrenze tragen; das gibt zu wenig frei, nie zu viel. Beobachtet → gesteuert: Die Box führt den Eigenverbrauchs-Plan aus, der weder aus dem Netz lädt noch verkauft; es fehlt für einen Takt nur der Handelsertrag. Eine Hysterese braucht es deshalb nicht. Schalter: `OPTIMIZER_BATTERY_CONTROL_ENABLED` (aus = jeder Speicher gesteuert), `OPTIMIZER_BATTERY_CONTROL_MAX_AGE_MINUTES`.

**Nachweis.** Rechnung: `test_storage_release.py` (12:00 sonnig, 12:00 vor der Day-Ahead-Veröffentlichung, 20:00, trüber Folgetag, voller Speicher, veraltete Prognose, Monotonie, Handel). Steuerstand: `test_battery_control.py` (beobachteter Speicher nachts bei dynamischem Tarif bekommt Untergrenze und Freigabe, gesteuerter bleibt byte-gleich, Frische-Regel), `battery_control_test.go` (dasselbe Tor wie die Freigabe), `BatteryControlBlockTest`. Box: `release_test.go`, `release_vectors_test.go`, `ocpp_release_test.go` und `ocpp_release_observed_test.go` (beobachteter Speicher: Freigabe, Rücknahme an der Untergrenze, Wirkungsprüfung, keine Ladungsabsenkung) gegen den OCPP-Simulator. **Nur im Simulator belegt:** dass der reale Speicher die Wallbox über seine Eigenverbrauchsregelung deckt und die Ladungsabsenkung wirkt; einen Hardware-Prüfstand ersetzt das nicht. Zur Laufzeit sichert die Wirkungsprüfung (gemessener Netzbezug → Sperre) diese Annahme ab. Beim beobachteten Speicher ist sie die einzige Absicherung; den Arbeitsmodus des Wechselrichters liest die Box nicht.

## Offline-Verhalten

| Situation | Verhalten |
|---|---|
| Marktplan veraltet | Markt-Wünsche zurückziehen; lokale zulässige Wünsche/Failsafe übernehmen |
| Lokale Pflichtregel, Signale frisch | Kann innerhalb der Schutzgrenzen weiter ausgewertet werden |
| Benötigtes Signal unbekannt/veraltet | Kein erfundener Wahrheitswert und kein neuer Start daraus |
| Vorberechnetes Preis-/Zeitfenster endet | Bedingung unbekannt; keine unbegrenzte Fortsetzung |
| „Günstig“ ohne frischen v2-Plan für diesen Verbraucher | Kein Netzstrom zu einem unbekannten Preis: eine OCPP-Säule fährt die Bahn `nur_sonne` (Sonnenüberschuss lädt, sonst Pause), jeder andere Verbraucher seinen Failsafe |
| Fristaufgabe ohne frischen v2-Plan für diesen Verbraucher | Begrenzter Deadline-Fallback nur mit bestätigtem eigenem Fortschritt; ein frischer Plan, der nur andere Komponenten steuert, schaltet ihn nicht stumm |

„Günstig“ (`reactive` + `opportunistic` mit reiner Preisbedingung, auch die SG-Ready-Freigabe bei günstigem Strom) hat keinen Edge-Ausführer; der Optimierer macht daraus das Preisfenster (`consumer_inputs`, Grund `price_below_threshold`).
In jedem Slot mit Bezugspreis unter der Grenze plant er die Zielleistung, in jedem anderen ausdrücklich aus; liegt im Horizont kein Slot darunter, bleibt der Verbraucher trotzdem im Plan und ist überall aus.
Beim festen Preis mit [Netzentgelt nach Uhrzeit](agents/root/netzentgelt-nach-uhrzeit-modul3.md) zählt statt der Grenze die billigste Stufe des Quartals; ohne günstige Stufe lädt nur ein Ladepunkt zum normalen Preis, jeder andere Verbraucher wartet.
Eine Säule, die nur `limit_kw` kennt, bekommt Plan-Slot und Deadline-Fallback als Grenze (`consumerCommandsFor` im Core): `setpoint_kw` wird die Grenze selbst, `on_off` aus wird 0 kW, `on_off` an die Obergrenze der Säule (Nennleistung aus dem Registry, sonst die Einrichtungs-Obergrenze der Box: Nennleistung × Stecker, ohne Nennleistung das planbare Anschlussbudget); ohne jede Obergrenze bleibt `on_off` an unübersetzt. Der Rig `edge-app/test/e2e-guenstig.sh` belegt die Kette am OCPP-Simulator.
Ihr Steuerprofil hat trotzdem die Regelart `continuous`, nie `on_off` (eine Box vor W-02 verwirft das Wort an der Säule, die Übersetzung oben ist nur das Netz darunter), und die Nennleistung je Stecker aus dem Ladesäulen-Dokument (`rated_kw` beim Anbinden; ein Profil ohne sie bekommt sie beim nächsten Herzschlag der Box). Ohne Nennleistung plant der Optimierer die Säule nicht und protokolliert den Grund (`consumer.compile_failed`). Profil und Dokument, wie die API sie anlegt: [Vektoren](contracts/v2/ladepunkt-profil-vectors.json).

Der Deadline-Fallback nutzt `flex_requirements` aus dem Registry-Push und beginnt erst am berechneten spätesten Startpunkt. Er ist intern zwischen `flow` und `market` eingeordnet, durchläuft dieselben Guards und weicht einem frischen Plan, der diesen Verbraucher im laufenden Slot tatsächlich hält (Frische je Komponente, `planServes` im Core). Unbekannter Fortschritt startet keine Aufgabe; nach Fristende wird ein verpasster Bedarf als solcher ausgewiesen.

## Rückmeldung und Portal

Die Kundenoberfläche trennt Gerät anlegen, Betriebsregel erstellen und Ausführung prüfen. Tatsächliche Zustände sind etwa geplant, aktiv, begrenzt, unbestätigt oder verpasst. Sollleistung zählt nicht als gemessene Erfüllung.

Geräte-/Typfreigabe, Verbindungsprüfung und globale Flags sind verschiedene Voraussetzungen. Herstelleradapter für go-e und Shelly sowie OCPP sind vorhanden; ihre Existenz bedeutet keine pauschale Freigabe jedes realen Modells.

**Womit laden? (Konzept k1, 23.10.2026).** Die vier Ladequellen tragen überall Namen und Versprechen aus `glossar.ts` (`LADEQUELLE`, `LADEQUELLE_VERSPRECHEN`).
Das Blatt „Womit laden?“ zeigt je Quelle eine SCHÄTZUNG bis zur Abfahrt (`steuerung/ladeVorschau.ts`): Ladeleistung je Viertelstunde nach Sonne, Speicher und Netz, die mögliche Menge, den Netzanteil und Ø ct/kWh (Netz zum Bezugspreis `importPriceCtKwh`, Sonne und Speicher zum Einspeisewert `exportValueCtKwh`; fehlt ein gebrauchter Preis, gibt es keinen Schnitt).
Annahmen: Abfahrt ohne Ziel ist der nächste Morgen 7:00 (mindestens vier Stunden hin), mit Ziel dessen Uhrzeit; der Ladepunkt wird allein mit dem Überschuss der Anlage gerechnet (die Karte nennt seinen Platz); die Untergrenze von „Sonne + Speicher“ kommt aus dem Fahrplan, wo er eine trägt, sonst rechnet das Portal sie grob nach.
Antippen ändert nur die Vorschau, erst „So laden“ schreibt die ganze Steuerart; das Ladeziel wohnt im selben Blatt, das Ziel-Blatt fragt kein zweites „Womit?“.
Ein Ladepunkt auf dem Anlagen-Standard `sofort` sagt „Lädt immer sofort voll“; „Smart“ öffnet dann das Blatt mit der Vorauswahl „Sonne + Minimum“ und setzt nichts still.
Nach „So laden“ zeigt die Karte drei Schritte: gesendet › Box hat übernommen › Wirkung gemessen.
Den zweiten belegt das Echo der Bahn je Säule im Herzschlag ([Vertrag](contracts/ladepunkt-quelle-echo.md)), verglichen mit der Wahl je Säule; eine ältere Box ohne Echo bleibt „noch nicht bestätigt“.

## Heizstab-Verlauf (Speicher und Route)

Die API führt für jeden Heizstab, den VoltPilot schaltet, einen Verlauf der bestätigten Ausgänge (Phasen L1 bis L3) in `consumer_stage_event`.
Geschrieben wird nur aus Wechseln im bestehenden Herzschlag-Strom (`StufenVerlaufSchreiber`, vom `ConsumerRuntimeStatusListener` aufgerufen, weil nur er den vorherigen Stand kennt); die Box ändert sich nicht.
Der Verlauf beginnt am Tag der Auslieferung, es gibt keinen Nachtrag.
Der Mandant kommt aus der Gerätezuordnung, nie aus der Nutzlast; die Tabelle steht unter RLS mit FORCE.
Aufbewahrung: 90 Tage, je Verbraucher und Tag höchstens 1000 Zeilen (danach ein Vermerk `gedeckelt`).
Eine Box-Lücke (über 60 Sekunden ohne Herzschlag) ist eine eigene Zeile; die Phasen sind dort unbekannt, nicht aus.
Die Quelle (Sonne, Hand, Plan) folgt aus Zustand, Reason-Code und Regler-Code des Herzschlags; ohne Beleg bleibt sie leer.

`GET /api/v1/sites/{siteId}/consumers/{id}/verlauf?tag=YYYY-MM-DD&tage=1|7` liefert Abschnitte, Lücken, Ereignisse (Handeingriff, Pause, Einstellungen aus `consumer_audit_event`, Befehlsprotokoll) und Summen je Phase und Quelle.
`tag` ist der letzte Tag des Fensters; Tage sind Berliner Kalendertage (23 oder 25 Stunden an Umstelltagen), Intervalle sind minutengenau halboffen.
Die Energie folgt dem Tageszähler `stufe_energie_kwh_heute` der Box, der bei Boxen ohne die Umstellung auf den Berliner Tag (VOE-272) in UTC zählt und bei jedem Neustart neu beginnt: jeder Sprung steht als Zeile `zaehler`, der Verlauf rechnet nie darüber hinweg. Die Tagessumme weicht deshalb bei einer solchen Box und nach jedem Neustart vom Wert der Steuerung ab; bei einer solchen Box gilt: von der Berliner bis zur UTC-Mitternacht (eine Stunde im Winter, zwei im Sommer) zeigt die Box noch den Vortag, danach fehlt ihr, was der Stab in dieser Zeit heizte, und nach einem Neustart fehlt ihr, was davor lief - beides bis zum Ende des Berliner Tages (Ursache auf der Box: VOE-272).
Die Route nutzt denselben Site-Zaun wie `/consumers/{id}/status`; ein serverseitiges Paketgate gibt es für Verbraucherrouten noch nicht (VOE-161).

Das Portal zeigt ihn auf der Geräteseite eines Heizstabs, den VoltPilot schaltet, als Karte „Verlauf“ im Baustein Heute (links unter Jetzt, am Handy nach der Steuerung; kein eigener Reiter): Kopfzahl, eine Spur je Phase, gefärbt nach dem Grund (Sonnenüberschuss, Von Hand, Günstige Stunden; „Keine Daten“ grau schraffiert, nie „aus“), Ablesung mit „Ein:“ und „Aus:“, Ereignisliste; „7 Tage“ ist ein Heizkalender, Pfeile reichen 90 Tage zurück.
Alle Werte kommen aus der Route, das Portal rechnet keine zweite Energie; „an“ heißt Relais bestätigt geschlossen, kWh bleibt „angenommen“.
Die Ableitung ist `frontend/portal/src/heizstabVerlauf.ts` (Test dort, Fixture `src/test/heizstabVerlaufFixtures.ts`), die Komponente `components/HeizstabVerlauf.tsx`, die Prüfung `e2e/heizstab-verlauf.spec.ts` auf der Bühne `e2e/heizstab-geraet`.
Ein nur gemessener Heizstab zeigt die Karte nicht.

## Betrieb und Tests

[Betriebshandbuch](verbrauchssteuerung-betrieb.md) für Flags, Freigabe und Rücknahme. Belege: API-`ConsumerApiTest`, Policy-Compiler-/Broker-Tests, Co-Solver-Szenarien, Edge-Arbitration-/Deadline-/Zyklenschutztests und Portal-Regeltests.
