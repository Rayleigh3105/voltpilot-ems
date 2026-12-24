package com.voltpilot.api.biogasbefund;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.tenant.TenantContext;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die Tabelle {@code biogas_befund} auf einer echten Datenbank (VOE-293 Teil bhkw-befunde, Auftrag: eigene Tabelle mit
 * RLS und FORCE ROW LEVEL SECURITY, Rechte für voltpilot_app): ein Befund wird geöffnet, gelesen und geschlossen, je
 * Anlage, Art und Einheit gibt es höchstens einen offenen, und ein fremder Mandant sieht keine Zeile.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class BiogasBefundRepositoryIT {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final Instant JETZT = Instant.parse("2026-12-23T12:00:00Z");
    private static final Instant SEIT = Instant.parse("2026-12-23T11:00:00Z");

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> APP_USER);
        registry.add("spring.flyway.placeholders.appDbPassword", () -> APP_PW);
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired
    BiogasBefundRepository repo;

    private static JdbcTemplate root;

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
    }

    private record Welt(UUID mandant, UUID site) {}

    private static Welt welt(String name) {
        UUID t = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class, name);
        UUID s = root.queryForObject("INSERT INTO site (tenant_id, name, latitude, longitude, bidding_zone) "
                + "VALUES (?, ?, 48.7, 12.6, 'DE-LU') RETURNING id", UUID.class, t, name + " Hof");
        return new Welt(t, s);
    }

    @Test
    void befundWirdGeoeffnetGelesenUndGeschlossen_einOffenerJeAnlageArtUndEinheit() {
        Welt w = welt("Biogas A");
        TenantContext.set(w.mandant());
        repo.oeffnen(w.mandant(), w.site(), "motor_steht", 1, "BHKW 1", SEIT, JETZT, 400.0, 62.0, null, false, 133.3);

        assertThat(repo.offene(w.site(), JETZT.minusSeconds(3600))).singleElement().satisfies(b -> {
            assertThat(b.art()).isEqualTo("motor_steht");
            assertThat(b.einheitName()).isEqualTo("BHKW 1");
            assertThat(b.verlustKwh()).isEqualTo(133.3);
            assertThat(b.fuellstandPct()).isEqualTo(62.0);
        });
        assertThat(repo.offener(w.site(), "motor_steht", 1)).isNotNull();
        assertThat(repo.offener(w.site(), "motor_steht", 2)).as("anderer Motor").isNull();

        assertThatThrownBy(() -> repo.oeffnen(w.mandant(), w.site(), "motor_steht", 1, "BHKW 1", SEIT, JETZT, null,
                null, null, false, null)).as("ein zweiter offener Befund für denselben Motor").isNotNull();
        repo.oeffnen(w.mandant(), w.site(), "gasspeicher_voll", null, null, SEIT, JETZT, null, 93.0, 40, true, null);
        repo.oeffnen(w.mandant(), w.site(), "sammelstoerung", null, null, SEIT, JETZT, null, null, null, false, null);
        assertThat(repo.offene(w.site(), JETZT.minusSeconds(3600))).hasSize(3);

        repo.schliessen(repo.offener(w.site(), "motor_steht", 1).id(), JETZT);
        assertThat(repo.offener(w.site(), "motor_steht", 1)).isNull();
        repo.oeffnen(w.mandant(), w.site(), "motor_steht", 1, "BHKW 1", JETZT, JETZT, null, null, null, false, null);
        assertThat(repo.offener(w.site(), "motor_steht", 1)).as("nach dem Schließen darf ein neuer öffnen").isNotNull();
    }

    @Test
    void fremderMandantSiehtKeineZeile_rlsMitForce_undDieAppRolleDarfSchreiben() {
        Welt a = welt("Biogas B");
        Welt b = welt("Biogas C");
        TenantContext.set(a.mandant());
        repo.oeffnen(a.mandant(), a.site(), "sammelstoerung", null, null, SEIT, JETZT, null, null, null, false, null);

        JdbcTemplate app = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), APP_USER, APP_PW));
        Long fremd = app.execute((java.sql.Connection c) -> {
            try (var st = c.createStatement()) {
                st.execute("SET app.tenant_id = '" + b.mandant() + "'");
                try (var rs = st.executeQuery("SELECT count(*) FROM biogas_befund")) {
                    rs.next();
                    return rs.getLong(1);
                }
            }
        });
        assertThat(fremd).isZero();
        assertThat(root.queryForObject("SELECT count(*) FROM biogas_befund WHERE tenant_id = ?", Long.class,
                a.mandant())).isEqualTo(1L);
        assertThat(root.queryForObject("SELECT relforcerowsecurity FROM pg_class WHERE relname = 'biogas_befund'",
                Boolean.class)).isTrue();
        assertThat(root.queryForObject("SELECT has_table_privilege(?, 'biogas_befund', 'INSERT')", Boolean.class,
                APP_USER)).isTrue();
    }

    @Test
    void uebliche_bereichDerBehaeltertemperaturKommtErstNachEinemTagMinutenwerten_undNamenUndGrenzeSindEingetragen() {
        Welt w = welt("Biogas D");
        UUID geraet = root.queryForObject("INSERT INTO geraet (tenant_id, site_id, kennzeichen, einbau_kennzeichen, "
                + "geraeteart, hersteller, typ, eingebaut_am) VALUES (?, ?, uems_geraet_kennzeichen(?), 'S1', "
                + "'controller', 'WAGO', 'PFC200', date_trunc('minute', now()) - interval '9 days') RETURNING id", UUID.class, w.mandant(),
                w.site(), w.mandant());
        UUID device = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref, status) "
                + "VALUES (?, ?, 'biogas-d', 'online') RETURNING id", UUID.class, w.mandant(), w.site());
        UUID entitaet = UUID.randomUUID();
        // 1500 Minutenwerte, 40,0 bis 43,0 grad: das 5. und 95. Perzentil liegt knapp innerhalb.
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, "
                + "entity_id, point_key, raw_numeric, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) SELECT now() - (g || ' minutes')::interval, now(), ?, ?, ?, ?, "
                + "'biogas.b[1].temperatur', 40 + 3 * (g % 100) / 99.0, 'good', 't', g, 'gauge', 300 "
                + "FROM generate_series(1, 1500) g", w.mandant(), w.site(), device, entitaet);
        TenantContext.set(w.mandant());

        var ueblich = repo.ueblich(w.mandant(), entitaet, List.of("biogas.b[1].temperatur", "biogas.b[2].temperatur"),
                Instant.now().minusSeconds(7 * 86400), 1440);
        assertThat(ueblich).containsOnlyKeys("biogas.b[1].temperatur");
        assertThat(ueblich.get("biogas.b[1].temperatur").von()).isBetween(40.0, 40.3);
        assertThat(ueblich.get("biogas.b[1].temperatur").bis()).isBetween(42.7, 43.0);
        assertThat(repo.ueblich(w.mandant(), entitaet, List.of("biogas.b[1].temperatur"),
                Instant.now().minusSeconds(7 * 86400), 1501)).as("zu wenig Proben: lernt noch").isEmpty();

        repo.biogasEinrichten(geraet, 200, "{\"b\":{\"1\":\"Fermenter\"}}");
        assertThat(repo.h2sGrenzePpm(geraet)).isEqualTo(200);
        assertThat(repo.biogasNamen(geraet)).contains("Fermenter");
        repo.biogasEinrichten(geraet, null, null);
        assertThat(repo.h2sGrenzePpm(geraet)).isNull();
        assertThat(repo.biogasNamen(geraet)).isNull();
    }
}
