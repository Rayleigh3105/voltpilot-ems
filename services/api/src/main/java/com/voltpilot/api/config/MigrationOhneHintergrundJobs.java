package com.voltpilot.api.config;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.flywaydb.core.api.callback.Callback;
import org.flywaydb.core.api.callback.Context;
import org.flywaydb.core.api.callback.Event;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Solange Flyway Migrationen ausführt, laufen in dieser Datenbank keine TimescaleDB-Hintergrund-Jobs.
 *
 * <p>Einen Job, den eine Migration mit {@code add_job} anlegt, startet TimescaleDB sofort im
 * Hintergrund, und er kann sich mit einer späteren Migration verklemmen. Auf einer frischen Datenbank
 * brach {@code V20260850000000} so mit „deadlock detected“ ab: {@code device_measurement_rollup_job}
 * aus {@code V20260848000000} hielt {@code device_measurement_rollup_5m}, deren Index die Migration
 * neu anlegt, und wartete auf {@code device_measurement_sample}, die die Migration schon hielt.
 * Angewandte Migrationen bleiben unverändert, darum hält dieser Callback den Scheduler an.
 *
 * <p>Angehalten wird erst vor der ersten Migration, die wirklich läuft: ein Start ohne ausstehende
 * Migration lässt laufende Jobs in Ruhe. Fehlt TimescaleDB vor der ersten Migration noch, prüft er
 * es vor jeder weiteren. {@code stop_background_workers()} beendet auch einen gerade laufenden Job
 * und kehrt erst danach zurück; TimescaleDB startet einen so beendeten Job frühestens fünf Minuten
 * später wieder.
 *
 * <p>Nach jedem Migrationslauf, auch einem gescheiterten, startet er den Scheduler, auch wenn er ihn
 * in diesem Lauf nicht angehalten hat: endete der Prozess zwischen Anhalten und Starten, holt der
 * nächste Start der API das nach. Läuft der Scheduler schon, ändert der Aufruf nichts.
 *
 * <p>Beide Funktionen verlangen einen Superuser; die API migriert als einer. Ohne TimescaleDB oder
 * ohne dieses Recht migriert Flyway wie zuvor, mit einer Warnung.
 */
public class MigrationOhneHintergrundJobs implements Callback {

    private static final Logger log = LoggerFactory.getLogger(MigrationOhneHintergrundJobs.class);

    private static final String ANHALTEN = "_timescaledb_functions.stop_background_workers()";
    private static final String STARTEN = "_timescaledb_functions.start_background_workers()";

    private enum Ergebnis { ERLEDIGT, OHNE_TIMESCALE, ABGELEHNT }

    private enum Zustand { OFFEN, ANGEHALTEN, NICHT_ANGEHALTEN }

    /** Je Migrationslauf; Flyway ruft die Callbacks einer Konfiguration nacheinander auf, nie gleichzeitig. */
    private Zustand zustand = Zustand.OFFEN;

    @Override
    public boolean supports(Event event, Context context) {
        return event == Event.BEFORE_EACH_MIGRATE || event == Event.AFTER_MIGRATE
                || event == Event.AFTER_MIGRATE_ERROR;
    }

    @Override
    public boolean canHandleInTransaction(Event event, Context context) {
        return true;
    }

    @Override
    public void handle(Event event, Context context) {
        if (event == Event.BEFORE_EACH_MIGRATE) {
            if (zustand == Zustand.OFFEN) {
                halteAn(context);
            }
            return;
        }
        Ergebnis start = rufe(context, STARTEN);
        if (zustand == Zustand.ANGEHALTEN) {
            if (start == Ergebnis.ERLEDIGT) {
                log.info("TimescaleDB-Hintergrund-Jobs laufen nach der Migration wieder.");
            } else {
                log.error("TimescaleDB-Hintergrund-Jobs ließen sich nach der Migration nicht wieder starten. "
                        + "Bis zum nächsten Start der API oder der Datenbank läuft kein Job. Von Hand: SELECT {};",
                        STARTEN);
            }
        } else if (start == Ergebnis.ABGELEHNT) {
            log.warn("TimescaleDB-Hintergrund-Jobs: {} nach der Migration scheiterte. Hielt ein früherer, "
                    + "abgebrochener Start sie an, laufen sie bis zum Neustart der Datenbank nicht.", STARTEN);
        }
        zustand = Zustand.OFFEN;
    }

    @Override
    public String getCallbackName() {
        return getClass().getSimpleName();
    }

    private void halteAn(Context context) {
        switch (rufe(context, ANHALTEN)) {
            case ERLEDIGT -> {
                zustand = Zustand.ANGEHALTEN;
                log.info("TimescaleDB-Hintergrund-Jobs ruhen, solange Flyway migriert.");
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

    /**
     * Auf einer eigenen Verbindung mit Autocommit, nicht in der Transaktion der Migration: das Anhalten
     * wartet auf das Ende laufender Jobs, und die Transaktion soll dabei noch keine Sperre halten.
     */
    private static Ergebnis rufe(Context context, String funktion) {
        try (Connection verbindung = context.getConfiguration().getDataSource().getConnection();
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
}
