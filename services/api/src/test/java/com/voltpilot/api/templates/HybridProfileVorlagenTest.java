package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * Die mitgelieferten Baureihen Sungrow SH, GoodWe, Victron GX und SMA mit Speicher. Ziel: Sie werden
 * gelesen, bleiben für Kunden bis zur Prüfung an einem echten Gerät gesperrt und belegen beim Anlegen
 * von Hand die Geräteadresse des Herstellers vor (Sungrow 1, GoodWe 247, Victron GX 100, SMA 3).
 */
class HybridProfileVorlagenTest {

    private static final ObjectMapper M = new ObjectMapper();

    @ParameterizedTest
    @CsvSource({"sungrow_sh,1", "goodwe_hybrid,247", "victron_gx,100", "sma_stp_se,3"})
    @DisplayName("die Profil-Datei erfüllt die Regeln, ist gesperrt und nennt die Geräteadresse")
    void profileFileIsReadOnlyLockedAndPrefillsTheUnitId(String file, int unitId) throws IOException {
        JsonNode d;
        try (InputStream in = getClass().getResourceAsStream("/componenttemplates/profile/" + file + ".json")) {
            d = M.readTree(in);
        }

        ComponentTemplateDefinition.Result r = ComponentTemplateDefinition.validate(
                new ComponentTemplateDefinition.Input(text(d, "brand"), text(d, "brandLabel"), text(d, "model"),
                        text(d, "modelLabel"), text(d, "family"), text(d, "familyLabel"), text(d, "communication"),
                        text(d, "communicationLabel"), null, null, null, null, null,
                        text(d, "certificationStatus"), text(d, "certificationNote"), text(d, "note"),
                        d.get("profile"), null));

        assertThat(r.errors()).isEmpty();
        assertThat(d.has("customerSelectable")).isFalse();
        assertThat(Geraeteprofil.waehlbar(null, text(d, "communication"), r.profileJson())).isFalse();
        JsonNode unit = M.readTree(r.transportSchemaJson()).get(2);
        assertThat(unit.get("key").asText()).isEqualTo("unit_id");
        assertThat(unit.get("default").asInt()).isEqualTo(unitId);
    }

    private static String text(JsonNode d, String field) {
        return d.hasNonNull(field) ? d.get(field).asText() : null;
    }
}
