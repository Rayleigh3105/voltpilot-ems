package com.voltpilot.ingest;

import java.time.Duration;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import org.springframework.integration.IntegrationMessageHeaderAccessor;
import org.springframework.integration.acks.SimpleAcknowledgment;
import org.springframework.messaging.Message;
import org.springframework.messaging.support.MessageBuilder;

/** Der Versand ohne eigenen Faden: {@code handle} kehrt erst zurück, wenn der erste Versuch gelaufen ist. */
final class SofortVersand {

    private SofortVersand() {}

    /** Eine Nachricht mit ihrer Quittung, wie der MQTT-Adapter sie hereinreicht. */
    static Message<String> nachricht(String payload, SimpleAcknowledgment quittung) {
        return MessageBuilder.withPayload(payload)
                .setHeader(IntegrationMessageHeaderAccessor.ACKNOWLEDGMENT_CALLBACK, quittung).build();
    }

    static BestaetigterVersand mit(IngestMetriken metriken) {
        return mit(metriken, Duration.ofMillis(20));
    }

    static BestaetigterVersand mit(IngestMetriken metriken, Duration pauseStart) {
        ScheduledThreadPoolExecutor faden = new ScheduledThreadPoolExecutor(1, r -> {
            Thread t = new Thread(r, "versand-test");
            t.setDaemon(true);
            return t;
        }) {
            @Override
            public void execute(Runnable r) {
                r.run();
            }
        };
        return new BestaetigterVersand(metriken, faden, pauseStart);
    }
}
