package com.voltpilot.writer;

import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeoutException;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.config.TopicConfig;
import org.apache.kafka.common.errors.RetriableException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.kafka.autoconfigure.DefaultKafkaProducerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.KafkaException;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.ConsumerAwareRecordRecoverer;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer.HeaderNames.HeadersToAdd;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.support.KafkaUtils;
import org.springframework.util.backoff.BackOff;
import org.springframework.util.backoff.ExponentialBackOff;
import org.springframework.util.backoff.FixedBackOff;

/**
 * Was der Writer tut, wenn ein Datensatz scheitert - für ALLE Verbraucher: Spring Boot hängt die
 * eine {@link CommonErrorHandler}-Bean an die Fabrik aller {@code @KafkaListener}.
 *
 * <p>Ohne sie gilt die Vorgabe von Spring Kafka: zehn Versuche ohne Pause, dann ist der Datensatz
 * übersprungen. Eine volle Platte hat damit am 12.12.2026 jeden Messwert nach Millisekunden
 * gekostet. Jetzt entscheidet {@link Fehlerklasse}:
 *
 * <ul>
 *   <li><b>Warten hilft</b> (Datenbank oder Redpanda weg, Platte voll, Schema fehlt): derselbe
 *       Datensatz wird unbegrenzt wiederholt, mit wachsender Pause bis {@code pause-hoechstens}.
 *       Der Offset bleibt stehen, es wird nichts übersprungen, und nach der Störung läuft der
 *       Rückstand von selbst ab. Wie alt er ist, meldet {@link KafkaLagMetricsCollector}.
 *   <li><b>Es liegt am Datensatz</b>: wenige Versuche, dann wandert er unverändert nach
 *       {@code <Thema>.dlt} und die Partition läuft weiter. Von dort lässt er sich nach einer
 *       Korrektur gefahrlos zurückspielen, denn jeder Schreibweg ist idempotent.
 * </ul>
 *
 * <p>Die Pause hält den Faden des Verbrauchers an und damit alle Partitionen seines Themas. Das ist
 * gewollt: die Datenbank ist für alle dieselbe. Pause und ein hängender Versuch
 * ({@code socketTimeout} der Verbindung) bleiben zusammen unter {@code max.poll.interval.ms}.
 */
@Configuration
class WriterFehlerbehandlung {

    private static final Logger log = LoggerFactory.getLogger(WriterFehlerbehandlung.class);

    static final String ABLAGE_ENDUNG = ".dlt";
    /** Nach so vielen gescheiterten Ablagen desselben Datensatzes bleibt das Log die letzte Ablage. */
    static final int ABLAGE_VERSUCHE = 3;
    /** Fest begrenzt, damit die Ablage die Platte der Datenebene nie füllen kann. */
    private static final Duration ABLAGE_FRIST = Duration.ofDays(30);
    private static final long ABLAGE_BYTES = 128L * 1024 * 1024;

    @Bean
    CommonErrorHandler writerFehlerbehandler(KafkaTemplate<?, ?> kafka, KafkaAdmin admin,
            WriterFehlerMetriken metriken,
            @Value("${voltpilot.writer.wiederholung.pause-start:1s}") Duration pauseStart,
            @Value("${voltpilot.writer.wiederholung.pause-hoechstens:30s}") Duration pauseHoechstens,
            @Value("${voltpilot.writer.wiederholung.versuche-unbekannt:8}") int versucheUnbekannt) {
        BackOff warten = wachsend(pauseStart, pauseHoechstens, Long.MAX_VALUE);
        BackOff unbekannt = wachsend(pauseStart, pauseHoechstens, versucheUnbekannt - 1L);
        // Zwei schnelle Wiederholungen: ein Wettlauf zweier Zustellungen (23505) oder eine eben erst
        // angelegte Bezugszeile (23503) löst sich so; alles andere hielte die Partition nur auf.
        BackOff amDatensatz = new FixedBackOff(200, 2);

        DefaultErrorHandler handler = new DefaultErrorHandler(new Ablage(kafka, admin, metriken), unbekannt);
        handler.setBackOffFunction((satz, fehler) -> {
            Fehlerklasse klasse = Fehlerklasse.von(fehler);
            return klasse.wartet() ? warten : klasse == Fehlerklasse.DATENSATZ ? amDatensatz : unbekannt;
        });
        handler.setRetryListeners((satz, fehler, versuch) -> {
            Fehlerklasse klasse = Fehlerklasse.von(fehler);
            metriken.versuch(satz.topic(), klasse);
            String stelle = KafkaUtils.format(satz);
            if (versuch == 1) {
                log.warn("{} nicht geschrieben ({}); {}", stelle, klasse.code(), klasse.wartet()
                        ? "wird wiederholt, bis es gelingt - nichts wird übersprungen"
                        : "wird kurz wiederholt, dann beiseitegelegt", fehler);
            } else {
                log.warn("{} nicht geschrieben ({}), Versuch {}: {}", stelle, klasse.code(), versuch,
                        ursache(fehler));
            }
        });
        // Die Zeile oben nennt den Versuch; Spring schriebe zu jedem noch eine ganze Stapelspur.
        handler.setLogLevel(KafkaException.Level.DEBUG);
        return handler;
    }

    /**
     * Je Faden ein eigener Producer: die Ablage ersetzt ihren nach einem Fehlschlag. Am gemeinsamen
     * bräche sie damit die Ablage eines anderen Stroms ab, und das zählte dort als Fehlschlag.
     */
    @Bean
    DefaultKafkaProducerFactoryCustomizer producerJeFaden() {
        return fabrik -> fabrik.setProducerPerThread(true);
    }

    private static BackOff wachsend(Duration start, Duration hoechstens, long versuche) {
        ExponentialBackOff pause = new ExponentialBackOff(start.toMillis(), 2.0);
        pause.setMaxInterval(hoechstens.toMillis());
        pause.setMaxAttempts(versuche);
        return pause;
    }

    private static String ursache(Throwable fehler) {
        Throwable t = fehler;
        while (t.getCause() != null) {
            t = t.getCause();
        }
        return t.toString();
    }

    /** Legt einen Datensatz nach {@code <Thema>.dlt}; gelingt das nicht, bleibt er vollständig im Log. */
    private static final class Ablage implements ConsumerAwareRecordRecoverer {

        private record Gescheitert(long offset, int versuche) {}

        private final DeadLetterPublishingRecoverer ablage;
        private final KafkaTemplate<?, ?> kafka;
        private final KafkaAdmin admin;
        private final WriterFehlerMetriken metriken;
        private final Map<TopicPartition, Gescheitert> gescheitert = new ConcurrentHashMap<>();
        private final Set<String> angelegt = ConcurrentHashMap.newKeySet();

        Ablage(KafkaTemplate<?, ?> kafka, KafkaAdmin admin, WriterFehlerMetriken metriken) {
            this.kafka = kafka;
            this.admin = admin;
            this.metriken = metriken;
            this.ablage = new DeadLetterPublishingRecoverer(kafka,
                    (satz, fehler) -> new TopicPartition(satz.topic() + ABLAGE_ENDUNG, 0));
            // Die Stapelspur steht im Log; im Kopf könnte sie einen großen Umschlag über die Grenze heben.
            ablage.excludeHeader(HeadersToAdd.EX_STACKTRACE);
        }

        @Override
        public void accept(ConsumerRecord<?, ?> satz, Consumer<?, ?> consumer, Exception fehler) {
            String stelle = KafkaUtils.format(satz);
            TopicPartition partition = new TopicPartition(satz.topic(), satz.partition());
            try {
                themaSichern(satz.topic() + ABLAGE_ENDUNG);
                ablage.accept(satz, null, fehler);
            } catch (RuntimeException ablageFehler) {
                angelegt.remove(satz.topic() + ABLAGE_ENDUNG);
                // Der nächste Versuch bekommt einen neuen Producer: weist Redpanda die erste Anmeldung
                // eines Producers ab, verliert der Kafka-Client (4.2.2) seine Anfrage nach der
                // Producer-Kennung und sendet nie wieder, auch wenn das Konto längst wieder gilt.
                kafka.getProducerFactory().closeThreadBoundProducer();
                if (brokerWeg(ablageFehler)) {
                    throw ablageFehler; // ohne Redpanda steht auch der Verbraucher - warten statt aufgeben
                }
                int versuche = gescheitert.merge(partition, new Gescheitert(satz.offset(), 1),
                        (alt, neu) -> alt.offset() == neu.offset()
                                ? new Gescheitert(alt.offset(), alt.versuche() + 1) : neu).versuche();
                if (versuche < ABLAGE_VERSUCHE) {
                    throw ablageFehler; // der Offset bleibt stehen, die Ablage wird erneut versucht
                }
                gescheitert.remove(partition);
                log.error("{} weder geschrieben noch abgelegt ({}); Schlüssel {}, Inhalt: {}", stelle,
                        ursache(ablageFehler), satz.key(), satz.value(), fehler);
                metriken.abgelegt(satz.topic(), WriterFehlerMetriken.NUR_LOG);
                return;
            }
            gescheitert.remove(partition);
            log.error("{} nicht schreibbar, liegt jetzt in {}{}; die Partition läuft weiter", stelle,
                    satz.topic(), ABLAGE_ENDUNG, fehler);
            metriken.abgelegt(satz.topic(), WriterFehlerMetriken.ABLAGE);
        }

        /** Das Thema entsteht erst beim ersten Fall - und nur mit fester Obergrenze. */
        private void themaSichern(String thema) {
            if (angelegt.contains(thema)) {
                return;
            }
            admin.createOrModifyTopics(TopicBuilder.name(thema).partitions(1)
                    .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(ABLAGE_FRIST.toMillis()))
                    .config(TopicConfig.RETENTION_BYTES_CONFIG, String.valueOf(ABLAGE_BYTES)).build());
            angelegt.add(thema);
        }

        private static boolean brokerWeg(Throwable fehler) {
            for (Throwable t = fehler; t != null; t = t.getCause()) {
                if (t instanceof RetriableException || t instanceof TimeoutException) {
                    return true;
                }
            }
            return false;
        }
    }
}
