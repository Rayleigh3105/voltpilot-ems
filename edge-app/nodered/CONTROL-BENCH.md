# Geräte am Prüfstand freigeben

Diese Referenz enthält die Messprogramme je Treiber. Für den Einstieg: [Edge-Laufzeit](../../docs/edge-runtime.md). Registerantwort, Ausführungsmodus und gemessene Wirkung getrennt belegen.

```mermaid
flowchart LR
  Read[Lesen und Modell prüfen] --> Trial[Begrenzter First-Light-Test]
  Trial --> Verify[Rücklesen und Wirkung messen]
  Verify --> Grant[Freigabe für dieses Gerät]
  Grant --> Watch[Schutz und Rückfall weiter überwachen]
```

`VP_CONTROL_ENABLED` ist standardmäßig an. Die Familien-Allowlist enthält `sunspec`; zusätzlich kann eine gerätebezogene First-Light-Freigabe den dafür vorgesehenen Treiber erlauben. Eine Pilotfreigabe darf nicht ungeprüft auf die ganze Familie übertragen werden. KACO besitzt darüber hinaus eine harte Treibersperre.

Die Steuerung wird nach `control_tier` gewählt: 0 nur lesen, 1 SunSpec, 2 Hersteller-EMS, 3 Deye-ToU. Deye-Fernsteuerung und ToU sind gebaut; der tatsächliche Schreibweg hängt von Firmware, Skalierung und Freigabe ab. Konkurrierende externe Regler vor dem Test ausschließen.

## First-Light-Kalibrierung (`:8484`, der geführte erste Schreibbefehl)

Der **allererste echte Schreibbefehl** auf einen produktiven Kundenspeicher läuft über
die geführte **First-Light-Kalibrierung** auf `:8484` (Karte „Steuerung kalibrieren",
`static/calibration.js` → `POST /api/calibration/*`). Sie ersetzt das manuelle
„kleinen Wert schreiben → zurücklesen → prüfen, ob sich die Batterie richtig bewegt"
aus report §5.7 durch eine sichere, auf **jeder Achse begrenzte** Bedienoberfläche:

- **Getrennter, eng begrenzter Schreibpfad** (nicht der Optimierer-Pfad) und bewusst
  **NICHT über die Zertifizierungs-Allowlist gegated** – genau das ist der Sinn: sign/scale
  am echten Gerät beweisen, BEVOR es zertifiziert wird. Der Bypass betrifft **nur** die
  Zertifizierung; `VP_CONTROL_ENABLED` (Not-Aus) muss weiter EIN sein.
- **Kleiner Betrag:** `|Sollwert| ≤ VP_CALIBRATION_MAX_KW` (Default **1,0 kW**), zusätzlich
  durch `guards.Clamp` begrenzt – die Oberfläche kann physisch nicht mehr kommandieren.
- **Kurz + Auto-Neutral:** jeder Testschreib **kehrt nach `VP_CALIBRATION_TTL_SECONDS`
  (Default 30 s) selbsttätig auf Neutral (Release) zurück** – ein Controller-eigener
  Watchdog, auch wenn die Oberfläche geschlossen ist. Der Befehl **rastet nie ein**.
- **Ein-Klick-Abbruch** („Abbrechen → Neutral"), ausgeschaltet per Voreinstellung
  (erst scharfschalten), jeder Schreib wird protokolliert.
- **Beobachten + prüfen an einer Stelle:** die Register-Rückmeldung („Kam der Befehl an?",
  aus der Karte „Steuerung & Bestätigung") plus die **Telemetrie-Differenz** („Hat die
  Batterie sich bewegt?" – gemessene Batterieleistung vs. kommandiert), damit **Vorzeichen
  und Größe sichtbar** werden. Falsches Vorzeichen → `invert_control_sign` setzen und erneut
  testen; ~10× daneben → `power_scale` = 10 (HV) und erneut testen (persistiert auf die
  Deye-Verbindung).
- **Freigabe = gated auf bestandene Kalibrierung:** erst wenn Vorzeichen UND Skala bestätigt
  sind, wird „Steuerung freigeben" freigeschaltet. Das ist eine **PER-GERÄT**-Zertifizierung
  (`calibration-certified.json` im Data-Dir, in `Agent.controlCertified` mit der
  Env-Allowlist gemergt) – danach steuert der Fahrplan **diesen** Wechselrichter live. Es
  **auto-zertifiziert nie**.
- **Andere Auswahl = neue Kalibrierung:** Ändert sich danach Marke, Modell, Familie, ein
  Batterie-Vorzeichen (Steuerung oder Messung) oder `power_scale`, nimmt die Box Freigabe,
  Bestätigungen und Steuerweg zurück - egal ob über die Korrektur-Knöpfe, das
  Wechselrichter-Formular oder den Abgleich aus dem Portal. Eine neue Adresse behält sie.

**Verhältnis zur Checkliste unten:** First-Light deckt die interaktiven Sign-/Scale-/
„Batterie bewegt sich"-Punkte am echten Gerät ab. Die restlichen Prüfpunkte (Limit-vs-Force,
EEPROM-Kadenz innerhalb der Endurance, Fail-Safe-Verhalten, Dual-Controller) bleiben Sache
der Bench-Sitzung. Die **fleet-weite** Freigabe einer Familie bleibt der Allowlist-Eintrag
(`VP_CONTROL_CERTIFIED_FAMILIES`); die First-Light-Freigabe ist die geräte-lokale Variante
für die erste Inbetriebnahme. Wo alles liegt: `internal/config` (die zwei Knöpfe),
`internal/calibration` (reine Zustandsmaschine + Verdikt), `agent/calibration.go` (der
Schreibpfad + Watchdog + Persistenz), `inverter-control-routing.js` (der Executor-Bypass),
`static/calibration.js` (die Oberfläche).

## Vor der Sitzung

- Steuerung an einem **Ersatz-/Testspeicher** verifizieren, nie am produktiven
  Kundenspeicher. Ein falscher Schreibbefehl kann die Batterie beschädigen.
- Nur mit gesetzten Software-Klammern (Strom-/SoC-/Leistungsgrenzen) arbeiten; die
  Guards des Core (`guards.Clamp`) begrenzen den kW-Sollwert bereits, der Adapter darf
  ihn nie aufweiten.
- Read-Pfad muss stehen: der `deye/solarman-probe.js`-Dump (`node solarman-probe.js
  --ip <logger> --serial <n> --family hybrid_3p`) muss plausible Messwerte liefern,
  bevor überhaupt geschrieben wird.

## Deye zuerst: hat dieses Gerät die FERNSTEUERUNG? (10 Sekunden, rein lesend)

Seit Deye-Protokoll **V105.1** gibt es einen echten externen-EMS-Registerblock **1100–1121**
(Fernsteuerung/Remote Mode): ein vorzeichenbehafteter Leistungssollwert für die Batterie,
abgesichert durch einen **Totmannschalter im Wechselrichter**. Er ist **firmwareabhängig**.
Das ist der billigste und entscheidendste Prüfstand-Schritt überhaupt - **vor** allem anderen:

```bash
# auf der Edge-VM, im selben LAN wie der Logger - NUR LESEN (FC03)
node edge-app/nodered/deye/solarman-probe.js \
  --ip <logger-ip> --serial <LOGGER-Seriennummer> \
  --start 0x044C --count 22          # = Register 1100..1121
```

| Ergebnis | Bedeutung | weiter |
|---|---|---|
| Modbus-Ausnahme / keine Antwort / nur Müll | Fernsteuerung **nicht vorhanden** | Zeitfenster-Checkliste unten |
| Plausible Werte, insbesondere **`1101 = 0xFFFF`** (der dokumentierte „Watchdog aus"-Standard) | Fernsteuerung **vorhanden** | hier weiter |
| `1104` in 0..2 **und** `1105` in 0..5 | PR-#978-Lage → Sollwert auf **1109** | der Adapter schreibt genau diese Lage |
| `1106` in 0..1 und `1111` sieht wie ±1200 aus | ältere V105.1-Lage (AC-seitig) | VoltPilot schreibt sie **nicht** und fällt auf ToU zurück |

Die Edge-App macht dieselbe Prüfung von selbst (zwei FC3-Lesebefehle, gecacht pro Logger, bei
Neustart erneut) und zeigt das Ergebnis auf der `:8484`-Karte „Steuerung & Bestätigung" als
**Fernsteuerung (Remote Mode)** bzw. **Zeitfenster-Steuerung (ToU)** an. Fehlt die Fernsteuerung,
kann Deye-Support sie per Firmware-Update **aus der Ferne** einspielen (`servicede@deye.com.cn`,
Seriennummer des Wechselrichters angeben) - Quelle: openEMS-Community #2541.

### Checkliste Deye FERNSTEUERUNG (pro Modell/Firmware)

Voraussetzung: **mittlerer SoC (40–70 %)**, ruhige Batterie (siehe „Ruhige Ausgangslage" oben),
Modell im Katalog ausgewählt (die Nennleistung kommt daher - der Sollwert ist 0,1 % davon).

- [ ] **Der erste Schreibbefehl ist klein.** First-Light-Kalibrierung mit ≤ 1 kW (`VP_CALIBRATION_MAX_KW`),
      TTL-Auto-Rückgabe aktiv. Nichts von Hand am Register schreiben.
- [ ] **Reihenfolge auf dem Draht:** `1101` (Totmann) zuerst → `1104=1` → `1105` → `1108` → `1109` →
      `1100=1` **zuletzt**. Im Log/Readback nachvollziehen.
- [ ] **Vorzeichen:** ein **Entlade**-Befehl schreibt einen **positiven** Wert nach 1109, ein
      **Lade**-Befehl einen negativen. Bewegt sich die Batterie in die *falsche* Richtung, ist das ein
      Konfigurationsfehler → `invert_control_sign` setzen, **niemals** den Code ändern.
- [ ] **Skala:** die gemessene Batterieleistung entspricht dem Befehl (±Regelabweichung). Bei 30 kW ist
      1 kW ≙ 33 Einheiten. Weicht sie um Faktor 10 ab, stimmt die Nennleistung des gewählten Modells nicht.
- [ ] **PV bleibt unangetastet:** batterieseitige Regelung darf die Erzeugung NICHT drosseln.
      Tut sie es doch, wurde AC-/netzseitig geschrieben - abbrechen.
- [ ] **Rücklesen:** `1109` echot den Sollwert, `1100` liest 1, `1121` (Status) wird protokolliert.
- [ ] **Rückmeldung ohne Antwort ist KEINE Abweichung** (Live-Vorfall 2026-07-30, siehe
      `DEYE.md` → „Die Rückmeldung: was ein Register-Ist-Wert BEDEUTET"): ein Ist-Wert
      **außerhalb** des dokumentierten Bereichs (typisch `65535` auf `1100`/`1104`/`1105`)
      ist ein Füller des Loggers und muss in der Tabelle als **„keine Antwort"** stehen,
      nicht als „⚠ Abweichung"; `1101` mit einem Wert **unter** dem scharfgestellten
      (z. B. 51 von 60) ist der Totmann **im Betrieb** und gilt als bestätigt. Eine
      Warnung darf erst nach **3 aufeinanderfolgenden** echten Abweichungen erscheinen -
      ein einzelner Flackerzyklus nie.
- [ ] **Totmann beweisen (der wichtigste Punkt):** aufhören zu schreiben und **warten**. Nach Ablauf von
      `1101` muss `1100` von selbst auf 0 gehen und der Wechselrichter normal weiterlaufen -
      **ohne dass eine Einstellung verändert ist**. Am Display steht währenddessen „Remote Mode".
- [ ] **Ausdrückliche Rückgabe:** `1100 ← 0` beendet die Steuerung sofort.
- [ ] **SoC-Grenzen:** unterhalb `soc_min` / oberhalb `soc_max` darf kein Befehl mehr in die falsche
      Richtung wirken. ⚠ Es gibt einen Feldbericht, dass die geräteeigenen SoC-Grenzen im Remote Mode
      **nicht** greifen - deshalb ist die VoltPilot-Klammer die maßgebliche und muss hier geprüft werden.
- [ ] **Keine Installateur-Einstellung verändert:** Energy Pattern, Solar Sell, Max Sell Power,
      Einspeisegrenze und ToU-Slots vorher/nachher vergleichen - sie müssen **identisch** sein.
      (Der Fernsteuerungspfad schreibt sie gar nicht; dieser Punkt ist die Gegenprobe.)

Erst wenn alles abgehakt ist, kommt die Familie in die Freigabe (siehe unten).

## Checkliste Deye ZEITFENSTER (ToU) - der Rückfall (report §6.3)

1. **Register-Adressen bestätigen.** Die ha-solarman-Adressen für dieses Firmware-Release
   verifizieren: Work Mode (`0x008E` 3p / `0x00F4` 1p), Time-of-Use-Enable (`0x0092` / `0x00F8`),
   ToU-Programm 1 (Startzeit `0x0094`/`0x00FA`, Leistung `0x009A`/`0x0100`, Ziel-SoC `0x00A6`/`0x010C`,
   Charging-Enum `0x00AC`/`0x0112`) und die Lade-/Entlade-STROMgrenzen (`0x006C`/`0x006D` bzw.
   `0x00D2`/`0x00D3`) - alle in `DEYE_CONTROL_REG`. Als Beweis, dass die Adressen NICHT im
   Telemetriefenster liegen: der Lese-Dump `0x008D…0x00B1` (3p) muss statische Config-Werte
   zeigen (Enums, Prozente, Zeiten), nicht die schwankende Live-Telemetrie aus `0x024C…`/`0x0F00…`.
   Abweichung → Adresse pro Modell in der Config überschreiben (kein Code-Edit), **nie eine
   geratene Adresse als zertifiziert ausliefern**.
2. **ENTLADEN: der Ziel-SoC allein reicht NICHT (report `vp-deye-tou-dir-q5` §8/§9).**
   Der ToU-Ziel-SoC ist ein Entlade-**Boden**, kein Befehl; in Export First lädt der Deye
   den Überschuss erst in die Batterie. Reihenfolge am Prüfstand:
   - **(a) Batterie zuerst auf ≈40-70 % entladen.** Bei 100 % SoC ist eine Entladung
     praktisch unbeobachtbar (die volle Batterie kann kein „+12 kW" aufnehmen, ein
     „Laden auf 100 %"-No-Op täuscht einen Fix vor). Batterie **ruhig** (`|vorher| <
     ~0,5·|Befehl|`), idealerweise wenig PV.
   - **(b) Strategie A billig widerlegen:** den ALTEN Entladeplan (Ziel-SoC 5 %, kein
     Solar Sell) fahren - er liefert KEINE saubere, gekappte Entladung. Als
     kontrollierten Beweis protokollieren.
   - **(c) Korrigierten Plan (§8) testen, 6b ZUERST:** Solar Sell AN (`0x0091`) +
     Energy Pattern Load First (`0x008D`) + Export-Grenze `0x008F` = X + Ziel-SoC-Boden;
     jedes Register zurücklesen UND die **gemessene** Batterieleistung muss bei ≈X
     **negativ** werden. Wenn nicht → auf **6a** eskalieren (Max-Ladestrom `0x006C`
     klemmen; NICHT in diesem PR verdrahtet). Die Programm-Leistungskappe bestätigen
     (X = 2 kW schreiben → ≤ 2 kW).
   - **(d) Ziel-SoC = 100 % lädt** weiterhin (Strategie A fürs Laden, gegen die
     Telemetrie querchecken).
   - **(e) `invert_control_sign` AUS lassen** (§5, Ablenkungsmanöver) - nur bei einer
     *tatsächlich* beobachteten Wire-Level-Inversion NACH korrigiertem Mapping setzen.
2a. **Aktiver Slot (N2).** Durch Lesen der Programm-2-6-Startzeiten bestätigen, dass
   Programm 1 zur Testzeit der aktive Slot ist; sonst sind die Programm-1-Schreibvorgänge
   inert. Der Executor liest die 6 Zeiten und WARNT bei Verdrängung - wir schreiben
   Programme 2-6 NIE um; einmalige Inbetriebnahme setzt das Slot-Raster (§8.9).
3. **Vorzeichen jedes geschriebenen Werts.** Firmware-abhängig - nie annehmen. Über
   die vorhandenen `invert_*`-Flags kalibrieren; falls die Schreibrichtung invertiert
   ist, `invert_control_sign` in der Inverter-Config setzen (der Adapter liest es,
   hardcodiert nie ein Vorzeichen).
4. **Strom vs. Leistung.** ToU-Leistung ist Watt, die Grenzen sind **Ampere**. Die
   kW→A-Umrechnung (über die gemessene Batteriespannung) verifizieren, falls
   strombasiert gesteuert wird.
5. **Rücklese-Treue.** Belegen, dass jedes geschriebene Register **prompt seinen
   geschriebenen Wert zurückliest** (die Rückleseschleife), UND dass der
   Wechselrichter tatsächlich handelt (gegen die Telemetrie-Leistung querchecken). Die
   `:8484`-Karte muss „bestätigt" zeigen; eine echte Abweichung muss als „Abweichung"
   erscheinen.
6. **EEPROM-Schreibkadenz.** Die ToU-/Work-Mode-Register sind EEPROM. Bestätigen, dass
   die Write-on-Change-+-Mindestverweildauer-Politik (`dwell_s`/`min_change` je
   WriteOp, slot-orientiert ≤ 4×/h) innerhalb der Herstellerangaben zur
   Schreibfestigkeit liegt.
7. **Fail-Safe + Snapshot-Restore (Deye hat KEINEN Revert-Timer).** Belegen: Steuerung
   abschalten (`VP_CONTROL_ENABLED=false`) bzw. Plan veraltet (>20 Min) bzw.
   Verbindungsverlust → der Wechselrichter kehrt in einen sicheren Neutralzustand
   zurück. Weil die neuen Hebel (Energy Pattern, Solar Sell, Max Sell Power)
   Installateur-Einstellungen sind, MUSS `controlRelease` die **vor der Steuerung per
   FC3 aufgenommenen** Werte zurückschreiben (nicht nur `tou_enable = 0`) - prüfen, dass
   NICHTS latch-t (kein stehender Export-Enable / geänderte Energy-Pattern / stehende
   Sell-Power). Auch **Absturz-Wiederherstellung** testen: Steuerung schreiben, Node-RED
   neu starten (der Snapshot in `/data/context` überlebt) → beim Start setzt der
   Wiederherstellungs-Knoten die Installateur-Werte zurück.

## Checkliste Fronius (SunSpec Modbus, Curtailment - Increment 1)

Fronius-Steuerung läuft über **SunSpec Modbus** (Modell 123 `WMaxLimPct`), nicht die
Solar-API und nicht `config/timeofuse` (Design-Bericht `vp-fronius-control-scout-c4`).
Der Adapter (`inverter-control-routing.js` → `froniusControl`) + die Modell-Erkennung
(`sunspec/model-discovery.js`) sind gebaut, aber **unzertifiziert**: Fronius steht
**nicht** in `CERTIFIED_CONTROL_FAMILIES` / `VP_CONTROL_CERTIFIED_FAMILIES`, der Plan
ist **nur `planned`** (`bench_pending`), es gibt **keinen Live-Write**. Der
automatisierte Beweis läuft nur gegen den **Simulator** (SunSpec-Profil, Reg 40/41/42);
ein echter Fronius-Write geht erst nach diesem Durchgang live.

**Vor der Sitzung (Fronius-spezifisch):**

- Am Wechselrichter **Kommunikation → Modbus**: (1) **SunSpec Model Type** wählen
  (`float` 111/112/113 oder `int + SF` 101/102/103) und (2) **„Allow Control"** ankreuzen
  (zweiter Schalter neben „Solar API aktivieren"). Ohne „Allow Control" antwortet der
  Wechselrichter auf keine Schreibbefehle.
- **An einem Ersatz-Wechselrichter mit echter Batterie** testen, nie am Kundengerät.
- Steuer-Endpunkt: Modbus TCP auf `<IP>:502` (getrennt vom Solar-API-Lese-Port 80);
  ggf. `control_port`/`control_unit_id` in der Inverter-Config setzen.

**Abzuhaken (pro Modell/Firmware, Bericht §3.3):**

1. **Modell-Erkennung.** Der dynamische Walk (`sunspec/model-discovery.js`) findet
   Common (1), Nameplate (120), **Immediate Controls (123)** und Storage (124) auf
   genau diesem Gerät + Firmware + SunSpec-Model-Type korrekt. **Adressen live erkannt,
   nie aus einer Tabelle** (zwei Community-Tabellen widersprachen sich beim selben
   Register). Modell 123 fehlt → idle-sicher, kein Schreibplan.
2. **`WMaxLimPct`/`WMaxLim_Ena` wirken + lesen zurück.** Einen Wert (z. B. 50 %)
   schreiben, per FC3 zurücklesen (Rückleseschleife), und gegen die gemessene
   Einspeiseleistung querchecken, dass die Begrenzung tatsächlich greift.
3. **`WMaxLimPct_RvrtTms` (Totmann-Schalter).** Wert setzen, Schreiben **einstellen** →
   der Wechselrichter muss die Begrenzung nach Ablauf des Rückfall-Timeouts **sicher
   aufheben** (kein stehender Zwangswert). Standard 60 s (der Core republiziert alle
   ~10 s), Bereich laut Handbuch 0-28800 s - am Gerät verifizieren.
4. **kW↔%-Umrechnung.** `WMaxLimPct` ist Prozent der Nennleistung; die erkannte
   `WRtg` (× 10^`WRtg_SF`) und der live gelesene `WMaxLimPct_SF` (Fallback -2) müssen
   die kW↔%-Umrechnung sauber round-trippen (z. B. 6 kW Cap auf 12 kW → 50 %).
5. **Vorzeichen/Skalierung.** Firmware-abhängig, nie annehmen (im Code „VERIFY on
   device" markiert). Am echten Gerät bestätigen, dass eine höhere `WMaxLimPct` mehr
   Einspeisung erlaubt und `WMaxLim_Ena = 0` die Begrenzung wirklich aufhebt.
6. **Reihenfolge + Fail-Safe.** Der Plan schreibt Wert + Rückfall-Timer VOR der
   Aktivierung. Bestätigen: Steuerung aus / Plan veraltet / Verbindungsverlust →
   neutraler Zustand (keine stehende Begrenzung).

## Checkliste Fronius PV-Abregelung (Increment 3) - die geführte Freigabe auf der Anlage

Increment 3 macht die Abregelung auf **fronius_sunspec-ERZEUGER-QUELLEN** live -
aber **NUR je einzeln freigegebener Wechselrichter-Einheit** (First-Light-Grant
`ip:port#unit_id`, nie die Familien-Allowlist). Der Nachweis ist geführt und
läuft direkt auf der Anlage (`:8484` → Einrichten → „PV-Abregelung
kalibrieren") - KEIN Register-Handbetrieb nötig. Für die zwei Pilsting-Fronius
(`192.168.210.40:502`, Unit 1 + Unit 2), **je Einheit einzeln, bei Sonne
(≥ 5 kW aktuelle Leistung der Einheit)**:

0a. **Was sich am 09.08.2026 geändert hat - unbedingt vor dem Lauf lesen.** Die
   Begrenzung geht seither als EIN Block-Schreibvorgang (Modbus FC16) über die
   fünf zusammenhängenden Register `WMaxLimPct .. WMaxLim_Ena` hinaus, statt als
   drei Einzel-Schreibbefehle. Grund: der Datamanager übernimmt sie nur als
   geschlossenen Satz - im letzten Lauf stand unser Wert bestätigt im Register,
   die Leistung folgte aber nicht, und `RvrtTms` blieb auf dem Fremdwert 12000.
   Vollständige Herleitung + Quellen: `FRONIUS.md` §6e. **Für diesen Lauf heißt
   das: der Bench-Durchgang ist zu WIEDERHOLEN**, und er gilt nur als bestanden,
   wenn diesmal
   - `RvrtTms` sich auf **60** zurücklesen lässt (nicht 12000 - das ist der
     direkteste Beleg, dass die Transaktion angekommen ist), und
   - die Leistung wirklich am Cap KLEMMT („Am Limit geklemmt: 3 von 3"),
     während die Schwester-Einheit als Ambient-Referenz klar darüber liegt.
   Ein „Register bestätigt" allein beweist weiterhin NICHTS - genau deshalb gibt
   es den Klemm-Beweis.

0. **Vor der Sitzung: den Datamanager einmal neu starten**, wenn er kürzlich
   umkonfiguriert wurde (z. B. „Allow Control" gesetzt, EVU-Editor bearbeitet).
   Ein Datamanager 2.0 antwortet nach so einer Änderung manchmal minutenlang
   erratisch auf Modbus (live gemessen: derselbe Test scheiterte um 10:51 -
   Register hielt 105 s durchgehend den alten Wert - und gelang um 10:47 ohne
   jede Konfigurationsänderung dazwischen); ein Neustart behebt das
   zuverlässiger als mehrfaches Wiederholen.
1. **Voraussetzungen prüfen.** Am Datamanager Kommunikation → Modbus:
   „Allow Control" ist angehakt (ohne antwortet der Wechselrichter auf keinen
   Schreibbefehl); `VP_CONTROL_ENABLED=true` auf dem Core; beide Fronius sind
   als fronius_sunspec-Erzeuger-Quellen eingerichtet und liefern Daten. Prüfen,
   ob eine interne Fronius-Regel (EVU-Editor, z. B. die IO-Regel „100 %" bei
   geschlossenem Kontakt I1) gerade aktiv ist - siehe Schritt 3.
2. **Karte öffnen.** `:8484` → Einrichten → „PV-Abregelung kalibrieren": beide
   Einheiten erscheinen mit Status „noch nicht freigegeben" + aktueller
   Leistung. (Ist das Kalibrier-Kennwort gesetzt, fragt die Karte danach.)
3. **Test starten** („Test: auf X kW begrenzen (80 %)"), nur bei Sonne mit
   ausreichendem Kopfraum zum Cap (die Karte verweigert sonst - kein
   aussagekräftiger Nachweis möglich). Was passieren MUSS, live auf der Karte:
   - „Register: ✓ bestätigt" - `WMaxLimPct`/`RvrtTms`/`Ena` wurden geschrieben
     und (fortlaufend AUFGEFRISCHT, alle 20 s) unverändert zurückgelesen (an
     live erkannten Modell-123-Adressen). Ein Hinweis „Ena meldet dauerhaft 1"
     ist ein bekannter Firmware-Quirk dieses Datamanagers, KEIN Fehler -
     maßgeblich ist `WMaxLimPct`.
   - **„Am Limit geklemmt: N von 3 Messwerten"** - die Leistung muss sich
     mehrere Messwerte hintereinander AM Cap EINPENDELN (Plateau), nicht nur
     einmalig darunter fallen (ein einzelner tiefer Wert kann eine Wolke sein -
     zwei live Fehlpositive an diesem Datamanager haben das gezeigt: 12,9 kW
     bei Cap 17,4 kW und 9,5 kW bei Cap 9,7 kW waren beide die Sonne, nicht die
     Begrenzung, erkennbar am unveränderten Verhältnis zur zweiten Einheit).
   - **„Ohne Begrenzung möglich: ~X kW"** - die Ambient-Schätzung (von der
     zweiten Einheit oder dem eigenen Vor-Test-Wert) muss klar über dem Cap
     bleiben. Sinkt sie während des Tests auf/unter den Cap, endet der Test
     ehrlich mit „nicht beweisbar" - dann bei stabilerer Sonne wiederholen,
     NICHT als Fehlschlag werten.
   - Bleibt das Register unbestätigt oder klemmt die Leistung trotz
     bestätigter Register NICHT auf dem Cap, obwohl genug Sonne da ist:
     übersteuert vermutlich eine Fronius-INTERNE Regel (EVU-Editor / IO-Regel
     „100 %", Solar.web, ein Smart Meter - Modbus hat die NIEDRIGSTE
     Priorität). **Die störende Regel im EVU-Editor DEAKTIVIEREN, nicht die
     Kommunikations-Prioritäten umbauen** (das ändert das Verhalten der Anlage
     in vielen anderen Situationen mit) - danach den Test wiederholen. Hält
     die Abweichung über mehrere Wiederholungsversuche an, zeigt die Karte die
     benannte Ursache („Letzte Störung: …") statt endlos weiter zu schreiben.
4. **Automatischer Rückfall.** Endet der Test (spätestens 120 s) oder wird er
   abgebrochen, erholt sich die Leistung (der native `WMaxLimPct_RvrtTms` =
   60 s ist dabei der Geräte-Totmann - auch bei Absturz des Core bleibt nichts
   gedrosselt). Das MUSS sichtbar passieren, bevor freigegeben wird.
5. **Freigeben.** „Abregelung freigeben" wird erst aktiv, wenn BEIDE Nachweise
   vorliegen (Register bestätigt + Klemm-Plateau nachgewiesen, verdikt
   „bestanden") und bleibt es für 3 min nach Testende. Die Freigabe gilt
   dieser EINEN Einheit (physisch verankert, überlebt Neustart +
   Quellen-Neuanlage); „Freigabe zurücknehmen" jederzeit.
6. **Wiederholen für Unit 2**, dann Gegenprobe im Betrieb: bei der nächsten
   „Abregeln"-Phase des Fahrplans zeigt die Betrieb-Karte „VoltPilot begrenzt
   die PV-Einspeisung … (bestätigt)" mit der Summe der Einzel-Begrenzungen,
   und der Export am Netzanschluss folgt. Ein „möglicher Override" auf der
   Karte / im Portal-Heartbeat ist IMMER ein Handlungsauftrag (fremden
   Controller abschalten), nie zu ignorieren.

## Umstellung: die Loxone des Betreibers ablösen (dynamische Einspeisebegrenzung)

Gilt für eine Anlage, deren Einspeisegrenze am Netzverknüpfungspunkt heute ein
KUNDENEIGENER Regler hält (Pilsting: eine Loxone an den IO-Klemmen, inkl.
Wallbox-Verrechnung). VoltPilot übernimmt das seit 06.08.2026 selbst
(`FRONIUS.md` §6d), aber die REIHENFOLGE ist sicherheitskritisch: solange beide
regeln, gewinnt am Fronius die IO-Steuerung (Priorität 1) über Modbus
(Priorität 3), und solange keiner regelt, ist die Grenze ungeschützt.

**Das Zeitfenster:** idealerweise dann, wenn die GESAMTE PV-Erzeugung der Anlage
unter der Grenze liegt (früher Morgen, später Abend, bedeckter Tag). Dann ist
eine Überschreitung während der Umstellung **physikalisch unmöglich**, und jeder
Schritt darf in Ruhe geprüft werden.

1. **Grenze pflegen.** `site.max_feed_in_kw` im Portal auf den Wert des
   Netzanschlusses (Pilsting: 30 kW). Prüfen, dass sie ankommt: `:8484` →
   Betrieb → PV-Abregelung zeigt „Einspeisegrenze 30,0 kW …". Steht dort nichts,
   ist der Fahrplan noch der alte — der nächste Optimierer-Lauf (15 min) bringt
   sie.
2. **Freigabe je Einheit** nach der Checkliste oben (Increment 3), **einzeln**
   für jeden Wechselrichter. Die Loxone bleibt dabei aktiv; die kurzen
   First-Light-Tests sind gebunden und reverten selbst.
3. **Wirksamkeit ablesen — der Gate-Schritt.** Auf `:8484` muss stehen
   „**Einspeisegrenze wird überwacht**". Steht dort „**NICHT wirksam**"
   (kein freigegebener Wechselrichter, Not-Aus, kein abregelbares Gerät),
   **hier abbrechen** — die Loxone darf dann nicht weg.
4. **Erst jetzt die Loxone von den IO-Klemmen nehmen.** Danach ist Modbus die
   einzige aktive Instanz; die zuvor typischen `possible_override`-Meldungen
   müssen verschwinden.
5. **Nachweis am selben Tag, bei steigender Erzeugung.** Beobachten, dass die
   Einspeisung an die Grenze läuft und dort KLEMMT (Betrieb-Karte:
   „regelt … aktuell X kW Einspeisung"), und dass die Kappe nicht dauerhaft
   deutlich unter der Grenze klebt (das wäre eine zu tiefe Regelung).
6. **Der Wallbox-Test — das Kriterium, an dem der alte Regler gemessen wurde.**
   Bei PV über der Grenze ein Auto laden lassen (Einspeisung sinkt, die Kappe
   wird freigegeben), dann **abstecken**. Erwartet: die Einspeisung schießt
   kurz hoch und wird innerhalb weniger Sekunden (ein Mess- + Schreibzyklus)
   wieder auf die Grenze gezogen. Der Betreiber sollte dabei danebenstehen.
7. **Messausfall-Probe (optional, aber empfohlen).** Den Netz-Zähler bzw. den
   Primär-Wechselrichter kurz trennen: die Karte muss „hält (keine Messung)"
   und danach „zieht zusammen" zeigen — **nie** eine Freigabe. Wieder
   anstecken → zurück auf „überwacht/regelt".

**Rückweg:** die Loxone wieder an die Klemmen und im Portal
`site.max_feed_in_kw` leeren (dann meldet die Box „Einspeisegrenze wird nicht
überwacht", weil keine konfiguriert ist) — oder, schneller, den Not-Aus
(`VP_CONTROL_ENABLED=false`), der jeden Schreibpfad stoppt.

## Checkliste Fronius (SunSpec Modbus, Batterie-Laden/-Entladen - Increment 2)

Batterie-Laden/-Entladen läuft über **SunSpec Modell 124 (Storage)** (+ 802/803 für
Batteriebank-Details, falls vorhanden) - `InWRte`/`OutWRte`, `StorCtl_Mod`,
`MinRsvPct`, `ChaGriSet`, mit dem herstellereigenen `InOutWRte_RvrtTms`-Totmann-Schalter.
Der Adapter (`inverter-control-routing.js` → `froniusControl`) plant diese Register über
`sunspec/model-discovery.js` → `planStorage`. **Höheres Risiko als Curtailment: ein
falsches Vorzeichen oder eine falsche Skalierung kann die Batterie schädigen** (Bericht
§3.4). Wie Curtailment ist es **unzertifiziert**: Fronius steht nicht in
`CERTIFIED_CONTROL_FAMILIES` / `VP_CONTROL_CERTIFIED_FAMILIES`, der Plan ist **nur
`planned` (`bench_pending`)**, es gibt **keinen Live-Write**. Batteriesteuerung ist
**pro Batterie-Marke** (BYD, LG Chem RESU, Fronius-eigene Linie …) einzeln zu bestätigen,
genau wie die Deye-Familien.

**Vor der Sitzung (zusätzlich zur Curtailment-Vorbereitung oben):**

- **Echte Batterie am Ersatz-Wechselrichter**, nie am Kundenspeicher - ein falscher
  Lade-/Entlade-Befehl kann die Batterie beschädigen.
- „Allow Control" muss gesetzt sein (siehe Curtailment-Abschnitt); der Read-Pfad
  (SoC, Batterieleistung) muss plausible Werte liefern, bevor geschrieben wird.

**Abzuhaken (pro Modell/Batterie-Marke/Firmware, Bericht §3.3/§3.4, in dieser Reihenfolge):**

1. **Modell-Erkennung findet Storage.** Der dynamische Walk lokalisiert Modell 124
   (und 802/803 falls vorhanden) korrekt auf genau diesem Gerät + Firmware. **Adressen
   live erkannt, nie aus einer Tabelle.** Modell 124 fehlt → idle-sicher, kein Speicher-
   Schreibplan (auch bei vorhandenem Modell 123 wird dann nur Curtailment geplant).
2. **`InWRte`/`OutWRte` Richtung + Vorzeichen.** Belegen, dass ein Laden-Sollwert
   `InWRte` setzt (+ `StorCtl_Mod` Bit0) und **tatsächlich lädt**, ein Entladen-Sollwert
   `OutWRte` (+ Bit1) und **tatsächlich entlädt** - gegen die gemessene Batterieleistung
   querchecken, nie annehmen. Bei invertierter Schreibrichtung `invert_control_sign` in
   der Inverter-Config setzen (der Adapter liest es, hardcodiert nie ein Vorzeichen).
3. **`StorCtl_Mod`-Bit-Semantik.** Bestätigen: Bit0 = Ladebegrenzung aktiv, Bit1 =
   Entladebegrenzung aktiv; `StorCtl_Mod = 0` = Steuerung freigegeben (Rückfall auf
   Eigenverbrauch). Und dass das Setzen des Bits die Rate **erzwingt** (nicht nur nach
   oben begrenzt) - falls es nur begrenzt, ist die Zuordnung pro Modell zu überdenken.
4. **`WChaMax`-basierte kW↔%-Umrechnung.** `InWRte`/`OutWRte` sind Prozent von `WChaMax`
   (der Nennladeleistung der Batterie), skaliert mit dem **live gelesenen** `InOutWRte_SF`
   (Fallback -2). Die Umrechnung über die tatsächliche `WChaMax` sauber round-trippen
   (z. B. 5 kW auf 10 kW `WChaMax` → 50 %). `WChaMax` selbst über `WChaMax_SF` prüfen.
5. **`MinRsvPct` (Reserve-Untergrenze) aus `soc_min`.** Belegen, dass der geschriebene
   Wert die Reserve-SoC-Untergrenze setzt (skaliert mit `MinRsvPct_SF`) - ein
   Reserve-Boden, **kein** per-Zyklus-Ziel (anders als der Deye-Ziel-SoC-Trick;
   `InWRte`/`OutWRte` tragen die Richtung direkt, der Trick entfällt hier).
6. **`ChaGriSet` Netzlade-Gate + EEG-Standard AUS.** Bestätigen: das Netzlade-Register
   wird **nur** auf `GRID` gesetzt, wenn der Standort Netzladen ausdrücklich erlaubt
   (`grid_charge_allowed`, aus `site.netzladen_erlaubt`) **UND** geladen wird; sonst `PV`
   (aus). Standard AUS - **vor** dem ersten scharfen Netzlade-Bit verifizieren. Das
   genaue Enum (`PV`/`GRID`) ist am Gerät zu bestätigen (community-dokumentiert).
7. **`InOutWRte_RvrtTms` (Totmann-Schalter) end-to-end.** Wert setzen, Schreiben
   **einstellen** → die Batterie muss nach Ablauf des Rückfall-Timeouts in den
   **Eigenverbrauch zurückkehren** (nicht auf der letzten befohlenen Rate stehen bleiben).
   Standard 60 s (der Core republiziert alle ~10 s), Bereich 0-28800 s.
8. **Reihenfolge + Rücklese-Treue.** Der Plan schreibt Raten + Reserve + Netzlade-Gate +
   Rückfall-Timer VOR dem `StorCtl_Mod` (die Aktivierungs-Bits zuletzt). Bestätigen: jedes
   Register liest prompt seinen geschriebenen Wert zurück (die Rückleseschleife), UND die
   Batterie handelt tatsächlich (gegen die Telemetrie-Leistung).
9. **EEPROM-Schreibkadenz.** `MinRsvPct`/`ChaGriSet` sind Config (EEPROM), `InWRte`/
   `OutWRte`/`StorCtl_Mod` sind RAM-Register (durch `RvrtTms` gesichert). Die
   Write-on-Change-Politik (`dwell_s`/`min_change` je WriteOp) gegen die
   Herstellerangaben zur EEPROM-Schreibfestigkeit prüfen.

**Batterie-Marken einzeln freigeben:** Storage-Register/802-803-Details können je
Batterie-Marke abweichen. Jede Marke, mit der Fronius-Batteriesteuerung ausgeliefert
wird, durchläuft diese Liste separat - genau wie Deye pro Familie.

Nach bestandener Curtailment- **und** Storage-Freigabe: siehe „Freigabe" unten.

## Pflichtlauf „Überschuss mit kurzen Verbrauchern“ (jeder Speicher, den die Box nachregelt)

**Bedingung jeder Freigabe eines Speicher-Wechselrichters zum Steuern** (Entscheid E7 A vom 10.10.2026). Anlass: Herzogau, 10.10.2026 17:04 – in einer Lade-Viertelstunde schaltete ein Verbraucher für 10–15 s zu, die Box befahl sofort die Entladung, der Deye folgte nach rund 12 s, und 1,5 kW gingen aus dem Speicher ins Netz (zwölfmal in 79 Minuten). Jede Einzelregel war richtig; den Fehler zeigt nur ein Lauf mit kurzen Verbrauchern am Gerät mit seiner echten Folgezeit.

Seit dem Entscheid A vom 13.10.2026 gilt die Haltezeit vor dem Entladen in **jeder** Viertelstunden-Art, nicht nur in der Lade-Viertelstunde: der Zusatzlauf zu `edge-2026.10.1` zeigte in einer Viertelstunde ohne geplantes Laden noch 22,3 Wh aus dem Speicher hinter sechs kurzen Verbrauchern. Der Pflichtlauf fährt darum **drei Slot-Arten**: Laden, Ruhe und Deck. Seit dem Entscheid A vom 19.10.2026 (Stufen-Haltezeit) wartet auch jeder **Anstieg** eines schon stehenden Defizits; der Pflichtlauf fährt darum auch die Nacht – die Grundlast steht, kurze Verbraucher kommen obendrauf.

Der Lauf gilt für jede Absicht, bei der die Box der Messung nachregelt (kein zertifizierter Eigenmodus, `native_withheld`). Regelt das Gerät den Netzpunkt für alle Absichten selbst, gilt dieselbe Messung mit denselben zwei Zahlen – dann prüft sie das Gerät statt der Box.

**Stufe 1 – Prüflauf im Kern (ohne Gerät, vor dem Prüfstandstag).** Gemessene Einschwingzeit und Messtakt stehen im Steuerprofil (`daempfung`, [Steuerprofile](../../catalog/control-profiles/README.md)); der Lauf simuliert daraus das Gerät im Regelkreis mit Totzeit und nimmt jedes gepackte Profil mit `box_regelt: true` von selbst auf:

```bash
cd edge-app/core
go test ./internal/agent -v -run 'TestSurplusWithShortConsumers|TestShortConsumersInEverySlotKind|TestDischargeIsTakenBackWithTheNextGridValueWhenTheConsumerEnds|TestARealDeficitIsCoveredAfterTheHoldOnEveryDevice|TestAConsumerOfUpToAHoldNeverDischargesOnAnyDevice|TestShortConsumersOnTopOfAStandingDeficitWait|TestALoadStepAtNightIsCoveredOneHoldLater|TestASwingingLoadAtNightIsCoveredUpToItsLowerEdge'
```

`TestSurplusWithShortConsumers` ist die Lade-Viertelstunde; `TestShortConsumersInEverySlotKind` fährt dieselben Geräte durch die Ruhe-Viertelstunde (Planwert 0, keine Pflicht), die Deck-Viertelstunde (`cover_load_from_battery`, Planwert −1 kW) und die ungeplante Lastdeckung (`unplanned_load_discharge`). Bestanden, wenn die Zeile des Profils in **jeder** Slot-Art `aus dem Speicher eingespeist 0.0000 kWh` und `0 Entlade-Befehle` zeigt. `TestShortConsumersOnTopOfAStandingDeficitWait` fährt die Nacht (1,5 kW Grundlast, darauf der Verbraucher von 2,62 kW für 10–15 s) in Ruhe, Deck und ungeplanter Lastdeckung: bestanden, wenn kein Verbraucher die Entladung anhebt und der Speicher nicht mehr einspeist als in derselben Nacht ohne Verbraucher (der Deck-Planwert −1,6 kW liegt 0,1 kW über der Grundlast, innerhalb der Eingriffsschwelle des Folgers – das speist der Plan, kein Verbraucher). `TestALoadStepAtNightIsCoveredOneHoldLater` und `TestASwingingLoadAtNightIsCoveredUpToItsLowerEdge` binden den Preis: ein Lastsprung wird nie vor 60 s und spätestens Haltezeit plus zwei Messtakte nach seinem Beginn gedeckt, eine schneller schwankende Last nur bis zu ihrer Unterkante und ohne Einspeisung. Ein Profil ohne gemessene Zeiten läuft mit der Vorgabe (15 s / 25 s) – das ist dann eine Aussage über die Vorgabe, nicht über das Gerät.

**Nulleinspeise-Verbraucher (NS-3 B, kein Freigabe-Urteil):** `go test ./internal/agent -v -run 'TestSurplusConsumer'` fährt dieselben Geräte gegen einen Verbraucher, der den Netzpunkt selbst auf null regelt (Stufen 12,5 kW bis 37,5 kW, die oberste Stufe fein geregelt, Einschaltverzug 30 s, Ausschaltverzug 10 s). Nachgestellt sind Herzogau 12.10. 14–15 Uhr und 14.10. 15:00–16:40. Ohne `charge_hold_base_load_kw` bricht die geplante Ladung ein, wie gemessen (Regressionsschutz für das Verhalten von heute). Mit dem Feld hält sie mindestens 85 % von `min(Plan, PV − Grundlast)`, und Laden bei mehr als 0,6 kW Bezug dauert höchstens Ausweichzeit plus eine Reaktion. Eine Last über der Grundlast, die nicht ausweicht, wird nach `guards.HoldYieldDwell` (60 s) wieder wie bisher getrimmt. Am echten Gerät mit echtem Verbraucher ist das nicht gemessen.

**Stufe 2 – am Prüfstand und am ersten echten Gerät** (rund ein halber Tag; Simulatornachweise ersetzen keinen Prüfstand):

1. Lade-Viertelstunden mit „Überschuss einlagern“ (Planwert > 0, `charge_from_surplus_only`), Ladestand zwischen Boden und Obergrenze, PV-Überschuss in den Stufen 0,5 / 1 / 2 / 5 kW. Danach, je mindestens zehn Minuten bei rund 0,5 kW PV-Überschuss: **Ruhe-Viertelstunden** (Planwert 0, keine Pflicht) und **Deck-Viertelstunden** (`cover_load_from_battery`, Planwert < 0 – bei Überschuss begrenzt die Box ihn auf 0).
2. Einen Verbraucher von rund 1 kW für 5–20 s alle 1–2 Minuten schalten, je Stufe und je Slot-Art mindestens zehn Minuten (in den Lade-Viertelstunden zusammen mindestens 30 Verbraucher, in Ruhe und Deck je mindestens sechs). In Ruhe und Deck muss der Verbraucher größer sein als der Überschuss, sonst entsteht kein Defizit. Mitschnitt von `:8484` (`/api/state`, `/api/history`) im 5-s-Takt.
3. Dabei **Folgezeit** (Befehl → gemessene Wirkung) und **Messtakt** (Abstand zweier Register-Auffrischungen, Netz- und Batteriehälfte getrennt) messen und im Steuerprofil nachtragen.
4. Bei stehendem Defizit (Speicher deckt die Grundlast, abends oder nachts) denselben Verbraucher obendrauf schalten: der Sollwert bleibt stehen (`deficit_hold` mit `since` = Zuschalten), ein Verbraucher über drei Minuten wird nach der Haltezeit zusätzlich gedeckt.
5. Gegenprobe in jeder der drei Slot-Arten: ein Defizit von mindestens drei Minuten (Verbraucher an lassen oder PV wegnehmen) – die Box deckt es nach der Haltezeit von 60 s, je nach Messtakt des Geräts also rund 70 bis 100 s nach seinem Beginn, nie früher als 60 s (`deficit_hold` im Zustand, danach `follow.path` = `deficit_cover` in Lade- und Ruhe-Viertelstunde, `follow` in der Deck-Viertelstunde).

**Die zwei Zahlen** (aus dem Mitschnitt, je Probe mit Speicherleistung `b` und Netzleistung `g`, + = Laden bzw. Bezug):

| Zahl | Rechnung | Bestanden |
|---|---|---|
| **aus dem Speicher eingespeist** | Summe von `min(max(−b, 0), max(−g, 0))` × Zeit, ohne geplante Verkaufs-Viertelstunden | 0 über dem Band 0,3 kW / 30 s; kein Entlade-Sollwert bei einem Verbraucher bis 60 s – in Lade-, Ruhe- und Deck-Viertelstunde |
| **Überschuss nicht aufgenommen** | übrige Einspeisung `max(−g, 0)` minus der Zeile darüber, solange der Ladestand unter der Obergrenze liegt | notieren; mit dem festen Abstand von 0,5 kW bleibt bei kleinem Überschuss ein Rest – „nahe null“ wird die Zahl erst mit dem gleitenden Abstand (E3) |

Nicht bestanden heißt: keine Freigabe für dieses Gerät, Befund mit Mitschnitt zurück an die Entwicklung. Die Regeln dahinter: [Defizit decken – Haltezeit](../../docs/contracts/v2/plan-execution-ownership.md#gemessenes-defizit-decken) und der gedämpfte Folger in [Edge-Laufzeit](../../docs/edge-runtime.md).

## Freigabe (Zertifizierung)

Nach bestandener gerätespezifischer Liste – für einen Speicher-Wechselrichter gehört der Pflichtlauf „Überschuss mit kurzen Verbrauchern“ oben dazu – die First-Light-Freigabe für genau dieses physische Gerät setzen. `VP_CONTROL_ENABLED` bleibt die äußere Freigabe; Netzladen benötigt zusätzlich die ausdrückliche Erlaubnis der Anlage.

Eine Familienfreigabe ist eine gesonderte Änderung mit entsprechend breitem Nachweis. Core- und Node-RED-Allowlist müssen dabei übereinstimmen. Ein einzelner erfolgreich geprüfter Pilot rechtfertigt keinen pauschalen Flotteneintrag.

Ohne wirksame Freigabe wird weiter gelesen, der reguläre Schreibpfad bleibt gesperrt. Der begrenzte Kalibrierungstest besitzt seinen eigenen Ablauf.

## go-e Charger (Wallbox) — Treibernachweis und Geräteprüfung

Anders als Deye/Fronius braucht die **go-e-Wallbox keine Prüfstand-Freigabe pro
Modell**: die **go-e HTTP-API v2** ist dokumentiert, versioniert und deterministisch
(github.com/goecharger/go-eCharger-API-v2). Es gibt **keine geratenen Firmware-Register**
— die Steuerschlüssel und ihre Enums sind veröffentlichte Fakten, und die komplette
Schreib-→Rücklese-Schleife ist in Software beweisbar (`goe/goe-control.js`
`goe-control.test.js` gegen einen In-Process-HTTP-Server; der Go-Zwilling
`edge-app/core/internal/goe` gegen einen `httptest`-Server). Die Softwareprüfung ersetzt nicht den Nachweis von Phasenumschaltung, Grenzen und Rückfall am konkreten Gerät. Der Treiber ist `goe_http_api`
**zertifiziert** (`CERTIFIED_CONTROL_FAMILIES` in `goe/goe-control.js` bzw.
`goe.PlanFor().Certified` im Core) und darf hinter dem Not-Aus `VP_CONTROL_ENABLED`
und `VP_CONSUMER_CONTROL_ENABLED` schreiben.

Die Wallbox ist ein **Verbraucher (Consumer)-Entity**: der E2-Arbiter klammert den
gewünschten Ladesollwert über das Verbraucher-Band (plus Zyklen-Guard) und der
Consumer-Control-Loop (`edge-app/core/internal/agent/consumer_control.go`) setzt ihn
physisch (`frc`/`amp`, bei aktivierter Phasenumschaltung auch `psm`) und liest
`/api/status` zurück. Steuerschlüssel: `frc` = forceState (Neutral=0, Off=1, On=2)
und `amp` = requestedCurrent (A) aus `apikeys-en.md`; **`psm` = phaseSwitchMode
(Auto=0, Force_1=1, Force_3=2) ist NICHT in der offiziellen Schlüsselliste, aber der
Schlüssel, mit dem die Produktiv-Integrationen nachweislich umschalten** (evcc
`charger/go-e.go phases1p3p`; Home-Assistant `marq24/ha-goecharger-api2`) — die
offizielle Doku kennt die umgebende Phasen-Maschinerie (`fsp` R/W, `mptwt` "min phase
toggle wait time", `psh` phaseSwitchHysteresis, `pnp` R numberOfPhases). Eine
Dokumentationslücke, kein geratenes Register (die ha-solarman/Victron-Disziplin) —
und trotzdem gilt für alles Hardware-Verhaltensabhängige unten: **bench_pending, bis
die eine echte Session es bestätigt hat.** Betreiber-Voraussetzungen + Config-Felder:
[`GOE.md`](GOE.md).

**Selbst-Service-Vorstufe (D11, OHNE Termin):** „Verbindung testen" auf `:8484`
fährt für die go-e zusätzlich den **nicht-disruptiven Steuer-Kurztest** — die
AKTUELLE Ampere-Vorgabe wird wertgleich neu geschrieben und zurückgelesen
(semantisches No-op: ein ladendes Auto lädt unverändert weiter; `frc`/`psm` werden
dabei NIE angefasst). Ein grünes „Steuer-Schreibtest bestätigt" beweist Schreibweg +
Readback vorab; die Geräte-Session unten prüft dann nur noch das, was Software
nicht beweisen kann: das reale Verhalten von Schütz, Fahrzeug und Ladeleistung.

**Kurze Geräte-Kontrolle (VERIFY-on-device, an der ersten echten Wallbox — kein voller
Prüfstand):** dieselbe Ehrlichkeit wie bei jedem Hersteller.
1. **Phasen/Spannung bestätigen.** Der kW→A-Umrechnung liegt `I = P/(Phasen·Spannung)`
   zugrunde (Default 3 Phasen @ 230 V, bei Phasenumschaltung je aktivem Bereich).
   Prüfen, dass die Wallbox auf der erwarteten Phasenzahl lädt (`pnp`/`nrg`-Ströme).
2. **`frc`/`amp`-Semantik bestätigen.** Ein Ladebefehl setzt `frc=On` + `amp` und die
   Rücklesung (`/api/status`) muss `frc`/`amp` echoen (all_match). Ein Nullsollwert →
   `frc=Off`; ein veralteter/fehlender Befehl → `frc=Neutral` (gibt die Kontrolle an die
   Wallbox-Logik zurück, nie ein hängender Zwangs-Strom). **Failsafe-`release`
   real prüfen:** Core stoppen, während die Box lädt → nach dem Neutral fällt die
   Wallbox in ihre EIGENE Logik zurück (kein hängender Zwangszustand).
3. **Phasenumschaltung (D4) real bestätigen — der Kern der Session, nur auf
   umschaltfähiger Hardware** (interner Umschalter, z. B. Gemini flex; Config-Opt-in
   `phase_switching`):
   - `psm=2`/`psm=1` wird angenommen UND **der Schütz schaltet wirklich um**
     (`pnp` folgt, die `nrg`-Phasenströme wandern; ein Register-Echo allein ist
     kein Beweis — die Klemm-Plateau-Lektion).
   - **Fahrzeug-Verhalten unter der Umschaltung:** lädt das Auto nach 3p→1p und
     1p→3p sauber weiter (manche Fahrzeuge brauchen eine Neu-Verhandlung; wie
     lange dauert sie)?
   - **Zusammenspiel mit dem geräteeigenen Schutz:** greift `mptwt` (min phase
     toggle wait) zusätzlich zu unserer Pause (Vorgabe 300 s Pause / 60 s Dwell,
     `phase_switch_pause_s`/`phase_switch_dwell_s`)? Unsere Pacing-Werte sind
     bewusst konservativ — an der Session ggf. mit dem realen Verhalten abgleichen,
     nie unter das Geräte-Minimum senken.
   - **Readback-Treue der Phasenlage:** meldet `psm` den Modus sofort und `pnp`
     die tatsächliche Lage erst beim Laden? (Der Switcher adoptiert psm zuerst,
     pnp als Zweitquelle.)
4. **Verhalten OHNE Auto:** Befehle bei `car=idle` (kein Fahrzeug) — nimmt die Box
   `amp`/`frc`/`psm` an und echot sie, ohne Fehlerzustand? Beginnt das Laden nach
   dem Anstecken mit den zuletzt gesetzten Werten?
5. **Not-Aus.** `VP_CONTROL_ENABLED=false` bzw. `VP_CONSUMER_CONTROL_ENABLED=false`
   → keine regulären Steuer-Schreibaufträge. Messungen und explizite Verbindungstests getrennt prüfen.

**Abschluss der Session (D11, definiert):** Das Ergebnis ist der **Katalog-Flip als
eigener Mini-PR** — `certification_status` des Typs `wallbox` in
`services/api/src/main/resources/entitytypes/catalog.json` von `simulator_only` auf
den zertifizierten Stand, plattformweit (die Zertifizierung ist ein DATEN-Fakt je
Gerätetyp, kein Anlagen-Schalter; Runbook `docs/verbrauchssteuerung-betrieb.md`).
Bis dieser PR gemerged ist, bleibt der Typ unzertifiziert — der Treiber-Code ändert
sich dafür nicht.

## Shelly (Relais/Heizstab) — Treibernachweis und Geräteprüfung

Der zweite reale Verbraucher-Steuerpfad nach go-e (D10; Pilot: Heizstab über
Shelly). Wie bei go-e braucht die **Shelly-Relais-Steuerung keine
Prüfstand-Freigabe pro Modell**: die lokalen HTTP-APIs beider Generationen sind
dokumentiert und deterministisch (Gen1 REST `/relay/N?turn=`, Gen2+ RPC
`Switch.Set`/`Switch.GetStatus`; Produktiv-Integrationen: Home Assistant Core,
evcc), es gibt keine geratenen Register, und die komplette
Schreib-→Rücklese-Schleife ist in Software beweisbar
(`edge-app/core/internal/shelly` gegen `httptest`-Stubs BEIDER Generationen).
Schaltzustand, Last und Abfall-Timer bleiben am Gerät zu prüfen. `shelly_http` ist treiberseitig
zertifiziert und darf hinter den beiden Not-Aus-Schaltern
(`VP_CONTROL_ENABLED` Vorgabe EIN, `VP_CONSUMER_CONTROL_ENABLED` Vorgabe AUS)
live schreiben. Betreiber-Voraussetzungen + Config: [`SHELLY.md`](SHELLY.md).

Der Verbraucher ist ein **Consumer-Entity**: der E2-Arbiter klammert den Wunsch
(Verbraucher-Band + **Zyklen-Guard** — für einen Heizstab DIE zentrale
Schutzschicht: Mindestlauf/-pause, Starts/Tag), der Consumer-Control-Loop
(`agent/shelly_control.go`) schaltet das Relais im erkannten Dialekt und liest
den Schaltzustand (+ Leistung bei messenden Modellen) zurück. **Jeder
EIN-Befehl trägt den geräteeigenen Abfall-Timer** (Gen2 `toggle_after`, Gen1
`timer`; Vorgabe 180 s, laufend neu gestempelt): hört die Box auf zu schreiben
— Edge tot, WLAN weg — fällt das Relais von selbst ab. Aufhören zu schreiben
IST der Failsafe (die WMaxLimPct_RvrtTms-Disziplin); zusätzlich schreibt der
Treiber bei Staleness aktiv AUS (§4.2 `off` — nie das go-e-Neutral, ein Relais
hat keine eigene Logik, in die man es entlassen könnte).

**Selbst-Service-Vorstufe (D11, OHNE Termin):** „Verbindung testen" auf `:8484`
erkennt Generation + Messfähigkeit (die D3-Konsequenz steht direkt im
Assistenten: „misst Leistung" = Stufe 2 vs „ohne Messung — Energie wird
angenommen" = Stufe 3) und fährt den **Schalttest NUR, wenn das Relais gerade
AUS ist** (wertgleicher Aus-Befehl + Rücklesung — ein laufender Heizvorgang
wird NIE unterbrochen; bei EIN: nur Lesen + ehrlicher Hinweis).

**Kurze Geräte-Kontrolle (VERIFY-on-device, am ersten echten Heizstab):**
1. **Relais schaltet real.** Ein-Befehl → hörbares/messbares Schalten, Last
   zieht Strom; Aus-Befehl → Last fällt ab. Rücklesung echot (`all_match`) —
   ein Register-Echo allein wäre kein Beweis, darum zusätzlich die Last
   beobachten.
2. **Abfall-Timer-Treue (der Kern der Session).** Bei laufendem Relais den Core
   stoppen (oder WLAN trennen): das Relais muss binnen ≤ 180 s (Vorgabe) von
   selbst abfallen. Firmware-Abweichungen beim Timer sind genau das
   Hardware-Verhalten, das Software nicht beweisen kann.
3. **Messwert-Plausibilität (nur 1PM/Plug-S-Klasse).** `apower`/`meters.power`
   gegen Zangenamperemeter/Typenschild (Heizstab ≈ Nennleistung); ein
   Aus-Relais muss ehrlich 0,0 W melden. Die gemessene Leistung speist
   Erfüllungs-Ledger (Stufe 2) und Portal — ein grob falscher Wert wäre dort
   sichtbar.
4. **Nicht-messende Klasse ehrlich.** Ein Shelly OHNE Messung darf NIRGENDS
   einen Leistungswert zeigen (Quellen-Zeile „Relais Ein/Aus", Ledger
   „angenommen (Nennleistung × Zeit)").
5. **Zyklen-Guard real.** Schnelles Aus→Ein: die Mindestpause hält („wartet -
   Mindestpause" bis ins Portal), das Relais bleibt aus.
6. **WLAN-Ausfall-Verhalten.** Während eines Laufs WLAN trennen: Timer-Abfall
   (Punkt 2); nach Wiederverbindung übernimmt der nächste Re-Assert (≤ 60 s)
   den aktuellen Sollzustand.
7. **Passwortschutz.** Ein passwortgeschütztes Shelly wird ehrlich abgelehnt
   (kein halb funktionierender Treiber) — prüfen, dass die Meldung erscheint.
8. **Not-Aus.** `VP_CONTROL_ENABLED=false` bzw. `VP_CONSUMER_CONTROL_ENABLED=false`
   → **null HTTP** an das Relais.

**Abschluss der Session (D11, definiert):** Das Ergebnis ist der **Katalog-Flip
als eigener Mini-PR** — `certification_status` der Typen `heating-rod` (und
ggf. `generic-load`) in
`services/api/src/main/resources/entitytypes/catalog.json` von
`simulator_only` auf den zertifizierten Stand, plattformweit. Bis dahin bleiben
die Typen unzertifiziert — der Treiber-Code ändert sich dafür nicht.
**Stand 04.11.2026:** `heating-rod` ist ohne diese Session freigegeben
(Entscheid des Captains; erster realer Einsatz an `edge-h5atkys`). Die Punkte
oben bleiben dort als Kontrolle am echten Stab offen; `generic-load` bleibt
`simulator_only`.

## Ebyte M31 (I/O-Modul, Relais je Verbraucher) — Treibernachweis und Geräteprüfung

Betreiber-Voraussetzungen, Datenmodell und Totmann: [`EBYTE.md`](EBYTE.md).
Der Treiber schreibt nur dokumentierte Register (FC5 auf Spulen, Holding-Register
laut Handbuch) und prüft vor jedem Schreiben Identität (MAC), Modul-Stapel,
Pegelmodus des Ausgangs und den Geräte-Watchdog.

1. `vp-ebyte-bench … read`: Modell, Firmware, MAC, `proven: true`, Watchdog.
2. `vp-ebyte-bench … cycle`: jeder Ausgang einzeln EIN/AUS mit Rücklesen —
   **ohne angeschlossene Last**.
3. Watchdog: `arm-watchdog`, Neustart abwarten, einen Ausgang EIN schalten,
   jeden Modbus-Verkehr (auch die Box) für > 2× Offline-Zeit stoppen → der
   Ausgang fällt ab, `0x0C37` zählt hoch.
4. Eingänge: 10–28 V an DIx (PNP: COMA/COMB an V−) → `di_x = 1` in `read` und
   im Portal. **Stand 24.09.2026: nicht geprüft** (nur „lesbar, alle 0").
5. Erweiterungsmodul stecken → Reload doppelt → `read` zeigt den Stapel;
   ohne *Verbindung testen* schaltet die Box nichts (Layout-Pin).

## Checkliste Kostal PLENTICORE (externe Batteriesteuerung, Tier 2)

Der PLENTICORE ist der **einfachste** Steuerfall der Flotte: ein offiziell
dokumentierter, vorzeichenbehafteter Watt-Sollwert plus ein **geräteeigener
Watchdog** — nichts ist geraten, alles ist zu VERIFIZIEREN. Analyse:
firstmate `data/vp-kostal-plenticore-s5/report.md`; Registerkarte + Lesepfad:
[`KOSTAL.md`](KOSTAL.md).

### Vorbereitung (mit VORLAUF — nicht am Prüfstandstag beginnen)

1. **Installateur-Zugang beschaffen:** Master Key steht auf dem Typenschild,
   der persönliche **Service-Code** wird bei Kostal beantragt. Ohne beides
   öffnet sich das Servicemenü nicht.
2. **Firmware aktualisieren** (Webserver). Das Referenzgerät kam mit UI
   01.23.07734; die aktuelle Protokoll-Doku (Rev. 2.9) gilt ab UI 01.30.12092.
   Stand notieren.
3. **Modbus aktivieren + Werte notieren:** Webserver → Modbus/TCP an, Port
   (Werk 1502), Unit-ID (Werk 71), **Byte-Reihenfolge** (Register 5, Werk
   Little/CDAB).
4. **Externe Batteriesteuerung einschalten:** Webserver → **Servicemenü →
   Batterieeinstellungen → Batteriesteuerung: „Extern über Protokoll Modbus
   (TCP)"** → Speichern. Der **Timeout** steht auf derselben Seite —
   auf **60 s** stellen (gemeinsamer Standard der Feld-Integrationen; unser
   Sollwert-Takt ~10 s hält ihn mühelos).
5. **Nur EIN Steuersystem:** kein zweites EMS/Portal darf die Batterie
   steuern, sonst kämpfen zwei Regler.
6. **Sensorposition des Energiezählers (KSEM) notieren** (1 = Hausverbrauch,
   2 = Netzanschlusspunkt) — bestimmt das Vorzeichen von Register 252.

### Messprogramm (halber Tag)

1. **Nur lesen.** Register 514 (SoC), 582 (Batterieleistung), 252 (Netz), 56
   (Status), 1076/1078 (BMS-Grenzen) gegen die Webserver-Anzeige prüfen.
   Vorzeichen kalibrieren: Laden ⇒ 582 negativ ⇒ VoltPilot `battery_power_kw`
   **positiv**; Einspeisung ⇒ 252 negativ (bei Sensorposition 2).
2. **Aktivierungs-Tor:** Register **1080 muss 2 melden** („extern via MODBUS").
   Meldet es 0/1, schreibt VoltPilot nichts und nennt den Hebel — das ist
   korrekt, dann fehlt Schritt 4 der Vorbereitung.
3. **First-Light** (`:8484` → Steuerung kalibrieren): ±0,5–1 kW in BEIDE
   Richtungen aus ruhiger Baseline. Urteil = Rücklesen von 1034 stimmt (der
   Wert ist float32-Watt) **und** 582 bewegt sich in Befehlsrichtung.
   Größenordnung prüfen: das Register IST Watt, ein ×1000-Fehler wäre sofort
   sichtbar.
4. **Watchdog messen (die T-Zahl).** Schreiben einstellen, Stoppuhr laufen
   lassen, bis 582 wieder dem internen Verhalten folgt. Erwartet: ≤ Timeout +
   wenige Sekunden. Ergebnis dokumentieren (und als
   `VP_OTA_NEUTRAL_VERIFIED=kostal_plenticore:<T>` eintragen, wenn autonome
   OTA auf dieser Box je aktiviert wird).
5. **Release-Probe.** Sollwert 0 ⇒ sofort neutral; danach Rückkehr zur
   internen Batteriesteuerung nach Ablauf des Timeouts. ⚠ Auf ÄLTEREN
   G1-Ständen ist diese Rückgabe laut Feldberichten gelegentlich unzuverlässig
   (Abhilfe: im Webserver kurz auf „interne Batteriesteuerung" umschalten oder
   Gerät neu starten) — hier ausdrücklich prüfen.
6. **SoC-Fenster.** Entladebefehl an der SoC-Untergrenze ⇒ `guards.Clamp`
   liefert 0 ⇒ Gerät verharrt; Ladebefehl an der Obergrenze analog. VoltPilot
   schreibt die Geräte-Register 1042/1044 NIE — die Klemme ist die Autorität.
7. **Netzladen.** Ladung über die PV-Produktion hinaus nur mit
   `netzladen_erlaubt` (EEG-Klemme); Gegenprobe über den Energiezähler
   „Total AC charge energy (grid to battery)" (Register 1054).
8. **24-h-Soak** (erst lesend, dann gesteuerte Zyklen), Rücklesungen ohne
   Abweichungen.

### Freigabe

Nach bestandenem Programm: Freigabe **pro Gerät** über die
First-Light-Karte (persistiert in `calibration-certified.json`). Die
flottenweite Aufnahme von `kostal_plenticore` in
`VP_CONTROL_CERTIFIED_FAMILIES` + `CERTIFIED_CONTROL_FAMILIES` erst, wenn die
Modellklasse belegt ist — bis dahin bleibt die Familie ABSICHTLICH draußen
(der Code shippt schreibfähig, aber stumm).

## Checkliste KACO — VORBEREITET und GESPERRT, nichts ist gemessen

KACO ist der Fall, in dem die Register-Lage **dokumentiert** ist und trotzdem
nichts freigegeben werden darf: an keinem KACO hat jemand von uns je etwas
gemessen. Palette + Lesepfade: [`KACO.md`](KACO.md); Analyse: firstmate
`data/vp-kaco-palette-y6`.

⚠ **Die Sperre ist härter als bei jeder anderen Marke.** Bei Fronius oder Deye
öffnet eine First-Light-Freigabe am Gerät den Schreibweg. Bei KACO bleibt
`writes` leer **unabhängig von der Freigabe** — sie fällt erst, wenn die
Adapter-Zeilen bewusst geändert werden. Ein Test nagelt das fest. **Ohne dieses
Programm gibt es also gar keine Möglichkeit, versehentlich zu schreiben.**

### Vorbereitung

1. **Die Kunden-Termin-Checkliste** aus `KACO.md` §13 abarbeiten — sie klärt
   Plattform, Firmware, Unit-ID, Modell-Liste, Vorzeichen und ob die
   App-Schnittstelle oder Modbus der Weg ist. Ohne sie fehlt jede Grundlage.
2. **Firmware-Stufe feststellen** (SunSpec Modell 1 `Version`). Für die
   KACO-eigene Linie ist **V4.00** die Untergrenze: darunter gibt es den
   Menüpunkt „Schreibzugriff erlauben" gar nicht, und Model 123 ist lesbar,
   aber nicht schreibbar.
3. **Nur EIN Modbus-Client** am Gerät (die Ein-Verbindungs-Regel, `KACO.md` §2).
4. **Discovery-Dump** vorliegen haben: ohne die entdeckten Model-123-Adressen
   plant der Adapter bewusst gar nichts.

### Messprogramm, KACO-eigene Linie (Wirkleistungsbegrenzung, Model 123)

1. **Nur lesen.** Model 120 `WRtg` (Nennleistung) und Model 121 `WMax` (die vom
   Installateur gesetzte Obergrenze) gegen das Typenschild bzw. die
   Weboberfläche prüfen. Steht in Model 123 schon eine Fremdbegrenzung?
2. **Schreibzugriff am Gerät einschalten** (eigener Menüpunkt, danach WIEDER
   ausschalten, wenn das Programm abgebrochen wird).
3. **⚠ Die Schreib-Form klären — der Hauptzweck des Termins.** KACOs eigenes
   Beispiel schreibt `WMaxLimPct` (40295) und `WMaxLim_Ena` (40299) **einzeln
   per FC6**; Fronius nimmt nur den geschlossenen **FC16**-Block. Beides
   probieren und **zurücklesen**: nimmt das Gerät den Block? Nimmt es FC6? Das
   Ergebnis entscheidet die Vorgabe des Felds „Schreib-Funktionscode".
   *Die Fronius-Lehre vom 09.08.2026: ein Register kann den Wert ANNEHMEN und
   die Begrenzung trotzdem nie aktivieren — Rücklesen allein genügt nicht, die
   AC-Leistung muss wirklich fallen.*
4. **Wirkung messen.** Bei Einstrahlung auf 50 % begrenzen und die AC-Leistung
   beobachten. `St` sollte auf `THROTTLED` gehen.
5. **Der Rückfall-Timer** (`WMaxLimPct_RvrtTms`): Schreiben einstellen und mit
   der Stoppuhr messen, wann die Begrenzung von selbst fällt. Diese Zahl ist die
   Sicherheit des ganzen Pfads.
6. **Rücknahme**: `WMaxLim_Ena` = 0 ⇒ volle Leistung, sofort.

### Messprogramm, hybrid NH3 (Batterie-Sollwert, AISWEI-Registerkarte)

⚠ **Höheres Risiko als die Abregelung**: ein falsches Vorzeichen oder eine
falsche Skala bewegt eine echte Batterie.

1. **Nur lesen.** 31619 (Batterieleistung) und 31622 (SoC) gegen die KACO-App
   prüfen; **Vorzeichen kalibrieren**: Ladung ⇒ 31619 negativ ⇒ VoltPilot
   `battery_power_kw` **positiv**.
2. **Istwert von 41104 notieren** (Betriebsmodus vor dem Eingriff), damit die
   Rücknahme belegbar ist.
3. **Kleiner Sollwert in BEIDE Richtungen** (±0,5–1 kW) aus ruhiger Baseline:
   41104 = 4, 41152 = Flag, 41153 = ±W. Zurücklesen **und** 31619 muss sich in
   Befehlsrichtung bewegen. Größenordnung prüfen — das Register IST Watt.
4. **⚠ DIE WICHTIGSTE MESSUNG: die Rücknahme.** In der AISWEI-Doku ist **kein
   Totmann-Register** dokumentiert. Also:
   - Sollwert setzen, dann **aufhören zu schreiben**. Passiert von selbst etwas?
     (Erwartung: **nein** — der Sollwert bleibt stehen.)
   - Dann 41104 = **2** (Eigenverbrauch) schreiben: fällt die Anlage
     zurück? Wie schnell? **Diese Zahl ist der Failsafe.**
   - Erst wenn sie belegt ist, darf über eine Freigabe gesprochen werden.
5. **SoC-Fenster.** Entladebefehl an der Untergrenze ⇒ `guards.Clamp` liefert 0
   ⇒ Gerät verharrt; Ladebefehl an der Obergrenze analog.
6. **Notstrom (EPS)** nicht anfassen. 24-h-Soak erst lesend, dann gesteuert.

### Freigabe

Zwei Schritte, in dieser Reihenfolge:

1. **Die Adapter-Sperre lösen** (`inverter-control-routing.js`, KACO-Abschnitt):
   `writes` darf erst dann dem üblichen Freigabe-Tor folgen. Das ist eine
   bewusste Code-Änderung mit Review, kein Klick.
2. Danach Freigabe **pro Gerät** über die First-Light-Karte. Die flottenweite
   Aufnahme in `VP_CONTROL_CERTIFIED_FAMILIES` /
   `CERTIFIED_CONTROL_FAMILIES` erst, wenn die Modellklasse belegt ist.

**gridsave ist NICHT Teil dieses Programms.** Ein gridsave braucht ein externes
EMS über die Vendor-Modelle 64201-64204 (Zustandsmaschine, Lade-/Entladekennlinie,
Pflicht-Watchdog 60 s) — ein eigener Bau mit eigener Untersuchung.

## Checkliste Huawei SUN2000 + LUNA2000 — Entladegrenze gemessen, auf Edge Light/Industrie freigegeben (SUN2000-M1)

Stand 26.11.2026: Die **Entladegrenze 47077** ist an einer Feldanlage SUN2000-3KTL-M1 mit LUNA2000 mit Wirkung
gemessen ([Messbericht](huawei/MESSBERICHT-2026-11.md)). Auf Edge Light und Edge Industrie ist sie für das Modell
`sun2000-m1` freigegeben (`core/internal/layer1/freigabe.go`), allein (Captain-Entscheid C).

- Die **Ladegrenze 47075** bleibt gesperrt, bis an einem sonnigen Tag ihre Wirkung bei PV-Überschuss gemessen ist.
  Das sind Schritt 6 mit Überschuss und `vp-huawei-pruefstand steuerweg` mit positivem Sollwert.
- Die Sonnen-Tests brauchen ein Fenster ohne den Poll der Box: Der Dongle nimmt nur einen Client. Schreiben darf er erst mit Zertifizierung über das
Plattform-Register, mit Scharfschaltung der Anlage und mit `control_enabled`. Registerkarte und Pfad: [`HUAWEI.md`](HUAWEI.md).

- **Netzladen (N) ist nicht freigegeben** und wird an Kundenanlagen nicht getestet (Captain 25.11.2026).
- Die Docker-Box hat keinen Huawei-Ausführer: `huaweiControl` liefert dort weiter nur `planned`.
- Werkzeug für Prüfstand und Feld: `core/cmd/vp-huawei-pruefstand`.
  - Es sichert jeden Ausgangswert vor dem Schreiben, schreibt nur Absichtsregister und stellt alles wieder her.
  - `steuerweg` fährt den Go-Pfad der Box selbst und endet mit Not-Aus.
- Ein weiteres Modell der Familie (L1, MB0, MAP0) bekommt die Freigabe erst mit eigener Messung: Schritte 1, 2, 3
  ohne Netzladen, 6 und `steuerweg`.

Die folgenden Schritte sind die ursprüngliche Checkliste. Am SUN2000-3KTL-M1 sind 1, 2, 3 (nur Laden, nur
abends) und 6 gefahren; 4 (Totmann des Zwangsladens) ist gemessen, gilt aber nur für das nicht freigegebene N.

### Vorbereitung

1. **Installateur-Konto** besorgen und Modbus TCP am Gerät freischalten — ohne
   diese Freischaltung antwortet das Gerät gar nicht.
2. **Smart Dongle oder nur internes WLAN?** Entscheidet, ob Modbus parallel zur
   FusionSolar-App läuft. Nur EIN Modbus-Client gleichzeitig.
3. **Firmware-Stand notieren** (Installateur-Login/App) — Firmware-Bedingung,
   Schreibbudget und Dämpfung sind in `huawei.json` komplett unbelegt
   (Sicherheit D).
4. **Smart Power Sensor** (DTSU666-H/DDSU666-H) am Netzanschlusspunkt
   verbaut? Entscheidet, ob eine Netzmessung überhaupt möglich ist.

### Messprogramm (Forcible Charge/Discharge, Register 47075–47249)

⚠ **Höheres Risiko als die Abregelung**: ein falsches Vorzeichen oder eine
falsche Skala bewegt eine echte Batterie.

1. **Nur lesen.** 37765/37766 (Batterie-Lade-/Entladeleistung) und
   37760 (SoC) gegen die FusionSolar-App prüfen; **Vorzeichen kalibrieren** -
   die Feldquelle sagt „+ Laden", das deckt sich schon mit VoltPilots eigener
   Konvention, aber unbelegt ist unbelegt.
2. **Istwert von 47086 (Arbeitsmodus) notieren** vor dem Eingriff, damit die
   Rücknahme belegbar ist.
3. **Kleiner Sollwert in BEIDE Richtungen** (±0,5–1 kW) aus ruhiger Baseline:
   47100 = 1 (Laden) bzw. 2 (Entladen), 47246 = 0 (Dauer-Modus, NIEMALS 1),
   47247/47249 = ±W, 47083 = Minuten. Zurücklesen **und** 37765/37766 muss sich
   in Befehlsrichtung bewegen.
4. **⚠ DIE WICHTIGSTE MESSUNG: der geräteeigene Totmann.** `huawei.json`
   `totmann` behauptet „endet nach 47083 Minuten im Dauer-Modus (47246 = 0),
   flüchtig" (Sicherheit C, Feldquelle) - am Gerät NIE gemessen:
   - 47083 auf eine kurze Zeit setzen, dann **aufhören zu schreiben**. Endet
     die Zwangssteuerung tatsächlich nach Ablauf der Minuten? Wie exakt?
   - 47246 = 1 (SoC-Modus) NICHT in Produktion ausprobieren (keine
     dokumentierte Rückfallzeit) - nur falls der Zertifizierungslauf das
     Firmwareverhalten explizit klären soll, mit sofortiger manueller
     Rücknahme (47100 = 0) bereitstehend.
   - **Hängende Zwangsentladung (evcc #26917) gezielt prüfen:** nach dem
     dokumentierten Totmann-Ablauf 47100 zurücklesen - steht wirklich 0, oder
     bleibt ein Sollwert stehen? Das ist das genau bekannte Feldproblem.
5. **SoC-Fenster.** Entladebefehl an der Untergrenze ⇒ `guards.Clamp` liefert 0
   ⇒ Gerät verharrt; Ladebefehl an der Obergrenze analog.
6. **Selbstregel-Fenster (47075/47077).** Lade-/Entladegrenze setzen,
   Wirkung auf die AC-Leistung beobachten, Rücknahme auf 0/0 prüfen - das ist
   der Pfad ohne erzwungenen Sollwert (E/E_laden/E_decken/E_gedrosselt/H).
7. **Netzladen-Freigabe (47087).** Nur auf einer Anlage ohne EEG-Einschränkung
   prüfen; 47087 nach dem Test wieder auf 0.

### Freigabe

1. **Edge Light / Edge Industrie:** Eintrag (`huawei_sun2000_luna`, `huawei`, Modelle) in
   `core/internal/layer1/freigabe.go`, gestützt auf eine Messung am Gerät dieses Modells. Für `sun2000-m1` gesetzt
   (26.11.2026).
2. Danach die Zertifizierung (`device_certified`) über das **Plattform-Register** (Portal: Marke, Modell, Familie,
   ohne Steuerpfad) und die Scharfschaltung der Anlage. First-Light-Kalibrierung gibt es für Huawei nicht: ihr
   Beleg, die gemessene Bewegung gegen einen Sollwert, passt nicht zum Fensterpfad. Dazu gehört die
   Pflicht-Bench-Prüfung „Überschuss mit kurzen Verbrauchern“ (oben,
   `TestSurplusWithShortConsumers`/`TestShortConsumersInEverySlotKind`).
3. Die Docker-Box bräuchte einen eigenen Huawei-Ausführer im Flow; bis dahin bleibt `huaweiControl` gesperrt.
4. Die flottenweite Aufnahme in `VP_CONTROL_CERTIFIED_FAMILIES` / `CERTIFIED_CONTROL_FAMILIES` folgt erst, wenn die
   Modellklasse belegt ist.

## OCPP-Ladepunkt (Ladesäule) — SIMULATOR-BEWIESEN, Bench steht aus

Die Software-Seite ist vollständig und am Simulator bewiesen
(`edge-app/test/e2e-ocpp.sh`: Budget an den simulierten Zählerwerten gehalten,
Umverteilung, Freigabe, Pausen-Rotation, und der TOTMANN — Kern getötet, Säule
begrenzt sich selbst und lädt weiter). Der Katalog-Typ `ev-charger` steht
deshalb ehrlich auf `simulator_only`.

**Das Rig beweist UNSERE Logik, nicht fremde Firmware.** Genau dafür ist diese
Sitzung da — je Säulen-TYP eine, wie bei Deye und go-e.

### Vorbereitung

1. Ladepunkt-Kennung eintragen (auf `:8484` oder im Portal) und an der Säule
   `ws://<box>:8887/ocpp/<Kennung>` konfigurieren. Der Ladepunkt-Server läuft
   seit dem 24.08.2026 per Vorgabe (`VP_OCPP_ENABLED` ist ein Opt-out) — ein
   `.env`-Schritt ist nur nötig, wenn er ausdrücklich AUS steht.
2. Anschlussgrenze, höchste bekannte Gebäudelast und Mindestleistung pflegen;
   die vorgerechnete Ausfall-Zeile auf der Fläche prüfen (`n × X kW + Haus =
   Summe < Anschlussgrenze ✓`).
3. `VP_CONTROL_ENABLED` und `VP_CONSUMER_CONTROL_ENABLED` erst einschalten,
   wenn Schritt 1–2 stehen.

### Checkliste (je Säulen-TYP, ein Durchgang)

| # | Frage | Wie geprüft | Bestanden, wenn |
|---|---|---|---|
| 1 | Meldet sie sich? | Säule konfigurieren, `:8484` beobachten | BootNotification kommt an, Modell/Firmware werden angezeigt |
| 2 | **Nimmt sie Grenzen in WATT?** | `:8484` → die Säule wird „eingerichtet" | keine Ampere-Ablehnung; sonst ist der Typ mit diesem Stand NICHT bedienbar (bewusst, statt Spannung und Phasenzahl zu raten) |
| 3 | Nimmt sie das Profil AN **und UM**? | Fahrzeug anstecken, zugeteilte kW mit dem echten Ladestrom vergleichen | die gemessene Leistung folgt der Zuteilung (die Deye-Lehre „angenommen ≠ übernommen") |
| 4 | Meldet sie ihren Plan zurück? | Rücklese-Zeile auf `:8484` | `ok`, nicht dauerhaft `unbekannt` |
| 5 | **Wirkt der `duration`-Ablauf?** | Box stoppen, ≥ 3 Min. warten | die Säule fällt auf ihr Sicherheitsprofil und **lädt weiter** (nicht: sie stoppt) |
| 6 | Überlebt das Sicherheitsprofil einen Neustart? | Säule neu starten, Box AUS lassen | sie begrenzt sich weiterhin |
| 7 | Was tut sie bei WS-Abriss? | Netzwerk der Säule trennen | begrenzt sich, lädt weiter, verbindet sich danach selbst wieder |
| 8 | Reale Mindestleistung | Zuteilung schrittweise senken | ab welchem Wert das Fahrzeug wirklich aufhört — der Wert für „Mindestleistung" |
| 9 | Zwei Stecker | beide belegen | die interne Aufteilung der Säule bleibt unter `ChargePointMaxProfile` |
| 10 | Messwerte | MeterValues auf `:8484` | Leistung/Energie plausibel; SoC wenn gemeldet |

### Freigabe

Erst nach bestandenen Punkten 1–7 flippt der Katalog-Eintrag `ev-charger` von
`simulator_only` — und die Notiz nennt den geprüften TYP. Ein durchgefallener
Punkt 2 oder 5 heißt: **dieser Säulen-Typ bleibt draußen**, denn ohne
Watt-Grenzen oder ohne wirksamen Ablauf gibt es keinen Schutz, auf den man
sich verlassen könnte.

## Netz-Sollwert-Test (Deye netzseitig, `1104 = 2`) — Live-Protokoll

Der begrenzte, armierte Testpfad auf `:8484` („Netz-Sollwert-Test"). Er klärt,
ob der Deye seine EIGENE PV über den netzseitigen Fernsteuermodus regeln kann —
die Größe, die unser Fronius-Abregelweg strukturell nicht erreicht. Konzept:
Scout `vp-deye-netzseitig-drossel-k2` §3; die Registerlage steht in
[`DEYE.md`](DEYE.md) → „Fernsteuerung: drei Regelseiten".

**⚠ Das ist ein TEST, kein Produktivpfad.** Es gibt keinen automatischen
Eintritt aus dem Fahrplan. Der Lauf ist manuell armiert, auf **120 s** begrenzt
(AC-Probe: 60 s), betreiber-gesperrt (Kennwort) und kehrt von selbst zurück —
und unabhängig davon fällt der Wechselrichter nach **60 s** über seinen eigenen
Totmann (`1101`) zurück, falls die Box verstummt.

### Vorbereitung — die Karte verweigert sonst (§3.1)

Jede Bedingung wird EINZELN beurteilt und mit ihrem Grund angezeigt; keine ist
übergehbar.

| Bedingung | Wert | warum |
|---|---|---|
| Fernsteuerpfad | Deye meldet `control_path = remote` | der ToU-Rückfall kennt diesen Modus nicht |
| Freigabe + Not-Aus | Modell freigegeben, `VP_CONTROL_ENABLED` an | **der Test umgeht KEIN Tor** (anders als die First-Light-Kalibrierung, die bewusst die Zertifizierung umgeht) |
| Sonne stabil | Anlagen-PV **≥ 25 kW**, Deye-Anteil **≥ 8 kW**, **≥ 60 s** ohne Sprung > 3 kW | eine Drosselung muss sich von einer Wolke unterscheiden lassen (die zwei Fehlpositive der Fronius-Freigabe) |
| Einspeisung | **≥ 4 kW** | darunter gibt es weder einen Halte-Punkt noch einen unterscheidbaren 2-kW-Schritt |
| Ladestand | **25–80 %** | nicht voll (sonst sieht man nur PV-Drosselung, nicht die Reihenfolge), nicht am Boden (der Netzmodus **kann entladen**) |
| Fahrplan | Batterie-Sollwert ≥ 0 im laufenden **und** im nächsten Slot; kein Selbstregel-Slot | ein Entlade-Slot widerspricht dem Modus |
| Fronius | beide freigegeben, `all_match`, kein `possible_override` | die Fronius-Kappen müssen während des Tests **stehen bleiben** — sie sind zugleich die Umgebungs-Referenz |
| Messwerte | jünger als **15 s** | blind wird nicht geregelt |
| Uhrzeit | 11:00–14:00 lokal, klarer Himmel, ruhiges Haus | Solar-Mittag, Deye-Anteil hoch, keine Blocklast erwartet |
| Aufsicht | Kapitän auf `:8484` (löst aus, bricht ab), Crew am Tunnel mit dem Poller | zwei Augenpaare |

**Vorher notieren** (Sonde, read-only): `1100`, `1101`, `1104`, `1105`, `1109`,
**`1110`**, **`1115`**, `1121` sowie `0x00E7` und `0x0154`. Der Ausgangswert von
`1115` ist der wichtigste — beim Piloten stand er auf **1000** (siehe T8).

### Ablauf (§3.2) — alles FC16, je Register EINE Transaktion

Der Testpfad fährt die Schritte selbst; der Totmann wird in **jedem** Takt neu
gespannt, und `1100` steht in jedem Takt am Ende.

| # | Schritt | geschrieben | erwartet | Dauer |
|---|---|---|---|---|
| 0 | — | nichts | Ausgangswerte notiert (E0 Netz, D0 Deye-MPPT, F0 Fronius je Einheit, B0 Batterie, SoC) | 10 s |
| 1 | **Neutral** | `1109 ← 0` (batterieseitig) | Batterie → 0 kW binnen 10 s; der Export ändert sich um B0 | 20 s |
| 2 | **Halten** | `1109 ← 0` → `1104 ← 2` → `1109 ← −round(E0/P_nenn × 1000)` | **nichts bewegt sich** (± 2 kW). Wandert der Netzpunkt Richtung BEZUG → **Vorzeichen falsch → Abbruch** | 20 s |
| 3 | **PV-Kappe** | `1115 ← 999` | Rücklesen 999 (Captain-Entscheid E5: eigener Schritt, nach der Beobachtung mit 1000) | 5 s |
| 4 | **Kleiner Schritt** | Ziel `−(E0 − 2 kW)` | Export sinkt um ≈ 2 kW binnen ≤ 10 s; Batterie lädt +2 kW **oder** Deye-MPPT −2 kW; **Fronius unverändert** | 30 s |
| 5 | **Null-Export** | Ziel `0` | Batterie lädt (Rampe messen) bis Limit/voll → **dann** sinkt die Deye-MPPT; Export → 0 ± 0,5 kW. Bleibt Export > 0, weil Fronius − Haus > 0: **erwartet**, protokollieren | 45 s |
| 6 | **Rückkehr** | `1109 ← 0` → `1104 ← 1` | Deye-PV kommt binnen ≤ 30 s zurück, `1104` liest 1 | 30 s |

Gesamt netzseitig **≤ 120 s**. Die **AC-Probe** (Captain-Entscheid E1) ist ein
EIGENER, zweiter Durchgang von 60 s mit `1104 ← 0` und Ziel = gemessene
Deye-PV minus 2 kW — sie verlängert das netzseitige Fenster nie.

### Messgrößen im 3–5-s-Takt (§3.3, alles lesend)

| Größe | Quelle |
|---|---|
| Export/Bezug am Netzpunkt | Modbus-Spiegel Unit 100 Reg 8/9 · `/api/state.last_reading.power_kw` |
| Deye-MPPT | Unit 1 `0x02A0..0x02A3` (×10 W, HV); V/I `0x02A4..` als Kreuzprobe |
| Batterie / Ladestand | Unit 1 `0x024E` (signed, ×10) / `0x024C` |
| Fronius je Einheit | `/api/sources` (`pv_kw`) · `/api/curtail` (`live_pv_kw`, Kappe, `all_match`) |
| Fernsteuer-Register | `/api/curtail/grid-test` (der laufende Schritt + die Rücklesungen) · `/api/state.control.registers` · `remote_status_raw` = `1121` |
| `1110`, `1115` | Sonde vor und nach dem Test |
| Zeitstempel je Schreibvorgang | `docker compose logs nodered` (die Roh-Frame-Zeile des Executors) |

### Erfolgskriterien je These (§3.4)

| These | bestanden, wenn |
|---|---|
| **T1** Umschalten bei `1100 = 1` | `1104` liest 2 **und** Schritt 4 wirkt |
| **T2** Vorzeichen | Halten bewegt nichts; Schritt 4 **senkt** den Export |
| **T3** Skala | ΔExport ≈ ΔZiel ± 0,5 kW beim 2-kW-Schritt |
| **T4** Reihenfolge | Schritt 5: erst steigt die Batterie-Ladung, die Deye-MPPT bleibt; erst bei Ladelimit/voll sinkt sie. **Fronius ± 1 kW unverändert** |
| **T5** Dynamik | Export im Band Ziel ± 0,5 kW binnen ≤ 10 s, kein Überschwingen > 3 kW |
| **T6** Rückkehr | Deye-MPPT ≥ 90 % von D0 (wolkenbereinigt über die Fronius-Referenz) binnen 30 s |
| **T7** `1121` | Wert notiert — **kein** Kriterium |
| **T8** `1115` | mit 1000: MPPT fällt beim Umschalten auf ≈ 0 (→ 999 ist Pflicht) **oder** bleibt (These für HV falsch) |
| **T10** | Export nie > 33 kW über den ganzen Test |

**⚠ Der Nachweis ist ein PLATEAU am Ziel, nie ein einzelner Treffer** — drei
aufeinanderfolgende, register-gedeckte Messwerte im Band, während die
Fronius-Referenz klar darüber liegt. Fällt die Referenz um mehr als 30 %, lautet
das Urteil **„nicht beweisbar"** (eine Aussage über das Wetter, nie über den
Wechselrichter): wiederholen, nicht werten. Es ist dieselbe Regel, die die
Fronius-Freigabe nach zwei Fehlpositiven bekommen hat.

### Abbruch (§3.5)

Taste **„Abbrechen"** = `1109 ← 0`, dann `1104 ← 1`; Rückhalt letzter Instanz
ist der Totmann. Der Testpfad bricht **von selbst** ab bei:

- Export > 33 kW oder Bezug > 5 kW, das nicht binnen 10 s zurückgeht
- Batterie |P| > 25 kW, Ladestand < 20 % oder > 95 %
- **zwei** Rücklese-Zyklen `mismatch` auf `1104`/`1109`/`1100`
- Telemetrie älter als 15 s
- Fronius meldet `mismatch`/`possible_override` (ein fremder Regler wacht auf)

**⚠ Ein FEHLGESCHLAGENER Schreibvorgang hebt die Rückkehr nicht auf.** Das
automatische Aus wird armiert, **bevor** geschrieben wird — ein Schreibvorgang
kann angekommen sein und nur seine Antwort verloren haben.

### Was der Test NICHT tut

- Er ändert **kein** Installateur-Register (`0x00E7`, `0x0154`, `0x008F`, ToU) —
  es gibt nichts zurückzustellen. Alles liegt in 1100–1121 (RAM).
- Er kommandiert **nie ein Ziel über 0** (kein Bezugs-Ziel → der Deye kann die
  Batterie nicht aus dem Netz laden).
- Er rührt die Fronius-Kappen nicht an: die geplante Abregelung reist
  unverändert weiter, sonst gäbe der Test genau die Drosselung frei, gegen die
  er misst.
- Er weitet **keine** Familien-Allowlist. `hybrid_3p` bleibt aus
  `CERTIFIED_CONTROL_FAMILIES` heraus; der Testpfad hängt an der First-Light-
  Freigabe **dieses** Geräts.

### Freigabe

Es gibt hier **keine** Freigabe zu erteilen: der Test beantwortet T1–T8, mehr
nicht. Ein produktiver Netzmodus (Eintritt aus dem Fahrplan, Zusammenspiel mit
Einspeisewächter und `curtailtrack`) ist ein eigener, späterer Schritt und
braucht die Messwerte aus diesem Protokoll als Grundlage.

## Siehe auch

- [`../test/e2e-ocpp.sh`](../test/e2e-ocpp.sh) — das Lastmanagement-Rig (L1–L5,
  Docker-frei), der Software-Beweis, den diese Bench-Sitzung an echter Hardware
  wiederholt.
- [`goe/goe-control.js`](goe/goe-control.js) — der zertifizierte go-e-Steueradapter
  (Schreibplan + Rücklesen), Zwilling von `goe/goe-api.js` (Lesen); Go-Zwilling
  `edge-app/core/internal/goe`, gemeinsame Vektoren `goe/goe-control-vectors.json`.
- [`inverter-control-routing.js`](inverter-control-routing.js) - die getestete
  `controlRoute`-Abstraktion (Schreibplan + Rücklesen), Quelle der Wahrheit.
- [`deye/solarman-v5.js`](deye/solarman-v5.js) - die FC6/FC16-Schreibframes für Deye
  (Round-Trip-getestet).
- [`DEYE.md`](DEYE.md) → „Ausgeklammert: Hybrid-Batteriesteuerung" - die
  ha-solarman-basierten Steuerregister je Familie (Ausgangspunkt für Punkt 1).
- [`davidrapan/ha-solarman`](https://github.com/davidrapan/ha-solarman) (MIT) - Quelle der
  Adressen (`deye_p3.yaml` = `hybrid_3p`, `deye_hybrid.yaml` = `hybrid_1p`).
- Scout-Bericht `vp-inverter-control-arch/report.md` §6.3 - die ursprüngliche Liste.
