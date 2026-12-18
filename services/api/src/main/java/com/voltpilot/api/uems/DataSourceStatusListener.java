package com.voltpilot.api.uems;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.kundenbereich.Rueckmeldeweg;
import com.voltpilot.api.metrics.GemeinsameSteuerungHerzschlag;
import com.voltpilot.api.metrics.GemeinsameSteuerungUhrMetrik;
import com.voltpilot.api.provisioning.BrokerVerbindung;
import com.voltpilot.api.provisioning.HerzschlagBloecke;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.DeviceDataSourceStatusRepository.Meldung;
import com.voltpilot.api.web.dto.DeviceDto;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Records every valid status-heartbeat arrival for box liveness and ingests the
 * additive {@code data_sources[]} block into the UEMS sink. Old boxes omit the
 * block: their arrival is still recorded, while source callers derive the
 * explicit legacy state „Box meldet noch nicht je Quelle“. Topic and payload
 * identity are checked like in all sibling status listeners.
 *
 * <p>Replica-singleton assumption: like the sibling listeners, this uses one independent MQTT
 * client and relies on the current production topology having exactly one API replica. More API
 * replicas require a shared subscription or leader election before being enabled.
 */
@Component
@ConditionalOnProperty(name = "voltpilot.uems.data-source-status.mqtt-listener-enabled",
        havingValue = "true", matchIfMissing = true)
public class DataSourceStatusListener extends Rueckmeldeweg {

    private static final Logger log = LoggerFactory.getLogger(DataSourceStatusListener.class);
    private static final String STATUS_FILTER = "ems/+/+/+/status";
    private static final int MAX_ENTRIES = 128;

    private final String brokerUrl;
    private final String username;
    private final String password;
    private final DeviceRepository devices;
    private final DeviceDataSourceStatusRepository statuses;
    private final BoxFaehigkeiten capabilities;
    private final Set<String> unknownCapabilities = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final ObjectMapper mapper = new ObjectMapper();
    private final BrokerVerbindung verbindung;
    private Clock uhr = Clock.systemUTC();

    /**
     * AP-15 IP-11: der Halter des Blocks {@code gemeinsame_steuerung} für die Box-Metriken. Nachgereicht
     * statt im Konstruktor, damit kein bestehender Aufrufer sich ändert; ohne ihn (UEMS-Metriken aus,
     * Tests) überliest der Zuhörer den Block wie vor IP-11.
     */
    private GemeinsameSteuerungHerzschlag gemeinsameSteuerung;

    @Autowired(required = false)
    void gemeinsameSteuerung(GemeinsameSteuerungHerzschlag gemeinsameSteuerung) {
        this.gemeinsameSteuerung = gemeinsameSteuerung;
    }

    /** AP-15 IP-11 Rest: Versatz der Box-Uhr; dieselbe Bean exportiert den dauerhaften Ereignisstand. */
    private GemeinsameSteuerungUhrMetrik gemeinsameSteuerungUhr;

    @Autowired(required = false)
    void gemeinsameSteuerungUhr(GemeinsameSteuerungUhrMetrik gemeinsameSteuerungUhr) {
        this.gemeinsameSteuerungUhr = gemeinsameSteuerungUhr;
    }

    /** Testuhr; die Produktionsvorgabe bleibt UTC. */
    void uhrStellen(Clock uhr) {
        this.uhr = uhr;
    }

    /**
     * AP-15 IP-17: die wirksamen Anteile je Box aus demselben Block (Y3, A18). Nachgereicht wie oben; ohne sie
     * (Tests mit eigenem Aufbau) überliest der Zuhörer die Anteile.
     */
    private WirksameAnteileAusHerzschlag wirksameAnteile;

    @Autowired(required = false)
    void wirksameAnteile(WirksameAnteileAusHerzschlag wirksameAnteile) {
        this.wirksameAnteile = wirksameAnteile;
    }

    /**
     * AP-15 IP-22: der Anteils-Verlust je Box und Tag aus demselben Block. Nachgereicht wie oben; ohne ihn (Tests mit
     * eigenem Aufbau) überliest der Zuhörer das Feld.
     */
    private AnteilVerlustAusHerzschlag anteilVerlust;

    @Autowired(required = false)
    void anteilVerlust(AnteilVerlustAusHerzschlag anteilVerlust) {
        this.anteilVerlust = anteilVerlust;
    }

    /**
     * Bittet eine Box um einen vollen Herzschlag, wenn dieser Prozess noch keinen von ihr sah. Nachgereicht wie die
     * übrigen; ohne sie (Tests, Broker-lose Aufbauten) wartet das Portal auf den vollen Schlag in spätestens 15 Minuten.
     */
    private HerzschlagVollAnforderung vollAnforderung;

    @Autowired(required = false)
    void vollAnforderung(HerzschlagVollAnforderung vollAnforderung) {
        this.vollAnforderung = vollAnforderung;
    }

    public DataSourceStatusListener(
            @Value("${voltpilot.provisioning.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.provisioning.username:}") String username,
            @Value("${voltpilot.provisioning.password:}") String password,
            DeviceRepository devices, DeviceDataSourceStatusRepository statuses, BoxFaehigkeiten capabilities) {
        this.brokerUrl = brokerUrl;
        this.username = username;
        this.password = password;
        this.devices = devices;
        this.statuses = statuses;
        this.capabilities = capabilities;
        this.verbindung = new BrokerVerbindung(log, "data-source status", brokerUrl,
                "voltpilot-api-data-sources-" + UUID.randomUUID(), true, username, password,
                (client, quittung) -> client.subscribe(STATUS_FILTER, 1, null, quittung), this::empfangen);
    }

    @EventListener(ContextRefreshedEvent.class)
    public void start() {
        ensureConnected();
    }

    /** Starts the initial connect until the first one succeeds; from then on only Paho reconnects. */
    @Scheduled(fixedDelayString = "${voltpilot.mqtt.erstverbindung-takt-ms:5000}",
            initialDelayString = "${voltpilot.mqtt.erstverbindung-takt-ms:5000}")
    public void ensureConnected() {
        verbindung.sicherstellen();
    }

    boolean connectedForTest() { return verbunden(); }

    /** Steht die Verbindung, über die jeder Herzschlag kommt? Ohne sie sagt ein ausbleibender nichts über die Box. */
    public boolean verbunden() { return verbindung.verbunden(); }

    private void empfangen(String topic, MqttMessage message) {
        try {
            handle(topic, message.getPayload());
        } catch (Exception e) {
            log.warn("Data source status on '{}' failed: {}", topic, e.getMessage());
        }
    }

    /** Test-visible parser for one old or new heartbeat fixture. */
    public void handle(String topic, byte[] payload) {
        if (kundenbereichBeendet(topic)) return; // Kundenbereich beendet: verworfen und gezählt
        Instant empfangenUm = uhr.instant();
        JsonNode json;
        try {
            json = mapper.readTree(new String(payload, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return;
        }
        if (json == null || !json.isObject()) {
            return;
        }
        String[] parts = topic.split("/");
        if (parts.length != 5 || !"ems".equals(parts[0]) || !"status".equals(parts[4])) {
            return;
        }
        UUID tenantId = uuid(parts[1]);
        UUID siteId = uuid(parts[2]);
        UUID deviceId = uuid(parts[3]);
        if (tenantId == null || siteId == null || deviceId == null
                || !tenantId.toString().equals(json.path("tenant_id").asText())
                || !siteId.toString().equals(json.path("site_id").asText())
                || !deviceId.toString().equals(json.path("device_id").asText())) {
            return;
        }
        TenantContext.set(tenantId);
        try {
            Optional<DeviceDto> device = devices.findById(deviceId);
            if (device.isEmpty() || !siteId.equals(device.get().siteId())) {
                return;
            }
            devices.markStatusSeen(deviceId);
            if (gemeinsameSteuerungUhr != null) {
                gemeinsameSteuerungUhr.herzschlag(deviceId, instant(json.get("ts")), empfangenUm);
            }
            if (gemeinsameSteuerung != null) {
                gemeinsameSteuerung.merke(deviceId, json.get("gemeinsame_steuerung"));
            }
            if (wirksameAnteile != null) {
                wirksameAnteile.merke(siteId, deviceId, json.get("gemeinsame_steuerung"));
            }
            if (anteilVerlust != null) {
                try {
                    anteilVerlust.merke(tenantId, siteId, deviceId, json.get("gemeinsame_steuerung"));
                } catch (RuntimeException e) {
                    // the loss is a report, never a reason to drop the rest of the heartbeat
                    log.warn("Share loss of {} ignored: {}", deviceId, e.getMessage());
                }
            }
            Instant capabilityAt = instant(json.get("ts"));
            if (capabilityAt == null) capabilityAt = Instant.now();
            // Ein Teil-Herzschlag ohne supports sagt "unverändert", nicht "keine Fähigkeit gemeldet".
            boolean supportsUnveraendert = HerzschlagBloecke.teil(json) && !json.has("supports");
            if (vollAnforderung != null) {
                vollAnforderung.herzschlag(tenantId, siteId, deviceId, HerzschlagBloecke.teil(json));
            }
            if (!supportsUnveraendert) try {
                var reported = EdgeSupports.parse(json.get("supports"), name -> {
                    // Bounded once-per-process diagnostic, never a customer-visible warning.
                    if (unknownCapabilities.size() < 128 && unknownCapabilities.add(name))
                        log.info("Ignoring unknown edge capability '{}'", name);
                });
                capabilities.record(deviceId, capabilityAt, reported);
            } catch (Exception e) {
                io.micrometer.core.instrument.Metrics.counter("voltpilot_uems_supports_herzschlag",
                        "ergebnis", "fehler").increment();
                log.warn("Capability status for {} ignored: {}", deviceId, e.getMessage());
            }
            JsonNode block = json.get("data_sources");
            if (block == null || !block.isArray()) {
                return;
            }
            Instant reportedAt = instant(json.get("ts"));
            if (reportedAt == null) {
                reportedAt = Instant.now();
            }
            List<Meldung> rows = parse(block);
            statuses.replaceForDevice(deviceId, tenantId, reportedAt, rows);
        } finally {
            TenantContext.clear();
        }
    }

    private static List<Meldung> parse(JsonNode block) {
        List<Meldung> rows = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (JsonNode entry : block) {
            if (rows.size() >= MAX_ENTRIES) {
                break;
            }
            String id = entry.path("id").asText("");
            String health = entry.path("health").asText("");
            Instant since = instant(entry.get("since"));
            if (!id.matches("[A-Z0-9./-]{2,16}") || !seen.add(id)
                    || !("ok".equals(health) || "stale".equals(health) || "never".equals(health))
                    || (!"ok".equals(health) && since == null)) {
                continue;
            }
            String error = "ok".equals(health) ? null
                    : DatenquelleRegeln.fehlerklasse(entry.path("error_class").asText(null),
                            DatenquelleRegeln.Herkunft.BOX).map(DatenquelleRegeln.Fehlerklasse::code).orElse(null);
            rows.add(new Meldung(id, health, error, "ok".equals(health) ? null : since,
                    instant(entry.get("read_at")), nonNegative(entry.get("requests_per_min")),
                    nonNegative(entry.get("samples_per_min"))));
        }
        return List.copyOf(rows);
    }

    private static Double nonNegative(JsonNode node) {
        if (node == null || !node.isNumber()) {
            return null;
        }
        double value = node.asDouble();
        return Double.isFinite(value) && value >= 0 ? value : null;
    }

    private static Instant instant(JsonNode node) {
        if (node == null || !node.isTextual() || node.asText().isBlank()) {
            return null;
        }
        try {
            return Instant.parse(node.asText());
        } catch (Exception e) {
            return null;
        }
    }

    private static UUID uuid(String raw) {
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    @PreDestroy
    public void close() {
        verbindung.schliessen();
    }
}
