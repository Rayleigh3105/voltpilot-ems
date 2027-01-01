package com.voltpilot.api.netzspannung;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/** Absicht aus dem Auftrag: bestehende Kundenanlagen werden erst auf ausdrücklichen Wunsch eingeschaltet. */
@Testcontainers(disabledWithoutDocker = true)
class NetzspannungBestandMigrationTest {

    private static final String STAND_VORHER = "20270101100000";
    private static final String VERSION = "20270101120000";

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    @Test
    void eineAnlageVonVorDerMigrationGiltAlsBestandEineNeueNicht() {
        flyway(STAND_VORHER).migrate();
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        UUID tenant = db.queryForObject("INSERT INTO tenant (name) VALUES ('Hof Probe') RETURNING id", UUID.class);
        UUID alt = anlage(db, tenant, "Bestand");

        flyway(VERSION).migrate();

        assertThat(bestand(db, alt)).isTrue();
        assertThat(bestand(db, anlage(db, tenant, "Neu"))).isFalse();
    }

    private static UUID anlage(JdbcTemplate db, UUID tenant, String name) {
        return db.queryForObject("INSERT INTO site (tenant_id, name) VALUES (?, ?) RETURNING id", UUID.class, tenant,
                name);
    }

    private static Boolean bestand(JdbcTemplate db, UUID site) {
        return db.queryForObject("SELECT netzspannung_bestand FROM site WHERE id = ?", Boolean.class, site);
    }

    private Flyway flyway(String ziel) {
        return Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .outOfOrder(true)
                .target(ziel)
                .placeholders(Map.of(
                        "appDbUser", "voltpilot_app", "appDbPassword", "voltpilot_app_test_pw",
                        "adminDbUser", "voltpilot_admin", "adminDbPassword", "voltpilot_admin_test_pw"))
                .load();
    }
}
