package com.voltpilot.writer;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Iterator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/**
 * v2 consumer, NEXT TO the v1 {@link TelemetryRawConsumer} (dual-consume; the
 * v1 path is byte-identical untouched): reads {@code telemetry-v2.raw} events
 * and hands them to the generic per-entity writer. Same posture as v1: poison
 * messages are logged and skipped (offset advances); DB failures re-throw and
 * {@link WriterFehlerbehandlung} retries or sets the record aside - safe because
 * the insert is idempotent per (entity_id, channel, time).
 */
@Component
public class TelemetryV2RawConsumer {

    private static final Logger log = LoggerFactory.getLogger(TelemetryV2RawConsumer.class);

    private final ObjectMapper mapper;
    private final TelemetryV2WriteRepository repository;
    private final WriterVerwerfMetriken verworfen;

    public TelemetryV2RawConsumer(ObjectMapper mapper, TelemetryV2WriteRepository repository,
            WriterVerwerfMetriken verworfen) {
        this.mapper = mapper;
        this.repository = repository;
        this.verworfen = verworfen;
    }

    @KafkaListener(topics = "${voltpilot.redpanda.telemetry-v2-topic:telemetry-v2.raw}",
            groupId = "${spring.kafka.consumer.group-id:timescale-writer}")
    public void onMessage(String value) {
        TelemetryV2RawEvent event;
        try {
            event = mapper.readValue(value, TelemetryV2RawEvent.class);
        } catch (JsonProcessingException e) {
            log.warn("Skipping unparseable telemetry-v2.raw record: {}", e.getMessage());
            verworfen.umschlag("telemetry_v2", WriterVerwerfMetriken.UNLESBAR);
            return;
        }
        if (event.tenant_id() == null || event.site_id() == null || event.device_id() == null
                || event.observed_at() == null || event.entities() == null
                || !event.entities().isObject()) {
            log.warn("Skipping telemetry-v2.raw record with missing identity/entities "
                    + "(event_id={})", event.event_id());
            verworfen.umschlag("telemetry_v2", WriterVerwerfMetriken.PFLICHTFELD);
            return;
        }
        if (!zeitenPlausibel(event)) {
            log.warn("Skipping values with implausible time in telemetry-v2.raw record (device={})",
                    event.device_id());
            verworfen.umschlag("telemetry_v2", WriterVerwerfMetriken.MESSZEIT);
        }
        if (event.entities().isEmpty()) {
            return;
        }
        int rows = repository.insert(event);
        if (log.isDebugEnabled()) {
            log.debug("telemetry-v2.raw event {} -> {} rows", event.event_id(), rows);
        }
    }

    /**
     * Removes what the measurement-time rule refuses, like the ingest: everything on an
     * implausible envelope time, else each entity by its own {@code ts}.
     *
     * @return {@code false} if anything was removed
     */
    private static boolean zeitenPlausibel(TelemetryV2RawEvent event) {
        ObjectNode entities = (ObjectNode) event.entities();
        if (!Messzeitregel.plausibel(event.observed_at(), event.ingested_at())) {
            entities.removeAll();
            return false;
        }
        boolean alle = true;
        for (Iterator<JsonNode> it = entities.elements(); it.hasNext();) {
            Instant ts = TelemetryV2WriteRepository.entityTs(it.next());
            if (ts != null && !Messzeitregel.plausibel(ts, event.ingested_at())) {
                it.remove();
                alle = false;
            }
        }
        return alle;
    }
}
