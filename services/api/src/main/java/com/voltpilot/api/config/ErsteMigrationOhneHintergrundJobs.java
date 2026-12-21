package com.voltpilot.api.config;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import org.flywaydb.core.api.callback.Callback;
import org.flywaydb.core.api.callback.Context;
import org.flywaydb.core.api.callback.Event;
import org.flywaydb.core.api.configuration.Configuration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Migriert Flyway eine Datenbank zum ersten Mal, laufen dabei keine TimescaleDB-Hintergrund-Jobs.
 *
 * <p>Einen Job, den eine Migration mit {@code add_job} anlegt, startet TimescaleDB sofort im
 * Hintergrund, und er kann sich mit einer späteren Migration desselben Laufs verklemmen. Auf einer
 * leeren Datenbank brach {@code V20260850000000} so mit „deadlock detected“ ab:
 * {@code device_measurement_rollup_job} aus {@code V20260848000000} hielt
 * {@code device_measurement_rollup_5m}, deren Index die Migration neu anlegt, und wartete auf
 * {@code device_measurement_sample}, die die Migration schon hielt. Angewandte Migrationen bleiben
 * unverändert, darum hält dieser Callback den Scheduler der Datenbank an.
 *
 * <p>Nur auf einer Datenbank, in deren Historie noch keine Migration steht. Eine Datenbank im Betrieb hat
 * diese Migrationen längst hinter sich, und dort beendete das Anhalten einen laufenden Job: der
 * Rollup-Job läuft in Produktion Minuten je Lauf, und einen so beendeten Job startet TimescaleDB erst
 * fünf Minuten später wieder. Angehalten wird vor der ersten Migration, die wirklich läuft; fehlt
 * TimescaleDB dann noch, vor der nächsten.
 *
 * <p>Nach jedem Migrationslauf, auch einem gescheiterten und einem ohne Pause, startet er den Scheduler:
 * endete der Prozess mitten im ersten Lauf, findet der nächste Start schon eine Historie und hält nicht
 * mehr an, holt aber das Starten nach. Läuft der Scheduler schon, ändert der Aufruf nichts.
 *
 * <p>Nach einer gelungenen ersten Migration wartet er, bis jeder fällige Job, den die Migrationen angelegt
 * haben, einmal gelaufen ist, höchstens {@link #ERSTE_LAEUFE_HOECHSTENS}. Ohne Pause lief dieser erste Lauf
 * gleich bei {@code add_job}, also noch während der Migration; so beginnt der Betrieb wie zuvor danach.
 * Sonst fielen alle ersten Läufe auf einmal in die ersten Sekunden nach dem Start, in Tests mitten in die
 * ersten Tests: einer zählte dabei Rollup-Zeilen, die ein Job zwischen zwei Zählungen schrieb.
 *
 * <p>Beide Funktionen verlangen einen Superuser; die API migriert als einer. Ohne TimescaleDB oder ohne
 * dieses Recht migriert Flyway wie zuvor, mit einer Warnung.
 */
public class ErsteMigrationOhneHintergrundJobs implements Callback {

    private static final Logger log = LoggerFactory.getLogger(ErsteMigrationOhneHintergrundJobs.class);

    private static final String ANHALTEN = "_timescaledb_functions.stop_background_workers()";
    private static final String STARTEN = "_timescaledb_functions.start_background_workers()";

    static final Duration ERSTE_LAEUFE_HOECHSTENS = Duration.ofMinutes(2);
    private static final long ABFRAGE_ABSTAND_MS = 100;

    /** Jobs, die die Migrationen angelegt haben, deren erster Lauf fällig ist und noch aussteht oder läuft. */
    private static final String OFFENE_ERSTE_LAEUFE = "SELECT j.job_id, j.proc_name"
            + " FROM timescaledb_information.jobs j JOIN timescaledb_information.job_stats s USING (job_id)"
            + " WHERE j.job_id > ? AND j.scheduled"
            + " AND ((s.total_runs = 0 AND j.next_start <= ?) OR s.job_status = 'Running')"
            + " ORDER BY j.job_id";

    private enum Ergebnis { ERLEDIGT, OHNE_TIMESCALE, ABGELEHNT }

    private enum Zustand { NICHT_NOETIG, OFFEN, ANGEHALTEN, NICHT_ANGEHALTEN }

    /** Je Migrationslauf; Flyway ruft die Callbacks einer Konfiguration nacheinander auf, nie gleichzeitig. */
    private Zustand zustand = Zustand.NICHT_NOETIG;

    /**
     * Höchste Job-Nummer beim Anhalten: TimescaleDB vergibt sie aufsteigend, darüber liegen die Jobs der
     * Migrationen. Die eigenen Jobs der Erweiterung darunter (etwa der Telemetrie-Bericht, der ins Netz
     * geht) zählen beim Warten nicht. {@code null}, wenn sie nicht lesbar war: dann wird nicht gewartet.
     */
    private Long letzterJobVorDerPause;

    @Override
    public boolean supports(Event event, Context context) {
        return event == Event.BEFORE_MIGRATE || event == Event.BEFORE_EACH_MIGRATE
                || event == Event.AFTER_MIGRATE || event == Event.AFTER_MIGRATE_ERROR;
    }

    @Override
    public boolean canHandleInTransaction(Event event, Context context) {
        return true;
    }

    @Override
    public void handle(Event event, Context context) {
        switch (event) {
            case BEFORE_MIGRATE -> zustand = ohneMigration(context.getConfiguration())
                    ? Zustand.OFFEN : Zustand.NICHT_NOETIG;
            case BEFORE_EACH_MIGRATE -> {
                if (zustand == Zustand.OFFEN) {
                    halteAn(context.getConfiguration());
                }
            }
            default -> starte(context.getConfiguration(), event == Event.AFTER_MIGRATE);
        }
    }

    @Override
    public String getCallbackName() {
        return getClass().getSimpleName();
    }

    private void halteAn(Configuration konfiguration) {
        switch (rufe(konfiguration, ANHALTEN)) {
            case ERLEDIGT -> {
                zustand = Zustand.ANGEHALTEN;
                letzterJobVorDerPause = letzterJob(konfiguration);
                log.info("Erste Migration dieser Datenbank: TimescaleDB-Hintergrund-Jobs ruhen, bis Flyway fertig ist.");
            }
            case ABGELEHNT -> {
                // Kein zweiter Versuch je Migration: ein fehlendes Recht oder ein Launcher ohne Antwort
                // kostete sonst bei jeder der folgenden Migrationen dieselbe Wartezeit.
                zustand = Zustand.NICHT_ANGEHALTEN;
                log.warn("TimescaleDB-Hintergrund-Jobs ließen sich nicht anhalten; Flyway migriert, während sie "
                        + "laufen. Ein Job kann sich dabei mit einer Migration verklemmen.");
            }
            // Erst eine Migration legt TimescaleDB an: vor der nächsten noch einmal prüfen.
            case OHNE_TIMESCALE -> { }
        }
    }

    private void starte(Configuration konfiguration, boolean migriert) {
        Ergebnis start = rufe(konfiguration, STARTEN);
        if (zustand == Zustand.ANGEHALTEN) {
            if (start == Ergebnis.ERLEDIGT) {
                log.info("TimescaleDB-Hintergrund-Jobs laufen nach der ersten Migration wieder.");
                if (migriert && letzterJobVorDerPause != null) {
                    warteAufErsteLaeufe(konfiguration, letzterJobVorDerPause);
                }
            } else {
                log.error("TimescaleDB-Hintergrund-Jobs ließen sich nach der ersten Migration nicht wieder starten. "
                        + "Bis zum nächsten Start der API oder der Datenbank läuft kein Job. Von Hand: SELECT {};",
                        STARTEN);
            }
        } else if (start == Ergebnis.ABGELEHNT) {
            log.warn("TimescaleDB-Hintergrund-Jobs: {} nach der Migration scheiterte. Hielt ein abgebrochener "
                    + "erster Lauf sie an, laufen sie bis zum Neustart der Datenbank nicht.", STARTEN);
        }
        zustand = Zustand.NICHT_NOETIG;
        letzterJobVorDerPause = null;
    }

    private static Long letzterJob(Configuration konfiguration) {
        try (Connection verbindung = konfiguration.getDataSource().getConnection();
                Statement anweisung = verbindung.createStatement();
                ResultSet ergebnis = anweisung.executeQuery(
                        "SELECT coalesce(max(job_id), 0) FROM timescaledb_information.jobs")) {
            ergebnis.next();
            return ergebnis.getLong(1);
        } catch (SQLException fehler) {
            log.warn("TimescaleDB-Jobs vor der ersten Migration nicht lesbar; nach ihr wird nicht auf die ersten "
                    + "Läufe gewartet: {}", fehler.getMessage());
            return null;
        }
    }

    /**
     * Fällig heißt: fällig, als der Scheduler wieder anlief. Ein Job, den eine Migration erst für später
     * angelegt hat, läuft auch ohne Pause erst dann.
     */
    private static void warteAufErsteLaeufe(Configuration konfiguration, long letzterJob) {
        long beginn = System.nanoTime();
        long frist = beginn + ERSTE_LAEUFE_HOECHSTENS.toNanos();
        try (Connection verbindung = konfiguration.getDataSource().getConnection()) {
            verbindung.setAutoCommit(true);
            OffsetDateTime neustart;
            try (Statement anweisung = verbindung.createStatement();
                    ResultSet ergebnis = anweisung.executeQuery("SELECT clock_timestamp()")) {
                ergebnis.next();
                neustart = ergebnis.getObject(1, OffsetDateTime.class);
            }
            try (PreparedStatement offen = verbindung.prepareStatement(OFFENE_ERSTE_LAEUFE)) {
                offen.setLong(1, letzterJob);
                offen.setObject(2, neustart);
                while (true) {
                    List<String> ausstehend = new ArrayList<>();
                    try (ResultSet ergebnis = offen.executeQuery()) {
                        while (ergebnis.next()) {
                            ausstehend.add(ergebnis.getString(2) + " [" + ergebnis.getLong(1) + "]");
                        }
                    }
                    if (ausstehend.isEmpty()) {
                        log.info("Die Jobs aus den Migrationen hatten nach {} ms ihren ersten Lauf.",
                                Duration.ofNanos(System.nanoTime() - beginn).toMillis());
                        return;
                    }
                    if (System.nanoTime() > frist) {
                        log.warn("Nach {} hatten {} Jobs aus den Migrationen ihren ersten Lauf noch nicht beendet;"
                                + " die API startet weiter, die Jobs laufen nebenher: {}",
                                ERSTE_LAEUFE_HOECHSTENS, ausstehend.size(), ausstehend);
                        return;
                    }
                    Thread.sleep(ABFRAGE_ABSTAND_MS);
                }
            }
        } catch (SQLException fehler) {
            log.warn("Erste Läufe der TimescaleDB-Jobs nicht lesbar; die API startet weiter: {}", fehler.getMessage());
        } catch (InterruptedException unterbrochen) {
            Thread.currentThread().interrupt();
        }
    }

    /**
     * Steht in der Historie noch keine erfolgreiche Migration? Ein Eintrag für die Grundlinie oder das
     * angelegte Schema zählt nicht; beide schreibt Flyway vor der ersten Migration. Ist die Historie nicht
     * lesbar, gilt die Datenbank als migriert: dann bleibt alles wie ohne diesen Callback.
     */
    private static boolean ohneMigration(Configuration konfiguration) {
        try (Connection verbindung = konfiguration.getDataSource().getConnection()) {
            verbindung.setReadOnly(true);
            String schema = konfiguration.getDefaultSchema();
            if (schema == null) {
                schema = konfiguration.getSchemas().length == 0 ? verbindung.getSchema() : konfiguration.getSchemas()[0];
            }
            String tabelle = bezeichner(schema) + "." + bezeichner(konfiguration.getTable());
            try (PreparedStatement da = verbindung.prepareStatement("SELECT to_regclass(?) IS NOT NULL")) {
                da.setString(1, tabelle);
                try (ResultSet ergebnis = da.executeQuery()) {
                    ergebnis.next();
                    if (!ergebnis.getBoolean(1)) {
                        return true;
                    }
                }
            }
            try (Statement anweisung = verbindung.createStatement();
                    ResultSet ergebnis = anweisung.executeQuery("SELECT NOT EXISTS (SELECT 1 FROM " + tabelle
                            + " WHERE success AND type NOT IN ('BASELINE', 'SCHEMA'))")) {
                ergebnis.next();
                return ergebnis.getBoolean(1);
            }
        } catch (SQLException fehler) {
            log.warn("Flyway-Historie für die Pause der TimescaleDB-Hintergrund-Jobs nicht lesbar: {}",
                    fehler.getMessage());
            return false;
        }
    }

    /**
     * Auf einer eigenen Verbindung mit Autocommit, nicht in der Transaktion der Migration: das Anhalten
     * wartet auf das Ende laufender Jobs, und die Transaktion soll dabei noch keine Sperre halten.
     */
    private static Ergebnis rufe(Configuration konfiguration, String funktion) {
        try (Connection verbindung = konfiguration.getDataSource().getConnection();
                Statement anweisung = verbindung.createStatement()) {
            verbindung.setAutoCommit(true);
            try (ResultSet da = anweisung.executeQuery("SELECT to_regprocedure('" + funktion + "') IS NOT NULL")) {
                da.next();
                if (!da.getBoolean(1)) {
                    return Ergebnis.OHNE_TIMESCALE;
                }
            }
            try (ResultSet ergebnis = anweisung.executeQuery("SELECT " + funktion)) {
                ergebnis.next();
                return ergebnis.getBoolean(1) ? Ergebnis.ERLEDIGT : Ergebnis.ABGELEHNT;
            }
        } catch (SQLException fehler) {
            log.warn("TimescaleDB-Hintergrund-Jobs: {} scheiterte: {}", funktion, fehler.getMessage());
            return Ergebnis.ABGELEHNT;
        }
    }

    private static String bezeichner(String name) {
        return "\"" + name.replace("\"", "\"\"") + "\"";
    }
}
