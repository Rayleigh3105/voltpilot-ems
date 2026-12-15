package com.voltpilot.api.werkstatt;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * V20261215230000: die fünf Kundenboxen aus der Zeit vor der Werkstatt bekommen ihren Register-Eintrag - nur wo
 * die Box heute eingebaut beim Kunden steht, nie als zweiter Eintrag und nie mit einer Abnahme.
 */
@Testcontainers(disabledWithoutDocker = true)
class WerkstattNachtragMigrationTest {

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @Test
    void traegtNurEingebauteKundenboxenOhneEintragNach() {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(POSTGRES.getUsername());
        ds.setPassword(POSTGRES.getPassword());
        JdbcTemplate db = new JdbcTemplate(ds);
        POSTGRES.migriere(flyway().target("20261215143100"));

        UUID tenant = db.queryForObject("INSERT INTO tenant (name) VALUES ('Muster Solar GmbH') RETURNING id",
                UUID.class);
        UUID site = db.queryForObject("INSERT INTO site (tenant_id, name) VALUES (?, 'Hof') RETURNING id",
                UUID.class, tenant);
        String box = "INSERT INTO device (tenant_id, site_id, external_ref, kind) VALUES (?, ?, ?, 'gateway')";
        db.update(box, tenant, site, "edge-vv6yx5m");
        db.update(box, tenant, site, "edge-zay5sdd");
        db.update(box, tenant, site, "edge-h5atkys");
        db.update("UPDATE device SET status = 'ausgebaut', ausgebaut_am = now() WHERE external_ref = 'edge-h5atkys'");
        // Schon im Register: der Eintrag bleibt, wie er ist.
        db.update("INSERT INTO werkstatt_box (edge_ref, box_art, angelegt_von, geaendert_von) "
                + "VALUES ('edge-zay5sdd', 'edge-industrie', 'vorher', 'vorher')");
        // Eine andere Kundenbox ohne Eintrag gehört nicht zum Nachtrag.
        db.update(box, tenant, site, "edge-qqq2222");

        POSTGRES.migriere(flyway());

        List<Map<String, Object>> register = db.queryForList(
                "SELECT edge_ref, box_art, angelegt_von FROM werkstatt_box ORDER BY edge_ref");
        assertThat(register).extracting(z -> z.get("edge_ref") + " " + z.get("box_art") + " " + z.get("angelegt_von"))
                .containsExactly("edge-vv6yx5m edge-app migration-werkstatt-nachtrag",
                        "edge-zay5sdd edge-industrie vorher");
        assertThat(db.queryForObject("SELECT count(*) FROM werkstatt_abnahme", Integer.class)).isZero();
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
