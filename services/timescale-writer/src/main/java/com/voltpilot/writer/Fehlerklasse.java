package com.voltpilot.writer;

import java.io.EOFException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.sql.SQLException;
import java.sql.SQLNonTransientConnectionException;
import java.sql.SQLRecoverableException;
import java.sql.SQLTransientException;
import java.util.Set;
import org.apache.kafka.common.KafkaException;
import org.springframework.dao.RecoverableDataAccessException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.transaction.CannotCreateTransactionException;

/**
 * Die EINE Einteilung der Fehler des Writers: hilft Warten, oder liegt es am Datensatz?
 *
 * <p>Daran hängt, ob ein Messwert verloren gehen kann. {@link #VORUEBERGEHEND} und {@link
 * #UMGEBUNG} liegen nie am Datensatz: {@link WriterFehlerbehandlung} wiederholt ihn unbegrenzt,
 * der Offset bleibt stehen. {@link #DATENSATZ} und {@link #UNBEKANNT} dürfen eine Partition nicht
 * für immer anhalten: der Datensatz wird nach wenigen Versuchen beiseitegelegt.
 *
 * <p>Entschieden wird am SQLSTATE der Datenbank, nicht am Text oder an Springs Übersetzung. Nur wo
 * es keinen gibt (Netz, Verbindungsvorrat, Kafka), entscheidet die Art der Ausnahme.
 */
enum Fehlerklasse {

    /** Verbindung weg, Platte voll, Datenbank startet, Zeitüberschreitung, Serialisierungsabbruch. */
    VORUEBERGEHEND,

    /**
     * Tabelle, Spalte, Recht oder Anmeldung fehlt - etwa ein Writer, der vor der Migration der api
     * startet. Trifft jeden Datensatz gleich; ihn beiseitezulegen hieße, den ganzen Strom abzulegen.
     */
    UMGEBUNG,

    /** Die Datenbank lehnt GENAU DIESE Werte ab (Wertebereich, Constraint, RLS, RAISE) oder der Code kann sie nicht. */
    DATENSATZ,

    /** Ein SQL-Fehler, der keins von beidem beweist. Wird länger versucht und dann beiseitegelegt. */
    UNBEKANNT;

    /** 08 Verbindung, 40 Abbruch (Serialisierung, Deadlock), 53 Platte/Speicher/Verbindungen, 55 Sperre, 57 Betrieb, 58 E/A. */
    private static final Set<String> WARTEN = Set.of("08", "40", "53", "55", "57", "58");
    /** 28 Anmeldung, 3D Datenbank, 3F Schema - und die drei „gibt es nicht“ der Klasse 42. */
    private static final Set<String> UMGEBUNG_KLASSE = Set.of("28", "3D", "3F");
    private static final Set<String> UMGEBUNG_STATE = Set.of("42P01", "42703", "42883");
    /** 22 Wert, 23 Constraint, 44 WITH CHECK OPTION, P0 RAISE aus einem Trigger. */
    private static final Set<String> AM_DATENSATZ = Set.of("22", "23", "44", "P0");
    private static final String NUR_LESEN = "25006";
    /** Dieselbe Nummer für „Recht fehlt“ (trifft alle) und „RLS weist diese Zeile ab“ (trifft eine). */
    private static final String KEIN_RECHT = "42501";

    static Fehlerklasse von(Throwable fehler) {
        SQLException sql = null;
        boolean verbindung = false;
        for (Throwable t = fehler; t != null; t = t.getCause()) {
            if (t instanceof CannotCreateTransactionException || t instanceof CannotGetJdbcConnectionException) {
                verbindung = true;
            }
            if (t instanceof SQLException s && s.getSQLState() != null) {
                sql = s;
                break;
            }
            if (ohneStateVoruebergehend(t)) {
                return VORUEBERGEHEND;
            }
            if (t instanceof SQLException s) {
                sql = s;
            }
        }
        Fehlerklasse klasse = sql == null ? DATENSATZ : nachState(sql);
        // Ohne Verbindung hat die Datenbank den Datensatz nie gesehen - er kann nicht schuld sein.
        return verbindung && klasse != UMGEBUNG ? VORUEBERGEHEND : klasse;
    }

    /** Für die Nebenwege in einem eigenen Savepoint: nur dieser Fehler reißt den ganzen Datensatz mit. */
    static boolean voruebergehend(Throwable fehler) {
        return von(fehler) == VORUEBERGEHEND;
    }

    /** {@code true}: unbegrenzt wiederholen, nie überspringen. */
    boolean wartet() {
        return this == VORUEBERGEHEND || this == UMGEBUNG;
    }

    /** Der Wert des Metrik-Labels {@code klasse}. */
    String code() {
        return name().toLowerCase(java.util.Locale.ROOT);
    }

    private static boolean ohneStateVoruebergehend(Throwable t) {
        return t instanceof SQLTransientException || t instanceof SQLRecoverableException
                || t instanceof SQLNonTransientConnectionException
                || t instanceof SocketException || t instanceof SocketTimeoutException
                || t instanceof UnknownHostException || t instanceof EOFException
                // Redpanda weg, während der Offset bestätigt wird: der Wert ist geschrieben, die
                // Bestätigung fehlt. Überspringen wäre hier falsch, wiederholen ist folgenlos.
                || t instanceof KafkaException
                || t instanceof TransientDataAccessException && t.getCause() == null
                || t instanceof RecoverableDataAccessException && t.getCause() == null;
    }

    private static Fehlerklasse nachState(SQLException sql) {
        String state = sql.getSQLState();
        if (state == null || state.length() < 2) {
            return UNBEKANNT;
        }
        String klasse = state.substring(0, 2);
        if (WARTEN.contains(klasse) || NUR_LESEN.equals(state)) {
            return VORUEBERGEHEND;
        }
        if (KEIN_RECHT.equals(state)) {
            String text = sql.getMessage() == null ? "" : sql.getMessage();
            return text.contains("row-level security") ? DATENSATZ : UMGEBUNG;
        }
        if (UMGEBUNG_KLASSE.contains(klasse) || UMGEBUNG_STATE.contains(state)) {
            return UMGEBUNG;
        }
        return AM_DATENSATZ.contains(klasse) ? DATENSATZ : UNBEKANNT;
    }
}
