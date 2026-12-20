package com.voltpilot.api.consumers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.consumers.ConsumerRequirementLedger.EnergyConfirmation;
import com.voltpilot.api.consumers.ConsumerRequirementLedger.Row;
import com.voltpilot.api.consumers.ConsumerRequirementLedger.State;
import com.voltpilot.api.repo.ConsumerRequirementStateRepository;
import com.voltpilot.api.repo.ConsumerRequirementStateRepository.ProfileRow;
import com.voltpilot.api.repo.ConsumerRuntimeStatusRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;

/**
 * The D3 confirmation-level mapping (Bestätigungshierarchie §9.4) the ledger
 * writer derives from the consumer's confirmation channel - the pure half of
 * the Stufe-2-vs-3 distinction the Shelly driver feeds: a metering Shelly
 * (1PM/Plug-S class) is bound with the power_kw channel and lands at
 * INTEGRATED (Stufe 2, runtime exact + energy integrated from real
 * telemetry); a bare relay is bound with relay_state and lands at ASSUMED
 * (Stufe 3, runtime confirmed, energy "angenommen" = Nennleistung x Zeit,
 * labeled so); an unbound consumer has no channel and lands at NONE (never a
 * claimed fulfilment).
 */
class ConsumerRequirementLedgerWriterTest {

    @Test
    void confirmationChannelMapsOntoTheD3Hierarchy() {
        // Stufe 1: a real energy counter measures.
        assertThat(ConsumerRequirementLedgerWriter.levelFor("energy_kwh"))
                .isEqualTo(EnergyConfirmation.MEASURED);
        // Stufe 2: power telemetry integrates (the metering Shelly / go-e).
        assertThat(ConsumerRequirementLedgerWriter.levelFor("power_kw"))
                .isEqualTo(EnergyConfirmation.INTEGRATED);
        // Stufe 3: a relay/state readback only confirms runtime - the energy
        // is honestly "angenommen" (the non-metering Shelly).
        assertThat(ConsumerRequirementLedgerWriter.levelFor("relay_state"))
                .isEqualTo(EnergyConfirmation.ASSUMED);
        // Stufe 4: no channel confirms nothing - never "erfüllt".
        assertThat(ConsumerRequirementLedgerWriter.levelFor(null))
                .isEqualTo(EnergyConfirmation.NONE);
        assertThat(ConsumerRequirementLedgerWriter.levelFor("  "))
                .isEqualTo(EnergyConfirmation.NONE);
    }

    /**
     * Intent: a row the database refuses costs only its own consumer, never the rest of the site
     * (bug: one caught failure ended the whole heartbeat's ledger).
     */
    @Test
    void aRefusedRowOfOneConsumerKeepsTheOtherConsumersOfTheSite() {
        UUID site = UUID.fromString("00000000-0000-0000-0000-000000000002");
        UUID refused = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
        UUID next = UUID.fromString("00000000-0000-0000-0000-0000000000a2");
        ConsumerRequirementStateRepository store = mock(ConsumerRequirementStateRepository.class);
        when(store.enabledProfiles(site)).thenReturn(List.of(
                new ProfileRow(refused, new BigDecimal("3.0"), "relay_state"),
                new ProfileRow(next, new BigDecimal("3.0"), "relay_state")));
        when(store.activePolicyDocument(eq(site), any())).thenReturn("""
                {"requirements":[{"id":"rod-daily-hour","kind":"flexible_task",
                  "enforcement":"required_by_deadline",
                  "recurrence":{"days":"daily","from":"00:00","to":"24:00"},
                  "demand":{"runtime_minutes":60}}]}""");
        doThrow(new DataIntegrityViolationException("numeric field overflow"))
                .when(store).upsert(eq(site), eq(refused), any());

        new ConsumerRequirementLedgerWriter(store, new ObjectMapper()).ingest(site,
                List.of(ranNinetyMinutes(refused), ranNinetyMinutes(next)),
                Instant.parse("2026-08-10T12:00:00Z"));

        ArgumentCaptor<Row> stored = ArgumentCaptor.forClass(Row.class);
        verify(store).upsert(eq(site), eq(next), stored.capture());
        assertThat(stored.getValue().state()).isEqualTo(State.FULFILLED);
        // 3.0 kW x 1.5 h
        assertThat(stored.getValue().actualEnergyKwh()).isEqualByComparingTo("4.5");
    }

    private static ConsumerRuntimeStatusRepository.Row ranNinetyMinutes(UUID entityId) {
        return new ConsumerRuntimeStatusRepository.Row(entityId, "fulfilled", null, null,
                Boolean.TRUE, 5400, 1);
    }
}
