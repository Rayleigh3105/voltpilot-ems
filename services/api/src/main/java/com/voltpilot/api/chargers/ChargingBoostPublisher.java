package com.voltpilot.api.chargers;

import com.fasterxml.jackson.core.io.JsonStringEncoder;
import com.voltpilot.api.provisioning.BrokerVerbindung;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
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
 * Der Verteilweg der Übersteuerung „Jetzt voll laden": NICHT-RETAINED (QoS1)
 * auf {@code ems/{t}/{s}/{d}/v2/charging-boost} (Kontrakt
 * {@code docs/contracts/mqtt-charging-boost.schema.json}).
 *
 * <p><b>⚠ NICHT-RETAINED ist die tragende Entscheidung</b> - und der Grund, aus
 * dem dies ein EIGENER Publisher neben {@link ChargingConfigPublisher} ist: eine
 * retained Nachricht wird bei JEDEM Verbindungsaufbau erneut zugestellt, eine
 * Einmal-Übersteuerung wäre damit keine (sie setzte ein Fahrzeug beliebig oft
 * erneut auf Netzstrom). Dieselbe Trennung wie zwischen der OTA-Zuweisung
 * (retained) und der OTA-Freigabe (nicht retained).
 *
 * <p><b>Die zweite Hälfte ist {@code requested_at}</b>: die Box hält eine
 * dauerhafte Sitzung, der Broker darf also NACHLIEFERN. Das Gerät nimmt diesen
 * Stempel als Beginn seines Fensters, also ist eine nachgelieferte Nachricht bei
 * der Ankunft bereits abgelaufen und wird verworfen.
 *
 * <p><b>Sie ist keine Grenze.</b> Sie nimmt EINEN laufenden Ladevorgang von der
 * Quellen-Politik aus; Anschlussgrenze, Sicherheitsabstand, §14a, Vorrang und
 * das in der Säule hinterlegte Ausfall-Profil binden ihn danach unverändert -
 * und die Priorität aller anderen Ladevorgänge bleibt, wie sie ist.
 *
 * <p><b>NICHT best-effort</b>, anders als der Konfigurations-Push: die Nachricht
 * IST die Freigabe. Geht sie nicht hinaus, darf keine Zusage entstehen - der
 * Aufrufer meldet das ehrlich (dieselbe Regel wie beim Register-Schreiben).
 * Reitet auf demselben Broker-Schalter wie die Provisionierung.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.provisioning.enabled", havingValue = "true")
public class ChargingBoostPublisher {

    private static final Logger log = LoggerFactory.getLogger(ChargingBoostPublisher.class);

    private final String brokerUrl;
    private final String username;
    private final String password;

    private final BrokerVerbindung verbindung;

    private com.voltpilot.api.modul.ModulSperre modulSperre;

    /** VOE-156: ein Boost-Start braucht, was die Wallbox im Paket des Kunden braucht. Ohne Spring gilt alles. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setModulSperre(com.voltpilot.api.modul.ModulSperre modulSperre) {
        this.modulSperre = modulSperre;
    }

    public ChargingBoostPublisher(
            @Value("${voltpilot.provisioning.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.provisioning.username:}") String username,
            @Value("${voltpilot.provisioning.password:}") String password) {
        this.brokerUrl = brokerUrl;
        this.username = username;
        this.password = password;
        this.verbindung = new BrokerVerbindung(log, "charging boost", brokerUrl,
                "voltpilot-api-chargingboost-" + UUID.randomUUID(), true, username, password, null, null);
    }

    /**
     * Stößt den Erstaufbau beim Start nur AN, blockiert den Start-Thread nie (Review-Fix: ein beim api-Start
     * fehlender Broker hätte den Start sonst um bis zu {@link BrokerVerbindung#ZEITGRENZE_MS} je Weg verlängert -
     * Risiko einer Neustart-Schleife der {@code startupProbe}). Der erste Versand wartet dafür selbst begrenzt auf
     * den Erstaufbau ({@link BrokerVerbindung#verbundenerClient()}, wie vor der Migration das synchrone
     * {@code MqttClient.connect()}); danach wartet kein Senden mehr auf die Verbindung, und Paho verbindet selbst
     * neu.
     */
    @EventListener(ContextRefreshedEvent.class)
    public void start() {
        verbindung.sicherstellen();
    }

    /** Das Übersteuerungs-Topic eines Geräts (v2/#-Teilbaum, D-2). */
    public static String boostTopic(UUID tenantId, UUID siteId, UUID deviceId) {
        return "ems/" + tenantId + "/" + siteId + "/" + deviceId + "/v2/charging-boost";
    }

    /**
     * Schickt EINE Übersteuerung (oder ihre Rücknahme) an ein Gerät.
     *
     * @return false, wenn der Broker nicht erreichbar war - dann gibt es keine
     *         Freigabe, und der Aufrufer sagt das
     */
    public synchronized boolean publish(UUID tenantId, UUID siteId, UUID deviceId,
            String chargePointId, int connectorId, Integer minutes, boolean untilUnplug,
            boolean cancel, boolean pause, String actor, Instant requestedAt) {
        if (!cancel && !pause && modulSperre != null
                && !modulSperre.darfSteuern(tenantId, com.voltpilot.api.modul.ZielArt.WALLBOX)) {
            return false; // ein Start außerhalb des Pakets; Rücknahme und Pause gehen immer
        }
        String topic = boostTopic(tenantId, siteId, deviceId);
        byte[] payload = document(tenantId, siteId, deviceId, chargePointId, connectorId, minutes,
                untilUnplug, cancel, pause, actor, requestedAt);
        try {
            MqttMessage message = new MqttMessage(payload);
            message.setQos(1);
            message.setRetained(false);
            verbindung.verbundenerClient().publish(topic, message).waitForCompletion(BrokerVerbindung.ZEITGRENZE_MS);
            log.info("published charging boost ({}#{}, pause={}, cancel={}) to {}", chargePointId,
                    connectorId, pause, cancel, topic);
            return true;
        } catch (Exception e) {
            log.warn("could not publish charging boost to {}: {}", topic, e.getMessage());
            return false;
        }
    }

    /** Baut den Umschlag von Hand - dieselbe Klasse Nachricht wie die OTA-Freigabe. */
    static byte[] document(UUID tenantId, UUID siteId, UUID deviceId, String chargePointId,
            int connectorId, Integer minutes, boolean untilUnplug, boolean cancel, boolean pause,
            String actor, Instant requestedAt) {
        StringBuilder sb = new StringBuilder(256);
        sb.append("{\"schema_version\":\"1.0\"")
                .append(",\"tenant_id\":\"").append(tenantId).append('"')
                .append(",\"site_id\":\"").append(siteId).append('"')
                .append(",\"device_id\":\"").append(deviceId).append('"')
                .append(",\"charge_point_id\":\"").append(esc(chargePointId)).append('"')
                .append(",\"connector_id\":").append(connectorId);
        // ⚠ `action` reist NUR für die zweite Richtung mit. ABWESEND heißt „voll",
        // und genau das ist die Kompatibilitäts-Zusage: eine Box, die das Feld
        // nicht kennt, überliest es und erteilt exakt den Boost von vorher -
        // hätten wir es immer gesendet, wäre der Beweis dafür weg.
        if (pause) {
            sb.append(",\"action\":\"pause\"");
        }
        if (minutes != null) {
            sb.append(",\"minutes\":").append(minutes.intValue());
        }
        // ⚠ `until_unplug` reist NUR für die Wahl „bis Abstecken" (Audit W-10):
        // ohne das Feld bleibt das Dokument zeichengleich wie vorher, und ein
        // Aufrufer ohne Minuten meint weiter den 4-Stunden-Deckel.
        if (untilUnplug) {
            sb.append(",\"until_unplug\":true");
        }
        if (cancel) {
            sb.append(",\"cancel\":true");
        }
        sb.append(",\"requested_at\":\"").append(requestedAt).append('"');
        if (actor != null && !actor.isBlank()) {
            sb.append(",\"actor\":\"").append(esc(actor)).append('"');
        }
        return sb.append('}').toString().getBytes(StandardCharsets.UTF_8);
    }

    private static String esc(String v) {
        return v == null ? "" : new String(JsonStringEncoder.getInstance().quoteAsString(v));
    }

    @PreDestroy
    public void close() {
        verbindung.schliessen();
    }
}
