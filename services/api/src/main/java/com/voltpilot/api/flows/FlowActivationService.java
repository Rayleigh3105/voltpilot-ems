package com.voltpilot.api.flows;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.voltpilot.api.entities.EntityRegistryService;
import com.voltpilot.api.entities.LeadDeviceService;
import com.voltpilot.api.ota.BoxArt;
import com.voltpilot.api.repo.FlowClaimRepository;
import com.voltpilot.api.repo.FlowRepository;
import com.voltpilot.api.repo.FlowRepository.FlowVersionRow;
import com.voltpilot.api.repo.UpdateStatusRepository;
import com.voltpilot.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Activation = the lifecycle capstone (flow-graph contract §5 + flow-artifact
 * §3): validation already passed when this runs; here the flow is COMPILED
 * (the E2 {@link FlowCompiler} seam), the previous active version retired,
 * the new version marked active, and the COMPLETE deployment set of the
 * site's gateway device published retained on {@code …/v2/flows}.
 *
 * <p>The compiler is the E2 flowc sidecar, wired via {@link FlowCompilerClient}
 * (a bean is always present now), so activation compiles the REAL artifact and
 * publishes the D-11 deployment set carrying flowc's own content_hash /
 * min_palette_version. Honest stops, in order:
 * <ol>
 *   <li>No compiler bean (only via the null-provider test seam - "Compiler
 *       folgt"): changes NOTHING, publishes NOTHING.</li>
 *   <li>Feature flag {@code voltpilot.flows.activation.enabled} (default OFF;
 *       only the simulator-rig environment sets it): with a compiler present
 *       but the flag off, activation still refuses - so no production device
 *       may ever receive a deployment from this MVP.</li>
 *   <li>Compiler failure ({@link FlowCompilerException}: sidecar unreachable or
 *       the flow rejected) or a malformed artifact: activation refuses with a
 *       German message and changes NOTHING - the flow stays "simuliert".</li>
 *   <li>Gateway is an Edge Light box (N3, report {@code vp-steuerlogik-konzept}
 *       §11): Edge Light's local runtime only ever accepts the generated
 *       reactive-Verbraucherregel shape ({@code vp-consumer-policy}); a flow
 *       built in the guided builder or the free editor compiles to a different
 *       node set the box has NEVER been able to run (edge-light parity list,
 *       "Kundenautomationen aus dem Flow-Editor") and would be rejected AFTER
 *       activation with "läuft auf dieser Box nicht". Checked here - the same
 *       capability-before-activation pattern as {@code SteuerartService} - so
 *       the customer hears it before the compiler even runs. Since Steuerlogik
 *       Stufe 6 ({@link RegelnImKern}) a rule of the guided builder runs there
 *       as a Kern logic; only what does not translate is still refused.</li>
 * </ol>
 * Rollback = re-activating a previous version (its stored artifact is
 * re-published; deterministic tab ids make it a clean replace).
 */
@Service
public class FlowActivationService {

    private static final Logger log = LoggerFactory.getLogger(FlowActivationService.class);

    /** Outcome envelope the controller returns verbatim. */
    public record ActivationOutcome(boolean activated, String reason, String message,
            boolean published, UUID deviceId) {

        static ActivationOutcome refused(String reason, String message) {
            return new ActivationOutcome(false, reason, message, false, null);
        }
    }

    /** Outcome of a deactivation (retire the active version + re-publish). */
    public record DeactivationOutcome(boolean published) {}

    private final FlowRepository flows;
    private final LeadDeviceService leadDevices;
    private final FlowClaimRepository claims;
    private final FlowCatalog catalog;
    private final ObjectProvider<EntityRegistryService> registry;
    private final ObjectProvider<FlowCompiler> compiler;
    private final ObjectProvider<FlowDeploymentPublisher> publisher;
    private final ObjectMapper mapper;
    private final boolean activationEnabled;
    private final Clock clock;
    private final UpdateStatusRepository updateStatus;
    /** Further artifact sources of the set (Steuerlogik); empty in tests that build the service by hand. */
    private List<WeitereArtefakte> weitere = List.of();
    /** Rules as Kern logics (Steuerlogik Stufe 6, Zusammenführen); null in tests that build the service by hand. */
    private RegelnImKern regelnImKern;

    /**
     * The @Autowired is LOAD-BEARING (the BrokerAuthzReloader two-constructor
     * footgun): with the test-seam constructor below and no annotation, Spring
     * cannot pick an injection constructor.
     */
    @org.springframework.beans.factory.annotation.Autowired
    public FlowActivationService(FlowRepository flows, LeadDeviceService leadDevices,
            FlowClaimRepository claims, FlowCatalog catalog,
            ObjectProvider<EntityRegistryService> registry,
            ObjectProvider<FlowCompiler> compiler, ObjectProvider<FlowDeploymentPublisher> publisher,
            ObjectMapper mapper,
            @Value("${voltpilot.flows.activation.enabled:false}") boolean activationEnabled,
            UpdateStatusRepository updateStatus) {
        this(flows, leadDevices, claims, catalog, registry, compiler, publisher, mapper,
                activationEnabled, Clock.systemUTC(), updateStatus);
    }

    FlowActivationService(FlowRepository flows, LeadDeviceService leadDevices,
            FlowClaimRepository claims, FlowCatalog catalog,
            ObjectProvider<EntityRegistryService> registry,
            ObjectProvider<FlowCompiler> compiler, ObjectProvider<FlowDeploymentPublisher> publisher,
            ObjectMapper mapper, boolean activationEnabled, Clock clock,
            UpdateStatusRepository updateStatus) {
        this.flows = flows;
        this.leadDevices = leadDevices;
        this.claims = claims;
        this.catalog = catalog;
        this.registry = registry;
        this.compiler = compiler;
        this.publisher = publisher;
        this.mapper = mapper;
        this.activationEnabled = activationEnabled;
        this.clock = clock;
        this.updateStatus = updateStatus;
    }

    /**
     * The further artifact sources of the deployment set (Steuerlogik Stufe 2): optional, so the hand-built
     * services of the tests keep their constructor and publish flows only.
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setWeitereArtefakte(List<WeitereArtefakte> weitere) {
        this.weitere = weitere == null ? List.of() : List.copyOf(weitere);
    }

    /**
     * Rules of the guided builder as Kern logics (Steuerlogik Stufe 6): optional like {@link #setWeitereArtefakte}.
     * Without it an Edge Light gateway refuses every rule, as before.
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setRegelnImKern(RegelnImKern regelnImKern) {
        this.regelnImKern = regelnImKern;
    }

    private com.voltpilot.api.modul.ModulSperre modulSperre;

    /**
     * VOE-156: trägt das Paket keine Regeln (Modul Weitere Geräte und Regeln fehlt oder endete), gehen die Flows nicht mehr
     * in den Soll-Satz an die Box (die Steuerlogiken entscheiden selbst, {@code SteuerlogikAuslieferung}); ihre Entwürfe
     * und Einstellungen bleiben. Ohne Spring und bei ausgeschalteter Durchsetzung entfällt das.
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setModulSperre(com.voltpilot.api.modul.ModulSperre modulSperre,
            com.voltpilot.api.modul.ZielAufloeser ziele) {
        this.modulSperre = modulSperre;
        this.ziele = ziele;
    }

    private com.voltpilot.api.modul.ZielAufloeser ziele;

    private com.voltpilot.api.profile.AnwendungKatalog anwendungen;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setAnwendungen(com.voltpilot.api.profile.AnwendungKatalog anwendungen) {
        this.anwendungen = anwendungen;
    }

    /**
     * Trägt das Paket diesen Flow? Ein für ein Gerät erzeugter folgt dem Gerät, ein Flow mit dem Strategie-Knoten einer
     * Anwendung deren Modul, jeder andere dem Modul für Regeln.
     */
    private boolean paketTraegt(UUID tenantId, FlowVersionRow row,
            java.util.Map<UUID, com.voltpilot.api.modul.ZielArt> erzeugt) {
        if (modulSperre == null || !modulSperre.durchsetzung()) {
            return true;
        }
        com.voltpilot.api.modul.ZielArt art = erzeugt.get(row.flowId());
        if (art != null) {
            return modulSperre.darfSteuern(tenantId, art);
        }
        String anwendung = anwendungDesFlows(row);
        return anwendung == null ? modulSperre.darfSteuern(tenantId, com.voltpilot.api.modul.ZielArt.ANDERES)
                : modulSperre.fehlendesModulAnwendung(tenantId, anwendung).isEmpty();
    }

    private String anwendungDesFlows(FlowVersionRow row) {
        if (anwendungen == null || row.documentJson() == null) {
            return null;
        }
        try {
            for (JsonNode knoten : mapper.readTree(row.documentJson()).path("nodes")) {
                for (var a : anwendungen.alle()) {
                    if (a.strategieKnoten() != null && a.strategieKnoten().equals(knoten.path("type").asText())) {
                        return a.id();
                    }
                }
            }
        } catch (java.io.IOException e) {
            log.warn("flow document {} unreadable: {}", row.flowId(), e.getMessage());
        }
        return null;
    }

    /** Activate one validated version. Never throws for the honest stops. */
    @Transactional
    public ActivationOutcome activate(UUID siteId, FlowVersionRow version, JsonNode document) {
        FlowCompiler flowCompiler = compiler.getIfAvailable();
        if (flowCompiler == null) {
            return ActivationOutcome.refused("compiler_missing",
                    "Compiler folgt: Der Flow-Compiler (E2) ist noch nicht verfügbar. Der Flow "
                            + "wurde vollständig geprüft, aber nichts ausgerollt - Entwurf, "
                            + "Validierung und Simulation funktionieren bereits vollständig.");
        }
        if (!activationEnabled) {
            return ActivationOutcome.refused("activation_disabled",
                    "Die Flow-Aktivierung ist auf dieser Umgebung deaktiviert (Feature-Flag "
                            + "VOLTPILOT_FLOWS_ACTIVATION_ENABLED, nur für das Simulator-Rig).");
        }
        UUID gateway = leadDevices.fuehrendeBox(siteId).box();
        if (gateway == null) {
            return ActivationOutcome.refused("no_gateway_device",
                    "Diese Anlage hat kein eindeutiges Gateway-Gerät - der Rollout braucht "
                            + "genau ein beanspruchtes Gerät (oder ein mit dem Speicher "
                            + "verknüpftes).");
        }
        // N3 (report §11): Edge Light cannot run a flow-editor artifact at all
        // (parity list, "Kundenautomationen aus dem Flow-Editor"). Since
        // Steuerlogik Stufe 6 a rule of the guided builder runs there as a
        // Kern logic instead (RegelnImKern); whatever does not translate is
        // still refused BEFORE anything changes. On the Docker box the site's
        // Steuerweg decides whether the Kern runs along or switches.
        String art = updateStatus.boxArt(gateway);
        String goKern = BoxArt.istGoKern(art) ? art : null;
        RegelnImKern.Vorbereitet kern = regelnImKern == null ? null
                : regelnImKern.bereite(siteId, version, document, gateway, goKern);
        if (kern != null && kern.halt() != null) {
            return ActivationOutcome.refused(kern.halt().reason(), kern.halt().message());
        }
        if (goKern != null && kern == null) {
            return ActivationOutcome.refused(BoxArt.wort(goKern) + "_unsupported",
                    "Diese Box ist eine " + BoxArt.anzeige(goKern) + " und kann Regeln aus dem Regel-Baukasten "
                            + "oder dem freien Editor noch nicht ausführen. Die Regel bleibt "
                            + "gespeichert, aber nicht ausgerollt.");
        }

        // Compile the real artifact (the E2 flowc sidecar) and validate its
        // manifest+bundle against the flow-artifact contract shape BEFORE any
        // state change - so a sidecar outage or a compiler rejection leaves the
        // flow at "simuliert", never a half-activated state.
        JsonNode artifact;
        try {
            artifact = flowCompiler.compile(document);
            FlowDeployment.requireArtifactShape(artifact);
        } catch (FlowCompilerException e) {
            log.warn("flow {} activation aborted: {} ({})", version.flowId(), e.getMessage(),
                    e.reason());
            return ActivationOutcome.refused(e.reason(), e.getMessage());
        } catch (IllegalArgumentException e) {
            log.warn("flow {} activation aborted: compiled artifact invalid: {}",
                    version.flowId(), e.getMessage());
            return ActivationOutcome.refused("compiler_rejected",
                    "Das kompilierte Flow-Artefakt ist ungültig und wurde nicht ausgerollt: "
                            + e.getMessage());
        }

        flows.retireActive(version.flowId());
        flows.markActive(version.flowId(), version.flowVersion(), artifact.toString());
        if (kern != null) {
            regelnImKern.schreibe(siteId, kern);
        }
        // Steuerung Stufe 3 (§3.7 A3/A4): materialize this flow's claims in the
        // SAME transaction, then re-push the registry so the box learns
        // owner_claimed and stops injecting a plan setpoint for the claimed
        // component. FlowClaims stays the ONE derivation - the table is only
        // its projection for the two consumers outside this process (the push
        // and the optimizer).
        writeClaims(siteId, version, document);
        boolean published = publishDeploymentSet(siteId, gateway);
        pushRegistry(siteId);
        return new ActivationOutcome(true, null,
                "Flow aktiviert (Version " + version.flowVersion() + ").", published, gateway);
    }

    /**
     * Deactivate a flow: retire its active version and re-publish the site's
     * (now smaller) COMPLETE deployment set so the edge drops the retired flow.
     * Never gated by the activation flag - stopping a running flow must always
     * be possible. Best-effort publish (no gateway / no broker → not published,
     * logged, never thrown); the retire itself always commits.
     */
    @Transactional
    public DeactivationOutcome deactivate(UUID siteId, UUID flowId, FlowVersionRow active) {
        flows.retireActive(flowId);
        if (regelnImKern != null) {
            regelnImKern.stillgelegt(siteId, flowId);
        }
        // A claim never outlives the flow that holds it (Stufe 3): dropping it
        // here is what makes the plan take the component back on the next push.
        claims.clearForFlow(flowId);
        LeadDeviceService.FuehrendeBox lead = leadDevices.fuehrendeBox(siteId);
        UUID gateway = lead.box();
        boolean published = gateway != null && publishDeploymentSet(siteId, gateway);
        if (gateway == null) {
            log.warn("flow {} deactivated but deployment for site {} not re-published: "
                    + "no unique gateway device ({})", flowId, siteId, lead.grund().code());
        }
        pushRegistry(siteId);
        return new DeactivationOutcome(published);
    }

    /**
     * Materialize the ACTIVE version's claims (Stufe 3). Derived here from the
     * SAME {@link FlowClaims} the validator uses - never a second rule.
     */
    private void writeClaims(UUID siteId, FlowVersionRow version, JsonNode document) {
        List<FlowClaimRepository.ClaimRow> rows = new ArrayList<>();
        for (FlowClaims.DerivedClaim claim : FlowClaims.derive(document, catalog)) {
            for (String command : claim.commands()) {
                rows.add(new FlowClaimRepository.ClaimRow(UUID.fromString(claim.entityId()),
                        command, version.flowId(), version.flowVersion(), version.name(),
                        claim.delegated()));
            }
        }
        claims.replaceForFlow(TenantContext.get(), siteId, version.flowId(), version.flowVersion(),
                version.name(), rows);
    }

    /**
     * Re-push the entity registry so a claim change reaches the box
     * ({@code owner_claimed}). Best-effort exactly like every other push - a
     * missing gateway or a broker outage never fails the activation, the
     * retained delivery converges later.
     */
    private void pushRegistry(UUID siteId) {
        EntityRegistryService svc = registry.getIfAvailable();
        if (svc != null) {
            svc.pushRegistryBestEffort(siteId);
        }
    }

    /**
     * Re-publish the site's COMPLETE deployment set (the consumer-policy
     * activation/stop paths, D-19). Best-effort: no unique gateway / no broker
     * → {@code false}, logged - the caller decides whether that is fatal.
     */
    public boolean republishForSite(UUID siteId) {
        LeadDeviceService.FuehrendeBox lead = leadDevices.fuehrendeBox(siteId);
        UUID gateway = lead.box();
        if (gateway == null) {
            log.warn("deployment for site {} not re-published: no unique gateway device ({})",
                    siteId, lead.grund().code());
            return false;
        }
        return publishDeploymentSet(siteId, gateway);
    }

    /** Whether the site resolves to exactly one gateway device - its lead box (IP-5). */
    public boolean hasGatewayDevice(UUID siteId) {
        return leadDevices.fuehrendeBox(siteId).bestimmt();
    }

    private boolean traegtGesperrtenBaustein(JsonNode document) {
        for (JsonNode node : document.path("nodes")) {
            if (catalog.isBlocked(node.path("type").asText())) {
                return true;
            }
        }
        return false;
    }

    /**
     * The COMPLETE desired state for the gateway: every active edge flow's
     * stored artifact of this site plus the further sources (the Steuerlogiken
     * running along) - never a diff, contract §3.
     */
    boolean publishDeploymentSet(UUID siteId, UUID gateway) {
        FlowDeploymentPublisher pub = publisher.getIfAvailable();
        if (pub == null) {
            log.warn("flow deployment for site {} not published: broker not configured", siteId);
            return false;
        }
        UUID tenantId = TenantContext.get();
        List<JsonNode> artifacts = new ArrayList<>();
        if (regelnImKern != null) {
            // The translations of Steuerarten and the heating-rod controller follow their
            // sources before the set is built (Stufe 6, third part).
            regelnImKern.vorDemSatz(siteId);
        }
        // A rule whose translation goes ARMED to this box (Stufe 6) is switched by the
        // Kern; its Node-RED artifact stays out, so a device never has two executors.
        java.util.Set<UUID> ersetzt = regelnImKern == null ? java.util.Set.of()
                : regelnImKern.ersetzt(siteId, gateway);
        java.util.Map<UUID, com.voltpilot.api.modul.ZielArt> erzeugt = modulSperre != null && ziele != null
                && modulSperre.durchsetzung() ? ziele.erzeugteFlows(siteId) : java.util.Map.of();
        for (FlowVersionRow row : flows.versionsForSite(siteId)) {
            if ("active".equals(row.lifecycle()) && "edge".equals(row.runtime())
                    && row.artifactJson() != null && !ersetzt.contains(row.flowId())
                    && paketTraegt(tenantId, row, erzeugt)) {
                try {
                    // A version activated before its node type was blocked still has a
                    // stored artifact; leaving it out of the set removes it from the box.
                    if (traegtGesperrtenBaustein(mapper.readTree(row.documentJson()))) {
                        log.warn("flow {} v{} holds a blocked node type, not deployed",
                                row.flowId(), row.flowVersion());
                        continue;
                    }
                    artifacts.add(mapper.readTree(row.artifactJson()));
                } catch (Exception e) {
                    log.warn("stored artifact of flow {} v{} unreadable, skipped: {}",
                            row.flowId(), row.flowVersion(), e.getMessage());
                }
            }
        }
        for (WeitereArtefakte quelle : weitere) {
            artifacts.addAll(quelle.artefakte(siteId, gateway));
        }
        ObjectNode deployment = FlowDeployment.deploymentSet(mapper, tenantId, siteId, gateway,
                clock.instant(), artifacts);
        return pub.publishDeployment(tenantId, siteId, gateway,
                deployment.toString().getBytes(StandardCharsets.UTF_8));
    }
}
