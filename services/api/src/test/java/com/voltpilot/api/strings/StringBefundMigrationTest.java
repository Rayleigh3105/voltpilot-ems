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
 * Eingang bleibt offen als „kein Strom“, ein alter Hinweis ohne gelernte Stromanteile endet. Befund der Prüfung: seine
 * Meldung endet dabei still, sie meldet nie „liefert wieder“.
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
        // Zwei Anlagen mit laufender Meldung: an der ersten nur ein schwacher String, an der zweiten auch ein toter.
        UUID nurSchwach = meldung(root, "schwach");
        UUID auchTot = meldung(root, "schwach", "tot");

        flyway().load().migrate();

        List<String> nachher = root.query("SELECT eingang, art, zustand FROM string_befund WHERE entity_id = ? "
                + "ORDER BY eingang", (rs, i) -> rs.getInt(1) + " " + rs.getString(2) + " " + rs.getString(3), entity);
        assertThat(nachher).containsExactly("1 offen offen", "2 strom behoben", "3 strom behoben");
        assertThat(alarm(root, nurSchwach)).isEqualTo("erledigt regel_geaendert ohne Entwarnung, 0 Instanzen");
        assertThat(alarm(root, auchTot)).isEqualTo("aktiv null ohne Entwarnung, 1 Instanzen");
    }

    /** Eine Anlage mit offenen Befunden der genannten Arten und laufender Meldung; zurück kommt der Kundenbereich. */
    private static UUID meldung(JdbcTemplate root, String... arten) {
        UUID t = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (gen_random_uuid()::text, 'CI') "
                + "RETURNING id", UUID.class);
        UUID s = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, 'Werk', 'DE-LU') "
                + "RETURNING id", UUID.class, t);
        int eingang = 0;
        for (String art : arten) {
            root.update("INSERT INTO string_befund (tenant_id, site_id, entity_id, eingang, art, seit, bewertet_am, "
                    + "defizit_pct, anteile) VALUES (?, ?, gen_random_uuid(), ?, ?, now(), now(), 40, "
                    + "'{\"1\": 0.5}'::jsonb)", t, s, ++eingang, art);
        }
        String bezug = "anlage:" + s;
        UUID regel = root.queryForObject("INSERT INTO ueberwachung (tenant_id, wertart, bezug, bedingung, schwere, "
                + "empfaenger, herkunft, angelegt_von) VALUES (?, 'pv.string_auffaellig', "
                + "jsonb_build_object('anlage', ?::text), '{}', 'warnung', '[]', 'ab_werk', 'system') RETURNING id",
                UUID.class, t, s);
        UUID alarm = root.queryForObject("INSERT INTO alarm (tenant_id, kennzeichen, ueberwachung_id, fassung, "
                + "bezug_kennung, wertart, schwere, ausgeloest_am) VALUES (?, 'M-1', ?, 1, ?, "
                + "'pv.string_auffaellig', 'warnung', now()) RETURNING id", UUID.class, t, regel, bezug);
        root.update("INSERT INTO ueberwachung_instanz (tenant_id, ueberwachung_id, bezug_kennung, zustand, "
                + "offener_alarm) VALUES (?, ?, ?, 'aktiv', ?)", t, regel, bezug, alarm);
        return t;
    }

    private static String alarm(JdbcTemplate root, UUID mandant) {
        return root.queryForObject("SELECT a.zustand || ' ' || coalesce(a.erledigt_durch, 'null') || "
                + "CASE WHEN a.wieder_normal_am IS NULL THEN ' ohne Entwarnung, ' ELSE ' mit Entwarnung, ' END || "
                + "(SELECT count(*) FROM ueberwachung_instanz i WHERE i.tenant_id = a.tenant_id) || ' Instanzen' "
                + "FROM alarm a WHERE a.tenant_id = ?", String.class, mandant);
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
