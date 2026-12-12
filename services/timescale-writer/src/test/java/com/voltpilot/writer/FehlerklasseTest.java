package com.voltpilot.writer;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.sql.SQLException;
import java.sql.SQLTransientConnectionException;
import org.apache.kafka.clients.consumer.CommitFailedException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.UncategorizedSQLException;
import org.springframework.kafka.listener.ListenerExecutionFailedException;
import org.springframework.transaction.CannotCreateTransactionException;

/** Die Einteilung, an der hängt, ob ein Messwert wartet oder beiseitegelegt wird. */
class FehlerklasseTest {

    @ParameterizedTest(name = "{0} {2}")
    @CsvSource({
        "08006, VORUEBERGEHEND, Verbindung abgebrochen",
        "08001, VORUEBERGEHEND, Verbindung kommt nicht zustande",
        "53100, VORUEBERGEHEND, Platte voll",
        "53200, VORUEBERGEHEND, Speicher voll",
        "53300, VORUEBERGEHEND, zu viele Verbindungen",
        "57P01, VORUEBERGEHEND, Datenbank wird beendet",
        "57P03, VORUEBERGEHEND, Datenbank startet noch",
        "57014, VORUEBERGEHEND, Anweisung abgebrochen",
        "58030, VORUEBERGEHEND, Ein-/Ausgabefehler",
        "40001, VORUEBERGEHEND, Serialisierungsabbruch",
        "40P01, VORUEBERGEHEND, Deadlock",
        "55P03, VORUEBERGEHEND, Sperre nicht bekommen",
        "25006, VORUEBERGEHEND, Datenbank nur lesend",
        "42P01, UMGEBUNG, Tabelle fehlt noch",
        "42703, UMGEBUNG, Spalte fehlt noch",
        "42501, UMGEBUNG, Recht fehlt",
        "28P01, UMGEBUNG, Kennwort falsch",
        "22003, DATENSATZ, Zahl zu gross",
        "23514, DATENSATZ, CHECK verletzt",
        "23503, DATENSATZ, Bezugszeile fehlt",
        "23505, DATENSATZ, doppelter Schluessel",
        "P0001, DATENSATZ, Trigger lehnt ab",
        "XX000, UNBEKANNT, interner Fehler",
        "0A000, UNBEKANNT, nicht unterstuetzt",
    })
    void derSqlstateEntscheidet(String state, Fehlerklasse klasse, String was) {
        SQLException sql = new SQLException(was, state);
        assertThat(Fehlerklasse.von(sql)).isEqualTo(klasse);
        // So kommt er wirklich an: von Spring übersetzt und vom Listener-Container verpackt.
        assertThat(Fehlerklasse.von(new ListenerExecutionFailedException("listener",
                new UncategorizedSQLException("insert", "INSERT ...", sql)))).isEqualTo(klasse);
    }

    @Test
    void eineAbweisungDurchRlsLiegtAmDatensatzEinFehlendesRechtNicht() {
        assertThat(Fehlerklasse.von(new SQLException(
                "ERROR: new row violates row-level security policy for table \"telemetry\"", "42501")))
                .isEqualTo(Fehlerklasse.DATENSATZ);
        assertThat(Fehlerklasse.von(new SQLException("ERROR: permission denied for table telemetry", "42501")))
                .isEqualTo(Fehlerklasse.UMGEBUNG);
    }

    @Test
    void ohneVerbindungKannDerDatensatzNichtSchuldSein() {
        // Hikari ohne SQLSTATE: der Vorrat gab in der Frist keine Verbindung heraus.
        assertThat(Fehlerklasse.von(new CannotCreateTransactionException("tx",
                new SQLTransientConnectionException("Connection is not available, request timed out"))))
                .isEqualTo(Fehlerklasse.VORUEBERGEHEND);
        assertThat(Fehlerklasse.von(new CannotCreateTransactionException("tx",
                new SQLException("HikariDataSource has been closed."))))
                .isEqualTo(Fehlerklasse.VORUEBERGEHEND);
        assertThat(Fehlerklasse.von(new CannotCreateTransactionException("tx",
                new SQLException("password authentication failed", "28P01"))))
                .isEqualTo(Fehlerklasse.UMGEBUNG);
    }

    @Test
    void netzUndZeitueberschreitungWarten() {
        assertThat(Fehlerklasse.von(new DataAccessResourceFailureException("x", new ConnectException())))
                .isEqualTo(Fehlerklasse.VORUEBERGEHEND);
        assertThat(Fehlerklasse.von(new SocketTimeoutException())).isEqualTo(Fehlerklasse.VORUEBERGEHEND);
        assertThat(Fehlerklasse.von(new QueryTimeoutException("x"))).isEqualTo(Fehlerklasse.VORUEBERGEHEND);
    }

    /** Der Wert ist geschrieben, nur der Offset nicht bestätigt: überspringen wäre falsch. */
    @Test
    void eineGescheiterteOffsetBestaetigungWartet() {
        assertThat(Fehlerklasse.von(new CommitFailedException())).isEqualTo(Fehlerklasse.VORUEBERGEHEND);
        assertThat(Fehlerklasse.von(new org.apache.kafka.common.errors.TimeoutException("commit")))
                .isEqualTo(Fehlerklasse.VORUEBERGEHEND);
    }

    @Test
    void einFehlerImEigenenCodeLiegtAmDatensatz() {
        assertThat(Fehlerklasse.von(new ListenerExecutionFailedException("listener", new NullPointerException())))
                .isEqualTo(Fehlerklasse.DATENSATZ);
    }

    @Test
    void nurDieErstenBeidenKlassenWartenUnbegrenzt() {
        assertThat(java.util.Arrays.stream(Fehlerklasse.values()).filter(Fehlerklasse::wartet))
                .containsExactly(Fehlerklasse.VORUEBERGEHEND, Fehlerklasse.UMGEBUNG);
        assertThat(Fehlerklasse.voruebergehend(new SQLException("permission denied", "42501"))).isFalse();
    }
}
