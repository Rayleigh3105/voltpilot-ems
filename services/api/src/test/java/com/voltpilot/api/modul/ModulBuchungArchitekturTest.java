package com.voltpilot.api.modul;

import static java.util.Map.entry;
import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.kundenbereich.LaeuferBeendetArchitekturTest;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * Jeder Weg an die Box fragt dieselbe Buchung (VOE-156, Teil modul-sperre), wie jeder Läufer {@code tenant.beendet_am}
 * fragt ({@code LaeuferBeendetArchitekturTest}): jede Klasse, die über {@code verbundenerClient()} an einen Broker
 * sendet, fragt {@code ModulSperre} ({@link #MIT_BUCHUNG}) - oder steht mit Grund in {@link #OHNE_BUCHUNG}. Die Stellen,
 * die Plan, Regeln und Aufträge zurückziehen, stehen in {@link #LIEST_BUCHUNG}. Alle Listen sind genau.
 *
 * <p>Gelesen wird der Quelltext: "fragt" heißt, die Klasse nennt {@code ModulSperre}.
 */
class ModulBuchungArchitekturTest {

    private static final Path QUELLE = Path.of("src/main/java/com/voltpilot/api");

    /** Sender, die ein Modul oder ein Ziel tragen: sie senden nur, was das Paket des Kunden trägt. */
    static final Map<String, String> MIT_BUCHUNG = Map.ofEntries(
            entry("ChargingConfigPublisher", "Grenze und Säulenliste gehen immer (Schutz); ohne Ladepark sind die Regeln darin "
                    + "zurückgesetzt"),
            entry("ChargingBoostPublisher", "ein Boost-Start braucht die Wallbox im Paket; Rücknahme und Pause gehen immer"),
            entry("ConsumerOverridePublisher", "ein Handeingriff-Start braucht das Gerät im Paket; Anhalten, Rücknahme und "
                    + "Leistungsgrenze gehen immer"),
            entry("DirektvermarktungPublisher", "das Profil der Direktvermarktung ist das Modul Erzeuger und Vermarktung; der "
                    + "Rückzug geht immer"),
            entry("EntityRegistryPublisher", "sendet nur, was EntityRegistryService zusammensetzt; der fragt die Buchung"),
            entry("FlowDeploymentPublisher", "sendet nur den Soll-Satz, den FlowActivationService baut; der fragt die Buchung"),
            entry("RegisterWritePublisher", "Registerschreiben ist das Modul Individuell"));

    /** Sender, die nie am Paket hängen - mit dem Grund (Auftrag: Schutzgrenzen, Netzbetreiber, Fernwartung, Updates, Meldungen). */
    static final Map<String, String> OHNE_BUCHUNG = Map.ofEntries(
            entry("BrokerVerbindung", "die Verbindung selbst, kein Sender eines Auftrags"),
            entry("ControlCertificationPublisher", "Freigabe-Nachweis eines Geräts (Schutz und Haftung), nie am Paket"),
            entry("FernNeustartPublisher", "Fernwartung, nie am Paket"),
            entry("HerzschlagVollAnforderung", "bittet die Box um ihren vollen Zustand: Überwachung, kein Auftrag"),
            entry("GeraetesuchePublisher", "Geräte finden gehört zur Einrichtung der Basis"),
            entry("MeasurementConfigPublisher", "die Messkonfiguration der Box: Gerät liefert Daten, nie am Paket"),
            entry("OtaTargetPublisher", "Box-Updates, nie am Paket"),
            entry("PreisZuleitungPublisher", "Preise für die Box: Daten, kein Auftrag an ein Gerät"),
            entry("ProbePublisher", "Verbindungsprobe der Einrichtung, kein Steuerbefehl"),
            entry("ProvisioningPublisher", "Einrichtung und Tausch der Box, nie am Paket"),
            entry("SprungprobePublisher", "Messung der Anlagensteuerung, kein Steuerbefehl"),
            entry("VerbundAnteilePublisher", "Anteile einer Box im Verbund: Zuteilung von Messwerten, kein Gerätebefehl"));

    /** Stellen, die Plan, Regeln und Aufträge bei einem Modulende zurückziehen. */
    static final List<String> LIEST_BUCHUNG = List.of("EntityRegistryService", "FlowActivationService",
            "SteuerlogikAuslieferung", "DeviceOverrideRenewalRunner", "ModulRuecknahmeLaeufer", "RechtInterceptor");

    /** Läufer (Takt oder Start-Lauf), deren Weg die Buchung fragt - in sich oder in den Klassen, an die sie übergeben. */
    static final Map<String, List<String>> LAEUFER_MIT_BUCHUNG = Map.ofEntries(
            entry("StringLaeufer", List.of("StringDienst")),
            entry("ModulRuecknahmeLaeufer", List.of("ModulRuecknahmeLaeufer")),
            entry("DeviceOverrideRenewalRunner", List.of("DeviceOverrideRenewalRunner")),
            entry("DirektvermarktungZustellungTakt", List.of("DirektvermarktungZustellung")),
            entry("DirektvermarktungNachtlauf", List.of("DirektvermarktungZustellung")),
            entry("DirektvermarktungAnfrageListener", List.of("DirektvermarktungZustellung")),
            entry("DirektvermarktungQuittungListener", List.of("DirektvermarktungZustellung")),
            entry("LadeparkGrenzeLaeufer", List.of("ChargingConfigPublisher")),
            entry("PreisfassungZustellungLaeufer", List.of("ChargingConfigPublisher")),
            entry("BoxTauschZustellung", List.of("EntityRegistryService", "FlowActivationService", "ChargingConfigPublisher")),
            entry("HeizstabFaehigkeitenNachtrag", List.of("EntityRegistryService")),
            entry("V2SiteBackfillRunner", List.of("EntityRegistryService")),
            entry("UebergabeLaeufer", List.of("EntityRegistryService")),
            entry("ComponentActivationOutboxService", List.of("EntityRegistryService")),
            entry("MoveProvisioningOutboxService", List.of("EntityRegistryService")),
            entry("ComponentAdoptionRunner", List.of("EntityRegistryService")),
            entry("HochlastFensterLaeufer", List.of("HochlastBetriebService")),
            entry("UeberwachungsLaeufer", List.of("UeberwachungsService")));

    /** Läufer ohne Buchung - mit dem Grund. Ein neuer Läufer muss sich für eine der beiden Listen entscheiden. */
    static final Map<String, String> LAEUFER_OHNE_BUCHUNG = Map.ofEntries(
            entry("ConsumerMetricsCollector", "liest nur: Kennzahlen des Betriebs"),
            entry("DbHealthMetricsCollector", "liest nur: Kennzahlen des Betriebs"),
            entry("DbStorageMetricsCollector", "liest nur: Kennzahlen des Betriebs"),
            entry("FleetMetricsCollector", "liest nur: Kennzahlen des Betriebs"),
            entry("Modul3Metrik", "liest nur: Kennzahlen des Betriebs"),
            entry("GemeinsameSteuerungMetrikSammler", "liest nur: Kennzahlen des Betriebs"),
            entry("UemsMetricsCollector", "liest nur: Kennzahlen des Betriebs"),
            entry("VerbundBilanzMetrik", "liest nur: Kennzahlen des Betriebs"),
            entry("VorbehaltMetrik", "liest nur: Kennzahlen des Betriebs"),
            entry("MeasurementConfigStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("GeraetesucheListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("FernNeustartListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("ChargerStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("KoppelbildStandListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("DataSourceStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("ConsumerReplanTriggerListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("ConsumerRuntimeStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("ControlStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("CurtailmentStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("EntityStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("FlowNodeStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("LoadResidualReplanListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("ProbeResultListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("PurgeRequestListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("RegisterWriteResultListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("RegisterWriteUplinkListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("SourceStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("UpdateStatusListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("PlanResultListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("SprungprobeBerichtListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("SteuerlogikRueckmeldungListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("DirektvermarktungStandListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("VerbundAnteileResultListener", "Rückmeldeweg der Box, kein Auftrag"),
            entry("AblaufLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("BestandsuebernahmeLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("FunktionBestandLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("ZugriffBestandLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("TagesmengeNachtragLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("WagoAnschlussNachtragLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("PlanZustellungAufbewahrungLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("ZeilentextAufbewahrungLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("GeraetesucheAufraeumen", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("CertificateNotAfterBackfillRunner", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("ComponentTemplateSeeder", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("WagoComponentTemplateSeeder", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("ProfileComponentTemplateSeeder", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("OcppActionAblaufLaeufer", "Bestand, Aufbewahrung oder Katalog in der Datenbank, kein Auftrag an eine Box"),
            entry("EndgueltigkeitLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("ErsatzwertLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("KorrekturKaskadeLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("LageLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("LueckenLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("StrukturAenderungLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("ViertelstundeLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("WetterArchivLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("SteuerungVorsprungLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("AutomatikLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("RegisterAbgleichLaeufer", "Messwerte, Prognosen und Register auswerten, kein Auftrag an eine Box"),
            entry("ZustellLaeufer", "Meldungen: Box meldet sich nicht und Gerät liefert keine Daten hängen nie am Paket"),
            entry("ControlCertificationService", "Freigaberegister, Box-Updates, Messkonfiguration und Preise: nie am Paket"),
            entry("RolloutWatcher", "Freigaberegister, Box-Updates, Messkonfiguration und Preise: nie am Paket"),
            entry("NachtlaufWatcher", "Freigaberegister, Box-Updates, Messkonfiguration und Preise: nie am Paket"),
            entry("MeasurementConfigReconciler", "Freigaberegister, Box-Updates, Messkonfiguration und Preise: nie am Paket"),
            entry("GeraeteStoerungLaeufer", "Freigaberegister, Box-Updates, Messkonfiguration und Preise: nie am Paket"),
            entry("NetzspannungLaeufer", "wählt nur Spannungspunkte zum Lesen aus: Messkonfiguration der Box, nie am Paket"),
            entry("PvBefundLaeufer", "Befunde für die Kachel Solaranlage der Basis; ob eine Meldung daraus wird, fragt die Überwachung je Meldung beim Modul"),
            entry("BiogasBefundLaeufer", "Befunde für die Kachel Motoren der Basis; ob eine Meldung daraus wird, fragt die Überwachung je Meldung beim Modul"),
            entry("PreisZuleitungTakt", "Freigaberegister, Box-Updates, Messkonfiguration und Preise: nie am Paket"),
            entry("VorgabenLaeufer", "Schutzgrenzen und Netzbetreiber-Vorgaben, nie am Paket"),
            entry("WechselrichterUntergrenzeLaeufer", "Schutzgrenzen und Netzbetreiber-Vorgaben, nie am Paket"),
            entry("VerbundBilanzLaeufer", "Schutzgrenzen und Netzbetreiber-Vorgaben, nie am Paket"),
            entry("VorbehaltLaeufer", "Schutzgrenzen und Netzbetreiber-Vorgaben, nie am Paket"),
            entry("VorbehaltViertelstundeLaeufer", "Schutzgrenzen und Netzbetreiber-Vorgaben, nie am Paket"),
            entry("SelfconsumptionFlowSweepRunner", "zieht nur alte Flows zurück, sendet nie einen Start"));

    @Test
    void jederLaeuferFragtDieBuchungOderNenntSeinenGrund() {
        Map<String, Path> klassen = klassen();
        TreeSet<String> gelistet = new TreeSet<>(LAEUFER_MIT_BUCHUNG.keySet());
        gelistet.addAll(LAEUFER_OHNE_BUCHUNG.keySet());
        assertThat(gelistet).as("genau die Läufer des Codes, jeder in einer Liste")
                .hasSize(LAEUFER_MIT_BUCHUNG.size() + LAEUFER_OHNE_BUCHUNG.size())
                .containsExactlyElementsOf(LaeuferBeendetArchitekturTest.laeuferImCode().keySet());
        LAEUFER_MIT_BUCHUNG.forEach((laeufer, wege) -> wege.forEach(weg -> assertThat(fragt(klassen.get(weg)))
                .as("%s (Läufer %s) fragt ModulSperre", weg, laeufer).isTrue()));
    }

    @Test
    void jederSenderFragtDieBuchungOderNenntSeinenGrund() {
        Map<String, Path> klassen = klassen();
        Map<String, Path> sender = sender(klassen);
        assertThat(sender).as("die Sender im Code").hasSizeGreaterThanOrEqualTo(15);

        for (String name : sender.keySet()) {
            assertThat(MIT_BUCHUNG.containsKey(name) || OHNE_BUCHUNG.containsKey(name))
                    .as("%s sendet an einen Broker: ModulSperre fragen und in MIT_BUCHUNG, oder Grund in OHNE_BUCHUNG", name)
                    .isTrue();
        }
        for (String name : MIT_BUCHUNG.keySet()) {
            if (sender.containsKey(name) && !name.equals("EntityRegistryPublisher") && !name.equals("FlowDeploymentPublisher")) {
                assertThat(fragt(sender.get(name))).as("%s fragt ModulSperre", name).isTrue();
            }
        }
    }

    @Test
    void dieListenSindGenau() {
        Map<String, Path> sender = sender(klassen());
        TreeSet<String> beide = new TreeSet<>(MIT_BUCHUNG.keySet());
        beide.retainAll(OHNE_BUCHUNG.keySet());
        assertThat(beide).as("ein Sender steht nie in beiden Listen").isEmpty();
        assertThat(sender.keySet()).as("jeder Eintrag trifft einen Sender des Codes")
                .containsAll(MIT_BUCHUNG.keySet()).containsAll(OHNE_BUCHUNG.keySet());
    }

    @Test
    void dieStellenDesRueckzugsFragenDieBuchung() {
        Map<String, Path> klassen = klassen();
        for (String name : LIEST_BUCHUNG) {
            assertThat(klassen).as(name).containsKey(name);
            assertThat(fragt(klassen.get(name))).as("%s fragt ModulSperre bzw. ModulTor", name).isTrue();
        }
    }

    private static boolean fragt(Path datei) {
        String text = lesen(datei);
        return text.contains("ModulSperre") || text.contains("ModulTor");
    }

    private static Map<String, Path> sender(Map<String, Path> klassen) {
        Map<String, Path> aus = new TreeMap<>();
        klassen.forEach((name, datei) -> {
            if (lesen(datei).contains("verbundenerClient()")) {
                aus.put(name, datei);
            }
        });
        return aus;
    }

    private static Map<String, Path> klassen() {
        try (Stream<Path> dateien = Files.walk(QUELLE)) {
            Map<String, Path> aus = new TreeMap<>();
            dateien.filter(p -> p.toString().endsWith(".java"))
                    .forEach(p -> aus.put(p.getFileName().toString().replace(".java", ""), p));
            return aus;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String lesen(Path datei) {
        try {
            return Files.readString(datei);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
