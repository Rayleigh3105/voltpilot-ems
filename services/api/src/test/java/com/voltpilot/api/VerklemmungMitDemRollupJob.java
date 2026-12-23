package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Die Reihenfolge, in der sich {@code V20260850000000} auf einer leeren Datenbank mit
 * {@code device_measurement_rollup_job} aus {@code V20260848000000} verklemmte („deadlock detected“, 40P01),
 * erzwungen: die Migration hält {@code device_measurement_sample}, der fällige Rollup-Job hält
 * {@code device_measurement_rollup_5m} und wartet auf sie, und erst dann verlangt die Migration den Rollup. Läuft
 * der TimescaleDB-Scheduler der Datenbank dabei, bricht PostgreSQL hier die Migration ab.
 */
final class VerklemmungMitDemRollupJob {

    /** Sitzungssperre, an der die eingeschobene Migration vor {@code V20260850000000} wartet. */
    private static final int RIEGEL = 250_850;
    private static final String OHNE_SCHEDULER = "NOT EXISTS (SELECT 1 FROM pg_stat_activity"
            + " WHERE datname = current_database() AND backend_type = 'TimescaleDB Background Worker Scheduler')";

    private VerklemmungMitDemRollupJob() {
    }

    /**
     * Legt in {@code orte} eine Migration an, die zwischen {@code V20260849000000} und {@code V20260850000000} auf
     * den Riegel wartet, und führt {@code migration} in dieser Reihenfolge aus. {@code migration} migriert
     * {@code classpath:db/migration} und {@code orte} auf {@code db} mindestens bis {@code V20260850000000} und
     * gibt ihren Fehler zurück, {@code null} ohne Fehler; das gibt auch diese Methode zurück.
     */
    static Throwable erzwinge(TestDatenbank db, Path orte, Callable<Throwable> migration) throws Exception {
        Files.writeString(orte.resolve("V20260849900000__warte_auf_den_test.sql"),
                "SELECT pg_advisory_xact_lock(" + RIEGEL + ");");
        ExecutorService ausfuehrung = Executors.newSingleThreadExecutor();
        try (Connection blick = db.createConnection(""); Connection riegel = db.createConnection("");
                Connection halter = db.createConnection("")) {
            fuehreAus(riegel, "SELECT pg_advisory_lock(" + RIEGEL + ")");
            Future<Throwable> lauf = ausfuehrung.submit(migration);
            try {
                warte(blick, "EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted"
                        + " AND objid = " + RIEGEL + ")");
                String job = wert(blick, "SELECT job_id FROM timescaledb_information.jobs"
                        + " WHERE proc_name = 'device_measurement_rollup_job'");
                // Mit laufendem Scheduler startet add_job den ersten Lauf sofort; der nächste ist fünf Minuten
                // später fällig.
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
            return lauf.get(5, TimeUnit.MINUTES);
        } finally {
            ausfuehrung.shutdownNow();
        }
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
