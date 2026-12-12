package com.voltpilot.writer;

import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.serialization.ByteArrayDeserializer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * Verdrahtet den Kafka-Lag-Sammler: den Broker-Blick ({@link AdminKafkaLagProbe}
 * aus der schon konfigurierten {@link KafkaAdmin}) und Springs
 * {@code @Scheduled}-Unterstuetzung.
 *
 * <p>Eigener Schalter {@code voltpilot.metrics.kafka-lag.enabled} (Vorgabe AN),
 * gemeinsam mit {@link KafkaLagMetricsCollector}: abgeschaltet entsteht weder
 * ein {@link Admin}-Client noch ein Scheduler-Thread-Pool. Der Writer hatte bis
 * hierher gar keinen getakteten Job, dies ist der erste - deshalb bringt er sein
 * eigenes {@code @EnableScheduling} mit.
 */
@Configuration
@EnableScheduling
@ConditionalOnProperty(name = "voltpilot.metrics.kafka-lag.enabled", havingValue = "true",
        matchIfMissing = true)
public class KafkaLagMetricsConfig {

    /**
     * Ein wiederverwendeter {@link Admin} aus der Kafka-Konfiguration des
     * Dienstes (Bootstrap-Server, Sicherheit) - Spring schliesst ihn beim
     * Herunterfahren ({@code destroyMethod = "close"}). Er wird auch dann
     * gebaut, wenn der Broker beim Start noch nicht oben ist (Verbindungen
     * entstehen erst bei Bedarf). Dasselbe gilt fuer den Leser, der das Alter bestimmt.
     */
    @Bean(destroyMethod = "close")
    public AdminKafkaLagProbe kafkaLagProbe(
            KafkaAdmin kafkaAdmin,
            @Value("${spring.kafka.consumer.group-id:timescale-writer}") String groupId,
            @Value("${voltpilot.metrics.kafka-lag.timeout:PT10S}") Duration timeout) {
        return new AdminKafkaLagProbe(
                Admin.create(kafkaAdmin.getConfigurationProperties()),
                () -> leser(kafkaAdmin.getConfigurationProperties()), groupId, timeout);
    }

    /** Liest je Partition EINEN Datensatz, ohne Gruppe und ohne Commit. */
    static Consumer<byte[], byte[]> leser(Map<String, Object> verbindung) {
        Map<String, Object> p = new HashMap<>(verbindung);
        p.put(ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, ByteArrayDeserializer.class);
        p.put(ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, ByteArrayDeserializer.class);
        p.put(ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG, false);
        p.put(ConsumerConfig.ALLOW_AUTO_CREATE_TOPICS_CONFIG, false);
        // Hat Redpanda den Datensatz am committeten Offset schon geloescht, zaehlt der naechste.
        p.put(ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest");
        p.put(ConsumerConfig.MAX_POLL_RECORDS_CONFIG, 1);
        p.put(ConsumerConfig.MAX_PARTITION_FETCH_BYTES_CONFIG, 1024);
        return new KafkaConsumer<>(p);
    }
}
