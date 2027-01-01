# v2-Verträge

[Fähigkeiten im Box-Herzschlag](edge-supports.md): additiver `supports[]`-Vertrag (AP-06 IP-18).

v2 ergänzt mehrere Entitäten je Box, typisierte Flows, Verbraucheranforderungen und zusätzliche Messpunkte. v1 läuft auf getrennten Topics weiter.

## Referenzen

| Thema | Erklärung / Form |
|---|---|
| Wünsche und Vorrang | [Arbitration](edge-desired-arbitration.md), [Schema](edge-desired.schema.json) |
| Plan und Ausführung | [Fahrplan](mqtt-schedule-2.0.md), [Verantwortung](plan-execution-ownership.md), [Schema](mqtt-schedule-2.0.schema.json) |
| Telemetrie | [Vertrag](mqtt-telemetry-2.0.md), [Schema](mqtt-telemetry-2.0.schema.json), [Ereignis](telemetry-v2-raw.event.schema.json) |
| Registry und Entity-Konfiguration | [Erklärung](edge-entity-config.md), [Schema](edge-entity.schema.json) |
| Flow-Graph und Artefakt | [Graph](flow-graph.md), [Artefakt](flow-artifact.md), [Graph-Schema](flow-graph.schema.json), [Artefakt-Schema](flow-artifact.schema.json) |
| Verbraucher | [Funktionsmodell](../../verbrauchssteuerung.md), [Policy](consumer-policy.schema.json), [Vektoren](consumer-policy-vectors.json) |
| Steuerlogik (freie Regelsprache, Kern im Go-Core) | [Vertrag](steuerlogik.md), [Schema](steuerlogik.schema.json), [Wortliste](steuerlogik-woerter.json), [Vektoren](steuerlogik-vectors.json), [Beispiele](steuerlogik/) — Kern `edge-app/core/internal/logik`, Schreibform `…/logik/textform` |
| Steuerlogik ausliefern und mitlaufen lassen (Bündelformat `steuerlogik`, Dienst neben der API, Herzschlag-Block `logik`) | [Auslieferung](steuerlogik.md#auslieferung-und-mitlauf), [Bündel](flow-artifact.md#steuerlogik), [Rückmeldung](steuerlogik-rueckmeldung.md), [Vektoren](steuerlogik-rueckmeldung-vectors.json) — Dienst `edge-app/core/cmd/vp-logik-dienst`, Mitlauf `edge-app/core/internal/logiklauf` |
| Steuerlogik scharf (Stufe 3: Schiedsrichter, Besitz, Stellwerte, Zurück, Stilllegen, Kundenkarte) | [Scharf](steuerlogik.md#scharf), [Karte](examples/steuerlogik-karte.valid.wasser.json) - Box `edge-app/core/internal/agent/steuerlogik_scharf.go`, API `services/api/.../steuerlogik/SteuerlogikBesitz`, Portal `frontend/portal/src/steuerung/LogikKarte.tsx` |
| Preis-Zuleitung: der aktuelle Börsenpreis für Kundenregeln (Cloud → Box retained, Spiegel `edge/price/current` mit Frische-Wächter) | [Vertrag](mqtt-price-current.md), [Schema](mqtt-price-current.schema.json) — Sender `com.voltpilot.api.preis`, Spiegel `edge-app/core/internal/pricefeed`, Leser `vp.price.current` (flowc-Preis-Wächter) |
| OCPP-Ladepunkt: Profil und Policy, wie die API sie anlegt | [Vektoren](ladepunkt-profil-vectors.json) — Regelart, Nennleistung, Dokument und Box-Anforderung; Optimierer-Tests und Box-Rig lesen ihr Profil nur von hier |
| Anlagenprojektion | [Topologie](topology-read-model.md), [Nutzungsprofil](usage-profile.md) |
| Zählerbaum: wo ein Zähler/Verbraucher im elektrischen Baum hängt | [Vertrag](zaehlerbaum.md), [Vektoren](zaehlerbaum-vectors.json) — Zwillinge `ZaehlerbaumRegeln` (Java) und `zaehlerbaum.ts` (TS) |
| Meldungstext (Mail, Push, Portal) | [Vertrag](meldungs-text.md), [Vektoren](meldungs-text-vectors.json) — Zwillinge `MeldungsText` (Java) und `meldungsText.ts` (TS), Vorlagen im Werte-Katalog |
| Quellen-Herzschlag | [Vertrag](data-source-status.md), [Schema](data-source-status.schema.json), [Vektoren](data-source-status-vectors.json) |
| Zusätzliche Messpunkte | [Konfiguration](mqtt-measurement-config.schema.json), [Status](mqtt-measurement-config-status.schema.json), [Messungen](mqtt-measurement-samples.schema.json), [Ereignis](measurements-raw.event.schema.json) |
| Registerbild Erzeuger (Steuerung → Box, EZ-1) | [Vertrag](erzeuger-registerbild.md), [Schema](erzeuger-registerbild.schema.json), [Vektoren](erzeuger-registerbild-vectors.json) — PV und BHKW an einem Modbus-Server (FC4 ab 0, Signatur „VP“ „EZ“); die Vektoren sind die Leserspezifikation für Box-Leser, Simulator und SPS-Baustein |
| Registerbild Biogas (Steuerung → Box, VOE-293) | [Vertrag](biogas-bild.md), [Vektoren](biogas-bild-vectors.json) - Gas, Behälter, Antriebe und Motorwerte, FC4 ab 3000, Signatur „VP“ „BG“; das Erzeuger-Bild bleibt unverändert; Go-Leser `edge-app/core/internal/biogasbild`, Java-Zwilling `biogas/BiogasBild` |
| Registerbild Wind (Steuerung → Box, VOE-545) | [Vertrag](wind-bild.md), [Vektoren](wind-bild-vectors.json) - Park und bis zu 20 Windräder, FC4 ab 4000, Signatur „VP“ „WI“; Go-Leser `edge-app/core/internal/windbild`, Java-Zwilling `wind/WindBild` |
| Gerätesuche (Box ↔ Cloud, nicht retained) | [Vertrag](mqtt-geraetesuche.md), Schemas [Auftrag](mqtt-geraetesuche.schema.json) · [Zwischenstand](mqtt-geraetesuche-stand.schema.json) · [Ergebnis](mqtt-geraetesuche-ergebnis.schema.json), [Vektoren](geraetesuche-vectors.json) — Erkennungskatalog je Box-Art, Fallklassen gueltig/ungueltig/fund_ueberlesen/toleriert, Antwort-Wörter der Routen |
| Direktvermarktung-Zustellung (Profil Cloud → führende Box retained; Zugang Anfrage/Einmal-Antwort/Quittung nicht retained; Herzschlag-Block `direktvermarktung`) | [Vertrag](direktvermarktung-zustellung.md), [Vektoren](direktvermarktung-zustellung-vectors.json) — Lagen-Vokabular §5.4, Spiegelung in `direktvermarktung_stand`, ACL-Deny der Box auf ihr eigenes Profil-Topic |
| Prüfung | [Fixtures](examples/README.md), [Simulator](edge-simulator-v2.md) |

## Dauerhafte Entscheidungen

Die Kennungen bleiben für Querverweise erhalten; Detailregeln stehen im jeweiligen Vertrag.

| Kennung | Entscheidung |
|---|---|
| D-1 / D-2 | Getrenntes `v2/#` je Gerät; v1-retained Slots nicht überschreiben |
| D-3 | Lokale Topics je Entität |
| D-4 | Explizite Prioritäten und Quellberechtigungen; Schutzgrenzen bleiben verbindlich |
| D-5 | Zulässiger Override höchstens vier Stunden, unter Vertrag/Netz/Schutz |
| D-6 | Innerhalb derselben Klasse bleibt der Besitzer; Handeingriff-Ausnahme D-6a beachten |
| D-7 | Wünsche nicht retained; TTL erforderlich |
| D-8 | Netzladen nur bei ausdrücklicher Freigabe |
| D-9 | Entity-Failsafe in Konfiguration; dokumentierte Peak-Ausnahmen im Plan |
| D-10 | Core besitzt normale Planausführung und Arbitration |
| D-11 | Vollständiger retained Flow-Bestand; 256/512-KiB-Budgets |
| D-12 | `@vp-flow`-Eigentumsmarker erhalten Kundenflows bei Reseed |
| D-13 | Explizite Entitäts-Claims im Graph |
| D-14 | Gemeinsame Kommandos: `setpoint_kw`, `on_off`, `limit_pct`, `limit_kw`, `mode` |
| D-15 | Generische Modbus-Knoten als gesonderte, governancegebundene Ausnahme |
| D-16 | `vp.logic.function`-Katalogknoten (Kundencode): gesperrt, bis er abgeschottet läuft |
| D-17 | `edge_source_id` erhält eindeutige lokale Anzeigezuordnung; keine zweite Telemetrieschreibquelle |
| D-18 | Eine ConsumerPolicy je Verbraucher mit gemeinsam validierter Semantik |
| D-19 | Generierter reaktiver Flow über bestehenden Compiler; serverseitiges `origin`, kein freier Control-Override |
| D-20 | Interner Deadline-Fallback zwischen Flow und Marktplan, nur mit belegtem Fortschritt |
| D-21 | `origin` markiert generierte Herkunft; Consumer-Policy und Modbus |

## Implementierung und bekannte Abweichung

Die Entity-Familie, Flow-Compiler und Erhaltung von Flow-Tabs sind implementiert. Historische E0/E1/E2-Zeitpläne beschreiben keinen aktuellen Funktionsstatus mehr.

Der eingefrorene v1-Schematext zum Default von `grid_charge_allowed` weicht vom restriktiven Go-Core ab. v2 beschreibt den restriktiven Default ausdrücklich. [Details](mqtt-schedule-2.0.md#netzladen).

Gemeinsame Vektoren für Topologie, Nutzungsprofile, Anwendungen, Policies und Auswertungen halten die Sprachimplementierungen zusammen. Eine redaktionelle Überarbeitung ändert keine dieser Vektoren oder Schemaformen.

## Ergänzende UEMS-Verträge

Umsetzungsstand und Kundenbegriffe: [Fachmodell](../../fachmodell/README.md). Schemas und Vektoren werden gemeinsam mit den Java-/TypeScript-Ableitungen geprüft. Die Messstellen-Fixtures liegen unter [fixtures/messstelle](fixtures/messstelle/README.md).

| Referenz | Zweck |
|---|---|
| [`mqtt-measurement-samples.schema.json`](./mqtt-measurement-samples.schema.json) (2.0) + [`mqtt-measurement-samples-2.1.md`](./mqtt-measurement-samples-2.1.md) + [`mqtt-measurement-samples-2.1.schema.json`](./mqtt-measurement-samples-2.1.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`anwendung-vectors.json`](./anwendung-vectors.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`uems-zustand-vectors.json`](./uems-zustand-vectors.json) + [`uems-zustand.schema.json`](./uems-zustand.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`uems-referenzunternehmen.json`](./uems-referenzunternehmen.json) + [`uems-referenzunternehmen.schema.json`](./uems-referenzunternehmen.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`funktion-zustand-vectors.json`](./funktion-zustand-vectors.json) + [`funktion-zustand.schema.json`](./funktion-zustand.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`override-vectors.json`](./override-vectors.json) + [`edge-entity.schema.json`](./edge-entity.schema.json) `registry_push` | AP-01 IP-4: Ruhe bis zum Start — Tabellen-CHECKs, Pausen-Felder des Registry-Pushs, Box bis auf Widerruf (Java `RuheRegel` ⟷ Go `Registry.Paused`). Seit 1.1 auch die Grenze von Hand an einer Anlagensteuerung: Umschlag, Erneuern, Sperre (Java `GrenzeRegel` ⟷ Go `agent/koppel_hand_test.go` ⟷ TS `leistungBegrenzen.ts`). |
| [`messwert-herkunft.md`](./messwert-herkunft.md) + [`messwert-herkunft-vectors.json`](./messwert-herkunft-vectors.json) + [`messwert-herkunft.schema.json`](./messwert-herkunft.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`ortsbaum-vectors.json`](./ortsbaum-vectors.json) + [`ortsbaum.schema.json`](./ortsbaum.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`messstelle.md`](./messstelle.md) + [`messstelle.schema.json`](./messstelle.schema.json) + [`messstelle-vectors.json`](./messstelle-vectors.json) + [`fixtures/messstelle/`](./fixtures/messstelle/) | Schema, Regeln und gemeinsame Testvektoren. |
| [`measurement-budget-vectors.json`](./measurement-budget-vectors.json) | AP-07 E10/A16: gemeinsame Kosten, Blockgrößen und Grenzfälle für Java/Node-RED; [Lesewege und Mischbetrieb](../../agents/root/uems-messbudget-vertrag.md). |
| [`data-source-assignment.md`](./data-source-assignment.md) + [`data-source-vectors.json`](./data-source-vectors.json) + [`data-source-assignment.schema.json`](./data-source-assignment.schema.json) + [`edge-capabilities.json`](./edge-capabilities.json) + [`edge-capabilities.schema.json`](./edge-capabilities.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`lead-device-vectors.json`](./lead-device-vectors.json) + [`lead-device.schema.json`](./lead-device.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`quelle-einstellung.md`](./quelle-einstellung.md) + [`quelle-einstellung.schema.json`](./quelle-einstellung.schema.json) + [`quelle-einstellung-vectors.json`](./quelle-einstellung-vectors.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`rechte-matrix.json`](./rechte-matrix.json) + [`rechte-matrix.md`](./rechte-matrix.md) + [`rechte-vectors.json`](./rechte-vectors.json) + [`rechte.schema.json`](./rechte.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`events-vocabulary.md`](./events-vocabulary.md) + [`mqtt-events-2.1.schema.json`](./mqtt-events-2.1.schema.json) + [`events-raw.event.schema.json`](./events-raw.event.schema.json) + [`events-vocabulary-vectors.json`](./events-vocabulary-vectors.json) + [`events-vocabulary.schema.json`](./events-vocabulary.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`datenannahme-events-vectors.json`](./datenannahme-events-vectors.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`verbrauch.md`](./verbrauch.md) + [`verbrauch-vectors.json`](./verbrauch-vectors.json) + [`verbrauch.schema.json`](./verbrauch.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`rollen-zuordnung.md`](./rollen-zuordnung.md) + [`rollen-zuordnung-vectors.json`](./rollen-zuordnung-vectors.json) + [`rollen-zuordnung.schema.json`](./rollen-zuordnung.schema.json) | H-1: Rollen, Zählregel, Netz-Eindeutigkeit und ein Frische-Fenster; reine Java-/TS-Zwillinge, noch ohne Laufzeit-Aufrufer. |
| [`ergebnis-zustand.md`](./ergebnis-zustand.md) + [`ergebnis-zustand-vectors.json`](./ergebnis-zustand-vectors.json) + [`ergebnis-zustand.schema.json`](./ergebnis-zustand.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`korrektur-vorschlag-vectors.json`](./korrektur-vorschlag-vectors.json) | AP-08 IP-14: vorbelegte Begründung, Notizen, Vorschau-Form und Sperre der System-Vorschläge (Java `KorrekturVorschlagRegeln`, `copy.test.ts`). |
| [`bezugsdaten.md`](./bezugsdaten.md) + [`bezugsdaten-vectors.json`](./bezugsdaten-vectors.json) + [`bezugsdaten.schema.json`](./bezugsdaten.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`bezugsdaten.md`](./bezugsdaten.md) + [`bezugsdaten-vectors.json`](./bezugsdaten-vectors.json) + [`bezugsdaten.schema.json`](./bezugsdaten.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`bilanz.md`](./bilanz.md) + [`bilanz-vectors.json`](./bilanz-vectors.json) + [`bilanz.schema.json`](./bilanz.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`verteilung.md`](./verteilung.md) + [`verteilung-vectors.json`](./verteilung-vectors.json) + [`verteilung.schema.json`](./verteilung.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`netzanschluss.md`](./netzanschluss.md) + [`netzanschluss-vectors.json`](./netzanschluss-vectors.json) + [`netzanschluss.schema.json`](./netzanschluss.schema.json) | Schema, Regeln und gemeinsame Testvektoren. |
| [`steuerungsverbund.md`](./steuerungsverbund.md) + [`verbund-anteil-vectors.json`](./verbund-anteil-vectors.json) | AP-15 IP-2 (NW-1): Anteile je Richtung, Übergangsstand des Zweischritts, Dokument-Prüfung der Box und die geschlossenen Vokabulare der Gemeinsamen Steuerung (Java `SteuerungsverbundAnteile` ⟷ Python-Referenz; Go mit IP-17). |
| [`steuerungsverbund-objekt-vectors.json`](./steuerungsverbund-objekt-vectors.json) | AP-15 IP-4: Regeln des Verbund-Objekts — T1 Heimat der Box, T2 genau ein Netzanschluss (W3), genau eine führt, Messpunkt = Datenquelle der Anlage und vom Mitglied gelesen, T6 Lesen macht kein Mitglied (Java `SteuerungsverbundRegeln`; Tabellen V20260921140000). |
| [`bilanzwert-herkunft.md`](./bilanzwert-herkunft.md) + [`bilanzwert-herkunft.schema.json`](./bilanzwert-herkunft.schema.json) + [`bilanzwert-herkunft-vectors.json`](./bilanzwert-herkunft-vectors.json) | Schema, Regeln und gemeinsame Testvektoren; seit 1.1 die Ableitung der Routen aus gespeicherten Zeilen. |
| [`kennzahl.md`](./kennzahl.md) + [`kennzahl-vectors.json`](./kennzahl-vectors.json) + [`kennzahl.schema.json`](./kennzahl.schema.json) | Schema, Regeln und gemeinsame Testvektoren der Kennzahl (AP-11): Rechenformen, Perioden, Einheiten, Qualität, Summe ÷ Summe, Geltung. |
| [`kennzahlwert-herkunft.md`](./kennzahlwert-herkunft.md) + [`kennzahlwert-herkunft.schema.json`](./kennzahlwert-herkunft.schema.json) | Schema und Regeln der Herkunft eines Kennzahl-Werts; die Fälle stehen in `kennzahl-vectors.json`. |
| [`messeingaenge.md`](./messeingaenge.md) + [`messeingaenge.json`](./messeingaenge.json) | Messeingänge (MPP-Tracker): Zuordnung der Katalogpunkte je Familie für Spannung, Strom und Leistung, Nur-Summe-Familien, Leistung aus Spannung mal Strom. |
| [`bezugsbasis.md`](./bezugsbasis.md) + [`bezugsbasis-vectors.json`](./bezugsbasis-vectors.json) + [`bezugsbasis.schema.json`](./bezugsbasis.schema.json) | Regeln und gemeinsame Testvektoren der Bezugsbasis einer Kennzahl (AP-17): Referenzperiode, Basiswert Σ ÷ Σ, Modelle und Gradtage, Grenzen, Urteil, Zeitraum. |
| [`verbesserung.md`](./verbesserung.md) + [`verbesserung-vectors.json`](./verbesserung-vectors.json) + [`verbesserung.schema.json`](./verbesserung.schema.json) | Regeln und gemeinsame Testvektoren für Energieziele, Maßnahmen und Abweichungen (AP-18): Wirkung Σ ÷ Σ über die Nachher-Monate, Ziel-Stand mit Vorschlag, Frist, Kundensätze. Aufrufer: die Routen `/api/v1/energieziele`, `/api/v1/massnahmen`, `/api/v1/abweichungen`; Auffälligkeit und Anstoß am Vorgang haben keinen eigenen Vertrag, sie sind Vermerke der Naht (`docs/agents/root/uems-verbesserung-naht.md`). |
| [`energiemanagement.md`](./energiemanagement.md) + [`energiemanagement-vectors.json`](./energiemanagement-vectors.json) + [`energiemanagement.schema.json`](./energiemanagement.schema.json) | Regeln und gemeinsame Testvektoren für das Energiemanagement (AP-19): Überprüfung, Audit- und Bewertungs-Rhythmus, Frist der Feststellung, Wiedervorlage, Vergleich Anwendungsbereich ⟷ Betrachtungsumfang, Verzeichnis-Zeile, kanonische Zahlform der Prüfsumme, Kundensätze. Aufrufer: die Routen unter `/api/v1/energiemanagement` (Dokumente, Personen und Aufgaben, Verzeichnis, Nachweise, Audits, Feststellungen, Wiedervorlage); die Managementbewertung ist die Vorlage Nr. 7 von `bericht-vorlagen.json`; keine Ereignisse. Einstieg: `docs/agents/root/uems-energiemanagement-abschluss.md`. |
| [`kennzahl-variablen-vorschlag.md`](./kennzahl-variablen-vorschlag.md) + [`kennzahl-variablen-vorschlag.schema.json`](./kennzahl-variablen-vorschlag.schema.json) + [`variablen-vorschlag-vectors.json`](./variablen-vorschlag-vectors.json) | AP-17 IP-11a: der Variablen-Vorschlag einer Kennzahl aus dem Energieeinsatz (V4) — Verweise als Kandidaten, Wortlaute „ohne Zahl“, Abhängigkeits-Regel G4 (Java ⟷ TS); nur Lesen. |
| [`bericht.md`](./bericht.md) + [`bericht-vectors.json`](./bericht-vectors.json) + [`bericht.schema.json`](./bericht.schema.json) + [`bericht-vorlagen.json`](./bericht-vorlagen.json) | Schema, Regeln, Vorlagen und gemeinsame Testvektoren des Berichts (AP-12): Abzug mit Prüfsumme, Datenstand, Freigabe, Betroffenheit, Revision, Rechte, CSV. |
| [`wago-referenzdatensatz.schema.json`](./wago-referenzdatensatz.schema.json) + [`fixtures/wago-referenzdatensatz/`](./fixtures/wago-referenzdatensatz/README.md) | AP-05 IP-1: Form des Referenzdatensatzes je WAGO-Kombination (Rohwörter → Kanalwerte); belegt nur aus dem Pilot mit Nachweis. Nachweis-Zeilen: [Hardwareblatt-Vorlage](../../wago/hardwareblatt-vorlage.md). |
| [`wago-registerbild.md`](./wago-registerbild.md) + [`wago-registerbild-vectors.json`](./wago-registerbild-vectors.json) + [`wago-registerbild.schema.json`](./wago-registerbild.schema.json) | AP-05 IP-2: VoltPilot-Registerbild WAGO v1 — Kopf, Karten-Block, Parameter, additive Versionierung; jede Zahl mit Herkunft (Festlegung, Handbuch, zu erheben), Lese-Fälle ohne Beleg. |
| [`wago-simulator-vectors.json`](./wago-simulator-vectors.json) | AP-05 IP-12: Simulator-Vorstufe zum Registerbild — sechs Fälle (Normallast, Rücksetzung, Herzschlag steht, Version fremd, Karte fehlt, Bereichsbegrenzung — S6 kam mit IP-8) auf dem Register-Store `edge-app/nodered/vp-palette/test/fixtures/wago-registerbild-store.js`. Aufbau und Vokabular kommen aus `wago-registerbild-vectors.json`; jeder Fall `herkunft: simulator`, `belegt: false` — der Simulator dient dem Bauen, nie dem Beleg. |
| [`erzeuger-simulator-vectors.json`](./erzeuger-simulator-vectors.json) | EZ-2: Simulator-Fälle zum Registerbild Erzeuger, schlanke Fassung 1.0 (FC4 ab 0) — Gore (PV, 3 Wechselrichter, Netzbetreiber 60 %), Büttner (BHKW, 2 Motoren, Direktvermarkter, kein Netzpunkt nach EW-16 C) und sieben Fehlerfälle (Herzschlag steht, Kopf fremd, Wortfolge falsch, Abschnitt veraltet, Ungültig-Werte, te_anzahl ungültig, Neustart), mit Zeit über `sekunden`-Schritte. Store `edge-app/nodered/vp-palette/test/fixtures/erzeuger-registerbild-store.js` (auch als Echtzeit-Server von der Kommandozeile), Prüfer `erzeuger_simulator_spec.js`. Der Aufbau steht bis zum Vertrag aus EZ-1 im Abschnitt `registerbild`; jeder Fall `herkunft: simulator`, `belegt: false`. |

## Ergänzende Entscheidungen

| Kennung | Regel |
|---|---|
| D-6a | Handeingriff `local-ui` + `override` hat Rang 75; Ausnahme beim Konflikt mit einer Regel. [Arbitration](edge-desired-arbitration.md#handeingriff-d-6a). |

Fehlende optionale Felder erhalten das bisherige Verhalten; neue Leser zuerst auf der Box ausrollen.
