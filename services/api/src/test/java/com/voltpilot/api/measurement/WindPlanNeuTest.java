package com.voltpilot.api.measurement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.entities.EinmalAuftragZiel;
import com.voltpilot.api.measurement.MeasurementSelectionRepository.DeviceScope;
import com.voltpilot.api.measurement.MeasurementSelectionRepository.Row;
import com.voltpilot.api.measurement.MeasurementSelectionService.SelectionPoint;
import com.voltpilot.api.measurement.MeasurementSelectionService.State;
import com.voltpilot.api.wind.WindBild;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Auftrag „Wind im Vertrag“ (VOE-508 Teil 1): eine Box mit dem Wort {@code wind_bild} bekommt Wind. Meldet sie
 * es erst nach ihrem Update, legt der Dienst dafür eine neue Revision an.
 */
class WindPlanNeuTest {

    private static final UUID BOX = UUID.fromString("00000000-0000-0000-0000-00000000000c");
    private static final UUID PARK = UUID.fromString("00000000-0000-0000-0000-0000000f4001");
    private static final DeviceScope SCOPE = new DeviceScope(UUID.fromString("00000000-0000-0000-0000-000000000001"),
            UUID.fromString("00000000-0000-0000-0000-000000000002"), BOX);

    private final MeasurementSelectionRepository repository = mock(MeasurementSelectionRepository.class);

    /** Der Dienst mit einem Plan aus genau diesem Punkt; die Anlagensteuerung meldet diese Anlagenart. */
    private MeasurementSelectionService dienst(String punkt, String anlagenart) {
        var service = spy(new MeasurementSelectionService(repository, mock(MeasurementCatalog.class),
                new ObjectMapper(), new MeasurementBudgetProperties(null), mock(EinmalAuftragZiel.class)));
        service.setErzeugerRegisterbilder(new ErzeugerRegisterbilder(mock(JdbcTemplate.class)) {
            @Override
            List<Fassung> laden(UUID siteId, Set<UUID> komponenten) {
                return List.of(new Fassung(PARK, 0, 4, "big", 2, anlagenart, null, 30));
            }
        });
        var auswahl = new SelectionPoint(PARK, punkt, true, 60, 7, null, null, "2027.01.01.1", "test", null, null,
                "pending_edge", null, null, null, "thermal_bms", 90, 900, "fifteen_minute", null, null, null, null);
        doReturn(new State(BOX, SCOPE.siteId(), null, 7, "2027.01.01.1", "pending_edge", null, null, null,
                List.of(auswahl), List.of(), null)).when(service).forPublishing(BOX);
        when(repository.lockDevice(BOX)).thenReturn(SCOPE);
        when(repository.revision(BOX)).thenReturn(7L);
        when(repository.current(BOX)).thenReturn(List.of(new Row(SCOPE.tenantId(), SCOPE.siteId(), BOX, PARK, punkt, true, 60,
                7, Instant.now(), null, "2027.01.01.1", "kunde", "Kunde", Instant.now(), "pending_edge", null, null,
                null, "state_event", 90, null, "event_history")));
        return service;
    }

    private void neueRevision(long erwartet) {
        verify(repository).appendEvent(eq(SCOPE), eq(PARK), anyString(), eq(erwartet), any(), eq(true), anyInt(),
                any(), any(), anyString(), eq(MeasurementSelectionService.WIND_ANSTOSS_AKTEUR), anyString(),
                eq(MeasurementSelectionService.WIND_ANSTOSS_GRUND), any(), any());
    }

    @Test
    void windPunkteImPlanGehenMitNeuerRevisionHinaus() {
        assertThat(dienst("wind.park.leistung", WindBild.ANLAGENART).planNeuAusliefern(BOX, false, true))
                .isEqualTo(8);
        neueRevision(8);
    }

    @Test
    void dasErzeugerBildEinesWindparksAuch() {
        assertThat(dienst("erzeuger.a.p_nvp_w", WindBild.ANLAGENART).planNeuAusliefern(BOX, false, true))
                .isEqualTo(8);
        neueRevision(8);
    }

    @Test
    void einPlanOhneWindBehaeltSeineRevision() {
        assertThat(dienst("erzeuger.a.p_nvp_w", "pv").planNeuAusliefern(BOX, false, true)).isZero();
        verify(repository, never()).appendEvent(any(), any(), anyString(), anyLong(), any(), anyBoolean(), anyInt(),
                any(), any(), anyString(), anyString(), anyString(), anyString(), any(), any());
    }
}
