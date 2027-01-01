package com.voltpilot.writer;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/**
 * Consumes {@code telemetry.raw} from Redpanda and writes each event to the
 * TimescaleDB hypertable via {@link TelemetryWriteRepository}.
 *
 * <p>Error policy:
 * <ul>
 *   <li><b>Poison message</b> (unparseable JSON / wrong shape): logged and
 *       skipped so the offset advances - a bad record cannot wedge the consumer.</li>
 *   <li><b>Write failure</b>: the exception propagates and {@link WriterFehlerbehandlung}
 *       decides - wait and retry for as long as the database is away (the offset stays put,
 *       nothing is skipped), or set one unwritable record aside. Both inserts (the v1 row
 *       and the v2 fan-out) are idempotent, so a retry cannot double-write.</li>
 * </ul>
 */
@Component
public class TelemetryRawConsumer {

    private static final Logger log = LoggerFactory.getLogger(TelemetryRawConsumer.class);

    private final ObjectMapper mapper;
    private final TelemetryWriteRepository repository;
    private final ComposedEntityFanout fanout;
    private final WriterVerwerfMetriken verworfen;

    public TelemetryRawConsumer(ObjectMapper mapper, TelemetryWriteRepository repository,
            ComposedEntityFanout fanout, WriterVerwerfMetriken verworfen) {
        this.mapper = mapper;
        this.repository = repository;
        this.fanout = fanout;
        this.verworfen = verworfen;
    }

    @KafkaListener(
            topics = "${voltpilot.redpanda.telemetry-topic:telemetry.raw}",
            groupId = "${spring.kafka.consumer.group-id:timescale-writer}")
    public void onMessage(String value) {
        TelemetryRawEvent event;
        try {
            event = mapper.readValue(value, TelemetryRawEvent.class);
        } catch (JsonProcessingException e) {
            log.warn("Skipping unparseable telemetry.raw record: {}", e.getMessage());
            verworfen.umschlag("telemetry", WriterVerwerfMetriken.UNLESBAR);
            return;
        }
        if (event.tenant_id() == null || event.site_id() == null
                || event.device_id() == null || event.observed_at() == null) {
            log.warn("Skipping telemetry.raw record missing required identity/timestamp: {}", value);
            verworfen.umschlag("telemetry", WriterVerwerfMetriken.PFLICHTFELD);
            return;
        }

        if (!Messzeitregel.plausibel(event.observed_at(), event.ingested_at())) {
            log.warn("Skipping telemetry.raw record with implausible time {} (device={})",
                    event.observed_at(), event.device_id());
            verworfen.umschlag("telemetry", WriterVerwerfMetriken.MESSZEIT);
            return;
        }

        boolean inserted = repository.insert(event);
        // MIG-B1: mirror the sample onto the site's COMPOSED v2 entities, so a
        // migrated plant renders real values before any edge speaks v2. A failure
        // here is NOT swallowed: these rows are the device values the portal shows,
        // and nobody would ever write them again. The retry finds the v1 row already
        // there (a no-op) and only adds what is missing.
        fanout.fanOut(event);
        if (log.isDebugEnabled()) {
            log.debug("{} telemetry row for device={} at {} (tenant={})",
                    inserted ? "Inserted" : "Skipped duplicate",
                    event.device_id(), event.observed_at(), event.tenant_id());
        }
    }
}
