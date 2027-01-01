package com.voltpilot.api.geraetemeldung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.measurement.MeasurementSelectionService;
import com.voltpilot.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Teil "geraet-stoerungen": die HTTP-Route {@code GET /api/v1/devices/{id}/geraet-meldet} liefert die Karte "Das Gerät
 * meldet" als JSON (Status, aktuelle Meldungen in Klartext mit Herstellertext, Verlauf) und verrät ein Gerät eines
 * anderen Mandanten nie, sondern antwortet 404.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class GeraeteMeldetApiTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final AtomicLong SEQ = new AtomicLong(1);
    private static final String BASIS = "deye.hybrid_3p.settings.battery-low-soc";
    private static final String FEHLER = "deye.hybrid_3p.state.device-fault";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", () -> "voltpilot_app");
        r.add("spring.datasource.password", () -> "meldet_test_pw");
        r.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        r.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        r.add("spring.flyway.placeholders.appDbPassword", () -> "meldet_test_pw");
        r.add("spring.flyway.placeholders.adminDbPassword", () -> "meldet_admin_pw");
        r.add("voltpilot.admin-datasource.password", () -> "meldet_admin_pw");
        r.add("voltpilot.security.oidc.enabled", () -> "true");
        // Der Takt läuft nur, wenn ein Test ihn ruft.
        r.add("voltpilot.ueberwachung.enabled", () -> "false");
        r.add("voltpilot.geraete-stoerung.enabled", () -> "true");
        r.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> "http://127.0.0.1:9/realms/voltpilot");
        r.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired MockMvc mvc;
    @Autowired GeraeteStoerungAbgleich abgleich;
    @Autowired MeasurementSelectionService selections;
    @Autowired com.voltpilot.api.measurement.MeasurementSelectionRepository auswahl;
    @Autowired com.voltpilot.api.ueberwachung.UeberwachungsService ueberwachung;
    @Autowired com.voltpilot.api.ueberwachung.UeberwachungRepository ueberwachungen;
    private static JdbcTemplate root;

    private record Welt(UUID tenant, UUID site, UUID box, UUID wr) {}

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    private static Welt welt(String name) {
        UUID tenant = root.queryForObject("INSERT INTO tenant(name) VALUES (?) RETURNING id", UUID.class, name);
        UUID site = root.queryForObject("INSERT INTO site(tenant_id,name) VALUES (?, ?) RETURNING id",
                UUID.class, tenant, name);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, tenant, site, "edge-" + name.toLowerCase().replaceAll("[^a-z0-9]", ""));
        UUID wr = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, device_id, "
                + "control, source_kind, entity_type, brand, family) VALUES (?, ?, 'pv-inverter', 'Wechselrichter', "
                + "?, FALSE, 'builtin', 'pv-inverter', 'deye', 'hybrid_3p') RETURNING id", UUID.class, tenant, site,
                box);
        return new Welt(tenant, site, box, wr);
    }

    private JsonNode ruf(UUID mandant, UUID device, UUID entity, int erwartet) throws Exception {
        MvcResult r = mvc.perform(get("/api/v1/devices/" + device + "/geraet-meldet").param("entityId", entity.toString())
                .with(jwt().jwt(j -> {
                    j.subject("sub-" + mandant);
                    j.claim("preferred_username", "Alex Beispiel");
                    j.claim("tenant_id", mandant.toString());
                }))).andReturn();
        assertThat(r.getResponse().getStatus()).isEqualTo(erwartet);
        String text = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        return text.isEmpty() ? null : MAPPER.readTree(text);
    }

    @Test
    void dieRouteLiefertKlartextUndVerrietKeinFremdesGeraet() throws Exception {
        Welt w = welt("Meldet Route");
        assertThat(ruf(w.tenant(), w.box(), w.wr(), 200).path("status").asText()).isEqualTo("nicht_gelesen");

        TenantContext.set(w.tenant());
        try {
            selections.punktErgaenzen(w.box(), w.wr(), BASIS, "test");
            var kandidat = abgleich.kandidaten().stream().filter(c -> c.entityId().equals(w.wr())).findFirst()
                    .orElseThrow();
            abgleich.abgleichen(kandidat);
        } finally {
            TenantContext.clear();
        }
        // Fehlerwort Deye, Bit 63 (Wechselrichter zu heiß), vor einer Minute gelesen.
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, "
                + "entity_id, point_key, raw_text, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) VALUES (?, now(), ?, ?, ?, ?, ?, '0000000000008000', 'good', '2026.12.22.1', "
                + "?, 'bitfield', 900)", Timestamp.from(Instant.now().minusSeconds(60)), w.tenant(), w.site(), w.box(),
                w.wr(), FEHLER, SEQ.getAndIncrement());

        JsonNode antwort = ruf(w.tenant(), w.box(), w.wr(), 200);
        assertThat(antwort.path("status").asText()).isEqualTo("meldet");
        JsonNode zeile = antwort.path("aktuell").get(0);
        assertThat(zeile.path("titel").asText()).isEqualTo("Wechselrichter zu heiß");
        assertThat(zeile.path("herstellertext").asText()).isEqualTo("Temperature is too high");
        assertThat(zeile.path("lage").asText()).isEqualTo("stoerung");
        assertThat(zeile.path("bis").isNull()).isTrue();

        Welt fremd = welt("Meldet Fremd");
        ruf(fremd.tenant(), w.box(), w.wr(), 404);
    }
    /**
     * VOE-598 Kriterium 6: eine Störung, die beim Einschalten der Prüfung schon seit Tagen anliegt, steht mit ihrem
     * Beginn aus den Proben in der Liste und geht nicht als neue Meldung hinaus.
     */
    @Test
    void eineBestehendeStoerungBeimEinschaltenStehtMitEchtemBeginnOhneVersandInDerListe() throws Exception {
        Welt w = welt("Meldet Bestand");
        Instant jetzt = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        root.update("INSERT INTO ueberwachung_pruefung (tenant_id, pruefung, eingeschaltet_seit) "
                + "VALUES (?, 'geraet_meldet', NULL)", w.tenant());
        root.update("INSERT INTO ueberwachung (tenant_id, name, wertart, bezug, bedingung, schwere, empfaenger, "
                + "herkunft, angelegt_von) VALUES (?, 'Störung', 'geraet.meldet_stoerung', "
                + "jsonb_build_object('anlage', ?::text), '{\"art\":\"zustand\",\"ziel\":[\"stoerung\"],\"dauer_s\":0,"
                + "\"erholen_s\":300}', 'warnung', '[]', 'ab_werk', 'system')", w.tenant(), w.site().toString());
        TenantContext.set(w.tenant());
        try {
            selections.punktErgaenzen(w.box(), w.wr(), BASIS, "test");
            abgleich.abgleichen(abgleich.kandidaten().stream().filter(c -> c.entityId().equals(w.wr())).findFirst()
                    .orElseThrow());
            ueberwachung.lauf(jetzt.minusSeconds(1200));
            Instant beginn = jetzt.minus(java.time.Duration.ofDays(2));
            for (Instant zeit : java.util.List.of(beginn, jetzt.minus(java.time.Duration.ofDays(1)),
                    jetzt.minusSeconds(60))) {
                root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, "
                        + "entity_id, point_key, raw_text, quality, catalog_version, edge_sequence, aggregation_kind, "
                        + "long_term_cadence_s) VALUES (?, now(), ?, ?, ?, ?, ?, '0000000000008000', 'good', "
                        + "'2026.12.22.1', ?, 'bitfield', 900)", Timestamp.from(zeit), w.tenant(), w.site(), w.box(),
                        w.wr(), FEHLER, SEQ.getAndIncrement());
            }

            ueberwachung.lauf(jetzt);
            ueberwachung.lauf(jetzt.plusSeconds(15));

            java.util.Map<String, Object> alarm = root.queryForMap("SELECT id, ausgeloest_am FROM alarm "
                    + "WHERE tenant_id = ? AND wertart = 'geraet.meldet_stoerung'", w.tenant());
            assertThat(((Timestamp) alarm.get("ausgeloest_am")).toInstant()).isEqualTo(beginn);
            assertThat(root.queryForList("SELECT text FROM alarm_verlauf WHERE alarm_id = ? AND art = 'versand'",
                    String.class, alarm.get("id"))).containsExactly("nur im Portal: der Zustand bestand schon vorher");
        } finally {
            TenantContext.clear();
        }
    }

    /** VOE-598 Kriterium 6: zum Bestand gehört nur, was es beim Einschalten der Prüfung schon gab. */
    @Test
    void eineStoerungEinesSpaeterHinzugekommenenGeraetsGehtHinaus() throws Exception {
        Welt w = welt("Meldet Neues Geraet");
        Instant jetzt = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        pruefungAusMitRegel(w);
        TenantContext.set(w.tenant());
        try {
            ueberwachung.lauf(jetzt.minusSeconds(1200));
            liesStoerungswort(w);
            probe(w, "0000000000008000", jetzt.minusSeconds(60));

            ueberwachung.lauf(jetzt);
            ueberwachung.lauf(jetzt.plusSeconds(15));

            assertThat(versand(w)).isNotEmpty().doesNotContain(BESTAND);
        } finally {
            TenantContext.clear();
        }
    }

    // VOE-598 Kriterium 2 und 6: eine geänderte Einstellung macht aus einer wartenden Störung keinen Bestand
    @Test
    void eineWartendeStoerungGehtNachEinerAenderungDerRegelHinaus() throws Exception {
        Welt w = welt("Meldet Aenderung");
        Instant jetzt = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        root.update("UPDATE measurement_point SET created_at = ? WHERE id = ?",
                Timestamp.from(jetzt.minus(java.time.Duration.ofDays(3))), w.wr());
        UUID regel = pruefungAusMitRegel(w);
        TenantContext.set(w.tenant());
        try {
            liesStoerungswort(w);
            ueberwachung.lauf(jetzt.minusSeconds(1200));
            alleWoerterOhneStoerung(w, jetzt.minusSeconds(600));
            ueberwachung.lauf(jetzt.minusSeconds(590));
            probe(w, "0000000000008000", jetzt.minusSeconds(60));
            ueberwachung.lauf(jetzt.minusSeconds(30));

            ueberwachungen.instanzenZuruecksetzen(regel);
            ueberwachung.lauf(jetzt);
            ueberwachung.lauf(jetzt.plusSeconds(15));

            assertThat(versand(w)).isNotEmpty().doesNotContain(BESTAND);
        } finally {
            TenantContext.clear();
        }
    }

    private static final String BESTAND = "nur im Portal: der Zustand bestand schon vorher";

    private static UUID pruefungAusMitRegel(Welt w) {
        root.update("INSERT INTO ueberwachung_pruefung (tenant_id, pruefung, eingeschaltet_seit) "
                + "VALUES (?, 'geraet_meldet', NULL)", w.tenant());
        return root.queryForObject("INSERT INTO ueberwachung (tenant_id, name, wertart, bezug, bedingung, schwere, "
                + "empfaenger, herkunft, angelegt_von) VALUES (?, 'Störung', 'geraet.meldet_stoerung', "
                + "jsonb_build_object('anlage', ?::text), '{\"art\":\"zustand\",\"ziel\":[\"stoerung\"],\"dauer_s\":0,"
                + "\"erholen_s\":300}', 'warnung', '[]', 'ab_werk', 'system') RETURNING id", UUID.class, w.tenant(),
                w.site().toString());
    }

    private void liesStoerungswort(Welt w) {
        selections.punktErgaenzen(w.box(), w.wr(), BASIS, "test");
        abgleich.abgleichen(abgleich.kandidaten().stream().filter(c -> c.entityId().equals(w.wr())).findFirst()
                .orElseThrow());
    }

    /** In Ordnung ist ein Gerät erst, wenn jedes Wort aus dem Messplan frisch gelesen ist und nichts meldet. */
    private void alleWoerterOhneStoerung(Welt w, Instant zeit) {
        auswahl.current(w.box()).stream().filter(r -> r.enabled() && w.wr().equals(r.entityId()) && !BASIS.equals(r.pointKey()))
                .forEach(r -> root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, "
                        + "site_id, device_id, entity_id, point_key, raw_text, quality, "
                        + "catalog_version, edge_sequence, aggregation_kind, long_term_cadence_s) "
                        + "VALUES (?, now(), ?, ?, ?, ?, ?, '0000000000000000', 'good', '2026.12.22.1', ?, "
                        + "'bitfield', 900)", Timestamp.from(zeit), w.tenant(), w.site(), w.box(), w.wr(),
                        r.pointKey(), SEQ.getAndIncrement()));
    }

    private static void probe(Welt w, String wort, Instant zeit) {
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, "
                + "entity_id, point_key, raw_text, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) VALUES (?, now(), ?, ?, ?, ?, ?, ?, 'good', '2026.12.22.1', ?, 'bitfield', 900)",
                Timestamp.from(zeit), w.tenant(), w.site(), w.box(), w.wr(), FEHLER, wort, SEQ.getAndIncrement());
    }

    private static java.util.List<String> versand(Welt w) {
        return root.queryForList("SELECT v.text FROM alarm_verlauf v JOIN alarm a ON a.id = v.alarm_id "
                + "WHERE a.tenant_id = ? AND a.wertart = 'geraet.meldet_stoerung' AND v.art = 'versand'", String.class,
                w.tenant());
    }

}
