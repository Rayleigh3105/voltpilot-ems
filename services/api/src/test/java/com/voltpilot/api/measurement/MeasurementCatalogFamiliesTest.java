package com.voltpilot.api.measurement;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;
import java.util.LinkedHashSet;
import java.util.Set;
import org.junit.jupiter.api.Test;

class MeasurementCatalogFamiliesTest {

    /** Families whose device socket the box core owns alone (no measurement points). */
    private static final Set<String> CORE_OWNED_WITHOUT_POINTS =
            Set.of("ebyte_m31");

    @Test
    void everyBuiltinBindingFamilyResolvesToCanonicalCatalogPoints() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        MeasurementCatalog catalog = new MeasurementCatalog(mapper);
        Set<String> configured = new LinkedHashSet<>();
        try (InputStream in = getClass().getResourceAsStream("/componenttemplates/builtin.json")) {
            assertThat(in).isNotNull();
            for (var template : mapper.readTree(in).path("templates")) {
                String family = template.path("family").asText();
                if (!family.isBlank()) configured.add(family);
            }
        }

        assertThat(configured).containsExactlyInAnyOrder(
                "string", "hybrid_1p", "hybrid_3p", "micro",
                "sunspec_live", "fronius_solar_api",
                "kaco_http", "kaco_http_hybrid", "kostal_plenticore", "kostal_piko", "kaco_serial", "huawei_sun2000_luna",
                "goe_http_api", "shelly_http", "shelly_em_triphase", "ebyte_m31");
        for (String family : configured) {
            if (CORE_OWNED_WITHOUT_POINTS.contains(family)) {
                // The Ebyte I/O module is read ONLY by the box core (one socket
                // owner): a measurement point would make the Node-RED runtime
                // open a second connection to the same device. Its states
                // travel as the device entity's di_k/do_k telemetry instead.
                assertThat(MeasurementCatalogFamilies.expand(Set.of(family), catalog.families()))
                        .as("core-owned family %s offers no measurement points", family)
                        .isEmpty();
                continue;
            }
            if (catalog.familienNochNichtAnDerBox().contains(family)) {
                // kaco_serial: der Kern-Lesepfad kennt die Familie, aber der generische
                // Mess-Runtime-Adapter fehlt noch (NOCH_NICHT_AN_DER_BOX) - ihre Punkte
                // fehlen deshalb in der Box-Sicht (catalog.families()) bis zum Edge-Release.
                assertThat(MeasurementCatalogFamilies.expand(Set.of(family), catalog.families()))
                        .as("family %s not yet at the box offers no measurement points", family)
                        .isEmpty();
                continue;
            }
            assertThat(MeasurementCatalogFamilies.expand(Set.of(family), catalog.families()))
                    .as("builtin family %s must not fall through", family)
                    .isNotEmpty();
        }
        // No template offers "sunspec" any more; a component stored with the fixed register image
        // (communication modbus_tcp) keeps it.
        for (String family : Set.of("sunspec_live", "sunspec")) {
            assertThat(MeasurementCatalogFamilies.expand(Set.of(family), catalog.families()))
                    .as("family %s offers the points of every SunSpec model", family)
                    .hasSize(19).allMatch(f -> f.startsWith("sunspec.model_"));
        }
    }

    /**
     * Seit 2026.12.18.1 lesen Huawei und KOSTAL je Messeingang (MPP-Tracker) über den Messweg. Der
     * Messweg wartet in der Spur des Geräts auf den Telemetrie-Takt, öffnet also nie eine zweite
     * Verbindung neben dem Kern (Go: lanes.acquire, Docker-Box: runBusTask).
     */
    @Test
    void huaweiAndKostalOfferTheirInputPointsThroughTheirOwnFamily() {
        MeasurementCatalog catalog = new MeasurementCatalog(new ObjectMapper());
        for (String family : Set.of("huawei_sun2000_luna", "kostal_piko")) {
            assertThat(MeasurementCatalogFamilies.expand(Set.of(family), catalog.families())).containsExactly(family);
            assertThat(catalog.familienNochNichtAnDerBox()).doesNotContain(family);
        }
        assertThat(catalog.resolve("huawei_sun2000_luna.pv1-voltage")).isNotNull();
        assertThat(catalog.resolve("huawei_sun2000_luna.pv24-current")).isNotNull();
        assertThat(catalog.resolve("kostal_piko.pv3-power")).isNotNull();
    }

    /** UEMS AP-05 IP-4/IP-6b: eine WAGO-Karte heißt wörtlich wie ihre Familie — seit 2026.09.23.3 an der Box. */
    @Test
    void aWagoCardFamilyPassesLiterallyNowThatTheBoxReadsIt() {
        MeasurementCatalog catalog = new MeasurementCatalog(new ObjectMapper());
        // Seit EZ-5 (Laufzeitstand 2026.10.21.1) ist auch das Erzeuger-Registerbild an der Box;
        // kaco_serial (Powador-Altgeräte, seriell) hat noch keinen generischen Mess-Runtime-Adapter;
        // *_netzanschluss liest der Box-Kern selbst für den Phasenschutz.
        assertThat(catalog.familienNochNichtAnDerBox()).containsExactlyInAnyOrder("kaco_serial",
                "fronius_netzanschluss", "huawei_sun2000_netzanschluss", "kostal_plenticore_netzanschluss");
        assertThat(MeasurementCatalogFamilies.expand(Set.of("wago.pm494", "wago.pm495"), catalog.families()))
                .containsExactlyInAnyOrder("wago.pm494", "wago.pm495");
        assertThat(MeasurementCatalogFamilies.expand(Set.of("wago.pm495"), Set.of("wago.pm495")))
                .containsExactly("wago.pm495");
    }
}
