package com.voltpilot.api.fernneustart;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.kundenbereich.Rueckmeldeweg;
import com.voltpilot.api.provisioning.BrokerVerbindung;
import jakarta.annotation.PreDestroy;
import java.time.Instant;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Empfang der Quittungen {@code …/v2/fern-neustart-quittung} ({@code docs/contracts/v2/mqtt-fern-neustart.md} §4;
 * Muster {@code GeraetesucheListener}), eigener Paho-Client. {@link FernNeustartVertrag#quittung} prüft Topic- und
 * Payload-Identität und das Vokabular; erst dann schreibt der {@link FernNeustartDienst} fort - nur einen Auftrag
 * DIESER Box und Stufe, nur vorwärts.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.provisioning.enabled", havingValue = "true")
public class FernNeustartListener extends Rueckmeldeweg {

    private static final Logger log = LoggerFactory.getLogger(FernNeustartListener.class);
    private static final String QUITTUNG_FILTER = "ems/+/+/+/v2/" + FernNeustartVertrag.TOPIC_QUITTUNG;

    private final FernNeustartDienst dienst;
    private final ObjectMapper mapper;
    /**
     * Feste ID, dauerhafte Sitzung: die Quittung ist NICHT retained, und was die Box sendet, während die api neu
     * startet, hält nur die Sitzung beim Broker - auch die Nachmeldung „ausgeführt“ nach einem Box-Neustart.
     */
    private final BrokerVerbindung verbindung;

    public FernNeustartListener(
            @Value("${voltpilot.provisioning.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.provisioning.username:}") String username,
            @Value("${voltpilot.provisioning.password:}") String password,
            FernNeustartDienst dienst, ObjectMapper mapper) {
        this.dienst = dienst;
        this.mapper = mapper;
        this.verbindung = new BrokerVerbindung(log, "fern-neustart", brokerUrl, "voltpilot-api-fern-neustart", false,
                username, password, (client, quittung) -> client.subscribe(
                        new String[] {QUITTUNG_FILTER}, new int[] {1}, null, quittung),
                this::empfangen);
    }

    @EventListener(ContextRefreshedEvent.class)
    public void start() {
        ensureConnected();
    }

    @Scheduled(fixedDelayString = "${voltpilot.measurements.status-reconnect-ms:5000}",
            initialDelayString = "${voltpilot.measurements.status-reconnect-ms:5000}")
    public void ensureConnected() {
        verbindung.sicherstellen();
    }

    @PreDestroy
    void stop() {
        verbindung.schliessen();
    }

    private void empfangen(String topic, MqttMessage message) {
        try {
            handle(topic, message.getPayload(), Instant.now());
        } catch (Exception e) {
            log.warn("fern-neustart Quittung auf {} verworfen: {}", topic, e.getMessage());
        }
    }

    /** Prüft und übergibt; false = verworfen. */
    public boolean handle(String topic, byte[] payload, Instant empfangenUm) {
        if (kundenbereichBeendet(topic)) return false; // Kundenbereich beendet: verworfen und gezählt
        FernNeustartVertrag.Quittung q = FernNeustartVertrag.quittung(topic, payload, mapper);
        if (q == null) {
            log.warn("fern-neustart: ungültige Quittung auf {}", topic);
            return false;
        }
        return dienst.quittungEmpfangen(q, empfangenUm);
    }
}
