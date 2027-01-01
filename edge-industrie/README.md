# Edge Industrie auf dem WAGO PFC200

Edge Industrie ist die VoltPilot-Box als eigenes Programm auf der WAGO-Firmware eines PFC200 (750-8212, zweite Generation, ARMv7), neben der SPS-Laufzeit.
Der Kern ist derselbe wie bei Edge Light auf der Mango (`edge-app/core`), ebenso das Update-Protokoll; nur ohne OpenWrt: BusyBox-Init statt procd, eine Einstellungsdatei statt UCI, ein eigener Benutzer statt root.
Der Name „Edge Light“ gehört allein der Mango ([edge-light/](../edge-light/README.md)).

**Stand: von Hand einrichtbar; am Gerät ist nur der Wartungstunnel einmal kurz belegt ([unten](#was-belegt-ist)).**
Alles hier ist gegen ein BusyBox-Linux für ARMv7 im Container geprüft, so nah an der WAGO-Firmware, wie die Unterlagen es hergeben (Firmware 27: glibc 2.35, BusyBox 1.34.1, BusyBox-Init).
Was nur ein echtes Gerät zeigen kann, steht unten als [Annahme mit Prüfstein](#annahmen-über-die-firmware).
Die Werkstatt gehört nicht zu diesem Stand; den Wartungstunnel richtet `wartung.sh` ein ([unten](#wartungstunnel)).

## Aufbau

```
edge-industrie/
├── README.md                              dieser Überblick
├── install.sh                             Einrichtung über SSH: Benutzer, Loader, Dienst, Vertrauens-Set, bestätigte Fassung
├── wartung.sh                             Wartungstunnel über SSH: Programm vp-wartung, Schlüssel der Box, Dienst (key, <adresse>, status, abbauen)
├── fernlauf.sh                            Fernlauf durch den Tunnel: sichern, was install.sh schreibt, nur den Dienst neu starten, Sicherung zurück
├── files/
│   ├── etc/init.d/vp-edge-industrie       Dienst-Skript (start, stop, restart, status)
│   ├── etc/init.d/vp-wartung              Dienst-Skript des Wartungstunnels
│   ├── etc/init.d/vp-vermarkter           Direktvermarkter-Tunnel: der EINE root-Helfer (OpenVPN der Firmware, Firewall, Waechter)
│   ├── etc/init.d/vp-wurzel               trägt Dienst-Skripte und Start-Links über ein Firmware-Update (Abbild unter /home)
│   └── home/voltpilot/
│       ├── konfig                         Einstellungen (Schlüssel = Wert)
│       └── libexec/boot.sh                Loader: Start aus dem RAM, Tausch, Probe, Behalten, Zurück
├── wartung/                               vp-wartung: der Wartungstunnel als ein Programm (eigenes Go-Modul)
├── scripts/
│   ├── build.sh                           baut dist/vp-edge-industrie-linux-arm (cmd/vp-edge-industrie)
│   ├── build-wartung.sh                   baut dist/vp-wartung-linux-arm
│   ├── release.sh                         eine Fassung edge-industrie-JJJJ.MM.N: Programm, .gz, Skriptstand, Tunnel-Programm, sha256sums
│   ├── skripte-paket.py                   der Skriptstand als edge-industrie-skripte.tar.gz (wiederholbar, für die Werkstatt)
│   └── loader-abgleich.sh                 Loader wortgleich mit dem Mango-Loader (läuft in edge-light/scripts/test.sh)
└── test/
    ├── install-probe.sh                   install.sh, Dienst und Loader gegen BusyBox-Linux für ARMv7 im Container
    ├── update-probe.sh                    das Update im Loader, dieselben Fälle wie boot-update-probe.sh der Mango
    ├── wartung-probe.sh                   wartung.sh, Dienst und vp-wartung gegen einen Wartungsserver im Kleinen
    ├── fernlauf-probe.sh                  fernlauf.sh mit install.sh: sichern, neue Fassung, nur der Dienst startet neu, Rücknahme Byte für Byte
    ├── vermarkter-probe.sh                vp-vermarkter mit echtem OpenVPN-Tunnel im Container: Umleitung nur am Tunnel, Ablehnungen, Widerruf
    ├── Dockerfile.vermarkter              Testbild der Direktvermarkter-Probe (Partner-Server und gestellter luox aus edge-app/core)
    ├── attrappe/openvpn-init              Stand-in des Firmware-Init-Skripts /etc/init.d/openvpn für die Probe
    ├── attrappe/check-system/             Stand-in des Check-System der Firmware (Einstellungen, Beispielprüfung)
    └── attrappe/settings_backup_checksys  Stand-in des Werkzeugs, das die Firmware beim Update für das Check-System aufruft
```

## Was auf dem Gerät entsteht

| Ort | Was | Gehört |
|---|---|---|
| `/etc/init.d/vp-edge-industrie` | Dienst-Skript | root |
| `/etc/rc.d/S99_vp-edge-industrie` | Link auf das Dienst-Skript: Start beim Hochfahren | root |
| `/home/voltpilot/libexec/boot.sh` | Loader | root |
| `/home/voltpilot/konfig` | Einstellungen | root |
| `/home/voltpilot/fassung/` | die bestätigte Fassung, gepackt, mit Prüfsummen | voltpilot |
| `/home/voltpilot/daten/` | Kennung, Zertifikat, Vertrauens-Set, Auswahl, Marken der Update-Versuche | voltpilot (0700) |
| `/tmp/vp-edge-industrie/` | das entpackte Programm und alles, was laufend geschrieben wird (RAM) | voltpilot (0700) |
| `/home/voltpilot/programm/` | das entpackte Programm, nur wenn `/tmp` keine Programme startet | voltpilot |
| `/home/voltpilot/wartung/` | Wartungstunnel: Programm `vp-wartung`, Schlüssel der Box, Einstellungen, Ereignisliste (nur mit `wartung.sh`) | root (0700) |
| `/etc/init.d/vp-wartung`, `/etc/rc.d/S99_vp-wartung` | Dienst-Skript des Wartungstunnels und sein Link (nur mit `wartung.sh`) | root |
| `/etc/init.d/vp-vermarkter`, `/etc/rc.d/S99_vp-vermarkter` | der Direktvermarkter-Helfer und sein Start-Link (heute von Hand, später über die Werkstatt) | root |
| `/etc/init.d/vp-wurzel`, `/etc/rc.d/S99_vp-wurzel` | legt nach einem Firmware-Update die Dienst-Skripte und Start-Links zurück ([Firmware-Update](#firmware-update)) | root |
| `/home/voltpilot/wurzel/` | sein Abbild: die Dienst-Skripte und ihre Start-Links | root (0700) |
| `/etc/check-system/configuration` | zwei Zeilen am Ende, beide enden auf `# vp-wurzel`: so trägt die Firmware den Start-Link von `vp-wurzel` über ein Update | root (Datei der Firmware) |
| `/home/voltpilot/vermarkter/` | Direktvermarktung: `partner` (Katalog-Kennung) und `zugang/` (Gegenstelle und Schlüssel, aus der Cloud-Zustellung) | voltpilot |
| `/etc/openvpn/vp-vermarkter.conf`, `/etc/openvpn/vp-vermarkter/` | vom Helfer erzeugte OpenVPN-Konfiguration und Schlüsselkopien (0600) | root |

Die Wurzel des Geräts bekommt nur die Dienst-Skripte, ihre Links und die zwei Zeilen im Check-System.
Alles andere liegt unter `/home/voltpilot`.
Die SPS-Laufzeit, ihre Dienste, die Firewall und die Netzeinstellungen des Geräts fassen weder `install.sh` und `wartung.sh` noch die Programme an.

## Rechte

- Das Dienst-Skript ist der einzige Teil, der als root läuft.
  Es legt das RAM-Verzeichnis an, fragt die Bestellnummer des Geräts ab und wechselt dann zum Benutzer `voltpilot`.
- Loader und Programm laufen als `voltpilot` (ohne Passwort, ohne Anmeldung), mit `nice 10` hinter der SPS-Laufzeit.
  Der Loader verweigert den Start als root.
- Dienst-Skript, Loader und Einstellungen gehören root.
  Das Programm kann sie nicht ändern, auch nicht durch ein Update.
- `vp-wurzel` läuft beim Hochfahren als root und liest nur sein Abbild, das root allein gehört; `voltpilot` kann es weder lesen noch umbenennen ([Firmware-Update](#firmware-update)).
- Bei Speichernot beendet der Kern zuerst Edge Industrie (`oom_score_adj = 800`), nie die Laufzeit; Go bekommt ein weiches Speicherlimit (`gomemlimit = 96MiB`).
  Beide Zahlen sind Vorschläge, am Gerät noch nicht gemessen (PS-P6).

## Einrichten

Voraussetzung: SSH als root auf das Gerät, und das Programm für ARMv7 (aus einer Fassung `edge-industrie-JJJJ.MM.N` oder selbst gebaut).

```bash
edge-industrie/scripts/build.sh        # edge-industrie/dist/vp-edge-industrie-linux-arm
VP_INDUSTRIE_MANIFEST=<release.json> edge-industrie/install.sh root@<pfc-ip>
ssh root@<pfc-ip> /etc/init.d/vp-edge-industrie restart
ssh root@<pfc-ip> /etc/init.d/vp-edge-industrie status
```

`install.sh` prüft zuerst, ohne etwas zu ändern, ob das Gerät alles Nötige mitbringt, und nennt, was fehlt.
Es legt den Benutzer an, kopiert Loader und Dienst-Skript, legt das Vertrauens-Set in den Flash und spielt das Programm als bestätigte Fassung ein.
Die Prüfsumme der Fassung wird auf dem Gerät nachgerechnet, bevor sie gilt.
Mit `VP_INDUSTRIE_MANIFEST` (das signierte Manifest genau dieser Fassung) vermerkt die Box ihren Stand und kann die bestätigte Fassung nach einem Stromausfall beim Update aus dem Portal nachladen.
Ein erneuter Aufruf erneuert Loader, Dienst-Skript, Vertrauens-Set und Fassung; Kennung, Zertifikat, Auswahl und die Einstellungen bleiben.
Alle Variablen stehen im Kopf von [`install.sh`](install.sh).

Danach wird die Box gekoppelt wie jede andere, über die lokale Web-App `http://<pfc-ip>:8484`.

Das Protokoll von Loader und Programm geht an syslog, Marke `vp-edge-industrie`.

## Wartungstunnel

Die Fernwartung des PFC200 läuft über denselben Wartungsserver und dieselben Regeln wie bei der Mango ([Fernwartung](../docs/fernwartung.md#boxen-ohne-openwrt-das-tunnel-programm-vp-wartung)).
Die Box-Seite ist hier ein eigenes Programm, `vp-wartung` ([edge-industrie/wartung](wartung/README.md)): WireGuard im eigenen Prozess, darin SSH auf 2222, die Web-App 8484, die Web-Oberfläche 443 und CODESYS 11740 des Geräts, der Abholer der Fenster-Schlüssel und die Ereignisliste.
Es gehört zum Betriebssystem der Box, nicht zum Box-Programm `vp-edge-industrie`, und kein Update aus dem Portal tauscht es.

```bash
edge-industrie/scripts/build-wartung.sh                                       # dist/vp-wartung-linux-arm
edge-industrie/wartung.sh root@<pfc-ip> key                                   # Programm und Schlüssel der Box
# Im Portal: Geräte › Fernwartung › „Tunnel-Schlüssel hinterlegen“ (Referenz und Schlüssel), dann mit der zugeteilten Adresse:
VP_SERVICE_PUBKEY='<server>' edge-industrie/wartung.sh root@<pfc-ip> 10.10.16.5
edge-industrie/wartung.sh root@<pfc-ip> status
edge-industrie/wartung.sh root@<pfc-ip> abbauen                               # alles wieder weg
```

- **`key`** kopiert das Programm (Prüfsumme auf dem Gerät nachgerechnet) und erzeugt den Schlüssel der Box; der private Teil bleibt auf dem Gerät (`/home/voltpilot/wartung/wg.key`, nur root).
  Ausgegeben werden der öffentliche Schlüssel und die Box-Referenz.
- **`<adresse>`** schreibt die Einstellungen, legt Dienst-Skript und Start-Link an und startet den Dienst.
  Neue Einstellungen prüft das Programm auf dem Gerät (`vp-wartung pruefe`), bevor sie die bisherigen ersetzen: Mit Werten, mit denen der Tunnel nicht startet, bleibt alles, wie es war.
  Ein erneuter Aufruf mit denselben Werten fasst den laufenden Tunnel nicht an; mit anderen Werten startet der Dienst neu.
  Läuft der Aufruf durch den Tunnel selbst (Fernlauf), antwortet das Skript erst und startet den Dienst zwei Sekunden später neu.
- **`status`** zeigt Tunnel (Handshake, Adresse des Servers), Abholer, dauerhafte Schlüssel, Fenster, Sitzungen und die letzten Ereignisse; `vp-wartung status werte` auf dem Gerät gibt dieselben Angaben als `schluessel=wert`.
- **`abbauen`** entfernt Dienst, Link, Programm, Schlüssel, Einstellungen und Ereignisliste; durch den Tunnel selbst verweigert es.
- Die Variablen heißen wie bei `service-tunnel.sh` der Mango (`VP_SERVICE_PUBKEY`, `VP_SERVICE_ENDPOINT`, `VP_SERVICE_NET`, `VP_SERVICE_WEB`, `VP_SERVICE_SCHLUESSEL_SERVER`, `VP_SERVICE_SCHLUESSEL_PORT`); dazu `VP_SERVICE_GERAET` nur hier; alle stehen im Kopf von [`wartung.sh`](wartung.sh).

Was im Tunnel gilt:

- SSH 2222 und die Web-App 8484 lauschen auf keiner Netzbuchse des Geräts, nur im Tunnel.
  SSH an Port 22 (der Dropbear der Firmware) ändert sich nicht.
- Im offenen Fenster reicht der Tunnel die Web-Oberfläche (`https://<Box-Adresse>`, auf `127.0.0.1:443`) und CODESYS (`<Box-Adresse>:11740`, TCP, auf `127.0.0.1:11740`) des Geräts durch, ohne Anmeldung an der Box; ihre Anmeldung ist die des Geräts (`admin`).
  UDP 1740 (die Suche per Broadcast) geht nicht durch den Tunnel.
  `VP_SERVICE_GERAET=zu` (nur bei `wartung.sh`, Mango ohne Gegenstück) lässt beide weg.
- Anmeldung nur als root und nur mit Schlüssel: im offenen Fenster der Schlüssel des Technikers aus dem Portal (RSA), sonst nur, was dauerhaft in `/root/.ssh/authorized_keys` steht.
  Zeilen mit Optionen vor dem Schlüssel gelten im Tunnel nicht.
- Der Server im Tunnel zeigt die Host-Schlüssel des Geräts (`/etc/dropbear/dropbear_ecdsa_host_key`, `dropbear_rsa_host_key`), keinen eigenen.
- Kein SFTP: Dateien gehen wie bei `install.sh` über `cat | ssh`.
- Das Protokoll des Programms geht an syslog, Marke `vp-wartung`; wer wann angemeldet war, steht in `/home/voltpilot/wartung/ereignisse`.

## Direktvermarktung

Die Box ist die Direktvermarktungsschnittstelle der Anlage (vp-direktvermarktung-konzept d2, Stufe 4; Entscheide E1 bis E6 = A vom 25.11.2026): ein OpenVPN-Tunnel zum Partner und darin ein Modbus-Server mit der Registerbelegung des Partnerprofils.
Der Tunnel gehört zum System, nicht zum Box-Programm, und läuft über das OpenVPN der WAGO-Firmware; die SPS behält 502 und ihre eigene Freigabe.

| Teil | Wer |
|---|---|
| `/etc/init.d/vp-vermarkter` | der EINE root-Helfer: schreibt aus `/home/voltpilot/vermarkter/zugang` die OpenVPN-Konfiguration (nie die Datei des Partners im Ganzen), startet den Tunnel über das Firmware-Init-Skript und setzt die Firewall-Regeln; ein Wächter prüft alle 10 s den Soll-Stand (Zustellung und Widerruf wirken ohne Neustart). Jeden Aufruf ohne root und jedes fremde Verb lehnt er ab (PS-D14). |
| Umleitung | TCP 502 wird NUR an der Tunnel-Schnittstelle `tun-vermarkter` auf 1512 umgeleitet (PS-D12); 502 an X1/X2 bleibt bei der SPS, 1502 beim Datenspiegel. Unter Linux können Wildcard-`:1502` (Datenspiegel) und Tunnel-Adresse`:1502` nicht nebeneinander lauschen, darum der eigene Port - der Partner sieht nur 502. |
| Schnittstelle | das Box-Programm (`internal/layer1/vermarkter.go`) bindet die Tunnel-Adresse:1512, antwortet aus dem Erzeuger-Bild der Anlagensteuerung und nimmt die Vorgabe des Partners an (`internal/direktvermarkter`, Profil aus dem Katalog; `/home/voltpilot/vermarkter/partner` nennt den Partner). |
| Wunsch | die wirksame Vorgabe (Prozent mal Referenzleistung, nur mit frischem Lebenszeichen) geht als Koppelbild-Wunsch `limit_w` mit Grund `vertrag` an die SPS - das Minimum aus Fahrplan und Partner, der bindende Grund wird genannt (Koppelbild 1.1, Konzept §5.5). Die SPS entscheidet wie bei jedem Wunsch; fällt die Edge aus, läuft er nach 60 s ab. |
| Firewall | eingehend am Tunnel nur TCP 1512, alles andere fällt - auch bei ausgeschalteter Geräte-Firewall (Fragment unter `/var/run/firewall/iptables/default/`, das die Firmware in beiden Zuständen nachlädt); keine Weiterleitung; keine Routen, kein DNS, kein Gateway vom Partner (`route-nopull`, `pull-filter ignore`); `remote-cert-tls server`; Prozess nach dem Start als `nobody`; `script-security 0` auf dem Netlink-Build der Firmware (am Build erkannt, `openvpn --version` `enable_iproute2`), 1 nur auf einem iproute2-Build; ohne geladene Firewall-Regeln kommt der Tunnel nicht hoch. |

Einrichten (heute von Hand; das Werkstatt-Paket und die Zustellung aus der Cloud sind eigene Stufen):

```bash
cat edge-industrie/files/etc/init.d/vp-vermarkter | ssh root@<pfc-ip> 'cat >/etc/init.d/vp-vermarkter && chmod 755 /etc/init.d/vp-vermarkter && ln -sf /etc/init.d/vp-vermarkter /etc/rc.d/S99_vp-vermarkter'
ssh root@<pfc-ip> /etc/init.d/vp-vermarkter start     # ohne Zugang ein sauberer Leerlauf
ssh root@<pfc-ip> /etc/init.d/vp-vermarkter status    # dienst, zugang, openvpn, tunnel, umleitung als schluessel=wert
ssh root@<pfc-ip> '[ ! -x /etc/init.d/vp-wurzel ] || /etc/init.d/vp-wurzel merken'   # ins Abbild für ein Firmware-Update
```

Der Zugang liegt unter `/home/voltpilot/vermarkter/zugang/`: `gegenstelle` (eine Zeile `host port proto`; Port und Protokoll sind bei luox offen, F1), `ca.pem`, `zertifikat.pem`, `schluessel.pem`, optional `ta.key` mit `ta-richtung`.
Was nur ein echtes Gerät zeigen kann (PS-D11 bis PS-D13 am Test-PFC200), steht unten bei den Annahmen; alles andere belegt `test/vermarkter-probe.sh` mit einem echten Tunnel im Container.

### Bereit für die erste echte Anlage (luox)

luox hat am 2026-12-03 geantwortet: kein Testzugang vorab - "der Test erfolgt mit der ersten echten Anlage".
Dieses Test-PFC200 (WAGO 750-8212, gerade in der Werkstatt) wird darum die erste echte Anlage für luox - jeder frühere Plan "erst mit Testzugang prüfen" wird hier zur Prüfliste **an der ersten Anlage**.
Vor dieser Prüfliste gilt Werkstatt-Regel 5c unverändert: nichts behauptet luox-Kompatibilität gegenüber Kunden, bevor diese Liste durchlaufen und bestanden ist.

Voraussetzung: der Anschluss ist im Portal angelegt, luox hat zugestimmt, die echte Zugangsdatei (ZIP mit Passwort) ist hochgeladen, die Anlage trägt eine positive Referenzleistung (sonst lehnt die Zustellung ab, §5.7 "ohne Referenz wird nicht zugestellt").

| # | Prüfung | Erwartet / woran luox' Antwort vom 2026-12-03 das misst |
|---|---|---|
| 1 | Tunnel kommt hoch | `status` nennt `openvpn` und `tunnel` oben; Herzschlag `direktvermarktung.tunnel.handshake_am` wird frisch |
| 2 | Nur Modbus TCP 502 im Tunnel | kein Ping, kein anderer Dienst nötig oder erreichbar (luox: „nein, keine weiteren benötigt") - die Firewall lässt ohnehin nur TCP 1512/502 durch, diese Prüfung bestätigt es an der echten Gegenstelle |
| 3 | luox liest die Register | `direktvermarktung.letzte_abfrage_am` wird frisch; die gelesenen Werte (Einspeisung, Erzeugung, Referenz) ergeben bei luox sinnvolle kW, nicht das Zehnfache/Hundertste - belegt die Wortfolge „little" (niederwertiges Wort zuerst, Bytefolge big-endian) in echtem Betrieb |
| 4 | Referenzleistung stimmt | `referenz_w` entspricht der installierten Leistung der Anlage in Watt (bei PV: Modulleistung Wp; bei BHKW/Biogas: installierte elektrische Leistung des Generators) - nicht 0, nicht erfunden |
| 5 | Vorgabe wirkt | luox schreibt einen Prozentwert < 100 auf `vermarkter_vorgabe_pct`; die SPS bekommt einen Koppelbild-Wunsch `limit_w` mit Grund `vertrag` und begrenzt wirklich (PS-D Stufe 4/5) |
| 6 | Lebenszeichen/Watchdog | luox schreibt `lebenszeichen` im erwarteten Takt; bleibt es aus, geht die Vorgabe nach der Frist in den Ruhewert (100 %) - F8 bleibt dabei offen (vorläufig `ausnahme_0x0b`), **diese Probe ist die Gelegenheit, luox nach dem tatsächlichen Verhalten bei veralteten Werten zu fragen** |
| 7 | Keinen Einbaubeleg schicken | an dieser Anlage geht KEINE Einbaubeleg-/Inbetriebnahme-Mail an luox - luox braucht sie seit Wochen nicht mehr und meldet den Fernsteuerbarkeitsnachweis selbst an den Netzbetreiber |
| 8 | Box-Tausch (falls im Testlauf getauscht wird) | dasselbe Zertifikat bleibt gültig und wandert mit der neuen Box, kein neuer Zugang nötig (luox-Bestätigung F15) |

Was diese Liste NICHT beantwortet, bleibt offen und geht als Rückfrage an luox: die erlaubten VPN-Gegenstellen/Zertifikatserneuerung (Rest von F1), die Bezugsgröße der Vorgabe F5 (vorläufig `einspeisung_netzpunkt`), die feste Grenze in Register 4 ohne Netzbetreiber-Signal F7, und das Verhalten bei veralteten Werten F8 (Prüfung 6).

## Einstellungen

`/home/voltpilot/konfig`, eine Angabe je Zeile in der Form `schluessel = wert`.
Die Datei wird gelesen, nie ausgeführt.
`install.sh` legt sie nur an, wenn sie fehlt, und setzt darin nur `local_dir`, `arch`, `enabled` und bei Bedarf `programm_dir`.
Weitere Einstellungen der Box (wie in `edge-app/.env.example`) stehen als Zeilen `env = NAME=wert`.
Eine Änderung wirkt nach `/etc/init.d/vp-edge-industrie restart`.

Zwei Dinge sind nicht einstellbar:

- **Der Port des Modbus-Datenspiegels ist fest 1502.**
  Auf 502 sitzt der Modbus-Server der SPS.
  Der Datenspiegel bleibt ab Werk aus; eingeschaltet lauscht er auf 1502, und die Web-App nennt denselben Port.
- **Die Modellangabe kommt vom Gerät.**
  Das Dienst-Skript fragt `/etc/config-tools/get_coupler_details order-number` ab; daraus wird „WAGO 750-8212“ in der Geräteliste.
  Antwortet das Werkzeug nicht, nennt die Box, was das Gerät sonst über sich sagt (`/proc/device-tree/model`), und rät nichts.

## Ports

| Port | Wofür | Erreichbar |
|---|---|---|
| 8484 | lokale Web-App | im Netz des Geräts |
| 8887 | OCPP, nur wenn Ladesäulen angebunden sind | im Netz des Geräts |
| 1883 | lokaler Bus | nur auf dem Gerät selbst (127.0.0.1) |
| 1502 | Modbus-Datenspiegel, ab Werk aus | im Netz des Geräts, wenn eingeschaltet |
| 2222, 8484 im Tunnel | SSH und Web-App für die Fernwartung (`vp-wartung`) | nur im Wartungstunnel, auf keiner Netzbuchse |
| 443, 11740 im Tunnel | Web-Oberfläche und CODESYS des Geräts, durchgereicht von `vp-wartung` | im offenen Fenster für das Techniker-Netz; am Gerät selbst belegt sie die Firmware |

80, 443, 8080 und 8081 belegt die WAGO-Firmware, 502 die SPS.
Ob 8484, 8887, 1883 und 1502 am Gerät wirklich frei sind, zeigt PS-P5.

## Updates

Dasselbe Protokoll wie Edge Light ([Updates](../edge-light/docs/boot-und-updates.md)): Das Programm prüft Manifest und Signatur, lädt die Fassung in den RAM, der Loader tauscht beim nächsten Start, die neue Fassung läuft zehn Minuten zur Probe und wird behalten oder zurückgenommen.
Edge Industrie hat eine eigene Release-Linie `edge-industrie-JJJJ.MM.N` (Lauf `.forgejo/workflows/edge-industrie-release.yaml`, Bau `scripts/release.sh`).
Jede Fassung trägt genau ein Programm `vp-edge-industrie:linux/arm`, angehängt als `vp-edge-industrie-linux-arm` samt `.gz`; ihr Manifest gilt nur für das Backend `industrie`.
Dazu hängt der Lauf an, was der Werkstatt-Dienst beim Einrichten eines Geräts auflegt: den Skriptstand `edge-industrie-skripte.tar.gz` (`install.sh`, `wartung.sh`, `fernlauf.sh`, `files/`; `scripts/skripte-paket.py`) und das Tunnel-Programm `vp-wartung-linux-arm`.
Ihre Prüfsummen stehen signiert im Manifest, als eigene Felder `skripte` und `wartung` und nie als Bestandteil des Updates: Ein unbekannter Bestandteil ließe Boxen die ganze Fassung zurückstellen.
Die Box meldet sich als `industrie` und bekommt nur Fassungen dieser Linie; ein Edge-Light- oder Docker-Release stellt sie zurück, und das Portal bietet es ihr gar nicht erst an.
Signiert und registriert wird erst mit der Repo-Variable `EDGE_INDUSTRIE_SIGNIEREN=true`.
Für `install.sh` liegt das Programm als `edge-industrie/dist/vp-edge-industrie-linux-arm`; auf dem Gerät heißt es `vp-edge-industrie`.

**Ohne Kundenkonto** holt ein Gerät kein Update aus der Cloud.
Dann spielt der Werkstatt-Dienst die neueste Fassung durch den Wartungstunnel auf ([Vertrag](../docs/contracts/werkstatt-fernlauf-v1.md#zwei-geräte-eine-linie-je-gerät)): `install.sh` wie an der Werkbank, davor und danach `fernlauf.sh`.

```bash
edge-industrie/fernlauf.sh root@<adresse> sichern <sicherung.tar.gz>   # was install.sh schreibt, in eine Datei auf diesem Rechner
edge-industrie/fernlauf.sh root@<adresse> neustart                     # nur /etc/init.d/vp-edge-industrie restart
edge-industrie/fernlauf.sh root@<adresse> zurueck <sicherung.tar.gz>   # Sicherung einspielen, Dienst starten
```

`fernlauf.sh` startet nie das Gerät neu und fasst weder die SPS-Laufzeit noch den Wartungstunnel an.
Die Sicherung enthält Loader, Dienst-Skript mit seinem Start-Link, Einstellungen, Vertrauens-Set, Stand und bestätigte Fassung; Identität, Referenz und Tunnel stehen nie darin.
`zurueck` prüft das Archiv auf dem Gerät, bevor es den Dienst anhält: Ein unlesbares, unvollständiges oder fremdes ändert nichts.
Das Skript gehört zum signierten Skriptstand; eine Fassung, die es nicht mitbringt, spielt der Fernlauf nicht auf.

Ein Update tauscht nur das Programm.
**Loader und Dienst-Skript ändern sich nur durch `install.sh`:** Das Loader-Selbstupdate der Mango gibt es auf dem PFC200 nicht.
Das Programm sucht den Loader am Pfad der Mango, findet dort keinen und schreibt nichts.
Die Firmware des PFC200, die CODESYS-Laufzeit und das SPS-Programm werden nie von selbst getauscht.

Der Loader trägt zwei Marken:

- `PFC_LOADER_STAND`: der Stand von Loader und Dienst-Skript des PFC200; bei jeder Änderung an einem der beiden erhöhen.
- `ABGLEICH_MANGO_STAND`: der `LOADER_STAND` des Mango-Loaders, mit dem die gemeinsamen Funktionen abgeglichen sind.

Die Funktionen des Update-Protokolls stehen im Loader des PFC200 wortgleich wie im Mango-Loader.
`edge-industrie/scripts/loader-abgleich.sh` (Teil von `edge-light/scripts/test.sh`) scheitert, sobald eine davon abweicht oder der Mango-Loader einen neuen Stand trägt.

## Firmware-Update

Ein Update der WAGO-Firmware (WUP-Datei über WBM oder WAGOupload, darin ein RAUC-Bündel) schreibt die Wurzel neu.
Was es trägt, steht in den Hooks des Bündels (pfc-firmware-sdk-G2, Tag FW30-V04.08.09, `shared_public/fwupdate/rauc_bundle_conf/update/hooks`):

| Bleibt | Kommt neu |
|---|---|
| `/home` (eigene Partition, `slot-home-install` kopiert sie), also alles unter `/home/voltpilot`: Identität, Referenz, Fassung, Einstellungen, Tunnel-Schlüssel und -Einstellungen | `/etc/init.d/vp-*` und ihre Start-Links `/etc/rc.d/S99_vp-*` |
| Benutzer und Passwörter (`settings_backup_accounts`), `voltpilot` mit derselben uid | `/root`: kein Hook trägt es, auch nicht `/root/.ssh/authorized_keys` |
| die Einstellungen der Firmware (`settings_backup`), darunter die des Check-System | alles andere unter `/etc` |

Den Weg über ein Update bietet die Firmware selbst.
Das Check-System nennt in `/etc/check-system/configuration` Prüfungen als `CUSTOM_TEST[n]=<pfad>`, und seine Sicherung (`settings_backup_checksys`, in FW22 bis FW32 gleich) nimmt jede dieser Dateien mit Pfad und Inhalt mit und legt sie im neuen System an ihren Pfad zurück, ausführbar für root.
`install.sh` und `wartung.sh` tragen dort den Start-Link von `vp-wurzel` ein:

```
# VoltPilot: Start-Link von vp-wurzel, so traegt die Firmware ihn ueber ein Update; als Pruefung ohne Wirkung # vp-wurzel
CUSTOM_TEST[99]=/etc/rc.d/S99_vp-wurzel # vp-wurzel
```

1. `install.sh`, `wartung.sh` und `fernlauf.sh … zurueck` rufen zum Schluss `vp-wurzel merken`.
   Das legt das Abbild an: die vorhandenen Dienst-Skripte `vp-edge-industrie`, `vp-wartung`, `vp-vermarkter` und `vp-wurzel` und ihre Start-Links, in `/home/voltpilot/wurzel`.
   Dazu kommen der eigene Start-Link und die zwei Zeilen.
   Gibt es keinen der Dienste mehr, baut es sich selbst ab.
2. Im alten System sichert die Firmware ihre Einstellungen, darin den Start-Link von `vp-wurzel` mit dem Inhalt des Skripts.
3. Beim ersten Start des neuen Systems spielt sie die Einstellungen zurück; `/etc/rc.d/S99_vp-wurzel` liegt dann als Datei da.
   Danach startet das Gerät neu.
4. Beim nächsten Start führt `run-parts` die Start-Links aus, `S99_vp-wurzel` als letzten.
   `vp-wurzel start` legt aus dem Abbild zurück, was in `/etc` fehlt, und macht aus der Datei wieder den Link.
   Die zurückgelegten Dienste startet es selbst, denn `run-parts` hatte seine Liste schon vorher festgelegt.
   Fehlt nichts, tut es nichts.

Rechte und Grenzen:

- Skript, Start-Link, Einstellungszeilen und Abbild gehören root.
  Das Abbild liegt in `/home/voltpilot/wurzel` (0700) unter `/home/voltpilot` (root, 0755); `voltpilot` kann es weder lesen noch umbenennen.
- Zurückgelegt werden nur die vier bekannten Dienst-Skripte und Links auf sie.
  Das geschieht nur, wenn `/home`, `/home/voltpilot`, `wurzel`, `init.d` und `rc.d` root gehören und sonst niemand schreiben darf; sonst legt `vp-wurzel` nichts zurück und schreibt den Grund ins syslog (Marke `vp-wurzel`).
- Das Check-System prüft nur mit seinem Watchdog (ab Werk aus, `/etc/rc.d/disabled/S99_watchdog`) und dann nur `CUSTOM_TEST[1]` bis `[Anzahl]`, also nie Index 99.
  Ohne Befehl aufgerufen endet `vp-wurzel` sofort mit Erfolg.
  Bei jedem Start liest die Firmware die Datei mit bash (`logbootevent`); die zwei Zeilen sind ein Kommentar und eine Zuweisung.
- Wer beim Update die Übernahme der Einstellungen abwählt, bekommt weder Benutzer noch Eintrag zurück, und nichts startet von selbst.
  Dann wie vor diesem Stand `install.sh` und `wartung.sh <adresse>` an der Werkbank, ohne `key`: Der Tunnel-Schlüssel liegt noch unter `/home`.
- Die dauerhaften Schlüssel von root (`/root/.ssh/authorized_keys`) trägt `vp-wurzel` nicht.
  Nach einem Update gilt im Tunnel ein Fenster-Schlüssel aus dem Portal; an Port 22 gilt das Passwort.
  Am Test-PFC200 so belegt: Nach dem Update fehlte `/root/.ssh`, die Anmeldung durch den Tunnel gelang mit dem Fenster-Schlüssel.
- `wartung.sh abbauen` nimmt den Tunnel aus dem Abbild.
  Das Aufräumen der Werkstatt (`befehlAufraeumen`) entfernt `vp-wurzel`, Abbild und Zeilen mit dem Rest.
- `status` von `vp-wurzel` und `wartung.sh <ziel> status` zeigen, ob das Abbild dem Stand in `/etc` gleicht (`gleich=ja`).

## Was belegt ist

```bash
VP_INDUSTRIE_VERSION=edge-industrie-2099.01.0 edge-industrie/scripts/build.sh   # ein Release-Name: die Probe erzeugt dazu ein Manifest
edge-industrie/test/install-probe.sh        # install.sh, Dienst und Loader mit dem echten ARMv7-Programm
edge-industrie/test/update-probe.sh         # das Update im Loader: dieselben Fälle wie boot-update-probe.sh der Mango
edge-industrie/scripts/loader-abgleich.sh   # Loader wortgleich mit dem Mango-Loader; läuft in edge-light/scripts/test.sh
edge-industrie/scripts/build-wartung.sh      # das Tunnel-Programm für ARMv7
edge-industrie/test/wartung-probe.sh        # wartung.sh, Dienst und vp-wartung gegen einen Wartungsserver im Kleinen
edge-industrie/test/fernlauf-probe.sh       # fernlauf.sh mit install.sh: sichern, neue Fassung, Neustart nur des Dienstes, Rücknahme
edge-industrie/test/hochlast-probe.sh       # eine Hochlastzeit ohne Cloud mit dem ARMv7-Programm unter qemu-arm (Debian-Container, mit Netz für die Pakete)
```

Die Proben außer `hochlast-probe.sh` laufen in `busybox:1.34.1-glibc` für `linux/arm/v7` mit BusyBox-Init als erstem Prozess; die ersten beiden und die des Fernlaufs ohne Netz, die des Wartungstunnels an einem eigenen Docker-Netz mit der Gegenstelle.

| Probe | Belegt |
|---|---|
| `install-probe.sh` | `install.sh` verweigert vor dem ersten SSH-Aufruf, was nicht passt, und ändert nichts, wenn dem Gerät ein Werkzeug fehlt. Ablage, Eigentümer und Schreibschutz stimmen. Das echte Programm läuft als `voltpilot` mit `nice 10`, meldet „WAGO 750-8212“ und `arm` und ist update-bereit. Der Datenspiegel ist aus und lauscht eingeschaltet auf 1502, nichts auf 502. Der Dienst startet das Programm nach einem Absturz nach 10 s neu, beendet es geordnet und startet nach „Strom aus“ von selbst. Ein zweiter Aufruf von `install.sh` erhält Einstellungen und Kennung. Trägt `/tmp` `noexec`, läuft das Programm aus dem Flash. Nachgestelltes Firmware-Update: Die Wurzel ist neu, `/home` und Benutzer bleiben, das Check-System wird mit dem Stand-in seiner Sicherung gesichert und zurückgespielt. Danach liegen Dienst-Skripte und Start-Links zeichengleich wieder da, und das Programm antwortet mit derselben Kennung; der nächste Start legt nichts zurück. bash liest die Datei des Check-System mit den zwei Zeilen |
| `update-probe.sh` | Als Benutzer `voltpilot`: Gut-Fall mit Behalten; Probestart scheitert; drei Abstürze; keine Cloud bis zur Frist; Selbsttest durchgefallen; Fälschung im RAM; Strom weg in der Probe; Strom weg beim Tausch mit Nachladen genau dieser Fassung; Obergrenze der Marken im Flash. Mit dem echten Programm: Probestart, Urteil „offen“ ohne Cloud, Rücknahme mit dessen Grund, geordnetes Ende auf TERM. Kein Loader-Selbstupdate, auch wenn das Programm am Pfad der Mango schreiben dürfte |
| `wartung-probe.sh` | Mit dem echten ARMv7-Programm `vp-wartung` gegen einen Wartungsserver im Kleinen (echtes WireGuard, Schlüsselausgabe nach Vertrag), der Server unter seinem Namen erreicht: `wartung.sh` verweigert vor dem ersten SSH-Aufruf, was nicht passt, und ändert nichts, wenn dem Gerät ein Werkzeug fehlt. Der Schlüssel der Box entsteht auf dem Gerät, nur für root, und steht in keiner Ausgabe. Das Programm läuft als root mit `oom_score_adj` 300. 2222 und 8484 lauschen auf keiner Netzbuchse und sind über das Netz nicht erreichbar, im Tunnel schon; 443 und 11740 des Geräts sind im Tunnel offen, mit `VP_SERVICE_GERAET=zu` nicht. Ohne Fenster abgewiesen; dauerhafter Schlüssel; Zeile mit Optionen gilt nicht; der Server zeigt den Host-Schlüssel des Geräts; Terminal; SIGHUP nicht ignoriert. Fenster-Schlüssel: Anmeldung, Ende der Sitzung mit dem Schlüssel, die dauerhafte bleibt; Ereignisliste ohne Schlüssel. Frist ohne Server. Web-App im Tunnel. Neustart des Programms nach 10 s, wachsende Pause bei sofortigem Ende. Nach „Strom aus“ startet der Dienst von selbst, kein Fenster-Schlüssel überlebt. Nach einem nachgestellten Firmware-Update steht der Tunnel von selbst wieder, mit demselben Schlüssel und derselben Adresse. Gleiche Werte fassen den Tunnel nicht an; `wartung.sh` durch den Tunnel selbst; `abbauen` lässt nichts zurück, auch nicht `vp-wurzel` und seine Zeilen, und `/etc` wie vorher |
| `fernlauf-probe.sh` | Mit den echten `install.sh`, `fernlauf.sh`, Dienst-Skript und Loader, Programme als Attrappe: `fernlauf.sh` verweigert, was nicht passt, vor dem ersten SSH-Aufruf. `sichern` holt genau, was `install.sh` schreibt, ohne Identität, Referenz und Tunnel, und hinterlässt nach einem Fehler keine Datei. Nach `install.sh` mit einer neuen Fassung startet `neustart` nur den Dienst: Das Gerät startet nicht neu, und die Prozesse, die für SPS-Laufzeit und Tunnel stehen, behalten ihre Nummer. `zurueck` stellt jede gesicherte Datei Byte für Byte mit Eigentümer und Rechten wieder her, die alte Fassung läuft wieder; ein kaputtes, unvollständiges oder fremdes Archiv ändert nichts; ein Gerät ohne Edge Industrie wird verweigert. Nach `zurueck` trägt das Abbild von `vp-wurzel` wieder das zurückgespielte Dienst-Skript. |

**Was der Container nicht belegt:** alles, was von der echten Firmware abhängt.
Er hat keine SPS-Laufzeit, kein WBM, keine Firewall, kein echtes `get_coupler_details`, keinen echten Flash und rechnet unter Emulation.

**Am Test-Gerät belegt (20.11.2026, Firmware 03.10.08(22), Kern 5.15.19-rt29, Dropbear 2022.82), nur der Wartungstunnel:**
`vp-wartung` lief dort einmal für gut zwei Minuten aus einem Ordner unter `/tmp`, mit eigenen Einstellungen und einem eigenen Schlüssel, gegen `vp-wartung-gegenstelle` auf dem Rechner am selben Kabel; danach war der Ordner wieder weg.
Eingerichtet wurde nichts: kein Dienst, kein Start-Link, nichts unter `/home` oder `/etc`.

| Was | Befund |
|---|---|
| Das ARMv7-Programm startet auf dem echten Kern neben der SPS-Laufzeit | ja; 12,9 MB Arbeitsspeicher (VmRSS und VmHWM), 10 Threads, 0,0 % Rechenzeit in `top` neben `codesys3` |
| Host-Schlüssel | `vp-wartung hostschluessel` nennt dieselben Fingerabdrücke wie `ssh-keyscan` am Dropbear des Geräts (ECDSA nistp521 und RSA); der Server im Tunnel zeigte den ECDSA-Schlüssel |
| Befund am Gerät, behoben | Dropbear 2022.82 speichert den privaten ECDSA-Wert ungekürzt (Datei mit 243 statt 242 Byte); der erste Stand des Programms las den Schlüssel deshalb nicht und hätte im Tunnel nur RSA gezeigt. `hostkey` kürzt jetzt auf die Ordnung der Kurve und prüft den Punkt (Test `TestECDSAMitUngekuerztemWert`) |
| Am Gerät lauscht | ein UDP-Socket des Programms, kein TCP-Port (`netstat`) |
| Anmeldung im Tunnel | als root (`uid=0`), Shell `/bin/bash`, Heim `/root` aus `/etc/passwd`; Terminal `/dev/pts/0`; SIGHUP nicht ignoriert |
| Fenster-Schlüssel | ohne Fenster abgewiesen; nach dem Öffnen Anmeldung als `fenster`; nach dem Schließen endete die offene Sitzung innerhalb von 3 s, die mit dauerhaftem Schlüssel blieb; Ereignisliste mit Zugang, Fingerabdruck und Grund, ohne Schlüssel |
| Ende | `SIGTERM` beendete das Programm in 1 s, die offene Sitzung mit dem Grund „das Tunnel-Programm endet“ |

Nicht belegt bleibt am Gerät: `wartung.sh` selbst, der Dienst und sein Start beim Hochfahren, der echte Wartungsserver, die Uhr nach einem Neustart.
Rohausgaben: `firstmate/data/vp-pfc200-s3-werkstatt/geraetetest-vp-wartung.md`.

**Am Test-Gerät belegt (07.12.2026, Firmware 04.08.09(30), BusyBox 1.37.0): ein Firmware-Update nachgestellt, ohne die Firmware anzufassen.**
Eingespielt war Release `edge-industrie-2026.12.0` mit `install.sh` und `wartung.sh` dieses Stands; der Tunnel blieb mit denselben Werten unverändert.

| Was | Befund |
|---|---|
| Nach dem Einspielen | Abbild mit `vp-edge-industrie`, `vp-vermarkter`, `vp-wartung` und den drei Start-Links, root 0700. bash der Firmware liest die Datei des Check-System: `CUSTOM_TEST[1]` wie ab Werk, `[99]` ist der Start-Link; `check_system.sh` prüfte davon nur `[1]` und `[2]`. `voltpilot` kann das Abbild nicht lesen und nicht umbenennen und weder `vp-wurzel` noch die Datei ändern |
| Sicherung | das echte `settings_backup_checksys backup` nahm `/etc/rc.d/S99_vp-wurzel` mit dem ganzen Skript mit |
| Nachgestellt | Dienste angehalten, Dienst-Skripte und Links entfernt, Check-System ab Werk, dann das echte `settings_backup_checksys restore`: `/etc/rc.d/S99_vp-wurzel` lag als Datei da (root, 0744), sonst nichts von VoltPilot |
| Neustart | nach etwa 80 s liefen Edge Industrie (`edge-qdtaj8c`, `edge-industrie-2026.12.0`), `vp-vermarkter` und der Tunnel (10.10.16.11, Handshake und Antwort des echten Wartungsservers). Dienst-Skripte und Links waren zeichengleich wie vorher; Schlüssel der Box, Identität und Referenz blieben unberührt (Zeitstempel 04.12.). Das syslog nennt, was `vp-wurzel` zurücklegte und startete; ein zweites `vp-wurzel start` tat nichts |
| Update FW22 → FW30 (06.12.2026) | die drei Dateien, die `settings_backup_checksys restore` schreibt (`configuration`, `custom_test_example.sh`, `watchdog.conf`), tragen die Zeit des Updates, die übrigen des Check-System die des Abbilds: Die Firmware hat das Check-System über dieses Update getragen |

Rohausgaben: `firstmate/data/vp-industrie-fw-update-ueberleben/geraet/`.

**Am Test-Gerät belegt (07.12.2026): ein echtes Firmware-Update mit diesem Stand.**
Das Update-Paket `PFC-G2-Linux_update_V040809_30_rb45af5c7a3.wup` der Werkstatt-Freigabe (Prüfsumme wie dort, 04.08.09(30) auf 04.08.09(30)) lief durch den Wartungstunnel mit dem Update-Werkzeug der Firmware, in der Reihenfolge des Werkstatt-Schritts `firmware`: `fwupdate activate --keep-application`, Bündel nach `/tmp/fwupdate`, `fwupdate start`. Die Einstellungen wurden übernommen.

| Was | Befund |
|---|---|
| Update | Sicherung ohne Fehler, neues System 1 statt 2, zwei Neustarts. Nach etwa 7 min lief das neue System, noch unbestätigt |
| Im neuen System, vor der Bestätigung | `vp-wurzel` legte die vier Dienst-Skripte und drei Links zurück und startete die Dienste (syslog). Edge Industrie antwortete (`edge-qdtaj8c`, `edge-industrie-2026.12.0`), `vp-vermarkter` lief, der Tunnel unter 10.10.16.11 mit Handshake und Antwort der Schlüsselausgabe. Dienst-Skripte zeichengleich; Schlüssel der Box, Identität und Referenz unberührt (Zeitstempel 04.12.) |
| root | `/root/.ssh` fehlte im neuen System; die Anmeldung durch den Tunnel gelang mit dem Fenster-Schlüssel eines offenen Fensters aus dem Portal |
| Bestätigt | `fwupdate finish` im Fenster von 10 min: Zustand `finished`, die Anwendung der SPS blieb (`keep runtime application: true`), die Laufzeit läuft wieder |
| Neustart danach | alles wie vorher über die Start-Links; `vp-wurzel` legte nichts zurück |

Beim Zurückspielen der Einstellungen meldete die Firmware einen Fehler am Parameter `webserver-certificate`, wie schon beim Update vom 06.12.; VoltPilot berührt diesen Parameter nicht.
Rohausgaben: `firstmate/data/vp-industrie-fw-update-ueberleben/wup-test/`.

## Annahmen über die Firmware

Jede Annahme ist so gebaut, dass `install.sh` oder der Dienst sie am Gerät prüft und einen Fehler nennt, statt still etwas Falsches zu tun.
Die Prüfsteine PS-P… sind die des PFC200-Konzepts (Abschnitt 7, „Prüfsteine am Test-PFC200“).

| Annahme | Was geschieht, wenn sie nicht stimmt | Prüfstein |
|---|---|---|
| SSH als root; `su`, `adduser` oder `useradd`, `sha256sum`, `gzip`, `awk`, `sed`, `logger`, `nice`, `df` sind vorhanden | `install.sh` nennt, was fehlt, und ändert nichts | am Test-PFC200 gelesen (20.11.2026, Firmware 03.10.08(22)): alle da; `gunzip` fehlt dort, `gzip` 1.10 und `zcat` sind da. Installer und Loader packen deshalb mit `gzip -d` aus; beide Proben entfernen `gunzip` im Container |
| `su -s /bin/sh voltpilot -c ...` wechselt als root ohne Passwort zum Benutzer | `install.sh` prüft es durch einen echten Wechsel und bricht sonst ab | PS-P3 (Zusatz unten) |
| `get_coupler_details order-number` antwortet mit der Bestellnummer in einer Zeile | die Modellangabe fällt auf `/proc/device-tree/model` zurück; das Programm läuft | PS-P3 |
| Der Kern kennt `vfpv3`; das Programm ist für ARMv7 mit Gleitkomma-Einheit gebaut (`GOARM=7`) | das Programm startet nicht; der Loader meldet es und versucht es weiter | PS-P3, PS-P6 |
| `/home` liegt auf der Datenpartition und hat Platz für die gepackte Fassung (etwa 6 MB, beim Update kurz das Doppelte) | das Kopieren scheitert oder die Prüfsumme auf dem Gerät stimmt nicht; `install.sh` bricht ab, bevor die Fassung gilt | PS-P4 |
| `/tmp` liegt im RAM und startet Programme | `install.sh` prüft es durch einen echten Start und legt das Programm sonst nach `/home/voltpilot/programm`; liegt `/tmp` nicht im RAM, ist `ram_dir` anzupassen | PS-P4 |
| Neben der Laufzeit bleiben etwa 27 MB RAM frei (15 MB entpacktes Programm plus 12 MB Reserve; während eines Updates mehr) | der Loader startet nicht und nennt den gemessenen Wert und die Schwelle | PS-P4, PS-P6 |
| 8484, 8887, 1883 und 1502 sind frei | das Programm meldet den belegten Port im Protokoll; `web_addr` und `bus_addr` sind einstellbar | PS-P5 |
| Die Firmware startet beim Hochfahren jedes `/etc/rc.d/S*` mit `start`; `S99_` kommt nach dem Netz | der Dienst startet nicht von selbst; der Name des Links ist mit `VP_PFC_RC_LINK` wählbar, fehlt `/etc/rc.d`, sagt `install.sh` das | PS-P7, PS-P15 |
| `wget` oder `curl` des Geräts kann HTTPS und kennt die Wurzeln, denen das Portal vertraut | betrifft nur das Nachladen der bestätigten Fassung nach Strom weg beim Tausch; der Loader meldet „kein startbares Programm“ und versucht es weiter | PS-P3 (Zusatz unten) |
| `syslogd` läuft; `logger` schreibt dorthin | das Protokoll fehlt; `status` und `/health` antworten weiter | PS-P7 (Zusatz unten) |
| Der Dropbear des Geräts hält seine Host-Schlüssel unter `/etc/dropbear/dropbear_ecdsa_host_key` und `dropbear_rsa_host_key`, im Dropbear-Format | am Test-Gerät so gelesen (20.11.2026, unten); liest `vp-wartung` eine vorhandene Datei nicht, nennt `wartung.sh` den Grund und richtet nichts ein | belegt für Firmware 03.10.08(22) |
| Dauerhafte SSH-Schlüssel von root stehen in `/root/.ssh/authorized_keys` | im Tunnel gilt sonst kein dauerhafter Schlüssel; `status` nennt die Zahl | am Test-Gerät so gelesen |
| Das Gerät erreicht den Wartungsserver ausgehend über UDP 51820 und löst seinen Namen auf | kein Handshake; `status` sagt es, das Programm versucht es weiter und löst den Namen neu auf | Werkstatt-Lauf |
| Die Uhr des Geräts steht nicht hinter dem letzten Handshake (WireGuard verwirft ältere Zeitstempel) | kein Handshake, bis die Uhr gestellt ist; Fristen der Fenster-Schlüssel hängen nicht an der Uhr | Werkstatt-Lauf (Zeitabgleich) |
| Ein Firmware-Update lässt `/home/voltpilot`, die Benutzer und die Einstellungen des Check-System stehen, die Wurzel nicht; die Sicherung des Check-System trägt jede Datei aus `CUSTOM_TEST` | ohne die Einstellungen (beim Update abgewählt) fehlen Dienst-Skripte und Links: `install.sh` und `wartung.sh` erneut; liest die Firmware die Prüfungen anders, fehlt nach dem Update `S99_vp-wurzel`, und `vp-wurzel status` sagt `start=fehlt` | PS-P17: an der Quelle belegt (Hooks FW30, `settings_backup_checksys` FW22 bis FW32 gleich). Update FW22 → FW30 am Test-PFC200 (06.12.2026): `/home/voltpilot` und `voltpilot` blieben, die drei Dienst-Skripte und Links fehlten; die drei Dateien, die die Sicherung des Check-System zurückschreibt, tragen die Zeit des Updates. Echtes Update FW30 auf FW30 mit diesem Stand am Test-PFC200 (07.12.2026): Dienste und Tunnel kamen von selbst ([Belege](#was-belegt-ist)) |
| `/etc/init.d/openvpn` der Firmware startet und stoppt einen einzelnen Tunnel über `start <name>`/`stop <name>` (PID `/run/openvpn/<name>.pid`, Status `<name>.status`) | `vp-vermarkter status` sagt `openvpn=steht`; der Wächter versucht es weiter | an der Quelle belegt (pfc-firmware-sdk-G2, `projectroot/etc/init.d/openvpn`, FW22 und FW24); am Gerät PS-D11 |
| Das Firmware-OpenVPN ist ohne iproute2 gebaut (Netlink) und kennt `pull-filter`, `remote-cert-tls` (OpenVPN 2.5) | der Tunnel startet nicht; syslog (Marke `ovpn-vp-vermarkter`) nennt die Zeile | an der Quelle belegt (`rules/openvpn.make`: `--disable-iproute2`, openvpn 2.5.x); am Gerät PS-D11 |
| Die Geräte-Firewall lädt `/var/run/firewall/iptables/default/*` mit `iptables-restore -n` nach - ein- wie ausgeschaltet | nach einem Firewall-Neuaufbau fehlte die Umleitung, bis der Wächter sie neu setzt (höchstens 10 s); `status` sagt `umleitung=fehlt` | an der Quelle belegt (`ipfirewall.sh`: `set_dynamic_default`; WAGOs eigener Docker-Hook nutzt denselben Weg); am Gerät PS-D12 |

## Handgriffe für Stufe 0

Stufe 0 misst am Test-Gerät, bevor dort etwas eingerichtet wird: acht Prüfsteine, nur lesen.
`<pfc>` ist die Adresse des Test-Geräts.
Die Befehle sind Vorschläge aus den Unterlagen und gewöhnlichem Linux; am Gerät belegt ist keiner.

| # | Handgriff | Festhalten |
|---|---|---|
| PS-P1 | Gerät im Werkszustand an ein Netz mit DHCP stecken und einschalten | Adresse, Name, MAC, Sekunden bis dahin; antwortet `https://<pfc>/wbm` |
| PS-P2 | Schalter auf STOP, Reset länger als 8 s drücken | SYS blinkt orange; 192.168.1.17 antwortet; nach einem Neustart wieder weg |
| PS-P3 | Befehl unten | SSH als root möglich; Firmware-Stand, Kern, Modellzeile, `vfpv3`, Bestellnummer |
| PS-P4 | Befehl unten | freier RAM mit laufender Laufzeit; freier Platz der Datenpartition; ob `/tmp` im RAM liegt und `noexec` trägt |
| PS-P5 | Befehl unten | jeder Port mit Programm und Adresse |
| PS-P7 | Befehl unten | Startreihenfolge, Muster der vorhandenen Skripte |
| PS-P16 | Befehl unten | vorhandene Update-Werkzeuge der Firmware (für diesen Stand nur Auskunft) |
| PS-P20 | Befehl unten | WireGuard im Kern, ja oder nein (für diesen Stand nur Auskunft) |

```bash
# PS-P3: wer ist das Gerät, und was kann es
ssh root@<pfc> 'cat /etc/REVISIONS; uname -srm; cat /proc/device-tree/model; grep -E "model name|Features|Hardware" /proc/cpuinfo; /etc/config-tools/get_coupler_details order-number'
# PS-P4: Platz, und ob /tmp im RAM liegt und noexec trägt
ssh root@<pfc> 'free -m; df -h; mount; head -5 /proc/meminfo'
# PS-P5: was lauscht ab Werk
ssh root@<pfc> 'netstat -tlnup'
# PS-P7: wo hängt ein eigener Dienst
ssh root@<pfc> 'cat /etc/inittab; ls -la /etc/rc.d /etc/init.d'
# PS-P16: Update-Werkzeuge der Firmware
ssh root@<pfc> 'ls /etc/config-tools | grep -i -E "fw|firmware|update|image|backup"; rauc status 2>&1 | head -20'
# PS-P20: WireGuard im Kern
ssh root@<pfc> 'modprobe wireguard; ip link add vp-t type wireguard && echo kern_ja; ip link del vp-t; ls /dev/net/tun'
```

Zusätze für diesen Stand, im selben Besuch:

```bash
# Werkzeuge, die install.sh und der Dienst brauchen (jede Zeile "fehlt: ..." ist ein Befund)
ssh root@<pfc> 'for w in su adduser useradd sha256sum gzip awk sed grep cut tr head tail logger nice id chown df wget curl; do command -v $w >/dev/null || echo "fehlt: $w"; done; busybox | head -n 1; ls -l "$(command -v su)"'
# Nachladen: kann das Gerät das Portal über HTTPS erreichen
ssh root@<pfc> 'wget -q -T 20 -O /dev/null https://portal.voltpilot.de/api/v1/edge/trust-set/trust-set.json && echo https_ja'
# Protokoll: wohin schreibt logger
ssh root@<pfc> 'logger -t vp-probe hallo; ps | grep -i [s]yslog; grep -l vp-probe /var/log/* 2>/dev/null'
```

Festhalten: die Ausgaben als Text, dazu den Firmware-Stand.
Weicht eine Antwort von der Tabelle oben ab, wird zuerst dieser Ordner angepasst und die Probe im Container nachgezogen, dann erst eingerichtet.

## Labortest am Test-Gerät

Beschrieben, nicht ausgeführt: Das Test-Gerät ist erst mit Stufe 0 erreichbar.
Er folgt auf Stufe 0 und setzt voraus, dass deren Antworten zur Tabelle oben passen.
Der Test braucht eine Fassung `edge-industrie-JJJJ.MM.N` und für den Update-Teil eine zweite, neuere.

1. **Einrichten.**
   `VP_INDUSTRIE_MANIFEST=<release.json> edge-industrie/install.sh root@<pfc>` mit dem Programm `vp-edge-industrie-linux-arm` der Fassung in `edge-industrie/dist/`, dann `restart`.
   Erwartet: `status` nennt Dienst und Programm; im syslog steht „device detected“ mit `"model":"WAGO 750-8212","arch":"arm"`.
2. **Läuft es, und was kostet es (PS-P6).**
   Nach zehn Minuten: `ssh root@<pfc> 'for q in /proc/[0-9]*; do case "$(readlink $q/exe)" in */vp-edge-industrie/vp-edge-industrie | */programm/vp-edge-industrie) grep -E "VmRSS|VmHWM|Threads" $q/status ;; esac; done; top -bn1 | head -15; free -m; wget -qO- http://127.0.0.1:8484/health'`.
   Festhalten: RAM des Prozesses, Rechenlast neben der Laufzeit, freier RAM.
   Daraus folgen `gomemlimit` und `prozess_reserve_kb`.
3. **Geräteliste.**
   Box über `http://<pfc>:8484` koppeln.
   Erwartet im Portal unter Plattform, „Geräte & Updates“: Linie „Edge Industrie“, „WAGO 750-8212 · arm“, Loader „kennt Updates (Stufe 2)“.
4. **Kaltstart (PS-P15).**
   Strom aus, 10 s warten, Strom an.
   Festhalten: Sekunden bis SYS grün und bis `/health` antwortet; der Dienst startet von selbst, die Kennung ist dieselbe.
5. **Rücknahme.**
   Im Portal die neuere Fassung zuweisen und den Weg ins Internet trennen (am Router des Labornetzes, nicht am Gerät, damit SSH bleibt), sobald `/home/voltpilot/daten/ota/versuche` die Zeile `start` trägt.
   Erwartet: Nach zehn Minuten nimmt der Loader zurück (`zurueck ... keine Cloud-Verbindung in der Probezeit`), die alte Fassung läuft; mit Internet meldet das Portal die Rücknahme mit diesem Grund.
6. **Strom weg in der Probe.**
   Die neuere Fassung erneut zuweisen und den Strom ziehen, sobald `versuche` die Zeile `start` trägt.
   Erwartet: Die alte Fassung startet, `versuche` trägt `abbruch`; die Box versucht dieselbe Zuweisung danach von selbst noch einmal.
7. **Update mit Probe.**
   Den Versuch aus Schritt 6 laufen lassen.
   Erwartet: Die Box lädt, startet neu, läuft zehn Minuten zur Probe und behält; `versuche` trägt `ok`, die Geräteliste nennt die neue Fassung.

Während aller Schritte läuft die SPS-Laufzeit weiter; SYS bleibt grün.

Keine Aussage zu Produktsicherheit, CE oder Normkonformität des Geräts mit zusätzlicher Software.
