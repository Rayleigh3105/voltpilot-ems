# Deye: Lesen, Steuern und Kalibrieren

Die lokale Einrichtung wählt das konkrete Modell und seine Verbindung; Node-RED verwendet daraus die passende Registerfamilie. Der reguläre Lesepfad nutzt Solarman V5 am Datenlogger. Die AT-CLI bleibt ein Diagnosewerkzeug und ist kein auswählbarer Flow-Transport.

```mermaid
flowchart LR
  Model[Modell und Loggerdaten] --> Read[Solarman V5 lesen]
  Read --> Decode[Familie, Skalierung, Vorzeichen]
  Decode --> Core[Messwerte und Schutz im Core]
  Core --> Gate[Gerätefreigabe]
  Gate --> Remote[Fernsteuerung oder ToU]
```

Messung, Hybrid-Batteriesteuerung und PV-Begrenzung sind implementiert. Welche Schreiboperation zulässig ist, bestimmen konkrete Firmware, Treiber und Freigabe; siehe [Prüfstand](CONTROL-BENCH.md). Die folgenden Registertabellen sind die technische Referenz. Quellen: [`deye-decode.js`](deye/deye-decode.js), [`solarman-v5.js`](deye/solarman-v5.js) und [`inverter-control-routing.js`](inverter-control-routing.js).

## 0. Solarman V5 (empfohlene Methode, TCP 8899)

Deye-Wechselrichter hängen hinter einem **Solarman/Deye-WiFi-Datenlogger** (LSW3-"Stick").
Der zuverlässige, in der Community etablierte Weg, sie zu lesen, ist das **Solarman-V5-Protokoll**: ein Modbus-RTU-Frame, eingepackt in einen Solarman-V5-Rahmen, über **TCP-Port 8899** - genau das, was [StephanJoubert/home_assistant_solarman](https://github.com/StephanJoubert/home_assistant_solarman) und [pysolarmanv5](https://github.com/jmccrohan/pysolarmanv5) sprechen.
Es ersetzt die frühere AT-CLI über UDP 48899, die viele Dongles hinter NAT nur unzuverlässig beantworten (die Antwort kommt von einem anderen Quellport oder als Broadcast und wird von conntrack verworfen).

### Der V5-Rahmen

Der Codec liegt getestet in [`deye/solarman-v5.js`](deye/solarman-v5.js); der Flow-Knoten *"Solarman-V5 lesen"* trägt eine **Kopie** davon (ein Node-RED-Flow ist self-contained JSON und kann keine Repo-Datei requiren).

```
Anfrage:  A5 <len LE16> 4510 <seq LE16> <Logger-Serial LE32>
          02 0000 00000000 00000000 00000000 <Modbus-RTU> <V5-Prüfsumme> 15
Antwort:  A5 <len LE16> 1510 <seq LE16> <Logger-Serial LE32>
          <frametype> <status> <3x u32 LE> <Modbus-RTU> <V5-Prüfsumme> 15
```

- Alles im V5-Rahmen ist **little-endian**; der eingebettete **Modbus-RTU**-Frame ist big-endian und trägt seine **eigene CRC16** (Poly `0xA001`, low-byte-first).
- Die **V5-Prüfsumme** ist die Byte-Summe (mod 256) über alle Bytes **außer** Start (`0xA5`), Prüfsummen-Byte und Ende (`0x15`).
- Die **Logger-Seriennummer** wird als 32-Bit little-endian eingebettet - sie adressiert den Logger (nicht den Wechselrichter).
- Gelesen wird mit **Modbus fn 0x03** (Holding-Register); die Registerkarten pro Familie sind dieselben wie bei der AT-CLI ([Abschnitt 2](#2-familien--registerkarten)).

### Konfiguration

Modell und Logger-Verbindung in der lokalen Web-App auswählen; `edge/inverter/config` verdrahtet den Leser automatisch. Keine `flow.set`-Liste aus der früheren manuellen Vorlage mehr anlegen. [Auswahlvertrag](../INVERTER-CONFIG.md)

### Die Logger-Seriennummer finden (wichtig!)

`serial` ist die Nummer **des Loggers**, nicht des Wechselrichters. Verwechslung ist der häufigste Fehler.
Sie steht:

- im **WLAN-AP-Namen** des Loggers: `AP_<serial>` (z. B. `AP_2985159064` → `serial = 2985159064`),
- auf dem **Aufkleber** des Sticks ("S/N" / "Device SN", eine 10-stellige Zahl),
- auf der **Status-Seite des Loggers** im Browser (`http://<logger-ip>/`, Feld "Device serial number"),
- in der **Solarman-App** unter den Geräte-/Logger-Details.

Die **Wechselrichter**-Seriennummer (oft auf demselben Status-Screen) ist eine ANDERE Zahl und wird für V5 **nicht** verwendet.

### Auf echter Hardware testen (Operator, auf der Edge-VM)

Neben dem Node-RED-Flow gibt es ein **eigenständiges, abhängigkeitsfreies Node-Skript** [`deye/solarman-probe.js`](deye/solarman-probe.js) (nur Node-Built-ins, kein Node-RED nötig).
Es muss auf einem Rechner **im selben LAN wie der Logger** laufen (die VoltPilot-Crew erreicht den Logger nicht).
Es öffnet eine TCP-Verbindung, macht **einen** Solarman-V5-Lesevorgang mit der Seriennummer und druckt die Roh-Register **und** die decodierten Messwerte:

```bash
# FINALE LIVE-PRÜFUNG des Captain-Geräts (SG01HP3, 3-phasig HV Hybrid):
# decodiert SoC/Netz/Last/PV direkt über die hybrid_3p-Karte.
node edge-app/nodered/deye/solarman-probe.js \
  --ip 192.168.0.28 --serial 2985159064 --family hybrid_3p

# Fortlaufend (alle 5 s, Ctrl-C beendet):
node edge-app/nodered/deye/solarman-probe.js \
  --ip 192.168.0.28 --serial 2985159064 --family hybrid_3p --loop 5

# Roh-Messwertblock erkunden (0x024C..0x02A3 = SoC bis PV4):
node edge-app/nodered/deye/solarman-probe.js \
  --ip 192.168.0.28 --serial 2985159064 --start 0x0240 --count 100
```

> **Erwartung beim Live-Check (SG01HP3):** `soc_pct` 0..100, `load_kw ≥ 0`,
> `pv_power_kw` = Summe aller MPPTs (~ Wert der Logger-Statusseite "Current power",
> nachts ≈ 0). Die HV/LV-Skala erkennt der Decoder jetzt **automatisch** aus dem
> Geräteregister `0x0000` (HV → ×10), und Netz/Last werden als **32-Bit** gelesen -
> ein `power_kw`-Klemmen bei ±32,7 kW gehört damit der Vergangenheit an. Passt
> `pv_power_kw` trotz Auto-Erkennung noch gegen die Statusseite **~10× zu klein**,
> siehe die manuelle Übersteuerung im
> VERIFY-Hinweis in [Abschnitt 2, `hybrid_3p`](#hybrid_3p---3-phasige-hybride-high-map-sg04lp3-und-sg01hp3).
> Der frühere `--family string`-Lauf lieferte **Müll** (30 MW), weil er die
> Batterie-/Konfig-Register `0x0050..0x00CC` als Messwerte fehlinterpretierte -
> für dieses Gerät ist `hybrid_3p` korrekt.

Das Skript druckt jede gelesene Registeradresse mit u16-/s16-Wert und die decodierte `edge/telemetry`-Nachricht.
**Plausibilität:** PV nachts ≈ 0, `load_kw ≥ 0`, SoC 0..100, `power_kw` `+` = Netzbezug / `−` = Einspeisung.
Stimmt das Netz-Vorzeichen mittags (PV-Überschuss ⇒ sollte negativ sein) nicht, `--invert-grid` setzen bzw. `invert_grid_sign: true` in die Konfiguration.
Passen decodierte Werte gar nicht zur Familie, mit `--start/--count` die Rohregister prüfen und die Karte in [`deye/deye-decode.js`](deye/deye-decode.js) nachziehen.

> **Ehrlicher Status:** V5-Rahmen (Bauen + Parsen), Modbus-Codec und der Decode sind **offline unit-getestet** (`node --test edge-app/nodered/deye/*.test.js`, inkl. Prüfsummen-, Kurz-Frame- und Fehlerfälle) und der Flow-Knoten wurde gegen einen lokalen V5-Mock verifiziert.
> Der finale Nachweis "läuft am echten Dongle" ist der Hardware-Lauf oben - die Registerkarten/Vorzeichen sind trianguliert und **am Gerät zu bestätigen**.

---

## 1. Diagnosewerkzeug: die `deye`-CLI (s10l/deye-logger-at-cmd)

Ein abhängigkeitsfreies Go-CLI, das den AT-Kommando-Modbus-Tunnel des Deye-WiFi-Loggers spricht.
Es ist **im Container gebündelt** (`/usr/local/bin/deye`, siehe [Abschnitt 6](#6-die-deye-cli-im-container)).

```
Lesen (Modbus fn 0x03):
  deye -t <logger-ip>:48899 -xmb  <REGHEX4><COUNTHEX4>
  Antwort: +ok=0103<byteCountHEX><datenHEX><crc16HEX>

Schreiben (Modbus fn 0x10):
  deye -t <logger-ip>:48899 -xmbw <REGHEX4><COUNTHEX4><VALLENHEX2><VALUEHEX>
```

- Der Logger lauscht per Default auf **Port 48899** (UDP-Assistent-Endpunkt).
- Ein Lesebefehl gibt einen zusammenhängenden Registerblock zurück; **32-Bit-Werte sind LOW-WORD-FIRST**: `wert = (reg[addr+1] << 16) + reg[addr]`.
- Beispiel (aus dem README des Tools): `+ok=01030204017B44` = Slave `01`, Funktion `03`, `02` Byte Nutzlast (`0401`), CRC `7B44`.

Der `+ok=0103`-Parser, die Registerkarten und die Skalierung liegen getestet in **[`deye/deye-decode.js`](deye/deye-decode.js)** (Node-Test: `node --test edge-app/nodered/deye/`).
Die Funktionsknoten im Flow tragen eine **Kopie** dieser Logik (ein Node-RED-Flow ist reines JSON und kann keine Repo-Datei zur Laufzeit `require`n); `deye-decode.js` ist die Quelle der Wahrheit - beide synchron halten.

---

## 2. Familien & Registerkarten

Die Registerkarten stammen aus der Deye-Definitionsbibliothek von [StephanJoubert/home_assistant_solarman](https://github.com/StephanJoubert/home_assistant_solarman) - der Community-Referenz zum Lesen von Deye über einen Solarman-Logger.
Die **fünf** ha-solarman-Deye-Definitionen fallen auf **vier** unterschiedliche Karten (= Familien) zusammen:

### Modell → Familie (Auswahlhilfe)

> **Auswahl im Portal = einzelnes Modell (keine Familien-Gruppierung).** Im
> Edge-App-Webportal wählt der Kunde sein **genaues Modell** (z. B.
> `SUN-12K-SG04LP3-EU`); der Core löst es serverseitig auf die richtige Familie
> (Registerkarte) auf und veröffentlicht **beides** in `edge/inverter/config`
> (`model` + `family`). Node-RED routet weiterhin auf `family` - ein 12k-LV kann
> also nie mit einer HV-Karte gelesen werden. Die folgende Tabelle bleibt die
> maßgebliche **Modell → Familie**-Zuordnung (Pflege-Referenz); die vollständige
> Auswahlliste steht in `core/internal/inverter/inverter.go` (`deyeModels()`).

| Deye-Modelle (Beispiele) | ha-solarman-Definition | Familie | Telemetrie |
|---|---|---|---|
| **String / netzgekoppelt**, 1-2 MPPT, ohne Speicher: `SUN-4/5/6/8/10/12K-G03`, 3-phasige `-G04`-String | `deye_string.yaml` | **`string`** | `pv_power_kw` (= AC-Ausgang) |
| **Mikrowechselrichter** (Deye/Bosswerk): `SUN600/800/1000/1300/1600G3` (2 MPPT), `SUN2000G3` (4 MPPT), Bosswerk MI300-MI2000 | `deye_2mppt.yaml`, `deye_4mppt.yaml` | **`micro`** | `pv_power_kw` (= AC-Ausgang) |
| **1-phasige Hybride** (low map): `SUN-5/6/8/10/12K-SG03LP1` | `deye_hybrid.yaml` | **`hybrid_1p`** | `soc_pct`, `pv_power_kw`, `load_kw`, `power_kw`, `batt`\* |
| **3-phasige Hybride** (high map): LV `SUN-5..12K-SG04LP3` (2 MPPT), HV `SUN-29.9/30/35/40/50K-SG01HP3-EU-BM3/BM4` (3-4 MPPT) und HV neue Generation `SUN-25/29.9/30K-SG02HP3-EU-AM3` (3 MPPT) | `deye_sg04lp3.yaml` | **`hybrid_3p`** | `soc_pct`, `pv_power_kw`, `load_kw`, `power_kw`, `batt`\* |

\* `batt` (Batterieleistung) ist **kein** Cloud-Telemetriefeld - nur Kalibrier-/Statushilfe (siehe Ende von [Abschnitt 2](#micro---deyebosswerk-mikrowechselrichter-sung3)).

**String und Mikro liefern nur die Erzeugung** (AC-Ausgangsleistung des Wechselrichters) - sie haben **kein** Netz-/Last-Register (das ist ein Hybrid-Feature). Die AC-Ausgangsleistung summiert bereits **alle MPPT-Strings** (post-inverter), ist also MPPT-Zahl-unabhängig (1-4 Strings).

Alle Momentanleistungen sind **einzelne 16-Bit-Register (in W)**, sofern nicht als 32-Bit markiert; die Skalierung wird zu **kW (/1000)** gerechnet, PV wird bei geteilten Strings (Hybride) summiert.
`power_kw`-Konvention: **+ = Netzbezug / − = Einspeisung** (kalibrieren!).

> ⚠️ **Die Adressen sind autoritativ aus ha-solarman**; einzelne **Skalierungen und alle rohen Vorzeichen** sind firmwareabhängig und **am Gerät zu verifizieren** ([Abschnitt 5](#5-vorzeichen-kalibrierung-am-gerät)).

### `string` - netzgekoppelter String-Wechselrichter, **ohne** Batterie (kein SoC)

Ein String-Wechselrichter kennt nur seine **eigene AC-Ausgangsleistung** (= PV-Erzeugung). Er hat **kein** Netz-Import/Export- oder Hauslast-Register (das sind Hybrid-Features).
ha-solarman (`deye_string.yaml`) führt als Leistungs-Headline "Total Output AC Power":

| Feld | Register | Breite | Skalierung | Quelle |
|---|---|---|---|---|
| `pv_power_kw` (= AC-Ausgang) | `0x0050`/`0x0051` | 32-Bit, low-word-first | × 0,1 → W → /1000 | ha-solarman "Total Output AC Power" |

Die AC-Ausgangsleistung ist **post-inverter** und damit bereits die **Summe aller MPPT-Strings** (1-4), also MPPT-Zahl-unabhängig.
Ein Leseblock: `-xmb 00500002` (nur das AC-Ausgangs-Paar; ha-solarman liest 0x0003..0x0070 für den vollen Sensorsatz - wir brauchen nur die Erzeugung).

> Wer **je-String-DC-Detail** will: die Register `0x006D`/`0x006E` (PV1 U/I), `0x006F`/`0x0070` (PV2 U/I) usw. liefern Spannung/Strom (× 0,1); DC-Leistung = U × I je String. Für die Cloud genügt aber die AC-Erzeugungssumme oben.

### `hybrid_1p` - 1-phasige Hybride, low map (SUN-5/6/8/10/12K-SG03LP1)

Adressen **exakt** aus ha-solarman `deye_hybrid.yaml` (alle × 1 → W bzw. %):

| Feld | Register (dez.) | Breite |
|---|---|---|
| `soc_pct` | `0x00B8` (184) | 16-Bit (%) |
| `pv_power_kw` | `0x00BA` (186) + `0x00BB` (187), Summe PV1+PV2 | 16-Bit je |
| `power_kw` (Netz) | `0x00A9` (169) | 16-Bit, **vorzeichenbehaftet** |
| `load_kw` | `0x00B2` (178) | 16-Bit |
| `batt` (nur Kalibrierung) | `0x00BE` (190) | 16-Bit, **vorzeichenbehaftet** |
| Batteriespannung (nur SoC-Schätzung) | `0x00B7` (183) | 16-Bit, ×0,01 → V |

Ein Leseblock: `-xmb 00A90016` (0xA9..0xBE, 22 Register).

### `hybrid_3p` - 3-phasige Hybride, high map (SG04LP3 **und** SG01HP3)

Deckt zwei Baureihen mit **derselben** high-map ab:
- **SG04LP3** (LV-Batterie): `SUN-5..12K-SG04LP3`, 2 MPPT.
- **SG01HP3** (HV-Batterie): `SUN-29.9/30/35/40/50K-SG01HP3-EU-BM3/BM4`, 3-4 MPPT. **Das bestätigte Captain-Gerät** (WR-Serial `2407224048`, Logger `2985159064` @ `192.168.0.28`).
- **SG02HP3-EU-AM3** (HV-Batterie, neue Generation): `SUN-25/29.9/30K-SG02HP3-EU-AM3`, 3 MPPT. Gleiche Registerkarte: ha-solarmans `deye_p3.yaml` matcht `SG0*HP3` (Referenz-Doku ist die AM2-Generation, MODBUS RTU V104.3/V105.1); am Live-Geraet "Muehlfeldweg 2" dekodiert der Batterieblock `0x024A..0x0250` konsistent (636 V, -0,21 A, -120 W, 25 Grad C). SoC-Hinweis: eine BMS-lose/ungekoppelte Batterie (Batteriemodus "User defined"/"Use battery voltage") meldet in `0x024C` dauerhaft exakt 0 - das ist ein Geraetezustand, keine Kartenabweichung; der Ladestand laesst sich dort aus `0x024B` SCHAETZEN (siehe den Kasten "Ladestand aus der Batteriespannung SCHAETZEN").

| Feld | Register (dez.) | Breite | Skala | Quelle |
|---|---|---|---|---|
| Geräte-Kennung (LV/HV) | `0x0000` (0) | 16-Bit | - | ha-solarman `deye_p3.yaml` ("Device"), `const.py` `AUTODETECTION_DEYE` |
| `soc_pct` | `0x024C` (588) | 16-Bit (%) | 1 | ha-solarman `deye_p3.yaml` |
| `pv_power_kw` | `0x02A0`..`0x02A3` (672-675, **Summe PV1..PV4**) | 16-Bit je | **`[1,10]` LV/HV** | ha-solarman + Deye-Modbus-Manual |
| `power_kw` (Netz) | `0x026B` (619, low) + `0x02C4` (708, high) - **externer CT am Hausanschluss**; Rückfall `0x0271`/`0x02B2` (625/690) | **32-Bit**, vorzeichenbehaftet | 1 (immer W) | ha-solarman ("External Power" / "Grid Power", rule 4) |
| `load_kw` | `0x028D` (653, low) + `0x0293` (659, high) | **32-Bit**, vorzeichenbehaftet | 1 (immer W) | ha-solarman ("Load Consumption Power", rule 4) |
| `batt` (nur Kalibrierung) | `0x024E` (590) | 16-Bit, vorzeichenbehaftet | **`[1,10]` LV/HV** | ha-solarman ("Battery Power") |
| Batteriespannung (nur SoC-Schätzung) | `0x024B` (587) | 16-Bit, ×0,01 → V | **`[0,01/0,1]` LV/HV** | ha-solarman ("Battery Voltage") |

Drei Leseblöcke: `-xmb 00000001` (Geräte-Kennung 0x0000), `-xmb 024B007A` (0x024B..0x02C4, 122 Register - deckt die **Batteriespannung 0x024B**, SoC bis PV4, die 32-Bit-Last-Highwords **und** das externe CT-Paar `0x026B`/`0x02C4` ab, weiter unter dem 125-Register-Limit) und `-xmb 00D2000E` (der **OPTIONALE** BMS-Block 0x00D2..0x00DF, siehe den Kasten weiter unten - er ist nur bei CAN-gekoppelter Batterie belegt und darf den Poll nie reißen).

> **Warum der externe CT und nicht "Grid Power" (`0x0271`)?** `deye_p3.yaml` führt DREI Netz-Messungen: **Internal Power** `0x025F`/`0x02BF` (wechselrichterseitig), **External Power** `0x026B`/`0x02C4` (der externe CT am Netzverknüpfungspunkt) und **Grid Power** `0x0271`/`0x02B2` unter dem Kommentar *"The following three (four) registers change according to the built-in and external settings"* - ein **konfigurationsabhängiger Alias**. Live am Captain-`SUN-30K-SG01HP3` falsifiziert (2026-07-17): der Alias las **−23,7 kW** (exakt die eigene Deye-PV = der wechselrichterseitige Wert), während der wahre Export am Hausanschluss **54,2 kW** betrug (ganze Anlage inkl. ~49 kW AC-gekoppelter Fronius; das eigene Last-Register −30,5 = 23,7 − 54,2 beweist, dass der Deye intern selbst den externen CT nutzt). Der Decoder liest daher den externen CT als `power_kw`; der Alias bleibt **Rückfall** für Lesungen, die das externe Highword nicht abdecken (alter, schmalerer Block). **VERIFY-on-device bleibt:** eine Installation **ohne** externe CT-Klemmen liest hier 0 - Import/Export bei bekanntem Zustand prüfen (Vorzeichen-Kalibrierung wie gehabt).

> **Netz und Batterie: ein Block, ein Stempel – der Versatz kommt aus dem Gerät.** Netz (`0x026B`/`0x02C4`), Batterie (`0x024E`), Last und PV stehen im selben FC03-Umlauf `0x024B..0x02C4`. Sie gehen in derselben `edge/telemetry`-Nachricht mit einem `ts` an den Core; `flows-sync.test.js` („ONE block … one ts") hält das fest. Trotzdem kam an Herzogau (24.09.2026, Verlaufsring 14:14–15:31Z) in **47 von 522** Aktualisierungen der neue Netzwert eine Abfrage (~5 s) vor der Batterie. Umgekehrt geschah das nur 4-mal. Deye-Last und -PV springen immer zusammen mit dem Netz, nur `0x024E` hängt nach. Der Versatz steckt also im Registerabbild des Deye; ein anderer Leseplan ändert ihn nicht. Auch ein Zeitstempel je Block wäre nur der heutige `ts`, denn der Deye hat kein Messzeit-Register. Das Alter einer Hälfte sieht die Box nur an der Wertänderung (`guards.FollowDamper`: Halbpaar wartet).

Die **PV-Summe umfasst alle vier MPPT-Register** (BM3 nutzt 3, BM4 nutzt 4). Ein nicht bestücktes PV3/PV4 liest `0` und stört die Summe nicht.

> **HV/LV-Skalierung wird AUTOMATISCH erkannt** (wie ha-solarman). In `deye_p3.yaml` tragen **PV Power** und **Battery Power** eine doppelte `scale: [1, 10]` (LV = 1 W, HV = 10 W/Dekawatt); **Grid Power** und **Load Consumption Power** haben **keine** Skala (immer Watt). ha-solarman wählt LV vs. HV über das Geräteregister `0x0000` (`const.py` `AUTODETECTION_DEYE`: LV-Codes `0x0005`/`0x0500` → `mod 0` → Skala 1; HV-Codes `0x0006`/`0x0007`/`0x0600`/`0x0008`/`0x0601` → `mod 1` → Skala 10; `0x0008`/`0x0601` = "HV 3-Phase Inverter 20-50kw", genau die Klasse des `SUN-30K-SG01HP3-EU`). Der Decoder liest `0x0000`, mappt es auf die LV/HV-Skala und wendet sie **nur** auf PV + Batterie an - Netz/Last/SoC nie. Das Feld `power_scale` ist nur noch eine **manuelle Übersteuerung** (`1` oder `10` gewinnt gegen die Auto-Erkennung) bzw. der **Rückfall** auf `1`, wenn `0x0000` nicht lesbar ist (nie eine Klasse erfinden).

> **SoC-Plausibilität (drop-don't-fabricate).** Ein Solarman-Logger, der den
> Wechselrichter gerade **nicht** erreicht (typisch nachts), antwortet trotzdem
> mit einem **gültigen (CRC-ok) Rahmen** - meist ein Null-Block oder, bei einem
> verschobenen Frame, ein völlig überzogener Wert. Früher wurde daraus
> `soc_pct = 0` bzw. `soc_pct > 100` und die SoC-Zeitreihe zeigte 0/100-Spikes
> über der echten Kurve. Der Decoder (`deye/deye-decode.js`) **verwirft** bei
> Hybrid-Familien einen Messwert mit unplausibler SoC (nicht im Bereich `(0,100]`
> - ein echtes BMS meldet nie exakt 0) **vollständig**: es wird **kein Sample**
> veröffentlicht (nie eine 0), die Lücke zeigt der Chart als Unterbrechung.
> String/Micro haben keinen SoC und sind nicht betroffen (0 kW nachts ist echt).

> **Ladestand aus der Batteriespannung SCHÄTZEN** (Live-Fall Mühlfeldweg 2, ein
> `SUN-30K-SG02HP3-EU-AM3` mit Eigenbau-Batterie im Batteriemodus **„User
> defined"** / „Use battery voltage"). Dort hängt das BMS gar nicht am
> Wechselrichter: Spannung, Strom, Leistung und Temperatur sind einwandfrei
> lesbar, nur `0x024C` steht dauerhaft auf exakt 0. Mit dem Opt-in
> `allow_missing_soc` läuft die Anlage - aber ganz **ohne** Ladestand.
>
> Trägt der Betreiber die zwei Eckpunkte des Speichers ein
> (`connection.soc_from_voltage = {v_empty, v_full}`, aus dem Datenblatt), dann
> interpoliert der Decoder die **gemessene** Klemmenspannung (`0x024B` bzw.
> `0x00B7`) linear dazwischen. Vier Regeln machen das ehrlich statt erfunden:
>
> 1. Es greift **ausschließlich** im Fall `missing` (Block lebt, SoC exakt 0).
>    `no_answer` (Leerantwort) und `out_of_range` (kaputter Rahmen) verwerfen die
>    Lesung weiterhin **vollständig - auch mit Opt-in**.
> 2. Ein **echter** BMS-Wert (> 0) wird nie überschrieben.
> 3. Der Wert wird auf **`[1, 100]`** geklemmt - bewusst nicht `[0, 100]`: die
>    exakte 0 ist die Signatur der Leerantwort, die beide Plausibilitäts-Tore
>    (JS `socPlausible`, Go `guards.SocPlausible`) verwerfen; eine geschätzte 0
>    wäre also unveröffentlichbar.
> 4. Eine **unlesbare oder auf 0 stehende** Spannung schätzt **nichts** - die
>    Lesung bleibt dann ohne `soc_pct`, genau wie mit dem nackten Opt-in.
>
> **⚠ Es bleibt eine SCHÄTZUNG.** Bei LiFePO4 ist die Zellkennlinie zwischen
> etwa 20 % und 90 % nahezu flach, und unter Last verschiebt der Innenwiderstand
> die Klemmenspannung zusätzlich. Deshalb ist sie ein **Anzeige-Wert**: der
> Verbindungstest weist den fehlenden Kanal **unverändert** aus (er setzt das
> Opt-in nie), die Komponente behält ihren `reading_override`-Beleg, und die
> Batterie-**Steuerung** dieser Anlage bleibt server-seitig gesperrt - die
> SoC-Klemme von `guards.Clamp` wird nie auf einer Schätzung scharfgeschaltet.
> Der Test **zeigt** die Schätzung dafür (`finding.estimate`: „636,0 V → 36 %"),
> damit der Betreiber seine Eingabe daran kalibrieren kann.
>
> Eingetragen wird sie im **Portal** (Anlege-Assistent, im selben Kasten wie
> „Trotzdem fortfahren"); auf `:8484` gibt es dafür bewusst **kein** Formularfeld
> - dieselbe Zurückhaltung wie bei `allow_missing_soc`.

> **Der BMS-Block `0x00D2..0x00DF` - nur bei CAN-Kopplung** (Paket **P4**, Report
> `data/vp-deye-diybms-luecke-l5` §3.1). Hängt eine Batterie **per CAN** am Deye, meldet er
> ihren Ladestand und ihre Grenzen selbst; die Box liest den Block als **dritten, OPTIONALEN**
> FC03-Umlauf je Poll (`-xmb 00D2000E`, angehängt NACH Kennung und Messblock, dieselbe
> Socket-Lane).
>
> | Register | Kanal | Skala |
> |---|---|---|
> | `0x00D2` / `0x00D3` (210/211) | `bms_charge_voltage_v` / `bms_discharge_voltage_v` | ×0,01 · **`[0,01/0,1]` LV/HV** |
> | `0x00D4` / `0x00D5` (212/213) | `bms_charge_limit_a` / `bms_discharge_limit_a` - was das BMS **gerade** erlaubt | 1 |
> | `0x00D6` (214) | `bms_soc_pct` - der Ladestand des BMS **selbst** | 1 |
> | `0x00D7` (215) | `bms_voltage_v` | ×0,01 · **`[0,01/0,1]` LV/HV** |
> | `0x00D8` (216) | `bms_current_a`, vorzeichenbehaftet | **`[1 / 0,1]` LV/HV** |
> | `0x00DA` / `0x00DB` (218/219) | `bms_max_charge_limit_a` / `bms_max_discharge_limit_a` - die **statischen** Maxima | 1 |
> | `0x00DC` / `0x00DD` (220/221) | `bms_alarm` / `bms_fault` (Bitfelder) | 1 |
> | `0x00DF` (223) | `bms_type` (0 = PYLON … 10 = Shenggao Electric CAN) | 1 |
>
> **⚠ Die Doppelskala des STROMS zeigt nach unten** (`scale: [1, 0.1]`, nicht `[1, 10]`): ein
> HV-Pack führt bei ~4-facher Spannung ~1/4 des Stroms, seine Firmware gibt die 16 Bit deshalb
> in **Auflösung** statt in Reichweite aus. Deshalb trägt dieses eine Feld `hvFactor` statt
> `hvScale`; mit `hvScale` läse sich ein 30-A-Packstrom als 300 A.
>
> **Vierzehn Nullen sind KEINE Batterie.** Ein Deye **ohne** CAN-Kopplung (Batteriemodus „User
> defined"/„Use battery voltage") beantwortet den Block mit lauter Nullen - live bestätigt an
> Mühlfeldweg 2 (09.09.2026). Das ist die Signatur „nicht gekoppelt", nicht ein Pack, das
> „0 V / 0 A / 0 %" meldet: der Decoder erzeugt dafür **keinen einzigen** `bms_*`-Kanal. Ein
> fehlender oder von der Firmware **abgelehnter** Block genauso - er ist `optional`, ein Fehler
> dort meldet einen leeren Block und der Poll läuft weiter (ein Pflichtblock hätte die Anlage
> jeden Kanal gekostet).
>
> **`0x00D6` ist die ZWEITE Ausfahrt aus `missing`**, neben der Spannungsschätzung im Kasten
> oben. Meldet `0x024C` exakt 0 auf einem nachweislich lebenden Block, `0x00D6` aber einen
> plausiblen Prozentwert, dann fährt die Anlage auf **diesem** Wert (`soc_source: 'bms'` auf dem
> lokalen Bus) - und der **Verbindungstest besteht** damit. Sie braucht **kein**
> `allow_missing_soc`: das Opt-in erlaubt eine Messung *ohne* Ladestand, hier gibt es einen, vom
> Gerät gemeldet. `no_answer` und `out_of_range` bleiben harte Verwerfer, ein echter `0x024C`
> wird nie überschrieben, und eine Messung schlägt die Interpolation. Die Kanäle reisen als
> reine **Sichtbarkeit** im `sources`-Block des Herzschlags weiter (Geräteseite, Kasten „BMS");
> der eingefrorene v1-Telemetrievertrag bleibt unberührt, und **gesteuert** wird aus ihnen
> nichts.

> **Adressen sind autoritativ** aus StephanJoubert/home_assistant_solarman (`deye_sg04lp3.yaml`, das die SG01HP3-Nutzer laut Repo-Issue #444 ebenfalls verwenden) plus dem Deye-Modbus-Manual für PV3/PV4 (674/675).
>
> **VERIFY-on-device:**
> 1. **Netz-Vorzeichen** (`invert_grid_sign`) - firmwareabhängig; mittags per PV-Überschuss kalibrieren (siehe [Abschnitt 5](#5-vorzeichen-kalibrierung-am-gerät)).
> 2. **HV/LV-Skalierung** wird jetzt **automatisch** aus `0x0000` erkannt (siehe Kasten oben) - kein manueller Schritt mehr nötig. `power_scale` bleibt nur als **Übersteuerung**/Rückfall. Hinweis zur Historie: #49 hat die **Familien­auswahl** (`hybrid_3p` statt der falschen `string`-Karte) am Captain-Gerät bestätigt, **nicht** die Skala - die frühere Behauptung "Skala 1 am SG01HP3 in #49 gelesen" war eine Doku-Übertreibung ohne Live-Messung. Da die HV-Klasse laut ha-solarman `mod 1` = **Dekawatt (×10)** ist, wird ein SG01HP3 automatisch ×10 skaliert; nur wenn die Auto-Erkennung nicht greift (Register `0x0000` unlesbar oder Werte weiter unplausibel), lässt sich `power_scale` in der Wechselrichter-Konfiguration manuell auf `1` oder `10` stellen (multipliziert dann nur PV + Batterie, nie Netz/Last/SoC).

### `micro` - Deye/Bosswerk-Mikrowechselrichter (SUN*G3)

ha-solarman `deye_2mppt.yaml` (SUN600..1600G3, 2 MPPT) und `deye_4mppt.yaml` (SUN2000G3, 4 MPPT) führen die Erzeugung als **eine** "Total AC Output Power (Active)":

| Feld | Register | Breite | Skalierung | Quelle |
|---|---|---|---|---|
| `pv_power_kw` (= AC-Ausgang) | `0x0056`/`0x0057` | 32-Bit, low-word-first | × 0,1 → W → /1000 | ha-solarman "Total AC Output Power (Active)" |

Ein Leseblock: `-xmb 00560002`. Wie beim String ist der AC-Ausgang post-inverter = Summe aller MPPTs (2 oder 4), also MPPT-Zahl-unabhängig. Kein Netz, keine Last, kein SoC.
Zusätzlich bleibt die **Wirkleistungsbegrenzung** an `0x0028` ([Abschnitt 4](#4-wirkleistungsbegrenzung-stringmicro)) der Steuerpfad.

> **Warum wenige Blöcke statt vieler Einzel-Lesungen?** Ein Lesebefehl liefert einen zusammenhängenden Block; die Felder werden per absoluter Adresse extrahiert. Das hält die AT-Runden minimal und vermeidet gleichzeitige `deye`-Prozesse auf dem Logger. `hybrid_1p` liest einen 22-Register-Block; `hybrid_3p` liest **zwei** Blöcke (die 1-Register-Geräte­kennung `0x0000` für die LV/HV-Skala + den 103-Register-Messblock `0x024C..0x02B2`); string/micro nur ein 2-Register-Paar - alle unter dem 125-Register-Maximum von Modbus fn 0x03. Die Lese-Kette ist sequenziell und verträgt problemlos mehrere Blöcke.

`batt` ist **kein** Cloud-Telemetriefeld: es wird nur gelesen, um Vorzeichen zu kalibrieren und im Knotenstatus/Debug anzuzeigen. Die Cloud leitet die Batterieleistung aus der Leistungsbilanz ab (siehe `CUSTOM-INVERTER.md`).
`grid_limit_kw` (§14a-Hüllkurve) liefern diese Deye-Register nicht direkt; das Feld bleibt daher leer (optional). Wer es aus einem separaten Zähler/Register hat, ergänzt es im Decoder-Knoten.

---

## 3. Familie bestimmen

Das konkrete Katalogmodell bestimmt die Registerfamilie. Bei unbekannter Hardware Rohregister mit `solarman-probe.js` prüfen und die Modellzuordnung klären. Ein scheinbar plausibler Einzelwert allein bestätigt keine Registerkarte. Die alten Inject-Knoten „Familie erkennen“ gehören nicht mehr zur automatischen Einrichtung.

## 4. Wirkleistungsbegrenzung (string/micro)

Der aktuelle Solarman-Schreibpfad bildet `pv_limit_kw` auf Register `0x0028` ab. Die Umrechnung benötigt eine bekannte Nennleistung; Freigabe und Grenzen gelten vor jedem Schreiben. Hybridgeräte verwenden andere Steuerregister. Für Registerkarte und Ablehnung nicht unterstützter Fälle gilt `inverter-control-routing.js`.

## 5. Vorzeichen-Kalibrierung (am Gerät)

Rohvorzeichen für Netz und Batterie **variieren je Firmware** (sunsynk invertiert, ha-solarman nutzt roh) - **keiner Bibliothek blind vertrauen**.
Pro Wechselrichter gibt es zwei Konfigurations-Flags mit sinnvollem Default `false`:

| Flag | Wirkt auf | Prüfung am Gerät |
|---|---|---|
| `invert_grid_sign` | `power_kw` | **Mittags mit PV-Überschuss** muss `power_kw` **negativ** (Einspeisung) sein. Ist es positiv, `invert_grid_sign: true` setzen. |
| `invert_batt_sign` | `batt` (Status/Debug) | Bei **erzwungener Ladung** muss `batt` **positiv** sein (Laden = +). Ist es negativ, `invert_batt_sign: true` setzen. |

Kontrolle im Knotenstatus des Decoders (`pv … kW, SoC … %, Batt … kW`) oder im lokalen Web-App/`GET /api/state` des Core (`last_telemetry`, live `soc_pct`/`pv_kw`/`load_kw`).
Plausibilität: nachts `pv_power_kw ≈ 0`, `load_kw ≥ 0`, SoC 0..100.

---

## 6. Die deye-CLI im Container

Der Container-Build (`edge-app/nodered/Dockerfile`) baut `deye` in einer Go-Build-Stufe aus `github.com/s10l/deye-logger-at-cmd` und kopiert das statische Binary nach `/usr/local/bin/deye`.
Unter `buildx` läuft die Go-Stufe je Zielplattform, also entsteht das richtige Arch nativ (arm64 für den Pi, amd64).
Pinnen einer Version: `--build-arg DEYE_REF=<tag-oder-commit>`.

**Offline/ohne Build-Netz:** ein Release-Binary von <https://github.com/s10l/deye-logger-at-cmd/releases> passend zur Geräte-Architektur herunterladen, nach `/usr/local/bin/deye` legen und `chmod 0755` - danach steht das Diagnosewerkzeug bereit.

Prüfen: `docker compose exec nodered deye` zeigt die Usage; ein Live-Lesetest: `docker compose exec nodered deye -t <logger-ip>:48899 -xmb 00B80001`.

**Read liefert leer / Timeout trotz richtiger Logger-IP?** Das ist fast immer der UDP-über-NAT-Fall: der Bridge-Container schickt das Paket ab, aber die Antwort des Dongles (oft von einem anderen Quellport oder als Broadcast) wird von conntrack verworfen. Gegentest: `docker compose exec nodered deye ...` bleibt leer, während `nc -zu <logger-ip> 48899` **vom Host** klappt. Fix: Node-RED auf **Host-Networking** umstellen (kein NAT, Container direkt aufs LAN) - `docker compose -f docker-compose.yml -f docker-compose.hostnet.yml up -d`; die vollständige Anleitung mit Caveats steht in [`../DEPLOY.md`](../DEPLOY.md#lan-logger-nicht-aus-dem-container-erreichbar-host-networking).

---

## 7. Einrichten (Selbstverdrahtung - kein Flow-Edit)

Deye wird über die **Wechselrichter-Auswahl** im Edge-App-Portal eingerichtet; der immer aktive Tab **"Wechselrichter (automatisch)"** liest daraus per Solarman-V5. Es gibt **keine** manuelle Deye-Vorlage mehr.

1. Zuerst am Gerät verifizieren: `node deye/solarman-probe.js --ip <logger> --serial <n> --family <f>` ([Abschnitt 0](#0-solarman-v5-empfohlene-methode-tcp-8899)) - bestätigt Transport + Familie + Datenlogger-Seriennummer, bevor du sie einträgst.
2. Lokale Webansicht öffnen (`http://<geraet>:8484` → **"Wechselrichter einrichten"**) und wählen:
   - Marke **Deye** und konkretes **Modell**; daraus wird die Familie abgeleitet,
   - Logger-**IP**, **Datenlogger-Seriennummer** (die Zahl aus der Probe - NICHT die Wechselrichter-Seriennummer), ggf. Modbus-Slave-ID,
   - **"Netz-Vorzeichen invertieren"** bleibt zunächst aus und wird bei der Kalibrierung gesetzt; **Leistungsskalierung** bleibt auf **"Automatisch"** (die LV/HV-Skala erkennt der Decoder aus dem Geräteregister `0x0000`).
   Diese Felder sind exakt die `connection`-Parameter aus [`../INVERTER-CONFIG.md`](../INVERTER-CONFIG.md); der Transport (Solarman-V5, TCP 8899) ist pro Marke fix.
3. Familie unbekannt? Mit `solarman-probe.js --ip <logger> --serial <n> --start 0x00B8 --count 1` (low map) vs `--start 0x024C --count 1` (high map) prüfen: genau eine liefert einen sinnvollen SoC (0..100) → `hybrid_1p` vs `hybrid_3p`. `string`/`micro` haben keinen SoC; Modell und Decoderzuordnung entsprechend prüfen.
4. **Vorzeichen am Gerät kalibrieren** ([Abschnitt 5](#5-vorzeichen-kalibrierung-am-gerät)): stimmt das Netz-Vorzeichen nicht, in der Auswahl "Netz-Vorzeichen invertieren" setzen. Die HV/LV-Leistungsskala wird automatisch erkannt; nur falls sie nicht greift, "Leistungsskalierung" manuell auf ×10 (bzw. ×1) stellen.
5. Batterie-Limits im `.env` setzen (`VP_MAX_CHARGE_KW`, `VP_MAX_DISCHARGE_KW`, `VP_SOC_*`) und `docker compose up -d`.

Die Auswahl treibt den Lesepfad `read → vp-telemetrie`, `Link-Status → vp-status`; alles Cloud-seitige bleibt im Core.
Der Messwert-Kontrakt (Felder/Einheiten/Vorzeichen, QoS/Kadenz) steht in [`CUSTOM-INVERTER.md`](CUSTOM-INVERTER.md).

---

## Batteriesteuerung: ZWEI Pfade (Fernsteuerung bevorzugt, ToU als Rückfall)

**Schreiben benötigt die passende Geräte-/Modellfreigabe** ([`CONTROL-BENCH.md`](CONTROL-BENCH.md)).

Lange galt: *Deye-Hybride haben keinen direkten Batterie-Watt-Sollwert.* Das war für die **alten** Protokollstände richtig - und ist seit **Protokoll V105.1 (2023-10-06)** falsch. Deye hat einen „Customized register"-Block **1100–1121** ergänzt, der eine echte externe-EMS-Schnittstelle ist. Deshalb gibt es jetzt zwei Pfade, und der Adapter **erkennt selbst**, welcher gilt:

| | **Fernsteuerung (Remote Mode)** — Tier 2, bevorzugt | **Zeitfenster (Time-of-Use)** — Tier 3, Rückfall |
|---|---|---|
| Sollwert | **vorzeichenbehaftete Leistung**, 0,1 % der Nennleistung (≈30 W bei 30 kW) | Richtungs-Erlaubnis (Ziel-SoC) + grobe Leistungs-**Kappe** |
| Speicher | **RAM** → keine EEPROM-Abnutzung, Neuschreiben im 10-s-Takt | EEPROM → Write-on-Change, `dwell_s ≥ 900` |
| Totmann | **im Wechselrichter** (Register 1101): läuft er ab, verlässt das Gerät die Fernsteuerung von selbst | keiner - der Controller muss ihn selbst bauen |
| Rückgabe | `1100 ← 0`, oder einfach aufhören zu schreiben | aktiver Restore aus dem Snapshot |
| Installateur-Einstellungen | **werden NICHT angefasst** | Energy Pattern / Solar Sell / Max Sell Power / ToU-Slot werden verändert (und müssen zurückgesetzt werden) |
| Fremdes ToU-Programm | irrelevant | kann unseren Slot verdrängen (N2) |
| Verfügbarkeit | **firmwareabhängig** - wird erkannt | überall |

**Erkennung statt Annahme - und die Entscheidung ist STICKY (Live-Regression Pilsting 2026-07-28).** Eine Deye-Firmware hat die Fernsteuerung bei einem Nutzer schon einmal *entfernt* und ein späteres Update sie wieder gebracht. Der Executor liest deshalb (rein lesend, zwei FC3-Lesebefehle) das Identitätsregister `0x0000` **und** den Block `0x044C…0x0461` und stuft das Ergebnis ein (`classifyDeyeCapability`). Dabei gilt seit dem Neustart-Vorfall des Piloten:

- **Nur eine belastbare Antwort ist Evidenz.** Ein wohlgeformter Block mit echten Werten entscheidet (auch der bereits *gefahrene* Zustand `1101 = 60` zählt als Fernsteuerung - die Fabrik-Signatur `0xFFFF` ist keine Voraussetzung). **Definitiv „abwesend"** sind nur die eigene Registerlage einer Fernsteuerungs-losen Firmware, die ältere V105.1-Lage und die Modbus-Ausnahmen 0x01/0x02/0x03 (die die *Anfrage* beanstanden). **Transient** (erneuter Versuch nach 60 s, niemals ein Pfadwechsel) sind: Nur-Null-Antworten (der Logger-Stub für „Wechselrichter antwortet gerade nicht"), die Gateway-Ausnahmen 0x0A/0x0B und Transportfehler.
- **Der Pfad wird EINMAL entschieden und dauerhaft gemerkt** (`deye_path:<logger>` im file-Kontext; Hysterese: erst **3 aufeinanderfolgende definitive Gegenbefunde** oder ein Bedienereingriff wechseln ihn - nie ein einzelner Sondentakt). Ein gelandeter Fernsteuerungs-Schreibzyklus verankert den Pfad zusätzlich; der Kern liefert ihn als `device_certified_path` mit der First-Light-Freigabe.
- **Ein freigegebenes Gerät schreibt ToU nur BEWUSST**: auf einen definitiven Befund, per `remote_mode = Aus` oder in einem Kalibriertest. Ein Gerät, dessen Fernsteuerung nachgewiesen ist, wechselt **nie stillschweigend** auf die EEPROM-schreibende Zeitfenster-Steuerung - es hält laut an („Steuerpfad noch unbestätigt" / „wird nicht automatisch aktiviert") und nimmt die Fernsteuerung wieder auf, sobald die Prüfung antwortet.

Der aktive Pfad steht in der Rückmeldung (`control_path`) und auf der `:8484`-Karte - **nie stillschweigend ins Leere schreiben**. Operator-Hebel: `remote_mode = Aus` erzwingt den ToU-Pfad sofort und bewusst.

### Fernsteuerung: der Registerblock (1100–1121)

Quelle: Deyes eigenes *MODBUS RTU* V105.1 + [`ha-solarman` PR #978](https://github.com/davidrapan/ha-solarman/pull/978) samt Wiki. **Am Gerät des Kapitäns bewiesen** (SUN-30K-SG01HP3-EU, Live-Lesetest 2026-07-27, Logger `192.168.254.210:8899`): `1100=0x0000`, `1101=0xFFFF` (der dokumentierte „Watchdog aus"-Standard), `1104=0x0000`, `1105=0x0002`, `1121=0x0000` → **PR-#978-Lage**, der Sollwert liegt also auf **1109**.

| Dez | Hex | Rolle | Bedeutung |
|---|---|---|---|
| 1100 | `0x044C` | `remote_mode` | 0 = aus, 1 = Fernsteuerung 1 |
| 1101 | `0x044D` | `remote_watchdog` | **Totmann in Sekunden**, [10, 18000]; `0xFFFF` = aus. Läuft er ab, verlässt der Wechselrichter die Fernsteuerung selbst |
| 1104 | `0x0450` | `power_control_mode` | 0 = AC-seitig, **1 = batterieseitig**, 2 = netzseitig |
| 1105 | `0x0451` | `battery_strategy` | **2 = Leistung (Standard)**, 5 = Leistung + SoC (opt-in, `remote_battery_strategy = 5`) |
| 1108 | `0x0454` | `battery_soc_belt` | Konstant-SoC-Sollwert (die Grenze im Gerät, **nur bei Strategie 5** - im Standard NICHT geschrieben) |
| 1109 | `0x0455` | `battery_power` | **Leistungssollwert**, [-1200, 1200] in **0,1 % der Nennleistung**, **− = laden / + = entladen** |
| 1121 | `0x0461` | `remote_status` | Status (nur lesen) - unsere Beobachtung, **nie** ein Soll-Ist-Vergleich |

**Umrechnung:** `Register = −round(kW / Nennleistung_kW × 1000)`, geklemmt auf ±1200. Das Minus ist der Vorzeichenwechsel: unser Kontrakt ist `+ = laden`, das Deye-Register `− = laden`. Die **Nennleistung kommt aus dem Katalog** (`inverter.Model.RatedKw`, als `rated_kw` auf `edge/inverter/config` veröffentlicht) - **niemals hart kodiert**; ist sie unbekannt, verweigert der Adapter den Plan. Bei 30 kW ist 1 kW ≙ 33 Einheiten (≈30 W Auflösung).

**Schreibreihenfolge - tragend, der Fail-Safe zuerst, die Aktivierung zuletzt:**

| # | Register | Wert | warum an dieser Stelle |
|---|---|---|---|
| 1 | `1101` Totmann | 60 s (konfigurierbar) | **den Totmann scharf schalten, bevor sich irgendetwas bewegen kann** |
| 2 | `1104` Regelseite | 1 = batterieseitig | AC-/netzseitig würde die **PV drosseln**; batterieseitig lässt die Erzeugung unangetastet und passt zu `battery_setpoint_kw` |
| 3 | `1105` Strategie | **2 = Leistung (Standard)**; 5 nur bei `remote_battery_strategy = 5` | Standard: nur den Sollwert vorgeben, kein SoC-Ziel im Gerät |
| 4 | `1108` SoC-Grenze | **nur bei Strategie 5**: Boden beim Entladen, Decke beim Laden | die Grenze **im Gerät** - im Standard **entfällt dieser Schritt** |
| 5 | `1109` Sollwert | aus dem bereits guard-begrenzten kW | die eigentliche Anweisung |
| 6 | `1100` Fernsteuerung | 1 | **ZULETZT** - der Wechselrichter läuft nie mit halb geschriebenem Plan |

**Kadenz: `dwell_s = 0`, `min_change = 0` überall - `always: true` aber nur dort, wo das Neuschreiben der MECHANISMUS ist.** Das sind RAM-Register, die EEPROM-Disziplin entfällt hier vollständig. In jedem ~10-s-Takt gehen **drei** Ops raus: `1101` (das Neuschreiben IST der Totmann-Tritt), `1109` (die Anweisung selbst) und `1100` (damit ein abgelaufener Totmann sich binnen eines Takts selbst heilt). Die reinen **Konfigurations**-Register `1104`/`1105` (+ der opt-in-Gurt `1108`) werden **alle 300 s** (`reassert_s`) und **sofort dann** neu geschrieben, wenn die Rückmeldung sie als *nicht gehalten* zeigt - der Executor verwirft dazu ihren Write-Cache-Eintrag. Grund ist **nicht** die Lebensdauer (RAM), sondern der **eine Socket des Solarman-Loggers**: 2 Schreibvorgänge weniger pro Takt sind Wire-Zeit, die das Rücklesen und der Lese-Poll zurückbekommen - und eine verzögerte/verdrängte Rücklesung war eine der Ursachen der falschen „nicht übernommen"-Meldungen (siehe unten).

### Fernsteuerung: drei Regelseiten — was `1109` je Modus BEDEUTET

Register `1104` wählt, **worauf** sich der Sollwert auf `1109` bezieht. Es ist
**dieselbe Adresse** mit drei verschiedenen Bedeutungen — und zwei verschiedenen
Vorzeichen-Konventionen. Wer das verwechselt, dreht den Sollwert um.

Quelle: Konzept-Scout `vp-deye-netzseitig-drossel-k2` §1.5. Jede Zeile trägt
ihre **Belegstufe**, denn sie sind verschieden gut belegt:

| Stufe | Bedeutung |
|---|---|
| **bewiesen** | am Gerät des Kapitäns gelesen (Sonde 27.07.2026 / Live-Rücklesungen), dort im Netz-Sollwert-Test gemessen (Herzogau 08.10.2026) oder in Deyes eigenem Protokolldokument |
| **dokumentiert** | PR-#978-Wiki bzw. Deye *MODBUS RTU* V105.1 |
| **Feldbericht** | Akkudoktor #38182 (SUN-12K-SG04LP3-EU, **LV**), openEMS #2541, photovoltaikforum #247695 |
| **Vermutung** | von uns gefolgert, nirgends belegt |

| `1104` | `1109` bedeutet | Vorzeichen | Einheit | Belegstufe |
|---|---|---|---|---|
| **1 batterieseitig** (Betrieb) | Batterie-Leistung | **− laden / + entladen** (unser Kontrakt ist umgekehrt → **negieren**) | 0,1 % Nennleistung | **bewiesen** (der Pilot fährt so) |
| **2 netzseitig** | Leistung **am Netzzähler** (Sollwert statt Nullexport-Ziel) | **− Einspeisung / + Bezug** — wie unser Kontrakt, also **NICHT negieren** | 0,1 % Nennleistung (dieselbe Skala) | **HV-30K Herzogau 08.10.2026 bestätigt: Netzpunkt folgt dem Ziel, 1115 = 1000 drosselt am HV nicht auf 0, Ziel 0 nur bis zum eigenen Anteil** (davor nur Feldbericht LV 12K) |
| **0 AC-seitig** | AC-Ausgangsleistung des Deye (PV + Batterie) | vermutlich + Erzeugung | 0,1 % Nennleistung | **Feldbericht / unklar** (`1109` vs. `1111` offen) |

**⚠ ZWEI Konventionen auf EINER Adresse.** `deyeRemoteSetpointUnits()` negiert
(batterieseitig), `deyeGridSetpointUnits()` **nicht** (netz-/AC-seitig). Auch die
Rückmeldung dekodiert je Rolle: `battery_power` negiert, `grid_power`/`ac_power`
nicht. Wer hier pauschal negiert, kommandiert Bezug statt Einspeisung.

Für den 30-kW-Piloten: `1109 = −1000` ⇒ 30 kW Einspeisung als Ziel · `1109 = 0`
⇒ **Null-Export** · `1109 = +17` ⇒ 0,5 kW Bezug.

**⚠ Ein positiver Netz-Sollwert lädt die Batterie aus dem NETZ** (Vermutung 4 des
Reports). Deshalb kommandiert der Testpfad **nie ein Ziel über 0** — die Klemme
sitzt in `targetFor()`, ist also eine Eigenschaft des Codes und keine Zusage. Der
Produktivpfad kommandiert nie ein Ziel über **+50 W** (die HV-Werksvorgabe der
geräteeigenen Nullexport-Regelung): `guards.ClampGridTarget` im Kern und noch
einmal `parseGridTarget`/`gridTargetUnits` in `deye-grid-target.js` — bei 30 kW
ist eine Register-Einheit 30 W, also höchstens **eine** Einheit.

**⚠ Register `1115` (`0x045B`) — der Schalter, den man kennen muss.** Es ist die
**maximale eigene PV-Leistung** in 0,1 % der Nennleistung und wirkt
**ausschließlich im Netz- und AC-Modus** (batterieseitig ignoriert der
Wechselrichter es). Der Feldbericht ist eindeutig:

> „Register 1115 am besten gleich auf **999** stellen. Sonst drosselt der
> Wechselrichter im Grid und AC control mode gleich die PV Produktion.
> **1000 = 100 % sollte man auch nicht eingeben, da er dann — und auch bei allen
> größeren Werten — auf 0 regelt.**"

Also laut Feldbericht (LV): **1000 und darüber heißt „PV auf 0"**, nicht „keine
Grenze". **Der Pilot steht auf 1000** (Sonde 27.07.). **Am HV-30K Herzogau zog
`1115 = 1000` die Deye-PV im Netzmodus NICHT auf null** (Netz-Sollwert-Test
08.10.2026, These T8: die Deye-PV blieb bei 12,5 kW). Das ist eine Aussage über
**dieses Gerät**, nicht über die Familie — geschrieben wird deshalb weiter
`1115 ← 999` (Captain-Entscheid E5): im Testpfad als eigener, beobachteter
Schritt, im Produktivpfad **vor** dem Umschalten, und niemals ein Wert
außerhalb von 1..999. Die Halte-Prüfung kennt dafür die Skalenfamilie
(`readback-verify.js` `VALUE_RANGE.pv_max_permille = [0, 1200]`), sodass ein
`0xFFFF` des Loggers „keine Antwort" bleibt statt eine Abweichung zu werden.

**⚠ Das PR-#978-Wiki ist für 1110–1120 unzuverlässig** (dort stehen
Blindleistung/Volt-VAR; empirisch ist `1110` das Ziel-SoC der Strategie 5 und
`1115` die PV-Kappe). Jedes Register dieses Blocks wird am Gerät verifiziert,
nie aus dem Wiki abgeschrieben.

**Was der Live-Test geklärt hat** (Netz-Sollwert-Test Herzogau, 08.10.2026
11:00:35–11:02:36, Box `edge-2026.09.6`, SUN-30K-SG01HP3-EU; Thesen aus Report
§1.8, Ablauf in [`CONTROL-BENCH.md`](CONTROL-BENCH.md) → „Netz-Sollwert-Test"):

| These | Befund |
|---|---|
| T1 Umschalten bei **laufender** Fernsteuerung (`1100 = 1`) | **bestätigt** — `1104` von 1 auf 2 ohne `1100`-Zyklus |
| T2 Vorzeichen auf HV | **richtig** — kein Bezug während des ganzen Laufs |
| T3/T5 Skala und Einschwingen | der Netzpunkt folgte dem 2-kW-Schritt: Ziel −28,0 kW, gemessen 28,4 kW binnen ~7 s, Plateau 3/3 |
| T4 Fronius | **unberührt** (31–32 kW über den ganzen Lauf) |
| T6 Rückkehr | Rücknahme nach 120 s, batterieseitig wie zuvor |
| T8 `1115 = 1000` auf HV | zog die Deye-PV **nicht** auf null (sie blieb 12,5 kW) |
| Export-Hülle | nie über 33 kW |

**⚠ Die Grenze, die der Test gezeigt hat:** im Schritt „Ziel 0" blieb die
Einspeisung bei 26–28 kW. Der Deye stellt **nur seinen eigenen Anteil** (eigene
PV plus Speicherladung), **nicht** die Fronius-Einspeisung. Null-Export braucht
deshalb die **Kaskade mit den Fronius-Kappen** — genau so fährt es der
Produktivpfad (unten). Offen bleibt, was `1121` netzseitig anzeigt (T7).

**⚠ Der Moduswechsel braucht einen Neutralschritt.** `1104` wechselt die
BEDEUTUNG eines bereits stehenden Wertes auf `1109`: stünde dort noch der
Batterie-Sollwert, wäre er im selben Augenblick ein Netz-Sollwert. Die Sequenz
ist deshalb immer `1109 ← 0` → `1104 ← neu` → `1109 ← Ziel`, drei Transaktionen
in EINEM Takt (Captain-Entscheid E2). Der Neutralschritt wird bewusst **nicht**
zurückgelesen — derselbe Takt überschreibt ihn.

### Der netzseitige Drossel-Slot (Produktivpfad, seit 08.10.2026)

Bis zum bestandenen Live-Test schrieb der Fahrplan ausschließlich
batterieseitig; netzseitig gab es nur den von Hand armierten Testpfad auf
`:8484`. Der Testpfad ist unverändert. **Daneben** gibt es jetzt einen Eintritt
aus dem Fahrplan — für genau eine Slot-Art:

> **netzseitig nur, wenn der Slot eine Abregelung trägt (`pv_limit_kw`) UND der
> Plan die Batterie nicht entlädt UND der Ladestand im Fenster ist.**

Das ist der Negativpreis-/Null-Export-Slot. Der Deye bekommt das Ziel **0 W am
Netzpunkt**, lädt den Überschuss **zuerst** in den Speicher und drosselt für den
Rest seine **eigene** PV — den Anteil, den die Fronius-Kappen nicht erreichen
und der vorher zwangsläufig ins Netz ging. Die **30-kW-Einspeisegrenze** halten
weiter die Fronius; der Einspeisewächter bleibt Fronius-only (E3).

| Wer | Was |
|---|---|
| **Kern** `guards/gridtarget.go` (rein) + `agent/gridtarget.go` | Eintrittsregel, Aufsicht, jede Rücknahme mit Grund; veröffentlicht die **Absicht** `battery_mode: "grid_target"` + `grid_target_kw` auf `edge/setpoint` |
| **Layer 1** `deye-grid-target.js` (im Flow wörtlich eingebettet) | die **Freigabe des genauen Modells** (`GRID_TARGET_RELEASES`, mit Prüfnachweis) und die Registerfolge; meldet den Hebel als `grid_target` in `native_capabilities.intents` |
| **Beleg** | die Rückmeldung: Rolle `power_control_mode` **liest 2**, Rolle `grid_power` hält das Ziel — kein eigenes Wort |

**Registerfolge je Takt** (alles RAM, FC16, eine Transaktion je Register):

| # | Schreiben | Warum an dieser Stelle |
|---|---|---|
| 1 | `1101 ← 60` | Totmann zuerst — jeden Takt neu getreten |
| 2 | `1109 ← 0` | **Neutralschritt** (E2), solange der Kern die Übernahme nicht belegt sieht (`grid_target_neutralize`): in der alten, batterieseitigen Bedeutung ist 0 neutral — ein stehender Entlade-Sollwert würde sonst für einen Moment als **Bezugs-Ziel** gelesen |
| 3 | `1115 ← 999` | **vor** dem Umschalten (E5) |
| 4 | `1104 ← 2` | das eigentliche Umschalten |
| 5 | `1109 ← Ziel` | nicht negiert; Ziel 0, nie über +50 W |
| 6 | `1100 ← 1` | zuletzt |

`1104` und `1115` sind Konfiguration (`reassert_s` 300, sofort bei Änderung oder
Abweichung); der Herzschlag danach ist `1101`/`1109`/`1100` — so viele
Schreibvorgänge wie der gewöhnliche Plan. Die **Rückkehr** ist der gewöhnliche
Fernsteuer-Plan: das Netz-Ziel 0 ist batterieseitig wieder neutral, `1104 ← 1`
kann also keinen alten Wert falsch lesen. Verstummt die Box, verlässt der Deye
die Fernsteuerung nach 60 s von selbst (derselbe Ausfallzustand wie immer).

**Im Slot führt der Deye die Batterie** (Captain-Entscheid E4) — und hält laut
Feldbericht im Fernsteuermodus seine eigenen SoC-Grenzen **nicht** ein. Die
Aufsicht des Kerns nimmt deshalb zurück (gerastet bis zum Slot-Ende, im Zustand
als `grid_target_withheld` mit Grund und Satz):

| Grund | Wann |
|---|---|
| `reserve_boden` | Ladestand ≤ Reserve-Untergrenze + 3 Prozentpunkte |
| `messung_nicht_frisch` | Netzpunkt/Ladestand nicht frisch |
| `keine_rueckmeldung` | Rücklesen verloren oder hält nicht |
| `nachweis_fehlt` | die Netzseite wird binnen 60 s nicht belegt |
| `netz_folgt_nicht` | der Netzpunkt bleibt länger als 60 s mehr als 0,5 kW vom Ziel — **soweit der Deye es beantworten könnte** (siehe unten) |
| `slot_ende`, `fremder_halter`, `nicht_freigegeben`, `abgeschaltet` | das gewöhnliche Ende, Pause/Halter, Not-Aus/Zertifikat, der Schalter `VP_NATIVE_SELF_REGULATION_ENABLED` |
| `gemeinsame_steuerung` | die Box hält ein Anteile-Dokument (mehrere Boxen an einem Netzanschluss): der Modus wird gar nicht erst betreten |

**Nach oben gibt es bewusst keine Rücknahme.** Laden bis 100 % ist im Slot
akzeptiert (E4, `guards.GridTargetChargeCeilingPct`): ein voller Speicher ist
genau der Zustand, in dem der Modus seine Arbeit tut (der Deye drosselt seine
PV), und eine Rücknahme gäbe die Deye-PV wieder frei — bei negativem Preis.

**„Netz folgt nicht" kennt die Grenze aus dem Live-Test.** Einspeisung, die von
den Fronius stammt, während der Deye selbst nichts mehr einspeist (eigene PV
minus Speicherladung ≤ 0,5 kW), ist **keine** Rücknahme — sie gäbe nur seine PV
obendrauf frei. Der Zustand sagt dann `eigener_anteil_ausgeschoepft`, und die
Fronius-Kappen ziehen über die Kaskade nach. Ist der eigene Anteil nicht
bekannt, zählt die Einspeisung als die des Deye.

**Fronius zuerst, der Deye regelt den Rest** (E6): der belegte Slot ist der
**Innenkreis** der Einspeise-Kaskade (`guards/exportcascade.go`, K6). Der
Null-Einspeise-Wächter der Fronius lässt dem Speicher den Vortritt, zielt nie
unter das Ziel des Deye und kann sich deshalb nicht mit ihm herunterschaukeln
(keine Doppeldrosselung); der Batterie-Term der Abregelung ist dabei die
**Messung**, nicht ein Sollwert, dem das Gerät netzseitig nicht folgt. Trim,
Lastfolge und Überschuss-Aufnahme sind im Slot freigegeben — es gibt keinen
Batterie-Sollwert, auf dem sie arbeiten könnten.

**Sichtbar:** `execution.mode: grid_target` im Herzschlag (nur belegt), und der
Deye als Einheit in `curtailment.per_unit` (`source_id: inverter`, `mode:
grid_target`, `target_kw`, `match` = der Netzpunkt liegt im Band um das Ziel).
Vertrag und Vektoren: [`plan-execution-ownership.md`](../../docs/contracts/v2/plan-execution-ownership.md#netzseitiger-drossel-slot-08102026),
[`grid-target-vectors.json`](../../docs/contracts/v2/grid-target-vectors.json).

**Ein weiteres Modell freigeben** heißt: Netz-Sollwert-Test an genau diesem
Modell fahren, dann **einen** Eintrag in `GRID_TARGET_RELEASES` mit dem
Prüfnachweis ergänzen. Ohne Eintrag plant Layer 1 den batterieseitigen Sollwert
und meldet den Hebel nicht — der Kern fragt dann gar nicht erst.

### Die Rückmeldung: was ein Register-Ist-Wert BEDEUTET (Live-Vorfall 2026-07-30)

Der Pilot meldete im ~10-s-Takt „Der Wechselrichter übernimmt den Sollwert nicht" (Register `remote_watchdog`, `power_control_mode`, `battery_strategy`, `remote_mode`) und war Sekunden später wieder „bestätigt" - **während die Batterie den Sollwert nachweislich fuhr**. Read-only-Protokoll der Anlage (`GET :8484/api/state`, 09:34:36Z-09:36:26Z, Sollwert 0 kW):

| Zeit (UTC) | `all_match` | Ist-Werte |
|---|---|---|
| 09:34:36 | false | `remote_mode` = **65535** |
| 09:34:46 | true | alles korrekt |
| 09:35:06 | false | `remote_watchdog` = **51** |
| 09:35:16 | true | alles korrekt |
| 09:35:48 | false | **fremde Nutzlast**: `pv_limit_*` + „Abregelung … nicht freigegeben" |
| 09:36:16 | false | `power_control_mode` / `battery_strategy` / `remote_mode` = **65535** |
| 09:36:26 | true | alles korrekt |

Drei Mechanismen, kein einziger davon eine verweigerte Übernahme:

1. **`0xFFFF` ist kein Wert, sondern ein Füller.** Für `1100` (0..3), `1104` (0..2) und `1105` (0..5) ist 65535 laut Protokoll **unmöglich** - der Logger/Gateway liefert ihn für ein Register, das er nicht holen konnte (dieselbe Klasse wie die SoC-0/100-Spitzen). Die Halte-Prüfung stuft einen Wert **außerhalb des dokumentierten Bereichs** deshalb als *keine Antwort* ein (`readback-verify.js VALUE_RANGE`), nie als Ist-Wert. **`1101` hat bewusst keinen Bereich**: dort ist `0xFFFF` der dokumentierte „Totmann aus"-Wert und bleibt eine echte Abweichung.
2. **`1101` zählt wirklich herunter.** 51 s von 60 s scharfgestellt heißt: der Totmann **arbeitet**. Ein dynamisches Register wird nach seiner eigenen Regel geprüft (`1 … scharfgestellt` = gehalten, mit Hinweis „läuft ab (51 s von 60 s)"); nur `0` (abgelaufen) und `0xFFFF` (aus) sind Abweichungen. Nebenbefund: eine 51 bedeutet, dass diese Rücklesung ~9 s nach ihrem Schreibvorgang beantwortet wurde - **Socket-Konkurrenz, sichtbar gemacht**.
3. **Eine PV-Abregelungs-Rückmeldung darf die Batterie-Karte nicht überschreiben.** Auf `edge/control/readback` fahren ZWEI Nutzlast-Familien; `vp-control-readback.shape()` ließ das Unterscheidungsmerkmal `curtail: true` fallen, sodass der Kern die Abregelungs-Nutzlast nicht zuordnen konnte - sie landete in `state.control`. Behoben: die Abregelungs-Familie wird unverändert durchgereicht (mit Identitätsprüfung).

**Und die Anzeige entprellt.** Ein Zyklus ist eine BEOBACHTUNG; ob daraus eine Warnung wird, entscheidet der Kern (`agent.applyControlConfirm`): `held` → bestätigt, **3 aufeinanderfolgende** Abweichungen → `not_held` (die Warnung, mit Ursache), **6 aufeinanderfolgende** Zyklen ohne Antwort → `no_answer` („keine Bestätigung" - ausdrücklich NICHT „nicht übernommen"; der Sollwert bleibt aktiv). Ein unbestätigter Zyklus hält den letzten bekannten Stand und kann weder Alarm auslösen noch löschen. Ein Register ohne Antwort meldet `actual_raw: null` - **nie eine erfundene 0**, die sonst in die Karte, den Modbus-Datenspiegel und die First-Light-Beweiskette gelaufen wäre.

**Rückgabe.** Ausdrücklich: `1100 ← 0` (sofort). Implizit: **einfach aufhören zu schreiben** - der Totmann läuft ab und der Wechselrichter kehrt von selbst zurück, *ohne dass irgendetwas verstellt ist*. Das ist der Fail-Safe letzter Instanz und der Grund, warum der ToU-Snapshot/Restore **für diesen Pfad** überflüssig ist. Ein noch vorhandener ALTER ToU-Snapshot wird trotzdem zurückgeschrieben - nach dem Abschalten der Fernsteuerung.

> ### ⚠ Die SoC-Klammer ist hier sicherheitskritisch
> Ein Feldbericht (openEMS #2541) sagt: *„die im Deye konfigurierten Batterie-Grenzwerte greifen im Remote Mode offenbar nicht."* Das ist **einmal berichtet**, wird aber als harte Anforderung behandelt: **`guards.Clamp` besitzt das SoC-Band absolut** - es klemmt ein **Laden bei SoC ≥ SoC-Max auf 0** und ein **Entladen bei SoC ≤ SoC-Min auf 0**, in jedem Takt neu ausgewertet; der Adapter schreibt den bereits begrenzten Wert unverändert und weitet ihn nie.
>
> **Standard = Strategie 2 (nur Leistung), kein 1108.** Der on-device SoC-Gurt (Strategie 5 + Register 1108) ist **opt-in** (`remote_battery_strategy = 5`). Grund (Live-Gerät SUN-30K-SG01HP3-EU, 2026-07-27): mit `1108 = 5 %` und voller Batterie fuhr der Wechselrichter **auf die 5 % als ZIEL zu** und lieferte **~-8,0 kW bei befohlenen -1,0 kW** - jedes Register korrekt zurückgelesen (33 Einheiten = 1 kW von 30 kW), der Wechselrichter las 1108 als Ziel, nicht als Grenze, und unser Leistungswert war nicht die bindende Rate. Deshalb bekommt der Wechselrichter im Standard **nur** den Leistungssollwert; `guards.Clamp` bleibt die einzige SoC-Autorität. Strategie 5 bleibt zum bewussten Nachtesten verfügbar.

**Nicht auf diesem Pfad: PV-Begrenzung/Curtailment.** Die Einspeisekappe des Deye ist ein **Installateur-Register im EEPROM** (`0x00E7`); sie zu schreiben würde genau die Eigenschaft brechen, die diesen Pfad sicher macht. Ein Curtailment-Befehl wird deshalb ehrlich als nicht unterstützt gemeldet (`pvLimitSupported: false`), nie still verworfen und nie still geschrieben.

### Zeitfenster (ToU): der Rückfall

Ohne die Fernsteuerungs-Firmware bleibt die indirekte Steuerung über *Work Mode* + ein *Time-of-Use-Programm* (Ziel-SoC + Watt + Netzlade-Auswahl) plus **Lade-/Entlade-STROM-Grenzen (Ampere!)**. Sie ist modellabhängig, verändert Installateur-Einstellungen und ein falscher Schreibbefehl kann die Batterie **beschädigen** - deshalb Snapshot-and-Restore und Prüfstand pro Modell.

**Steuerregister - jetzt QUELLENBASIERT aus ha-solarman (nicht mehr trianguliert), aber weiterhin pro Modell/Firmware am Prüfstand zu bestätigen.**

Quelle: [`davidrapan/ha-solarman`](https://github.com/davidrapan/ha-solarman) (MIT), `custom_components/solarman/inverter_definitions/` - `deye_p3.yaml` (SG04LP3 LV **und** SG01HP3 HV → unsere `hybrid_3p`; dort *"Tested with 25K-SG01HP3 12K-SG04LP3"*) und `deye_hybrid.yaml` (SG0\*LP1 → `hybrid_1p`).
ha-solarman steuert **denselben Solarman-V5-WiFi-Logger** wie wir (FC6/FC16-Modbus im V5-Frame) - beweist also, dass der Logger Steuerschreibvorgänge durchreicht, und liefert die verlässlichen Adressen. Register-**Adressen/Skalen/Enums sind Fakten** und mit Quellenangabe übernommen; kein ha-solarman-**Code** wurde kopiert.

> **Korrektur (data/learnings.md 2026-07-08):** Der frühere `0x0F00`-Ansatz war FALSCH - ein Lese-Dump des SG04LP3 des Kapitäns zeigte, dass `0x0F00…` **Live-Telemetrie** hält, nicht die ToU/Work-Mode-Config. Die echten Hebel liegen im Holding-Register-Block `0x008D…0x00B1` (3p) bzw. `0x00F3…0x0117` (1p), **außerhalb** des Telemetriefensters (`0x024C…`/`0x0F00…`).

ToU-Programme sind 6 zusammenhängende Slots; VoltPilot steuert über **genau EINEN Live-Slot (Programm 1)**. Adressen je Familie (`inverter-control-routing.js` `DEYE_CONTROL_REG`):

| Zweck | Rolle | `hybrid_3p` (deye_p3) | `hybrid_1p` (deye_hybrid) | Hinweis |
|---|---|---|---|---|
| Energy Pattern | - | `0x008D` | `0x00F3` | Battery First(0) / Load First(1) |
| Work Mode | `work_mode` | `0x008E` | `0x00F4` | Export First(0) / Zero Export To Load(1) / …To CT(2) |
| Time-of-Use aktivieren + Wochentagsmaske | `tou_enable` | `0x0092` | `0x00F8` | Bit0 = Enabled; `0x00FF` = „Week" (alle Tage) |
| Programm 1..6 Startzeit (HHMM) | - | `0x0094…0x0099` | `0x00FA…0x00FF` | pro Slot |
| Programm 1..6 Leistung (W) | `battery_power` | `0x009A…0x009F` | `0x0100…0x0105` | Skala `[1,10]` (LV=1 W / HV=10 Dekawatt) via `power_scale` |
| Programm 1..6 Ziel-SoC (%) | `battery_target_soc` | `0x00A6…0x00AB` | `0x010C…0x0111` | Richtung über Ziel-SoC (laden→hoch / entladen→Boden) |
| Programm 1..6 Charging | `grid_charge_enable` | `0x00AC…0x00B1` | `0x0112…0x0117` | Enum: Disabled(0)/Grid(1)/Generator(2)/Both(3) - **EEG-gated** |
| Max. Ladestrom (A) | - | `0x006C` | `0x00D2` | **Strom, nicht Leistung** |
| Max. Entladestrom (A) | - | `0x006D` | `0x00D3` | **Strom, nicht Leistung** |
| Netz-Einspeisegrenze (W) | `pv_limit` | `0x00E7` „Grid Max Export power" (Skala 10) | `0x00F5` „Max Sell Power" (Skala 1) | Curtailment-Kappe; absent = keine Grenze |

> **String/Micro** (ohne Batterie) haben kein ToU: dort bleibt die **Wirkleistungsbegrenzung `0x0028`** ([Abschnitt 4](#4-wirkleistungsbegrenzung-stringmicro)) der einzige Steuerhebel - der Deye-Adapter plant für diese Familien NUR `pv_limit` an `0x0028`. Auf **Hybriden** war `0x0028` bislang FALSCH verdrahtet und wurde entfernt.
> **Vorzeichen/Skalen bleiben VERIFY-on-device** (`invert_control_sign`, `power_scale`), genau wie beim Lesen.

**Schreibweg = Standard-Modbus im V5-Frame.** ha-solarman schreibt mit `WRITE_SINGLE_REGISTER` (FC6) / `WRITE_MULTIPLE_REGISTERS` (FC16) - byte-identisch zu unseren `deye/solarman-v5.js`-Buildern (`writeSingleRegisterRequest`/`writeMultipleRegistersRequest`, unit-getestet). Kein Frame-Fix nötig.

Der Solarman-V5-Executor schreibt über die konfigurierte FC16-/FC6-Folge und liest per FC3 zurück. `deye-control.e2e.test.js` prüft Reihenfolge, Rücklesen, Write-on-Change und Release am Stub. Reguläre Schreibaufträge benötigen `control_enabled` und entweder die passende Familien- oder Gerätefreigabe (`device_certified`). Die Familien-Allowlist enthält weiterhin nur `sunspec`; einzelne Deye-Geräte können über First-Light freigegeben sein. [Prüfstand](CONTROL-BENCH.md).

### Tagesbudget der Planwechsel (vp-wr-deye-tou-schreibbudget)

Jeder Registerwechsel des ToU-Pfads ist ein EEPROM-Schreibvorgang. Der Schreibabstand
(`dwell_s = 900`) allein erlaubt 96 Wechsel je Register und Tag; das Budget eines
Dauerspeicher-Hebels ist **20 Planwechsel je Tag** (Konzept §6.6, F12; Profil `deye_tou`,
vom Core als `persistent_write_budget` auf `edge/setpoint` mitgegeben, nie über 20).

- **Einheit:** ein Executor-Takt, der mindestens ein Register des ToU-Plans schreibt. Die
  Rückgabe (Release) zählt mit, eine Kalibrierung ebenfalls. Gezählt wird je Logger und
  Kalendertag der Anlage (Europe/Berlin, nie die Zone der Box; `plantDay`) im dauerhaften
  Flow-Kontext `deye_tou_budget:<host:port>`.
- **Regel:** ein Planwechsel braucht Platz für sich **und** für den Rückweg. Der letzte
  Platz des Tages gehört also der Rückgabe: 19 Planwechsel, der 20. gewünschte wird
  **zurückgehalten** (nichts geschrieben, Readback `blocked` mit Grund und `tou_budget`),
  im nächsten Takt gibt der Plan-Knoten das Gerät **einmal** zurück – der Snapshot der
  Installateurs-Werte bzw. ToU aus: der Eigenmodus des Geräts ist der Rückfall. Danach
  bis Mitternacht keine weiteren Planwechsel; der Grund steht am Knoten, im Log und im
  Readback („Tagesbudget der Zeitfenster-Steuerung erreicht …“).
- Not-Aus/verstummter Core und eine Kalibrierung behalten ihre eigenen Wege.
- Eine Quelle, zwei Laufzeiten: [`deye-tou-budget.js`](deye-tou-budget.js) ist in Executor
  und Plan-Knoten wörtlich eingebettet; `deye-control.e2e.test.js` fährt einen ganzen Tag.

### Korrigierter ENTLADE-Schreibplan (report `vp-deye-tou-dir-q5` §8, `bench_pending`)

**Strategie A (Ziel-SoC-Boden + Leistungskappe + Netzladen aus) ist RICHTIG fürs LADEN, aber grundlegend UNVOLLSTÄNDIG fürs ENTLADEN.** Der ToU-Ziel-SoC ist ein Entlade-**Boden** (eine Erlaubnis), **kein Entladebefehl**, und in *Export/Selling First* lädt der Deye einen PV-Überschuss **erst in die Batterie**, bevor er einspeist - ein „Entlade auf den Boden"-Programm *erlaubt* eine Entladung, *erzwingt* sie aber nie, während der Wechselrichter stattdessen lädt (das Live-Symptom: befohlen −0,3 kW, Batterie lud +12 kW). `invert_control_sign` ist dabei ein **Ablenkungsmanöver** (§5): die Richtung wird über den Ziel-SoC kodiert, nicht über einen Vorzeichenwert; umgedreht schreibt „Entladen" ein „Laden auf 100 %", was bei voller Batterie ein stiller No-Op ist und einen Fix *vortäuschen* kann.

`deyeControl` synthetisiert deshalb eine echte Entladung mit den fehlenden Hebeln, in dieser Reihenfolge (Aktivierung STRIKT ZULETZT):

| # | Register (hybrid_3p) | Wert (Entladen) | neu? |
|---|---|---|---|
| 1 | Energy Pattern `0x008D` | **Load First (1)** - PV nicht erst in die Batterie | **NEU** |
| 2 | Work Mode `0x008E` | Export First (0) | vorhanden |
| 3 | Solar Sell `0x0091` | **AN (1)** - Export-Pfad freigeben | **NEU** |
| 4 | Programm-1-Startzeit `0x0094` | 00:00 (Basisfenster, report §6) | vorhanden |
| 5 | Programm-1-Charging `0x00AC` | Disabled (EEG-gated) | vorhanden |
| 6 | Programm-1-Ziel-SoC `0x00A6` | Boden (`soc_min`) - die Erlaubnis | vorhanden |
| 7 | **Max Sell Power `0x008F`** | **X** (der sanfte Erzwingungs-Hebel „6b") | **NEU** |
| 8 | Programm-1-Leistung `0x009A` | X (N1-skaliert) | vorhanden |
| 9 | ToU aktivieren `0x0092` | `0x00FF` - **ZULETZT** | vorhanden |

**Der schwerere „6a"-Hebel (Max-Ladestrom `0x006C` ≈ 2 A klemmen) ist BEWUSST NICHT verdrahtet** (Owner-Entscheidung); der Code ist so strukturiert, dass 6a später als Fallback ergänzt werden kann, falls der Prüfstand zeigt, dass diese Firmware 6b nicht befolgt. **LADEN** behält Strategie A plus Energy Pattern → **Battery First (0)** und stellt `Max Sell Power` aus dem Snapshot auf den Vor-Steuerungswert zurück.

**Snapshot-and-Restore im ToU-Pfad (ohne eigenen Revert-Timer).** Alles, was wir ändern, bleibt im EEPROM, bis wir es zurücksetzen. Der Executor liest daher **vor dem ersten Schreibbefehl** die Installateur-Werte der Register per FC3 aus (`snapshotPlan`) und speichert sie **dauerhaft** (Node-RED `contextStorage` `file`, überlebt Neustart/Re-Seed); `controlRelease` schreibt sie auf JEDER Rückgabe zurück (TTL/Abbruch/Not-Aus/Verbindungsverlust laufen im Plan-Knoten in denselben `controlRelease`; Absturz-Wiederherstellung beim Start ist ein eigener Knoten). ToU-Aktivierung wird ZULETZT zurückgesetzt; ohne Snapshot bleibt der Release wie bisher (nur `tou_enable = 0`).

**N1 (Skala) - der behobene 10×-Livefehler.** `progPower` UND `maxSellPower` nutzen `power_scale` ([1,10]; HV=10 Dekawatt). Bisher fiel eine unbestätigte Skala **still auf 1 zurück** - ein HV-SG01HP3 wurde damit **10-fach zu groß** geschrieben: aus 0,3 kW wurden 3000 W, und die mit angehobene Verkaufs-Kappe ließ die Anlage 14,6 kW ins Netz entladen. Auflösung jetzt: (1) explizites `power_scale` 1/10, sonst (2) die **aus dem Gerät erkannte** LV/HV-Klasse aus Register `0x0000` (dieselbe Auto-Erkennung wie der Lesepfad, aus der Fähigkeitsprüfung), sonst (3) **Verweigerung**: der GESAMTE ToU-Plan wird zurückgehalten (`powerScaleSuppressed`), denn ihn ohne die Leistungsregister zu schreiben wäre genauso gefährlich - ToU + Export First + Solar Sell wären dann gegen die *installateurseitige* Verkaufs-Kappe scharf. Der Executor warnt mit der konkreten Abhilfe. **Der Fernsteuerungspfad kennt `power_scale` gar nicht** - er rechnet aus der Nennleistung. **N2 (Slot-Zeit):** der Executor liest alle 6 Programm-Startzeiten und **warnt** (+ `active_slot_conflict`), wenn ein späteres Programm (2-6) „jetzt" aktiv ist und Programm 1 verdrängt - **wir schreiben Programme 2-6 NIE um**. „Jetzt" ist die Uhrzeit der Anlage (Europe/Berlin, `plantMinute`), denn der Wechselrichter startet seine Programme nach seiner eigenen Uhr in Ortszeit; die Zone der Box (UTC) läge eine Stunde daneben, im Sommer zwei. Einmalige Inbetriebnahme (report §8.9): Programme 2-6 so setzen, dass Programm 1 der aktive Slot ist (oder das Raster auf Programm 1 = ganztags kollabieren).

**Feinregelungs-/Fallback-Register** (alle `bench_pending`, `hybrid_1p` analog): die Strom-Grenzen `0x006C`/`0x006D` (6a-Fallback) bleiben in `DEYE_CONTROL_REG` dokumentiert.

> **Prüfstand:** die Entladung ist bei 100 % SoC praktisch unbeobachtbar - die Batterie zuerst auf ≈40-70 % entladen. Vollständige Prüfstand-Prozedur: [`CONTROL-BENCH.md`](CONTROL-BENCH.md).

---

## Einspeisegrenze aus der Ferne anheben (Register `0x00E7`)

Der **einzige** Fernschreibpfad auf ein Installateur-Register: `0x00E7`
„Grid Max Export power" (dez. 231, Holding-Register, Skala ×10 → W) - die
Einspeisegrenze, die der Wechselrichter selbst hält und die sonst nur im
Installateur-Menü **vor Ort** erreichbar ist.

**Wofür.** In Herzogau hielt der Deye 33,0 kW (`raw 3300`), während im Portal
70 kW hinterlegt waren; das Anheben kostete einen Vor-Ort-Termin. Damit geht es
per `curl` - und **nur diese eine Zahl**.

**Was es ausdrücklich NICHT ist.** Kein allgemeines Register-Schreib-API: die
Adresse, die Skala und die Obergrenze stehen fest im Code (Politik-Schicht
`edge-app/core/internal/installerwrite`, Draht-Plan
`nodered/inverter-control-routing.js installerWriteRoute`, und der Flow-Knoten
prüft beides noch einmal selbst). Ein weiteres Register wäre eine Code-Änderung
mit eigenem Review, nie ein Parameter.

### Es gibt nichts einzuschalten

Der Pfad ist auf **jeder** Box verfügbar - kein Env-Schalter, keine
Freischaltung, kein `404`-Zustand (Captain-Korrektur 20.08.2026). Das frühere
`VP_INSTALLER_WRITE_ENABLED` gehörte zur Canary-Phase und ist ersatzlos
entfallen; was den Pfad trägt, sind die Tore unten (Register-Allowlist,
Wertgrenze, Zwei-Schritt-Bestätigung, `expected_before`, genau **ein** Versuch)
plus das **Betreiber-Kennwort** am Schreib-Aufruf. Der einzige plattformweite
Hebel ist der **Cloud-Not-Aus** `VOLTPILOT_REGISTER_WRITE_ENABLED` am api - auf
`false` refüsieren die beiden schreibenden Portal-Schritte mit `503` und
deutschem Grund (der Verlauf bleibt lesbar).

### Ablauf: erst Probelauf, dann Bestätigung

Beide Aufrufe gehen an den Wartungszugang `:8484`. Der **Schreib**-Aufruf liegt
hinter demselben Betreiber-Kennwort wie die Kalibrierung
(`VP_CALIBRATION_ADMIN_SECRET` → Kopfzeile `X-VP-Calibration-Token`; ohne
gesetztes Kennwort entfällt die Kopfzeile).

**1. Probelauf** (Standard - liest nur, schreibt NICHTS):

```bash
curl -sS http://<geraet>:8484/api/installer-write \
  -H 'Content-Type: application/json' \
  -H 'X-VP-Calibration-Token: <betreiber-kennwort>' \
  -d '{"register":"0x00E7","value":7000}'
```

```json
{
  "plan": { "register": "0x00e7", "addr": 231, "value": 7000, "kw": 70, "apply": false },
  "before": 3300, "before_kw": 33,
  "result": "dry_run",
  "message": "Probelauf - es wurde NICHTS geschrieben. Ist-Wert: 3300 (33,0 kW). Geschrieben würde: 7000 (70,0 kW). Zum wirklichen Schreiben die Anfrage mit \"mode\": \"apply\" und \"confirm\": \"0X00E7=7000\" wiederholen."
}
```

**2. Wirklich schreiben** - braucht `mode` **und** die wörtliche Bestätigung
(sie nennt Register **und** Wert, damit eine ältere Bestätigung nie einen
anderen Wert autorisiert):

```bash
curl -sS http://<geraet>:8484/api/installer-write \
  -H 'Content-Type: application/json' \
  -H 'X-VP-Calibration-Token: <betreiber-kennwort>' \
  -d '{"register":"0x00E7","value":7000,"mode":"apply","confirm":"0x00E7=7000"}'
```

```json
{ "before": 3300, "after": 7000, "after_kw": 70, "accepted": true,
  "result": "applied",
  "message": "Der Wechselrichter hat 70,0 kW übernommen (Register 0x00e7 = 7000)." }
```

Optional lässt sich der Ist-Wert als **Vorbedingung** mitgeben
(`"expected_before": 3300`): stimmt er beim Lesen nicht mehr, wird **nichts**
geschrieben (`"result": "precondition"`). Nützlich, wenn zwischen Ablesen und
Bestätigen Zeit vergangen ist.

**3. Protokoll ansehen** (unauthentifiziert, nur lesend):

```bash
curl -sS http://<geraet>:8484/api/installer-write | jq
```

Es zeigt das eine freigegebene Register, ob **diese** Anlage
qualifiziert - und die Schreib-Historie (Zeitpunkt, vorher, angefordert,
nachher, Quelle), **neueste zuerst**. Sie liegt in
`<datenverzeichnis>/installer-write.json` und **überlebt einen Neustart**.

### Grenzen und Regeln

| Regel | Wert / Verhalten |
|---|---|
| Register | ausschließlich `0x00E7`; jede andere Adresse → `400` |
| Wert | `0 < value ≤ 7000` (= 70,0 kW); `0` wird abgelehnt (das hieße „gar keine Einspeisung") |
| Familie | nur `hybrid_3p`. **`hybrid_1p` ist bewusst gesperrt**: dort IST die Einspeisegrenze „Max Sell Power" (`0x00F5`) - das Register, das unser eigener Entlade-Hebel schreibt |
| Transport | nur über den Solarman-Logger gelesene Geräte |
| Versuche | **genau EIN** Schreibversuch je Bestätigung. Kein Retry, kein Auffrischen - `0x00E7` liegt im **EEPROM**, jeder Schreibvorgang kostet einen Schreibzyklus |
| Funktionscode | **FC16** (write-multiple) - viele Deye-Firmwares nehmen einen FC6-Rahmen an und übernehmen ihn nie; `control_write_fc: 6` in der Verbindung schaltet zurück |
| Socket | derselbe Poll-/Steuerungs-Socket (Ein-Socket-Gesetz). Ist der Logger gerade belegt, wird **verschoben, nicht gedrängelt** → `"error_code": "busy"`, nichts geschrieben |
| Rücklesung | ~2 s nach dem Schreiben; `accepted` ist **nur** wahr, wenn das Register den angeforderten Wert zurückliest |

**Wenn die Antwort ausbleibt** (`"result": "failed"`, `error_code`
`write_unconfirmed` oder `timeout`): der Schreibbefehl kann angekommen sein und
nur seine Antwort verloren haben. Es wird **nicht** automatisch wiederholt -
einen Probelauf fahren, den Ist-Wert ansehen und dann entscheiden. Der Versuch
steht so oder so im Protokoll.

**Wirkung im Betrieb.** Eine bestätigte Rücklesung frischt sofort die auf
`:8484` und im Portal gemeldete „Einspeisegrenze des Geräts" auf (dasselbe Feld,
das sonst der tägliche Lesevorgang füllt) - man muss nicht bis zum nächsten Tag
warten.

---

## Siehe auch

- [`CUSTOM-INVERTER.md`](CUSTOM-INVERTER.md) - der lokale Bus-Kontrakt (Messwert-Payload, Einheiten/Vorzeichen, QoS/Kadenz).
- [`deye/solarman-v5.js`](deye/solarman-v5.js) + [`deye/solarman-v5.test.js`](deye/solarman-v5.test.js) - der getestete Solarman-V5-Rahmen + Modbus-Codec (empfohlener Transport).
- [`deye/solarman-probe.js`](deye/solarman-probe.js) - das eigenständige Hardware-Testskript (Operator, auf der Edge-VM).
- [`deye/deye-decode.js`](deye/deye-decode.js) + [`deye/deye-decode.test.js`](deye/deye-decode.test.js) - getestete Registerkarten, Parser und Decode (beide Methoden).
- [`MODBUS-SPIEGEL.md`](../MODBUS-SPIEGEL.md) - der Nur-Lese-Datenspiegel auf `:502` (ein GANZ anderer Pfad: er schreibt strukturell nie).
- [`edge-app/README.md`](../README.md) - Edge-App-Überblick, vp-palette, "Einen neuen Kunden verdrahten".
- <https://github.com/StephanJoubert/home_assistant_solarman>, <https://github.com/jmccrohan/pysolarmanv5> - die Solarman-V5-Referenzen.
- <https://github.com/s10l/deye-logger-at-cmd> - die `deye`-CLI (Fallback-Transport).

## Wechselrichter-Automatik (Selbstregel-Modus)

In einem Slot, den die Wolke als „Verbrauch decken lohnt sich" markiert
(`cover_load_from_battery` / `unplanned_load_discharge`), darf die Box aufhören,
alle 10 Sekunden einen Sollwert zu schreiben, und die Regelung dem Gerät selbst
überlassen. Vertrag + Aufsicht: `docs/contracts/v2/plan-execution-ownership.md`
und `edge-app/core/internal/guards/nativemode.go`; Prüfstand-Tor:
[`UNPLANNED-LOAD-BENCH.md`](UNPLANNED-LOAD-BENCH.md).

**Der Schreibplan ist der RELEASE-Plan dieses Tiers plus ein
Zustands-Rücklesen als BELEG — einmal geschrieben, danach nur noch gelesen.**

| | |
|---|---|
| **hinein** (nur Remote-Firmware) | `1100 <- 0` — die Fernsteuerung abschalten IST die Übergabe: der Wechselrichter fährt danach seine EIGENE Konfiguration (Work Mode + Time-of-Use), also genau seine Eigenverbrauchs-Schleife. Es wird KEINE Installateurs-Einstellung angefasst, es gibt also nichts zurückzuspielen. |
| **heraus** | der gewöhnliche Remote-Schreibplan (`1101` Totmann zuerst, `1104`, `1105`, `1109`, `1100 <- 1` zuletzt). |
| **Nachweis** | `1100 == 0`. `1121` bleibt eine BEOBACHTUNG (nie Teil des Vergleichs). EEG-Beleg: die Program-1-Charging-Enum (`0x00AC` auf `hybrid_3p`) muss `Disabled` lesen. |
| **Totmann** | der geräteeigene (1101) — aufhören zu schreiben IST hier der Failsafe. |

**⚠ Der ToU-Pfad (ohne Fernsteuer-Firmware) ist bewusst NICHT unterstützt**
(Captain-Entscheid 26.08.2026): dort ist jeder Moduswechsel ein
EEPROM-Schreibvorgang mit ~20 s Richtungs-Latenz und Snapshot/Restore-Pflicht —
„nativ" kostete dort Schreibzyklen und brächte weder Latenz- noch
Socket-Gewinn. Diese Geräte behalten die 10-Sekunden-Nachführung.

**Freigegeben seit dem 26.08.2026 – für GENAU EIN Modell.** Captain-Entscheid:
„kein separater Prüfstand – der Deye-Pilot IST der Prüfstand". Der Katalog-Eintrag
(`unplanned-load-native.js`) hängt an `deye` + der Katalog-Modell-Id
**`sun-30k-sg01hp3`** + der vom GERÄT gesondeten **PR-978-Registerlage** – nicht an
der Familie und nicht an einem getippten Firmware-String. Jedes andere Deye-Modell
und dieselbe Baureihe ohne Fernsteuer-Firmware behalten die 10-Sekunden-Nachführung.

**⚠ Auch mit der Freigabe verweigert die Box, wenn die eigene Konfiguration des
Wechselrichters die Deckung nicht hergibt – oder Speicherenergie verkaufen darf**
(`deyeNativePrecondition`, vor der Übergabe gelesen). Seit
vp-wr-deye-tou-schreibbudget urteilt E↓ mit **Zeile E der Eigenkonfigurations-Tabelle**
aus `deye-charge-side.js` (`deyeCoverLoadPrecondition`) über das Blocklesen
`0x008D..0x00B1` und das **gerade gültige** Programm, nicht mehr über Programm 1 allein:
Arbeitsmodus „Selling First“ (0) mit aktivem ToU – laut Handbuch darf das Gerät dann
Speicherenergie ins Netz verkaufen, das bricht „nur Verbrauch decken“ (Herzogau heute:
Work Mode 0, Load First, Solar Sell an, ToU aktiv → **E↓ verweigert, die Box deckt gedämpft**),
„Zero Export To Load“ oder ein unbekannter Arbeitsmodus, Energiemuster „Battery First“,
Nulleinspeisung ohne Solar Sell, Zeitfenster-Programm nicht aktiv (`0x0092` Bit 0 – ohne
ToU entlädt der Wechselrichter laut Handbuch nicht in die Hausanschlüsse), das gültige
Programm ohne Entladeleistung, sein Ziel-Ladeniveau über der Reserve-Untergrenze der
Anlage, oder auf einer EEG-Anlage seine Charging-Enum ungleich `Disabled`. Unbekannt zählt
als Verweigerung. Die Box liest nur (E5 A); der Schreibvorgang `1100 ← 0` ist byte-gleich.
Passt die Einstellung und speist der Speicher im belegten E↓ trotzdem länger als 60 s mehr
als 0,5 kW ins Netz (Entladung über dem Hausverbrauch), nimmt der Core zurück
(`speicher_einspeisung`, gerastet bis Slotende).

**Wer die Register liest, und wann** (der Ausführungspfad, seit 26.08.2026; seit
vp-wr-deye-tou-schreibbudget die drei Programm-1-Register plus der Block):
der Plan-Knoten kann nicht lesen, also liest sie der **Deye-Executor** auf jedem
Takt, an dem eine Absicht auf Selbstregelung steht — **vor jedem Schreibvorgang
dieses Zyklus** — und legt sie je Logger im flüchtigen Flow-Kontext
`deye_native_cfg:<host:port>` ab (wie `deye_cap:`). Der Plan-Knoten urteilt aus
diesem höchstens EINEN Takt alten Stand. Praktische Folge: der **erste** Takt
eines Decken-Slots verweigert ehrlich („die eigene Konfiguration … ist nicht
bekannt"), der **zweite** schaltet um — rund 10 s später und damit weit
innerhalb der Nachweisfrist des Kerns. Der Umschalt-Schreibvorgang ist genau
einer (`1100 <- 0`); danach zeigt `docker compose logs nodered` bis zum
Slot-Ende nur noch Lesungen.

**`mode: "native"` wird nur gemeldet, wenn `1100` wirklich 0 zurückliest** —
alles andere ist kein Beleg, wird als gewöhnlicher Zyklus gemeldet, und der Kern
holt die Batterie nach seiner Frist zurück (`nachweis_fehlt`). Nur ein belegter
Takt liest zusätzlich `0x00AC` als EEG-Beleg und veröffentlicht ihn als
`native.grid_charge_blocked`; sein Fehlen heißt „das Gerät hat nichts gesagt".
Der Takt davor, der die Vorbedingungen liest und noch nicht übergibt, meldet
dieselbe Antwort als `native_precondition.grid_charge_blocked`: an einer
EEG-Anlage hält der Kern die Absicht damit bis zur Übergabe offen (bei `false`
nimmt er sie für den Slot zurück); den Beleg im Eigenmodus ersetzt sie nie.

**Was der Prüfstand noch beweisen muss:** die Latenz beider Übergänge (Kriterium 8),
dass `1100` in beiden Zuständen wirklich unterscheidet (9) und der EEG-Beleg (10) –
am PILOTEN, im ersten Decken-Slot. Die Beobachtungs-Checkliste dafür steht in
[`UNPLANNED-LOAD-BENCH.md`](UNPLANNED-LOAD-BENCH.md) „Pilot-Freigabe 2026-08-26".

### Die Ladeseite (K5, 24.09.2026) – vorbereitet, nicht freigegeben

Für nur Überschuss laden (E↑) und Eigenverbrauch (E) gibt es zwei Übergabe-Kandidaten in
[`deye-charge-side.js`](deye-charge-side.js). Das Modul ist genau einmal vorhanden: Der Plan-Knoten
bettet es wörtlich ein. Jeder Kandidat braucht seinen **eigenen** Zertifikat-Eintrag.

- **`grid_zero`** („netzseitig Ziel 0“): `1101 ← 60`, `1109 ← 0` (Neutralschritt vor dem
  Seitenwechsel), `1104 ← 2`, `1115 ← 999`, `1100 ← 1` zuletzt. Danach hält der Herzschlag
  (`1101`/`1109`/`1100` je Takt) die Fernsteuerung wach. Die Box stirbt → Totmann 60 s.
  Nebenwirkung: Bei vollem Speicher drosselt der Deye seine eigene PV. Die Box meldet das als
  `native.curtails_own_pv`, der Core nimmt zurück (`pv_abgeregelt`).
- **`own_config`** („Eigenkonfiguration“): `1100 ← 0` wie E↓, aber mit **erweiterter
  Vorbedingung**. Ein Blocklesen `0x008D..0x00B1` liefert Arbeitsmodus, Energiemuster, Solar Sell
  und das **gerade gültige** Zeitfenster-Programm. Die Box schreibt davon nichts. Passt die
  Einstellung nicht, verweigert sie mit deutschem Grund. An Herzogau („Selling First“) wird E
  verweigert.

Bis ein Pilotfenster einen Kandidaten belegt, meldet der Deye-Executor nur `cover_load` und die
Ladeseite bleibt gedämpft. Drehbuch für die betreuten Fenster (höchstens 15 min, der Captain löst
jedes aus): [`DEYE-LADESEITE-PILOT.md`](DEYE-LADESEITE-PILOT.md).
