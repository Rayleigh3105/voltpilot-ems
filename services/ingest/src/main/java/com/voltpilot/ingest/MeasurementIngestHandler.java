package com.voltpilot.ingest;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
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
 * {@code measurement-samples} → {@code measurements.raw} + {@code events.raw} (UEMS AP-07 IP-5):
 * die angenommenen Samples gehen weiter, jede Ablehnung (Vertragsverstoß, Uhr vor, zu alt) wird
 * gebündelt als Ereignis der Datenannahme festgehalten — nicht nur als Log. Quittiert wird die
 * QoS-1-Zustellung erst, wenn Redpanda ALLE Sendungen bestätigt hat ({@link BestaetigterVersand}).
 * Fehlt das Topic
 * {@code events.raw}, sendet {@link EventsRawProducer} keine Ereignisse (nur Log + Zähler) — dann
 * wird nach den Messwerten quittiert, der Messwert-Weg wartet nie auf {@code events.raw}.
 *
 * <p>Auf {@link IngestMetriken} zaehlt nur ein ABGEWIESENER Umschlag als {@code verworfen}.
 * Abgelehnte Samples eines angenommenen Umschlags tun das nicht - sie gehen als Ereignis heraus.
 * Kann Redpanda nicht, wird nichts verworfen und nichts quittiert, sondern wiederholt.
 */
@Component
public class MeasurementIngestHandler {
    private static final Logger log = LoggerFactory.getLogger(MeasurementIngestHandler.class);
    private final MeasurementSamplesValidator validator;
    private final ObjectMapper mapper;
    private final KafkaTemplate<String, String> kafka;
    private final String topic;
    private final EventsRawProducer ereignisse;
    private final Clock clock;
    private final IngestMetriken metriken;
    private final BestaetigterVersand versand;
    private BeendeteKundenbereiche beendete;

    public MeasurementIngestHandler(MeasurementSamplesValidator validator, ObjectMapper mapper,
            KafkaTemplate<String, String> kafka,
            @Value("${voltpilot.redpanda.measurements-topic:measurements.raw}") String topic,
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

    @ServiceActivator(inputChannel = MqttMeasurementIngestConfig.CHANNEL)
    public void handle(Message<String> message,
            @Header(MqttHeaders.RECEIVED_TOPIC) String mqttTopic) {
        versand.verarbeiten(IngestMetriken.MEASUREMENTS, message, () -> sendungen(message.getPayload(), mqttTopic));
    }

    private List<BestaetigterVersand.Sendung> sendungen(String payload, String mqttTopic) {
        Instant eingang = clock.instant();
        metriken.angenommen(IngestMetriken.MEASUREMENTS);
        if (beendete != null && beendete.beendet(mqttTopic)) {
            // UEMS AP-20 IP-16: ein beendeter Kundenbereich nimmt nichts mehr an - gezaehlt, nicht gemeldet.
            metriken.verworfen(IngestMetriken.MEASUREMENTS, IngestMetriken.KUNDENBEREICH_BEENDET);
            return List.of();
        }
        List<BestaetigterVersand.Sendung> sendungen = new ArrayList<>();
        try {
            Annahme<MeasurementRawEvent> annahme = validator.annehmen(mqttTopic, payload, eingang);
            MeasurementRawEvent event = annahme.weiter();
            if (event != null) {
                String json = mapper.writeValueAsString(event);
                sendungen.add(() -> kafka.send(topic, event.kafkaKey(), json).thenRun(() ->
                        metriken.schreibzugBestaetigt(IngestMetriken.MEASUREMENTS, clock.instant())));
                metriken.weitergereicht(IngestMetriken.MEASUREMENTS);
            }
            if (!annahme.ablehnungen().isEmpty()) {
                log.warn("refused measurement samples on {}: {}", mqttTopic, annahme.ablehnungen());
                sendungen.addAll(ereignisse.sendungen(
                        EventsRawEvent.ablehnungen(annahme, mqttTopic, payload, eingang)));
            }
        } catch (UmschlagAbgewiesen e) {
            metriken.verworfen(IngestMetriken.MEASUREMENTS, IngestMetriken.grundVon(e));
            log.warn("rejected measurement samples on {}: {}", mqttTopic, e.getMessage());
            sendungen.addAll(ereignisse.sendungen(
                    EventsRawEvent.abweisung(e, mqttTopic, payload, eingang).stream().toList()));
        } catch (JsonProcessingException e) {
            metriken.verworfen(IngestMetriken.MEASUREMENTS, IngestMetriken.SERIALISIERUNG);
            log.error("cannot serialize measurement event from {}", mqttTopic, e);
        }
        return sendungen;
    }
}
