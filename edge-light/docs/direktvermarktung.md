# Direktvermarktung auf der Mango (Stufe 2)

Die Box ist die Direktvermarktungsschnittstelle der Anlage (Konzept `vp-direktvermarktung-konzept` d2, Entscheide E1=A, E2=A vom 25.11.2026):
ein OpenVPN-Client zum Partner und ein Modbus-TCP-Server mit der Registerbelegung des Partners, erreichbar NUR über den Tunnel.
Dieses Dokument beschreibt, was davon auf der Mango lebt, welche Dateien die Zustellung legt, und die Messwerte zu PS-D2.

## Wo was lebt

| Teil | Ort |
|---|---|
| Tunnel-Verwalter, Zustandsmaschine (§5.4), Ereignisliste | `edge-app/core/internal/vermarktertunnel` (laeuft im Agent, `agent/direktvermarktung.go`) |
| Schnittstelle (Datenspiegel mit schreibbaren Halteregistern) | `edge-app/core/internal/direktvermarkter` (Stufe 1), gebunden an `<tunnel-adresse>:502` |
| Partner-Grenze im Einspeisewaechter | `exportLimit = min(registrierte Grenze, Partner-Grenze)` am Eintritt der registrierten Grenze in `applySetpoint`; Speicher-Kaskade zuerst (`guards/exportcascade.go`, E2) |
| Tunnel-Start beim Booten | `edge-light/openwrt/files/etc/init.d/vp-vermarkter` - der Tunnel gehoert zum System, nicht zum Programm (PS-D8) |
| Firewall | fw4-Zone `vermarkter` plus `/etc/nftables.d/30-vp-vermarkter.nft` (harte Ketten: eingehend nur TCP 502 zur Tunnel-Adresse, keine Weiterleitung, ausgehend in den Tunnel nur Antworten) |
| Stand fuer die Web-App | `GET /api/direktvermarktung` auf `:8484` (Lage, Partner, Vorgabe, Grenze; nie ein Geheimnis) |

Der OpenVPN-Daemon laeuft daemonisiert mit pid-Datei (`/tmp/vp-vermarkter/`):
ein Programm-Update oder -Absturz laesst den Tunnel stehen, das neue Programm adoptiert ihn.
Die Konfiguration erzeugt die Box SELBST aus Profil und Zugang (nie die Datei des Partners im Ganzen):
`route-nopull` + `pull-filter ignore` (keine gepushten Routen, kein redirect-gateway, kein DNS), `script-security 0`, `remote-cert-tls server`, Prozess ohne Rechte nach dem Start.

## Was die Zustellung legt (Vertrag mit vp-dv-zustellung)

Solange die Zustellung aus der Cloud (Aufgabe `vp-dv-zustellung`) nicht gebaut ist, legt die Werkstatt oder ein Techniker dieselben Dateien von Hand.
Verzeichnis: `/etc/vp-edge-light/vermarkter` (Flash, uebersteht sysupgrade mit `/etc/vp-edge-light/`), alles root 0600/0700.
Masssgeblich ist der Package-Doc-Kommentar in `edge-app/core/internal/vermarktertunnel/zugang.go`; kurz:

| Datei | Inhalt |
|---|---|
| `anschluss.json` | `{"partner":"luox","referenz_wp":12000}` - Partner-Id aus dem eingebetteten Katalog und die Referenzleistung der Anlage in Watt (F6-Antwort luox 2026-12-03: installierte Leistung, bei Biogas die installierte elektrische Leistung des Generators; wie die Cloud das summiert, entscheidet sie, nicht die Box) |
| `zugang/zugang.json` | Gegenstelle (`host`, `port`, `protokoll` udp/tcp), `tls_schluessel` (`tls_crypt`/`tls_auth`/`keine`), `gueltig_bis`, `fingerabdruck` |
| `zugang/ca.pem`, `zugang/zertifikat.pem`, `zugang/schluessel.pem` | CA des Partners, Anlagen-Zertifikat, privater Schluessel |
| `zugang/tls.key` | nur bei `tls_crypt`/`tls_auth` |

Das Register-Bild, die Wortfolge (F3, von luox am 2026-12-03 bestaetigt: `little`) und die Regeln kommen NIE aus der Zustellung, sondern aus dem eingebetteten Katalog (`catalog/direktvermarkter`); die Zustellung waehlt nur den Partner.
`anschluss.json` entfernen zieht den Anschluss zurueck: Tunnel aus, Firewall-Oeffnung weg, Schnittstelle zu.
Das Loeschen der Zugangs-DATEIEN beim Rueckzug gehoert der Zustellung (Konzept §5.7 "Box loescht und quittiert") und ist hier bewusst nicht eingebaut.

Offene Annahmen von luox bleiben markiert, je genau ein Wert:
Verhalten bei veralteten Werten F8 (`bei_veraltet_laufzeit`), Bezugsgroesse der Vorgabe F5 (`vorgabe_wirkt_auf`, aufgeloeste Basis `einspeisung_netzpunkt`), Register 4 ohne Netzbetreiber-Signal F7 (`netzbetreiberOhneSignalPct` in `agent/direktvermarktung.go`), erlaubte VPN-Gegenstellen/Zertifikatserneuerung F1 (Port und Protokoll selbst sind seit der luox-Antwort 2026-12-03 geklaert: nur Modbus TCP 502, kein Ping und kein weiterer Dienst im Tunnel).

## Beweis ohne Hardware

`edge-light/test/direktvermarktung-probe.sh`: echtes `vp-edge-light` auf OpenWrt 25.12.5 im Container, echter OpenVPN-Tunnel zu einem Labor-Server, `vp-luox-sim` liest und schreibt durch den Tunnel.
Belegt PS-D3, PS-D4, PS-D16, PS-D17 sowie PS-D5/D7/D8 und die Stoerfaelle aus §5.6 (Ablauf-Frist verkuerzt ueber `VP_VERMARKTER_LEBENSZEICHEN_S`, ein NUR-kuerzender Test-Regler; `VPDV_LEBENSZEICHEN=900` faehrt die volle Frist).
PS-D9 (Speicher laedt zuerst) haengt an einem geregelten Wechselrichter und ist als Go-Test belegt (`guards/exportcascade`-Tests, `agent/direktvermarktung_test.go`); die Probe zeigt, dass die Partner-Grenze den Einspeisewaechter erreicht.
PS-D2/PS-D19 am echten Geraet (Labor-Mango, 24-h-Lauf) bleiben offen bis zur Hardware-Runde.

## Stufe 5: Wie OpenVPN auf die Box kommt (E5=A, PS-D10)

Nie aus dem Internet auf der Box.
Die Pakete (openvpn-mbedtls samt Abhaengigkeiten) sind in `edge-light/openwrt/pakete.json` mit Fassung, Pruefsumme und Quelle gepinnt - sie gehoeren zu GENAU dem OpenWrt-Abbild der Werkstatt (`WerkstattOpenWrt.MANGO`; wer das Abbild hebt, hebt die Pins im selben PR).
`edge-light/scripts/pakete-paket.py` laedt sie von den gepinnten Quellen, verwendet nur Dateien mit exakter Pruefsumme und packt sie deterministisch als Release-Anhang `edge-light-pakete.tar.gz` (`pakete/INHALT` plus die `.apk`-Dateien); `vp-ota manifest --pakete` traegt dessen Pruefsumme signiert ins Manifest (Feld `pakete`, additiv - ein aelterer Stand ignoriert es und laesst nur die Pakete weg).

Drei Wege, alle nur aus der bestaetigten Datei (`apk add --no-network --allow-untrusted`: OpenWrt signiert nur den Paket-Index, nie die einzelne `.apk`-Datei - lokal kann apk nichts selbst pruefen; die Echtheit traegt wie beim Programm allein die sha256-Kette aus dem signierten Manifest):

1. **Werkstatt** (neue Mangos): `install.sh` bekommt `VP_PAKETE`, haelt den Anhang hier und auf dem Geraet gegen `pakete.sha256` aus dem Manifest und installiert. Die Pruefung `direktvermarktung_bereit` (Vektor `docs/contracts/werkstatt-pruefungen.json`) belegt Paket samt Fassung, Startskript `vp-vermarkter`, Verwalter ohne Profil, Tunnel aus.
2. **Fernlauf** (Feldboxen ohne Zuordnung): derselbe `install.sh`-Weg durch den Wartungstunnel.
3. **Feld-Update** (zugeordnete Boxen): die Pakete-Pflege des Programms (`agent/pakete_pflege.go`) sieht am LAUFENDEN, bestaetigten Release das Manifest-Feld. Bevor sie irgendetwas laedt, prueft sie die Signaturkette der Zuweisung SELBST noch einmal gegen die eingebackene Wurzel und das Trust-Set (wie `otaVerifyTarget`; die Ablage der Zuweisung prueft nur Form und Identitaet, und die Echtheit von `pakete.sha256` darf nie an der MQTT-ACL haengen). Dann laedt sie den Anhang aus dem Portal (`/api/v1/edge/light-pakete/<sha256>`), prueft ihn gegen die signierte Pruefsumme und die `INHALT`-Liste (`internal/otapakete`) und installiert nur Fehlendes; schlaegt die Installation fehl, nimmt sie neu Hinzugekommenes zurueck und versucht es spaeter erneut. Ein ungueltig signiertes Manifest laedt und installiert nichts; ein Anhang fuer eine fremde apk-Architektur (etwa die amd64-Probe) ebenso wenig. Dasselbe gilt fuer eine andere OpenWrt-Fassung (`INHALT` `openwrt` gegen `DISTRIB_RELEASE`), auch in `install.sh`: die Kernel-Module passen nur zum Kern ihres Abbilds. Die Ruecknahme entfernt nie ein Paket, das vorher in anderer Fassung da war. Eine Box auf 25.12.5 ohne OpenVPN bekommt es deshalb nicht mehr aus einem Release mit den Pins fuer 25.12.7.

Beweis ohne Hardware: `services/werkstatt-dienst/test/box-probe.sh` (echte x86_64-Pakete, offline installiert, Pruefung bereit) und die Go-Tests von `otapakete` und `pakete_pflege`.

## PS-D2: Flash und RAM von OpenVPN

Gewaehlt: `openvpn-mbedtls` (wie Konzept §4), OpenWrt 25.12.5, Ziel `ramips/mt76x8` (`mipsel_24kc`), Stand 25.11.2026 aus dem offiziellen Paket-Feed (die heutigen Pins fuer 25.12.7 stehen in `openwrt/pakete.json`; an einem Geraet nicht nachgemessen):

| Paket | Download | installiert |
|---|---|---|
| `openvpn-mbedtls 2.7.8-r1` | 212 KB | 411 KB |
| `kmod-tun 6.12.94-r1` | 22 KB | 45 KB |
| `libmbedtls21 3.6.7-r1` (nur falls noch nicht da; `ustream-mbedtls`-Systeme haben sie) | 306 KB | 639 KB |

Zusammen 456 KB installiert (schlimmstenfalls 1,1 MB mit `libmbedtls21`) bei rund 4,5 MB freiem Flash - der Rahmen "rund 0,6 MB" aus Konzept §4 haelt.
RAM: die Container-Probe druckt `VmRSS` des OpenVPN-Prozesses in Schritt 9 (x86/arm unter Docker, Anhaltswert); die massgebliche mipsel-Zahl und `MemAvailable` unter Volllast (PS-D19) misst die Labor-Mango-Runde mit `cat /proc/<pid>/status` nach 10 Minuten Tunnel.
