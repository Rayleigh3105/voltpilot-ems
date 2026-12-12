package com.voltpilot.writer;

import com.voltpilot.writer.KafkaConsumerLag.PartitionOffsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.ListOffsetsResult.ListOffsetsResultInfo;
import org.apache.kafka.clients.admin.OffsetSpec;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.common.TopicPartition;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Der Broker-Blick: fragt ueber den Kafka-{@link Admin} die committeten Offsets
 * der Consumer-Gruppe und die Log-Enden ihrer Partitionen ab. Die REGELN
 * (Differenz, Aggregation) stehen in {@link KafkaConsumerLag}; hier stehen nur
 * die zwei Admin-Abfragen und der Blick auf den aeltesten wartenden Datensatz.
 *
 * <p>Ein einziger {@link Admin} wird gehalten und wiederverwendet (er ist
 * thread-safe und baut Verbindungen erst bei Bedarf auf, ist also auch dann
 * konstruierbar, wenn der Broker beim Start noch nicht oben ist). Beide
 * Abfragen sind zeitbegrenzt, damit ein haengender Broker den 60-s-Takt nicht
 * blockiert.
 *
 * <p><b>Das Alter</b> steht im Zeitstempel des ersten Datensatzes hinter dem committeten Offset. Der
 * Admin kann ihn nicht lesen, darum ein Leser OHNE Gruppe: er weist sich die Partitionen selbst zu,
 * committet nie und nimmt dem Writer nichts weg. Er entsteht erst, wenn wirklich etwas wartet.
 */
public class AdminKafkaLagProbe implements KafkaLagProbe, AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(AdminKafkaLagProbe.class);

    private final Admin admin;
    private final Supplier<Consumer<byte[], byte[]>> leserBauen;
    private final String groupId;
    private final Duration timeout;
    private Consumer<byte[], byte[]> leser;

    public AdminKafkaLagProbe(Admin admin, Supplier<Consumer<byte[], byte[]>> leserBauen,
            String groupId, Duration timeout) {
        this.admin = admin;
        this.leserBauen = leserBauen;
        this.groupId = groupId;
        this.timeout = timeout;
    }

    @Override
    public synchronized List<PartitionOffsets> currentOffsets() throws Exception {
        long ms = Math.max(1L, timeout.toMillis());

        Map<TopicPartition, OffsetAndMetadata> committed = admin
                .listConsumerGroupOffsets(groupId)
                .partitionsToOffsetAndMetadata()
                .get(ms, TimeUnit.MILLISECONDS);
        if (committed == null || committed.isEmpty()) {
            // Nie konsumiert (oder Offsets abgelaufen) - kein Rueckstand zu melden.
            return List.of();
        }

        // Nur Partitionen mit einem echten committeten Offset; ein null-Eintrag
        // (theoretisch moeglich) wird ausgelassen, kein Wert erfunden.
        Map<TopicPartition, OffsetSpec> latestSpec = committed.entrySet().stream()
                .filter(e -> e.getValue() != null)
                .collect(Collectors.toMap(Map.Entry::getKey, e -> OffsetSpec.latest()));
        if (latestSpec.isEmpty()) {
            return List.of();
        }

        Map<TopicPartition, ListOffsetsResultInfo> ends = admin
                .listOffsets(latestSpec)
                .all()
                .get(ms, TimeUnit.MILLISECONDS);

        Map<TopicPartition, Long> wartend = new HashMap<>();
        ends.forEach((tp, end) -> {
            if (KafkaConsumerLag.partitionLag(committed.get(tp).offset(), end.offset()) > 0) {
                wartend.put(tp, committed.get(tp).offset());
            }
        });
        Map<TopicPartition, Instant> aelteste = aelteste(wartend);

        List<PartitionOffsets> out = new ArrayList<>(latestSpec.size());
        for (Map.Entry<TopicPartition, OffsetSpec> e : latestSpec.entrySet()) {
            TopicPartition tp = e.getKey();
            ListOffsetsResultInfo end = ends.get(tp);
            if (end == null) {
                // Kein Log-Ende gelesen -> nicht berechenbar, also auslassen.
                continue;
            }
            out.add(new PartitionOffsets(
                    tp.topic(), tp.partition(),
                    committed.get(tp).offset(), end.offset(), aelteste.get(tp)));
        }
        return out;
    }

    /**
     * Der Zeitstempel des ersten Datensatzes ab dem committeten Offset. Was sich in der Frist nicht
     * lesen laesst, FEHLT in der Antwort - die Anzahl bleibt trotzdem gemeldet.
     */
    private Map<TopicPartition, Instant> aelteste(Map<TopicPartition, Long> wartend) {
        Map<TopicPartition, Instant> out = new HashMap<>();
        if (wartend.isEmpty()) {
            return out;
        }
        try {
            if (leser == null) {
                leser = leserBauen.get();
            }
            leser.assign(wartend.keySet());
            wartend.forEach(leser::seek);
            long ende = System.nanoTime() + timeout.toNanos();
            while (out.size() < wartend.size() && System.nanoTime() < ende) {
                for (ConsumerRecord<byte[], byte[]> satz : leser.poll(Duration.ofMillis(250))) {
                    TopicPartition tp = new TopicPartition(satz.topic(), satz.partition());
                    if (out.putIfAbsent(tp, Instant.ofEpochMilli(satz.timestamp())) == null) {
                        leser.pause(List.of(tp));
                    }
                }
            }
            leser.unsubscribe();
        } catch (RuntimeException e) {
            log.warn("age of the oldest waiting record not readable: {}", e.getMessage());
            leserSchliessen();
        }
        return out;
    }

    private void leserSchliessen() {
        if (leser != null) {
            Consumer<byte[], byte[]> alt = leser;
            leser = null;
            alt.close();
        }
    }

    @Override
    public synchronized void close() {
        leserSchliessen();
        admin.close(Duration.ofSeconds(5));
    }
}
