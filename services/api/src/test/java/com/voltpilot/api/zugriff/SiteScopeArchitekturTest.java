package com.voltpilot.api.zugriff;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import com.voltpilot.api.zugriff.SqlAnweisungen.Treffer;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * Architektur-Test des Standort-Zauns (UEMS AP-03 IP-5, §6.2 Punkt 4): keine Abfrage auf die Messdaten — die
 * Telemetrie-Hypertables und ihre Rollups — ohne {@code site}-Join oder begründeten Eintrag in {@link #LISTE}.
 *
 * <p>{@code site_scope} filtert {@code site} und die Tabellen, die ihre Anlage oder ihren Standort selbst tragen. Die
 * Messdaten tragen nur den Mandanten-Zaun. Wer sie über {@code site_id}, {@code device_id} oder eine Komponente liest,
 * ohne über {@code site} zu gehen, ist nur dicht, wenn vorher etwas die Anlage geprüft hat — genau das steht in der
 * Liste, mit einem Beleg, den der Test nachliest.
 *
 * <p>Die Liste zählt je Datei und Tabelle die Anweisungen ohne {@code site}. Eine NEUE Anweisung macht den Test rot,
 * bis sie über {@code site} geht oder mit Grund eingetragen ist; eine entfernte ebenfalls, damit die Liste nie mehr
 * erlaubt als nötig. Der Scanner steht in {@link SqlAnweisungen}; die Tests unten zeigen, woran er anschlägt.
 */
class SiteScopeArchitekturTest {

    private static final Path QUELLE = Path.of("src/main/java/com/voltpilot/api");
    private static final String ZAUN_GERAET = "db/migration/V20260915190000__uems_site_scope.sql";

    enum Grund {
        /** Der Einstieg prüft die Anlage vorher: {@link Geltungsbereich} oder ein Lesen über {@code site}, das 404 gibt. */
        ANLAGE_GEPRUEFT,
        /** Komponentenlose Ablesung: RechtPruefung löst den Standort der Messstelle auf. */
        MESSSTELLE_GEPRUEFT,
        /** Das Gerät kommt nur aus {@code device}, das {@code site_scope} trägt: ein fremdes Gerät ist nicht da. */
        UEBER_GERAET,
        /** Die Reihe kommt nur aus {@code measurement_point}, das {@code site_scope} trägt. */
        UEBER_MESSKOMPONENTE,
        /** Liest je Anlage des Kundenbereichs, die Antwort nimmt nur Anlagen aus {@code site}; Summen-Teilansicht: IP-10. */
        ZEIGT_NUR_SICHTBARE,
        /** Nur Takt, Läufer oder Hörer — ohne Anfrage, also ohne Zugriff. */
        OHNE_ANFRAGE,
        /** Nur {@code /api/v1/admin/**} (platform-admin). */
        PLATTFORM,
        /** Das Literal ist kein SQL (Topic, Vokabular). */
        KEIN_SQL,
        /** Bekannte Lücke mit Folgepaket; der Wegweiser nennt sie beim Dateinamen. */
        OFFEN
    }

    /**
     * @param datei relativ zu {@code com/voltpilot/api}
     * @param beleg die Datei, die den Grund trägt: Java relativ zu {@code com/voltpilot/api}, {@code db/…} unter
     *     {@code src/main/resources}, {@code docs/…} im Repository
     * @param pruefzeichen der Text, der dort stehen muss
     */
    record Erlaubt(String datei, String tabelle, int anzahl, Grund grund, String beleg, String pruefzeichen) {}

    static final List<Erlaubt> LISTE = List.of(
            // Ablesungen besitzen keine Anlage/Box; beide Schreibwege prüfen die Messstelle.
            new Erlaubt("uems/AblesungRepository.java", "device_measurement_sample", 1,
                    Grund.MESSSTELLE_GEPRUEFT, "web/AblesungController.java",
                    "rechte.pruefen(aktion,RechtZiel.MESSSTELLE,m.id()"),
            // --- Einstieg prüft die Anlage
            new Erlaubt("measurement/MeasurementHistoryService.java", "device_measurement_sample", 3,
                    Grund.ANLAGE_GEPRUEFT, "measurement/MeasurementHistoryService.java",
                    "geltungsbereich.requireSite(scope.siteId())"),
            new Erlaubt("measurement/MeasurementHistoryService.java", "device_measurement_rollup_5m", 1,
                    Grund.ANLAGE_GEPRUEFT, "measurement/MeasurementHistoryService.java",
                    "geltungsbereich.requireSite(scope.siteId())"),
            new Erlaubt("measurement/MeasurementHistoryService.java", "device_measurement_rollup_15m", 1,
                    Grund.ANLAGE_GEPRUEFT, "measurement/MeasurementHistoryService.java",
                    "geltungsbereich.requireSite(scope.siteId())"),
            new Erlaubt("uems/KanalbindungService.java", "device_measurement_sample", 1,
                    Grund.ANLAGE_GEPRUEFT, "uems/KanalbindungService.java",
                    "geltung.siteVisible(anlagen.getFirst())"),
            new Erlaubt("uems/KanalbindungService.java", "device_measurement_sample", 2,
                    Grund.ANLAGE_GEPRUEFT, "uems/KanalbindungService.java", "geltung.siteVisible(site)"),
            new Erlaubt("repo/HistoryRepository.java", "telemetry", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "SiteDto site = sites.findById(siteId);"),
            new Erlaubt("repo/HistoryRepository.java", "telemetry_rollup_15m", 3, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "SiteDto site = sites.findById(siteId);"),
            new Erlaubt("repo/HistoryRepository.java", "telemetry_rollup_1h", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "SiteDto site = sites.findById(siteId);"),
            new Erlaubt("repo/HistoryRepository.java", "telemetry_rollup_1d", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "SiteDto site = sites.findById(siteId);"),
            new Erlaubt("repo/HistoryRepository.java", "telemetry_v2_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "SiteDto site = sites.findById(siteId);"),
            // Tagesansichten (Entscheid 12.12.2026, Speicherplatz Datenebene): EIN Text für die Viertelstunden aus
            // Rohwert oder Verdichtung. Die Bedingung mit site_id setzt der Aufrufer: HistoryRepository.v2DayBuckets
            // (SiteController, Anlage über sites.findById) und EntityHistoryRepository v2Rows/energySeries
            // (EntityController, geltungsbereich.requireSite) - dieselben Einstiege wie vor dem Umzug.
            new Erlaubt("repo/TelemetryV2Viertelstunden.java", "telemetry_v2", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "SiteDto site = sites.findById(siteId);"),
            new Erlaubt("repo/TelemetryV2Viertelstunden.java", "telemetry_v2_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "SiteDto site = sites.findById(siteId);"),
            new Erlaubt("repo/TelemetryRepository.java", "telemetry", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "geltungsbereich.requireSite(siteId);"),
            new Erlaubt("repo/ScheduleRepository.java", "telemetry", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "geltungsbereich.requireSite(siteId);"),
            // Löschvorschau und Löschen der Anlage.
            new Erlaubt("repo/SeriesRepository.java", "telemetry", 2, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "geltungsbereich.requireSite(siteId);"),
            new Erlaubt("repo/SeriesRepository.java", "telemetry_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "geltungsbereich.requireSite(siteId);"),
            new Erlaubt("repo/SeriesRepository.java", "telemetry_rollup_1h", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "geltungsbereich.requireSite(siteId);"),
            new Erlaubt("repo/SeriesRepository.java", "telemetry_rollup_1d", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteController.java", "geltungsbereich.requireSite(siteId);"),
            // S5 „fehlt eine Einheit?": die PV-Spitze der Anlage; der Einstieg prüft sie vorher.
            new Erlaubt("repo/EinheitGeraetRepository.java", "telemetry_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/MastrController.java", "geltungsbereich.requireSite(siteId);"),
            // Verlauf einer Komponente und Eigene Auswertung.
            new Erlaubt("repo/EntityHistoryRepository.java", "telemetry", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/EntityController.java", "geltungsbereich.requireSite"),
            new Erlaubt("repo/EntityHistoryRepository.java", "telemetry_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/EntityController.java", "geltungsbereich.requireSite"),
            // Die Naht v1/v2 (spliceInstant): erster Rohwert und erster Eimer der Verdichtung davor. Die
            // Tagesansichten von v2Rows und energySeries lesen über TelemetryV2Viertelstunden.
            new Erlaubt("repo/EntityHistoryRepository.java", "telemetry_v2", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/EntityController.java", "geltungsbereich.requireSite"),
            new Erlaubt("repo/EntityHistoryRepository.java", "telemetry_v2_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/EntityController.java", "geltungsbereich.requireSite"),
            new Erlaubt("repo/EntityHistoryRepository.java", "telemetry_v2_rollup_1h", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/EntityController.java", "geltungsbereich.requireSite"),
            // Energie je Komponente (#1776): energy() ruft vorher requireSite und sucht die
            // Komponente über entityForSite, bevor energySeries die Reihen liest (Tag: TelemetryV2Viertelstunden).
            new Erlaubt("repo/EntityHistoryRepository.java", "telemetry_v2_rollup_1h", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/EntityController.java", "geltungsbereich.requireSite"),
            // Alerting Scheibe 2 (§6.4, §6.8 Entwurf 1): der 30-Tage-Probelauf. Bezug `anlage` prüft
            // ProbelaufService vorher selbst (telemetry_v2_rollup_15m trägt nur den Mandanten-Zaun);
            // Bezug `komponente` kommt nur über die site_scope-gezäunte measurement_point-Auflösung.
            new Erlaubt("ueberwachung/ProbelaufRepository.java", "telemetry_v2_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "ueberwachung/ProbelaufService.java", "geltungsbereich.requireSite(bezug.id())"),
            new Erlaubt("ueberwachung/ProbelaufRepository.java", "telemetry_v2_rollup_15m", 1, Grund.UEBER_MESSKOMPONENTE,
                    "ueberwachung/ProbelaufService.java", "repo.anlageDerKomponente(bezug.id())"),
            new Erlaubt("repo/EntityHistoryRepository.java", "telemetry_v2_rollup_1d", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/EntityController.java", "geltungsbereich.requireSite"),
            // Erlöse je Anlage (Speicher-Bank, Start-SoC).
            new Erlaubt("repo/EarningsRepository.java", "telemetry", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteEarningsController.java", "SiteDto site = sites.findById(siteId);"),
            new Erlaubt("repo/EarningsRepository.java", "telemetry_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteEarningsController.java", "SiteDto site = sites.findById(siteId);"),
            // Ladungen mit Herkunft und Geld (#1594): die Hausbilanz je Viertelstunde DIESER Anlage;
            // die Route transactions/economics ruft vorher requireSite.
            new Erlaubt("repo/ChargingEconomicsRepository.java", "telemetry_rollup_15m", 1, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteOcppController.java", "geltungsbereich.requireSite(siteId);"),
            // I/O-Modul (main #1202/8edb7c6da): Ausgangszahl und Ein-/Ausgangszustände je Modul DIESER Anlage;
            // beide Routen (consumer-options, io-modules/{id}/zustand) rufen vorher requireSite.
            new Erlaubt("consumers/ConsumerRepository.java", "telemetry_v2", 2, Grund.ANLAGE_GEPRUEFT,
                    "web/SiteConsumerController.java", "geltungsbereich.requireSite(siteId);"),
            // Biogas-Lage, ueblich(): der übliche Temperaturbereich je Behälter. Die Route prüft vorher die Anlage; die
            // entity_id - auch im Schlüssel des Fünf-Minuten-Speichers - kommt nur aus steuerungen(siteId). Das
            // Einrichten liest danach die Lage der Anlage, deren Steuerung es über measurement_point gefunden hat.
            new Erlaubt("biogasbefund/BiogasBefundRepository.java", "device_measurement_sample", 1,
                    Grund.ANLAGE_GEPRUEFT, "biogasbefund/BiogasLageController.java",
                    "geltungsbereich.requireSite(siteId);\n        return dienst.lage(siteId);"),

            // --- über Gerät oder Messkomponente, die selbst site_scope tragen
            // last_seen EINER Box: eine Hilfe lastSeen(alias) für alle vier Lesewege (main da0b6129f), v1- und
            // v2-Ankunft je device.id; das Gerät selbst trägt site_scope.
            new Erlaubt("repo/DeviceRepository.java", "telemetry", 1, Grund.UEBER_GERAET, ZAUN_GERAET,
                    "CREATE POLICY site_scope ON device"),
            new Erlaubt("repo/DeviceRepository.java", "telemetry_v2", 1, Grund.UEBER_GERAET, ZAUN_GERAET,
                    "CREATE POLICY site_scope ON device"),
            new Erlaubt("repo/OverviewRepository.java", "telemetry", 1, Grund.UEBER_GERAET, ZAUN_GERAET,
                    "CREATE POLICY site_scope ON device"),
            // Geräte-Daten löschen: das Gerät kommt aus devices.findById, danach die Rollups seiner Anlage.
            // Der Neuaufbau nach dem Löschen liest telemetry_anlage_15m(…, site) statt telemetry
            // (V20260922170000); geblieben sind die beiden DELETE.
            new Erlaubt("repo/SeriesRepository.java", "telemetry", 1, Grund.UEBER_GERAET, "web/DeviceController.java",
                    "devices.findById(deviceId)"),
            new Erlaubt("repo/SeriesRepository.java", "telemetry_rollup_15m", 3, Grund.UEBER_GERAET,
                    "web/DeviceController.java", "devices.findById(deviceId)"),
            new Erlaubt("repo/SeriesRepository.java", "telemetry_rollup_1h", 3, Grund.UEBER_GERAET,
                    "web/DeviceController.java", "devices.findById(deviceId)"),
            new Erlaubt("repo/SeriesRepository.java", "telemetry_rollup_1d", 2, Grund.UEBER_GERAET,
                    "web/DeviceController.java", "devices.findById(deviceId)"),
            // Das Gerät kommt aus selections.deviceScope (Tabelle device), ein fremdes Gerät ist 404.
            new Erlaubt("geraetemeldung/GeraeteMeldungenRepository.java", "device_measurement_sample", 2,
                    Grund.UEBER_GERAET, ZAUN_GERAET, "CREATE POLICY site_scope ON device"),
            new Erlaubt("measurement/SpeicherklasseHistorie.java", "device_measurement_sample", 1,
                    Grund.UEBER_MESSKOMPONENTE, "uems/MessstelleQuelleRepository.java", "measurement_point"),
            new Erlaubt("uems/MessstelleFormelWerteRepository.java", "device_measurement_sample", 3,
                    Grund.UEBER_MESSKOMPONENTE, "uems/MessstelleFormelWerteRepository.java", "FROM measurement_point mp"),
            new Erlaubt("uems/MessstelleFormelWerteRepository.java", "device_measurement_rollup_15m", 1,
                    Grund.UEBER_MESSKOMPONENTE, "uems/MessstelleFormelWerteRepository.java", "FROM measurement_point mp"),
            new Erlaubt("uems/QuelleAnteilWerte.java", "device_measurement_sample", 1, Grund.UEBER_MESSKOMPONENTE,
                    "uems/QuelleAnteilWerte.java", "measurement_point"),
            // EZ-6 juengste(): die jüngsten Werte EINER Anlagensteuerung. Die entity_id kommt nur aus STEUERUNG
            // (geraet und measurement_point, beide mit Standort-Policy) - Werte-Fläche, Geräte-Form und der
            // erzeuger-Leser der Überwachung reichen nur die dort gelesene Komponente weiter.
            new Erlaubt("erzeuger/AnlagensteuerungRepository.java", "device_measurement_sample", 1,
                    Grund.UEBER_MESSKOMPONENTE, "erzeuger/AnlagensteuerungRepository.java",
                    "JOIN measurement_point m ON m.id = v.entity_id"),
            // EZ-10 verlauf(): die Kurven EINER Anlagensteuerung für Verlauf › Messwerte. Der Dienst prüft vorher die
            // Anlage (404) und nimmt die entity_id nur aus einer Steuerung dieser Anlage (STEUERUNG wie oben).
            new Erlaubt("erzeuger/AnlagensteuerungRepository.java", "device_measurement_sample", 1,
                    Grund.ANLAGE_GEPRUEFT, "erzeuger/AnlagensteuerungService.java",
                    "filter(x -> x.siteId().equals(siteId))"),
            // EZ-23 wechsel(): die Zustandswechsel des Tages für das Erzeuger-Cockpit. Der Dienst prüft vorher die
            // Anlage (anlageSichtbar über site, sonst 404) und nimmt die entity_id nur aus steuerungen(siteId).
            new Erlaubt("erzeuger/AnlagensteuerungRepository.java", "device_measurement_sample", 1,
                    Grund.ANLAGE_GEPRUEFT, "erzeuger/ErzeugerJetztService.java",
                    "List<Steuerung> steuerungen = repo.steuerungen(siteId);"),
            // Biogas-Meldungen, letzterWert() und anlagenMitPunkt(): beide beginnen bei measurement_point und nehmen die
            // Messwerte nur über dessen id; letzterWert() grenzt dazu auf die Anlage der Regel ein.
            new Erlaubt("biogasbefund/BiogasBefundRepository.java", "device_measurement_sample", 1,
                    Grund.UEBER_MESSKOMPONENTE, "biogasbefund/BiogasBefundRepository.java",
                    "SELECT l.time, l.zahl FROM measurement_point m"),
            new Erlaubt("biogasbefund/BiogasBefundRepository.java", "device_measurement_sample", 1,
                    Grund.UEBER_MESSKOMPONENTE, "biogasbefund/BiogasBefundRepository.java",
                    "SELECT DISTINCT m.site_id FROM measurement_point m"),

            // --- liest je Anlage, zeigt nur sichtbare (Teilansicht der Summen: IP-10)
            new Erlaubt("repo/OverviewRepository.java", "telemetry_rollup_15m", 1, Grund.ZEIGT_NUR_SICHTBARE,
                    "web/OverviewController.java", "sites.findAll()"),
            // Zwei: Start-SoC und der gemessene Betriebsbereich des Vergleichsspeichers je Monat (main #1310, M1) - je
            // Anlage gerechnet, die Antwort nimmt nur die Zeilen aus sites.findAll(). Der Monatsanker (main caf807de9)
            // liest seit #1850 über `FROM site s` (Standort-Zaun der site-Policy) und steht darum nicht mehr hier.
            new Erlaubt("repo/EarningsRepository.java", "telemetry_rollup_15m", 2, Grund.ZEIGT_NUR_SICHTBARE,
                    "web/EarningsController.java", "sites.findAll()"),
            // Zwei: latestValues (Bestand) und liveValues mit 30-s-Mittel (main 5f155b124, K8) - dieselben Aufrufer.
            new Erlaubt("topology/TopologyRepository.java", "telemetry_v2", 2, Grund.ZEIGT_NUR_SICHTBARE,
                    "web/OverviewController.java", "sites.findAll()"),

            // --- ohne Anfrage
            new Erlaubt("uems/LueckenMelder.java", "device_measurement_sample", 11, Grund.OHNE_ANFRAGE,
                    "uems/LueckenLaeufer.java", "@Scheduled"),
            new Erlaubt("uems/LueckenMelder.java", "telemetry", 3, Grund.OHNE_ANFRAGE, "uems/LueckenLaeufer.java",
                    "@Scheduled"),
            new Erlaubt("uems/SpaetankunftMelder.java", "device_measurement_sample", 2, Grund.OHNE_ANFRAGE,
                    "uems/ViertelstundeLaeufer.java", "@Scheduled"),
            new Erlaubt("uems/ViertelstundeVerdichter.java", "device_measurement_sample", 3, Grund.OHNE_ANFRAGE,
                    "uems/ViertelstundeLaeufer.java", "@Scheduled"),
            new Erlaubt("uems/KanalbindungLauf.java", "device_measurement_sample", 3, Grund.OHNE_ANFRAGE,
                    "uems/EndgueltigkeitLaeufer.java", "@Scheduled"),
            // UEMS EZ-7: der Vorgaben-Läufer liest die Werte je Anlagensteuerung unter dem Mandanten des Takts.
            new Erlaubt("erzeuger/VorgabenLaufRepository.java", "device_measurement_sample", 3, Grund.OHNE_ANFRAGE,
                    "erzeuger/VorgabenLaeufer.java", "@Scheduled"),
            // Biogas-Befunde: gelernt(), anstieg(), stillstaende() und ihre ersteProbe(tenant, entity) ruft nur der
            // Minutentakt, mit der Komponente aus steuerungen(siteId) unter dem Mandanten des Takts.
            new Erlaubt("biogasbefund/BiogasBefundRepository.java", "device_measurement_sample", 4,
                    Grund.OHNE_ANFRAGE, "biogasbefund/BiogasBefundLaeufer.java", "@Scheduled"),
            // ersteProbe(site) liest über measurement_point, merkt sich die Zeit aber im Speicher: ein gemerkter Wert
            // geht an der Policy vorbei. Dicht ist sie nur, weil allein der Takt der Überwachung sie ruft - eine
            // Route, die sie braucht, muss vorher requireSite rufen und hier unter ANLAGE_GEPRUEFT stehen.
            new Erlaubt("biogasbefund/BiogasBefundRepository.java", "device_measurement_sample", 1,
                    Grund.OHNE_ANFRAGE, "ueberwachung/UeberwachungsLaeufer.java", "@Scheduled"),
            new Erlaubt("repo/FleetMetricsRepository.java", "telemetry", 1, Grund.OHNE_ANFRAGE,
                    "metrics/FleetMetricsCollector.java", "@Scheduled"),
            // L1-Plattform-Dienste (#1758): newestTelemetryAt() liefert nur einen Zeitstempel,
            // der ganze Controller trägt den platform-admin-Zaun.
            new Erlaubt("repo/FleetMetricsRepository.java", "telemetry", 1, Grund.PLATTFORM,
                    "web/AdminPlattformDiensteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            // AP-07 IP-16: systemweiter, taeglich gecachter Speicher-Waechter
            // ueber die BYPASSRLS-Admin-Rolle; nie in einem Kunden-Request.
            new Erlaubt("repo/DbHealthMetricsRepository.java", "device_measurement_sample", 1,
                    Grund.OHNE_ANFRAGE, "metrics/DbStorageMetricsCollector.java", "@Scheduled"),
            // Die Plan-Tabelle nennt die vier physischen Tabellen nur als Daten,
            // nicht als SQL; der Scanner erkennt ihren Text trotzdem.
            new Erlaubt("metrics/DbHealthMetrics.java", "device_measurement_sample", 1,
                    Grund.KEIN_SQL, "metrics/DbHealthMetrics.java", "STORAGE_PLAN"),
            new Erlaubt("repo/ConsumerRequirementStateRepository.java", "telemetry_v2", 1, Grund.OHNE_ANFRAGE,
                    "consumers/ConsumerRuntimeStatusListener.java", "client.subscribe(STATUS_FILTER"),
            // Entladegrenze am Deye-Wechselrichter (#1797): der Abgleich läuft über alle Anlagen im Takt,
            // nie aus einem Kundenrequest.
            new Erlaubt("entities/WechselrichterUntergrenzeRepository.java", "device_measurement_sample", 1,
                    Grund.OHNE_ANFRAGE, "entities/WechselrichterUntergrenzeLaeufer.java", "@Scheduled"),

            // --- Plattform
            // boxes() und deviceStatsPerSite(): ausschließlich der plattformweiten Admin-Flotte
            // übergeben; der Controller trägt den belegten platform-admin-Zaun.
            new Erlaubt("repo/AdminFleetRepository.java", "telemetry", 2, Grund.PLATTFORM,
                    "web/AdminFleetController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            // AP-15 IP-21: der Netzpunkt der führenden Box beim Auslösen der Sprungprobe (nur /admin) und beim
            // Auswerten des Box-Berichts (MQTT-Hörer, ohne Anfrage); die Probe gehört zu Verbund und Anlage.
            new Erlaubt("uems/SprungprobeRepository.java", "telemetry", 1, Grund.PLATTFORM,
                    "web/AdminGemeinsameSteuerungController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("uems/SprungprobeRepository.java", "telemetry", 1, Grund.OHNE_ANFRAGE,
                    "uems/SprungprobeBerichtListener.java", " extends Rueckmeldeweg "),
            new Erlaubt("repo/AdminFleetRepository.java", "telemetry_rollup_15m", 2, Grund.PLATTFORM,
                    "web/AdminFleetController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("repo/TenantRepository.java", "telemetry", 1, Grund.PLATTFORM, "web/AdminController.java",
                    "hasRole('platform-admin')"),
            new Erlaubt("repo/TenantRepository.java", "telemetry_rollup_15m", 1, Grund.PLATTFORM,
                    "web/AdminController.java", "hasRole('platform-admin')"),
            new Erlaubt("repo/TenantRepository.java", "telemetry_rollup_1h", 1, Grund.PLATTFORM,
                    "web/AdminController.java", "hasRole('platform-admin')"),
            new Erlaubt("repo/TenantRepository.java", "telemetry_rollup_1d", 1, Grund.PLATTFORM,
                    "web/AdminController.java", "hasRole('platform-admin')"),
            // Vom-Kunden-lösen-Befund (L1, vp-plattform-admin-box-benutzer-konzept) und Box verbinden
            // S4 ("Andere Kennung", L4): die geteilte Abfrage von AdminBoxLoesenRepository (vor dem
            // Sperren, BYPASSRLS, nur aus AdminGeraeteAkteController, platform-admin) und
            // BoxLoesenRepository (unter der Sperre). Letztere erreichen zwei Wege denselben
            // gezählten Text in DIESER Datei: der Admin-Weg mit gesetztem TenantContext
            // (BenutzerService.erster-Muster) UND seit L4 DeviceController.claim (Kunde, ersetzt) -
            // dort dicht, weil d.id vorher über das RLS-gezäunte devices.findById aufgelöst wird: ein
            // fremder Mandant sieht die Zeile gar nicht, genau wie Grund.UEBER_GERAET anderswo.
            new Erlaubt("geraete/BoxBefundSql.java", "telemetry", 1, Grund.PLATTFORM,
                    "web/AdminGeraeteAkteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("geraete/BoxBefundSql.java", "telemetry_v2", 1, Grund.PLATTFORM,
                    "web/AdminGeraeteAkteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("geraete/BoxBefundSql.java", "device_measurement_sample", 1, Grund.PLATTFORM,
                    "web/AdminGeraeteAkteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            // Endgültig löschen (vierter Löschweg, vp-box-endgueltig-loeschen): die EINE Bestands-
            // Abfrage von BoxDatenBestand - dasselbe Muster wie BoxBefundSql darüber. Gelesen von
            // AdminBoxEndgueltigRepository (BYPASSRLS, nur aus AdminGeraeteAkteController,
            // platform-admin); das Statement selbst joint site/tenant, nur die EXISTS-Unterabfragen
            // je Datenart zählen hier als "ohne site" - sie sind über d.id auf GENAU eine Box der
            // schon gejointen Anlage gebunden.
            new Erlaubt("geraete/BoxDatenBestand.java", "telemetry", 1, Grund.PLATTFORM,
                    "web/AdminGeraeteAkteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("geraete/BoxDatenBestand.java", "telemetry_v2", 1, Grund.PLATTFORM,
                    "web/AdminGeraeteAkteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("geraete/BoxDatenBestand.java", "device_measurement_sample", 1, Grund.PLATTFORM,
                    "web/AdminGeraeteAkteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            // MIT_MANDANT nennt die Tabelle nur als Daten: ihre EXISTS-Unterabfrage bekommt die tenant_id dazu.
            new Erlaubt("geraete/BoxDatenBestand.java", "device_measurement_sample", 1, Grund.KEIN_SQL,
                    "geraete/BoxDatenBestand.java", "MIT_MANDANT = java.util.Set.of(\"device_measurement_sample\")"),
            new Erlaubt("geraete/BoxDatenBestand.java", "device_measurement_rollup_5m", 1, Grund.PLATTFORM,
                    "web/AdminGeraeteAkteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("geraete/BoxDatenBestand.java", "device_measurement_rollup_15m", 1, Grund.PLATTFORM,
                    "web/AdminGeraeteAkteController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            // Kunde sofort löschen (vp-kunde-sofort-loeschen): KundeDatenBestand ordnet wie BoxDatenBestand
            // jede Tabelle ihrer Datenart zu; die Bestands-Abfrage entsteht dynamisch (abfrage(), für den
            // Scanner unsichtbar) und läuft nur über AdminKundeLoeschbarkeitController (platform-admin)
            // und die Wache des Löschzugs. Der Scanner sieht nur das Vokabular-Literal.
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "telemetry", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "telemetry_rollup_15m", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "telemetry_rollup_1h", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "telemetry_rollup_1d", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "telemetry_v2", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "telemetry_v2_rollup_15m", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "telemetry_v2_rollup_1h", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "telemetry_v2_rollup_1d", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "device_measurement_sample", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "device_measurement_rollup_5m", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),
            new Erlaubt("kundenbereich/KundeDatenBestand.java", "device_measurement_rollup_15m", 1, Grund.PLATTFORM,
                    "web/AdminKundeLoeschbarkeitController.java", "@PreAuthorize(\"hasRole('platform-admin')\")"),

            // --- kein SQL
            new Erlaubt("uems/EreignisVokabular.java", "telemetry", 1, Grund.KEIN_SQL, "uems/EreignisVokabular.java",
                    "STROM = List.of(\"telemetry\""),
            new Erlaubt("consumers/LoadResidualReplanListener.java", "telemetry", 1, Grund.KEIN_SQL,
                    "consumers/LoadResidualReplanListener.java", "\"telemetry\".equals(parts[4])"),
            // AP-20 IP-17: das Literal ordnet eine Tabelle ihrer Objektart (Ordner) zu. Gelesen wird über den Katalog
            // (Tabellenname aus pg_class, für den Scanner unsichtbar) und nur vom Kundenadministrator — unternehmensweit,
            // der Standort-Zaun hat für ihn nichts zu filtern; jede andere Person bekommt vorher 403.
            new Erlaubt("kundenbereich/Gesamtabzug.java", "telemetry", 1, Grund.KEIN_SQL,
                    "web/UnternehmenAbzugController.java", "if (!KundenbereichEndeFilter.kundenadministrator(z)"));

    @Test
    void keineAbfrageAufMessdatenOhneSiteOderBegruendetenEintrag() throws IOException {
        Map<String, List<String>> ist = new TreeMap<>();
        try (Stream<Path> dateien = Files.walk(QUELLE)) {
            for (Path p : dateien.filter(x -> x.toString().endsWith(".java")).sorted().toList()) {
                String datei = QUELLE.relativize(p).toString().replace('\\', '/');
                for (Treffer t : SqlAnweisungen.treffer(Files.readString(p))) {
                    ist.computeIfAbsent(datei + " " + t.tabelle(), k -> new ArrayList<>())
                            .add("Zeile " + t.zeile() + ": " + t.auszug());
                }
            }
        }
        Map<String, Integer> soll = new TreeMap<>();
        LISTE.forEach(e -> soll.merge(e.datei() + " " + e.tabelle(), e.anzahl(), Integer::sum));

        List<String> fehler = new ArrayList<>();
        for (String k : ist.keySet()) {
            int gefunden = ist.get(k).size();
            int erlaubt = soll.getOrDefault(k, 0);
            if (gefunden > erlaubt) {
                fehler.add("Abfrage auf Messdaten ohne site: " + k + " (" + gefunden + ", erlaubt " + erlaubt
                        + ") — über site joinen, vorher Geltungsbereich.requireSite rufen und in LISTE begründen\n    "
                        + String.join("\n    ", ist.get(k)));
            }
        }
        soll.forEach((k, erlaubt) -> {
            int gefunden = ist.getOrDefault(k, List.of()).size();
            if (gefunden < erlaubt) {
                fehler.add("LISTE veraltet: " + k + " erlaubt " + erlaubt + ", gefunden " + gefunden);
            }
        });
        System.out.printf("Standort-Zaun: %d Anweisungen auf Messdaten ohne site in %d Datei/Tabelle-Paaren, "
                + "%d Einträge in der Liste%n", ist.values().stream().mapToInt(List::size).sum(), ist.size(), LISTE.size());
        assertThat(fehler).isEmpty();
    }

    @Test
    void jederEintragBelegtSeinenGrund() throws IOException {
        for (Erlaubt e : LISTE) {
            Path beleg = aufloesen(e.beleg());
            assertThat(beleg).as(e.toString()).exists();
            assertThat(Files.readString(beleg)).as(e.datei() + " → " + e.beleg()).contains(e.pruefzeichen());
            assertThat(e.anzahl()).as(e.toString()).isPositive();
            if (e.grund() == Grund.OFFEN) {
                assertThat(e.beleg()).as("eine offene Lücke steht im Wegweiser").startsWith("docs/");
            }
        }
    }

    /**
     * Die Aufhebung des Standort-Zauns bleibt die Ausnahme: genau diese Dateien rufen sie.
     *
     * <p>Beide geben daraus nichts Unsichtbares aus: die Selbstauskunft rechnet die Sichtbarkeit selbst nach
     * dem Rechte-Vertrag, und {@code TeilansichtDienst} liest ausschließlich eine KARDINALZAHL — wie viele
     * Standorte der Kundenbereich hat (AP-03 IP-10). Beide halten die Aufhebung in einer eigenen Transaktion,
     * damit sie mit der Abfrage endet.
     */
    @Test
    void denGanzenKundenbereichLesenNurZweiStellen() throws IOException {
        List<String> aufrufer = new ArrayList<>();
        try (Stream<Path> dateien = Files.walk(QUELLE)) {
            for (Path p : dateien.filter(x -> x.toString().endsWith(".java")).sorted().toList()) {
                String datei = QUELLE.relativize(p).toString().replace('\\', '/');
                if (!datei.equals("zugriff/Geltungsbereich.java")
                        && Files.readString(p).contains("ganzenKundenbereichLesen(")) {
                    aufrufer.add(datei);
                }
            }
        }
        assertThat(aufrufer).containsExactly("zugriff/Selbstauskunft.java", "zugriff/TeilansichtDienst.java");
    }

    @Test
    void kennzahlenBerichteUndExporteFuehrenZumSelbenPruefpunkt() throws IOException {
        for (String dienst : List.of("uems/KennzahlService.java", "uems/BerichtService.java", "uems/BestandGeraeteCsv.java")) {
            assertThat(Files.readString(QUELLE.resolve(dienst))).as(dienst).contains("Geltungsbereich.requireScope(");
        }
        assertThat(Files.readString(QUELLE.resolve("uems/KennzahlWerteService.java")))
                .contains("kennzahlen.eine(id)", "kennzahlen.fassungen(id)");
        assertThat(Files.readString(QUELLE.resolve("cockpit/EigeneAuswertungService.java")))
                .contains("geltungsbereich.requireSite(siteId)");
        assertThat(Files.readString(QUELLE.resolve("measurement/MeasurementHistoryService.java")))
                .contains("geltungsbereich.requireSite(scope.siteId())", "geltungsbereich.requireSite(siteId)");
    }

    // ------------------------------------------------------------------ woran der Scanner anschlägt

    @Test
    void eineAbfrageOhneSiteWirdGefunden() {
        String quelle = """
                class A {
                    List<X> werte(UUID site) {
                        return jdbc.query("SELECT time, pv_kw FROM telemetry WHERE site_id = ? ORDER BY time", M, site);
                    }
                }
                """;
        assertThat(SqlAnweisungen.treffer(quelle)).extracting(Treffer::zeile, Treffer::tabelle)
                .containsExactly(tuple(3, "telemetry"));
    }

    @Test
    void nurEinJoinUeberSiteSelbstMachtDieAbfrageDicht() {
        assertThat(tabellen("jdbc.query(\"SELECT r.pv_kwh FROM telemetry_rollup_15m r JOIN site s ON s.id = r.site_id\");"))
                .isEmpty();
        assertThat(tabellen("jdbc.query(\"SELECT 1 FROM device_measurement_sample d WHERE EXISTS "
                + "(SELECT 1 FROM site WHERE id = d.site_id)\");")).isEmpty();
        assertThat(tabellen("jdbc.query(\"SELECT 1 FROM telemetry t JOIN site_plan_run p ON p.site_id = t.site_id\");"))
                .containsExactly("telemetry");
        assertThat(tabellen("jdbc.query(\"SELECT 1 FROM telemetry_v2 t -- JOIN site s\\n WHERE t.site_id = ?\");"))
                .containsExactly("telemetry_v2");
        assertThat(tabellen("jdbc.update(\"DELETE FROM device_measurement_rollup_5m WHERE device_id = ?\");"))
                .containsExactly("device_measurement_rollup_5m");
    }

    @Test
    void konstantenUndTextbloeckeWerdenAnIhrerVerwendungGeprueft() {
        String quelle = """
                class B {
                    private static final String AUS_ROLLUP = "FROM device_measurement_rollup_15m r ";
                    private static final String MIT_SITE = "JOIN site s ON s.id = r.site_id ";
                    List<X> offen() { return jdbc.query("SELECT r.value " + AUS_ROLLUP + "WHERE r.site_id = ?", M); }
                    List<X> dicht() { return jdbc.query("SELECT r.value " + AUS_ROLLUP + MIT_SITE, M); }
                    List<X> block() {
                        return jdbc.query(\"""
                                SELECT s.value
                                  FROM device_measurement_sample s
                                 WHERE s.entity_id = ?
                                \""", M);
                    }
                }
                """;
        assertThat(SqlAnweisungen.treffer(quelle)).extracting(Treffer::zeile, Treffer::tabelle)
                .containsExactly(tuple(4, "device_measurement_rollup_15m"), tuple(7, "device_measurement_sample"));
    }

    @Test
    void einTabellennameAlsTextZaehltAuchOhneFrom() {
        assertThat(tabellen("String tabelle = grob ? \"telemetry_rollup_1h\" : \"telemetry_rollup_15m\";"))
                .containsExactlyInAnyOrder("telemetry_rollup_1h", "telemetry_rollup_15m");
        assertThat(tabellen("log.info(\"telemetry_rollup_15m neu gerechnet\");")).isEmpty();
    }

    @Test
    void javaKommentareZaehlenNicht() {
        assertThat(tabellen("// jdbc.query(\"SELECT 1 FROM telemetry\");\n/* SELECT 1 FROM telemetry_v2 */ int x = 1;"))
                .isEmpty();
    }

    private static List<String> tabellen(String quelle) {
        return SqlAnweisungen.treffer(quelle).stream().map(Treffer::tabelle).toList();
    }

    private static Path aufloesen(String beleg) {
        if (beleg.startsWith("docs/")) {
            return Path.of("../..").resolve(beleg);
        }
        if (beleg.startsWith("db/")) {
            return Path.of("src/main/resources").resolve(beleg);
        }
        return QUELLE.resolve(beleg);
    }
}
