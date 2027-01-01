package com.voltpilot.api.repo;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.ueberwachung.UeberwachungRepository;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die Tabellen der Bezugsgrenze in Hochlastzeiten gegen eine echte TimescaleDB (VOE-590: "Meldung, bevor die Grenze
 * reißt"): Die App-Rolle schreibt den Box-Stand mandantengebunden, ein anderer Kunde sieht weder Stand noch Fenster.
 */
@Testcontainers(disabledWithoutDocker = true)
class HochlastStandRepositoryTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String TENANT_A = "00000000-0000-0000-0000-000000000001";
    private static final String TENANT_B = "10000000-0000-0000-0000-000000000001";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @BeforeAll
    static void migrate() {
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of(
                        "appDbUser", APP_USER, "appDbPassword", APP_PW,
                        "adminDbUser", "voltpilot_admin", "adminDbPassword", "voltpilot_admin_test_pw")));
    }

    private static JdbcTemplate asTenant(String tenant) throws Exception {
        Connection c = DriverManager.getConnection(POSTGRES.getJdbcUrl(), APP_USER, APP_PW);
        try (Statement s = c.createStatement()) {
            s.execute("SELECT set_config('app.tenant_id', '" + tenant + "', false)");
        }
        return new JdbcTemplate(new SingleConnectionDataSource(c, true));
    }

    @Test
    void standUndFensterBleibenBeimEigenenKunden() throws Exception {
        UUID site = UUID.randomUUID();
        UUID device = UUID.randomUUID();
        JdbcTemplate a = asTenant(TENANT_A);
        HochlastStandRepository repo = new HochlastStandRepository(a);
        Instant jetzt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        Instant ende = jetzt.plusSeconds(3600);

        repo.upsert(device, site, new HochlastStandRepository.Stand("haelt", jetzt, ende, 135, jetzt));
        repo.upsert(device, site, new HochlastStandRepository.Stand("knapp", jetzt, ende, 135, jetzt));
        a.update("INSERT INTO site_hochlast_fenster (tenant_id, site_id, beginn, ende, grenze_kw) "
                + "VALUES (?::uuid, ?, now(), now() + interval '2 hours', 135)", TENANT_A, site);

        assertThat(repo.staende(site)).containsExactly(
                new HochlastStandRepository.Stand("knapp", jetzt, ende, 135, jetzt));
        assertThat(new UeberwachungRepository(a).anlagenMitHochlastFenster()).contains(site);

        JdbcTemplate b = asTenant(TENANT_B);
        assertThat(new HochlastStandRepository(b).staende(site)).isEmpty();
        assertThat(new UeberwachungRepository(b).anlagenMitHochlastFenster()).doesNotContain(site);
    }
}
