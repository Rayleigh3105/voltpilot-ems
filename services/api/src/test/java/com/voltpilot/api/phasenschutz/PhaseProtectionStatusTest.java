package com.voltpilot.api.phasenschutz;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/** Auftrag Phasenschutz: Cloud und Box lesen den Block an denselben Vektoren; Fehlendes bleibt unbekannt. */
class PhaseProtectionStatusTest {

    private final ObjectMapper json = new ObjectMapper();

    private JsonNode block(int fall) throws Exception {
        return json.readTree(Path.of("../../docs/contracts/status-phase-protection-vectors.json").toFile())
                .path("cases").get(fall).path("block");
    }

    @Test
    void jedesFeldDerVektorenKommtAnUndKeinsWirdErfunden() throws Exception {
        PhaseProtectionStatus aktiv = PhaseProtectionStatus.aus(block(0));
        assertThat(aktiv.state()).isEqualTo("aktiv");
        assertThat(aktiv.fuseA()).isEqualTo(35);
        assertThat(aktiv.gridA()).containsExactly(31d, 9d, 11d);
        assertThat(aktiv.houseA()).containsExactly(24d, 2d, 4d);
        assertThat(aktiv.carA()).containsExactly(7d, 7d, 7d);
        assertThat(aktiv.freeA()).containsExactly(7d, 29d, 27d);
        assertThat(aktiv.stage()).isEqualTo("gemessen");
        assertThat(aktiv.limitingPhase()).isEqualTo(1);
        assertThat(aktiv.assignments()).singleElement().satisfies(a -> {
            assertThat(a.key()).isEqualTo("WB#1");
            assertThat(a.phases()).containsExactly(1, 2, 3);
        });

        PhaseProtectionStatus aus = PhaseProtectionStatus.aus(block(1));
        assertThat(aus.state()).isEqualTo("aus");
        assertThat(aus.fuseA()).isNull();
        assertThat(aus.gridA()).isNull();
        assertThat(aus.freeA()).isNull();
        assertThat(aus.limitingPhase()).isNull();

        assertThat(PhaseProtectionStatus.aus(block(2)).reversedPhases()).containsExactly(2);
        assertThat(PhaseProtectionStatus.aus(block(3)).state()).isEqualTo("nur_summe");
    }

    @Test
    void einUnbekannterZustandOderEineUnvollstaendigeListeWirdNichtGeraten() throws Exception {
        assertThat(PhaseProtectionStatus.aus(json.readTree("{\"state\":\"bald\"}"))).isNull();
        PhaseProtectionStatus teil = PhaseProtectionStatus.aus(
                json.readTree("{\"state\":\"aktiv\",\"grid_a\":[31,9],\"free_a\":[7,null,27]}"));
        assertThat(teil.gridA()).isNull();
        assertThat(teil.freeA()).containsExactly(7d, null, 27d);
    }
}
