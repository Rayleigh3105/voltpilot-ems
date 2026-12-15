package com.voltpilot.writer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.voltpilot.writer.KafkaConsumerLag.PartitionOffsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.internals.RecordHeaders;
import org.apache.kafka.common.record.TimestampType;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * {@link SchreibwegFortschritt}: was der Writer über sich meldet. Die Zeiten sind die des Ausfalls vom 12.12.2026 -
 * um 09:33 Uhr schreibt er Werte, die um 06:24 Uhr angekommen sind.
 */
class SchreibwegFortschrittTest {

    private static final Instant JETZT = Instant.parse("2026-12-12T08:33:00Z");
    private static final Instant ANKUNFT = Instant.parse("2026-12-12T05:24:00Z");

    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);

    private static ConsumerRecord<Object, Object> datensatz(String thema, int partition, Instant ankunft) {
        return new ConsumerRecord<>(thema, partition, 7L, ankunft == null ? -1 : ankunft.toEpochMilli(),
                TimestampType.CREATE_TIME, 1, 1, "k", "{}", new RecordHeaders(), Optional.empty());
    }

    @SuppressWarnings("unchecked")
    private SchreibwegFortschritt mit(KafkaLagProbe probe) {
        ObjectProvider<KafkaLagProbe> anbieter = mock(ObjectProvider.class);
        when(anbieter.getIfAvailable()).thenReturn(probe);
        return new SchreibwegFortschritt(jdbc, anbieter, Clock.fixed(JETZT, ZoneOffset.UTC));
    }

    @SuppressWarnings("unchecked")
    private List<Object[]> gemeldet() {
        ArgumentCaptor<List<Object[]>> zeilen = ArgumentCaptor.forClass(List.class);
        verify(jdbc).batchUpdate(eq(SchreibwegFortschritt.SPEICHERN), zeilen.capture(), any(int[].class));
        return zeilen.getValue();
    }

    @Test
    void meldetAnkunftUndRueckstandDesLetztenGeschriebenenDatensatzes() {
        SchreibwegFortschritt f = mit(() -> List.of(new PartitionOffsets("telemetry.raw", 2, 100, 4_100)));
        f.verarbeitet(datensatz("telemetry.raw", 2, ANKUNFT.minusSeconds(60)));
        f.verarbeitet(datensatz("telemetry.raw", 2, ANKUNFT));

        f.melden();

        assertThat(gemeldet()).singleElement().satisfies(z -> assertThat(z).containsExactly("telemetry.raw", 2,
                Timestamp.from(ANKUNFT), Timestamp.from(JETZT), 4_000L, Timestamp.from(JETZT)));
    }

    /** Nach einem Neustart ohne neuen Datensatz: nur der Rückstand, die Ankunft bleibt, wie sie gespeichert ist. */
    @Test
    void eineNochNichtGelesenePartitionMeldetNurIhrenRueckstand() {
        SchreibwegFortschritt f = mit(() -> List.of(new PartitionOffsets("telemetry.raw", 0, 5, 5)));

        f.melden();

        assertThat(gemeldet()).singleElement().satisfies(z -> assertThat(z).containsExactly("telemetry.raw", 0,
                null, null, 0L, Timestamp.from(JETZT)));
        assertThat(SchreibwegFortschritt.SPEICHERN).contains("COALESCE(EXCLUDED.verarbeitet_bis, f.verarbeitet_bis)");
    }

    /** Unbekannt ist keine Null: ist der Broker nicht zu fragen, steht kein Rückstand da, auch kein „0“. */
    @Test
    void ohneBrokerBlickIstDerRueckstandUnbekannt() {
        SchreibwegFortschritt f = mit(() -> {
            throw new IllegalStateException("kein Broker");
        });
        f.verarbeitet(datensatz("telemetry.raw", 1, ANKUNFT));

        f.melden();

        assertThat(gemeldet()).singleElement().satisfies(z -> assertThat(z[4]).isNull());
    }

    @Test
    void einDatensatzOhneZeitstempelIstKeineAnkunft() {
        SchreibwegFortschritt f = mit(null);
        f.verarbeitet(datensatz("telemetry.raw", 1, null));

        f.melden();

        verify(jdbc, never()).batchUpdate(any(String.class), any(), any(int[].class));
    }

    @Test
    void einScheiterndesSchreibenBrichtDenTaktNicht() {
        SchreibwegFortschritt f = mit(null);
        f.verarbeitet(datensatz("telemetry.raw", 1, ANKUNFT));
        when(jdbc.batchUpdate(any(String.class), any(), any(int[].class)))
                .thenThrow(new DataAccessResourceFailureException("read-only"));

        assertThatCode(f::melden).doesNotThrowAnyException();
        assertThatCode(f::melden).doesNotThrowAnyException();
    }

    /** Nur Geschriebenes zählt: ein gescheiterter Datensatz ist kein Fortschritt. */
    @Test
    void derInterceptorMeldetJedenErfolgUndKeinenFehler() {
        SchreibwegFortschritt f = mock(SchreibwegFortschritt.class);
        DatensatzVorgang vorgang = new DatensatzVorgang();
        ConsumerRecord<Object, Object> gut = datensatz("telemetry.raw", 0, ANKUNFT);
        vorgang.success(gut, null); // ohne Fortschritt (abgeschaltet) geschieht nichts
        vorgang.setFortschritt(f);

        vorgang.success(gut, null);
        vorgang.failure(datensatz("telemetry.raw", 0, JETZT), new IllegalStateException("x"), null);

        verify(f).verarbeitet(gut);
        verify(f, never()).verarbeitet(org.mockito.ArgumentMatchers.argThat(r -> r.timestamp() == JETZT.toEpochMilli()));
    }
}
