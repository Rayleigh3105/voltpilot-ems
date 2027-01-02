package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * Die mitgelieferten Baureihen Sungrow SH, GoodWe, Victron GX und SMA mit Speicher. Ziel: Wer sie von Hand anlegt,
 * bekommt die Geräteadresse des Herstellers vorbelegt (Sungrow 1, GoodWe 247, Victron GX 100, SMA 3). Dass jede
 * Datei die Regeln hält und für Kunden gesperrt ist, sagt {@link ShippedProfilesTest}.
 */
class HybridProfileVorlagenTest {

    private static final ObjectMapper M = new ObjectMapper();

    @ParameterizedTest
    @CsvSource({"sungrow_sh,1", "goodwe_hybrid,247", "victron_gx,100", "sma_stp_se,3"})
    @DisplayName("die Profil-Datei belegt beim Anlegen die Geräteadresse vor")
    void profileFilePrefillsTheUnitId(String file, int unitId) throws IOException {
        ShippedProfile p = ShippedProfile.all(M).stream().filter(s -> s.file().equals(file + ".json"))
                .findFirst().orElseThrow();

        var unit = M.readTree(ComponentTemplateDefinition.validate(p.input()).transportSchemaJson()).get(2);

        assertThat(unit.get("key").asText()).isEqualTo("unit_id");
        assertThat(unit.get("default").asInt()).isEqualTo(unitId);
    }
}
