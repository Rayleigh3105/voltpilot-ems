package com.voltpilot.api.modul;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Der Schalter der Durchsetzung zur Laufzeit (VOE-156, Teil umstellung): eine Zeile in {@code modul_umstellung}, die
 * nur die Verwaltung setzt. Die Durchsetzung gilt, wenn dieser Schalter ODER {@code voltpilot.module.durchsetzung}
 * an ist; wer die Umgebung einschaltet, kann den Schritt im Portal also nicht zurücknehmen.
 *
 * <p>Der gelesene Wert gilt {@link #ALTER}; eine zweite Instanz merkt Start und Rücknahme darum nach wenigen
 * Sekunden. Ist die Zeile nicht lesbar, gilt der zuletzt gelesene Wert und beim ersten Mal "aus": ein Lesefehler
 * schaltet nie die Sperre ein.
 */
@Component
public class ModulUmstellung {

    public static final Duration ALTER = Duration.ofSeconds(5);

    private static final Logger log = LoggerFactory.getLogger(ModulUmstellung.class);

    public record Zustand(boolean durchsetzung, boolean boxenNeuSenden, Instant gestartetAm, String gestartetVon,
            Instant zurueckgenommenAm, String zurueckgenommenVon) {
    }

    private final JdbcTemplate jdbc;
    private final Clock uhr;
    private volatile Zustand gelesen = new Zustand(false, false, null, null, null, null);
    private volatile Instant gelesenUm = Instant.MIN;

    @Autowired
    public ModulUmstellung(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbcTemplate) {
        this(adminJdbcTemplate, Clock.systemUTC());
    }

    ModulUmstellung(JdbcTemplate jdbc, Clock uhr) {
        this.jdbc = jdbc;
        this.uhr = uhr;
    }

    /** Läuft die Umstellung? Höchstens alle {@link #ALTER} aus der Datenbank gelesen. */
    public boolean laeuft() {
        return zustand().durchsetzung();
    }

    public Zustand zustand() {
        Instant jetzt = uhr.instant();
        if (gelesenUm.plus(ALTER).isAfter(jetzt)) {
            return gelesen;
        }
        return neuLesen();
    }

    /** Liest sofort neu; scheitert das, bleibt der letzte Wert stehen. */
    public Zustand neuLesen() {
        try {
            Zustand z = jdbc.query(
                    "SELECT durchsetzung, boxen_neu_senden, gestartet_am, gestartet_von, zurueckgenommen_am,"
                            + " zurueckgenommen_von FROM modul_umstellung WHERE id",
                    rs -> rs.next() ? new Zustand(rs.getBoolean("durchsetzung"), rs.getBoolean("boxen_neu_senden"),
                            instant(rs.getTimestamp("gestartet_am")), rs.getString("gestartet_von"),
                            instant(rs.getTimestamp("zurueckgenommen_am")), rs.getString("zurueckgenommen_von"))
                            : null);
            if (z != null) {
                gelesen = z;
            }
        } catch (RuntimeException e) {
            log.warn("Schalter der Umstellung nicht lesbar, es gilt der zuletzt gelesene Wert: {}", e.toString());
        }
        gelesenUm = uhr.instant();
        return gelesen;
    }

    /** Schaltet die Durchsetzung ein; 0, wenn sie schon an war. */
    public int starten(String von) {
        int n = jdbc.update("UPDATE modul_umstellung SET durchsetzung = TRUE, boxen_neu_senden = FALSE,"
                + " gestartet_am = now(), gestartet_von = ? WHERE id AND NOT durchsetzung", von);
        vergessen();
        return n;
    }

    /**
     * Schaltet sie aus; die Boxen bekommen danach den vollen Stand zurück ({@code boxen_neu_senden}). 0, wenn sie
     * schon aus war.
     */
    public int zuruecknehmen(String von) {
        int n = jdbc.update("UPDATE modul_umstellung SET durchsetzung = FALSE, boxen_neu_senden = TRUE,"
                + " zurueckgenommen_am = now(), zurueckgenommen_von = ? WHERE id AND durchsetzung", von);
        vergessen();
        return n;
    }

    /** Die Boxen haben nach der Rücknahme den vollen Stand bekommen. */
    public void boxenNeuGesendet() {
        jdbc.update("UPDATE modul_umstellung SET boxen_neu_senden = FALSE WHERE id AND NOT durchsetzung");
        vergessen();
    }

    public void vergessen() {
        gelesenUm = Instant.MIN;
    }

    private static Instant instant(Timestamp t) {
        return t == null ? null : t.toInstant();
    }
}
