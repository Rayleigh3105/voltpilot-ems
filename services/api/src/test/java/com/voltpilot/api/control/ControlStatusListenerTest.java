package com.voltpilot.api.control;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.repo.ControlStatusRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.web.dto.DeviceDto;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * The status listener's parse of the in-slot EXECUTION truth (Fahrplan concept
 * vp-fahrplan-kunde-konzept §5, PR 3) - a PURE unit test, so it runs without
 * Docker (the end-to-end journey lives in
 * {@code PortalApiTest.controlStatusIsIngestedFromHeartbeatAndTenantScoped}).
 *
 * <p>What it protects: {@code commanded_kw} has carried the CORRECTED value
 * since the in-slot duties, but nothing said why - so the portal could only
 * state "the device adjusted the value" next to a Fahrplan bar showing a
 * different number. The direction is the load-bearing half (raising and
 * limiting a discharge are both deliberate), and every claim here must be one
 * the device actually made.
 */
class ControlStatusListenerTest {

    private static final UUID TENANT = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-000000000002");
    private static final UUID DEVICE = UUID.fromString("00000000-0000-0000-0000-000000000003");
    private static final String TOPIC = "ems/" + TENANT + "/" + SITE + "/" + DEVICE + "/status";

    private DeviceRepository devices;
    private ControlStatusRepository store;
    private ControlStatusListener listener;

    @BeforeEach
    void setUp() {
        devices = mock(DeviceRepository.class);
        store = mock(ControlStatusRepository.class);
        when(devices.findById(DEVICE)).thenReturn(Optional.of(new DeviceDto(
                DEVICE, SITE, "demo-inverter-01", "inverter", null, "active", Instant.now(), Instant.now())));
        listener = new ControlStatusListener("tcp://localhost:1883", "", "", devices, store,
                mock(com.voltpilot.api.command.CommandLogWriter.class));
    }

    /** VOE-590: "Meldung, bevor die Grenze reißt" - ohne diesen Weg sähe das Portal das Wort der Box nie. */
    @Test
    void derHochlastBlockDesHerzschlagsWirdZumStandDerBox() {
        var staende = mock(com.voltpilot.api.repo.HochlastStandRepository.class);
        listener.hochlast(staende);
        String payload = "{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE + "\","
                + "\"device_id\":\"" + DEVICE + "\",\"hochlast\":{\"state\":\"knapp\","
                + "\"window_start\":\"2027-01-12T08:15:00Z\",\"window_end\":\"2027-01-12T11:00:00Z\","
                + "\"limit_kw\":135}}";

        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));

        var stand = ArgumentCaptor.forClass(com.voltpilot.api.repo.HochlastStandRepository.Stand.class);
        verify(staende).upsert(eq(DEVICE), eq(SITE), stand.capture());
        assertThat(stand.getValue().zustand()).isEqualTo("knapp");
        assertThat(stand.getValue().beginn()).isEqualTo(Instant.parse("2027-01-12T08:15:00Z"));
        assertThat(stand.getValue().ende()).isEqualTo(Instant.parse("2027-01-12T11:00:00Z"));
        assertThat(stand.getValue().grenzeKw()).isEqualTo(135);
    }

    private ControlStatusRepository.Execution ingest(String controlBlock, String controlSource) {
        String payload = "{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE + "\","
                + "\"device_id\":\"" + DEVICE + "\""
                + (controlSource == null ? "" : ",\"control_source\":\"" + controlSource + "\"")
                + ",\"control\":" + controlBlock + "}";
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));
        ArgumentCaptor<ControlStatusRepository.Execution> captor =
                ArgumentCaptor.forClass(ControlStatusRepository.Execution.class);
        verify(store).upsert(eq(DEVICE), eq(SITE), any(), any(), anyBoolean(), anyBoolean(), anyBoolean(),
                any(), any(), any(), captor.capture(), any());
        return captor.getValue();
    }

    private static final String BASE = "\"commanded_kw\":-7.087,\"confirmed_kw\":-7.087,"
            + "\"all_match\":true,\"control_enabled\":true,\"certified\":true,"
            + "\"checked_at\":\"2026-07-30T21:22:03Z\"";

    /**
     * The captain's live constellation (30.07., 21:22): the plan discharged
     * -4,332 kW into a 7,117 kW house, so the box RAISED the discharge instead
     * of buying the difference at ~32,5 ct.
     */
    @Test
    void followDeepenCarriesDirectionPlanAndMeasuredDeficit() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"follow\",\"direction\":\"deepen\","
                + "\"planned_kw\":-4.332,\"deficit_kw\":7.087}}", "schedule");

        assertThat(ex.source()).isEqualTo("schedule");
        assertThat(ex.mode()).isEqualTo("follow");
        assertThat(ex.direction()).isEqualTo("deepen");
        assertThat(ex.plannedKw()).isEqualTo(-4.332);
        assertThat(ex.targetKw()).isEqualTo(7.087);
    }

    /** The mirror (23:12): a discharge deeper than the house needed is LIMITED. */
    @Test
    void followReduceCarriesTheOtherDirection() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"follow\",\"direction\":\"reduce\","
                + "\"planned_kw\":-6.7,\"deficit_kw\":5.1}}", "schedule");

        assertThat(ex.mode()).isEqualTo("follow");
        assertThat(ex.direction()).isEqualTo("reduce");
        assertThat(ex.targetKw()).isEqualTo(5.1);
    }

    /** A trim tracks the PV SURPLUS and has no follow direction to claim. */
    @Test
    void trimTakesTheSurplusAsItsTargetAndInventsNoDirection() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"trim\","
                + "\"planned_kw\":11.1,\"surplus_kw\":3.1}}", "schedule");

        assertThat(ex.mode()).isEqualTo("trim");
        assertThat(ex.direction()).isNull();
        assertThat(ex.plannedKw()).isEqualTo(11.1);
        assertThat(ex.targetKw()).isEqualTo(3.1);
    }

    /** Idle coverage is diagnostics-only: path, fresh evidence and full floor. */
    @Test
    void idleFollowerCarriesFreshnessFloorAndMeasuredDeficit() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"idle_follow\"," +
                "\"planned_kw\":0,\"deficit_kw\":14.7,\"effective_floor_soc_pct\":35," +
                "\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("idle_follow");
        assertThat(ex.plannedKw()).isZero();
        assertThat(ex.targetKw()).isEqualTo(14.7);
        assertThat(ex.effectiveFloorSocPct()).isEqualTo(35);
        assertThat(ex.measurementsFresh()).isTrue();
    }

    /**
     * The general deficit coverage (2026-08-28) is its own word: without it the
     * listener would DROP the whole execution block of a current box - the
     * unknown-word rule - and the portal would fall back to a generic sentence
     * about a correction it can no longer name.
     */
    @Test
    void deficitCoverIsUnderstoodAndCarriesTheFloorItReallyApplied() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"deficit_cover\"," +
                "\"direction\":\"deepen\",\"planned_kw\":0,\"deficit_kw\":1.4," +
                "\"effective_floor_soc_pct\":35,\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("deficit_cover");
        // The direction stays reserved for mode "follow", where BOTH are
        // possible. Deficit coverage is deepen-only, so a direction would add
        // nothing - and the listener drops it exactly like it does for
        // idle_follow. The edge may keep sending it; the cloud does not store it.
        assertThat(ex.direction()).isNull();
        assertThat(ex.targetKw()).isEqualTo(1.4);
        assertThat(ex.effectiveFloorSocPct()).isEqualTo(35);
        assertThat(ex.measurementsFresh()).isTrue();
    }

    /**
     * The REDUCE-only right (2026-09-08, Netz-null-Reduzieren) is its own word
     * AND the second mode whose direction is stored: the Befehls-Verlauf builds
     * its sentence from mode + direction, and "limit" without "reduce" would
     * degrade to a generic "adjusted" - exactly the wording the separate word
     * exists to replace.
     */
    @Test
    void theReduceOnlyRightIsUnderstoodAndKeepsItsDirection() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"limit\"," +
                "\"direction\":\"reduce\",\"planned_kw\":-6.06,\"deficit_kw\":4.35," +
                "\"effective_floor_soc_pct\":5,\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("limit");
        assertThat(ex.direction()).isEqualTo("reduce");
        assertThat(ex.plannedKw()).isEqualTo(-6.06);
        // The target of a follower mode is the measured DEFICIT, never a surplus.
        assertThat(ex.targetKw()).isEqualTo(4.35);
        assertThat(ex.effectiveFloorSocPct()).isEqualTo(5);
    }

    /**
     * The charge-side trust floor (2026-08-29, Herzogau) is its own word too,
     * and its target is the measured SURPLUS - not a deficit. Without the word
     * the listener would DROP the whole execution block of a current box and
     * the portal could no longer name why the device charges more than the
     * Fahrplan asked for.
     */
    @Test
    void surplusStoreIsUnderstoodAndItsTargetIsTheMeasuredSurplus() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"surplus_store\"," +
                "\"planned_kw\":9.82,\"surplus_kw\":27.894," +
                "\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("surplus_store");
        assertThat(ex.plannedKw()).isEqualTo(9.82);
        assertThat(ex.targetKw()).isEqualTo(27.894);
        assertThat(ex.direction()).isNull();
        assertThat(ex.measurementsFresh()).isTrue();
    }

    /**
     * Wechselrichter-Eigenregelung (24.09.2026): the cloud must understand the
     * two charge-side words BEFORE a box sends them - an unknown word is
     * dropped, and the portal could then no longer say that the inverter, not
     * the box, decides the watts. E↑ stores only the surplus, so its target is
     * the measured SURPLUS; the reference the box would write stays planned_kw.
     */
    @Test
    void theChargeSideSelfRegulationIsUnderstoodAndItsTargetIsTheSurplus() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"autonomous_charge\"," +
                "\"planned_kw\":12.5,\"surplus_kw\":14.2,\"deficit_kw\":0.4," +
                "\"effective_floor_soc_pct\":10,\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("autonomous_charge");
        assertThat(ex.direction()).isNull();
        assertThat(ex.plannedKw()).isEqualTo(12.5);
        assertThat(ex.targetKw()).isEqualTo(14.2);
        assertThat(ex.effectiveFloorSocPct()).isEqualTo(10);
        assertThat(ex.measurementsFresh()).isTrue();
    }

    /**
     * E/E~ regulate in BOTH directions: neither the one-sided deficit nor the
     * surplus describes that, so the target stays null instead of half the
     * truth - the word itself still lands, and so does the reference.
     */
    @Test
    void theTwoWaySelfRegulationIsUnderstoodWithoutAOneSidedTarget() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"autonomous_selfconsumption\"," +
                "\"direction\":\"deepen\",\"planned_kw\":-3.0,\"surplus_kw\":2.0,\"deficit_kw\":5.0," +
                "\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("autonomous_selfconsumption");
        assertThat(ex.direction()).isNull();
        assertThat(ex.plannedKw()).isEqualTo(-3.0);
        assertThat(ex.targetKw()).isNull();
        assertThat(ex.measurementsFresh()).isTrue();

        // The discharge-side word is unchanged next to them.
        setUp();
        var discharge = ingest("{" + BASE + ",\"execution\":{\"mode\":\"autonomous_discharge\"," +
                "\"planned_kw\":-4.0,\"measurements_fresh\":true}}", "schedule");
        assertThat(discharge.mode()).isEqualTo("autonomous_discharge");
        assertThat(discharge.plannedKw()).isEqualTo(-4.0);
        assertThat(discharge.targetKw()).isNull();
    }

    /**
     * Netzseitiger Drossel-Slot (08.10.2026): the cloud must understand
     * {@code grid_target} BEFORE a box sends it - a dropped word would leave
     * the portal saying "Sonne wird gedrosselt" without being able to say that
     * the hybrid inverter itself holds the grid connection point. It is neither
     * a house-deficit nor a surplus correction, so no one-sided measurement may
     * be stored as its target; the reference of the take-back stays planned_kw,
     * and the heartbeat carries no commanded battery value in this mode.
     */
    @Test
    void theGridSideThrottlingSlotIsUnderstoodWithoutAOneSidedTarget() {
        var ex = ingest("{\"commanded_kw\":null,\"confirmed_kw\":null,\"all_match\":true," +
                "\"control_enabled\":true,\"certified\":true,\"mismatch_roles\":[]," +
                "\"execution\":{\"mode\":\"grid_target\",\"direction\":\"reduce\"," +
                "\"planned_kw\":5.0,\"surplus_kw\":21.4,\"deficit_kw\":0.0," +
                "\"effective_floor_soc_pct\":20,\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("grid_target");
        assertThat(ex.direction()).isNull();
        assertThat(ex.plannedKw()).isEqualTo(5.0);
        assertThat(ex.targetKw()).isNull();
        assertThat(ex.effectiveFloorSocPct()).isEqualTo(20);
        assertThat(ex.measurementsFresh()).isTrue();
    }

    /**
     * The SAME contract vectors the box (Go) and Layer 1 (Node-RED) read
     * ({@code docs/contracts/v2/grid-target-vectors.json}, section
     * {@code herzschlag}): every execution block the box can send on this path
     * must be stored under exactly the word the vector names - including the
     * case in which the intent is not proven yet and the box therefore still
     * says {@code plan}. A word changed on one side turns this red.
     */
    @Test
    void theGridTargetHeartbeatVectorsAreStoredAsTheContractSays() throws Exception {
        JsonNode vectors = new ObjectMapper().readTree(Files.readString(
                Path.of("..", "..", "docs", "contracts", "v2", "grid-target-vectors.json")));
        assertThat(vectors.path("woerter").path("execution_mode").asText()).isEqualTo("grid_target");
        JsonNode faelle = vectors.path("herzschlag").path("faelle");
        assertThat(faelle.size()).isGreaterThanOrEqualTo(3);
        for (JsonNode fall : faelle) {
            setUp();
            var ex = ingest("{\"all_match\":true,\"control_enabled\":true,\"certified\":true,"
                    + "\"mismatch_roles\":[],\"execution\":" + fall.get("execution") + "}", "schedule");
            String name = fall.path("name").asText();
            assertThat(ex.mode()).as(name).isEqualTo(fall.path("api_execution_mode").asText());
            assertThat(ex.targetKw()).as(name + ": no one-sided target").isNull();
            JsonNode planned = fall.path("execution").path("planned_kw");
            if (planned.isNumber()) {
                assertThat(ex.plannedKw()).as(name).isEqualTo(planned.asDouble());
            }
        }
    }

    /** The full-battery override is distinct and carries its tighter top-band floor. */
    @Test
    void highSocFollowerCarriesItsBoundedFloorWithoutInventingADirection() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"high_soc_follow\"," +
                "\"planned_kw\":0,\"deficit_kw\":4.1,\"effective_floor_soc_pct\":90," +
                "\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("high_soc_follow");
        assertThat(ex.direction()).isNull();
        assertThat(ex.targetKw()).isEqualTo(4.1);
        assertThat(ex.effectiveFloorSocPct()).isEqualTo(90);
        assertThat(ex.measurementsFresh()).isTrue();
    }

    /** The charge-side upper buffer follows surplus, not the discharge deficit field. */
    @Test
    void highSocChargeCarriesTheMeasuredSurplusAndOriginalPlanValue() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"high_soc_charge\"," +
                "\"planned_kw\":-4.3,\"surplus_kw\":8.5," +
                "\"measurements_fresh\":true}}", "schedule");

        assertThat(ex.mode()).isEqualTo("high_soc_charge");
        assertThat(ex.direction()).isNull();
        assertThat(ex.plannedKw()).isEqualTo(-4.3);
        assertThat(ex.targetKw()).isEqualTo(8.5);
        assertThat(ex.measurementsFresh()).isTrue();
    }

    /** An uncorrected slot and the built-in rule are two different statements. */
    @Test
    void planAndFallbackAreStoredWithoutCorrectionDetail() {
        var plan = ingest("{" + BASE + ",\"execution\":{\"mode\":\"plan\"}}", "schedule");
        assertThat(plan.mode()).isEqualTo("plan");
        assertThat(plan.direction()).isNull();
        assertThat(plan.plannedKw()).isNull();
        assertThat(plan.targetKw()).isNull();

        setUp();
        var fallback = ingest("{" + BASE + ",\"execution\":{\"mode\":\"fallback\"}}", "default");
        assertThat(fallback.mode()).isEqualTo("fallback");
        assertThat(fallback.source()).isEqualTo("default");
    }

    /**
     * An older edge sends no execution block. The coarse source is all we know
     * and is stored as exactly that - a guessed mode would become a sentence
     * about something nobody measured.
     */
    @Test
    void anOlderEdgeYieldsTheCoarseSourceAndNothingElse() {
        var ex = ingest("{" + BASE + "}", "default");

        assertThat(ex.source()).isEqualTo("default");
        assertThat(ex.mode()).isNull();
        assertThat(ex.direction()).isNull();
        assertThat(ex.plannedKw()).isNull();
        assertThat(ex.targetKw()).isNull();
    }

    /** An edge that sends neither leaves the whole execution truth empty. */
    @Test
    void aHeartbeatWithoutASourceClaimsNothing() {
        var ex = ingest("{" + BASE + "}", null);

        assertThat(ex).isEqualTo(ControlStatusRepository.Execution.NONE);
    }

    /**
     * A word we do not understand must not become a claim: an unknown mode or
     * direction is dropped, the rest of the heartbeat still lands.
     */
    @Test
    void unknownModeOrDirectionIsDroppedNotStored() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"telepathie\","
                + "\"direction\":\"seitwaerts\",\"planned_kw\":-4.0,\"deficit_kw\":7.0}}", "schedule");

        assertThat(ex.mode()).isNull();
        assertThat(ex.direction()).isNull();
        assertThat(ex.plannedKw()).isEqualTo(-4.0);
        assertThat(ex.source()).isEqualTo("schedule");
        // WHICH measurement the target is only follows from the mode - without
        // one it stays out rather than being stored uninterpretable.
        assertThat(ex.targetKw()).isNull();

        // A direction only exists for "follow" - a trim reporting one is ignored.
        setUp();
        var trim = ingest("{" + BASE + ",\"execution\":{\"mode\":\"trim\",\"direction\":\"deepen\"}}", "schedule");
        assertThat(trim.direction()).isNull();

        // A neighbour of the self-regulation words that nobody defined is still
        // unknown: the family is closed, not a prefix.
        setUp();
        var guessed = ingest("{" + BASE + ",\"execution\":{\"mode\":\"autonomous_export\","
                + "\"planned_kw\":-5.0,\"surplus_kw\":6.0}}", "schedule");
        assertThat(guessed.mode()).isNull();
        assertThat(guessed.targetKw()).isNull();
    }

    /**
     * Never regulate blind - never REPORT blind either: a correction whose
     * measured target is missing keeps the target null instead of 0.
     */
    @Test
    void anUnmeasuredTargetStaysNullNeverZero() {
        var ex = ingest("{" + BASE + ",\"execution\":{\"mode\":\"follow\",\"direction\":\"deepen\","
                + "\"planned_kw\":-4.0}}", "schedule");

        assertThat(ex.targetKw()).isNull();
    }

    /** A device may not report another device's control state (spoof guard). */
    @Test
    void aSpoofedIdentityIsIgnoredEntirely() {
        String payload = "{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE + "\","
                + "\"device_id\":\"99999999-9999-9999-9999-999999999999\","
                + "\"control\":{" + BASE + ",\"execution\":{\"mode\":\"follow\",\"direction\":\"deepen\"}}}";
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));

        verify(store, never()).upsert(any(), any(), any(), any(), anyBoolean(), anyBoolean(), anyBoolean(),
                any(), any(), any(), any(), any());
    }

    // ── Die Steuerungs-Zertifizierung (Plattform-Register, 10.08.2026) ────

    private ControlStatusRepository.CertState ingestCert(String controlBlock) {
        String payload = "{\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + SITE + "\","
                + "\"device_id\":\"" + DEVICE + "\",\"control\":" + controlBlock + "}";
        listener.handle(TOPIC, payload.getBytes(StandardCharsets.UTF_8));
        ArgumentCaptor<ControlStatusRepository.CertState> captor =
                ArgumentCaptor.forClass(ControlStatusRepository.CertState.class);
        verify(store).upsert(eq(DEVICE), eq(SITE), any(), any(), anyBoolean(), anyBoolean(), anyBoolean(),
                any(), any(), any(), any(), captor.capture());
        return captor.getValue();
    }

    /** The whole point: the portal must be able to tell the three cases apart. */
    @Test
    void theCertificationSourceAndTheRegisterVerdictAreIngested() {
        var c = ingestCert("{" + BASE + ",\"cert_source\":\"platform\","
                + "\"platform_cert\":{\"verdict\":\"granted\",\"model\":\"sun-30k-sg01hp3\"}}");
        assertThat(c.source()).isEqualTo("platform");
        assertThat(c.verdict()).isEqualTo("granted");
        assertThat(c.model()).isEqualTo("sun-30k-sg01hp3");
    }

    /**
     * „Modell zertifiziert - Aktivierung ausstehend" is a DIFFERENT sentence
     * from „Prüfstand nötig", and the model is named so a surface can say
     * WHICH one is waiting.
     */
    @Test
    void aCoveredButUnarmedModelIsReportedAsSuchAndNamed() {
        var c = ingestCert("{" + BASE + ",\"platform_cert\":"
                + "{\"verdict\":\"covered_not_activated\",\"model\":\"sun-30k-sg01hp3\"}}");
        assertThat(c.verdict()).isEqualTo("covered_not_activated");
        assertThat(c.model()).isEqualTo("sun-30k-sg01hp3");
        assertThat(c.source()).isNull();
    }

    /**
     * ⚠ An older edge says nothing, and null must stay "we do not know" - the
     * one distinction that stops a customer being sent to a bench they do not
     * need.
     */
    @Test
    void anOlderEdgeLeavesEveryCertificationFieldNull() {
        var c = ingestCert("{" + BASE + "}");
        assertThat(c.source()).isNull();
        assertThat(c.verdict()).isNull();
        assertThat(c.model()).isNull();
        assertThat(c.reason()).isNull();
    }

    /** A word we do not understand must never become a claim. */
    @Test
    void anUnknownSourceOrVerdictIsDroppedNotStored() {
        var c = ingestCert("{" + BASE + ",\"cert_source\":\"telepathie\","
                + "\"platform_cert\":{\"verdict\":\"vielleicht\",\"model\":\"m\","
                + "\"reason\":\"weil\"}}");
        assertThat(c.source()).isNull();
        assertThat(c.verdict()).isNull();
        // Model and reason DESCRIBE a verdict - without one they describe nothing.
        assertThat(c.model()).isNull();
        assertThat(c.reason()).isNull();
    }

    /** A refusal keeps its plain-German cause. */
    @Test
    void aRefusalReasonSurvivesTheIngest() {
        var c = ingestCert("{" + BASE + ",\"platform_cert\":{\"verdict\":\"not_covered\","
                + "\"reason\":\"Die Freigabe des Modells gilt fuer ein anderes Vorzeichen.\"}}");
        assertThat(c.verdict()).isEqualTo("not_covered");
        assertThat(c.reason()).contains("Vorzeichen");
    }
}
