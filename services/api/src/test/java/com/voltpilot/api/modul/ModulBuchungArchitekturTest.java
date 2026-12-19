package com.voltpilot.api.modul;

import static java.util.Map.entry;
import static org.assertj.core.api.Assertions.assertThat;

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
            entry("ChargingConfigPublisher", "trägt die Netzgrenze der Ladepunkte: Schutzgrenze, nie am Paket"),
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
