package com.voltpilot.writer;

import com.voltpilot.writer.KafkaConsumerLag.PartitionOffsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.TopicPartition;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Wie weit der Schreibweg ist - für die Lage der Anlage im Portal (Tabelle {@code schreibweg_fortschritt},
 * Migration V20261215100000 der api; docs/agents/root/lage-der-anlage.md).
 *
 * <p>Hinter der Cloud-Schlange sieht eine Anlage, deren Werte längst hier liegen, genauso aus wie eine, die nichts
 * liefert: die jüngste Messzeit steht. Der Unterschied steht nur hier - welcher Datensatz zuletzt geschrieben wurde,
 * wann er in der Cloud ankam und wie viele noch warten.
 *
 * <ul>
 *   <li>{@link #verarbeitet} merkt je Partition den letzten erfolgreich geschriebenen Datensatz, aufgerufen vom
 *       {@link DatensatzVorgang} aller Verbraucher. Kein Schreiben je Datensatz.</li>
 *   <li>{@link #melden} schreibt den Stand im Takt. Die Meldung geht über dieselbe Datenbank wie die Messwerte: kann
 *       der Writer nicht schreiben, veraltet auch {@code gemeldet_am} - genau das liest die api als „steht“.</li>
 * </ul>
 *
 * <p>Wirft nie: fehlt die Tabelle (Writer vor der api ausgerollt) oder die Datenbank, bleibt es bei einer Logzeile je
 * Episode und der nächsten Runde.
 */
@Component
@EnableScheduling
@ConditionalOnProperty(name = "voltpilot.schreibweg-fortschritt.enabled", havingValue = "true", matchIfMissing = true)
public class SchreibwegFortschritt {

    private static final Logger log = LoggerFactory.getLogger(SchreibwegFortschritt.class);

    /**
     * {@code verarbeitet_bis}/{@code verarbeitet_am} bleiben stehen, wenn dieser Prozess noch keinen Datensatz
     * gesehen hat: nach einem Neustart ohne Rückstand ist das die Wahrheit.
     */
    static final String SPEICHERN = "INSERT INTO schreibweg_fortschritt AS f "
            + "(thema, partition, verarbeitet_bis, verarbeitet_am, rueckstand, gemeldet_am) VALUES (?, ?, ?, ?, ?, ?) "
            + "ON CONFLICT (thema, partition) DO UPDATE SET "
            + "verarbeitet_bis = COALESCE(EXCLUDED.verarbeitet_bis, f.verarbeitet_bis), "
            + "verarbeitet_am = COALESCE(EXCLUDED.verarbeitet_am, f.verarbeitet_am), "
            + "rueckstand = EXCLUDED.rueckstand, gemeldet_am = EXCLUDED.gemeldet_am";

    /** Der letzte geschriebene Datensatz einer Partition: wann er in der Cloud ankam, wann er geschrieben wurde. */
    record Stand(Instant ankunft, Instant verarbeitet) {
    }

    private final JdbcTemplate jdbc;
    private final ObjectProvider<KafkaLagProbe> rueckstand;
    private final Clock uhr;
    private final Map<TopicPartition, Stand> letzte = new ConcurrentHashMap<>();
    private volatile boolean gestoert;

    @Autowired
    public SchreibwegFortschritt(JdbcTemplate jdbc, ObjectProvider<KafkaLagProbe> rueckstand) {
        this(jdbc, rueckstand, Clock.systemUTC());
    }

    /** Test-Naht mit steuerbarer Uhr. */
    SchreibwegFortschritt(JdbcTemplate jdbc, ObjectProvider<KafkaLagProbe> rueckstand, Clock uhr) {
        this.jdbc = jdbc;
        this.rueckstand = rueckstand;
        this.uhr = uhr;
    }

    /** Ein Datensatz ist geschrieben. Ohne Zeitstempel des Brokers (negativ) gibt es keine Ankunft zu merken. */
    void verarbeitet(ConsumerRecord<?, ?> datensatz) {
        if (datensatz.timestamp() <= 0) {
            return;
        }
        letzte.put(new TopicPartition(datensatz.topic(), datensatz.partition()),
                new Stand(Instant.ofEpochMilli(datensatz.timestamp()), uhr.instant()));
    }

    @Scheduled(fixedDelayString = "${voltpilot.schreibweg-fortschritt.interval-ms:10000}",
            initialDelayString = "${voltpilot.schreibweg-fortschritt.initial-delay-ms:5000}")
    public void melden() {
        try {
            Map<TopicPartition, Long> wartend = wartend();
            Set<TopicPartition> alle = new HashSet<>(letzte.keySet());
            alle.addAll(wartend.keySet());
            if (alle.isEmpty()) {
                return;
            }
            Timestamp jetzt = Timestamp.from(uhr.instant());
            List<Object[]> zeilen = alle.stream().map(p -> {
                Stand s = letzte.get(p);
                return new Object[] {p.topic(), p.partition(), s == null ? null : Timestamp.from(s.ankunft()),
                        s == null ? null : Timestamp.from(s.verarbeitet()), wartend.get(p), jetzt};
            }).toList();
            jdbc.batchUpdate(SPEICHERN, zeilen, new int[] {java.sql.Types.VARCHAR, java.sql.Types.INTEGER,
                    java.sql.Types.TIMESTAMP, java.sql.Types.TIMESTAMP,
                    java.sql.Types.BIGINT, java.sql.Types.TIMESTAMP});
            if (gestoert) {
                gestoert = false;
                log.info("Schreibweg-Fortschritt wird wieder gemeldet");
            }
        } catch (Exception e) {
            if (!gestoert) {
                gestoert = true;
                log.warn("Schreibweg-Fortschritt nicht gemeldet, die Lage der Anlagen gilt danach als unklar: {}",
                        e.getMessage());
            }
        }
    }

    /** Wartende Datensätze je Partition; leer, wenn der Broker gerade nicht zu fragen ist (dann ist es unbekannt). */
    private Map<TopicPartition, Long> wartend() {
        Map<TopicPartition, Long> out = new HashMap<>();
        KafkaLagProbe probe = rueckstand.getIfAvailable();
        if (probe == null) {
            return out;
        }
        try {
            for (PartitionOffsets p : probe.currentOffsets()) {
                out.put(new TopicPartition(p.topic(), p.partition()), Math.max(0, p.endOffset() - p.committed()));
            }
        } catch (Exception e) {
            log.debug("Rückstand nicht lesbar: {}", e.getMessage());
            out.clear();
        }
        return out;
    }
}
