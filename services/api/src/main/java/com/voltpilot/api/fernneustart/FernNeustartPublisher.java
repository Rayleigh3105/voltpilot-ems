package com.voltpilot.api.fernneustart;

import com.voltpilot.api.provisioning.BrokerVerbindung;
import jakarta.annotation.PreDestroy;
import java.util.UUID;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Veröffentlicht einen Fern-Neustart-Auftrag NICHT retained, QoS 1, auf {@code ems/{t}/{s}/{d}/v2/fern-neustart}
 * (Muster {@code GeraetesuchePublisher}) - über die authentifizierte Broker-Verbindung der API, die einzige, die
 * Befehle an Boxen veröffentlichen darf. Wird nur vom {@link FernNeustartDienst} gerufen, auf den bestätigten Knopf
 * eines Plattform-Admins; kein Läufer sendet je einen Auftrag.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.provisioning.enabled", havingValue = "true")
public class FernNeustartPublisher implements FernNeustartVersand {

    private static final Logger log = LoggerFactory.getLogger(FernNeustartPublisher.class);

    private final BrokerVerbindung verbindung;

    public FernNeustartPublisher(
            @Value("${voltpilot.provisioning.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.provisioning.username:}") String username,
            @Value("${voltpilot.provisioning.password:}") String password) {
        this.verbindung = new BrokerVerbindung(log, "fern-neustart", brokerUrl,
                "voltpilot-api-fern-neustart-" + UUID.randomUUID(), true, username, password, null, null);
    }

    /** Stößt den Erstaufbau nur an (wie {@code GeraetesuchePublisher#start}). */
    @EventListener(ContextRefreshedEvent.class)
    public void start() {
        verbindung.sicherstellen();
    }

    @Override
    public synchronized boolean senden(String topic, byte[] nutzlast) {
        try {
            MqttMessage message = new MqttMessage(nutzlast);
            message.setQos(1);
            message.setRetained(false);
            verbindung.verbundenerClient().publish(topic, message).waitForCompletion(BrokerVerbindung.ZEITGRENZE_MS);
            log.info("published fern-neustart to {}", topic);
            return true;
        } catch (Exception e) {
            log.warn("could not publish fern-neustart to {}: {} (bleibt ungesendet)", topic, e.getMessage());
            return false;
        }
    }

    @PreDestroy
    public void close() {
        verbindung.schliessen();
    }
}
