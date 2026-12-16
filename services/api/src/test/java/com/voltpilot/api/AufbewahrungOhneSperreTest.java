package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Aufbewahrung ohne Sperre (V20261216100000). Anlass: am 14.12.2026 hielt der Verdichtungs-Job FOR KEY SHARE auf
 * {@code tenant}; der Löschlauf einer Hypertable mit Fremdschlüssel wollte über {@code drop_chunks} ACCESS EXCLUSIVE
 * darauf (TimescaleDB 2.17.2, lock_referenced_tables), und jede Portal-Anfrage, die {@code tenant} las, stand
 * dahinter. Belegt wird:
 * <ul>
 *   <li>Jede Hypertable mit Löschregel und Fremdschlüssel hat statt der Regel einen eigenen Job mit derselben Frist
 *       und demselben Takt; Tabellen ohne Fremdschlüssel behalten ihre Regel. Zweiter Lauf und späte Ankunft
 *       ändern nichts bzw. stellen wieder um.
 *   <li>Ist nichts abgelaufen, endet der Lauf, ohne eine Sperre auf {@code tenant} zu wollen.
 *   <li>Ist etwas abgelaufen und {@code tenant} gesperrt, wartet eine Leseanfrage höchstens rund 2 s; der Lauf endet
 *       ohne Fehler, löscht nichts und holt es nach, sobald die Sperre frei ist. Abgelaufene Chunks verschwinden,
 *       nicht abgelaufene bleiben.
 *   <li>Gegenprobe: ohne die Frist wartet dieselbe Leseanfrage, solange die Sperre gehalten wird.
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
class AufbewahrungOhneSperreTest {

    private static final String STAND_VORHER = "20261215143100";
    private static final String MIGRATION = "/db/migration/V20261216100000__aufbewahrung_ohne_sperre.sql";
    private static final String PROBE_CONFIG =
            "{\"hypertable\":\"public.aufbewahrung_probe\",\"drop_after\":\"3 days\"}";
    private static final String TENANT = "b1000000-0000-4000-8000-0000000016a1";

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    @Test
    void jedeHypertableMitFremdschluesselBekommtEinenEigenenJobMitDerFristDerRegel() throws Exception {
        flyway().target(STAND_VORHER).load().migrate();
        List<String> vorher = zeilen(REGELN);
        assertThat(vorher).as("Regeln vor der Migration: nur die Fremdschlüssel-Tabellen").contains(
                "erzeuger_vorgabe|3653 days|1 day", "erzeuger_vorgabe_luecke|3653 days|1 day",
                "device_measurement_sample|90 days|1 day", "ocpp_meter_sample|90 days|1 day");
        List<String> mitFremdschluessel = zeilen(
                "SELECT j.hypertable_name || '|' || (j.config->>'drop_after')::interval || '|' || j.schedule_interval"
                        + " FROM timescaledb_information.jobs j WHERE j.proc_name = 'policy_retention' AND EXISTS ("
                        + "SELECT 1 FROM pg_constraint c WHERE c.contype = 'f' AND c.conrelid = "
                        + "format('%I.%I', j.hypertable_schema, j.hypertable_name)::regclass) ORDER BY 1");
        assertThat(mitFremdschluessel).hasSize(8);

        flyway().load().migrate();

        assertThat(zeilen("SELECT config->>'hypertable' || '|' || (config->>'drop_after')::interval || '|' || "
                + "schedule_interval FROM timescaledb_information.jobs WHERE proc_name = 'voltpilot_aufbewahrung' "
                + "ORDER BY 1")).containsExactlyElementsOf(
                        mitFremdschluessel.stream().map(z -> "public." + z).sorted().toList());
        assertThat(zeilen(REGELN)).as("ohne Fremdschlüssel bleibt die Regel")
                .containsExactlyElementsOf(vorher.stream().filter(z -> !mitFremdschluessel.contains(z)).toList())
                .contains("forecast|30 days|1 day", "telemetry_v2|30 days|1 day");
    }

    @Test
    void zweiterLaufAendertNichtsUndSpaeteAnkunftStelltDieNeuAngelegteRegelWiederUm() throws Exception {
        flyway().load().migrate();
        List<String> jobs = zeilen("SELECT job_id::text FROM timescaledb_information.jobs "
                + "WHERE proc_name = 'voltpilot_aufbewahrung' ORDER BY 1");
        assertThat(jobs).hasSize(8);

        exec(migration());
        assertThat(zeilen("SELECT job_id::text FROM timescaledb_information.jobs "
                + "WHERE proc_name = 'voltpilot_aufbewahrung' ORDER BY 1")).containsExactlyElementsOf(jobs);

        // Späte Ankunft: der Bestand hat die Regel wieder unter einer anderen Job-Nummer.
        exec("SELECT delete_job(job_id) FROM timescaledb_information.jobs WHERE proc_name = 'voltpilot_aufbewahrung'");
        exec("SELECT add_retention_policy('erzeuger_vorgabe', INTERVAL '3653 days')");
        exec("SELECT add_retention_policy('ocpp_meter_sample', INTERVAL '90 days')");
        exec(migration());
        assertThat(zeilen("SELECT config->>'hypertable' || '|' || (config->>'drop_after')::interval FROM "
                + "timescaledb_information.jobs WHERE proc_name = 'voltpilot_aufbewahrung' ORDER BY 1"))
                .containsExactly("public.erzeuger_vorgabe|3653 days", "public.ocpp_meter_sample|90 days");
        assertThat(zeilen("SELECT job_id FROM timescaledb_information.jobs WHERE proc_name = 'policy_retention' "
                + "AND hypertable_name IN ('erzeuger_vorgabe', 'ocpp_meter_sample')")).isEmpty();
    }

    @Test
    void keineHypertableMitFremdschluesselHatNocheineLoeschregel() throws Exception {
        flyway().load().migrate();
        assertThat(zeilen("SELECT j.hypertable_name FROM timescaledb_information.jobs j "
                + "WHERE j.proc_name = 'policy_retention' AND EXISTS (SELECT 1 FROM pg_constraint c "
                + "WHERE c.contype = 'f' AND c.conrelid = format('%I.%I', j.hypertable_schema, "
                + "j.hypertable_name)::regclass)"))
                .as("neue Hypertables mit Fremdschlüssel: add_job('voltpilot_aufbewahrung'), nie add_retention_policy")
                .isEmpty();
    }

    @Test
    void dieUmgestelltenJobsLaufenMitIhrerGespeichertenKonfiguration() throws Exception {
        flyway().load().migrate();
        for (String job : zeilen("SELECT job_id::text FROM timescaledb_information.jobs "
                + "WHERE proc_name = 'voltpilot_aufbewahrung'")) {
            exec("CALL run_job(" + job + ")");
        }
    }

    @Test
    void ohneAbgelaufenesChunkEndetDerLaufOhneSperreAufTenant() throws Exception {
        probeTabelle();
        try (Connection halter = halter()) {
            long dauer = dauerMs(() -> exec("CALL voltpilot_aufbewahrung(0, '" + PROBE_CONFIG + "'::jsonb)"));
            assertThat(dauer).as("kein drop_chunks, also keine Wartezeit auf die Sperre").isLessThan(1000);
            assertThat(chunks()).isEqualTo(3);
        }
    }

    @Test
    void mitAbgelaufenemChunkWartetDieLeseanfrageHoechstensRund2sUndDerLaufHolt() throws Exception {
        probeTabelle();
        exec("INSERT INTO aufbewahrung_probe (tenant_id, ts) SELECT '" + TENANT + "', now() - d "
                + "FROM unnest(ARRAY[interval '10 days', interval '5 days']) d");
        long chunksVorher = chunks();
        assertThat(zahl("SELECT count(*) FROM show_chunks('aufbewahrung_probe', older_than => interval '3 days')"))
                .isEqualTo(2);

        try (Connection halter = halter()) {
            CompletableFuture<Void> lauf = CompletableFuture.runAsync(() -> unchecked(
                    () -> exec("CALL voltpilot_aufbewahrung(0, '" + PROBE_CONFIG + "'::jsonb)")));
            Thread.sleep(500);
            long lese = dauerMs(() -> exec("SELECT count(*) FROM tenant"));
            lauf.get(10, TimeUnit.SECONDS);

            assertThat(lese).as("Leseanfrage auf tenant wartet nur bis zum Ende der Frist").isLessThan(2500);
            assertThat(chunks()).as("nichts gelöscht, solange die Sperre gehalten wird").isEqualTo(chunksVorher);
            assertThat(zahl("SELECT count(*) FROM timescaledb_information.job_errors "
                    + "WHERE proc_name = 'voltpilot_aufbewahrung'")).isZero();
        }

        exec("CALL voltpilot_aufbewahrung(0, '" + PROBE_CONFIG + "'::jsonb)");
        assertThat(zeilen("SELECT to_char(ts, 'YYYY-MM-DD') FROM aufbewahrung_probe ORDER BY ts"))
                .as("abgelaufene Chunks weg, die drei nicht abgelaufenen bleiben")
                .containsExactlyElementsOf(zeilen("SELECT to_char(now() - d, 'YYYY-MM-DD') FROM unnest(ARRAY["
                        + "interval '2 days', interval '1 day', interval '0']) d"));
    }

    @Test
    void gegenprobeOhneFristWartetDieLeseanfrageSolangeDieSperreGehaltenWird() throws Exception {
        probeTabelle();
        try (Connection halter = halter()) {
            CompletableFuture<Void> loeschen = CompletableFuture.runAsync(() -> unchecked(
                    () -> exec("SELECT drop_chunks('aufbewahrung_probe', older_than => interval '3 days')")));
            Thread.sleep(500);
            CompletableFuture<Long> lese = CompletableFuture.supplyAsync(() -> unchecked(
                    () -> dauerMs(() -> exec("SELECT count(*) FROM tenant"))));
            Thread.sleep(4000);
            assertThat(lese.isDone()).as("Leseanfrage steht hinter dem wartenden drop_chunks").isFalse();
            halter.rollback();
            assertThat(lese.get(10, TimeUnit.SECONDS)).isGreaterThan(3500);
            loeschen.get(10, TimeUnit.SECONDS);
        }
    }

    // ---- Werkzeug -------------------------------------------------------------------------------------------

    private static final String REGELN = "SELECT hypertable_name || '|' || (config->>'drop_after')::interval || '|' "
            + "|| schedule_interval FROM timescaledb_information.jobs WHERE proc_name = 'policy_retention' ORDER BY 1";

    /** Drei nicht abgelaufene Tageschunks (vor 2 Tagen, gestern, heute; Frist 3 Tage) mit Fremdschlüssel auf tenant. */
    private void probeTabelle() throws Exception {
        flyway().load().migrate();
        exec("INSERT INTO tenant (id, name) VALUES ('" + TENANT + "', 'Kunde Aufbewahrung')");
        exec("CREATE TABLE aufbewahrung_probe (id bigserial, tenant_id uuid NOT NULL REFERENCES tenant (id), "
                + "ts timestamptz NOT NULL, PRIMARY KEY (id, ts))");
        exec("SELECT create_hypertable('aufbewahrung_probe', 'ts', chunk_time_interval => interval '1 day')");
        exec("INSERT INTO aufbewahrung_probe (tenant_id, ts) SELECT '" + TENANT + "', now() - d "
                + "FROM unnest(ARRAY[interval '2 days', interval '1 day', interval '0']) d");
    }

    private long chunks() throws Exception {
        return zahl("SELECT count(*) FROM show_chunks('aufbewahrung_probe')");
    }

    /** Eine Sitzung, die FOR KEY SHARE auf eine tenant-Zeile hält, bis sie zurückgerollt oder geschlossen wird. */
    private Connection halter() throws Exception {
        Connection c = POSTGRES.createConnection("");
        c.setAutoCommit(false);
        try (Statement s = c.createStatement()) {
            s.execute("SELECT id FROM tenant WHERE id = '" + TENANT + "' FOR KEY SHARE");
        }
        return c;
    }

    private interface Aktion {
        void lauf() throws Exception;
    }

    private static long dauerMs(Aktion a) throws Exception {
        long t0 = System.nanoTime();
        a.lauf();
        return (System.nanoTime() - t0) / 1_000_000;
    }

    private static void unchecked(Aktion a) {
        unchecked(() -> {
            a.lauf();
            return null;
        });
    }

    private static <T> T unchecked(java.util.concurrent.Callable<T> a) {
        try {
            return a.call();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private String migration() throws Exception {
        return new String(getClass().getResourceAsStream(MIGRATION).readAllBytes(), StandardCharsets.UTF_8);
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

    private long zahl(String sql) throws Exception {
        return Long.parseLong(wert(sql));
    }

    private String wert(String sql) throws Exception {
        List<String> z = zeilen(sql);
        return z.isEmpty() ? null : z.get(0);
    }

    private List<String> zeilen(String sql) throws Exception {
        List<String> out = new ArrayList<>();
        try (Connection c = POSTGRES.createConnection("");
                Statement s = c.createStatement();
                ResultSet rs = s.executeQuery(sql)) {
            while (rs.next()) {
                out.add(rs.getString(1));
            }
        }
        return out;
    }

    private void exec(String sql) throws Exception {
        try (Connection c = POSTGRES.createConnection("");
                Statement s = c.createStatement()) {
            s.execute(sql);
        }
    }
}
