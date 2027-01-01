# Schnittstellenverträge

JSON-Schemas und OpenAPI beschreiben die gemeinsamen Grenzen zwischen Portal, API, Cloud und Box. Änderungen am Vertrag müssen mit Produzenten, Konsumenten und Fixtures kompatibel sein.

```mermaid
flowchart LR
    Portal["Portal"] <-->|OpenAPI| API["API"]
    Box["Box"] <-->|"MQTT v1 / v2"| Cloud["Cloud"]
    Ingest["Ingest"] -->|"Redpanda-Ereignisse"| Writer["Writer"]
```

## Nachschlagen

| Grenze | Referenz |
|---|---|
| HTTP-API | [openapi.yaml](openapi.yaml) |
| v1-Telemetrie / Ereignis | [MQTT](mqtt-telemetry.schema.json), [telemetry.raw](telemetry-raw.event.schema.json) |
| v1-Fahrplan | [mqtt-schedule](mqtt-schedule.schema.json) |
| Status-Herzschlag: Steuerstand des Speichers | [Vertrag](speicher-steuerstand.md), [Vektoren](speicher-steuerstand-vectors.json) |
| Gesundheit des Speichers: Regel der Karte | [Vertrag](speicher-gesundheit.md), [Vektoren](speicher-gesundheit-vectors.json) |
| Status-Herzschlag: Maschinenwörter der Ladesäulen-Gründe (`note_code`, `need_kw`, Grund ab dem Einstecken, `limit_ignored`) | [Vertrag](ocpp-chargers-gruende.md), [Vektoren](ocpp-chargers-gruende-vectors.json) |
| Status-Herzschlag: Ladequelle je Säule (Echo für „Box hat übernommen“) | [Vertrag](ladepunkt-quelle-echo.md), [Vektoren](ladepunkt-quelle-echo-vectors.json) |
| Status-Herzschlag: Gerät der Box im Update-Block (Modell, Architektur, Edge-Light-Loader; Geräte & Updates G8) | [Vertrag](v2/box-geraet.md), [Vektoren](v2/box-geraet-vectors.json) |
| Störungs- und Zustandswörter der Wechselrichter und Motorsteuerungen (Box liest nur, API übersetzt in Klartext; Karte „Das Gerät meldet“) | [Vertrag](v2/geraete-stoerung.md), [Vektoren](v2/geraete-stoerung-vectors.json), [Wörter](v2/geraete-stoerung.json) |
| Status-Herzschlag: Blöcke nur bei Änderung (`bloecke`, `source_readings`, Anforderung des Portals) | [Vertrag](mqtt-status-bloecke.md) |
| Vorsprung mit Bestand je Anlage (api → Optimierer, Vorsprung-Budget NS-2 A) | [Vertrag](steuerung-vorsprung-v1.md), Tabelle `steuerung_vorsprung` |
| Einspeisevergütung je eingespeister kWh: Angabe des Kunden über dem EEG-Satzplan (Optimierer, Erlöse, Karte im Portal) | [Vektoren](einspeiseverguetung-vectors.json), Spalte `site.einspeiseverguetung_ct_kwh`, Route `/api/v1/sites/{siteId}/einspeiseverguetung` |
| Ausstattung einer Anlage: „Was gehört zu Ihrer Anlage?“ – Arten mit Eigenschaften, Angabe, Ableitung für den Bestand, Fähigkeiten (API und Portal) | [Vertrag](anlage-ausstattung-v1.md), [Vektoren](anlage-ausstattung-vectors.json), Spalten `site.ausstattung`/`site.ausstattung_angegeben_am`, Route `/api/v1/sites/{siteId}/ausstattung` |
| Netzspannung je Phase: Quelle je Anlage, Messpunkte, Grenzen der Ampel, Alter und fehlende Phase (API und Portal) | [Vertrag](netzspannung-v1.md), [Vektoren](netzspannung-vectors.json), Spalte `site.netzspannung_bestand`, Route `/api/v1/sites/{siteId}/netzspannung` |
| Provisioning | [Hello-/Config-Vertrag](mqtt-provisioning.schema.json) |
| Kennung einer Box (`edge-` + Prüfzeichen; Box, API und Portal) | [Vektoren](edge-ref-vectors.json) |
| v2: Entitäten, Flows, Verbraucher und Messpunkte | [v2-Übersicht](v2/README.md) |
| Energetische Bewertung (UEMS AP-16) | [Regeln](v2/bewertung.md), [Regel-Vektoren](v2/bewertung-vectors.json), [Messabdeckung Ahrenberg](v2/messabdeckung.json), [Schema](v2/bewertung.schema.json) |
| Bezugsbasis einer Kennzahl (UEMS AP-17) | [Regeln](v2/bezugsbasis.md), [Regel-Vektoren](v2/bezugsbasis-vectors.json), [Schema](v2/bezugsbasis.schema.json) |
| Ziele, Maßnahmen, Abweichungen (UEMS AP-18) | [Regeln](v2/verbesserung.md), [Regel-Vektoren](v2/verbesserung-vectors.json), [Schema](v2/verbesserung.schema.json) |
| Energiemanagement: Überprüfung, Wiedervorlage, Verzeichnis-Zeile (UEMS AP-19) | [Regeln](v2/energiemanagement.md), [Regel-Vektoren](v2/energiemanagement-vectors.json), [Schema](v2/energiemanagement.schema.json); Managementbewertung als [Vorlage Nr. 7](v2/bericht-vorlagen.json) im [Berichtsvertrag](v2/bericht.md), Rolle „Einsicht“ in der [Rechte-Matrix](v2/rechte-matrix.json), Herkunft der Maßnahme in [verbesserung.md](v2/verbesserung.md) |
| Module je Kunde: Basen, Module, Zuordnung aller Rechte und Anwendungen | [Regeln](v2/modul-katalog.md), [Katalog](v2/modul-katalog.json) |
| OCPP-Ereignisse und Befehle | [Ereignis](mqtt-ocpp-events.schema.json), [Command](mqtt-ocpp-command.schema.json) |
| OTA | [Manifest](ota-release-manifest.schema.json) mit [Vektoren je Box-Art](ota-release-manifest-vectors.json), [Signatur](ota-signature.schema.json), [Ziel](mqtt-ota-target.schema.json) |
| Ladepark | [Konfiguration](mqtt-charging-config.schema.json) (mit Hauptsicherung: [Vektoren](mqtt-charging-config-hauptsicherung-vectors.json)), [Boost](mqtt-charging-boost.schema.json); Phasenschutz im Herzschlag: [Block `phase_protection`](status-phase-protection.md) mit [Vektoren](status-phase-protection-vectors.json) |
| Preis-Zuleitung: der aktuelle Börsenpreis für Preis-Regeln auf der Box (Cloud → Box, Spiegel `edge/price/current`) | [Vertrag](v2/mqtt-price-current.md), [Schema](v2/mqtt-price-current.schema.json) |
| Registerbild Erzeuger: Steuerung einer PV- oder BHKW-Anlage → Box (Modbus, nur lesen) | [Vertrag](v2/erzeuger-registerbild.md), [Vektoren](v2/erzeuger-registerbild-vectors.json), [Schema](v2/erzeuger-registerbild.schema.json); Name einer Einheit in Portal, Befunden und Meldungen: [Vektoren](v2/erzeuger-einheit-name-vectors.json) (API und Portal); Energiekarten: [WAGO-Registerbild](v2/wago-registerbild.md) |
| Registerbild Biogas: Steuerung einer Biogasanlage → Box (Modbus, nur lesen, FC4 ab 3000) | [Vertrag](v2/biogas-bild.md), [Vektoren](v2/biogas-bild-vectors.json) |
| Box-Quelle der Anlagensteuerung: Registry-Treiber und Pin (UEMS EZ-21) | [Regel](v2/edge-entity.schema.json) `x-anlagensteuerung-driver-rule`, [Vektoren](v2/anlagensteuerung-quelle-vectors.json), Fähigkeit `anlagensteuerung_quelle` ([Herzschlag](v2/edge-supports.md)) |
| Diagnose / Eingriff | [Probe](mqtt-probe.schema.json), [Registerauftrag](mqtt-register-write.schema.json), [Datenbereinigung](mqtt-data-purge.schema.json) |
| Gerätesuche: „Geräte suchen“ startet auf der Box einen lesenden Suchlauf im Heimnetz (Auftrag, Zwischenstand, Ergebnis; Routen im OpenAPI-Tag `geraetesuche`) | [Vertrag](v2/mqtt-geraetesuche.md), [Auftrag](v2/mqtt-geraetesuche.schema.json), [Zwischenstand](v2/mqtt-geraetesuche-stand.schema.json), [Ergebnis](v2/mqtt-geraetesuche-ergebnis.schema.json), [Vektoren](v2/geraetesuche-vectors.json); [Bereichsregel](lan-range-vectors.json) (Erweiterung von [lan-host](lan-host-vectors.json)); abgewiesene Ladesäulen im Herzschlag: [OCPP „klopft an“](ocpp-klopft-an.md) mit [Schema](ocpp-klopft-an.schema.json) und [Fällen](ocpp-klopft-an-vectors.json) |
| Fern-Neustart: ein Plattform-Admin startet Edge-Programm, Wartungstunnel oder Box über die Cloud neu - nur drei feste Stufen, kein Befehl; Quittung von Empfang und Ausführung, Abstand je Stufe, jeder Auftrag ein Protokolleintrag (Routen im OpenAPI-Tag `fern-neustart`) | [Vertrag](v2/mqtt-fern-neustart.md), [Auftrag](v2/mqtt-fern-neustart.schema.json), [Quittung](v2/mqtt-fern-neustart-quittung.schema.json), [Vektoren](v2/fern-neustart-vectors.json) |
| Fernwartung | [Soll-Stand des Tunnel-Dienstes](fernwartung-soll-v1.example.json), Routen im OpenAPI-Tag `fernwartung`; [Schlüsselausgabe an die Box](fernwartung-schluessel-v1.md) mit [Vektor](fernwartung-schluessel-v1.example.txt) und [Fällen für die Prüfregel beider Box-Seiten](fernwartung-schluessel-v1-pruefregel.json); [Rückmeldung des Tunnel-Dienstes ans Portal](fernwartung-rueckmeldung-v1.md) mit [Vektor](fernwartung-rueckmeldung-v1.example.json); Regel „Wartungszugang gestört“ (Dienst und Herzschlag `network.wartung`) mit [Vektor](tunnel-gesundheit-vectors.json), [Beschreibung](../fernwartung.md#wartungszugang-gestört) |
| Direktvermarktung: Zustellung zwischen Cloud und Box (Partnerprofil retained, Zugang auf Anfrage, Quittungen, Herzschlag-Block `direktvermarktung`) | [Vertrag](v2/direktvermarktung-zustellung.md), [Vektoren](v2/direktvermarktung-zustellung-vectors.json); Partnerprofile: [catalog/direktvermarkter](../../catalog/direktvermarkter/README.md) |
| Werkstatt: Prüfungen der Werkstatt-Regel für die Abnahme einer Box (API und Portal) | [Vektor](werkstatt-pruefungen.json), Routen im OpenAPI-Tag `werkstatt`, [Werkstatt](../werkstatt.md) |
| Werkstatt: Freigabe der API für den Werkstatt-Dienst, je Gerät (Mango, PFC200) (API und Werkstatt-Dienst) | [Beispiele](werkstatt-freigabe-v1.beispiele.json), Route `/api/v1/werkstatt-dienst/freigabe` in `openapi.yaml`, [Werkstatt](../werkstatt.md) |
| Werkstatt: Einlösen des Einmal-Codes durch die Box, festgehaltener Geräteschlüssel (D2) (API und Go-Core) | [Vertrag](werkstatt-einloesen-v1.md) mit [Vektoren](werkstatt-einloesen-vectors.json), Routen im OpenAPI-Tag `werkstatt-dienst` |
| Plattform-Admin: eine nie gemeldete Box vom Kunden lösen (L1) - die Regel von `BoxLoesenRegel` | [Vektoren](box-loesen-vectors.json), Routen `/api/v1/admin/geraete/{ref}/loesen` |
| Werkstatt: Ansicht des Werkstatt-Dienstes für die Werkstatt-Bildschirme (Dienst, API, Portal) | [Vertrag](werkstatt-ansicht-v1.md) mit [Vektor](werkstatt-ansicht-v1.example.json) und den Zuständen eines Laufs an der [Mango](werkstatt-ansicht-v1.zustaende.json) und am [PFC200](werkstatt-ansicht-v1.zustaende-pfc200.json) |
| Fernlauf durch den Wartungstunnel: neue Software für eine Box ohne Kundenkonto (API, Werkstatt-Dienst, Portal) | [Vertrag](werkstatt-fernlauf-v1.md) mit [Vokabularen](werkstatt-fernlauf.json), Routen in `openapi.yaml` (Schema `FernlaufAuftrag`) |
| Werkstatt: Beschriftung des Gehäuses, Referenz und QR-Code mit dem Direktlink (Portal und Gehäuse-Programm) | [Vektor](werkstatt-beschriftung.json), [Gehäuse](../../edge-light/gehaeuse/glinet-gl-mt300n-v2/docs/kennung.md) |
| Heizstab über eine Shelly-Ausgangsmenge: Treiberblock `channels`/`output_kw`/`stages`, Entitätsbeschreibung mit Schreibfähigkeit, Stufen-Rücklesung, Herzschlag-Stufe, Probe `ausgaenge` und `nach_stromausfall_aus`, Handeingriff je Phase (`command.outputs`, Fähigkeit `heizstab_phasen`) | [Vertrag](v2/heizstab-shelly.md), [Vektoren Stufen](v2/heizstab-stufen-vectors.json), [Vektoren Push](v2/heizstab-push-vectors.json) |
| Schaltspur eines Handeingriffs: `request_id` `override:<entity>:<spur>`, Herzschlag `consumers.{id}.trace`, Tabelle `schaltspur`, wo die Zeit zwischen Klick und Bestätigung hingeht | [Vertrag](v2/schaltspur.md), [Vektoren Abgleich](v2/schaltspur-abgleich-vectors.json) |
| Heizstab-Regler der Box: Parameterblock `heizstab` im Registry-Push, Stufe aus dem Überschuss mit Eigenlast, Vorrang zum Speicher, Herzschlag `consumers.{id}.heizstab`, Fähigkeit `heizstab_regler` | [Vertrag](v2/heizstab-regler.md), [Vektoren](v2/heizstab-regler-vectors.json) |
| Generierte reaktive Verbraucherregel (`vp-consumer-policy`): Docker-Box in der Palette, Edge Light im Go-Zwilling, je Schritt derselbe Wunsch; Fähigkeit `verbraucherregeln` | [Flow-Artefakt](v2/flow-artifact.md), [Vektoren](v2/verbraucherregel-vectors.json), [Fähigkeit](v2/edge-supports.md) |
| Steuerlogik: die freie Regelsprache (englische Wörter, E9) und ihr Kern im Go-Core beider Box-Arten; Schema, Wortliste, sechs Beispiel-Logiken mit 50 Proben und drei Tagesvektoren | [Vertrag](v2/steuerlogik.md), [Schema](v2/steuerlogik.schema.json), [Wortliste](v2/steuerlogik-woerter.json), [Vektoren](v2/steuerlogik-vectors.json), [Beispiele](v2/steuerlogik/) |
| Eigenes Modbus-Gerät mit Schreibwerten (Klima, Heizung, Kälte; Steuerlogik K2/K3): Kanäle mit Signalen, Sollwert in °C mit Band und Schritt, Betriebsart aus der Liste des Geräts, Ein/Aus, Ruhewerte, Abstand zwischen Änderungen; der Core liest und schreibt es auf beiden Box-Arten; Fähigkeit `modbus_geraet` | [Vertrag](v2/modbus-geraet.md), [Vektoren](v2/modbus-geraet-vectors.json), [Arbitrierung](v2/edge-desired-arbitration.md#geräte-die-selbst-regeln-steuerlogik-k2), Steuerlogik [Gerätevektoren](v2/steuerlogik-geraete-vectors.json) |
| Steuerlogik ausliefern und mitlaufen lassen: Dienst neben der API (`vp-logik-dienst`), Bündelformat `steuerlogik` auf `v2/flows`, Mitlauf auf der Box ohne zu schalten, Herzschlag-Block `logik` mit dem Vergleich würde gegen ist; Fähigkeit `steuerlogik_mitlauf` | [Auslieferung](v2/steuerlogik.md#auslieferung-und-mitlauf), [Rückmeldung](v2/steuerlogik-rueckmeldung.md), [Vektoren](v2/steuerlogik-rueckmeldung-vectors.json), Routen `/api/v1/admin/sites/{siteId}/steuerlogik` |
| Steuerlogik scharf (Stufe 3): Wünsche durch Schiedsrichter und Schutzgrenzen, Besitz der Geräte (nie zwei Herren), gestellte Werte im Bündel, Zurück und Stilllegen, Karte und Blatt „Warum?“ für den Kunden, Meldung bei Störung; Fähigkeit `steuerlogik_scharf` | [Scharf](v2/steuerlogik.md#scharf), [Bündel](v2/flow-artifact.md#steuerlogik), [Rückmeldung](v2/steuerlogik-rueckmeldung.md), [Karte](v2/examples/steuerlogik-karte.valid.wasser.json), Routen `/api/v1/sites/{siteId}/steuerlogik` |
| PV-Befunde: Dienst der API bewertet je PV-Einheit „liefert nichts bei Sonne" und „unter der Erwartung", Verlust in kWh und Euro, Leserart `pv_befund`; nie bewertet bei Nacht, wenig Sonne, Abregelung, Schnee, Maximum, Datenlücke | [Vertrag](pv-befund-v1.md), [Vektoren](pv-befund-vectors.json), Route `/api/v1/sites/{siteId}/pv-befunde` |
| Strings und Anomalien: Strom und Spannung je String gegen den eigenen gelernten Anteil, Ausfall sofort, Hinweis nach drei Sonnentagen; Leserart `string_befund`; Vektoren aus gemessenen Reihen | [Vertrag](v2/string-befund.md), [Vektoren](v2/string-befund-vectors.json), [Vektoren Spannung](v2/string-spannung-vectors.json), Routen `/api/v1/sites/{siteId}/strings`, `/api/v1/strings/befunde` |
| Biogas-Befunde: Dienst der API bewertet je Anlage mit BHKW-Motor „Motor steht“, Gasspeicher voll und fast leer, Sammelstörung, Über- und Unterdruck, Fackel, Gasqualität sowie Behälter (zu warm, zu kalt, fast voll) und Rührwerke und Pumpen (gestört, steht länger als sonst) aus dem Erzeuger-Registerbild v1 und dem Biogas-Bild, Verlust in kWh, Leserart `biogas_befund`; nie bewertet bei nicht aktueller Lage oder unbekannten Werten | [Vertrag](biogas-befund-v1.md), [Vektoren](biogas-befund-vectors.json), Route `/api/v1/sites/{siteId}/biogas-befunde`, Routen `GET /api/v1/sites/{siteId}/biogas` (Biogas-Lage für Kacheln, Abschnitt und Motorwerte), `GET /api/v1/sites/{siteId}/biogas/behaelter/{nr}/heute` (Tageskurve eines Behälters, Modul wie die Lage, 404 für einen unbekannten Behälter) und `PUT /api/v1/geraete/{id}/anlagensteuerung/biogas` (Namen und Motorgrenze) |
| Beispiele | [v1-Fixtures](examples/README.md), [v2-Fixtures](v2/examples/README.md) |

Die Dateien in diesem Verzeichnis sind die vollständige Schemaablage; die Tabelle gruppiert die wichtigsten Grenzen.

## Versionsregeln

Versionen gehören zum jeweiligen Vertrag. Ein neuer v2-Plattformvertrag kann mit `schema_version: "1.0"` beginnen. Bestehende v1-Geräte müssen weiterhin bedient werden; v2-Themen leben getrennt unter `ems/{tenant}/{site}/{device}/v2/…`.

Breaking Changes ausdrücklich versionieren. Neue optionale Felder dürfen alte Konsumenten nicht beschädigen. Bekannte semantische Abweichungen nicht durch unbemerkte Schemaänderungen „bereinigen“: siehe [Netzladen-Default](v2/mqtt-schedule-2.0.md#netzladen).

Schema-Prüfung ergänzt, ersetzt aber keine semantischen Tests zu Identität, Grenzen, TTL, RLS oder tatsächlicher Gerätewirkung.
