package com.voltpilot.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.kafka.common.errors.RecordTooLargeException;
import org.apache.kafka.common.errors.TimeoutException;
import org.junit.jupiter.api.Test;
import org.springframework.integration.IntegrationMessageHeaderAccessor;
import org.springframework.integration.acks.SimpleAcknowledgment;
import org.springframework.integration.mqtt.support.MqttHeaders;
import org.springframework.messaging.Message;
import org.springframework.messaging.support.MessageBuilder;

/** Wann eine MQTT-Nachricht quittiert wird - und vor allem, wann nicht. */
class BestaetigterVersandTest {

    private static final String STROM = IngestMetriken.TELEMETRY;

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final BestaetigterVersand versand =
            SofortVersand.mit(new IngestMetriken(registry, Clock.systemUTC()));

    @Test
    void quittiertErstWennRedpandaAllesHat() {
        SimpleAcknowledgment quittung = mock(SimpleAcknowledgment.class);
        CompletableFuture<Void> wert = new CompletableFuture<>();
        CompletableFuture<Void> ereignis = new CompletableFuture<>();

        versand.senden(STROM, nachricht(7, "a", quittung), List.of(() -> wert, () -> ereignis));
        verify(quittung, never()).acknowledge();
        wert.complete(null);
        verify(quittung, never()).acknowledge();
        ereignis.complete(null);
        verify(quittung).acknowledge();
    }

    @Test
    void wiederholtNurWasFehltBisEsAnkommt() {
        SimpleAcknowledgment quittung = mock(SimpleAcknowledgment.class);
        AtomicInteger werte = new AtomicInteger();
        AtomicInteger ereignisse = new AtomicInteger();

        versand.senden(STROM, nachricht(7, "a", quittung), List.of(
                () -> {
                    werte.incrementAndGet();
                    return CompletableFuture.completedFuture(null);
                },
                () -> {
                    int n = ereignisse.incrementAndGet();
                    if (n == 1) {
                        throw new IllegalStateException("kein Broker"); // wirft statt zu scheitern: gleich behandelt
                    }
                    return n < 4 ? CompletableFuture.failedFuture(new TimeoutException("weg"))
                            : CompletableFuture.completedFuture(null);
                }));
        verify(quittung, never()).acknowledge();

        verify(quittung, timeout(5000)).acknowledge();
        assertThat(werte).as("schon bestätigt, nie wiederholt").hasValue(1);
        assertThat(ereignisse).hasValue(4);
    }

    /** Neue Verbindung, während Redpanda noch fehlt: EMQX stellt alles Unquittierte erneut zu. */
    @Test
    void eineErneuteZustellungWirdNichtZweimalGesendetUndGemeinsamQuittiert() {
        CompletableFuture<Void> redpanda = new CompletableFuture<>();
        Message<String> erste = nachricht(7, "a", mock(SimpleAcknowledgment.class));
        assertThat(versand.laeuftSchon(STROM, erste)).isFalse();
        versand.senden(STROM, erste, List.of(() -> redpanda));

        assertThat(versand.laeuftSchon(STROM, nachricht(7, "a", null))).isTrue();
        assertThat(versand.laeuftSchon(IngestMetriken.TELEMETRY_V2, nachricht(7, "a", null)))
                .as("jeder Strom hat seine eigene Sitzung").isFalse();

        redpanda.complete(null);
        assertThat(versand.laeuftSchon(STROM, nachricht(7, "a", null)))
                .as("danach gehört die Nummer wieder niemandem").isFalse();
    }

    /** EMQX hat die Sitzung verloren und vergibt die 7 neu: der alte Vorgang darf sie nicht quittieren. */
    @Test
    void eineNeueNachrichtUnterAlterNummerWirdNieVomAltenVorgangQuittiert() {
        SimpleAcknowledgment alt = mock(SimpleAcknowledgment.class);
        SimpleAcknowledgment neu = mock(SimpleAcknowledgment.class);
        CompletableFuture<Void> alteSendung = new CompletableFuture<>();
        CompletableFuture<Void> neueSendung = new CompletableFuture<>();
        versand.senden(STROM, nachricht(7, "alt", alt), List.of(() -> alteSendung));

        Message<String> zweite = nachricht(7, "neu", neu);
        assertThat(versand.laeuftSchon(STROM, zweite)).isFalse();
        versand.senden(STROM, zweite, List.of(() -> neueSendung));

        alteSendung.complete(null);
        verify(alt, never()).acknowledge();
        verify(neu, never()).acknowledge();
        neueSendung.complete(null);
        verify(neu).acknowledge();
        verify(alt, never()).acknowledge();
    }

    @Test
    void wasRedpandaNieNimmtWirdGezaehltVerworfenStattDieSitzungZuVerstopfen() {
        SimpleAcknowledgment quittung = mock(SimpleAcknowledgment.class);
        versand.senden(STROM, nachricht(7, "a", quittung), List.of(
                () -> CompletableFuture.failedFuture(new RecordTooLargeException("zu groß"))));

        verify(quittung).acknowledge();
        assertThat(registry.get(IngestMetriken.VERWORFEN).tag("strom", STROM)
                .tag("grund", IngestMetriken.NICHT_SENDBAR).counter().count()).isEqualTo(1);
    }

    /** Nach oben gereicht, stellte EMQX dieselbe Nachricht endlos neu zu, und der ganze Strom stünde. */
    @Test
    void einFehlerBeimPruefenVerwirftNurDieseEineNachricht() {
        SimpleAcknowledgment quittung = mock(SimpleAcknowledgment.class);
        versand.verarbeiten(STROM, nachricht(7, "a", quittung), () -> {
            throw new NullPointerException("Fehler im Prüfcode");
        });
        verify(quittung).acknowledge();
        assertThat(registry.get(IngestMetriken.VERWORFEN).tag("strom", STROM)
                .tag("grund", IngestMetriken.UNGUELTIG).counter().count()).isEqualTo(1);
    }

    @Test
    void entstehtNichtsWirdGleichQuittiert() {
        SimpleAcknowledgment quittung = mock(SimpleAcknowledgment.class);
        versand.verarbeiten(STROM, nachricht(7, "a", quittung), List::of);
        verify(quittung).acknowledge();
    }

    /** Reißt die Verbindung vor der Quittung, stellt EMQX erneut zu - und dann wird wieder gesendet. */
    @Test
    void eineGescheiterteQuittungGibtDieNummerFrei() {
        SimpleAcknowledgment quittung = mock(SimpleAcknowledgment.class);
        doThrow(new IllegalStateException("nicht verbunden")).when(quittung).acknowledge();
        versand.senden(STROM, nachricht(7, "a", quittung),
                List.of(() -> CompletableFuture.completedFuture(null)));
        verify(quittung).acknowledge();
        assertThat(versand.laeuftSchon(STROM, nachricht(7, "a", null))).isFalse();
    }

    @Test
    void nachDemEndeWirdNichtsMehrQuittiert() {
        SimpleAcknowledgment quittung = mock(SimpleAcknowledgment.class);
        CompletableFuture<Void> redpanda = new CompletableFuture<>();
        versand.senden(STROM, nachricht(7, "a", quittung), List.of(() -> redpanda));
        versand.destroy();
        redpanda.completeExceptionally(new TimeoutException("Producer geschlossen"));
        verifyNoMoreInteractions(quittung);
    }

    /** Ohne Verbindung gleich beim Start: Paho darf nie selbst quittieren, und es wartet nie zwei Minuten. */
    @Test
    void dieDauerhafteVerbindungBehaeltIhreSitzungUndKommtSchnellZurueck() {
        var dauerhaft = MqttVerbindung.dauerhaft("tcp://localhost:1", "", "").getConnectionOptions();
        assertThat(dauerhaft.isCleanSession()).isFalse();
        assertThat(dauerhaft.isAutomaticReconnect()).isTrue();
        assertThat(dauerhaft.getMaxReconnectDelay()).isEqualTo(5000);
        var fluechtig = MqttVerbindung.fluechtig("tcp://localhost:1", "", "").getConnectionOptions();
        assertThat(fluechtig.isCleanSession()).isTrue();
        assertThat(fluechtig.getMaxReconnectDelay()).isEqualTo(5000);
    }

    private static Message<String> nachricht(int paket, String inhalt, SimpleAcknowledgment quittung) {
        return MessageBuilder.withPayload(inhalt)
                .setHeader(MqttHeaders.ID, paket)
                .setHeader(MqttHeaders.RECEIVED_TOPIC, "ems/t/s/d/telemetry")
                .setHeader(IntegrationMessageHeaderAccessor.ACKNOWLEDGMENT_CALLBACK, quittung)
                .build();
    }
}
