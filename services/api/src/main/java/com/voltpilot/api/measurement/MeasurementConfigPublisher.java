package com.voltpilot.api.measurement;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.erzeuger.ErzeugerRegisterbild;
import com.voltpilot.api.measurement.MeasurementSelectionRepository.DeviceScope;
import com.voltpilot.api.measurement.MeasurementSelectionService.State;
import com.voltpilot.api.provisioning.BrokerVerbindung;
import com.voltpilot.api.uems.BoxFaehigkeiten;
import com.voltpilot.api.uems.ErwarteteKadenz;
import com.voltpilot.api.uems.ErwarteteKadenz.Messkanal;
import com.voltpilot.api.wind.WindBild;
import jakarta.annotation.PreDestroy;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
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
import org.springframework.stereotype.Component;

/** Publishes the complete additional-measurement desired state retained/QoS1. */
@Component
@ConditionalOnProperty(name = "voltpilot.provisioning.enabled", havingValue = "true")
public class MeasurementConfigPublisher {
    private static final Logger log = LoggerFactory.getLogger(MeasurementConfigPublisher.class);
    /**
     * Die Box versteht den geteilten Punkt im Plan (AP-07 IP-18b Teil 2,
     * {@code docs/contracts/v2/edge-supports.md}).
     */
    public static final String FAEHIGKEIT_JE_KOMPONENTE = "measurement_config_per_component";
    private final ObjectMapper mapper;
    private final ErwarteteKadenz kadenzen;
    private BoxFaehigkeiten faehigkeiten;
    private WagoRegisterbilder registerbilder;
    private ErzeugerRegisterbilder erzeugerRegisterbilder;
    /**
     * Ein Client, einmal gebaut, nie verworfen; eindeutige ID mit sauberer Sitzung - ein Sender hat
     * keine Sitzung zu bewahren, und die feste ID ließ im Rollout zwei Pods einander trennen.
     */
    private final BrokerVerbindung verbindung;

    public MeasurementConfigPublisher(
            @Value("${voltpilot.provisioning.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.provisioning.username:}") String username,
            @Value("${voltpilot.provisioning.password:}") String password,
            ObjectMapper mapper, ErwarteteKadenz kadenzen) {
        this.mapper = mapper;
        this.kadenzen = kadenzen;
        this.verbindung = new BrokerVerbindung(log, "measurement config", brokerUrl,
                "voltpilot-api-measurements-" + UUID.randomUUID(), true, username, password, null, null);
    }

    /**
     * Verbindet beim Start und wartet darauf höchstens {@link BrokerVerbindung#ZEITGRENZE_MS}: der
     * Abgleich gleich danach ({@code ApplicationReadyEvent}) soll senden können. Später wartet ein
     * Senden nie auf die Verbindung; fehlt sie, holt der Abgleich nach, und Paho verbindet selbst neu.
     */
    @EventListener(ContextRefreshedEvent.class)
    public void start() {
        verbindung.sicherstellen();
        verbindung.erstaufbauAbwarten();
    }

    /**
     * Ohne Fähigkeiten-Abfrage (Testaufbau, ältere Verdrahtung) bekommt jede Box den
     * zusammengelegten Plan - Zeichen für Zeichen den von vor IP-18b.
     */
    @Autowired(required = false)
    void setFaehigkeiten(BoxFaehigkeiten faehigkeiten) {
        this.faehigkeiten = faehigkeiten;
    }

    /** Ohne Quelle (Testaufbau) trägt kein Plan {@code registerbilder} — Zeichen für Zeichen wie bisher. */
    @Autowired(required = false)
    void setRegisterbilder(WagoRegisterbilder registerbilder) {
        this.registerbilder = registerbilder;
    }

    /** Ohne Quelle (Testaufbau) trägt kein Plan {@code erzeuger_registerbilder} — Zeichen für Zeichen wie bisher. */
    @Autowired(required = false)
    void setErzeugerRegisterbilder(ErzeugerRegisterbilder erzeugerRegisterbilder) {
        this.erzeugerRegisterbilder = erzeugerRegisterbilder;
    }

    public static String topic(UUID tenantId, UUID siteId, UUID deviceId) {
        return "ems/" + tenantId + "/" + siteId + "/" + deviceId
                + "/v2/measurement-config";
    }

    /** Best-effort transport; DB desired state remains authoritative on outage. */
    public synchronized boolean publish(DeviceScope scope, State state) {
        if (state.desiredRevision() < 1) return true;
        try {
            MqttMessage message = new MqttMessage(payload(scope, state));
            message.setQos(1);
            message.setRetained(true);
            verbindung.verbundenerClient().publish(topic(scope.tenantId(), scope.siteId(), scope.deviceId()),
                    message).waitForCompletion(BrokerVerbindung.ZEITGRENZE_MS);
            return true;
        } catch (Exception e) {
            log.warn("measurement desired state revision {} for device {} could not be published: {}",
                    state.desiredRevision(), scope.deviceId(), e.getMessage());
            return false;
        }
    }

    /** Clear the retired box's desired plan through the same retained transport. */
    public synchronized boolean clear(UUID tenantId, UUID siteId, UUID deviceId) {
        try {
            verbindung.verbundenerClient().publish(topic(tenantId, siteId, deviceId), new byte[0], 1, true)
                    .waitForCompletion(BrokerVerbindung.ZEITGRENZE_MS);
            return true;
        } catch (Exception e) {
            log.warn("Could not clear measurement config for {}: {}", deviceId, e.getMessage());
            return false;
        }
    }

    /**
     * One entry per POINT KEY, in the order the state lists them.
     *
     * <p>⚠ The document is the plan of ONE device and the edge keys its poll
     * plan on the point key alone (it rejects a duplicate outright). Two
     * components of the same box that observe the same register therefore
     * collapse into one entry carrying the FASTEST requested cadence - the box
     * performs exactly one read either way, and the faster of the two wishes is
     * the conservative one. {@code entity_id} rides along only when the key
     * belongs unambiguously to ONE component: it is routing metadata for the
     * Stufe-3c edge, and an ambiguous binding would be an invented one.
     *
     * <p><b>⚠ Die Kadenz kommt seit UEMS AP-07 IP-10 aus der Quellenbindung</b> (Entscheid E9):
     * gilt für den Messkanal dieser Auswahlzeile eine eingetragene Fassung, steht DEREN Zahl in
     * {@code cadence_s} - sonst die der Auswahl, genau wie bisher. Am Draht ändert das nichts: das
     * Dokument hat dieselben Felder in derselben Reihenfolge, {@code schema_version} bleibt 2.0,
     * und die Fassung trägt dieselben Schranken wie das Feld (1 … 86 400 s), weil sie gar nicht
     * anders entstehen kann. Nur die QUELLE der Zahl wechselt.
     *
     * <p><b>⚠ Seit AP-07 IP-18b Teil 2 entscheidet die Box-Fähigkeit über die Form:</b> meldet die
     * Box {@link #FAEHIGKEIT_JE_KOMPONENTE}, steht ein Punkt mehrerer Komponenten einmal je
     * Komponente da ({@link MeasurementPlan#composeJeKomponente}); jede andere Box bekommt den
     * zusammengelegten Plan Byte für Byte wie vorher (sie wiese einen doppelten
     * {@code point_key} als ganzes Dokument ab). {@code schema_version} bleibt 2.0 - der Vertrag
     * ist additiv (x-point-key-rule).
     */
    byte[] payload(DeviceScope scope, State state) throws Exception {
        Map<Messkanal, Integer> fassungen = kadenzen.fassungenJeKanal(messkanaele(state), Instant.now());
        List<MeasurementPlan.Entry> plan = jeKomponente(scope)
                ? MeasurementPlan.composeJeKomponente(state.selections(), fassungen)
                : MeasurementPlan.compose(state.selections(), fassungen);
        // Wind nur an eine Box mit dem Wort (edge-supports.md): jede andere bekäme Punkte, die sie nicht lesen
        // kann, und ein Core ohne anlagenart wind verwürfe das ganze Dokument - sie behält ihren übrigen Plan.
        boolean wind = kann(scope, WindBild.FAEHIGKEIT);
        if (!wind) {
            plan = plan.stream().filter(e -> !e.pointKey().startsWith(WindBild.SCHLUESSEL_PRAEFIX)).toList();
        }
        List<Map<String, Object>> selections = plan.stream()
                .map(MeasurementConfigPublisher::wireEntry).toList();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("schema_version", "2.0");
        payload.put("tenant_id", scope.tenantId());
        payload.put("site_id", scope.siteId());
        payload.put("device_id", scope.deviceId());
        payload.put("revision", state.desiredRevision());
        payload.put("catalog_version", state.catalogVersion());
        payload.put("selections", selections);
        // UEMS AP-05: die Parameter je WAGO-Controller, NUR an einem Plan mit Kartenpunkten -
        // jeder andere Plan bleibt Byte für Byte wie vorher (x-registerbilder-rule).
        List<Map<String, Object>> bilder = registerbilder == null ? List.of()
                : registerbilder.fuer(scope.siteId(), plan);
        if (!bilder.isEmpty()) payload.put("registerbilder", bilder);
        // UEMS EZ-6: die Parameter je Anlagensteuerung, NUR an einem Plan mit Erzeuger-Punkten UND nur an eine
        // Box, die erzeuger_registerbild meldet - ein älterer Core liest mit DisallowUnknownFields und verwürfe
        // sonst das ganze Dokument (x-erzeuger-registerbilder-rule).
        List<Map<String, Object>> erzeuger = erzeugerRegisterbilder == null ? List.of()
                : erzeugerRegisterbilder.fuer(scope.siteId(), plan);
        if (!wind) {
            erzeuger = erzeuger.stream().filter(b -> !WindBild.ANLAGENART.equals(b.get("anlagenart"))).toList();
        }
        if (!erzeuger.isEmpty() && kann(scope, ErzeugerRegisterbild.FAEHIGKEIT)) {
            payload.put("erzeuger_registerbilder", erzeuger);
        }
        return mapper.writeValueAsBytes(payload);
    }

    /** Eine fehlgeschlagene Abfrage ist ein Nein: der Bestandsplan, nie ein verlorener Versand. */
    private boolean jeKomponente(DeviceScope scope) {
        return kann(scope, FAEHIGKEIT_JE_KOMPONENTE);
    }

    private boolean kann(DeviceScope scope, String faehigkeit) {
        if (faehigkeiten == null) return false;
        try {
            return faehigkeiten.kann(scope.deviceId(), faehigkeit);
        } catch (RuntimeException e) {
            log.warn("capability {} lookup for device {} failed, publishing without it: {}",
                    faehigkeit, scope.deviceId(), e.getMessage());
            return false;
        }
    }

    private static Map<String, Object> wireEntry(MeasurementPlan.Entry entry) {
        Map<String, Object> selection = new LinkedHashMap<>();
        selection.put("point_key", entry.pointKey());
        selection.put("cadence_s", entry.cadenceS());
        if (entry.customDefinition() != null) selection.put("definition", fuerDieBox(entry.customDefinition()));
        if (entry.entityId() != null) selection.put("entity_id", entry.entityId());
        return selection;
    }

    /**
     * Die eigene Definition, wie die Box sie kennt: ohne {@code measures}. Was der Wert misst, ist
     * eine Angabe der Cloud (Messkanal, Messstelle); der Vertrag {@code mqtt-measurement-config} ist
     * geschlossen ({@code additionalProperties: false}, die Box liest mit
     * {@code DisallowUnknownFields}), und eine ältere Box würde die ganze Auswahl verwerfen.
     */
    static JsonNode fuerDieBox(JsonNode definition) {
        if (definition instanceof ObjectNode o && o.has("measures")) {
            ObjectNode kopie = o.deepCopy();
            kopie.remove("measures");
            return kopie;
        }
        return definition;
    }

    /** Die Messkanäle, nach deren Fassung gefragt wird: je aktive Auswahlzeile mit Komponente. */
    private static Set<Messkanal> messkanaele(State state) {
        Set<Messkanal> out = new LinkedHashSet<>();
        for (MeasurementSelectionService.SelectionPoint p : state.selections()) {
            if (p.enabled() && p.entityId() != null) {
                out.add(new Messkanal(p.entityId(), p.pointKey()));
            }
        }
        return out;
    }

    @PreDestroy
    void close() {
        verbindung.schliessen();
    }
}
