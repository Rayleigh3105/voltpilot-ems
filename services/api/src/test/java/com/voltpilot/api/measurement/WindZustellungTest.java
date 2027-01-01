package com.voltpilot.api.measurement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.erzeuger.ErzeugerRegisterbild;
import com.voltpilot.api.measurement.MeasurementSelectionRepository.DeviceScope;
import com.voltpilot.api.measurement.MeasurementSelectionService.SelectionPoint;
import com.voltpilot.api.measurement.MeasurementSelectionService.State;
import com.voltpilot.api.uems.BoxFaehigkeiten;
import com.voltpilot.api.uems.ErwarteteKadenz;
import com.voltpilot.api.wind.WindBild;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Auftrag „Wind im Vertrag“ (VOE-508 Teil 1): nur eine Box mit dem Wort {@code wind_bild} darf Wind bekommen,
 * eine ältere behält ihren übrigen Messplan.
 */
class WindZustellungTest {

    private static final ObjectMapper MAPPER = new ObjectMapper().findAndRegisterModules();
    private static final UUID PARK = UUID.fromString("00000000-0000-0000-0000-0000000f4001");
    private static final DeviceScope SCOPE = new DeviceScope(UUID.fromString("00000000-0000-0000-0000-000000000001"),
            UUID.fromString("00000000-0000-0000-0000-000000000002"),
            UUID.fromString("00000000-0000-0000-0000-000000000003"));

    private static SelectionPoint punkt(UUID entity, String key) {
        return new SelectionPoint(entity, key, true, 60, 7, null, null, "2026.12.23.1", "test", null, null,
                "pending_edge", null, null, null, "thermal_bms", 90, 900, "fifteen_minute", null, null, null, null);
    }

    /** Ein Standort mit Speicher und einem Windpark an derselben Box. */
    private static State plan() {
        List<SelectionPoint> punkte = List.of(punkt(null, "deye.hybrid_1p.battery.battery"),
                punkt(PARK, "erzeuger.a.p_nvp_w"), punkt(PARK, "wind.park.leistung"),
                punkt(PARK, "wind.rad[1].zustand"));
        return new State(SCOPE.deviceId(), SCOPE.siteId(), null, 7, "2026.12.23.1", "pending_edge", null, null, null,
                punkte, List.of(), null);
    }

    private static JsonNode zugestellt(boolean meldetWind) throws Exception {
        var p = new MeasurementConfigPublisher("tcp://unused:1883", "", "", MAPPER, ErwarteteKadenz.KEINE);
        BoxFaehigkeiten faehigkeiten = mock(BoxFaehigkeiten.class);
        when(faehigkeiten.kann(any(), eq(ErzeugerRegisterbild.FAEHIGKEIT))).thenReturn(true);
        when(faehigkeiten.kann(any(), eq(WindBild.FAEHIGKEIT))).thenReturn(meldetWind);
        p.setFaehigkeiten(faehigkeiten);
        p.setErzeugerRegisterbilder(new ErzeugerRegisterbilder(mock(JdbcTemplate.class)) {
            @Override
            List<Fassung> laden(UUID siteId, Set<UUID> komponenten) {
                return List.of(new Fassung(PARK, 0, 4, "big", 2, WindBild.ANLAGENART, null, 30));
            }
        });
        return MAPPER.readTree(p.payload(SCOPE, plan()));
    }

    private static List<String> punkte(JsonNode dokument) {
        List<String> out = new ArrayList<>();
        dokument.path("selections").forEach(s -> out.add(s.path("point_key").asText()));
        return out;
    }

    @Test
    void eineBoxMitDemWortBekommtWindpunkteUndWindbild() throws Exception {
        JsonNode dokument = zugestellt(true);
        assertThat(punkte(dokument)).containsExactlyInAnyOrder("deye.hybrid_1p.battery.battery",
                "erzeuger.a.p_nvp_w", "wind.park.leistung", "wind.rad[1].zustand");
        assertThat(dokument.path("erzeuger_registerbilder")).hasSize(1);
        assertThat(dokument.path("erzeuger_registerbilder").get(0).path("anlagenart").asText()).isEqualTo("wind");
    }

    @Test
    void eineBoxOhneDasWortBehaeltDenRestUndBekommtKeinenWind() throws Exception {
        JsonNode dokument = zugestellt(false);
        assertThat(punkte(dokument)).containsExactlyInAnyOrder("deye.hybrid_1p.battery.battery",
                "erzeuger.a.p_nvp_w");
        assertThat(dokument.has("erzeuger_registerbilder")).isFalse();
    }
}
