package com.voltpilot.writer;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Zählt, was {@link WriterFehlerbehandlung} mit gescheiterten Datensätzen tut: gescheiterte
 * Versuche und beiseitegelegte Datensätze. Wie {@link WriterVerwerfMetriken} mit geschlossenem
 * Vokabular, ohne Kennungen und ab Prozessstart mit {@code 0} registriert.
 */
@Component
class WriterFehlerMetriken {

    static final String VERSUCHE = "voltpilot.writer.gescheiterte.versuche";
    static final String ABGELEGT = "voltpilot.writer.abgelegt";

    /** Der Datensatz liegt im Ablage-Thema. */
    static final String ABLAGE = "ablage";
    /** Die Ablage selbst ging nicht: der Datensatz steht nur noch im Log. */
    static final String NUR_LOG = "log";

    private final Map<String, String> stromJeThema;
    private final Map<String, Counter> zaehler = new LinkedHashMap<>();

    WriterFehlerMetriken(MeterRegistry registry,
            @Value("${voltpilot.redpanda.telemetry-topic:telemetry.raw}") String telemetry,
            @Value("${voltpilot.redpanda.telemetry-v2-topic:telemetry-v2.raw}") String telemetryV2,
            @Value("${voltpilot.redpanda.measurements-topic:measurements.raw}") String measurements,
            @Value("${voltpilot.redpanda.events-topic:events.raw}") String events) {
        stromJeThema = Map.of(telemetry, "telemetry", telemetryV2, "telemetry_v2",
                measurements, "measurements", events, "events");
        for (String strom : stromJeThema.values()) {
            for (Fehlerklasse klasse : Fehlerklasse.values()) {
                zaehler.put(VERSUCHE + strom + klasse, Counter.builder(VERSUCHE)
                        .description("Gescheiterte Versuche, einen Datensatz zu schreiben")
                        .tag("strom", strom).tag("klasse", klasse.code()).register(registry));
            }
            for (String ziel : List.of(ABLAGE, NUR_LOG)) {
                zaehler.put(ABGELEGT + strom + ziel, Counter.builder(ABGELEGT)
                        .description("Nicht geschriebene, beiseitegelegte Datensaetze")
                        .tag("strom", strom).tag("ziel", ziel).register(registry));
            }
        }
    }

    void versuch(String thema, Fehlerklasse klasse) {
        hoch(VERSUCHE + stromJeThema.get(thema) + klasse);
    }

    void abgelegt(String thema, String ziel) {
        hoch(ABGELEGT + stromJeThema.get(thema) + ziel);
    }

    private void hoch(String schluessel) {
        Counter c = zaehler.get(schluessel);
        if (c != null) {
            c.increment();
        }
    }
}
