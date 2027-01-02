# Fähigkeiten im Box-Herzschlag (AP-06 IP-18)

`ems/{tenant}/{site}/{device}/status` bleibt bei `schema_version: "1.0"`.
`supports: ["data_sources", "measurement_sample_provenance", "events", "automation_paused_until_revoked", "plan_quittung", "steuerungsverbund_anteil", "sprungprobe", "measurement_config_per_component", "erzeuger_registerbild", "anlagensteuerung_quelle", "geraetesuche", "heizstab_regler", "verbraucherregeln", "heizstab_phasen", "steuerlogik_mitlauf", "modbus_geraet", "steuerlogik_scharf", "steuerlogik_regeln", "steuerlogik_steuerarten", "bezugsgrenze_zeitfenster", "geraeteprofil", "wallbox_treiber", "sunspec_modellbeginn"]` (Docker-Box; Edge Light und Edge Industrie mit zusätzlich `koppelbild`, `koppel_hand`, `deye_modbus_tcp`, `sma_emeter`, `direktvermarktung`, `biogas_bild` und `phasenschutz`, Edge Light dazu `fern_neustart`, siehe „Je Box-Art“) steht unabhängig neben
`data_sources`. [Schema](edge-supports.schema.json), [Vokabular und Vektoren](edge-supports-vectors.json).
Der Core sendet ausschließlich die dort als gebaut belegten Fähigkeiten. Neue Namen
brauchen einen Vertragseintrag, Codebeleg und gemeinsame Go-/Java-/TS-Nachweise.

## Bedeutung und Abfrage

- `data_sources`: Quellenstatus im Herzschlag (siehe [Quellenstatus](data-source-status.md)).
- `measurement_sample_provenance`: optionale Herkunft in `measurement-samples` 2.1,
  `applied_revision` je Umschlag und `entity_id` je eindeutig gebundenem Sample;
  bestehende Outbox-Umschläge bleiben bytegleich. Dies verspricht keinen neuen Messplan.
- `events`: Box-Ereignisse über `.../v2/events` (`mqtt-events-2.1`): `box_restart`, die
  Puffer-Verdrängung als `data_gap` mit `erkannt_aus: verdraengung` und die vom lokalen Bus
  eingelieferten `device_restart`, `frozen_source`, `range_limit`, `layout_changed`
  (`edge-app/core/internal/boxevents`, AP-07 IP-19). Das Vokabular bleibt geschlossen und der
  Cloud gehörend; `clock_jump` ist keine Box-Art und wird nie gesendet.
- `automation_paused_until_revoked`: die Box versteht das gleichnamige Registry-Feld und
  hält die Ruhe ohne Enddatum über Uhr und Neustart hinweg, bis ein Push ohne das Feld sie aufhebt.
- `plan_quittung` (AP-15 IP-10): die Box quittiert jeden Plan 2.0 auf `.../v2/plan-result` und
  spiegelt den wirksamen Plan im Herzschlag-Block `gemeinsame_steuerung`
  ([Plan-Quittung](mqtt-plan-result.md)). Nur gemeldet, keine Zeile in `edge-capabilities.json`.
- `steuerungsverbund_anteil` (AP-15 IP-17): die Box prüft das Anteils-Dokument einer Gemeinsamen
  Steuerung auf `.../v2/verbund-anteile`, hält ein angenommenes auf der Platte, quittiert jedes Urteil
  auf `.../v2/verbund-anteile-result` und spiegelt Rolle, Epoche, Revision und die wirksamen Anteile
  im Herzschlag ([Anteils-Dokument](mqtt-verbund-anteile.md)). Die Scharfschalt-Prüfung I1
  (`faehigkeit_fehlt`) fragt dieses Wort. **Nur gemeldet, keine Zeile in `edge-capabilities.json`**:
  eine Zeile verlangte ein `ab_release`, und jede Bestandsbox bekäme einen allgemeinen „Update
  nötig“-Hinweis; der Hinweis A12 gehört auf die Fläche der Gemeinsamen Steuerung (IP-23).
- `sprungprobe` (AP-15 IP-21): die Box führt einen Sprungprobe-Auftrag auf `.../v2/sprungprobe` aus und berichtet auf
  `.../v2/sprungprobe-result` ([Sprungprobe](mqtt-sprungprobe.md)). Die Route
  `POST …/admin/sites/{id}/gemeinsame-steuerung/sprungprobe` fragt dieses Wort (`sprungprobe_nicht_gemeldet`). **Nur
  gemeldet, keine Zeile in `edge-capabilities.json`** (Begründung wie `plan_quittung`). Die Box meldet es, weil ihr
  Ausführer gebaut ist (`internal/sprungprobe`, `agent/sprungprobe.go`; Beleg `agent/sprungprobe_test.go`).
- `measurement_config_per_component` (AP-07 IP-18b Teil 2): die Box nimmt den Mess-Plan mit
  **geteiltem Punkt** an — derselbe `point_key` einmal je Komponente, jede mit `entity_id`
  ([`mqtt-measurement-config`](mqtt-measurement-config.schema.json) `x-point-key-rule`) —, liest
  ihn je Ziel einmal und sendet je Komponente ein Sample mit ihrer `entity_id`
  ([`measurement-samples` 2.1 §2](mqtt-measurement-samples-2.1.md)). `MeasurementConfigPublisher`
  fragt dieses Wort; ohne es bekommt die Box den zusammengelegten Plan Byte für Byte wie bisher.
  **Gemeldet von beiden Box-Arten** (Entscheid firstmate 23.09.2026 A, erweitert auf Edge Light
  mit B15 des Pi-Ablösung-Konzepts): Core (`measurements.geteiltePunkte` in Plan, lokalem Stapel
  und Status), Node-RED (`measurement-planner.js` `lesungenJeZiel`) und Edge Lights
  Messwerte-Bibliothek (`internal/messwerte`) lesen den Punkt je Ziel einmal in der schnellsten
  Kadenz; eine Ablehnung nur einer Komponente nennt deren `entity_id`
  ([`mqtt-measurement-config-status`](mqtt-measurement-config-status.schema.json)
  `x-rejection-entity-rule`). Eingeschaltet, nachdem Punktzustand, Cloud-Status je Komponente,
  Revisions-Anstoß und der Summen-Wächter gegen doppelt gebundene Komponenten desselben Registers
  (Bilanz, Formel, Kennzahl, sichtbar im Portal) gebaut waren; Beleg
  `cloud/geteilter_punkt_gemeldet_test.go`. Eine Box ohne das Wort bekommt weiter den
  zusammengelegten Plan. Keine Zeile in `edge-capabilities.json` (Begründung wie `plan_quittung`).
- `erzeuger_registerbild` (UEMS EZ-6): die Box liest das VoltPilot-Registerbild Erzeuger v1
  (Katalogfamilie `voltpilot.erzeuger_registerbild_v1`) mit den Parametern aus
  [`mqtt-measurement-config`](mqtt-measurement-config.schema.json) `erzeuger_registerbilder`
  (`x-erzeuger-registerbilder-rule`). Die Cloud fragt das Wort an zwei Stellen: `MeasurementConfigPublisher`
  sendet das Feld nur an eine Box, die es meldet (ein älterer Core verwürfe sonst das ganze Dokument), und
  die Anlagensteuerung wird nur angelegt bzw. im Portal angeboten, wenn die zuständige Box es meldet
  ([Anlagensteuerung](../../agents/root/erzeuger-anlagensteuerung.md)). **Gemeldet seit EZ-5** (`advertised: true`,
  `BuiltSupports`), wirksam mit dem Box-Release, das den Laufzeitkatalog 2026.10.21.1 trägt: die Box liest das Bild
  alle 5 s (bis 8 Einheiten eine Anfrage), prüft Kopf und Soll, sendet die Punkte mit Qualität (`stale`,
  `uncertain`) und meldet `frozen_source`/`device_restart`; dazu die Probe-Art `erzeuger_kopf`
  ([Probe-Vertrag](../mqtt-probe.schema.json), [Box-Leser](../../agents/root/uems-erzeuger-registerbild-box.md)).
  Beleg `edge-app/nodered/measurements/erzeuger-laufzeit.test.js`. Keine Zeile in `edge-capabilities.json`
  (Begründung wie `plan_quittung`). Der Go-Kern (Edge Light, Edge Industrie) meldet es seit Stufe 2 des PFC200-Konzepts: der Go-Zwilling
  `internal/erzeugerbild` liest dasselbe Bild hinter denselben Bus-Topics, Beleg `erzeugerbild/laufzeit_test.go` (gegen
  die aus der Palette erzeugten `erzeuger-laufzeit-vectors.json`) und `layer1/erzeuger_test.go`.
- `anlagensteuerung_quelle` (UEMS EZ-21): der Applier (`componentapply`) leitet aus dem Registry-Treiber einer
  Entität vom Typ `anlagensteuerung` (`communication: modbus_tcp`, `connection` = Adresse, Port und Geräte-ID der
  Datenquelle, Lesetakt 5 s, keine Marke) eine Quelle der Rolle `plant-controller` in `edge/sources/config` ab —
  ohne Wechselrichter-Katalog, ohne dass Core oder Selbstverdrahtung sie pollen —, und die Palette bindet die
  Komponente über ihren Pin `edge_source_id` daran ([Treiber-Regel](edge-entity.schema.json)
  `x-anlagensteuerung-driver-rule`, [Vektoren](anlagensteuerung-quelle-vectors.json)). Die Cloud fragt das Wort
  in `EntityRegistryService.composePush` je Box: nur eine Box, die es meldet, bekommt Treiber und Pin; jede andere
  den Push Byte für Byte wie vorher. Ein älterer Applier sähe einen Treiber mit Verbindung und ohne Marke und
  verweigerte den GANZEN Push. **Gemeldet seit EZ-21** (`BuiltSupports`), wirksam mit dem Box-Release, das diesen
  Applier trägt. Beleg `edge-app/core/internal/componentapply/plant_controller_test.go`. Keine Zeile in
  `edge-capabilities.json`: eine Zeile gälte für jeden Stand ab einem Release-Tag, und ein Tag, das diesen Applier
  doch nicht trägt, bekäme den Treiber und verweigerte damit jede Konfiguration der Anlage — nur die eigene Meldung
  der Box ist dafür sicher. Auf dem Go-Kern (seit Stufe 2 des PFC200-Konzepts) leitet derselbe Applier die Quelle ab,
  und die Go-Schicht 1 bindet die Komponente über ihren Pin daran (`layer1/erzeuger.go`, Beleg
  `layer1/erzeuger_quelle_test.go`).
- `geraetesuche` (Gerätesuche, 30.10.2026): die Box sucht auf `.../v2/geraetesuche` lesend im Heimnetz, meldet alle 2 s
  auf `.../v2/geraetesuche-stand` und genau ein Ergebnis auf `.../v2/geraetesuche-ergebnis`
  ([Gerätesuche](mqtt-geraetesuche.md)). Die Route `POST /api/v1/sites/{siteId}/geraetesuche` fragt dieses Wort
  (409 `nicht_unterstuetzt`). **Gesendet von beiden Box-Arten** (Paket 2, 30.10.2026): das Suchmodul
  `edge-app/core/internal/geraetesuche/suche` steckt in `vp-edge-core` und `vp-edge-light`, verdrahtet in
  `agent/geraetesuche.go` (Beleg `suche/suche_test.go`: eine ganze Suche je Box-Art gegen simulierte Geräte). Eine ältere
  Box meldet das Wort nicht und bekommt nie einen Auftrag. **Die Zeile in `edge-capabilities.json`** kam mit dem
  Portal-Paket zusammen mit dem Knopf „Geräte suchen“ (vorher hätte jede Box-Karte und die Flotte „Update nötig für:
  Gerätesuche“ für einen Knopf gesagt, den es nicht gab). Anders als bei `sprungprobe` sagt die Fläche einer älteren Box
  „Update nötig für: Gerätesuche“ und „Update planen“ (`ab_release` null, siehe „Je Box-Art“).
  Das Wort wird **je Box-Art** gemeldet (siehe unten); welche Erkenner eine Box-Art wirklich laufen ließ, nennt das
  Ergebnis, nicht dieses Wort.
- `heizstab_regler` (Heizstab-Konzept V1, 31.10.2026): die Box führt den Parameterblock `heizstab` eines Heizstabs mit
  Shelly-Ausgangsmenge selbst aus ([Heizstab-Regler](heizstab-regler.md); `internal/heizstab`, `agent/heizstab.go`,
  Beleg `agent/heizstab_test.go`). Beide Box-Arten melden es, der Regler steckt im Core. Die Cloud sendet den Block nur
  an eine Box mit diesem Wort; eine ältere Box überliest ihn und schaltet den Stab nicht automatisch. Keine Zeile in
  `edge-capabilities.json`, solange keine Fläche ein Update dafür verlangt.
- `verbraucherregeln` (Steuerarten auf Edge Light, 04.11.2026): die Box führt die Verbraucherregeln aus, die die Cloud
  aus einer Steuerart macht. Die reaktive Regel mit lokalem Signal (Überschuss an Schaltlast, SG-Ready-Freigabe,
  Regelbaukasten mit Ladestand, Fahrzeug oder Verfügbarkeit) kommt als generiertes Artefakt mit dem Knoten
  `vp-consumer-policy` ([Flow-Artefakt](flow-artifact.md)): die Docker-Box lädt es in die Palette, Edge Light führt
  dasselbe Artefakt im Go-Zwilling `internal/verbraucherregel` an denselben Topics des lokalen Busses aus (gemeinsame
  [Vektoren](verbraucherregel-vectors.json), Beleg `verbraucherregel/laufzeit_test.go`). Zeitfenster, Preisfenster und
  Fristen („Feste Zeiten“, „Günstige Stunden“, „Fertig bis“) laufen ohnehin über Fahrplan und Registry-Push im Core
  beider Box-Arten. Beide Box-Arten melden das Wort. Das Portal gibt einer Edge Light die Steuerarten, die daran
  hängen, nur frei, wenn sie es meldet; eine Docker-Box hat die Palette immer und wird nie gesperrt.
- `heizstab_phasen` (Handeingriff je Phase, 05.11.2026): ein Wunsch `setpoint_kw` darf eine ausdrückliche
  Ausgangsmenge `outputs` tragen, und der Stufenweg eines Shelly-Heizstabs schaltet genau diese Ausgänge, solange sie in
  den gewährten Sollwert passen ([Heizstab über eine Ausgangsmenge](heizstab-shelly.md#handeingriff-je-phase);
  `shelly.ExplicitOutputs`, Beleg `shelly/group_vectors_test.go`). Beide Box-Arten melden es, der Stufenweg steckt im
  Core. Das Portal zeigt die Schalter je Phase nur einer Box mit diesem Wort, sonst die Stufenwahl; die Cloud sendet
  `outputs` nur an eine solche Box. Eine ältere Box überliest das Feld und wählt die Stufe aus dem Sollwert.
- `steuerlogik_mitlauf` (Steuerlogik Stufe 2, zweiter Teil, 14.11.2026): die Box nimmt im Satz auf `v2/flows` ein
  Artefakt im Bündelformat `steuerlogik` an ([Flow-Artefakt](flow-artifact.md), [Steuerlogik](steuerlogik.md)) und
  lässt die Logik im Kern mitlaufen: jede Sekunde mit den echten Eingängen, ohne zu schalten und ohne ein Gerät zu
  beanspruchen. Was sie schalten würde, steht neben dem, was geschaltet ist, im Herzschlag-Block `logik`
  ([Rückmeldung](steuerlogik-rueckmeldung.md); Beleg `agent/steuerlogik_test.go`). Beide Box-Arten melden es, der Kern
  steckt im Core. Die Cloud liefert eine Logik nur an eine Box mit diesem Wort; eine ältere Box quittiert das
  Bündelformat als Fehler.
- `modbus_geraet` (Steuerlogik K3, 14.11.2026): die Box liest und schreibt ein eigenes Modbus-Gerät mit Schreibwerten
  (Block `controls` der Selbstbau-Definition, [Modbus-Gerät](modbus-geraet.md)) selbst im Core: Kanäle mit Signalen als
  Eingänge der [Steuerlogik](steuerlogik.md), Sollwert in °C mit Band und Schritt, Betriebsart aus der Liste des Geräts,
  Ein/Aus, Ruhewerte ohne Wunsch und bei einer Störung des Geräts, der Schalt-Test über die eigene Verbindung
  (Beleg `agent/modbusgeraet_test.go`). Beide Box-Arten melden es. Die Cloud liefert eine Definition mit `controls` nur
  an eine Box mit diesem Wort und kompiliert für dieses Gerät keinen Node-RED-Flow; eine ältere Box ließe es ungelesen.
- `geraeteprofil`: die Box liest ein als [Geräteprofil](geraeteprofil.md) beschriebenes Gerät selbst im Core und
  erkennt seine Baureihe in der Gerätesuche, nur lesend (Beleg `agent/geraeteprofil_test.go`). Beide Box-Arten melden
  es. Die Cloud legt eine solche Komponente nur für eine Box mit diesem Wort an.
- `wallbox_treiber`: die Box liest eine Wallbox ohne OCPP als Geräteprofil mit den Wallbox-Bedeutungen und hat je
  Modell ein gesperrtes Steuer-Datenblatt ([Wallboxen](../../../catalog/wallboxes/README.md), Beleg
  `agent/wallbox_treiber_test.go`). Das Wort sagt nichts über die Freigabe eines Modells. Keine Zeile in
  `edge-capabilities.json` (Begründung wie `plan_quittung`).
- `steuerlogik_scharf` (Steuerlogik Stufe 3, 14.11.2026): die Box nimmt auch eine scharf geschaltete Logik an
  (`bundle.armed`, gestellte Werte in `bundle.settings`; [Flow-Artefakt](flow-artifact.md#steuerlogik),
  [Steuerlogik](steuerlogik.md#scharf)) und gibt ihre Wünsche an den Schiedsrichter: Klasse `flow` (Rang 40), 45 s
  gültig, in jedem Takt erneuert, Quelle nur intern. Plan und Fristen-Rückfall lassen ihre Geräte in Ruhe, ein Gerät
  hat nie zwei Herren, und ohne die Schalter der Box geht kein Wunsch hinaus (Beleg `agent/steuerlogik_scharf_test.go`).
  Beide Box-Arten melden es. Die Cloud schaltet eine Logik nur an einer Box mit diesem Wort scharf; eine Box mit nur
  `steuerlogik_mitlauf` schaltet nie nach einer Logik und quittiert ein scharfes Bündel als Fehler.
- `steuerlogik_regeln` (Steuerlogik Stufe 6, Zusammenführen, 15.11.2026): der Kern kennt die Ergänzungen der Sprache,
  in die sich eine Regel des Regel-Baukastens übersetzt (das Formelwort `unknown` als Zweig von `if()`), und ist der
  Kern, den [regel-kern-vectors.json](regel-kern-vectors.json) gegen den Node-RED-Weg hält
  ([Zusammenführen](steuerlogik.md#zusammenführen-stufe-6-zweiter-teil); Beleg `logikdienst/regel/gleichheit_test.go`).
  Beide Box-Arten melden es. Die Cloud liefert eine Regel nur an eine Box mit diesem Wort als Logik des Kerns aus;
  ohne es lehnt sie eine Regel auf Edge Light weiter ab, und eine Docker-Box bleibt auf dem alten Weg.
- `steuerlogik_steuerarten` (Steuerlogik Stufe 6, Zusammenführen, dritter Teil, 15.11.2026): der Kern kennt die
  Ergänzungen der Sprache, in die sich eine Steuerart (die generierte Verbraucherregel) und der Heizstab-Regler
  übersetzen: die Quelle `site.surplus`, das Signal `power` eines Geräts, den Verlauf eines Zählers (`changes`,
  `oldest_change`) und den Ausgang `must_run` (Pflicht vor dem Fahrplan, Rang 70 wie die Pflichtregel); er ist der
  Kern, den die Gleichheitstests gegen [verbraucherregel-vectors.json](verbraucherregel-vectors.json) und
  [heizstab-regler-vectors.json](heizstab-regler-vectors.json) halten
  ([Zusammenführen](steuerlogik.md#zusammenführen-stufe-6-dritter-teil); Belege `logikdienst/steuerart/gleichheit_test.go`,
  `logikdienst/heizstabregler/gleichheit_test.go`). Beide Box-Arten melden es. Die Cloud liefert diese Übersetzungen
  nur an eine Box mit diesem Wort aus, nach dem Schalter der Anlage; ohne es bleiben Steuerart und Heizstab-Regler auf
  dem alten Weg.
- `bezugsgrenze_zeitfenster` (Hochlastzeiten, 01.01.2027): die Box wertet `grid_import_windows` aus beiden
  Fahrplänen aus ([Vertrag](../mqtt-schedule.schema.json), [Edge-Laufzeit](../../edge-runtime.md#bezugsgrenze-in-hochlastzeiten)),
  hält die Grenze auch mit veraltetem Fahrplan und meldet den Herzschlag-Block `hochlast` (Beleg
  `agent/hochlast_test.go`). Beide Box-Arten melden es. Ohne dieses Wort bleibt das Betriebsmodell für Hochlastzeiten
  an der Box gesperrt: eine ältere Box ließe das Feld ungelesen.
- `koppelbild` (PFC200 Stufe 4, 19.11.2026): die Box führt das [Koppelbild](koppelbild.md) einer Anlagensteuerung.
  Layer 1 liest die Quittung und schreibt das Telegramm in der Sitzung des Erzeuger-Bilds derselben Steuerung, nimmt die freigegebenen Stellplätze als Fähigkeiten (`actuate` mit `platz`), beantwortet die Probe-Art `koppel_test` und meldet den Herzschlag-Block `koppel` (Beleg `layer1/koppel_test.go`).
  Nur der Go-Kern meldet es, Edge Light und Edge Industrie (`box_arten: ["edge_light", "edge_industrie"]`); die Cloud schickt Stellplatz-Fähigkeiten und Schalt-Tests nur an eine Box mit diesem Wort.
- `koppel_hand` (14.12.2026): ein Eingriff von Hand darf die Leistungsgrenze einer Anlagensteuerung setzen
  ([Koppelbild §15](koppelbild.md), Vektoren [override-vectors.json](override-vectors.json) Block `auftrag`).
  Erlaubnis ist die Freigabe der Leistungsgrenze (die Registry nennt `limit_kw` nur dann), nicht
  `VP_CONSUMER_CONTROL_ENABLED`; `VP_CONTROL_ENABLED` bleibt der Hauptschalter. Der Wunsch steht mit Grund 4 `hand` im
  Koppelbild (Beleg `agent/koppel_hand_test.go`, `layer1/koppel_hand_test.go`). Nur der Go-Kern meldet es
  (`box_arten: ["edge_light", "edge_industrie"]`). Eine ältere Box verwirft so einen Auftrag still: ohne dieses Wort
  zeigt das Portal den Knopf „Leistung begrenzen“ nicht, und die Cloud lehnt das Setzen ab.
- `deye_modbus_tcp` (25.11.2026): die Box liest und steuert einen Deye über das Modbus TCP seines Datenlogger-Sticks
  (Kommunikation `deye_modbus_tcp`, Port 502, Geräteadresse 1; Beleg `layer1/deyemodbus_test.go`). Nur der Go-Kern
  meldet es (`box_arten: ["edge_light", "edge_industrie"]`). Die Cloud legt einen Deye auf diesem Weg nur an einer Box
  mit diesem Wort an (sonst 409): eine ältere Box fiele auf den Solarman-Weg zurück und lehnte die Anlage ab.
- `sma_emeter`: die Box liest einen SMA Energy Meter oder Sunny Home Manager aus dessen Multicast (Kommunikation `sma_emeter`,
  Identität ist die Seriennummer, sie sendet nichts an den Zähler; Beleg `layer1/smaemeter_test.go`). Nur der Go-Kern meldet es.
  Die Cloud legt einen solchen Zähler nur an einer Box mit diesem Wort an.
- `biogas_bild` (23.12.2026): die Box liest das [Biogas-Bild v1](biogas-bild.md) einer Anlagensteuerung (Funktionscode 4 ab Register 3000, einmal je Minute, nur lesend; Beleg `layer1/biogas_test.go`).
  Ihre Messwerte-Bibliothek gibt die `biogas.*`-Punkte der Katalogfamilie `voltpilot.biogas_bild_v1` (Laufzeitstand 2026.12.23.1) an diesen Leser, und der Server nimmt die Werte über die Metadaten dieses Laufzeitstands an.
  Nur der Go-Kern meldet es (`box_arten: ["edge_light", "edge_industrie"]`); die Palette der Docker-Box hat keinen Leser und lehnt diese Punkte mit `driver_unavailable` ab.
  Die Cloud fragt das Wort noch nirgends ab; die Auswahl von Biogas-Werten im Portal ist noch nicht gebaut.
- `phasenschutz` (02.01.2027): die Box liest den Netzstrom je Phase und kürzt das Laden an der Hauptsicherung ([Phasenschutz](../status-phase-protection.md), Beleg `agent/phasenschutz_test.go`).
  Misst ihr Zähler nur die Summe und ist der Schalter aus, sendet sie keinen Block `phase_protection`, genau wie eine ältere Box; erst dieses Wort unterscheidet beide.
  Ohne das Wort sagt das Portal unter Anlage › Netzanschluss, dass der Schutz eine neue Box-Version braucht, statt dem Zähler die Schuld zu geben.
  Nur der Go-Kern meldet es (`box_arten: ["edge_light", "edge_industrie"]`); die Docker-Box liest keine Phasenwerte.
- `sunspec_modellbeginn` (01.01.2027): die Box liest SunSpec-Katalogpunkte (Messwerte und Gerätemeldungen) ab dem ID-Register
  des Modells (`offset_words` zählt wie die SunSpec-Modelldefinitionen); Beleg `messwerte/sunspec_modellbeginn_test.go` und
  derselbe Vektor in der Palette der Docker-Box. Ältere Stände lesen zwei Register zu weit, deshalb nimmt die Cloud
  Netzspannung aus SunSpec-Punkten nur von einer Box mit diesem Wort ([netzspannung-v1](../netzspannung-v1.md)).
- `fern_neustart` (08.12.2026): die Box führt einen [Fern-Neustart](mqtt-fern-neustart.md) auf `.../v2/fern-neustart`
  aus - eine von drei festen Stufen (`programm`, `tunnel`, `box`), ohne Befehl oder Argument aus dem Auftrag - und
  quittiert Empfang und Ausführung (Beleg `internal/fernneustart/leitung_test.go`). Nur Edge Light meldet es
  (`box_arten: ["edge_light"]`): die Docker-Box läuft im Container, Edge Industrie hat weder den OpenWrt-Tunnel noch einen
  gebauten Neustart. Ohne dieses Wort antwortet die Route der Geräteakte 409 `nicht_unterstuetzt`.
- `assignment_effective_at` bleibt bekannt, wird aber **nicht gesendet**: die gebaute
  Übergabe zum Zeitpunkt arbeitet ausschließlich im Cloud-Zeitgeber (`37205f8f`,
  `QuellenUebergabe`, [Ausführungsweg](../../agents/root/uems-quellen-uebergabe.md)).
  Die Fähigkeit würde eine vorab zugestellte Zuständigkeit erst zum Gültigkeitsbeginn
  lokal ausführen. Diese lokale Zeitsteuerung ist nicht gebaut und nicht geplant (E8 = A);
  darum steht „Zuständigkeit ab Zeitpunkt“ in `edge-capabilities.json` unter
  `keine_faehigkeit` und erzeugt nie ein „Update nötig“.

Die Cloud fragt zentral `BoxFaehigkeiten.kann(deviceId, capability)` unter dem aktuellen
Mandanten ab: **gemeldet ODER laut Versions-Tabelle**. Eine positive Meldung gilt ohne
Release-Eintrag. Fehlend, `null` und `[]` lassen die Tabelle gelten; eine Teilmeldung
entzieht keine dort belegte Fähigkeit. Ein unbekannter Name gilt nie als unterstützt.
Die Tabelle bleibt Daten (`edge-capabilities.json`); die Ordnung kommt aus `release_seq`.
Das ersetzt die frühere, alleinige Auswertung eines vorhandenen `supports`-Blocks.

## Je Box-Art

`supports[]` und das Update-Backend (`update.backend` im Herzschlag) meldet jede Box **aus ihrem eigenen Build**: Edge
Light (`vp-edge-light`, Backend `light`) und die Docker-Box (`edge-app`, Backend `compose`, `quadlet` oder `mender`)
tragen je eine eigene Liste der gebauten Fähigkeiten. Ein Wort heißt „diese Box-Art in diesem Build kann es“; die Cloud
schließt nie von der einen Box-Art auf die andere (`ota/BoxArt`). Seit Paket 2 der Gerätesuche nennt jedes Programm seine
Box-Art (`edgemain.Options.BoxArt`): `cloud.BuiltSupports(boxArt)` gibt die Liste je Build, `cloud.UpdateBackend(boxArt)`
das Backend (`light`, `industrie` bzw. `compose`), mit dem die Box auch ein Release prüft. Eine Edge-Light-Box ab diesem Stand meldet
also `light`; ältere Stände melden weiter `compose`, darum bleibt die Erkennung am Versionsstempel in der API bestehen.
Edge Industrie (WAGO PFC200, `vp-edge-industrie`) ist derselbe Go-Kern unter der Box-Art `edge_industrie` und meldet `industrie`;
sie trägt dieselbe Liste wie Edge Light (`geraetesuche.GoKern`), bis auf `fern_neustart` (nur Edge Light).

Die Vektoren sagen je Wort, welche Box-Art es trägt: `box_arten` (wahlfrei; fehlt = jede Box-Art: `docker`, `edge_light`, `edge_industrie`).
`erzeuger_registerbild`, `anlagensteuerung_quelle` und seit B15 (Pi-Ablösung-Konzept) auch `measurement_config_per_component`
melden beide Box-Arten: Edge Light liest das Erzeuger-Bild mit dem Go-Zwilling (`internal/erzeugerbild`, verdrahtet in
`internal/layer1/erzeuger.go`), der gegen die Vertrags-Vektoren und die aus der Palette erzeugten
`erzeuger-laufzeit-vectors.json` geprüft ist, und die Messwerte-Bibliothek (`internal/messwerte`) liest einen geteilten
Punkt ebenso je Ziel einmal wie die Palette der Docker-Box. Damit bekommt eine Anlagensteuerung an einer Edge Light den
Mess-Plan mit `entity_id` je Komponente statt des zusammengelegten Plans: zwei Anlagensteuerungen an einer Box, die sich
Punktnamen teilen, werden einander zugeordnet statt benannt abgelehnt (`driver_unavailable`).
`koppelbild` meldet nur der Go-Kern (`box_arten: ["edge_light", "edge_industrie"]`): das Koppelbild läuft in Layer 1, die Docker-Box hat keines. Dasselbe gilt für `koppel_hand` und `biogas_bild` (der Leser des Biogas-Bilds steckt in Layer 1) und für `phasenschutz` (die Docker-Box liest keine Phasenwerte).
`fern_neustart` meldet nur Edge Light (`box_arten: ["edge_light"]`): die Stufen sind OpenWrt-Befehle (procd, `ubus`, `vp-wartung`, `reboot`).
Das Feld liest nur der Go-Test (`cloud/edge_supports_test.go`); Java und TS überlesen es.

Auch die Tabelle `edge-capabilities.json` kennt die Box-Art nicht: `BoxFaehigkeiten.effective` ordnet nach `release_seq`
über beide Linien, ein Edge-Light-Stand hinter dem `ab_release` eines Docker-Tags gälte also mit. Die Zeile
`geraetesuche` trägt deshalb `ab_release` null, bis die Tabelle je Box-Art liest; bis dahin belegt allein die eigene
Meldung der Box die Fähigkeit.

## Speicherung und Mischbetrieb

Der Listener prüft Topic-/Payload-Identität und den Box-Standort vor jeder Speicherung.
`device.supports` und `supports_reported_at` sind nullable; bestehende Zeilen bleiben
unverändert und nutzen die vorhandene RLS. Nur bekannte Namen werden gespeichert.
Unbekannte gültige Namen werden ignoriert und einmal je API-Prozess protokolliert
(auf 128 unterschiedliche Namen begrenzt). Ungültige Blöcke werden verworfen; ein
Fehler des Zusatzschreibwegs (eigene Transaktion, Log und Fehlerzähler) verhindert
weder Box-Lebenszeichen noch Quellenstatus.
Ältere Meldungen überschreiben keinen neueren Stand. Ein neuerer Herzschlag ohne Block
setzt den Bericht auf NULL zurück, beispielsweise nach Rücknahme auf eine ältere Box-Version.

Die bestehenden Box- und Flotten-Lesewege tragen den Bericht additiv. Der Kundenweg
trägt zusätzlich die durch die Cloud aufgelösten `capabilities`, damit auch künftige
Tabelleneinträge ohne ein öffentliches Release-Register richtig erscheinen.
Keine neue Ansicht und keine neue Route.

Neue Box an bisheriger Cloud: `EdgeSupportsLegacyListenerTest` wurde vor Änderung des
Listeners auf `origin/uems` (`2b3d51c7`) mit `clean test` ausgeführt. Der Zusatz wird
ignoriert, Quellenstatus und Lebenszeichen bleiben erhalten. Auch die heutige Produktion
auf `main` liest im Status-Zuhörer nur ihren jeweiligen Block und überliest `supports[]`.
Alte Box an neuer Cloud:
fehlender Block nutzt unverändert die Tabelle; die geteilten Vektoren und Listener-Tests
prüfen beide Richtungen sowie unbekannte Namen.

`RUNTIME_VERSION`, Tags, Release-Register und Rollout bleiben unverändert. Auf der Box
wirkt die Meldung erst mit einem späteren Edge-Release.
