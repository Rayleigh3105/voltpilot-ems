package com.voltpilot.ingest;

import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.producer.Producer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.boot.kafka.autoconfigure.DefaultKafkaProducerFactoryCustomizer;
import org.springframework.kafka.core.DefaultKafkaProducerFactory;
import org.springframework.kafka.core.ProducerFactory;
import org.springframework.stereotype.Component;

/**
 * Ersetzt einen Kafka-Producer, dem Redpanda eine Anmeldung abgewiesen hat, sobald Redpanda eine
 * annimmt.
 *
 * <p>Ohne das sendete der ingest bis zu seinem Neustart nichts mehr: weist der Broker die Anmeldung
 * ab, mit der ein idempotenter Producer seine Kennung holen will, verwirft der Client (4.2.2, ebenso
 * 4.3.0) diese Anfrage und stellt sie nie wieder. Er nimmt danach Datensätze an, schickt aber keinen
 * ab; jeder läuft nach {@code delivery.timeout.ms} (Vorgabe 120 s) ab, auch beim nächsten Versuch.
 *
 * <p>Gefragt werden die Zähler des Clients und nicht die Fehler der Sendungen: nach der angenommenen
 * Anmeldung scheitert keine Sendung mehr an ihr, sie bleibt nur liegen. Ein Producer, der noch nie
 * hineinkam, bleibt stehen: er versucht es selbst weiter, und ein neuer käme auch nicht hinein. Einer,
 * der vor der Abweisung schon lief, wird gleich ersetzt; die Zähler sagen nicht, was zuerst war.
 *
 * <p>Verloren geht dabei nichts: was der alte Producer noch hielt, scheitert mit seinem Ende, und
 * {@link BestaetigterVersand} sendet es über den neuen. Box-Ereignisse stellt EMQX erneut zu.
 */
@Component
class ProducerErneuerung implements DefaultKafkaProducerFactoryCustomizer, DisposableBean {

    private static final Logger log = LoggerFactory.getLogger(ProducerErneuerung.class);
    private static final Duration TAKT = Duration.ofSeconds(1);
    /**
     * So lange darf der alte Producer noch abliefern, in Sekunden (Vorgabe: 30). Einer ohne Kennung
     * schafft es nie, und was er noch hält, wird erst nach dieser Frist über den neuen wiederholt.
     */
    private static final int SCHLIESSEN_HOECHSTENS_S = 5;

    private final ScheduledExecutorService takt = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "producer-erneuerung");
        t.setDaemon(true);
        return t;
    });
    private volatile Producer<?, ?> aktuell;

    @Override
    public void customize(DefaultKafkaProducerFactory<?, ?> fabrik) {
        fabrik.setPhysicalCloseTimeout(SCHLIESSEN_HOECHSTENS_S);
        beobachten(fabrik);
        takt.scheduleWithFixedDelay(() -> pruefen(fabrik), TAKT.toMillis(), TAKT.toMillis(), TimeUnit.MILLISECONDS);
    }

    private <K, V> void beobachten(DefaultKafkaProducerFactory<K, V> fabrik) {
        fabrik.addListener(new ProducerFactory.Listener<>() {
            @Override
            public void producerAdded(String id, Producer<K, V> producer) {
                aktuell = producer;
            }
        });
    }

    private void pruefen(DefaultKafkaProducerFactory<?, ?> fabrik) {
        // Ein Wurf beendete den Takt für immer, ohne eine Zeile im Log.
        try {
            Producer<?, ?> producer = aktuell;
            if (producer == null || anmeldungen(producer, "failed-authentication-total") == 0
                    || anmeldungen(producer, "successful-authentication-total") == 0) {
                return;
            }
            log.warn("Redpanda hat diesem Kafka-Producer eine Anmeldung abgewiesen - ein neuer übernimmt, offene "
                    + "Sendungen werden wiederholt");
            aktuell = null;
            fabrik.reset();
        } catch (RuntimeException e) {
            log.warn("Kafka-Producer nicht prüfbar, nächster Versuch in {} s", TAKT.toSeconds(), e);
        }
    }

    private static double anmeldungen(Producer<?, ?> producer, String zaehler) {
        return producer.metrics().entrySet().stream()
                .filter(m -> m.getKey().name().equals(zaehler))
                .mapToDouble(m -> ((Number) m.getValue().metricValue()).doubleValue())
                .sum();
    }

    @Override
    public void destroy() {
        takt.shutdownNow();
    }
}
