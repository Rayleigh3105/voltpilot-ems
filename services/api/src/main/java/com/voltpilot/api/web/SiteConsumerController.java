package com.voltpilot.api.web;

import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.modul.ModulZiel;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.modul.ZielArt;
import com.voltpilot.api.consumers.ConsumerDeviationReader;
import com.voltpilot.api.consumers.ConsumerFulfillmentReader;
import com.voltpilot.api.consumers.ConsumerOverrideService;
import com.voltpilot.api.consumers.ConsumerOverrideService.OverrideOutcome;
import com.voltpilot.api.consumers.ConsumerOverrideService.OverrideRequest;
import com.voltpilot.api.consumers.ConsumerPolicyActivationService;
import com.voltpilot.api.consumers.ConsumerScheduleRepository;
import com.voltpilot.api.consumers.ConsumerScheduleRepository.ConsumerScheduleDto;
import com.voltpilot.api.consumers.ConsumerService;
import com.voltpilot.api.consumers.ConsumerService.ConsumerDto;
import com.voltpilot.api.consumers.ConsumerService.ConsumerOptionsDto;
import com.voltpilot.api.consumers.ConsumerService.CreateConsumerRequest;
import com.voltpilot.api.consumers.ConsumerService.PatchConsumerRequest;
import com.voltpilot.api.consumers.ConsumerService.PolicyDto;
import com.voltpilot.api.consumers.ConsumerService.SavePolicyRequest;
import com.voltpilot.api.repo.ConsumerOverrideRepository;
import com.voltpilot.api.repo.ConsumerRuntimeStatusRepository;
import com.voltpilot.api.zugriff.Geltungsbereich;
import com.voltpilot.api.uems.BelegeImWeg;
import com.voltpilot.api.web.dto.ConsumerDeviationDto;
import com.voltpilot.api.web.dto.ConsumerFulfillmentDto;
import com.voltpilot.api.web.dto.ConsumerOverrideDto;
import com.voltpilot.api.web.dto.ConsumerRuntimeStatusDto;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtPruefung;
import com.voltpilot.api.zugriff.RechtZiel;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * The CUSTOMER surface for steuerbare Verbraucher (docs/verbrauchssteuerung.md
 * §11, Increment 1: contract + master data + CRUD + the Anlagen-Modell
 * assistant). Tenant-scoped like every {@code /api/v1/sites/**} route
 * ({@link SiteFlowController}, {@link SiteController}): NO {@code @PreAuthorize} -
 * authentication + Postgres RLS are the fence. A customer's tenant comes from
 * the JWT {@code tenant_id} claim; a Portal-Admin reaches any site via the
 * {@code X-Tenant-Id} switcher (same RLS-scoped path). A foreign site/consumer
 * is 404, never 403, and a body {@code tenant_id}/{@code site_id} is never
 * trusted (§16).
 *
 * <p>Increment 1 exposes exactly the routes it implements: {@code consumer-options}
 * (the assistant's capability-/context-filtered inputs), consumer CRUD, and
 * policy GET/PUT (a DRAFT is stored; there is no activation yet, so every surface
 * reports "Steuerung noch nicht aktiviert"). The heavier §11 routes (simulate,
 * activate, pause, override, status, consumer-schedule) belong to later
 * increments and are deliberately absent.
 */
@RestController
@RequestMapping("/api/v1/sites/{siteId}")
public class SiteConsumerController {

    private final Geltungsbereich geltungsbereich;
    private final ConsumerService consumers;
    private final ConsumerScheduleRepository consumerSchedules;
    private final ConsumerRuntimeStatusRepository runtimeStatus;
    private final ConsumerPolicyActivationService activation;
    private final ConsumerFulfillmentReader fulfillment;
    private final ConsumerDeviationReader deviation;
    private final ConsumerOverrideService overrideService;
    private final ConsumerOverrideRepository overrides;
    private final com.voltpilot.api.consumers.IoModuleSwitchService ioSwitch;
    private final RechtPruefung recht;
    private final com.voltpilot.api.consumers.StufenVerlaufLeser stufenVerlauf;

    public SiteConsumerController(Geltungsbereich geltungsbereich, ConsumerService consumers,
            ConsumerScheduleRepository consumerSchedules,
            ConsumerRuntimeStatusRepository runtimeStatus,
            ConsumerPolicyActivationService activation, ConsumerFulfillmentReader fulfillment,
            ConsumerDeviationReader deviation, ConsumerOverrideService overrideService,
            ConsumerOverrideRepository overrides,
            com.voltpilot.api.consumers.IoModuleSwitchService ioSwitch, RechtPruefung recht,
            com.voltpilot.api.consumers.StufenVerlaufLeser stufenVerlauf) {
        this.stufenVerlauf = stufenVerlauf;
        this.ioSwitch = ioSwitch;
        this.recht = recht;
        this.geltungsbereich = geltungsbereich;
        this.consumers = consumers;
        this.consumerSchedules = consumerSchedules;
        this.runtimeStatus = runtimeStatus;
        this.activation = activation;
        this.fulfillment = fulfillment;
        this.deviation = deviation;
        this.overrideService = overrideService;
        this.overrides = overrides;
    }

    private void requireSite(UUID siteId) {
        geltungsbereich.requireSite(siteId);
    }

    @GetMapping("/consumer-options")
    public ConsumerOptionsDto options(@PathVariable UUID siteId) {
        requireSite(siteId);
        return consumers.options(siteId);
    }

    /**
     * Ein/Aus EINES freien Ausgangs eines I/O-Moduls von der Geräteseite - wie
     * ein Schalter in Home Assistant: der Zustand bleibt, bis erneut geschaltet
     * wird. Einen Ausgang, der einem Verbraucher gehört, schaltet dessen
     * Handeingriff ein (409 mit Hinweis); Ausschalten geht immer.
     */
    @PutMapping("/io-modules/{entityId}/outputs/{channel}")
    @Recht(value = "schalttest.durchfuehren", ziel = RechtZiel.ANLAGE)
    @ModulZiel(quelle = ModulZiel.Quelle.IO_AUSGANG, variable = "entityId")
    public com.voltpilot.api.consumers.IoModuleSwitchService.Outcome switchOutput(
            @PathVariable UUID siteId, @PathVariable UUID entityId, @PathVariable int channel,
            @RequestBody com.voltpilot.api.consumers.IoModuleSwitchService.Request request,
            @AuthenticationPrincipal org.springframework.security.oauth2.jwt.Jwt jwt) {
        requireSite(siteId);
        return ioSwitch.set(siteId, entityId, channel, request, jwt == null ? null : jwt.getSubject());
    }

    /** Die zuletzt gemeldeten Ein-/Ausgänge eines I/O-Moduls (Ebyte M31) samt Zuordnung. */
    @GetMapping("/io-modules/{entityId}/zustand")
    public com.voltpilot.api.consumers.ConsumerService.IoModuleStateDto ioModuleState(
            @PathVariable UUID siteId, @PathVariable UUID entityId) {
        requireSite(siteId);
        return consumers.ioModuleState(siteId, entityId);
    }

    @GetMapping("/consumers")
    public List<ConsumerDto> list(@PathVariable UUID siteId) {
        requireSite(siteId);
        return consumers.list(siteId);
    }

    @PostMapping("/consumers")
    @Recht(value = "geraet.einrichten", ziel = RechtZiel.ANLAGE)
    public ResponseEntity<ConsumerDto> create(@PathVariable UUID siteId,
            @RequestBody CreateConsumerRequest request) {
        requireSite(siteId);
        return ResponseEntity.status(HttpStatus.CREATED).body(consumers.create(siteId, request));
    }

    @GetMapping("/consumers/{id}")
    public ConsumerDto get(@PathVariable UUID siteId, @PathVariable UUID id) {
        requireSite(siteId);
        return consumers.get(siteId, id);
    }

    private ModulSperre modulSperre;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setModulSperre(ModulSperre modulSperre) {
        this.modulSperre = modulSperre;
    }

    /**
     * Zwei Rechte in EINEM Rumpf (Nachzug der neuen Steuerung, Paket 1b): „Speicher darf aushelfen“
     * ({@code allowStorageDischarge}) ist Betrieb ({@code betriebsweise.aendern} — wie früher über die Regel, auch
     * Bedienberechtigt), alles andere ist Einrichtung ({@code geraet.einrichten}). Der Interceptor prüft vor, ob eines
     * davon irgendwo gilt; hier wird jedes Feld, das der Rumpf wirklich trägt, an der Anlage geprüft — ein Rumpf ohne
     * Feld bleibt Einrichtung.
     */
    @PatchMapping("/consumers/{id}")
    @Recht(value = {"geraet.einrichten", "betriebsweise.aendern"}, ziel = RechtZiel.DIENST)
    @ModulZiel(quelle = ModulZiel.Quelle.VERBRAUCHER, variable = "id")
    public ConsumerDto patch(@PathVariable UUID siteId, @PathVariable UUID id,
            @RequestBody PatchConsumerRequest request) {
        requireSite(siteId);
        boolean betrieb = request.allowStorageDischarge() != null;
        if (betrieb) {
            recht.pruefen("betriebsweise.aendern", RechtZiel.ANLAGE, siteId, null);
        }
        if (!betrieb || traegtEinrichtung(request)) {
            recht.pruefen("geraet.einrichten", RechtZiel.ANLAGE, siteId, null);
        }
        // Das Tor lässt die Route schon mit geraet.einrichten durch, das frei ist. Erst beide Rechte, dann das
        // Paket: das Lesen des Verbrauchers antwortet 404, wo ein fehlendes Recht 403 antworten muss.
        if (betrieb && modulSperre != null) {
            modulSperre.pruefeSteuern(TenantContext.get(), ZielArt.ausEntitaetstyp(consumers.get(siteId, id).type()));
        }
        return consumers.patch(siteId, id, request);
    }

    /** Ein Feld außer „Speicher darf aushelfen“ (und der erwarteten Fassung) ist Einrichtung. */
    private static boolean traegtEinrichtung(PatchConsumerRequest r) {
        return r.name() != null || r.ratedPowerKw() != null || r.controlKind() != null || r.levelsKw() != null
                || r.minPowerKw() != null || r.resolutionKw() != null || r.powerRangesKw() != null
                || r.storageRelation() != null || r.defaultGridEnergyPolicy() != null || r.failsafe() != null
                || r.enabled() != null || r.minOnSeconds() != null || r.minOffSeconds() != null
                || r.maxStartsPerDay() != null;
    }

    @DeleteMapping("/consumers/{id}")
    @Recht(value = "komponente.loeschen", ziel = RechtZiel.ANLAGE)
    public ResponseEntity<Void> delete(@PathVariable UUID siteId, @PathVariable UUID id) {
        requireSite(siteId);
        consumers.delete(siteId, id);
        return ResponseEntity.noContent().build();
    }

    /** The active/latest policy, or 204 when none exists yet. */
    @GetMapping("/consumers/{id}/policy")
    public ResponseEntity<PolicyDto> getPolicy(@PathVariable UUID siteId, @PathVariable UUID id) {
        requireSite(siteId);
        PolicyDto dto = consumers.getPolicy(siteId, id);
        return dto == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(dto);
    }

    /** Store a NEW draft policy version (lifecycle stays draft in Increment 1). */
    @PutMapping("/consumers/{id}/policy")
    @Recht(value = "betriebsweise.aendern", ziel = RechtZiel.ANLAGE)
    @ModulZiel(quelle = ModulZiel.Quelle.VERBRAUCHER, variable = "id")
    public PolicyDto putPolicy(@PathVariable UUID siteId, @PathVariable UUID id,
            @RequestBody SavePolicyRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        String createdBy = jwt == null ? null : jwt.getSubject();
        return consumers.savePolicyDraft(siteId, id, request.document(), createdBy);
    }

    // -- policy lifecycle (Inkrement 4, §11/§16) -----------------------------

    /**
     * Validate → compile → atomically activate the LATEST policy version and
     * roll the generated artifact out (§11). Refuses honestly while the
     * feature flags are off ({@code activated:false}, the portal keeps saying
     * "Steuerung noch nicht aktiviert"); a compiler/publish failure is 503 and
     * the previously active version stays untouched.
     */
    @PostMapping("/consumers/{id}/policy/activate")
    @Recht(value = "betriebsweise.aendern", ziel = RechtZiel.ANLAGE)
    @ModulZiel(quelle = ModulZiel.Quelle.VERBRAUCHER, variable = "id")
    public ConsumerPolicyActivationService.ActivationOutcome activatePolicy(
            @PathVariable UUID siteId, @PathVariable UUID id, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return activation.activate(siteId, id, jwt == null ? null : jwt.getSubject());
    }

    /**
     * The echte Stopppfad (§16): retire the active policy AND retract the
     * retained generated artifact. Works with the feature flags OFF - a
     * disabled flag must never leave a deployed rule looking stopped.
     */
    @PostMapping("/consumers/{id}/policy/deactivate")
    @Recht(value = "betriebsweise.aendern", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public ConsumerPolicyActivationService.StopOutcome deactivatePolicy(
            @PathVariable UUID siteId, @PathVariable UUID id, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return activation.deactivate(siteId, id, jwt == null ? null : jwt.getSubject());
    }

    /** Pause = Gesamtschalter aus + Artefakt-Rückzug → the device failsafe (§11). */
    @PostMapping("/consumers/{id}/pause")
    @Recht(value = "betriebsweise.aendern", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public ConsumerPolicyActivationService.StopOutcome pause(
            @PathVariable UUID siteId, @PathVariable UUID id, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return activation.pause(siteId, id, jwt == null ? null : jwt.getSubject());
    }

    /** Resume after a pause: re-enable + re-deploy the stored artifact (no compile). */
    @PostMapping("/consumers/{id}/resume")
    @Recht(value = "betriebsweise.aendern", ziel = RechtZiel.ANLAGE)
    @ModulZiel(quelle = ModulZiel.Quelle.VERBRAUCHER, variable = "id")
    public ConsumerPolicyActivationService.ActivationOutcome resume(
            @PathVariable UUID siteId, @PathVariable UUID id, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return activation.resume(siteId, id, jwt == null ? null : jwt.getSubject());
    }

    /**
     * Consumer slots of the newest co-optimizer run for the Fahrplan view
     * (§11/§14.11, Inkrement 2). SHADOW semantics: the slots exist only for
     * sites the optimizer co-plans (VOLTPILOT_V2_PLAN_SITES); without a stored
     * run the body is well-formed and empty - the Fahrplan then renders
     * byte-identical to the pre-consumer view. RLS-fenced like every site
     * route (foreign site 404 via {@link #requireSite}).
     */
    @GetMapping("/consumer-schedule")
    public ConsumerScheduleDto consumerSchedule(@PathVariable UUID siteId) {
        requireSite(siteId);
        return consumerSchedules.latestForSite(siteId);
    }

    /**
     * The edge-reported live states of the site's consumers (Inkrement 3,
     * D9/§15.1 - a §11 status excerpt). An EMPTY list is the honest no-evidence
     * state ("Zustand nicht bestätigt"): no device reported a consumers block
     * yet, and the portal then renders byte-identical to before.
     */
    @GetMapping("/consumer-status")
    public List<ConsumerRuntimeStatusDto> consumerStatus(@PathVariable UUID siteId) {
        requireSite(siteId);
        return runtimeStatus.listForSite(siteId);
    }

    /** One consumer's edge-reported live state; 204 without evidence. */
    @GetMapping("/consumers/{id}/status")
    public ResponseEntity<ConsumerRuntimeStatusDto> consumerStatusOne(@PathVariable UUID siteId,
            @PathVariable UUID id) {
        requireSite(siteId);
        return runtimeStatus.forEntity(siteId, id)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    /**
     * Der Verlauf eines Heizstabs je Berliner Tag (Heizstab-Verlaufsseite): wann welche Phase bestätigt lief und
     * warum, die Lücken der Box, die Ereignisse dazwischen und die Summen je Phase und Quelle. {@code tag} ist der
     * letzte Tag des Fensters (Vorgabe heute), {@code tage} 1 oder 7. Wie die übrigen Verbraucher-Routen: ein
     * fremder oder unbekannter Verbraucher ist 404, der Mandant kommt aus dem Token.
     */
    @GetMapping("/consumers/{id}/verlauf")
    public com.voltpilot.api.web.dto.StufenVerlaufDto verlauf(@PathVariable UUID siteId, @PathVariable UUID id,
            @org.springframework.web.bind.annotation.RequestParam(required = false) String tag,
            @org.springframework.web.bind.annotation.RequestParam(required = false) Integer tage) {
        requireSite(siteId);
        return stufenVerlauf.lies(siteId, id, tag, tage);
    }

    // -- fulfilment ledger (Inkrement 5, §9.4 / §14.13) ----------------------

    /**
     * The fulfilment ledger of one consumer (§9.4): the current/recent instances
     * of its recurring requirements with Ist runtime/energy DERIVED FROM
     * TELEMETRY, the D3 confirmation level, and the effective state + "Frist
     * gefährdet" warn. Empty {@code tasks} = no recurring requirement / no
     * evidence yet.
     */
    @GetMapping("/consumers/{id}/fulfillment")
    public ConsumerFulfillmentDto fulfillment(@PathVariable UUID siteId, @PathVariable UUID id) {
        requireSite(siteId);
        consumers.get(siteId, id); // 404 for a foreign/unknown consumer
        return fulfillment.forEntity(siteId, id);
    }

    /**
     * Soll/Ist-Abweichung je Verbraucher (§18): the PLANNED current slot vs. the
     * CONFIRMED Ist - a support/diagnosis read for the platform layer
     * ({@code showTechnicalLayer()} in the portal), not a customer surface.
     */
    @GetMapping("/consumer-deviation")
    public ConsumerDeviationDto consumerDeviation(@PathVariable UUID siteId) {
        requireSite(siteId);
        return deviation.forSite(siteId);
    }

    // -- manual override (Inkrement 5, §11 + §14.13 Sofortaktionen) -----------

    /** Every ACTIVE (unexpired) manual override of a site's consumers. */
    @GetMapping("/consumer-overrides")
    public List<ConsumerOverrideDto> consumerOverrides(@PathVariable UUID siteId) {
        requireSite(siteId);
        return overrides.activeForSite(siteId).stream()
                .map(r -> new ConsumerOverrideDto(r.entityId(), r.kind(), r.targetCommand(),
                        r.targetValue(), r.endsAt(), r.targetOutputs()))
                .toList();
    }

    /**
     * "Jetzt starten" / "Jetzt stoppen" (§14.13): a TTL-bound manual intervention
     * (Endzeit/Dauer PFLICHT). It never changes the stored rule; the physical
     * push rides the master control flag (honest {@code applied} otherwise) and
     * the arbiter's bounded override TTL is the failsafe (§16).
     */
    @PostMapping("/consumers/{id}/override")
    @Recht(value = "handeingriff.setzen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public OverrideOutcome startOverride(@PathVariable UUID siteId, @PathVariable UUID id,
            @RequestBody OverrideRequest request, @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return overrideService.start(siteId, id, request, jwt == null ? null : jwt.getSubject());
    }

    /** "Automatik fortsetzen" (§14.13): end the manual intervention now. */
    @DeleteMapping("/consumers/{id}/override")
    @Recht(value = "handeingriff.setzen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public OverrideOutcome clearOverride(@PathVariable UUID siteId, @PathVariable UUID id,
            @AuthenticationPrincipal Jwt jwt) {
        requireSite(siteId);
        return overrideService.clear(siteId, id, jwt == null ? null : jwt.getSubject());
    }

    /** German reasons reach the portal as {"message": ...} (MastrController pattern). */
    /** The consumer is a Beleg of released Berichtsstände (UEMS AP-12 E13 S2): 409 with the list - nothing written. */
    @ExceptionHandler(BelegeImWeg.class)
    public ResponseEntity<Map<String, Object>> belegeImWeg(BelegeImWeg e) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(e.koerper());
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, Object>> onStatusException(ResponseStatusException e) {
        return ResponseEntity.status(e.getStatusCode())
                .body(Map.of("message", e.getReason() == null ? "Fehler" : e.getReason()));
    }
}
