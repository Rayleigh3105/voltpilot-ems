package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.config.FlywayConfig;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die Migrationen der API verklemmen sich auf einer frischen TimescaleDB nicht mit einem Job, den eine
 * frühere Migration anlegt. Befund: ein Start auf einer leeren Datenbank brach bei
 * {@code V20260850000000} mit „deadlock detected“ ab; {@code device_measurement_rollup_job} aus
 * {@code V20260848000000} hielt {@code device_measurement_rollup_5m} und wartete auf
 * {@code device_measurement_sample}, die Migration umgekehrt. Angewandte Migrationen bleiben, wie sie
 * sind. Die API startet hier so, wie sie in Produktion migriert: {@code application.yml} ohne Profil,
 * ihre Flyway-Konfiguration und ihr Startwächter.
 */
@Testcontainers
class MigrationOhneHintergrundJobsTest {

    /** Die letzte Migration vor der, an der die frische Datenbank stehen blieb. */
    private static final String VOR_DER_VERKLEMMUNG = "20260849000000";
    private static final String PASSWORT = "voltpilot_jobpause_test_pw";

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    /**
     * Die Reihenfolge des Befunds, erzwungen: die Migration hält {@code device_measurement_sample}, der
     * fällige Rollup-Job hält {@code device_measurement_rollup_5m} und wartet auf sie, und erst dann
     * verlangt die Migration den Rollup. Ohne Pause der Jobs bricht PostgreSQL hier die Migration ab.
     */
    @Test
    void eineFrischeDatenbankMigriertOhneVerklemmungMitDemRollupJob() throws Exception {
        POSTGRES.migriere(flyway().target(VOR_DER_VERKLEMMUNG));
        ExecutorService api = Executors.newSingleThreadExecutor();
        try (Connection blick = POSTGRES.createConnection(""); Connection halter = POSTGRES.createConnection("")) {
            String job = wert(blick, "SELECT job_id FROM timescaledb_information.jobs"
                    + " WHERE proc_name = 'device_measurement_rollup_job'");
            // Den ersten Lauf startet add_job sofort; der nächste ist fünf Minuten später fällig.
            warte(blick, "EXISTS (SELECT 1 FROM timescaledb_information.job_stats WHERE job_id = " + job
                    + " AND last_run_status IS NOT NULL AND job_status = 'Scheduled')");

            halter.setAutoCommit(false);
            fuehreAus(halter, "LOCK TABLE device_measurement_event IN ACCESS SHARE MODE");
            Future<Throwable> start = api.submit(() -> startfehler(api()));
            try {
                // V20260850000000 hält device_measurement_sample und wartet auf device_measurement_event.
                warte(blick, "EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted"
                        + " AND relation = 'device_measurement_event'::regclass)");
                fuehreAus(blick, "SELECT alter_job(" + job + ", next_start => now())");
                // Entweder startet der Job und wartet auf device_measurement_sample - länger als
                // deadlock_timeout, damit PostgreSQL ihn schon geprüft hat und die Prüfung der Migration
                // die Verklemmung findet -, oder in dieser Datenbank läuft kein Scheduler, der ihn startet.
                warte(blick, "EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid"
                        + " WHERE NOT l.granted AND l.relation = 'device_measurement_sample'::regclass"
                        + " AND a.backend_type <> 'client backend'"
                        + " AND l.waitstart < clock_timestamp() - 2 * current_setting('deadlock_timeout')::interval)"
                        + " OR NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()"
                        + " AND backend_type = 'TimescaleDB Background Worker Scheduler')");
            } finally {
                halter.commit();
            }

            assertThat(start.get(5, TimeUnit.MINUTES)).as("Start der API").isNull();
            assertThat(flyway().load().info().pending()).as("ausstehende Migrationen").isEmpty();
            // Nach der Migration startet der Scheduler den fälligen Job wieder.
            String laeufe = wert(blick, "SELECT total_runs FROM timescaledb_information.job_stats WHERE job_id = " + job);
            warte(blick, "(SELECT total_runs FROM timescaledb_information.job_stats WHERE job_id = " + job + ") > "
                    + laeufe);
        } finally {
            api.shutdownNow();
        }
    }

    /** Produktion hat alle Migrationen; ihr Neustart beendet keinen laufenden Job. */
    @Test
    void einStartOhneAusstehendeMigrationLaesstEinenLaufendenJobWeiterlaufen() throws Exception {
        POSTGRES.migriere(flyway());
        try (Connection c = POSTGRES.createConnection("")) {
            String pid = starteLangenJob(c);

            assertThat(startfehler(api())).as("Start der API").isNull();

            assertThat(wert(c, "SELECT count(*) FROM pg_stat_activity WHERE pid = " + pid))
                    .as("der Job läuft noch").isEqualTo("1");
        }
    }

    /** Scheitert eine Migration, laufen die Jobs trotzdem wieder, bis der nächste Start migriert. */
    @Test
    void nachEinerGescheitertenMigrationLaufenDieJobsWieder(@TempDir Path orte) throws Exception {
        POSTGRES.migriere(flyway());
        Files.writeString(orte.resolve("V29990101000000__scheitert.sql"), "SELECT 1 / 0;");
        try (Connection c = POSTGRES.createConnection("")) {
            String pid = starteLangenJob(c);

            assertThat(startfehler(api().withPropertyValues(
                    "spring.flyway.locations=classpath:db/migration,filesystem:" + orte.toAbsolutePath())))
                    .as("Start der API").hasStackTraceContaining("division by zero");

            assertThat(wert(c, "SELECT count(*) FROM pg_stat_activity WHERE pid = " + pid))
                    .as("die Pause beendete den laufenden Job").isEqualTo("0");
            fuehreAus(c, "SELECT add_job('langer_job', INTERVAL '1 hour')");
            warte(c, "(SELECT count(*) FROM job_spur) = 2");
        }
    }

    /** Ein Job, der bis zum Ende des Tests läuft; gibt die Prozessnummer seines Hintergrundprozesses. */
    private static String starteLangenJob(Connection c) throws SQLException {
        fuehreAus(c, "CREATE TABLE job_spur (pid int)");
        fuehreAus(c, "CREATE PROCEDURE langer_job(job_id int, config jsonb) LANGUAGE plpgsql AS $$ BEGIN"
                + " INSERT INTO job_spur VALUES (pg_backend_pid()); COMMIT; PERFORM pg_sleep(600); END $$");
        fuehreAus(c, "SELECT add_job('langer_job', INTERVAL '1 hour')");
        warte(c, "EXISTS (SELECT 1 FROM job_spur)");
        return wert(c, "SELECT pid FROM job_spur");
    }

    /** Die API mit ihrer eigenen Konfiguration, wie sie die Umgebung einer Produktion setzt. */
    private ApplicationContextRunner api() {
        return new ApplicationContextRunner()
                .withInitializer(new ConfigDataApplicationContextInitializer())
                .withConfiguration(AutoConfigurations.of(FlywayAutoConfiguration.class))
                .withUserConfiguration(FlywayConfig.class)
                .withPropertyValues(
                        "POSTGRES_JDBC_URL=" + POSTGRES.getJdbcUrl(),
                        "POSTGRES_USER=" + POSTGRES.getUsername(),
                        "POSTGRES_PASSWORD=" + POSTGRES.getPassword(),
                        "APP_DB_PASSWORD=" + PASSWORT,
                        "ADMIN_DB_PASSWORD=" + PASSWORT);
    }

    private FluentConfiguration flyway() {
        return Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", "voltpilot_app", "appDbPassword", PASSWORT,
                        "adminDbUser", "voltpilot_admin", "adminDbPassword", PASSWORT));
    }

    private static Throwable startfehler(ApplicationContextRunner runner) {
        AtomicReference<Throwable> fehler = new AtomicReference<>();
        runner.run(context -> fehler.set(context.getStartupFailure()));
        return fehler.get();
    }

    /** Wartet höchstens eine Minute, bis die Bedingung gilt. */
    private static void warte(Connection c, String bedingung) throws SQLException {
        try (Statement s = c.createStatement()) {
            s.execute("SET statement_timeout = '60s'");
            // pg_stat_activity bleibt innerhalb einer Transaktion sonst auf ihrem ersten Stand.
            s.execute("DO $$ BEGIN WHILE NOT (" + bedingung + ") LOOP PERFORM pg_sleep(0.1);"
                    + " PERFORM pg_stat_clear_snapshot(); END LOOP; END $$");
            s.execute("RESET statement_timeout");
        }
    }

    private static void fuehreAus(Connection c, String sql) throws SQLException {
        try (Statement s = c.createStatement()) {
            s.execute(sql);
        }
    }

    private static String wert(Connection c, String abfrage) throws SQLException {
        try (Statement s = c.createStatement(); ResultSet r = s.executeQuery(abfrage)) {
            assertThat(r.next()).as(abfrage).isTrue();
            return r.getString(1);
        }
    }
}
