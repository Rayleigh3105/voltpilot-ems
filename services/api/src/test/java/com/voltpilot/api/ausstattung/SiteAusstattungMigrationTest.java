package com.voltpilot.api.ausstattung;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die Migration {@code V20261208140000__site_ausstattung.sql} auf dem Stand der Produktion (alle Migrationen bis
 * {@code V20261207190000}, der höchsten auf {@code main}) mit Bestand: Anlagen, Hypertables mit mehreren Chunks und
 * ein komprimierter Chunk ({@code forecast}, die einzige komprimierte Tabelle). Auf
 * {@code timescale/timescaledb:2.17.2-pg16} wie die Probe zu {@code V20261207190000}.
 *
 * <p>Belegt: die Migration fügt nur hinzu (zwei leere Spalten an {@code site} und ein neuer CHECK), keine Zeile
 * ändert sich, kein anderer CHECK, kein Chunk, keine Kompression; die Rechte der Laufzeitrolle und RLS gelten für
 * die neuen Spalten; ein zweiter Lauf derselben Datei ändert nichts; eine Angabe löst den Preisfassungs-Trigger an
 * {@code site} nicht aus.
 */
@Testcontainers(disabledWithoutDocker = true)
class SiteAusstattungMigrationTest {

    private static final String STAND_PRODUKTION = "20261207190000";
    private static final String VERSION = "20261208140000";
    private static final String MIGRATION = "/db/migration/V20261208140000__site_ausstattung.sql";

    private static final String TENANT = "a1000000-0000-4000-8000-0000000000a1";
    private static final String SITE_A = "a2000000-0000-4000-8000-0000000000a1";
    private static final String SITE_B = "a2000000-0000-4000-8000-0000000000a2";
    private static final String DEVICE = "a3000000-0000-4000-8000-0000000000a1";

    /** Alle Constraints außer denen an {@code site}, samt Chunk-Constraints der Hypertables. */
    private static final String CONSTRAINTS_AUSSER_SITE = "SELECT string_agg(n.nspname || '.' || c.relname || '.' "
            + "|| k.conname || '=' || pg_get_constraintdef(k.oid), E'\\n' ORDER BY n.nspname, c.relname, k.conname) "
            + "FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace "
            + "WHERE k.conrelid <> 'public.site'::regclass";
    private static final String CONSTRAINTS_SITE = "SELECT string_agg(conname || '=' || pg_get_constraintdef(oid), "
            + "E'\\n' ORDER BY conname) FROM pg_constraint WHERE conrelid = 'public.site'::regclass "
            + "AND conname <> 'site_ausstattung_chk'";
    private static final String CHUNKS = "SELECT string_agg(hypertable_name || '/' || chunk_name || '/' "
            + "|| is_compressed, E'\\n' ORDER BY hypertable_name, chunk_name) FROM timescaledb_information.chunks";
    private static final String SPALTEN_AUSSER_SITE = "SELECT string_agg(table_name || '.' || column_name || ':' "
            + "|| data_type, E'\\n' ORDER BY table_name, ordinal_position) FROM information_schema.columns "
            + "WHERE table_schema = 'public' AND table_name <> 'site'";
    private static final String SITE_ZEILEN = "SELECT string_agg((to_jsonb(s) - 'ausstattung' "
            + "- 'ausstattung_angegeben_am')::text, E'\\n' ORDER BY id) FROM site s";
    private static final String ZAHLEN = "SELECT (SELECT count(*) FROM telemetry) || '/' "
            + "|| (SELECT count(*) FROM telemetry_v2) || '/' || (SELECT count(*) FROM forecast) || '/' "
            + "|| (SELECT sum(value_kw) FROM forecast) || '/' || (SELECT count(*) FROM anlage_preisfassung) || '/' "
            + "|| (SELECT count(*) FROM asset)";

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    @Test
    void aufDemStandDerProduktionFuegtDieMigrationNurHinzu() throws Exception {
        // Ein Löschlauf zwischen den beiden Messungen nähme Chunks der 60 Tage alten Telemetrie mit.
        POSTGRES.haltHintergrundJobsAn();
        // 1. Stand der Produktion, mit Bestand.
        flyway().target(STAND_PRODUKTION).load().migrate();
        JdbcTemplate db = root();
        assertThat(angewandt(db)).isFalse();
        db.update("INSERT INTO tenant (id, name) VALUES (?::uuid, 'Probe Ausstattung')", TENANT);
        db.update("INSERT INTO site (id, tenant_id, name, latitude, longitude, einspeiseverguetung_ct_kwh) "
                + "VALUES (?::uuid, ?::uuid, 'Hof A', 48.1, 11.5, 8.1)", SITE_A, TENANT);
        db.update("INSERT INTO site (id, tenant_id, name, latitude, longitude) VALUES (?::uuid, ?::uuid, 'Hof B', "
                + "49.4, 11.1)", SITE_B, TENANT);
        db.update("INSERT INTO asset (tenant_id, site_id, type, pv_capacity_kwp) VALUES (?::uuid, ?::uuid, 'pv', 9.8)",
                TENANT, SITE_A);
        // Telemetrie über 60 Tage (mehrere Chunks je Hypertable), Prognose vor 30 Tagen komprimiert.
        db.update("INSERT INTO telemetry (time, tenant_id, site_id, device_id, power_kw, soc_pct) "
                + "SELECT t, ?::uuid, ?::uuid, ?::uuid, 1.5, 50 FROM generate_series(now() - interval '60 days', "
                + "now(), interval '6 hours') t", TENANT, SITE_A, DEVICE);
        db.update("INSERT INTO telemetry_v2 (time, tenant_id, site_id, device_id, entity_id, channel, value) "
                + "SELECT t, ?::uuid, ?::uuid, ?::uuid, 'batterie', 'soc_pct', 50 FROM generate_series(now() "
                + "- interval '60 days', now(), interval '6 hours') t", TENANT, SITE_A, DEVICE);
        db.update("INSERT INTO forecast (time, tenant_id, site_id, kind, model, value_kw, run_at, horizon_min, method) "
                + "SELECT t, ?::uuid, ?::uuid, 'pv', 'probe', 2.25, t - interval '1 day', 1440, 'probe' "
                + "FROM generate_series(now() - interval '40 days', now(), interval '1 hour') t", TENANT, SITE_A);
        Integer komprimiert = db.queryForObject("SELECT count(compress_chunk(c)) FROM show_chunks('forecast', "
                + "older_than => interval '14 days') c", Integer.class);
        assertThat(komprimiert).as("mindestens ein komprimierter Chunk").isPositive();

        String constraintsVorher = db.queryForObject(CONSTRAINTS_AUSSER_SITE, String.class);
        String siteConstraintsVorher = db.queryForObject(CONSTRAINTS_SITE, String.class);
        String chunksVorher = db.queryForObject(CHUNKS, String.class);
        String spaltenVorher = db.queryForObject(SPALTEN_AUSSER_SITE, String.class);
        String zeilenVorher = db.queryForObject(SITE_ZEILEN, String.class);
        String zahlenVorher = db.queryForObject(ZAHLEN, String.class);
        assertThat(chunksVorher).contains("/true");

        // 2. Die Migration, und nur sie: was spätere hinzufügen, ist nicht ihre Zusage.
        flyway().target(VERSION).load().migrate();
        assertThat(angewandt(db)).isTrue();

        // 3. Nur hinzugefügt.
        assertThat(db.queryForObject(CONSTRAINTS_AUSSER_SITE, String.class)).isEqualTo(constraintsVorher);
        assertThat(db.queryForObject(CONSTRAINTS_SITE, String.class)).isEqualTo(siteConstraintsVorher);
        assertThat(db.queryForObject(CHUNKS, String.class)).isEqualTo(chunksVorher);
        assertThat(db.queryForObject(SPALTEN_AUSSER_SITE, String.class)).isEqualTo(spaltenVorher);
        assertThat(db.queryForObject(SITE_ZEILEN, String.class)).isEqualTo(zeilenVorher);
        assertThat(db.queryForObject(ZAHLEN, String.class)).isEqualTo(zahlenVorher);
        assertThat(db.queryForObject("SELECT count(*) FROM site WHERE ausstattung IS NOT NULL "
                + "OR ausstattung_angegeben_am IS NOT NULL", Integer.class)).isZero();
        assertThat(db.queryForList("SELECT column_name || ':' || data_type || ':' || is_nullable FROM "
                + "information_schema.columns WHERE table_schema = 'public' AND table_name = 'site' "
                + "AND column_name LIKE 'ausstattung%' ORDER BY column_name", String.class))
                .containsExactly("ausstattung:ARRAY:YES", "ausstattung_angegeben_am:timestamp with time zone:YES");
        assertThat(db.queryForObject("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = "
                + "'public.site'::regclass AND conname = 'site_ausstattung_chk'", String.class))
                .contains("nur_verbrauch").contains("cardinality");

        // 4. Laufzeitrolle und RLS: dieselben Regeln wie für die ganze Zeile.
        for (String spalte : List.of("ausstattung", "ausstattung_angegeben_am")) {
            for (String recht : List.of("SELECT", "UPDATE")) {
                assertThat(db.queryForObject("SELECT has_column_privilege('voltpilot_app', 'public.site', ?, ?)",
                        Boolean.class, spalte, recht)).as(spalte + " " + recht).isTrue();
            }
        }
        assertThat(db.queryForMap("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = "
                + "'public.site'::regclass")).isEqualTo(Map.of("relrowsecurity", true, "relforcerowsecurity", true));

        // 5. Ein zweiter Lauf derselben Datei (späte Ankunft, Wiederholung) ändert nichts.
        String siteConstraintsNachher = db.queryForObject("SELECT string_agg(conname || '=' "
                + "|| pg_get_constraintdef(oid), E'\\n' ORDER BY conname) FROM pg_constraint "
                + "WHERE conrelid = 'public.site'::regclass", String.class);
        db.execute(new String(Objects.requireNonNull(getClass().getResourceAsStream(MIGRATION)).readAllBytes(),
                StandardCharsets.UTF_8));
        assertThat(db.queryForObject("SELECT string_agg(conname || '=' || pg_get_constraintdef(oid), E'\\n' "
                + "ORDER BY conname) FROM pg_constraint WHERE conrelid = 'public.site'::regclass", String.class))
                .isEqualTo(siteConstraintsNachher);
        assertThat(db.queryForObject(CHUNKS, String.class)).isEqualTo(chunksVorher);

        // 6. Eine Angabe berührt keine Preisfassung (der Trigger an site hört nur auf seine vier Spalten).
        Integer fassungen = db.queryForObject("SELECT count(*) FROM anlage_preisfassung", Integer.class);
        db.update("UPDATE site SET ausstattung = ARRAY['solar','batteriespeicher'], ausstattung_angegeben_am = now() "
                + "WHERE id = ?::uuid", SITE_A);
        assertThat(db.queryForObject("SELECT count(*) FROM anlage_preisfassung", Integer.class)).isEqualTo(fassungen);
        db.update("UPDATE site SET ausstattung = NULL, ausstattung_angegeben_am = NULL WHERE id = ?::uuid", SITE_A);
        assertThat(db.queryForObject(SITE_ZEILEN, String.class)).isEqualTo(zeilenVorher);
    }

    private boolean angewandt(JdbcTemplate db) {
        return Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS (SELECT 1 FROM flyway_schema_history "
                + "WHERE version = ? AND success)", Boolean.class, VERSION));
    }

    private JdbcTemplate root() {
        return new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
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
}
