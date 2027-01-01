package com.voltpilot.writer;

import java.time.Instant;

/**
 * Zweite Schranke der Messzeit-Regel E13 vor {@code telemetry} und {@code telemetry_v2}: jede
 * angenommene Zeit kann dort einen Abschnitt (Chunk) anlegen. Zwilling von
 * {@code services/ingest .../Messzeitregel}; {@code MesszeitregelTest} haelt die Zahlen an
 * {@code events-vocabulary-vectors.json}.
 *
 * <p>Gemessen wird gegen die EINGANGSZEIT des Ereignisses, nicht gegen die Uhr des Writers: ein
 * Rueckstand im Log darf nichts verwerfen, was bei der Annahme in den Grenzen lag. Ohne
 * Eingangszeit gilt die Uhr des Writers.
 */
final class Messzeitregel {

    static final long ZUKUNFT_HOECHSTENS_S = 300L;
    static final long VERGANGENHEIT_HOECHSTENS_S = 90L * 86_400L;

    private Messzeitregel() {}

    /** Genau auf der Grenze wird angenommen; gerechnet in ganzen Sekunden. */
    static boolean plausibel(Instant messzeit, Instant eingang) {
        Instant bezug = eingang != null ? eingang : Instant.now();
        long vorS = messzeit.getEpochSecond() - bezug.getEpochSecond();
        return vorS <= ZUKUNFT_HOECHSTENS_S && -vorS <= VERGANGENHEIT_HOECHSTENS_S;
    }
}
