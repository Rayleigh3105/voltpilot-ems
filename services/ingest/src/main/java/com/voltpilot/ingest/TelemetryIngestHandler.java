package com.voltpilot.ingest;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.integration.annotation.ServiceActivator;
import org.springframework.integration.mqtt.support.MqttHeaders;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.messaging.Message;
import org.springframework.messaging.handler.annotation.Header;
import org.springframework.stereotype.Component;

/**
 * Second hop of the ingest pipe: takes each validated MQTT telemetry message and
 * produces a {@code telemetry.raw} event to Redpanda, keyed by
 * {@code {tenant_id}:{site_id}} so a site's samples land on one partition and
 * stay ordered for the writer.
 *
 * <p>Malformed messages ({@link InvalidTelemetryException} or serialization
 * failures) are logged, acknowledged and skipped - never rethrown - so one bad
 * payload cannot stall or crash the ingest stream. A good message is acknowledged
 * only once Redpanda has it ({@link BestaetigterVersand}); until then EMQX keeps it.
 *
 * <p>Jede dieser Stellen zaehlt seither auch auf {@link IngestMetriken} — das Verwerfverhalten
 * selbst ist unveraendert, es ist nur abholbar geworden. Das ist der Kernweg der steuernden
 * Bestandsanlagen; hier still zu verlieren war die teuerste der vier Luecken.
 */
@Component
public class TelemetryIngestHandler {

    private static final Logger log = LoggerFactory.getLogger(TelemetryIngestHandler.class);

    private final TelemetryValidator validator;
    private final ObjectMapper mapper;
    private final KafkaTemplate<String, String> kafka;
    private final String topic;
    private final Clock clock;
    private final IngestMetriken metriken;
    private final BestaetigterVersand versand;
    private BeendeteKundenbereiche beendete;

    public TelemetryIngestHandler(
            TelemetryValidator validator,
            ObjectMapper mapper,
            KafkaTemplate<String, String> kafka,
            @Value("${voltpilot.redpanda.telemetry-topic:telemetry.raw}") String topic,
            Clock clock,
            IngestMetriken metriken,
            BestaetigterVersand versand) {
        this.validator = validator;
        this.mapper = mapper;
        this.kafka = kafka;
        this.topic = topic;
        this.clock = clock;
        this.metriken = metriken;
        this.versand = versand;
    }

    /** UEMS AP-20 IP-16 - fehlt die Sperre (abgeschaltet, Tests), nimmt der Strom alles an wie vorher. */
    @Autowired(required = false)
    void setBeendeteKundenbereiche(BeendeteKundenbereiche beendete) {
        this.beendete = beendete;
    }

    @ServiceActivator(inputChannel = MqttIngestConfig.INBOUND_CHANNEL)
    public void handle(Message<String> message, @Header(MqttHeaders.RECEIVED_TOPIC) String mqttTopic) {
        versand.verarbeiten(IngestMetriken.TELEMETRY, message, () -> sendungen(message.getPayload(), mqttTopic));
    }

    private List<BestaetigterVersand.Sendung> sendungen(String payload, String mqttTopic) {
        metriken.angenommen(IngestMetriken.TELEMETRY);
        if (beendete != null && beendete.beendet(mqttTopic)) {
            // UEMS AP-20 IP-16: ein beendeter Kundenbereich nimmt nichts mehr an - gezaehlt, nicht gemeldet.
            metriken.verworfen(IngestMetriken.TELEMETRY, IngestMetriken.KUNDENBEREICH_BEENDET);
            return List.of();
        }
        TelemetryRawEvent event;
        try {
            event = validator.toEvent(mqttTopic, payload, clock.instant());
        } catch (MesszeitAbgewiesen e) {
            metriken.verworfen(IngestMetriken.TELEMETRY, IngestMetriken.MESSZEIT);
            log.warn("Dropping telemetry with implausible time on '{}': {}", mqttTopic, e.getMessage());
            return List.of();
        } catch (InvalidTelemetryException e) {
            // Der v1-Validator wirft EINE Ausnahmeart fuer unlesbares JSON, fehlende Pflichtfelder
            // UND eine Topic-Abweichung; ohne Grund-Kennung bleibt hier nur das grobe Label.
            metriken.verworfen(IngestMetriken.TELEMETRY, IngestMetriken.UNGUELTIG);
            log.warn("Dropping malformed telemetry on '{}': {}", mqttTopic, e.getMessage());
            return List.of();
        }

        final String json;
        try {
            json = mapper.writeValueAsString(event);
        } catch (Exception e) {
            metriken.verworfen(IngestMetriken.TELEMETRY, IngestMetriken.SERIALISIERUNG);
            log.warn("Failed to serialize telemetry.raw event from '{}': {}", mqttTopic, e.getMessage());
            return List.of();
        }

        metriken.weitergereicht(IngestMetriken.TELEMETRY);
        if (log.isDebugEnabled()) {
            log.debug("Ingested telemetry {} -> {} (event_id={})", event.kafkaKey(), topic, event.event_id());
        }
        return List.of(() -> kafka.send(topic, event.kafkaKey(), json)
                .thenRun(() -> metriken.schreibzugBestaetigt(IngestMetriken.TELEMETRY, clock.instant())));
    }
}
