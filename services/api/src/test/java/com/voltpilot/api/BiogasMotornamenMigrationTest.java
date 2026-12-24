package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.Map;
import java.util.Objects;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die Migration V20261224140000: ein Motor hat genau einen Namen, den seiner Einheit. Ein Name, den der Schritt Biogas
 * im Abschnitt m von {@code geraet.biogas_namen} abgelegt hat, geht dabei nicht verloren: er wird die Bezeichnung der
 * Einheit, die der Motorblock zuletzt im Bild nannte, wenn diese eingebaute Einheit noch keine trägt. Danach hat
 * biogas_namen keinen Abschnitt m mehr; Behälter- und Antriebsnamen bleiben, ein zweiter Lauf ändert nichts.
 *
 * <p>Frischer Container, ohne Spring; ohne Docker übersprungen.
 */
@Testcontainers(disabledWithoutDocker = true)
class BiogasMotornamenMigrationTest {

    private static final String STAND_VORHER = "20261224120000";
    private static final String VERSION = "20261224140000";
    private static final String MIGRATION = "/db/migration/V20261224140000__biogas_motornamen_zur_einheit.sql";

    private static final String TENANT = "11111111-1111-4111-8111-111111111111";
    private static final String SITE = "22222222-2222-4222-8222-222222222222";
    private static final String DEVICE = "44444444-4444-4444-8444-444444444444";
    private static final String HOF = "33333333-3333-4333-8333-000000000001";
    private static final String HOF_PUNKT = "55555555-5555-4555-8555-000000000001";
    private static final String TAUSCH = "33333333-3333-4333-8333-000000000002";
    private static final String TAUSCH_PUNKT = "55555555-5555-4555-8555-000000000002";
    private static final String OHNE_MOTOR = "33333333-3333-4333-8333-000000000003";
    private static final String OHNE_MOTOR_PUNKT = "55555555-5555-4555-8555-000000000003";

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    @Test
    void motornamenZiehenInDieEinheitDieDerBlockNennt_eineVorhandeneBezeichnungBleibt() throws Exception {
        flyway().target(STAND_VORHER).load().migrate();
        assertThat(angewandt(VERSION)).isFalse();
        exec("INSERT INTO tenant (id, name) VALUES ('" + TENANT + "', 'Hof Probe')");
        exec("INSERT INTO site (id, tenant_id, name) VALUES ('" + SITE + "', '" + TENANT + "', 'Biogas')");
        exec("INSERT INTO device (id, tenant_id, site_id, external_ref, status) VALUES ('" + DEVICE + "', '" + TENANT
                + "', '" + SITE + "', 'edge-hof', 'online')");

        // Block 1 nannte erst Einheit 1, zuletzt Einheit 2; Block 2 nennt Einheit 1, die schon „Motor links“ heißt;
        // Block 3 nennt keine Einheit.
        steuerung(HOF, HOF_PUNKT, "S1",
                "{\"b\": {\"1\": \"Fermenter\"}, \"m\": {\"1\": \" BHKW Nord \", \"2\": \"BHKW Süd\", "
                        + "\"3\": \"Ohne Einheit\"}}");
        einheit(HOF, 1, "Motor links", "9 days", null);
        einheit(HOF, 2, null, "9 days", null);
        probe(HOF_PUNKT, "biogas.m[1].einheit", 1, "2 days");
        probe(HOF_PUNKT, "biogas.m[1].einheit", 2, "1 hour");
        probe(HOF_PUNKT, "biogas.m[2].einheit", 1, "1 hour");

        // Motor 1 wurde getauscht: nur die eingebaute Einheit 1 bekommt den Namen, die ausgebaute bleibt, wie sie war.
        steuerung(TAUSCH, TAUSCH_PUNKT, "S2", "{\"m\": {\"1\": \"BHKW West\"}}");
        einheit(TAUSCH, 1, null, "9 days", "2 days");
        einheit(TAUSCH, 1, null, "2 days", null);
        probe(TAUSCH_PUNKT, "biogas.m[1].einheit", 1, "1 hour");

        steuerung(OHNE_MOTOR, OHNE_MOTOR_PUNKT, "S3", "{\"a\": {\"1\": \"Rührwerk\"}}");
        einheit(OHNE_MOTOR, 1, null, "9 days", null);
        String unberuehrt = abbild(OHNE_MOTOR);

        flyway().target(VERSION).load().migrate();
        assertThat(angewandt(VERSION)).isTrue();

        assertThat(namen(HOF)).isEqualTo("1=Motor links|2=BHKW Nord");
        assertThat(wert("SELECT biogas_namen::text FROM geraet WHERE id = '" + HOF + "'"))
                .isEqualTo("{\"b\": {\"1\": \"Fermenter\"}}");
        assertThat(wert("SELECT string_agg(coalesce(bezeichnung, '-') || CASE WHEN ausgebaut_am IS NULL THEN '' "
                + "ELSE ' (ausgebaut)' END, '|' ORDER BY eingebaut_am) FROM geraet_teil WHERE geraet_id = '" + TAUSCH
                + "'")).isEqualTo("- (ausgebaut)|BHKW West");
        assertThat(wert("SELECT coalesce(biogas_namen::text, 'NULL') FROM geraet WHERE id = '" + TAUSCH + "'"))
                .isEqualTo("NULL");
        assertThat(abbild(OHNE_MOTOR)).isEqualTo(unberuehrt);

        String vorher = abbild(HOF) + abbild(TAUSCH) + abbild(OHNE_MOTOR);
        String sql = new String(Objects.requireNonNull(getClass().getResourceAsStream(MIGRATION), MIGRATION)
                .readAllBytes(), StandardCharsets.UTF_8);
        assertThatCode(() -> exec(sql)).doesNotThrowAnyException();
        assertThat(abbild(HOF) + abbild(TAUSCH) + abbild(OHNE_MOTOR)).isEqualTo(vorher);
    }

    private void steuerung(String id, String punkt, String kennzeichen, String namen) throws Exception {
        exec("INSERT INTO geraet (id, tenant_id, site_id, kennzeichen, einbau_kennzeichen, geraeteart, hersteller, typ, "
                + "eingebaut_am, biogas_namen) VALUES ('" + id + "', '" + TENANT + "', '" + SITE + "', '" + kennzeichen
                + "', '" + kennzeichen + "', 'controller', 'WAGO', 'PFC200', date_trunc('minute', now()) - interval "
                + "'10 days', '" + namen + "'::jsonb)");
        // In einem Befehl: der Trigger uems_geraet_anlegen leitet sonst beim Commit ein eigenes Gerät ab.
        exec("WITH p AS (INSERT INTO measurement_point (id, tenant_id, site_id, role, label, control, entity_type, "
                + "capabilities, guard_config) VALUES ('" + punkt + "', '" + TENANT + "', '" + SITE
                + "', 'anlagensteuerung', '" + kennzeichen + "', FALSE, 'anlagensteuerung', '{}'::jsonb, '{}'::jsonb) "
                + "RETURNING id) INSERT INTO geraet_komponente (tenant_id, geraet_id, entity_id, gueltig_ab) SELECT '"
                + TENANT + "', '" + id + "', p.id, date_trunc('minute', now()) - interval '10 days' FROM p");
    }

    private void einheit(String geraet, int teNr, String bezeichnung, String seit, String ausgebautVor)
            throws Exception {
        exec("INSERT INTO geraet_teil (tenant_id, geraet_id, teilart, te_nr, einheit_art, bezeichnung, eingebaut_am, "
                + "ausgebaut_am) VALUES ('" + TENANT + "', '" + geraet + "', 'erzeugungseinheit', " + teNr
                + ", 'bhkw_motor', " + (bezeichnung == null ? "NULL" : "'" + bezeichnung + "'")
                + ", date_trunc('minute', now()) - interval '" + seit + "', "
                + (ausgebautVor == null ? "NULL" : "date_trunc('minute', now()) - interval '" + ausgebautVor + "'")
                + ")");
    }

    private void probe(String punkt, String key, int wert, String vor) throws Exception {
        exec("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, entity_id, "
                + "point_key, raw_numeric, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) VALUES (now() - interval '" + vor + "', now(), '" + TENANT + "', '" + SITE
                + "', '" + DEVICE + "', '" + punkt + "', '" + key + "', " + wert
                + ", 'good', 'test', 1, 'gauge', 300)");
    }

    /** Die eingebauten Einheiten einer Steuerung als „te=Bezeichnung|…“. */
    private String namen(String geraet) throws Exception {
        return wert("SELECT string_agg(te_nr || '=' || coalesce(bezeichnung, '-'), '|' ORDER BY te_nr) FROM geraet_teil "
                + "WHERE geraet_id = '" + geraet + "' AND ausgebaut_am IS NULL");
    }

    private String abbild(String geraet) throws Exception {
        return wert("SELECT (SELECT g::text FROM geraet g WHERE g.id = '" + geraet + "') || '|' || "
                + "(SELECT string_agg(t::text, '|' ORDER BY t.eingebaut_am, t.te_nr) FROM geraet_teil t "
                + "WHERE t.geraet_id = '" + geraet + "')");
    }

    private FluentConfiguration flyway() {
        return Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .outOfOrder(true)
                .placeholders(Map.of(
                        "appDbUser", "voltpilot_app", "appDbPassword", "voltpilot_app_test_pw",
                        "adminDbUser", "voltpilot_admin", "adminDbPassword", "voltpilot_admin_test_pw"));
    }

    private boolean angewandt(String version) throws Exception {
        return "1".equals(wert("SELECT count(*)::text FROM flyway_schema_history WHERE version = '" + version
                + "' AND success"));
    }

    private String wert(String sql) throws Exception {
        try (Connection c = POSTGRES.createConnection("");
                Statement s = c.createStatement();
                ResultSet rs = s.executeQuery(sql)) {
            rs.next();
            return rs.getString(1);
        }
    }

    private void exec(String sql) throws Exception {
        try (Connection c = POSTGRES.createConnection("");
                Statement s = c.createStatement()) {
            s.execute(sql);
        }
    }
}
