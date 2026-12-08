package com.voltpilot.api.components;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.components.Wiederfinden.Entscheid;
import com.voltpilot.api.components.Wiederfinden.Ergebnis;
import com.voltpilot.api.components.Wiederfinden.Meldung;
import com.voltpilot.api.entities.EntityRegistryPublisher;
import com.voltpilot.api.tenant.TenantContext;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Das Wiederfinden auf portal-verwalteten Anlagen gegen die echte Datenbank, als Laufzeitrolle
 * {@code voltpilot_app} unter RLS (die Regeln allein: {@link WiederfindenTest}). Geschrieben wird nur
 * die Verbindung, als neue Fassung, mit Protokolleintrag alt → neu und Push über die Ausgangsliste;
 * Steuer-Einstellungen bleiben zeichengleich. Was nicht übernommen wird, ändert nichts.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class WiederfindenUebernahmeDbTest {
    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", () -> "voltpilot_app");
        r.add("spring.datasource.password", () -> "wiederfinden_test_pw");
        r.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        r.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        r.add("spring.flyway.placeholders.appDbPassword", () -> "wiederfinden_test_pw");
        r.add("spring.flyway.placeholders.adminDbPassword", () -> "wiederfinden_admin_pw");
        r.add("voltpilot.admin-datasource.password", () -> "wiederfinden_admin_pw");
    }

    private static final String MAC_DONGLE = "00:11:22:aa:bb:30";
    private static final String MAC_WANDLER = "00:11:22:aa:bb:69";
    private static final String HUAWEI_CAPS = "{\"measure\":[{\"channel\":\"soc_pct\",\"unit\":\"%\"}],"
            + "\"actuate\":[{\"command\":\"setpoint_kw\",\"min\":-5.0,\"max\":5.0}]}";
    private static final String HUAWEI_GUARDS = "{\"limits\":{\"soc_min_pct\":10.0,\"soc_max_pct\":95.0},"
            + "\"failsafe\":{\"behavior\":\"self-consumption\"}}";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Autowired WiederfindenUebernahme uebernahme;
    @MockitoBean EntityRegistryPublisher registryPublisher;
    static JdbcTemplate root;

    @BeforeAll static void start() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    record Welt(UUID tenant, UUID site, UUID box, UUID huawei, UUID kaco) {}

    /** Seegmüller im Kleinen: Huawei-Dongle (.170, mit MAC) und KACO am Wandler (.169, noch ohne MAC). */
    private static Welt welt(String name, String autoritaet) {
        UUID tenant = root.queryForObject("INSERT INTO tenant(name) VALUES (?) RETURNING id", UUID.class, name);
        UUID site = root.queryForObject("INSERT INTO site(tenant_id, name, component_authority) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, tenant, name, autoritaet);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, tenant, site, "edge-" + name.toLowerCase().replaceAll("[^a-z0-9]", ""));
        UUID huawei = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, "
                + "device_id, control, source_kind, entity_type, brand, model, communication, connection_json, "
                + "capabilities, guard_config) VALUES (?, ?, 'battery-hybrid', 'Huawei', ?, TRUE, 'builtin', "
                + "'battery-hybrid', 'huawei', 'sun2000-m1', 'huawei_modbus', ?::jsonb, ?::jsonb, ?::jsonb) "
                + "RETURNING id", UUID.class, tenant, site, box,
                "{\"ip\":\"192.168.2.170\",\"port\":502,\"unit_id\":1,\"mac\":\"" + MAC_DONGLE + "\"}",
                HUAWEI_CAPS, HUAWEI_GUARDS);
        UUID kaco = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, "
                + "device_id, control, source_kind, entity_type, brand, model, communication, connection_json) "
                + "VALUES (?, ?, 'pv-generation', 'KACO', ?, FALSE, 'builtin', 'producer', 'kaco', 'blueplanet', "
                + "'kaco_serial', ?::jsonb) RETURNING id", UUID.class, tenant, site, box,
                "{\"ip\":\"192.168.2.169\",\"port\":4196,\"unit_id\":1}");
        return new Welt(tenant, site, box, huawei, kaco);
    }

    private <T> T als(UUID tenant, Supplier<T> was) {
        TenantContext.set(tenant);
        try {
            return was.get();
        } finally {
            TenantContext.clear();
        }
    }

    private List<Entscheid> melden(Welt w, Meldung... meldungen) {
        return als(w.tenant(), () -> uebernahme.abgleichen(w.tenant(), w.site(), w.box(), List.of(meldungen)));
    }

    private static JsonNode verbindung(UUID entity) {
        try {
            return MAPPER.readTree(root.queryForObject(
                    "SELECT connection_json::text FROM measurement_point WHERE id = ?", String.class, entity));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static int fassung(UUID entity) {
        return root.queryForObject("SELECT definition_version FROM measurement_point WHERE id = ?", Integer.class,
                entity);
    }

    private static List<Map<String, Object>> ereignisse(UUID entity) {
        return root.queryForList("SELECT revision, event_type, from_value, to_value, created_by, note "
                + "FROM component_change_event WHERE entity_id = ? ORDER BY id", entity);
    }

    private static List<Map<String, Object>> ausgang(UUID entity) {
        return root.queryForList("SELECT revision, operation, status FROM component_activation_outbox "
                + "WHERE entity_id = ? ORDER BY revision", entity);
    }

    @Test
    void trefferUebernimmtNurDieAdresseMitProtokollUndPush() {
        Welt w = welt("Wiederfinden Treffer", "portal");
        String steuerungVorher = root.queryForObject("SELECT control::text || capabilities::text || "
                + "guard_config::text || role || entity_type FROM measurement_point WHERE id = ?", String.class,
                w.huawei());

        List<Entscheid> e = melden(w, new Meldung(w.huawei(), MAC_DONGLE, "192.168.2.170", "192.168.2.181"));

        assertThat(e).extracting(Entscheid::ergebnis).containsExactly(Ergebnis.ADRESSE_UEBERNOMMEN);
        JsonNode v = verbindung(w.huawei());
        assertThat(v.path("ip").asText()).isEqualTo("192.168.2.181");
        assertThat(v.path("port").asInt()).isEqualTo(502);
        assertThat(v.path("unit_id").asInt()).isEqualTo(1);
        assertThat(v.path("mac").asText()).isEqualTo(MAC_DONGLE);
        assertThat(fassung(w.huawei())).isEqualTo(2);
        assertThat(root.queryForObject("SELECT control::text || capabilities::text || guard_config::text || role "
                + "|| entity_type FROM measurement_point WHERE id = ?", String.class, w.huawei()))
                .isEqualTo(steuerungVorher);
        assertThat(ereignisse(w.huawei())).singleElement().satisfies(r -> {
            assertThat(r.get("event_type")).isEqualTo(Wiederfinden.EREIGNIS_ADRESSE);
            assertThat(r.get("from_value")).isEqualTo("192.168.2.170");
            assertThat(r.get("to_value")).isEqualTo("192.168.2.181");
            assertThat(r.get("revision")).isEqualTo(2);
            assertThat(r.get("created_by")).isEqualTo(Wiederfinden.AKTEUR);
            assertThat((String) r.get("note")).contains("192.168.2.170 → 192.168.2.181");
        });
        assertThat(root.queryForObject("SELECT connection_json->>'ip' FROM component_definition "
                + "WHERE entity_id = ? AND version = 2", String.class, w.huawei())).isEqualTo("192.168.2.181");
        assertThat(ausgang(w.huawei())).singleElement().satisfies(r -> {
            assertThat(r.get("revision")).isEqualTo(2);
            assertThat(r.get("operation")).isEqualTo("component_edit");
        });

        // Dieselbe Meldung noch einmal (die Box kennt den Push noch nicht): nichts Neues.
        assertThat(melden(w, new Meldung(w.huawei(), MAC_DONGLE, "192.168.2.170", "192.168.2.181")))
                .extracting(Entscheid::ergebnis).containsExactly(Ergebnis.UNVERAENDERT);
        assertThat(fassung(w.huawei())).isEqualTo(2);
        assertThat(ereignisse(w.huawei())).hasSize(1);
    }

    @Test
    void eineGelernteMacWirdHinterlegt() {
        Welt w = welt("Wiederfinden MAC", "portal");

        assertThat(melden(w, new Meldung(w.kaco(), MAC_WANDLER, "192.168.2.169", null)))
                .extracting(Entscheid::ergebnis).containsExactly(Ergebnis.MAC_HINTERLEGT);

        JsonNode v = verbindung(w.kaco());
        assertThat(v.path("mac").asText()).isEqualTo(MAC_WANDLER);
        assertThat(v.path("ip").asText()).isEqualTo("192.168.2.169");
        assertThat(fassung(w.kaco())).isEqualTo(2);
        assertThat(ereignisse(w.kaco())).singleElement().satisfies(r -> {
            assertThat(r.get("event_type")).isEqualTo(Wiederfinden.EREIGNIS_MAC);
            assertThat(r.get("from_value")).isNull();
            assertThat(r.get("to_value")).isEqualTo(MAC_WANDLER);
        });
        assertThat(ausgang(w.kaco())).hasSize(1);
    }

    @Test
    void keinTrefferUndMehrdeutigAendernNichts() {
        Welt w = welt("Wiederfinden ohne Treffer", "portal");
        // Kein Treffer: der KACO trägt im Portal keine MAC.
        // Mehrdeutig: dieselbe MAC steht auch am KACO unter .169.
        root.update("UPDATE measurement_point SET connection_json = connection_json || ?::jsonb WHERE id = ?",
                "{\"mac\":\"" + MAC_DONGLE + "\"}", w.kaco());

        assertThat(melden(w,
                new Meldung(w.huawei(), MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Meldung(w.kaco(), "00:11:22:aa:bb:99", "192.168.2.169", "192.168.2.182")))
                .extracting(Entscheid::ergebnis).containsExactly(Ergebnis.MEHRDEUTIG, Ergebnis.KEIN_TREFFER);

        assertThat(verbindung(w.huawei()).path("ip").asText()).isEqualTo("192.168.2.170");
        assertThat(verbindung(w.kaco()).path("ip").asText()).isEqualTo("192.168.2.169");
        assertThat(fassung(w.huawei())).isEqualTo(1);
        assertThat(fassung(w.kaco())).isEqualTo(1);
        assertThat(ereignisse(w.huawei())).isEmpty();
        assertThat(ausgang(w.huawei())).isEmpty();
    }

    @Test
    void aufEinerBoxVerwaltetenAnlageGeschiehtNichts() {
        Welt w = welt("Wiederfinden box-verwaltet", "box");

        assertThat(melden(w, new Meldung(w.huawei(), MAC_DONGLE, "192.168.2.170", "192.168.2.181"))).isEmpty();

        assertThat(verbindung(w.huawei()).path("ip").asText()).isEqualTo("192.168.2.170");
        assertThat(ereignisse(w.huawei())).isEmpty();
    }

    @Test
    void eineFremdeAnlageSiehtDerMandantNicht() {
        Welt eigene = welt("Wiederfinden eigene", "portal");
        Welt fremde = welt("Wiederfinden fremde", "portal");

        // Die Box der eigenen Anlage meldet die Kennung einer Komponente eines anderen Mandanten.
        assertThat(als(eigene.tenant(), () -> uebernahme.abgleichen(eigene.tenant(), eigene.site(), eigene.box(),
                List.of(new Meldung(fremde.huawei(), MAC_DONGLE, "192.168.2.170", "192.168.2.181")))))
                .extracting(Entscheid::ergebnis).containsExactly(Ergebnis.KEIN_TREFFER);
        assertThat(verbindung(fremde.huawei()).path("ip").asText()).isEqualTo("192.168.2.170");
    }
}
