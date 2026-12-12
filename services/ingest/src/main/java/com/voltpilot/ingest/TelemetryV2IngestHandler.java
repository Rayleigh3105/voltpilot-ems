package com.voltpilot.ingest;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.integration.annotation.ServiceActivator;
import org.springframework.integration.mqtt.support.MqttHeaders;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.messaging.Message;
import org.springframework.messaging.handler.annotation.Header;
import org.springframework.stereotype.Component;

/**
 * v2 hop: envelope-validate an inbound mqtt-telemetry-2.0 message and produce
 * the {@code telemetry-v2.raw} event, keyed {@code {tenant}:{site}} (the v1
 * partitioning rule). Malformed messages never crash the stream (they are acked).
 * Everything else is acked only once Redpanda has the event AND every refusal
 * ({@link BestaetigterVersand}); until then EMQX keeps the message. UEMS AP-07 IP-5: a refused
 * value drops only itself, and every refusal - of a value or of the whole
 * envelope - lands as a datenannahme event on {@code events.raw}, not only in
 * the log.
 *
 * <p>Auf {@link IngestMetriken} zaehlt ein abgewiesener Umschlag als {@code verworfen}; abgelehnte
 * TEILWERTE tun das nicht — sie stehen als Ereignis auf {@code events.raw} und sind damit kein
 * stiller Verlust (dieselbe Trennung wie beim Writer, PR 972).
 */
@Component
@ConditionalOnProperty(name = "voltpilot.telemetry-v2.enabled", havingValue = "true",
        matchIfMissing = true)
public class TelemetryV2IngestHandler {

    private static final Logger log = LoggerFactory.getLogger(TelemetryV2IngestHandler.class);

    private final TelemetryV2Validator validator;
    private final ObjectMapper mapper;
    private final KafkaTemplate<String, String> kafka;
    private final String topic;
    private final EventsRawProducer ereignisse;
    private final Clock clock;
    private final IngestMetriken metriken;
    private final BestaetigterVersand versand;
    private BeendeteKundenbereiche beendete;

    public TelemetryV2IngestHandler(TelemetryV2Validator validator, ObjectMapper mapper,
            KafkaTemplate<String, String> kafka,
            @Value("${voltpilot.redpanda.telemetry-v2-topic:telemetry-v2.raw}") String topic,
            EventsRawProducer ereignisse, Clock clock, IngestMetriken metriken,
            BestaetigterVersand versand) {
        this.validator = validator;
        this.mapper = mapper;
        this.kafka = kafka;
        this.topic = topic;
        this.ereignisse = ereignisse;
        this.clock = clock;
        this.metriken = metriken;
        this.versand = versand;
    }

    /** UEMS AP-20 IP-16 - fehlt die Sperre (abgeschaltet, Tests), nimmt der Strom alles an wie vorher. */
    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    @ServiceActivator(inputChannel = MqttIngestV2Config.V2_CHANNEL)
    public void handle(Message<String> message,
            @Header(MqttHeaders.RECEIVED_TOPIC) String mqttTopic) {
        versand.verarbeiten(IngestMetriken.TELEMETRY_V2, message, () -> sendungen(message.getPayload(), mqttTopic));
    }

    private List<BestaetigterVersand.Sendung> sendungen(String payload, String mqttTopic) {
        Instant eingang = clock.instant();
        metriken.angenommen(IngestMetriken.TELEMETRY_V2);
        if (beendete != null && beendete.beendet(mqttTopic)) {
            // UEMS AP-20 IP-16: ein beendeter Kundenbereich nimmt nichts mehr an - gezaehlt, nicht gemeldet.
            metriken.verworfen(IngestMetriken.TELEMETRY_V2, IngestMetriken.KUNDENBEREICH_BEENDET);
            return List.of();
        }
        Annahme<TelemetryV2RawEvent> annahme;
        try {
            annahme = validator.annehmen(mqttTopic, payload, eingang);
        } catch (UmschlagAbgewiesen e) {
            metriken.verworfen(IngestMetriken.TELEMETRY_V2, IngestMetriken.grundVon(e));
            log.warn("rejected v2 telemetry on {}: {}", mqttTopic, e.getMessage());
            return ereignisse.sendungen(
                    EventsRawEvent.abweisung(e, mqttTopic, payload, eingang).stream().toList());
        }
        List<BestaetigterVersand.Sendung> sendungen = new ArrayList<>();
        if (!annahme.ablehnungen().isEmpty()) {
            log.warn("refused v2 telemetry values on {}: {}", mqttTopic, annahme.ablehnungen());
            sendungen.addAll(ereignisse.sendungen(EventsRawEvent.ablehnungen(annahme, mqttTopic, payload, eingang)));
        }
        TelemetryV2RawEvent event = annahme.weiter();
        // event == null: alle Teilwerte abgelehnt, nichts zu senden, aber auch nichts still verloren -
        // die Ablehnungen gehen als Ereignis heraus. Darum dort KEIN verworfen-Zuwachs.
        if (event != null) {
            try {
                String json = mapper.writeValueAsString(event);
                sendungen.add(() -> kafka.send(topic, event.kafkaKey(), json).thenRun(() ->
                        metriken.schreibzugBestaetigt(IngestMetriken.TELEMETRY_V2, clock.instant())));
                metriken.weitergereicht(IngestMetriken.TELEMETRY_V2);
            } catch (Exception e) {
                metriken.verworfen(IngestMetriken.TELEMETRY_V2, IngestMetriken.SERIALISIERUNG);
                log.error("cannot serialize v2 event from {}", mqttTopic, e);
            }
        }
        return sendungen;
    }
}
