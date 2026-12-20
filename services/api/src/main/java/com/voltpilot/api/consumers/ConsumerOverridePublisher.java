package com.voltpilot.api.consumers;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.provisioning.BrokerVerbindung;
import jakarta.annotation.PreDestroy;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Pushes a MANUAL consumer override to the edge (Inkrement 5 / §11 + §14.13). It
 * publishes a NON-RETAINED desired envelope on {@code ems/{t}/{s}/{d}/v2/desired}
 * (the v2/# ACL subtree, no broker change); the edge forwards it to the local
 * bus desired path where the arbiter clamps + enforces the bounded TTL. The
 * override rides the EXISTING desired-override way exactly (Source local-ui,
 * class flow, override - above the market plan, below contract/grid/safety);
 * Deckel/TTL are the arbiter's, unchanged.
 *
 * <p>NON-retained is load-bearing (§16): a manual override must never be
 * revived as an immortal retained wish. "Automatik fortsetzen" publishes a
 * withdrawal envelope ({@code withdraw:true}) so the plan/automation re-takes at
 * once, without waiting out the TTL.
 *
 * <p>Best-effort by design (like {@link com.voltpilot.api.provisioning.ProvisioningPublisher}):
 * a publish failure is logged, never thrown - the override record + audit stand,
 * and the SERVICE reports honestly whether the push went out. Disabled unless
 * the provisioning broker is configured; both composes enable it.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.provisioning.enabled", havingValue = "true")
public class ConsumerOverridePublisher {

    private static final Logger log = LoggerFactory.getLogger(ConsumerOverridePublisher.class);

    private final String brokerUrl;
    private final String username;
    private final String password;
    private final ObjectMapper mapper = new ObjectMapper();
    private final BrokerVerbindung verbindung;

    public ConsumerOverridePublisher(
            @Value("${voltpilot.provisioning.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.provisioning.username:}") String username,
            @Value("${voltpilot.provisioning.password:}") String password) {
        this.brokerUrl = brokerUrl;
        this.username = username;
        this.password = password;
        this.verbindung = new BrokerVerbindung(log, "consumer override", brokerUrl,
                "voltpilot-api-override-" + UUID.randomUUID(), true, username, password, null, null);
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

    private static String topic(UUID tenantId, UUID siteId, UUID deviceId) {
        return "ems/" + tenantId + "/" + siteId + "/" + deviceId + "/v2/desired";
    }

    /**
     * Publish the manual override desired. {@code onOff} XOR {@code setpointKw}
     * (a start's command); a stop passes {@code onOff=false}. Returns whether the
     * publish went out.
     */
    public boolean publishOverride(UUID tenantId, UUID siteId, UUID deviceId, UUID entityId,
            Boolean onOff, BigDecimal setpointKw, int ttlSeconds, Instant now) {
        return publishOverride(tenantId, siteId, deviceId, entityId, onOff, setpointKw, ttlSeconds, now,
                zeitKennung(entityId, now));
    }

    /**
     * Wie oben, mit der {@code request_id}, die der Aufrufer vergibt - beim Handeingriff an einem Verbraucher die
     * Kennung seiner Schaltspur ({@link SchaltSpur#requestId}), unter der eine Box ab dem Release mit Schaltspur
     * ihre eigenen Zeitpunkte zurückmeldet. Der Vertrag kennt die request_id als die eine Korrelation je
     * Aussendung (edge-desired.schema.json); jede Box behandelt sie als undurchsichtige Zeichenkette.
     */
    public boolean publishOverride(UUID tenantId, UUID siteId, UUID deviceId, UUID entityId,
            Boolean onOff, BigDecimal setpointKw, int ttlSeconds, Instant now, String requestId) {
        // Anhalten ist "aus" am Schaltgerät und 0 kW am Gerät mit Sollwert.
        boolean haltAn = Boolean.FALSE.equals(onOff)
                || onOff == null && setpointKw != null && setpointKw.signum() == 0;
        if (!haltAn && !paketTraegt(tenantId, entityId)) {
            return false; // ein Start an einem Gerät außerhalb des Pakets; das Anhalten geht immer
        }
        return publish(tenantId, siteId, deviceId,
                envelope(entityId, onOff, setpointKw, null, ttlSeconds, now, requestId).toString(), entityId);
    }

    /**
     * The manual per-phase switch of a heating rod (heizstab-shelly.md "Handeingriff je Phase"):
     * the setpoint (the kW of the stage with that many outputs) PLUS {@code command.outputs}, the
     * channel numbers to run. Only for a box that reports {@code heizstab_phasen}; any other box
     * gets the plain setpoint and picks the outputs itself.
     */
    public boolean publishPhasenOverride(UUID tenantId, UUID siteId, UUID deviceId, UUID entityId,
            BigDecimal setpointKw, java.util.List<Integer> outputs, int ttlSeconds, Instant now) {
        return publishPhasenOverride(tenantId, siteId, deviceId, entityId, setpointKw, outputs, ttlSeconds, now,
                zeitKennung(entityId, now));
    }

    /** Wie oben, mit der request_id der Schaltspur (siehe {@link #publishOverride(UUID, UUID, UUID, UUID, Boolean, BigDecimal, int, Instant, String)}). */
    public boolean publishPhasenOverride(UUID tenantId, UUID siteId, UUID deviceId, UUID entityId,
            BigDecimal setpointKw, java.util.List<Integer> outputs, int ttlSeconds, Instant now, String requestId) {
        if (!paketTraegt(tenantId, entityId)) {
            return false;
        }
        return publish(tenantId, siteId, deviceId,
                envelope(entityId, null, setpointKw, outputs, ttlSeconds, now, requestId).toString(), entityId);
    }

    private com.voltpilot.api.modul.ModulSperre modulSperre;

    /** VOE-156: ein Handeingriff-Start an einem Gerät, das das Paket nicht trägt, geht nicht hinaus. Ohne Spring gilt alles. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setModulSperre(com.voltpilot.api.modul.ModulSperre modulSperre) {
        this.modulSperre = modulSperre;
    }

    private boolean paketTraegt(UUID tenantId, UUID entityId) {
        return modulSperre == null || modulSperre.darfEntitaetSteuern(tenantId, entityId);
    }

    /** Die request_id vor der Schaltspur: Entität und Sekunde (der Weg der Speicher-Eingriffe bis heute). */
    private static String zeitKennung(UUID entityId, Instant now) {
        return "override:" + entityId + ":" + now.getEpochSecond();
    }

    /** Der gemeinsame Kopf jedes Handeingriffs: Quelle local-ui, Klasse flow mit override, gebundener TTL. */
    private static ObjectNode kopf(ObjectMapper mapper, UUID entityId, int ttlSeconds, Instant now, String requestId) {
        ObjectNode env = mapper.createObjectNode();
        env.put("schema_version", "1.0");
        env.put("entity_id", entityId.toString());
        env.put("request_id", requestId);
        ObjectNode source = env.putObject("source");
        source.put("kind", "local-ui");
        env.put("priority", "flow");
        env.put("override", true);
        env.put("ttl_s", ttlSeconds);
        env.put("issued_at", now.toString());
        return env;
    }

    private ObjectNode envelope(UUID entityId, Boolean onOff, BigDecimal setpointKw,
            java.util.List<Integer> outputs, int ttlSeconds, Instant now, String requestId) {
        ObjectNode env = kopf(mapper, entityId, ttlSeconds, now, requestId);
        ObjectNode command = env.putObject("command");
        if (setpointKw != null) {
            command.put("type", "setpoint_kw");
            command.put("value", setpointKw);
            if (outputs != null && !outputs.isEmpty()) {
                outputs.forEach(command.putArray("outputs")::add);
            }
        } else {
            command.put("type", "on_off");
            command.put("value", onOff != null && onOff);
        }
        return env;
    }

    /**
     * Die Grenze von Hand an einer Anlagensteuerung ({@code docs/contracts/v2/koppelbild.md} §15, Vektoren {@code
     * override-vectors.json} Block {@code grenze_auftrag}): derselbe Umschlag mit dem Kommando {@code limit_kw}. Nur an
     * eine Box mit der Fähigkeit {@code koppel_hand}; eine ältere verwirft ihn still.
     */
    public boolean publishGrenze(UUID tenantId, UUID siteId, UUID deviceId, UUID entityId, BigDecimal limitKw,
            int ttlSeconds, Instant now) {
        return publish(tenantId, siteId, deviceId,
                grenzeUmschlag(mapper, entityId, limitKw, ttlSeconds, now).toString(), entityId);
    }

    public static ObjectNode grenzeUmschlag(ObjectMapper mapper, UUID entityId, BigDecimal limitKw, int ttlSeconds,
            Instant now) {
        ObjectNode env = kopf(mapper, entityId, ttlSeconds, now, zeitKennung(entityId, now));
        ObjectNode command = env.putObject("command");
        command.put("type", "limit_kw");
        command.put("value", limitKw);
        return env;
    }

    /** Publish the withdrawal so the plan/automation re-takes at once ("Automatik fortsetzen"). */
    public boolean publishWithdraw(UUID tenantId, UUID siteId, UUID deviceId, UUID entityId) {
        return publishWithdraw(tenantId, siteId, deviceId, entityId, null);
    }

    /**
     * Wie oben; {@code requestId} (nicht null) trägt die Kennung der Schaltspur von „Automatik fortsetzen“ mit. Eine
     * Box vor der Schaltspur liest im Rücknahme-Umschlag nur {@code entity_id} und {@code withdraw} und überliest das
     * Feld.
     */
    public boolean publishWithdraw(UUID tenantId, UUID siteId, UUID deviceId, UUID entityId, String requestId) {
        ObjectNode env = mapper.createObjectNode();
        env.put("entity_id", entityId.toString());
        env.put("withdraw", true);
        if (requestId != null) {
            env.put("request_id", requestId);
        }
        return publish(tenantId, siteId, deviceId, env.toString(), entityId);
    }

    private boolean publish(UUID tenantId, UUID siteId, UUID deviceId, String payload,
            UUID entityId) {
        try {
            verbindung.verbundenerClient()
                    .publish(topic(tenantId, siteId, deviceId), payload.getBytes(StandardCharsets.UTF_8), 1, false)
                    .waitForCompletion(BrokerVerbindung.ZEITGRENZE_MS);
            return true;
        } catch (Exception e) {
            log.warn("Could not publish consumer override for entity {} (device {}): {}", entityId,
                    deviceId, e.getMessage());
            return false;
        }
    }

    @PreDestroy
    public void close() {
        verbindung.schliessen();
    }
}
