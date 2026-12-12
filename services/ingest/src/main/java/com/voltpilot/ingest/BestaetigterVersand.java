package com.voltpilot.ingest;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.apache.kafka.common.InvalidRecordException;
import org.apache.kafka.common.errors.RecordTooLargeException;
import org.apache.kafka.common.errors.SerializationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.integration.IntegrationMessageHeaderAccessor;
import org.springframework.integration.acks.SimpleAcknowledgment;
import org.springframework.integration.mqtt.support.MqttHeaders;
import org.springframework.messaging.Message;
import org.springframework.stereotype.Component;

/**
 * Quittiert eine MQTT-Nachricht erst, wenn Redpanda ALLES bestätigt hat, was aus ihr entstand.
 *
 * <p>Kann Redpanda nicht, wird dieselbe Sendung wiederholt, bis sie ankommt, und so lange nicht
 * quittiert: die Nachricht bleibt in der Sitzung bei EMQX und überlebt auch einen Neustart des
 * ingest. Gewartet wird NICHT im Faden von Paho. Beim Aufholen schicken alle Boxen gleichzeitig;
 * ein Versand nach dem anderen ließe die Warteschlange der Sitzung überlaufen, und EMQX wirft dann
 * die älteste Nachricht weg. Wie viele zugleich unterwegs sind, begrenzt EMQX selbst
 * ({@code max_inflight}, Vorgabe 32 je Sitzung).
 *
 * <p>Nur was Redpanda nie nehmen wird (zu groß, ungültig), wird gezählt verworfen und quittiert;
 * sonst stünde die Sitzung für immer.
 */
@Component
class BestaetigterVersand implements DisposableBean {

    /** Eine Sendung an Redpanda; jeder Aufruf ist ein neuer Versuch. */
    @FunctionalInterface
    interface Sendung {
        CompletableFuture<?> starten() throws Exception;
    }

    private static final Logger log = LoggerFactory.getLogger(BestaetigterVersand.class);
    private static final Duration PAUSE_START = Duration.ofSeconds(1);
    private static final Duration PAUSE_HOECHSTENS = Duration.ofSeconds(15);

    /** Die Paketnummer ist nur je Verbindung eindeutig, und jeder Strom hat seine eigene. */
    private record Schluessel(String strom, int paket) {}

    private final IngestMetriken metriken;
    private final ScheduledExecutorService faden;
    private final Duration pauseStart;
    private final Map<Schluessel, Vorgang> unterwegs = new ConcurrentHashMap<>();

    @Autowired
    BestaetigterVersand(IngestMetriken metriken) {
        this(metriken, Executors.newSingleThreadScheduledExecutor(r -> new Thread(r, "ingest-versand")),
                PAUSE_START);
    }

    BestaetigterVersand(IngestMetriken metriken, ScheduledExecutorService faden, Duration pauseStart) {
        this.metriken = metriken;
        this.faden = faden;
        this.pauseStart = pauseStart;
    }

    /**
     * Prüft eine Nachricht und sendet, was daraus entsteht. Entsteht nichts (abgewiesen,
     * Kundenbereich beendet), ist sie erledigt und wird gleich quittiert.
     *
     * <p>Wirft die Prüfung selbst, liegt es an dieser einen Nachricht. Nach oben gereicht, trennte
     * Paho die Verbindung, EMQX stellte sie erneut zu, und der Strom stünde für immer.
     */
    void verarbeiten(String strom, Message<String> nachricht, Supplier<List<Sendung>> pruefen) {
        if (laeuftSchon(strom, nachricht)) {
            return;
        }
        List<Sendung> sendungen;
        try {
            sendungen = pruefen.get();
        } catch (RuntimeException e) {
            metriken.verworfen(strom, IngestMetriken.UNGUELTIG);
            log.error("{} auf '{}' nicht prüfbar, verworfen: {}", strom,
                    nachricht.getHeaders().get(MqttHeaders.RECEIVED_TOPIC), nachricht.getPayload(), e);
            sendungen = List.of();
        }
        senden(strom, nachricht, sendungen);
    }

    /**
     * EMQX stellt dieselbe Nachricht erneut zu (neue Verbindung, während wir noch auf Redpanda
     * warten). Der laufende Vorgang quittiert sie mit; ein zweiter wäre nur eine doppelte Sendung.
     */
    boolean laeuftSchon(String strom, Message<?> nachricht) {
        Schluessel s = schluessel(strom, nachricht);
        Vorgang laufend = s == null ? null : unterwegs.get(s);
        // Die Nummer allein genügt nicht: verliert EMQX die Sitzung, zählt es für neue Nachrichten von vorn.
        return laufend != null && laufend.nachricht.getPayload().equals(nachricht.getPayload())
                && Objects.equals(laufend.thema(), nachricht.getHeaders().get(MqttHeaders.RECEIVED_TOPIC));
    }

    void senden(String strom, Message<?> nachricht, List<Sendung> sendungen) {
        Schluessel s = schluessel(strom, nachricht);
        Vorgang vorgang = new Vorgang(strom, nachricht, s, sendungen);
        if (s != null) {
            // Steht hier schon eine andere, gehört die Nummer jetzt zu DIESER Nachricht. Der alte
            // Vorgang sendet weiter, quittiert aber nicht mehr.
            unterwegs.put(s, vorgang);
        }
        faden.execute(vorgang.versuch);
    }

    private static void quittieren(Message<?> nachricht) {
        SimpleAcknowledgment quittung = nachricht.getHeaders()
                .get(IntegrationMessageHeaderAccessor.ACKNOWLEDGMENT_CALLBACK, SimpleAcknowledgment.class);
        if (quittung == null) {
            return;
        }
        try {
            quittung.acknowledge();
        } catch (RuntimeException e) {
            // Die Verbindung ist gerade weg. EMQX stellt erneut zu; ein zweites Mal schadet nicht, die
            // Datenbank nimmt jeden Wert einmal.
            log.debug("Quittung nicht zugestellt, EMQX stellt erneut zu: {}", e.toString());
        }
    }

    private static Schluessel schluessel(String strom, Message<?> nachricht) {
        Integer paket = nachricht.getHeaders().get(MqttHeaders.ID, Integer.class);
        return paket == null || paket == 0 ? null : new Schluessel(strom, paket);
    }

    /** Alles, was Redpanda ablehnt, weil es am Datensatz selbst liegt. Im Zweifel wird wiederholt. */
    private static boolean aussichtslos(Throwable fehler) {
        for (Throwable t = fehler; t != null; t = t.getCause()) {
            if (t instanceof RecordTooLargeException || t instanceof InvalidRecordException
                    || t instanceof SerializationException
                    || t instanceof com.fasterxml.jackson.core.JsonProcessingException) {
                return true;
            }
        }
        return false;
    }

    @Override
    public void destroy() {
        // Was noch nicht bestätigt ist, ist auch nicht quittiert: EMQX stellt es dem nächsten ingest zu.
        faden.shutdownNow();
    }

    private final class Vorgang {
        private final String strom;
        private final Message<?> nachricht;
        private final Schluessel schluessel;
        private final Runnable versuch;
        private List<Sendung> offen;
        private long pauseMs = pauseStart.toMillis();

        Vorgang(String strom, Message<?> nachricht, Schluessel schluessel, List<Sendung> sendungen) {
            this.strom = strom;
            this.nachricht = nachricht;
            this.schluessel = schluessel;
            this.offen = sendungen;
            // Hier, im Faden der Nachricht, gemerkt: so trägt auch der letzte Versuch ihre Kennungen.
            var mitKennungen = NachrichtenVorgang.<Void>fortsetzen((nichts, keiner) -> versuchen());
            this.versuch = () -> mitKennungen.accept(null, null);
        }

        private void versuchen() {
            List<CompletableFuture<?>> laufend = new ArrayList<>(offen.size());
            for (Sendung s : offen) {
                try {
                    laufend.add(s.starten());
                } catch (Exception e) {
                    laufend.add(CompletableFuture.failedFuture(e));
                }
            }
            CompletableFuture.allOf(laufend.toArray(CompletableFuture[]::new))
                    .whenComplete(NachrichtenVorgang.fortsetzen((nichts, fehler) -> auswerten(laufend)));
        }

        private void auswerten(List<CompletableFuture<?>> gelaufen) {
            List<Sendung> nochmal = new ArrayList<>();
            Throwable letzter = null;
            for (int i = 0; i < gelaufen.size(); i++) {
                if (!gelaufen.get(i).isCompletedExceptionally()) {
                    continue;
                }
                Throwable fehler = gelaufen.get(i).exceptionNow();
                if (aussichtslos(fehler)) {
                    metriken.verworfen(strom, IngestMetriken.NICHT_SENDBAR);
                    log.error("{} auf '{}' nimmt Redpanda nie an, verworfen: {}", strom, thema(), nachricht.getPayload(),
                            fehler);
                } else {
                    nochmal.add(offen.get(i));
                    letzter = fehler;
                }
            }
            if (nochmal.isEmpty()) {
                if (schluessel == null || unterwegs.remove(schluessel, this)) {
                    quittieren(nachricht);
                }
                return;
            }
            long warten = pauseMs;
            log.warn("{} auf '{}' noch nicht in Redpanda, nächster Versuch in {} ms: {}", strom, thema(), warten,
                    letzter.toString());
            offen = nochmal;
            pauseMs = Math.min(2 * warten, PAUSE_HOECHSTENS.toMillis());
            try {
                faden.schedule(versuch, warten, TimeUnit.MILLISECONDS);
            } catch (RejectedExecutionException e) {
                log.info("ingest endet, {} auf '{}' bleibt unquittiert bei EMQX", strom, thema());
            }
        }

        private Object thema() {
            return nachricht.getHeaders().get(MqttHeaders.RECEIVED_TOPIC);
        }
    }
}
