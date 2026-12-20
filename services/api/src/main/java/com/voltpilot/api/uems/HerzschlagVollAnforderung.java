package com.voltpilot.api.uems;

import com.voltpilot.api.provisioning.BrokerVerbindung;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Bittet eine Box um einen vollen Herzschlag ({@code ems/{t}/{s}/{d}/v2/status-anforderung}, nicht retained,
 * QoS 1, Vertrag {@code docs/contracts/mqtt-status-bloecke.md}).
 *
 * <p>Wann: ein Teil-Herzschlag kommt von einer Box, von der dieser Prozess noch keinen vollen sah. Das ist nach
 * jedem Start und jeder Neubereitstellung der API der Fall: die Datenbank hält zwar den letzten Stand, aber ein neues
 * Feld, das die neue Fassung liest, steht darin erst nach dem nächsten vollen Schlag - sonst nach spätestens 15
 * Minuten. Höchstens eine Bitte je Box und Minute, damit eine Box, die nicht antwortet, nicht bestürmt wird.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.provisioning.enabled", havingValue = "true")
public class HerzschlagVollAnforderung {

    private static final Logger log = LoggerFactory.getLogger(HerzschlagVollAnforderung.class);
    static final Duration MINDESTABSTAND = Duration.ofMinutes(1);

    private final BrokerVerbindung verbindung;
    private final Clock uhr;
    private final java.util.concurrent.ExecutorService versand = java.util.concurrent.Executors
            .newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "status-anforderung");
                t.setDaemon(true);
                return t;
            });
    private final Set<UUID> vollGesehen = ConcurrentHashMap.newKeySet();
    private final Map<UUID, Instant> zuletztGefragt = new ConcurrentHashMap<>();

    @Autowired
    public HerzschlagVollAnforderung(
            @Value("${voltpilot.provisioning.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.provisioning.username:}") String username,
            @Value("${voltpilot.provisioning.password:}") String password) {
        this(new BrokerVerbindung(log, "status-anforderung", brokerUrl,
                "voltpilot-api-status-anforderung-" + UUID.randomUUID(), true, username, password, null, null),
                Clock.systemUTC());
    }

    HerzschlagVollAnforderung(BrokerVerbindung verbindung, Clock uhr) {
        this.verbindung = verbindung;
        this.uhr = uhr;
    }

    @EventListener(ContextRefreshedEvent.class)
    public void start() {
        verbindung.sicherstellen();
    }

    /** Ein Herzschlag dieser Box ist angekommen; {@code teil}: er ließ unveränderte Blöcke weg. */
    public void herzschlag(UUID tenantId, UUID siteId, UUID deviceId, boolean teil) {
        if (!teil) {
            vollGesehen.add(deviceId);
            return;
        }
        if (vollGesehen.contains(deviceId)) {
            return;
        }
        Instant jetzt = uhr.instant();
        Instant vorher = zuletztGefragt.get(deviceId);
        if (vorher != null && Duration.between(vorher, jetzt).compareTo(MINDESTABSTAND) < 0) {
            return;
        }
        zuletztGefragt.put(deviceId, jetzt);
        String topic = "ems/" + tenantId + "/" + siteId + "/" + deviceId + "/v2/status-anforderung";
        // Das Senden wartet auf den Broker; der Herzschlag-Empfang wartet nicht darauf.
        versand.execute(() -> senden(topic));
    }

    boolean senden(String topic) {
        try {
            MqttMessage message = new MqttMessage("{\"schema_version\":\"1.0\"}".getBytes(StandardCharsets.UTF_8));
            message.setQos(1);
            message.setRetained(false);
            verbindung.verbundenerClient().publish(topic, message).waitForCompletion(BrokerVerbindung.ZEITGRENZE_MS);
            return true;
        } catch (Exception e) {
            // Ohne Bitte kommt der volle Schlag nach spätestens 15 Minuten von selbst.
            log.warn("could not publish status-anforderung to {}: {}", topic, e.getMessage());
            return false;
        }
    }

    @PreDestroy
    public void close() {
        versand.shutdownNow();
        verbindung.schliessen();
    }
}
