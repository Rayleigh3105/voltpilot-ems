package com.voltpilot.api.lage;

import java.time.Duration;
import java.time.Instant;

/**
 * Eine Störung bei VoltPilot: von wann bis wann Werte nicht angenommen oder nicht geschrieben wurden.
 *
 * @param ende {@code null} = sie läuft
 */
public record Stoerung(Instant beginn, Instant ende, String grund) {

    /** Die eigene Verbindung zum Broker fehlt: dann ist auch das Ausbleiben jedes Herzschlags keine Aussage. */
    static final String VERBINDUNG = "verbindung";
    /** Die Datenbank nimmt keine Schreibzugriffe an. */
    static final String DATENBANK = "datenbank";
    /** Der Writer meldet sich nicht oder kommt nicht voran. */
    static final String SCHREIBWEG = "schreibweg";
    /** Boxen lesen, aber von keiner kommt etwas an. */
    static final String ANNAHME = "annahme";

    boolean laeuft() {
        return ende == null;
    }

    /** Wie viel von [{@code von}, {@code bis}] in diese Störung fiel. */
    Duration anteilAn(Instant von, Instant bis) {
        Instant a = beginn.isAfter(von) ? beginn : von;
        Instant b = ende == null || ende.isAfter(bis) ? bis : ende;
        return b.isAfter(a) ? Duration.between(a, b) : Duration.ZERO;
    }
}
