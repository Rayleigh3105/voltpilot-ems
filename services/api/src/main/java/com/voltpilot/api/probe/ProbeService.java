package com.voltpilot.api.probe;

import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.DeviceDto;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Asks a plant's box to read some registers once, and waits for the answer
 * (Einheitsmodell Stufe 0b; contract
 * {@code docs/contracts/mqtt-probe.schema.json}).
 *
 * <p><b>Synchronous, with a short timeout, and nothing persisted.</b> This is
 * the opposite end of the {@code SimulationClient}: a simulation is a long job
 * with an id you poll, a probe answers in a second or two and is worthless
 * afterwards. So the request thread waits (bounded by {@link #TIMEOUT}, a
 * connection test by {@link #TEST_TIMEOUT}), the
 * correlation lives in memory only, and a timeout is an honest OUTCOME the
 * assistant renders - not an error.
 *
 * <p><b>Every policy decision belongs to the BOX.</b> This service resolves WHO
 * to ask and forwards WHAT was asked; whether the target is inside the
 * customer's own network, whether the request is still fresh, and how often the
 * box may knock at all are decided on the device
 * ({@code edge-app/core/internal/probe}). Duplicating any of that here would
 * create a second truth about a LAN this service has never seen.
 *
 * <p>The tenancy fence is the caller's: {@code /api/v1/sites/**} routes are
 * RLS-scoped, and the controller proves the site belongs to the current tenant
 * BEFORE any id reaches this class.
 */
@Service
public class ProbeService {

    private static final Logger log = LoggerFactory.getLogger(ProbeService.class);

    /**
     * How long the portal waits. Short on purpose: this sits behind a button in
     * an assistant, and a wizard that hangs for half a minute is worse than one
     * that says "das Gerät hat nicht rechtzeitig geantwortet" and lets the
     * customer try again. The box's own budget is wider - an answer that
     * arrives after this is simply dropped by the registry, which costs nothing.
     */
    static final Duration TIMEOUT = Duration.ofSeconds(5);

    /**
     * How long the portal waits for a CONNECTION TEST: the box's own budget for
     * one test (10 s, {@code testReadTimeout} in
     * {@code edge-app/core/internal/agent/agent.go}) plus the way there and back
     * over MQTT.
     *
     * <p>Not {@link #TIMEOUT}: a register read is one Modbus frame, a connection
     * test talks to a device on the customer's LAN in several steps - a Shelly
     * is detected, then read. Live-Fall VoltPilotGATE (31.10.2026): a Shelly
     * Pro 3 on a weak WLAN needed 1.5-3.5 s per request, the box's test took
     * 0.6-7.2 s and PASSED, and the portal still showed "nicht rechtzeitig
     * geantwortet" because the answer arrived after five seconds and was
     * dropped. Waiting as long as the box may take means a slow device gets its
     * verdict - passed, or the box's own named refusal - instead of a timeout
     * that only says the portal stopped listening. A test that really gets no
     * answer still ends here, bounded.
     */
    static final Duration TEST_TIMEOUT = Duration.ofSeconds(12);

    /**
     * How long the portal waits for a connection test with {@code control_test}: a wallbox's control check may have to
     * sit out the distance to its last write, and the box gives itself 18 s for it ({@code gpPruefTimeout}).
     */
    static final Duration CONTROL_TEST_TIMEOUT = Duration.ofSeconds(20);

    /**
     * How long the portal waits for a Koppelbild switch test ({@code koppel_test}, PFC200 Stufe 4) - its own wait,
     * not {@link #TEST_TIMEOUT}. Typically 2-3 s on the box; the worst case is a 4 s wait for the controller's Modbus
     * lane plus two read/write sessions plus a 1.5 s pause between them, and the box agent gives up on Layer 1 after
     * 15 s and answers {@code timeout} itself. Waiting 20 s means the portal always hears the box's own verdict.
     */
    static final Duration KOPPEL_TEST_TIMEOUT = Duration.ofSeconds(20);

    private static final SecureRandom RANDOM = new SecureRandom();

    private final DeviceRepository devices;
    private final com.voltpilot.api.entities.EinmalAuftragZiel ziel;
    private final ProbeRegistry registry;
    private final ObjectProvider<ProbePublisher> publisher;

    public ProbeService(DeviceRepository devices, ProbeRegistry registry,
            ObjectProvider<ProbePublisher> publisher, com.voltpilot.api.entities.EinmalAuftragZiel ziel) {
        this.devices = devices;
        this.ziel = ziel;
        this.registry = registry;
        this.publisher = publisher;
    }

    /**
     * Run one probe against a plant's device.
     *
     * @param siteId the site, already proven to belong to the current tenant
     */
    public ProbeResult probe(UUID siteId, ProbeRequest request, String requestedBy) {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            // Belt and braces: without a tenant the RLS path returns nothing
            // anyway, but a probe must never be published on a guessed topic.
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden.");
        }
        DeviceDto device = ziel.pruefung(siteId, request.deviceId(), request.entityId());
        ProbePublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Prüfung ist derzeit nicht möglich.");
        }

        String requestId = newRequestId();
        CompletableFuture<ProbeResult> future = registry.register(requestId, device.id());
        try {
            pub.publish(tenantId, siteId, device.id(), requestId, Instant.now(), requestedBy,
                    request.ops());
        } catch (Exception e) {
            registry.forget(requestId);
            // The message IS the question: if it did not go out, nothing was
            // asked, and the caller must learn that instead of waiting out the
            // timeout on a question that never left.
            log.warn("probe {} could not be published: {}", requestId, e.getMessage());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Anlage ist gerade nicht erreichbar. Bitte in einem Moment erneut versuchen.");
        }
        try {
            ProbeResult result = registry.await(future, TIMEOUT);
            if (result != null) {
                return result;
            }
            // An honest outcome, not an error: the box may be offline, busy or
            // slow, and the customer's next move is the same in all three cases.
            return new ProbeResult(requestId, "timeout",
                    "Die Anlage hat nicht rechtzeitig geantwortet. Bitte erneut versuchen.",
                    List.of());
        } finally {
            registry.forget(requestId);
        }
    }

    /**
     * Run the assistant's CONNECTION TEST against a plant's device
     * (Einheitsmodell Stufe 1): one {@code test_connection} op, generalized to
     * every transport.
     *
     * <p>Identical machinery to {@link #probe}: same correlation, same honest
     * timeout outcome, nothing persisted. The op differs, and so does the wait
     * ({@link #TEST_TIMEOUT}: as long as the box may take for one test; {@link #CONTROL_TEST_TIMEOUT} with a control check).
     *
     * @param siteId the site, already proven to belong to the current tenant
     */
    public ProbeResult testConnection(UUID siteId, UUID deviceId, String opId, String brand,
            String model, String family, String role, java.util.Map<String, Object> connection,
            String requestedBy) {
        return testConnection(siteId, deviceId, null, opId, brand, model, family, role, connection, requestedBy);
    }

    public ProbeResult testConnection(UUID siteId, UUID deviceId, UUID entityId, String opId, String brand,
            String model, String family, String role, java.util.Map<String, Object> connection,
            String requestedBy) {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden.");
        }
        DeviceDto device = ziel.pruefung(siteId, deviceId, entityId);
        ProbePublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Prüfung ist derzeit nicht möglich.");
        }
        String requestId = newRequestId();
        CompletableFuture<ProbeResult> future = registry.register(requestId, device.id());
        try {
            pub.publishTest(tenantId, siteId, device.id(), requestId, Instant.now(), requestedBy,
                    opId, brand, model, family, role, connection);
        } catch (Exception e) {
            registry.forget(requestId);
            log.warn("connection test {} could not be published: {}", requestId, e.getMessage());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Anlage ist gerade nicht erreichbar. Bitte in einem Moment erneut versuchen.");
        }
        try {
            Duration wartezeit = connection != null && Boolean.TRUE.equals(connection.get("control_test"))
                    ? CONTROL_TEST_TIMEOUT : TEST_TIMEOUT;
            ProbeResult result = registry.await(future, wartezeit);
            if (result != null) {
                return result;
            }
            return new ProbeResult(requestId, "timeout",
                    "Die Anlage hat nicht rechtzeitig geantwortet. Bitte erneut versuchen.",
                    List.of());
        } finally {
            registry.forget(requestId);
        }
    }

    /**
     * "Auf ‚aus' stellen" (Heizstab V1, HZ-5 = A): the box writes "nach Stromausfall: aus" to every
     * output of a Shelly connection and reports the setting it reads back per output
     * ({@code ausgaenge}). Same correlation and honest timeout as a connection test.
     */
    public ProbeResult nachStromausfallAus(UUID siteId, UUID deviceId, UUID entityId,
            java.util.Map<String, Object> connection, String requestedBy) {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden.");
        }
        DeviceDto device = ziel.pruefung(siteId, deviceId, entityId);
        ProbePublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Einstellung lässt sich derzeit nicht ändern.");
        }
        String requestId = newRequestId();
        CompletableFuture<ProbeResult> future = registry.register(requestId, device.id());
        try {
            pub.publishNachStromausfallAus(tenantId, siteId, device.id(), requestId, Instant.now(),
                    requestedBy, "nach-stromausfall", connection);
        } catch (Exception e) {
            registry.forget(requestId);
            log.warn("nach_stromausfall_aus {} could not be published: {}", requestId, e.getMessage());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Anlage ist gerade nicht erreichbar. Bitte in einem Moment erneut versuchen.");
        }
        try {
            ProbeResult result = registry.await(future, TEST_TIMEOUT);
            if (result != null) {
                return result;
            }
            return new ProbeResult(requestId, "timeout",
                    "Die Anlage hat nicht rechtzeitig geantwortet. Ob die Einstellung angekommen ist, "
                            + "zeigt der nächste Verbindungstest.",
                    List.of());
        } finally {
            registry.forget(requestId);
        }
    }

    /**
     * Run ONE writing op - the guided switch test or its cancel (Einheitsmodell
     * Stufe 4). Deliberately the SAME machinery as a read: same correlation,
     * same 5-second wait, same honest timeout. What makes it a write is only
     * which op the box gets, and the box arms its auto-off before performing it.
     *
     * <p>A TIMEOUT here is a genuinely awkward outcome and is reported as such
     * rather than as a failure: the write may well have landed and only its
     * answer got lost - the box's watchdog covers exactly that, and the surface
     * says "unklar", never "hat nicht geschaltet".
     */
    public ProbeResult switchOp(UUID siteId, UUID deviceId, ProbePublisher.SwitchOp op,
            String requestedBy) {
        return switchOp(siteId, deviceId, null, op, requestedBy);
    }

    public ProbeResult switchOp(UUID siteId, UUID deviceId, UUID entityId, ProbePublisher.SwitchOp op,
            String requestedBy) {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden.");
        }
        DeviceDto device = ziel.pruefung(siteId, deviceId, entityId);
        ProbePublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Der Schalt-Test ist derzeit nicht möglich.");
        }
        String requestId = newRequestId();
        CompletableFuture<ProbeResult> future = registry.register(requestId, device.id());
        try {
            pub.publishSwitch(tenantId, siteId, device.id(), requestId, Instant.now(),
                    requestedBy, op);
        } catch (Exception e) {
            registry.forget(requestId);
            log.warn("switch op {} could not be published: {}", requestId, e.getMessage());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Anlage ist gerade nicht erreichbar. Bitte in einem Moment erneut versuchen.");
        }
        try {
            ProbeResult result = registry.await(future, TIMEOUT);
            if (result != null) {
                return result;
            }
            return new ProbeResult(requestId, "timeout",
                    "Die Anlage hat nicht rechtzeitig geantwortet. Falls das Gerät doch "
                            + "geschaltet hat, fällt es von selbst wieder zurück.",
                    List.of());
        } finally {
            registry.forget(requestId);
        }
    }

    /**
     * Der Schalt-Test eines Stellplatzes im Koppelbild (PFC200 Stufe 4, {@code koppel_test}) an die Box, die die
     * Anlagensteuerung {@code entityId} ausführt. Dieselbe Korrelation und ehrliche Zeitüberschreitung wie ein
     * Verbindungstest, aber die eigene Wartezeit {@link #KOPPEL_TEST_TIMEOUT}: die Box schreibt den Testwunsch nach
     * einer frischen Lesung der Quittung und wartet dann auf die Quittung der SPS zu genau seiner Folge - das sind
     * mehrere Modbus-Runden, nie eine.
     *
     * @param siteId die Anlage der Steuerung, schon als Anlage des Mandanten belegt
     */
    public ProbeResult koppelTest(UUID siteId, UUID entityId, ProbePublisher.KoppelTestOp op, String requestedBy) {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden.");
        }
        DeviceDto device = ziel.pruefung(siteId, null, entityId);
        ProbePublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Der Schalt-Test ist derzeit nicht möglich.");
        }
        String requestId = newRequestId();
        CompletableFuture<ProbeResult> future = registry.register(requestId, device.id());
        try {
            pub.publishKoppelTest(tenantId, device.siteId(), device.id(), requestId, Instant.now(), requestedBy, op);
        } catch (Exception e) {
            registry.forget(requestId);
            log.warn("koppel_test {} could not be published: {}", requestId, e.getMessage());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Anlage ist gerade nicht erreichbar. Bitte in einem Moment erneut versuchen.");
        }
        try {
            ProbeResult result = registry.await(future, KOPPEL_TEST_TIMEOUT);
            if (result != null) {
                return result;
            }
            return new ProbeResult(requestId, "timeout",
                    "Die Box hat nicht rechtzeitig geantwortet. Ein Testwunsch läuft nach "
                            + op.ttlSeconds() + " s von selbst ab.",
                    List.of());
        } finally {
            registry.forget(requestId);
        }
    }

    /**
     * Ask EXACTLY this box - the reachability check of a data source (UEMS AP-06
     * IP-3, E11: a check only counts from EXACTLY the target box).
     *
     * <p>Here the caller NAMES the box, and it may have a different home
     * plant than the source it checks (a box may read a source of another plant
     * if it reaches it - contract {@code data-source-assignment.md} §1). So the
     * box is resolved by id inside the tenant fence (RLS: a foreign box is simply
     * not there, 404), and the question goes out on the box's OWN topic
     * {@code ems/{t}/{home site}/{box}/v2/probe} - the only one it listens on and
     * the only one its ACL lets it answer on. Same envelope, same correlation,
     * same short wait, nothing persisted, no edge change.
     *
     * @return the box's answer; EMPTY when it did not answer within
     *     {@link #TIMEOUT}. Never a synthesized result: "the box said nothing" is a
     *     fact about the BOX, and the caller must be able to tell it apart from
     *     anything the box reported about the device.
     */
    public Optional<ProbeResult> probeBox(UUID boxId, List<ProbeRequest.Op> ops, String requestedBy) {
        return probeBox(boxId, null, ops, requestedBy);
    }

    /**
     * Wie oben, mit einem Kopf-Schritt ({@code wago_kopf}, AP-05, Soll-Lesung am WAGO-Gerät, oder
     * {@code erzeuger_kopf}, EZ-15) als erstem Schritt. Dieselbe Box-Auflösung, derselbe Umschlag,
     * dieselbe kurze Wartezeit.
     */
    public Optional<ProbeResult> probeBox(UUID boxId, ProbePublisher.KopfOp kopf,
            List<ProbeRequest.Op> ops, String requestedBy) {
        UUID tenantId = TenantContext.get();
        if (tenantId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Box nicht gefunden.");
        }
        DeviceDto box = devices.findById(boxId).orElseThrow(() ->
                new ResponseStatusException(HttpStatus.NOT_FOUND, "Box nicht gefunden."));
        ProbePublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Prüfung ist derzeit nicht möglich.");
        }
        String requestId = newRequestId();
        CompletableFuture<ProbeResult> future = registry.register(requestId, box.id());
        try {
            if (kopf == null) {
                pub.publish(tenantId, box.siteId(), box.id(), requestId, Instant.now(), requestedBy, ops);
            } else {
                pub.publish(tenantId, box.siteId(), box.id(), requestId, Instant.now(), requestedBy, kopf, ops);
            }
        } catch (Exception e) {
            registry.forget(requestId);
            log.warn("box probe {} could not be published: {}", requestId, e.getMessage());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Die Box ist gerade nicht erreichbar. Bitte in einem Moment erneut versuchen.");
        }
        try {
            return Optional.ofNullable(registry.await(future, TIMEOUT));
        } finally {
            registry.forget(requestId);
        }
    }

    /** A hex correlation id matching the contract's {@code request_id} pattern. */
    private static String newRequestId() {
        byte[] b = new byte[8];
        RANDOM.nextBytes(b);
        return HexFormat.of().formatHex(b);
    }
}
