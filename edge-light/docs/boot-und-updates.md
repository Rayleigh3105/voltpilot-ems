# Start aus dem RAM und Updates

Edge Light startet aus dem RAM und aktualisiert sich über das Portal wie die Docker-Box: Release wählen, Boxen ankreuzen, „Aktualisieren“ (Edge-Updates). Auf der Box ersetzt ein kleiner Tauschablauf im Loader den Updater-Container. Entschieden im Konzept `vp-edge-light-update` (U-1 bis U-6 jeweils A, 04.11.2026), gebaut in K1 bis K5.

## Start

```mermaid
sequenceDiagram
    participant procd
    participant boot as boot.sh (Flash)
    participant bin as vp-edge-light (RAM)
    procd->>boot: Start (und 10 s nach jedem Ende)
    boot->>boot: häufig geschriebene Verzeichnisse → /tmp
    boot->>boot: bestätigte Fassung aus dem Flash entpacken, sha256 prüfen
    boot->>bin: exec (Umgebung aus /etc/config/vp-edge-light, VP_OTA_RAM_DIR)
```

- **Im Flash:** Loader, Dienst, Konfiguration, Wartungstunnel; **eine** bestätigte Fassung gepackt (`/usr/share/vp-edge-light/vp-edge-light-linux-<arch>.gz`) mit Prüfsummen-Datei (Zeile 1: Programm, Zeile 2: gepackte Kopie, dazu `groesse <bytes> <gz_bytes>` für die Speicherschwelle); unter `/etc/vp-edge-light/ota` Vertrauens-Set, `current.json` und die Marken der Versuche; die Box-Daten (Identität, Zertifikat, Auswahl, Freigaben).
- **Im RAM:** das laufende Programm (~16 MB), die häufig geschriebenen Verzeichnisse, unter `/tmp/vp-edge-light/ota` die Zuweisung und die Dateien eines laufenden Updates.
- Liegt nach einem Neustart des Dienstes genau die bestätigte Fassung noch im RAM, wird sie weiterverwendet. Vor dem Entpacken prüft der Loader den Speicher gegen den Bedarf der Fassung (Größe des entpackten Programms + `prozess_reserve_kb`, Seitencache wird einmal geräumt; ohne bekannte Größe pauschal `min_free_kb`, [mango.md](mango.md)).
- Laden bei jedem Start (`base_url`) ist abgeschafft: Es lud ungeprüft. Ein gesetzter Wert wird ignoriert und gemeldet, `install.sh` entfernt ihn.

## Ein Update

```mermaid
sequenceDiagram
    participant ci as Release-Lauf (CI)
    participant portal as Portal
    participant bin as Programm (alt)
    participant boot as boot.sh
    participant neu as Programm (neu, Probe)
    ci->>portal: Manifest signiert + registriert, Programme hochgeladen
    portal->>bin: Zuweisung ems/…/v2/update (retained)
    bin->>bin: Kette gegen die eingebackene Wurzel, Box-Art, Rückschritt, Datenformat
    bin->>portal: /api/v1/edge/light-programm/<gz_sha256> (~5 MB in den RAM)
    bin->>bin: gz_sha256/gz_size prüfen, kandidat.json, „applying“ melden, beenden
    boot->>boot: alte Fassung freigeben, entpacken, sha256, Probestart `version` (5 s)
    boot->>neu: zur Probe starten (Marke „start“, Wache 10 min / 3 Starts)
    neu->>neu: Selbsttest: Steuer-Trockenlauf, Web-App, Freigabe, Cloud
    neu->>boot: probe-urteil.json bestanden
    boot->>boot: behalten: Prüfsummen zuerst, Marke „ok“, Kopie im Flash, sync
    neu->>portal: current.json, „erfolgreich“
```

1. **Release** (`edge-light-release.yaml`, Tag `edge-light-JJJJ.MM.N`): baut mipsle und arm64, packt sie (`gzip -9 -n`), erzeugt das Manifest (`vp-ota manifest --binary`), signiert es mit dem Release-Schlüssel der Docker-Box, prüft es gegen die eingebackene Wurzel, trägt es ins Register ein und lädt die Programme ins Portal (in Teilen, `ota_light_upload`). Nur mit der Repo-Variable `EDGE_LIGHT_SIGNIEREN=true` ([ota-signing.md](../../docs/ota-signing.md#box-arten-docker-box-und-edge-light)). Edge Industrie (WAGO PFC200) hat denselben Weg mit eigenem Lauf `edge-industrie-release.yaml`, Tag `edge-industrie-JJJJ.MM.N`, Backend `industrie`, nur `linux/arm` und eigener Freigabe `EDGE_INDUSTRIE_SIGNIEREN=true`.
2. **Portal:** Ein Edge-Light-Release ist erst zuweisbar, wenn jedes Programm seines Manifests geprüft im Portal liegt. Die Zuweisung bleibt im Broker liegen; eine Box, die offline ist, holt sie später.
3. **Programm** (`edge-app/core/internal/agent/ota_light.go`, Regeln in `internal/otalight`): wendet nur an, was es selbst geprüft hat, nur mit einem Loader, der das Protokoll kennt (`VP_OTA_RAM_DIR`), und nur mit einem Programm für die eigene Plattform.
4. **Loader** (`boot.sh`): tauscht, wacht und nimmt zurück. Das Programm entscheidet nie, was in den Flash kommt.

### Dateien zwischen Programm und Loader

| Datei | Ort | schreibt | Inhalt |
|---|---|---|---|
| `target.json` | RAM | Programm | die retained Zuweisung |
| `kandidat.gz`, `kandidat.json` | RAM | Programm | geladene Fassung; Prüfsummen aus dem geprüften Manifest, Zuweisung, `state_schema` |
| `probe.json` | RAM | Loader | Fassung zur Probe, Frist (Laufzeit des Geräts), Starts |
| `probe-urteil.json` | RAM | Programm | bestanden / durchgefallen / offen mit Grund |
| `versuche` | Flash | Loader | `start\|ok\|zurueck\|abbruch <seq> <zuweisung> [grund]`, höchstens 40 Zeilen |
| `current.json` | Flash | Programm (Einrichtung: `install.sh`) | bestätigter Stand, `state_schema` |
| `trust-set.json(.sig)` | Flash | Einrichtung (`install.sh`) | root-signiertes Vertrauens-Set |

### Strom weg mitten im Update

| Wann | Was passiert |
|---|---|
| beim Laden | RAM leer → die bestätigte Fassung startet; die Zuweisung liegt noch im Broker → die Box lädt erneut |
| in der Probe | RAM leer → die bestätigte Fassung startet, der Loader schreibt „abbruch“. Nach zwei Abbrüchen gilt das Release als gescheitert |
| beim Schreiben in den Flash | Die neuen Prüfsummen stehen schon. Ist die Kopie unvollständig, lädt der Loader genau diese Fassung aus dem Portal nach und prüft sie. Ohne Internet startet das Programm erst wieder, wenn es da ist; der Tunnel läuft weiter |

## Loader-Selbstupdate

Ein Update tauscht nur das Programm.
Fixes an `boot.sh` oder am Init-Skript des Dienstes erreichten eine Box deshalb früher nur durch den Wartungstunnel (`install.sh`) - am 11.11.2026 musste so die Mango bei Schramm von Hand den Loader mit der Bedarfs-Schwelle bekommen.
Seitdem bringt das Programm beide Dateien eingebettet mit (`edge-app/core/internal/loaderstand`, byte-gleiche Kopien der Quellen unter `openwrt/files/`, vom Test erzwungen) und spielt sie selbst ein (`agent/loader_pflege.go`) - das funktioniert auch unter einem alten Loader, der davon nichts weiß.

Die Regeln, jede mit Test belegt (`loader_pflege_test.go`, Fall 11 der Probe):

1. **Nie während der Probe.** Solange `probe.json` liegt, urteilt erst die Wache; nur die bestätigte Fassung pflegt (nach „behalten“ oder regulär aus dem Flash gestartet).
2. **Kein Rückschritt.** `boot.sh` trägt die Marke `LOADER_STAND=<n>` (ein Stand für Loader **und** Init; kein Stand, wie bei allen alten Loadern, zählt als 0). Eingespielt wird nur ein eingebetteter Stand, der NEUER ist. Ein Rückfall auf eine ältere Programmfassung lässt den neueren Loader stehen.
3. **Nie ohne startfähigen Loader.** Temporäre Datei (`.neu`) im selben Dateisystem, fsync, zurückgelesen und gegen die Prüfsumme verglichen (ein beschädigt geschriebener Stand wird verworfen), atomar umbenannt, `sync`. Strom weg an jeder Stelle lässt den alten oder den neuen Loader zurück, nie einen halben. Reihenfolge: Init zuerst, `boot.sh` (der Stand-Träger) zuletzt - ein Abbruch dazwischen lässt den nächsten Lauf beide Schreiben nachholen.
4. **Flash schonen.** Geschrieben wird nur, was sich ändert (Init nur bei anderem Inhalt); ein zweiter Start schreibt nichts, nach Fehlern höchstens drei Versuche je Programmlauf.
5. **Der laufende Dienst bleibt unberührt.** procd liest das Init-Skript erst beim nächsten Start; der ersetzte `boot.sh` wirkt ab dem nächsten regulären Tausch oder Neustart - nichts schießt den laufenden Dienst ab.
6. **Nur ersetzen, nie einrichten.** Ohne `boot.sh` am Loader-Pfad schreibt das Programm nichts; Konfiguration (`/etc/config/vp-edge-light`), Tunnel-Skripte und Firewall fasst es nie an (fehlende Konfigurationsschlüssel haben Vorgaben in `boot.sh` und brauchen kein Schreiben). Und nur ein vom Loader gestartetes Programm pflegt (`VP_OTA_RAM_DIR` gesetzt): ein von Hand gestartetes (`mango-labtest.sh` - „nichts landet im Flash“) und eine Box mit Stufe 1 fassen den Flash nie an.

Wer `boot.sh` oder das Init-Skript ändert, erhöht `LOADER_STAND` und schreibt `loaderstand/stand-verlauf` fort; der Test des Pakets erzwingt beides.
Ohne neuen Stand erreicht eine Änderung keine Box im Feld, denn der Rückschritt-Schutz vergleicht nur Stände, nie Inhalte.
Sichtbar ist der Stand dreifach: der Loader meldet ihn bei jedem Start im Log (`logread -e vp-edge-light`), das Programm meldet ihn additiv im Herzschlag (`update.geraet.loader_stand`, [Vertrag](../../docs/contracts/v2/box-geraet.md)), und das Portal zeigt ihn in der Geräte-Zeile der Flotte („… · Loader-Stand n“).
Ein per Tunnel gezielt eingespielter älterer Stand hält nur, solange kein Programm mit neuerem eingebettetem Stand startet - zum Festnageln den Dienst stoppen oder ein Programm mit höchstens diesem Stand fahren.

**Edge Industrie (WAGO PFC200) hat kein Loader-Selbstupdate.**
Sein Loader und sein Dienst-Skript sind eigene Dateien ([edge-industrie/](../../edge-industrie/README.md)), gehören root und liegen nicht am Loader-Pfad der Mango; das Programm findet dort keinen Loader und schreibt nichts (Regel 6).
Sie ändern sich nur durch `edge-industrie/install.sh`.
Der Loader des PFC200 trägt deshalb nicht `LOADER_STAND`, sondern `PFC_LOADER_STAND`, und dazu `ABGLEICH_MANGO_STAND`: Die Funktionen des Update-Protokolls stehen in beiden Loadern wortgleich, `edge-industrie/scripts/loader-abgleich.sh` (Teil von `scripts/test.sh`) erzwingt das.
Wer `LOADER_STAND` der Mango erhöht, zieht die geänderte Funktion im Loader des PFC200 nach, setzt `ABGLEICH_MANGO_STAND` auf den neuen Stand, erhöht `PFC_LOADER_STAND` und lässt `edge-industrie/test/update-probe.sh` laufen.

### WLAN-Skripte

Über `wlan-anschluss.sh` und `einrichtung-wlan.sh` ([Ohne Kabel zum Router](mango.md#ohne-kabel-zum-router-wlan-anschluss)) hängt eine WLAN-Box am Netz, und der Wartungstunnel läuft darüber.
Bis edge-light-2026.11.18 kamen sie nur durch die Werkstatt oder von Hand durch den Tunnel; der Fix `wege` (24.11.2026) erreichte so am 25.11.2026 nur die Box 10.10.16.5.
Seitdem bringt das Programm beide eingebettet mit (`edge-app/core/internal/wlanstand`, byte-gleich mit den Quellen unter `openwrt/files/`, vom Test erzwungen) und spielt sie selbst ein (`agent/wlan_pflege.go`) - nach den Regeln 1 bis 6 oben, mit diesen Ergänzungen:

- **Eigener Stand.** `wlan-anschluss.sh` trägt `WLAN_STAND=<n>`: ein Stand für beide Skripte, unabhängig von `LOADER_STAND`; kein Stand (alle Fassungen bis edge-light-2026.11.18) zählt als 0. Wer eines der beiden Skripte ändert, erhöht ihn und schreibt `wlanstand/stand-verlauf` fort; der Test des Pakets erzwingt beides.
- **Prüfung vor dem Ersetzen.** Die neue Fassung muss `sh -n` mit der Shell der Box bestehen, bevor sie umbenannt wird; sonst bleibt die alte.
- **Rückfall daneben.** Die bisherige Fassung bleibt als `wlan-anschluss.sh.alt` und `einrichtung-wlan.sh.alt` liegen. Zurück geht es mit `mv`; wie beim Loader hält das nur, bis ein Programm mit neuerem Stand startet.
- **Nur, was da ist.** Ohne `wlan-anschluss.sh` schreibt das Programm nichts. Fehlt `einrichtung-wlan.sh`, legt das Programm sie nur an, wenn `pflegen` die Box im WLAN-Weg findet und sie als fehlend meldet; dann ruft es `pflegen` erneut, das den Takt und den Haken 91 dazu anlegt. Am Kabelweg bleibt sie weg. Reihenfolge: `einrichtung-wlan.sh` zuerst, `wlan-anschluss.sh` als Stand-Träger zuletzt. Die neue `einrichtung-wlan.sh` verträgt die alte `wlan-anschluss.sh`, falls der Strom dazwischen ausfällt.
- **Nichts startet neu.** Kein `verbinden`, kein `ifup`, kein Netz-Neustart. Die neue Fassung wirkt beim nächsten Takt (cron, jede Minute) oder `ifup`; cron-Zeilen und Hotplug-Haken rufen die Skripte über ihren festen Pfad und bleiben, wie sie sind. Gleich nach dem Ersetzen ruft das Programm einmal `wlan-anschluss.sh wege`: Das ergänzt nur fehlende eigene Wege der Box zu ihren Geräten und den [Vorrang der Tunnel](mango.md#ohne-kabel-zum-router-wlan-anschluss) vor relayd (Regeln zur Laufzeit, nichts im Flash) und tut am Kabelweg nichts. Ein Fix an `wege` wirkt so gleich mit dem Einspielen, auch an einer Box ohne cron-Zeile des Wächters.
- **Pflege bei jedem Start.** Trägt `wlan-anschluss.sh` mindestens `WLAN_STAND=3`, ruft das Programm danach einmal `wlan-anschluss.sh pflegen` - bei jedem Start, auch ohne neue Fassung. Im WLAN-Weg zieht das Skript nach, was `verbinden` und `install.sh` einrichten (Zone und Regeln, Relay, DHCP der Box aus, Hotplug-Haken 90 und 91, Takt des Wächters samt `cronloglevel 9`, relayd beim Booten) und schreibt nur, was abweicht. Es fasst `wireless` und den Wartungstunnel nie an und startet weder WLAN noch Netz neu: In `network` ergänzt es nur Fehlendes, ohne das Netz neu zu laden (das wirkt erst beim nächsten Neuladen des Netzes: Neustart der Box, ein Fenster des Wächters, `verbinden` oder irgendein `ifup`, das in OpenWrt 25.12 vorher das ganze Netz neu lädt), und meldet abweichende Werte, statt sie zu überschreiben; Firewall, dnsmasq und cron lädt es nur bei einer Änderung neu. Am Kabelweg tut es nichts. Hält ein anderer Lauf die Sperre des Skripts, versucht es das Programm 5 min später erneut; was `pflegen` geändert hat, steht im Log („WLAN-Weg gepflegt …“).
- **Zeitpunkt.** Die erste Prüfung kommt 45 s nach dem Start, nach der des Loaders (30 s). Solange die neue Fassung zur Probe läuft, spielt sie nichts ein und schaut alle 5 min wieder; eingespielt wird also erst nach dem bestandenen Selbsttest mit Cloud, beim ersten Blick danach.

Eingebettet statt aus dem signierten Skriptstand des Manifests (`skripte`): Das Programm ist bereits geprüft (Manifest, Signatur, Prüfsumme), die Kopien kommen ohne zweiten Download und ohne neuen Prüfweg mit. Der Skriptstand enthält außerdem `install.sh` und die Tunnel-Skripte, die das Programm nie anwendet.

Sichtbar ist der Stand im Log (`logread -e vp-edge-light`: „WLAN-Skripte erneuert …“ mit `von`, `auf` und dem Ergebnis von `wege`) und auf der Box mit `grep -x 'WLAN_STAND=.*' /usr/libexec/vp-edge-light/wlan-anschluss.sh`; im Herzschlag steht er nicht.
Belegt mit `wlanstand_test.go`, `wlan_pflege_test.go`, Fall 12 von `boot-update-probe.sh` (echtes Programm, Box ohne WLAN) und den Läufen `skripte-update` (WLAN-Weg B mit dem Stand edge-light-2026.11.17, Abbruch mitten im Schreiben, danach `wege_fehlen` leer, WLAN und Konfiguration unverändert) `wartung-vorrang` und `pflegen` (eine von Hand eingerichtete Box im WLAN-Weg mit Lücken: alles kommt nach, das WLAN bleibt angemeldet, ein zweiter Start schreibt nichts, am Kabelweg ändert sich nichts) von `wlan-anschluss-probe.sh` (Stand 2 auf einer Box mit edge-light-2026.11.26 im Zustand von edge-cyhchfr: danach geht der Weg zu 10.10.32.0/24 über `wg_wartung`, WLAN, relayd, Weg zur Cloud und Konfiguration unverändert).
Edge Industrie und die Docker-Box haben diese Skripte nicht; das Programm pflegt sie dort auch nicht.

## Nicht verhandelbar

| Nr. | Schicht | Umsetzung | belegt |
|---|---|---|---|
| 1 | Echtheit | Programm prüft Manifest und Signatur vor dem Laden; Loader startet aus dem RAM nur, was die sha256 aus `kandidat.json` trägt; in den Flash kommt nur Bestätigtes | `ota_light_test.go`, `boot-update-probe.sh` Fall 6, P10 |
| 2 | Passung | Manifest je Box-Art und Architektur; Probestart `version` mit 5 s Frist | Fall 2, P2 |
| 3 | Probezeit | 10 min für einen grünen Selbsttest **mit Cloud** (die Frist wacht im Loader) | Fall 4, 10, P4, P6 |
| 4 | Absturzschleife | 3 Starts in der Probe; Marke „start“ im Flash zählt Neustarts des Geräts | Fall 3, 7, P3, P8 |
| 5 | Zwei Orte | neue Fassung nur im RAM, bestätigte im Flash | Fall 1, 7, P7, P8 |
| 6 | Prüfsumme zuerst | Prüfsummen-Datei atomar vor der Kopie, Nachladen nach `gz_sha256` | Fall 8, P9 |
| 7 | Speicher | gepackt laden (~5 MB), entpacken erst nach dem Freigeben der alten Fassung, Schwelle = Fassungsgröße + Prozessreserve (Pauschale 40 MB nur ohne bekannte Größe), `GOMEMLIMIT`, `oom_score_adj` 800; die Größen-Leitplanke im Release (`groessen-gate.sh`) hält jede Fassung unter dem Budget der schwächsten Mango | `boot-speicher-probe.sh`, `boot-tausch-speicher-probe.sh`, `groessen-gate-probe.sh`, P5 |
| 8 | Erreichbarkeit | ein Update tauscht nur das Programm; der Loader ändert Dienst und Wartungstunnel (WireGuard, SSH 2222, Firewall, cron) nie. Loader und Dienst-Init erneuert allein das BESTÄTIGTE Programm aus seinen eingebetteten Kopien ([Loader-Selbstupdate](#loader-selbstupdate)), ebenso die WLAN-Skripte: nur nach `sh -n`, mit der alten Fassung als Rückfall daneben und ohne WLAN oder Netz neu zu starten ([WLAN-Skripte](#wlan-skripte)). Den Wartungstunnel ändert auch das nie. cron, Hotplug-Haken und Konfiguration schreibt das Programm selbst nie; im WLAN-Weg zieht sie das eingespielte Skript nach (`pflegen`, einmal je Start, ohne das WLAN anzufassen, am Kabelweg nichts) | jeder Fall, Fall 11, Fall 12, Läufe `skripte-update` und `pflegen` |
| 9 | Kein Drängeln | zurückgenommen = kein neuer Versuch ohne neue Zuweisung (anderes `assigned_at`) | `otalight_test.go`, P3 |
| 10 | Datenformat | anderes `state_schema` als bestätigt → nicht automatisch | `otalight_test.go` |

Die Fälle stehen in `edge-light/test/boot-update-probe.sh` (OpenWrt 25.12.5 im Container, alle Zweige des Loaders, einmal mit dem echten Programm). Dieselben Fälle für den Loader von Edge Industrie (WAGO PFC200) stehen in `edge-industrie/test/update-probe.sh` (BusyBox-Linux für ARMv7 im Container, als Benutzer ohne root-Rechte). Der Nachweis am Gerät ist der [Laborbeweis P1–P11](../labor/README.md).

## Einrichten und Nachrüsten

- **Werkstatt:** `install.sh` legt Vertrauens-Set, bestätigte Fassung (Prüfsumme zuerst) und `current.json` aus dem signierten Manifest auf die Box. Die Abnahme verlangt die Prüfung **„Update-bereit“** ([werkstatt.md](../../docs/werkstatt.md)).
- **Boxen mit Stufe 1** (`edge-tgjn9gd`, Pilot `edge-zay5sdd`, VoltPilotGATE): einmal durch den Wartungstunnel mit demselben `install.sh`, vorher genauso an der Labor-Mango ([Nachrüsten](nachruesten.md)).
- Ein Update ändert Loader, Dienst und Tunnel-Skripte nie. Loader und Dienst-Init erneuert seit dem [Loader-Selbstupdate](#loader-selbstupdate) das bestätigte Programm selbst, die [WLAN-Skripte](#wlan-skripte) ebenso; die Tunnel-Skripte, cron, Hotplug-Haken und die Konfiguration kommen weiterhin nur durch die Werkstatt oder den Tunnel.

## Versand (Entscheid 5c, U-6)

Boxen gehen erst zum Kunden, wenn der Laborbeweis P1–P11 vollständig grün ist **und** das erste echte Update über das Portal auf `edge-tgjn9gd` gelungen ist. Bis dahin bleibt der Satz „Nicht versenden“ in der Werkstatt stehen; danach wird er durch die Abnahme-Prüfung „Update-bereit“ ersetzt.
