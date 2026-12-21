package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.config.FlywayConfig;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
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
 * Die Migrationen der API verklemmen sich auf einer leeren TimescaleDB nicht mit einem Job, den eine
 * frühere Migration anlegt; angewandte Migrationen bleiben, wie sie sind. Befund: ein Start auf einer
 * leeren Datenbank brach bei {@code V20260850000000} mit „deadlock detected“ ab;
 * {@code device_measurement_rollup_job} aus {@code V20260848000000} hielt
 * {@code device_measurement_rollup_5m} und wartete auf {@code device_measurement_sample}, die Migration
 * umgekehrt. Die API startet hier so, wie sie in Produktion migriert: {@code application.yml} ohne
 * Profil, ihre Flyway-Konfiguration und ihr Startwächter.
 */
@Testcontainers
class ErsteMigrationOhneHintergrundJobsTest {

    private static final String PASSWORT = "voltpilot_jobpause_test_pw";
    /** Sitzungssperre, an der die eingeschobene Migration vor {@code V20260850000000} wartet. */
    private static final int RIEGEL = 250_850;
    private static final String OHNE_SCHEDULER = "NOT EXISTS (SELECT 1 FROM pg_stat_activity"
            + " WHERE datname = current_database() AND backend_type = 'TimescaleDB Background Worker Scheduler')";

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    /**
     * Die Reihenfolge des Befunds, erzwungen: die Migration hält {@code device_measurement_sample}, der
     * fällige Rollup-Job hält {@code device_measurement_rollup_5m} und wartet auf sie, und erst dann
     * verlangt die Migration den Rollup. Ohne Pause der Jobs bricht PostgreSQL hier die Migration ab.
     */
    @Test
    void dieErsteMigrationVerklemmtSichNichtMitDemRollupJob(@TempDir Path orte) throws Exception {
        Files.writeString(orte.resolve("V20260849900000__warte_auf_den_test.sql"),
                "SELECT pg_advisory_xact_lock(" + RIEGEL + ");");
        ExecutorService api = Executors.newSingleThreadExecutor();
        try (Connection blick = POSTGRES.createConnection(""); Connection riegel = POSTGRES.createConnection("");
                Connection halter = POSTGRES.createConnection("")) {
            fuehreAus(riegel, "SELECT pg_advisory_lock(" + RIEGEL + ")");
            Future<Throwable> start = api.submit(() -> startfehler(api(orte)));
            try {
                warte(blick, "EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted"
                        + " AND objid = " + RIEGEL + ")");
                String job = wert(blick, "SELECT job_id FROM timescaledb_information.jobs"
                        + " WHERE proc_name = 'device_measurement_rollup_job'");
                // Ohne Pause startet add_job den ersten Lauf sofort; der nächste ist fünf Minuten später fällig.
                warte(blick, "EXISTS (SELECT 1 FROM timescaledb_information.job_stats WHERE job_id = " + job
                        + " AND last_run_status IS NOT NULL AND job_status = 'Scheduled') OR " + OHNE_SCHEDULER);

                halter.setAutoCommit(false);
                fuehreAus(halter, "LOCK TABLE device_measurement_event IN ACCESS SHARE MODE");
                fuehreAus(riegel, "SELECT pg_advisory_unlock(" + RIEGEL + ")");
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
                            + " OR " + OHNE_SCHEDULER);
                } finally {
                    halter.commit();
                }
            } finally {
                fuehreAus(riegel, "SELECT pg_advisory_unlock_all()");
            }

            assertThat(start.get(5, TimeUnit.MINUTES)).as("Start der API").isNull();
            assertThat(flyway(orte).load().info().pending()).as("ausstehende Migrationen").isEmpty();
        } finally {
            api.shutdownNow();
        }
    }

    /**
     * Ohne Pause lief der erste Lauf eines Jobs gleich bei {@code add_job}, mitten in der Migration. Mit Pause
     * holt der Start ihn nach, bevor er weitergeht; sonst schrieben alle Jobs auf einmal in den ersten
     * Sekunden danach, in Tests mitten in einen Test, der Zeilen zählt (ein Löschtest fand so
     * Rollup-Zeilen, die es bei seiner ersten Zählung noch nicht gab).
     */
    @Test
    void nachDemStartHatJederJobAusDenMigrationenSeinenErstenLaufHinterSich() throws Exception {
        String vorher;
        try (Connection c = POSTGRES.createConnection("")) {
            vorher = wert(c, "SELECT max(job_id) FROM timescaledb_information.jobs");
        }

        assertThat(startfehler(api(null))).as("Start der API").isNull();

        try (Connection c = POSTGRES.createConnection("")) {
            String ausDenMigrationen = " FROM timescaledb_information.jobs j"
                    + " JOIN timescaledb_information.job_stats s USING (job_id) WHERE j.job_id > " + vorher;
            assertThat(werte(c, "SELECT j.proc_name" + ausDenMigrationen + " AND j.scheduled"
                    + " AND ((s.total_runs = 0 AND j.next_start <= now()) OR s.job_status = 'Running')"))
                    .as("fällige Jobs aus den Migrationen ohne beendeten ersten Lauf").isEmpty();
            assertThat(wert(c, "SELECT s.total_runs" + ausDenMigrationen
                    + " AND j.proc_name = 'device_measurement_rollup_job'")).as("Läufe des Rollup-Jobs").isEqualTo("1");
        }
    }

    /**
     * Eine Datenbank im Betrieb hat diese Migrationen längst; ihr Rollup-Job läuft dort Minuten je Lauf.
     * Ein Start, der eine neue Migration bringt, beendet keinen laufenden Job.
     */
    @Test
    void einStartMitNeuerMigrationLaesstEinenLaufendenJobWeiterlaufen(@TempDir Path orte) throws Exception {
        POSTGRES.migriere(flyway());
        Files.writeString(orte.resolve("V29990101000000__spaet.sql"), "CREATE TABLE spaet_angelegt (id int);");
        try (Connection c = POSTGRES.createConnection("")) {
            String pid = starteJob(c, "PERFORM pg_sleep(600);");

            assertThat(startfehler(api(orte))).as("Start der API").isNull();

            assertThat(wert(c, "SELECT to_regclass('spaet_angelegt') IS NOT NULL")).as("neue Migration").isEqualTo("t");
            assertThat(wert(c, "SELECT count(*) FROM pg_stat_activity WHERE pid = " + pid))
                    .as("der Job läuft noch").isEqualTo("1");
        }
    }

    /** Scheitert die erste Migration, laufen die Jobs trotzdem wieder. */
    @Test
    void nachEinerGescheitertenErstenMigrationLaufenDieJobsWieder(@TempDir Path orte) throws Exception {
        Files.writeString(orte.resolve("V0_5__scheitert.sql"), "SELECT 1 / 0;");

        assertThat(startfehler(api(orte))).as("Start der API").hasStackTraceContaining("division by zero");

        try (Connection c = POSTGRES.createConnection("")) {
            starteJob(c, "");
        }
    }

    /**
     * Endete der Prozess mitten im ersten Lauf, ruhen die Jobs, und die Datenbank hat schon eine Historie;
     * der nächste Start der API startet sie wieder.
     */
    @Test
    void einStartNachAbgebrochenemErstenLaufStartetDieJobsWieder() throws Exception {
        POSTGRES.migriere(flyway());
        POSTGRES.haltHintergrundJobsAn();

        assertThat(startfehler(api(null))).as("Start der API").isNull();

        try (Connection c = POSTGRES.createConnection("")) {
            starteJob(c, "");
        }
    }

    /**
     * Legt einen Job an, wartet, bis der Scheduler ihn gestartet hat, und gibt die Prozessnummer seines
     * Hintergrundprozesses; danach läuft er weiter mit {@code rest}.
     */
    private static String starteJob(Connection c, String rest) throws SQLException {
        fuehreAus(c, "CREATE TABLE job_spur (pid int)");
        fuehreAus(c, "CREATE PROCEDURE test_job(job_id int, config jsonb) LANGUAGE plpgsql AS $$ BEGIN"
                + " INSERT INTO job_spur VALUES (pg_backend_pid()); COMMIT; " + rest + " END $$");
        fuehreAus(c, "SELECT add_job('test_job', INTERVAL '1 hour')");
        warte(c, "EXISTS (SELECT 1 FROM job_spur)");
        return wert(c, "SELECT pid FROM job_spur");
    }

    /** Die API mit ihrer eigenen Konfiguration, wie sie die Umgebung einer Produktion setzt. */
    private ApplicationContextRunner api(Path weitereMigrationen) {
        ApplicationContextRunner runner = new ApplicationContextRunner()
                .withInitializer(new ConfigDataApplicationContextInitializer())
                .withConfiguration(AutoConfigurations.of(FlywayAutoConfiguration.class))
                .withUserConfiguration(FlywayConfig.class)
                .withPropertyValues(
                        "POSTGRES_JDBC_URL=" + POSTGRES.getJdbcUrl(),
                        "POSTGRES_USER=" + POSTGRES.getUsername(),
                        "POSTGRES_PASSWORD=" + POSTGRES.getPassword(),
                        "APP_DB_PASSWORD=" + PASSWORT,
                        "ADMIN_DB_PASSWORD=" + PASSWORT);
        return weitereMigrationen == null ? runner : runner.withPropertyValues(
                "spring.flyway.locations=classpath:db/migration,filesystem:" + weitereMigrationen.toAbsolutePath());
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

    private FluentConfiguration flyway(Path weitereMigrationen) {
        return flyway().locations("classpath:db/migration", "filesystem:" + weitereMigrationen.toAbsolutePath());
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

    private static List<String> werte(Connection c, String abfrage) throws SQLException {
        List<String> werte = new ArrayList<>();
        try (Statement s = c.createStatement(); ResultSet r = s.executeQuery(abfrage)) {
            while (r.next()) {
                werte.add(r.getString(1));
            }
        }
        return werte;
    }

    private static String wert(Connection c, String abfrage) throws SQLException {
        try (Statement s = c.createStatement(); ResultSet r = s.executeQuery(abfrage)) {
            assertThat(r.next()).as(abfrage).isTrue();
            return r.getString(1);
        }
    }
}
