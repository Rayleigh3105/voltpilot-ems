package com.voltpilot.api.strings;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Strom und Spannung getrennt auf einer Datenbank, die schon Befunde der ersten Fassung trägt: ein toter
 * Eingang bleibt offen als „kein Strom“, ein alter Hinweis ohne gelernte Stromanteile endet.
 */
@Testcontainers(disabledWithoutDocker = true)
class StringBefundMigrationTest {

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @Test
    void alteBefundeBekommenDieNeuenArten() {
        flyway().target("20261226100000").load().migrate();
        JdbcTemplate root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        UUID entity = UUID.randomUUID();
        String befund = "INSERT INTO string_befund (tenant_id, site_id, entity_id, eingang, art, zustand, seit, "
                + "behoben_am, bewertet_am, defizit_pct, anteile) VALUES (gen_random_uuid(), gen_random_uuid(), ?, ?, "
                + "?, ?, now(), ?::timestamptz, now(), 40, '{\"1\": 0.5}'::jsonb)";
        root.update(befund, entity, 1, "tot", "offen", null);
        root.update(befund, entity, 2, "schwach", "offen", null);
        root.update(befund, entity, 3, "schwach", "behoben", "2026-12-01T12:00:00Z");

        flyway().load().migrate();

        List<String> nachher = root.query("SELECT eingang, art, zustand FROM string_befund ORDER BY eingang",
                (rs, i) -> rs.getInt(1) + " " + rs.getString(2) + " " + rs.getString(3));
        assertThat(nachher).containsExactly("1 offen offen", "2 strom behoben", "3 strom behoben");
    }

    private static FluentConfiguration flyway() {
        return Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", "voltpilot_app", "appDbPassword", "voltpilot_app_test_pw",
                        "adminDbUser", "voltpilot_admin", "adminDbPassword", "voltpilot_admin_test_pw"));
    }
}
